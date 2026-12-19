#!/usr/bin/env node
// Trial (2026-12-19): direct book pages in shops found by Claude's web search instead of «Шукати» links.
// Not used by the site. node scripts/direct-links/run.js books.json out.json [limit] [A|B]
// Needs ANTHROPIC_API_KEY (or ./.env); GOOGLE_BOOKS_KEY optional.
// Group A (a Ukrainian edition exists): Yakaboo and «Є» for that edition. Group B (English, no translation):
// Yakaboo (imports), Amazon, Kobo, Google Play (Books API). Per shop: ISBN, then «title» + surname, then «title»,
// until Haiku names a product page that also passes our own check (address shape + title in the result's title).
const fs = require("fs");
const path = require("path");
if (!process.env.ANTHROPIC_API_KEY && fs.existsSync(".env"))
  for (const l of fs.readFileSync(".env", "utf8").split("\n")) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ""); }
const Anthropic = require(require.resolve("@anthropic-ai/sdk", { paths: [process.cwd(), path.join(process.cwd(), "web")] }));
const client = new Anthropic();
const [inFile, outFile, limitArg, onlyGroup] = process.argv.slice(2);
const books = JSON.parse(fs.readFileSync(inFile, "utf8")).filter((b) => !onlyGroup || b.group === onlyGroup).slice(0, Number(limitArg) || undefined);
const MODEL = "claude-haiku-5-5";
const MAX_SEARCHES = 450;
let searches = 0, inTok = 0, outTok = 0;

const norm = (s) => String(s || "").toLowerCase().replace(/[’ʼ'`]/g, "").replace(/ґ/g, "г").replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const head = (t) => norm(String(t).split(/[:.(—–]| - /)[0]);
const words = (s) => norm(s).split(" ").filter((w) => w.length > 1);
// Our title's head words all in theirs (or theirs all in ours, for a shop's shorter title).
const titleFits = (ours, theirs) => { const a = words(head(ours)), b = new Set(words(theirs)); if (!a.length) return false; const hit = a.filter((w) => b.has(w)).length; return hit / a.length >= 0.8; };
const surname = (a) => String(a || "").split(/[,;]/)[0].trim().split(/\s+/).pop() || "";
const surnameIn = (a, s) => { const x = norm(surname(a)); return x && norm(s).includes(x.slice(0, Math.max(4, x.length - 2))); };

const SHOPS = {
  yakaboo: { domain: "yakaboo.ua", check(u, t, b) {
    if (!/^\/ua\/[^/]+\.html$/.test(u.pathname)) return "not a /ua/ product page";
    const q = (t.match(/«(.+)»/) || [])[1]; if (!q) return "no «title» in result";
    if (!titleFits(b.q.title, q)) return "title differs";
    if (/^Аудіокнига/.test(t)) return "audiobook";
    return ""; } },
  ye: { domain: "book-ye.com.ua", check(u, t, b) {
    if (/catalogsearch|\/catalog\/|\/blog\/|\/news\//.test(u.pathname) || u.pathname === "/") return "not a product page";
    if (!titleFits(b.q.title, t)) return "title differs";
    return ""; } },
  amazon: { domain: "amazon.com", check(u, t, b) {
    if (!/\/(dp|gp\/product)\/[A-Z0-9]{10}/.test(u.pathname)) return "not a /dp/ page";
    if (!titleFits(b.q.title, t)) return "title differs";
    if (!surnameIn(b.q.author, t + " " + u.pathname)) return "author not in result";
    return ""; } },
  kobo: { domain: "kobo.com", check(u, t, b) {
    if (!/\/(ebook|audiobook)\/[^/]+$/.test(u.pathname)) return "not a book page";
    if (!titleFits(b.q.title, t)) return "title differs";
    if (!surnameIn(b.q.author, t)) return "author not in result";
    return ""; } },
};
// Round 2 (Max 2026-12-19): no Kobo (DRM, half not sold to Ukraine) and no Yakaboo for English books (British
// catalog to order, weeks and dearer). English books: Amazon and Google Play only.
const GROUP = { A: ["yakaboo", "ye"], B: ["amazon"] };
const FORMAT = { A: "the Ukrainian-language edition (paper or e-book)", B: "the English-language book (paper or e-book)" };

async function ask(b, shop, query) {
  if (searches >= MAX_SEARCHES) throw new Error("search cap");
  searches++;
  const r = await client.messages.create({
    model: MODEL, max_tokens: 1500, thinking: { type: "disabled" },
    system: "You find a book's product page in one online shop. Call web_search exactly once with the query you are given, word for word. Then answer with JSON only: {\"url\": \"…\", \"why\": \"…\"}. url = the result that is this very book's product page (same title and author; another edition of the same work is fine) in the wanted language, else \"\". Never a search, category, author or review page; never a different book, and never an adaptation (play, film, graphic novel), study guide, summary or workbook of it.",
    tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 1, allowed_domains: [SHOPS[shop].domain] }],
    messages: [{ role: "user", content: `Book: «${b.q.title}» by ${b.q.author || "?"}${b.q.isbn ? `, ISBN ${b.q.isbn}` : ""}. Wanted: ${FORMAT[b.group]}.\nQuery: ${query}` }],
  });
  inTok += r.usage.input_tokens + (r.usage.cache_read_input_tokens || 0); outTok += r.usage.output_tokens;
  const results = r.content.filter((c) => c.type === "web_search_tool_result").flatMap((c) => (Array.isArray(c.content) ? c.content : [])).map((x) => ({ url: x.url, title: x.title }));
  const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("");
  let pick = {}; try { pick = JSON.parse((text.match(/\{[\s\S]*\}/) || ["{}"])[0]); } catch {}
  return { results, pick };
}

async function shopFor(b, shop) {
  const qs = [];
  if (b.q.isbn) qs.push(["isbn", `"${b.q.isbn}"`]);
  qs.push(["title+author", `"${head(b.q.title) === norm(b.q.title) ? b.q.title : String(b.q.title).split(/[:.(]/)[0].trim()}" ${surname(b.q.author)}`.trim()]);
  qs.push(["title", `"${String(b.q.title).split(/[:.(]/)[0].trim()}" книга`.replace(/ книга$/, b.group === "B" ? " book" : " книга")]);
  const tried = [];
  for (const [how, q] of qs) {
    let a;
    try { a = await ask(b, shop, q); } catch (e) { tried.push({ how, q, error: String(e.message || e).slice(0, 200) }); if (/search cap/.test(e.message)) break; continue; }
    const got = a.results.find((x) => x.url === a.pick.url) || (a.pick.url ? { url: a.pick.url, title: "" } : null);
    let reason = got ? "" : "nothing picked";
    if (got) { try { const u = new URL(got.url); reason = u.hostname.replace(/^www\./, "").endsWith(SHOPS[shop].domain) ? SHOPS[shop].check(u, got.title || "", b) : "other site"; } catch { reason = "bad url"; } }
    tried.push({ how, q, n: a.results.length, pick: got?.url || "", pickTitle: got?.title || "", why: a.pick.why || "", reason, results: a.results.slice(0, 6) });
    if (got && !reason) {
      let url = got.url;
      if (shop === "kobo") url = url.replace(/^https?:\/\/([a-z]{2}\.)?(www\.)?kobo\.com\/([a-z]{2}\/[a-z]{2}\/)?/, "https://www.kobo.com/");
      if (shop === "amazon") { const asin = (url.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/) || [])[1]; if (asin) url = `https://www.amazon.com/dp/${asin}`; }
      return { url, how, title: got.title, tried };
    }
  }
  return { url: "", tried };
}

async function play(b) {
  const p = new URLSearchParams({ q: `intitle:${String(b.q.title).split(/[:.(]/)[0].trim()}${b.q.author ? ` inauthor:${surname(b.q.author)}` : ""}`, country: "UA", maxResults: "10", ...(process.env.GOOGLE_BOOKS_KEY ? { key: process.env.GOOGLE_BOOKS_KEY } : {}) });
  try {
    const j = await (await fetch(`https://www.googleapis.com/books/v1/volumes?${p}`, { signal: AbortSignal.timeout(10000) })).json();
    if (j.error) return { url: "", error: j.error.message };
    const same = (j.items || []).filter((x) => titleFits(b.q.title, x.volumeInfo.title) && (!b.q.author || surnameIn(b.q.author, (x.volumeInfo.authors || []).join(" "))));
    const isbn = same.flatMap((x) => x.volumeInfo.industryIdentifiers || []).find((x) => x.type === "ISBN_13")?.identifier || "";
    const v = same.find((x) => x.saleInfo?.saleability === "FOR_SALE" && x.saleInfo.buyLink);
    return v ? { url: v.saleInfo.buyLink, title: `${v.volumeInfo.title} — ${(v.volumeInfo.authors || []).join(", ")}`, price: v.saleInfo.retailPrice ? `${v.saleInfo.retailPrice.amount} ${v.saleInfo.retailPrice.currencyCode}` : "", how: "books-api", isbn } : { url: "", n: (j.items || []).length, same: same.length, notForSale: same.map((x) => x.saleInfo?.saleability).filter(Boolean), isbn };
  } catch (e) { return { url: "", error: String(e.message || e) }; }
}

(async () => {
  const out = [];
  let i = 0;
  const work = async () => {
    while (i < books.length) {
      const b = books[i++];
      const row = { id: b.id, title: b.title, author: b.author, group: b.group, q: b.q, shops: {} };
      // English books: Google Books first (free with a key); its ISBN feeds the Amazon search when we have none.
      if (b.group === "B") { row.shops.play = await play(b); if (!b.q.isbn && row.shops.play.isbn) b.q = { ...b.q, isbn: row.shops.play.isbn }; row.q = b.q; }
      for (const s of GROUP[b.group]) row.shops[s] = await shopFor(b, s);
      out.push(row);
      process.stdout.write(`${out.length}/${books.length} ${b.title}: ${Object.entries(row.shops).map(([k, v]) => `${k}${v.url ? "✓" : "·"}`).join(" ")}\n`);
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  const cost = (inTok * 0.1 + outTok * 0.5) / 1e6 + searches * 0.01;
  const stats = {};
  for (const r of out) for (const [s, v] of Object.entries(r.shops)) { const k = `${r.group}:${s}`; stats[k] ??= { books: 0, found: 0 }; stats[k].books++; if (v.url) stats[k].found++; }
  const summary = { at: new Date().toISOString(), model: MODEL, books: out.length, searches, inTok, outTok, cost: Math.round(cost * 100) / 100, stats };
  fs.writeFileSync(outFile, JSON.stringify({ summary, rows: out }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
})();

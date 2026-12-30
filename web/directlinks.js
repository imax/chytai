// Direct shop pages in «Де взяти» (Max 2026-12-19, thread «Прямі посилання на книжки»): ChatGPT found Yakaboo and
// Kobo pages for «Mal Goes to War», we showed only «Шукати» links. Yakaboo and «Є» let no robot in (Cloudflare), so
// we never read their pages: Claude's web search (allowed_domains = the one shop) finds the book's page, our own
// check takes it only when the address is a product page and the result's title is the book's. Prices: none, but
// Google Play's (the Books API with country=UA says whether it is sold to Ukraine at all, and for how much).
// Trial on Max's 94 «Хочу» books (scripts/direct-links/): Ukrainian editions Yakaboo 46/56, «Є» 45/56, all Max
// checked right; English books Amazon 33/38, Google Play 24/38. Kobo (DRM, half not sold to Ukraine) and Yakaboo for
// English books (a British catalog to order, weeks and dearer) were dropped (Max).
//   Ukrainian book (or the Ukrainian translation of a work) → Yakaboo, Книгарня «Є».
//   A work with no Ukrainian translation, in Latin letters → Google Play (Books API), Amazon.
// Only «Хочу прочитати» (most wanted first), then books two readers have (2026-12-30: 10,000 books imported in a day
// made the queue 5,134; before, every book on a shelf). Links already found stay, their prices are still read. $3 a Kyiv day at most (the first pass over 4,500 books went at $15, Max 2026-12-19), ~3 cents a
// book, nearly all of it the searches ($0.01 each).
// Kept: meta `direct:links` {work id: {y, e, a, p}} (each [url, format] or Play's [url, format, price]), `direct:tried`
// {id: [day, found, day of the last full search]}: everything is looked for again after 180 days; in between only the
// shops still missing, by one search each, after 30 days and then every 90. `direct:day` (the day's spend). The web process reads the map every ten minutes (linkFor, withDirect), like bookflow.js.
const { isRussian } = require("./store");

const MODEL = "claude-haiku-5-5";
const DAY_USD = 3; // was 15 for the first pass; Max 2026-12-28: spend less
const RUN_MS = 20 * 60 * 1000;
const AGAIN_FOUND = 180;
const AGAIN_MISSED = 30;
const AGAIN_MISSED_TWICE = 90;
const AGAIN_PRICE = 7; // a Yakaboo page's price and stock are read again after a week
const PRICE_MS = 8 * 60 * 1000; // of a run's 20 minutes, prices first
const SHOPS = {
  y: { name: "Yakaboo", domain: "yakaboo.ua" },
  e: { name: "Книгарня «Є»", domain: "book-ye.com.ua" },
  a: { name: "Amazon", domain: "amazon.com" },
};

const CYR = /[а-яіїєґ]/i;
const norm = (s) => String(s || "").toLowerCase().replace(/[’ʼ'`]/g, "").replace(/ґ/g, "г").replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const head = (t) => norm(String(t).split(/[:.(—–]| - /)[0]);
const words = (s) => norm(s).split(" ").filter((w) => w.length > 1);
// Our title's head, word for word (80%), in the shop's result title.
const titleFits = (ours, theirs) => {
  const a = words(head(ours));
  const b = new Set(words(theirs));
  return a.length > 0 && a.filter((w) => b.has(w)).length / a.length >= 0.8;
};
const surname = (a) => String(a || "").split(/[,;]/)[0].trim().split(/\s+/).pop() || "";
const surnameIn = (a, s) => {
  const x = norm(surname(a));
  return !!x && norm(s).includes(x.slice(0, Math.max(4, x.length - 2)));
};
const plainTitle = (t) => String(t || "").split(/[:.(]/)[0].trim();
const kyivDay = (d = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv" }).format(d);
const dayNum = (day) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 864e5);

// Ukrainian? The catalog's language word, else the letters (pages.js isUk, without a reader's own sources).
function isUk(b) {
  const lang = String(b.language || "").toLowerCase();
  if (lang) return /^(uk|укр)/.test(lang);
  if (b.ukLabel) return false;
  const text = `${b.title || ""} ${b.author || ""}`;
  return CYR.test(text) && !/[ыэъё]/i.test(text);
}

// Is the result this book's product page? "" = yes, else why not.
const CHECK = {
  y(u, t, q) {
    if (!/^\/ua\/[^/]+\.html$/.test(u.pathname)) return "not a /ua/ product page";
    const inQuotes = (t.match(/«(.+)»/) || [])[1];
    if (!inQuotes) return "no «title» in result";
    if (!titleFits(q.title, inQuotes)) return "title differs";
    return "";
  },
  e(u, t, q) {
    if (/catalogsearch|\/catalog\/|\/blog\/|\/news\//.test(u.pathname) || u.pathname === "/") return "not a product page";
    if (!titleFits(q.title, t)) return "title differs";
    return "";
  },
  a(u, t, q) {
    if (!/\/(dp|gp\/product)\/[A-Z0-9]{10}/.test(u.pathname)) return "not a /dp/ page";
    if (!titleFits(q.title, t)) return "title differs";
    if (!surnameIn(q.author, `${t} ${u.pathname}`)) return "author not in result";
    return "";
  },
};
// The shop's format from its page: Yakaboo says «Електронна книга» / «Аудіокнига», Amazon «Kindle» / «eBook».
const FORMAT = {
  y: (url, t) => (/Аудіокнига/.test(t) ? "аудіо" : /Електронна книга|-ebook/i.test(`${t} ${url}`) ? "e-book" : "папір"),
  e: (url, t) => (/аудіокнига/i.test(t) ? "аудіо" : /електронна книга/i.test(t) ? "e-book" : "папір"),
  a: (url, t) => (/Kindle|eBook/i.test(t) ? "e-book" : /Audible|Audiobook/i.test(t) ? "аудіо" : "папір"),
};
// One address a page: Amazon's /dp/<ASIN> without a language or the title in it.
const tidy = (s, url) => {
  if (s === "a") {
    const asin = (url.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/) || [])[1];
    return asin ? `https://www.amazon.com/dp/${asin}` : url;
  }
  return url.replace(/[?#].*$/, "");
};

// Reading a shop's page (Max 2026-12-19, «Цирцея»: paper out of stock at Yakaboo, the e-book 299 грн, audio 449):
// our server can't open Yakaboo or «Є», Anthropic's web fetch can. Haiku answers the page's format, price and
// stock; a price is kept only when its number stands in the fetched text with «грн» or «₴».
const READ =
  "You read one page of a Ukrainian online bookshop. Call web_fetch exactly once on the URL you are given. Then answer with JSON only: {\"format\": \"paper\"|\"ebook\"|\"audio\"|\"\", \"price\": number|null, \"inStock\": true|false|null, \"why\": \"…\"}. format = what this page sells (Yakaboo: «Електронна книга» = ebook, «Аудіокнига» = audio, else paper). price = what one pays for it on this page now, in hryvnias (the current price, never a crossed-out one, never a number from the title, another book or another format). inStock = false when the page says it is not available («Немає в наявності», «Очікується», «Повідомити про надходження», no buy button), true when it can be bought now, null when the page doesn't say. Never guess.";
const MORE =
  "You find the e-book and the audiobook of a book in the Ukrainian bookshop Yakaboo. Call web_search exactly once with the query you are given, word for word. Then answer with JSON only: {\"ebook\": \"…\", \"audio\": \"…\", \"why\": \"…\"}. ebook = the result that is this very book's «Електронна книга» product page in Ukrainian, audio = its «Аудіокнига» page, else \"\". Never a paper book's page, a search, category or author page, or another book.";
const FORMAT_CODE = { paper: "папір", ebook: "e-book", audio: "аудіо" };
const priceRx = (n) => new RegExp(`(^|[^\\d])${String(n).replace(/\B(?=(\d{3})+$)/g, "[\\s\\u00a0]?")}([.,]00)?[\\s\\u00a0]*(грн|₴|uah)`, "i");

class DirectLinks {
  constructor({ store, log = () => {}, client = null, fetchImpl = fetch, googleKey = process.env.GOOGLE_BOOKS_KEY || "" }) {
    Object.assign(this, { store, log, fetchImpl, googleKey, db: store.db });
    this.client = client || (process.env.ANTHROPIC_API_KEY ? new (require("@anthropic-ai/sdk"))() : null);
    this.running = false;
    this.cache = null;
  }

  links() {
    if (!this.cache || Date.now() - this.cache.at > 10 * 60 * 1000) this.cache = { at: Date.now(), links: JSON.parse(this.db.get("direct:links") || "{}"), info: JSON.parse(this.db.get("direct:info") || "{}") };
    return this.cache.links;
  }

  // What a Yakaboo page said when read: {url: [price | null, "є" | "немає" | "", day, format]}.
  info() {
    this.links();
    return this.cache.info;
  }

  linkFor(book) {
    if (!book) return null;
    const l = this.links();
    return this.store.rowOf(l, book.id) || null;
  }

  // The book with its direct rows among the shops' (pages.js where): `direct` marks them, `pin` = always shown in its
  // row (Yakaboo, Max 2026-12-19: «залишай якщо у нас є лінк на книжку»).
  withDirect(book) {
    const l = book && this.linkFor(book);
    if (!l) return book;
    const rows = [];
    const info = this.info();
    // A Yakaboo page that was read has its format, price and stock (Max 2026-12-19, «Цирцея»): out of stock = «немає»,
    // which «Де взяти» shows only when no shop has it; its other formats' pages only once read and in stock.
    const read = (url, fmt) => {
      const i = info[url];
      return i ? { format: i[3] || fmt, price: i[1] === "є" && i[0] ? `${i[0]} ₴` : "", status: i[1] === "немає" ? "немає" : "є" } : { format: fmt, price: "", status: "є" };
    };
    for (const [s, v] of Object.entries(l)) {
      if (!Array.isArray(v) || !v[0]) continue;
      const name = s === "p" ? "Google Play" : SHOPS[s].name;
      const r = s === "y" ? read(v[0], v[1] || "папір") : { format: v[1] || "папір", price: s === "p" && v[2] ? `${v[2]} ₴` : "", status: "є" };
      rows.push({ id: `direct-${s}-${book.id}`, shelf: { id: `direct-${s}`, name, kind: "shop" }, links: [{ label: name, url: v[0] }], ...r, direct: true, ...(s === "y" ? { pin: true } : {}) });
    }
    for (const [f, url] of Object.entries(l.yf || {})) {
      const i = info[url];
      if (!i || i[1] !== "є" || !i[0] || url === l.y?.[0]) continue;
      rows.push({ id: `direct-y${f}-${book.id}`, shelf: { id: "direct-y", name: SHOPS.y.name, kind: "shop" }, links: [{ label: SHOPS.y.name, url }], format: i[3] || f, price: `${i[0]} ₴`, status: "є", direct: true, pin: true });
    }
    return rows.length ? { ...book, shops: [...(book.shops || book.editions || []), ...rows] } : book;
  }

  // Books readers want (most wanted first), then those two readers have (a translation's reader counts for the work,
  // and the other way round).
  order() {
    const s = this.store;
    const wants = new Map();
    const have = new Map(); // work -> how many readers
    for (const entries of s.entries.values()) {
      const mine = new Set();
      for (const [id, e] of Object.entries(entries)) {
        const c = s.canonical(id);
        if (e.status === "want") wants.set(c, (wants.get(c) || 0) + 1);
        if (e.status === "abandoned" && e.rating == null && !e.note) continue;
        mine.add(c);
        for (const t of s.translations?.get(c) || []) mine.add(s.canonical(t));
      }
      for (const c of mine) have.set(c, (have.get(c) || 0) + 1);
    }
    return [...new Set([...[...wants.keys()].sort((a, b) => wants.get(b) - wants.get(a)), ...[...have.keys()].filter((c) => have.get(c) > 1).sort((a, b) => have.get(b) - have.get(a))])];
  }

  // Books with a Yakaboo page whose formats were never looked for, or a page read over a week ago (or never).
  priceQueue(now = kyivDay()) {
    const links = JSON.parse(this.db.get("direct:links") || "{}");
    const info = JSON.parse(this.db.get("direct:info") || "{}");
    const old = (url) => !info[url] || dayNum(now) - dayNum(info[url][2]) >= AGAIN_PRICE;
    const due = (l) => l?.y?.[0] && (!l.yfAt || [l.y[0], ...Object.values(l.yf || {})].some(old));
    const rank = new Map(this.order().map((id, i) => [id, i]));
    return Object.keys(links).filter((id) => due(links[id])).sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9));
  }

  // One book's Yakaboo pages: its other formats looked for once (again when the page is looked for again), each page
  // read. Returns the book's links and the pages' info, to be written by run().
  async prices(id, l, info, day, now) {
    const b = this.store.book(id);
    if (!l.yfAt && b) {
      const got = await this.yakabooMore({ title: b.title, author: b.author || "" }, day);
      l.yf = Object.fromEntries(Object.entries(got).filter(([, u]) => u !== l.y[0]));
      l.yfAt = now;
    }
    for (const url of [...new Set([l.y[0], ...Object.values(l.yf || {})])]) {
      if (info[url] && dayNum(now) - dayNum(info[url][2]) < AGAIN_PRICE) continue;
      if (day.usd >= DAY_USD) return false;
      const r = await this.readPage("y", url, day);
      // A page that failed keeps what it said before, and is tried again next week.
      info[url] = r.error ? [info[url]?.[0] ?? null, info[url]?.[1] || "", now, info[url]?.[3] || ""] : [r.price, r.stock, now, r.format];
    }
    return true;
  }

  // What to look for, most wanted first: [{ id, kind: "uk" | "en", q: {title, author, isbn} }].
  queue(now = kyivDay()) {
    const s = this.store;
    const ids = this.order();
    const tried = JSON.parse(this.db.get("direct:tried") || "{}");
    const links = JSON.parse(this.db.get("direct:links") || "{}");
    const age = (day) => dayNum(now) - dayNum(day);
    const full = (id) => !tried[id] || age(tried[id][2] || tried[id][0]) >= AGAIN_FOUND;
    const due = (id) => {
      if (full(id)) return true;
      const [last, found, first = last] = tried[id];
      return found !== "all" && age(last) >= (first === last ? AGAIN_MISSED : AGAIN_MISSED_TWICE);
    };
    const out = [];
    const seen = new Set();
    const push = (b, kind) => {
      if (!b || seen.has(b.id)) return;
      seen.add(b.id);
      if (!due(b.id)) return;
      const isbn = kind === "uk" ? String(b.isbn || (b.editions || []).map((e) => e.isbn).find((x) => /^97[89](617|966)/.test(String(x || ""))) || "").replace(/[^0-9X]/gi, "") : "";
      out.push({ id: b.id, kind, q: { title: b.title, author: b.author || "", isbn }, ...(full(b.id) ? {} : { have: links[b.id] || {}, first: tried[b.id][2] || tried[b.id][0] }) });
    };
    for (const id of ids) {
      const b = s.book(id);
      if (!b || isRussian(b) || !b.title) continue;
      if (isUk(b)) push(b, "uk");
      else {
        const uk = s.translationsOf(id).map((t) => s.book(t.id)).filter((t) => t && isUk(t) && !isRussian(t));
        if (uk.length) uk.forEach((t) => push(t, "uk"));
        else if (!CYR.test(b.title)) push(b, "en");
      }
    }
    return out;
  }

  spent(now = kyivDay()) {
    const d = JSON.parse(this.db.get("direct:day") || "null");
    return d?.day === now ? d : { day: now, usd: 0, searches: 0, books: 0 };
  }

  // One web search in one shop; Haiku names the product page among the results.
  async ask(shop, q, query, day) {
    const r = await this.client.messages.create({
      model: MODEL,
      max_tokens: 1500,
      thinking: { type: "disabled" },
      system:
        "You find a book's product page in one online shop. Call web_search exactly once with the query you are given, word for word. Then answer with JSON only: {\"url\": \"…\", \"why\": \"…\"}. url = the result that is this very book's product page (same title and author; another edition of the same work is fine) in the wanted language, else \"\". Never a search, category, author or review page; never a different book, and never an adaptation (play, film, graphic novel), study guide, summary or workbook of it.",
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 1, allowed_domains: [SHOPS[shop].domain] }],
      messages: [{ role: "user", content: `Book: «${q.title}» by ${q.author || "?"}${q.isbn ? `, ISBN ${q.isbn}` : ""}. Wanted: ${shop === "a" ? "the English-language book (paper or e-book)" : "the Ukrainian-language edition (paper or e-book)"}.\nQuery: ${query}` }],
    });
    const u = r.usage || {};
    const searches = u.server_tool_use?.web_search_requests || 0;
    day.searches += searches;
    day.usd += ((u.input_tokens || 0) + (u.cache_read_input_tokens || 0)) * 0.1e-6 + (u.output_tokens || 0) * 0.5e-6 + searches * 0.01;
    const results = r.content.filter((c) => c.type === "web_search_tool_result").flatMap((c) => (Array.isArray(c.content) ? c.content : [])).map((x) => ({ url: x.url, title: x.title || "" }));
    const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("");
    let pick = {};
    try {
      pick = JSON.parse((text.match(/\{[\s\S]*\}/) || ["{}"])[0]);
    } catch {
      /* no pick */
    }
    return results.find((x) => x.url === pick.url) || null;
  }

  // Money for one call: Haiku's tokens and $0.01 a search (a fetch costs only its tokens).
  bill(r, day) {
    const u = r.usage || {};
    const searches = u.server_tool_use?.web_search_requests || 0;
    const usd = ((u.input_tokens || 0) + (u.cache_read_input_tokens || 0)) * 0.1e-6 + (u.output_tokens || 0) * 0.5e-6 + searches * 0.01;
    day.searches += searches;
    day.usd += usd;
    return { usd, tokens: u.input_tokens || 0 };
  }

  json(r) {
    const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("");
    try {
      return JSON.parse((text.match(/\{[\s\S]*\}/) || ["{}"])[0]);
    } catch {
      return {};
    }
  }

  // One shop page: { format, price, stock: "є" | "немає" | "" }, or { error }.
  async readPage(shop, url, day, { fresh = false, keep = false } = {}) {
    const domain = SHOPS[shop].domain;
    const tool = fresh
      ? { type: "web_fetch_20260318", name: "web_fetch", max_uses: 1, allowed_domains: [domain], use_cache: false }
      : { type: "web_fetch_20250910", name: "web_fetch", max_uses: 1, allowed_domains: [domain], max_content_tokens: 30000 };
    const r = await this.client.messages.create({
      model: MODEL,
      max_tokens: 800,
      thinking: { type: "disabled" },
      system: READ,
      tools: [tool],
      messages: [{ role: "user", content: `URL: ${url}` }],
    });
    const cost = this.bill(r, day);
    const res = r.content.filter((c) => c.type === "web_fetch_tool_result").map((c) => c.content || {});
    const error = res.map((c) => c.error_code).find(Boolean);
    const text = res.map((c) => c.content?.source?.data || "").join("\n");
    const a = this.json(r);
    const out = { format: FORMAT_CODE[a.format] || "", price: null, stock: "", ...cost, chars: text.length };
    if (error || !text) return { ...out, error: error || "no page" };
    const n = Math.round(Number(a.price));
    if (n > 0 && priceRx(n).test(text)) out.price = n;
    // «Немає» only when the page itself says so (Haiku might read a missing buy button as out of stock).
    const gone = /немає в наявності|нема в наявності|очікується|сповістити про наявність|повідомити про надходження/i.test(text);
    out.stock = a.inStock === false && gone ? "немає" : a.inStock === true && out.price ? "є" : "";
    if (keep) Object.assign(out, { why: a.why || "", said: a, text: text.slice(0, 3000) });
    return out;
  }

  // Yakaboo sells each format on a page of its own: the e-book's and the audiobook's, found by one search.
  async yakabooMore(q, day, { keep = false, words = "електронна книга аудіокнига" } = {}) {
    const query = `"${plainTitle(q.title)}" ${surname(q.author)} ${words}`.trim();
    const r = await this.client.messages.create({
      model: MODEL,
      max_tokens: 1500,
      thinking: { type: "disabled" },
      system: MORE,
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 1, allowed_domains: [SHOPS.y.domain] }],
      messages: [{ role: "user", content: `Book: «${q.title}» by ${q.author || "?"}.\nQuery: ${query}` }],
    });
    this.bill(r, day);
    const results = r.content.filter((c) => c.type === "web_search_tool_result").flatMap((c) => (Array.isArray(c.content) ? c.content : [])).map((x) => ({ url: x.url, title: x.title || "" }));
    const a = this.json(r);
    const out = {};
    for (const [k, f] of [["ebook", "e-book"], ["audio", "аудіо"]]) {
      const got = results.find((x) => x.url === a[k]);
      if (!got) continue;
      let u;
      try {
        u = new URL(got.url);
      } catch {
        continue;
      }
      // The same page in Russian (/x.html, «Аудиокнига») is the Ukrainian one at /ua/x.html.
      if (/^\/[^/]+\.html$/.test(u.pathname)) u.pathname = `/ua${u.pathname}`;
      if (!u.hostname.replace(/^www\./, "").endsWith(SHOPS.y.domain) || CHECK.y(u, got.title, q)) continue;
      if (!(f === "e-book" ? /Електронна|Электронная/ : /Аудіокнига|Аудиокнига/).test(got.title)) continue;
      out[f] = tidy("y", u.href);
    }
    if (keep) out.seen = { query, results, said: a };
    return out;
  }

  // For a thread (POST /agent/direct-links {"probe": …}): what the pages of one book say now, nothing kept.
  async probe({ id, url, shop = "y", fresh = false, more = true, shops = null } = {}) {
    if (!this.client) return { error: "no key" };
    const day = this.spent();
    const got = { pages: [] };
    const read = async (s, u) => got.pages.push({ shop: s, url: u, ...(await this.readPage(s, u, day, { fresh, keep: true }).catch((e) => ({ error: String(e.message || e) }))) });
    if (url) await read(shop, url);
    else {
      const b = this.store.book(id);
      const l = this.linkFor(b) || {};
      for (const s of shops || ["y"]) if (l[s]?.[0]) await read(s, l[s][0]);
      if (more && b && l.y) {
        const q = { title: b.title, author: b.author || "" };
        got.more = await this.yakabooMore(q, day, { keep: true }).catch((e) => ({ error: String(e.message || e) }));
        if (more === "audio" && got.more && !got.more["аудіо"]) {
          const a = await this.yakabooMore(q, day, { keep: true, words: "аудіокнига" }).catch((e) => ({ error: String(e.message || e) }));
          got.audio = a;
          if (a["аудіо"]) got.more["аудіо"] = a["аудіо"];
        }
        for (const f of ["e-book", "аудіо"]) if (got.more?.[f] && got.more[f] !== l.y[0]) await read("y", got.more[f]);
      }
    }
    got.usd = day.usd - this.spent().usd;
    this.db.set("direct:day", JSON.stringify(day));
    return got;
  }

  // A shop's page for the book: ISBN («Є» finds most by it), then «title» + surname, then the title alone.
  // `once` (a shop that had no page before is asked again): the first of these only.
  async shopFor(shop, q, day, once = false) {
    const t = plainTitle(q.title);
    const tries = [];
    if (q.isbn && shop !== "y") tries.push(`"${q.isbn}"`);
    tries.push(`"${t}" ${surname(q.author)}`.trim());
    if (q.isbn && shop === "y") tries.push(`"${q.isbn}"`);
    tries.push(`"${t}" ${shop === "a" ? "book" : "книга"}`);
    for (const query of once ? tries.slice(0, 1) : tries) {
      if (day.usd >= DAY_USD) return null;
      const got = await this.ask(shop, q, query, day);
      if (!got) continue;
      let u;
      try {
        u = new URL(got.url);
      } catch {
        continue;
      }
      if (!u.hostname.replace(/^www\./, "").endsWith(SHOPS[shop].domain) || CHECK[shop](u, got.title, q)) continue;
      return [tidy(shop, got.url), FORMAT[shop](got.url, got.title)];
    }
    return null;
  }

  // Google Play by the Books API (free with a key): the edition with the same title and author that is sold to
  // Ukraine, its price in hryvnias; and an ISBN for the Amazon search.
  async play(q) {
    const p = new URLSearchParams({ q: `intitle:${plainTitle(q.title)}${q.author ? ` inauthor:${surname(q.author)}` : ""}`, country: "UA", maxResults: "10", ...(this.googleKey ? { key: this.googleKey } : {}) });
    const r = await this.fetchImpl(`https://www.googleapis.com/books/v1/volumes?${p}`, { signal: AbortSignal.timeout(10000) });
    const j = await r.json();
    if (j.error) throw new Error(`Google Books: ${j.error.message || r.status}`);
    const same = (j.items || []).filter((x) => titleFits(q.title, x.volumeInfo?.title || "") && (!q.author || surnameIn(q.author, (x.volumeInfo?.authors || []).join(" "))));
    const isbn = same.flatMap((x) => x.volumeInfo.industryIdentifiers || []).find((x) => x.type === "ISBN_13")?.identifier || "";
    const v = same.find((x) => x.saleInfo?.saleability === "FOR_SALE" && x.saleInfo.buyLink);
    const price = v?.saleInfo?.retailPrice?.currencyCode === "UAH" ? Math.round(v.saleInfo.retailPrice.amount) : "";
    return { link: v ? [v.saleInfo.buyLink, "e-book", price] : null, isbn };
  }

  // `task.have` = the links kept from the last search: those shops are not asked again.
  async one(task, day) {
    const found = {};
    const have = task.have || {};
    const shop = (s, q) => have[s] || this.shopFor(s, q, day, !!task.have);
    if (task.kind === "uk") {
      for (const s of ["y", "e"]) found[s] = await shop(s, task.q);
    } else {
      let q = task.q;
      try {
        const g = await this.play(q);
        found.p = g.link || have.p || null;
        if (g.isbn) q = { ...q, isbn: g.isbn };
      } catch (e) {
        this.err(e);
        found.p = have.p; // not asked: try Google again next time
      }
      found.a = await shop("a", q);
    }
    return found;
  }

  // The last error, kept for /agent/direct-links (the web process asks, the jobs process runs).
  err(e) {
    const m = String(e?.message || e).slice(0, 200);
    this.db.set("direct:err", `${new Date().toISOString().slice(0, 16)} ${m}`);
    return m;
  }

  async run({ limit = Infinity, now = kyivDay() } = {}) {
    if (this.running || !this.client) return null;
    if (this.db.get("direct:on") === "off") return null;
    this.running = true;
    const start = Date.now();
    const day = this.spent(now);
    let done = 0;
    let priced = 0;
    try {
      for (const id of this.priceQueue(now)) {
        if (priced >= limit || day.usd >= DAY_USD || Date.now() - start > PRICE_MS) break;
        const links = JSON.parse(this.db.get("direct:links") || "{}");
        const info = JSON.parse(this.db.get("direct:info") || "{}");
        const l = links[id];
        if (!l?.y) continue;
        try {
          if (!(await this.prices(id, l, info, day, now))) break;
        } catch (e) {
          const m = this.err(e);
          this.log(`direct: price ${id}: ${m}`);
          if (/rate|overloaded|429|529/i.test(m)) break;
          continue;
        }
        priced++;
        // The links again, now: the search below or another run may have written meanwhile.
        const fresh = JSON.parse(this.db.get("direct:links") || "{}");
        if (fresh[id]?.y?.[0] === l.y[0]) fresh[id] = { ...fresh[id], yf: l.yf, yfAt: l.yfAt };
        this.db.set("direct:links", JSON.stringify(fresh));
        this.db.set("direct:info", JSON.stringify(info));
        this.db.set("direct:day", JSON.stringify(day));
      }
      const queue = this.queue(now);
      for (const task of queue) {
        if (done >= limit || day.usd >= DAY_USD || Date.now() - start > RUN_MS) break;
        let found;
        try {
          found = await this.one(task, day);
        } catch (e) {
          const m = this.err(e);
          this.log(`direct: ${task.id}: ${m}`);
          if (/rate|overloaded|429|529/i.test(m)) break;
          continue;
        }
        if (day.usd >= DAY_USD && Object.values(found).some((v) => v === null)) break; // the cap cut it short: again tomorrow
        // Read again just before writing: the web process may have changed nothing, but a run can be long.
        const links = JSON.parse(this.db.get("direct:links") || "{}");
        const tried = JSON.parse(this.db.get("direct:tried") || "{}");
        const row = Object.fromEntries(Object.entries(found).filter(([, v]) => v));
        // A Yakaboo page found again keeps its formats' pages; a new one is looked at anew.
        if (row.y && links[task.id]?.y?.[0] === row.y[0]) Object.assign(row, { yf: links[task.id].yf, yfAt: links[task.id].yfAt });
        if (Object.keys(row).length) links[task.id] = row;
        else delete links[task.id];
        const all = Object.values(found).every((v) => v);
        tried[task.id] = [now, all ? "all" : Object.keys(found).filter((k) => found[k]).join(""), task.first || now];
        day.books++;
        done++;
        this.db.set("direct:links", JSON.stringify(links));
        this.db.set("direct:tried", JSON.stringify(tried));
        this.db.set("direct:day", JSON.stringify(day));
      }
      this.cache = null;
      if (done || priced) this.log(`direct: ${done} books, ${priced} priced, $${day.usd.toFixed(2)} today (${day.searches} searches)`);
      return done;
    } finally {
      this.running = false;
    }
  }

  // For /agent/direct-links: what is kept and how far it got.
  status(now = kyivDay()) {
    const links = JSON.parse(this.db.get("direct:links") || "{}");
    const tried = JSON.parse(this.db.get("direct:tried") || "{}");
    const per = { y: 0, e: 0, a: 0, p: 0 };
    for (const l of Object.values(links)) for (const k of Object.keys(l)) if (k in per) per[k]++;
    const q = this.queue(now);
    const info = Object.values(JSON.parse(this.db.get("direct:info") || "{}"));
    const prices = { pages: info.length, inStock: info.filter((i) => i[1] === "є").length, out: info.filter((i) => i[1] === "немає").length, formats: Object.values(links).filter((l) => l.yfAt).length, ebook: Object.values(links).filter((l) => l.yf?.["e-book"]).length, audio: Object.values(links).filter((l) => l.yf?.["аудіо"]).length, due: this.priceQueue(now).length };
    return { prices, on: this.db.get("direct:on") !== "off", key: !!this.googleKey, today: this.spent(now), tried: Object.keys(tried).length, withLinks: Object.keys(links).length, per, queue: q.length, next: q.slice(0, 5).map((t) => `${t.kind}: ${t.q.title}`), lastError: this.db.get("direct:err") || "" };
  }
}

module.exports = { DirectLinks, isUk, titleFits, CHECK, tidy, kyivDay };

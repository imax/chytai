// Search in what a reader wrote and asked about (Max, 2026-11-03: «я чатився з Клодом, і він мені щось пояснював
// про якогось генерала, то я хочу його знайти, навіть якщо цього генерала немає в назві книжки»): the notes and
// their thoughts, the questions about paper books and, once they are kept, the explanations in e-books.
// Every word of the query has to be there; the hit comes with a short piece of text around the first word.

// Same length in and out, so positions found in the folded text hold in the original.
const fold = (s) => String(s || "").toLowerCase().replace(/[’ʼ‘`´]/g, "'").replace(/ё/g, "е");
const plain = (s) => String(s || "").replace(/[*_#>`]+/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();

function words(q) {
  return [...new Set(fold(q).replace(/["«»]/g, " ").split(/\s+/).filter((w) => w.length >= 2))].slice(0, 6);
}

// The piece of text to show: about `size` characters around the first word found, cut at spaces.
function snippet(text, ws, size = 160) {
  const f = fold(text);
  let at = -1;
  for (const w of ws) {
    const i = f.indexOf(w);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return text.length > size ? `${text.slice(0, size).replace(/\s+\S*$/, "")}…` : text;
  let from = Math.max(0, at - Math.round(size / 3));
  let to = Math.min(text.length, from + size);
  if (from > 0) from = text.indexOf(" ", from) + 1 || from;
  if (to < text.length) to = text.lastIndexOf(" ", to) > at ? text.lastIndexOf(" ", to) : to;
  return `${from > 0 ? "…" : ""}${text.slice(from, to).trim()}${to < text.length ? "…" : ""}`;
}

// The parts of one thing found (a note: its passage and the thought; a talk: the passage, each question, each
// answer), the best one first: the one with the most query words, then the reader's own words.
function best(parts, ws) {
  const all = parts.map((p) => ({ ...p, text: plain(p.text) })).filter((p) => p.text);
  const joined = fold(all.map((p) => p.text).join("\n"));
  if (!ws.every((w) => joined.includes(w))) return null;
  let top = null;
  for (const p of all) {
    const f = fold(p.text);
    const n = ws.filter((w) => f.includes(w)).length;
    if (n && (!top || n > top.n)) top = { ...p, n };
  }
  return top && { field: top.field, text: snippet(top.text, ws) };
}

const MAX_HITS = 60;

// u: the reader's state (state.users[id]); books: the names of the reader's books, to leave out what was deleted.
function searchReader(u, query, books) {
  const ws = words(query);
  if (!ws.length) return [];
  const has = (name) => !books || books.has(name);
  const hits = [];
  for (const [book, list] of Object.entries(u.notes || {})) {
    if (!has(book)) continue;
    for (const n of list || []) {
      const m = best([{ field: "comment", text: n.comment }, { field: "text", text: n.text }], ws);
      if (m) hits.push({ kind: "note", book, id: n.id, cfi: n.cfi || "", posKey: n.posKey || "", where: n.chapter || "", at: n.createdAt || 0, quote: plain(n.text).slice(0, 200), ...m });
    }
  }
  // Talks with Claude: u.paperChats for paper books, u.chats for e-books (kept explanations).
  for (const [key, kind] of [["paperChats", "paperChat"], ["chats", "chat"]]) {
    for (const [book, list] of Object.entries(u[key] || {})) {
      if (!has(book) || !Array.isArray(list)) continue;
      for (const c of list) {
        if (!c || typeof c !== "object") continue;
        const turns = Array.isArray(c.turns) ? c.turns : [];
        const parts = [
          { field: "sel", text: c.sel || c.text || c.selection },
          ...turns.flatMap((t) => [{ field: "q", text: t?.q }, { field: "a", text: t?.a }]),
          // An explanation kept without turns: the answer alone.
          { field: "a", text: typeof c.answer === "string" ? c.answer : "" },
        ];
        const m = best(parts, ws);
        if (!m) continue;
        const first = plain(c.sel || c.text || c.selection || turns[0]?.q || "").slice(0, 200);
        hits.push({ kind, book, id: String(c.id || ""), cfi: c.cfi || "", posKey: c.posKey || "", where: c.chapter || (c.page ? `стор. ${c.page}` : ""), at: c.at || c.createdAt || 0, quote: first, ...m });
      }
    }
  }
  // Books named in explanations and in the text («Згадані книжки»), by title or author (bot №30, 2026-12-04:
  // the panel's search didn't find «Дні в Бурмі»). u.mentions: { book: [entry as /api/mentions gives it] }.
  for (const [book, list] of Object.entries(u.mentions || {})) {
    if (!has(book) || !Array.isArray(list)) continue;
    for (const e of list) {
      if (!e || e.gone || !e.title) continue;
      const m = best([{ field: "title", text: [e.title, e.cat?.title, e.orig].filter(Boolean).join(" · ") }, { field: "title", text: e.author || e.cat?.author || "" }], ws);
      if (!m) continue;
      const author = e.author || e.cat?.author || "";
      hits.push({ kind: "mention", book, id: String(e.id || ""), where: "", at: e.last || e.at || 0, quote: "", field: "title", text: `«${e.title}»${author ? ` · ${author}` : ""}`, mention: e });
    }
  }
  hits.sort((x, y) => (y.at || 0) - (x.at || 0));
  // Many explanations must not push the few mentioned books out.
  const ment = hits.filter((h) => h.kind === "mention").slice(0, 20);
  return [...hits.filter((h) => h.kind !== "mention").slice(0, MAX_HITS), ...ment];
}

// «За змістом» (Max 2026-12-14, variant Б of canvas PRPjxwt4tVgjLV1aHubkyS): when a reader's words are in none of their
// notes (a quote half remembered, or kept in another language: «диктатура» for «dictatorship»), Haiku reads the
// notes and the passages of their explanations and names the ones that mean it. The list goes first with a cache
// mark, so asking again within minutes reads it from the cache; the question goes after it.
const MEANING_MODEL = "claude-haiku-5-5";
const MEANING_CHARS = 300000; // the newest things first, up to about 100k tokens
const MEANING_MAX = 8;
const MEANING_PROMPT = `Ти шукаєш у збережених читачем нотатках і поясненнях. Нижче їхній список: кожен рядок починається ключем у квадратних дужках, далі книжка, місце і текст (часто англійською). Потім іде запит читача: він пам'ятає зміст, а не слова, і може писати іншою мовою, ніж текст.
Знайди рядки, які означають те, що читач шукає: та сама думка, образ, тема чи людина, хоч би й іншими словами чи іншою мовою. Найближчі перші, не більше ${MEANING_MAX}. Рядок лише зі спільним словом, але про інше, не бери. Нічого близького: порожній список.
Відповідай лише JSON: {"keys":["n3","c12"]}.`;
const PHOTO = /^(обведене на фото|сторінка з фото|фото сторінки)$/i;

// The lines Haiku reads and what each key stands for. titles: { book name: title } from the page.
function meaningCorpus(u, titles = {}) {
  const all = [];
  for (const [book, list] of Object.entries(u.notes || {})) {
    for (const n of list || []) {
      const text = plain(n?.text);
      if (!text) continue;
      const c = plain(n.comment);
      all.push({ kind: "note", book, n, at: n.createdAt || 0, line: `«${text.slice(0, 600)}»${c ? ` — думка: ${c.slice(0, 300)}` : ""}`, where: n.chapter || "" });
    }
  }
  for (const [key, kind] of [["paperChats", "paperChat"], ["chats", "chat"]]) {
    for (const [book, list] of Object.entries(u[key] || {})) {
      if (!Array.isArray(list)) continue;
      for (const c of list) {
        if (!c || typeof c !== "object") continue;
        const turns = Array.isArray(c.turns) ? c.turns : [];
        let sel = plain(c.sel || c.text || c.selection);
        if (PHOTO.test(sel)) sel = "";
        const q = plain(turns[0]?.q);
        const a = plain(turns[0]?.a || (typeof c.answer === "string" ? c.answer : ""));
        const line = [sel && `«${sel.slice(0, 300)}»`, q && `питання: ${q.slice(0, 200)}`, `пояснення: ${a.slice(0, sel ? 200 : 400)}`].filter(Boolean).join(" · ");
        all.push({ kind, book, n: c, at: c.at || c.createdAt || 0, line, where: c.chapter || (c.page ? `стор. ${c.page}` : "") });
      }
    }
  }
  all.sort((x, y) => (y.at || 0) - (x.at || 0));
  const keys = new Map();
  const lines = [];
  let size = 0;
  for (const it of all) {
    const key = `${it.kind === "note" ? "n" : "c"}${keys.size + 1}`;
    const t = String(titles[it.book.replace(/#reflow$/, "")] || "").slice(0, 120);
    const line = `[${key}] ${t || "книжка"}${it.where ? `, ${it.where}` : ""}: ${it.line.replace(/\s+/g, " ")}`;
    if (size + line.length > MEANING_CHARS) break;
    size += line.length + 1;
    keys.set(key, it);
    lines.push(line);
  }
  return { text: lines.join("\n"), keys };
}

// Hits in searchReader's shape, the best first; spend(usd) after the call.
async function searchMeaning(u, query, { titles, apiKey, spend = () => {} } = {}) {
  const q = String(query || "").trim().slice(0, 300);
  if (!q || !apiKey) return [];
  const { text, keys } = meaningCorpus(u, titles);
  if (!keys.size) return [];
  const Anthropic = require("@anthropic-ai/sdk");
  const { measure } = require("./aimeter");
  const m = await new Anthropic({ apiKey }).messages.create({
    model: MEANING_MODEL,
    // Haiku 5.5 thinks by default and the thinking counts toward max_tokens; a list of keys needs none.
    max_tokens: 400,
    thinking: { type: "disabled" },
    system: MEANING_PROMPT,
    messages: [{ role: "user", content: [{ type: "text", text, cache_control: { type: "ephemeral" } }, { type: "text", text: `Запит читача: ${q}` }] }],
  });
  spend(measure(m.model || MEANING_MODEL, m.usage).cost);
  const raw = (m.content || []).map((c) => c.text || "").join("");
  let got = [];
  try {
    got = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)).keys;
  } catch {}
  const ws = words(q);
  return [...new Set(Array.isArray(got) ? got.map(String) : [])].map((k) => keys.get(k)).filter(Boolean).slice(0, MEANING_MAX).map((it) => {
    const c = it.n;
    const base = { kind: it.kind, book: it.book, id: String(c.id || ""), cfi: c.cfi || "", posKey: c.posKey || "", where: it.where, at: it.at, meaning: true };
    if (it.kind === "note") return { ...base, quote: plain(c.text).slice(0, 200), field: "text", text: snippet(plain(c.text), ws, 260) };
    const turns = Array.isArray(c.turns) ? c.turns : [];
    const sel = plain(c.sel || c.text || c.selection);
    const a = plain(turns[0]?.a || (typeof c.answer === "string" ? c.answer : ""));
    return { ...base, quote: PHOTO.test(sel) ? "" : sel.slice(0, 200), field: "a", text: snippet(a, ws, 200) };
  });
}

module.exports = { searchReader, searchMeaning, meaningCorpus, words, fold };

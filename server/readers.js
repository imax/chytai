// What earlier readers of a book had explained, for the next one (Max 2026-12-02, «Сліди читачів», canvas
// J5QupeJmS1Kn2JE9xj3KmP: variant Г, then iterations 2–3): no commentary, no questions.
// - «Покажчик»: an alphabetical index of people, places, events, terms and phrases the explanations touch, each with a
//   few words and where in the book (a chapter or a page; a tap in the book goes there). A free-shelf book adds its
//   «Словничок» names, found in the chapters by their forms.
// - «Ще почитати»: the books the explanations talk about, one list (named, hinted or brought in alike), the catalog's
//   with covers, one a row with a why (Max 2026-12-03); on the site's book page too (web: reader_more).
// - In the text: the passages others asked about, tinted like Kindle's popular highlights; a tap shows the kept
//   answer (the first turn only, never who asked; a typed question only when Haiku finds it worth sharing, rewritten
//   neutral). «Аа» → «Пояснення читачів» turns it off.
// One Opus call a book once it has MIN explanations (first turns, all readers of the same text: the «Про книжку» key),
// again when they grew by a fifth. Kept in DATA_DIR/readers/<key>.json, unused UNUSED_DAYS → gone. Never what happens
// later: the page gets only the places up to where the reader is.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const JSZip = require("jszip");
const Anthropic = require("@anthropic-ai/sdk");
const { measure } = require("./aimeter");

const MODEL = "claude-opus-5-5";
const FILTER_MODEL = "claude-haiku-5-5";
const V = 2; // a book built with an older prompt is built again (2: a why for each book, Max 2026-12-03)
const MIN = 15; // explanations a book needs
const GROW = 1.2; // built again when there are a fifth more
const AGAIN_DAYS = 3;
const UNUSED_DAYS = 180;
const ANSWER_MAX = 1500; // characters of an answer Opus reads
const KEPT_MAX = 4000; // characters of an answer kept for the card

const SYSTEM = `You get the explanations readers of one book asked an AI for while reading it, numbered: where (chapter or page), the passage they marked, the reader's own question if they typed one, and the AI's answer.
Build two things for the next reader, like the back matter of a good edition. Use only what the answers say; add no facts of your own. Ukrainian, plain words, no Russian.
Answer JSON only:
{"index": [{"name": "an entry as the index at the back of a book lists it: a person (Surname, Name), a place, an event, a term, or a memorable phrase of the book", "line": "≤ 8 words that help to recognise it: who or what it is", "n": [numbers of the explanations where it comes up, at most 6, the earliest first]}],
 "books": [{"title": "as usually titled in Ukrainian (the original title if it has no Ukrainian one)", "author": "first name and surname in Ukrainian, or \\"\\"", "orig": "the original title when not Ukrainian, else \\"\\"", "why": "why it is here: ≤ 14 words, how this book is linked to the book being read, as the answers say", "n": [numbers, at most 4]}]}
- index: every person, place, event, term and phrase a reader could later want to find again, up to 150; one entry per thing (no duplicates under two names). Never an ordinary word only explained for its meaning. A light read whose answers only explain words gets an empty index.
- books: every book, essay, poem, scripture or written work the answers talk about, whether the passage names it, hints at it or the answer brought it in. Never the book being read. Never a work by a Russian author. Most closely linked first.
- why: a plain clause without the book's own title, in the manner of «з неї епіграф роману», «на неї відповідає герой у сцені суперечки», «звідти образ, який автор переносить у наш час». Never «варто прочитати», never praise.
- A line or a why says who or what, never what happens later in the book being read or how anything ends.`;

const FILTER = `Each line is a question a reader typed while reading a book, with the passage and the start of the AI's answer.
Decide for each whether another reader of the same book would want to see this question with its answer, without the asker's name.
Answer JSON only: {"r": [{"i": n, "share": true|false, "q": "if share: the question rewritten neutral and short (≤ 10 words), Ukrainian, keeping its sense; else \\"\\""}]}
- Not shared: an emotion or joke with no question («Жесть», «nice»); about the asker's own life, work, people they know, or their opinions of politicians today; a question that makes no sense without the passage when the answer can't stand on its own.
- Shared: a question about facts, words, history, references, meaning.`;

const json = (text) => {
  const s = String(text || "");
  return JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1));
};
const textOf = (m) => m.content.filter((c) => c.type === "text").map((c) => c.text).join("");
const line = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
const norm = (s) => String(s || "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// A CFI as numbers to compare: epubcfi(/6/14!/4/2,/1:0,/1:9) → [6, 14, 4, 2, 1, 0]; the step after 6 is the spine's.
function cfiKey(cfi) {
  const m = /^epubcfi\((.*)\)$/.exec(String(cfi || ""));
  if (!m) return null;
  const parts = m[1].replace(/\[[^\]]*\]/g, "").split(",");
  const at = parts[0] + (parts.length > 2 ? parts[1] : "");
  const nums = at.split(/[/!:~@]/).filter((s) => /^\d+$/.test(s)).map(Number);
  return nums.length >= 2 ? nums : null;
}
function cfiCmp(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

// The EPUB's spine (file names in order) and its table of contents' labels by file, for the «Словничок» names'
// chapters and the labels of places.
async function tocOf(file) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const container = await zip.file("META-INF/container.xml")?.async("string");
  const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
  const opf = (opfPath && (await zip.file(opfPath)?.async("string"))) || "";
  const base = opfPath?.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const items = [...opf.matchAll(/<(?:opf:)?item\b[^>]*>/g)].map((m) => {
    const attr = (name) => m[0].match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] || "";
    return { id: attr("id"), href: decodeURIComponent(attr("href")), type: attr("media-type"), props: attr("properties") };
  });
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const spine = [...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map((m) => byId[m[1]]?.href || "");
  const labels = {};
  const clean = (s) => line(String(s).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&"), 80);
  const put = (href, label) => {
    const f = path.posix.basename(decodeURIComponent(String(href).split("#")[0]));
    if (f && label && !labels[f]) labels[f] = label;
  };
  const nav = items.find((i) => i.props.split(/\s+/).includes("nav"));
  const ncx = items.find((i) => i.type === "application/x-dtbncx+xml");
  if (nav) {
    const html = (await zip.file(base + nav.href)?.async("string")) || "";
    for (const m of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) put(m[1], clean(m[2]));
  } else if (ncx) {
    const x = (await zip.file(base + ncx.href)?.async("string")) || "";
    for (const m of x.matchAll(/<navLabel>\s*<text>([\s\S]*?)<\/text>[\s\S]*?<content[^>]*src="([^"]+)"/g)) put(m[2], clean(m[1]));
  }
  return { spine, labels, label: (href) => labels[path.posix.basename(String(href || ""))] || "" };
}

class Readers {
  constructor({ dir, apiKey, match }) {
    this.dir = dir;
    this.apiKey = apiKey;
    this.match = match; // (title, author, orig) → the catalog's book or null
    this.running = null; // key being built
    this.failed = new Map(); // key -> time: not again for a day
    fs.mkdirSync(dir, { recursive: true });
  }
  file(key) {
    return path.join(this.dir, `${key}.json`);
  }
  read(key, touch = true) {
    try {
      const f = this.file(key);
      const r = JSON.parse(fs.readFileSync(f, "utf8"));
      if (touch && Date.now() - fs.statSync(f).mtimeMs > 86400000) fs.utimesSync(f, new Date(), new Date());
      return r;
    } catch {
      return null;
    }
  }
  write(r) {
    const f = this.file(r.key);
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(r));
    fs.renameSync(`${f}.tmp`, f);
  }
  cleanup() {
    let gone = 0;
    for (const n of fs.readdirSync(this.dir)) {
      try {
        const f = path.join(this.dir, n);
        if (Date.now() - fs.statSync(f).mtimeMs > UNUSED_DAYS * 86400000) fs.unlinkSync(f), gone++;
      } catch {}
    }
    return gone;
  }
  // Whether a book's explanations (a group: { key, items }) need a build now.
  due(g) {
    if (g.items.length < MIN) return false;
    if (this.failed.get(g.key) > Date.now() - 86400000) return false;
    const r = this.read(g.key, false);
    if (!r || r.v !== V) return true;
    return g.items.length >= r.n * GROW && g.items.length - r.n >= 5 && Date.now() - r.at > AGAIN_DAYS * 86400000;
  }
  client() {
    return new Anthropic({ apiKey: this.apiKey });
  }

  // g: { key, kind: "epub" | "paper", title, author, file (an EPUB of that text), names ({ form: [about, full] } of
  // a free-shelf book, or null), items: [{ id, cfi, chapter, page, sel, q, a }] }. `spend(usd)` after each call.
  async build(g, { spend = () => {} } = {}) {
    if (this.running) return false;
    this.running = g.key;
    try {
      await this.make(g, spend);
      return true;
    } catch (err) {
      this.failed.set(g.key, Date.now());
      throw err;
    } finally {
      this.running = null;
    }
  }
  async make(g, spend) {
    const toc = g.file ? await tocOf(g.file).catch(() => null) : null;
    const items = [...g.items].sort((a, b) => (g.kind === "paper" ? (a.page || 0) - (b.page || 0) : cfiCmp(cfiKey(a.cfi) || [0], cfiKey(b.cfi) || [0])));
    const whereOf = (x) => (g.kind === "paper" ? (x.page ? `стор. ${x.page}` : "") : x.chapter || toc?.label(toc.spine[(cfiKey(x.cfi)?.[1] || 0) / 2 - 1]) || "");
    const body = items
      .map((x, i) => [`[${i + 1}] ${whereOf(x)}`, x.sel && `Уривок: ${line(x.sel, 400)}`, x.q && `Питання читача: ${line(x.q, 300)}`, `Відповідь: ${line(x.a, ANSWER_MAX)}`].filter(Boolean).join("\n"))
      .join("\n\n---\n\n");
    const m = await this.client()
      .messages.stream({ model: MODEL, max_tokens: 32000, system: SYSTEM, messages: [{ role: "user", content: `Книжка: «${g.title}»${g.author ? `, ${g.author}` : ""}\n\n${body}` }] })
      .finalMessage();
    let cost = measure(m.model, m.usage).cost;
    spend(cost);
    const a = json(textOf(m));

    // A typed question goes with its answer only when Haiku finds it worth sharing, rewritten neutral.
    const asked = items.map((x, i) => ({ x, i })).filter(({ x }) => x.q);
    const shared = new Map(); // item index -> neutral question
    for (let s = 0; s < asked.length; s += 45) {
      const part = asked.slice(s, s + 45);
      const user = part.map(({ x, i }) => `${i}. Питання: ${line(x.q, 300)} | Уривок: ${line(x.sel, 160)} | Відповідь: ${line(x.a, 200)}`).join("\n");
      const f = await this.client().messages.create({ model: FILTER_MODEL, max_tokens: 6000, system: FILTER, messages: [{ role: "user", content: user }] });
      const c = measure(f.model, f.usage).cost;
      spend(c);
      cost += c;
      for (const r of json(textOf(f)).r || []) if (r.share && line(r.q, 120)) shared.set(Number(r.i), line(r.q, 120));
    }

    // Places: a chapter (its first explanation's CFI) of an EPUB, a page of a paper book.
    const placeOf = (x) => {
      if (g.kind === "paper") return x.page ? { p: x.page } : null;
      const k = cfiKey(x.cfi);
      return k ? { cfi: x.cfi, s: k[1], c: line(whereOf(x), 60) } : null;
    };
    const placesOf = (ns) => {
      const out = [];
      for (const n of (Array.isArray(ns) ? ns : []).map(Number)) {
        const x = items[n - 1];
        const p = x && placeOf(x);
        if (!p) continue;
        const same = out.find((o) => (g.kind === "paper" ? o.p === p.p : o.c && o.c === p.c));
        if (same) {
          if (p.cfi && cfiCmp(cfiKey(p.cfi), cfiKey(same.cfi)) < 0) same.cfi = p.cfi;
          continue;
        }
        out.push(p);
      }
      return out;
    };
    let index = (a.index || []).map((e) => ({ name: line(e.name, 80), line: line(e.line, 90), at: placesOf(e.n) })).filter((e) => e.name && e.at.length);
    // A free-shelf book's «Словничок» names: every chapter where one of their forms is, added to the same entry.
    if (g.names && toc && g.chapters) index = withNames(index, g.names, g.chapters, toc);
    const sortKey = (p) => (g.kind === "paper" ? [p.p] : cfiKey(p.cfi) || [6, p.s]);
    for (const e of index) e.at.sort((x, y) => cfiCmp(sortKey(x), sortKey(y)));
    index.sort((x, y) => x.name.replace(/^[«"„]/, "").localeCompare(y.name.replace(/^[«"„]/, ""), "uk"));

    const books = [];
    for (const b of a.books || []) {
      const title = line(b.title, 160);
      if (!title || books.some((o) => norm(o.title) === norm(title))) continue;
      let cat = null;
      try {
        cat = (await this.match(title, line(b.author, 100), line(b.orig, 160))) || null;
      } catch {}
      // With no author, only the very title («Апокаліпсис» is not «Апокаліпсиса не буде»).
      if (cat && !line(b.author, 100) && norm(cat.title) !== norm(title)) cat = null;
      books.push({ title, author: line(b.author, 100), orig: line(b.orig, 160), why: line(b.why, 140), at: placesOf(b.n), cat });
    }

    // The passages, for the text: an EPUB's only (a paper book has no text to tint).
    const marks =
      g.kind === "epub"
        ? items
            .map((x, i) => ({ x, i }))
            .filter(({ x, i }) => x.cfi && x.a && (!x.q || shared.has(i)))
            .map(({ x, i }) => ({ id: x.id, acct: x.acct, cfi: x.cfi, sel: line(x.sel, 300), q: shared.get(i) || "", a: String(x.a).slice(0, KEPT_MAX), c: line(whereOf(x), 60) }))
        : [];
    this.write({ key: g.key, v: V, kind: g.kind, title: g.title, author: g.author, n: g.items.length, at: Date.now(), cost: Math.round(cost * 10000) / 10000, index, books, marks });
    return true;
  }
}

// The «Словничок» names ({ form: [about, full name] }) as index entries, each with the chapters its forms are in;
// a name the index has already (same first word) gets those chapters added. chapters: [{ href, text }].
function withNames(index, names, chapters, toc) {
  const people = new Map(); // full name -> { about, forms }
  for (const [form, v] of Object.entries(names || {})) {
    const [about, full] = Array.isArray(v) ? v : [v, form];
    const k = line(full || form, 80);
    const p = people.get(k) || { about: line(about, 90), forms: new Set() };
    p.forms.add(form);
    people.set(k, p);
  }
  const spineStep = (href) => {
    const i = toc.spine.findIndex((h) => h && (h === href || h.endsWith(`/${href}`) || href.endsWith(`/${h}`)));
    return i < 0 ? null : (i + 1) * 2;
  };
  const out = index.map((e) => ({ ...e, at: [...e.at] }));
  const PLACE = /місто|містечк|село|річк|гора|поле|урочищ|монастир|церкв|острів|край|земл|степ|озеро|майдан|вулиц/;
  for (const [full, p] of people) {
    // The forms come lowercased; a match counts only with a capital in it («шрам» on a face is not Шрам).
    const re = new RegExp(`(?<![\\p{L}\\p{M}])(?:${[...p.forms].map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{M}])`, "giu");
    const at = [];
    for (const ch of chapters) {
      if (![...ch.text.matchAll(re)].some((m) => /\p{Lu}/u.test(m[0]))) continue;
      const s = spineStep(ch.href);
      if (s) at.push({ s, h: ch.href, c: toc.label(ch.href) || "" });
    }
    if (!at.length) continue;
    // A person as an index lists one: «Шрам, Іван».
    const w = full.split(" ");
    const name = w.length === 2 && w.every((x) => /^\p{Lu}/u.test(x)) && !PLACE.test(p.about.split(" ").slice(0, 2).join(" ")) ? `${w[1]}, ${w[0]}` : full;
    const head = norm(name.split(",")[0]);
    const same = out.find((e) => norm(e.name) === norm(name) || norm(e.name) === norm(full) || norm(e.name.split(",")[0]) === head || (!head.includes(" ") && norm(e.name).split(" ")[0] === head));
    if (same) {
      for (const a of at) if (!same.at.some((o) => o.s === a.s)) same.at.push(a);
      continue;
    }
    out.push({ name, line: p.about, at });
  }
  return out;
}

// What the page gets: the index and books up to where the reader is (pos: a CFI's key, a page, or `all`).
function forReader(r, { pos = null, page = null, all = false } = {}) {
  const reached = (p) => {
    if (all) return true;
    if (r.kind === "paper") return page != null && p.p != null && p.p <= page;
    if (!pos) return false;
    if (p.cfi) return cfiCmp(cfiKey(p.cfi) || [0], pos) <= 0;
    return p.s != null && p.s <= pos[1];
  };
  const index = r.index.map((e) => ({ name: e.name, line: e.line, at: e.at.filter(reached).map(({ cfi, h, c, p }) => ({ cfi, h, c, p })) })).filter((e) => e.at.length);
  const books = r.books.filter((b) => !b.at.length || b.at.some(reached)).map(({ title, author, orig, why, cat }) => ({ title, author, orig, why: why || "", cat }));
  return { kind: r.kind, total: r.index.length, index, books };
}

module.exports = { Readers, forReader, cfiKey, cfiCmp, tocOf, withNames, MIN };

// «Про книжку» that helps to read (Max 2026-11-18, «Level up your reading»): for a book, what it is and why it is
// worth reading (Opus, once a book, made when the book or «Про книжку» first opens). «Перед главою» (chapter notes,
// 2026-11-19) was taken out on 2026-12-13 (Max); «Що було досі» (server/recap.js) uses the pieces below.
//
// A chapter is a file of the book's spine; a long one is cut into pieces of PIECE characters. Everything is kept by
// the book's text (same file = same answer, whoever reads it): DATA_DIR/guide/<key>.json
// { key, before, sums, sofar }. A file not used for 180 days goes.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const Anthropic = require("@anthropic-ai/sdk");
const { partsOf } = require("./glossary");
const { epubParts } = require("./content");
const { measure } = require("./aimeter");

const BEFORE_MODEL = "claude-opus-5-5";
const PIECE = 24000; // characters: a longer chapter gets notes for each piece
const UNUSED_DAYS = 180;
const PAGE = 1800; // characters of a printed page

const BEFORE = `A reader is about to start a book that may feel hard. Below are its title, author, the publisher's description if there is one, and its opening.
Answer in Ukrainian whatever the book's language, in plain everyday words, as a friend who knows books would. No spoilers: nothing past the first chapter.
If you know this book, use what you know about it; if you don't, judge only from the opening and never invent facts about the author, the year or the book.
Speak about the book, never about the reader: no «ви», no advice how to read it, no «не бійтеся», no «зверніть увагу». Plain statements.
A paper book comes without its opening: then answer from what you know and the description; if you know neither the book nor have a description, answer {"about": ""}.
Answer with JSON only:
{"about": "2–3 short sentences: what kind of book it is, who wrote it and when if you know, when and where it takes place", "worth": "1–2 short sentences: what is interesting in it and makes it worth reading (its people, language, idea, its place in literature, why it still matters); nothing the first part already says"}`;
// v2 (Max 2026-11-20): «Про книжку» + «Чому варто читати»; «Як читати», the level and pages went (condescending). A v1 answer
// ({why, how}) shows its `why` as «Про книжку» while the book's v2 is made.
const BEFORE_V = 2;


const json = (text) => {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  if (!m) throw new Error("no JSON in the answer");
  return JSON.parse(m[0]);
};
const textOf = (m) => m.content.filter((c) => c.type === "text").map((c) => c.text).join("");
const line = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
const flat = (s) => s.replace(/\s+/g, " ").trim();
// Without stress marks («ве́рхи»): the page's first words and the book's text compare equal.
const plain = (s) => String(s).normalize("NFD").replace(/\u0301/g, "").normalize("NFC");

class Guide {
  constructor({ dir, apiKey }) {
    this.dir = dir;
    this.apiKey = apiKey;
    this.running = new Map(); // key -> { what, done, of, error }
    this.failed = new Map(); // key + what -> time: not again for 10 minutes
    this.unitsKept = new Map(); // file -> { mtime, units }
    fs.mkdirSync(dir, { recursive: true });
  }
  file(key) {
    return path.join(this.dir, `${key}.json`);
  }
  read(key) {
    try {
      const f = this.file(key);
      const g = JSON.parse(fs.readFileSync(f, "utf8"));
      // Used: the cleanup counts from the last day a reader asked.
      const t = fs.statSync(f).mtimeMs;
      if (Date.now() - t > 86400000) fs.utimesSync(f, new Date(), new Date());
      return g;
    } catch {
      return null;
    }
  }
  write(g) {
    delete g.intros; // «Перед главою»'s notes (taken out 2026-12-13) and the recap's of before 2026-11-19
    delete g.recaps;
    delete g.parts;
    const f = this.file(g.key);
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(g));
    fs.renameSync(`${f}.tmp`, f);
  }
  // Files no reader asked for in UNUSED_DAYS.
  cleanup() {
    let gone = 0;
    for (const n of fs.readdirSync(this.dir)) {
      const f = path.join(this.dir, n);
      try {
        if (Date.now() - fs.statSync(f).mtimeMs > UNUSED_DAYS * 86400000) fs.unlinkSync(f), gone++;
      } catch {}
    }
    return gone;
  }

  // The book's key: its text, so the same file is one guide for every reader who has it.
  async book(file) {
    const p = await partsOf(file);
    if (!p.parts.length) return null;
    const key = crypto.createHash("sha1").update(`${p.total}\n${p.parts[0].slice(0, 4000)}\n${p.parts.at(-1).slice(-2000)}`).digest("hex").slice(0, 24);
    return { ...p, key };
  }

  // The book's chapters as the notes see them: each spine file with its href, cut into pieces of PIECE characters
  // at a sentence's end. Kept for the last few files read (the same as the glossary's parts).
  async units(file) {
    const mtime = fs.statSync(file).mtimeMs;
    const kept = this.unitsKept.get(file);
    if (kept?.mtime === mtime) return kept.units;
    const { chapters, hrefs, meta } = await epubParts(fs.readFileSync(file));
    const units = [];
    units.meta = meta;
    let at = 0;
    chapters.forEach((raw, ch) => {
      const text = plain(raw);
      let from = 0;
      let piece = 0;
      while (from < text.length) {
        let end = Math.min(text.length, from + PIECE);
        if (end < text.length) {
          const cut = Math.max(text.lastIndexOf(". ", end), text.lastIndexOf("! ", end), text.lastIndexOf("? ", end));
          if (cut > from + PIECE / 2) end = cut + 1;
          if (text.length - end < PIECE / 4) end = text.length; // no short tail of its own
        }
        units.push({ ch, piece, href: hrefs?.[ch] || "", text: text.slice(from, end), start: at + from });
        from = end;
        piece++;
      }
      at += text.length;
    });
    if (this.unitsKept.size > 8) this.unitsKept.delete(this.unitsKept.keys().next().value);
    this.unitsKept.set(file, { mtime, units });
    return units;
  }

  // Which piece the reader is in: the chapter's file (the page's href), then the page's first words in it; without
  // the href, the first words near the percentage, else the percentage.
  find(units, { href, snip, pct }) {
    const total = units.length ? units.at(-1).start + units.at(-1).text.length : 0;
    const s = flat(plain(String(snip || ""))).slice(0, 60);
    const name = decodeURIComponent(String(href || "").split("#")[0]).replace(/^\.?\//, "");
    let pool = name ? units.filter((u) => u.href && (u.href === name || u.href.endsWith(`/${name}`) || name.endsWith(`/${u.href}`))) : [];
    if (!pool.length) {
      if (!Number.isFinite(pct)) return null;
      const guess = (Math.min(100, Math.max(0, pct)) / 100) * total;
      pool = units.filter((u) => u.start + u.text.length > guess - total * 0.08 && u.start < guess + total * 0.08);
      if (!pool.length) return units.find((u) => u.start + u.text.length > guess) || units.at(-1) || null;
      if (s.length < 20) return pool.find((u) => u.start + u.text.length > guess) || pool[0];
    }
    if (pool.length > 1 && s.length >= 20) {
      const hit = pool.find((u) => flat(u.text).includes(s));
      if (hit) return hit;
    }
    return pool[0];
  }

  // What «Про книжку» shows: { pages, before, building, capped, error }; «Перед читанням» is made the first time.
  async get(file, { title, authors, blurb, allow = () => true, spend = () => {} }) {
    const p = await this.book(file);
    if (!p) return { none: true };
    const g = this.read(p.key) || { key: p.key };
    const out = { pages: Math.max(1, Math.round(p.total / PAGE)), before: g.before || null };
    if (g.before?.v === BEFORE_V || !this.apiKey) return out;
    const run = this.busy(p.key, "before");
    if (run) return { ...out, building: run };
    if (!this.may(p.key, "before")) return { ...out, error: true };
    if (!allow()) return { ...out, capped: true };
    this.start(p.key, "before", 1, () => this.makeBefore(p, { title, authors, blurb, spend }));
    return { ...out, building: { what: "before", done: 0, of: 1 } };
  }

  // A paper book (Max 2026-11-20): no text, so the same answer from its title, author and the site's description,
  // kept by title + author (one for every reader of that book).
  async paper({ title, authors, blurb, allow = () => true, spend = () => {} }) {
    const key = paperKey(title, authors);
    if (!key) return { none: true };
    const g = this.read(key) || { key };
    const out = { before: g.before || null };
    if (g.before?.v === BEFORE_V || g.before?.none || !this.apiKey) return out.before?.none ? { none: true } : out;
    const run = this.busy(key, "before");
    if (run) return { ...out, building: run };
    if (!this.may(key, "before")) return { ...out, error: true };
    if (!allow()) return { ...out, capped: true };
    this.start(key, "before", 1, () => this.makeBefore({ key, paper: true }, { title, authors, blurb, spend }));
    return { ...out, building: { what: "before", done: 0, of: 1 } };
  }

  busy(key, what) {
    const run = this.running.get(`${key}:${what}`);
    return run && !run.done ? { what, done: run.n, of: run.of } : null;
  }
  may(key, what) {
    const t = this.failed.get(`${key}:${what}`);
    return !t || Date.now() - t > 600000;
  }
  start(key, what, of, work) {
    const run = { n: 0, of, done: false };
    const id = `${key}:${what}`;
    this.running.set(id, run);
    work(run)
      .catch((err) => {
        run.error = err.message;
        this.failed.set(id, Date.now());
        console.error(`guide ${what} ${key}: ${err.message}`);
      })
      .finally(() => {
        run.done = true;
        if (this.failed.size > 500) this.failed.clear();
        setTimeout(() => this.running.get(id) === run && this.running.delete(id), 60000);
      });
  }
  client() {
    return new Anthropic({ apiKey: this.apiKey });
  }

  async makeBefore(p, { title, authors, blurb, spend }) {
    blurb = typeof blurb === "function" ? await blurb().catch(() => "") : blurb;
    const head = [`Назва: ${title || "?"}`, `Автор: ${(authors || []).join(", ") || "?"}`, blurb ? `Опис видавця: ${line(blurb, 1500)}` : "", p.paper ? "Паперова книжка, тексту немає." : `Обсяг: близько ${Math.round(p.total / PAGE)} сторінок`].filter(Boolean).join("\n");
    const m = await this.client().messages.create({
      model: BEFORE_MODEL,
      max_tokens: 2000,
      system: BEFORE,
      messages: [{ role: "user", content: p.paper ? head : `${head}\n\nПочаток книжки:\n${p.parts[0].slice(0, 12000)}` }],
      output_config: { effort: "low" },
    });
    spend(measure(m.model, m.usage).cost);
    const a = json(textOf(m));
    const before = { v: BEFORE_V, about: line(a.about, 700), worth: line(a.worth, 500), at: new Date().toISOString() };
    const g = this.read(p.key) || { key: p.key };
    // A paper book the model doesn't know: kept as «nothing», so it isn't asked again; the site's description shows.
    if (!before.about && p.paper) return this.write({ ...g, before: { v: BEFORE_V, none: true, at: before.at } });
    if (!before.about) throw new Error("empty answer");
    g.before = before;
    this.write(g);
  }

}

// A paper book's key: its title and authors (one guide, and one «Покажчик», for every reader of that book).
function paperKey(title, authors) {
  const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!norm(title)) return null;
  return `p${crypto.createHash("sha1").update(`${norm(title)}\n${norm((authors || []).join(" "))}`).digest("hex").slice(0, 23)}`;
}

module.exports = { Guide, BEFORE, PIECE, paperKey };

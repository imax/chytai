// «Згадані книжки» (Max 2026-11-26, variants А + 1 of canvas Tr7MtCsSnwRHxpKUgyDuTS): the books a reader met while
// reading, kept so they don't get lost.
// - In explanations: Opus writes a work's title as a link, [«Уліссі»](book:Джеймс Джойс|Улісс) (src/ai.js); the link
//   text keeps the sentence's case, the target carries the author and the title in the nominative. The page turns
//   it into a tappable title; a kept explanation's links go into the reader's list when it is saved.
//   Explanations from before the links: Haiku finds the titles once (`fromChats`, the backfill) and keeps where they
//   are in the answer (`q`), so the page can make them tappable too without touching the kept text.
// - In the book's text: Haiku reads a chapter once for every reader of the same file (`chapter`, pieces of the
//   bookguide.js units), kept by the book's text in DATA_DIR/mentions/text/<key>.json; the page underlines the
//   first place of each title in the chapter; a chapter opened = its titles go into the reader's list.
// - The catalog: the site's /api/reader-find by title and author, one answer a title kept for everyone
//   (DATA_DIR/mentions/cat.json, CAT_MAX titles, the oldest go).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const Anthropic = require("@anthropic-ai/sdk");
const { measure } = require("./aimeter");

const MODEL = "claude-haiku-5-5";
const TEXT_V = 1; // a chapter read with an older prompt is read again
const CAT_MAX = 20000;
const CAT_DAYS = 7; // a title not in the catalog is asked again after this
const CARD_AGAIN_MS = 3600000; // a card's tap asks the catalog again for a title it lacked longer ago than this
const THUMB = /\/t\/\d+\//; // the site's cover copies (readerCover in web/server.js)
const UNUSED_DAYS = 180;

// [label](book:Author|Title) or [label](book:Author): the label, the author, the title (the label without quotes when
// the target has none).
const LINK = /\[([^\]\n]{1,200})\]\(book:([^)\n]{0,300})\)/g;
const unquote = (s) => String(s || "").replace(/^[\s«“"„*_]+|[\s»”"*_.,;:!?]+$/g, "").trim();
function parseLinks(text) {
  const out = [];
  for (const m of String(text || "").matchAll(LINK)) {
    const [author, title] = m[2].split("|");
    const t = unquote(title || m[1]);
    if (t) out.push({ label: m[1], title: t.slice(0, 200), author: String(author || "").trim().slice(0, 120) });
  }
  return out;
}
// The text with the links as their plain words (excerpts, search, what goes to the site).
const strip = (text) => String(text || "").replace(LINK, "$1");

const norm = (s) => String(s || "").normalize("NFC").toLowerCase().replace(/ё/g, "е").replace(/ґ/g, "г").replace(/['’ʼ`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const surname = (a) => norm(a).split(" ").filter((w) => w.length > 1).pop() || "";
// A catalog book for a title `t` by an author whose surname is `sn`: the same title, its head before «.»/«:»/«(»,
// or (with an author named) a title that starts with ours. With no author only the whole title: «Біблія» is not
// «Біблія комедії» (bot №38, 2026-12-06).
function fitsTitle(b, t, sn) {
  const bt = norm(b.title);
  const head = norm(String(b.title || "").split(/[.:(]/)[0]);
  const nt = norm(t);
  if (!nt || !(bt === nt || head === nt || (sn && nt.length >= 6 && bt.startsWith(nt)))) return false;
  return !sn || authorFits(b.author, sn);
}
// The same book under a subtitle written a little differently (bot №17, 2026-12-25: «Темний шлях: Структура війни і
// піднесення Заходу» on the cover, «Темний шлях. Структура війни та піднесення Заходу» in the catalog): the same
// author, the same name before «:»/«.», and at least half of the subtitle's words.
const splitTitle = (t) => {
  const m = String(t || "").match(/^([^.:]+)[.:]\s+(.+)$/s);
  return m ? { head: norm(m[1]), tail: norm(m[2]).split(" ").filter((w) => w.length > 2) } : null;
};
function fitsSubtitle(b, t, sn) {
  const x = splitTitle(b.title);
  const y = splitTitle(t);
  if (!sn || !x || !y || x.head !== y.head || !y.tail.length || !authorFits(b.author, sn)) return false;
  return y.tail.filter((w) => x.tail.includes(w)).length * 2 >= Math.max(x.tail.length, y.tail.length);
}
// A title printed in capitals on a cover: two words of it or more, or all of it.
const shouted = (t) => /(^|[^\p{L}])\p{Lu}{2,}[^\p{L}]+\p{Lu}{2,}($|[^\p{L}])/u.test(String(t || "")) || (/\p{Lu}{4,}/u.test(String(t || "")) && !/\p{Ll}/u.test(String(t || "")));
const authorFits = (a, sn) => norm(a).split(" ").some((w) => w === sn || (sn.length > 4 && w.startsWith(sn.slice(0, -2))));
// One title by one author: «Улісс» by Джойс and «Улісс» of Joyce's are one; the same title by two authors two.
const keyOf = (title, author) => crypto.createHash("sha1").update(`${norm(title)}|${surname(author)}`).digest("hex").slice(0, 16);

const TEXT_PROMPT = `You read a passage of a book and list the written works it names by their title: books, novels, poems, plays, essays, treatises, scriptures, stories, articles, long poems, collections.
Only works named by their title (with or without quotation marks). Not a work only described («його перший роман»), not authors alone, not characters, places, films, songs, operas, paintings, newspapers or journals, not chapter titles of the book itself. Never the book being read (its title is given).
For each work once:
- "q": the title exactly as the passage writes it the first time, letter for letter, in its case form, without the quotation marks around it («Уліссі» → Уліссі);
- "title": the work's usual title in Ukrainian in the nominative case («Улісс»); the original when there is no Ukrainian one;
- "author": its author in Ukrainian (first name and surname), or "" when you don't know;
- "orig": the original title when the work is not Ukrainian, else "".
Answer with JSON only: {"books": [{"q": "...", "title": "...", "author": "...", "orig": "..."}]}. No works: {"books": []}.`;

const CHATS_PROMPT = `Below are explanations a reading companion gave a reader, numbered. In each, find the written works it names by their title: books, novels, poems, plays, essays, treatises, scriptures, stories, long poems, collections.
Only works named by their title. Not a work only described, not authors alone, not characters, places, films, songs, operas, paintings, newspapers or journals. Never the book the reader is reading (given as <reading>).
For each work once per explanation:
- "q": the title exactly as the explanation writes it the first time, letter for letter, in its case form, without the quotation marks around it;
- "title": the work's usual title in Ukrainian in the nominative case; the original when there is no Ukrainian one;
- "author": its author in Ukrainian, or "";
- "orig": the original title when the work is not Ukrainian, else "".
Answer with JSON only: {"items": [{"n": 1, "books": [{"q": "...", "title": "...", "author": "...", "orig": "..."}]}]}; leave out explanations that name no work.`;

// Why a title is in a book's list (Max 2026-12-03: «Згадані книжки» rows as the book's «Ще почитати», one a row with
// its why). Opus, once a title: from the words where the reader met it.
const WHY_MODEL = "claude-opus-5-5";
const WHY_PROMPT = `A reader is reading one book (given as <reading>). Below, numbered, are other written works that were named while they read it: in the AI's explanations of passages (the explanation's words round the title) or in the book's own text (the text round the title).
For each work write "why": how it is linked to the book being read, ≤ 14 words, in Ukrainian, as the words below show.
- A plain clause without the work's own title, in the manner of «з неї епіграф роману», «на неї відповідає герой у сцені суперечки», «звідти образ, який автор переносить у наш час», «звідти Шрамове прокляття ковалисі».
- Name characters and places of the book as the words below do. Never what happens later in the book, never «варто прочитати», never praise, never «у поясненні», «ШІ», «читач».
- Words that show no link: "".
Answer with JSON only: {"items": [{"n": 1, "why": "..."}]}.`;

// «Хочу прочитати» for a work with no Ukrainian edition (Max 2026-12-02, bot report id 116, variant Б): the English
// edition's title and the author's name in Latin, so the site can find it in Google Books / Open Library.
const ENGLISH_PROMPT = `You get a written work by its Ukrainian title and author (and maybe its original title). Name its published English edition: the English title it is sold under (the original title when the work was written in English) and the author's name as English editions print it.
If the work has no English edition you are sure of, or you don't know the work, answer {"title": "", "author": ""}.
Answer with JSON only: {"title": "...", "author": "..."}.`;

// A mentioned work the catalog lacks (Max 2026-12-13, bot reports №17 and №21, variant Б of canvas KmfRwDUWg3EKMP2MX6brrZ):
// its card shows the original title, the author as original editions print it and the year, with a cover found by them,
// so the book can be found anywhere; the Ukrainian title (as the explanation gives it) goes under it.
const ORIG_PROMPT = `You get a written work by the title and author a Ukrainian text gives it (and maybe its original title). Say how the work is known in its own language.
- "title": its original title as first published; for a language not written in Latin, Cyrillic or Greek letters, its usual English title.
- "author": the author's name as the original editions print it ("" for an anonymous work).
- "year": the year it was first published, a number, or null when unsure.
- "lang": the original language, an ISO 639-1 code.
- "en_title", "en_author": its usual English edition's title and the author's name as English editions print it; "" when the original is English or you know no English edition.
If you don't know the work, or it is not a written work, answer {"title": ""}.
Answer with JSON only: {"title": "...", "author": "...", "year": 1748, "lang": "fr", "en_title": "...", "en_author": "..."}.`;
const ORIG_AT_ONCE = 3;

const textOf = (m) => (m.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
const json = (t) => {
  const s = String(t || "");
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("no JSON");
  return JSON.parse(s.slice(a, b + 1));
};
const flat = (s) => String(s || "").replace(/[  ]/g, " ").replace(/­/g, "");
const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
// A found work as kept: only what the passage really has (`q` in the text), with a title.
function tidy(list, text, skip) {
  const out = [];
  const seen = new Set();
  const f = flat(text);
  for (const x of Array.isArray(list) ? list : []) {
    const q = clip(unquote(x?.q), 200);
    const title = clip(unquote(x?.title || q), 200);
    if (!q || !title || q.length < 2 || !f.includes(q)) continue;
    const k = keyOf(title, x?.author);
    if (seen.has(k) || (skip && norm(title) === norm(skip))) continue;
    seen.add(k);
    out.push({ q, title, author: clip(x?.author, 120), orig: clip(x?.orig, 200) });
  }
  return out;
}

class Mentions {
  constructor({ dir, apiKey, find, guide, covers = async () => "" }) {
    this.dir = dir;
    this.covers = covers; // (title, author) → the site's /t/ copy of a cover, or ""
    this.textDir = path.join(dir, "text");
    this.apiKey = apiKey;
    this.find = find; // catalogFind(q) of server/index.js
    this.guide = guide; // server/bookguide.js: the book's key and its chapters' pieces
    fs.mkdirSync(this.textDir, { recursive: true });
    this.catFile = path.join(dir, "cat.json");
    try {
      this.cat = JSON.parse(fs.readFileSync(this.catFile, "utf8"));
    } catch {
      this.cat = {};
    }
    // One-off (2026-12-16): a match kept with a print-on-demand edition's title and year is asked again, so the
    // card takes the catalog's fixed «Life on the Mississippi», 1883. Take out once production has run it.
    for (const [k, c] of Object.entries(this.cat)) if (/\(1883\), by Mark Twain/.test(c?.book?.title || "")) delete this.cat[k];
    this.asking = new Map(); // key -> promise
    this.origAsking = new Map(); // key -> promise (origin)
    this.coverAsking = new Set(); // keys (coverAgain)
    this.running = new Map(); // book key:piece -> true
    this.failed = new Map();
    this.catTimer = 0;
  }
  client() {
    return new Anthropic({ apiKey: this.apiKey });
  }

  // ---- the catalog ----
  saveCat() {
    clearTimeout(this.catTimer);
    this.catTimer = setTimeout(() => {
      const keys = Object.keys(this.cat);
      if (keys.length > CAT_MAX) for (const k of keys.sort((a, b) => this.cat[a].at - this.cat[b].at).slice(0, keys.length - CAT_MAX)) delete this.cat[k];
      const tmp = `${this.catFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.cat));
      fs.renameSync(tmp, this.catFile);
    }, 2000);
  }
  // What the catalog has for a title, if known: { href, title, author, year, cover } | null (not there) | undefined.
  known(title, author) {
    const c = this.cat[keyOf(title, author)];
    if (!c) return undefined;
    if (!c.book && Date.now() - c.at > CAT_DAYS * 86400000) return undefined;
    // Found before 2026-11-27 with the shop's full-size cover (the site sends its /t/ copy since): dozens of those
    // left Android's WebView black on «Згадані книжки» (bot №16, as №62). Shown without it, found again for a copy.
    if (c.book?.cover && !THUMB.test(c.book.cover)) {
      this.recover(title, author);
      return { ...c.book, cover: "" };
    }
    // Matched by a title's start with no author before 2026-12-07: «біблію» was «Біблія комедії» (bot №38).
    if (c.book && !surname(author) && !fitsTitle(c.book, title, "")) {
      delete this.cat[keyOf(title, author)];
      this.saveCat();
      return undefined;
    }
    return c.book || null;
  }
  // A tap on a title's card asks the catalog again when it lacked the title over an hour ago (Max 2026-12-19: «How to
  // Read and Why» came into the catalog after an explanation named it, and its card kept the original without a cover).
  // The original (`o`) stays; `en2` goes, so viaEnglish looks again by the original's names (no Haiku call; without an original `en2` stays).
  again(title, author) {
    const k = keyOf(title, author);
    const c = this.cat[k];
    if (c && !c.book && !this.asking.has(k) && Date.now() - c.at > CARD_AGAIN_MS) (c.at = 0), c.o !== undefined && delete c.en2;
  }
  // A title from the book's text is shown (underlined, kept in the reader's list) only when the catalog has that book
  // by its author (Max 2026-12-08, bot report id 148, variant Б of canvas Y2UfYySqW1pEcahyhDbfL3: «читають
  // «Апостолів»» in a church was a book; scriptures, a word used loosely and books the catalog lacks were most of the
  // misses). true / false, or undefined while the catalog wasn't asked yet (`match` asks it).
  textShown(m) {
    if (!surname(m.author)) return false;
    const k = this.known(m.title, m.author);
    return k === undefined ? undefined : !!k?.href;
  }
  // The same search again for a book kept with an original cover: its /t/ copy when found, else no cover.
  recover(title, author) {
    const k = keyOf(title, author);
    if (this.asking.has(k) || this.asking.size > 4) return;
    const old = this.cat[k].book;
    delete this.cat[k];
    this.match(title, author).then(
      (b) => { if (!b) (this.cat[k] = { at: Date.now(), book: { ...old, cover: "" } }), this.saveCat(); },
      () => { this.cat[k] = { at: Date.now(), book: { ...old, cover: "" } }; this.saveCat(); },
    );
  }
  // The catalog's book for a title and author: the site's search by title and surname, a book whose title starts
  // with ours (or ours with its head before «.»/«:») and whose author has the surname; then by the original title.
  async match(title, author, orig = "") {
    const k = keyOf(title, author);
    const had = this.known(title, author);
    if (had !== undefined) return had;
    if (this.asking.has(k)) return this.asking.get(k);
    const work = (async () => {
      const sn = surname(author);
      const fits = (b, t) => fitsTitle(b, t, sn);
      let book = null;
      for (const t of [title, orig].filter(Boolean)) {
        for (const q of [`${t} ${sn}`.trim(), t]) {
          const r = await this.find(q.slice(0, 100)).catch(() => null);
          book = (r?.books || []).find((b) => fits(b, t)) || null;
          if (book || !r) break;
        }
        const head = !book && sn && splitTitle(t)?.head;
        if (head) {
          const r = await this.find(`${head} ${sn}`.slice(0, 100)).catch(() => null);
          book = (r?.books || []).find((b) => fitsSubtitle(b, t, sn)) || null;
        }
        if (book) break;
      }
      const o = this.cat[k]?.o; // the original, found once (origin): kept while the catalog still lacks the book
      this.cat[k] = { at: Date.now(), book: book ? { href: book.href, title: book.title, author: book.author || "", year: book.year || null, pages: book.pages || null, cover: book.cover || "" } : null, ...(!book && o !== undefined ? { o } : {}) };
      this.saveCat();
      return this.cat[k].book;
    })().finally(() => this.asking.delete(k));
    this.asking.set(k, work);
    return work;
  }

  // ---- titles in the book's text ----
  file(key) {
    return path.join(this.textDir, `${key}.json`);
  }
  read(key) {
    try {
      return JSON.parse(fs.readFileSync(this.file(key), "utf8"));
    } catch {
      return null;
    }
  }
  write(g) {
    const tmp = `${this.file(g.key)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(g));
    fs.renameSync(tmp, this.file(g.key));
  }
  // A chapter's titles (spine file `href`): { books: [{q, title, author, orig}] } when every piece of it was read,
  // { building } while Haiku reads, { none } (no such chapter, a publisher's book), { capped }.
  async chapter(file, href, { title = "", allow = () => true, spend = () => {} } = {}) {
    const p = await this.guide.book(file);
    if (!p) return { none: true };
    const all = await this.guide.units(file);
    // The page's href is epub.js's (relative to the OPF, like ours); a different base still ends the same.
    const h = String(href).split("#")[0];
    const units = all.filter((u) => u.href && (u.href === h || h.endsWith(`/${u.href}`) || u.href.endsWith(`/${h}`)));
    if (!units.length) return { none: true };
    const g = this.read(p.key) || { key: p.key, pieces: {} };
    const k = (u) => `${u.ch}:${u.piece}`;
    const missing = units.filter((u) => g.pieces[k(u)]?.v !== TEXT_V);
    if (!missing.length) {
      if (Date.now() - (g.used || 0) > 86400000) (g.used = Date.now()), this.write(g);
      return { books: units.flatMap((u) => g.pieces[k(u)].books) };
    }
    if (!this.apiKey) return { none: true };
    const id = `${p.key}:${k(missing[0])}`;
    if (this.running.has(id)) return { building: true };
    if (Date.now() - (this.failed.get(id) || 0) < 600000) return { none: true };
    if (!allow()) return { capped: true };
    const skip = title || all.meta?.title || "";
    for (const u of missing) {
      const uid = `${p.key}:${k(u)}`;
      if (this.running.has(uid)) continue;
      this.running.set(uid, true);
      this.readPiece(p.key, u, skip, spend)
        .catch((err) => {
          this.failed.set(uid, Date.now());
          if (this.failed.size > 500) this.failed.clear();
          console.error(`mentions text ${uid}: ${err.message}`);
        })
        .finally(() => this.running.delete(uid));
    }
    return { building: true };
  }
  async readPiece(key, u, skip, spend) {
    const m = await this.client().messages.create({
      model: MODEL,
      max_tokens: 6000,
      system: [{ type: "text", text: TEXT_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: `<reading>${skip}</reading>\n\n<passage>\n${u.text}\n</passage>` }],
    });
    spend(measure(m.model, m.usage).cost);
    const books = tidy(json(textOf(m)).books, u.text, skip);
    const g = this.read(key) || { key, pieces: {} };
    g.pieces[`${u.ch}:${u.piece}`] = { v: TEXT_V, at: Date.now(), books };
    g.used = Date.now();
    this.write(g);
  }
  cleanup() {
    let n = 0;
    for (const f of fs.readdirSync(this.textDir)) {
      if (!f.endsWith(".json")) continue;
      const g = this.read(f.slice(0, -5));
      if (!g || Date.now() - (g.used || 0) > UNUSED_DAYS * 86400000) fs.rmSync(path.join(this.textDir, f), { force: true }), n++;
    }
    if (n) console.log(`mentions: ${n} books' titles unused ${UNUSED_DAYS} days, gone`);
  }

  // The catalog's book for a title, found later (an English edition the site added for a reader's «Хочу прочитати»):
  // every reader's card of that title shows it from now on.
  remember(title, author, book) {
    if (!book?.href) return;
    this.cat[keyOf(title, author)] = { at: Date.now(), book: { href: book.href, title: book.title || title, author: book.author || "", year: book.year || null, pages: book.pages || null, cover: book.cover || "" } };
    this.saveCat();
  }
  // A title the catalog has only in another language or under another name (Max 2026-12-08, bot №4: «Прихід Третього
  // Райху» Еванса said «немає на Chytai», «The coming of the Third Reich» is there; 2026-12-13: «Багатство народів» is
  // «Дослідження про природу і причини багатства народів»): a card whose Cyrillic title found nothing looks once a book
  // (`en2` on the kept miss; `en` was the first try's mark, before Haiku's answers came through) for the original's
  // title and its English edition's (origin names both; else Haiku's English edition), then for a Ukrainian edition the
  // site finds by those titles (its search knows a translation's original) by the same author. Found = every reader's
  // card of it.
  async viaEnglish(title, author, orig = "", opts = {}) {
    const k = keyOf(title, author);
    const c = this.cat[k];
    if (!c || c.book || c.en2 || !/[а-яіїєґ]/i.test(title)) return null;
    const o = c.o;
    const en = o?.en || (o === undefined ? await this.english(title, author, orig, opts).catch(() => null) : null);
    const names = [o && { title: o.title, author: o.author }, en].filter((x) => x?.title);
    if (!names.length) return o === undefined ? null : ((c.en2 = true), this.saveCat(), null);
    c.en2 = true;
    let book = null;
    for (const x of names) if (!book?.href) book = await this.match(x.title, x.author).catch(() => null);
    if (!book?.href) book = await this.byOriginal(author, names).catch(() => null);
    if (book?.href) this.remember(title, author, book);
    else this.saveCat();
    return book?.href ? this.cat[k].book : null;
  }
  // A Ukrainian edition the site's search finds by its original's (or English edition's) title alone, by the author the
  // explanation names: only a Cyrillic title among the first five, so an English edition of another book stays out.
  async byOriginal(author, names) {
    const sn = surname(author);
    if (!sn) return null;
    for (const x of names) {
      const r = await this.find(x.title.slice(0, 100)).catch(() => null);
      const b = (r?.books || []).slice(0, 5).find((b) => /[а-яіїєґ]/i.test(b.title || "") && authorFits(b.author, sn));
      if (b) return { href: b.href, title: b.title, author: b.author || "", year: b.year || null, pages: b.pages || null, cover: b.cover || "" };
    }
    return null;
  }
  // What the card of a title the catalog lacks shows (ORIG_PROMPT): { title, author, year, lang, en: {title, author} |
  // null, cover } of the original, null when Haiku doesn't know the work, undefined while not asked (or the catalog has
  // the book, or wasn't asked yet). Once a title for every reader, kept in cat.json with the miss; `allow` = the caps.
  origin(title, author, orig = "", { allow = () => true, spend = () => {} } = {}) {
    const k = keyOf(title, author);
    const c = this.cat[k];
    if (!c || c.book) return Promise.resolve(undefined);
    if (c.o !== undefined) return Promise.resolve(c.o);
    if (this.origAsking.has(k)) return this.origAsking.get(k);
    if (!this.apiKey || this.origAsking.size >= ORIG_AT_ONCE || !allow()) return Promise.resolve(undefined);
    const work = (async () => {
      const m = await this.client().messages.create({
        model: MODEL,
        // Haiku 5.5 thinks by default and its thinking counts toward max_tokens: with 300 the answer never came
        // («no JSON» for every title, 2026-12-13). A lookup needs no thinking.
        max_tokens: 1000,
        thinking: { type: "disabled" },
        system: [{ type: "text", text: ORIG_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: JSON.stringify({ title, author, orig }) }],
      });
      spend(measure(m.model, m.usage).cost);
      const a = json(textOf(m));
      const t = clip(a?.title, 200);
      let o = null;
      if (t) {
        const enT = clip(a?.en_title, 200);
        const enA = clip(a?.en_author, 150);
        const year = Number(a?.year);
        o = {
          title: t,
          author: clip(a?.author, 150),
          year: Number.isInteger(year) && year > 0 && year <= new Date().getFullYear() ? year : null,
          lang: clip(a?.lang, 5).toLowerCase(),
          // Latin letters only: a Cyrillic answer is no English edition (as `english`).
          en: enT && enA && !/[а-яіїєґёыэъ]/i.test(enT + enA) && norm(enT) !== norm(t) ? { title: enT, author: enA } : null,
          cover: "",
        };
        // The cover by the original's title, else by the English edition's.
        o.cover = await this.originCover(o);
        if (!o.cover) o.ct = Date.now(); // coverAgain
      }
      const now = this.cat[k];
      if (now && !now.book) now.o = o;
      this.saveCat();
      return o;
    })()
      .catch((err) => (console.error(`mentions origin «${title}»: ${err.message}`), undefined))
      .finally(() => this.origAsking.delete(k));
    this.origAsking.set(k, work);
    return work;
  }
  async originCover(o) {
    return (await this.covers(o.title, o.author).catch(() => "")) || (o.en ? await this.covers(o.en.title, o.en.author).catch(() => "") : "");
  }
  // A title whose cover wasn't found (an original's, or the catalog's book without one) is looked for again: Open Library
  // or Google may have been silent that once (Max 2026-12-24, bot №12: plain blocks for «A Soldier's Story», which has
  // covers). After 1, 2, 4… days, 30 at most (`cn` tries, `ct` the last); no Claude call. true = being looked for now.
  coverAgain(title, author) {
    const k = keyOf(title, author);
    const b = this.cat[k]?.book || this.cat[k]?.o;
    if (!b || b.cover || !b.author) return false;
    if (this.coverAsking.has(k)) return true;
    if (this.coverAsking.size >= ORIG_AT_ONCE || Date.now() - (b.ct || 0) < Math.min(30, 2 ** (b.cn || 0)) * 86400000) return false;
    this.coverAsking.add(k);
    this.originCover(b)
      .then((cover) => {
        if (cover) (b.cover = cover), delete b.cn, delete b.ct;
        else (b.ct = Date.now()), (b.cn = (b.cn || 0) + 1);
        this.saveCat();
      })
      .finally(() => this.coverAsking.delete(k));
    return true;
  }
  // The original kept for a title, if any (no call): for lists.
  originKnown(title, author) {
    const c = this.cat[keyOf(title, author)];
    return c && !c.book && c.o ? c.o : null;
  }
  // The English edition's { title, author } of a work, or null (ENGLISH_PROMPT).
  async english(title, author, orig = "", { spend = () => {} } = {}) {
    const m = await this.client().messages.create({
      model: MODEL,
      max_tokens: 1000,
      thinking: { type: "disabled" },
      system: ENGLISH_PROMPT,
      messages: [{ role: "user", content: JSON.stringify({ title, author, orig }) }],
    });
    spend(measure(m.model, m.usage).cost);
    const a = json(textOf(m));
    const t = clip(a?.title, 200);
    const au = clip(a?.author, 150);
    // Latin letters only: a Cyrillic answer is no English edition.
    return t && au && !/[а-яіїєґёыэъ]/i.test(t + au) ? { title: t, author: au } : null;
  }

  // works: [{ title, author, where: [words round it] }] of the book `reading` → [why or ""], the same order.
  async whys(reading, works, { spend = () => {} } = {}) {
    const BATCH = 25;
    const out = [];
    for (let i = 0; i < works.length; i += BATCH) {
      const part = works.slice(i, i + BATCH);
      const body = `<reading>${reading}</reading>\n\n${part.map((w, j) => `<work n="${j + 1}">${w.title}${w.author ? ` — ${w.author}` : ""}\n${w.where.map((x) => `<words>${x}</words>`).join("\n")}\n</work>`).join("\n\n")}`;
      const m = await this.client().messages.create({
        model: WHY_MODEL,
        max_tokens: 3000,
        system: [{ type: "text", text: WHY_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: body }],
      });
      spend(measure(m.model, m.usage).cost);
      const got = new Map((json(textOf(m)).items || []).map((it) => [Number(it?.n), clip(it?.why, 140).replace(/[.。]$/, "")]));
      part.forEach((w, j) => out.push(got.get(j + 1) || ""));
    }
    return out;
  }

  // ---- explanations from before the links (the backfill) ----
  // chats: [{ id, book (its title), turns }] → { id: [{q, title, author, orig}] }, BATCH at a time.
  async fromChats(chats, { spend = () => {} } = {}) {
    const BATCH = 12;
    const out = {};
    for (let i = 0; i < chats.length; i += BATCH) {
      const part = chats.slice(i, i + BATCH);
      const body = part.map((c, j) => `<explanation n="${j + 1}"><reading>${c.book || ""}</reading>\n${c.turns.map((t) => t.a).join("\n\n")}\n</explanation>`).join("\n\n");
      const m = await this.client().messages.create({
        model: MODEL,
        max_tokens: 6000,
        system: [{ type: "text", text: CHATS_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: body }],
      });
      spend(measure(m.model, m.usage).cost);
      for (const it of json(textOf(m)).items || []) {
        const c = part[Number(it?.n) - 1];
        if (!c) continue;
        const books = tidy(it.books, c.turns.map((t) => t.a).join("\n\n"), c.book);
        if (books.length) out[c.id] = books;
      }
    }
    return out;
  }
}

// ---- a reader's list: items kind "mentions", one list a book they were met in ----
// An entry: { id (keyOf), title, author, orig, at, last, chats: [{ id, q, c (chapter) }], text: [{ h (spine href), c, q }],
// gone (taken off by hand) }.
// `q` = the words in the answer or the chapter that name it; an explanation with the link has q "".
const PER_BOOK = 500;
const WHERE_MAX = 20;
function addTo(list, found, where) {
  let changed = false;
  for (const f of found) {
    const id = keyOf(f.title, f.author);
    let e = list.find((x) => x.id === id);
    if (!e) {
      e = { id, title: f.title, author: f.author || "", orig: f.orig || "", at: Date.now(), chats: [], text: [] };
      list.push(e);
      changed = true;
    }
    if (e.gone) continue;
    if (!e.author && f.author) (e.author = f.author), (changed = true);
    const arr = where.chat ? e.chats : e.text;
    const w = where.chat ? { id: where.chat, q: f.q || "", c: where.c || "" } : { h: where.h, c: where.c || "", q: f.q || "" };
    const i = arr.findIndex((x) => (where.chat ? x.id === w.id : x.h === w.h));
    if (i >= 0) {
      if (arr[i].q !== w.q && w.q) (arr[i] = w), (changed = true);
      continue;
    }
    if (arr.length >= WHERE_MAX) continue;
    arr.push(w);
    e.last = Date.now();
    changed = true;
  }
  if (list.length > PER_BOOK) list.splice(0, list.length - PER_BOOK), (changed = true);
  return changed;
}
// The book itself (or another edition of it) among its own titles (Max 2026-12-06): the title's head before «.», «:»
// or «(» the same, and the author's surname when both name one.
const head = (t) => norm(String(t || "").split(/[.:!?](?:\s|$)|\s\(|,\s*(?:або|or)\s/i)[0]);
function isSelf(f, title, authors) {
  const h = head(title);
  if (!h || head(f.title) !== h) return false;
  const sur = surname(f.author);
  return h.length >= 12 || !sur || norm([authors].flat().join(" ")).split(" ").includes(sur);
}
// An explanation gone: its places go, and an entry with no place left.
function dropChat(list, chatId) {
  let changed = false;
  for (const e of list) {
    const n = e.chats.length;
    e.chats = e.chats.filter((c) => c.id !== chatId);
    if (e.chats.length !== n) changed = true;
  }
  const kept = list.filter((e) => e.chats.length || e.text.length || e.hand);
  return { list: kept, changed: changed || kept.length !== list.length };
}

module.exports = { isSelf, Mentions, shouted, fitsSubtitle, parseLinks, strip, keyOf, norm, addTo, dropChat, LINK };

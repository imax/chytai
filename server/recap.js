// «Що було досі» (Max 2026-12-13, variant А + Р1 of canvas Cfo1b6gUUvTuumF3h9jkPU): what happened in an e-book up to
// the reader's place, asked for by the reader. Offered by a card at the page's foot when the account had not opened
// the book for RECAP_GAP_DAYS and has read RECAP_MIN_PCT of it (server/index.js), and always in the book's «⋯».
// E-books only (Max: «щоб не вигадувати»): the recap is made from the book's own text, never from what a model
// remembers of it. Unlike the recap of November (gone 2026-11-19: it retold the day before) it is never shown unasked.
//
// How: the book's pieces (bookguide.js `units`, 24,000 characters) the reader has passed are each retold once by
// Sonnet for every reader of the same file (`sums`); Opus then writes the recap from those retellings and the text of
// the reader's own piece up to the page they are on, so nothing past the place reaches it. A book read only a little
// (RAW_PIECES or fewer) goes to Opus as text. The answer is kept by place (piece + STEP characters), for every reader
// of the file. Kept in the guide's file of the book (DATA_DIR/guide/<key>.json: `sums`, `sofar`), which goes with it
// after 180 days unused.
const Anthropic = require("@anthropic-ai/sdk");
const { measure } = require("./aimeter");

const SUM_MODEL = "claude-sonnet-5-5";
const RECAP_MODEL = "claude-opus-5-5";
const SUM_V = 1;
const RECAP_V = 1;
const STEP = 3000; // characters: readers within this much of one another share a recap
const MIN_READ = 5000; // characters read before there is anything to recap (about three pages)
const RAW_PIECES = 2; // up to this many pieces read: the text itself, no retellings
const AT_ONCE = 4; // retellings made side by side
const SOFAR_MAX = 120; // kept recaps a book

const SUM = `Below is one part of a book. Retell it for a later recap of the book: in order, who does what, what happens and what becomes known; for nonfiction, what the author tells and argues.
Only what this part says. Names as the book writes them. Ukrainian whatever the book's language, plain words, 4–8 sentences, at most 150 words. Plain text only, no heading.`;

const RECAP = `A reader comes back to a book after a break and asks what happened so far. Below are the book's title and author, then what came before (retellings of earlier parts in order, or the text itself), then the text right before the reader's place. The reader's place is the end of that text.
Write the recap in Ukrainian whatever the book's language, in plain everyday words.
Only what the given text says: nothing from later in the book, no hints of what comes next, nothing you know of the book from elsewhere, no guesses.
Speak about the book, never about the reader: no «ви», no «пам'ятаєте», no «зверніть увагу», no advice. No judgements or praise, no opening words like «У цій частині». Names as the book writes them.
A novel: who is who and what happened. Nonfiction: what the author told and argued so far, in that order.
JSON only: {"all": ["paragraph", …], "last": ["paragraph", …]}
all: the whole book so far, 1–3 short paragraphs, at most 90 words together.
last: the last pages before the place, in more detail: where things stand now. 2–4 short paragraphs, at most 120 words together.
When the reader is still near the start of the book, all is [] and last tells everything.`;

const flat = (s) => String(s || "").replace(/\s+/g, " ").trim();
const plain = (s) => String(s).normalize("NFD").replace(/́/g, "").normalize("NFC");
const textOf = (m) => m.content.filter((c) => c.type === "text").map((c) => c.text).join("");
const json = (text) => {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  if (!m) throw new Error("no JSON in the answer");
  return JSON.parse(m[0]);
};
const paras = (a, words) => {
  const out = [];
  let n = 0;
  for (const p of Array.isArray(a) ? a : []) {
    const t = flat(p).slice(0, 900);
    if (!t) continue;
    n += t.split(" ").length;
    out.push(t);
    if (n > words) break;
  }
  return out;
};

class Recap {
  constructor({ guide, apiKey }) {
    this.guide = guide; // bookguide.js: the book's key, its pieces, its kept file, the running work
    this.apiKey = apiKey;
  }
  client() {
    return new Anthropic({ apiKey: this.apiKey });
  }

  // The reader's place: the piece and how far into it (characters of its flattened text).
  async place(file, { href, snip, pct }) {
    const p = await this.guide.book(file);
    if (!p) return null;
    const units = await this.guide.units(file);
    const u = this.guide.find(units, { href, snip, pct: Number(pct) });
    if (!u) return null;
    const text = flat(u.text);
    const s = flat(plain(String(snip || ""))).slice(0, 60);
    let off = s.length >= 20 ? text.indexOf(s) : -1;
    if (off < 0) {
      const total = units.at(-1).start + units.at(-1).text.length;
      off = Number.isFinite(Number(pct)) ? Math.round((Number(pct) / 100) * total - u.start) : text.length;
      off = Math.max(0, Math.min(text.length, off));
    }
    return { p, units, u, i: units.indexOf(u), text, off };
  }

  // { recap: {all, last} } when made, { building }, { none } (too little read, no text), { capped }, { error }.
  // `make: false` only looks.
  async get(file, { href, snip, pct, title, authors, make = true, allow = () => true, spend = () => {} }) {
    const at = await this.place(file, { href, snip, pct });
    if (!at) return { none: true };
    const { p, units, u, i, off } = at;
    if (u.start + off < MIN_READ) return { none: true, short: true };
    const k = `${u.ch}:${u.piece}:${Math.floor(off / STEP)}`;
    const kept = this.guide.read(p.key)?.sofar?.[k];
    if (kept?.v === RECAP_V) return { recap: { all: kept.all, last: kept.last } };
    if (!make || !this.apiKey) return {};
    const id = `recap:${k}`;
    const run = this.guide.busy(p.key, id);
    if (run) return { building: run };
    if (!this.guide.may(p.key, id)) return { error: true };
    if (!allow()) return { capped: true };
    const before = units.slice(0, i);
    const missing = before.length > RAW_PIECES ? before.filter((x) => this.sumOf(p.key, x) == null) : [];
    this.guide.start(p.key, id, missing.length + 1, async (run) => {
      await this.makeSums(p, units, missing, { title, authors, allow, spend, run });
      await this.makeRecap(at, k, { title, authors, allow, spend });
      run.n++;
    });
    return { building: { what: "recap", done: 0, of: missing.length + 1 } };
  }

  // The retellings up to the reader's place, ahead of a tap (the card is offered): Sonnet only, no Opus.
  async prepare(file, { href, snip, pct, title, authors, allow = () => true, spend = () => {} }) {
    if (!this.apiKey) return;
    const at = await this.place(file, { href, snip, pct });
    if (!at || at.i <= RAW_PIECES) return;
    const missing = at.units.slice(0, at.i).filter((x) => this.sumOf(at.p.key, x) == null);
    if (!missing.length || this.guide.busy(at.p.key, "sums") || !allow()) return;
    this.guide.start(at.p.key, "sums", missing.length, (run) => this.makeSums(at.p, at.units, missing, { title, authors, allow, spend, run }));
  }

  sumOf(key, u) {
    const s = this.guide.read(key)?.sums?.[`${u.ch}:${u.piece}`];
    return s?.v === SUM_V ? s.text : null;
  }

  async makeSums(p, units, list, { title, authors, allow, spend, run }) {
    const head = this.head(units, title, authors);
    const queue = [...list];
    const one = async () => {
      for (let u; (u = queue.shift()); ) {
        if (this.sumOf(p.key, u) != null) continue;
        if (!allow()) throw new Error("capped");
        const m = await this.client().messages.create({
          model: SUM_MODEL,
          max_tokens: 1500,
          system: SUM,
          messages: [{ role: "user", content: `${head}\n\nЧастина книжки:\n${u.text}` }],
          output_config: { effort: "low" },
        });
        spend(measure(m.model, m.usage).cost);
        const text = flat(textOf(m)).slice(0, 2000);
        if (!text) throw new Error("empty retelling");
        // Read again just before the write: the other workers write the same file between awaits.
        const g = this.guide.read(p.key) || { key: p.key };
        (g.sums ??= {})[`${u.ch}:${u.piece}`] = { v: SUM_V, text, at: new Date().toISOString() };
        this.guide.write(g);
        if (run) run.n++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, one));
  }

  head(units, title, authors) {
    return [`Назва: ${title || units.meta?.title || "?"}`, `Автор: ${(authors?.length ? authors : units.meta?.authors || []).join(", ") || "?"}`].join("\n");
  }

  async makeRecap({ p, units, u, i, text, off }, k, { title, authors, allow, spend }) {
    const before = units.slice(0, i);
    let earlier;
    if (before.length > RAW_PIECES) {
      const sums = before.map((x) => this.sumOf(p.key, x));
      if (sums.some((s) => s == null)) throw new Error("retellings missing");
      earlier = `Переказ попередніх частин, по порядку:\n${sums.map((s, j) => `${j + 1}. ${s}`).join("\n")}`;
    } else earlier = before.length ? `Текст від початку книжки:\n${before.map((x) => flat(x.text)).join("\n\n")}` : "";
    const now = text.slice(0, off);
    if (!allow()) throw new Error("capped");
    const m = await this.client().messages.create({
      model: RECAP_MODEL,
      max_tokens: 3000,
      system: RECAP,
      messages: [{ role: "user", content: `${this.head(units, title, authors)}\n\n${earlier ? `${earlier}\n\n` : ""}Текст перед місцем читача${before.length ? " (продовження)" : " (від початку книжки)"}:\n${now || "(місце на початку розділу)"}` }],
      output_config: { effort: "low" },
    });
    spend(measure(m.model, m.usage).cost);
    const a = json(textOf(m));
    const recap = { v: RECAP_V, all: paras(a.all, 110), last: paras(a.last, 150), at: new Date().toISOString() };
    if (!recap.last.length && !recap.all.length) throw new Error("empty recap");
    const g = this.guide.read(p.key) || { key: p.key };
    const sofar = (g.sofar ??= {});
    sofar[k] = recap;
    const keys = Object.keys(sofar);
    if (keys.length > SOFAR_MAX) for (const x of keys.sort((a, b) => (sofar[a].at < sofar[b].at ? -1 : 1)).slice(0, keys.length - SOFAR_MAX)) delete sofar[x];
    this.guide.write(g);
  }
}

module.exports = { Recap, SUM, RECAP, MIN_READ };

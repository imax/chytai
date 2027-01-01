// «Слухати» (Max 2027-01-01): a book read aloud by ElevenLabs from where the reader is, a trial for Max and Olha.
// It can burn money fast (Max: «може спалити дуже швидко дуже багато грошей»), so every guard is here, on the server:
//   - a piece is at most PIECE characters (about a minute), one at a time per reader, made only when the page asks;
//   - no new piece TOUCH_MS after the reader last touched the player (a phone left playing stops by itself);
//   - DAY characters a day for one reader, MONTH characters a month for all (the plan's own size);
//   - a piece made once is kept (DATA_DIR/listen, KEEP_MB, the oldest used go first) and costs nothing again.
// A piece counts before the call and is given back when the call fails. Nothing of the text is kept or logged.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const API = process.env.ELEVENLABS_URL || "https://api.elevenlabs.io";
const MODEL = "eleven_v4";
const FORMAT = "mp3_44100_64"; // ~0.5 MB a minute
const PIECE = 1200;
const DAY = Number(process.env.LISTEN_DAY_CHARS) || 52000; // about an hour
const MONTH = Number(process.env.LISTEN_MONTH_CHARS) || 75000; // ElevenLabs Starter, $6
const TOUCH_MS = 32 * 60000; // the page stops at 30 minutes, at the end of a piece
const KEEP_MB = 300;

// `find`: the voice's name in ElevenLabs' Voice Library; its id is asked once and kept in memory.
const VOICES = [
  { id: "anton", label: "Антон", lang: "uk", find: "Anton - Friendly and Warm" },
  { id: "vira", label: "Віра", lang: "uk", find: "Vira - Natural and Young" },
  { id: "james", label: "Джеймс", lang: "en", find: "James - Husky" },
];

const MESSAGE = {
  touch: "Пауза: 30 хвилин без дотику.",
  day: "На сьогодні все: година прослухана.",
  month: "Озвучка на цей місяць скінчилась.",
  busy: "Ще готую попередній уривок.",
  fail: "Не вдалося озвучити. Спробуйте ще раз.",
};

class Listen {
  // `state`: the saved counts ({ month, chars, accts: { id: { day, chars, touched } } }); `save` writes them.
  constructor({ dir, state, save, day, key = () => process.env.ELEVENLABS_API_KEY || "", now = Date.now }) {
    Object.assign(this, { dir, state, save, day, key, now });
    this.ids = new Map();
    this.making = new Map(); // acct -> the kept name being made
    this.running = new Map(); // kept name -> its promise
    fs.mkdirSync(dir, { recursive: true });
  }
  voices(lang) {
    const own = VOICES.filter((v) => v.lang === lang);
    return (own.length ? own : VOICES.filter((v) => v.lang === "en")).map(({ id, label }) => ({ id, label }));
  }
  counts(acct) {
    const s = this.state;
    const day = this.day();
    const month = day.slice(0, 7);
    if (s.month !== month) (s.month = month), (s.chars = 0);
    s.accts ??= {};
    const a = (s.accts[acct] ??= { day, chars: 0, touched: 0 });
    if (a.day !== day) (a.day = day), (a.chars = 0);
    return a;
  }
  // -> { file } or { why, error }
  async piece(acct, { text, before = "", voice, touch = false }) {
    text = String(text || "").trim();
    const v = VOICES.find((x) => x.id === voice);
    if (!v || !text || text.length > PIECE || !/[\p{L}\p{N}]/u.test(text)) return { why: "bad", error: "bad request" };
    const a = this.counts(acct);
    if (touch) a.touched = this.now();
    else if (this.now() - (a.touched || 0) > TOUCH_MS) return this.no("touch");
    const name = `${crypto.createHash("sha256").update(JSON.stringify([MODEL, FORMAT, v.id, text])).digest("hex").slice(0, 32)}.mp3`;
    const file = path.join(this.dir, name);
    if (fs.existsSync(file)) {
      const t = new Date(this.now());
      fs.promises.utimes(file, t, t).catch(() => {});
      return { file };
    }
    const same = this.running.get(name);
    if (same) return same;
    if (this.making.has(acct)) return this.no("busy");
    if (a.chars + text.length > DAY) return this.no("day");
    if (this.state.chars + text.length > MONTH) return this.no("month");
    a.chars += text.length;
    this.state.chars += text.length;
    this.save();
    this.making.set(acct, name);
    const job = this.make(v, text, String(before).slice(-100), file).then(
      () => ({ file }),
      (err) => {
        a.chars = Math.max(0, a.chars - text.length);
        this.state.chars = Math.max(0, this.state.chars - text.length);
        this.save();
        this.error = `${new Date(this.now()).toISOString()} ${err.message}`;
        console.error("listen:", err.message);
        return this.no(/quota|credit/i.test(err.message) ? "month" : "fail");
      },
    ).finally(() => (this.making.delete(acct), this.running.delete(name)));
    this.running.set(name, job);
    return job;
  }
  no(why) {
    return { why, error: MESSAGE[why] };
  }
  async ask(url, body) {
    const res = await fetch(API + url, {
      method: body ? "POST" : "GET",
      headers: { "xi-api-key": this.key(), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (res.ok) return res;
    // Only the kind of refusal: the answer could repeat the book's text.
    const j = await res.json().catch(() => null);
    const d = j?.detail;
    throw new Error(`${res.status} ${String(d?.status || d?.code || d?.type || "").slice(0, 80)}`.trim());
  }
  async voiceId(v) {
    if (this.ids.has(v.id)) return this.ids.get(v.id);
    let hit = null;
    let seen = [];
    // The library's search is by words: the whole name first, then the first name within the language.
    for (const q of [{ search: v.find.replace(/ - | and /g, " ") }, { search: v.find.split(" - ")[1] }, { search: v.find.split(" - ")[0], language: v.lang }]) {
      const list = (await (await this.ask(`/v1/shared-voices?${new URLSearchParams({ ...q, page_size: "100" })}`)).json()).voices || [];
      seen = [...seen, ...list.map((x) => String(x.name || ""))];
      hit = list.find((x) => String(x.name || "").startsWith(v.find));
      if (hit) break;
    }
    if (!hit) throw new Error(`no voice «${v.find}»: ${seen.filter((n) => n.startsWith(v.find.split(" - ")[0])).slice(0, 8).join("; ")}`);
    this.ids.set(v.id, hit.voice_id);
    return hit.voice_id;
  }
  async make(v, text, before, file) {
    const voice_id = await this.voiceId(v);
    const from = Date.now();
    const res = await this.ask(`/v1/text-to-dialogue?output_format=${FORMAT}`, { model_id: MODEL, language_code: v.lang, inputs: [{ text, voice_id }], ...(before ? { previous_text: before } : {}) });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 500) throw new Error("empty audio");
    this.last = { chars: text.length, ms: Date.now() - from, sec: Math.round(buf.length / 8000) };
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, buf);
    await fs.promises.rename(tmp, file);
    this.trim().catch(() => {});
  }
  async trim(max = KEEP_MB * 1048576) {
    const all = [];
    for (const f of await fs.promises.readdir(this.dir)) {
      const st = await fs.promises.stat(path.join(this.dir, f)).catch(() => null);
      if (st) all.push({ f, size: st.size, at: st.mtimeMs });
    }
    let size = all.reduce((n, x) => n + x.size, 0);
    for (const x of all.sort((a, b) => a.at - b.at)) {
      if (size <= max && !(x.f.endsWith(".tmp") && x.at < Date.now() - 3600000)) continue;
      await fs.promises.unlink(path.join(this.dir, x.f)).catch(() => {});
      size -= x.size;
    }
  }
}

module.exports = { Listen, VOICES, PIECE, DAY, MONTH, TOUCH_MS };

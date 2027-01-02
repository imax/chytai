// «Слухати» (Max 2027-01-01): a book read aloud from where the reader is. Ours is ElevenLabs v4 (Антон, Віра, Джеймс);
// with a key of one's own (voices.js) any model of that service, at one's own cost and with no limit but the touch.
// It can burn money fast (Max: «може спалити дуже швидко дуже багато грошей»), so every guard is here, on the server:
//   - a piece is at most PIECE characters (about a minute), one at a time per reader, made only when the page asks;
//   - no new piece TOUCH_MS after the reader last touched the player (a phone left playing stops by itself);
//   - a day's characters for one reader (`dayOf`), MONTH a month for all, the last KEEP of them for Max and Olha;
//   - a piece made once is kept (DATA_DIR/listen, KEEP_MB, the oldest used go first) and costs nothing again.
// A piece counts before the call and is given back when the call fails. Nothing of the text is kept or logged.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { SERVICES, OURS, serviceOf } = require("./voices");

const MODEL = "eleven_v4";
const PIECE = 1200;
const HOUR = Number(process.env.LISTEN_DAY_CHARS) || 52000; // characters an hour; a reader has half a day, Max and Olha a whole
const MONTH = Number(process.env.LISTEN_MONTH_CHARS) || 275000; // ElevenLabs Creator, $22
const KEEP = Math.round(MONTH / 5); // the month's end for Max and Olha only
const TOUCH_MS = 32 * 60000; // the page stops at 30 minutes, at the end of a piece
const KEEP_MB = 300;

const MESSAGE = {
  touch: "Пауза: 30 хвилин без дотику.",
  day: "На сьогодні все. Далі завтра або зі своїм ключем.",
  month: "Озвучка на цей місяць скінчилась. Далі зі своїм ключем.",
  busy: "Ще готую попередній уривок.",
  key: "Ключ не працює. Перевірте його в налаштуваннях.",
  limit: "Сервіс відмовив: ліміт вашого ключа вичерпано.",
  fail: "Не вдалося озвучити. Спробуйте ще раз.",
};

class Listen {
  // `state`: the saved part ({ month, chars, accts: { id: { day, chars, touched } }, keys: { id: { service, enc, models } } });
  // `save` writes it. `tell(chars)`: once a month, at 80% of what the readers have. `secret` seals the readers' keys.
  constructor({ dir, state, save, day, secret, tell = () => {}, key = () => process.env.ELEVENLABS_API_KEY || "", now = Date.now }) {
    Object.assign(this, { dir, state, save, day, key, now, tell });
    this.seal = crypto.createHash("sha256").update(`listen-keys:${secret}`).digest();
    this.making = new Set(); // accounts with a piece being made
    this.running = new Map(); // kept name -> its promise
    fs.mkdirSync(dir, { recursive: true });
  }
  counts(acct) {
    const s = this.state;
    const day = this.day();
    const month = day.slice(0, 7);
    if (s.month !== month) (s.month = month), (s.chars = 0), (s.told = false);
    s.accts ??= {};
    if (s.day !== day) {
      s.day = day;
      for (const [id, a] of Object.entries(s.accts)) if (a.day !== day) delete s.accts[id];
    }
    return (s.accts[acct] ??= { day, chars: 0, touched: 0 });
  }

  // ---------- Keys and voices ----------
  // What «Налаштування» offers: [{ id, label }], a reader's own first. An id of an own one is «service|model|voice».
  voices(acct) {
    const k = this.state.keys?.[acct];
    const own = k ? k.models.flatMap((m) => m.voices.map(([v, name]) => ({ id: `${k.service}|${m.model}|${v}`, label: `${m.name} · ${name}`, own: true }))) : [];
    return [...own, ...(this.key() ? OURS.filter((v) => v.lang === "uk").map((v) => ({ id: v.id, label: `ElevenLabs · ${v.name}` })) : [])];
  }
  // For settingsFor: the list, the one in use («off»: no «Слухати» for this reader) and the service of the reader's key.
  view(acct, want) {
    const voices = this.voices(acct);
    return { voices, voice: want === "off" ? "off" : (voices.find((v) => v.id === want) || voices[0])?.id || "", key: SERVICES[this.state.keys?.[acct]?.service]?.name || "" };
  }
  // -> { } or { error }. The key is tried at once: its models and voices are asked with it.
  async setKey(acct, key) {
    key = String(key || "").trim();
    const service = key.length < 300 && serviceOf(key);
    if (!service) return { error: "Не впізнаю ключ. Підійде ключ ElevenLabs, Gemini або Cartesia." };
    let models;
    try {
      models = (await SERVICES[service].voices(key)).filter((m) => m.voices.length);
      if (!models.length) return { error: `У цього ключа ${SERVICES[service].name} нема моделей озвучки.` };
    } catch (err) {
      console.error(`listen key ${service}:`, err.message);
      return { error: [400, 401, 403].includes(err.status) ? `${SERVICES[service].name} не прийняв цей ключ.` : `${SERVICES[service].name} не відповідає. Спробуйте ще раз.` };
    }
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", this.seal, iv);
    const enc = Buffer.concat([iv, c.update(key, "utf8"), c.final()]);
    (this.state.keys ??= {})[acct] = { service, enc: Buffer.concat([enc, c.getAuthTag()]).toString("base64"), models };
    this.save();
    return {};
  }
  ownKey(acct) {
    const k = this.state.keys?.[acct];
    if (!k) return null;
    try {
      const b = Buffer.from(k.enc, "base64");
      const d = crypto.createDecipheriv("aes-256-gcm", this.seal, b.subarray(0, 12));
      d.setAuthTag(b.subarray(-16));
      return { service: k.service, key: d.update(b.subarray(12, -16), undefined, "utf8") + d.final("utf8") };
    } catch {
      return null; // sealed with another READER_SECRET
    }
  }
  dropKey(acct) {
    if (this.state.keys) delete this.state.keys[acct];
    this.save();
  }
  drop(acct) {
    if (this.state.accts) delete this.state.accts[acct];
    this.dropKey(acct);
  }

  // ---------- A piece ----------
  // Whose voice makes it and the name its sound is kept under -> { own, what, name } or { why }.
  aim(acct, { text, voice, lang }) {
    const pick = this.voices(acct).find((v) => v.id === voice) || OURS.find((v) => v.id === voice);
    if (!pick) return { why: "bad" };
    let what;
    if (pick.own) {
      const own = this.ownKey(acct);
      if (!own) return { why: "key" };
      const [service, model, ...v] = voice.split("|");
      what = { key: own.key, service, model, voice: v.join("|") };
    } else {
      if (!this.key()) return { why: "month" };
      // Ours reads a book in another language with Джеймс.
      what = { key: this.key(), service: "elevenlabs", model: MODEL, voice: lang === "uk" ? voice : "james" };
    }
    return { own: !!pick.own, what, name: crypto.createHash("sha256").update(JSON.stringify([what.service, what.model, what.voice, lang, text])).digest("hex").slice(0, 32) };
  }
  file(name) {
    return ["mp3", "wav"].map((ext) => path.join(this.dir, `${name}.${ext}`)).find((f) => fs.existsSync(f)) || null;
  }
  // The sound of a piece made before, or null.
  made(acct, { text, voice, lang }) {
    const { name } = this.aim(acct, { text, voice, lang });
    return name ? this.file(name) : null;
  }
  // `lang`: the book's («uk», «en»…); `long`: an hour a day and the month's last part. -> { file } or { why, error }
  async piece(acct, { text, before = "", voice, lang = "uk", touch = false, long = false }) {
    text = String(text || "").trim();
    lang = /^[a-z]{2}$/.test(lang) ? lang : "en";
    if (!text || text.length > PIECE || !/[\p{L}\p{N}]/u.test(text)) return { why: "bad", error: "bad request" };
    const { why, own, what, name } = this.aim(acct, { text, voice, lang });
    if (why) return why === "bad" ? { why, error: "bad request" } : this.no(why);
    const a = this.counts(acct);
    if (touch) a.touched = this.now();
    else if (this.now() - (a.touched || 0) > TOUCH_MS) return this.no("touch");
    const file = this.file(name);
    if (file) {
      const t = new Date(this.now());
      fs.promises.utimes(file, t, t).catch(() => {});
      return { file };
    }
    const same = this.running.get(name);
    if (same) return same;
    if (this.making.has(acct)) return this.no("busy");
    const n = own ? 0 : text.length;
    if (n && a.chars + n > (long ? HOUR : HOUR / 2)) return this.no("day");
    if (n && this.state.chars + n > MONTH - (long ? 0 : KEEP)) return this.no("month");
    a.chars += n;
    this.state.chars += n;
    if (n && !this.state.told && this.state.chars >= (MONTH - KEEP) * 0.8) (this.state.told = true), this.tell(this.state.chars);
    this.save();
    this.making.add(acct);
    const job = this.make(what, { text, before: String(before).slice(-100), lang }, name).then(
      (file) => ({ file }),
      (err) => {
        a.chars = Math.max(0, a.chars - n);
        this.state.chars = Math.max(0, this.state.chars - n);
        this.save();
        this.error = `${new Date(this.now()).toISOString()} ${own ? "own " : ""}${what.service} ${err.message}`;
        console.error("listen:", this.error);
        const spent = err.status === 429 || err.status === 402 || /quota|credit|exhausted/i.test(err.message);
        if (own) return this.no(spent ? "limit" : [401, 403].includes(err.status) ? "key" : "fail");
        return this.no(/quota|credit/i.test(err.message) ? "month" : "fail");
      },
    ).finally(() => (this.making.delete(acct), this.running.delete(name)));
    this.running.set(name, job);
    return job;
  }
  no(why) {
    return { why, error: MESSAGE[why] };
  }
  async make({ key, service, model, voice }, { text, before, lang }, name) {
    const from = Date.now();
    const { buf, ext } = await SERVICES[service].make(key, { model, voice, text, before, lang });
    if (buf.length < 500) throw new Error("empty audio");
    this.last = { service, model, chars: text.length, ms: Date.now() - from, kb: Math.round(buf.length / 1024) };
    const file = path.join(this.dir, `${name}.${ext}`);
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, buf);
    await fs.promises.rename(tmp, file);
    this.trim().catch(() => {});
    return file;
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

module.exports = { Listen, PIECE, HOUR, MONTH, KEEP, TOUCH_MS };

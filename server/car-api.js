// What the phone app asks from the car's screen (docs/reader/car.md): the books being read, a book from the place it was
// left at, its pieces' sound, the place heard. The app has no page there, so the text, the cut and the places are the
// server's (car.js); the sound and its limits are the page's own (listen.js).
const fs = require("fs");
const path = require("path");
const car = require("./car");

const PIECES = 4; // described at once; only one ahead is ever made
const OLD = "Оновіть Читалку в телефоні.";

// How long a made sound is, from its first frame (the services send an even bitrate) or its WAV header.
const RATES = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
function seconds(file) {
  const size = fs.statSync(file).size;
  const h = Buffer.alloc(4096);
  const fd = fs.openSync(file, "r");
  fs.readSync(fd, h, 0, h.length, 0);
  fs.closeSync(fd);
  if (h.toString("latin1", 0, 4) === "RIFF") return (size - 44) / (h.readUInt32LE(28) || Infinity);
  const from = h.toString("latin1", 0, 3) === "ID3" ? 10 + ((h[6] << 21) | (h[7] << 14) | (h[8] << 7) | h[9]) : 0;
  for (let i = from; i < h.length - 4; i++) {
    if (h[i] !== 0xff || (h[i + 1] & 0xe6) !== 0xe2) continue;
    const rate = RATES[h[i + 1] & 8 ? 1 : 2][h[i + 2] >> 4];
    if (rate) return ((size - i) * 8) / (rate * 1000);
  }
  return 0;
}

module.exports = (api, d) => {
  const open = (fn) => async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!d.listens(req)) return res.status(403).json({ error: OLD });
    const b = d.fileOf(req, req.query.path || req.body?.path);
    if (!b) return res.status(404).json({ error: "Цієї книжки вже нема." });
    try {
      await fn(req, res, b, await car.open(b.file));
    } catch (err) {
      console.error("car:", err.message);
      if (!res.headersSent) res.status(500).json({ error: "Не вдалося відкрити книжку." });
    }
  };
  // The voice chosen in «Налаштування» and the book's language, by its letters when the file doesn't say (listen.js).
  const how = (req, b, book) => ({ voice: d.listenView(req).voice, lang: book.lang || (/[а-яіїєґ]/i.test(d.ownBookInfo()(req.acct, b.name).title) ? "uk" : "en") });
  const out = ({ text, share, skip, ...p }) => p;

  // The app's own key, for when there is no page: the page asks with its cookie and hands it over (web-bridge.js).
  api.post("/car-key", (req, res) => {
    const key = d.listens(req) && d.newKey(req);
    res.set("Cache-Control", "no-store");
    return key ? res.json({ key }) : res.status(403).json({ error: "bad request" });
  });

  api.get("/car/books", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!d.listens(req)) return res.status(403).json({ error: OLD });
    if (d.listenView(req).voice === "off") return res.json({ books: [], text: "Озвучку вимкнено" });
    const { list } = await d.shelfOf(req);
    const books = list
      .filter((b) => /\.epub$/i.test(b.path) && b.openedAt && !b.finished && !b.abandoned && !b.aside && !b.protected)
      .sort((x, y) => y.openedAt - x.openedAt)
      .slice(0, 30)
      .map((b) => ({ path: b.path, title: b.title || b.path.replace(/\.epub$/i, ""), author: (b.authors || []).join(", "), pct: b.pct, cover: `/api/car/cover?path=${encodeURIComponent(b.path)}&v=${b.coverAt || Math.round(b.mtime || 0)}` }));
    res.json({ books, text: books.length ? "" : "Тут будуть книжки, які ви читаєте" });
  });
  api.get("/car/cover", d.bookCover);
  // Silence for the time a voice is being made (up to 20 s): without a track the car shows nothing and may let go.
  api.get("/car/wait", (req, res) => res.type("audio/mpeg").sendFile(path.join(__dirname, "car-wait.mp3")));

  // -> { title, author, pieces, base, made, sec }. `made`: the first piece's sound is here, `sec` in it. `base` comes back with every place: where in the book the listening began.
  api.get("/car/open", open(async (req, res, b, book) => {
    const u = d.userState(req.acct);
    const pieces = await car.from(book, d.placeOf(u, b.name).cfi, PIECES);
    if (!pieces.length) return res.status(422).json({ error: "У цій книжці нема тексту для озвучки." });
    const info = d.ownBookInfo()(req.acct, b.name);
    const share = await car.share(book, pieces[0].id);
    // The sound of the whole piece around the place is here already: on at once from the middle of it.
    const whole = await car.whole(book, pieces[0].id);
    const sound = whole && d.listen.made(req.acct, { text: whole.text, ...how(req, b, book) });
    if (sound) pieces.splice(0, pieces.length, whole, ...(await car.from(book, { after: whole.id }, PIECES - 1)));
    const made = !!sound || !!d.listen.made(req.acct, { text: pieces[0].text, ...how(req, b, book) });
    const pct = u.progress?.[b.name]?.pct;
    res.json({ path: b.name, title: info.title, author: (info.authors || []).join(", "), pieces: pieces.map(out), made, sec: sound ? Math.round(seconds(sound) * whole.skip * 10) / 10 : 0, base: { share, pct: Number.isFinite(pct) ? pct : Math.round(share * 100) } });
  }));
  // The pieces after one; none = the book is over.
  api.get("/car/more", open(async (req, res, b, book) => res.json({ pieces: (await car.from(book, { after: String(req.query.after || "") }, PIECES)).map(out) })));
  // Makes a piece's sound and answers when it is there: a player's own request would give up sooner.
  api.post("/car/ready", open(async (req, res, b, book) => {
    const p = await car.piece(book, req.body.id);
    if (!p) return res.status(404).json({ error: OLD });
    const r = await d.listen.piece(req.acct, { text: p.text, before: p.before, ...how(req, b, book), touch: req.body.touch === true, long: d.listenLong(req) });
    if (!r.file) return res.status(r.why === "bad" ? 400 : r.why === "fail" ? 502 : 429).json(r);
    d.firstListen(req, b.name);
    res.json({ ok: true });
  }));
  api.get("/car/sound", open(async (req, res, b, book) => {
    const p = await car.piece(book, req.query.id);
    const file = p && d.listen.made(req.acct, { text: p.text, ...how(req, b, book) });
    if (!file) return res.status(404).end();
    res.type(file.endsWith(".wav") ? "audio/wav" : "audio/mpeg").sendFile(file);
  }));
  // Heard up to here: { path, id, part: 0..1 of the piece, sec: heard since the last time, base, at }.
  api.post("/car/at", open(async (req, res, b, book) => {
    const { id, sec, base, at } = req.body;
    const p = await car.piece(book, id);
    if (!p) return res.status(404).json({ error: OLD });
    const part = Math.max(0, Math.min(1, Number(req.body.part) || 0));
    let left = part * p.parts.reduce((n, s) => n + s.text.length, 0);
    const n = Math.max(0, p.parts.findIndex((s) => (left -= s.text.length) < 0));
    const s = part >= 1 ? p.parts.at(-1) : p.parts[n];
    const share = await car.share(book, id, p.parts.indexOf(s));
    const pct = Number.isFinite(base?.pct) && Number.isFinite(base?.share) ? base.pct + (share - base.share) * 100 : share * 100;
    const heading = (await car.chapter(book, +String(id).split(".")[0])).heading;
    const had = d.userState(req.acct).progress?.[b.name]?.chapter || "";
    if (Number(sec) > 0) d.recordReading(req.acct, {}, 0, d.deviceOf(req.get("user-agent")), null, { [b.name]: Math.min(600, Number(sec)) }), d.saveState();
    // `dev`: the page on the same phone takes it for another device's place and opens there.
    res.json(d.keepPlace(req, { path: b.name, cfi: s.cfi, pct, chapter: heading || had, dev: "car", at }, "car"));
  }));
};

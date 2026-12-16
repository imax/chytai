// «Додати проєкт» on /map (Max 2026-12-16: «Хай додають свої проєкти. Я можу аппрувити»): anyone may send a
// Ukrainian book project the count lacks; it waits until Max shows it (a Telegram button, or «Показати» on /map
// itself when he is signed in) and then appears in «Додані пізніше». The count itself (projects.json) never changes.
// Table `map_added`; refused ones go after 30 days, unanswered after 90 (cleaned at each new one).
const KINDS = { app: "Застосунок або сервіс", media: "Медіа або спільнота", blog: "Блог" };
const DAY_ALL = 50; // sendings a Kyiv day for everyone together

const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
function okUrl(s) {
  let u = clip(s, 300);
  if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
  try {
    const x = new URL(u);
    return /^https?:$/.test(x.protocol) && x.hostname.includes(".") ? x.href : "";
  } catch {
    return "";
  }
}

class MapAdd {
  constructor(db) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS map_added (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, name TEXT NOT NULL,
      url TEXT NOT NULL, what TEXT NOT NULL, kind TEXT NOT NULL, launched TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '',
      by TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'wait', decided TEXT)`);
  }
  // The form's fields checked: { row } or { error } (Ukrainian, shown under the form).
  check(b = {}) {
    const row = { name: clip(b.name, 80), url: okUrl(b.url), what: clip(b.what, 300), kind: KINDS[b.kind] ? b.kind : "", launched: clip(b.launched, 40), contact: clip(b.contact, 120) };
    if (row.name.length < 2) return { error: "Напишіть назву проєкту." };
    if (!row.url) return { error: "Додайте посилання на проєкт." };
    if (row.what.length < 10) return { error: "Напишіть одним реченням, що це." };
    if (!row.kind) return { error: "Оберіть, що це за проєкт." };
    return { row };
  }
  dayCount() {
    const since = new Date(Date.now() - 86400000).toISOString();
    return this.db.prepare("SELECT COUNT(*) AS n FROM map_added WHERE at >= ?").get(since).n;
  }
  add(row, by) {
    const now = Date.now();
    this.db.prepare("DELETE FROM map_added WHERE (state = 'no' AND decided < ?) OR (state = 'wait' AND at < ?)").run(new Date(now - 30 * 86400000).toISOString(), new Date(now - 90 * 86400000).toISOString());
    const r = this.db
      .prepare("INSERT INTO map_added (at, name, url, what, kind, launched, contact, by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(new Date(now).toISOString(), row.name, row.url, row.what, row.kind, row.launched, row.contact, by);
    return Number(r.lastInsertRowid);
  }
  get(id) {
    return this.db.prepare("SELECT * FROM map_added WHERE id = ?").get(Number(id)) || null;
  }
  // state: shown | no. Returns the row, or null when there is none.
  decide(id, state) {
    const row = this.get(id);
    if (!row) return null;
    this.db.prepare("UPDATE map_added SET state = ?, decided = ? WHERE id = ?").run(state, new Date().toISOString(), row.id);
    return { ...row, state };
  }
  shown() {
    return this.db.prepare("SELECT id, name, url, what, kind, launched FROM map_added WHERE state = 'shown' ORDER BY decided DESC").all();
  }
  waiting() {
    return this.db.prepare("SELECT * FROM map_added WHERE state = 'wait' ORDER BY at").all();
  }
}

module.exports = { MapAdd, KINDS, DAY_ALL };

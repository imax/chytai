// The newcomer's letters after the welcome one (Max, 2026-12-29: «мінімальний онбординг email sequence», days +2, +5
// and +7): bring your shelf over, your shelf in Claude and ChatGPT, «Де взяти». Each goes once, and only to a reader who
// has not done the thing it teaches yet, looked at on the day it goes. The words are in web/tip-<key>.md (Markdown as in
// welcome-mail.md), Max edits them. Off until the owner switches it on at /tip-mail/preview; meta `tips:on` keeps that
// moment, and only readers who signed up after it get the letters.
const path = require("path");
const { isSendDay } = require("./digest");

const LETTERS = [
  { key: "shelf", day: 2, who: "менше 5 книжок і нічого не імпортовано", need: (x) => x.books < 5 && !x.imported },
  { key: "chats", day: 5, who: "5 книжок і більше, чат не підключено", need: (x) => x.books >= 5 && !x.chat },
  { key: "places", day: 7, who: "свої книгарні й бібліотеки не вибрано", need: (x) => !x.places },
];
const LAST_DAY = 14; // a letter that waited (the digest's day, the cap, a shelf still empty) may go until then
const GAP = 2; // days between two of these letters
const SEND_HOUR = 10; // Kyiv, with the «Хочу» letters

const dayKyiv = (d) => new Date(d).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
const hourKyiv = (d) => Number(d.toLocaleString("en-GB", { timeZone: "Europe/Kyiv", hour: "2-digit", hourCycle: "h23" }));
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000); // two YYYY-MM-DD

class TipMail {
  constructor({ store, auth, digest, site, ownerId = "owner", log = console.log }) {
    Object.assign(this, { store, auth, digest, site, ownerId, log });
    // One row a letter sent; letter "off" = the reader wants none of them.
    store.db.exec("CREATE TABLE IF NOT EXISTS tip_mail (reader TEXT NOT NULL, letter TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (reader, letter))");
  }
  // When it was switched on (ISO), or "".
  get since() {
    return this.store.db.get("tips:on") || "";
  }
  setOn(on, now = new Date()) {
    if (on && this.since) return;
    this.store.db.set("tips:on", on ? now.toISOString() : "");
  }
  rows(id) {
    return this.store.db.prepare("SELECT letter, day FROM tip_mail WHERE reader = ?").all(id);
  }
  enabled(id) {
    return !this.rows(id).some((r) => r.letter === "off");
  }
  setEnabled(id, on) {
    if (on) this.store.db.prepare("DELETE FROM tip_mail WHERE reader = ? AND letter = 'off'").run(id);
    else this.store.db.prepare("INSERT OR IGNORE INTO tip_mail (reader, letter, day) VALUES (?, 'off', ?)").run(id, dayKyiv(new Date()));
  }
  // Is this reader still in their first days, so the settings show the switch?
  current(reader, now = new Date()) {
    return !!this.since && !!reader && reader.created >= this.since && daysBetween(dayKyiv(reader.created), dayKyiv(now)) <= LAST_DAY;
  }
  // What the reader has done already.
  state(id) {
    const has = (sql) => !!this.store.db.prepare(sql).get(id);
    return {
      books: this.store.db.prepare("SELECT COUNT(*) AS n FROM entries WHERE reader = ?").get(id).n,
      imported: has("SELECT 1 FROM shelf_imports WHERE reader = ? LIMIT 1"),
      chat: has("SELECT 1 FROM oauth_grants WHERE reader = ? LIMIT 1"),
      places: has("SELECT 1 FROM reader_places WHERE reader = ? LIMIT 1"),
    };
  }
  // The letter this reader should get today, or null.
  pick(reader, now = new Date()) {
    const today = dayKyiv(now);
    const age = daysBetween(dayKyiv(reader.created), today);
    if (age < LETTERS[0].day || age > LAST_DAY) return null;
    const rows = this.rows(reader.id);
    if (rows.some((r) => r.letter === "off" || daysBetween(r.day, today) < GAP)) return null;
    const had = new Set(rows.map((r) => r.letter));
    const left = LETTERS.filter((l) => l.day <= age && !had.has(l.key));
    if (!left.length) return null;
    const state = this.state(reader.id);
    return left.find((l) => l.need(state)) || null;
  }
  unsubscribeUrl(id) {
    return `${this.site}/tip-mail/unsubscribe/${encodeURIComponent(id)}/${this.digest.token(id)}`;
  }
  render(reader, key) {
    const off = this.unsubscribeUrl(reader.id);
    const l = require("./welcome-mail").renderLetter(path.join(__dirname, `tip-${key}.md`), { name: reader.name, username: reader.username }, this.site, `tip-${key}`, undefined, { off: { href: off, text: "Не надсилати поради" } });
    return { ...l, headers: { "List-Unsubscribe": `<${off}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
  }
  async test(reader, key) {
    const l = this.render(reader, key);
    await this.auth.send(reader.email, l.subject, l.text, { html: l.html, headers: l.headers, kind: "test" });
  }
  // Who gets what now, of the readers who signed up since the switch.
  due(now = new Date(), since = this.since) {
    if (!since) return [];
    return this.auth
      .readers()
      .filter((r) => r.email && r.id !== this.ownerId && r.created >= since)
      .map((reader) => ({ reader, letter: this.pick(reader, now) }))
      .filter((x) => x.letter);
  }
  // Written down before it goes and struck out when it fails: a run cut off by a restart never mails anyone twice.
  async run({ now = new Date() } = {}) {
    const out = { started: now.toISOString(), sent: 0, errors: [] };
    const db = this.store.db;
    for (const { reader: r, letter } of this.due(now)) {
      if (!this.since) break; // switched off meanwhile
      if (this.auth.mailLog && !this.auth.mailLog.room(r.id, now)) continue; // two letters today: tomorrow
      db.prepare("INSERT OR IGNORE INTO tip_mail (reader, letter, day) VALUES (?, ?, ?)").run(r.id, letter.key, dayKyiv(now));
      try {
        const l = this.render(r, letter.key);
        await this.auth.send(r.email, l.subject, l.text, { html: l.html, headers: l.headers, kind: `tip-${letter.key}` });
        out.sent++;
        this.log(`tip mail ${letter.key} @${r.username}`);
      } catch (e) {
        db.prepare("DELETE FROM tip_mail WHERE reader = ? AND letter = ?").run(r.id, letter.key);
        out.errors.push(`@${r.username}: ${e.message}`);
        this.log(`tip mail @${r.username} failed: ${e.message}`);
      }
    }
    out.finished = new Date().toISOString();
    db.set("tips:last", JSON.stringify(out));
    return out;
  }
  // Once a day from 10:00 Kyiv, checked every ten minutes; on the digest's day only the digest goes.
  schedule() {
    const tick = () => {
      const db = this.store.db;
      const now = new Date();
      const today = dayKyiv(now);
      if (!this.since || hourKyiv(now) < SEND_HOUR || isSendDay(today) || db.get("tips:lastRun") === today || db.get("digest:running")) return;
      db.set("tips:lastRun", today);
      this.run({ now }).catch((e) => this.log(`tip mail run failed: ${e.message}`));
    };
    setInterval(tick, 10 * 60 * 1000).unref();
    setTimeout(tick, 4 * 60 * 1000).unref();
  }
}

module.exports = { TipMail, LETTERS };

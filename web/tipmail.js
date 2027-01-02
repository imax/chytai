// The newcomer's letters after the welcome one (Max, 2026-12-29: «мінімальний онбординг email sequence», days +2, +5
// and +7): bring your shelf over, your shelf in Claude and ChatGPT, «Де взяти». Each goes once, and only to a reader who
// has not done the thing it teaches yet, looked at on the day it goes. The words are in web/tip-<key>.md (Markdown as in
// welcome-mail.md), or what Max published on /admin/mail (letters.js). Off until he switches it on there; meta `tips:on` keeps that
// moment: readers who signed up after it get the letters, and those of the BEFORE days before it get the ones marked
// `before` (Max 2027-01-01: «давай розішлемо і тим хто реєструвався за останній тиждень»).
const letters = require("./letters");
const { isSendDay } = require("./digest");

const LETTERS = [
  { key: "shelf", day: 2, before: true, who: "менше 5 книжок і нічого не імпортовано", need: (x) => x.books < 5 && !x.imported },
  { key: "chats", day: 5, before: true, who: "5 книжок і більше, чат не підключено", need: (x) => x.books >= 5 && !x.chat },
  { key: "places", day: 7, who: "свої книгарні й бібліотеки не вибрано", need: (x) => !x.places },
];
const LAST_DAY = 14; // a letter that waited (the digest's day, the cap, a shelf still empty) may go until then
const BEFORE = 7; // days of sign-ups before the switch
const GAP = 2; // days between two of these letters
const PAUSE = 250; // ms between two letters: Resend takes 10 requests a second, and sign-in codes need theirs (2027-01-02)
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
  // Does this letter go to readers who signed up when this one did?
  covers(letter, reader) {
    const since = this.since;
    if (!since) return false;
    return reader.created >= since || (!!letter.before && daysBetween(dayKyiv(reader.created), dayKyiv(since)) <= BEFORE);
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
    return !!reader && LETTERS.some((l) => this.covers(l, reader)) && daysBetween(dayKyiv(reader.created), dayKyiv(now)) <= LAST_DAY;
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
    const left = LETTERS.filter((l) => l.day <= age && !had.has(l.key) && this.covers(l, reader));
    if (!left.length) return null;
    const state = this.state(reader.id);
    return left.find((l) => l.need(state)) || null;
  }
  unsubscribeUrl(id) {
    return `${this.site}/tip-mail/unsubscribe/${encodeURIComponent(id)}/${this.digest.token(id)}`;
  }
  // `src`: words not published yet (/admin/mail).
  render(reader, key, src = letters.source(`tip-${key}`)) {
    const off = this.unsubscribeUrl(reader.id);
    const l = require("./welcome-mail").renderLetter(null, { name: reader.name, username: reader.username }, this.site, `tip-${key}`, undefined, { src, off: { href: off, text: "Не надсилати поради" } });
    return { ...l, headers: { "List-Unsubscribe": `<${off}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
  }
  // Who gets what now.
  due(now = new Date()) {
    if (!this.since) return [];
    return this.auth
      .readers()
      .filter((r) => r.email && r.id !== this.ownerId)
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
      await new Promise((done) => setTimeout(done, PAUSE));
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

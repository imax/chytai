// The star by the name of the most active readers (Max 2026-12-27: «просто зірочку для найбільш активних користувачів»).
// Active = on at least DAYS different days of the last 30 added a book to the shelf or rated one (Max the same day: books
// are what the site is about, so the Club, lists and events don't count), or read 10+ minutes in the reader (Max
// 2026-12-27: «також давати зірочку якщо активний читач в Читалці»). Days, not books, so an import is one day; the
// shelf's days only where the reader was here (`visits`), because an import brings its own old «added» dates.
const DAYS = 4;
const KEEP = 10 * 60 * 1000;
const READER_EVERY = 60 * 60 * 1000;
const READER = "star:reader"; // meta: the reader's last answer { account: [days] }, for a restart and while it is down

class ActiveStar {
  // `readerDays()`: asks the reader (server/index.js /api/site-admin/active-days) → { days }.
  constructor(db, readerDays) {
    this.db = db;
    this.readerDays = readerDays;
    this.kept = null;
    this.askAt = 0;
  }
  // Once an hour, never waited for: the pages show the last answer meanwhile.
  ask() {
    if (Date.now() < this.askAt) return;
    this.askAt = Date.now() + READER_EVERY;
    this.asking = this.readerDays()
      .then(({ days }) => {
        this.db.set(READER, JSON.stringify(days));
        this.kept = null;
      })
      .catch((e) => {
        this.askAt = Date.now() + KEEP;
        console.log(`star: the reader's days: ${e.message}`);
      });
  }
  // The readers' ids, counted at most every 10 minutes (a few ms on the data of December 2026).
  ids() {
    this.ask();
    if (this.kept && Date.now() - this.kept.at < KEEP) return this.kept.ids;
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    // `visits` has Kyiv days, the marks are in UTC: +2 hours (in summer an hour short, which is fine here).
    const rows = this.db
      .prepare(
        `SELECT DISTINCT a.reader, v.day FROM (
          SELECT reader, added AS t FROM entries WHERE added >= $since
          UNION ALL SELECT reader, at FROM rated WHERE at >= $since
        ) a JOIN visits v ON v.reader = a.reader AND v.day = date(a.t, '+2 hours')`
      )
      .all({ $since: since });
    const days = new Map();
    const add = (id, day) => days.set(id, (days.get(id) || new Set()).add(day));
    for (const r of rows) add(r.reader, r.day);
    for (const [id, list] of Object.entries(JSON.parse(this.db.get(READER) || "{}"))) for (const day of list) if (day >= since) add(id, day);
    this.kept = { at: Date.now(), ids: new Set([...days].filter(([, d]) => d.size >= DAYS).map(([id]) => id)) };
    return this.kept.ids;
  }
  has(id) {
    return this.ids().has(id);
  }
}

module.exports = { ActiveStar };

// The star by the name of the most active readers (Max 2026-12-27: «просто зірочку для найбільш активних користувачів»).
// Active = did something on the site on at least DAYS different days of the last 30: a book on the shelf added or
// changed, a topic or an answer in the Club, a comment on a list. Days, not books, so an import counts as one day; only
// days the reader was here (`visits`), because an import brings its own old «added» dates.
const DAYS = 4; // 3 at first; Max the same day: «може більш жорсткий фільтр»
const KEEP = 10 * 60 * 1000;

class ActiveStar {
  constructor(db) {
    this.db = db;
    this.kept = null;
  }
  // The readers' ids, counted at most every 10 minutes (about 4 ms on the data of December 2026).
  ids() {
    if (this.kept && Date.now() - this.kept.at < KEEP) return this.kept.ids;
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    // `visits` has Kyiv days, the marks are in UTC: +2 hours (in summer an hour short, which is fine here).
    const rows = this.db
      .prepare(
        `SELECT a.reader FROM (
          SELECT reader, updated AS t FROM entries WHERE updated >= $since
          UNION ALL SELECT reader, added FROM entries WHERE added >= $since
          UNION ALL SELECT reader, created FROM club_topics WHERE created >= $since
          UNION ALL SELECT reader, created FROM club_posts WHERE created >= $since
          UNION ALL SELECT reader, created FROM list_comments WHERE created >= $since
        ) a JOIN visits v ON v.reader = a.reader AND v.day = date(a.t, '+2 hours')
        GROUP BY a.reader HAVING COUNT(DISTINCT v.day) >= ${DAYS}`
      )
      .all({ $since: since });
    this.kept = { at: Date.now(), ids: new Set(rows.map((r) => r.reader)) };
    return this.kept.ids;
  }
  has(id) {
    return this.ids().has(id);
  }
}

module.exports = { ActiveStar };

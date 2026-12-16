// A one-off giveaway (Max 2026-12-14, the New Year one): «Беру участь» on its page (/readcember), and by the end of
// the month at least 5 books with a first rating set that month (the `rated` log; imports count, they are the reader's
// own history) and at least one diary entry that month (the reader's items kind `diary`, hand or auto: asked from the
// reader's /api/site-admin/diary-count). One account a mailbox (draw.js mailbox), no throwaway mail, not the owner.
// Winners are drawn later (Max: «механізм можна пізніше»).
const { mailbox, throwaway, kyivTime } = require("./draw");

const GIVEAWAY = {
  key: "ny2027",
  path: "/readcember",
  from: "2026-12-01", // Kyiv days, both included
  to: "2026-12-31",
  drawDay: "2027-01-01",
  drawTime: "12:00",
  prizes: 5,
  needRated: 5,
  needDiary: 1,
};
const nextDay = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

class Giveaway {
  constructor({ store, auth, ownerId = "owner", diaryCounts, g = GIVEAWAY }) {
    this.store = store;
    this.auth = auth;
    this.ownerId = ownerId;
    this.db = store.db;
    this.g = g;
    this.diaryCounts = diaryCounts; // async (ids, from, to) => { id: n }
    this.start = kyivTime(g.from).toISOString();
    this.end = kyivTime(nextDay(g.to)).toISOString();
    this.cache = new Map(); // reader -> { at, n }: the diary count, a minute
  }
  get open() {
    return Date.now() < Date.parse(this.end);
  }
  joinedAt(readerId) {
    return this.db.prepare("SELECT at FROM giveaway WHERE key = ? AND reader = ?").get(this.g.key, readerId)?.at || null;
  }
  join(readerId) {
    if (this.joinedAt(readerId)) return false;
    this.db.prepare("INSERT OR IGNORE INTO giveaway (key, reader, at) VALUES (?, ?, ?)").run(this.g.key, readerId, new Date().toISOString());
    return true;
  }
  leave(readerId) {
    this.db.prepare("DELETE FROM giveaway WHERE key = ? AND reader = ?").run(this.g.key, readerId);
  }
  joinedAll() {
    return this.db.prepare("SELECT reader, at FROM giveaway WHERE key = ? ORDER BY at").all(this.g.key);
  }
  count() {
    return this.db.prepare("SELECT COUNT(*) AS n FROM giveaway WHERE key = ?").get(this.g.key).n;
  }

  // Books first rated within the giveaway's days and still rated now, per reader (one reader: that reader only).
  rated(readerId = null) {
    const rows = this.db
      .prepare(`SELECT r.reader, r.book, MIN(r.at) AS first FROM rated r JOIN entries e ON e.reader = r.reader AND e.book = r.book AND e.rating IS NOT NULL ${readerId ? "WHERE r.reader = ?" : ""} GROUP BY r.reader, r.book HAVING first >= ? AND first < ?`)
      .all(...(readerId ? [readerId] : []), this.start, this.end);
    const by = new Map();
    for (const r of rows) {
      if (!this.store.book(r.book)) continue;
      by.set(r.reader, (by.get(r.reader) || 0) + 1);
    }
    return readerId ? by.get(readerId) || 0 : by;
  }

  async diary(readerId) {
    const c = this.cache.get(readerId);
    if (c && Date.now() - c.at < 60000) return c.n;
    const n = (await this.diaryCounts([readerId], this.g.from, this.g.to))[readerId] || 0;
    this.cache.set(readerId, { at: Date.now(), n });
    return n;
  }

  // Why a joined reader can't win, or "": the owner, no mail, a throwaway one, a mailbox another account joined with first.
  outs() {
    const seen = new Set();
    const out = new Map();
    for (const { reader: id } of this.joinedAll()) {
      const r = this.auth.reader(id);
      const box = mailbox(r?.email);
      const why = !r ? "gone" : id === this.ownerId ? "owner" : !r.email ? "no mail" : throwaway(r.email) ? "throwaway mail" : seen.has(box) ? "same mailbox" : "";
      if (!why) seen.add(box);
      out.set(id, why);
    }
    return out;
  }

  // What the page shows a reader: guest, out (not joined), or joined with the two counts.
  async status(user) {
    if (!user) return { state: "guest" };
    const at = this.joinedAt(user.id);
    if (!at) return { state: "out" };
    const rated = this.rated(user.id);
    let diary = null;
    try {
      diary = await this.diary(user.id);
    } catch (err) {
      console.log(`giveaway: diary ${err.message}`);
    }
    const why = this.outs().get(user.id) || "";
    return { state: "in", at, rated, diary, why, done: rated >= this.g.needRated && diary >= this.g.needDiary };
  }

  // Every participant with progress, for /admin/readers: [{ reader, at, rated, diary, why, done }], done first.
  async entrants() {
    const joined = this.joinedAll();
    const rated = this.rated();
    let diary = {};
    try {
      diary = joined.length ? await this.diaryCounts(joined.map((j) => j.reader), this.g.from, this.g.to) : {};
    } catch (err) {
      console.log(`giveaway: diary counts ${err.message}`);
      diary = null;
    }
    const outs = this.outs();
    const list = joined.map(({ reader: id, at }) => {
      const r = { reader: this.auth.reader(id), at, rated: rated.get(id) || 0, diary: diary ? diary[id] || 0 : null, why: outs.get(id) || "" };
      r.done = !r.why && r.rated >= this.g.needRated && r.diary >= this.g.needDiary;
      return r;
    });
    return list.filter((x) => x.reader).sort((a, b) => b.done - a.done || b.rated - a.rated || a.at.localeCompare(b.at));
  }
}

module.exports = { Giveaway, GIVEAWAY };

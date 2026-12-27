// A one-off giveaway (Max 2026-12-14; 2026-12-21, under his Threads post: a test one, 3 certificates, the draw on Sunday
// 27.12 at 19:00, no opt-in). Every reader who, from 1 December until the draw, gave a first rating to at least 5
// books (the `rated` log; imports count, they are the reader's own history) is in. A diary entry was a condition too
// until Max dropped it on 2026-12-21 («не будемо ускладнювати людям життя»): needDiary 0 asks the reader nothing, a
// number brings it back (the reader's items kind `diary`, hand or auto, via /api/site-admin/diary-count). One account a
// mailbox (draw.js mailbox), no throwaway mail, not the owner. Max draws the winners himself (random numbers) and
// marks them on /admin/readers, from where their letter goes (giveaway-mail.md, Max 2026-12-27).
const path = require("path");
const { mailbox, throwaway, kyivTime } = require("./draw");

const MAIL = path.join(__dirname, "giveaway-mail.md");
const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const GIVEAWAY = {
  key: "ny2027",
  path: "/readcember",
  from: "2026-12-01", // Kyiv days, both included
  to: "2026-12-27",
  until: "19:00", // the last day ends at the draw
  drawDay: "2026-12-27",
  drawTime: "19:00",
  drawText: "у неділю, 27 грудня, о 19:00",
  prizes: 3,
  needRated: 5,
  needDiary: 0, // Max 2026-12-21: only the ratings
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
    this.end = (g.until ? kyivTime(g.to, g.until) : kyivTime(nextDay(g.to))).toISOString();
    this.cache = new Map(); // reader -> { at, n }: the diary count, a minute
  }
  get open() {
    return Date.now() < Date.parse(this.end);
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

  // Why a reader can't win, or "": the owner, no mail, a throwaway one, a mailbox an older account already has.
  outs(ids) {
    const seen = new Set();
    const out = new Map();
    const rows = ids.map((id) => [id, this.auth.reader(id)]).sort((a, b) => String(a[1]?.created || "").localeCompare(String(b[1]?.created || "")));
    for (const [id] of rows) {
      const r = this.auth.reader(id);
      const box = mailbox(r?.email);
      const why = !r ? "gone" : id === this.ownerId ? "owner" : !r.email ? "no mail" : throwaway(r.email) ? "throwaway mail" : seen.has(box) ? "same mailbox" : "";
      if (!why) seen.add(box);
      out.set(id, why);
    }
    return out;
  }

  // What the page shows: a guest, or a reader with the two counts.
  async status(user) {
    if (!user) return { state: "guest" };
    const rated = this.rated(user.id);
    let diary = null;
    if (this.g.needDiary)
      try {
        diary = await this.diary(user.id);
      } catch (err) {
        console.log(`giveaway: diary ${err.message}`);
      }
    const ids = [...this.rated().keys()];
    if (!ids.includes(user.id)) ids.push(user.id);
    const why = this.outs(ids).get(user.id) || "";
    // Read books on the shelf with no rating yet: the page sends to the shelf («Оцінити»), where they have stars in their row.
    const unrated = this.db.prepare("SELECT book FROM entries WHERE reader = ? AND status = 'read' AND rating IS NULL").all(user.id).filter((r) => this.store.book(r.book)).length;
    return { state: "in", rated, diary, unrated, why, done: rated >= this.g.needRated && (!this.g.needDiary || diary >= this.g.needDiary) };
  }

  // Every reader with a rating in the days, with both counts, for /admin/readers: [{ reader, rated, diary, why, done }].
  async entrants() {
    const rated = this.rated();
    const ids = [...rated.keys()];
    let diary = {};
    if (this.g.needDiary)
      try {
        diary = ids.length ? await this.diaryCounts(ids, this.g.from, this.g.to) : {};
      } catch (err) {
        console.log(`giveaway: diary counts ${err.message}`);
        diary = null;
      }
    const outs = this.outs(ids);
    const list = ids.map((id) => {
      const r = { reader: this.auth.reader(id), rated: rated.get(id) || 0, diary: diary ? diary[id] || 0 : null, why: outs.get(id) || "" };
      r.done = !r.why && r.rated >= this.g.needRated && (!this.g.needDiary || r.diary >= this.g.needDiary);
      return r;
    });
    return list.filter((x) => x.reader).sort((a, b) => b.done - a.done || b.rated - a.rated);
  }

  // The winners: [{ id, email, reader | null, sent }]. The address is the one the letter goes to.
  winners() {
    return this.db.prepare("SELECT id, reader, email, sent FROM giveaway_winners WHERE key = ? ORDER BY id").all(this.g.key).map((w) => ({ ...w, reader: w.reader ? this.auth.reader(w.reader) : null }));
  }
  // For the page (Max 2026-12-27: names with links to their profiles): only those whose letter is sent, so a wrong pick
  // on the admin page is never public; a winner with no account has no name to show.
  announced() {
    return this.winners().filter((w) => w.sent && w.reader).map((w) => ({ name: w.reader.name, href: `/@${w.reader.username}` }));
  }
  winner(id) {
    return this.winners().find((w) => w.id === Number(id)) || null;
  }
  // By «@нікнейм» or an address (a reader's address finds the reader). Gives back what went wrong, or "".
  addWinner(who) {
    who = String(who || "").trim().replace(/^https?:\/\/[^/]+\/(?=@)/, "");
    const isMail = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(who);
    const reader = isMail ? this.auth.byEmail(who.toLowerCase()) : this.auth.byUsername(who.replace(/^@/, "").toLowerCase());
    if (!isMail && !reader) return `Немає читача «${who}».`;
    const email = reader ? reader.email : who.toLowerCase();
    if (!email) return `@${reader.username} не має пошти.`;
    const r = this.db.prepare("INSERT OR IGNORE INTO giveaway_winners (key, reader, email, added) VALUES (?, ?, ?, ?)").run(this.g.key, reader?.id || null, email, new Date().toISOString());
    return r.changes ? "" : "Цей переможець уже в списку.";
  }
  removeWinner(id) {
    this.db.prepare("DELETE FROM giveaway_winners WHERE key = ? AND id = ?").run(this.g.key, Number(id));
  }

  // The winner's letter. `certificate` (a code or a link) is only put into it, never stored or logged; without one the
  // letter says it comes separately (a Yakaboo PDF Max forwards himself).
  letter(certificate, site) {
    const cert = String(certificate || "").trim().slice(0, 500);
    const mark = "GWCERTIFICATE"; // filled in after the Markdown, so a code's _ and * stay as they are
    const drop = cert ? "Без коду:" : "З кодом:";
    const edit = (s) => s.split(/\n\s*\n/).filter((p) => !p.startsWith(drop)).map((p) => p.replace(/^(З кодом|Без коду):\s*/, "")).join("\n\n");
    const l = require("./welcome-mail").renderLetter(MAIL, { certificate: mark }, site, "giveaway", edit);
    const html = /^https?:\/\/\S+$/.test(cert) ? `<a style="color:#1b1a17" href="${esc(cert)}">${esc(cert)}</a>` : esc(cert);
    return { subject: l.subject, text: l.text.replaceAll(mark, () => cert), html: l.html.replaceAll(mark, () => html) };
  }
  // Sends it once: a second press while it goes, or after, does nothing. Gives back what went wrong, or "".
  async sendWinner(id, certificate, site) {
    const w = this.winner(id);
    if (!w) return "Немає такого переможця.";
    // auth.send skips a blocked address silently; here Max must know.
    if (this.auth.guard && !this.auth.guard.allowed(w.email)) return `Пошта ${w.email} не приймає наших листів.`;
    const l = this.letter(certificate, site);
    if (!this.db.prepare("UPDATE giveaway_winners SET sent = ? WHERE id = ? AND sent IS NULL").run(new Date().toISOString(), w.id).changes) return "Цей лист уже надіслано.";
    try {
      await this.auth.send(w.email, l.subject, l.text, { html: l.html, kind: "giveaway" });
      return "";
    } catch (err) {
      this.db.prepare("UPDATE giveaway_winners SET sent = NULL WHERE id = ?").run(w.id);
      return `Не надіслано на ${w.email}: ${err.message}`;
    }
  }
}

module.exports = { Giveaway, GIVEAWAY };

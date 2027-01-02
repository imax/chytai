// The giveaway on /readcember. The first (Max 2026-12-14/21, key ny2027): 3 certificates, drawn 27.12. The second (Max
// 2026-12-28: «повторимо акцію ще на тиждень», key week2027): 28.12-3.01, only the new ratings and reviews of these
// days. No opt-in: in is every reader with at least needRated books that got their first rating (the `rated` log;
// imports count, they are the reader's own history) or first review (the `reviewed` log) in the days. needDiary 0 asks
// for no diary entry (Max 2026-12-21: «не будемо ускладнювати людям життя»), a number brings it back (the reader's items
// kind `diary`, hand or auto, via /api/site-admin/diary-count). One account a mailbox (draw.js mailbox), no throwaway
// mail, not the owner, not a winner of the `past` draw. Max draws the winners himself (random numbers) and marks them on
// /admin/readers, from where their letters go (giveaway-mail.md, Max 2026-12-27).
const { mailbox, throwaway, kyivTime } = require("./draw");

const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Since 2027-01-02 it repeats every week by itself (Max: «зробимо це на постійній основі»): Monday to Sunday 19:00 Kyiv,
// until Max presses «Зупинити» on /admin/readers (meta `giveaway:last` = the Monday of the last week).
const GIVEAWAY = {
  path: "/readcember",
  until: "19:00", // Sunday's draw; what is rated after it counts for the next week
  prizes: 3,
  needRated: 5, // books with a new rating or review
  needDiary: 0,
};
// The two rounds from before the weekly ones keep their keys; a later one is w<its Monday>.
const EARLY = [
  { key: "ny2027", from: "2026-12-01", to: "2026-12-27" },
  { key: "week2027", from: "2026-12-28", to: "2027-01-03" },
];
const MONTHS = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dayText = (day) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
const endOf = (to) => kyivTime(to, GIVEAWAY.until).toISOString();

// A round by any Kyiv day in it: its days, words and bounds (UTC), and the round before (`past`: its winners sit out).
function daysOf(day) {
  const early = day <= EARLY[0].to ? EARLY[0] : EARLY.find((x) => x.from <= day && day <= x.to);
  if (early) return early;
  const from = addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
  return { key: `w${from}`, from, to: addDays(from, 6) };
}
let kept = null; // the last one asked for: every page asks for today's (the bar)
function roundOf(day) {
  const r = daysOf(day);
  if (kept?.key === r.key) return kept;
  const before = r === EARLY[0] ? null : addDays(r.from, -1); // the Sunday of the draw before
  return (kept = {
    ...GIVEAWAY,
    ...r,
    fromText: dayText(r.from),
    toText: dayText(r.to),
    drawText: `у неділю, ${dayText(r.to)}, о ${GIVEAWAY.until}`,
    start: EARLY.includes(r) ? kyivTime(r.from).toISOString() : endOf(before),
    end: endOf(r.to),
    past: before && { key: daysOf(before).key, text: dayText(before) },
  });
}
const nextRound = (r) => roundOf(addDays(r.to, 1));
const roundByKey = (key) => roundOf(EARLY.find((x) => x.key === key)?.from || key.slice(1));

// The pasted codes, one a line; a single line for several winners is cut at spaces and commas. The page runs this same
// function to show who gets which, so it must stand on its own.
function codesOf(text, n) {
  const lines = String(text || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  return lines.length === 1 && n > 1 ? lines[0].split(/[\s,;]+/).filter(Boolean) : lines;
}

class Giveaway {
  constructor({ store, auth, ownerId = "owner", diaryCounts, now = () => Date.now(), pause = 600 }) {
    Object.assign(this, { store, auth, ownerId, diaryCounts, now, pause });
    this.db = store.db;
    this.cache = new Map(); // reader -> { at, n }: the diary count, a minute
  }
  // The round the page shows: this week's, or the last one once Max has stopped it.
  get g() {
    const day = new Date(this.now()).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
    const last = this.last;
    return roundOf(last && last < day ? last : day);
  }
  get last() {
    return this.db.get("giveaway:last") || "";
  }
  // «Зупинити»: this week's draw is the last. «Продовжити»: this calendar week is on again.
  stop(on) {
    if (on) this.db.set("giveaway:last", this.g.from);
    else this.db.prepare("DELETE FROM meta WHERE key = 'giveaway:last'").run();
  }
  ended(g = this.g) {
    return this.now() >= Date.parse(g.end);
  }
  get open() {
    return !this.ended();
  }
  // The round Max draws on /admin/readers: last week's until all its letters are out (he may draw late), then this one.
  get drawing() {
    const g = this.g;
    if (!this.ended(g) && g.past && this.winners(g.past.key).filter((w) => w.sent).length < g.prizes) return roundByKey(g.past.key);
    return g;
  }
  // Books first rated or first reviewed within the giveaway's days, that rating or review still there, per reader (one
  // reader: that reader only). A book with both counts once.
  rated(readerId = null, g = this.g) {
    const firsts = (log, has) => `SELECT r.reader, r.book FROM ${log} r JOIN entries e ON e.reader = r.reader AND e.book = r.book AND ${has} ${readerId ? "WHERE r.reader = ?" : ""} GROUP BY r.reader, r.book HAVING MIN(r.at) >= ? AND MIN(r.at) < ?`;
    const args = [...(readerId ? [readerId] : []), g.start, g.end];
    const rows = this.db.prepare(`${firsts("rated", "e.rating IS NOT NULL")} UNION ${firsts("reviewed", "e.note != ''")}`).all(...args, ...args);
    const by = new Map();
    for (const r of rows) {
      if (!this.store.book(r.book)) continue;
      by.set(r.reader, (by.get(r.reader) || 0) + 1);
    }
    return readerId ? by.get(readerId) || 0 : by;
  }

  async diary(readerId) {
    const g = this.g;
    const c = this.cache.get(readerId);
    if (c && Date.now() - c.at < 60000) return c.n;
    const n = (await this.diaryCounts([readerId], g.from, g.to))[readerId] || 0;
    this.cache.set(readerId, { at: Date.now(), n });
    return n;
  }

  // Why a reader can't win, or "": the owner, no mail, a throwaway one, a mailbox an older account already has,
  // a winner of the past draw.
  outs(ids, g = this.g) {
    const won = new Set(g.past ? this.winners(g.past.key).filter((w) => w.sent).map((w) => mailbox(w.reader?.email || w.email)) : []);
    const seen = new Set();
    const out = new Map();
    const rows = ids.map((id) => [id, this.auth.reader(id)]).sort((a, b) => String(a[1]?.created || "").localeCompare(String(b[1]?.created || "")));
    for (const [id] of rows) {
      const r = this.auth.reader(id);
      const box = mailbox(r?.email);
      const why = !r ? "gone" : id === this.ownerId ? "owner" : !r.email ? "no mail" : throwaway(r.email) ? "throwaway mail" : won.has(box) ? "won" : seen.has(box) ? "same mailbox" : "";
      if (!why) seen.add(box);
      out.set(id, why);
    }
    return out;
  }

  // What the page shows: a guest, or a reader with the two counts.
  async status(user) {
    if (!user) return { state: "guest" };
    const g = this.g;
    const rated = this.rated(user.id, g);
    let diary = null;
    if (g.needDiary)
      try {
        diary = await this.diary(user.id);
      } catch (err) {
        console.log(`giveaway: diary ${err.message}`);
      }
    const ids = [...this.rated(null, g).keys()];
    if (!ids.includes(user.id)) ids.push(user.id);
    const why = this.outs(ids, g).get(user.id) || "";
    // Read books on the shelf with no rating yet: the page sends to the shelf («Оцінити»), where they have stars in their row.
    const unrated = this.db.prepare("SELECT book FROM entries WHERE reader = ? AND status = 'read' AND rating IS NULL").all(user.id).filter((r) => this.store.book(r.book)).length;
    return { state: "in", rated, diary, unrated, why, done: rated >= g.needRated && (!g.needDiary || diary >= g.needDiary) };
  }

  // Every reader with a rating in the days, with both counts, for /admin/readers: [{ reader, rated, diary, why, done }].
  async entrants(g = this.g) {
    const rated = this.rated(null, g);
    const ids = [...rated.keys()];
    let diary = {};
    if (g.needDiary)
      try {
        diary = ids.length ? await this.diaryCounts(ids, g.from, g.to) : {};
      } catch (err) {
        console.log(`giveaway: diary counts ${err.message}`);
        diary = null;
      }
    const outs = this.outs(ids, g);
    const list = ids.map((id) => {
      const r = { reader: this.auth.reader(id), rated: rated.get(id) || 0, diary: diary ? diary[id] || 0 : null, why: outs.get(id) || "" };
      r.done = !r.why && r.rated >= g.needRated && (!g.needDiary || r.diary >= g.needDiary);
      return r;
    });
    return list.filter((x) => x.reader).sort((a, b) => b.done - a.done || b.rated - a.rated);
  }

  // The winners: [{ id, email, reader | null, sent, certificate }]. The address is the one the letter goes to.
  winners(key = this.g.key) {
    return this.db.prepare("SELECT id, reader, email, sent, certificate FROM giveaway_winners WHERE key = ? ORDER BY id").all(key).map((w) => ({ ...w, reader: w.reader ? this.auth.reader(w.reader) : null }));
  }
  // For the page (Max 2026-12-27: names with links to their profiles): only those whose letter is sent, so a wrong pick
  // on the admin page is never public; a winner with no account has no name to show.
  announced(key) {
    return this.winners(key).filter((w) => w.sent && w.reader).map((w) => ({ name: w.reader.name, href: `/@${w.reader.username}` }));
  }
  // By «@нікнейм» or an address (a reader's address finds the reader). Gives back what went wrong, or "".
  addWinner(who) {
    who = String(who || "").trim().replace(/^https?:\/\/[^/]+\/(?=@)/, "");
    const isMail = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(who);
    const reader = isMail ? this.auth.byEmail(who.toLowerCase()) : this.auth.byUsername(who.replace(/^@/, "").toLowerCase());
    if (!isMail && !reader) return `Немає читача «${who}».`;
    const email = reader ? reader.email : who.toLowerCase();
    if (!email) return `@${reader.username} не має пошти.`;
    const r = this.db.prepare("INSERT OR IGNORE INTO giveaway_winners (key, reader, email, added) VALUES (?, ?, ?, ?)").run(this.drawing.key, reader?.id || null, email, new Date().toISOString());
    return r.changes ? "" : "Цей переможець уже в списку.";
  }
  removeWinner(id) {
    this.db.prepare("DELETE FROM giveaway_winners WHERE key = ? AND id = ?").run(this.drawing.key, Number(id));
  }

  // The winner's letter with the code (or a link) in it.
  letter(certificate, site, src = require("./letters").source("giveaway")) {
    const cert = String(certificate).trim();
    const mark = "GWCERTIFICATE"; // filled in after the Markdown, so a code's _ and * stay as they are
    const l = require("./welcome-mail").renderLetter(null, { certificate: mark }, site, "giveaway", undefined, { src });
    const html = /^https?:\/\/\S+$/.test(cert) ? `<a style="color:#1b1a17" href="${esc(cert)}">${esc(cert)}</a>` : esc(cert);
    return { subject: l.subject, text: l.text.replaceAll(mark, () => cert), html: l.html.replaceAll(mark, () => html) };
  }
  // All the codes at once (Max 2027-01-02: «просто одне поле»): the first to the first winner still without a letter and
  // so on. `ids`: the winners the page paired them with; if the list has changed since, nothing goes. Who got which is
  // kept in `certificate`, before the letter goes: one that fails keeps its code, and the field offers it again.
  // Gives back what went wrong, or "".
  async sendCodes(text, ids, site) {
    if (this.sending) return "Листи вже надсилаються.";
    const g = this.drawing;
    const to = this.winners(g.key).filter((w) => !w.sent);
    if (!to.length) return "Немає кому надсилати: спершу додайте переможців.";
    if (to.map((w) => w.id).join() !== String(ids || "")) return "Список переможців змінився, перевірте, кому який код, і надішліть ще раз.";
    const codes = codesOf(text, to.length);
    if (codes.length !== to.length) return `Переможців без листа: ${to.length}, а кодів: ${codes.length}.`;
    if (codes.some((c) => c.length > 500)) return "Задовгий код.";
    if (new Set(codes).size !== codes.length) return "Один код вставлено двічі.";
    const used = this.db.prepare("SELECT email FROM giveaway_winners WHERE certificate = ? AND sent IS NOT NULL");
    for (const c of codes) if (used.get(c)) return `Код ${c} уже надіслано на ${used.get(c).email}.`;
    // auth.send skips a blocked address silently; here Max must know.
    const blocked = to.find((w) => this.auth.guard && !this.auth.guard.allowed(w.email));
    if (blocked) return `Пошта ${blocked.email} не приймає наших листів. Нічого не надіслано.`;
    this.sending = true;
    try {
      const keep = this.db.prepare("UPDATE giveaway_winners SET certificate = ? WHERE id = ?");
      this.db.tx(() => to.forEach((w, i) => keep.run(codes[i], w.id)));
      const failed = [];
      for (const [i, w] of to.entries()) {
        if (i) await new Promise((ok) => setTimeout(ok, this.pause)); // Resend allows 2 a second
        const l = this.letter(codes[i], site);
        this.db.prepare("UPDATE giveaway_winners SET sent = ? WHERE id = ?").run(new Date().toISOString(), w.id);
        try {
          await this.auth.send(w.email, l.subject, l.text, { html: l.html, kind: "giveaway" });
        } catch (err) {
          this.db.prepare("UPDATE giveaway_winners SET sent = NULL WHERE id = ?").run(w.id);
          failed.push(`${w.email}: ${err.message}`);
        }
      }
      return failed.length ? `Не надіслано на ${failed.join("; ")}. Код лишився в полі, спробуйте ще раз.` : "";
    } finally {
      this.sending = false;
    }
  }

  // Past rounds with winners, newest first, for /admin/readers: who got which code.
  history() {
    const now = this.drawing.key;
    return this.db.prepare("SELECT key FROM giveaway_winners GROUP BY key").all().filter((r) => r.key !== now).map((r) => ({ round: roundByKey(r.key), winners: this.winners(r.key) })).sort((a, b) => b.round.to.localeCompare(a.round.to));
  }

  // The letter to everyone after a draw (Max 2027-01-02, as his of 2026-12-28): last week's winners, the next draw. The
  // words are the template `giveaway-week` on /admin/mail; it becomes a draft of «Окремий лист» (newsmail.js), which Max
  // sends himself. { id, round, next } once every picked winner has a letter and the next draw is still ahead, else null.
  weekNews() {
    const d = this.drawing;
    const round = this.winners(d.key).length ? d : d.past && roundByKey(d.past.key);
    if (!round || round.key === "ny2027") return null; // its letter was written by hand
    if (this.winners(round.key).some((w) => !w.sent) || !this.announced(round.key).length) return null;
    const next = nextRound(round);
    if (this.ended(next) || (this.last && this.last < next.from)) return null;
    return { id: `giveaway:${round.key}`, round, next };
  }
  weekWords(news, words = require("./letters").words("giveaway-week")) {
    return fillWeek(words, this.announced(news.round.key), news.next);
  }
}

// {winners} as Markdown links and {draw}; {site}, {name} and {username} are the letter's own (newsmail.js). A reader's
// name can't bring Markdown, HTML or an insert of its own.
function fillWeek(words, winners, next) {
  const link = (w) => `[${w.name.replace(/[[\]{}<>*`\\]/g, "").trim() || w.href.slice(1)}]({site}${w.href})`;
  const all = winners.map(link);
  const vars = { winners: all.length > 1 ? `${all.slice(0, -1).join(", ")} і ${all.at(-1)}` : all[0], draw: next.drawText.replace(/^у /, "") };
  const fill = (s) => s.replace(/\{(winners|draw)\}/g, (_, k) => vars[k]);
  return { subject: fill(words.subject), text: fill(words.text) };
}

module.exports = { Giveaway, GIVEAWAY, roundOf, codesOf, fillWeek };

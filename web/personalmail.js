// Letters about what others did with a reader's own things (Max 2026-12-29: «запобіжники, щоб не спамити людину там 10
// імейлів в день»): a new follower, an answer or a mention in the Club, «Корисно» under a review. Two parts:
// 1. The day's limit, one for all of them: CAP letters a reader a day (maillog.js). What comes over it is kept in
//    `held_mails` and goes in one summary, in the evening or the next morning: 5 letters a day at most, nothing lost.
// 2. «Ваш відгук тепер найкорисніший»: not on each vote (Max, the same day), only when a review becomes the most helpful
//    one on its book's page, and again when it wins the place back from another. Falling to 2 votes and back brings
//    nothing (`note_tops` keeps the last one written to). Not on the weekly letter's day: it waits.
const { publicNote } = require("./store");
const { isSendDay } = require("./digest");
const { leader, TOP_VOTES } = require("./notelikes");
const M = require("./mailhtml");
const letters = require("./letters");

const CAP = 4;
const KINDS = ["follow", "helpful", "club", "mention"];
const FROM_HOUR = 10;
const EVENING = 19;
const TO_HOUR = 21;
const WAIT_MIN = 30;
const MAX_LINES = 20;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS held_mails (id INTEGER PRIMARY KEY, reader TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, href TEXT NOT NULL, day TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS held_mails_reader ON held_mails (reader);
`;
const SWITCH = { follow: "follow_mail", club: "club_mail", mention: "mention_mail" };
const kyiv = (d) => new Date(d.toLocaleString("en-US", { timeZone: "Europe/Kyiv" }));
const dayKyiv = (d) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
const WORDS = ["", "Один", "Два", "Три", "Чотири", "Пʼять", "Шість", "Сім", "Вісім", "Девʼять", "Десять"];
const plain = (s) => String(s || "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`>#]+/g, "").trim();
const cut = (s, n) => (s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, "") + "…");
const nest = (t) => String(t || "").replace(/«/g, "„").replace(/»/g, "“");

class PersonalMail {
  constructor({ store, auth, mailLog, noteLikes, digest, site, log = console.log }) {
    Object.assign(this, { store, auth, mailLog, noteLikes, digest, site, log, db: store.db });
    this.db.exec(SCHEMA);
    if (!this.db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "helpful_mail")) this.db.exec("ALTER TABLE readers ADD COLUMN helpful_mail INTEGER NOT NULL DEFAULT 1");
  }
  enabled(id) {
    const r = this.auth.reader(id);
    return !!r && r.helpful_mail !== 0;
  }
  setEnabled(id, on) {
    this.db.prepare("UPDATE readers SET helpful_mail = ? WHERE id = ?").run(on ? 1 : 0, id);
  }
  room(id, now = new Date()) {
    return this.mailLog.today(id, KINDS, now) < CAP;
  }
  // Over the day's limit: the news is kept for the summary (`text`, one line; `href`, its page) and the letter must not
  // go. False: there is room, send it.
  hold(reader, kind, text, href) {
    if (this.room(reader.id)) return false;
    this.db.prepare("INSERT INTO held_mails (reader, kind, text, href, day) VALUES (?, ?, ?, ?, ?)").run(reader.id, kind, text, href, dayKyiv(new Date()));
    this.log(`${kind} mail to @${reader.username}: over the day's limit, kept for the summary`);
    return true;
  }
  forgetReader(id) {
    this.db.prepare("DELETE FROM held_mails WHERE reader = ?").run(id);
  }

  // ---- the summary ----
  summary(reader, rows, w = letters.words("summary")) {
    const s = letters.say(w, { news: `${rows.length} ${plural(rows.length, "новина", "новини", "новин")}` });
    const subject = s.t("subject");
    const shown = rows.slice(0, MAX_LINES);
    const more = rows.length > shown.length ? `І ще ${rows.length - shown.length}.` : "";
    const why = s.t("text");
    const text = [why, "", ...shown.flatMap((r) => [r.text, `${this.site}${r.href}`, ""]), ...(more ? [more, ""] : []), `Які листи надсилати: ${this.site}/settings/mail`].join("\n");
    const html = M.letter({
      site: this.site,
      title: subject,
      heading: M.esc(subject),
      body: M.paras(why, { serif: false }) + shown.map((r) => `<p style="font-size:15px;line-height:1.5;margin:14px 0 0;padding-top:14px;border-top:1px solid #e4dfd5"><a href="${M.esc(this.site + r.href)}" style="color:#1b1a17">${M.esc(r.text)}</a></p>`).join("") + (more ? M.paras(more, { serif: false }) : ""),
    });
    return this.letter(reader, subject, text, html, "summary");
  }
  async runSummaries(now) {
    const hour = kyiv(now).getHours();
    const today = dayKyiv(now);
    for (const { reader: id, first } of this.db.prepare("SELECT reader, MIN(day) AS first FROM held_mails GROUP BY reader").all()) {
      if ((hour < EVENING && first === today) || this.mailLog.today(id, ["summary"], now)) continue;
      const r = this.auth.reader(id);
      const all = this.db.prepare("SELECT * FROM held_mails WHERE reader = ? ORDER BY id").all(id);
      const rows = r?.email ? all.filter((x) => r[SWITCH[x.kind]] !== 0) : [];
      try {
        if (rows.length) await this.send(this.summary(r, rows), "summary");
        this.db.prepare("DELETE FROM held_mails WHERE reader = ? AND id <= ?").run(id, all.at(-1).id);
      } catch (e) {
        this.log(`summary mail to ${id} failed: ${e.message}`);
      }
    }
  }

  // ---- «Найкорисніший відгук» ----
  helpful(reader, { book, note, n }, w = letters.words("helpful")) {
    const s = letters.say(w, { book: nest(book.title), readers: `${WORDS[n] || n} ${plural(n, "читач позначив", "читачі позначили", "читачів позначили")}` });
    const off = `${this.site}/helpful-mail/unsubscribe/${encodeURIComponent(reader.id)}/${this.digest.token(reader.id)}`;
    const href = `${this.site}${book.href}#note-${reader.username}`;
    const subject = s.t("subject");
    const why = s.t("text");
    const thanks = s.t("after");
    const quote = cut(plain(note), 300);
    const text = [`${subject}.`, "", why, "", quote, "", thanks, "", `Відгук на сторінці книжки: ${href}`, "", `Не хочете таких листів: ${off}`].join("\n");
    const html = M.letter({
      site: this.site,
      title: subject,
      heading: M.esc(subject),
      body: M.paras(why, { serif: false }).replace("сторінці книжки", `<a href="${M.esc(href)}" style="color:#1b1a17">сторінці книжки</a>`) + M.quote(quote) + M.paras(thanks, { serif: false }),
      button: { text: s.t("button"), href },
      off: { href: off, text: "Не надсилати таких листів" },
    });
    return this.letter(reader, subject, text, html, "helpful", { "List-Unsubscribe": `<${off}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  }
  // The books whose most helpful review is a new one. Read from the tables: this runs in the jobs process, whose entries
  // in memory are as old as its start. A review counts once its three votes have stood for half an hour.
  newTops(now) {
    const before = new Date(now.getTime() - WAIT_MIN * 60000).toISOString();
    const out = new Map();
    for (const { book } of this.db.prepare("SELECT book FROM note_likes WHERE at <= ? GROUP BY author, book HAVING COUNT(*) >= ?").all(before, TOP_VOTES)) {
      const ids = [...new Set([book, ...this.store.translationsOf(book).map((t) => t.id)])].sort(); // the page has the translations' reviews too
      const work = ids[0];
      if (out.has(work)) continue;
      const marks = ids.map(() => "?").join(",");
      const votes = new Map(this.db.prepare(`SELECT author, book, COUNT(*) AS n, SUM(at <= ?) AS settled FROM note_likes WHERE book IN (${marks}) GROUP BY author, book`).all(before, ...ids).map((v) => [`${v.author}|${v.book}`, v]));
      const notes = this.db
        .prepare(`SELECT reader, book, note FROM entries WHERE book IN (${marks}) AND note != ''`)
        .all(...ids)
        .map((e) => ({ ...e, note: publicNote(e.note), n: 0, settled: 0, ...votes.get(`${e.reader}|${e.book}`) }))
        .filter((e) => e.note.trim());
      const top = leader(notes);
      if (top && top.settled >= TOP_VOTES && this.noteLikes.topOf(work) !== top.reader) out.set(work, { ...top, work });
    }
    return [...out.values()];
  }
  async runHelpful(now) {
    for (const x of this.newTops(now)) {
      const r = this.auth.reader(x.reader);
      const book = this.store.book(x.book);
      if (!book) continue; // the jobs process doesn't know it yet
      try {
        if (r?.email && r.helpful_mail !== 0) {
          if (!this.room(r.id, now)) continue; // tomorrow, if it is still the first
          await this.send(this.helpful(r, { book, note: x.note, n: x.n }), "helpful");
        }
        this.noteLikes.setTop(x.work, x.reader, now.toISOString());
      } catch (e) {
        this.log(`helpful mail to ${x.reader} failed: ${e.message}`);
      }
    }
  }

  letter(reader, subject, text, html, kind, headers = null) {
    const { mailLinks } = require("./admin");
    return { to: reader.email, subject, text: mailLinks(text, this.site, kind), html: mailLinks(html, this.site, kind, true), headers };
  }
  async send(l, kind) {
    await this.auth.send(l.to, l.subject, l.text, { html: l.html, headers: l.headers, kind });
    this.log(`${kind} mail sent`);
  }
  // Every half hour, in the day only.
  async run(now = new Date()) {
    const hour = kyiv(now).getHours();
    if (hour < FROM_HOUR || hour >= TO_HOUR) return;
    if (!isSendDay(dayKyiv(now))) await this.runHelpful(now);
    await this.runSummaries(now);
  }
}

module.exports = { PersonalMail };

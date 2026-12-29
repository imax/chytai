// Letters about what others did with a reader's own things (Max 2026-12-29: «запобіжники, щоб не спамити людину там 10
// імейлів в день»): a new follower, an answer or a mention in the Club, «Корисно» under a review. Two parts:
// 1. The day's limit, one for all of them: CAP letters a reader a day (maillog.js). What comes over it is kept in
//    `held_mails` and goes in one summary, in the evening or the next morning: 5 letters a day at most, nothing lost.
// 2. «Ваш відгук позначили корисним»: at most one a day, with every new vote in it. A reader's vote for a review is
//    written about once, ever (`note_like_mails`), and only half an hour after it, so a vote taken back at once brings
//    none. Names are not told: the site doesn't show who voted either. Not on the weekly letter's day.
const { publicNote } = require("./store");
const { isSendDay } = require("./digest");
const M = require("./mailhtml");

const CAP = 4;
const KINDS = ["follow", "helpful", "club", "mention"];
const FROM_HOUR = 10;
const EVENING = 19;
const TO_HOUR = 21;
const WAIT_MIN = 30;
const MAX_LINES = 20;
const MAX_BOOKS = 10;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS held_mails (id INTEGER PRIMARY KEY, reader TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, href TEXT NOT NULL, day TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS held_mails_reader ON held_mails (reader);
`;
const SWITCH = { follow: "follow_mail", club: "club_mail", mention: "mention_mail" };
const kyiv = (d) => new Date(d.toLocaleString("en-US", { timeZone: "Europe/Kyiv" }));
const dayKyiv = (d) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
const forReaders = (n) => `для ${n}\u00a0${n % 10 === 1 && n % 100 !== 11 ? "читача" : "читачів"}`;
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
  summary(reader, rows) {
    const subject = `Ще ${rows.length} ${plural(rows.length, "новина", "новини", "новин")} для вас на Chytai`;
    const shown = rows.slice(0, MAX_LINES);
    const more = rows.length > shown.length ? `І ще ${rows.length - shown.length}.` : "";
    const why = "Щоб не слати багато листів за день, решту зібрали в один.";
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

  // ---- «Корисно» ----
  // `items`: [{ book, note, fresh, all }], the reviews with new votes.
  helpful(reader, items) {
    const off = `${this.site}/helpful-mail/unsubscribe/${encodeURIComponent(reader.id)}/${this.digest.token(reader.id)}`;
    const href = (x) => `${x.book.href}#note-${reader.username}`;
    const one = items.length === 1 && items[0];
    const shown = items.slice(0, MAX_BOOKS);
    const says = (x) => (x.fresh === 1 ? "позначили корисним" : `корисний ${forReaders(x.fresh)}`);
    const subject = one ? `Ваш відгук на «${nest(one.book.title)}» ${says(one)}` : "Ваші відгуки позначили корисними";
    const total = (x) => (x.all > x.fresh ? `Усього «Корисно»: ${x.all}` : "");
    const row = (x) => `Корисний ${forReaders(x.fresh)}${x.all > x.fresh ? `, усього ${x.all}` : ""}`;
    const more = items.length > shown.length ? `І ще ${items.length - shown.length}.` : "";
    const quote = one && cut(plain(one.note), 300);
    const text = [
      `${subject}.`,
      "",
      ...(one ? [quote, "", ...(total(one) ? [total(one), ""] : []), `Відгук на сторінці книжки: ${this.site}${href(one)}`] : shown.flatMap((x) => [`${x.book.title}: ${row(x).toLowerCase()}`, `${this.site}${href(x)}`, ""])),
      ...(more ? [more] : []),
      "",
      `Не хочете таких листів: ${off}`,
    ].join("\n");
    const html = M.letter({
      site: this.site,
      title: subject,
      heading: M.esc(subject),
      body: one ? M.quote(quote) + (total(one) ? M.paras(total(one), { serif: false }) : "") : shown.map((x) => M.book({ ...x.book, href: href(x), note: M.esc(row(x)) }, this.site)).join("") + (more ? M.paras(more, { serif: false }) : ""),
      button: one ? { text: "Подивитися відгук", href: `${this.site}${href(one)}` } : null,
      off: { href: off, text: "Не надсилати таких листів" },
    });
    return this.letter(reader, subject, text, html, "helpful", { "List-Unsubscribe": `<${off}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  }
  async runHelpful(now) {
    const by = Map.groupBy(this.noteLikes.unmailed(new Date(now.getTime() - WAIT_MIN * 60000).toISOString()), (v) => v.author);
    // From the table: this runs in the jobs process, whose entries in memory are as old as its start. A book it doesn't
    // know yet waits for the next run.
    const note = (reader, book) => publicNote(this.db.prepare("SELECT note FROM entries WHERE reader = ? AND book = ?").get(reader, book)?.note || "");
    for (const [id, all] of by) {
      const r = this.auth.reader(id);
      const votes = all.filter((v) => this.store.book(v.book));
      if (!votes.length) continue;
      try {
        if (r?.email && r.helpful_mail !== 0) {
          if (this.mailLog.today(id, ["helpful"], now) || !this.room(id, now)) continue; // tomorrow, with the votes to come
          const items = [...Map.groupBy(votes, (v) => v.book)]
            .map(([book, l]) => ({ book: this.store.book(book), note: note(id, book), fresh: l.length, all: this.noteLikes.of([{ author: id, book }])(id, book).n }))
            .filter((x) => x.note.trim())
            .sort((a, b) => b.fresh - a.fresh);
          if (items.length) await this.send(this.helpful(r, items), "helpful");
        }
        this.noteLikes.mailed(votes, now.toISOString());
      } catch (e) {
        this.log(`helpful mail to ${id} failed: ${e.message}`);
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

// One letter to every reader who keeps the Friday letter on, apart from it (Max 2026-12-28: «зробити сьогодні розсилку»,
// the giveaway's second week). Max writes it on /admin/digest («Окремий лист»), looks at it on /news-mail/preview, mails
// it to himself and sends it to all from there; nothing goes by itself. The words are Markdown as in welcome-mail.md:
// {name}, {username}, {site}, «Кнопка: [Текст](адреса)». Until the first save the form holds newsmail.md, a draft.
const fs = require("fs");
const path = require("path");
const DRAFT = path.join(__dirname, "newsmail.md");
const BATCH = 100; // Resend's batch limit

class NewsMail {
  constructor({ store, auth, digest, site, log = console.log }) {
    Object.assign(this, { store, auth, digest, site, log });
    // Who got which letter (its id): a second press or a run cut off by a restart never mails anyone twice.
    store.db.exec("CREATE TABLE IF NOT EXISTS news_mail (letter TEXT NOT NULL, reader TEXT NOT NULL, PRIMARY KEY (letter, reader))");
  }
  // { id, subject, text } or null. A new id once the last one went out; an edit changes `rev`.
  draft() {
    const raw = this.store.db.get("newsmail:draft");
    if (raw) return JSON.parse(raw);
    const [first, ...rest] = fs.readFileSync(DRAFT, "utf8").trim().split("\n");
    return { id: "first", rev: "file", subject: first.replace(/^Тема:\s*/, ""), text: rest.join("\n").trim() };
  }
  // `id`: a letter with an id of its own (the giveaway's week, giveaway.js), so the same one never reaches anyone twice.
  setDraft({ subject = "", text = "", id = "" }) {
    const cur = this.draft();
    const now = new Date().toISOString();
    subject = subject.replace(/\s+/g, " ").trim();
    text = text.replace(/\r\n/g, "\n").trim();
    this.store.db.set("newsmail:draft", subject && text ? JSON.stringify({ id: id || cur?.id || now, rev: now, subject, text }) : "null");
  }
  sent() {
    return JSON.parse(this.store.db.get("newsmail:sent") || "[]");
  }
  // Those with the Friday letter on who have not had this one yet.
  recipients(id = this.draft()?.id) {
    const had = new Set(this.store.db.prepare("SELECT reader FROM news_mail WHERE letter = ?").all(id || "").map((r) => r.reader));
    return this.digest.recipients().filter((r) => !had.has(r.id));
  }
  letter(reader, d = this.draft()) {
    const off = this.digest.unsubscribeUrl(reader.id);
    const l = require("./welcome-mail").renderLetter(null, { name: reader.name, username: reader.username }, this.site, "news", undefined, { src: `Тема: ${d.subject}\n\n${d.text}`, off: { href: off, text: "Відписатися" } });
    return { to: reader.email, ...l, headers: { "List-Unsubscribe": `<${off}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
  }
  async test(reader) {
    const l = this.letter(reader);
    await this.auth.send(l.to, l.subject, l.text, { html: l.html, headers: l.headers, kind: "test" });
  }
  // To everyone. `rev` is the text the preview showed: an edit since then is not sent unseen. A reader is written down
  // before their batch goes and struck out when it fails, so pressing again sends to the rest. { error } or { n, failed }.
  async run(rev) {
    const d = this.draft();
    if (!d) return { error: "Листа немає." };
    if (d.rev !== rev) return { error: "Текст змінився, перегляньте лист ще раз." };
    if (this.running) return { error: "Лист уже надсилається." };
    this.running = true;
    const db = this.store.db;
    try {
      const to = this.recipients(d.id);
      let failed = 0;
      for (let i = 0; i < to.length; i += BATCH) {
        const part = to.slice(i, i + BATCH);
        const add = db.prepare("INSERT OR IGNORE INTO news_mail (letter, reader) VALUES (?, ?)");
        db.tx(() => part.forEach((r) => add.run(d.id, r.id)));
        try {
          await this.auth.sendBatch(part.map((r) => this.letter(r, d)), { kind: "news" });
        } catch (e) {
          failed += part.length;
          const del = db.prepare("DELETE FROM news_mail WHERE letter = ? AND reader = ?");
          db.tx(() => part.forEach((r) => del.run(d.id, r.id)));
          this.log(`news mail: ${e.message}`);
        }
      }
      const n = db.prepare("SELECT COUNT(*) AS n FROM news_mail WHERE letter = ?").get(d.id).n;
      if (!failed) {
        db.set("newsmail:sent", JSON.stringify([{ id: d.id, subject: d.subject, text: d.text, sent: new Date().toISOString(), readers: n }, ...this.sent()].slice(0, 50)));
        db.set("newsmail:draft", "null");
        db.prepare("DELETE FROM news_mail WHERE letter <> ?").run(d.id);
      }
      this.log(`news mail: «${d.subject}» → ${n} readers, failed ${failed}`);
      return { n, failed };
    } finally {
      this.running = false;
    }
  }
}

module.exports = { NewsMail };

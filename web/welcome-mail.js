// The welcome letter (Max, 2026-10-21: «welcome email для нових реєстрацій, там буде про сайт і про групу в
// тг для користувачів»): one plain letter to every new reader right after sign-up. Max writes the text in
// web/welcome-mail.md, or on /admin/mail since 2026-12-31 (letters.js): the first line is «Тема: …», then Markdown paragraphs (a single line break stays one); {name}, {username} and {site}
// are filled in. It goes out only while meta welcome:on is "1" (the owner switches it on
// /admin/mail/welcome); readers who signed up before that get nothing. One letter, nothing to
// unsubscribe from; nothing is tracked.
const fs = require("fs");
const { marked } = require("marked");
const pages = require("./pages");

const letters = require("./letters");
const esc = pages.esc;

// A letter written in a Markdown file (Max's own words): the first line is «Тема: …», then paragraphs; {name},
// {username}, {site} and any other key of vars are filled in. A paragraph «Кнопка: [Текст](адреса)» is a button.
// Also the phone-app letter (applink-mail.md). `tag` marks its links in the site's click counts.
// `edit` may change the file's text first (giveaway.js: which of two paragraphs goes).
// `src`: the letter's text itself instead of a file, `off`: an unsubscribe link { href, text } (newsmail.js).
function renderLetter(file, vars, site, tag, edit = (s) => s, { src: given = null, off = null } = {}) {
  vars = { site, ...vars };
  const fill = (s, html) => s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (html && k !== "site" ? esc(vars[k]) : vars[k]) : m));
  const src = edit(given ?? fs.readFileSync(file, "utf8")).trim();
  const [first, ...rest] = src.split("\n");
  const subject = fill(first.replace(/^Тема:\s*/, ""), false);
  const paras = rest.join("\n").trim().split(/\n\s*\n/);
  // Plain text: links as «text (url)», unless the text is the address itself.
  const text = paras.map((p) => fill(p, false).replace(/^Кнопка:\s*\[([^\]]+)\]\(([^)]+)\)\s*$/, "$1: $2").replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, u) => (u.replace(/^https?:\/\//, "").startsWith(t) ? u : `${t} (${u})`)).replace(/\*\*(.+?)\*\*/g, "$1")).join("\n\n") + (off ? `\n\n—\n${off.text}: ${off.href}` : "");
  // A paragraph «Кнопка: [Текст](адреса)» is a green button (Max, 2026-10-22: «кнопку Додати книжки в welcome email»).
  const BUTTON = /^Кнопка:\s*\[([^\]]+)\]\(([^)]+)\)\s*$/;
  const body = paras
    .map((p) => {
      const b = BUTTON.exec(p.trim());
      if (b) return `<p style="margin:6px 0 22px"><a href="${esc(fill(b[2], false))}" style="display:inline-block;background:#24613f;color:#fff;text-decoration:none;font-size:15px;font-weight:500;padding:12px 24px;border-radius:999px">${esc(fill(b[1], false))}</a></p>`;
      return `<p style="font-size:16px;line-height:1.55;color:#3d3a33;margin:0 0 16px">${marked.parseInline(fill(p, true)).replace(/<a /g, '<a style="color:#1b1a17" ').replace(/\n/g, "<br>")}</p>`;
    })
    .join("\n  ");
  // The site's letter shell (mailhtml.js), as every other letter.
  const html = require("./mailhtml").letter({ site, title: subject, body: `<div style="margin-top:26px">${body}</div>`, off, footer: "", motto: ": читай більше" });
  const { mailLinks } = require("./admin");
  return { subject, text: mailLinks(text, site, tag), html: mailLinks(html, site, tag, true) };
}

class WelcomeMail {
  constructor({ store, auth, site, ownerId = "owner", log = console.log }) {
    Object.assign(this, { store, auth, site, ownerId, log });
  }
  // Who already got it (meta welcome:sent, a list of reader ids), so nobody gets it twice.
  sent() {
    return new Set(JSON.parse(this.store.db.get("welcome:sent") || "[]"));
  }
  markSent(id) {
    const s = this.sent();
    s.add(id);
    this.store.db.set("welcome:sent", JSON.stringify([...s]));
  }
  get on() {
    return this.store.db.get("welcome:on") === "1";
  }
  setOn(on) {
    this.store.db.set("welcome:on", on ? "1" : "0");
  }

  // The letter for a reader: { subject, text, html }.
  // `src`: words not published yet (/admin/mail).
  render(reader, src = letters.source("welcome")) {
    return renderLetter(null, { name: reader.name, username: reader.username, site: this.site }, this.site, "welcome", undefined, { src });
  }

  async sendTo(reader, { record = false } = {}) {
    const letter = this.render(reader);
    await this.auth.send(reader.email, letter.subject, letter.text, { html: letter.html, kind: record ? "welcome" : "test" });
    if (record) this.markSent(reader.id);
    return letter;
  }
  // Readers who signed up since a date (ISO) and have not had it yet: for a one-off catch-up send (Max,
  // 2026-10-21: «розішлемо всім хто реєструвався цього тижня»).
  missed(since) {
    const sent = this.sent();
    return this.auth.readers().filter((r) => r.email && r.id !== this.ownerId && r.created >= since && !sent.has(r.id));
  }
  async catchUp(since) {
    const done = [], errors = [];
    for (const r of this.missed(since)) {
      try {
        await this.sendTo(r, { record: true });
        done.push(r.username);
      } catch (e) {
        errors.push(`@${r.username}: ${e.message}`);
      }
      await new Promise((ok) => setTimeout(ok, 600)); // Resend allows 2 a second
    }
    this.log(`welcome mail catch-up since ${since}: ${done.length} sent, ${errors.length} failed`);
    return { done, errors };
  }
  // Right after sign-up; never blocks or breaks it.
  newReader(reader) {
    if (!this.on || !reader.email) return;
    this.sendTo(reader, { record: true }).then(
      () => this.log(`welcome mail → @${reader.username}`),
      (e) => this.log(`welcome mail to @${reader.username} failed: ${e.message}`),
    );
  }
}

module.exports = { WelcomeMail, renderLetter };

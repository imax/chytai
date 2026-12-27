// The letter about the star by the name (activestar.js; Max 2026-12-27: «я б слав імейл теж»): once per reader, ever,
// when they first have the star; losing it and getting it back sends nothing. The text is star-mail.md. Not to those
// who turned the Friday letter off, not on its day nor on Sundays, and within the daily cap (maillog.js).
const path = require("path");
const { renderLetter } = require("./welcome-mail");
const { isSendDay } = require("./digest");

const FILE = path.join(__dirname, "star-mail.md");
const HOURS = [10, 20]; // Kyiv time
const SENT = "starmail:sent"; // meta: the ids of readers who had it

class StarMail {
  constructor({ store, auth, star, site, log = console.log }) {
    Object.assign(this, { store, auth, star, site, log });
    this.running = false;
  }
  sent() {
    return new Set(JSON.parse(this.store.db.get(SENT) || "[]"));
  }
  render(reader) {
    return renderLetter(FILE, { name: reader.name, username: reader.username, site: this.site }, this.site, "star");
  }
  recipients() {
    const had = this.sent();
    return [...this.star.ids()].filter((id) => !had.has(id)).map((id) => this.auth.reader(id)).filter((r) => r && r.email && r.digest !== 0 && (!this.auth.mailLog || this.auth.mailLog.room(r.id)));
  }
  async run({ now = new Date() } = {}) {
    const hour = Number(now.toLocaleString("en-US", { timeZone: "Europe/Kyiv", hour: "numeric", hour12: false })) % 24;
    const sunday = now.toLocaleDateString("en-US", { timeZone: "Europe/Kyiv", weekday: "short" }) === "Sun";
    if (this.running || hour < HOURS[0] || hour >= HOURS[1] || sunday || isSendDay(now.toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" }))) return 0;
    this.running = true;
    let n = 0;
    try {
      for (const r of this.recipients()) {
        // Marked before it goes: a stop in between loses one letter rather than sending it twice.
        this.store.db.set(SENT, JSON.stringify([...this.sent(), r.id]));
        const l = this.render(r);
        try {
          await this.auth.send(r.email, l.subject, l.text, { html: l.html, kind: "star" });
          n++;
          this.log(`star mail → @${r.username}`);
        } catch (e) {
          this.log(`star mail to @${r.username} failed: ${e.message}`);
        }
        await new Promise((ok) => setTimeout(ok, 600)); // Resend allows 2 a second
      }
    } finally {
      this.running = false;
    }
    return n;
  }
  schedule() {
    setInterval(() => this.run().catch((e) => this.log(`star mail run failed: ${e.message}`)), 30 * 60 * 1000).unref();
  }
}

module.exports = { StarMail };

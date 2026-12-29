// The weekly letter (Max, 2026-10-20: «weekly email digest, щоб повертати користувачів на сайт»; proposal in
// /mnt/project-files/chytai-digest/proposal.md). Every Friday at 9:30 Kyiv time each reader with an e-mail
// gets one letter about their own shelves since the last one: what the readers they follow did, what is new
// on the publisher shelves they subscribe to, which of their «хочу прочитати» books turned up in a library or
// a catalog, a nudge about a book they have been reading for weeks, and one reader's note about a book they
// don't have. A letter goes out only when the first three have something in them; nothing is sold and nothing
// is tracked (no open or click tracking, plain links to the site). «Відписатися» is one click, without
// signing in, and a switch in /settings; the mail client's own unsubscribe button works too
// (List-Unsubscribe). Everyone who has not switched it off gets it (Max looked at his own first and said
// «Включаємо на всіх», 2026-10-20); WEB_DIGEST_TO=owner sends it to the owner alone.
// Max's own text on top of the letter (2026-10-22: «editorial текст, який йде наверх розсилки»): he writes it on
// /admin/letter; it goes out with the next Friday letter, to the readers he picks there, and then moves to the
// archive so it never goes twice. A reader whose shelves had nothing new still gets the letter when it has his
// text. Max writes every word of it; nothing here writes it for him.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { marked } = require("marked");
const pages = require("./pages");
const { isRussian } = require("./store");
const { past } = require("./verbs");
const { shortWhen } = require("./calendar");

const DAY = 86400000;
const SEND_DAY = 5; // Friday
const SEND_AT = 9 * 60 + 30; // 9:30 Kyiv, minutes after midnight (TZ=Europe/Kyiv on Fly; the check uses local time); 9:00 until 2026-11-06, then Max chose 9:30
// One-off later starts, minutes after SEND_AT (Max, 2026-10-29: «завтра затримаємо розсилку на півгодини»,
// to have time for his text).
const LATER = { "2026-10-30": 30 };
// One-off other days: the Friday → the day its letter goes instead (Max, 2026-12-22: Friday 25.12 is Christmas
// morning, «як виключення зробити це в четвер зранку, а далі наступного тижня повертаємось до п'ятниці»).
const MOVED = { "2026-12-25": "2026-12-24" };
const READING_WEEKS = 3; // «Ви зараз читаєте» after this long
const MAX_FEED = 6;
const MAX_NEW = 5;
const MAX_UPDATES = 5;
const MAX_EVENTS = 3; // «Книжкові події» rows (a reader's event subscriptions, calendar.js)
const BUILD_AT_ONCE = 8; // readers whose letters are made side by side

// Who gets Max's text (the others still get their letter when their shelves have news, without it).
// The readers' Telegram group (Max, 2026-10-23: «давай додамо десь лінк на групу в тг»), the welcome letter's link.
const TELEGRAM = "https://t.me/+dUhn-l9grTQ4NDky";

const AUDIENCES = {
  all: "усім, хто не відписався",
  books: "тим, у кого на полиці є хоч одна книжка",
  returning: "тим, хто заходив на сайт хоча б двічі (у різні дні)",
};

const esc = pages.esc;
// A title already in «» inside our «…» takes „…“ (Max, 2026-11-15: «Чорт»» on /ask).
const nest = (t) => String(t ?? "").trim().replace(/^[«"“„](.*)[»"”“]$/s, "$1").replace(/«/g, "„").replace(/»/g, "“");
const attr = esc;
const MONTHS = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
const count = (n, one, few, many) => `${n} ${plural(n, one, few, many)}`;
const kyiv = (d) => new Date(d.toLocaleString("en-US", { timeZone: "Europe/Kyiv" }));
const dayKyiv = (d) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" }); // 2026-10-23
const uk = (n) => String(n).replace(".", ",");
const starsText = (r) => (r == null ? "" : "★".repeat(Math.floor(r)) + (r - Math.floor(r) >= 0.4 ? "½" : ""));
// «13–19 жовтня» or «28 вересня – 4 жовтня».
function period(from, to) {
  const a = kyiv(from), b = kyiv(to);
  return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${MONTHS[b.getMonth()]}` : `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]}`;
}
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
// Is this Kyiv day (2026-12-24) the weekly letter's? A Friday, or the day a Friday's letter was moved to. The
// other optional letters keep off it too (wantmail.js, clubmail.js, newbie.js).
const isSendDay = (day) => (weekday(day) === SEND_DAY && !MOVED[day]) || Object.values(MOVED).includes(day);
// The Kyiv day of the next letter: today until its run has been (`lastRun`, meta digest:lastRun).
function nextSendDay(now = new Date(), lastRun = "") {
  let day = dayKyiv(now);
  if (day === lastRun) day = addDays(day, 1);
  while (!isSendDay(day)) day = addDays(day, 1);
  return day;
}
// Where the letter's week starts: seven days back, or further to the last letter when it went out before its Friday.
function weekFrom(now) {
  const friday = dayKyiv(new Date(now - 7 * DAY));
  const early = MOVED[friday] ? Math.max(0, Date.parse(friday) - Date.parse(MOVED[friday])) : 0;
  return new Date(now - 7 * DAY - early);
}
// What a reader did, as the site's feed says it: in the form the reader chose in /settings, else neutral (verbs.js).
// «читає зараз», as the feed says it since 2026-10-22.
const did = (status, reader) => ({ read: past(reader, "прочита", "прочитано"), reading: "читає зараз", want: "хоче прочитати" }[status] || past(reader, "оціни", "оцінка"));

class Digest {
  constructor({ store, auth, social, lists = null, club = null, events = null, libraries, site, log = console.log, to = "owner", ownerId = "owner" }) {
    this.store = store;
    this.auth = auth;
    this.social = social;
    this.club = club; // «Клуб Chytai» (club.js): the week's liveliest topics
    this.lists = lists; // «Списки» (lists.js): new books in the lists a reader saved
    this.libraries = libraries;
    this.events = events; // (readerId, sinceIso, now) => { events, names, href } | null: the events a reader subscribed to (server.js calForLetter)
    this.site = site; // https://chytai.org.ua
    this.log = log;
    this.to = to;
    this.ownerId = ownerId;
    const db = store.db;
    db.exec("CREATE TABLE IF NOT EXISTS digest_log (reader TEXT PRIMARY KEY, sent TEXT NOT NULL, state TEXT NOT NULL DEFAULT '{}')");
    if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "digest")) db.exec("ALTER TABLE readers ADD COLUMN digest INTEGER NOT NULL DEFAULT 1");
  }

  // ---- on and off ----

  // The unsubscribe link carries a signature of the reader id, so it works without signing in and
  // cannot be guessed; the secret is made once and kept in the database.
  secret() {
    let s = this.store.db.get("digest:secret");
    if (!s) this.store.db.set("digest:secret", (s = crypto.randomBytes(24).toString("hex")));
    return s;
  }
  token(readerId) {
    return crypto.createHmac("sha256", this.secret()).update(String(readerId)).digest("hex").slice(0, 32);
  }
  check(readerId, token) {
    const t = this.token(readerId);
    return typeof token === "string" && token.length === t.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(t));
  }
  unsubscribeUrl(readerId) {
    return `${this.site}/digest/unsubscribe/${encodeURIComponent(readerId)}/${this.token(readerId)}`;
  }
  enabled(readerId) {
    const r = this.auth.reader(readerId);
    return !!r && r.digest !== 0;
  }
  setEnabled(readerId, on) {
    this.store.db.prepare("UPDATE readers SET digest = ? WHERE id = ?").run(on ? 1 : 0, readerId);
  }

  // ---- Max's text ----

  // The text for the next letter: { subject, text, audience, updated } or null. `audience` is who gets it.
  editorial() {
    const e = JSON.parse(this.store.db.get("digest:editorial") || "null");
    return e && e.text && e.text.trim() ? e : null;
  }
  setEditorial({ subject = "", text = "", audience = "all" }) {
    const e = { subject: subject.trim(), text: text.replace(/\r\n/g, "\n").trim(), audience: AUDIENCES[audience] ? audience : "all", updated: new Date().toISOString() };
    this.store.db.set("digest:editorial", e.text ? JSON.stringify(e) : "null");
  }
  // The texts that went out, newest first.
  sentEditorials() {
    return JSON.parse(this.store.db.get("digest:editorials") || "[]");
  }
  // Who an audience is, as reader ids among the recipients.
  audience(kind) {
    const db = this.store.db;
    const all = this.recipients();
    if (kind === "books") {
      const has = new Set(db.prepare("SELECT DISTINCT reader FROM entries").all().map((r) => r.reader));
      return new Set(all.filter((r) => has.has(r.id)).map((r) => r.id));
    }
    if (kind === "returning") {
      const back = new Set(db.prepare("SELECT reader FROM visits GROUP BY reader HAVING COUNT(*) >= 2").all().map((r) => r.reader));
      return new Set(all.filter((r) => back.has(r.id) || r.id === this.ownerId).map((r) => r.id));
    }
    return new Set(all.map((r) => r.id));
  }
  audienceCounts() {
    return Object.fromEntries(Object.keys(AUDIENCES).map((k) => [k, this.audience(k).size]));
  }

  // The weekend book Max chose on /admin/digest ({ book: id, note }), or null.
  weekend() {
    const w = JSON.parse(this.store.db.get("digest:weekend") || "null");
    return w && w.book && this.store.book(w.book) ? w : null;
  }
  // The weekend books that went out, newest first ({ book, title, note, sent }), so Max does not repeat one.
  sentWeekends() {
    return JSON.parse(this.store.db.get("digest:weekends") || "[]");
  }
  // `book` is a book page address (https://chytai.org.ua/book/…), its slug or id; "" clears it. Returns an error.
  setWeekend({ book = "", note = "" }) {
    const ref = decodeURIComponent(String(book).trim().replace(/[?#].*$/, "").replace(/\/+$/, "").split("/book/").pop().split("/").pop() || "");
    if (!ref) return void this.store.db.set("digest:weekend", "null");
    const id = this.store.resolve(ref);
    if (!id) return "Не знайшов такої книжки на сайті. Встав адресу сторінки книжки.";
    this.store.db.set("digest:weekend", JSON.stringify({ book: id, note: String(note).replace(/\r\n/g, "\n").trim() }));
  }
  // The book for the weekend, one for every letter of a run: Max's choice, or a reader's note about a well
  // rated book (the home page's «Книжка навмання»).
  weekendPick() {
    const w = this.weekend();
    if (w) {
      // Max's words, if any, stand as the editors' note; under them what the site's readers think of the book
      // (Max, 2026-10-23: «відгук може бути не мій, а як ми на сайті показуємо: оцінка 4,5, 3 відгуки»).
      const st = this.social.stats(w.book);
      const notes = this.store.readersOf(w.book, { all: true }).filter((r) => r.entry.note && r.entry.status !== "abandoned" && this.social.who(r.reader)).length;
      return { mine: true, id: w.book, book: this.store.book(w.book), entry: { note: w.note, rating: st.avg }, rated: st.rated, notes };
    }
    return this.social.picks(40)[0] || null;
  }

  // ---- what goes in ----

  // The letter's content for a reader since their last one (or the last week): sections and the state
  // to remember. `null` when there is nothing worth a letter.
  async build(readerId, { now = new Date(), pick } = {}) {
    const store = this.store;
    const log = store.db.prepare("SELECT sent, state FROM digest_log WHERE reader = ?").get(readerId);
    const prev = log ? JSON.parse(log.state || "{}") : null;
    const since = log ? new Date(log.sent) : new Date(now - 7 * DAY);
    const sinceIso = since.toISOString();
    const sinceDay = sinceIso.slice(0, 10);
    const own = store.inLibrary(readerId);
    const entries = store.entriesOf(readerId);

    // 1. The readers they follow: entries changed since the last letter, newest first.
    const followed = new Set(this.auth.following(readerId));
    const feedAll = followed.size ? this.social.feed({ limit: 200, readers: followed }).filter((x) => (x.entry.updated || "") > sinceIso) : [];
    // A book a followed reader put in «Читаю зараз» since the last letter: a line of its own, unless the feed
    // already has that book from them (putting a book already in «Читаю» there changes no entry).
    for (const fid of followed) {
      const n = this.auth.nowOf(fid).books[0];
      if (!n || !n.since || n.since < sinceDay) continue;
      const id = store.canonical(n.id);
      const book = store.book(id);
      const entry = store.entry(fid, id);
      const reader = this.social.who(fid);
      if (!book || !entry || !reader || entry.status === "abandoned" || isRussian(book) || feedAll.some((x) => x.reader.id === fid && store.canonical(x.id) === id)) continue;
      feedAll.push({ reader, id, book, entry: { ...entry, status: "reading", rating: null, note: "", updated: `${n.since}T12:00:00Z` } });
    }
    feedAll.sort((a, b) => ((b.entry.updated || "") > (a.entry.updated || "") ? 1 : -1));
    const feed = feedAll.slice(0, MAX_FEED);

    // 2. New books on the shelves they subscribe to, the ones not already on their shelf.
    const seen = store.seen();
    const fresh = [];
    for (const sid of store.subscriptions(readerId)) {
      const shelf = store.shelf(sid);
      if (!shelf || shelf.draft) continue;
      for (const it of store.visible(shelf)) if (it.isNew && (seen[it.id] || "") > sinceDay && !own.has(it.id) && !own.has(store.canonical(it.id))) fresh.push({ shelf, item: it, book: store.book(it.id), at: seen[it.id] });
    }
    fresh.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    const news = fresh.filter((x) => x.book).slice(0, MAX_NEW);

    // 3. Books added to the lists they saved («Зберегти список», 2026-10-23), the ones not on their shelf.
    const listAll = this.lists ? this.lists.newInSaved(readerId, sinceIso).filter((x) => !own.has(x.id) && !isRussian(x.book)) : [];
    const listNews = listAll.slice(0, MAX_NEW);
    // 3a. «Клуб Chytai»: what others wrote under the reader's own lists (Max, 2026-10-27: no other notifications).
    const club = this.lists ? this.lists.newComments(readerId, sinceIso) : [];

    // «Хочу прочитати» books turning up in libraries were a section here until 2026-10-23: the library lookups made
    // a run take half an hour, and Max dropped it («давай не питати про хочу прочитати»).

    // 4. The book in the reader's «Читаю зараз» status for weeks: one line (Max, 2026-10-22: the status, not
    // the longest of the shelf's «Читаю» books, which may be ten read side by side). No status, no line.
    const n = this.auth.nowOf(readerId).books[0];
    const nowId = n && store.canonical(n.id);
    const weeks = n?.since ? Math.floor((now - new Date(`${n.since}T12:00:00Z`)) / (7 * DAY)) : 0;
    const reading = n && weeks >= READING_WEEKS && entries[nowId] && store.book(nowId) ? { id: nowId, entry: entries[nowId], book: store.book(nowId), weeks } : null;

    // 5. One book for the weekend, the same for everyone (Max, 2026-10-23): the run picks it once (weekendPick).
    if (pick === undefined) pick = this.weekendPick();

    const state = {};
    const site = this.siteWeek(now);
    const updates = this.siteNews(now);
    // «У Клубі цього тижня» (Max, 2026-11-01): the same for everyone; it does not make a letter on its own.
    const clubWeek = this.club ? this.club.week(weekFrom(now).toISOString()) : [];
    // 6. «Книжкові події» they subscribed to on /calendar (Max 2026-11-15: «кнопка підписатись і потім приходить
    // імейл», like a publisher's): what starts within 9 days, and later ones added since the last letter.
    const cal = this.events ? this.events(readerId, sinceIso, now) : null;
    const events = cal ? cal.events.slice(0, MAX_EVENTS) : [];
    const empty = !feed.length && !news.length && !listNews.length && !club.length && !events.length;
    return { clubWeek, club: club.slice(0, MAX_NEW), clubMore: Math.max(0, club.length - MAX_NEW), empty, state, since, now, site, updates, feed, feedMore: feedAll.length - feed.length, news, newsMore: fresh.filter((x) => x.book).length - news.length, lists: listNews, listsMore: listAll.length - listNews.length, events, eventsMore: cal ? cal.events.length - events.length : 0, eventsHref: cal?.href || "/calendar", eventsFor: cal?.names || [], want: [], reading, pick };
  }

  // The site's week in numbers (Max, 2026-10-22: «скільки додалось читачів, скільки додалось книжок»): the last
  // seven days, the same for every reader. Imports count as books added; that is what happened on the shelves.
  siteWeek(now = new Date()) {
    const db = this.store.db;
    const from = weekFrom(now).toISOString();
    const one = (sql, ...a) => db.prepare(sql).get(...a).n;
    const reviews = (() => {
      try {
        return one("SELECT COUNT(*) AS n FROM reviews WHERE added_by != '' AND seen >= ?", from);
      } catch {
        return 0;
      }
    })();
    return {
      readers: one("SELECT COUNT(*) AS n FROM readers"),
      newReaders: one("SELECT COUNT(*) AS n FROM readers WHERE created >= ?", from),
      added: one("SELECT COUNT(*) AS n FROM entries WHERE added >= ?", from),
      read: one("SELECT COUNT(*) AS n FROM entries WHERE status = 'read' AND updated >= ?", from),
      notes: one("SELECT COUNT(*) AS n FROM entries WHERE note != '' AND updated >= ?", from),
      reviews,
    };
  }

  // «Нове на сайті» (Max, 2026-10-23): the «Що нового» lines (web/updates.md) of the last seven days, newest first,
  // as they stand there; the file has «## Жовтень 2026» headings and «- 22.10 · …» lines.
  siteNews(now = new Date(), max = MAX_UPDATES) {
    let src;
    try {
      src = fs.readFileSync(path.join(__dirname, "updates.md"), "utf8");
    } catch {
      return { lines: [], more: 0 };
    }
    const from = weekFrom(now);
    const out = [];
    let year = kyiv(now).getFullYear();
    for (const line of src.replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
      const h = /^##\s.*?(\d{4})/.exec(line);
      if (h) year = Number(h[1]);
      const m = /^[-*]\s+(\d{1,2})\.(\d{1,2})\s*·\s*(.+)$/.exec(line.trim());
      if (!m) continue;
      const day = new Date(`${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}T00:00:00Z`);
      if (day >= from && day <= now) out.push(m[3].trim());
    }
    return { lines: out.slice(0, max), more: Math.max(0, out.length - max) };
  }

  // ---- the letter ----

  // `editorial` is Max's text for this reader's letter, or null.
  render(reader, d, editorial = null) {
    const site = this.site;
    const url = (href) => (href.startsWith("http") ? href : site + href);
    const when = period(d.since, d.now);
    const unsub = this.unsubscribeUrl(reader.id);
    const bits = []; // the subject and the lead are made of the same pieces
    const short = (t) => (t.length > 48 ? `${t.slice(0, 45).replace(/[\s:,.—-]+$/, "")}…` : t); // long titles, in the subject only
    if (d.feed.length) {
      const f = d.feed[0];
      bits.push(`${f.reader.name.split(/\s+/)[0]}: «${f.book.title}» ${did(f.entry.status, f.reader)}`);
    }
    if (d.news.length) {
      const by = new Map();
      for (const x of d.news) by.set(x.shelf.name, (by.get(x.shelf.name) || 0) + 1);
      const [name, n] = [...by.entries()].sort((a, b) => b[1] - a[1])[0];
      bits.push(`${count(n + (by.size === 1 ? d.newsMore : 0), "новинка", "новинки", "новинок")} у «${name}»`);
    }
    if (d.lists?.length) {
      const l = d.lists[0].list;
      const n = d.lists.filter((x) => x.list.id === l.id).length + (new Set(d.lists.map((x) => x.list.id)).size === 1 ? d.listsMore : 0);
      bits.push(`${count(n, "нова книжка", "нові книжки", "нових книжок")} у списку «${l.title}»`);
    }
    if (d.club?.length) {
      const n = d.club.length + d.clubMore;
      bits.push(`${count(n, "новий коментар", "нові коментарі", "нових коментарів")} у Клубі Chytai`);
    }
    // Events come last in the subject and stay out of the lead (that one is about the shelves).
    const subjectBits = d.events?.length ? [...bits, `${count(d.events.length + d.eventsMore, "книжкова подія", "книжкові події", "книжкових подій")} попереду`] : bits;
    // The subject takes the pieces that fit in about 90 characters, the first one always.
    const auto = subjectBits.map((b) => b.replace(/«([^»]+)»/g, (_, t) => `«${short(t)}»`)).reduce((acc, b) => (!acc ? b : `${acc}, ${b}`.length <= 90 ? `${acc}, ${b}` : acc), "");
    const subject = editorial?.subject || auto || `Chytai: тиждень ${when}`;
    const lead = bits.length ? `${bits.map((b, i) => (i ? b : b.charAt(0).toUpperCase() + b.slice(1))).join(", ")}.` : "";

    const cover = (book) => (book.cover ? `<img src="${attr(book.cover.startsWith("/") ? this.site + book.cover : book.cover)}" width="44" height="64" alt="" style="width:44px;height:64px;object-fit:cover;border-radius:3px;display:block;background:#ded8cb">` : `<div style="width:44px;height:64px;border-radius:3px;background:#ded8cb"></div>`);
    const row = (book, who, note = "") => `<tr><td style="padding:12px 0;border-bottom:1px solid #e4dfd5;vertical-align:top;width:44px">${cover(book)}</td><td style="padding:12px 0 12px 14px;border-bottom:1px solid #e4dfd5;vertical-align:top">
  <a href="${attr(url(book.href))}" style="font-family:'Source Serif 4',Georgia,serif;font-size:17px;line-height:1.3;color:#1b1a17;text-decoration:none">${esc(book.title)}</a>
  <div style="font-size:13px;color:#6b675f;margin-top:3px">${who}</div>${note ? `<div style="font-family:'Source Serif 4',Georgia,serif;font-size:15px;line-height:1.45;color:#3d3a33;margin-top:6px">${note}</div>` : ""}</td></tr>`;
    const label = (text, aside = "") => `<div style="border-top:1px solid #1b1a17;padding-top:9px;margin:30px 0 4px;font-size:12px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:#1b1a17">${text}${aside ? `<span style="float:right;font-weight:400;letter-spacing:0;text-transform:none"><a href="${attr(aside[1])}" style="color:#6b675f">${aside[0]} →</a></span>` : ""}</div>`;
    const table = (rows) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse">${rows.join("")}</table>`;
    const muted = (t) => `<div style="font-size:13px;color:#6b675f;margin-top:10px">${t}</div>`;
    const stars = (r) => (r == null ? "" : ` · <span style="color:#3d7a55;letter-spacing:1px">${starsText(r)}</span>`);
    const b = (t) => `<b style="color:#1b1a17;font-weight:500">${esc(t)}</b>`;
    const html = [];
    const text = [`Chytai, ${when}`, ""];
    // Max's text: Markdown paragraphs (a single line break stays one), links allowed.
    const paras = editorial ? editorial.text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean) : [];
    if (paras.length) text.push(paras.map((p) => p.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, u) => (u.replace(/^https?:\/\//, "").startsWith(t) ? u : `${t} (${u})`))).join("\n\n"), "");
    const own = paras.map((p) => `<p style="font-family:'Source Serif 4',Georgia,serif;font-size:17px;line-height:1.55;color:#1b1a17;margin:0 0 16px">${marked.parseInline(esc(p).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m) => m.replace(/&amp;/g, "&"))).replace(/<a /g, '<a style="color:#1b1a17" ').replace(/\n/g, "<br>")}</p>`).join("\n  ");
    const shelvesNews = d.feed.length || d.news.length || d.lists?.length || d.club?.length;
    if (shelvesNews) text.push(...(paras.length ? ["—", "", "ЩО СТАЛОСЯ НА ВАШИХ ПОЛИЦЯХ"] : []), lead, "");

    if (d.feed.length) {
      html.push(label("Читачі, за якими ви стежите", ["стрічка", `${site}/community`]));
      html.push(table(d.feed.map((x) => row(x.book, `<a href="${attr(url(x.reader.href))}" style="color:#1b1a17;text-decoration:none">${b(x.reader.name)}</a> ${did(x.entry.status, x.reader)}${stars(x.entry.rating)}`, x.entry.note ? pages.inline(x.entry.note) : ""))));
      if (d.feedMore > 0) html.push(muted(`і ще ${count(d.feedMore, "запис", "записи", "записів")} у <a href="${site}/community" style="color:#6b675f">стрічці</a>`));
      text.push("ЧИТАЧІ, ЗА ЯКИМИ ВИ СТЕЖИТЕ", ...d.feed.map((x) => `• ${x.book.title} — ${x.reader.name} ${did(x.entry.status, x.reader)}${x.entry.rating != null ? ` ${uk(x.entry.rating)}/5` : ""}${x.entry.note ? `\n  ${x.entry.note.replace(/\s+/g, " ").slice(0, 300)}` : ""}\n  ${url(x.book.href)}`), ...(d.feedMore > 0 ? [`  …і ще ${d.feedMore}: ${site}/community`] : []), "");
    }
    if (d.news.length) {
      html.push(label("Нове у видавництвах", ["усі полиці", `${site}/publishers`]));
      html.push(table(d.news.map((x) => row(x.book, [esc(x.shelf.name), esc(x.book.author), esc((x.book.tags || []).find((t) => t !== "українською") || "")].filter(Boolean).join(" · ")))));
      if (d.newsMore > 0) html.push(muted(`і ще ${count(d.newsMore, "новинка", "новинки", "новинок")} на полицях, на які ви підписані`));
      text.push("НОВЕ У ВИДАВНИЦТВАХ", ...d.news.map((x) => `• ${x.book.title}${x.book.author ? ` — ${x.book.author}` : ""} (${x.shelf.name})\n  ${url(x.book.href)}`), ...(d.newsMore > 0 ? [`  …і ще ${d.newsMore}: ${site}/publishers`] : []), "");
    }
    if (d.lists?.length) {
      html.push(label("Нове у збережених списках", ["списки", `${site}/lists?tab=saved`]));
      html.push(table(d.lists.map((x) => row(x.book, `у списку «<a href="${attr(url(x.list.href))}" style="color:#1b1a17">${esc(x.list.title)}</a>» · ${esc(x.list.reader.name)}`, x.why ? pages.inline(x.why) : ""))));
      if (d.listsMore > 0) html.push(muted(`і ще ${count(d.listsMore, "книжка", "книжки", "книжок")} у <a href="${site}/lists?tab=saved" style="color:#6b675f">збережених списках</a>`));
      text.push("НОВЕ У ЗБЕРЕЖЕНИХ СПИСКАХ", ...d.lists.map((x) => `• ${x.book.title}${x.book.author ? ` — ${x.book.author}` : ""} (список «${x.list.title}», ${x.list.reader.name})${x.why ? `\n  ${x.why.replace(/\s+/g, " ")}` : ""}\n  ${url(x.book.href)}`), ...(d.listsMore > 0 ? [`  …і ще ${d.listsMore}: ${site}/lists?tab=saved`] : []), "");
    }
    if (d.club?.length) {
      html.push(label("Клуб Chytai · під вашими списками"));
      html.push(d.club.map((c) => `<div style="padding:12px 0;border-bottom:1px solid #e4dfd5"><div style="font-size:13px;color:#6b675f">${b(c.reader.name)} під списком «<a href="${attr(url(c.list.href))}#club" style="color:#1b1a17">${esc(c.list.title)}</a>»</div><div style="font-family:'Source Serif 4',Georgia,serif;font-size:15px;line-height:1.45;color:#3d3a33;margin-top:6px">${esc(c.text.length > 400 ? `${c.text.slice(0, 397)}…` : c.text).replace(/\n/g, "<br>")}</div></div>`).join(""));
      if (d.clubMore > 0) html.push(muted(`і ще ${count(d.clubMore, "коментар", "коментарі", "коментарів")}`));
      text.push("КЛУБ CHYTAI · ПІД ВАШИМИ СПИСКАМИ", ...d.club.map((c) => `• ${c.reader.name} під списком «${c.list.title}»:\n  ${c.text.replace(/\s+/g, " ").slice(0, 400)}\n  ${url(c.list.href)}#club`), ...(d.clubMore > 0 ? [`  …і ще ${d.clubMore}`] : []), "");
    }
    if (d.events?.length) {
      const when = (e) => [shortWhen(e), e.time, [e.city, e.place].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
      const go = (e) => `${site}/calendar/go/${encodeURIComponent(e.id)}`;
      const stops = (e) => (e.stops ? `ще ${count(e.stops.length - 1, "дата", "дати", "дат")}: ${e.stops.slice(1, 4).map((x) => `${x.city || ""} ${x.starts.slice(8)}.${x.starts.slice(5, 7)}`.trim()).join(", ")}${e.stops.length > 4 ? "…" : ""}` : "");
      const off = `${site}/calendar/unsubscribe/${encodeURIComponent(reader.id)}/${this.token(reader.id)}`;
      html.push(label("Книжкові події", ["усі події", url(d.eventsHref)]));
      html.push(d.events.map((e) => `<div style="padding:12px 0;border-bottom:1px solid #e4dfd5"><div style="font-size:13px;color:#6b675f">${esc(when(e))}</div><a href="${attr(go(e))}" style="display:block;font-family:'Source Serif 4',Georgia,serif;font-size:17px;line-height:1.3;color:#1b1a17;text-decoration:none;margin-top:3px">${esc(e.title)}</a>${e.stops ? `<div style="font-size:13px;color:#6b675f;margin-top:3px">${esc(stops(e))}</div>` : ""}</div>`).join(""));
      if (d.eventsMore > 0) html.push(muted(`і ще ${count(d.eventsMore, "подія", "події", "подій")} <a href="${attr(url(d.eventsHref))}" style="color:#6b675f">на сторінці подій</a>`));
      html.push(muted(`Ви підписані: ${esc(d.eventsFor.join("; "))}. <a href="${attr(off)}" style="color:#6b675f">Відписатися від подій</a>`));
      text.push("КНИЖКОВІ ПОДІЇ", ...d.events.map((e) => `• ${when(e)}\n  ${e.title}${e.stops ? `\n  ${stops(e)}` : ""}\n  ${go(e)}`), ...(d.eventsMore > 0 ? [`  …і ще ${d.eventsMore}: ${url(d.eventsHref)}`] : []), `Ви підписані: ${d.eventsFor.join("; ")}. Відписатися від подій: ${off}`, "");
    }
    if (d.clubWeek?.length) {
      html.push(label("У Клубі цього тижня", ["усі теми", `${site}/club`]));
      html.push(d.clubWeek.map((t) => `<div style="padding:12px 0;border-bottom:1px solid #e4dfd5"><a href="${attr(url(t.href))}" style="font-family:'Source Serif 4',Georgia,serif;font-size:17px;line-height:1.3;color:#1b1a17;text-decoration:none">${esc(t.title)}</a><div style="font-size:13px;color:#6b675f;margin-top:4px">${esc(t.official ? "Chytai" : t.reader.name)}${t.replies ? ` · ${count(t.replies, "відповідь", "відповіді", "відповідей")}` : ""}${t.book ? ` · «${esc(nest(t.book.title))}»` : ""}</div></div>`).join(""));
      text.push("У КЛУБІ ЦЬОГО ТИЖНЯ", ...d.clubWeek.map((t) => `• ${t.title} (${t.official ? "Chytai" : t.reader.name}${t.replies ? `, ${count(t.replies, "відповідь", "відповіді", "відповідей")}` : ""})\n  ${url(t.href)}`), "");
    }
    if (d.reading) {
      const r = d.reading;
      html.push(label("Ви зараз читаєте"));
      html.push(`<p style="font-size:15px;line-height:1.5;color:#3d3a33;margin:12px 0 0">«<a href="${attr(url(r.book.href))}" style="color:#1b1a17">${esc(r.book.title)}</a>» уже ${count(r.weeks, "тиждень", "тижні", "тижнів")}. Коли дочитаєте, <a href="${attr(url(`/me/book/${encodeURIComponent(r.id)}`))}" style="color:#1b1a17">поставте оцінку</a> — це допоможе іншим читачам вибрати. А якщо не йде, її можна позначити «Покинуто» і взятися за іншу.</p>`);
      text.push("ВИ ЗАРАЗ ЧИТАЄТЕ", `«${r.book.title}» уже ${count(r.weeks, "тиждень", "тижні", "тижнів")}. Коли дочитаєте, поставте оцінку; якщо не йде, позначте «Покинуто» і візьміться за іншу: ${url(`/me/book/${encodeURIComponent(r.id)}`)}`, "");
    }
    if (d.pick) {
      const p = d.pick;
      html.push(label("Одна книжка на вихідні"));
      html.push(`<div style="border:1px solid #e4dfd5;border-radius:10px;padding:16px 18px;margin-top:12px">
  ${p.entry.note ? `<p style="font-family:'Source Serif 4',Georgia,serif;font-size:16px;line-height:1.45;color:#1b1a17;margin:0 0 8px">${pages.inline(p.entry.note)}</p>` : ""}
  ${p.mine ? `<div style="font-size:13px;color:#6b675f">«<a href="${attr(url(p.book.href))}" style="color:#1b1a17">${esc(p.book.title)}</a>»${p.book.author ? ` ${esc(p.book.author)}` : ""}${stars(p.entry.rating)}${p.entry.rating != null ? ` ${uk(p.entry.rating)}` : ""}${p.rated ? ` · ${count(p.rated, "оцінка", "оцінки", "оцінок")}` : ""}${p.notes ? ` · ${count(p.notes, "відгук", "відгуки", "відгуків")}` : ""}</div>` : `<div style="font-size:13px;color:#6b675f"><a href="${attr(url(p.reader.href))}" style="color:#1b1a17;text-decoration:none">${b(p.reader.name)}</a> про «<a href="${attr(url(p.book.href))}" style="color:#6b675f">${esc(p.book.title)}</a>»${p.book.author ? ` ${esc(p.book.author)}` : ""}${stars(p.entry.rating)}</div>`}
  <a href="${attr(url(p.book.href))}" style="display:inline-block;border:1px solid #1b1a17;color:#1b1a17;border-radius:999px;padding:8px 18px;font-size:14px;font-weight:500;text-decoration:none;margin-top:12px">Відкрити книжку</a>
</div>`);
      if (p.mine) text.push("ОДНА КНИЖКА НА ВИХІДНІ", ...(p.entry.note ? [p.entry.note, ""] : []), `«${p.book.title}»${p.book.author ? ` (${p.book.author})` : ""}${p.entry.rating != null ? `, ${uk(p.entry.rating)}/5` : ""}${p.rated ? `, ${count(p.rated, "оцінка", "оцінки", "оцінок")}` : ""}${p.notes ? `, ${count(p.notes, "відгук", "відгуки", "відгуків")}` : ""}`, url(p.book.href), "");
      else text.push("ОДНА КНИЖКА НА ВИХІДНІ", `${p.reader.name} про «${p.book.title}»${p.book.author ? ` (${p.book.author})` : ""}${p.entry.rating != null ? `, ${uk(p.entry.rating)}/5` : ""}${p.entry.note ? ":" : ""}`, ...(p.entry.note ? [p.entry.note.replace(/\s+/g, " ").slice(0, 400)] : []), url(p.book.href), "");
    }
    // What is new on the site this week, from «Що нового».
    const up = d.updates;
    if (up?.lines?.length) {
      html.push(label("Нове на сайті", ["усі зміни", `${site}/updates`]));
      html.push(`<ul style="margin:12px 0 0;padding:0 0 0 18px;font-size:15px;line-height:1.5;color:#3d3a33">${up.lines.map((l) => `<li style="margin:0 0 6px">${marked.parseInline(esc(l)).replace(/<a /g, '<a style="color:#1b1a17" ')}</li>`).join("")}</ul>`);
      if (up.more > 0) html.push(muted(`і ще ${up.more} на <a href="${site}/updates" style="color:#6b675f">сторінці «Що нового»</a>`));
      text.push("НОВЕ НА САЙТІ", ...up.lines.map((l) => `• ${l.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")}`), `  ${site}/updates`, "");
    }
    // The site's week: numbers that are not zero, in one small block at the end.
    const w = d.site;
    const nums = w ? [
      [w.newReaders, plural(w.newReaders, "новий читач", "нових читачі", "нових читачів"), `усього ${w.readers}`],
      [w.added, plural(w.added, "книжку додали на полиці", "книжки додали на полиці", "книжок додали на полиці")],
      [w.read, plural(w.read, "книжку позначили прочитаною", "книжки позначили прочитаними", "книжок позначили прочитаними")],
      [w.notes, plural(w.notes, "нотатку про книжку", "нотатки про книжки", "нотаток про книжки")],
      [w.reviews, plural(w.reviews, "огляд додали до книжок", "огляди додали до книжок", "оглядів додали до книжок")],
    ].filter(([n]) => n > 0) : [];
    if (nums.length) {
      html.push(label("Chytai за тиждень"));
      html.push(`<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;margin-top:6px">${nums.map(([n, l, sub]) => `<tr><td style="padding:7px 14px 7px 0;width:1%;white-space:nowrap;text-align:right;font-family:'Source Serif 4',Georgia,serif;font-size:22px;color:#1b1a17;vertical-align:baseline">${n}</td><td style="padding:7px 0;font-size:15px;color:#3d3a33;vertical-align:baseline">${l}${sub ? ` <span style="color:#6b675f;font-size:13px">· ${sub}</span>` : ""}</td></tr>`).join("")}</table>`);
      text.push("CHYTAI ЗА ТИЖДЕНЬ", ...nums.map(([n, l, sub]) => `${n} ${l}${sub ? ` (${sub})` : ""}`), "");
    }
    text.push("—", `Група читачів Chytai у Telegram: ${site}/telegram`, "", "Цей лист приходить раз на тиждень, у п'ятницю вранці, і лише коли є що розповісти.", `Відписатися: ${unsub}`, `Налаштування: ${site}/settings/mail`);

    const page = `<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#f7f4ee;color:#1b1a17;font-family:Onest,-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased">
<div style="max-width:560px;margin:0 auto;padding:32px 20px 40px">
  <div style="font-weight:600;font-size:15px"><a href="${site}" style="color:#1b1a17;text-decoration:none">Chytai</a> <span style="color:#6b675f;font-weight:400;margin-left:10px">${esc(when)}</span></div>
  ${own ? `<div style="margin:24px 0 10px">
  ${own}
  </div>` : ""}
  ${shelvesNews ? `<h${own ? 2 : 1} style="font-family:'Source Serif 4',Georgia,serif;font-weight:500;font-size:${own ? 21 : 26}px;line-height:1.25;margin:${own ? "34px" : "22px"} 0 6px">Що сталося на ваших полицях за тиждень</h${own ? 2 : 1}>
  <p style="color:#3d3a33;font-size:15px;line-height:1.5;margin:0 0 26px">${esc(lead)}</p>` : ""}
  ${html.join("\n")}
  <div style="border-top:1px solid #1b1a17;margin-top:36px;padding-top:14px;font-size:12px;line-height:1.6;color:#6b675f">
    <div style="font-size:14px;color:#1b1a17;margin-bottom:10px"><a href="${site}/telegram" style="color:#1b1a17">Група читачів Chytai у Telegram</a></div>
    Цей лист приходить раз на тиждень, у п'ятницю вранці, і лише коли є що розповісти.<br>
    <a href="${attr(unsub)}" style="color:#6b675f">Відписатися</a> · <a href="${site}/settings/mail" style="color:#6b675f">Налаштування</a> · <a href="${site}" style="color:#6b675f">chytai.org.ua</a>
  </div>
</div></body></html>`;
    // Links inside notes (pages.inline) are relative to the site.
    const { mailLinks } = require("./admin");
    return { subject, html: mailLinks(page.replace(/href="\//g, `href="${site}/`), site, "digest", true), text: mailLinks(text.join("\n"), site, "digest"), unsubscribe: unsub };
  }

  // ---- sending ----

  // The readers who get the letter: those with an e-mail who have not switched it off; while
  // WEB_DIGEST_TO is «owner», the owner alone.
  recipients() {
    return this.auth.readers().filter((r) => r.email && r.digest !== 0 && (this.to === "all" || r.id === this.ownerId));
  }

  // `editorial`: Max's text when this reader is in its audience (the run decides), else null.
  // The letter for a reader as it would go: { letter } or { reason } when there is nothing to send, plus the
  // state to remember once it is sent.
  async prepare(reader, { now = new Date(), force = false, editorial = null, pick } = {}) {
    const d = await this.build(reader.id, { now, pick });
    if (d.empty && !editorial) return { state: d.state, reason: force ? "nothing new (forced: still nothing to show)" : "nothing new" };
    const letter = this.render(reader, d, editorial);
    return { state: d.state, letter: { to: reader.email, subject: letter.subject, text: letter.text, html: letter.html, headers: { "List-Unsubscribe": `<${letter.unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } };
  }
  record(readerId, now, state) {
    this.store.db.prepare("INSERT INTO digest_log (reader, sent, state) VALUES (?, ?, ?) ON CONFLICT (reader) DO UPDATE SET sent = excluded.sent, state = excluded.state").run(readerId, now.toISOString(), JSON.stringify(state));
  }
  async sendTo(reader, { now = new Date(), dry = false, force = false, editorial = null } = {}) {
    const p = await this.prepare(reader, { now, force, editorial });
    if (!dry) this.record(reader.id, now, p.state);
    if (!p.letter) return { sent: false, reason: p.reason };
    const l = p.letter;
    await this.auth.send(l.to, l.subject, l.text, { html: l.html, headers: l.headers, kind: dry ? "test" : "digest" });
    return { sent: true, subject: l.subject };
  }

  // The weekly run. A deploy restarts the machine, so a run can be cut off (2026-10-23: a deploy at 9:19 stopped
  // the first one after 17 of 62 readers): meta digest:running holds the day of an unfinished run, the timer
  // picks it up again after a restart, and a reader already done that day (digest_log.sent) is skipped, so
  // nobody gets two letters. `skip` (reader ids), when given, replaces «done today»: a second run the same day
  // to everyone but those (Max, 2026-10-23: «розішлемо повторно, крім тих трьох, хто вже отримав»).
  // Fast (Max, 2026-10-23: «щоб миттєво проходило»): the letters are made BUILD_AT_ONCE readers at a time (the
  // library lookups are the slow part), then go out through Resend's batch call, 100 a request; a reader is
  // recorded as done once their letter is accepted. One failure does not stop the rest.
  async run({ now = new Date(), skip = null } = {}) {
    if (this.running) return this.running;
    const db = this.store.db;
    const today = dayKyiv(now);
    db.set("digest:running", today);
    const done = skip || new Set(db.prepare("SELECT reader, sent FROM digest_log").all().filter((l) => dayKyiv(new Date(l.sent)) === today).map((l) => l.reader));
    const out = { started: now.toISOString(), sent: 0, skipped: 0, errors: [], resumed: done.size };
    // Max's text is read once, at the start, so an edit during the run does not split the letters.
    const editorial = this.editorial();
    const audience = editorial ? this.audience(editorial.audience) : new Set();
    let withText = 0;
    const pick = this.weekendPick();
    const weekend = this.weekend();
    this.running = (async () => {
      const todo = this.recipients().filter((r) => !done.has(r.id));
      const ready = [];
      for (let i = 0; i < todo.length; i += BUILD_AT_ONCE) {
        await Promise.all(todo.slice(i, i + BUILD_AT_ONCE).map(async (r) => {
          try {
            const p = await this.prepare(r, { now, pick, editorial: audience.has(r.id) ? editorial : null });
            if (p.letter) return ready.push({ r, p });
            this.record(r.id, now, p.state);
            out.skipped++;
            this.log(`digest @${r.username}: ${p.reason}`);
          } catch (e) {
            out.errors.push(`@${r.username}: ${e.message}`);
            this.log(`digest @${r.username} failed: ${e.message}`);
          }
        }));
      }
      const sent = ({ r, p }) => {
        this.record(r.id, now, p.state);
        out.sent++;
        if (audience.has(r.id)) withText++;
        this.log(`digest @${r.username}: sent «${p.letter.subject}»`);
      };
      for (let i = 0; i < ready.length; i += 100) {
        const chunk = ready.slice(i, i + 100);
        try {
          await this.auth.sendBatch(chunk.map((x) => x.p.letter), { kind: "digest" });
          chunk.forEach(sent);
        } catch (e) {
          // The batch call failed as a whole: one by one, so one bad address does not cost everyone their letter.
          this.log(`digest batch failed (${e.message}), sending one by one`);
          for (const x of chunk) {
            try {
              const l = x.p.letter;
              await this.auth.send(l.to, l.subject, l.text, { html: l.html, headers: l.headers, kind: "digest" });
              sent(x);
            } catch (e2) {
              out.errors.push(`@${x.r.username}: ${e2.message}`);
            }
          }
        }
      }
      out.finished = new Date().toISOString();
      // The text went out: into the archive, so the next letter starts without it.
      if (editorial && withText) {
        out.editorial = withText;
        const db = this.store.db;
        db.set("digest:editorials", JSON.stringify([{ ...editorial, sent: out.started, readers: withText }, ...this.sentEditorials()]));
        if (JSON.stringify(this.editorial()) === JSON.stringify(editorial)) db.set("digest:editorial", "null");
      }
      // Max's weekend book went out: next week starts without it.
      if (weekend && out.sent) {
        db.set("digest:weekends", JSON.stringify([{ ...weekend, title: this.store.book(weekend.book)?.title || "", sent: out.started }, ...this.sentWeekends()]));
        if (JSON.stringify(this.weekend()) === JSON.stringify(weekend)) db.set("digest:weekend", "null");
      }
      // A resumed run adds up with the part before the restart.
      const prev = JSON.parse(db.get("digest:last") || "null");
      if (done.size && prev && dayKyiv(new Date(prev.started)) === today) Object.assign(out, { started: prev.started, sent: prev.sent + out.sent, skipped: prev.skipped + out.skipped, errors: [...prev.errors, ...out.errors] });
      db.set("digest:last", JSON.stringify(out));
      db.set("digest:running", "");
      return out;
    })().finally(() => (this.running = null));
    return this.running;
  }

  // Friday 9:30 Kyiv time (or the day in MOVED): checked every ten minutes (the machine is always on since 2026-10-20), once a day.
  schedule() {
    const tick = () => {
      const t = kyiv(new Date());
      const today = dayKyiv(new Date());
      // A run cut off by a restart goes on where it stopped.
      if (this.store.db.get("digest:running") === today && !this.running) return void this.run().catch((e) => this.log(`digest run failed: ${e.message}`));
      if (!isSendDay(today) || t.getHours() * 60 + t.getMinutes() < SEND_AT + (LATER[today] || 0) || this.store.db.get("digest:lastRun") === today) return;
      this.store.db.set("digest:lastRun", today);
      this.run().catch((e) => this.log(`digest run failed: ${e.message}`));
    };
    setInterval(tick, 10 * 60 * 1000).unref();
    setTimeout(tick, 60 * 1000).unref();
  }
}

// «9:30», or the later start set for that Kyiv day (LATER), for the /admin/letter form.
const sendTime = (day) => { const m = SEND_AT + (LATER[day] || 0); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };

module.exports = { Digest, AUDIENCES, sendTime, isSendDay, nextSendDay, TELEGRAM };

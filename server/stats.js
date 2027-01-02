// The reader's usage stats (moved out of index.js 2026-12-13, Max: «почав би з адмінки й статистики»): explanations,
// reading time, pages, taps and their cost by day in state.stats, the daily Claude budget, and collectStats() for the
// owner's «Адмінка» (GET /api/admin) and the site's tiles (/api/site-admin). index.js calls init() once with what it
// shares; names it declares further down come as functions (ownerLib, readerDomain, accountName).
const fs = require("fs");
const path = require("path");
const storage = require("./storage");
const paper = require("./paper");
const { cost, features, UI_NAMES } = require("./admin");

let state, saveState, store, alertOwner, scanLibrary, bookInfo, guestUsage, userState, ownerLib, readerDomain, accountName;
let STATS_TZ, STATS_KEEP_DAYS, OWNER_ID, ACCOUNT_ID, ACCOUNTS_DIR, BOOKS_DIR, BOOK_EXT, DATA_DIR, ACCOUNT_DAILY_CAP, GUEST_TOTAL_LIMIT;
function init(c) {
  ({ state, saveState, store, alertOwner, scanLibrary, bookInfo, guestUsage, userState, ownerLib, readerDomain, accountName } = c);
  ({ STATS_TZ, STATS_KEEP_DAYS, OWNER_ID, ACCOUNT_ID, ACCOUNTS_DIR, BOOKS_DIR, BOOK_EXT, DATA_DIR, ACCOUNT_DAILY_CAP, GUEST_TOTAL_LIMIT } = c);
  require("./aimeter").install((r) => {
    const day = statsDay();
    const stats = (state.stats ??= { since: day, days: {} });
    const d = (stats.days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
    const m = (((d.ai ??= {})[r.feature] ??= {})[r.model] ??= { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0, cost: 0 });
    for (const k of Object.keys(m)) m[k] += r[k] || 0;
    saveState();
  });
}

// ---------- Usage stats: explanations per day, per reader and per model, for /admin ----------

const statsDay = (ts = Date.now()) => new Date(ts).toLocaleDateString("sv-SE", { timeZone: STATS_TZ }); // YYYY-MM-DD

function recordExplain(req, { model, usage }, { count = true } = {}) {
  const day = statsDay();
  const stats = (state.stats ??= { since: day, days: {} });
  const d = (stats.days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  if (count) {
    d.explains++;
    if (req.guest) d.guests++;
    else d.users[req.acct] = (d.users[req.acct] || 0) + 1;
  }
  // What each account costs, for /admin: dollars at list prices, as the day's model rows count them.
  // And the whole day's, guests included, for the daily budget below.
  const c = cost(model || "?", { input: usage?.input_tokens || 0, output: usage?.output_tokens || 0, cacheRead: usage?.cache_read_input_tokens || 0, cacheWrite: usage?.cache_creation_input_tokens || 0 });
  if (c != null) {
    d.cost = (d.cost || 0) + c;
    if (!req.guest) (d.userCost ??= {})[req.acct] = (d.userCost[req.acct] || 0) + c;
  }
  const m = (d.models[model || "?"] ??= { requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  m.requests++;
  m.input += usage?.input_tokens || 0;
  m.output += usage?.output_tokens || 0;
  m.cacheRead += usage?.cache_read_input_tokens || 0;
  m.cacheWrite += usage?.cache_creation_input_tokens || 0;
  const cutoff = statsDay(Date.now() - STATS_KEEP_DAYS * 86400000);
  for (const old of Object.keys(stats.days)) if (old < cutoff) delete stats.days[old];
  saveState();
}

// Every Claude call this process makes, by feature (the file that called: ai, paper, content…) and model, into the
// day's `ai` (aimeter.js, 2026-11-15). Unlike recordExplain it needs no request: uploads' checks count too. The site
// copies it hourly from /api/site-admin/day into its ai_usage (web/aiusage.js).

// Daily budget for Claude (security review 2026-11-04, Max OK): sign-up is open, so a script with a few
// mailboxes could run explanations all night. Each account gets ACCOUNT_COST_CAP dollars a day (list prices),
// everyone together DAILY_COST_CAP; the owner is never stopped. When the whole day's budget runs out the owner
// gets one letter (through the site, signed with his reader key).
const DAILY_COST_CAP = Number(process.env.DAILY_COST_CAP) || 40;
const ACCOUNT_COST_CAP = Number(process.env.ACCOUNT_COST_CAP) || 5;
function aiBudgetDenied(req) {
  if (req.owner) return null;
  const day = statsDay();
  const d = state.stats?.days?.[day];
  if (!d) return null;
  if ((d.cost || 0) >= DAILY_COST_CAP) {
    if (d.capMailed !== day) {
      d.capMailed = day;
      saveState();
      alertOwner("Chytai: денний бюджет на Claude вичерпано", `За ${day} пояснення в Читалці коштували $${(d.cost || 0).toFixed(2)} (стеля $${DAILY_COST_CAP}). До кінця дня читачі пояснень не отримують, ти отримуєш. Хто скільки витратив: https://${readerDomain() || "app.chytai.org.ua"}/admin (Адмінка в Читалці). Стелю міняє DAILY_COST_CAP у секретах Fly (app chytai).`);
    }
    return "Пояснення на сьогодні тимчасово недоступні. Завтра все запрацює знову.";
  }
  if (!req.guest && (d.userCost?.[req.acct] || 0) >= ACCOUNT_COST_CAP) return "На сьогодні запитів забагато. Завтра все запрацює знову; якщо це помилка, напишіть Максові.";
  return null;
}

// Reading time (Max, 2026-11-04: «трекати кількість хвилин, які люди проводять в читалці»; before that, since
// 2026-10-29, the gaps between page turns). The reader page counts the seconds a book is on screen, the tab is
// visible and the reader did something in the last few minutes (reading-time.js), and sends them about once a
// minute: POST /api/reading { books: { name: seconds } }. Kept per day: readSec[account] in total and
// readBooks[account][book], its last time in readLast. Accounts only, as for explanations; guests and shared links are not counted.
const READ_GAP = 5 * 60 * 1000; // a pause this long ends a sitting (noteReadingNow)
const lastReading = new Map(); // account -> time of its last report, in memory only
// `at` (2026-11-08, offline reading): the start of an earlier hour whose seconds the page kept (read offline, or
// the app closed before they went). They count under that hour's day: at most an hour per report and
// READ_DAY_MAX a day, apart from the live budget below.
const READ_DAY_MAX = 16 * 3600;
// Which device a report came from, for reading without a network (Max, 2026-11-11): the apps say so in their
// user agent (ChytaiApp on the phones, ChytaiMac), the rest is a browser on a phone or a computer.
function deviceOf(ua = "") {
  const ios = /iPhone|iPad|iPod/.test(ua);
  const android = /Android/.test(ua);
  if (/ChytaiApp/.test(ua)) return ios ? "iphone-app" : android ? "android-app" : "app";
  if (/ChytaiMac/.test(ua)) return "mac-app";
  return ios ? "iphone-browser" : android ? "android-browser" : "desktop-browser";
}
// off: { sec, opened, missing } from the page (reading-time.js): seconds of `books` read offline, books opened from
// the device's copy, books that were not on the device. Kept per day by device (readDev for all reading, offDev,
// offOpen, offMiss) and per account (offSec).
// listen: { name: seconds } heard («Слухати»), kept apart from reading: listenBooks, listenLast (Max 2027-01-02).
function recordReading(acct, books, at, dev = "desktop-browser", off = null, listen = {}) {
  const now = Date.now();
  const past = at && at < now - 60 * 1000 && at > now - 14 * 86400000;
  let budget;
  if (!past) {
    // No more than the time since the previous report (two devices at once, or a page that sends too much).
    const since = lastReading.has(acct) ? (now - lastReading.get(acct)) / 1000 + 10 : 600;
    lastReading.set(acct, now);
    budget = Math.min(600, since);
  }
  const day = statsDay(past ? at : now);
  const stats = (state.stats ??= { since: day, days: {} });
  const d = (stats.days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  if (past) budget = Math.max(0, Math.min(3600, READ_DAY_MAX - (d.readSec?.[acct] || 0)));
  let added = 0;
  for (const [name, sec] of Object.entries(books)) {
    const add = Math.round(Math.min(budget, sec));
    if (!(add > 0)) continue;
    budget -= add;
    added += add;
    (d.readSec ??= {})[acct] = (d.readSec[acct] || 0) + add;
    const mine = ((d.readBooks ??= {})[acct] ??= {});
    mine[name] = (mine[name] || 0) + add;
    // When the book was last read that day: «Щоденник»'s order (index.js diaryAuto).
    const last = ((d.readLast ??= {})[acct] ??= {});
    last[name] = Math.max(last[name] || 0, past ? at : now);
  }
  for (const [name, sec] of Object.entries(listen)) {
    const add = Math.round(Math.min(budget, sec));
    if (!(add > 0)) continue;
    budget -= add;
    const mine = ((d.listenBooks ??= {})[acct] ??= {});
    mine[name] = (mine[name] || 0) + add;
    const last = ((d.listenLast ??= {})[acct] ??= {});
    last[name] = Math.max(last[name] || 0, past ? at : now);
  }
  const bump = (field, key, n) => n > 0 && ((d[field] ??= {})[key] = (d[field][key] || 0) + n);
  bump("readDev", dev, added);
  const offSec = Math.round(Math.min(added, Number(off?.sec) || 0));
  bump("offDev", dev, offSec);
  bump("offSec", acct, offSec);
  bump("offOpen", dev, Math.min(50, Math.round(Number(off?.opened) || 0)));
  bump("offMiss", dev, Math.min(50, Math.round(Number(off?.missing) || 0)));
}

// Pages read a day (Max 2026-12-12, bot №12, variants А+В of canvas 6sweoQGZh7McukSAFrWDSL: «рахувати скільки
// сторінок я прочитав за день і з цього вираховувати скільки хвилин чи годин я читаю»). An e-book's page is its
// «стор. N» (1600 characters, PUT /api/position `page`, `pages`), a paper book's the number the reader gives it
// (PATCH /api/paper/:name). Only a step forward counts, and only past the furthest page counted in that book
// (`u.pageRead[name]` = { p: the last page, t: when, far, n: the book's pages }): going back to look and coming again is not
// read twice; a longer jump (the contents, a mistyped number) moves the place and counts nothing. Kept per day as
// pages[account][book]; an offline place sent late counts on its own day while that day is still saved (db.js
// RECENT_DAYS), else today.
const PAGE_STEP = { book: 20, paper: 300 };
function countPages(acct, name, page, { pages = 0, prev, step, at, timed = false } = {}) {
  if (!acct || !(page > 0) || page > 100000) return;
  const u = userState(acct);
  const r = ((u.pageRead ??= {})[name] ??= {});
  // Another index of the book (a new file under the same name): start again from here.
  if (pages > 0 && r.n && Math.abs(pages - r.n) > Math.max(2, r.n * 0.02)) delete r.p, delete r.far;
  if (pages > 0) r.n = pages;
  const last = r.p ?? prev ?? 0;
  // A place sent after a long while (read offline: only the last place of a book waits in the queue) may be further
  // on: a page each 10 s since the last one is no jump.
  const t = at || Date.now();
  if (timed && r.t && t > r.t) step = Math.max(step, Math.floor((t - r.t) / 10000));
  r.p = page;
  r.t = t;
  if (!last || page <= last || page - last > step) return;
  const from = Math.max(last, r.far || 0);
  r.far = Math.max(r.far || 0, page);
  if (page <= from) return;
  const now = Date.now();
  const day = statsDay(at && at > now - 2 * 86400000 && at < now ? at : now);
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const mine = ((d.pages ??= {})[acct] ??= {});
  mine[name] = (mine[name] || 0) + page - from;
}
// Minutes a page, the reader's own (from the e-books of the last 30 days that have both a page count and the timer's
// seconds on the same day), else 1.6: a paper book's time is its pages times this, since the timer sees only the
// minutes its page is open in the app. Clamped to 0.5–4.
const PACE = 1.6;
function paceOf(acct) {
  let sec = 0, n = 0;
  const from = statsDay(Date.now() - 30 * 86400000);
  for (const [day, d] of Object.entries(state.stats?.days || {})) {
    if (day < from) continue;
    for (const [name, p] of Object.entries(d.pages?.[acct] || {})) {
      const s = d.readBooks?.[acct]?.[name];
      if (paper.NAME.test(name) || !(s > 0) || !(p > 0)) continue;
      sec += s;
      n += p;
    }
  }
  return n >= 30 ? Math.max(0.5, Math.min(4, Math.round((sec / 60 / n) * 10) / 10)) : PACE;
}
// One account's day: per book the pages and the seconds of reading (an e-book's from the timer, a paper book's the
// larger of the timer and its pages × pace).
function dayReading(d, acct, pace) {
  const out = {};
  for (const [name, s] of Object.entries(d?.readBooks?.[acct] || {})) out[name] = { pages: 0, sec: s };
  for (const [name, p] of Object.entries(d?.pages?.[acct] || {})) (out[name] ??= { pages: 0, sec: 0 }).pages = p;
  for (const [name, b] of Object.entries(out)) if (paper.NAME.test(name)) b.sec = Math.max(b.sec, Math.round(b.pages * pace * 60));
  return out;
}

// Taps on the reader's own controls (reading-time.js, Max 2026-11-16: «аналітика по продукту»): per day, how many
// times each was pressed (`ui`) and which accounts pressed it (`uiWho`, «guest» for guests). Names only: an id, a
// data-action/-act, no text, no book. At most 300 names a day; `uiWho` goes after 90 days.
function recordUi(who, ui) {
  if (!ui || typeof ui !== "object" || Array.isArray(ui)) return;
  const day = statsDay();
  const stats = (state.stats ??= { since: day, days: {} });
  const d = (stats.days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const n = (d.ui ??= {});
  const w = (d.uiWho ??= {});
  for (const [k, v] of Object.entries(ui).slice(0, 40)) {
    if (!/^[a-z0-9-]{1,40}$/.test(k) || !(Number(v) > 0)) continue;
    if (!(k in n) && Object.keys(n).length >= 300) continue;
    n[k] = (n[k] || 0) + Math.min(200, Math.round(Number(v)));
    const list = (w[k] ??= []);
    if (list.length < 300 && !list.includes(who)) list.push(who);
  }
  if (uiPruned !== day) {
    uiPruned = day;
    const old = statsDay(Date.now() - 90 * 86400000);
    for (const [k, x] of Object.entries(stats.days)) if (k < old && x.uiWho) delete x.uiWho;
  }
}
let uiPruned = "";
// Max's own taps, apart (Max 2026-11-19: with a few readers he checks a feature is counted by using it himself).
function recordUiMax(ui) {
  if (!ui || typeof ui !== "object" || Array.isArray(ui)) return;
  const d = ((state.stats ??= { since: statsDay(), days: {} }).days[statsDay()] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const n = (d.uiMax ??= {});
  for (const [k, v] of Object.entries(ui).slice(0, 40)) {
    if (!/^[a-z0-9-]{1,40}$/.test(k) || !(Number(v) > 0)) continue;
    if (!(k in n) && Object.keys(n).length >= 300) continue;
    n[k] = (n[k] || 0) + Math.min(200, Math.round(Number(v)));
  }
}
// One selected word (Max 2026-11-17, hit rate on /admin/reader): every card and the ones from the book's list, by day,
// Max's own counted too (`ui` leaves the owner out) and also apart. `word-ahead`: 17.11 only (words ahead, gone).
const WORD_KEYS = ["word", "word-list", "word-ahead"];
function recordWords(owner, ui) {
  if (!ui || typeof ui !== "object" || !WORD_KEYS.some((k) => ui[k] > 0)) return;
  const day = statsDay();
  const stats = (state.stats ??= { since: day, days: {} });
  const d = (stats.days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  for (const box of owner ? [(d.words ??= {}), (d.wordsMax ??= {})] : [(d.words ??= {})])
    for (const k of WORD_KEYS) if (Number(ui[k]) > 0) box[k] = (box[k] || 0) + Math.min(200, Math.round(Number(ui[k])));
}
// Each reader's own: words the «Словничок» explained (an underlined word tapped, or one selected word's card), per
// day, for «Статистика» (Max 2026-11-19). Counted from 2026-11-19.
function recordLooks(acct, ui) {
  const n = Math.min(200, Math.round(Number(ui.gloss) || 0)) + Math.min(200, Math.round(Number(ui.word) || 0));
  if (!(n > 0)) return;
  const d = ((state.stats ??= { since: statsDay(), days: {} }).days[statsDay()] ??= { explains: 0, users: {}, guests: 0, models: {} });
  (d.looks ??= {})[acct] = (d.looks[acct] || 0) + n;
}
function wordStats(days, dayKeys, monthAgo) {
  return dayKeys.filter((k) => k >= monthAgo && days[k].words).map((day) => {
    const w = days[day].words;
    const m = days[day].wordsMax || {};
    return { day, all: w.word || 0, list: w["word-list"] || 0, ahead: w["word-ahead"] || 0, max: m.word || 0 };
  });
}
// The last 30 days of them for /admin/reader: per control, taps and the readers (guests apart) who pressed it.
// Also the last 7 days apart, the accounts themselves (`who`, `who7`: the site's «Функції» joins several names into
// one feature, so it needs the sets) and Max's own taps (`max`, from `uiMax`).
function uiStats(days, dayKeys, monthAgo) {
  const rows = new Map();
  const weekAgo = statsDay(Date.now() - 6 * 86400000);
  const row = (k) => rows.get(k) || rows.set(k, { name: k, n: 0, n7: 0, max: 0, who: new Set(), who7: new Set() }).get(k);
  for (const day of dayKeys.filter((k) => k >= monthAgo)) {
    const d = days[day];
    const week = day >= weekAgo;
    for (const [k, n] of Object.entries(d.ui || {})) {
      const r = row(k);
      r.n += n;
      if (week) r.n7 += n;
      for (const a of d.uiWho?.[k] || []) r.who.add(a), week && r.who7.add(a);
    }
    for (const [k, n] of Object.entries(d.uiMax || {})) row(k).max += n;
  }
  const accts = (set) => [...set].filter((a) => a !== "guest");
  return [...rows.values()]
    .map((r) => ({ name: r.name, n: r.n, n7: r.n7, max: r.max, readers: accts(r.who).length, guests: r.who.has("guest"), guests7: r.who7.has("guest"), who: accts(r.who), who7: accts(r.who7) }))
    .sort((a, b) => b.readers - a.readers || b.n - a.n || b.max - a.max);
}
// Where readers leave books (Max 2026-11-16): every book an account opened in the last 90 days, by how far it got
// (u.progress pct): finished (95%+), still being read (opened in 14 days), or left at <3%, <10%, <50%, <95%.
// The left ones, newest first, by name for the admin page. The owner is left out.
function bookStops(now = Date.now()) {
  const since = now - 90 * 86400000;
  const fresh = now - 14 * 86400000;
  const out = { finished: 0, reading: 0, left: { 3: 0, 10: 0, 50: 0, 95: 0 }, books: [] };
  for (const [acct, u] of Object.entries(state.users)) {
    if (acct === OWNER_ID || !ACCOUNT_ID.test(acct)) continue;
    for (const [key, at] of Object.entries(u.opened || {})) {
      const name = key.replace(/#reflow$/, "");
      const pct = u.progress?.[name]?.pct;
      if (!(at > since) || pct == null) continue;
      if (pct >= 95) out.finished++;
      else if (at > fresh) out.reading++;
      else {
        out.left[pct < 3 ? 3 : pct < 10 ? 10 : pct < 50 ? 50 : 95]++;
        out.books.push({ id: acct, name: accountName(acct), username: state.accounts[acct]?.username || "", book: name, ...bookInfo(acct, name), pct, at });
      }
    }
  }
  out.books = out.books.sort((a, b) => b.at - a.at).slice(0, 40);
  return out;
}
// New accounts' first days (Max 2026-11-16): of those who signed up in the last 60 days, how many opened a book,
// read 10 minutes in their first week, and read on two days or more.
function firstDays(days, dayKeys, now = Date.now()) {
  const out = { signed: 0, opened: 0, ten: 0, twoDays: 0, since: statsDay(now - 60 * 86400000) };
  for (const [id, a] of Object.entries(state.accounts)) {
    if (id === OWNER_ID || !ACCOUNT_ID.test(id) || !(a.since > now - 60 * 86400000)) continue;
    out.signed++;
    if (Object.keys(state.users[id]?.opened || {}).length) out.opened++;
    const first = statsDay(a.since), week = statsDay(a.since + 7 * 86400000);
    const read = dayKeys.filter((k) => k >= first && (days[k].readSec?.[id] || 0) >= 60);
    if (read.filter((k) => k < week).reduce((t, k) => t + days[k].readSec[id], 0) >= 600) out.ten++;
    if (read.length >= 2) out.twoDays++;
  }
  return out;
}

// Reading without a network over the last 30 days, for the admin page: by device, and who did it.
function offlineStats(days, dayKeys, monthAgo) {
  const dev = new Map();
  const who = new Map();
  for (const day of dayKeys.filter((k) => k >= monthAgo)) {
    const d = days[day];
    for (const [field, col] of [["readDev", "read"], ["offDev", "off"], ["offOpen", "opened"], ["offMiss", "missing"]]) {
      for (const [k, n] of Object.entries(d[field] || {})) {
        const r = dev.get(k) || dev.set(k, { dev: k, read: 0, off: 0, opened: 0, missing: 0 }).get(k);
        r[col] += n;
      }
    }
    for (const [acct, sec] of Object.entries(d.offSec || {})) who.set(acct, (who.get(acct) || 0) + sec);
  }
  const min = (sec) => Math.round(sec / 60);
  return {
    devices: [...dev.values()].map((r) => ({ ...r, read: min(r.read), off: min(r.off) })).sort((a, b) => b.read - a.read),
    readers: [...who].map(([id, sec]) => ({ id, name: accountName(id), username: state.accounts[id]?.username || "", off: min(sec) })).filter((r) => r.off > 0).sort((a, b) => b.off - a.off),
  };
}

// Minutes per reader and book over the last 30 days, for the admin page (newest reading first).
function readingByBook(days, dayKeys, today, weekAgo, monthAgo) {
  const rows = new Map();
  for (const day of dayKeys.filter((k) => k >= monthAgo)) {
    for (const [acct, books] of Object.entries(days[day].readBooks || {})) {
      for (const [name, sec] of Object.entries(books)) {
        const r = rows.get(`${acct}\n${name}`) || { id: acct, name: accountName(acct), username: state.accounts[acct]?.username || "", book: name, ...bookInfo(acct, name), today: 0, week: 0, month: 0, last: day };
        r.month += sec;
        if (day >= weekAgo) r.week += sec;
        if (day === today) r.today += sec;
        if (day > r.last) r.last = day;
        rows.set(`${acct}\n${name}`, r);
      }
    }
  }
  const min = (sec) => Math.round(sec / 60);
  return [...rows.values()].map((r) => ({ ...r, today: min(r.today), week: min(r.week), month: min(r.month) })).filter((r) => r.month > 0).sort((a, b) => b.month - a.month);
}

// «Адмінка» about people (Max 2026-12-20: «хочу бачити людей, хто користується читалкою: скільки часу, що роблять,
// скільки книжок, що читають»): everyone who read in the last 30 days, each with minutes per day over
// those 30 days (oldest first), totals since reading time was counted (2026-11-04), every book read with its minutes,
// days, place and whether it was finished, explanations and notes. Those who read only before goes to `earlier`;
// accounts made in 30 days to `fresh`. Times are minutes, days YYYY-MM-DD in STATS_TZ.
function people(days, dayKeys, noteTimes, now = Date.now()) {
  const last30 = Array.from({ length: 30 }, (_, i) => statsDay(now - (29 - i) * 86400000));
  const monthAgo = last30[0];
  const weekAgo = last30[23];
  const min = (sec) => Math.round(sec / 60);
  const all = new Map(); // acct -> { sec, days: Map(day -> sec), books: Map(name -> { sec, first, last, days }) }
  const acc = (id) => all.get(id) || all.set(id, { sec: 0, days: new Map(), books: new Map() }).get(id);
  const asked = new Map(); // acct -> explanations { all, month }
  for (const day of dayKeys) {
    const d = days[day];
    for (const [id, sec] of Object.entries(d.readSec || {})) {
      if (!ACCOUNT_ID.test(id) || !(sec > 0)) continue;
      const a = acc(id);
      a.sec += sec;
      a.days.set(day, (a.days.get(day) || 0) + sec);
    }
    for (const [id, books] of Object.entries(d.readBooks || {})) {
      if (!ACCOUNT_ID.test(id)) continue;
      const a = acc(id);
      for (const [name, sec] of Object.entries(books)) {
        const b = a.books.get(name) || a.books.set(name, { sec: 0, first: day, last: day, days: 0 }).get(name);
        b.sec += sec;
        b.days++;
        if (day < b.first) b.first = day;
        if (day > b.last) b.last = day;
      }
    }
    for (const [id, n] of Object.entries(d.users || {})) {
      const e = asked.get(id) || asked.set(id, { all: 0, month: 0 }).get(id);
      e.all += n;
      if (day >= monthAgo) e.month += n;
    }
  }
  const person = (id, a) => {
    const u = state.users[id] || {};
    const read = [...a.days].filter(([, s]) => s >= 60);
    const best = read.reduce((m, [day, s]) => (s > m.sec ? { day, sec: s } : m), { day: "", sec: 0 });
    const books = [...a.books]
      .map(([name, b]) => ({ book: name, ...bookInfo(id, name), min: min(b.sec), days: b.days, first: b.first, last: b.last, pct: u.progress?.[name]?.pct ?? null, finished: u.finished?.[name] || 0, abandoned: !!u.abandoned?.[name] }))
      .filter((b) => b.min > 0)
      .sort((x, y) => (y.last > x.last ? 1 : y.last < x.last ? -1 : y.min - x.min));
    const notes = noteTimes.get(id) || [];
    return {
      id,
      name: accountName(id),
      username: state.accounts[id]?.username || "",
      since: state.accounts[id]?.since || 0,
      dev: state.accounts[id]?.dev || "",
      off: !!state.accounts[id]?.off,
      owner: id === OWNER_ID,
      day30: last30.map((d) => min(a.days.get(d) || 0)),
      min30: min(last30.reduce((t, d) => t + (a.days.get(d) || 0), 0)),
      week: last30.slice(23).filter((d) => (a.days.get(d) || 0) >= 60).length,
      minAll: min(a.sec),
      daysAll: read.length,
      firstDay: read.length ? read.map(([d]) => d).sort()[0] : "",
      lastDay: [...a.days.keys()].sort().pop() || "",
      best: { day: best.day, min: min(best.sec) },
      books: books.slice(0, 8),
      opened: Object.keys(u.opened || {}).length,
      library: countBooks(id),
      explains: asked.get(id)?.all || 0,
      explains30: asked.get(id)?.month || 0,
      notes: notes.length,
      cost30: dayKeys.filter((k) => k >= monthAgo).reduce((t, k) => t + (days[k].userCost?.[id] || 0), 0),
    };
  };
  const rows = [...all].filter(([, a]) => a.sec >= 60).map(([id, a]) => person(id, a));
  // Those who read on two of the last 7 days first, each part by its minutes in 30 days.
  const recent = rows.filter((p) => p.lastDay >= monthAgo).sort((x, y) => (y.week >= 2) - (x.week >= 2) || y.min30 - x.min30);
  const earlier = rows.filter((p) => p.lastDay < monthAgo).sort((x, y) => y.minAll - x.minAll);
  const fresh = Object.entries(state.accounts)
    .filter(([id, a]) => id !== OWNER_ID && ACCOUNT_ID.test(id) && a.since > now - 30 * 86400000)
    .map(([id, a]) => ({ id, name: accountName(id), username: a.username || "", since: a.since, min: min(all.get(id)?.sec || 0), opened: Object.keys(state.users[id]?.opened || {}).length }))
    .sort((x, y) => y.min - x.min || y.since - x.since);
  const finished30 = Object.entries(state.users)
    .filter(([id]) => id !== OWNER_ID && ACCOUNT_ID.test(id))
    .reduce((n, [, u]) => n + Object.values(u.finished || {}).filter((t) => t > now - 30 * 86400000).length, 0);
  // Max is a row among the readers (bot №21, 2026-12-25), but the line about the week stays about the others.
  const weekReaders = rows.filter((p) => !p.owner && p.lastDay >= weekAgo);
  return {
    days: last30,
    recent,
    earlier: earlier.map(({ day30, books, ...p }) => ({ ...p, lastBook: books[0] || null })),
    fresh,
    week: { readers: weekReaders.length, min: weekReaders.reduce((t, p) => t + p.day30.slice(23).reduce((a, m) => a + m, 0), 0), regular: rows.filter((p) => !p.owner && p.week >= 5).map((p) => p.name) },
    finished30,
  };
}

async function collectStats() {
  const stats = state.stats || { since: null, days: {} };
  const today = statsDay();
  const weekAgo = statsDay(Date.now() - 7 * 86400000);
  const dayKeys = Object.keys(stats.days).sort().reverse();
  const sumUser = (id, from) => dayKeys.filter((k) => !from || k >= from).reduce((a, k) => a + (stats.days[k].users[id] || 0), 0);
  const sumAll = (from) => dayKeys.filter((k) => !from || k >= from).reduce((a, k) => a + stats.days[k].explains, 0);

  const monthAgo = statsDay(Date.now() - 30 * 86400000);
  const minutesOf = (id, from) => Math.round(dayKeys.filter((k) => !from || k >= from).reduce((a, k) => a + (stats.days[k].readSec?.[id] || 0), 0) / 60);
  const costOf = (id) => dayKeys.filter((k) => k >= monthAgo).reduce((a, k) => a + (stats.days[k].userCost?.[id] || 0), 0);
  const ids = [...new Set([...Object.keys(state.users), ...Object.keys(state.accounts)])].filter((id) => ACCOUNT_ID.test(id));
  const noteTimes = new Map();
  for (const r of store.items.noteTimes()) (noteTimes.get(r.acct) || noteTimes.set(r.acct, []).get(r.acct)).push(Number(r.at) || 0);
  const users = ids
    .map((id) => [id, state.users[id] || {}])
    .map(([id, u]) => {
      const lastSeen = Math.max(0, state.accounts[id]?.seen || 0, ...Object.values(u.opened || {}));
      const started = new Set(Object.keys(u.positions || {}).map((p) => p.replace(/#reflow$/, ""))).size;
      // Notes saved (Max, 2026-11-04: another sign the reader is really used), counted from their createdAt.
      const made = noteTimes.get(id) || [];
      const notesToday = made.filter((t) => t && statsDay(t) === today).length;
      const notesWeek = made.filter((t) => t && statsDay(t) >= weekAgo).length;
      return { id, notesToday, notesWeek, notesTotal: made.length, name: accountName(id), username: state.accounts[id]?.username || "", off: !!state.accounts[id]?.off, owner: id === OWNER_ID, cost30: costOf(id), readToday: minutesOf(id, today), readWeek: minutesOf(id, weekAgo), read30: minutesOf(id, monthAgo), books: countBooks(id), today: sumUser(id, today), week: sumUser(id, weekAgo), total: sumUser(id), started, lastSeen, dev: state.accounts[id]?.dev || "", lastBook: u.lastBook, lastOpened: u.opened?.[u.lastBook] || 0, activeWeek: lastSeen > Date.now() - 7 * 86400000 };
    })
    .sort((a, b) => b.lastSeen - a.lastSeen);

  const library = await scanLibrary(ownerLib());
  const books = library
    .map((b) => {
      const name = path.relative(BOOKS_DIR, b.path);
      const u = state.users[OWNER_ID] || {};
      const readers = u.positions?.[name] || u.positions?.[`${name}#reflow`] ? 1 : 0;
      return { name, title: b.title || name, authors: (b.authors || []).join(", "), size: b.size, readers };
    })
    .sort((a, b) => b.readers - a.readers || a.title.localeCompare(b.title, "uk"));

  const modelTotals = {};
  const days = dayKeys.map((day) => {
    const d = stats.days[day];
    const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let dayCost = 0;
    for (const [model, m] of Object.entries(d.models)) {
      for (const k of Object.keys(t)) t[k] += m[k] || 0;
      const c = cost(model, m);
      dayCost = dayCost == null || c == null ? null : dayCost + c;
      const mt = (modelTotals[model] ??= { model, requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
      mt.requests += m.requests;
      for (const k of Object.keys(t)) mt[k] += m[k] || 0;
    }
    return { day, explains: d.explains, family: d.explains - d.guests, guests: d.guests, ...t, cost: dayCost };
  });
  const models = Object.values(modelTotals)
    .map((m) => ({ ...m, cost: cost(m.model, m) }))
    .sort((a, b) => b.requests - a.requests);

  const gu = guestUsage();
  const ui = uiStats(stats.days, dayKeys, monthAgo);
  return {
    timeZone: STATS_TZ,
    since: stats.since,
    totals: { today: sumAll(today), week: sumAll(weekAgo), all: sumAll() },
    notes: { today: users.reduce((a, x) => a + x.notesToday, 0), week: users.reduce((a, x) => a + x.notesWeek, 0), all: users.reduce((a, x) => a + x.notesTotal, 0) },
    users,
    books,
    days,
    models,
    // Disk, memory and the database of the reader's machine, for the site's Performance block (storage.js).
    storage: storage.now(DATA_DIR, ["reader.db"]),
    guestsToday: Object.keys(gu.guests).length,
    guestExplainsToday: gu.total,
    guestTotalLimit: GUEST_TOTAL_LIMIT,
    accountCap: ACCOUNT_DAILY_CAP,
    wishes: wishStats(library),
    reading: readingByBook(stats.days, dayKeys, today, weekAgo, monthAgo),
    offline: offlineStats(stats.days, dayKeys, monthAgo),
    gone: goneStats(stats.days, dayKeys, monthAgo),
    ui,
    features: features(ui),
    uiNames: UI_NAMES,
    words: wordStats(stats.days, dayKeys, monthAgo),
    stops: bookStops(),
    firstDays: firstDays(stats.days, dayKeys),
    people: people(stats.days, dayKeys, noteTimes),
  };
}

// How many books an account has, without reading them (the admin page lists every account).
function countBooks(id) {
  try {
    return fs.readdirSync(id === OWNER_ID ? BOOKS_DIR : path.join(ACCOUNTS_DIR, id, "books")).filter((n) => BOOK_EXT.test(n)).length;
  } catch {
    return 0;
  }
}

// «Хочу прочитати» across the readers: one row per wanted title, who wants it and whether it is in the library yet.
// Titles match loosely, the same way the home screen decides «Уже є» (home.js).
const normTitle = (s) => String(s || "").toLowerCase().replace(/[«»"'’ʼ.,:;!?()—–-]/g, " ").replace(/\s+/g, " ").trim();
const sameTitle = (a, b) => {
  const x = normTitle(a);
  const y = normTitle(b);
  return x.length > 2 && y.length > 2 && (x === y || x.includes(y) || y.includes(x));
};

function wishStats(library) {
  const rows = [];
  for (const [id, u] of Object.entries(state.users)) {
    const name = accountName(id);
    for (const w of u.wish || []) {
      let row = rows.find((r) => sameTitle(r.title, w.title));
      if (!row) {
        const book = id === OWNER_ID && library.find((b) => sameTitle(b.title, w.title));
        rows.push((row = { title: w.title, author: w.author, who: [], addedAt: 0, inLibrary: !!book }));
      }
      if (!row.author && w.author) row.author = w.author;
      if (!row.who.includes(name)) row.who.push(name);
      row.addedAt = Math.max(row.addedAt, w.addedAt || 0);
    }
  }
  rows.sort((a, b) => b.who.length - a.who.length || a.inLibrary - b.inLibrary || b.addedAt - a.addedAt);
  const lists = Object.values(state.users).filter((u) => u.wish?.length).length;
  return { rows, total: Object.values(state.users).reduce((n, u) => n + (u.wish?.length || 0), 0), lists };
}

// The last 30 days' unloads for the admin page: per day and the newest rows.
function goneStats(days, dayKeys, monthAgo) {
  const rows = dayKeys.filter((k) => k >= monthAgo).flatMap((k) => days[k].gone || []);
  const dayAgo = Date.now() - 86400000;
  const last = rows.filter((r) => r.at > dayAgo);
  return {
    day: { n: last.length, bg: last.filter((r) => r.bg).length },
    byDay: dayKeys.filter((k) => k >= monthAgo && days[k].gone?.length).map((day) => ({ day, n: days[day].gone.length, bg: days[day].gone.filter((r) => r.bg).length })),
    rows: rows.sort((a, b) => b.at - a.at).slice(0, 60).map((r) => ({ ...r, name: r.acct ? accountName(r.acct) : "", username: r.acct ? state.accounts[r.acct]?.username || "" : "", title: r.acct && r.book ? bookInfo(r.acct, r.book).title || "" : "" })),
  };
}

module.exports = { init, statsDay, recordExplain, aiBudgetDenied, READ_GAP, deviceOf, recordReading, PAGE_STEP, countPages, paceOf, dayReading, recordUi, recordUiMax, recordWords, recordLooks, collectStats, goneStats };

// Web version of Chytai (AI Reader): the same renderer served to phones, with a small API that keeps the
// Claude key, each account's library and reading positions on the server.
//
// Accounts (Max, 2026-10-22): the reader signs in with the account of the web site (chytai.org.ua), one
// person per account, each with a private library nobody else sees. The login page sends the reader to
// WEB_URL/reader-login, which comes back to /auth with a one-time ticket that this server trades for the
// account (web/server.js). The site's owner (account "owner", Max) keeps the library that was here before
// accounts: DATA_DIR/books and the old state; everyone else gets DATA_DIR/accounts/<id>/.
//
// Env: ANTHROPIC_API_KEY, READER_SECRET (signs the login cookie), WEB_URL (default https://chytai.org.ua),
// DATA_DIR (default ./data; /data on Fly), PORT (default 8080).
// Guest (demo) mode: GUEST_MODE=off disables /demo; GUEST_EXPLAIN_LIMIT (per guest per day, default 15)
// and GUEST_EXPLAIN_TOTAL (all guests per day, default 300) cap what the demo can spend on Claude.
const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { explain } = require("../src/ai");
const JSZip = require("jszip");
const library = require("../src/library");
const { bookLanguage, epubSample } = require("./language");
const { checkUpload } = require("./content");
const { cost, features, UI_NAMES } = require("./admin");
const { createProtected } = require("./protected");
const paper = require("./paper");
const storage = require("./storage");
const { searchReader } = require("./search");
const { landingPage: renderLanding, PICTURES: LANDING_PICTURES } = require("./landing");

const ROOT = path.join(__dirname, "..");
loadDotEnv(path.join(ROOT, ".env"));

const PORT = Number(process.env.PORT) || 8080;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
const BOOKS_DIR = path.join(DATA_DIR, "books");
const REFLOW_DIR = path.join(DATA_DIR, "reflow");
const STATE_FILE = path.join(DATA_DIR, "state.json");
const SECRET = process.env.READER_SECRET || "";
const WEB_URL = (process.env.WEB_URL || "https://chytai.org.ua").replace(/\/$/, "");
const COOKIE = "reader_acct";
const OLD_COOKIE = "reader"; // the family password's cookie, cleared on the way
const COOKIE_DAYS = 365;
const OWNER_ID = "owner"; // web/store.js OWNER
const OWNER_LEGACY_NAME = process.env.READER_OWNER_NAME || "Макс"; // Max's name under the family password
const ACCOUNT_ID = /^(?:owner|[a-f0-9]{16})$/;
const ACCOUNTS_DIR = path.join(DATA_DIR, "accounts");
// A link to one book for one person (Max, 2026-10-22): it opens without an account, on the first device
// that opens it and no other, for SHARE_DAYS, until its owner switches it off; read only, a few
// explanations a day. A reader has at most SHARE_MAX links at a time.
const SHARE_COOKIE = "reader_share";
const FREE_COOKIE = "reader_free"; // the free-shelf book a guest reads without an account
const DEVICE_COOKIE = "reader_device";
const SHARE_DAYS = 30;
const SHARE_MAX = 5;
const SHARE_EXPLAIN_LIMIT = 20;
// Guests (the /demo) get their own cookie.
const GUEST_COOKIE = "reader_guest";
const GUEST_ENABLED = process.env.GUEST_MODE !== "off";
const GUEST_LIMIT = Number(process.env.GUEST_EXPLAIN_LIMIT) || 15;
const GUEST_TOTAL_LIMIT = Number(process.env.GUEST_EXPLAIN_TOTAL) || 300;
const GUEST_MAX_CHARS = 1500; // selection and each side of context, so one demo request stays small
const GUEST_MAX_TURNS = 8;
// The demo book: a library book chosen in settings (state.shared.demoBook), else the first EPUB/PDF in
// DATA_DIR/demo (on the Fly volume), else the one shipped in the repo under demo/.
const DEMO_DIRS = [path.join(DATA_DIR, "demo"), path.join(ROOT, "demo")];
const BOOK_EXT = /\.(epub|pdf)$/i;
// Free books (public domain, 2026-10-22), shipped in the repo under free/. Since 2026-10-24 they are
// «Вільна полиця», one copy every account sees (Max: «полиця яка видна в усіх акаунтах»); free/shelf.json
// gives each its title, authors and group. A book taken from the shelf (opened) shows with the reader's own
// books too. Reading needs an account (Max: «акаунт потрібен щоб читати»).
const FREE_DIR = path.join(ROOT, "free");
// Shelf books kept off the public repo, on the volume (DATA_DIR/free/<name>.epub); free/shelf.json still lists them.
// For books free here but still protected in the US, where GitHub is (Orwell, Max 2026-10-30).
const FREE_VOLUME_DIR = path.join(DATA_DIR, "free");
const FREE_CACHE = path.join(DATA_DIR, "free-cache.json");
const MAX_UPLOAD = "300mb"; // the owner's limit; readers have UPLOAD_MAX below
// Days in the usage stats (/admin) are counted in this time zone, and kept for this long.
const STATS_TZ = process.env.STATS_TZ || "Europe/Kyiv";
const STATS_KEEP_DAYS = 400;
// No limits for signed-in readers (Max, 2026-10-22: «якщо будуть аб'юзери, ну тоді виключу»), only a
// fuse a person reading never reaches, against a script; the owner has none.
const ACCOUNT_DAILY_CAP = Number(process.env.ACCOUNT_EXPLAIN_CAP) || 300;

if (!SECRET) {
  console.error("READER_SECRET must be set (see .env.example)");
  process.exit(1);
}
for (const dir of [BOOKS_DIR, REFLOW_DIR]) fs.mkdirSync(dir, { recursive: true });

function loadDotEnv(file) {
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch {
    /* no .env, that's fine */
  }
}

// ---------- State: shared model settings, per-person look and positions ----------

// Explanations on Opus, «Переклад» (translation only) on the cheaper model (Max, 2026-10-26).
const SHARED_DEFAULTS = { model: "claude-opus-5-5", translateModel: "claude-sonnet-5-5", language: "українська" };
const USER_DEFAULTS = { pageTaps: false, deskScroll: false, font: "literata", margins: "normal", spacing: "normal", column: "normal", pdfMode: "reflow", fontSizes: {}, theme: "auto", explainStyle: "default", customStyle: "", gloss: "on", mentions: "on", glossKnown: [], libraries: [], shops: [], home: null, tour: null, folders: null, nowOff: {}, lastBook: null, positions: {} };
const SHARED_KEYS = new Set(Object.keys(SHARED_DEFAULTS));
const USER_KEYS = new Set(Object.keys(USER_DEFAULTS));

// state.users and state.libs are keyed by account id; state.accounts[id] = { name, username, since, seen, off }.
// state.shared holds the model settings and, being the owner's from before accounts, his library's
// bookMeta and added; other libraries keep theirs in state.libs[id].
// Since 2026-11-05 all of it lives in DATA_DIR/reader.db (server/db.js): the small part in memory, written row by
// row when it changes; notes, kept explanations and paper-book questions only in the database. The first start
// with it reads state.json once and moves everything over (at the end of this file, before listen).
const store = require("./db").open(DATA_DIR);
let state = { shared: {}, users: {}, guestUsage: {} };
if (store.migrated()) {
  state = { shared: {}, users: {}, guestUsage: {}, ...store.loadState() };
} else {
  try {
    state = { shared: {}, users: {}, guestUsage: {}, ...JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) };
  } catch {
    /* first start */
  }
}
state.accounts ??= {};
state.libs ??= {};
state.opds ??= {}; // token -> { acct, created, used, downloads }: the address of an account's OPDS catalog (server/opds.js)
state.shares ??= {}; // token -> { acct, book, for, created, expires, device, off, opened, usage: { day, n }, reader: { positions, … } }

// 2026-10-22: from names under one family password to accounts. The names were tests (Max), except his
// own, which becomes the owner's account; the rest stay in state.legacyUsers, unused.
if (!state.accountsSince) {
  const legacy = state.users || {};
  state.legacyUsers = legacy;
  state.users = legacy[OWNER_LEGACY_NAME] ? { [OWNER_ID]: legacy[OWNER_LEGACY_NAME] } : {};
  for (const a of Object.values(state.shared.added || {})) if (a.by === OWNER_LEGACY_NAME) a.by = OWNER_ID;
  for (const d of Object.values(state.stats?.days || {})) {
    if (d.users?.[OWNER_LEGACY_NAME]) (d.users[OWNER_ID] = (d.users[OWNER_ID] || 0) + d.users[OWNER_LEGACY_NAME]), delete d.users[OWNER_LEGACY_NAME];
  }
  state.accountsSince = new Date().toISOString();
}

// 2026-10-16: the theme now follows the phone's light/dark setting by default. Everyone who had
// picked light or dark (the only ways to get dark before) moves to it once; sepia stays.
if (!state.themeAuto) {
  for (const u of Object.values(state.users)) if (u.theme === "light" || u.theme === "dark") u.theme = "auto";
  state.themeAuto = true;
}

// Writes what changed since the last save (server/db.js persist), a moment after the last change.
let saveTimer = null;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushState, 200);
}
function flushState() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!store.migrated()) return; // before the move from state.json nothing is written (migrateState writes it all)
  store.persist(state);
}
// A deploy stops the machine: what changed in the last moment is written first.
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    try {
      flushState();
    } catch (err) {
      console.error("save on exit:", err.message);
    }
    process.exit(0);
  });
}

// Notes, kept explanations and paper-book questions (kind "notes" | "chats" | "paperChats") of whoever asks, per
// book: an account's in the database, a guest's (and a shared link's) in memory with the guest, as before.
function bookItems(req, kind, book) {
  if (req.guest) return guestState(req.guest)[kind]?.[book] || [];
  return store.items.list(req.acct, kind, book);
}
function saveBookItems(req, kind, book, list) {
  if (req.guest) {
    const u = guestState(req.guest);
    u[kind] ??= {};
    if (list.length) u[kind][book] = list;
    else delete u[kind][book];
    if (req.share) saveState();
    return;
  }
  store.items.save(req.acct, kind, book, list);
}
// One note or talk added or replaced by its id; at most `max` in the book, the oldest go.
function putBookItem(req, kind, book, item, max = 0) {
  if (!req.guest) return store.items.put(req.acct, kind, book, item, max);
  const list = [...bookItems(req, kind, book)];
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) list[i] = item;
  else list.push(item);
  if (max && list.length > max) list.splice(0, list.length - max);
  saveBookItems(req, kind, book, list);
}
function allBookItems(req, kind) {
  if (req.guest) return guestState(req.guest)[kind] || {};
  return store.items.books(req.acct, kind);
}

function userState(name) {
  state.users[name] ??= {};
  return state.users[name];
}

// Feature flags from the site (web/flags.js, POST /api/reader-flags) for each account: what new things its page
// shows (Max first, then everyone, switched on /admin/jobs without a deploy). A minute old at most; one entry per
// account, so bounded by the accounts.
const flagsKept = new Map(); // acct -> { list, at }
// «Словничок» to the free shelf's classics (server/glossary.js; flag `glossary`).
const glossary = new (require("./glossary").Glossary)({ dir: path.join(DATA_DIR, "glossary") });
// «Словничок 2» (Max 2026-11-17, for everyone): Opus's list with levels and every form; a book that has it shows it.
const glossaryV2 = new (require("./glossary").Glossary)({ dir: path.join(DATA_DIR, "glossary-v2"), v2: true });
// Names of people and places a free-shelf book has (buildNames): only the one-word card reads them, never underlined.
const glossaryNames = new (require("./glossary").Glossary)({ dir: path.join(DATA_DIR, "glossary-names"), names: true });
// A reader's own EPUB keeps its names next to its «Словничок» (accounts/<id>/glossary/names/), gone with the book.
const namesLibs = new Map();
const namesOf = (lib) => namesLibs.get(lib.id) || namesLibs.set(lib.id, new (require("./glossary").Glossary)({ dir: path.join(lib.glossary, "names"), names: true })).get(lib.id);
// Names are made when someone first opens a book (Max 2026-11-17: «будувати коли відкривають її вперше. Не важливо я
// чи хтось інший»): a free-shelf book once for everyone, a reader's own EPUB for that library. Opus over the whole
// book, ~$0.5–1 a novel; NAMES_DAY books a day for all, NAMES_ACCOUNT a reader, NAMES_AT_ONCE at the same time. The
// first reader doesn't see them yet (2–3 min); the next opening does. A book that failed isn't tried again until
// a restart. Hitting the day's cap tells Max once (Telegram). Only a signed-in reader's opening starts it (2026-12-11):
// guests get no word card and no index, and robots following the site's /free/ links each came as a new guest
// (8 classics, $4.1, in half an hour).
const NAMES_DAY = 10;
const NAMES_ACCOUNT = 2;
const NAMES_AT_ONCE = 2;
function namesOnOpen(req, name, file) {
  if (!process.env.ANTHROPIC_API_KEY || !req.acct || !/\.epub$/i.test(name) || file.startsWith(prot.dir + path.sep)) return;
  const own = !isFree(name) && req.lib && fs.existsSync(bookFile(req.lib, name));
  const same = own && glossOf(req.lib).get(name)?.same;
  const g = own && !same ? namesOf(req.lib) : glossaryNames;
  const book = same || name;
  if (g.get(book) || g.running.has(book)) return;
  const busy = [glossaryNames, ...namesLibs.values()].reduce((n, x) => n + [...x.running.values()].filter((r) => !r.done).length, 0);
  if (busy >= NAMES_AT_ONCE) return;
  const day = statsDay();
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const n = (d.names ??= { n: 0, accts: {} });
  const who = req.acct || "guest";
  if (n.n >= NAMES_DAY || (own && (n.accts[who] || 0) >= NAMES_ACCOUNT)) {
    if (n.n >= NAMES_DAY && !n.told) (n.told = true), saveState(), telegram(`Імена у словничку: сьогодні вже ${NAMES_DAY} книжок, решта завтра.`);
    return;
  }
  n.n++;
  n.accts[who] = (n.accts[who] || 0) + 1;
  saveState();
  console.log(`names: ${own && !same ? req.lib.id : "shelf"} ${book}`);
  g.start(book, own && !same ? file : path.join(freeDir(book), book));
}
// A reader's own uploads: a list per library, in its folder (gone with the book or the account).
const glossLibs = new Map();
const glossOf = (lib) => glossLibs.get(lib.id) || glossLibs.set(lib.id, new (require("./glossary").Glossary)({ dir: lib.glossary, maxCalls: GLOSS_UPLOAD_CALLS })).get(lib.id);
const GLOSS_UPLOAD_CALLS = 60; // ~$1 at most a book («Лис Микита» took 46)
const GLOSS_UPLOAD_DAY = 10; // books a day, all readers together
const GLOSS_UPLOAD_ACCOUNT = 3; // books a day, one reader
// An upload by a school classic's author gets its «Словничок» by itself (Max, 2026-11-16, a school's abridged PDF).
// The same work the free shelf has (title and author) takes that book's list at no cost: the list is by words, so an
// abridged text finds its words in it. Else one is made, within the caps above. `force`: a thread's request
// (/agent/glossary), past the author check and the caps.
async function glossUpload(lib, name, { force = false } = {}) {
  const g = glossOf(lib);
  if (!/\.epub$/i.test(name) || g.get(name) || !fs.existsSync(bookFile(lib, name))) return { skipped: "no epub or made" };
  const b = (await scanLibrary(lib)).find((x) => path.basename(x.path) === name);
  if (!b) return { skipped: "not in library" };
  const { classic, key } = require("./glossary");
  if (!force && !classic(b.authors)) return { skipped: "not a classic" };
  const words = (s) => key(s).replace(/[^\p{L}]+/gu, " ").trim();
  const t = words(b.title);
  const surnames = (b.authors || []).map((a) => words(a).split(" ")).flat().filter((w) => w.length > 2);
  const same = freeShelf.find((f) => {
    const ft = words(f.title);
    return ft && t && (t === ft || t.startsWith(`${ft} `) || ft.startsWith(`${t} `)) && glossary.get(f.name) && (f.authors || []).some((a) => words(a).split(" ").some((w) => surnames.includes(w)));
  });
  if (same) {
    g.link(name, same.name);
    console.log(`glossary upload: ${lib.id} ${name} = ${same.name}`);
    return { same: same.name };
  }
  const day = statsDay();
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const n = (d.glossUp ??= { n: 0, accts: {} });
  if (!force && (n.n >= GLOSS_UPLOAD_DAY || (n.accts[lib.id] || 0) >= GLOSS_UPLOAD_ACCOUNT)) return { skipped: "cap" };
  n.n++;
  n.accts[lib.id] = (n.accts[lib.id] || 0) + 1;
  saveState();
  console.log(`glossary upload: ${lib.id} ${name} (${b.title} / ${(b.authors || []).join(", ")})`);
  return { started: g.start(name, bookFile(lib, name)) };
}
// «Словничок» for every book (Max 2026-11-18): a book with no list gets one by parts once the reader presses
// «Підготувати словничок» in its menu (`POST /api/glossary/start`; not by itself, Max), then as it is read
// (server/glossary.js `ahead`). A reader's own EPUB keeps it in accounts/<id>/glossary/v2/, a free-shelf book in
// DATA_DIR/glossary-v2/ once for everyone. Not for publishers' books, nor for a book that has a list already (the
// classics' first list, a full «Словничок 2»). Opus (~$0.25 a part of 15,000 characters) for a reader's first
// LAZY_OPUS_BOOKS own books (`state.glossOpus[acct]`), Sonnet after; Max always Opus («мені Opus залиш»); a free-shelf
// book always Opus (one list for all, not counted). LAZY_DAY_USD a day for all together, LAZY_ACCOUNT_USD a reader
// (Max has none); Telegram once when the day's is spent.
const LAZY_DAY_USD = 20;
const LAZY_ACCOUNT_USD = 5;
const LAZY_OPUS_BOOKS = 3;
const lazyLibs = new Map();
const lazyOf = (lib) => lazyLibs.get(lib.id) || lazyLibs.set(lib.id, new (require("./glossary").Glossary)({ dir: path.join(lib.glossary, "v2"), v2: true })).get(lib.id);
// Which list a book has or will get: { g, book, file, classic } or null.
function lazyTarget(lib, name) {
  if (!name || !/\.epub$/i.test(name) || protectedNames().includes(name)) return null;
  if (isFree(name)) {
    if (glossary.get(name)) return null; // a classic with its first list
    const f = freeShelf.find((x) => x.name === name);
    return { g: glossaryV2, book: name, file: path.join(freeDir(name), name), classic: require("./glossary").classic(f?.authors) };
  }
  if (!lib || !fs.existsSync(bookFile(lib, name)) || glossOf(lib).get(name)) return null;
  return { g: lazyOf(lib), book: name, file: bookFile(lib, name), classic: false };
}
// `start`: the reader pressed the button; else only a list already started goes on.
function glossLazy(lib, who, name, pct, { owner = false, start = false } = {}) {
  if (!process.env.ANTHROPIC_API_KEY) return Promise.resolve({ off: true });
  const t = lazyTarget(lib, name);
  if (!t) return Promise.resolve({ none: true });
  const G = require("./glossary");
  let model = t.g.get(t.book)?.model || t.g.running.get(t.book)?.model;
  if (!model) {
    if (!start) return Promise.resolve({ none: true });
    const count = !owner && !isFree(name);
    const used = (count && state.glossOpus?.[who]) || [];
    model = !count || used.includes(name) || used.length < LAZY_OPUS_BOOKS ? G.MODEL_V2 : G.MODEL;
    if (count && model === G.MODEL_V2 && !used.includes(name)) ((state.glossOpus ??= {})[who] = [...used, name]), saveState();
  }
  const day = statsDay();
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const z = (d.glossLazy ??= { cost: 0, accts: {} });
  const allow = () => {
    if (z.cost >= LAZY_DAY_USD) {
      if (!z.told) (z.told = true), saveState(), telegram(`Словничок: сьогодні вже $${LAZY_DAY_USD} на нові книжки, решта завтра.`);
      return false;
    }
    return owner || (z.accts[who] || 0) < LAZY_ACCOUNT_USD;
  };
  const spend = (c) => {
    z.cost = Math.round((z.cost + c) * 10000) / 10000;
    z.accts[who] = Math.round(((z.accts[who] || 0) + c) * 10000) / 10000;
    saveState();
  };
  return t.g.ahead(t.book, t.file, pct, { classic: t.classic, spend, allow, model }).then((r) => {
    if (r.started) console.log(`glossary lazy: ${lib && !isFree(name) ? lib.id : "shelf"} ${name} parts ${r.started.join(",")} (${model})`);
    return r;
  });
}
function readerFlags(acct) {
  const kept = flagsKept.get(acct);
  const key = state.accounts[acct]?.key;
  if (!key || (kept && Date.now() - kept.at < 60000)) return Promise.resolve(kept?.list || []);
  if (kept) kept.at = Date.now(); // one question at a time
  const asked = fetch(`${WEB_URL}/api/reader-flags`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: acct, key }), signal: AbortSignal.timeout(5000) })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((j) => {
      const list = Array.isArray(j?.flags) ? j.flags.map(String) : kept?.list || [];
      flagsKept.set(acct, { list, at: Date.now() });
      return list;
    });
  // The first time the page waits a moment for the answer; later the copy kept here answers at once.
  return kept ? Promise.resolve(kept.list) : Promise.race([asked, new Promise((r) => setTimeout(() => r([]), 1500))]);
}

function settingsFor(req) {
  // Notes and kept explanations come by their own calls; they would make every settings answer heavy.
  const { notes, chats, paperChats, posAt, ...u } = req.guest ? guestState(req.guest) : userState(req.acct);
  const demo = req.guest ? guestBooks(req) : null;
  return {
    ...SHARED_DEFAULTS,
    ...state.shared,
    ...USER_DEFAULTS,
    ...u,
    positions: u.positions || {},
    user: req.user,
    username: (!req.guest && state.accounts[req.acct]?.username) || "",
    // Whose device copies these are (web-bridge.js `me`): another account signed in here drops the last one's.
    me: req.guest ? "" : crypto.createHash("sha1").update(`me:${req.acct}`).digest("hex").slice(0, 10),
    owner: !!req.owner,
    flags: (!req.guest && flagsKept.get(req.acct)?.list) || [],
    hasApiKey: !!process.env.ANTHROPIC_API_KEY,
    apiKeyFromEnv: true,
    web: true,
    // The site's address: its links sign in there (web-bridge.js «Links to the site»).
    site: WEB_URL,
    guest: !!req.guest,
    demoBook: state.shared.demoBook || "",
    demoDefault: demoBooks(true)[0]?.name || "",
    ...(req.guest
      ? { lastBook: (demo.some((d) => d.name === u.lastBook) ? u.lastBook : demo[0]?.name) || null, guestLimit: req.share ? { used: shareUsage(req.share).n, limit: SHARE_EXPLAIN_LIMIT } : { used: guestUsage().guests[req.guest] || 0, limit: GUEST_LIMIT } }
      : {}),
    ...(req.share ? { share: { from: accountName(req.share.acct), until: req.share.expires } } : {}),
    // Printing those gives the current chapter, not the whole book (renderer.js, «Print»).
    freeBooks: freeShelf.map((f) => f.name),
    glossaries: [...new Set([...glossary.books(), ...glossaryV2.books(), ...glossaryNames.books(), ...(!req.guest && req.lib ? glossOf(req.lib).books() : [])])],
    noFileBooks: freeShelf.filter((f) => !fileAllowed(f.name)).map((f) => f.name),
    // Publishers' books: no print, no copy beyond a quote (server/protected.js).
    protectedBooks: protectedNames(),
    ...(req.free ? { free: { signIn: `/login?go=1&next=${encodeURIComponent(`/free/${encodeURIComponent(req.free)}`)}`, download: fileAllowed(req.free) ? `/free-file/${encodeURIComponent(req.free)}` : "" } } : {}),
  };
}

// ---------- Guests: a demo session that lives in memory and sees only the demo book ----------

const guests = new Map(); // guest id -> { positions, lastBook, ...settings }
const GUEST_MAX = 5000;

function guestState(id) {
  // Someone reading by a link keeps their place on the server, with the link.
  if (id.startsWith("share:")) return (state.shares[id.slice(6)].reader ??= { positions: {} });
  let g = guests.get(id);
  if (!g) {
    if (guests.size >= GUEST_MAX) guests.delete(guests.keys().next().value); // oldest first
    g = { positions: {} };
    guests.set(id, g);
  } else {
    guests.delete(id); // re-insert so the map stays ordered by last use
    guests.set(id, g);
  }
  return g;
}

// Daily counters survive restarts (state.json) so a redeploy doesn't reset the demo budget.
function guestUsage() {
  const day = new Date().toISOString().slice(0, 10);
  if (state.guestUsage?.day !== day) state.guestUsage = { day, total: 0, guests: {}, ips: {} };
  return state.guestUsage;
}

function guestExplainAllowed(req) {
  const usage = guestUsage();
  const ip = req.ip || "";
  if (usage.total >= GUEST_TOTAL_LIMIT) return "Демо на сьогодні вичерпало свій ліміт пояснень. Спробуйте завтра або увійдіть зі своїм паролем.";
  if ((usage.guests[req.guest] || 0) >= GUEST_LIMIT || (usage.ips[ip] || 0) >= GUEST_LIMIT * 3) {
    return `Без входу доступно до ${GUEST_LIMIT} пояснень на день, і вони вже використані. Увійдіть, щоб читати без обмежень.`;
  }
  usage.total++;
  usage.guests[req.guest] = (usage.guests[req.guest] || 0) + 1;
  usage.ips[ip] = (usage.ips[ip] || 0) + 1;
  saveState();
  return null;
}

// Keeps a guest request small: trimmed context and a bounded conversation.
function trimGuestRequest(request) {
  const cut = (t, fromEnd) => {
    const str = String(t || "");
    if (str.length <= GUEST_MAX_CHARS) return str;
    return fromEnd ? str.slice(-GUEST_MAX_CHARS) : str.slice(0, GUEST_MAX_CHARS);
  };
  if (request.context) {
    const c = request.context;
    request.context = { ...c, before: cut(c.before, true), selection: cut(c.selection), after: cut(c.after), page: c.page && cut(c.page), question: c.question && cut(c.question) };
  }
  if (Array.isArray(request.messages) && request.messages.length > GUEST_MAX_TURNS) {
    request.messages = [request.messages[0], ...request.messages.slice(-(GUEST_MAX_TURNS - 1))];
  }
  return request;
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
require("./aimeter").install((r) => {
  const day = statsDay();
  const stats = (state.stats ??= { since: day, days: {} });
  const d = (stats.days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const m = (((d.ai ??= {})[r.feature] ??= {})[r.model] ??= { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0, cost: 0 });
  for (const k of Object.keys(m)) m[k] += r[k] || 0;
  saveState();
});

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
      alertOwner("Chytai: денний бюджет на Claude вичерпано", `За ${day} пояснення в Читалці коштували $${(d.cost || 0).toFixed(2)} (стеля $${DAILY_COST_CAP}). До кінця дня читачі пояснень не отримують, ти отримуєш. Хто скільки витратив: https://${READER_DOMAIN || "app.chytai.org.ua"}/admin (Адмінка в Читалці). Стелю міняє DAILY_COST_CAP у секретах Fly (app chytai).`);
    }
    return "Пояснення на сьогодні тимчасово недоступні. Завтра все запрацює знову.";
  }
  if (!req.guest && (d.userCost?.[req.acct] || 0) >= ACCOUNT_COST_CAP) return "На сьогодні запитів забагато. Завтра все запрацює знову; якщо це помилка, напишіть Максові.";
  return null;
}
// An error a reader ran into goes to the site, which keeps it for /admin and the morning report (web/errors.js,
// risk review 2026-11-05). The same message at most once in 10 minutes from here; a crash waits for it to leave.
const errorSent = new Map();
function reportError(err, url = "") {
  const key = state.accounts?.[OWNER_ID]?.key;
  const msg = String(err?.message || err || "без опису").slice(0, 500);
  const sig = msg.replace(/\d+/g, "N").slice(0, 120);
  if (!key || Date.now() - (errorSent.get(sig) || 0) < 10 * 60000) return Promise.resolve();
  errorSent.set(sig, Date.now());
  const stack = String(err?.stack || "").split("\n").slice(1, 6).map((l) => l.trim()).join("\n");
  return fetch(`${WEB_URL}/api/reader-alert`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: OWNER_ID, key, error: msg, stack, url }), signal: AbortSignal.timeout(5000) }).catch((e) => console.error(`error report: ${e.message}`));
}
{
  let dying = false;
  const die = (err) => {
    console.error(err);
    if (dying) process.exit(1);
    dying = true;
    Promise.race([reportError(err instanceof Error ? err : new Error(String(err)), "процес упав"), new Promise((r) => setTimeout(r, 3000))]).finally(() => process.exit(1));
  };
  process.on("uncaughtException", die);
  process.on("unhandledRejection", die);
}
// Script errors from readers' browsers (web-bridge.js; Max, 2026-11-09). Extension noise and the network's own
// failures are dropped; the rest goes the way of server errors (reportError: the site's list),
// marked «[браузер]». At most 20 from one address and 200 in all an hour, so a broken page can't flood anything.
const CLIENT_NOISE = /^Script error\.?|chrome-extension:|moz-extension:|safari-(web-)?extension:|chrome\.storage|__gCrWeb|webkit\.messageHandlers|ResizeObserver loop|AbortError|The operation was aborted|Failed to fetch|Load failed|NetworkError|network error|Network request failed|cancelled|Non-Error promise rejection captured|^(?:Error: )?login$/i; // «login» = a 401 sent the page to sign in, on purpose
let clientErrors = { hour: 0, all: 0, by: new Map() };
function clientError(req, res) {
  res.status(204).end();
  const b = req.body || {};
  const msg = String(b.message || "").slice(0, 300);
  if (!msg || CLIENT_NOISE.test(msg) || CLIENT_NOISE.test(String(b.stack || ""))) return;
  const hour = Math.floor(Date.now() / 3600000);
  if (clientErrors.hour !== hour) clientErrors = { hour, all: 0, by: new Map() };
  const n = (clientErrors.by.get(req.ip) || 0) + 1;
  clientErrors.by.set(req.ip, n);
  if (n > 20 || ++clientErrors.all > 200) return;
  const err = new Error(`[браузер] ${msg}`);
  err.stack = `${err.message}\n${String(b.stack || "").split("\n").filter((l) => !l.includes(msg)).slice(0, 5).join("\n")}`;
  console.error(`client error: ${msg}`);
  reportError(err, `${String(b.page || "").slice(0, 100)} · ${b.phone ? "телефон" : "комп'ютер"} · ${String(req.get("user-agent") || "").replace(/\s*\(.*?\)\s*/g, " ").slice(0, 80)}`);
}
function alertOwner(subject, text) {
  const key = state.accounts[OWNER_ID]?.key;
  console.log(`alert: ${subject}`);
  if (!key) return;
  fetch(`${WEB_URL}/api/reader-alert`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: OWNER_ID, key, subject, text }), signal: AbortSignal.timeout(10000) }).catch((e) => console.error(`alert: ${e.message}`));
}
// The text sent to Claude, cut to what the reader's page ever sends (2 000 characters before a selection, 1 000
// after, a screen of text): a hand-made request could carry megabytes, and Opus is paid per word.
const ACCOUNT_FIELD_MAX = 12000;
const ACCOUNT_MESSAGE_MAX = 20000;
const ACCOUNT_TURNS_MAX = 40;
function trimAccountRequest(request) {
  const cut = (v, max) => (typeof v === "string" && v.length > max ? v.slice(0, max) : v);
  if (request.context && typeof request.context === "object") {
    const c = { ...request.context };
    for (const k of Object.keys(c)) if (k !== "image") c[k] = cut(c[k], ACCOUNT_FIELD_MAX);
    request.context = c;
  }
  if (Array.isArray(request.messages)) {
    let m = request.messages;
    if (m.length > ACCOUNT_TURNS_MAX) m = [m[0], ...m.slice(-(ACCOUNT_TURNS_MAX - 1))];
    request.messages = m.map((x) => {
      if (!x || typeof x !== "object") return x;
      if (typeof x.content === "string") return { ...x, content: cut(x.content, ACCOUNT_MESSAGE_MAX) };
      if (Array.isArray(x.content)) return { ...x, content: x.content.map((b) => (b && b.type === "text" ? { ...b, text: cut(b.text, ACCOUNT_MESSAGE_MAX) } : b)) };
      return x;
    });
  }
  return request;
}

// Reading time (Max, 2026-11-04: «трекати кількість хвилин, які люди проводять в читалці»; before that, since
// 2026-10-29, the gaps between page turns). The reader page counts the seconds a book is on screen, the tab is
// visible and the reader did something in the last few minutes (reading-time.js), and sends them about once a
// minute: POST /api/reading { books: { name: seconds } }. Kept per day: readSec[account] in total and
// readBooks[account][book]. Accounts only, as for explanations; guests and shared links are not counted.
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
function recordReading(acct, books, at, dev = "desktop-browser", off = null) {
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

  const library = await scanLibrary(OWNER_LIB);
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

// What a guest may open: the book of their link, or the demo.
function guestBooks(req) {
  if (req.share) return [{ dir: libOf(req.share.acct).dir, name: req.share.book }];
  if (req.free) return [{ dir: freeDir(req.free), name: req.free }];
  return demoBooks();
}

let freeShelf = [];
try {
  freeShelf = JSON.parse(fs.readFileSync(path.join(FREE_DIR, "shelf.json"), "utf8"));
} catch {
  /* no manifest: the files' own titles, one group */
}
// A book whose author's rights run out later waits for its day: { "from": "2027-01-01" } (Остап Вишня, †1956).
const notYet = (name) => {
  const from = freeShelf.find((f) => f.name === name)?.from;
  return !!from && statsDay() < from;
};
// [{ dir, name }] of the free books, the repo's first.
function freeBooks() {
  const seen = new Set();
  return [FREE_DIR, FREE_VOLUME_DIR].flatMap((dir) => {
    try {
      return fs.readdirSync(dir).filter((n) => !n.startsWith(".") && BOOK_EXT.test(n) && !notYet(n) && !seen.has(n) && seen.add(n)).sort().map((name) => ({ dir, name }));
    } catch {
      return [];
    }
  });
}
const isFree = (name) => !!name && freeBooks().some((f) => f.name === name);
const freeDir = (name) => freeBooks().find((f) => f.name === name)?.dir || FREE_DIR;
// Publishers' books: on the volume, read chapter by chapter, the beginning only outside the app (server/protected.js).
const prot = createProtected({ dir: path.join(DATA_DIR, "protected"), day: () => statsDay() });
const inApp = (req) => /ChytaiApp/.test(req.get("user-agent") || "");
// A free book's cover when its file has none: free/covers/<book name without .epub>.<jpg|png|webp>.
function freeCover(name) {
  const dir = path.join(FREE_DIR, "covers");
  const base = name.replace(/\.[^.]+$/, "");
  const file = fs.existsSync(dir) && fs.readdirSync(dir).find((f) => f.replace(/\.[^.]+$/, "") === base);
  return file ? path.join(dir, file) : null;
}
// The file a signed-in reader opens by this name: their own copy first, else the shelf's.
function readerFile(lib, name) {
  if (!name) return null;
  const own = bookFile(lib, name);
  if (fs.existsSync(own)) return own;
  if (isFree(name)) return path.join(freeDir(name), name);
  return prot.has(name) ? path.join(prot.dir, name) : own;
}

function protectedNames() {
  try {
    return fs.readdirSync(prot.dir).filter((n) => /\.epub$/i.test(n));
  } catch {
    return [];
  }
}

// [{ dir, name }] of the books a guest may open. builtInOnly skips the library choice.
function demoBooks(builtInOnly) {
  const chosen = state.shared.demoBook;
  if (!builtInOnly && chosen && fs.existsSync(path.join(BOOKS_DIR, chosen))) return [{ dir: BOOKS_DIR, name: chosen }];
  for (const dir of DEMO_DIRS) {
    try {
      const names = fs.readdirSync(dir).filter((n) => !n.startsWith(".") && BOOK_EXT.test(n)).sort();
      if (names.length) return names.map((name) => ({ dir, name }));
    } catch {
      /* no such folder */
    }
  }
  return [];
}

// ---------- Auth: the web site's account, its id in a signed cookie ----------

const sign = (value) => crypto.createHmac("sha256", SECRET).update(value).digest("base64url");

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// The signed-in account's id, or null. Max's cookie from the family password still counts as his account,
// so his phone and the app stay signed in through the change.
//
// Sessions (security review 2026-11-04, Max OK): the cookie is `<account>.<session>.<signature>`, and the session
// must still be in state.sessions (kept by a hash of its id). So «Вийти» ends it for real, and the site's «Вийти на
// всіх пристроях» (or a deleted account) ends all of an account's sessions through /api/site-signout. A cookie
// from before (`<account>.<signature>`, no session) still works once and is swapped for a session cookie on the
// way (req.upgradeSession), unless the account was signed out everywhere since (accounts[id].legacyOff).
const sessionHash = (sid) => crypto.createHash("sha256").update(`reader-session:${sid}`).digest("hex");
const safeEqual = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
function currentAccount(req) {
  const cookies = parseCookies(req);
  const raw = cookies[COOKIE];
  const parts = raw ? raw.split(".") : [];
  if (parts.length < 2) {
    if (!(cookies[OLD_COOKIE] && cookies[OLD_COOKIE] === `${OWNER_LEGACY_NAME}.${sign(OWNER_LEGACY_NAME)}`) || state.accounts[OWNER_ID]?.legacyOff) return null;
    req.upgradeSession = OWNER_ID;
    return OWNER_ID;
  }
  const id = parts[0];
  if (!ACCOUNT_ID.test(id)) return null;
  if (parts.length === 3) {
    const sid = parts[1];
    if (!/^[a-f0-9]{32}$/.test(sid) || !safeEqual(parts[2], sign(`sess:${id}:${sid}`))) return null;
    const sess = state.sessions?.[sessionHash(sid)];
    if (!sess || sess.acct !== id) return null;
    // When it was last used, to forget the ones nobody used for a year; written to disk with the next save.
    if (Date.now() - (sess.seen || 0) > 86400000) sess.seen = Date.now();
    return id;
  }
  if (parts.length !== 2 || !safeEqual(parts[1], sign(`acct:${id}`)) || state.accounts[id]?.legacyOff) return null;
  req.upgradeSession = id;
  return id;
}
function newSession(id) {
  const sid = crypto.randomBytes(16).toString("hex");
  state.sessions ??= {};
  const now = Date.now();
  for (const [h, x] of Object.entries(state.sessions)) if (now - (x.seen || x.at || 0) > COOKIE_DAYS * 86400000) delete state.sessions[h];
  state.sessions[sessionHash(sid)] = { acct: id, at: now, seen: now };
  saveState();
  return `${id}.${sid}.${sign(`sess:${id}:${sid}`)}`;
}
function endSession(req) {
  const parts = String(parseCookies(req)[COOKIE] || "").split(".");
  if (parts.length === 3 && state.sessions?.[sessionHash(parts[1])]) delete state.sessions[sessionHash(parts[1])], saveState();
}
function endAllSessions(id) {
  for (const [h, x] of Object.entries(state.sessions || {})) if (x.acct === id) delete state.sessions[h];
  (state.accounts[id] ??= {}).legacyOff = Date.now();
  saveState();
}

const accountName = (id) => state.accounts[id]?.name || (id === OWNER_ID ? OWNER_LEGACY_NAME : "Читач");

function cookieHeader(req, cookie, value, days) {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  return `${cookie}=${encodeURIComponent(value)}; Path=/; Max-Age=${days * 86400}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

function setLoginCookie(req, res, id) {
  // Signing in ends any guest session on this device, and the family password's old cookie.
  res.setHeader("Set-Cookie", [cookieHeader(req, COOKIE, newSession(id), COOKIE_DAYS), cookieHeader(req, GUEST_COOKIE, "", 0), cookieHeader(req, OLD_COOKIE, "", 0)]);
}

// Trades the site's one-time ticket for the account: { id, name, username }.
async function redeemTicket(ticket) {
  const res = await fetch(`${WEB_URL}/api/reader-ticket`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket }), signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`reader-ticket ${res.status}`);
  const who = await res.json();
  return ACCOUNT_ID.test(String(who?.id)) ? who : null;
}

function currentGuest(req) {
  if (!GUEST_ENABLED) return null;
  const raw = parseCookies(req)[GUEST_COOKIE];
  const i = raw ? raw.lastIndexOf(".") : -1;
  if (i < 0) return null;
  const id = raw.slice(0, i);
  const sig = raw.slice(i + 1);
  const expected = sign(`guest:${id}`);
  if (!/^[a-f0-9]{24}$/.test(id) || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  return id;
}

function startGuest(req, res) {
  const id = crypto.randomBytes(12).toString("hex");
  res.setHeader("Set-Cookie", cookieHeader(req, GUEST_COOKIE, `${id}.${sign(`guest:${id}`)}`, 30));
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// «Увійти»: the site's sign-in, which comes back here with a ticket. The app opens every address that is
// not the reader's in Safari, so there the sign-in goes through /app-login instead (below).
const siteSignIn = (req) => `${WEB_URL}/reader-login?back=${encodeURIComponent(`${req.protocol}://${req.get("host")}`)}`;
// Since 2026-11-04 the landing signs in on the page itself, so «Увійти» is just /login.
const signInUrl = (req) => (inApp(req) ? "/app-login" : "/login");

// opts.button { href, label } replaces «Увійти» (and the demo link) for someone already signed in.
function loginPage(req, error, opts = {}) {
  const signIn = signInUrl(req);
  return `<!doctype html>
<html lang="uk"><head><meta charset="utf-8"><title>Chytai</title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="icon" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif; background: #f6efe0; color: #3b2f1e; }
  @media (prefers-color-scheme: dark) { body { background: #1e1e20; color: #e6e6e6; } input { background: #2a2a2d; color: inherit; } }
  form { box-sizing: border-box; width: min(360px, 90vw); padding: 28px 24px; border-radius: 16px; background: rgba(255,255,255,0.5); box-shadow: 0 8px 30px rgba(0,0,0,0.12); }
  @media (prefers-color-scheme: dark) { form { background: #2a2a2d; } }
  h1 { margin: 0 0 4px; font-size: 22px; } p { margin: 0 0 18px; opacity: 0.7; }
  label { display: block; margin-bottom: 14px; font-weight: 500; }
  .btn { display: block; box-sizing: border-box; width: 100%; padding: 11px; font: inherit; font-weight: 600; text-align: center; text-decoration: none; color: #fff; background: #b7791f; border: none; border-radius: 8px; }
  .err { color: #c0392b; margin-bottom: 12px; }
  .demo { margin: 18px 0 0; text-align: center; font-size: 14px; }
  .demo a { color: #b7791f; font-weight: 600; }
</style></head>
<body><form onsubmit="return false">
  <h1>Chytai</h1><p>Читалка з поясненнями від Claude</p>
  ${error ? `<div class="err">${esc(error)}</div>` : ""}
  ${opts.button ? `<a class="btn" href="${esc(opts.button.href)}">${esc(opts.button.label)}</a>` : `<a class="btn" href="${esc(signIn)}">Увійти</a>`}
</form></body></html>`;
}

const smallPage = (body) => `<!doctype html>
<html lang="uk"><head><meta charset="utf-8"><title>Chytai</title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="icon" href="/icon.png">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif; background: #f6efe0; color: #3b2f1e; }
  main { box-sizing: border-box; width: min(360px, 90vw); padding: 28px 24px; border-radius: 16px; background: rgba(255,255,255,0.5); box-shadow: 0 8px 30px rgba(0,0,0,0.12); }
  @media (prefers-color-scheme: dark) { body { background: #1e1e20; color: #e6e6e6; } main { background: #2a2a2d; } }
  h1 { margin: 0 0 8px; font-size: 22px; } p { margin: 0 0 18px; opacity: 0.8; }
  .btn { display: block; box-sizing: border-box; width: 100%; padding: 11px; font: inherit; font-weight: 600; text-align: center; text-decoration: none; color: #fff; background: #b7791f; border: none; border-radius: 8px; }
</style></head><body><main>${body}</main></body></html>`;

// Signing in inside the iPhone and Android apps (Max, 2026-11-04): the e-mail, the code and, for a new
// address, the name, right here, no Safari. The page calls the site's /api/reader-login/* (the same codes and
// limits as chytai.org.ua/login) and gets a ticket for /auth. One account with the site; a new reader gets a
// username made from the name and only meets it on the site.
function appSignInPage() {
  return smallPage(`<h1>Chytai</h1><p>Читалка з поясненнями від Claude</p>
<div id="signin" data-web="${esc(WEB_URL)}">
  <form id="f-email" novalidate>
    <input type="email" name="email" enterkeyhint="send" required autocomplete="email" inputmode="email" autocapitalize="off" placeholder="Ваша пошта">
    <p class="err" role="alert"></p>
    <button class="btn" type="submit">Отримати код</button>
    <p class="note">Пароля немає: код для входу прийде на пошту. Акаунт спільний з chytai.org.ua.</p>
  </form>
  <form id="f-code" hidden>
    <p class="lab">Код надіслали на <b class="shown"></b></p>
    <input class="code" name="code" enterkeyhint="go" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" placeholder="······">
    <p class="err" role="alert"></p>
    <button class="btn" type="submit">Увійти</button>
    <p class="note">Лист іде до хвилини, перевірте й «Спам». <a href="#" data-back>Інша пошта</a></p>
  </form>
  <form id="f-name" hidden>
    <p class="lab">Ви тут уперше. Як вас звати?</p>
    <input name="name" enterkeyhint="done" required maxlength="60" autocomplete="name" placeholder="Ім'я">
    <p class="err" role="alert"></p>
    <button class="btn" type="submit">Готово</button>
  </form>
  <p class="note" id="f-done" hidden>Відкриваю ваші книжки…</p>
</div>
<style>
  input { box-sizing: border-box; width: 100%; padding: 11px 12px; margin: 0 0 12px; font: inherit; color: inherit; background: rgba(255,255,255,0.8); border: 1px solid rgba(59,47,30,0.25); border-radius: 8px; }
  @media (prefers-color-scheme: dark) { input { background: #1e1e20; border-color: rgba(255,255,255,0.2); } }
  input.code { font-size: 22px; letter-spacing: .3em; text-align: center; font-variant-numeric: tabular-nums; }
  .btn:disabled { opacity: .6; }
  .lab { margin: 0 0 10px; opacity: 1; }
  .err { margin: -4px 0 10px; color: #c0392b; opacity: 1; } .err:empty { display: none; }
  .note { margin: 12px 0 0; font-size: 14px; opacity: .65; }
  .note a { color: #b7791f; font-weight: 600; }
</style>
<script>
(function () {
  var web = document.getElementById("signin").dataset.web;
  // The Android app sometimes opens here although signed in: on a cold start its first requests can go out
  // without the sign-in cookie, and a restart was enough (Max, 2026-11-05). A moment later the cookie is there,
  // so this page asks once more and goes to the books if the server now sees the account.
  if (/Android/.test(navigator.userAgent)) setTimeout(function () {
    fetch("/app-login", { redirect: "manual", credentials: "same-origin", cache: "no-store" })
      .then(function (r) { if (r.type === "opaqueredirect" && !email) location.replace("/"); })
      .catch(function () {});
  }, 1200);
  // Where this person first came from (kept 30 days from the first visit), sent with the sign-up so the site
  // knows it was dev.ua and not «Напряму» (Max, 2026-11-04).
  var came = { ref: document.referrer, url: location.href };
  if (came.ref.indexOf(location.origin + "/") === 0) came.ref = "";
  try {
    var kept = JSON.parse(localStorage.getItem("chytai_came") || "null");
    if (kept && kept.day && Date.now() - Date.parse(kept.day) < 30 * 864e5) came = kept;
    else if (came.ref || /[?&]utm_source=/.test(location.search)) { came.day = new Date().toISOString().slice(0, 10); localStorage.setItem("chytai_came", JSON.stringify(came)); }
  } catch (e) {}
  var forms = { email: document.getElementById("f-email"), code: document.getElementById("f-code"), name: document.getElementById("f-name") };
  var done = document.getElementById("f-done");
  var email = "", signup = "";
  // Enter sends the step, whatever the browser does by itself (a reader on an iPhone, 2026-11-04: Enter after the
  // e-mail did nothing). While a step is on its way the button is off, and Enter waits too.
  Object.keys(forms).forEach(function (k) {
    var f = forms[k];
    f.querySelector("input").addEventListener("keydown", function (e) {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      if (!f.querySelector("button").disabled) f.dispatchEvent(new Event("submit", { cancelable: true }));
    });
  });
  var DOWN = "Сайт chytai.org.ua зараз не відповідає. Спробуйте ще раз за хвилину.";
  function show(step) {
    Object.keys(forms).forEach(function (k) { forms[k].hidden = k !== step; forms[k].querySelector(".err").textContent = ""; });
    done.hidden = step !== "in";
    if (forms[step]) setTimeout(function () { forms[step].querySelector("input").focus(); }, 0);
  }
  function call(form, what, body) {
    var err = form.querySelector(".err"), btn = form.querySelector("button");
    err.textContent = ""; btn.disabled = true; var label = btn.textContent; btn.textContent = "Хвилинку…";
    return fetch(web + "/api/reader-login/" + what, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (d) { if (!res.ok || d.error) throw new Error(d.error || DOWN); return d; }); })
      .catch(function (e) { err.textContent = e instanceof TypeError ? DOWN : e.message; return null; })
      .then(function (d) { btn.disabled = false; btn.textContent = label; return d; });
  }
  function enter(ticket) { show("in"); location.href = "/auth?ticket=" + encodeURIComponent(ticket); }
  forms.email.addEventListener("submit", function (e) {
    e.preventDefault();
    var input = forms.email.elements.email;
    if (!input.value.trim() || !input.checkValidity()) { forms.email.querySelector(".err").textContent = "Вкажіть пошту, наприклад olena@ukr.net."; return; }
    call(forms.email, "email", { email: input.value }).then(function (r) {
      if (!r) return;
      email = r.email || input.value.trim();
      forms.code.querySelector(".shown").textContent = email;
      forms.code.elements.code.value = "";
      show("code");
    });
  });
  forms.code.addEventListener("submit", function (e) {
    e.preventDefault();
    call(forms.code, "code", { email: email, code: forms.code.elements.code.value }).then(function (r) {
      if (!r) return;
      if (r.ticket) return enter(r.ticket);
      signup = r.signup; show("name");
    });
  });
  forms.name.addEventListener("submit", function (e) {
    e.preventDefault();
    call(forms.name, "signup", { signup: signup, name: forms.name.elements.name.value, came: came }).then(function (r) { if (r && r.ticket) enter(r.ticket); });
  });
  // The sixth digit sends the code, no button (Max 2026-11-16): typing, paste and autofill alike. A wrong code
  // shows its error and waits for a changed one.
  (function (i) {
    var sent = "";
    function go() {
      var d = i.value.replace(/[^0-9]/g, "");
      if (d.length !== 6 || d === sent || forms.code.querySelector("button[type=submit]").disabled) return;
      sent = d;
      forms.code.requestSubmit ? forms.code.requestSubmit() : forms.code.dispatchEvent(new Event("submit", { cancelable: true }));
    }
    i.addEventListener("input", go);
  })(forms.code.elements.code);
  forms.code.querySelector("[data-back]").addEventListener("click", function (e) { e.preventDefault(); show("email"); });
})();
</script>`);
}

// The first thing someone not signed in sees (Max, 2026-11-04; the nonfiction page since 2026-12-07): signing in
// right there, the features, the phone app by e-mail (server/landing.js).
function landingPage(req) {
  const ua = req.get("user-agent") || "";
  const inside = /Chytai(Mac|App)\//.test(ua);
  // Google refuses sign-in inside an app's embedded browser, so the button is for real browsers only, and for the
  // Mac app from 2.0 (Swift), which opens it in the browser and gets the ticket back by chytai:// (mac/Chytai.swift).
  const google = (!inside || /ChytaiMac\/([2-9]|\d\d)/.test(ua)) && !/; wv\)/.test(ua);
  return renderLanding({ webUrl: WEB_URL, origin: publicOrigin(req), google });
}

// ---------- App ----------

const app = express();
app.set("trust proxy", true);
app.disable("x-powered-by");
// The visitor's address is the one Fly saw (Fly-Client-IP, set by Fly's proxy): with "trust proxy" alone
// req.ip was the first X-Forwarded-For entry, which the visitor writes, so per-address limits (sign-in codes,
// guests' explanations) could be dodged by sending a new one each time (security review 2026-11-04).
// And a few headers every page should carry: HTTPS only, no framing by other sites, no type guessing.
app.use((req, res, next) => {
  const fly = req.get("fly-client-ip");
  if (fly) Object.defineProperty(req, "ip", { value: fly, configurable: true });
  res.set({ "Strict-Transport-Security": "max-age=31536000", "X-Frame-Options": "SAMEORIGIN", "X-Content-Type-Options": "nosniff" });
  next();
});

// Threads see the reader's production, read only (Max, 2026-11-09; server/agent.js, CLAUDE.md «Прод»): who holds a
// Fly token that can see this app. Its errors are on the site's /agent/health (they go there via /api/reader-alert).
{
  const agent = require("./agent");
  const ok = agent.guard(process.env.FLY_APP_NAME || "chytai");
  const sql = agent.sqlRunner(path.join(DATA_DIR, "reader.db"));
  const started = new Date().toISOString();
  app.use("/agent", (req, res, next) => (res.set("Cache-Control", "no-store"), next()));
  app.get("/agent/health", ok, (req, res) => res.json({ now: new Date().toISOString(), commit: process.env.GIT_SHA || "", image: process.env.FLY_IMAGE_REF || "", started, memoryMb: Math.round(process.memoryUsage().rss / 1048576), storage: storage.now(DATA_DIR, ["reader.db"]), accounts: Object.keys(state.accounts || {}).length }));
  app.all("/agent/sql", ok, express.json(), async (req, res) => res.json(await sql(req.body?.q || req.query.q)));
  // «Словничок» (server/glossary.js): what is made and what runs; POST {"book":"<free-shelf file>"} makes one book's.
  app.get("/agent/glossary", ok, (req, res) => {
    // ?acct=<id>: that library's names (own uploads), what is made and what runs.
    const acct = String(req.query.acct || "");
    if (acct) return acct === OWNER_ID || state.accounts?.[acct] ? res.json({ names: namesOf(libOf(acct)).status() }) : res.status(400).json({ error: "no such account" });
    res.json({ ...glossary.status(), v2: glossaryV2.status(), names: glossaryNames.status() });
  });
  // ?find=<word>: what the kept passages say for it (to see a bad card's source).
  // Readers' uploads: GET ?uploads=1 lists the uploaded EPUBs by school classics' authors and what they have;
  // POST {"acct":"<id>","book":"<file>"} makes that one's (past the caps; only with Max's OK in the thread).
  app.get("/agent/glossary/uploads", ok, async (req, res) => {
    const { classic } = require("./glossary");
    const out = [];
    for (const id of Object.keys(state.accounts || {})) {
      const lib = libOf(id);
      if (!fs.existsSync(lib.dir)) continue;
      const g = glossOf(lib);
      for (const b of await scanLibrary(lib).catch(() => [])) {
        const name = path.basename(b.path);
        if (!/\.epub$/i.test(name) || !classic(b.authors)) continue;
        const made = g.get(name);
        out.push({ acct: id, book: name, title: b.title, authors: b.authors, made: made ? made.same || Object.keys(made.forms || {}).length : null, cost: made?.cost, running: g.running.get(name) || null });
      }
    }
    res.json(out);
  });
  app.post("/agent/glossary/uploads", ok, express.json(), async (req, res) => {
    const acct = String(req.body?.acct || "");
    const book = safeBookName(req.body?.book);
    if (!book || !state.accounts?.[acct]) return res.status(400).json({ error: "acct and book" });
    res.json(await glossUpload(libOf(acct), book, { force: true }).catch((err) => ({ error: err.message })));
  });
  // «Згадані книжки» over the explanations kept before the links (server/mentions.js): GET how far, POST {"run":true}
  // (or {"run":true,"acct":"<id>"} for one account) starts it; only with Max's OK in the thread.
  app.get("/agent/mentions", ok, (req, res) => res.json(mentionsFill));
  // Photos whose page number wasn't read (bot №24): the list with the days' counts, then each file.
  app.get("/agent/pagenum", ok, (_req, res) => {
    let files = [];
    try {
      files = fs.readdirSync(PAGENUM_MISS).filter((f) => f.endsWith(".jpg")).sort().reverse();
    } catch {}
    const days = Object.fromEntries(Object.entries(state.stats?.days || {}).filter(([, d]) => d.pagenum).map(([k, d]) => [k, d.pagenum]));
    res.json({ days, files: files.map((f) => ({ file: f, at: new Date(Number(f.split("-")[0])).toISOString(), bytes: fs.statSync(path.join(PAGENUM_MISS, f)).size })) });
  });
  app.get("/agent/pagenum/:file", ok, (req, res) => {
    const f = path.basename(String(req.params.file));
    if (!/^\d+-[a-f0-9]*\.jpg$/.test(f) || !fs.existsSync(path.join(PAGENUM_MISS, f))) return res.status(404).end();
    res.sendFile(path.join(PAGENUM_MISS, f));
  });
  // «Покажчик» (server/readers.js): the books built (title, explanations, cost, when, index and books) and whether a run
  // is on; POST {"run":true} looks for due books now (the same caps as the background run).
  app.get("/agent/readers", ok, (req, res) => {
    const books = [];
    try {
      for (const n of fs.readdirSync(path.join(DATA_DIR, "readers"))) {
        const r = readers.read(n.replace(/\.json$/, ""), false);
        if (r) books.push({ key: r.key, title: r.title, kind: r.kind, n: r.n, cost: r.cost, at: new Date(r.at).toISOString(), index: r.index.length, books: r.books.length, marks: r.marks.length });
      }
    } catch {}
    // E-books built from their text; `?text=<key>` gives that one whole.
    if (req.query.text) return res.json(readers.readText(String(req.query.text).replace(/[^a-z0-9]/g, ""), false) || { none: true });
    const text = [];
    try {
      for (const n of fs.readdirSync(path.join(DATA_DIR, "readers", "text"))) {
        const t = readers.readText(n.replace(/\.json$/, ""), false);
        if (t) text.push({ key: t.key, title: t.title, cost: t.cost, at: new Date(t.at).toISOString(), chars: t.chars, cut: t.cut, index: t.index.length, books: t.books.length });
      }
    } catch {}
    // Paper books' «Підготувати» indexes; `?key=` gives that one whole.
    if (req.query.key) return res.json(readers.readKnown(String(req.query.key).replace(/[^a-z0-9]/g, ""), false) || { none: true });
    const known = [];
    try {
      for (const n of fs.readdirSync(path.join(DATA_DIR, "readers", "known"))) {
        const k = readers.readKnown(n.replace(/\.json$/, ""), false);
        if (k) known.push({ key: k.key, title: k.title, cost: k.cost, at: new Date(k.at).toISOString(), none: !!k.none, fiction: !!k.fiction, index: k.index?.length || 0 });
      }
    } catch {}
    res.json({ busy: readersBusy, running: readers.running, building: [...readers.knowing.keys(), ...readers.texting.keys()], day: readersDay(), books, known, text });
  });
  // {"run":true}: due books now; {"known":{"acct","book"}}: a paper book's «Підготувати» index (as the reader's tap).
  app.post("/agent/readers", ok, express.json(), async (req, res) => {
    // {"text":{"acct","book"}}: an e-book's index and books from its own text (readersText).
    if (req.body?.text) {
      const acct = String(req.body.text.acct || "");
      if (acct !== OWNER_ID && !state.accounts?.[acct]) return res.status(404).json({ error: "acct" });
      const r = await readersText(acct, libOf(acct), safeBookName(req.body.text.book), !!req.body.text.again).catch((err) => ({ error: err.message }));
      return res.json(r);
    }
    // {"relabel":{"acct","book","dry"}}: a kept text build's places labelled again from the book's contents, no model.
    if (req.body?.relabel) {
      const acct = String(req.body.relabel.acct || "");
      if (acct !== OWNER_ID && !state.accounts?.[acct]) return res.status(404).json({ error: "acct" });
      const b = await readersBook(acct, libOf(acct), "chats", safeBookName(req.body.relabel.book)).catch(() => null);
      if (!b?.file) return res.status(404).json({ error: "book" });
      const units = await guide.units(b.file).catch(() => null);
      return res.json(await readers.relabelText(b.key, b.file, { dry: !!req.body.relabel.dry, units }).catch((err) => ({ error: err.message })));
    }
    const want = req.body?.known;
    if (want) {
      const pb = state.users[String(want.acct || "")]?.paper?.[String(want.book || "")];
      if (!pb) return res.status(404).json({ error: "book" });
      const key = require("./bookguide").paperKey(pb.title, pb.author ? [pb.author] : []);
      const blurb = (await siteAbout(pb.title, pb.author || "").catch(() => null))?.blurb || "";
      const z = readersDay();
      const started = readers.buildKnown({ key, title: pb.title, author: pb.author || "", blurb }, { spend: (c) => ((z.cost = Math.round((z.cost + c) * 10000) / 10000), saveState()) });
      return res.json({ key, started });
    }
    if (!req.body?.run) return res.status(400).json({ error: "run" });
    readersRun().catch((err) => console.error("readers:", err.message));
    res.json({ started: true });
  });
  // «Полиці» books the catalog lacked (shelfFill): the loop's counts and, per account with shelves, books in the
  // catalog / waiting / not found.
  app.get("/agent/shelf-fill", ok, (req, res) => {
    const accts = {};
    try {
      for (const id of fs.readdirSync(ACCOUNTS_DIR)) if (fs.existsSync(path.join(ACCOUNTS_DIR, id, "shelves.json"))) accts[id] = shelves.tally(id);
    } catch {}
    res.json({ ...shelfFillState, busy: shelfFillBusy, accts });
  });
  app.post("/agent/mentions", ok, express.json(), (req, res) => {
    // {"whys":true}: every list's titles with no why get one (mentionWhys), one list at a time; `acct` for one reader.
    if (req.body?.whys) {
      let n = 0;
      for (const acct of [OWNER_ID, ...Object.keys(state.accounts || {})]) {
        if (req.body.acct && acct !== String(req.body.acct)) continue;
        for (const [book, list] of Object.entries(store.items.books(acct, "mentions"))) if (list.some(whyTodo)) n++, mentionWhysLater(acct, book, 0);
      }
      return res.json({ queued: n });
    }
    if (!req.body?.run) return res.status(400).json({ error: "run" });
    if (!process.env.ANTHROPIC_API_KEY) return res.status(400).json({ error: "no key" });
    fillMentions({ only: String(req.body.acct || "") });
    res.json({ started: true });
  });
  app.post("/agent/glossary", ok, express.json(), async (req, res) => {
    const book = safeBookName(req.body?.book);
    // {"acct":"<id>","book":"<file>","names":true}: a reader's own EPUB's names made again (Opus over the whole book,
    // ~$0.5–1.5; only with Max's OK in the thread), past the day's caps.
    if (req.body?.acct && req.body?.names) {
      const acct = String(req.body.acct);
      if (acct !== OWNER_ID && !state.accounts?.[acct]) return res.status(400).json({ error: "no such account" });
      const lib = libOf(acct);
      if (!book || !/\.epub$/i.test(book) || !fs.existsSync(bookFile(lib, book))) return res.status(400).json({ error: "no such EPUB in that library" });
      const g = namesOf(lib);
      return res.json({ started: g.start(book, bookFile(lib, book)), ...g.status() });
    }
    if (!book || !isFree(book)) return res.status(400).json({ error: "not a free-shelf book" });
    if (req.body?.tidy) return res.json(await glossary.retidy(book, path.join(freeDir(book), book)));
    if (req.body?.strict) return res.json(await glossary.strict(book).catch((err) => ({ error: err.message })));
    // {"book":…,"v2":true}: «Словничок 2» for that book (Opus, ~$0.25 a 15,000 characters; only with Max's OK).
    if (req.body?.v2 && req.body?.plain) return res.json(await glossaryV2.plain(book, { save: !req.body.dry }).catch((err) => ({ error: err.message })));
  if (req.body?.v2 && req.body?.homographs) return res.json(await glossaryV2.homographs(book, path.join(freeDir(book), book), { save: !req.body.dry, mixed: req.body.mixed !== false }).catch((err) => ({ error: err.message })));
    if (req.body?.names) return res.json({ started: glossaryNames.start(book, path.join(freeDir(book), book)), ...glossaryNames.status() });
    if (req.body?.v2) return res.json({ started: glossaryV2.start(book, path.join(freeDir(book), book)), ...glossaryV2.status() });
    res.json({ started: glossary.start(book, path.join(freeDir(book), book)), ...glossary.status() });
  });
}

// The reader's address is app.chytai.org.ua (2026-10-22; read.chytai.org.ua for its first hour). Browsers
// on chytai.fly.dev and read. go there; the iPhone app (ChytaiApp in its user agent) stays on
// chytai.fly.dev until it is rebuilt, as does /sw.js, so a service worker installed there can still update itself.
// Android's WebView («; wv)») stays too: on a cold start its first request can go out before ChytaiApp is in the
// user agent, and sent to app.chytai.org.ua, where it has no sign-in cookie, it showed the sign-in page until a
// restart (Max, 2026-11-05 and 2026-11-16).
const READER_DOMAIN = process.env.READER_DOMAIN ?? "app.chytai.org.ua";
app.use((req, res, next) => {
  const old = req.hostname === "read.chytai.org.ua" || (req.hostname.endsWith(".fly.dev") && !/ChytaiApp|; wv\)/.test(req.get("user-agent") || ""));
  if (READER_DOMAIN && req.method === "GET" && old && !req.path.startsWith("/api/") && req.path !== "/sw.js") {
    return res.redirect(302, `https://${READER_DOMAIN}${req.originalUrl}`);
  }
  next();
});

app.post("/api/client-error", express.json({ limit: "8kb", type: () => true }), clientError);
// What version of the reader a device runs, and a new one that failed to install (web-bridge.js, sw.js): only a log line.
app.post("/api/sw-state", express.json({ limit: "2kb", type: () => true }), (req, res) => {
  res.status(204).end();
  const b = req.body || {};
  const f = (v) => String(v || "").replace(/[^\w .:,/-]/g, "").slice(0, 300);
  const acct = currentAccount(req) === OWNER_ID ? "owner" : currentAccount(req) ? "reader" : "guest";
  console.log(`sw: ${acct} ${deviceOf(req.get("user-agent") || "")} now=${f(b.v)}${b.files ? ` files=${f(b.files)}` : ""}${b.server && b.server !== b.v && b.server !== b.files ? ` server=${f(b.server)}` : ""}${b.reg ? " NO-REG" : ""}${b.waiting ? ` waiting=${f(b.waiting)}` : ""}${b.installing ? ` installing=${f(b.installing)}` : ""}${b.failed ? ` FAILED ${f(b.failed)}` : ""}`);
});

// Public: icon and manifest, so the phone can show them before login.
app.get("/icon.png", (_req, res) => res.sendFile(path.join(ROOT, "build", "icon.png")));
for (const f of LANDING_PICTURES) app.get(`/${f}`, (_req, res) => res.sendFile(path.join(ROOT, "build", f), { maxAge: "7d" }));
app.get("/manifest.webmanifest", (_req, res) => {
  res.type("application/manifest+json").json({
    name: "Chytai",
    short_name: "Chytai",
    start_url: "/",
    display: "standalone",
    background_color: "#f6efe0",
    theme_color: "#f5f5f7",
    icons: [{ src: "/icon.png", sizes: "1024x1024", type: "image/png" }],
  });
});

// The service worker keeps the reader on the device (src/renderer/sw.js). Its version is a hash of the
// reader's files and package-lock, so a deploy that changes any of them installs a fresh copy; the list
// of files to keep is everything in src/renderer plus the libraries the page loads from node_modules.
const serviceWorker = (() => {
  const rendererDir = path.join(ROOT, "src", "renderer");
  const rendererFiles = fs.readdirSync(rendererDir).filter((f) => /\.(js|css|html)$/.test(f));
  const hash = crypto.createHash("sha1");
  for (const f of [...rendererFiles.map((f) => path.join(rendererDir, f)), path.join(ROOT, "package-lock.json")]) hash.update(fs.readFileSync(f));
  // The reader's fonts: Literata for books, Source Serif 4 and Onest for the home screen (design «3a»).
  const fontCss = ["@fontsource-variable/literata/wght.css", "@fontsource-variable/literata/wght-italic.css", "@fontsource-variable/source-serif-4/opsz.css", "@fontsource-variable/onest/wght.css"];
  const fontFiles = fontCss.flatMap((f) =>
    [...fs.readFileSync(path.join(ROOT, "node_modules", f), "utf8").matchAll(/url\(\.\/([^)]+)\)/g)].map((m) => `${path.dirname(f)}/${m[1]}`),
  );
  const libs = [
    "jszip/dist/jszip.min.js",
    "epubjs/dist/epub.min.js",
    "marked/lib/marked.umd.js",
    "dompurify/dist/purify.min.js",
    "qrcode-generator/dist/qrcode.js",
    "pdfjs-dist/legacy/build/pdf.mjs",
    "pdfjs-dist/legacy/build/pdf.worker.mjs",
    "pdfjs-dist/legacy/web/pdf_viewer.mjs",
    "pdfjs-dist/legacy/web/pdf_viewer.css",
    ...fontCss,
    ...fontFiles,
  ];
  const assets = [
    "/",
    "/icon.png",
    "/manifest.webmanifest",
    ...rendererFiles.filter((f) => f !== "index.html" && f !== "sw.js").map((f) => `/${f}`),
    ...libs.map((l) => `/node_modules/${l}`),
  ];
  const version = hash.digest("hex").slice(0, 12);
  // When this version first started here, for «Версія від …» in the settings (Max 2026-11-20: a plain way to see and
  // get the new version). Kept by version, so a restart serves the same sw.js and the phones don't take it for a new one.
  let built = new Date().toISOString();
  try {
    const file = path.join(DATA_DIR, "sw-versions.json");
    let seen = [];
    try {
      seen = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      /* first start */
    }
    const mine = seen.find((v) => v.version === version);
    if (mine) built = mine.built;
    else fs.writeFileSync(file, JSON.stringify([...seen, { version, built }].slice(-20)));
  } catch (err) {
    console.warn("sw versions", err.message);
  }
  const source = fs
    .readFileSync(path.join(rendererDir, "sw.js"), "utf8")
    .replace("__VERSION__", version)
    .replace("__BUILT__", built)
    .replace("__ASSETS__", JSON.stringify(assets));
  return source;
})();
app.get("/sw.js", (_req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.type("application/javascript").send(serviceWorker);
});

// Where to go after signing in (a book from «Читати» on the site), kept in a cookie for the round trip.
const NEXT_COOKIE = "reader_next";
const safeNext = (v) => (/^\/(?!\/)/.test(String(v || "")) ? String(v).slice(0, 500) : "");
// Signed out: the landing with signing in, at / itself (Max 2026-11-04: «чому не на головній?») and at /login.
// It is marked so the service worker never keeps it as the reader's page (sw.js).
function signedOutPage(req, res) {
  if (safeNext(req.query.next)) res.setHeader("Set-Cookie", cookieHeader(req, NEXT_COOKIE, safeNext(req.query.next), 1 / 96));
  res.set({ "Cache-Control": "no-store", "X-Chytai-Landing": "1" });
  if (inApp(req)) return res.type("html").send(appSignInPage());
  // From the site («Читати» on a book): whoever is signed in there comes in without a code.
  if (String(req.get("referer") || "").startsWith(WEB_URL)) return res.redirect(siteSignIn(req));
  res.type("html").send(landingPage(req));
}
app.get("/login", (req, res) => {
  if (currentAccount(req)) return res.redirect(safeNext(req.query.next) || "/");
  signedOutPage(req, res);
});
// The phone apps sign in on their own page (appSignInPage, 2026-11-04). The Safari round trip of 2026-11-02
// (/auth?app=<code>, then the app picked the account up from /api/app-login) is gone: the code came in the
// link, so anyone could send a signed-in reader a link with their own code and pick up that reader's account
// (security review 2026-11-04).
app.get("/app-login", (req, res) => {
  if (!inApp(req)) return res.redirect(signInUrl(req));
  if (currentAccount(req)) return res.redirect(safeNext(parseCookies(req)[NEXT_COOKIE]) || "/");
  res.setHeader("Cache-Control", "no-store");
  res.type("html").send(appSignInPage());
});
// Back from the site with a ticket (web/server.js /reader-login).
app.get("/auth", async (req, res) => {
  const ticket = String(req.query.ticket || "");
  if (!/^[a-f0-9]{32}$/.test(ticket)) return res.redirect("/login");
  let who;
  try {
    who = await redeemTicket(ticket);
  } catch (err) {
    console.error("sign-in:", err.message);
    return res.status(502).type("html").send(loginPage(req, "Сайт chytai.org.ua зараз не відповідає. Спробуйте ще раз за хвилину."));
  }
  if (!who) return res.status(401).type("html").send(loginPage(req, "Посилання для входу застаріло. Натисніть «Увійти» ще раз."));
  const a = (state.accounts[who.id] ??= { since: Date.now() });
  Object.assign(a, { name: String(who.name || "").slice(0, 60), username: String(who.username || "").slice(0, 30), seen: Date.now() });
  if (/^[a-f0-9]{64}$/.test(String(who.key || ""))) a.key = who.key;
  saveState();
  tellSite(who.id);
  console.log(`reader sign-in @${a.username}`);
  setLoginCookie(req, res, who.id);
  const next = safeNext(parseCookies(req)[NEXT_COOKIE]);
  if (next) res.append("Set-Cookie", cookieHeader(req, NEXT_COOKIE, "", 0));
  res.redirect(next || "/");
});
app.post("/logout", (req, res) => {
  endSession(req);
  res.setHeader("Set-Cookie", [cookieHeader(req, COOKIE, "", 0), cookieHeader(req, GUEST_COOKIE, "", 0), cookieHeader(req, OLD_COOKIE, "", 0), cookieHeader(req, SHARE_COOKIE, "", 0), cookieHeader(req, FREE_COOKIE, "", 0)]);
  res.redirect("/login");
});

// /demo is gone (Max, 2026-11-04: «не потрібен зараз, коли є реєстрація»); old links go to sign-in.
app.get("/demo", (req, res) => res.redirect(currentAccount(req) ? "/" : "/login"));

// /free/<file> opens a book of the free shelf from the site. Without an account it opens as a guest who
// sees only that book and gets no explanations (svoloshyn, Max 2026-10-26: a child reading «Лис Микита» needs
// no account; the explanations cost tokens, so they wait for a sign-in).
app.get("/free/:name", (req, res) => {
  const name = safeBookName(req.params.name);
  if (!name || !isFree(name)) return res.redirect("/");
  const open = `/?open=${encodeURIComponent(name)}`;
  if (currentAccount(req)) return res.redirect(open); // the shelf's copy, nothing to copy any more
  if (!GUEST_ENABLED || currentShare(req)) return res.redirect(`/login?next=${encodeURIComponent(`/free/${encodeURIComponent(name)}`)}`);
  const cookies = [cookieHeader(req, FREE_COOKIE, `${name}.${sign(`free:${name}`)}`, 30)];
  const guest = currentGuest(req);
  if (guest) guestState(guest).lastBook = name;
  else {
    const id = crypto.randomBytes(12).toString("hex");
    cookies.push(cookieHeader(req, GUEST_COOKIE, `${id}.${sign(`guest:${id}`)}`, 30));
  }
  res.setHeader("Set-Cookie", cookies);
  res.redirect("/");
});
// The file itself, for «Завантажити EPUB» on the site: no account needed.
// Not the books shared by their author's permission («З дозволу автора»): those are read here only (Max, 2026-10-26).
const fileAllowed = (name) => ((f) => !f?.permission && f?.group !== "З дозволу автора")(freeShelf.find((f) => f.name === name));
app.get("/free-file/:name", (req, res) => {
  const name = safeBookName(req.params.name);
  if (!name || !isFree(name) || !fileAllowed(name)) return res.status(404).end();
  res.download(path.join(freeDir(name), name), name);
});
// The free book this guest reads, while it is still on the shelf.
function currentFree(req) {
  const raw = parseCookies(req)[FREE_COOKIE];
  const i = raw ? raw.lastIndexOf(".") : -1;
  if (i < 0) return null;
  const name = safeBookName(raw.slice(0, i));
  const sig = raw.slice(i + 1);
  const expected = name && sign(`free:${name}`);
  return expected && sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) && isFree(name) ? name : null;
}

// ---------- Links to one book ----------

const shareActive = (sh) => !!sh && !sh.off && sh.expires > Date.now() && fs.existsSync(path.join(libOf(sh.acct).dir, sh.book)) && !state.accounts[sh.acct]?.off;
function shareUsage(sh) {
  const day = statsDay();
  if (sh.usage?.day !== day) sh.usage = { day, n: 0 };
  return sh.usage;
}
function signedCookie(req, name, kind) {
  const raw = parseCookies(req)[name];
  const i = raw ? raw.lastIndexOf(".") : -1;
  if (i < 0) return null;
  const v = raw.slice(0, i);
  const sig = raw.slice(i + 1);
  const expected = sign(`${kind}:${v}`);
  return /^[\w-]{16,32}$/.test(v) && sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) ? v : null;
}
// The link this device reads by, while it still works here.
function currentShare(req) {
  const token = signedCookie(req, SHARE_COOKIE, "share");
  const sh = token && state.shares[token];
  if (!shareActive(sh) || sh.device !== signedCookie(req, DEVICE_COOKIE, "device")) return null;
  return Object.assign(sh, { token });
}
const sharePage = (req, title, text) => loginPage(req, `${title} ${text}`);

app.get("/s/:token", (req, res) => {
  const token = String(req.params.token);
  const sh = state.shares[token];
  if (!shareActive(sh)) return res.status(404).type("html").send(sharePage(req, "Посилання вже не діє.", "Попросіть того, хто його надіслав, зробити нове."));
  const acct = currentAccount(req);
  if (acct === sh.acct) return res.redirect(`/?open=${encodeURIComponent(sh.book)}`); // the owner trying their own link
  if (acct) return res.type("html").send(loginPage(req, "Це посилання для читання без акаунта, а ви вже в Читалці під своїм. Відкрийте його на іншому пристрої.", { button: { href: "/", label: "Відкрити мою бібліотеку" } }));
  let device = signedCookie(req, DEVICE_COOKIE, "device");
  if (sh.device && sh.device !== device) return res.status(403).type("html").send(sharePage(req, "Це посилання вже відкрили на іншому пристрої.", "Попросіть нове посилання для цього пристрою."));
  const cookies = [];
  if (!device) {
    device = crypto.randomBytes(12).toString("base64url");
    cookies.push(cookieHeader(req, DEVICE_COOKIE, `${device}.${sign(`device:${device}`)}`, 400));
  }
  if (!sh.device) Object.assign(sh, { device, opened: Date.now() }), saveState();
  cookies.push(cookieHeader(req, SHARE_COOKIE, `${token}.${sign(`share:${token}`)}`, SHARE_DAYS), cookieHeader(req, GUEST_COOKIE, "", 0));
  res.setHeader("Set-Cookie", cookies);
  res.redirect("/");
});

// The site's «Вийти на всіх пристроях», or a deleted account: every reader session of the account ends.
// Signed with that account's key (the HMAC the site gave the reader at sign-in).
app.post("/api/site-signout", express.json(), (req, res) => {
  const id = String(req.body?.id || "");
  const want = state.accounts[id]?.key;
  if (!ACCOUNT_ID.test(id) || !want || !safeEqual(String(req.body?.key || ""), want)) return res.status(403).json({ error: "key" });
  endAllSessions(id);
  console.log(`reader: all sessions of ${id} ended`);
  res.json({ ok: true });
});

// The reader's stats live in the site's admin (chytai.org.ua/admin/reader; Max, 2026-11-02). The site asks for
// them with the owner's reader key (the HMAC it gave this reader at sign-in), so no new secret is needed.
const siteOwnerOk = (req) => {
  const want = state.accounts[OWNER_ID]?.key;
  const key = String(req.get("x-reader-key") || "");
  return !!want && key.length === want.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(want));
};
app.get("/api/site-admin", async (req, res, next) => {
  if (!siteOwnerOk(req)) return res.status(403).json({ error: "key" });
  try {
    res.json(await collectStats());
  } catch (err) {
    next(err);
  }
});
// One day's numbers for the site's morning report in Telegram (web/dailyreport.js), per account so the site can
// leave out the owner and test accounts: seconds read, explanations, notes saved, and the books read with titles.
app.get("/api/site-admin/day", (req, res) => {
  if (!siteOwnerOk(req)) return res.status(403).json({ error: "key" });
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || "")) ? String(req.query.day) : statsDay(Date.now() - 86400000);
  const d = state.stats?.days?.[day] || {};
  const notes = {};
  for (const r of store.items.noteTimes()) if (Number(r.at) && statsDay(Number(r.at)) === day) notes[r.acct] = (notes[r.acct] || 0) + 1;
  const books = []; // one row per account and book; the site puts its own titles on readers' files (reader_files)
  for (const [acct, list] of Object.entries(d.readBooks || {})) for (const [name, sec] of Object.entries(list)) books.push({ acct, name, title: bookInfo(acct, name).title || "", sec });
  res.json({ day, readSec: d.readSec || {}, explains: d.users || {}, notes, cost: d.cost || 0, ai: d.ai || {}, books, gone: (d.gone || []).map((r) => ({ acct: r.acct, bg: r.bg })), storage: storage.now(DATA_DIR, ["reader.db"]) });
});
// Switch the reader off (or on again) for one account: { id, off: true | false }. Also from the owner's «Адмінка».
function switchOff(req, res) {
  const id = String(req.body?.id || "");
  if (!ACCOUNT_ID.test(id) || id === OWNER_ID) return res.status(400).json({ error: "id" });
  const a = (state.accounts[id] ??= {});
  if (req.body.off) a.off = Date.now();
  else delete a.off;
  saveState();
  res.json({ ok: true, off: !!a.off });
}
app.post("/api/site-admin/off", express.json(), (req, res) => (siteOwnerOk(req) ? switchOff(req, res) : res.status(403).json({ error: "key" })));

// «Попросити книжку» (site's asks.js, Max 2026-11-08: «він просто додає її в читалку … і вона автоматом з'являється
// в моїй читалці»): the site, asked by the owner of the file, puts their book into another account's library: the
// same file (a hard link through store.writeBook), its corrected title and author and its own cover.
function giveBook(from, to, name) {
  const src = libOf(from);
  const dst = libOf(to);
  const file = bookFile(src, name);
  if (!fs.existsSync(file)) return false;
  if (!fs.existsSync(bookFile(dst, name))) {
    fs.mkdirSync(dst.dir, { recursive: true });
    store.writeBook(bookFile(dst, name), fs.readFileSync(file));
  }
  if (dst.meta.trash?.[name]) fs.rmSync(trashFile(dst, name), { force: true }), delete dst.meta.trash[name];
  if (src.meta.bookMeta?.[name]) (dst.meta.bookMeta ??= {})[name] = { ...src.meta.bookMeta[name] };
  (dst.meta.added ??= {})[name] = { by: from, at: Date.now(), gift: true };
  const key = customCoverKey(name);
  if (fs.existsSync(src.covers)) {
    for (const f of fs.readdirSync(src.covers)) {
      if (f.split(".")[0] === key) fs.mkdirSync(dst.covers, { recursive: true }), fs.copyFileSync(path.join(src.covers, f), path.join(dst.covers, f));
    }
  }
  saveState();
  warmCovers(dst, [name]);
  tellSite(to);
  console.log(`give: ${from} → ${to}: ${name}`);
  return true;
}
const giveArgs = (q) => {
  const from = String(q?.from || "");
  const to = String(q?.to || "");
  const name = safeBookName(String(q?.name || ""));
  return ACCOUNT_ID.test(from) && ACCOUNT_ID.test(to) && from !== to && name && !state.accounts[to]?.off && !state.accounts[from]?.off ? { from, to, name } : null;
};
app.post("/api/site-admin/give", express.json(), (req, res) => {
  if (!siteOwnerOk(req)) return res.status(403).json({ error: "key" });
  const g = giveArgs(req.body);
  if (!g) return res.status(400).json({ error: "args" });
  if (!giveBook(g.from, g.to, g.name)) return res.status(404).json({ error: "book" });
  res.json({ ok: true, name: g.name });
});
// «Завантажити й поділитися»: the file the asked one chose on the site, under the same rules as an upload here
// (size, language, no pornography), goes into their library and then the asker's.
app.post("/api/site-admin/give-file", express.raw({ type: () => true, limit: 100 * 1024 * 1024 }), async (req, res) => {
  if (!siteOwnerOk(req)) return res.status(403).json({ error: "key" });
  const g = giveArgs(req.query);
  if (!g) return res.status(400).json({ error: "Підтримуються лише EPUB і PDF." });
  if (!req.body?.length) return res.status(400).json({ error: "Порожній файл." });
  const lib = libOf(g.from);
  if (!fs.existsSync(bookFile(lib, g.name))) {
    const lang = await bookLanguage(g.name, req.body);
    if (lang === "ru") return res.status(400).json({ error: "Книжки російською мовою в Chytai не завантажуються." });
    if (lang === "other") return res.status(400).json({ error: "Поки що Chytai читає книжки українською та англійською." });
    if ((await checkUpload(g.name, req.body)).blocked) return res.status(400).json({ error: "Схоже, це порнографія чи еротика, тому Chytai не додав книжку." });
    fs.mkdirSync(lib.dir, { recursive: true });
    store.writeBook(bookFile(lib, g.name), req.body);
    (lib.meta.added ??= {})[g.name] = { by: g.from, at: Date.now() };
    saveState();
    warmCovers(lib, [g.name]);
    tellSite(g.from);
  }
  giveBook(g.from, g.to, g.name);
  res.json({ ok: true, name: g.name });
});

// The site's watchman (Max, 2026-11-04: «а у нас зараз немає такої перевірки?»): every 5 minutes the reader opens
// chytai.org.ua; two misses in a row go to the owner's Telegram bot, and so does the site coming back. The site
// checks the reader the same way (web/telegram.js), so each watches the other. TELEGRAM_BOT_TOKEN in this app's
// secrets; the chats are the ones the site linked (Max's and those he allowed), sent here by the site with the owner's
// key, again whenever they change.
app.post("/api/site-admin/telegram", express.json(), (req, res) => {
  if (!siteOwnerOk(req)) return res.status(403).json({ error: "key" });
  const chats = (Array.isArray(req.body?.chats) ? req.body.chats : [req.body?.chat]).map(String).slice(0, 20);
  if (!chats.length || !chats.every((c) => /^-?\d{1,20}$/.test(c))) return res.status(400).json({ error: "chat" });
  if ((state.telegramChats || [state.telegramChat]).join() !== chats.join()) {
    state.telegramChat = chats[0];
    state.telegramChats = chats;
    saveState();
  }
  res.json({ ok: true, token: !!process.env.TELEGRAM_BOT_TOKEN });
});
function telegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chats = state.telegramChats || (state.telegramChat ? [state.telegramChat] : []);
  if (!token) return;
  for (const chat_id of chats)
    fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id, text, disable_web_page_preview: true }), signal: AbortSignal.timeout(15000) }).catch((e) => console.error(`telegram: ${e.message}`));
}
if (process.env.TELEGRAM_BOT_TOKEN && process.env.FLY_APP_NAME) {
  let misses = 0;
  let downSince = 0;
  setInterval(async () => {
    let ok = false;
    try {
      ok = (await fetch(`${WEB_URL}/`, { signal: AbortSignal.timeout(20000), headers: { "User-Agent": "ChytaiReaderWatch" } })).status < 500;
    } catch {}
    misses = ok ? 0 : misses + 1;
    if (misses === 2 && !downSince) {
      downSince = Date.now() - 5 * 60000;
      telegram(`Сайт не відповідає: ${WEB_URL}`);
    } else if (ok && downSince) {
      telegram(`Сайт знову працює (не відповідав з ${new Date(downSince).toLocaleTimeString("uk-UA", { timeZone: "Europe/Kyiv", hour: "2-digit", minute: "2-digit" })}).`);
      downSince = 0;
    }
  }, 5 * 60000).unref();
}

// The reader's scripts, styles and fonts need no account (the code is public on GitHub anyway): the
// service worker fetches them for the offline copy, and in the Android app its requests came without
// the sign-in cookie, so it got the /login page back as style.css and the reader showed unstyled.
// Only the page itself (/) stays behind the sign-in below.
const publicRenderer = express.static(path.join(ROOT, "src", "renderer"), { index: false });
app.use("/node_modules", express.static(path.join(ROOT, "node_modules"), { index: false, maxAge: "7d" }));
app.use((req, res, next) => (req.path === "/index.html" ? next() : publicRenderer(req, res, next)));

// ---------- OPDS: a reader's books on an e-ink reader (Max, XT-Ink with CrossPoint, 2026-11-05) ----------
// The device keeps a catalog address; the secret token in it stands for the account (no cookie, no
// e-mail code there). Only the reader's own EPUBs and free-shelf books they took: a PDF or a publisher's
// book stays in the reader. A new address in the settings turns the old one off.
const opds = require("./opds");
const opdsAcct = (token) => {
  const o = /^[A-Za-z0-9_-]{20,64}$/.test(token || "") ? state.opds[token] : null;
  return o && !state.accounts[o.acct]?.off ? o : null;
};
async function opdsBooks(acct) {
  const lib = libOf(acct);
  const u = userState(acct);
  const added = lib.meta.added || {};
  const books = (await scanLibrary(lib))
    .filter((b) => b.ext === "epub")
    .map((b) => {
      const name = path.relative(lib.dir, b.path);
      return { name, file: b.path, title: b.title, authors: b.authors, at: u.opened?.[name] || added[name]?.at || b.mtime || 0 };
    });
  const own = new Set(books.map((b) => b.name));
  const shelf = new Map(freeShelf.map((f) => [f.name, f]));
  const free = await library.scan([FREE_DIR, FREE_VOLUME_DIR].filter((d) => fs.existsSync(d)), FREE_CACHE).catch(() => []);
  for (const b of free) {
    const name = path.basename(b.path);
    if (own.has(name) || !/\.epub$/i.test(name) || notYet(name) || !(u.opened?.[name] || u.taken?.[name] || u.positions?.[name])) continue;
    const m = shelf.get(name) || {};
    books.push({ name, file: b.path, title: m.title || b.title, authors: m.authors?.length ? m.authors : b.authors, at: u.opened?.[name] || u.taken?.[name] || 0, free: true });
  }
  for (const b of books) b.id = customCoverKey(b.name);
  return books.sort((x, y) => y.at - x.at || x.title.localeCompare(y.title, "uk"));
}
// The cover's file and type, if the device can show it (JPEG or PNG).
async function opdsCover(acct, b) {
  const custom = b.free ? freeCover(b.name) : customCover(libOf(acct), b.name);
  if (custom) return /\.(jpe?g|png)$/i.test(custom) ? { file: custom, type: COVER_TYPES[path.extname(custom).slice(1).toLowerCase()] } : null;
  try {
    const cached = await coverFile(b.file);
    const ext = path.extname(cached).slice(1);
    return ["jpg", "jpeg", "png"].includes(ext) ? { file: path.join(COVER_DIR, cached), type: COVER_TYPES[ext] } : null;
  } catch {
    return null;
  }
}
app.get("/opds/:token", async (req, res, next) => {
  const o = opdsAcct(req.params.token);
  if (!o) return res.status(404).type("text").send("Адреса каталогу застаріла. Нову можна взяти в налаштуваннях Читалки.");
  try {
    const q = String(req.query.q || "").trim().slice(0, 100);
    const all = await opdsBooks(o.acct);
    const books = q ? opds.search(all, q) : all;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const shown = books.slice((page - 1) * opds.PAGE, page * opds.PAGE);
    for (const b of shown) b.cover = (await opdsCover(o.acct, b))?.type || "";
    if (Date.now() - (o.used || 0) > 3600e3) console.log("opds feed", o.acct, all.length, "books");
    o.used = Date.now();
    saveState();
    res.type(opds.FEED).send(opds.feed({ base: `/opds/${req.params.token}`, books, page, q, updated: all[0]?.at }));
  } catch (err) {
    next(err);
  }
});
app.get("/opds/:token/cover/:id", async (req, res) => {
  const o = opdsAcct(req.params.token);
  const b = o && (await opdsBooks(o.acct)).find((x) => x.id === req.params.id);
  const cover = b && (await opdsCover(o.acct, b));
  if (!cover) return res.status(404).end();
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.type(cover.type).sendFile(cover.file);
});
app.get("/opds/:token/book/:file", async (req, res) => {
  const o = opdsAcct(req.params.token);
  const id = req.params.file.replace(/\.epub$/i, "");
  const b = o && (await opdsBooks(o.acct)).find((x) => x.id === id);
  if (!b || !fs.existsSync(b.file)) return res.status(404).end();
  o.downloads = (o.downloads || 0) + 1;
  saveState();
  console.log("opds download", o.acct, b.name);
  res.type("application/epub+zip").sendFile(b.file);
});

// A site link the reader follows signs that browser in on the site (Max 2026-12-10, variant А): the site makes a
// one-time link for this account (POST /api/reader-once with its key; a minute, once), /from-reader/<ticket> there
// signs in and goes on to the page. A guest, a link off the site or a slow site = the plain link.
// web-bridge.js: a browser follows /site?to=… (a redirect, so no popup blocker), the apps ask /api/site-link first.
async function siteLink(acct, to) {
  let u;
  try {
    u = new URL(String(to || ""));
  } catch {
    return null;
  }
  if (u.origin !== new URL(WEB_URL).origin) return null;
  const key = acct && !state.accounts[acct]?.off && state.accounts[acct]?.key;
  if (!key || /^\/(login|logout|reader-login|from-reader)/.test(u.pathname)) return u.href;
  try {
    const r = await fetch(`${WEB_URL}/api/reader-once`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: acct, key, next: u.pathname + u.search + u.hash }), signal: AbortSignal.timeout(5000) });
    const j = r.ok ? await r.json() : null;
    return j?.url || u.href;
  } catch (e) {
    console.error(`site link: ${e.message}`);
    return u.href;
  }
}
app.get("/site", async (req, res) => res.set("Cache-Control", "no-store").redirect((await siteLink(currentAccount(req), req.query.to)) || WEB_URL));
app.get("/api/site-link", async (req, res) => res.set("Cache-Control", "no-store").json({ url: (await siteLink(currentAccount(req), req.query.to)) || WEB_URL }));

app.use((req, res, next) => {
  const acct = currentAccount(req);
  const share = acct ? null : currentShare(req);
  const guest = acct ? null : share ? `share:${share.token}` : currentGuest(req);
  if (!acct && !guest) {
    if (req.path.startsWith("/api/")) return res.status(401).json({ error: "login" });
    if (req.path === "/" && req.method === "GET") return signedOutPage(req, res);
    const shelfKey = req.method === "GET" && req.path.match(/^\/p\/([A-Za-z0-9]{1,20})$/)?.[1];
    if (shelfKey) return res.type("html").send(shelfPreview(req, shelfKey));
    return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  }
  // Max can switch the reader off for one account (/admin); the site stays theirs.
  if (acct && state.accounts[acct]?.off) {
    if (req.path.startsWith("/api/")) return res.status(403).json({ error: "Читалку для цього акаунта вимкнено." });
    return res.status(403).type("html").send(loginPage(req, "Читалку для цього акаунта вимкнено. Якщо це помилка, напишіть Максові."));
  }
  // Only on the page itself, so the many calls a page makes at once don't each start a session.
  if (acct && req.upgradeSession === acct && req.method === "GET" && req.path === "/") res.append("Set-Cookie", [cookieHeader(req, COOKIE, newSession(acct), COOKIE_DAYS), cookieHeader(req, OLD_COOKIE, "", 0)]);
  req.acct = acct || null;
  req.owner = acct === OWNER_ID;
  req.user = acct ? accountName(acct) : "Гість";
  req.guest = guest;
  req.share = share;
  req.free = guest && !share ? currentFree(req) : null;
  // A free book's guest reads; explanations and notes come with an account.
  if (req.free && req.method !== "GET" && /^\/api\/(explain|notes)/.test(req.path)) return res.status(403).json({ error: "Пояснення і нотатки працюють після входу." });
  req.lib = acct ? libOf(acct) : null;
  next();
});

const guestsCannot = (message) => (req, res, next) => (req.guest ? res.status(403).json({ error: message }) : next());

// The reader's own stats are the owner's «Адмінка» page (home.js, Max 2026-11-20: not on the site any more).
app.get("/admin", (_req, res) => res.redirect("/?admin"));
// A friend's shelf link (Полиці друзів): the page opens it; a guest signs in first.
app.get("/p/:key", (req, res) => {
  const key = String(req.params.key).replace(/[^A-Za-z0-9]/g, "").slice(0, 20);
  if (req.guest) return res.type("html").send(shelfPreview(req, key));
  res.redirect(`/?shelf=${key}`);
});

// A guest (and a messenger's link preview, bot №22: Telegram showed the reader's landing) gets the library's own name
// and the owner's words for friends, then the sign-in page.
function shelfPreview(req, key) {
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const hit = shelves.open(key);
  const origin = publicOrigin(req);
  const next = `/login?next=${encodeURIComponent(`/p/${key}`)}`;
  const n = hit?.shelf.books.length || 0;
  const count = `${n} ${n % 10 === 1 && n % 100 !== 11 ? "книжка" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "книжки" : "книжок"}`;
  const title = hit ? `Домашня бібліотека · ${String(accountName(hit.o)).split(/\s+/)[0]}` : "Домашня бібліотека";
  const about = hit ? shelfAbout(hit.shelf).split(/\n+/)[0].trim() : "";
  const desc = (about.length > 200 ? `${about.slice(0, 199).replace(/\s+\S*$/, "")}…` : about) || (hit ? count : "Читалка Chytai");
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>${esc(title)} · Chytai</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Chytai">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(`${origin}/p/${key}`)}">
<meta property="og:image" content="${esc(origin)}/landing-og.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0;url=${esc(next)}"></head>
<body><script>location.replace(${JSON.stringify(next)})</script><a href="${esc(next)}">${esc(title)}</a></body></html>`;
}

// Static renderer: index.html at /, its scripts next to it, node_modules at /node_modules
// (so the renderer's ../../node_modules/… paths resolve, as they do under file:// in Electron).
app.get("/", (_req, res) => res.sendFile(path.join(ROOT, "src", "renderer", "index.html")));

// ---------- API ----------

const api = express.Router();
api.use(express.json({ limit: "20mb" }));

api.get("/settings", async (req, res) => {
  if (!req.guest) await readerFlags(req.acct);
  res.json(settingsFor(req));
});

api.patch("/settings", (req, res) => {
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  let placesChanged = false;
  for (const [k, v] of Object.entries(req.body || {})) {
    if (k === "demoBook") {
      // The owner picks which of his books the demo shows; "" goes back to the built-in one.
      if (req.owner) state.shared.demoBook = safeBookName(v) || "";
    } else if (SHARED_KEYS.has(k)) {
      if (req.owner) state.shared[k] = v;
    } else if (k === "customStyle") u[k] = String(v ?? "").slice(0, 1500);
    // «Знаю це слово» (gloss.js): the words a reader knows, the newest last.
    else if (k === "glossKnown") u[k] = (Array.isArray(v) ? v : []).map((w) => String(w).slice(0, 60)).filter(Boolean).slice(-3000);
    // «Бібліотеки» in «Хочу прочитати» (want.js): the branches the reader picked, 5 at most, { lib, branch }.
    else if (k === "libraries") (u[k] = (Array.isArray(v) ? v : []).filter((x) => x && typeof x.lib === "string" && typeof x.branch === "string").slice(0, 5).map((x) => ({ lib: x.lib.slice(0, 30), branch: x.branch.slice(0, 200) }))), (placesChanged = true);
    // «Мої книгарні» in «Хочу прочитати» (want.js): the shops the reader picked by name, 3 at most.
    else if (k === "shops") (u[k] = [...new Set((Array.isArray(v) ? v : []).filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim().slice(0, 80)))].slice(0, 5)), (placesChanged = true); // five shops (bot №85)
    // «Формати» in the same dialog (Max 2026-11-28, variant Б): web/places.js FORMATS codes.
    else if (k === "formats") (u[k] = ["paper", "epub", "pdf", "kindle", "audio", "app"].filter((c) => Array.isArray(v) && v.includes(c))), (placesChanged = true);
    // «Підсвітка» for new readers (tour.js): "due" from the start screen, "done" once seen; never back from "done".
    else if (k === "tour") u[k] = v === "done" || u.tour === "done" ? "done" : v === "due" ? "due" : u.tour ?? null;
    // «Налаштувати пошук» (home.js `sourcesHtml`): the blocks' order and the ones switched off, by key (a place, or
    // f:<owner>:<library> for a friend's).
    else if (k === "sources") {
      const keys = (l) => [...new Set((Array.isArray(l) ? l : []).filter((x) => typeof x === "string" && /^(free|buy|rent|libs|none|friends|f:[\w-]{1,40}:[\w-]{1,40})$/.test(x)))].slice(0, 60);
      u[k] = { order: keys(v?.order), off: keys(v?.off) };
    }
    // «Налаштувати головну» (home.js `homeSheet`, Max 2026-12-12): the home's blocks in the reader's order and the ones
    // switched off; a key the order lacks takes its default.
    else if (k === "home") {
      const keys = (l) => [...new Set((Array.isArray(l) ? l : []).filter((x) => typeof x === "string" && /^(mine|want|ment|comm|topics|stat|diary|talks|lib|free)$/.test(x)).map((x) => (x === "stat" ? "diary" : x)))];
      u[k] = v ? { order: keys(v.order), off: keys(v.off) } : null;
    }
    // «Папки» in «Мої книжки» (folders.js): the reader's renames, order and moves; a book in one folder only.
    else if (k === "folders") u[k] = v ? folders.tidy(v) : null;
    // «Прибрати з «Читаю зараз»» (home.js `nowOff`, Max 2026-12-07): book -> when; the book is back once opened after it.
    else if (k === "nowOff") u[k] = Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {}).filter(([p, t]) => typeof p === "string" && p.length < 400 && Number.isFinite(t)).sort((a, b) => b[1] - a[1]).slice(0, 200));
    // «Інтервал» (phone-read.js, Max 2026-12-08): a number 1,2–2,2 by 0,1; the old words still pass.
    else if (k === "spacing") u[k] = Number.isFinite(v) ? Math.min(2.2, Math.max(1.2, Math.round(v * 10) / 10)) : ["tight", "normal", "loose"].includes(v) ? v : "normal";
    else if (USER_KEYS.has(k) && k !== "positions") u[k] = v;
  }
  // The shops and branches are the site's (Max 2026-11-28: one choice for the site and the reader): sent there at once.
  if (placesChanged && !req.guest) (u.placesAt = Date.now()), sendPlaces(req.acct);
  if (!req.guest || req.share) saveState();
  res.json(settingsFor(req));
});
function sendPlaces(acct) {
  const u = userState(acct);
  const key = state.accounts[acct]?.key;
  if (!key) return;
  fetch(`${WEB_URL}/api/reader-places`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: acct, key, shops: u.shops || [], libs: u.libraries || [], formats: u.formats || [], at: u.placesAt }), signal: AbortSignal.timeout(10000) }).catch((e) => console.error(`reader-places ${acct}: ${e.message}`));
}
// The site's choice when it is newer than ours (set on the site's /settings/places), into the account's settings.
function takePlaces(acct, p) {
  const u = userState(acct);
  if (!p || !(p.at > (u.placesAt || 0))) return false;
  u.shops = (p.shops || []).slice(0, 5);
  u.libraries = (p.libs || []).slice(0, 5);
  if (Array.isArray(p.formats)) u.formats = p.formats.slice(0, 6);
  u.placesAt = p.at;
  saveState();
  return true;
}

// Seconds of reading since the last report, per book (reading-time.js; sendBeacon sends text/plain).
api.post("/reading", express.text({ limit: "16kb" }), (req, res) => {
  let body = req.body;
  if (typeof body === "string") try { body = JSON.parse(body); } catch { body = null; }
  const books = body?.books;
  if (!books || typeof books !== "object" || Array.isArray(books)) return res.status(400).json({ error: "bad request" });
  if (body.ui) req.owner ? recordUiMax(body.ui) : recordUi(req.guest ? "guest" : req.acct, body.ui);
  if (body.ui && !req.guest) recordWords(!!req.owner, body.ui), recordLooks(req.acct, body.ui);
  if (req.guest) return (body.ui && saveState(), res.json({ ok: true }));
  const clean = {};
  for (const [name, sec] of Object.entries(books).slice(0, 20)) if (name && name.length <= 500 && Number.isFinite(sec) && sec > 0) clean[name.replace(/#reflow$/, "")] = (clean[name.replace(/#reflow$/, "")] || 0) + Math.min(sec, body.at ? 3600 : 600);
  const dev = deviceOf(req.get("user-agent"));
  recordReading(req.acct, clean, Number(body.at) || 0, dev, body.off && typeof body.off === "object" ? body.off : null);
  // The device the reader last used (Max 2026-11-20, «Адмінка»): the one that reports while the page is open.
  if (!body.at && state.accounts[req.acct]) state.accounts[req.acct].dev = dev;
  saveState();
  res.json({ ok: true });
});
// «Адмінка» (Max 2026-11-20: «адмінстатистику читалки прямо в читалці … щоб воно не відправляло на сайт»): the
// owner's page in the panel (home.js, admin-view.js) with what the site's /admin/reader shows, from collectStats.
// The site put its catalog titles on readers' files; here a title comes from the reader's own library (a
// correction, else the file's metadata in the library cache). The cost of one selected word by day, from `ai`.
function adminTitles() {
  const caches = new Map();
  return (acct, name) => {
    if (!acct || !name) return "";
    const own = bookInfo(acct, name).title;
    if (own) return own;
    const lib = libs.get(acct) || (state.accounts[acct] || acct === OWNER_ID ? libOf(acct) : null);
    if (!lib) return "";
    if (lib.meta.bookMeta?.[name]?.title) return lib.meta.bookMeta[name].title;
    if (!caches.has(acct)) {
      let c = {};
      try {
        c = JSON.parse(fs.readFileSync(lib.cache, "utf8"));
      } catch {}
      caches.set(acct, c);
    }
    return caches.get(acct)[bookFile(lib, name)]?.meta?.title || "";
  };
}
api.get("/admin", async (req, res, next) => {
  if (!req.owner) return res.status(403).json({ error: "owner" });
  try {
    const s = await collectStats();
    const title = adminTitles();
    for (const u of s.users) u.lastTitle = title(u.id, u.lastBook);
    for (const r of [...s.reading, ...s.stops.books]) r.title ||= title(r.id, r.book);
    for (const r of s.gone.rows) r.title ||= title(r.acct, r.book);
    const days = state.stats?.days || {};
    s.wordCost = {};
    for (const w of s.words) {
      const ai = days[w.day]?.ai || {};
      s.wordCost[w.day] = ["word", "wordahead"].reduce((a, f) => a + Object.values(ai[f] || {}).reduce((b, m) => b + (m.cost || 0), 0), 0);
    }
    delete s.books; // the owner's own files, not shown
    delete s.wishes;
    s.ui = s.ui.map(({ who, who7, ...r }) => r); // the accounts are only for «Функції», counted above
    res.json(s);
  } catch (err) {
    next(err);
  }
});
api.post("/admin/off", (req, res) => (req.owner ? switchOff(req, res) : res.status(403).json({ error: "owner" })));

// «Статистика» (Max 2026-11-19: «трохи візуалізувати мій journey as a reader», simple, from what we know): since when
// the reader is here, explanations asked (the day counts from 2026-10-14: «Пояснити», «Запитати», follow-ups,
// translations), words the «Словничок» explained (from 2026-11-19), and per book the kept explanations, translations
// and notes, when it was finished; by month what was asked and noted, and every book read in it (Max 2026-11-19:
// «читав 11 книг не означає прочитано»): a minute of it on a day (from 2026-11-04), a note or explanation, finished. Titles and covers the page has.
// «Хочу прочитати» (Max 2026-11-24, in place of Scratchpad): the account's want shelf on the site, with where to get each
// book (the site's POST /api/reader-want). A minute's copy per account, so going back and forth asks once.
// «Бібліотеки» (Max 2026-11-25): the branches the reader picked (settings `libraries`) go along; the site answers which
// of them hold each book (`lib`) and how many books it is still asking the libraries about (`libs.unchecked`).
// «Мої книгарні» (Max 2026-11-26): each book's `stock` by shop name and the shops' kinds (`shops`) come with every
// answer; the page picks the reader's own (settings `shops`, sent back as `myShops`) itself.
// «Полиці друзів» (Max 2026-11-27, variant A of canvas H7RtPE5ytNgCN2uEt22xD7): each book carries `shelves`, the
// friends' shelves the reader added that hold it (server/shelves.js `index`), worked out here on every answer.
const wantKept = new Map(); // acct -> { at, books, libs, shops, picks }
api.get("/want", guestsCannot("Без входу списку немає."), async (req, res) => {
  const key = state.accounts[req.acct]?.key;
  if (!key) return res.json({ books: [] });
  let picks = userState(req.acct).libraries || [];
  const kept = wantKept.get(req.acct);
  let myFormats = userState(req.acct).formats || [];
  const same = kept && kept.picks === JSON.stringify(picks) && kept.formats === JSON.stringify(myFormats);
  let myShops = userState(req.acct).shops || [];
  // A book finished here leaves the list even while the site still has it as «Хочу прочитати» (Max 2026-11-27, bot
  // №84: «Прочитано» in the reader marks the site only once its form is sent).
  const done = userState(req.acct).finished || {};
  const onShelves = shelves.index(req.acct, accountName);
  // Books asked for on a mention's card that the catalog doesn't have (yet): `local`, after the site's.
  const own = (userState(req.acct).wantNew || []).map((e) => ({ title: e.t, author: e.a, local: true, lang: "", href: "" }));
  const unread = (books) => [...(books || []).filter((b) => !(b?.mine && done[b.mine])).map((b) => ((l) => (l.length ? { ...b, shelves: l } : b))(onShelves(b))), ...own];
  if (same && Date.now() - kept.at < 60000 && !req.query.again) return res.json({ books: unread(kept.books), libs: kept.libs, shops: kept.shops, picks, myShops, myFormats });
  try {
    const r = await fetch(`${WEB_URL}/api/reader-want`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: req.acct, key, libs: picks, shops: myShops, formats: myFormats, placesAt: userState(req.acct).placesAt || 0 }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`site ${r.status}`);
    const { books, libs = null, shops = {}, places } = await r.json();
    // Chosen on the site since: the site's answer already used it.
    if (takePlaces(req.acct, places)) (picks = userState(req.acct).libraries), (myShops = userState(req.acct).shops), (myFormats = userState(req.acct).formats || []);
    if (wantKept.size > 500) wantKept.delete(wantKept.keys().next().value);
    wantKept.set(req.acct, { at: Date.now(), books, libs, shops, picks: JSON.stringify(picks), formats: JSON.stringify(myFormats) });
    res.json({ books: unread(books), libs, shops, picks, myShops, myFormats });
  } catch (err) {
    console.error(`reader-want ${req.acct}:`, err.message);
    if (kept && same) return res.json({ books: unread(kept.books), libs: kept.libs, shops: kept.shops, picks, myShops, myFormats });
    res.status(502).json({ error: "Сайт не відповів. Спробуйте ще раз." });
  }
});

// «Спільнота» on the home (Max 2026-12-13, «книжки, які читають інші»): other readers' «Читаю» on the site, newest
// first, minus the books on one's own shelf (the site's POST /api/reader-community). Two minutes' copy per account;
// the last one when the site doesn't answer.
const communityKept = new Map(); // acct -> { at, data }
api.get("/community", guestsCannot("Без входу тут порожньо."), async (req, res) => {
  const key = state.accounts[req.acct]?.key;
  if (!key) return res.json({ books: [] });
  const kept = communityKept.get(req.acct);
  if (kept && Date.now() - kept.at < 2 * 60 * 1000) return res.json(kept.data);
  try {
    const r = await fetch(`${WEB_URL}/api/reader-community`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: req.acct, key }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`site ${r.status}`);
    const data = await r.json();
    if (communityKept.size > 500) communityKept.delete(communityKept.keys().next().value);
    communityKept.set(req.acct, { at: Date.now(), data });
    res.json(data);
  } catch (err) {
    console.error(`reader-community ${req.acct}:`, err.message);
    if (kept) return res.json(kept.data);
    res.status(502).json({ error: "Сайт не відповів. Спробуйте ще раз." });
  }
});

// The search on «Хочу прочитати» (bot №59): the books on the account's site shelf that are not wanted (read, reading,
// abandoned) by their page, so a found book says so before a tap; siteShelf's 10 minutes.
api.get("/want/shelf", guestsCannot("Без входу списку немає."), async (req, res) => {
  const books = await siteShelf(req.acct);
  res.json({ shelf: Object.fromEntries((books || []).filter((b) => b.s && b.s !== "want" && b.href).map((b) => [b.href, b.s])) });
});

// «Полиці» (Max 2026-11-27, variant A of canvas H7RtPE5ytNgCN2uEt22xD7; server/shelves.js, page src/renderer/shelves.js):
// shelves of paper books (home, office, a friend's) made from photos or a pasted list, shared by a link /p/<key>; the
// shelves a reader added show in «Хочу прочитати» («Полиці друзів»). Photos: Sonnet, SHELF_PHOTOS_ACCOUNT a reader a
// day, SHELF_PHOTOS_DAY for all (Telegram once), Max none; a list: Haiku, SHELF_LISTS_ACCOUNT a day. Stats day
// `shelves` { photos, lists, cost, accts }. A shelf's first books and every «Стежити» mail + Telegram Max.
const SHELF_PHOTOS_ACCOUNT = 30;
const SHELF_PHOTOS_DAY = 300;
const SHELF_LISTS_ACCOUNT = 20;
const shelves = new (require("./shelves").Shelves)({ dir: ACCOUNTS_DIR, dataDir: DATA_DIR, apiKey: process.env.ANTHROPIC_API_KEY, find: catalogFind });
const shelfDay = () => {
  const day = statsDay();
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  return (d.shelves ??= { photos: 0, lists: 0, cost: 0, accts: {} });
};
// Books on own shelves that the catalog lacked (Max 2026-11-28, «ставити в чергу додавання в каталог»): every 3 minutes,
// and soon after books are added, five of one account go to the site's /api/reader-shelfbooks, which looks for them
// again and outside (book.ua, Google Books, Open Library; no AI) and adds the ones it finds to the catalog; they take
// their page and cover here. Not found = asked again in a month (shelves.js `RETRY_MS`). The site caps new books a
// day (60 a reader, 200 for all). Status: GET /agent/shelf-fill.
const shelfFillState = { runs: 0, found: 0, none: 0, errors: 0, last: null, lastError: "" };
let shelfFillBusy = false;
let shelfFillNext = 0; // the account to start from, in turn
async function shelfFill() {
  if (shelfFillBusy || !WEB_URL) return;
  shelfFillBusy = true;
  try {
    let accts = [];
    try {
      accts = fs.readdirSync(ACCOUNTS_DIR).filter((id) => state.accounts[id]?.key && fs.existsSync(path.join(ACCOUNTS_DIR, id, "shelves.json")));
    } catch {}
    for (let i = 0; i < accts.length; i++) {
      const acct = accts[(shelfFillNext + i) % accts.length];
      const list = shelves.waiting(acct, 5);
      if (!list.length) continue;
      shelfFillNext = (shelfFillNext + i + 1) % accts.length;
      const r = await fetch(`${WEB_URL}/api/reader-shelfbooks`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: acct, key: state.accounts[acct].key, books: list.map((b) => ({ t: b.t, a: b.a })) }), signal: AbortSignal.timeout(120000) });
      const a = await r.json().catch(() => ({}));
      if (!Array.isArray(a.books)) throw new Error(`site ${r.status}`);
      const found = shelves.filled(acct, list.map((b, j) => ({ ...b, r: a.books[j] })));
      shelfFillState.runs++;
      shelfFillState.found += found;
      shelfFillState.none += a.books.filter((x) => x?.none).length;
      shelfFillState.last = new Date().toISOString();
      break;
    }
  } catch (err) {
    shelfFillState.errors++;
    shelfFillState.lastError = String(err.message || err).slice(0, 200);
  } finally {
    shelfFillBusy = false;
  }
}
setInterval(shelfFill, 3 * 60 * 1000).unref();
setTimeout(shelfFill, 60 * 1000).unref();
const noShelves = guestsCannot("Без входу полиць немає.");
const shelfWho = (acct) => `${accountName(acct)}${state.accounts[acct]?.username ? ` (https://chytai.org.ua/@${state.accounts[acct].username})` : ""}`;
// Links a reader passes on name the public address (the app itself runs on chytai.fly.dev).
const publicOrigin = (req) => (READER_DOMAIN ? `https://${READER_DOMAIN}` : `${req.protocol === "https" || req.headers["x-forwarded-proto"] === "https" ? "https" : "http"}://${req.get("host")}`);
const shelfUrl = (req, key) => `${publicOrigin(req)}/p/${key}`;
// The owner's words as others see them: no Russian paragraphs (Max 2026-11-23, as notes on the site).
const shelfAbout = (s) => String(s.about || "").split(/\n{2,}/).filter((p) => !/[ыэъё]/i.test(p)).join("\n\n");
const shelfBooks = (s) => s.books.map((b) => ({ t: b.t, a: b.a, h: b.h, c: b.c }));
const shelfFail = (res, err) => res.status(err.status || 500).json({ error: err.status ? err.message : "Не вийшло." });
const shelfSeen = (s) => Object.entries(s.seen || {}).filter(([id]) => state.accounts[id]).sort((x, y) => y[1] - x[1]).map(([id]) => ({ id, name: accountName(id), username: state.accounts[id]?.username || "" }));
// One's own library whole (books, about, link, who follows; «Мої книжки» draws it) and the friends' ones, each with
// three covers for the row. `mine` stays a list of one for pages loaded before 2026-11-30.
api.get("/shelves", noShelves, (req, res) => {
  const { mine } = shelves.load(req.acct);
  const s = mine[0];
  res.json({
    lib: s ? { id: s.id, about: s.about || "", books: shelfBooks(s), link: s.key ? shelfUrl(req, s.key) : "", seen: shelfSeen(s) } : null,
    mine: mine.map((s) => ({ id: s.id, name: s.name, n: s.books.length, covers: s.books.filter((b) => b.c).slice(0, 3).map((b) => b.c), seen: Object.keys(s.seen || {}).filter((id) => state.accounts[id]).length })),
    follows: shelves.followed(req.acct).map(({ o, id, shelf }) => ({ o, id, name: shelf.name, who: accountName(o), n: shelf.books.length, covers: shelf.books.filter((b) => b.c).slice(0, 3).map((b) => b.c) })),
  });
});
api.post("/shelves", noShelves, (req, res) => {
  try {
    res.json({ shelf: shelves.create(req.acct) });
  } catch (err) {
    shelfFail(res, err);
  }
});
// One's own shelf whole: its books, its link, who added it.
api.get("/shelves/:id", noShelves, (req, res) => {
  const { s } = shelves.own(req.acct, req.params.id);
  if (!s) return res.status(404).json({ error: "Бібліотеки немає." });
  res.json({ shelf: { id: s.id, name: s.name, about: s.about || "", books: shelfBooks(s), link: s.key ? shelfUrl(req, s.key) : "", seen: shelfSeen(s) } });
});
api.patch("/shelves/:id", noShelves, (req, res) => {
  const was = shelves.own(req.acct, req.params.id).s?.books.length || 0;
  const before = shelves.own(req.acct, req.params.id).s?.about || "";
  const r = shelves.change(req.acct, req.params.id, { about: req.body?.about, add: req.body?.add, drop: req.body?.drop, dropBooks: req.body?.dropBooks });
  if (!r) return res.status(404).json({ error: "Бібліотеки немає." });
  if (r.added && r.shelf.books.some((b) => !b.h)) setTimeout(shelfFill, 5000).unref();
  // The owner's words under the name are written by a reader: Max hears of them (not of his own).
  if ((r.shelf.about || "") !== before && r.shelf.about && req.acct !== OWNER_ID) alertOwner("Опис домашньої бібліотеки в Читалці", `${shelfWho(req.acct)} написав(ла) про свою домашню бібліотеку:\n\n${r.shelf.about}`);
  // A shelf's first books are a new thing a reader made: Max hears of it (not of his own).
  if (!was && r.shelf.books.length && req.acct !== OWNER_ID) alertOwner("Домашня бібліотека в Читалці", `${shelfWho(req.acct)} додав(ла) книжки в домашню бібліотеку: ${r.shelf.books.length} кн.\n\n${r.shelf.books.slice(0, 8).map((b) => `${b.t}${b.a ? ` — ${b.a}` : ""}`).join("\n")}`);
  res.json({ ok: true, n: r.shelf.books.length, added: r.added });
});
api.delete("/shelves/:id", noShelves, (req, res) => res.json({ ok: shelves.remove(req.acct, req.params.id) }));
api.post("/shelves/:id/share", noShelves, (req, res) => {
  const key = shelves.share(req.acct, req.params.id, !!req.body?.fresh);
  return key ? res.json({ link: shelfUrl(req, key) }) : res.status(404).json({ error: "Бібліотеки немає." });
});
api.delete("/shelves/:id/seen/:who", noShelves, (req, res) => res.json({ ok: shelves.kick(req.acct, req.params.id, req.params.who) }));
// A photo of a shelf (JPEG/PNG body) or a pasted list ({ text }): the books read, each found in the catalog.
api.post("/shelves-read", noShelves, (req, res, next) => aiBudget(req, res, next), express.raw({ type: ["image/*", "application/octet-stream"], limit: "8mb" }), async (req, res) => {
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "Розпізнавання зараз не працює." });
  const photo = Buffer.isBuffer(req.body) && req.body.length > 100;
  const text = photo ? "" : String(req.body?.text || "").slice(0, 40000);
  if (!photo && text.trim().length < 3) return res.status(400).json({ error: "Немає ні фото, ні списку." });
  const z = shelfDay();
  const mineN = (z.accts[req.acct] ??= { photos: 0, lists: 0 });
  if (!req.owner) {
    if (photo && mineN.photos >= SHELF_PHOTOS_ACCOUNT) return res.status(429).json({ error: "На сьогодні фото досить. Завтра можна ще." });
    if (photo && z.photos >= SHELF_PHOTOS_DAY) {
      if (!z.told) (z.told = true), saveState(), telegram(`Полиці: сьогодні вже ${SHELF_PHOTOS_DAY} фото, решта завтра.`);
      return res.status(429).json({ error: "На сьогодні фото досить. Завтра можна ще." });
    }
    if (!photo && mineN.lists >= SHELF_LISTS_ACCOUNT) return res.status(429).json({ error: "На сьогодні списків досить. Завтра можна ще." });
  }
  try {
    const mediaType = /png/.test(req.get("content-type") || "") ? "image/png" : "image/jpeg";
    const r = photo ? await shelves.readPhoto(req.body, mediaType) : await shelves.readList(text);
    photo ? (z.photos++, mineN.photos++) : (z.lists++, mineN.lists++);
    z.cost = Math.round((z.cost + r.cost) * 10000) / 10000;
    saveState();
    res.json({ books: await shelves.match(r.books) });
  } catch (err) {
    res.status(502).json({ error: describeError(err) });
  }
});
// A shelf by its link: what the page shows before «Стежити».
api.get("/shelf/:key", noShelves, (req, res) => {
  const hit = shelves.open(req.params.key);
  if (!hit) return res.status(404).json({ error: "Такої бібліотеки немає. Можливо, посилання вже змінили." });
  res.json({ o: hit.o, id: hit.id, name: hit.shelf.name, about: hit.o === req.acct ? hit.shelf.about || "" : shelfAbout(hit.shelf), who: accountName(hit.o), books: shelfBooks(hit.shelf), own: hit.o === req.acct, on: !!hit.shelf.seen?.[req.acct] });
});
api.post("/shelf/:key/follow", noShelves, (req, res) => {
  let hit;
  try {
    hit = shelves.follow(req.acct, req.params.key);
  } catch (err) {
    return shelfFail(res, err);
  }
  if (!hit) return res.status(404).json({ error: "Такої бібліотеки немає. Можливо, посилання вже змінили." });
  if (!hit.own && !hit.already && req.acct !== OWNER_ID) alertOwner("Бібліотека друга в Читалці", `${shelfWho(req.acct)} стежить за домашньою бібліотекою читача ${shelfWho(hit.o)} (${hit.shelf.books.length} кн.).`);
  res.json({ ok: true, o: hit.o, id: hit.id });
});
// «Папки» in «Мої книжки» (Max 2026-12-02, variant Б of canvas 8x6c9DMNExYh492FC9Ys3H; server/folders.js, page
// src/renderer/folders.js; for everyone signed in): POST { mode, books: [{ p, t, a }], name }. `sort` = Claude puts the whole shelf
// into folders (Sonnet, ~2¢), kept as settings `folders`; `place` = books in no folder yet go into the ones there are
// (Haiku); `pick` = the books that fit a new folder's words (Haiku), nothing kept until the reader saves it.
// FOLDERS_ACCOUNT calls a reader a day, FOLDERS_DAY for all (Telegram once), Max none; stats day `folders` { n, cost, accts }.
const folders = require("./folders");
const FOLDERS_ACCOUNT = 30;
const FOLDERS_DAY = 600;
const folderDay = () => {
  const day = statsDay();
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  return (d.folders ??= { n: 0, cost: 0, accts: {} });
};
const folderId = () => crypto.randomBytes(4).toString("hex");
api.post("/folders", guestsCannot("Без входу папок немає."), (req, res, next) => aiBudget(req, res, next), async (req, res) => {
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "Папки зараз не працюють." });
  const mode = String(req.body?.mode || "");
  const books = (Array.isArray(req.body?.books) ? req.body.books : []).map((b) => ({ p: String(b?.p || "").slice(0, 500), t: String(b?.t || "").slice(0, 300), a: String(b?.a || "").slice(0, 200) })).filter((b) => b.p && b.t).slice(0, folders.BOOKS_MAX);
  if (!["sort", "place", "pick"].includes(mode) || !books.length) return res.status(400).json({ error: "Немає книжок." });
  const z = folderDay();
  if (!req.owner) {
    if ((z.accts[req.acct] || 0) >= FOLDERS_ACCOUNT) return res.status(429).json({ error: "На сьогодні досить. Завтра можна ще." });
    if (z.n >= FOLDERS_DAY) {
      if (!z.told) (z.told = true), saveState(), telegram(`Папки: сьогодні вже ${FOLDERS_DAY} запитів, решта завтра.`);
      return res.status(429).json({ error: "На сьогодні досить. Завтра можна ще." });
    }
  }
  const u = userState(req.acct);
  try {
    let r;
    if (mode === "sort") {
      r = await folders.sort(process.env.ANTHROPIC_API_KEY, books, req.body?.n ?? u.folders?.n);
      u.folders = { list: r.folders.map((f) => ({ id: folderId(), ...f })), at: Date.now(), n: r.n };
    } else if (mode === "place") {
      const have = u.folders?.list || [];
      if (!have.length) return res.status(409).json({ error: "Папок ще немає." });
      const inside = new Set(have.flatMap((f) => f.books));
      const fresh = books.filter((b) => !inside.has(b.p));
      const titles = new Map(books.map((b) => [b.p, b.t]));
      if (fresh.length) {
        r = await folders.place(process.env.ANTHROPIC_API_KEY, have, fresh, (p) => titles.get(p) || "");
        for (const [p, i] of Object.entries(r.place)) have[i].books.push(p);
        u.folders.at = Date.now();
      }
    } else r = await folders.pick(process.env.ANTHROPIC_API_KEY, String(req.body?.name || ""), books);
    if (r) {
      z.n++;
      z.accts[req.acct] = (z.accts[req.acct] || 0) + 1;
      z.cost = Math.round((z.cost + r.cost) * 10000) / 10000;
    }
    saveState();
    res.json(mode === "pick" ? { books: r.books } : { folders: u.folders });
  } catch (err) {
    console.error(`folders ${mode} ${req.acct}:`, err.message);
    res.status(502).json({ error: describeError(err) });
  }
});

// A friend's shelf the reader added: its books; «Прибрати» takes it off.
api.get("/shelves/of/:o/:id", noShelves, (req, res) => {
  const s = shelves.friend(req.acct, req.params.o, req.params.id);
  if (!s) return res.status(404).json({ error: "Цієї бібліотеки у вас уже немає." });
  res.json({ shelf: { o: req.params.o, id: s.id, name: s.name, about: shelfAbout(s), who: accountName(req.params.o), books: shelfBooks(s) } });
});
api.delete("/shelves/of/:o/:id", noShelves, (req, res) => {
  shelves.unfollow(req.acct, req.params.o, req.params.id);
  res.json({ ok: true });
});

// The library branches one may pick for «Бібліотеки» (the site's GET /api/reader-libraries), an hour's copy.
let libList = null;
api.get("/want/libraries", guestsCannot("Без входу списку немає."), async (req, res) => {
  if (libList && Date.now() - libList.at < 3600000) return res.json({ libs: libList.libs });
  try {
    const r = await fetch(`${WEB_URL}/api/reader-libraries`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`site ${r.status}`);
    const { libs } = await r.json();
    libList = { at: Date.now(), libs };
    res.json({ libs });
  } catch (err) {
    console.error("reader-libraries:", err.message);
    if (libList) return res.json({ libs: libList.libs });
    res.status(502).json({ error: "Сайт не відповів. Спробуйте ще раз." });
  }
});

// «Що нового» (Max 2026-11-30, bot №102): the reader's own file server/news.md (Max 2026-12-02: the reader's and the
// site's changes apart, one line a day), «## Грудень 2026» headings and «- 02.12 · …» lines; read again when it changes.
const NEWS_FILE = path.join(__dirname, "news.md");
const NEWS_MONTHS = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
let newsKept = { mtime: 0, rows: [] };
function newsRows() {
  const mtime = fs.statSync(NEWS_FILE).mtimeMs;
  if (mtime === newsKept.mtime) return newsKept.rows;
  const rows = [];
  let year = 0;
  for (const line of fs.readFileSync(NEWS_FILE, "utf8").replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    const h = line.match(/^##\s+(\S+)\s+(\d{4})/);
    if (h && NEWS_MONTHS.includes(h[1])) { year = +h[2]; continue; }
    const m = line.match(/^-\s+(\d\d)\.(\d\d)\s+·\s+(.+)$/);
    if (!m || !year) continue;
    const t = m[3].replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
    rows.push({ day: `${year}-${m[2]}-${m[1]}`, t: t[0].toUpperCase() + t.slice(1) });
  }
  newsKept = { mtime, rows: rows.slice(0, 300) };
  return newsKept.rows;
}
api.get("/news", guestsCannot("Без входу цього немає."), (req, res) => {
  try {
    res.json({ rows: newsRows() });
  } catch (err) {
    console.error("news:", err.message);
    res.status(500).json({ error: "Не вдалося. Спробуйте ще раз." });
  }
});

api.get("/journey", guestsCannot("Без входу статистики немає."), (req, res) => {
  const acct = req.acct;
  const u = state.users[acct] || {};
  const months = {};
  const month = (key) => (months[key] ??= { explains: 0, notes: 0, words: 0, sec: 0, pages: 0, finished: [], read: new Set() });
  const books = {};
  const book = (name) => (books[name] ??= { explains: 0, translations: 0, notes: 0, sec: 0, pages: 0, finishedAt: 0 });
  const pace = paceOf(acct);
  let explains = 0, words = 0, sec = 0, pages = 0, first = state.accounts[acct]?.since || 0;
  for (const [day, d] of Object.entries(state.stats?.days || {})) {
    // Seconds of reading (from 2026-11-04; Max 2026-11-19 by the bot: minutes in place of the «Словничок» words) and
    // pages (from 2026-12-12; a paper book's time is its pages × pace: countPages).
    for (const [name, r] of Object.entries(dayReading(d, acct, pace))) {
      if (r.sec >= 60 || r.pages) month(day.slice(0, 7)).read.add(name);
      book(name).sec += r.sec;
      book(name).pages += r.pages;
      month(day.slice(0, 7)).sec += r.sec;
      month(day.slice(0, 7)).pages += r.pages;
      sec += r.sec;
      pages += r.pages;
    }
    const n = d.users?.[acct] || 0;
    const w = d.looks?.[acct] || 0;
    if (!n && !w) continue;
    explains += n;
    words += w;
    month(day.slice(0, 7)).explains += n;
    month(day.slice(0, 7)).words += w;
    const at = new Date(`${day}T12:00:00Z`).getTime();
    if (!first || at < first) first = at;
  }
  for (const r of store.items.tally(acct)) {
    if (r.at > 0) month(statsDay(r.at).slice(0, 7)).read.add(r.book);
    if (r.kind === "notes") {
      book(r.book).notes++;
      if (r.at > 0) month(statsDay(r.at).slice(0, 7)).notes++;
    } else if (r.mode === "translate") book(r.book).translations += r.turns || 1;
    else book(r.book).explains += r.turns || 1;
  }
  for (const [name, at] of Object.entries(u.finished || {})) {
    if (!(at > 0)) continue;
    book(name).finishedAt = at;
    month(statsDay(at).slice(0, 7)).finished.push(name);
    month(statsDay(at).slice(0, 7)).read.add(name);
  }
  // The last seven days (the desktop home's month card): minutes read and explanations each day.
  const week = [6, 5, 4, 3, 2, 1, 0].map((i) => {
    const day = statsDay(Date.now() - i * 86400000);
    const d = state.stats?.days?.[day];
    const r = Object.values(dayReading(d, acct, pace));
    return { day, min: Math.round(r.reduce((a, x) => a + x.sec, 0) / 60), pages: r.reduce((a, x) => a + x.pages, 0), explains: d?.users?.[acct] || 0 };
  });
  res.json({ since: first, explains, words, minutes: Math.round(sec / 60), pages, pace, week, books, months: Object.keys(months).sort().reverse().map((m) => ({ month: m, ...months[m], read: [...months[m].read] })) });
});

// The phone unloaded the reader's page (web-bridge.js life; Max, 2026-11-11: «сторінку вивантажено (пам'ять)»).
// One row per unload in the day's stats, numbers only: what was on screen, how much the page held, whether the app
// was in the background. At most 20 an hour from one account or guest, 300 a day in all.
const goneSeen = new Map(); // who -> [hour, n]
api.post("/page-gone", express.text({ type: () => true, limit: "8kb" }), (req, res) => {
  res.status(204).end();
  let b = req.body;
  if (typeof b === "string") try { b = JSON.parse(b); } catch { b = null; }
  if (!b || typeof b !== "object" || !b.prev || typeof b.prev !== "object") return;
  const who = req.acct || "guest";
  const hour = Math.floor(Date.now() / 3600000);
  const seen = goneSeen.get(who);
  const n = seen?.[0] === hour ? seen[1] + 1 : 1;
  goneSeen.set(who, [hour, n]);
  if (goneSeen.size > 1000) goneSeen.clear();
  if (n > 20) return;
  const d = ((state.stats ??= { since: statsDay(), days: {} }).days[statsDay()] ??= { explains: 0, users: {}, guests: 0, models: {} });
  if ((d.gone ??= []).length >= 300) return;
  const monthAgo = statsDay(Date.now() - 30 * 86400000); // rows older than the admin page shows go
  for (const [k, old] of Object.entries(state.stats.days)) if (k < monthAgo && old.gone) delete old.gone;
  const p = b.prev;
  const num = (x, max = 1e6) => (Number.isFinite(Number(x)) ? Math.max(0, Math.min(max, Math.round(Number(x)))) : 0);
  const str = (x, max = 40) => String(x ?? "").slice(0, max);
  const app = b.app && typeof b.app === "object" ? b.app : null;
  d.gone.push({
    at: Date.now(),
    acct: req.acct || "",
    dev: deviceOf(req.get("user-agent")),
    // In the background: the app says so (killed while not active, or noticed within 3 s of coming back), else
    // the page was hidden when it last wrote its note.
    bg: app ? app.state !== "active" || num(app.active, 1e7) < 3 : !p.vis,
    view: str(p.view),
    book: req.acct ? str(p.book, 300) : "",
    books: num(p.books, 1e5),
    up: num(p.up), // seconds the page had lived
    hid: num(p.hid), // seconds it had been hidden
    quiet: num((Date.now() - num(p.at, 1e13)) / 1000), // seconds since its last note
    imgs: num(p.imgs, 1e5),
    imgMB: num(p.imgMB, 1e5),
    canvasMB: num(p.canvasMB, 1e5),
    nodes: num(p.nodes, 1e7),
    frames: num(p.frames, 1e3),
    heapMB: num(p.heapMB, 1e5),
    nav: str(b.nav, 12),
    app: app ? `${str(app.state, 12)} ${num(app.active, 1e7)}` : "",
    restored: !!b.restored,
    dpr: Number(b.screen?.dpr) || 0,
    mem: Number(b.screen?.mem) || 0,
  });
  console.log(`page gone: ${who} ${d.gone.at(-1).dev} ${d.gone.at(-1).view} bg=${d.gone.at(-1).bg}`);
  saveState();
});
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
// Which parts of a book the reader has been on (Max 2026-11-28, Хвильовий's «Повість про санаторійну зону»: a jump by
// the contents to the last of its three works, read to the end, marked the whole book read). `cov` in u.progress: 50
// slots of 2%. A place joins the slots behind it back to the nearest one seen, when that is at most 15% back (pages
// are sent together, a short story's page is 10%, an old place may come again from the offline queue); a longer jump
// marks only where it lands. A book with no `cov` yet counts as read up to its place.
const COV = 50;
const COV_BACK = 7; // slots: 14%
const covSlot = (pct) => Math.max(0, Math.min(COV - 1, Math.floor(pct / 2)));
function covered(prev, pct) {
  const had = typeof prev?.cov === "string" && prev.cov.length === COV;
  const s = had ? [...prev.cov] : Array.from({ length: COV }, (_, i) => (Number.isFinite(prev?.pct) && prev.pct > 0 && i <= covSlot(prev.pct) ? "1" : "0"));
  const at = covSlot(pct);
  let from = at;
  for (let i = at - 1; i >= Math.max(0, at - COV_BACK); i--) if (s[i] === "1") { from = i; break; }
  for (let i = from; i <= at; i++) s[i] = "1";
  return s.join("");
}
// The share of the book the reader has been on, 0–1.
function coverage(p) {
  if (!Number.isFinite(p?.pct)) return 0;
  if (typeof p.cov !== "string" || p.cov.length !== COV) return (covSlot(p.pct) + 1) / COV;
  return (p.cov.split("1").length - 1) / COV;
}
// The last page marks a book read by itself only when the reader has been on this much of it.
const AUTO_DONE_COVERAGE = 0.6;
// Which device a place came from (Max 2026-12-07, bot №37: read on the iPhone, opened on Android at Android's old
// place). `posAt[path]` = { at, dev, from }: when the place was taken, the page's own device id (web-bridge.js `DEV`)
// and the kind of device for the reader's words («Продовжуєте з iPhone»). A place sent late (the offline queue, a
// page woken after hours) carries its own `at`, and one older than another device's newer place is dropped, else the
// old phone's queue would take the reader back.
const LATE_MS = 2 * 60 * 1000;
function placeFrom(ua = "") {
  if (/iPad/.test(ua)) return "ipad";
  if (/iPhone|iPod/.test(ua)) return "iphone";
  if (/Android/.test(ua)) return "android";
  if (/ChytaiMac|Macintosh/.test(ua)) return "mac";
  return "computer";
}
function placeOf(u, bookPath) {
  const p = u.posAt?.[bookPath];
  return { cfi: u.positions?.[bookPath] || "", at: p?.at || 0, dev: p?.dev || "", from: p?.from || "" };
}
// The book opened now. A break before this opening (RECAP_GAP_DAYS, «Що було досі»: /api/recap/offer) is kept an
// hour in `u.recapGap`, since the book's file and its place come before the page asks.
function markOpened(req, u, name) {
  const now = Date.now();
  if (!req.guest && u.opened?.[name] && now - u.opened[name] >= RECAP_GAP_DAYS * 86400000) {
    u.recapGap ??= {};
    for (const [k, t] of Object.entries(u.recapGap)) if (now - t > 3600000) delete u.recapGap[k];
    u.recapGap[name] = now;
  }
  (u.opened ??= {})[name] = now;
}
api.get("/position", (req, res) => {
  const bookPath = String(req.query.path || "");
  if (!bookPath) return res.status(400).json({ error: "bad request" });
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  res.json({ ...placeOf(u, bookPath), pct: u.progress?.[bookPath.replace(/#reflow$/, "")]?.pct ?? null });
});
api.put("/position", (req, res) => {
  const { path: bookPath, cfi, pct, chapter, part, parts, snip } = req.body || {};
  if (typeof bookPath !== "string" || typeof cfi !== "string") return res.status(400).json({ error: "bad request" });
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  const name = bookPath.replace(/#reflow$/, "");
  const now = Date.now();
  const dev = typeof req.body.dev === "string" ? req.body.dev.slice(0, 40) : "";
  const sent = Number(req.body.at);
  const at = Number.isFinite(sent) && sent < now - LATE_MS && sent > now - 30 * 86400000 ? sent : now;
  const had = u.posAt?.[bookPath];
  if (at < now && had && had.at > at && had.dev !== dev) return res.json({ ok: true, older: true });
  u.positions ??= {};
  u.positions[bookPath] = cfi;
  if (!req.guest) (u.posAt ??= {})[bookPath] = { at, dev, from: placeFrom(req.get("user-agent")) };
  markOpened(req, u, name);
  if (!req.guest && !req.share) noteReadingNow(req.acct, name);
  if (u.setAside) delete u.setAside[name];
  // How far in and which chapter, for the home screen: the position itself is a CFI it cannot read.
  if (Number.isFinite(pct)) {
    const at = Math.max(0, Math.min(100, Math.round(pct)));
    (u.progress ??= {})[name] = { pct: at, cov: covered(u.progress[name], at), chapter: typeof chapter === "string" ? chapter.slice(0, 200) : "", ...(typeof snip === "string" && snip ? { snip: snip.slice(0, 80) } : {}), ...(Number.isInteger(part) && Number.isInteger(parts) && part > 0 && part <= parts && parts < 10000 ? { part, parts } : {}) };
  }
  if (!req.guest && !req.share && Number.isInteger(req.body.page) && Number.isInteger(req.body.pages)) countPages(req.acct, name, req.body.page, { pages: req.body.pages, step: PAGE_STEP.book, at, timed: true });
  if (!req.guest || req.share) saveState();
  res.json({ ok: true });
});

// ---------- Notes: passages a reader saved with "В нотатки", per person and per book ----------

const NOTE_TEXT_MAX = 4000;

api.get("/notes", (req, res) => {
  res.json({ notes: bookItems(req, "notes", String(req.query.path || "")) });
});

// Every note of this reader, for the home screen's Нотатки: { "<book>": [note, …] }.
api.get("/notes/all", (req, res) => {
  res.json({ books: allBookItems(req, "notes") });
});

// The panel's search goes past titles: the reader's notes and talks with Claude (server/search.js).
api.get("/search", (req, res) => {
  const q = String(req.query.q || "").slice(0, 200);
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  const mine = Object.fromEntries(store.KINDS.map((k) => [k, allBookItems(req, k)]));
  if (!req.guest) mine.mentions = Object.fromEntries(Object.entries(store.items.books(req.acct, "mentions")).map(([b, l]) => [b, l.filter(mentionShown).map(mentionOut)]));
  res.json({ hits: searchReader({ ...u, ...mine }, q) });
});

api.post("/notes", (req, res) => {
  const { path: bookPath, cfi, posKey, text, chapter } = req.body || {};
  if (typeof bookPath !== "string" || typeof cfi !== "string" || typeof text !== "string" || !text.trim()) {
    return res.status(400).json({ error: "bad request" });
  }
  const existing = bookItems(req, "notes", bookPath).find((n) => n.cfi === cfi);
  if (existing) return res.json({ note: existing });
  const note = {
    id: crypto.randomBytes(6).toString("hex"),
    cfi,
    posKey: typeof posKey === "string" ? posKey : bookPath,
    text: text.trim().slice(0, NOTE_TEXT_MAX),
    chapter: typeof chapter === "string" ? chapter.slice(0, 200) : "",
    comment: "",
    createdAt: Date.now(),
    // A quote from a paper book's page photo (paper.js), drawn as a quote among the notes.
    ...(req.body.quote === true ? { quote: true } : {}),
  };
  putBookItem(req, "notes", bookPath, note);
  if (!req.guest && (note.quote || !paper.NAME.test(bookPath))) tellQuotes(req.acct, bookPath);
  res.json({ note });
});

api.patch("/notes/:id", (req, res) => {
  const bookPath = String(req.query.path || "");
  const list = bookItems(req, "notes", bookPath);
  const note = list.find((n) => n.id === req.params.id);
  if (!note) return res.status(404).json({ error: "Нотатки немає." });
  if (typeof req.body?.comment === "string") note.comment = req.body.comment.slice(0, NOTE_TEXT_MAX);
  // A paper book's note is the reader's own words, so its text can be edited too (Max 2026-11-03).
  // So is a note an e-book reader wrote with «+ Нотатка» (cfi «mine:…», 2026-11-03).
  if ((paper.NAME.test(String(req.query.path || "")) || String(note.cfi).startsWith("mine:")) && typeof req.body?.text === "string" && req.body.text.trim()) note.text = req.body.text.trim().slice(0, NOTE_TEXT_MAX);
  // «Цитата» / «Не цитата» on a paper book's note (Max 2026-11-04).
  if (paper.NAME.test(String(req.query.path || "")) && typeof req.body?.quote === "boolean") {
    if (req.body.quote) note.quote = true;
    else delete note.quote;
  }
  // And its page (Max 2026-11-04: the page it was added on is usually right, not always).
  if (paper.NAME.test(String(req.query.path || "")) && req.body?.page !== undefined) {
    const n = Math.floor(Number(req.body.page));
    note.chapter = n > 0 && n < 100000 ? `стор. ${n}` : "";
  }
  saveBookItems(req, "notes", bookPath, list);
  if (!req.guest) tellQuotes(req.acct, bookPath);
  res.json({ note });
});

api.delete("/notes/:id", (req, res) => {
  const bookPath = String(req.query.path || "");
  saveBookItems(req, "notes", bookPath, bookItems(req, "notes", bookPath).filter((n) => n.id !== req.params.id));
  if (!req.guest) tellQuotes(req.acct, bookPath);
  res.json({ ok: true });
});

// Explanations and answers asked in a book, kept (Max 2026-11-03: «так само зберігати пояснення і відповіді
// для звичайних електронних», as for paper books): u.chats[book] = [{ id, cfi, posKey, mode, sel, chapter,
// turns: [{ q, a }], messages, model, at }]. Reopening the book brings the cards and the marks back; follow-ups
// go on from the kept talk. A guest's live only as long as the guest's session, like the guest's notes.
const BOOK_CHATS_MAX = 500;
api.get("/chats", (req, res) => {
  res.json({ chats: bookItems(req, "chats", String(req.query.path || "")) });
});
api.put("/chats/:id", (req, res) => {
  const { path: bookPath, posKey, mode, sel, chapter, turns, messages, model, at } = req.body || {};
  let { cfi } = req.body || {};
  // A question from «Розмови» (talks.js) has no passage: it goes at the reader's place in the book.
  if (req.body?.talks && !cfi && typeof bookPath === "string" && !req.guest) cfi = userState(req.acct).positions?.[bookPath] || bookItems(req, "chats", bookPath).at(-1)?.cfi || "";
  if (typeof bookPath !== "string" || !bookPath || typeof cfi !== "string" || !cfi || !/^[A-Za-z0-9_-]{4,40}$/.test(req.params.id) || !Array.isArray(turns) || !turns.length) {
    return res.status(400).json({ error: "bad request" });
  }
  const chat = {
    id: req.params.id,
    cfi: cfi.slice(0, 2000),
    posKey: typeof posKey === "string" ? posKey.slice(0, 2000) : bookPath,
    mode: mode === "translate" ? "translate" : "explain",
    sel: typeof sel === "string" ? sel.slice(0, 4000) : "",
    chapter: typeof chapter === "string" ? chapter.slice(0, 200) : "",
    turns: turns.slice(-50).map((t) => ({ q: String(t?.q || "").slice(0, 4000), a: String(t?.a || "").slice(0, 20000) })),
    messages: Array.isArray(messages) ? messages : null,
    model: typeof model === "string" ? model.slice(0, 80) : "",
    at: Number.isFinite(at) ? at : Date.now(),
  };
  // A long talk keeps its turns for reading, but no longer goes on from where it was.
  if (JSON.stringify(chat.messages || "").length > CHAT_BYTES) chat.messages = null;
  putBookItem(req, "chats", bookPath, chat, BOOK_CHATS_MAX);
  chatMentions(req, bookPath, chat);
  res.json({ ok: true });
});
// One explanation («Очистити розмову»), or with no id every one in the book (the panel's «Очистити»).
api.delete(["/chats/:id", "/chats"], (req, res) => {
  const bookPath = String(req.query.path || "");
  saveBookItems(req, "chats", bookPath, req.params.id ? bookItems(req, "chats", bookPath).filter((c) => c.id !== req.params.id) : []);
  unchatMentions(req, bookPath, req.params.id || "");
  res.json({ ok: true });
});

// An account deleted on the site takes its books, notes and positions with it (the site's privacy page
// promises that). Once a day the reader asks the site which of its accounts are gone. If the site says
// most of them are, something is wrong there, and nothing is deleted.
async function dropDeletedAccounts() {
  const ids = Object.keys(state.accounts).filter((id) => id !== OWNER_ID && ACCOUNT_ID.test(id));
  if (!ids.length) return;
  try {
    const res = await fetch(`${WEB_URL}/api/readers-gone`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }), signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`readers-gone ${res.status}`);
    const gone = ((await res.json()).gone || []).filter((id) => ids.includes(id));
    if (gone.length > 2 && gone.length > ids.length / 2) return console.error(`readers-gone: ${gone.length} of ${ids.length} accounts gone, not deleting`);
    for (const id of gone) {
      fs.rmSync(path.join(ACCOUNTS_DIR, id), { recursive: true, force: true });
      delete state.accounts[id];
      delete state.users[id];
      delete state.libs[id];
      if (state.glossOpus) delete state.glossOpus[id];
      store.items.dropAccount(id);
      for (const [t, sh] of Object.entries(state.shares)) if (sh.acct === id) delete state.shares[t];
      libs.delete(id);
      console.log(`account ${id} deleted on the site: its reader data is gone too`);
    }
    if (gone.length) saveState();
  } catch (err) {
    console.error("readers-gone:", err.message);
  }
}
setTimeout(dropDeletedAccounts, 60 * 1000).unref();
setInterval(dropDeletedAccounts, 24 * 3600 * 1000).unref();

// The site shows «Читати» on a book's page when the reader has its file here, so it gets each library's
// titles and authors (never the files) after every change, with the account's key from signing in.
const tellTimers = new Map();
function tellSite(id) {
  if (!state.accounts[id]?.key) return;
  clearTimeout(tellTimers.get(id));
  tellTimers.set(id, setTimeout(async () => {
    tellTimers.delete(id);
    try {
      // With each file's language, whether its title is only the file's name, and when it came: the site makes a
      // page for a book just uploaded that its catalog lacks (web/readerbooks.js).
      const lib = libOf(id);
      const added = lib.meta.added || {};
      const books = (await scanLibrary(lib)).map((b) => {
        const name = path.basename(b.path);
        const a = added[path.relative(lib.dir, b.path)] || added[name];
        return { name, title: b.title || "", authors: b.authors || [], lang: b.lang || "", fromName: !!b.fromName && !b.edited, gift: !!a?.gift, added: a?.at || 0 };
      });
      const res = await fetch(`${WEB_URL}/api/reader-library`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, key: state.accounts[id].key, books }), signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`reader-library ${res.status}`);
    } catch (err) {
      console.error(`reader-library ${id}:`, err.message);
    }
  }, 2000));
}

// Quotes go to the site, which shows one of them at random on the book's page (Max, 2026-11-06): a paper book's
// notes marked «Цитата», and an e-book's saved passages («Зберегти»; not a note the reader wrote, cfi «mine:»).
// Only the quoted words and the page; the whole list of the book each time, so a quote unmarked, edited or
// deleted (or the book gone) is gone there too. Sent a moment after the last change.
const quoteTimers = new Map();
const QUOTE_PAGE = /^стор\. (\d+)/;
function tellQuotes(acct, bookPath) {
  const name = String(bookPath || "").replace(/#reflow$/, "");
  if (!acct || !name || !state.accounts[acct]?.key) return;
  const k = `${acct}\t${name}`;
  clearTimeout(quoteTimers.get(k));
  quoteTimers.set(k, setTimeout(() => {
    quoteTimers.delete(k);
    sendQuotes(acct, name).catch((err) => console.error(`reader-quotes ${acct}:`, err.message));
  }, 2000));
}
function quotesOf(acct, name) {
  if (paper.NAME.test(name)) {
    if (!state.users[acct]?.paper?.[name]) return [];
    return store.items.list(acct, "notes", name).filter((n) => n.quote && n.text).map((n) => ({ id: n.id, text: n.text, page: Number(QUOTE_PAGE.exec(n.chapter || "")?.[1]) || 0 }));
  }
  return [name, `${name}#reflow`].flatMap((b) => store.items.list(acct, "notes", b)).filter((n) => n.text && !String(n.cfi).startsWith("mine:")).map((n) => ({ id: n.id, text: n.text, page: 0 }));
}
async function sendQuotes(acct, name) {
  const pb = paper.NAME.test(name) ? state.users[acct]?.paper?.[name] : null;
  const info = bookInfo(acct, name);
  const book = { name, title: info.title, authors: info.authors, href: pb?.href || "" };
  const res = await fetch(`${WEB_URL}/api/reader-quotes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: acct, key: state.accounts[acct].key, book, quotes: quotesOf(acct, name) }), signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status}`);
}
// The quotes kept before this went to the site, once (2: e-books' saved passages too).
setTimeout(async () => {
  if (store.meta.get("quotes:sent2")) return;
  try {
    const books = new Set(store.quoteBooks().map(({ acct, book }) => `${acct}\t${book.replace(/#reflow$/, "")}`));
    for (const k of books) {
      const [acct, name] = k.split("\t");
      if (state.accounts[acct]?.key) await sendQuotes(acct, name);
    }
    store.meta.set("quotes:sent2", new Date().toISOString());
  } catch (err) {
    console.error("reader-quotes (all):", err.message);
  }
}, 90 * 1000).unref();

// Once (Max 2026-12-05): «Оцінити книжку» marked Max's book read at 20% before the fix; only that very mark goes.
setTimeout(() => {
  if (store.meta.get("fix:unfinish-1205")) return;
  const name = "Володимир Куліш - Слово про будинок «Слово».epub";
  const u = state.users?.owner;
  if (u?.finished?.[name] === 1796498199420) {
    delete u.finished[name];
    saveState();
    console.log("fix: unfinished", name);
  }
  store.meta.set("fix:unfinish-1205", new Date().toISOString());
}, 20 * 1000).unref();

// «Читаю зараз» on the site follows the reader (Max, 2026-11-01: «Автоматом встановлювати Читаю зараз з
// читалки»): a book read here for a few minutes goes to the site once a day; the site puts it on «Читаю зараз»
// unless the account turned that off in its settings there or already has the book as «Прочитано».
// Five minutes of reading it today (reading-time.js's active seconds, `readBooks`), not a book only opened (Max
// 2026-11-27, bot №72); a paper book: five minutes of its page in use.
const NOW_AFTER = 5 * 60 * 1000;
// What the reader knows of a book without opening it: paper books, the free shelf, publishers' books.
function bookInfo(acct, name) {
  const pb = paper.NAME.test(name) ? state.users[acct]?.paper?.[name] : null;
  const info = pb ? { title: pb.title, author: pb.author } : freeShelf.find((f) => f.name === name) || prot.meta(name) || {};
  return { title: info.title || "", authors: Array.isArray(info.authors) ? info.authors : info.author ? [info.author] : [], paper: !!pb };
}
const readingSince = new Map(); // "acct\tbook" -> { from, last, told: day }
function noteReadingNow(acct, name) {
  if (!state.accounts[acct]?.key || !name) return;
  const key = `${acct}\t${name}`;
  const t = Date.now();
  let r = readingSince.get(key);
  if (!r || t - r.last > READ_GAP * 4) r = { from: t, last: t, told: r?.told };
  r.last = t;
  readingSince.set(key, r);
  const day = statsDay(t);
  if (r.told === day || t - r.from < NOW_AFTER) return;
  if (!paper.NAME.test(name) && (state.stats?.days?.[day]?.readBooks?.[acct]?.[name] || 0) * 1000 < NOW_AFTER) return;
  r.told = day;
  // Read again after «Позначити покинутою»: it is being read («Читаю» here; the site's reader-now does it there).
  const u = userState(acct);
  if (u.abandoned?.[name]) {
    delete u.abandoned[name];
    saveState();
  }
  const info = bookInfo(acct, name);
  const book = { name, title: info.title, authors: info.authors };
  fetch(`${WEB_URL}/api/reader-now`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: acct, key: state.accounts[acct].key, book }), signal: AbortSignal.timeout(20000) })
    .then((res) => res.ok || console.error(`reader-now ${acct}: ${res.status}`))
    .catch((err) => console.error(`reader-now ${acct}:`, err.message));
}
setInterval(() => {
  for (const [k, r] of readingSince) if (Date.now() - r.last > 24 * 3600 * 1000) readingSince.delete(k);
}, 3600 * 1000).unref();

// Chapters of publishers' protected books read here go to the site for the publishers' reports (reads.js).
const reads = require("./reads");
reads.init({ dataDir: DATA_DIR, webUrl: WEB_URL, keyOf: (id) => state.accounts[id]?.key, info: (name) => prot.meta(name), list: () => prot.metas() });

// ---------- Libraries: one per account, private to it ----------

// Where an account's books, PDF conversions and hand-set covers live, and its library's state
// (bookMeta: corrected titles, added: when each book came). The owner's is the one from before accounts.
const libs = new Map();
function libOf(id) {
  let lib = libs.get(id);
  if (lib) return lib;
  if (id === OWNER_ID) {
    lib = { id, dir: BOOKS_DIR, reflow: REFLOW_DIR, covers: path.join(DATA_DIR, "covers", "custom"), glossary: path.join(DATA_DIR, "glossary-own"), cache: path.join(DATA_DIR, "library-cache.json"), meta: state.shared };
  } else {
    const root = path.join(ACCOUNTS_DIR, id);
    lib = { id, dir: path.join(root, "books"), reflow: path.join(root, "reflow"), covers: path.join(root, "covers"), glossary: path.join(root, "glossary"), cache: path.join(root, "library-cache.json"), meta: (state.libs[id] ??= {}) };
  }
  for (const dir of [lib.dir, lib.reflow]) fs.mkdirSync(dir, { recursive: true });
  libs.set(id, lib);
  return lib;
}
const OWNER_LIB = libOf(OWNER_ID);

// Book names are the file names inside a library's folder; a name is never allowed to escape it.
function safeBookName(name) {
  const base = path.basename(String(name || "")).normalize("NFC");
  if (paper.NAME.test(base)) return base;
  if (!base || base.startsWith(".") || !BOOK_EXT.test(base)) return null;
  return base;
}
const bookFile = (lib, name) => path.join(lib.dir, name);

// A reader can correct a book's title and author in the library; the file and its metadata stay as
// they are, the correction lives in the library's bookMeta[name] = { title, authors }.
async function scanLibrary(lib) {
  const books = await library.scan([lib.dir], lib.cache);
  const meta = lib.meta.bookMeta || {};
  return books.map((b) => {
    const m = meta[path.relative(lib.dir, b.path)];
    return m ? { ...b, title: m.title || b.title, authors: m.authors?.length ? m.authors : b.authors, edited: true } : b;
  });
}

api.get("/library", async (req, res) => {
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  let books;
  if (req.guest) {
    const demo = guestBooks(req);
    const allowed = new Set(demo.map((d) => path.join(d.dir, d.name)));
    const scanned = await library.scan([...new Set(demo.map((d) => d.dir))], req.share ? libOf(req.share.acct).cache : path.join(DATA_DIR, "demo-cache.json"));
    books = scanned.filter((b) => allowed.has(b.path)).map((b) => ({ ...b, dir: path.dirname(b.path) }));
  } else {
    books = (await scanLibrary(req.lib)).map((b) => ({ ...b, dir: req.lib.dir }));
  }
  const positions = u.positions || {};
  const added = req.guest ? {} : req.lib.meta.added || {};
  const coverDir = req.guest ? null : req.lib.covers;
  const customs = new Map(coverDir && fs.existsSync(coverDir) ? fs.readdirSync(coverDir).map((f) => [f.split(".")[0], f]) : []);
  // Who added a book, as the library shows it: an account id since accounts, a name before.
  const who = (by) => (!by ? "" : by === req.acct ? req.user : state.accounts[by]?.name || (ACCOUNT_ID.test(by) ? accountName(by) : by));
  const list = books.map((b) => {
    const name = path.relative(b.dir, b.path);
    // «Прибрати з читання» hides the book from what you are reading until you open it again; the place is kept.
    const aside = !!u.setAside?.[name];
    const openedAt = aside ? 0 : u.opened?.[name] || 0;
    const progress = aside ? null : u.progress?.[name];
    const custom = customs.get(customCoverKey(name));
    return {
      ...b, dir: undefined, path: name, cloud: false, openedAt, aside, finished: !!u.finished?.[name], again: !!u.unfinished?.[name], abandoned: !!u.abandoned?.[name],
      started: !aside && !!(positions[name] || positions[`${name}#reflow`]),
      pct: progress ? progress.pct : null,
      chapter: progress?.chapter || "",
      part: progress?.part || 0, parts: progress?.parts || 0,
      // Who put the book in the library and when; books from before this was recorded have only the file's date.
      addedAt: added[name]?.at || b.mtime || 0,
      addedBy: who(added[name]?.by),
      // When a cover was set by hand, so the cover's address changes with it.
      coverAt: custom ? Math.round(fs.statSync(path.join(coverDir, custom)).mtimeMs) : 0,
      seen: !!(openedAt || aside || u.seen?.[name]) || (!!req.acct && added[name]?.by === req.acct),
    };
  });
  // «Вільна полиця»: everyone's, except the books this reader has a copy of. One taken from it (opened and
  // not put aside) is also among the reader's books, so it shows in «Продовжити» and the library.
  let free = [];
  if (!req.guest) {
    const own = new Set(list.map((b) => b.path));
    const shelf = new Map(freeShelf.map((f, i) => [f.name, { ...f, order: i }]));
    const scanned = await library.scan([FREE_DIR, FREE_VOLUME_DIR].filter((d) => fs.existsSync(d)), FREE_CACHE).catch(() => []);
    free = scanned
      .filter((b) => !notYet(path.basename(b.path)))
      .map((b) => {
        const name = path.basename(b.path);
        const m = shelf.get(name) || {};
        const progress = u.progress?.[name];
        const aside = !!u.setAside?.[name];
        return {
          ...b, path: name, cloud: false, free: true, group: m.group || "", order: m.order ?? 1e6,
          title: m.title || b.title, authors: m.authors?.length ? m.authors : b.authors, year: m.year || b.year,
          openedAt: aside ? 0 : u.opened?.[name] || 0, aside, finished: !!u.finished?.[name], again: !!u.unfinished?.[name], abandoned: !!u.abandoned?.[name],
          started: !aside && !!positions[name], pct: aside || !progress ? null : progress.pct, chapter: (!aside && progress?.chapter) || "", part: progress?.part || 0, parts: progress?.parts || 0,
          addedAt: u.taken?.[name] || 0, addedBy: "", coverAt: freeCover(name) ? Math.round(fs.statSync(freeCover(name)).mtimeMs) : 0, seen: true,
        };
      })
      .filter((b) => !own.has(b.path))
      .sort((x, y) => x.order - y.order || x.title.localeCompare(y.title, "uk"));
    list.push(...free.filter((b) => b.openedAt || b.started || (b.addedAt && !b.aside)));
    // A publisher's book shows among the reader's own once opened (from its page on the site).
    const pub = (await library.scan([prot.dir], path.join(DATA_DIR, "protected-cache.json")).catch(() => [])).filter((b) => !own.has(path.basename(b.path)));
    for (const b of pub) {
      const name = path.basename(b.path);
      const aside = !!u.setAside?.[name];
      const progress = u.progress?.[name];
      const openedAt = aside ? 0 : u.opened?.[name] || 0;
      if (!openedAt && !positions[name]) continue;
      const m = prot.meta(name);
      list.push({
        ...b, title: m.title || b.title, authors: m.authors?.length ? m.authors : b.authors, path: name, cloud: false, protected: true, openedAt, aside, finished: !!u.finished?.[name], again: !!u.unfinished?.[name], abandoned: !!u.abandoned?.[name],
        started: !aside && !!positions[name], pct: aside || !progress ? null : progress.pct, chapter: (!aside && progress?.chapter) || "", part: progress?.part || 0, parts: progress?.parts || 0,
        addedAt: 0, addedBy: "", coverAt: 0, seen: true,
      });
    }
  }
  if (!req.guest) for (const [name, p] of Object.entries(u.paper || {})) list.push(paper.listEntry(name, p, u));
  res.json({ folders: [], books: list, free, lastBook: u.lastBook || (req.guest ? guestBooks(req)[0]?.name : null) || null });
});

api.get("/book", (req, res) => {
  const name = safeBookName(req.query.path);
  const demo = req.guest ? guestBooks(req).find((d) => d.name === name) : null;
  const file = req.guest ? demo && path.join(demo.dir, demo.name) : readerFile(req.lib, name);
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: "Книжки немає на сервері." });
  // keep=1: the page fetches a book in progress onto the device for offline reading (web-bridge.js keepOnDevice).
  // Just the file: the book is not marked as opened, and a publisher's book is never kept on a device.
  if (req.query.keep) return file.startsWith(prot.dir + path.sep) ? res.status(204).end() : res.sendFile(file);
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  u.lastBook = name;
  markOpened(req, u, name);
  if (u.setAside) delete u.setAside[name];
  if (!req.guest || req.share) saveState();
  try {
    namesOnOpen(req, name, file);
  } catch (err) {
    console.error("names:", err.message);
  }
  if (req.acct && !req.guest && !file.startsWith(prot.dir + path.sep)) indexOnOpen(req.acct, req.lib, name);
  res.setHeader("X-Book-Position", encodeURIComponent(u.positions?.[name] || ""));
  res.setHeader("X-Book-Reflow-Position", encodeURIComponent(u.positions?.[`${name}#reflow`] || ""));
  // Where the place came from (posAt above): the page says «Продовжуєте з iPhone» when it is another device's.
  const place = placeOf(u, name);
  if (place.dev) res.setHeader("X-Book-Position-From", `${place.dev} ${place.from} ${place.at}`);
  // A publisher's book: never the file, only where to read it from.
  if (file.startsWith(prot.dir + path.sep)) return res.json({ ...prot.info(inApp(req)), base: `/api/pbook/${encodeURIComponent(name)}/` });
  res.sendFile(file);
});

// Where the reader is in a book (POST { book, pct }): a started list's part there and the next ones are made if missing.
// «Словничок» is gone for everyone (Max 2026-12-05: «Імена й поняття» in its place): no new lists, none underlined.
// Kept lists still give the one-word card its meaning (/api/glossary); a thread can still make one (/agent/glossary).
const GLOSS_OFF = true;
api.post("/glossary/at", (req, res) => {
  if (GLOSS_OFF) return res.json({ off: true });
  const name = safeBookName(req.body?.book);
  const lib = req.guest ? null : req.lib;
  glossLazy(lib, req.acct || "guest", name, Number(req.body?.pct) || 0, { owner: !!req.owner })
    .then((r) => res.json({ ...r, progress: lazyTarget(lib, name)?.g.progress(name) || null }))
    .catch((err) => res.json({ error: err.message }));
});
// «Підготувати словничок» in the book's menu (POST { book, pct }): the list starts where the reader is.
api.post("/glossary/start", (req, res) => {
  if (GLOSS_OFF) return res.json({ off: true });
  if (req.guest) return res.status(401).json({ error: "sign in" });
  const name = safeBookName(req.body?.book);
  glossLazy(req.lib, req.acct, name, Number(req.body?.pct) || 0, { owner: !!req.owner, start: true })
    .then((r) => res.json({ ...r, progress: lazyTarget(req.lib, name)?.g.progress(name) || null }))
    .catch((err) => res.json({ error: err.message }));
});
// The book menu's line (Max 2026-11-18: «готуємо, готово, скільки слів і пояснень»): how far the book's list is.
api.get("/glossary/status", (req, res) => {
  const name = safeBookName(req.query.book);
  if (!name) return res.status(404).json({});
  const own = !isFree(name) && req.lib && glossOf(req.lib).get(name);
  const shelf = isFree(name) ? name : own?.same;
  const first = shelf ? glossary.get(shelf) : own;
  const lazy = lazyTarget(req.guest ? null : req.lib, name);
  const p = (shelf && glossaryV2.progress(shelf)) || lazy?.g.progress(name) || (first ? { covered: 1, words: Object.keys(first.forms || {}).length } : null);
  const names = (shelf ? glossaryNames.get(shelf)?.names : name && !isFree(name) && req.lib && namesOf(req.lib).get(name)?.names) || {};
  res.json({ ...(p || { none: true, possible: !!lazy && !req.guest && !!process.env.ANTHROPIC_API_KEY }), names: new Set(Object.values(names).map((v) => v[1] || v[0])).size });
});

// A free-shelf classic's «Словничок»: { form: meaning } (server/glossary.js); guests read these books too.
// Max's corrections to a free-shelf book's list (free/glossary-fixes.json, from his bug reports): words that need no
// meaning go, a wrong meaning is set, one meaning for every form of a word (2026-11-19: «ґевалам», «ґевала», «ґевали»
// had three).
let glossFixes;
function glossFixed(shelf, forms) {
  glossFixes ??= (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(FREE_DIR, "glossary-fixes.json"), "utf8"));
    } catch {
      return {};
    }
  })();
  const fix = shelf && glossFixes[shelf];
  if (!fix) return forms;
  const drop = new Set(fix.drop || []);
  const out = {};
  for (const [k, x] of Object.entries(forms)) if (!drop.has(k) && !(Array.isArray(x) && drop.has(x[2]))) out[k] = x;
  // The first lists ({ form: meaning }, no levels) take only `drop` (Max 2026-11-27, bot №92: «Я (Романтика)»).
  return Object.values(forms).some((x) => typeof x === "string") ? out : { ...out, ...fix.set };
}
api.get("/glossary", (req, res) => {
  const name = safeBookName(req.query.book);
  const own = name && !isFree(name) && req.lib && glossOf(req.lib).get(name);
  const shelf = isFree(name) ? name : own?.same;
  const v2 = (shelf && glossaryV2.get(shelf)) || (name && !isFree(name) && !own && req.lib && lazyOf(req.lib).get(name));
  // Names of the book's people and places, { form: [about, name] }: the card of a selected name reads them.
  const names = (shelf ? glossaryNames.get(shelf)?.names : name && !isFree(name) && req.lib && namesOf(req.lib).get(name)?.names) || undefined;
  if (v2) {
    // { form: [meaning, level, word] } → the first list's shape plus the levels and the words (for «Знаю»).
    // A name the names card knows is the card's, not an underline (Max 2026-11-22, bug report №29: «Сісеро — передмістя
    // Чикаго» under the text while the card says whose town it is). Names hold only forms written with a capital.
    const e = Object.entries(glossFixed(shelf, v2.forms)).filter(([k]) => !names?.[k]);
    return res.set("Cache-Control", "private, no-cache").json({ v: 2, forms: Object.fromEntries(e.map(([k, x]) => [k, x[0]])), levels: Object.fromEntries(e.map(([k, x]) => [k, x[1]])), words: Object.fromEntries(e.map(([k, x]) => [k, x[2]])), names });
  }
  const g = name && (isFree(name) ? glossary.get(name) : own?.same ? glossary.get(own.same) : own);
  if (!g && !names) return res.status(404).json({ error: "Словничка немає." });
  res.set("Cache-Control", "private, no-cache").json({ forms: glossFixed(isFree(name) ? name : own?.same, g?.forms || {}), names });
});

// One entry of a publisher's book: GET /api/pbook/<book>/<path inside the EPUB>.
api.get("/pbook/:name/*entry", async (req, res, next) => {
  if (req.guest) return res.status(403).json({ error: "login" });
  const name = safeBookName(req.params.name);
  if (!name || fs.existsSync(bookFile(req.lib, name)) || isFree(name)) return res.status(404).end();
  try {
    await prot.serve(req, res, { reader: req.acct, name, entry: [].concat(req.params.entry).join("/"), full: inApp(req) });
  } catch (err) {
    next(err);
  }
});
// The page shows a chapter of a publisher's book: POST /api/pbook-read { path, chapter } (publishers' reports).
api.post("/pbook-read", async (req, res) => {
  if (req.guest) return res.status(204).end();
  const chapter = Number(req.body?.chapter);
  if (Number.isInteger(chapter) && chapter >= 0) await prot.read({ reader: req.acct, name: safeBookName(req.body?.path), chapter }).catch(() => {});
  res.status(204).end();
});

// ---------- Home screen: covers, "new arrivals" seen, the wish list ----------

// The cover image inside an EPUB, cached on the volume by file name, size and date; PDFs have none.
const COVER_DIR = path.join(DATA_DIR, "covers");
const COVER_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };

async function epubCover(file) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const container = await zip.file("META-INF/container.xml")?.async("string");
  const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
  const opf = opfPath && (await zip.file(opfPath)?.async("string"));
  if (!opf) return null;
  const items = [...opf.matchAll(/<(?:opf:)?item\b[^>]*>/g)].map((m) => {
    const attr = (name) => m[0].match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] || "";
    return { id: attr("id"), href: attr("href"), type: attr("media-type"), props: attr("properties") };
  });
  const coverId = opf.match(/<meta\b[^>]*name="cover"[^>]*content="([^"]+)"/)?.[1] || opf.match(/<meta\b[^>]*content="([^"]+)"[^>]*name="cover"/)?.[1];
  const item =
    items.find((i) => i.props.split(/\s+/).includes("cover-image")) ||
    items.find((i) => i.id === coverId && i.type.startsWith("image/")) ||
    items.find((i) => /cover/i.test(i.id + i.href) && i.type.startsWith("image/"));
  if (!item) return null;
  const href = decodeURIComponent(path.posix.join(path.posix.dirname(opfPath), item.href));
  const data = await zip.file(href)?.async("nodebuffer");
  const ext = path.extname(href).slice(1).toLowerCase();
  return data && COVER_TYPES[ext] ? { data, ext } : null;
}

// The cached cover's file name in COVER_DIR ("<key>.none" when the book has no cover), extracting it once.
async function coverFile(file) {
  const st = fs.statSync(file);
  const key = crypto.createHash("sha1").update(`${file}:${st.size}:${st.mtimeMs}`).digest("hex").slice(0, 16);
  fs.mkdirSync(COVER_DIR, { recursive: true });
  let cached = fs.readdirSync(COVER_DIR).find((f) => f.startsWith(`${key}.`));
  if (!cached) {
    const cover = await epubCover(file);
    cached = `${key}.${cover ? cover.ext : "none"}`;
    fs.writeFileSync(path.join(COVER_DIR, cached), cover ? cover.data : "");
  }
  return cached;
}

// What the reader shows is a small copy: a book's own cover is often 1400×2100 or more, about 12 MB once an
// iPhone decodes it, and a shelf of thirty covers was enough for iOS to unload the app's page for memory (Max
// 2026-11-05). 400 pixels wide is sharp on a phone's 3× screen and on a computer's grid. Made once, kept beside.
const THUMB_W = 400;
let sharp = null;
try {
  sharp = require("sharp");
  sharp.cache(false);
  sharp.concurrency(1);
} catch (err) {
  console.warn("sharp", err.message);
}
const thumbJobs = new Map();
async function thumbFile(src) {
  if (!sharp) return null;
  const st = fs.statSync(src);
  const key = crypto.createHash("sha1").update(`${src}:${st.size}:${st.mtimeMs}:${THUMB_W}`).digest("hex").slice(0, 16);
  const out = path.join(COVER_DIR, `t-${key}.webp`);
  if (fs.existsSync(out)) return fs.statSync(out).size ? out : null;
  if (!thumbJobs.has(out)) {
    thumbJobs.set(out, (async () => {
      fs.mkdirSync(COVER_DIR, { recursive: true });
      try {
        const buf = await sharp(src, { limitInputPixels: 60_000_000 }).rotate().resize({ width: THUMB_W, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
        fs.writeFileSync(out, buf);
        return out;
      } catch (err) {
        console.warn("thumb", path.basename(src), err.message);
        fs.writeFileSync(out, ""); // a picture sharp cannot read is sent as it is from now on
        return null;
      } finally {
        thumbJobs.delete(out);
      }
    })());
  }
  return thumbJobs.get(out);
}
async function sendCover(res, file, type) {
  res.setHeader("Cache-Control", "private, max-age=2592000, immutable");
  const thumb = await thumbFile(file).catch(() => null);
  if (thumb) return res.type("image/webp").sendFile(thumb);
  res.type(type).sendFile(file);
}

// Covers are taken out of the books ahead of time (at start and on upload), so nobody waits for the first one.
async function warmCovers(lib, names) {
  for (const name of names) {
    try {
      if (!/\.epub$/i.test(name)) continue;
      const cached = await coverFile(bookFile(lib, name));
      if (!cached.endsWith(".none")) await thumbFile(path.join(COVER_DIR, cached));
    } catch (err) {
      console.warn("cover", name, err.message);
    }
  }
}

// Cleaning up after the caches (Max 2026-11-06: «будь-яку кількість місця можна забити, якщо ніколи не робити
// прибирання»). COVER_DIR had grown to 560 MB of the 3 GB volume: covers of books deleted or replaced, and small
// copies of covers that changed (the repo's free-shelf covers get a new date with every deploy). Once a day it keeps
// what some book or picture still on the disk would ask for and removes the rest, if untouched for a day (a cover
// being made right now is never caught). A wrongly removed one would only be taken out of its book again.
// The «як книжка» copies of PDFs (reflow/) have the reader's version in their name, so they go after 60 days
// unread instead (GET /reflow marks one as read).
const REFLOW_DAYS = 60;
function sweepCaches() {
  const t0 = Date.now();
  const keep = new Set();
  const coverKey = (file, st) => crypto.createHash("sha1").update(`${file}:${st.size}:${st.mtimeMs}`).digest("hex").slice(0, 16);
  const thumbKey = (file, st) => crypto.createHash("sha1").update(`${file}:${st.size}:${st.mtimeMs}:${THUMB_W}`).digest("hex").slice(0, 16);
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (file !== REFLOW_DIR && e.name !== "reflow" && e.name !== "node_modules") walk(file);
        continue;
      }
      if (dir === COVER_DIR) continue;
      let st;
      try {
        st = fs.statSync(file);
      } catch {
        continue;
      }
      if (/\.epub$/i.test(e.name)) keep.add(coverKey(file, st));
      else if (/\.(jpe?g|png|gif|webp)$/i.test(e.name)) keep.add(`t-${thumbKey(file, st)}`);
    }
  };
  for (const dir of [DATA_DIR, FREE_DIR, ...DEMO_DIRS]) walk(dir);
  // The covers taken out of the books that stay, and their small copies.
  let names = [];
  try {
    names = fs.readdirSync(COVER_DIR, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  } catch {}
  for (const n of names) {
    if (n.startsWith("t-") || !keep.has(n.split(".")[0])) continue;
    try {
      keep.add(`t-${thumbKey(path.join(COVER_DIR, n), fs.statSync(path.join(COVER_DIR, n)))}`);
    } catch {}
  }
  const dayAgo = Date.now() - 864e5;
  let n = 0, bytes = 0;
  const drop = (file, st) => {
    try {
      fs.rmSync(file, { force: true });
      n++, (bytes += st.size);
    } catch {}
  };
  for (const name of names) {
    if (keep.has(name.split(".")[0])) continue;
    const file = path.join(COVER_DIR, name);
    try {
      const st = fs.statSync(file);
      if (st.mtimeMs < dayAgo) drop(file, st);
    } catch {}
  }
  const reflowOld = Date.now() - REFLOW_DAYS * 864e5;
  let accounts = [];
  try {
    accounts = fs.readdirSync(ACCOUNTS_DIR);
  } catch {}
  for (const dir of [REFLOW_DIR, ...accounts.map((id) => path.join(ACCOUNTS_DIR, id, "reflow"))]) {
    let files = [];
    try {
      files = fs.readdirSync(dir);
    } catch {}
    for (const f of files) {
      try {
        const st = fs.statSync(path.join(dir, f));
        if (st.isFile() && st.mtimeMs < reflowOld) drop(path.join(dir, f), st);
      } catch {}
    }
  }
  console.log(`caches: ${n} files removed, ${(bytes / 1e6).toFixed(1)} MB, ${Date.now() - t0} ms`);
  return { n, bytes };
}
setTimeout(sweepCaches, 10 * 60 * 1000).unref();
setInterval(sweepCaches, 24 * 3600 * 1000).unref();

// A cover set by hand for a book in a library (PDFs have none of their own), kept by the book's name.
const customCoverKey = (name) => crypto.createHash("sha1").update(name).digest("hex").slice(0, 16);
function customCover(lib, name) {
  if (!name || !fs.existsSync(lib.covers)) return null;
  const key = customCoverKey(name);
  const file = fs.readdirSync(lib.covers).find((f) => f.startsWith(`${key}.`));
  return file ? path.join(lib.covers, file) : null;
}

api.get("/cover", async (req, res) => {
  const name = safeBookName(req.query.path);
  const demo = req.guest ? guestBooks(req).find((d) => d.name === name) : null;
  let file = req.guest ? demo && path.join(demo.dir, demo.name) : readerFile(req.lib, name);
  // A book in «Нещодавно видалені» keeps its cover there.
  if (file && !fs.existsSync(file) && !req.guest && req.lib.meta.trash?.[name]) file = trashFile(req.lib, name);
  if (!file || !fs.existsSync(file)) return res.status(404).end();
  const custom = !req.guest && (customCover(req.lib, name) || ([FREE_DIR, FREE_VOLUME_DIR].some((d) => file.startsWith(d + path.sep)) && freeCover(name)));
  if (custom) return sendCover(res, custom, COVER_TYPES[path.extname(custom).slice(1)]);
  if (!/\.epub$/i.test(file)) return res.status(404).end();
  try {
    const cached = await coverFile(file);
    const ext = path.extname(cached).slice(1);
    if (ext === "none") return res.status(404).end();
    // The URL carries the file's date, so a replaced book gets a new address.
    await sendCover(res, path.join(COVER_DIR, cached), COVER_TYPES[ext]);
  } catch {
    res.status(404).end();
  }
});

// Set a book's cover by hand: PUT /api/cover?path=<book> with a JPEG, PNG or WebP image as the body (the page sends
// it cut to 900 px, ~150 KB; one per book, gone with the book). DELETE /api/cover?path=<book>: the file's own again.
api.delete("/cover", guestsCannot("Без входу не можна змінювати обкладинки."), (req, res) => {
  const name = safeBookName(req.query.path);
  if (!name) return res.status(404).end();
  const key = customCoverKey(name);
  if (fs.existsSync(req.lib.covers)) for (const f of fs.readdirSync(req.lib.covers)) if (f.startsWith(`${key}.`)) fs.unlinkSync(path.join(req.lib.covers, f));
  res.json({ path: name, coverAt: 0 });
});
// A cover's bytes kept as the book's own: → false when they are no JPEG, PNG or WebP.
function keepCover(lib, name, b) {
  const ext = b?.length > 3 && b[0] === 0xff && b[1] === 0xd8 ? "jpg"
    : b?.length > 8 && b.subarray(1, 4).toString() === "PNG" ? "png"
    : b?.length > 12 && b.subarray(8, 12).toString() === "WEBP" ? "webp" : null;
  if (!ext) return false;
  const key = customCoverKey(name);
  const dir = lib.covers;
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (f.startsWith(`${key}.`)) fs.unlinkSync(path.join(dir, f));
  fs.writeFileSync(path.join(dir, `${key}.${ext}`), b);
  return true;
}
api.put("/cover", guestsCannot("Без входу не можна змінювати обкладинки."), express.raw({ type: () => true, limit: "2mb" }), (req, res) => {
  const name = safeBookName(req.query.path);
  if (!name || !fs.existsSync(bookFile(req.lib, name))) return res.status(404).json({ error: "Книжки немає на сервері." });
  if (!keepCover(req.lib, name, req.body)) return res.status(400).json({ error: "Обкладинка має бути JPEG, PNG або WebP." });
  res.json({ path: name, coverAt: Date.now() });
});
// «Знайти обкладинку» in the book's menu (Max 2026-11-22, variant A): GET /api/cover/find?title&author = the site's
// covers for them (/api/reader-covers: our catalog, book.ua, Open Library, Google Books); POST /api/cover/pick
// { path, url } keeps one, fetched from the site's own small copies only (never any address a page sends).
api.get("/cover/find", guestsCannot("Без входу обкладинки не шукаються."), async (req, res) => {
  const title = clean(req.query.title, 200);
  if (title.length < 2) return res.json({ covers: [] });
  try {
    const r = await fetch(`${WEB_URL}/api/reader-covers?${new URLSearchParams({ title, author: clean(req.query.author, 200) })}`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`site ${r.status}`);
    const j = await r.json();
    const mine = (u) => typeof u === "string" && u.startsWith(`${WEB_URL}/t/`);
    res.json({ covers: (j.covers || []).filter((c) => mine(c.thumb) && mine(c.full)).slice(0, 12) });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});
api.post("/cover/pick", guestsCannot("Без входу не можна змінювати обкладинки."), async (req, res) => {
  const name = safeBookName(req.body?.path);
  const url = String(req.body?.url || "");
  if (!name || !fs.existsSync(bookFile(req.lib, name))) return res.status(404).json({ error: "Книжки немає на сервері." });
  if (!url.startsWith(`${WEB_URL}/t/`)) return res.status(400).json({ error: "Не та адреса обкладинки." });
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const b = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
    if (!b || b.length > 2e6 || !keepCover(req.lib, name, b)) return res.status(502).json({ error: "Цю обкладинку не вдалося завантажити." });
    res.json({ path: name, coverAt: Date.now() });
  } catch {
    res.status(502).json({ error: "Цю обкладинку не вдалося завантажити." });
  }
});

// The address of the reader's OPDS catalog: GET /api/opds { url }, POST /api/opds makes a new one (the old stops).
const opdsUrl = (req, token) => (token ? `${publicOrigin(req)}/opds/${token}` : null);
const myOpds = (req) => Object.keys(state.opds).find((t) => state.opds[t].acct === req.acct);
api.get("/opds", guestsCannot("Без входу каталогу немає."), (req, res) => res.json({ url: opdsUrl(req, myOpds(req)) }));
api.post("/opds", guestsCannot("Без входу каталогу немає."), (req, res) => {
  for (const t of Object.keys(state.opds)) if (state.opds[t].acct === req.acct) delete state.opds[t];
  const token = crypto.randomBytes(18).toString("base64url");
  state.opds[token] = { acct: req.acct, created: Date.now() };
  saveState();
  console.log("opds address", req.acct);
  res.json({ url: opdsUrl(req, token) });
});

// Links to one book: GET /api/shares?path=<book>, POST /api/shares { path, for }, DELETE /api/shares/<token>.
const shareView = (req, token, sh) => ({ token, url: `${publicOrigin(req)}/s/${token}`, for: sh.for, created: sh.created, expires: sh.expires, opened: sh.opened || 0, active: shareActive(sh) });
const mySharesOf = (req) => Object.entries(state.shares).filter(([, sh]) => sh.acct === req.acct);
api.get("/shares", guestsCannot("Гість не може ділитися книжками."), (req, res) => {
  const name = safeBookName(req.query.path);
  res.json({ shares: mySharesOf(req).filter(([, sh]) => sh.book === name && !sh.off && sh.expires > Date.now()).map(([t, sh]) => shareView(req, t, sh)), max: SHARE_MAX });
});
api.post("/shares", guestsCannot("Гість не може ділитися книжками."), (req, res) => {
  const name = safeBookName(req.body?.path);
  const who = clean(req.body?.for, 60);
  if (!name || !fs.existsSync(bookFile(req.lib, name))) return res.status(404).json({ error: "Книжки немає на сервері." });
  if (!who) return res.status(400).json({ error: "Напишіть, для кого посилання." });
  if (mySharesOf(req).filter(([, sh]) => shareActive(sh)).length >= SHARE_MAX) return res.status(400).json({ error: `Діючих посилань може бути до ${SHARE_MAX}. Вимкніть якесь старе.` });
  const token = crypto.randomBytes(12).toString("base64url");
  const sh = (state.shares[token] = { acct: req.acct, book: name, for: who, created: Date.now(), expires: Date.now() + SHARE_DAYS * 86400000, device: null });
  saveState();
  res.json({ share: shareView(req, token, sh) });
});
api.delete("/shares/:token", guestsCannot("Гість не може ділитися книжками."), (req, res) => {
  const sh = state.shares[req.params.token];
  if (!sh || sh.acct !== req.acct) return res.status(404).json({ error: "Немає такого посилання." });
  sh.off = Date.now();
  saveState();
  res.json({ ok: true });
});

// "Позначити переглянутими" on the new arrivals.
api.post("/library/seen", (req, res) => {
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  for (const p of Array.isArray(req.body?.paths) ? req.body.paths : []) {
    const name = safeBookName(p);
    if (name) (u.seen ??= {})[name] = Date.now();
  }
  if (!req.guest || req.share) saveState();
  res.json({ ok: true });
});

// «Прибрати з читання»: a book opened only to try it stops counting as one you read, for you alone.
api.post("/library/aside", (req, res) => {
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  const name = safeBookName(req.body?.path);
  if (!name) return res.status(400).json({ error: "bad request" });
  (u.setAside ??= {})[name] = Date.now();
  if (u.lastBook === name) u.lastBook = null;
  if (!req.guest || req.share) saveState();
  res.json({ ok: true });
});

// «Додати» on a free-shelf book (design v2, Max 2026-11-02): it joins your books without being opened.
api.post("/library/take", (req, res) => {
  if (req.guest) return res.status(403).json({ error: "Гість не може додавати книжки." });
  const u = userState(req.acct);
  const name = safeBookName(req.body?.path);
  if (!name) return res.status(400).json({ error: "bad request" });
  (u.taken ??= {})[name] = Date.now();
  if (u.setAside) delete u.setAside[name];
  saveState();
  res.json({ ok: true });
  guideOnAdd(req, name);
});

// «Позначити прочитаною» (Max, 2026-11-01): the book shows as read on Головна. Since 2026-11-20 the site's shelf is
// not touched by it either (Max: «показувати форму, коли робиш як Прочитано з дом меню»): the page opens the same
// screen as at a book's end, and «Опублікувати» there puts it on the site. Unmarking only clears it here.
// `auto` (Max 2026-11-19, bug report №7; 2026-11-20: «позначаємо прочитані тільки в читалці»): the page reached the
// book's last page; it is finished here only, and the site is only asked (`peek`) for the book's shelf entry (`site`:
// href, title, rating, note) when the catalog has it, for the card «Прочитано» (renderer.js `done`). The site's shelf
// changes only when the reader presses «Опублікувати» on it (POST /library/review). A book finished before is left alone.
// The site's own: POST /api/reader-read with the account's key, plus `peek` or `rating` / `note`.
// The book as the site's /api/reader-* routes take it: the file's name, its title and authors, a paper book's page.
function siteBook(req, name) {
  const u = userState(req.acct);
  const info = freeShelf.find((f) => f.name === name) || prot.meta(name) || req.lib?.meta?.bookMeta?.[name] || u.paper?.[name] || {};
  return { name, title: info.title || "", authors: Array.isArray(info.authors) ? info.authors : info.author ? [info.author] : [], ...(u.paper?.[name]?.href ? { href: u.paper[name].href } : {}) };
}
async function siteRead(req, name, extra = {}) {
  if (req.guest || req.share || !state.accounts[req.acct]?.key) return null;
  const book = siteBook(req, name);
  try {
    const r = await fetch(`${WEB_URL}/api/reader-read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: req.acct, key: state.accounts[req.acct].key, book, ...extra }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`site ${r.status}`);
    const j = await r.json();
    return j.read ? { href: j.href, title: j.title, author: j.author || "", rating: j.rating ?? null, note: j.note || "", status: j.status || "" } : null;
  } catch (err) {
    console.error(`reader-read ${req.acct}:`, err.message);
    return null;
  }
}
api.post("/library/finished", async (req, res) => {
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  const name = safeBookName(req.body?.path);
  if (!name) return res.status(400).json({ error: "bad request" });
  // The card at the book's end comes every time the end is reached (Max 2026-12-02: «меню оцінки не з'являється навіть
  // коли догортуєш до 100%»: a book finished before, or one reached by a jump, got nothing). Only the reader's own mark
  // waits: a book finished before stays as it was, and the end reached by a jump (the contents, a search, a link) is
  // not the book read; «Опублікувати» on the card marks it then (/library/review).
  const auto = !!req.body?.auto;
  const jumped = auto && coverage(u.progress?.[name]) < AUTO_DONE_COVERAGE;
  // «Зробити непрочитаною» (Max 2026-12-06): the mark goes here only, the place stays, and `unfinished` keeps a book
  // read to its last page in «Читаю» (home.js `isReading` leaves out 99%+ otherwise). The site's shelf stays as it is:
  // it changes only by «Опублікувати».
  if (req.body?.done === false) {
    if (u.finished?.[name]) (u.unfinished ??= {})[name] = Date.now();
    delete u.finished?.[name];
  } else if (!(auto && u.finished?.[name]) && !jumped) {
    (u.finished ??= {})[name] = Date.now();
    delete u.abandoned?.[name];
    delete u.unfinished?.[name];
  }
  if (!req.guest || req.share) saveState();
  if (req.body?.done === false) return res.json({ ok: true });
  const site = await siteRead(req, name, { peek: true });
  // Read on the site with stars or words already: nothing more to ask at the end.
  if (auto && site?.status === "read" && (site.rating != null || site.note)) return res.json({ ok: true, done: true });
  // `jumped`: the page opens the whole screen at once only for an end read to (Max 2026-12-06), not one jumped to.
  res.json({ ok: true, site, ...(jumped ? { jumped: true } : {}) });
});
// «Позначити покинутою» (Max 2026-11-30, bot report №97, variant A of canvas Fi66HbSF2345opCcTQWJWj): one tap, no
// form. The book leaves «Читаю зараз» and «Читаю» for the tab «Покинуті»; the site's shelf says «Покинуто» at once
// (a bare «Покинуто» stays out of the feed) and leaves its «Читаю зараз». `on: false` («Повернути», «Повернути в
// «Читаю»») gives the site back the status it had (`was`, kept here). Read again for 5 minutes, the book comes back
// by itself (noteReadingNow; the site's /api/reader-now makes it «Читаю» there).
api.post("/library/abandoned", async (req, res) => {
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  const name = safeBookName(req.body?.path);
  if (!name) return res.status(400).json({ error: "bad request" });
  const on = req.body?.on !== false;
  const had = u.abandoned?.[name];
  if (on) {
    if (u.finished?.[name]) return res.json({ ok: true, skipped: "finished" });
    (u.abandoned ??= {})[name] = had || { at: Date.now() };
    readingSince.delete(`${req.acct}\t${name}`); // a new sitting of 5 minutes brings it back, not the one before
  } else if (u.abandoned) delete u.abandoned[name];
  if (!req.guest || req.share) saveState();
  if (req.guest || req.share || !state.accounts[req.acct]?.key || (on && had) || (!on && !had)) return res.json({ ok: true });
  try {
    const r = await fetch(`${WEB_URL}/api/reader-abandon`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: req.acct, key: state.accounts[req.acct].key, book: siteBook(req, name), ...(on ? {} : { off: true, was: had.was || "", now: !!had.now }) }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`site ${r.status}`);
    const j = await r.json();
    if (on && j.abandoned && u.abandoned?.[name]) {
      Object.assign(u.abandoned[name], { was: j.was || "", now: !!j.now });
      saveState();
    }
  } catch (err) {
    console.error(`reader-abandon ${req.acct}:`, err.message);
  }
  res.json({ ok: true });
});
// The site's shelf entry of a book, for «Змінити» in «Про книжку» (home.js `markRow`): stars and words as they are.
api.get("/library/site", async (req, res) => {
  const name = safeBookName(req.query.path);
  if (!name || req.guest) return res.status(400).json({ error: "bad request" });
  res.json({ ok: true, site: await siteRead(req, name, { peek: true }) });
});
// The card's stars and words, on «Опублікувати»: «Прочитано» on the site's shelf with them, public like any entry there.
api.post("/library/review", async (req, res) => {
  const name = safeBookName(req.body?.path);
  if (!name || req.guest) return res.status(400).json({ error: "bad request" });
  const extra = {};
  if ("rating" in (req.body || {})) {
    const r = Number(req.body.rating);
    extra.rating = req.body.rating == null || !(r >= 0.5 && r <= 5) ? null : Math.round(r * 2) / 2;
  }
  if (typeof req.body?.note === "string") extra.note = req.body.note.slice(0, 4000);
  const site = await siteRead(req, name, extra);
  if (!site) return res.status(502).json({ error: "Не вдалося зберегти на Chytai." });
  // Published as read: read here too (the end may have been reached by a jump, so the page did not mark it).
  const u = userState(req.acct);
  if (!u.finished?.[name]) {
    (u.finished ??= {})[name] = Date.now();
    delete u.abandoned?.[name];
    delete u.unfinished?.[name];
    saveState();
  }
  res.json({ ok: true, site });
});

// The «Клуб» tab (Max, 2026-11-01): the site's /api/club-feed (what others read now, the Club's talks), kept a minute.
let clubFeed = { at: 0, data: null };
api.get("/club", async (req, res) => {
  if (Date.now() - clubFeed.at > 60 * 1000 || !clubFeed.data) {
    try {
      const r = await fetch(`${WEB_URL}/api/club-feed`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`site ${r.status}`);
      clubFeed = { at: Date.now(), data: await r.json() };
    } catch (err) {
      if (!clubFeed.data) return res.status(502).json({ error: err.message });
    }
  }
  res.json(clubFeed.data);
});

// "Хочу прочитати": each reader's own list of books to get; the home screen shows when one arrives.
const clean = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
// «Про книжку» in the book menu: the site's short summary of the book (/api/reader-about), kept here for a day
// and on the device by the page (web-bridge.js), so it opens offline too.
const aboutCache = new Map();
async function siteAbout(title, author) {
  const key = `${title}\n${author}`;
  const hit = aboutCache.get(key);
  // «Not in the catalog» is kept ten minutes only: a book just uploaded gets its page there a moment later.
  if (hit && Date.now() - hit.at < (hit.data?.found ? 24 * 3600 * 1000 : 10 * 60 * 1000)) return hit.data;
  try {
    const r = await fetch(`${WEB_URL}/api/reader-about?${new URLSearchParams({ title, author })}`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`site ${r.status}`);
    const data = await r.json();
    if (aboutCache.size > 5000) aboutCache.clear();
    aboutCache.set(key, { at: Date.now(), data });
    return data;
  } catch (err) {
    if (hit) return hit.data;
    throw err;
  }
}
// «Про книжку» that helps to read (Max 2026-11-18, server/bookguide.js): «Перед читанням» for a book. Kept by the
// book's text, one for every reader who has the same file. («Перед главою», chapter notes, went on 2026-12-13.)
// Caps: GUIDE_DAY_USD a day for all, GUIDE_ACCOUNT_USD a reader (guests together as one), Max none; stats day `guide`.
const guide = new (require("./bookguide").Guide)({ dir: path.join(DATA_DIR, "guide"), apiKey: process.env.ANTHROPIC_API_KEY });
setTimeout(() => guide.cleanup(), 60000).unref();
setInterval(() => guide.cleanup(), 86400000).unref();
const GUIDE_DAY_USD = 5;
const GUIDE_ACCOUNT_USD = 1;
// The day's and the reader's caps for one request: allow() before each call, spend(cost) after it.
function guideCaps(req) {
  const who = req.guest ? "guest" : req.acct;
  const day = statsDay();
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const z = (d.guide ??= { cost: 0, accts: {}, n: 0 });
  const allow = () => {
    if (z.cost >= GUIDE_DAY_USD) {
      if (!z.told) (z.told = true), saveState(), telegram(`«Про книжку»: сьогодні вже $${GUIDE_DAY_USD} на огляди книжок, решта завтра.`);
      return false;
    }
    return !!req.owner || (z.accts[who] || 0) < GUIDE_ACCOUNT_USD;
  };
  const spend = (c) => {
    z.cost = Math.round((z.cost + c) * 10000) / 10000;
    z.accts[who] = Math.round(((z.accts[who] || 0) + c) * 10000) / 10000;
    z.n++;
    saveState();
  };
  return { allow, spend };
}
function guideFile(lib, name) {
  if (!name || !/\.epub$/i.test(name) || protectedNames().includes(name)) return null;
  if (isFree(name)) return path.join(freeDir(name), name);
  return lib && fs.existsSync(bookFile(lib, name)) ? bookFile(lib, name) : null;
}
// «Що було досі» (Max 2026-12-13, server/recap.js; e-books only): what happened up to the reader's place.
// GET /api/recap?book&href&snip&pct: { recap: {all, last} }, or `building` (the page asks again), `none`, `capped`.
// GET /api/recap/offer?book&href&snip&pct: { due } = the card is offered: the account had not opened the book for
// RECAP_GAP_DAYS (any device; PUT /position keeps the gap in `u.recapGap` when it comes first) and has read
// RECAP_MIN_PCT of it. A due offer has the retellings made at once (Sonnet), so a tap waits only for Opus.
// Caps: RECAP_DAY_USD a day for all (Telegram once), RECAP_ACCOUNT_USD a reader, Max none; stats day `recap`.
const recap = new (require("./recap").Recap)({ guide, apiKey: process.env.ANTHROPIC_API_KEY });
const RECAP_GAP_DAYS = 7;
const RECAP_MIN_PCT = 10;
const RECAP_DAY_USD = 3;
const RECAP_ACCOUNT_USD = 1.5;
function recapCaps(req) {
  const day = statsDay();
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const z = (d.recap ??= { cost: 0, accts: {}, n: 0 });
  const allow = () => {
    if (req.owner) return true;
    if (z.cost >= RECAP_DAY_USD) {
      if (!z.told) (z.told = true), saveState(), telegram(`«Що було досі»: сьогодні вже $${RECAP_DAY_USD}, решта завтра.`);
      return false;
    }
    return (z.accts[req.acct] || 0) < RECAP_ACCOUNT_USD;
  };
  const spend = (c) => {
    z.cost = Math.round((z.cost + c) * 10000) / 10000;
    z.accts[req.acct] = Math.round(((z.accts[req.acct] || 0) + c) * 10000) / 10000;
    z.n++;
    saveState();
  };
  return { allow, spend };
}
// The title and author the reader sees for a book of theirs (as guideOnAdd takes them).
async function bookNames(req, name) {
  const m = req.lib?.meta?.bookMeta?.[name];
  const b = m?.title ? m : isFree(name) ? bookInfo(req.acct, name) : (await scanLibrary(req.lib)).find((x) => path.basename(x.path) === name) || {};
  return { title: clean(b.title, 300), authors: (b.authors || []).map((a) => clean(a, 300)).filter(Boolean).slice(0, 2) };
}
function recapPlace(req, name) {
  const pct = Number(req.query.pct);
  return { href: clean(req.query.href, 300), snip: clean(req.query.snip, 200), pct: Number.isFinite(pct) ? pct : userState(req.acct).progress?.[name]?.pct };
}
// Pages loaded before «Перед главою» went (2026-12-13) still ask for it.
api.get("/guide/intro", (req, res) => res.json({ none: true }));
api.get("/recap", async (req, res) => {
  const name = safeBookName(req.query.book);
  const file = req.guest ? null : guideFile(req.lib, name);
  if (!file) return res.json({ none: true });
  try {
    res.json(await recap.get(file, { ...recapPlace(req, name), ...(await bookNames(req, name)), ...recapCaps(req) }));
  } catch (err) {
    console.error(`recap ${name}: ${err.message}`);
    res.json({ error: true });
  }
});
api.get("/recap/offer", async (req, res) => {
  const name = safeBookName(req.query.book);
  const file = req.guest || !process.env.ANTHROPIC_API_KEY ? null : guideFile(req.lib, name);
  if (!file) return res.json({ due: false });
  const u = userState(req.acct);
  const now = Date.now();
  const opened = u.opened?.[name] || 0;
  const gap = (opened && now - opened >= RECAP_GAP_DAYS * 86400000) || now - (u.recapGap?.[name] || 0) < 3600000;
  const due = gap && !u.finished?.[name] && (u.progress?.[name]?.pct || 0) >= RECAP_MIN_PCT;
  if (!gap) return res.json({ due: false });
  // One offer a break: the opening counts as opened from now, whichever of this and the first place comes first.
  delete u.recapGap?.[name];
  (u.opened ??= {})[name] = now;
  saveState();
  res.json({ due });
  if (due) recap.prepare(file, { ...recapPlace(req, name), ...(await bookNames(req, name)), ...recapCaps(req) }).catch((err) => console.error(`recap prepare ${name}: ${err.message}`));
});
// «Про книжку» ready before it is asked (Max 2026-12-07, «коли додаємо книжку… зразу шукати Про книжку»): a book
// just added (an upload, a paper book, one taken from the free shelf) has its guide made in the background, with the
// same caps as GET /api/guide; one kept already (same text, or same paper title + author) costs nothing.
async function guideOnAdd(req, name) {
  try {
    if (req.guest || !name) return;
    const { allow, spend } = guideCaps(req);
    const pb = paper.NAME.test(name) ? userState(req.acct).paper?.[name] : null;
    let title = "";
    let authors = [];
    if (pb) (title = pb.title || ""), (authors = pb.author ? [pb.author] : []);
    else {
      const file = guideFile(req.lib, name);
      if (!file) return;
      const m = req.lib?.meta?.bookMeta?.[name];
      const b = m?.title ? m : isFree(name) ? bookInfo(req.acct, name) : (await scanLibrary(req.lib)).find((x) => path.basename(x.path) === name) || {};
      title = clean(b.title, 300);
      authors = (b.authors || []).map((a) => clean(a, 300)).filter(Boolean).slice(0, 1);
      const blurb = () => (title ? siteAbout(title, authors[0] || "").then((a) => (a?.found && a.blurb) || "") : Promise.resolve(""));
      return void (await guide.get(file, { title, authors, blurb, allow, spend }));
    }
    if (!title) return;
    const blurb = () => siteAbout(title, authors[0] || "").then((a) => (a?.found && a.blurb) || "");
    await guide.paper({ title, authors, blurb, allow, spend });
  } catch (err) {
    console.error(`guide on add ${name}: ${err.message}`);
  }
}
// «Про книжку»: «Перед читанням» (why, how, how hard), made the first time anyone asks.
api.get("/guide", async (req, res) => {
  const name = safeBookName(req.query.book);
  const file = guideFile(req.guest ? null : req.lib, name);
  // A paper book (Max 2026-11-20): its title and author as the reader keeps them.
  const pb = !file && !req.guest && name && paper.NAME.test(name) ? userState(req.acct).paper?.[name] : null;
  // A paper book not added yet (Max 2026-11-22: the cover's card shows «Про книжку» before «Додати»): by title and
  // author, the same kept answer the book gets once it is added.
  const loose = !file && !pb && !req.guest && req.query.paper === "1" && !!clean(req.query.title, 300);
  if (!file && !pb && !loose) return res.json({ none: true });
  if (req.query.auto) return res.json({ skip: true }); // pages loaded before 2026-11-19 still ask for the recap
  const caps = guideCaps(req);
  // `peek`: only what is kept, nothing made (a card shows «Про книжку» open when it is there, Max 2026-12-07).
  const { allow, spend } = req.query.peek ? { allow: () => false, spend: caps.spend } : caps;
  const title = pb ? clean(pb.title, 300) : clean(req.query.title, 300);
  const author = pb ? clean(pb.author, 300) : clean(req.query.author, 300);
  const blurb = () => (title ? siteAbout(title, author).then((a) => (a?.found && a.blurb) || "") : Promise.resolve(""));
  if (pb || loose) {
    try {
      return res.json(await guide.paper({ title, authors: author ? [author] : [], blurb, allow, spend }));
    } catch (err) {
      return res.json({ error: err.message });
    }
  }
  try {
    res.json(
      await guide.get(file, {
        title,
        authors: author ? [author] : [],
        blurb,
        allow,
        spend,
      }),
    );
  } catch (err) {
    res.json({ error: err.message });
  }
});
api.get("/about", async (req, res) => {
  const title = clean(req.query.title, 300);
  const author = clean(req.query.author, 300);
  if (!title) return res.status(400).json({ error: "title" });
  try {
    res.json(await siteAbout(title, author));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// «Додати книжку»: the site's catalog for what was typed (/api/reader-find), kept ten minutes.
const findCache = new Map();
async function catalogFind(q) {
  if (q.length < 2) return { books: [] };
  const hit = findCache.get(q);
  if (hit && Date.now() - hit.at < 600 * 1000) return hit.data;
  const r = await fetch(`${WEB_URL}/api/reader-find?${new URLSearchParams({ q })}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`site ${r.status}`);
  const data = await r.json();
  if (findCache.size > 2000) findCache.clear();
  findCache.set(q, { at: Date.now(), data });
  return data;
}
api.get("/find", async (req, res) => {
  try {
    res.json(await catalogFind(clean(req.query.q, 100)));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// «Нотатки» (Max 2026-11-25, was «Scratchpad» 2026-11-23; server/scratch.js, page src/renderer/scratch.js): topics,
// eras, authors and books with the reader's thoughts and own books, each read by Opus (again on a new thought). Caps: SCRATCH_ACCOUNT_DAY answers a reader a
// day, SCRATCH_DAY for all (Telegram once), Max none; stats day `scratch` { n, cost, accts }. An entry over a cap
// waits (`limit`) and is answered when the page lists it the next day.
const SCRATCH_ACCOUNT_DAY = 40;
const SCRATCH_DAY = 400;
const scratchDay = () => {
  const day = statsDay();
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  return (d.scratch ??= { n: 0, cost: 0, accts: {} });
};
const scratch = new (require("./scratch").Scratch)({
  dir: ACCOUNTS_DIR,
  apiKey: process.env.ANTHROPIC_API_KEY,
  find: catalogFind,
  spend: (acct, usd) => {
    const z = scratchDay();
    z.n++;
    z.cost = Math.round((z.cost + usd) * 10000) / 10000;
    z.accts[acct] = (z.accts[acct] || 0) + 1;
    saveState();
  },
});
function scratchCanRun(req) {
  if (!process.env.ANTHROPIC_API_KEY || aiBudgetDenied(req)) return false;
  if (req.owner) return true;
  const z = scratchDay();
  if (z.n >= SCRATCH_DAY) {
    if (!z.told) (z.told = true), saveState(), telegram(`Нотатки: сьогодні вже ${SCRATCH_DAY} розборів, решта завтра.`);
    return false;
  }
  return (z.accts[req.acct] || 0) < SCRATCH_ACCOUNT_DAY;
}
// The page sends the reader's own books ({ p, t, a }) with a new entry or thought, so Opus names those of the topic.
const scratchLib = (req) => (Array.isArray(req.body?.lib) ? req.body.lib.slice(0, 300).map((b) => ({ p: clean(b?.p, 500), t: clean(b?.t, 200), a: clean(b?.a, 150) })).filter((b) => b.p && b.t) : null);
// The account's shelf on the site (read, reading, want…: POST /api/reader-shelf), so a topic counts those books too
// (Max 2026-11-25); 10 minutes per account, 300 accounts at most, none when the site doesn't answer.
const shelfKept = new Map(); // acct -> { at, books }
async function siteShelf(acct) {
  const key = state.accounts[acct]?.key;
  if (!key) return null;
  const kept = shelfKept.get(acct);
  if (kept && Date.now() - kept.at < 10 * 60 * 1000) return kept.books;
  try {
    const r = await fetch(`${WEB_URL}/api/reader-shelf`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: acct, key }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const books = (await r.json()).books || [];
    shelfKept.delete(acct);
    if (shelfKept.size >= 300) shelfKept.delete(shelfKept.keys().next().value);
    shelfKept.set(acct, { at: Date.now(), books });
    return books;
  } catch (err) {
    console.error(`reader-shelf ${acct}:`, err.message);
    return kept?.books || null;
  }
}
// An entry as the page gets it: with the shelf known now (no wait for the site).
const scratchOut = (req, it) => (it ? scratch.withShelf([it], shelfKept.get(req.acct)?.books)[0] : it);
const scratchRun = (req, it, more = false) => {
  if (!it) return it;
  if (scratchCanRun(req)) {
    const lib = scratchLib(req);
    siteShelf(req.acct).then((shelf) => scratch.run(req.acct, it.id, lib, { shelf, more }));
  } else it = scratch.update(req.acct, it.id, (x) => (x.status = "limit"));
  return it;
};
const noScratch = guestsCannot("Без входу нотаток немає.");
// With the entries, every book's notes and explanations in short (`books`: book → { notes, chats, at, quote, comment }),
// for «З книжок» and a topic's own books.
function notesByBook(req) {
  const out = {};
  // Counts from one light query (no talk's text is read); the last note's words from the notes, which are small.
  for (const r of store.items.tally(req.acct)) {
    const o = (out[r.book] ??= { notes: 0, chats: 0, at: 0, quote: "", comment: "" });
    o[r.kind === "notes" ? "notes" : "chats"]++;
    if ((r.at || 0) > o.at) o.at = r.at || 0;
  }
  for (const [book, list] of Object.entries(allBookItems(req, "notes"))) {
    const last = [...list].sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0)).find((n) => n.text);
    if (last && out[book]) Object.assign(out[book], { quote: String(last.text).slice(0, 300), comment: String(last.comment || "").slice(0, 300), own: String(last.cfi || "").startsWith("mine:") || (paper.NAME.test(book) && !last.quote) });
  }
  return out;
}
// The topics for a mentioned book's card: names and the books added by hand, no shelf or notes (mentions.js).
api.get("/scratch/topics", noScratch, (req, res) => res.json({ topics: scratch.topics(req.acct) }));
api.get("/scratch", noScratch, async (req, res) => {
  const items = scratch.list(req.acct, () => scratchCanRun(req));
  res.json({ items: scratch.withShelf(items, await siteShelf(req.acct)), books: notesByBook(req) });
});
// One book's notes and explanations for «Нотатки» (the same list the book's own «Нотатки» shows), the talks without
// what was sent to Claude: the passage, the first question and the answer's start.
api.get("/notes/book", noScratch, (req, res) => {
  const book = String(req.query.path || "");
  const slim = (c) => ({ id: String(c.id || ""), cfi: c.cfi || "", posKey: c.posKey || "", chapter: c.chapter || (c.page ? `стор. ${c.page}` : ""), at: c.at || c.createdAt || 0, sel: String(c.sel || c.text || c.selection || "").slice(0, 600), q: String(c.turns?.[0]?.q || c.q || "").slice(0, 300), a: mentionsLib.strip(String(c.turns?.[0]?.a || c.answer || c.a || "")).slice(0, 400), n: Array.isArray(c.turns) ? c.turns.length : 1, mode: c.mode || "" });
  res.json({ notes: bookItems(req, "notes", book), chats: [...bookItems(req, "chats", book), ...bookItems(req, "paperChats", book)].filter((c) => c && typeof c === "object").map(slim) });
});
// «Розмови» (Max 2026-12-07, variant Ч1 of canvas GNFn54ZGYofXaGmzaE6yyK; page src/renderer/talks.js): every kept
// explanation and question, a row a book, newest first, and questions asked with no book at all (items kind `talks`,
// book ""). Translations stay out: they are no talk. A question asked here about a book is kept as that book's own
// (PUT /api/chats with `talks`, or the paper book's chats), so the book shows it too.
const TALKS_MAX = 300; // talks with no book a reader keeps
const TALK_PAGE = 40; // a book's talks sent at once, the newest
api.get("/talks", guestsCannot("Без входу розмов немає."), (req, res) => {
  const books = new Map();
  const free = [];
  for (const r of store.items.talks(req.acct)) {
    if (r.mode === "translate") continue;
    const q = String(r.q || "").slice(0, 200);
    if (r.kind === "talks") {
      free.push({ id: r.id, at: r.at || 0, n: r.turns || 1, q });
      continue;
    }
    const b = books.get(r.book) || { book: r.book, paper: r.kind === "paperChats", n: 0, at: 0, q: "", sel: "" };
    b.n += r.turns || 1;
    if ((r.at || 0) >= b.at) Object.assign(b, { at: r.at || 0, q, sel: String(r.sel || "").slice(0, 200) });
    books.set(r.book, b);
  }
  res.json({ books: [...books.values()].sort((a, b) => b.at - a.at), free: free.sort((a, b) => b.at - a.at) });
});
// One book's talks (`?path=`), oldest first as a thread reads, the last TALK_PAGE unless `all`; no book = `?free=1`.
api.get("/talks/book", guestsCannot("Без входу розмов немає."), (req, res) => {
  const name = String(req.query.path || "");
  const img = (c) => `/api/paper/${encodeURIComponent(name)}/chats/${c.id}/img`;
  const out = (kind) => (c) => ({
    id: String(c.id || ""), kind, at: c.at || c.createdAt || 0, sel: String(c.sel || "").slice(0, 1000), chapter: c.chapter || "",
    page: c.page || 0, cfi: c.cfi || "", posKey: c.posKey || "", img: c.imgFile ? img(c) : "", go: !!c.messages,
    turns: (c.turns || []).map((t) => ({ q: String(t?.q || ""), a: String(t?.a || "") })),
  });
  const list = req.query.free
    ? store.items.list(req.acct, "talks", "").map(out("talks"))
    : [...bookItems(req, "chats", name).filter((c) => c?.mode !== "translate").map(out("chats")), ...bookItems(req, "paperChats", name).map(out("paperChats"))];
  list.sort((a, b) => a.at - b.at);
  const all = !!req.query.all || list.length <= TALK_PAGE;
  res.json({ talks: all ? list : list.slice(-TALK_PAGE), earlier: all ? 0 : list.length - TALK_PAGE });
});
// A question with no book (and its follow-ups), kept as the page asked it.
api.put("/talks/:id", guestsCannot("Без входу розмов немає."), (req, res) => {
  const { turns, messages, at } = req.body || {};
  if (!/^[a-z0-9]{4,40}$/.test(req.params.id) || !Array.isArray(turns) || !turns.length) return res.status(400).json({ error: "bad request" });
  const talk = {
    id: req.params.id,
    mode: "explain",
    turns: turns.slice(-50).map((t) => ({ q: String(t?.q || "").slice(0, 4000), a: String(t?.a || "").slice(0, 20000) })),
    messages: Array.isArray(messages) ? messages : null,
    at: Number.isFinite(at) ? at : Date.now(),
  };
  if (JSON.stringify(talk.messages || "").length > CHAT_BYTES) talk.messages = null;
  store.items.put(req.acct, "talks", "", talk, TALKS_MAX);
  res.json({ ok: true });
});
api.delete("/talks/:id", guestsCannot("Без входу розмов немає."), (req, res) => {
  store.items.save(req.acct, "talks", "", store.items.list(req.acct, "talks", "").filter((t) => t.id !== req.params.id));
  res.json({ ok: true });
});
// «Щоденник» (Max 2026-12-13, Г + З3 + С1 of canvas 6RFGyKLcKpBNQDbT8QMRas, in place of «Статистика»: «вираховані
// хвилини … фігня»): what the reader read and how long, written by hand, in the reader or not (a paper book, one
// read elsewhere). Items kind "diary", book "", one row an entry {id, day, min, path | title, author, cover, href, at};
// the page makes the id, so a change made offline is the same PUT later (web-bridge.js `diaryPut`). Private.
const DIARY_MAX = 5000;
const diaryText = (x, n) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, n);
// E-books read in the reader write themselves (Max 2026-12-13, «Раунд 4» of the canvas): a book's active seconds of a
// day (reading-time.js, `readBooks`: a turn, tap or scroll in the last 3 minutes) are one entry a book a day, however
// many times it was opened (Max: «один запис на 15 хвилин, а не 3 по 5, 7, 6»), from 3 minutes; paper books stay by
// hand. Not kept: made at each ask, id `a<day><hash>`; a change is a kept entry under that id, a delete keeps {gone}.
const DIARY_AUTO_MIN = 3;
function diaryAuto(acct) {
  const out = [];
  for (const [day, d] of Object.entries(state.stats?.days || {})) {
    for (const [name, sec] of Object.entries(d.readBooks?.[acct] || {})) {
      if (paper.NAME.test(name) || sec < DIARY_AUTO_MIN * 60) continue;
      const id = `a${day.replace(/-/g, "")}${crypto.createHash("sha1").update(name).digest("hex").slice(0, 10)}`;
      out.push({ id, day, min: Math.round(sec / 60), path: name, title: bookInfo(acct, name).title || name, auto: true });
    }
  }
  return out;
}
api.get("/diary", guestsCannot("Без входу щоденника немає."), (req, res) => {
  const kept = store.items.list(req.acct, "diary", "");
  const ids = new Set(kept.map((e) => e.id));
  res.json({ entries: [...kept.filter((e) => !e.gone), ...diaryAuto(req.acct).filter((e) => !ids.has(e.id))] });
});
api.put("/diary/:id", guestsCannot("Без входу щоденника немає."), (req, res) => {
  const b = req.body || {};
  const day = String(b.day || "");
  const min = Math.round(Number(b.min));
  const today = statsDay();
  const ok = /^[a-z0-9]{6,40}$/.test(req.params.id) && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= statsDay(Date.now() + 86400000) && day >= statsDay(Date.now() - 800 * 86400000) && min >= 1 && min <= 1440;
  const title = diaryText(b.title, 300);
  if (!ok || !title) return res.status(400).json({ error: "bad request" });
  const url = (x) => (typeof x === "string" && /^(https?:\/\/|\/)[^\s"'<>]{1,600}$/.test(x) ? x : "");
  const entry = { id: req.params.id, day, min, title, author: diaryText(b.author, 200), at: Number.isFinite(b.at) ? b.at : Date.now() };
  if (typeof b.path === "string" && b.path && b.path.length < 400) entry.path = b.path;
  if (url(b.cover)) entry.cover = url(b.cover);
  if (url(b.href)) entry.href = url(b.href);
  store.items.put(req.acct, "diary", "", entry, DIARY_MAX);
  res.json({ ok: true, entry, today });
});
api.delete("/diary/:id", guestsCannot("Без входу щоденника немає."), (req, res) => {
  if (/^a\d{8}[a-f0-9]{10}$/.test(req.params.id)) store.items.put(req.acct, "diary", "", { id: req.params.id, day: `${req.params.id.slice(1, 5)}-${req.params.id.slice(5, 7)}-${req.params.id.slice(7, 9)}`, gone: true, at: Date.now() }, DIARY_MAX);
  else store.items.del(req.acct, "diary", "", req.params.id);
  res.json({ ok: true });
});
// «Згадані книжки» (Max 2026-11-26, variants А + 1; server/mentions.js, page src/renderer/mentions.js): the books named
// in explanations (Opus's links) and in the book's text (Haiku, a chapter once for every reader of the same file),
// kept per reader as items kind "mentions", one list a book they were met in. Caps for Haiku on the text:
// MENTIONS_DAY_USD a day for all, MENTIONS_ACCOUNT_USD a reader (guests together), Max none; stats day `mentions`.
const mentionsLib = require("./mentions");
// A cover for a mentioned work the catalog lacks, by its original title (mentions.origin): the site's first /t/ copy
// from /api/reader-covers (book.ua, Open Library, Google Books; the same author), as «Знайти обкладинку».
async function mentionCover(title, author) {
  const r = await fetch(`${WEB_URL}/api/reader-covers?${new URLSearchParams({ title, author })}`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) return "";
  const c = ((await r.json()).covers || []).find((x) => typeof x.full === "string" && x.full.startsWith(`${WEB_URL}/t/`));
  return c?.full || "";
}
const mentions = new mentionsLib.Mentions({ dir: path.join(DATA_DIR, "mentions"), apiKey: process.env.ANTHROPIC_API_KEY, find: (q) => catalogFind(q), guide, covers: mentionCover });
// The original of a title the catalog lacks, in the background (lists, the card): the account's mentions caps.
// The original, then the catalog by its titles (viaEnglish), so the list's row has its book or cover before a card asks.
const mentionOrigin = (acct, f) => {
  const caps = mentionCaps({ acct, owner: acct === OWNER_ID });
  return mentions
    .origin(f.title, f.author, f.orig || "", caps)
    .then((o) => (o !== undefined && caps.allow() ? mentions.viaEnglish(f.title, f.author, f.orig || "", { spend: caps.spend }) : null))
    .catch(() => {});
};
setTimeout(() => mentions.cleanup(), 90000).unref();
setInterval(() => mentions.cleanup(), 86400000).unref();
const MENTIONS_DAY_USD = 3;
const MENTIONS_ACCOUNT_USD = 0.5;
function mentionCaps(req) {
  const who = req.guest ? "guest" : req.acct;
  const day = statsDay();
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const z = (d.mentions ??= { cost: 0, accts: {}, n: 0 });
  const allow = () => {
    if (z.cost >= MENTIONS_DAY_USD) {
      if (!z.told) (z.told = true), saveState(), telegram(`«Згадані книжки»: сьогодні вже $${MENTIONS_DAY_USD} на пошук назв у текстах, решта завтра.`);
      return false;
    }
    return !!req.owner || (z.accts[who] || 0) < MENTIONS_ACCOUNT_USD;
  };
  const spend = (c) => {
    z.cost = Math.round((z.cost + c) * 10000) / 10000;
    z.accts[who] = Math.round(((z.accts[who] || 0) + c) * 10000) / 10000;
    z.n++;
    saveState();
  };
  return { allow, spend };
}
// Found titles into the account's list of `book`; the catalog is asked for the new ones in the background.
function keepMentions(acct, book, found, where) {
  if (!acct || !book || !found.length) return;
  const own = bookInfo(acct, book);
  found = found.filter((f) => !mentionsLib.isSelf(f, own.title, own.authors));
  if (!found.length) return;
  const list = store.items.list(acct, "mentions", book);
  if (mentionsLib.addTo(list, found, where)) store.items.save(acct, "mentions", book, list), list.some(whyTodo) && mentionWhysLater(acct, book);
  for (const f of found) if (mentions.known(f.title, f.author) === undefined) mentions.match(f.title, f.author, f.orig).then((b) => b || mentionOrigin(acct, f), () => {});
}
// A kept explanation: its links (Opus writes them since 2026-11-26) go into the list.
function chatMentions(req, book, chat) {
  if (req.guest) return;
  const found = chat.turns.flatMap((t) => mentionsLib.parseLinks(t.a)).map((f) => ({ ...f, q: "" }));
  keepMentions(req.acct, book, found, { chat: chat.id, c: chat.chapter || (chat.page ? `стор. ${chat.page}` : "") });
}
// An explanation deleted (or, with no id, every one in the book): its places go, and a title with no place left.
function unchatMentions(req, book, chatId) {
  if (req.guest) return;
  let list = store.items.list(req.acct, "mentions", book);
  let changed = false;
  for (const id of chatId ? [chatId] : [...new Set(list.flatMap((e) => e.chats.map((c) => c.id)))]) {
    const r = mentionsLib.dropChat(list, id);
    list = r.list;
    changed ||= r.changed;
  }
  if (changed) store.items.save(req.acct, "mentions", book, list);
}
// A title in a reader's list: from an explanation, added by hand, or from the text when the catalog has it by its author
// (mentions.textShown; text-only titles kept before 2026-12-08 that don't pass stay stored, unshown).
const mentionShown = (e) => !e.gone && (e.chats?.length > 0 || !!e.hand || mentions.textShown(e) === true);
const mentionOut = (e) => ({ id: e.id, title: e.title, author: e.author, orig: e.orig || "", why: e.why || "", at: e.at, last: e.last || e.at, chats: e.chats, text: e.text, cat: mentions.known(e.title, e.author), original: mentions.originKnown(e.title, e.author) });
// A why for each title of a book's list (Max 2026-12-03: «Згадані книжки» as the book's «Ще почитати», one a row with
// why it is there). The book's «Ще почитати» (server/readers.js) gives it when it has the same title; else Opus, once
// a title (mentions.whys), from the explanation's paragraph or the text round it. Queued after new titles come and
// when a list is asked with titles lacking one; one list at a time, the mentions caps (`whyTried` = asked, no answer).
const whyQueue = new Map(); // "acct\0book" → when it may run
let whyBusy = false;
const WHY_WAIT_MS = 20000;
const WHY_RETRY_MS = 7 * 86400000;
const whyTodo = (e) => mentionShown(e) && !e.why && !(e.whyTried > Date.now() - WHY_RETRY_MS);
function mentionWhysLater(acct, book, ms = WHY_WAIT_MS) {
  if (!acct || !book || !process.env.ANTHROPIC_API_KEY) return;
  const k = `${acct}\0${book}`;
  if (!whyQueue.has(k)) whyQueue.set(k, Date.now() + ms);
  setTimeout(whyNext, ms + 100).unref();
}
async function whyNext() {
  if (whyBusy) return;
  const k = [...whyQueue].find(([, at]) => at <= Date.now())?.[0];
  if (!k) return;
  whyQueue.delete(k);
  whyBusy = true;
  const [acct, book] = k.split("\0");
  try {
    await mentionWhys(acct, book);
  } catch (err) {
    console.error(`mentions why ${acct} ${book}:`, err.message);
  } finally {
    whyBusy = false;
    if (whyQueue.size) setTimeout(whyNext, 1000).unref();
  }
}
const whyNorm = (t) => mentionsLib.norm(t).replace(/^(книга|книги|книжка|дума про|пісня про|євангеліє від)\s+/, "");
async function mentionWhys(acct, book, { caps = null } = {}) {
  const todo = store.items.list(acct, "mentions", book).filter(whyTodo);
  if (!todo.length) return 0;
  const lib = libOf(acct);
  const got = new Map();
  // The book's «Ще почитати», when the same title is there (all of it: the reader met these titles already).
  const rb = await readersBook(acct, lib, paper.NAME.test(book) ? "paperChats" : "chats", book).catch(() => null);
  const more = (rb && readers.read(rb.key, false)?.books) || [];
  for (const e of todo) {
    const a = whyNorm(e.title);
    const sur = mentionsLib.norm(e.author).split(" ").pop() || "";
    const m = more.find((b) => {
      const x = whyNorm(b.title);
      const bs = mentionsLib.norm(b.author).split(" ").pop() || "";
      return b.why && a && x && (a === x || (a.length > 4 && x.length > 4 && (a.includes(x) || x.includes(a)))) && (!sur || !bs || sur === bs);
    });
    if (m) got.set(e.id, m.why);
  }
  // The rest: the words where the reader met each.
  const rest = todo.filter((e) => !got.has(e.id));
  if (rest.length) {
    caps ??= mentionCaps({ acct, owner: acct === OWNER_ID });
    if (caps.allow()) {
      const kept = [...store.items.list(acct, "chats", book), ...store.items.list(acct, "paperChats", book)];
      const file = paper.NAME.test(book) ? null : guideFile(lib, book);
      const units = rest.some((e) => e.text?.length) && file ? await guide.units(file).catch(() => []) : [];
      const works = rest.map((e) => {
        const where = [];
        for (const w of (e.chats || []).slice(0, 3)) {
          const c = kept.find((x) => String(x?.id) === w.id);
          if (c) where.push(mentionPart(c, w, e.id).part);
        }
        for (const t of (e.text || []).slice(0, 2)) {
          const txt = units.filter((u) => u.href === t.h).map((u) => u.text).join("\n");
          const at = t.q ? txt.indexOf(t.q) : -1;
          if (at >= 0) where.push(txt.slice(Math.max(0, at - 300), at + 200).replace(/\s+/g, " ").trim());
        }
        return { e, title: e.title, author: e.author || "", where };
      }).filter((w) => w.where.length);
      const title = rb?.title || bookInfo(acct, book).title || book.replace(/\.(epub|pdf|paper)$/i, "");
      const whys = works.length ? await mentions.whys(`${title}${rb?.author ? ` — ${rb.author}` : ""}`, works, { spend: caps.spend }) : [];
      works.forEach((w, i) => got.set(w.e.id, whys[i] || ""));
      for (const e of rest) if (!got.has(e.id)) got.set(e.id, "");
    }
  }
  if (!got.size) return 0;
  // The list again: it may have changed while Opus answered.
  const list = store.items.list(acct, "mentions", book);
  let n = 0;
  for (const e of list) {
    if (!got.has(e.id) || e.why) continue;
    const why = got.get(e.id);
    if (why) (e.why = why), n++;
    else e.whyTried = Date.now();
  }
  store.items.save(acct, "mentions", book, list);
  return n;
}
// «Покажчик», «Ще почитати» and the passages others asked about (Max 2026-12-02, server/readers.js, page
// src/renderer/readers.js): from every reader's kept explanations of the same text (the «Про книжку» key; a paper
// book by title and author). A book with readersLib.MIN of them is built by Opus in the background (READERS_RUN_MIN
// after a start, then every 6 h, one book at a time), READERS_DAY_USD a day for all, Telegram once; stats day
// `readers` { cost, n }. A built book's «Ще почитати» goes to the site's book page (POST /api/reader-more).
const readersLib = require("./readers");
const readers = new readersLib.Readers({ dir: path.join(DATA_DIR, "readers"), apiKey: process.env.ANTHROPIC_API_KEY, match: (t, a, o) => mentions.match(t, a, o) });
setTimeout(() => readers.cleanup(), 100000).unref();
setInterval(() => readers.cleanup(), 86400000).unref();
const READERS_DAY_USD = 5;
const READERS_RUN_MIN = 3;
// Max 2026-12-02: «Давай нові книжки поки не додавати. Будемо на цих тестувати»: only the books built already are
// rebuilt (as their explanations grow); a book with no file waits until this is true.
const READERS_NEW = false;
const textKeys = new Map(); // file -> { mtime, key }
async function textKey(file) {
  const mtime = fs.statSync(file).mtimeMs;
  const kept = textKeys.get(file);
  if (kept?.mtime === mtime) return kept.key;
  const key = (await guide.book(file))?.key || null;
  if (textKeys.size > 2000) textKeys.clear();
  textKeys.set(file, { mtime, key });
  return key;
}
// Which book of the readers' a reader's book is: { key, kind, file, title, author } or null.
async function readersBook(acct, lib, kind, name) {
  if (kind === "paperChats" || paper.NAME.test(name)) {
    const pb = state.users[acct]?.paper?.[name];
    const key = pb && require("./bookguide").paperKey(pb.title, pb.author ? [pb.author] : []);
    return key ? { key, kind: "paper", title: pb.title, author: pb.author || "" } : null;
  }
  const file = guideFile(lib, name);
  if (!file) return null;
  const key = await textKey(file).catch(() => null);
  if (!key) return null;
  const info = bookInfo(acct, name);
  const fixed = lib?.meta?.bookMeta?.[name];
  let title = fixed?.title || info.title;
  let author = (fixed?.authors || info.authors || []).join(", ");
  if (!title) {
    const meta = (await guide.units(file).catch(() => null))?.meta || {};
    title = meta.title || name.replace(/\.epub$/i, "");
    author ||= (meta.authors || []).join(", ");
  }
  return { key, kind: "epub", file, title, author, free: isFree(name) ? name : "" };
}
// A kept explanation as the build reads it: the first turn only, no translations.
function readerItem(acct, kind, c) {
  const t = c?.turns?.[0];
  if (!t?.a || c.mode === "translate") return null;
  return { id: String(c.id || ""), acct, cfi: c.cfi || "", chapter: c.chapter || "", page: kind === "paperChats" ? Number(c.page) || 0 : 0, sel: String(c.sel || "").slice(0, 600), q: String(t.q || "").slice(0, 400), a: String(t.a) };
}
function readersDay() {
  const day = statsDay();
  const d = ((state.stats ??= { since: day, days: {} }).days[day] ??= { explains: 0, users: {}, guests: 0, models: {} });
  return (d.readers ??= { cost: 0, n: 0 });
}
let readersBusy = false;
const readersSent = new Set(); // keys whose «Ще почитати» went to the site since this start
async function readersRun() {
  if (readersBusy || !process.env.ANTHROPIC_API_KEY) return;
  readersBusy = true;
  // Fly stops an idle machine (auto_stop_machines) whatever runs inside it: a build cut there is paid for and lost
  // (2026-12-02, two restarts within a minute of a build). A request through Fly's proxy every 30 s keeps it up.
  const awake = READER_DOMAIN ? setInterval(() => fetch(`https://${READER_DOMAIN}/manifest.json`, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(10000) }).catch(() => {}), 30000) : null;
  try {
    const groups = new Map(); // key -> group
    for (const r of store.items.chatCounts()) {
      if (!state.accounts[r.acct] && r.acct !== OWNER_ID) continue;
      const b = await readersBook(r.acct, libOf(r.acct), r.kind, r.book).catch(() => null);
      if (!b) continue;
      const g = groups.get(b.key) || { ...b, n: 0, from: [] };
      g.n += r.n;
      g.from.push(r);
      groups.set(b.key, g);
    }
    // A paper book from MIN_PAPER explanations, past READERS_NEW (Max 2026-12-04, variant В: its questions give the
    // «Підготувати» index its pages).
    const paperOk = (g) => g.kind === "paper" && g.from.some((r) => paperIndexFor(r.acct));
    const min = (g) => (paperOk(g) ? readersLib.MIN_PAPER : readersLib.MIN);
    for (const g of [...groups.values()].filter((x) => x.n >= min(x)).sort((a, b) => b.n - a.n)) {
      if (!READERS_NEW && !paperOk(g) && !readers.read(g.key, false)) continue;
      g.items = g.from.flatMap((r) => store.items.list(r.acct, r.kind, r.book).map((c) => readerItem(r.acct, r.kind, c)).filter(Boolean));
      if (!readers.due(g, min(g))) {
        // Built before: its «Ще почитати» goes to the site once a start (a catalog match found since, a lost POST).
        if (!readersSent.has(g.key)) readersSent.add(g.key), readersToSite(g.key).catch((err) => console.error(`reader-more ${g.key}:`, err.message));
        continue;
      }
      const z = readersDay();
      if (z.cost >= READERS_DAY_USD) {
        if (!z.told) (z.told = true), saveState(), telegram(`«Покажчик»: сьогодні вже $${READERS_DAY_USD} на книжки з поясненнями читачів, решта завтра.`);
        break;
      }
      if (g.free) {
        g.names = glossaryNames.get(g.free)?.names || null;
        const chapters = new Map();
        for (const u of await guide.units(g.file)) chapters.set(u.href, (chapters.get(u.href) || "") + u.text);
        g.chapters = [...chapters].map(([href, text]) => ({ href, text }));
      }
      const t = Date.now();
      try {
        await readers.build(g, {
          spend: (c) => {
            z.cost = Math.round((z.cost + c) * 10000) / 10000;
            saveState();
          },
        });
        z.n++;
        saveState();
        console.log(`readers: «${g.title}» ${g.items.length} explanations, ${((Date.now() - t) / 1000).toFixed(0)} s`);
        readersSent.add(g.key);
        readersToSite(g.key).catch((err) => console.error(`reader-more ${g.key}:`, err.message));
      } catch (err) {
        console.error(`readers «${g.title}»:`, err.message);
      }
    }
  } finally {
    readersBusy = false;
    clearInterval(awake);
  }
}
setTimeout(() => readersRun().catch((err) => console.error("readers:", err.message)), READERS_RUN_MIN * 60000).unref();
setInterval(() => readersRun().catch((err) => console.error("readers:", err.message)), 6 * 3600000).unref();
// «Ще почитати» on the site's page of the book (when the catalog has it): the books, the catalog's by their page.
async function readersToSite(key) {
  const r = readers.read(key, false);
  const ownerKey = state.accounts?.[OWNER_ID]?.key;
  if (!r || !ownerKey) return;
  const cat = await mentions.match(r.title, r.author).catch(() => null);
  if (!cat?.href) return;
  const books = r.books.map((b) => ({ title: b.title, author: b.author, href: b.cat?.href || "" }));
  const res = await fetch(`${WEB_URL}/api/reader-more`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: ownerKey, href: cat.href, books, index: r.index.length }), signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
// The reader's book: its built file and where the reader is.
async function readersFor(req, name) {
  const pb = !req.guest && paper.NAME.test(name) ? userState(req.acct).paper?.[name] : null;
  const lib = req.guest ? null : req.lib;
  const b = pb ? await readersBook(req.acct, lib, "paperChats", name) : await readersBook(req.acct, lib, "chats", name);
  return b ? { b, r: readers.read(b.key) } : null;
}
// An e-book's «Імена й поняття» and «Ще почитати» from its own text (Max 2026-12-03, «Одна дія, з тексту»): Opus reads
// the whole book once for every reader of the same text (readers.buildText, DATA_DIR/readers/text/<key>.json), in the
// background; the day's READERS_DAY_USD with the rest. → { key, state } or { error }.
// «Імена й поняття» from the text for every e-book (Max 2026-12-05, «Теж для всіх», in place of «Словничок»): made
// when a signed-in reader opens it, once for every reader of the same text (readersText), INDEX_ACCOUNT books a
// reader a day (Max none), INDEX_AT_ONCE at a time, READERS_DAY_USD a day for all. No publishers' books, no PDFs.
// The first reader sees it at the next opening (1–3 min).
const INDEX_ACCOUNT = 3;
const INDEX_AT_ONCE = 2;
async function indexOnOpen(acct, lib, name) {
  if (!process.env.ANTHROPIC_API_KEY || !/\.epub$/i.test(name) || readers.texting.size >= INDEX_AT_ONCE) return;
  const z = readersDay();
  const mine = ((z.open ??= {})[acct] ??= []);
  if (mine.includes(name) || (acct !== OWNER_ID && mine.length >= INDEX_ACCOUNT)) return;
  try {
    const b = await readersBook(acct, lib, "chats", name);
    if (!b?.file || readers.textState(b.key)) return;
    mine.push(name);
    const r = await readersText(acct, lib, name);
    console.log(`readers: index on open ${acct} ${name} → ${r.state || r.error}`);
  } catch (err) {
    console.error("readers: index on open:", err.message);
  }
}
async function readersText(acct, lib, name, again = false) {
  if (!name || paper.NAME.test(name) || !/\.epub$/i.test(name)) return { error: "epub" };
  const b = await readersBook(acct, lib, "chats", name);
  if (!b?.file) return { error: "book" };
  const state = readers.textState(b.key);
  if (state === "building" || (state === "ready" && !again)) return { key: b.key, state };
  const z = readersDay();
  if (acct !== OWNER_ID && z.cost >= READERS_DAY_USD) return { key: b.key, state: "cap" };
  const units = await guide.units(b.file);
  const names = b.free ? glossaryNames.get(b.free)?.names : namesOf(lib).get(name)?.names;
  if (!readers.buildText({ key: b.key, file: b.file, title: b.title, author: b.author, units, names: names || null }, { spend: (c) => ((z.cost = Math.round((z.cost + c) * 10000) / 10000), saveState()) })) return { key: b.key, state: "building" };
  // Fly's autostop cuts a long build (readersRun's note): a request through its proxy every 30 s while it runs.
  if (READER_DOMAIN) {
    const awake = setInterval(() => {
      if (!readers.texting.has(b.key)) return clearInterval(awake);
      fetch(`https://${READER_DOMAIN}/manifest.json`, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(10000) }).catch(() => {});
    }, 30000);
  }
  return { key: b.key, state: "building" };
}
// GET /api/readers?book=[&at=<the page's CFI>][&page=]: the index and books up to the reader's place (all for a
// finished book). { none } when the book has none. (The marks of the text went 2026-12-02, Max: «Не зайшло мені».)
// A paper book also has `known` (its «Підготувати» index: "" never asked, building, ready, none, failed) and `prep`
// (the reader may press it), and its index is paperIndex's: by part from what Opus knows, by page from explanations.
api.get("/readers", async (req, res) => {
  const name = safeBookName(req.query.book);
  if (!name) return res.json({ none: true });
  const f = await readersFor(req, name).catch(() => null);
  const u = req.guest ? guestState(req.guest) : userState(req.acct);
  const pb = f?.b.kind === "paper" ? u.paper?.[name] : null;
  if (pb) {
    const known = readers.knownState(f.b.key);
    const k = known === "ready" ? readers.readKnown(f.b.key) : null;
    const prep = paperIndexFor(req.acct);
    if (!f.r && !k && !prep) return res.json({ none: true });
    const page = Number(req.query.page) || Number(pb.page) || null;
    const pages = Number(pb.pages) || (k?.fiction ? Number((await siteAbout(pb.title, pb.author || "").catch(() => null))?.pages) || 0 : 0);
    return res.json({ ...readersLib.paperIndex(f.r, k, { page, pages, all: !!u.finished?.[name] }), known, prep });
  }
  const t = f?.b ? readers.readText(f.b.key) : null;
  const r = readersLib.withText(f?.r, t);
  if (!r) return res.json({ none: true });
  const at = clean(req.query.at, 300) || u.positions?.[name] || "";
  const page = Number(req.query.page) || Number(u.paper?.[name]?.page) || null;
  const pct = Number.isFinite(u.progress?.[name]?.pct) ? u.progress[name].pct : null;
  res.json(readersLib.forReader(r, { pos: readersLib.cfiKey(at), page, pct, all: !!u.finished?.[name] }));
});
// «Імена й поняття · Підготувати» of a paper book (Max 2026-12-04, variant В): Opus writes the whole book's index from
// what it knows of it, once for every reader of that book (readers.buildKnown). For all since 2026-12-04 (Max saw
// Ширер's: «Клас, вмикай»). The day's $READERS_DAY_USD for all, PAPER_INDEX_DAY a reader; Max none.
const PAPER_INDEX_ALL = true;
const PAPER_INDEX_DAY = 5;
const paperIndexFor = (acct) => !!acct && (PAPER_INDEX_ALL || acct === OWNER_ID);
api.post("/readers/prepare", guestsCannot("Без входу не можна."), async (req, res) => {
  const name = safeBookName(req.body?.book);
  const pb = name && paper.NAME.test(name) ? userState(req.acct).paper?.[name] : null;
  if (!pb || !paperIndexFor(req.acct)) return res.status(404).json({ error: "Немає такої книжки." });
  const key = require("./bookguide").paperKey(pb.title, pb.author ? [pb.author] : []);
  const state = readers.knownState(key);
  if (state === "building" || state === "ready" || state === "none") return res.json({ known: state });
  const z = readersDay();
  const mine = ((z.known ??= {})[req.acct] || 0);
  if (!process.env.ANTHROPIC_API_KEY || z.cost >= READERS_DAY_USD || (req.acct !== OWNER_ID && mine >= PAPER_INDEX_DAY)) return res.json({ capped: true });
  z.known[req.acct] = mine + 1;
  saveState();
  const blurb = (await siteAbout(pb.title, pb.author || "").catch(() => null))?.blurb || "";
  readers.buildKnown({ key, title: pb.title, author: pb.author || "", blurb }, {
    spend: (c) => {
      z.cost = Math.round((z.cost + c) * 10000) / 10000;
      saveState();
    },
  });
  res.json({ known: "building" });
});
// GET /api/mentions?book=: that book's (the page reading it: links for old explanations, the list); with no book,
// every book's: { books: { path: [entry] } } for «Нотатки»; `cat` = the catalog's book, null = not there, none = not
// asked yet; `why` = why it is in the book (mentionWhys). Hidden ones (`gone`) stay out. `wait`: the catalog is
// still being asked for some (the page asks again in a few seconds), `whys`: whys are being made (in ~20 s).
api.get("/mentions", (req, res) => {
  if (req.guest) return res.json({ books: {} });
  const one = req.query.book ? String(req.query.book) : "";
  const all = one ? { [one]: store.items.list(req.acct, "mentions", one) } : store.items.books(req.acct, "mentions");
  const books = {};
  let asked = 0;
  let whys = false;
  for (const [b, list] of Object.entries(all)) {
    for (const e of list) if (!e.gone && asked < 20 && mentions.known(e.title, e.author) === undefined) asked++, mentions.match(e.title, e.author, e.orig).catch(() => {});
    // Not in the catalog and no original yet (bot №17): looked for a few at a time (ORIG_AT_ONCE), the page asks again.
    for (const e of list) if (!e.gone && asked < 20 && mentions.known(e.title, e.author) === null && mentions.cat[mentionsLib.keyOf(e.title, e.author)]?.o === undefined && mentionShown(e)) mentionOrigin(req.acct, e), mentions.origAsking.has(mentionsLib.keyOf(e.title, e.author)) && asked++;
    const shown = list.filter(mentionShown);
    if (!shown.length) continue;
    books[b] = shown.map(mentionOut);
    if (shown.some(whyTodo)) whys = true, mentionWhysLater(req.acct, b, 0);
  }
  res.json({ books, wait: asked > 0 || (whys && !!process.env.ANTHROPIC_API_KEY), whys });
});
// The paragraph of a kept explanation `c` that names the title `id` (its place `w` in the list): with the title's link,
// else with the words Haiku found (`q`), else the first answer's first; a long one cut to ~500 characters round it.
function mentionPart(c, w, id) {
  const turns = Array.isArray(c.turns) && c.turns.length ? c.turns : [{ q: c.q || "", a: c.answer || c.a || "" }];
  // The paragraph with this title's link, else with the words Haiku found (`q`), else the first answer's first.
  let found = null;
  for (const t of turns) {
    for (const para of String(t.a || "").split(/\n\s*\n|\n(?=[-*•]|\d+\.)/)) {
      const link = mentionsLib.parseLinks(para).find((l) => mentionsLib.keyOf(l.title, l.author) === id);
      if (link) found = { t, para, words: link.label };
      else if (w.q && para.includes(w.q)) found = { t, para, words: w.q };
      if (found) break;
    }
    if (found) break;
  }
  found ??= { t: turns[0], para: String(turns[0].a || "").split(/\n\s*\n/)[0] || "", words: "" };
  let part = mentionsLib.strip(found.para).replace(/[*_#>`]+/g, "").replace(/^\s*(?:[-•]|\d+\.)\s+/, "").replace(/\s+/g, " ").trim();
  // A long paragraph: about 500 characters round the title.
  if (part.length > 520) {
    const at = Math.max(0, part.indexOf(found.words));
    const from = Math.max(0, at - 220);
    part = `${from ? "…" : ""}${part.slice(from, from + 500).trim()}${from + 500 < part.length ? "…" : ""}`;
  }
  return { found, part };
}
// Where a title was met (Max 2026-12-02: «як подивитися це пояснення»): GET /api/mentions/where?book&id → the
// explanations that name it, newest first (the selected passage, the question, the answer's paragraph with the title
// and `hit` = its words there, for the card to show; `kind` chat / paperChat for «Перейти») and the chapters of the
// text (`h` spine href, `c` heading).
const WHERE_SHOW = 3;
api.get("/mentions/where", (req, res) => {
  if (req.guest) return res.json({ chats: [], text: [] });
  const book = String(req.query.book || "");
  const id = String(req.query.id || "");
  const e = store.items.list(req.acct, "mentions", book).find((x) => x.id === id);
  if (!e) return res.json({ chats: [], text: [] });
  const kept = [...bookItems(req, "chats", book).map((c) => [c, "chat"]), ...bookItems(req, "paperChats", book).map((c) => [c, "paperChat"])];
  const chats = [];
  for (const w of e.chats || []) {
    const hit = kept.find(([c]) => String(c?.id) === w.id);
    if (!hit) continue;
    const [c, kind] = hit;
    const { found, part } = mentionPart(c, w, id);
    chats.push({ id: String(c.id), kind, at: c.at || c.createdAt || 0, c: w.c || c.chapter || (c.page ? `стор. ${c.page}` : ""), sel: String(c.sel || c.text || c.selection || "").slice(0, 300), q: String(found.t.q || "").slice(0, 200), part, hit: mentionsLib.strip(found.words).replace(/[«»"*_]/g, "").trim() });
  }
  chats.sort((a, b) => b.at - a.at);
  res.json({ chats: chats.slice(0, WHERE_SHOW), more: Math.max(0, chats.length - WHERE_SHOW), text: (e.text || []).slice(0, WHERE_SHOW).map((t) => ({ h: t.h, c: t.c || "" })) });
});
// A chapter's titles (spine file `href`, its heading `c`): Haiku once for the file; a signed-in reader's list gets them.
api.get("/mentions/text", async (req, res) => {
  const name = safeBookName(req.query.book);
  const file = guideFile(req.guest ? null : req.lib, name);
  const href = clean(req.query.href, 300);
  if (!file || !href) return res.json({ none: true });
  try {
    const r = await mentions.chapter(file, href, { title: req.guest ? "" : bookInfo(req.acct, name).title || "", ...mentionCaps(req) });
    if (r.books) {
      // Only a catalog book by its author (mentions.textShown); titles the catalog wasn't asked about yet are asked,
      // a few at a time, while the page waits as for Haiku.
      const ask = r.books.filter((b) => mentions.textShown(b) === undefined);
      if (ask.length) {
        for (const b of ask.slice(0, 8)) mentions.match(b.title, b.author, b.orig).catch(() => {});
        return res.json({ building: true });
      }
      r.books = r.books.filter((b) => mentions.textShown(b));
      if (!req.guest) keepMentions(req.acct, name, r.books, { h: href, c: clean(req.query.c, 200) });
    }
    res.json(r);
  } catch (err) {
    res.json({ error: err.message });
  }
});
// The card of a title: the catalog's book and, for a signed-in reader, where to get it and whether it is on the
// «Хочу прочитати» shelf (the site's /api/reader-want with `hrefs`, the same shape «Хочу прочитати» has).
api.get("/mentions/card", async (req, res) => {
  const title = clean(req.query.title, 200);
  const author = clean(req.query.author, 120);
  if (!title) return res.status(400).json({ error: "title" });
  let cat = null;
  // `href`: a book whose catalog page is known already (a topic's book in «Нотатки»): only its shelf state.
  const href = clean(req.query.href, 500);
  try {
    cat = href ? { href } : await mentions.match(title, author, clean(req.query.orig, 200));
    // Not in the catalog: the original (bot №17/№21), whose answer also names the English edition; only in English in
    // the catalog (bot №4): that edition is looked for once a book.
    if (!href && !cat?.href && !req.guest) {
      const caps = mentionCaps(req);
      await mentions.origin(title, author, clean(req.query.orig, 200), caps);
      if (caps.allow()) cat = (await mentions.viaEnglish(title, author, clean(req.query.orig, 200), { spend: caps.spend })) || cat;
    }
  } catch {}
  const original = cat?.href ? null : mentions.originKnown(title, author);
  // Asked for already and still looked for (or not found): «✓ У «Хочу прочитати»».
  const pending = !cat?.href && !req.guest && (userState(req.acct).wantNew || []).some((e) => sameWant(e, title, author));
  if (!cat?.href || req.guest || !state.accounts[req.acct]?.key) return res.json({ cat, book: null, ...(original ? { original } : {}), ...(pending ? { pending } : {}) });
  try {
    const r = await fetch(`${WEB_URL}/api/reader-want`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: req.acct, key: state.accounts[req.acct].key, hrefs: [cat.href] }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    res.json({ cat, book: (await r.json()).books?.[0] || null });
  } catch (err) {
    console.error(`mentions card ${req.acct}:`, err.message);
    res.json({ cat, book: null });
  }
});
// «Хочу прочитати» on the card: the book onto the site's want shelf (POST /api/reader-wantit).
api.post("/mentions/want", noScratch, async (req, res) => {
  const href = clean(req.body?.href, 500);
  if (!state.accounts[req.acct]?.key || !href) return res.status(400).json({ error: "Немає книжки." });
  try {
    // `off`: out of «Хочу прочитати» (want.js card, bot №63).
    const r = await fetch(`${WEB_URL}/api/reader-wantit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: req.acct, key: state.accounts[req.acct].key, href, off: !!req.body?.off }), signal: AbortSignal.timeout(10000) });
    const a = await r.json();
    if (!r.ok) return res.status(502).json({ error: a.error || "Сайт не відповів." });
    wantKept.delete(req.acct);
    shelfKept.delete(req.acct);
    res.json(a);
  } catch {
    res.status(502).json({ error: "Сайт не відповів." });
  }
});
// «Хочу прочитати» for a mentioned book the catalog lacks (bot №66; Max 2026-12-02, bot report id 116, variant Б of
// canvas RbrSYKq2KAEpawHYPtWU9c: «просто додасть»). The tap answers at once: the book goes into the account's own
// list (`wantNew` in userState: {t, a, o, at, tried, en}), and in the background the site looks for its Ukrainian
// edition (`/api/reader-wantnew`); none = Haiku names the English edition (mentions.english, once a book) and the
// site looks for that (`english`). Found = on the site's shelf, out of the list, and the mention's catalog match for
// everyone (mentions.remember). Not found = it stays here (shown in «Пошук» → «Українською немає») and is asked again
// after WANTNEW_AGAIN_DAYS; the site busy = the next hourly round.
const WANTNEW_MAX = 100;
const WANTNEW_AGAIN_DAYS = 7;
const wantNewOf = (acct) => (userState(acct).wantNew ??= []);
const sameWant = (e, title, author) => mentionsLib.keyOf(e.t, e.a) === mentionsLib.keyOf(title, author);
const wantNewBusy = new Set(); // acct|key being asked now
async function wantNewTry(acct, e) {
  const k = `${acct}|${mentionsLib.keyOf(e.t, e.a)}`;
  const key = state.accounts[acct]?.key;
  if (!key || wantNewBusy.has(k)) return;
  wantNewBusy.add(k);
  const ask = async (title, author, english) => {
    const r = await fetch(`${WEB_URL}/api/reader-wantnew`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: acct, key, title, author, english }), signal: AbortSignal.timeout(30000) });
    if (r.status === 404) return null;
    const a = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`site ${r.status} ${a.error || ""}`);
    return a;
  };
  try {
    let found = await ask(e.t, e.a, false);
    if (!found && e.en === undefined) {
      const caps = mentionCaps({ acct, owner: acct === OWNER_ID });
      e.en = caps.allow() ? (await mentions.english(e.t, e.a, e.o, { spend: caps.spend })) || null : undefined;
      saveState();
    }
    if (!found && e.en) found = await ask(e.en.title, e.en.author, true);
    if (found) {
      mentions.remember(e.t, e.a, found.book);
      const list = wantNewOf(acct);
      const i = list.indexOf(e);
      if (i >= 0) list.splice(i, 1);
      wantKept.delete(acct);
      shelfKept.delete(acct);
      console.log(`wantnew ${acct}: «${e.t}» → ${found.href}`);
    } else if (e.en !== undefined) e.tried = Date.now();
    saveState();
  } catch (err) {
    console.error(`wantnew ${acct} «${e.t}»: ${err.message}`);
  } finally {
    wantNewBusy.delete(k);
  }
}
// The hourly round: books not asked yet (the site was busy, a deploy) and ones not found a week ago.
function wantNewRound() {
  let n = 0;
  for (const [acct, u] of Object.entries(state.users || {}))
    for (const e of u.wantNew || []) {
      if (n >= 20) return;
      if (e.tried ? Date.now() - e.tried > WANTNEW_AGAIN_DAYS * 86400000 : Date.now() - e.at > 10 * 60000) n++, wantNewTry(acct, e);
    }
}
setInterval(wantNewRound, 3600 * 1000).unref();
api.post("/mentions/wantnew", noScratch, (req, res) => {
  const title = clean(req.body?.title, 200);
  const author = clean(req.body?.author, 200);
  if (!state.accounts[req.acct]?.key || !title) return res.status(400).json({ error: "Немає книжки." });
  const list = wantNewOf(req.acct);
  let e = list.find((x) => sameWant(x, title, author));
  if (!e) {
    e = { t: title, a: author, o: clean(req.body?.orig, 200), at: Date.now() };
    // The original's answer names the English edition already (mentions.origin): no Haiku call for it.
    const og = mentions.originKnown(title, author);
    if (og?.en) e.en = og.en;
    else if (og?.lang === "en" && og.author) e.en = { title: og.title, author: og.author };
    list.unshift(e);
    list.splice(WANTNEW_MAX);
    saveState();
    wantKept.delete(req.acct);
    wantNewTry(req.acct, e);
  }
  res.json({ ok: true, status: "want" });
});
// Out of the account's own list (the «Українською немає» card's «Прибрати з «Хочу прочитати»»).
api.delete("/mentions/wantnew", noScratch, (req, res) => {
  const list = wantNewOf(req.acct);
  const i = list.findIndex((x) => sameWant(x, clean(req.query.title, 200), clean(req.query.author, 200)));
  if (i >= 0) list.splice(i, 1), saveState(), wantKept.delete(req.acct);
  res.json({ ok: true });
});
// «Прибрати зі згаданих»: hidden for good in that book (the text's Haiku would bring it back otherwise).
api.delete("/mentions", noScratch, (req, res) => {
  const book = String(req.query.book || "");
  const id = String(req.query.id || "");
  const list = store.items.list(req.acct, "mentions", book);
  const e = list.find((x) => x.id === id);
  if (!e) return res.status(404).json({ error: "Немає такої." });
  e.gone = true;
  store.items.save(req.acct, "mentions", book, list);
  res.json({ ok: true });
});

// The explanations kept before the links (Max 2026-11-26: «проганяємо по старих поясненнях»): Haiku over every
// account's kept explanations with no link yet, 12 a call (~8 ¢ for all of them on 2026-11-26); what it finds goes
// into the lists with `q` (the page makes those words tappable). POST /agent/mentions {"run":true}; GET = how far.
const mentionsFill = { running: false };
async function fillMentions({ only = "" } = {}) {
  if (mentionsFill.running) return;
  Object.assign(mentionsFill, { running: true, started: new Date().toISOString(), accounts: 0, chats: 0, withBooks: 0, found: 0, cost: 0, error: "", done: false, sample: [] });
  try {
    const titleOf = adminTitles();
    const accts = only ? [only] : [...new Set([OWNER_ID, ...Object.keys(state.accounts || {})])];
    for (const acct of accts) {
      const todo = [];
      for (const kind of ["chats", "paperChats"]) {
        for (const [book, list] of Object.entries(store.items.books(acct, kind))) {
          const pb = kind === "paperChats" ? userState(acct).paper?.[book] : null;
          const title = pb ? `${pb.title}${pb.author ? `, ${pb.author}` : ""}` : titleOf(acct, book) || book.replace(/\.[a-z0-9]+$/i, "");
          for (const c of list) {
            const turns = (Array.isArray(c?.turns) ? c.turns : []).filter((t) => t?.a && !mentionsLib.parseLinks(t.a).length);
            if (c?.mode === "translate" || !turns.length) continue;
            todo.push({ id: String(c.id), path: book, book: title, turns, c: c.chapter || (c.page ? `стор. ${c.page}` : "") });
          }
        }
      }
      if (!todo.length) continue;
      mentionsFill.accounts++;
      mentionsFill.chats += todo.length;
      const found = await mentions.fromChats(todo, { spend: (c) => (mentionsFill.cost = Math.round((mentionsFill.cost + c) * 10000) / 10000) });
      for (const c of todo) {
        const f = found[c.id];
        if (!f) continue;
        mentionsFill.withBooks++;
        mentionsFill.found += f.length;
        keepMentions(acct, c.path, f, { chat: c.id, c: c.c });
        if (mentionsFill.sample.length < 30) mentionsFill.sample.push(`${c.book}: ${f.map((x) => `${x.title} (${x.author || "?"})`).join("; ")}`);
      }
    }
    mentionsFill.done = true;
  } catch (err) {
    mentionsFill.error = err.message;
    console.error("mentions fill:", err.message);
  } finally {
    mentionsFill.running = false;
    mentionsFill.ended = new Date().toISOString();
  }
}
api.post("/scratch/:id/thought", noScratch, (req, res) => {
  const it = scratch.think(req.acct, req.params.id, { text: req.body?.text, voice: !!req.body?.voice });
  if (!it) return res.status(404).json({ error: "Запису немає." });
  res.json({ item: scratchOut(req, scratchRun(req, it)) });
});
api.delete("/scratch/:id/thought/:tid", noScratch, (req, res) => {
  const it = scratch.unthink(req.acct, req.params.id, req.params.tid);
  return it ? res.json({ item: scratchOut(req, it) }) : res.status(404).json({ error: "Запису немає." });
});
api.post("/scratch", noScratch, (req, res) => {
  let photo = null;
  if (typeof req.body?.photo === "string" && req.body.photo) {
    photo = Buffer.from(req.body.photo, "base64");
    if (photo.length < 1000 || photo.length > 6e6 || photo[0] !== 0xff || photo[1] !== 0xd8) return res.status(400).json({ error: "Фото не прочиталося." });
  }
  let it = scratch.add(req.acct, { text: req.body?.text, photo, voice: !!req.body?.voice });
  if (!it) return res.status(400).json({ error: "Порожній запис." });
  // A new topic made from a mentioned book's card (mentions.js) starts with that book in it, before Opus is asked.
  if (req.body?.mention) it = scratch.mention(req.acct, it.id, req.body.mention) || it;
  // …and one made from a book's page in «Нотатки» starts with that book of the reader's own.
  if (typeof req.body?.book === "string" && req.body.book) it = scratch.link(req.acct, it.id, req.body.book, true) || it;
  res.json({ item: scratchOut(req, scratchRun(req, it)) });
});
api.post("/scratch/:id/ask", noScratch, (req, res) => {
  const again = req.body?.again || req.body?.more;
  const it = again ? scratch.update(req.acct, req.params.id, (x) => (x.status = "wait")) : scratch.refine(req.acct, req.params.id, req.body?.text);
  if (!it) return res.status(404).json({ error: "Запису немає." });
  res.json({ item: scratchOut(req, scratchRun(req, it, !!req.body?.more)) });
});
api.patch("/scratch/:id", noScratch, (req, res) => {
  const b = req.body || {};
  // A suggested book goes by its place in the list and, from 2026-11-28, its title too: a change queued offline (or
  // made on a second device) may come after «Порадити ще» moved the list on, and the title finds the same book.
  const at = (i) => scratch.indexOf(req.acct, req.params.id, i, b.title);
  const it = b.mention && typeof b.mention === "object" ? scratch.mention(req.acct, req.params.id, b.mention, b.on !== false) : typeof b.book === "string" ? scratch.link(req.acct, req.params.id, b.book, !!b.on) : Number.isInteger(b.wanted) ? scratch.wanted(req.acct, req.params.id, at(b.wanted), b.on !== false) : Number.isInteger(b.no) ? scratch.decline(req.acct, req.params.id, at(b.no)) : scratch.setState(req.acct, req.params.id, b.state);
  return it ? res.json({ item: scratchOut(req, it) }) : res.status(404).json({ error: "Запису немає." });
});
api.delete("/scratch/:id", noScratch, (req, res) => res.json({ ok: scratch.remove(req.acct, req.params.id) }));
api.get("/scratch/:id/photo", noScratch, (req, res) => {
  const f = scratch.photoFile(req.acct, req.params.id);
  if (!f || !fs.existsSync(f)) return res.status(404).end();
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  res.type("jpeg").sendFile(f);
});

api.get("/wish", (req, res) => res.json({ wish: req.guest ? [] : userState(req.acct).wish || [] }));
api.post("/wish", guestsCannot("Без входу список бажаного недоступний."), (req, res) => {
  const title = clean(req.body?.title, 300);
  if (!title) return res.status(400).json({ error: "Вкажіть назву." });
  const u = userState(req.acct);
  const item = { id: crypto.randomBytes(6).toString("hex"), title, author: clean(req.body?.author, 300), addedAt: Date.now() };
  u.wish = [item, ...(u.wish || [])].slice(0, 500);
  saveState();
  res.json({ item, wish: u.wish });
});
api.delete("/wish/:id", guestsCannot("Без входу список бажаного недоступний."), (req, res) => {
  const u = userState(req.acct);
  u.wish = (u.wish || []).filter((w) => w.id !== req.params.id);
  saveState();
  res.json({ wish: u.wish });
});

// Guests read the demo book and nothing else: no uploads, no edits, no shared caches.
api.put("/books/:name", guestsCannot("Без входу не можна додавати книжки. Увійдіть, щоб завантажити свою."));
api.patch("/books/:name", guestsCannot("Без входу не можна редагувати книжки."));
api.delete("/books/:name", guestsCannot("Без входу не можна видаляти книжки."));
api.post("/trash/restore", guestsCannot("Без входу нема видалених книжок."));
api.post("/trash/forget", guestsCannot("Без входу нема видалених книжок."));
api.post("/books/:name/epub", guestsCannot("Без входу книжки не змінюються."));
api.put("/reflow", guestsCannot("Без входу конвертація PDF не зберігається."));
api.get("/reflow", (req, res, next) => (req.guest ? res.status(204).end() : next()));

// Upload: PUT /api/books/<file name> with the raw file as the body.
// Uploads (security review 2026-11-04, Max OK): a file is read whole into memory on a 512 MB machine with a
// 3 GB disk, so one account could bring the reader down for everyone. Now a reader's file is at most 100 MB,
// their library (books, trash, PDF text versions) at most 1 GB, two uploads run at a time, and none starts
// when the disk would have under 300 MB left. The owner keeps the old 300 MB and no quota.
// 2026-11-05 (scaling review, Max OK): a library at most 300 MB, since all readers share one 3 GB disk; a file
// someone already uploaded is kept once (store.writeBook), so a popular book costs the disk only once.
const UPLOAD_MAX = 100 * 1024 * 1024;
const ACCOUNT_QUOTA = 300 * 1024 * 1024;
const DISK_RESERVE = 300 * 1024 * 1024;
let uploadsRunning = 0;
function dirSize(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) n += fs.statSync(path.join(e.parentPath ?? e.path, e.name)).size;
  }
  return n;
}
const mb = (n) => Math.round(n / 1048576);
const uploadGuard = (req, res, next) => {
  const len = Number(req.get("content-length")) || 0;
  if (!req.owner) {
    if (len > UPLOAD_MAX) return res.status(413).json({ error: `Файл завеликий: до ${mb(UPLOAD_MAX)} МБ.` });
    const root = path.join(ACCOUNTS_DIR, req.acct);
    const used = fs.existsSync(root) ? dirSize(root) : 0;
    if (used + len > ACCOUNT_QUOTA) return res.status(413).json({ error: `У бібліотеці вже ${mb(used)} МБ із ${mb(ACCOUNT_QUOTA)}. Видаліть щось і очистіть «Кошик».` });
  }
  try {
    const st = fs.statfsSync(DATA_DIR);
    if (st.bavail * st.bsize - len < DISK_RESERVE) {
      console.log(`upload refused: disk nearly full (${mb(st.bavail * st.bsize)} MB free)`);
      return res.status(507).json({ error: "На сервері закінчується місце. Спробуйте пізніше, ми вже знаємо." });
    }
  } catch {}
  if (uploadsRunning >= 2) return res.status(429).json({ error: "Зараз завантажується інша книжка. Спробуйте за хвилину." });
  uploadsRunning++;
  let done = false;
  const release = () => done || ((done = true), uploadsRunning--);
  res.on("finish", release);
  res.on("close", release);
  next();
};
const uploadBody = (req, res, next) => express.raw({ type: () => true, limit: req.owner ? MAX_UPLOAD : UPLOAD_MAX })(req, res, (err) => (err ? res.status(err.status || 400).json({ error: err.type === "entity.too.large" ? `Файл завеликий: до ${mb(UPLOAD_MAX)} МБ.` : "Файл не дійшов. Спробуйте ще раз." }) : next()));
api.put("/books/:name", uploadGuard, uploadBody, async (req, res) => {
  const name = safeBookName(req.params.name);
  if (!name) return res.status(400).json({ error: "Підтримуються лише EPUB і PDF." });
  if (!req.body?.length) return res.status(400).json({ error: "Порожній файл." });
  // Chytai does not take books in Russian: the file is refused, not kept.
  const lang = await bookLanguage(name, req.body);
  if (lang === "ru") return res.status(400).json({ error: "Книжки російською мовою в Chytai не завантажуються." });
  // Nor other languages for now (Max 2026-11-08): explanations cost tokens.
  if (lang === "other") {
    console.log("upload refused (language)", name, req.user);
    return res.status(400).json({ error: "Поки що Chytai читає книжки українською та англійською." });
  }
  // Nor pornography (the family library was shared with a child; the rule stays for everyone).
  const check = await checkUpload(name, req.body);
  if (check.blocked) {
    console.log("upload refused", name, req.user, check.reason);
    return res.status(400).json({ error: "Схоже, це порнографія чи еротика, тому Chytai не додав книжку до бібліотеки. Якщо це помилка, напишіть Максові." });
  }
  store.writeBook(bookFile(req.lib, name), req.body);
  // The same file again while its old copy waits in the trash: the new one stays, the old one goes.
  if (req.lib.meta.trash?.[name]) fs.rmSync(trashFile(req.lib, name), { force: true }), delete req.lib.meta.trash[name];
  (req.lib.meta.added ??= {})[name] = { by: req.acct, at: Date.now() };
  glossOf(req.lib).drop(name);
  namesOf(req.lib).drop(name);
  lazyOf(req.lib).drop(name);
  saveState();
  warmCovers(req.lib, [name]);
  res.json({ path: name });
  titleFromPages(req, name).finally(() => {
    tellSite(req.acct);
    guideOnAdd(req, name);
    if (lang === "uk" && !GLOSS_OFF) glossUpload(req.lib, name).catch((err) => console.error("glossary upload:", name, err.message));
  });
});

// A file whose metadata has no author, or a title that is only the file's name («8172 ua», «Object2026…»), is
// not found in the catalog. Its first pages usually print both (Max 2026-11-15): Haiku reads them once, and what
// it finds becomes the book's title and author, like a reader's own correction (bookMeta). Nothing else is asked.
const squash = (s) => String(s || "").toLowerCase().replace(/\.[a-z0-9]{2,4}$/, "").replace(/[^\p{L}\p{N}]+/gu, "");
async function titleFromPages(req, name) {
  try {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey || req.lib.meta.bookMeta?.[name] || aiBudgetDenied(req)) return;
    const b = (await scanLibrary(req.lib)).find((x) => path.basename(x.path) === name);
    if (!b) return;
    const t = squash(b.title);
    const f = squash(name);
    const named = b.fromName || !t || (t.length >= 3 && (f.startsWith(t) || t.startsWith(f))) || /^[\p{N}\s_-]+$/u.test(b.title);
    const noAuthor = !b.authors?.length || b.authors.every((a) => /^(unknown|невідомо|неизвестно|автор)$/i.test(a.trim()));
    if (!named && !noAuthor) return;
    const { text } = await (/\.pdf$/i.test(name) ? Promise.resolve({ text: "" }) : epubSample(fs.readFileSync(bookFile(req.lib, name))));
    const head = text.replace(/\s+/g, " ").trim().slice(0, 3000);
    if (head.length < 40) return;
    const r = await paper.readTitlePage(apiKey, head);
    recordExplain(req, r, { count: false });
    if (!r.title && !r.author) return;
    if (req.lib.meta.bookMeta?.[name]) return; // the reader corrected it meanwhile
    (req.lib.meta.bookMeta ??= {})[name] = { title: (named && r.title) || b.title, authors: r.author ? [r.author] : b.authors || [], fromPages: true };
    saveState();
    console.log(`title from pages: ${name} → ${r.title} / ${r.author}`);
  } catch (err) {
    console.error("title from pages:", name, err.message);
  }
}

// A PDF added before every upload became an EPUB (2026-11-01) becomes one now (Max, 2026-11-02, «Одіссея»):
// the browser sends the text version it reads «як книжку» (pdf-reflow.js), so the place and the notes made
// there move to the EPUB unchanged. The PDF goes to «Нещодавно видалені».
api.post("/books/:name/epub", uploadGuard, uploadBody, (req, res) => {
  const name = safeBookName(req.params.name);
  if (!name || !/\.pdf$/i.test(name) || !fs.existsSync(bookFile(req.lib, name))) return res.status(404).json({ error: "Книжки немає на сервері." });
  if (!req.body?.length) return res.status(400).json({ error: "Порожній файл." });
  let epub = name.replace(/\.pdf$/i, ".epub");
  if (fs.existsSync(bookFile(req.lib, epub))) epub = name.replace(/\.pdf$/i, " (з PDF).epub");
  if (!safeBookName(epub)) return res.status(400).json({ error: "Не вдалося назвати файл." });
  store.writeBook(bookFile(req.lib, epub), req.body);
  const meta = req.lib.meta;
  for (const key of ["added", "bookMeta"]) if (meta[key]?.[name]) meta[key][epub] = meta[key][name];
  const u = userState(req.acct);
  const from = `${name}#reflow`;
  if (u.positions?.[from]) u.positions[epub] = u.positions[from];
  if (u.posAt?.[from]) u.posAt[epub] = u.posAt[from];
  for (const key of ["progress", "opened", "finished", "unfinished", "abandoned", "nowOff", "seen", "fontSizes"]) if (u[key]?.[name] !== undefined) u[key][epub] = u[key][name];
  for (const kind of ["notes", "chats"]) {
    const list = bookItems(req, kind, name);
    const moved = list.filter((n) => n.posKey === from);
    if (!moved.length) continue;
    saveBookItems(req, kind, epub, [...bookItems(req, kind, epub), ...moved.map((n) => ({ ...n, posKey: epub }))]);
    saveBookItems(req, kind, name, list.filter((n) => n.posKey !== from));
  }
  if (u.lastBook === name) u.lastBook = epub;
  const key = customCoverKey(name);
  if (fs.existsSync(req.lib.covers)) {
    for (const f of fs.readdirSync(req.lib.covers)) {
      if (f.split(".")[0] === key) fs.copyFileSync(path.join(req.lib.covers, f), path.join(req.lib.covers, customCoverKey(epub) + f.slice(key.length)));
    }
  }
  fs.mkdirSync(path.dirname(trashFile(req.lib, name)), { recursive: true });
  fs.renameSync(bookFile(req.lib, name), trashFile(req.lib, name));
  (meta.trash ??= {})[name] = { at: Date.now() };
  saveState();
  warmCovers(req.lib, [epub]);
  tellSite(req.acct);
  res.json({ path: epub });
});

// Title and author as the library should show them: PATCH /api/books/<name> { title, authors }.
// Empty values go back to what the file itself says.
api.patch("/books/:name", (req, res) => {
  const name = safeBookName(req.params.name);
  if (!name || !fs.existsSync(bookFile(req.lib, name))) return res.status(404).json({ error: "Книжки немає на сервері." });
  const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const title = clean(req.body?.title);
  const raw = req.body?.authors;
  const authors = (Array.isArray(raw) ? raw : String(raw ?? "").split(/[,;]/)).map(clean).filter(Boolean).slice(0, 10);
  const meta = (req.lib.meta.bookMeta ??= {});
  if (title || authors.length) meta[name] = { title, authors };
  else delete meta[name];
  saveState();
  tellSite(req.acct);
  res.json({ path: name, title, authors, edited: !!meta[name] });
});

// Deleting your own book (Max, 2026-11-01, now that every library is one reader's): no question asked, the
// file goes to the library's trash for 30 days, like Apple Notes' «Recently Deleted», and can come back from
// there as it was. Only then does it go for good, with everything kept about it (purgeTrash below).
const TRASH_DAYS = 30;
const trashFile = (lib, name) => path.join(lib === OWNER_LIB ? path.join(DATA_DIR, "trash") : path.join(path.dirname(lib.dir), "trash"), name);
api.delete("/books/:name", (req, res) => {
  const name = safeBookName(req.params.name);
  const file = name && bookFile(req.lib, name);
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: "Книжки немає на сервері." });
  fs.mkdirSync(path.dirname(trashFile(req.lib, name)), { recursive: true });
  fs.renameSync(file, trashFile(req.lib, name));
  (req.lib.meta.trash ??= {})[name] = { at: Date.now() };
  const u = userState(req.acct);
  if (u.lastBook === name) delete u.lastBook;
  saveState();
  tellSite(req.acct);
  res.json({ ok: true });
});
// «Нещодавно видалені»: GET /api/trash, POST /api/trash/restore { path }.
api.get("/trash", async (req, res) => {
  if (req.guest) return res.json({ books: [], days: TRASH_DAYS });
  const trash = req.lib.meta.trash || {};
  const names = Object.keys(trash).filter((n) => fs.existsSync(trashFile(req.lib, n)));
  if (!names.length) return res.json({ books: [], days: TRASH_DAYS });
  const dir = path.dirname(trashFile(req.lib, names[0]));
  const scanned = await library.scan([dir], path.join(dir, ".cache.json")).catch(() => []);
  const meta = req.lib.meta.bookMeta || {};
  const books = names.map((n) => {
    const b = scanned.find((x) => path.basename(x.path) === n) || { title: n.replace(/\.[^.]+$/, ""), authors: [] };
    const m = meta[n];
    const custom = customCover(req.lib, n);
    return {
      path: n, title: m?.title || b.title, authors: m?.authors?.length ? m.authors : b.authors || [], deletedAt: trash[n].at, until: trash[n].at + TRASH_DAYS * 864e5,
      ext: path.extname(n).slice(1).toLowerCase(), mtime: b.mtime || 0, coverAt: custom ? Math.round(fs.statSync(custom).mtimeMs) : 0,
    };
  }).sort((x, y) => y.deletedAt - x.deletedAt);
  res.json({ books, days: TRASH_DAYS });
});
api.post("/trash/restore", (req, res) => {
  const name = safeBookName(req.body?.path);
  const from = name && trashFile(req.lib, name);
  if (!from || !fs.existsSync(from)) return res.status(404).json({ error: "Цієї книжки вже немає в нещодавно видалених." });
  if (fs.existsSync(bookFile(req.lib, name))) return res.status(409).json({ error: "У бібліотеці вже є книжка з таким файлом." });
  fs.renameSync(from, bookFile(req.lib, name));
  delete req.lib.meta.trash?.[name];
  saveState();
  tellSite(req.acct);
  res.json({ ok: true, path: name });
});
// «Видалити назавжди» in «Нещодавно видалені» (design «3a», Max 2026-11-01): gone now rather than in 30 days.
api.post("/trash/forget", (req, res) => {
  const name = safeBookName(req.body?.path);
  if (!name || !req.lib.meta.trash?.[name]) return res.status(404).json({ error: "Цієї книжки вже немає в нещодавно видалених." });
  forgetBook(req.lib, req.acct, name);
  saveState();
  res.json({ ok: true });
});
// Gone for good: the file and everything this library and its reader kept about the book (the place, progress,
// notes, a corrected title, a hand-set cover, the links that lent it out).
function forgetBook(lib, acct, name) {
  fs.rmSync(trashFile(lib, name), { force: true });
  for (const key of ["added", "bookMeta", "trash"]) delete lib.meta[key]?.[name];
  const u = state.users[acct];
  if (u) {
    for (const key of ["positions", "posAt", "progress", "opened", "setAside", "seen", "notes", "finished", "unfinished", "abandoned", "nowOff", "pageRead", "recapGap"]) {
      delete u[key]?.[name];
      delete u[key]?.[`${name}#reflow`];
    }
    if (u.lastBook === name) delete u.lastBook;
  }
  store.items.dropBook(acct, "notes", name);
  store.items.dropBook(acct, "notes", `${name}#reflow`);
  tellQuotes(acct, name);
  for (const [t, sh] of Object.entries(state.shares)) if (sh.acct === acct && sh.book === name) delete state.shares[t];
  const key = customCoverKey(name);
  if (fs.existsSync(lib.covers)) for (const f of fs.readdirSync(lib.covers)) if (f.split(".")[0] === key) fs.rmSync(path.join(lib.covers, f), { force: true });
  glossOf(lib).drop(name);
  namesOf(lib).drop(name);
  lazyOf(lib).drop(name);
}
function purgeTrash() {
  const old = Date.now() - TRASH_DAYS * 864e5;
  let n = 0;
  const each = (id, meta) => {
    for (const [name, t] of Object.entries(meta?.trash || {})) if (t.at < old) forgetBook(libOf(id), id, name), n++;
  };
  each(OWNER_ID, state.shared);
  for (const [id, meta] of Object.entries(state.libs || {})) if (id !== OWNER_ID) each(id, meta);
  if (n) saveState(), console.log(`trash: ${n} books deleted for good`);
}
setTimeout(purgeTrash, 60 * 1000).unref();
setInterval(purgeTrash, 6 * 3600 * 1000).unref();

// Cache for PDFs converted to EPUB in the browser ("як книжка" mode), one per library.
function reflowFile(lib, name, version) {
  const st = fs.statSync(bookFile(lib, name));
  const key = crypto.createHash("sha1").update(`${name}:${st.size}:${st.mtimeMs}:v${version}`).digest("hex").slice(0, 16);
  return path.join(lib.reflow, `${key}-reflow.epub`);
}

api.get("/reflow", (req, res) => {
  const name = safeBookName(req.query.path);
  try {
    const file = reflowFile(req.lib, name, String(req.query.version || ""));
    if (!fs.existsSync(file)) return res.status(204).end();
    const now = new Date();
    fs.utimes(file, now, now, () => {}); // read: sweepCaches keeps it another 60 days
    res.type("application/epub+zip").sendFile(file);
  } catch {
    res.status(404).end();
  }
});

api.put("/reflow", uploadGuard, uploadBody, (req, res) => {
  const name = safeBookName(req.query.path);
  try {
    fs.writeFileSync(reflowFile(req.lib, name, String(req.query.version || "")), req.body);
    res.json({ ok: true });
  } catch {
    res.status(404).end();
  }
});

// Streams an explanation as newline-delimited JSON events, the same events the Electron renderer gets.
// ---------- Paper books (Max, 2026-11-02): see server/paper.js ----------
const PAPER_MAX = 200;
const intOr = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : undefined);
api.post("/paper", guestsCannot("Без входу не можна додавати книжки."), (req, res) => {
  const u = userState(req.acct);
  const title = clean(req.body?.title, 300);
  if (!title) return res.status(400).json({ error: "Немає назви." });
  u.paper ??= {};
  if (Object.keys(u.paper).length >= PAPER_MAX) return res.status(400).json({ error: "Забагато паперових книжок." });
  const href = typeof req.body?.href === "string" && /^https:\/\/chytai\.org\.ua\//.test(req.body.href) ? req.body.href.slice(0, 500) : "";
  // The same book from the catalog twice is the one already there.
  const same = Object.entries(u.paper).find(([, p]) => (href && p.href === href) || (!href && p.title === title));
  if (same) {
    if (u.setAside) delete u.setAside[same[0]];
    (u.opened ??= {})[same[0]] = Date.now();
    saveState();
    return res.json({ path: same[0] });
  }
  const name = `paper-${crypto.randomBytes(5).toString("hex")}.paper`;
  const cover = typeof req.body?.cover === "string" && /^https:\/\//.test(req.body.cover) ? req.body.cover.slice(0, 1000) : "";
  u.paper[name] = { title, author: clean(req.body?.author, 300), cover, href, pages: intOr(req.body?.pages, 20000) || 0, page: 0, chapter: "", addedAt: Date.now() };
  (u.opened ??= {})[name] = Date.now();
  saveState();
  res.json({ path: name });
  guideOnAdd(req, name);
});
api.patch("/paper/:name", guestsCannot("Без входу паперових книжок немає."), (req, res) => {
  const u = userState(req.acct);
  const p = u.paper?.[req.params.name];
  if (!p) return res.status(404).json({ error: "Книжки немає." });
  const { page, pages, chapter, title, author } = req.body || {};
  // A number given right after the book was added counts from its start (the reader read those pages first).
  if (intOr(page, 20000) !== undefined) countPages(req.acct, req.params.name, page, { prev: p.page || (Date.now() - (p.addedAt || 0) < 2 * 86400000 ? 1 : 0), step: PAGE_STEP.paper });
  if (intOr(page, 20000) !== undefined) p.page = page;
  if (intOr(pages, 20000) !== undefined) p.pages = pages;
  if (typeof chapter === "string") p.chapter = chapter.trim().slice(0, 200);
  if (typeof title === "string" && title.trim()) p.title = clean(title, 300);
  if (typeof author === "string") p.author = clean(author, 300);
  (u.opened ??= {})[req.params.name] = Date.now();
  if (u.setAside) delete u.setAside[req.params.name];
  saveState();
  if (typeof title === "string" || typeof author === "string") tellQuotes(req.acct, req.params.name);
  res.json(paper.listEntry(req.params.name, p, u));
});
// A paper book's page open and in use (pinged each minute while the reader does something on it): a few
// minutes of it put the book on «Читаю зараз» on the site, as reading an e-book does (Max 2026-11-02).
api.post("/paper/:name/seen", guestsCannot("Без входу паперових книжок немає."), (req, res) => {
  if (!userState(req.acct).paper?.[req.params.name]) return res.status(404).json({ error: "Книжки немає." });
  noteReadingNow(req.acct, req.params.name);
  res.json({ ok: true });
});
// Questions about a paper book with their answers (v2, Max: «треба щоб питання зберігалися»), kept with the
// talk so far so «Уточнити» can go on: u.paperChats[name] = [{ id, turns: [{ q, a }], messages, sel, page, at }].
const CHATS_MAX = 300;
const CHAT_BYTES = 200 * 1024;
// The small picture of a question's page lives in a file of its own, not in state.json, which is written
// whole on every change (Max 2026-11-05): accounts/<id>/paper-img/<book hex>-<chat id>.jpg.
const PAPER_IMG = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/;
const paperImgFile = (acct, name, id) => path.join(ACCOUNTS_DIR, acct, "paper-img", `${name.slice(6, 16)}-${id}.jpg`);
function savePaperImg(acct, name, id, img) {
  const m = typeof img === "string" && img.length < 120 * 1024 && PAPER_IMG.exec(img);
  if (!m) return false;
  const file = paperImgFile(acct, name, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(m[1], "base64"));
  return true;
}
function dropPaperImgs(acct, name, chats) {
  for (const c of chats || []) if (c?.imgFile) fs.rmSync(paperImgFile(acct, name, c.id), { force: true });
}
// Once: the pictures kept inside state.json before move out into files.
{
  let moved = 0;
  for (const [acct, u] of Object.entries(state.users || {})) {
    if (!ACCOUNT_ID.test(acct)) continue;
    for (const [name, list] of Object.entries(u.paperChats || {})) {
      if (!paper.NAME.test(name)) continue;
      for (const c of list || []) {
        if (!c?.img) continue;
        try {
          if (savePaperImg(acct, name, c.id, c.img)) (c.imgFile = true), moved++;
          delete c.img;
        } catch (err) {
          console.error("paper img move:", err.message);
        }
      }
    }
  }
  if (moved) console.log(`paper: ${moved} pictures moved out of state.json`), saveState();
}
api.get("/paper/:name/chats", guestsCannot("Без входу паперових книжок немає."), (req, res) => {
  const list = bookItems(req, "paperChats", req.params.name);
  const url = (c) => `/api/paper/${encodeURIComponent(req.params.name)}/chats/${c.id}/img`;
  res.json({ chats: list.map(({ imgFile, ...c }) => ({ ...c, img: imgFile ? url(c) : c.img || "" })) });
});
api.get("/paper/:name/chats/:id/img", guestsCannot("Без входу паперових книжок немає."), (req, res) => {
  const c = bookItems(req, "paperChats", req.params.name).find((x) => x.id === req.params.id);
  if (!c?.imgFile) return res.status(404).end();
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  res.sendFile(paperImgFile(req.acct, req.params.name, c.id), (err) => err && !res.headersSent && res.status(404).end());
});
api.put("/paper/:name/chats/:id", guestsCannot("Без входу паперових книжок немає."), (req, res) => {
  const u = userState(req.acct);
  if (!u.paper?.[req.params.name]) return res.status(404).json({ error: "Книжки немає." });
  const { turns, messages, sel, page, at, img } = req.body || {};
  if (!/^[a-z0-9]{4,40}$/.test(req.params.id) || !Array.isArray(turns) || !turns.length) return res.status(400).json({ error: "bad request" });
  const chat = {
    id: req.params.id,
    turns: turns.slice(-50).map((t) => ({ q: String(t?.q || "").slice(0, 4000), a: String(t?.a || "").slice(0, 20000) })),
    messages: paper.stripImages(messages),
    sel: typeof sel === "string" ? sel.slice(0, 4000) : "",
    page: intOr(page, 20000) || 0,
    at: Number.isFinite(at) ? at : Date.now(),
  };
  // A long talk keeps its turns for reading, but no longer goes on from where it was.
  if (JSON.stringify(chat.messages || "").length > CHAT_BYTES) chat.messages = null;
  const list = bookItems(req, "paperChats", req.params.name);
  const i = list.findIndex((c) => c.id === chat.id);
  // A small picture of the marked page (v3), shown with the question: a new one comes as a data URL,
  // a kept one comes back as its address and stays as it is.
  try {
    if (savePaperImg(req.acct, req.params.name, chat.id, img) || list[i]?.imgFile) chat.imgFile = true;
  } catch (err) {
    console.error("paper img:", err.message);
  }
  if (i >= 0) list[i] = chat;
  else list.push(chat);
  if (list.length > CHATS_MAX) dropPaperImgs(req.acct, req.params.name, list.splice(0, list.length - CHATS_MAX));
  saveBookItems(req, "paperChats", req.params.name, list);
  chatMentions(req, req.params.name, chat);
  (u.opened ??= {})[req.params.name] = Date.now();
  saveState();
  res.json({ ok: true });
});
// Questions to ask next (v3): from the book and the page, or following on from the last question. Kept a day.
const aiBudget = (req, res, next) => {
  const denied = aiBudgetDenied(req);
  return denied ? res.status(429).json({ error: denied }) : next();
};
const suggestCache = new Map();
api.post("/paper/:name/suggest", guestsCannot("Без входу паперових книжок немає."), aiBudget, async (req, res) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const u = userState(req.acct);
  const p = u.paper?.[req.params.name];
  if (!p || !apiKey) return res.json({ questions: [] });
  const chats = bookItems(req, "paperChats", req.params.name);
  const lastChat = [...chats].sort((x, y) => (y.at || 0) - (x.at || 0))[0];
  const turn = lastChat?.turns?.[lastChat.turns.length - 1];
  const last = turn ? { q: turn.q || lastChat.sel || "", a: turn.a || "" } : null;
  const key = `${req.acct}\t${req.params.name}\t${p.page || 0}\t${lastChat?.id || ""}\t${lastChat?.turns?.length || 0}`;
  const hit = suggestCache.get(key);
  if (hit && Date.now() - hit.at < 86400000) return res.json({ questions: hit.questions });
  try {
    const r = await paper.suggest(apiKey, { title: p.title, author: p.author, page: p.page, last });
    recordExplain(req, { model: r.model, usage: r.usage });
    if (suggestCache.size > 5000) suggestCache.clear();
    suggestCache.set(key, { at: Date.now(), questions: r.questions });
    res.json({ questions: r.questions });
  } catch (err) {
    res.json({ questions: [], error: describeError(err) });
  }
});
// Dictation tidied into sentences (Max 2026-11-03).
api.post("/paper/:name/tidy", guestsCannot("Без входу паперових книжок немає."), aiBudget, async (req, res) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const p = userState(req.acct).paper?.[req.params.name];
  const text = String(req.body?.text || "").trim().slice(0, 3000);
  if (!p || !apiKey || !text) return res.json({ text });
  try {
    const r = await paper.tidy(apiKey, { title: p.title, author: p.author, text });
    recordExplain(req, { model: r.model, usage: r.usage });
    res.json({ text: r.text });
  } catch (err) {
    res.json({ text, error: describeError(err) });
  }
});
// The same for an e-book's question field (2026-11-03): the reader's page sends the book's title and author.
api.post("/tidy", guestsCannot("Без входу диктування не доопрацьовується."), aiBudget, async (req, res) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const text = String(req.body?.text || "").trim().slice(0, 3000);
  if (!apiKey || !text) return res.json({ text });
  try {
    const r = await paper.tidy(apiKey, { title: String(req.body?.title || "").slice(0, 300), author: String(req.body?.author || "").slice(0, 200), text, ebook: true });
    recordExplain(req, { model: r.model, usage: r.usage });
    res.json({ text: r.text });
  } catch (err) {
    res.json({ text, error: describeError(err) });
  }
});
// One selected word's meaning in a second (server/word.js). Not counted as an explanation, but its
// cost goes into the account's day like any other call.
require("./word").setFile(path.join(DATA_DIR, "word-kept.json"));
api.post("/word", guestsCannot("Без входу пояснень немає."), aiBudget, async (req, res) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const word = String(req.body?.word || "").trim().slice(0, 60);
  if (!apiKey || !word) return res.status(400).json({ error: "word" });
  try {
    const r = await require("./word").meaning(apiKey, {
      word,
      sentence: String(req.body?.sentence || word).replace(/\s+/g, " ").slice(0, 600),
      title: String(req.body?.title || "").slice(0, 300),
      author: String(req.body?.author || "").slice(0, 200),
    });
    if (r.usage) recordExplain(req, { model: r.model, usage: r.usage }, { count: false });
    res.json({ text: r.text });
  } catch (err) {
    res.status(502).json({ error: describeError(err) });
  }
});
// Words ahead (2026-11-17) were taken out the same day (Max: one «Словничок», not two): their kept passages go once.
setTimeout(() => fs.rm(path.join(DATA_DIR, "word-ahead"), { recursive: true, force: true }, () => {}), 60000).unref();
api.delete("/paper/:name/chats/:id", guestsCannot("Без входу паперових книжок немає."), (req, res) => {
  const list = bookItems(req, "paperChats", req.params.name);
  dropPaperImgs(req.acct, req.params.name, list.filter((c) => c.id === req.params.id));
  saveBookItems(req, "paperChats", req.params.name, list.filter((c) => c.id !== req.params.id));
  unchatMentions(req, req.params.name, req.params.id);
  res.json({ ok: true });
});
// A paper book has no file to keep in «Нещодавно видалені»: it goes with its notes.
api.delete("/paper/:name", guestsCannot("Без входу паперових книжок немає."), (req, res) => {
  const u = userState(req.acct);
  const name = req.params.name;
  if (!u.paper?.[name]) return res.status(404).json({ error: "Книжки немає." });
  delete u.paper[name];
  dropPaperImgs(req.acct, name, bookItems(req, "paperChats", name));
  fs.rmSync(paperReadFile(req.acct, name), { force: true });
  for (const kind of ["notes", "paperChats"]) store.items.dropBook(req.acct, kind, name);
  for (const key of ["positions", "posAt", "progress", "opened", "setAside", "seen", "finished", "unfinished", "abandoned", "nowOff", "pageRead", "recapGap"]) delete u[key]?.[name];
  saveState();
  tellQuotes(req.acct, name);
  res.json({ ok: true });
});
// A photo of a cover (?kind=cover), of a page (?kind=page) or of the text marked on it (?kind=marked), JPEG or PNG, read by Claude. The photo is not kept.
api.post("/paper/scan", guestsCannot("Без входу фото не розпізнаються."), aiBudget, express.raw({ type: () => true, limit: "8mb" }), async (req, res) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "На сервері не налаштовано ключ Claude API." });
  const kind = ["page", "marked", "pagenum"].includes(req.query.kind) ? req.query.kind : "cover";
  const type = String(req.headers["content-type"] || "");
  const mediaType = /png/.test(type) ? "image/png" : /webp/.test(type) ? "image/webp" : "image/jpeg";
  if (!Buffer.isBuffer(req.body) || req.body.length < 1000) return res.status(400).json({ error: "Немає фото." });
  if (!req.owner && (state.stats?.days?.[statsDay()]?.users?.[req.acct] || 0) >= ACCOUNT_DAILY_CAP) return res.status(429).json({ error: "На сьогодні запитів забагато. Завтра все запрацює знову." });
  try {
    const t0 = Date.now();
    const r = kind === "pagenum" ? await paper.readPageNumber(apiKey, req.body, mediaType) : kind !== "cover" ? await paper.readPage(apiKey, req.body, mediaType, kind === "marked") : await paper.readCover(apiKey, req.body, mediaType);
    const { usage, model, calls, ...out } = r;
    for (const c of calls || [{ model, usage }]) recordExplain(req, c);
    if (kind === "pagenum") {
      console.log(`paper: page number ${out.page || "none"}, ${calls.length} call(s), ${Date.now() - t0} ms`);
      pagenumSeen(req, out.page, req.body);
    }
    res.json(out);
    // «Сфотографувати сторінку» in «На якій ви сторінці?» (Max 2026-11-22, №14 C): the page goes into what the reader
    // has read, as a photo with a question does.
    const book = String(req.query.learn || "");
    // Only the number comes back at once; the page's text is read after it.
    if (paper.NAME.test(book) && userState(req.acct).paper?.[book]) {
      if (kind === "pagenum") learnPage(req, book, { image: req.body.toString("base64"), page: out.page || 0 });
      else if (kind === "page" && out.text) learnPage(req, book, { text: out.text, page: out.page || 0 });
    }
  } catch (err) {
    res.status(502).json({ error: describeError(err) });
  }
});

// Page numbers the photo didn't give (Max 2026-12-03, bot №24: «давай трекати такі кейси»): the day's count in the
// stats (`pagenum` {n, none}) and the photo itself, the last 40 for 30 days, in DATA_DIR/pagenum-miss, so a thread can
// try a better prompt on them (GET /agent/pagenum, /agent/pagenum/<file>).
const PAGENUM_MISS = path.join(DATA_DIR, "pagenum-miss");
function pagenumSeen(req, page, image) {
  const d = ((state.stats ??= { since: statsDay(), days: {} }).days[statsDay()] ??= { explains: 0, users: {}, guests: 0, models: {} });
  const z = (d.pagenum ??= { n: 0, none: 0 });
  z.n++;
  if (page) return;
  z.none++;
  try {
    fs.mkdirSync(PAGENUM_MISS, { recursive: true });
    fs.writeFileSync(path.join(PAGENUM_MISS, `${Date.now()}-${String(req.acct || "").slice(0, 6)}.jpg`), image);
    const files = fs.readdirSync(PAGENUM_MISS).filter((f) => f.endsWith(".jpg")).sort().reverse();
    for (const [i, f] of files.entries()) if (i >= 40 || Date.now() - Number(f.split("-")[0]) > 30 * 86400000) fs.rmSync(path.join(PAGENUM_MISS, f), { force: true });
  } catch (err) {
    console.error("pagenum miss:", err.message);
  }
}

// What the reader has read of a paper book (Max 2026-11-12, «1 звучить краще»): every page photographed for a
// question is transcribed (Sonnet) next to the answer, not before it, and folded into short notes on the book
// (paper.updateStory). Kept in accounts/<id>/paper-read/<book hex>.json: { story, pages, last: [{ page, text }] }
// with the last two pages' text, a few KB; gone with the book or the account. A page already in the notes is not
// read again. One book's pages are read one after another.
const paperReadFile = (acct, name) => path.join(ACCOUNTS_DIR, acct, "paper-read", `${name.slice(6, 16)}.json`);
function paperRead(acct, name) {
  try {
    return JSON.parse(fs.readFileSync(paperReadFile(acct, name), "utf8"));
  } catch {
    return null;
  }
}
const paperReading = new Map();
function learnPage(req, name, page) {
  const key = `${req.acct}\t${name}`;
  const next = (paperReading.get(key) || Promise.resolve()).then(() => learnPageNow(req, name, page)).catch((err) => console.error("paper read:", err.message));
  paperReading.set(key, next);
  next.finally(() => paperReading.get(key) === next && paperReading.delete(key));
  return next;
}
async function learnPageNow(req, name, { image, text, page }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const p = userState(req.acct).paper?.[name];
  if (!apiKey || !p || aiBudgetDenied(req)) return;
  const kept = paperRead(req.acct, name) || { story: "", pages: [], last: [] };
  if (page && kept.pages.includes(page)) return;
  if (!text && image) {
    const r = await paper.readPage(apiKey, Buffer.from(image, "base64"), "image/jpeg");
    recordExplain(req, { model: r.model, usage: r.usage });
    text = r.text;
    page = page || r.page || 0;
    if (page && kept.pages.includes(page)) return;
  }
  if (!text || text.length < 200) return;
  const s = await paper.updateStory(apiKey, { title: p.title, author: p.author, story: kept.story, pages: kept.pages, page, text });
  recordExplain(req, { model: s.model, usage: s.usage });
  if (!s.text || !userState(req.acct).paper?.[name]) return;
  const out = {
    story: s.text,
    pages: [...kept.pages, page].filter(Boolean).sort((a, b) => a - b).slice(-1000),
    last: [...kept.last.filter((l) => !page || l.page !== page), { page: page || 0, text: text.slice(0, 6000), at: Date.now() }].slice(-2),
    at: Date.now(),
  };
  const file = paperReadFile(req.acct, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out));
}

// A question about a paper book knows more than its title (Max 2026-11-12: Opus said it didn't know Чех's «Пісня
// відкритого шляху» and guessed): the catalog's description (the cover's blurb, /api/reader-about), and what the
// reader has seen of the book so far: their earlier questions with the answers, and their notes and quotes.
// Only for the first message of a question; «Уточнити» goes on with the same talk.
const PAPER_EARLIER = 12;
const PAPER_NOTES = 12;
async function paperBackground(req, ctx) {
  const u = userState(req.acct);
  const name = paper.NAME.test(String(ctx.book || "")) && u.paper?.[ctx.book] ? ctx.book : Object.keys(u.paper || {}).find((n) => u.paper[n].title === ctx.bookTitle);
  const p = name && u.paper[name];
  if (!p) return {};
  const cut = (v, max) => (String(v || "").length > max ? String(v).slice(0, max).replace(/\s+\S*$/, "") + "…" : String(v || ""));
  const earlier = bookItems(req, "paperChats", name)
    .filter((c) => c?.turns?.length)
    .sort((a, b) => (a.at || 0) - (b.at || 0))
    .flatMap((c) => c.turns.map((t, i) => ({ page: c.page || 0, q: cut(t.q || (i ? "" : c.sel), 300), a: cut(t.a, 700) })))
    .filter((t) => t.a)
    .slice(-PAPER_EARLIER);
  const notes = bookItems(req, "notes", name)
    .filter((n) => n?.text)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
    .slice(-PAPER_NOTES)
    .map((n) => ({ page: Number(QUOTE_PAGE.exec(n.chapter || "")?.[1]) || 0, quote: !!n.quote, text: cut(n.text, 500) }));
  // The site answers in a few ms; a slow one doesn't hold the question long.
  const about = await Promise.race([siteAbout(p.title, p.author || "").catch(() => null), new Promise((r) => setTimeout(() => r(null), 3000))]);
  const read = paperRead(req.acct, name);
  // The last page's own text, for a question without a photo (with one, the photo is the page).
  const last = !ctx.image && !ctx.pageText ? read?.last?.[read.last.length - 1] : null;
  return {
    about: about?.found ? cut(about.blurb, 1200) : "",
    earlier,
    notes,
    story: read?.story || "",
    storyPages: read?.pages || [],
    lastPage: last ? { page: last.page, text: last.text } : null,
    name,
  };
}

api.post("/explain", async (req, res) => {
  const request = req.body?.request;
  if (!request || typeof request !== "object") return res.status(400).json({ error: "bad request" });
  // A photo of a paper book's page with the reader's marks (v3): accounts only, one picture of a few MB at most.
  if (request.context?.image != null && (req.guest || typeof request.context.image !== "string" || request.context.image.length > 4 * 1024 * 1024 || !/^[A-Za-z0-9+/=]+$/.test(request.context.image)))
    return res.status(400).json({ error: "Фото не підходить." });
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  const send = (payload) => !res.writableEnded && res.write(JSON.stringify(payload) + "\n");

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    send({ type: "error", message: "На сервері не налаштовано ключ Claude API." });
    return res.end();
  }
  if (!req.guest && !req.owner && (state.stats?.days?.[statsDay()]?.users?.[req.acct] || 0) >= ACCOUNT_DAILY_CAP) {
    send({ type: "error", message: "На сьогодні пояснень забагато, це схоже на автоматичні запити. Завтра все запрацює знову; якщо це помилка, напишіть Максові." });
    return res.end();
  }
  const denied = aiBudgetDenied(req);
  if (denied) {
    send({ type: "error", message: denied });
    return res.end();
  }
  if (!req.guest && !req.owner) trimAccountRequest(request);
  if (!req.guest && request.context?.paper && !request.messages) {
    try {
      const { name, ...more } = await paperBackground(req, request.context);
      // This question's page goes into what the reader has read, beside the answer.
      if (name && (request.context.image || request.context.pageText)) learnPage(req, name, { image: request.context.image, text: request.context.pageText, page: Number(request.context.page) || 0 });
      Object.assign(request.context, more);
    } catch (err) {
      console.error("paper background:", err.message);
    }
  }
  if (req.share) {
    const usage = shareUsage(req.share);
    if (usage.n >= SHARE_EXPLAIN_LIMIT) {
      send({ type: "error", message: `За цим посиланням можна ${SHARE_EXPLAIN_LIMIT} пояснень на день, на сьогодні вони закінчились. Книжку можна читати далі.` });
      return res.end();
    }
    usage.n++;
    saveState();
    trimGuestRequest(request);
  } else if (req.guest) {
    const denied = guestExplainAllowed(req);
    if (denied) {
      send({ type: "error", message: denied });
      return res.end();
    }
    trimGuestRequest(request);
  }
  const controller = new AbortController();
  // The request's own "close" fires once its body is read; the response closes when the phone goes away.
  res.on("close", () => !res.writableEnded && controller.abort());
  const shared = { ...SHARED_DEFAULTS, ...state.shared };
  const me = { ...USER_DEFAULTS, ...(req.guest ? guestState(req.guest) : userState(req.acct)) };
  try {
    const result = await explain({
      apiKey,
      // Fast mode is Max's alone (2026-11-17: «швидкий Опус для мене»); other readers get the same model at its usual speed.
      model: request.mode === "translate" ? shared.translateModel : req.owner ? shared.model : String(shared.model).replace(/-fast$/, ""),
      language: shared.language,
      // «Стиль пояснень» is gone (Max, 2026-11-02: nobody used it); «простіше» or «коротше» goes in the question.
      style: "default",
      customStyle: "",
      request,
      signal: controller.signal,
      onText: (text) => send({ type: "text", text }),
    });
    const { usage, ...done } = result;
    recordExplain(req, { model: done.model, usage });
    send({ type: "done", ...done });
  } catch (err) {
    if (controller.signal.aborted) send({ type: "aborted" });
    else send({ type: "error", message: describeError(err) });
  }
  res.end();
});

function describeError(err) {
  const status = err?.status;
  if (status === 401) return "Ключ API на сервері недійсний.";
  if (status === 429) return "Перевищено ліміт запитів. Спробуйте трохи згодом.";
  if (status === 529 || status >= 500) return "Сервіс Claude тимчасово перевантажений. Спробуйте ще раз.";
  if (err?.name === "APIConnectionError") return "Немає з'єднання з Claude API.";
  return err?.message || String(err);
}

app.use("/api", api);

app.use((err, req, res, _next) => {
  console.error(err);
  if (!(err.status >= 400 && err.status < 500)) reportError(err, `${req.method} ${String(req.originalUrl || "").split("?")[0].slice(0, 200)}`);
  if (res.headersSent) return res.end();
  res.status(err.status || 500).json({ error: err.message || "server error" });
});

// The reader's disk and memory near their limit: a message to the owner (storage.js), checked while it runs.
storage.watch(() => storage.problems(storage.now(DATA_DIR, ["reader.db"]), "Читалка"), (subject, text) => alertOwner(subject, text));

// Once: state.json into reader.db (server/db.js). Here at the end, after every one-time fix above ran on the
// state as read from the file (the paper-book pictures moved out, 2026-11-05), and before any request.
if (!store.migrated()) {
  const t = Date.now();
  store.migrate(state);
  console.log(`state.json moved into reader.db in ${Date.now() - t} ms`);
}

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Chytai web on http://0.0.0.0:${PORT}, books in ${BOOKS_DIR}`);
  warmCovers(OWNER_LIB, fs.readdirSync(BOOKS_DIR));
  // A «Словничок 2» build a deploy cut off goes on from its kept answers.
  setTimeout(() => glossaryV2.resume((book) => path.join(freeDir(book), book)), 30000);
});

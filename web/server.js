// Chytai web: the platform part (library, Discovery, search), separate from the reader
// in server/index.js. Plain Express, server-rendered HTML, JSON on disk.
//
// Env: DATA_DIR (default ./data; the database is DATA_DIR/web/chytai.db, see db.js), PORT (default 8090), GOOGLE_BOOKS_KEY (book details, enrich.js),
// WEB_DOMAIN (the public host; www and *.fly.dev redirect to it).
// Accounts (auth.js): readers sign up and in with a code mailed by Resend (RESEND_API_KEY, WEB_MAIL_FROM;
// without the key the code goes to the log). The owner (Max) is the reader "owner": WEB_OWNER is his name,
// WEB_OWNER_USERNAME his page (/@maxua), WEB_OWNER_SLUG the old /reader/<slug> address that redirects there,
// and WEB_LOGIN_TOKEN, if set, keeps the old magic link /login/<token> signing in as him.
const express = require("express");
const fs = require("fs");
const path = require("path");
const { Store, OWNER: OWNER_ID, slugify, isRussian, norm, workName, mainGenres, sameAuthor, publicNote } = require("./store");
const { ReaderBooks, kindOnly, FRESH: READER_FRESH } = require("./readerbooks");
const { Auth } = require("./auth");
const about = require("./about"); // «Про мене» on /@nick
const pages = require("./pages");
const catalogs = require("./catalogs");
const libraries = require("./libraries");
const places = require("./places");
const wikidata = require("./wikidata");
const authors = require("./authors");
const { Social, tagsOf } = require("./social");
const verbs = require("./verbs"); // «прочитала» / «прочитав» in the form a reader chose
const goodreads = require("./goodreads");
const { Digest, AUDIENCES, sendTime, nextSendDay } = require("./digest");
const { WelcomeMail } = require("./welcome-mail");
const listimport = require("./listimport");
const applebooks = require("./applebooks");
const enrich = require("./enrich");
const readeat = require("./readeat");
const findCovers = require("./findcovers");
const { BookPage, isUrl } = require("./bookpage");
const { UkFinder } = require("./ukfind");
const { Admin, healthBlock, adminPage, activityPage, catalogBlock, shelvesPage, readersPage, overviewsPage, speedPage, jobsPage, BOT, human } = require("./admin");
const { Mcp } = require("./mcp");
const { Reviews } = require("./reviews");
const { Advice } = require("./advice");
const { Lists, fanBooks } = require("./lists");
const { ClubMail } = require("./clubmail");
const { NewsMail } = require("./newsmail");
const bg = require("./jobs"); // background jobs in their own process (main.js, jobs.js)

const ROOT = path.join(__dirname, "..");
loadDotEnv(path.join(ROOT, ".env"));

const PORT = Number(process.env.PORT) || 8090;
const DATA_DIR = path.join(process.env.DATA_DIR || path.join(ROOT, "data"), "web");
const TOKEN = process.env.WEB_LOGIN_TOKEN || "";
const OWNER = process.env.WEB_OWNER || "Макс І";
const OWNER_USERNAME = process.env.WEB_OWNER_USERNAME || "maxua";
const OLD_READER = `/reader/${process.env.WEB_OWNER_SLUG || "max"}`; // the owner's page before usernames
const DOMAIN = process.env.WEB_DOMAIN || ""; // e.g. chytai.org.ua; set once DNS points here
// The site's own addresses: a referrer from one of them is not an arrival.
const siteHosts = (req) => new Set([req.hostname || "", DOMAIN, DOMAIN && `www.${DOMAIN}`, `${process.env.FLY_APP_NAME}.fly.dev`, "localhost"].filter(Boolean));
const COOKIE = "chytai_web";

function loadDotEnv(file) {
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch {
    /* no .env */
  }
}

const store = new Store(DATA_DIR);
const letters = require("./letters"); // the letters' words, edited on /admin/mail
letters.init(store.db);
const google = require("./google"); // «Увійти через Google», site only (google.js)
const telegram = require("./telegram"); // messages to the owner in Telegram (telegram.js)
telegram.init(store.db);
const errors = require("./errors"); // pages that failed and crashes: kept for /admin and the morning report (errors.js)
const storage = require("./storage"); // disk and memory: a row on /admin, Telegram near a limit (storage.js)
errors.init(store.db);
const deploys = require("./deploys"); // how long the site was gone around deploys (main.js, web.yml's probe)
deploys.init(store.db);
const aiusage = require("./aiusage"); // every Claude call counted by day, feature and model; Telegram on overspend (aiusage.js)
aiusage.init(store.db);
errors.watchProcess(bg.ROLE === "jobs" ? "jobs" : "site");
const { MailGuard } = require("./mailguard");
const auth = new Auth(store.db, { ownerToken: TOKEN, resendKey: process.env.RESEND_API_KEY || "", from: process.env.WEB_MAIL_FROM || `Chytai <hello@${DOMAIN || "chytai.org.ua"}>` });
// Letters that bounced or were marked as spam (Resend's webhook): those addresses get no more (mailguard.js).
const mailGuard = new MailGuard(store.db, { usernameOf: (email) => auth.byEmail(email)?.username || null });
auth.guard = mailGuard;
// Every letter by kind, and readers switching kinds off: the «Листи» block on /admin and the daily cap (maillog.js).
const { MailLog } = require("./maillog");
const mailLog = new MailLog(store.db);
auth.mailLog = mailLog;
const mailHealth = () => mailGuard.health();
const backups = require("./backups"); // are the nightly backups there (backup.yml reports to /agent/backup)
const flags = new (require("./flags").Flags)(store.db, { testAddress: require("./auth").testAddress }); // feature flags (flags.js)
auth.ensureOwner({ id: OWNER_ID, name: OWNER, username: OWNER_USERNAME });
const admin = new Admin(store.db, { ownerId: OWNER_ID }); // the owner's statistics (/admin): visits and page views
const speed = new (require("./speed").Speed)({ db: store.db, today: () => require("./admin").dayOf(new Date()) }); // /admin/speed
if (!process.env.RESEND_API_KEY) console.log("RESEND_API_KEY is not set: sign-in codes are printed here instead of mailed");

// ---- daily catalog refresh ----
// The machine sleeps between visits, so a timer alone would not fire: the first request that finds the
// shelves older than 20 hours starts a refresh in the background (the page itself is served from the
// current shelves), and the owner can force one with POST /api/refresh. A refresh takes a while and the
// machine stops when nobody asks it anything, so .github/workflows/catalogs.yml starts one every morning
// and keeps asking /refresh-status until it ends. 20 hours, not 24: the shelves are dated when a refresh
// ends, so a day after that would miss the next morning's run.
const REFRESH_MS = 20 * 3600 * 1000;
let lastRefresh = Date.parse(store.shelvesRefreshedAt) || 0;
let refreshing = null;
let lastResult = null; // { at, ok, errors, counts } of the last attempt, for /refresh-status
let currentLog = []; // the running refresh's log so far
function refreshCatalogs(force = false, only = "") {
  if (refreshing) return refreshing;
  if (!force && Date.now() - lastRefresh < REFRESH_MS) return null;
  if (!only) lastRefresh = Date.now(); // even on failure: one attempt a day, not one per request
  const started = new Date().toISOString();
  const lines = (currentLog = []); // the refresh's own log, kept for /refresh-status
  const log = (m) => (console.log(m), lines.push(String(m).slice(0, 300)));
  const before = store.workIds(); // what is new after it goes to the new books' queue (newbooks.js)
  refreshing = catalogs
    .refresh({ store, log, only })
    .catch((e) => (console.error("refresh failed:", e), { ok: false, errors: [e.message] }))
    .then((r) => {
      const fresh = [...store.workIds()].filter((id) => !before.has(id));
      if (fresh.length) store.queueBooks(fresh, "catalog"), log(`refresh: ${fresh.length} new books queued for their checks`);
      return r;
    })
    .then((r) => (lastResult = { started, finished: new Date().toISOString(), ...r, log: lines.slice(-30) }))
    .finally(() => (refreshing = null));
  return refreshing;
}
const refreshShelves = bg.fn("refresh", refreshCatalogs, true, () => ({ refreshRunning: !!refreshing, log: currentLog.slice(-30), last: lastResult, lastRefresh }));
// The daily refresh starts by itself once the shelves are older than REFRESH_MS (refreshCatalogs checks).
bg.every("refresh-check", 10 * 60 * 1000, () => refreshShelves(), { db: store.db, first: 2 * 60 * 1000 });
// After a start, go on with a source a restart (a deploy) cut short (its progress is in partial:<id>), and
// read a source added since the last refresh (no shelf yet) instead of leaving it for the next morning;
// one source at a time.
// The free shelf too when seed/free.json changed (books added to the reader show on the site after the deploy,
// Max 2026-10-28: «Щоб не чекати ранку»).
const freeSeed = require("crypto").createHash("sha1").update(fs.readFileSync(path.join(__dirname, "seed", "free.json"))).digest("hex");
const pendingSources = catalogs.SOURCES.filter((s) => !store.shelf(s.id) || JSON.parse(store.db.get(`partial:${s.id}`) || "[]").length || (s.id === "chytai-free" && store.db.get("free:seed") !== freeSeed)).map((s) => s.id);
if (pendingSources.length && bg.background)
  setTimeout(async () => {
    for (const id of pendingSources) {
      while (refreshing) await refreshing;
      await refreshShelves(true, id);
      if (id === "chytai-free" && store.shelf(id)) store.db.set("free:seed", freeSeed), mailFreeAdded();
    }
  }, 30000).unref();
// Ukrainian titles of foreign books (wikidata.js), weekly; the first time a minute after start.
const refreshUk = () => wikidata.refreshUk(store, { log: console.log }).catch((e) => console.error("wikidata failed:", e));
// Who is who among the authors (authors.js), weekly, after the Ukrainian titles.
const refreshAuthors = () => authors.refresh(store, { log: console.log }).catch((e) => console.error("authors failed:", e));
// Details of the readers' own books from Open Library (enrich.js), weekly, after those.
// Readeat (readeat.js) goes first for books typed in Ukrainian: the Ukrainian edition's cover, not the original's.
const readeatPass = (ids) => readeat.enrich(store, { ids, log: console.log }).catch((e) => console.error("readeat failed:", e));
// Then the covers still missing: Goodreads' page of the reader's edition, Open Library by ISBN (findcovers.js).
const coversPass = (ids) => findCovers.find(store, { ids, keep: keepCover, log: console.log }).catch((e) => console.error("covers failed:", e));
const details = (opts) => readeatPass(opts.ids).then(() => enrich.enrich(store, { log: console.log, googleKey: process.env.GOOGLE_BOOKS_KEY || "", ...opts })).then(() => coversPass(opts.ids)).catch((e) => console.error("enrich failed:", e));
const refreshDetails = () => readeatPass().then(() => enrich.refresh(store, { log: console.log, googleKey: process.env.GOOGLE_BOOKS_KEY || "" })).catch((e) => console.error("enrich failed:", e));
const refreshWikidata = bg.fn("wikidata", () => refreshUk().then(refreshAuthors).then(refreshDetails).then(() => true), true);
bg.every("wikidata", 6 * 3600 * 1000, () => refreshWikidata(), { db: store.db });
// Bulk passes the owner starts (/admin/readeat, /admin/enrich) go to the jobs process too; a reader's own
// new book (details above) is looked up right here, so its cover shows at once.
const readeatAll = bg.fn("readeat", () => readeatPass().then(() => true), true);
const enrichMany = bg.fn("enrich", (opts) => enrich.enrich(store, { ...opts, log: console.log, googleKey: process.env.GOOGLE_BOOKS_KEY || "" }).then(() => true), true);

// «Огляди» on book pages (reviews.js): links the owner adds on /admin/reviews.
const reviews = new Reviews(store, { log: console.log });

pages.setTitleLinks((md, id) => store.linkTitles(md, id));
pages.setAuthorLinks((name) => store.authors?.byName(name)?.href || null);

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
// Resend's webhook (mailguard.js): the raw body, for its signature.
app.post("/api/resend/webhook", express.raw({ type: "*/*", limit: "256kb" }), (req, res) => {
  if (!mailGuard.on()) return res.sendStatus(404);
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  if (!mailGuard.verify(req.headers, raw)) return res.sendStatus(401);
  try {
    mailGuard.event(JSON.parse(raw));
  } catch (e) {
    errors.record("site", e, "POST /api/resend/webhook");
  }
  res.sendStatus(200);
});
// An import's review sends a `keep` field per ticked book: the parser's default of 1000 fields turned a Goodreads
// shelf of 1,467 books into «Помилка в запиті» (413) and nothing was imported (@tlukyniuk, 2026-11-16).
app.use(express.urlencoded({ extended: false, limit: "1mb", parameterLimit: 50000 }));
app.use(express.json({ limit: "1mb" }));
// Express 5 leaves req.body undefined for a POST with no form or JSON body (a robot's bare POST /login gave a 500).
app.use((req, res, next) => {
  if (req.body === undefined) req.body = {};
  next();
});
if (telegram.on()) app.post(telegram.hookPath(), (req, res) => (telegram.update(req.body), res.sendStatus(200)));
// ---- Threads see production, read only (Max, 2026-11-09; server/agent.js, CLAUDE.md «Прод») ----
// Before the visit counting below, so a thread's calls are not readers' visits. The key is a Fly token that can see
// chytai-web (a thread's FLY_API_TOKEN). Nothing here writes to the database but the flags a thread may switch
// for Max and the test accounts.
const agentApi = require("../server/agent");
const agentOk = agentApi.guard("chytai-web");
const agentSql = agentApi.sqlRunner(path.join(DATA_DIR, "chytai.db"), { deny: ["sessions\\b", "login_codes", "login_limits", "oauth_tokens", "oauth_clients"] });
const STARTED = new Date().toISOString();
app.use("/agent", (req, res, next) => (res.set("Cache-Control", "no-store"), next()));
// «Чи все гаразд?»: what is running, errors (since=ISO for a deploy's own), the day's speed and stalls, jobs, mail,
// storage, flags. ?reader=1 adds the reader's own numbers (asked from it, up to 15 s).
app.get("/agent/health", agentOk, async (req, res) => {
  const since = /^\d{4}-\d{2}-\d{2}/.test(String(req.query.since || "")) ? new Date(String(req.query.since)).toISOString() : new Date(Date.now() - 86400000).toISOString();
  const day = require("./admin").dayOf(new Date());
  const today = speed.days(1).get(day) || {};
  const short = Object.fromEntries(Object.entries(today).map(([k, v]) => [k, { n: v.n, median: v.median, p95: v.p95, slowShare: Math.round(v.slow * 1000) / 1000, ...(k === "stall" ? { totalMs: v.sum } : {}) }]));
  const runs = store.db.prepare("SELECT job, how, started, ms, ok, note FROM job_runs WHERE started >= ? ORDER BY started DESC").all(new Date(Date.now() - 86400000).toISOString());
  const out = {
    now: new Date().toISOString(),
    commit: process.env.GIT_SHA || "",
    image: process.env.FLY_IMAGE_REF || "",
    // The image's own commit, and the release it runs instead when deploys come without a restart (release.js).
    imageCommit: process.env.IMAGE_SHA || process.env.GIT_SHA || "",
    release: require("./release").state(),
    machine: process.env.FLY_MACHINE_ID || "",
    started: STARTED,
    memoryMb: Math.round(process.memoryUsage().rss / 1048576),
    errorsSince: since,
    errors: store.db.prepare("SELECT place, msg, MAX(url) AS url, COUNT(*) AS n, MIN(at) AS first, MAX(at) AS last, MAX(stack) AS stack FROM errors WHERE at >= ? GROUP BY place, msg ORDER BY last DESC LIMIT 30").all(since),
    speedToday: { day, ...short },
    jobs: { runs: runs.length, failed: runs.filter((r) => r.ok === 0).slice(0, 10), last: runs.slice(0, 10) },
    mail: mailHealth(),
    storage: storage.now(DATA_DIR, ["chytai.db"]),
    signups24h: store.db.prepare("SELECT COUNT(*) AS n FROM readers WHERE created >= ?").get(new Date(Date.now() - 86400000).toISOString()).n,
    flags: flags.list(),
    backups: backups.state(store.db),
  };
  if (req.query.reader) {
    try {
      const r = await readerAdmin("");
      out.reader = { ok: true, storage: r.storage || null, keys: Object.keys(r) };
    } catch (e) {
      out.reader = { ok: false, error: e.message };
    }
  }
  res.json(out);
});
// Read-only SQL on the live database: GET ?q= or POST { q }. Answers { rows, more, ms } or { error }.
app.all("/agent/sql", agentOk, async (req, res) => res.json(await agentSql(req.body?.q || req.query.q)));
// A line to Max's Telegram (the rollout watch in web.yml / deploy.yml, a thread that rolled back): at most 10 an hour.
let agentNotes = [];
app.post("/agent/notify", agentOk, async (req, res) => {
  agentNotes = agentNotes.filter((t) => Date.now() - t < 3600000);
  if (agentNotes.length >= 10) return res.status(429).json({ error: "10 an hour already" });
  agentNotes.push(Date.now());
  res.json({ sent: await telegram.send(String(req.body?.text || "").slice(0, 1500)) });
});
// The morning error review (a scheduled Claude routine, Max 2026-11-11: «розбирати їх»): GET gives its last note
// { at, text } (the errors since `at` are the next run's), POST { text } keeps one plain line for the day's technical
// report, which goes once this note and the night's backups are in (dailyreport.js).
app.get("/agent/triage", agentOk, (req, res) => res.json({ ...(JSON.parse(store.db.get("triage:last") || "null") || { at: null, text: "" }), bugs: bugs.open(), bugsHint: "GET /agent/bugs: Max's bug reports from Telegram, fix them too (CLAUDE.md)" }));
// Max's bug reports from the Telegram bot (bugbox.js), for the morning review: GET the open ones (?all=1&days= every
// one), GET a file of one, POST { status: done | skip | later, note } closes it (done / skip answer Max in Telegram).
app.get("/agent/bugs", agentOk, (req, res) => res.json({ reports: bugs.list({ all: !!req.query.all, days: Math.min(+req.query.days || 30, 180) }) }));
app.get("/agent/bugs/:id/:name", agentOk, (req, res) => {
  const p = bugs.filePath(req.params.id, req.params.name);
  if (!p) return res.sendStatus(404);
  res.sendFile(p);
});
app.post("/agent/bugs/:id", agentOk, (req, res) => {
  const r = bugs.mark(req.params.id, String(req.body?.status || ""), req.body?.note);
  res.status(r.error ? 400 : 200).json(r);
});
app.post("/agent/triage", agentOk, (req, res) => {
  const text = String(req.body?.text || "").replace(/\s+/g, " ").trim();
  if (!text) return res.status(400).json({ error: "{ text }" });
  // One short line (Max 2026-11-20: the technical report must fit one phone screen): how many, what became of them,
  // what is Max's; the how goes into the commits. A longer one is refused, so the review writes it again.
  const max = require("./dailyreport").TRIAGE_MAX;
  if (text.length > max) return res.status(400).json({ error: `${text.length} characters, at most ${max}: shorten it (counts and outcomes only, e.g. «нових 2: виправлено 2; з бота: №5 виправлено, №6 вам»), then POST again` });
  const note = { at: new Date().toISOString(), text };
  store.db.set("triage:last", JSON.stringify(note));
  res.json(note);
});
// The nightly backup's report (backup.yml, every job at its end): kept for /admin and the technical report; a failure
// or a much smaller copy goes to Telegram at once (backups.js).
app.post("/agent/backup", agentOk, async (req, res) => {
  try {
    res.json(await backups.record(store.db, req.body || {}));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
// The deploy probe (web.yml, scripts/deploy-probe.sh): how long a visitor got no answer during one deploy (deploys.js).
app.post("/agent/deploys", agentOk, (req, res) => {
  try {
    res.json(deploys.add({ ...(req.body || {}), kind: req.body?.kind === "hot" ? "hot" : "probe" }));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
// The last guests' first beacons (/api/seen), grouped, to find a robot that runs scripts (2026-11-23).
app.get("/agent/guests", agentOk, (req, res) => {
  const by = (k) => Object.entries(guestSample.reduce((m, x) => ((m[x[k]] = (m[x[k]] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]).slice(0, 15);
  res.json({ n: guestSample.length, since: guestSample[0]?.at || null, ua: by("ua"), tz: by("tz"), lang: by("lang"), al: by("al"), scr: by("scr"), net: by("net"), wd: by("wd"), cookie: by("cookie"), last: guestSample.slice(-15) });
});
app.get("/agent/deploys", agentOk,(req, res) => res.json(deploys.recent(Math.min(Number(req.query.days) || 14, 180))));
// Flags (flags.js): GET lists them; POST { name, who: off|owner|test, note } switches one. «all» is Max's, on /admin/jobs.
app.get("/agent/flags", agentOk, (req, res) => res.json(flags.list()));
app.post("/agent/flags", agentOk, (req, res) => {
  const { name, who, note } = req.body || {};
  if (who === "all") return res.status(403).json({ error: "for everyone only Max switches it, on /admin/jobs" });
  try {
    res.json(flags.set(String(name || ""), String(who || ""), "thread", note));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
app.use(require("compression")()); // pages are 50–150 KB of HTML; gzip cuts that about five times
// A page that took over two seconds, and a main loop that stood still for over one, go to the log (a new reader
// waited ~30 s for search and their shelf on 2026-10-24, and nothing told us where): `fly logs | grep slow`.
// The server's own time goes out as `Server-Timing: app;dur=…` (the browser's network tab shows it, and
// scripts/perf-check.sh holds every deploy to it, network aside).
app.use((req, res, next) => {
  const t0 = Date.now();
  const head = res.writeHead;
  res.writeHead = function (...args) {
    if (!res.headersSent) res.setHeader("Server-Timing", `app;dur=${Date.now() - t0}`);
    return head.apply(this, args);
  };
  res.on("finish", () => {
    const ms = Date.now() - t0;
    if (ms > 2000) console.log(`slow: ${req.method} ${req.originalUrl.slice(0, 120)} ${ms} ms ${res.statusCode}${req.user ? ` @${req.user.username}` : ""}`);
    // A page (HTML, not a picture, a call or /admin) for /admin/speed: people and robots apart.
    const ua = req.headers["user-agent"] || "";
    const page = req.method === "GET" && res.statusCode === 200 && /text\/html/.test(res.getHeader("Content-Type") || "") && !/^\/(api|admin|t)\//.test(req.path) && !("rest" in req.query);
    // A page asked for without a browser's headers is a robot too, whatever its user agent says (admin.js human()).
    const isBot = BOT.test(ua) || (page && (!human(req) || !!req._crawler));
    if (page) speed.add(isBot ? "bot" : "page", ms);
    // A page people asked for and didn't find (a dead link from somewhere, an old address), for /admin/speed.
    // Only with a referrer: a person comes by a link (Google, another page), crawlers walking old addresses send none.
    if (req.method === "GET" && res.statusCode === 404 && req.headers.referer && !/^\/(api|admin|t|covers)\//.test(req.path) && !/\.[a-z0-9]{2,5}$/i.test(req.path)) admin.event(req, req.user?.id, "404", req.path);
    if (isBot) speed.bot(ua, ms, page, res.statusCode === 503);
  });
  next();
});
// How long the main loop stood still in the last 30 seconds (the stall watch below fills it).
let stillRecently = () => 0;
{
  // In the jobs process a stall keeps no reader waiting: it is only logged («jobs slow:»), for the profile.
  const who = bg.ROLE === "jobs" ? "jobs " : "";
  let tick = Date.now();
  setInterval(() => {
    const late = Date.now() - tick - 1000;
    if (late > 1000) console.log(`${who}slow: the main loop stood still for ${late} ms`), stalls++, who || speed.add("stall", late);
    else stalls = 0;
    // Stood still over half of the last five minutes: the site is as good as down (2026-10-24: an hour of it,
    // and we learned from a reader). The owner gets a letter, and the process exits so Fly starts it afresh.
    const t = Date.now();
    recent.push([t, Math.max(0, late)]);
    while (recent[0][0] < t - 5 * 60 * 1000) recent.shift();
    const still = recent.reduce((n, [, ms]) => n + ms, 0);
    if (still > 150 * 1000 && !exiting && bg.serving) {
      exiting = true;
      const msg = `За останні 5 хвилин сервер стояв ${Math.round(still / 1000)} с: сайт майже не відповідав. Перезапускаю процес. Що їло процесор, дивись у fly logs: grep "slow: cpu".`;
      console.log(`${who}slow: ${msg}`);
      notifyOwner("Chytai: сайт гальмував, перезапуск", msg);
      setTimeout(() => process.exit(1), 5000);
    }
    if (stalls >= 3 && Date.now() - profiled > 10 * 60 * 1000) (profiled = Date.now()), profile();
    tick = Date.now();
  }, 1000).unref();
  // Three stalls in a row (2026-10-24: 2–4 s every 3 s for an hour, and the log said nothing of whose):
  // a 15-second CPU profile, its top functions by own time to the log as `slow: cpu …`, once in ten minutes.
  let stalls = 0;
  let profiled = 0;
  const recent = []; // [time, ms the loop was late] for the last five minutes
  stillRecently = () => recent.reduce((n, [t, ms]) => n + (t > Date.now() - 30 * 1000 ? ms : 0), 0);
  let exiting = false;
  function profile() {
    const s = new (require("inspector").Session)();
    s.connect();
    s.post("Profiler.enable", () =>
      s.post("Profiler.start", () =>
        setTimeout(() =>
          s.post("Profiler.stop", (err, { profile } = {}) => {
            s.disconnect();
            if (err || !profile) return console.log(`${who}slow: cpu profile failed: ${err?.message}`);
            const dt = new Map(); // node id -> ms of own time
            for (let i = 0; i < profile.samples.length; i++) dt.set(profile.samples[i], (dt.get(profile.samples[i]) || 0) + (profile.timeDeltas[i] || 0) / 1000);
            const self = new Map();
            for (const n of profile.nodes) {
              const f = n.callFrame;
              const k = `${f.functionName || "(anon)"} ${f.url.replace(/^.*\/(web|node_modules)\//, "$1/")}:${f.lineNumber + 1}`;
              self.set(k, (self.get(k) || 0) + (dt.get(n.id) || 0));
            }
            const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 12);
            console.log(`${who}slow: cpu 15 s, own time: ${top.map(([k, ms]) => `${Math.round(ms)} ms ${k}`).join(" | ")}`);
            // And our own functions with what they called: whose work it was.
            const parent = new Map();
            for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n);
            const byId = new Map(profile.nodes.map((n) => [n.id, n]));
            const total = new Map();
            for (const [id, ms] of dt) {
              const seen = new Set();
              for (let n = byId.get(id); n; n = parent.get(n.id)) {
                const f = n.callFrame;
                if (!/\/web\/[^/]+\.js$/.test(f.url)) continue;
                const k = `${f.functionName || "(anon)"} ${f.url.replace(/^.*\//, "")}:${f.lineNumber + 1}`;
                if (!seen.has(k)) seen.add(k), total.set(k, (total.get(k) || 0) + ms);
              }
            }
            console.log(`${who}slow: cpu 15 s, ours with callees: ${[...total].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, ms]) => `${Math.round(ms)} ms ${k}`).join(" | ")}`);
          }),
        15000).unref()
      )
    );
  }
}
// Robots wait while the site is struggling (2026-10-25: Google's crawler, let in by the new sitemap, stood the
// site still for readers): when the main loop stood still over 3 s of the last 30, a robot gets 503 and «come
// back in five minutes», which Google and Bing take as a sign to crawl slower; people are served as always.
let turnedAway = 0;
app.use((req, res, next) => {
  if (stillRecently() < 3000 || !["GET", "HEAD"].includes(req.method) || /^\/(mcp|oauth|\.well-known)/.test(req.path) || !BOT.test(req.headers["user-agent"] || "")) return next();
  if (!turnedAway++) setTimeout(() => (console.log(`slow: ${turnedAway} robot requests turned away (503) while the site was busy`), (turnedAway = 0)), 60 * 1000).unref();
  res.set("Retry-After", "300").status(503).type("text").send("Busy, please come back later.");
});
// Style and script addresses carry a content hash (pages.js asset()), so they can live in caches for a year.
app.use(express.static(path.join(__dirname, "public"), { maxAge: "1y", immutable: true }));
// Covers the owner sets by hand live here, not on a shop's site (Max, 2026-10-23: «я думав ми обкладинки самі
// хостимо»). The file name is a hash of the picture, so it never changes and can be cached for good.
const COVERS = path.join(DATA_DIR, "covers");
fs.mkdirSync(COVERS, { recursive: true });
app.use("/covers", express.static(COVERS, { maxAge: "1y", immutable: true }));
// Small copies of the covers on shelves and lists (thumbs.js).
const thumbs = new (require("./thumbs").Thumbs)({ db: store.db, dir: COVERS, log: console.log, isBot: (req) => BOT.test(req.headers["user-agent"] || ""), onBlank: (src) => console.log(`covers: stand-in ${src.slice(0, 100)} taken off ${store.dropBlankCover(src)} books`) });
pages.setThumbs((src, shown) => thumbs.url(src, shown));
// A cover for the reader's pages: our 480 px copy, not the shop's original (a topic or «Хочу прочитати» drew dozens of
// 1,500 px pictures, and Android's WebView left parts of the page unpainted, bot №62).
const readerCover = (u) => {
  if (!u) return "";
  const t = thumbs.url(u, 240);
  return /^https?:/.test(t) ? t : `${SITE}${t}`;
};
app.get("/t/:w/:sig/:src", (req, res) => thumbs.serve(req, res).catch(() => res.status(500).end()));
// A list's picture for social networks, made of its covers (listimage.js).
const listImage = new (require("./listimage").ListImage)({ dir: COVERS, thumbs, log: console.log });
// Other pages' link pictures (Max 2026-12-02: /calendar, events, the homepage, /market, books with readers): the page
// names its card's file (`ogUrl`, a hash of what it shows) and remembers the card; the picture is drawn when a
// network first asks for it (`/og/c/<name>`), then kept. An unknown name or the day's cap: the page's old picture.
const ogCards = new Map(); // name -> { kind, card, old }, the last 3,000 pages
const WARM_OG = new Set(["calendar", "home", "market", "libraries", "giveaway", "projects"]);
function ogUrl(kind, card, old = "/icon.png") {
  const name = listImage.cardName(kind, card);
  ogCards.delete(name);
  ogCards.set(name, { kind, card, old });
  if (ogCards.size > 3000) ogCards.delete(ogCards.keys().next().value);
  // The few pages shared most have theirs drawn ahead, so the first link shared waits for nothing (~5 s of covers).
  if (WARM_OG.has(kind) && !listImage.cardKept(name)) listImage.cardFile(kind, card).catch(() => {});
  return `/og/c/${name}`;
}
app.get("/og/c/:name", async (req, res) => {
  const want = ogCards.get(req.params.name);
  const file = listImage.cardKept(req.params.name) || (want && (await listImage.cardFile(want.kind, want.card).catch(() => null)));
  if (!file) return res.redirect(302, want?.old || "/icon.png");
  res.set("Cache-Control", "public, max-age=31536000, immutable").type("image/jpeg").sendFile(file);
});
bg.every("thumbs-prune", 24 * 3600 * 1000, () => thumbs.prune(), { db: store.db, first: 30 * 60 * 1000 });
// The search index is kept by changed rows (store.indexSearch); once a night it is made anew, which also clears
// whatever a damaged FTS index may keep (2026-10-28).
bg.every("search-full", 24 * 3600 * 1000, () => store.indexSearch({ full: true }), { db: store.db, first: 40 * 60 * 1000 });
bg.every("thumbs-warm", 6 * 3600 * 1000, async () => {
  const covers = () => [...store.entries.values()].flatMap((es) => Object.keys(es)).map((id) => store.book(id)?.cover);
  return thumbs.warm(covers());
}, { db: store.db, first: 20 * 60 * 1000 });
const COVER_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };
// A picture's address -> { url: our own /covers/<hash>.<ext> } or, when it can't be fetched, { url: the
// address itself, error }.
// A GET over IPv6 with a body as bytes, shaped like fetch's answer for keepCover.
function getV6(url, headers) {
  const u = new URL(url);
  const lib = u.protocol === "http:" ? require("http") : require("https");
  return new Promise((resolve, reject) => {
    const rq = lib.request({ host: u.hostname, family: 6, path: u.pathname + u.search, headers, timeout: 15000 }, (r) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => resolve({ ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode, headers: { get: (k) => r.headers[k.toLowerCase()] }, arrayBuffer: async () => Buffer.concat(chunks) }));
    });
    rq.on("timeout", () => rq.destroy(new Error("timeout")));
    rq.on("error", reject);
    rq.end();
  });
}
// A shop's cover can be a print file (2026-11-11: 82 of 2 173 over 300 KB, up to 4.8 MB, 2000×2850 at q99) while the
// biggest place shows it 200 px wide. A JPEG over SHRINK_OVER is made no bigger than 1000×1600 at q82 in place (the
// name stays: pages already point at it; the small copies in covers/t are made from it). PNG stays: it may be a
// shot on a transparent field that thumbs.js puts on white. Max, 2026-11-11: «чи можна зробити якийсь притомний ресайз».
const SHRINK_OVER = 400 * 1024;
async function shrinkCover(name) {
  const file = path.join(COVERS, name);
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size <= SHRINK_OVER) return 0;
    const head = Buffer.alloc(2);
    const fd = fs.openSync(file, "r");
    fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    if (head[0] !== 0xff || head[1] !== 0xd8) return 0;
    const tmp = path.join(COVERS, `${name}.shrink.jpg`);
    await new Promise((ok, fail) => require("child_process").execFile("nice", ["-n", "10", "vipsthumbnail", file, "--size", "1000x1600>", "-o", `${tmp}[Q=82,strip]`], { timeout: 30000 }, (e, _o, err) => (e ? fail(new Error(String(err || e.message).trim().split("\n")[0])) : ok())));
    const size = fs.statSync(tmp).size;
    // At least a fifth smaller: a cover already this size is not encoded again every day.
    if (size >= 500 && size < st.size * 0.8) {
      fs.renameSync(tmp, file);
      return st.size - size;
    }
    fs.rmSync(tmp, { force: true });
  } catch (e) {
    console.log(`covers: shrink ${name}: ${e.message}`);
    fs.rmSync(path.join(COVERS, `${name}.shrink.jpg`), { force: true });
  }
  return 0;
}
// Once a day: every big JPEG cover there is (the ones kept before this, and any that came in some other way).
bg.every("covers-shrink", 24 * 3600 * 1000, async () => {
  let n = 0, saved = 0;
  for (const name of fs.readdirSync(COVERS)) {
    if (!/^[0-9a-f]{20}\.(jpg|jpeg)$/.test(name)) continue;
    const s = await shrinkCover(name);
    if (s) (n++, (saved += s));
  }
  if (n) console.log(`covers: ${n} made smaller, ${Math.round(saved / 1048576)} MB freed`);
  return n ? { note: `${n} обкладинок, −${Math.round(saved / 1048576)} МБ` } : null;
}, { db: store.db, first: 25 * 60 * 1000 });
async function keepCover(url) {
  if (!/^https?:\/\//i.test(url || "")) return { url };
  try {
    const headers = { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36", Accept: "image/avif,image/webp,image/*,*/*;q=0.8", Referer: new URL(url).origin + "/" };
    let r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    // Some shops turn Fly's shared IPv4 away (Наш Формат: 403); over IPv6 they may not.
    if (!r.ok) r = (await getV6(url, headers).catch(() => null)) || r;
    const type = String(r.headers.get("content-type") || "").split(";")[0].trim();
    const buf = Buffer.from(await r.arrayBuffer());
    // Some shops say octet-stream: the first bytes tell a picture anyway.
    const sniff = buf[0] === 0xff && buf[1] === 0xd8 ? "jpg" : buf.slice(1, 4).toString() === "PNG" ? "png" : buf.slice(8, 12).toString() === "WEBP" ? "webp" : buf.slice(0, 3).toString() === "GIF" ? "gif" : "";
    const ext = COVER_TYPES[type] || sniff;
    if (!r.ok) return { url, error: `HTTP ${r.status}` };
    if (!ext) return { url, error: `не картинка (${type || "без типу"})` };
    if (buf.length < 500 || buf.length > 8e6) return { url, error: `розмір ${buf.length} байт` };
    const name = `${require("crypto").createHash("sha1").update(buf).digest("hex").slice(0, 20)}.${ext}`;
    fs.writeFileSync(path.join(COVERS, name), buf);
    await shrinkCover(name);
    return { url: `/covers/${name}` };
  } catch (e) {
    console.error("cover not kept:", url, e.message, e.cause?.code || "");
    return { url, error: [e.message, e.cause?.code].filter(Boolean).join(", ") };
  }
}
// Open Library's covers take 2–9 s each (2026-10-25: the slowest thing on readers' shelves), so the books'
// covers from there are kept here too, a few hundred a run, and new ones each run after. The old address
// stays in `coverFrom` (store.js fromOpenLibrary).
const OL_COVER = /^https?:\/\/covers\.openlibrary\.org\//;
async function keepOlCovers(only) {
  const ids = (only ? only.map((id) => store.lib.books[id]).filter(Boolean) : Object.values(store.lib.books)).filter((b) => OL_COVER.test(b.cover || "")).map((b) => b.id);
  let kept = 0;
  for (const id of ids.slice(0, 300)) {
    const b = store.lib.books[id];
    if (!b || !OL_COVER.test(b.cover || "")) continue;
    const r = await keepCover(b.cover);
    if (!r.error) store.updateBook(id, { cover: r.url, coverFrom: b.cover, coverKept: r.url }), kept++;
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  if (ids.length) console.log(`covers: kept ${kept} of ${Math.min(ids.length, 300)} Open Library covers here, ${ids.length - kept} left`);
  return kept;
}
const keepOpenLibraryCovers = bg.fn("ol-covers", async () => (await keepOlCovers()) > 0, true);
bg.every("ol-covers", 3 * 3600 * 1000, () => keepOpenLibraryCovers(), { db: store.db, first: 15 * 60 * 1000 });
// The readers' books still without a cover, a few hundred a day (findcovers.js); new books go through the queue.
const findMissingCovers = bg.fn("covers", async () => (await coversPass())?.found > 0, true);
bg.every("covers", 6 * 3600 * 1000, () => findMissingCovers(), { db: store.db, first: 20 * 60 * 1000 });
// Goodreads covers taken before the page was checked against the book (findcovers.js recheck), newest first.
const recheckCovers = bg.fn("covers-recheck", async () => (await findCovers.recheck(store, { log: console.log }))?.wrong > 0, true);
bg.every("covers-recheck", 24 * 3600 * 1000, () => recheckCovers(), { db: store.db, first: 2 * 60 * 1000 });
// Covers set by hand before we kept them: fetched once after a start, in the background.
setTimeout(async () => {
  for (const [id, fix] of Object.entries(store.edits())) {
    if (!/^https?:/i.test(fix.cover || "")) continue;
    const { url } = await keepCover(fix.cover);
    if (url !== fix.cover) store.editBook(id, { ...store.edits()[id], cover: url });
  }
}, 30000);
app.get("/icon.png", (req, res) => res.sendFile(path.join(ROOT, "build", "icon.png")));

// ---- auth: readers signed in by a code sent to their e-mail (auth.js) ----

// A reader as the pages see them: name, username and the address of their page.
const pub = (r) => (r ? { id: r.id, name: r.name, username: r.username, href: `/@${r.username}`, owner: r.id === OWNER_ID, email: r.email, noindex: !!r.noindex, originals: !!r.originals, autonow: r.autonow, verbForm: r.verb_form || "", created: r.created || "" } : null);
function cookies(req) {
  return Object.fromEntries((req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join("="))]));
}
app.use((req, res, next) => {
  // One public host: www and the Fly hostname go to the domain once it is live.
  const host = req.hostname || "";
  if (DOMAIN && host !== DOMAIN && (host === `www.${DOMAIN}` || host === `${process.env.FLY_APP_NAME}.fly.dev`)) return res.redirect(301, `https://${DOMAIN}${req.originalUrl}`);
  req.token = cookies(req)[COOKIE] || "";
  req.user = pub(auth.readerOf(req.token, OWNER_ID));
  req.owner = !!req.user?.owner; // drafts, refresh: the owner's business
  res.locals.user = req.user;
  admin.touch(req, req.user?.id);
  // What a reader changed (a mark, a rating, a list, a follow…), for /admin/activity: the address and the few
  // fields that say what it was, never the text of a note or a comment.
  if (req.method === "POST" && req.user && !/^\/(api\/(tap|seen|searched|js-error|speed)|login|logout|mcp|oauth)/.test(req.path))
    res.on("finish", () => {
      if (res.statusCode >= 400) return;
      const b = req.body || {};
      const bits = ["status", "rating", "year", "kids", "copy", "on", "vote"].filter((k) => b[k] != null && String(b[k]).length < 20).map((k) => `${k}=${b[k]}`);
      if (typeof b.note === "string" && b.note.trim()) bits.push("з нотаткою");
      let url = req.path;
      try {
        url = decodeURIComponent(url);
      } catch {}
      admin.log(req.user.id, "do", url, bits.join(" "));
    });
  admin.arrive(req, res, req.user?.id, { cookies: cookies(req), ownHosts: siteHosts(req), secure: secure(req) });
  next();
});
const signed = (req, res, next) => (req.user ? next() : res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`));
const owner = (req, res, next) => (req.owner ? next() : res.status(403).send("Це може лише власник сайту."));
const secure = (req) => req.secure || req.headers["x-forwarded-proto"] === "https";
const safeNext = (v) => (/^\/(?!\/)/.test(String(v || "")) ? String(v) : "");

// Public and harmless: when the shelves were last refreshed and whether the sources answered.
app.get("/refresh-status", (req, res) => {
  const r = bg.ROLE === "web" ? bg.status("refresh") : { refreshRunning: !!refreshing, log: currentLog.slice(-30), last: lastResult, lastRefresh };
  res.json({ running: !!r.refreshRunning, ...(r.refreshRunning && { log: r.log }), last: r.last, shelvesFetched: store.shelvesFetched, refreshedAt: store.shelvesRefreshedAt, authors: store.db.get("authors:log"), enrich: store.db.get("enrich:log"), memoryMb: Object.fromEntries(Object.entries(process.memoryUsage()).map(([k, v]) => [k, Math.round(v / 1048576)])), nextAfter: new Date((r.lastRefresh || 0) + REFRESH_MS).toISOString(), jobs: bg.ROLE });
});

// The login page, with «Увійти через Google» when it is set up and the browser is not one of our apps.
const loginPage = (req, o) => pages.loginPage({ ...o, stamp: auth.formStamp(), google: google.on(req.get("user-agent") || "") });
// Why a POST /login looks like a robot's, or "" (see auth.formStamp): the hidden field filled, a form posted from
// another site, no stamp or a forged one, a stamp over 6 h old (a tab left open: the page asks to press again), or a
// form sent within a second. Such a post mails nothing; the reason is counted (events login robot:<why>).
function loginRobot(req) {
  if (req.body.website) return "trap";
  const origin = req.get("origin");
  if (origin && origin !== "null") {
    try {
      if (new URL(origin).host !== req.get("host")) return "origin";
    } catch {
      return "origin";
    }
  }
  const age = auth.stampAge(req.body.t);
  if (age == null) return "nostamp";
  if (age > 6 * 3600 * 1000) return "old";
  if (age < 1000) return "fast";
  return "";
}

// Sign in or sign up, the same door: an e-mail, a code, and for a new address a name and a username.
app.get("/login", (req, res) => {
  if (req.user) return res.redirect(safeNext(req.query.next) || "/me");
  const next = safeNext(req.query.next);
  // A guest's «Хочу прочитати» (or another /do/ step): the page says which book it is for.
  const m = /^\/do\/(want|read|now|kids)\/([^/?#]+)$/.exec(next);
  const id = m && store.canonical(store.resolve(decodeURIComponent(m[2])) || "");
  const book = id ? store.bookPage(id) : null;
  if (book) admin.guestTap(req, null, m[1] === "want" ? "want" : "mark", cookies(req));
  // The way in, step by step (admin «Вхід»): the page opened, and for what (a book's button, the reader, the menu).
  // With a referrer only: crawlers that walk the «Увійти» links send none.
  if (req.headers.referer) admin.event(req, null, "login", `page:${m ? m[1] : next.startsWith("/reader-login") || next.startsWith("/oauth") ? "reader" : next ? `from:${require("./admin").sectionOf(next.split("?")[0])}` : "menu"}`, { page: true });
  res.send(loginPage(req, { next, book, what: m?.[1], free: !!freeFileFor(book) }));
});
app.post("/login", async (req, res) => {
  const next = safeNext(req.body.next);
  const { email, error } = auth.checkEmail(req.body.email);
  if (error) return res.status(400).send(loginPage(req, { next, email: req.body.email, error }));
  const robot = loginRobot(req);
  if (robot) {
    admin.event(req, null, "login", `robot:${robot}`);
    console.log(`login: no code, ${robot}, ua=${String(req.get("user-agent") || "-").slice(0, 120)}`);
    return res.status(400).send(loginPage(req, { next, email, error: "Сторінка застаріла. Натисніть «Продовжити» ще раз." }));
  }
  const r = await auth.sendCode(email, req.ip);
  if (r.error) return res.status(429).send(loginPage(req, { next, email, error: r.error }));
  admin.event(req, null, "login", "email");
  res.send(pages.codePage({ next, email }));
});
app.post("/login/code", (req, res) => {
  const next = safeNext(req.body.next);
  const { email, error } = auth.checkEmail(req.body.email);
  if (error) return res.status(400).send(loginPage(req, { next, error }));
  const r = auth.verify(email, req.body.code);
  if (r.error) return res.status(400).send(pages.codePage({ next, email, error: r.error }));
  admin.event(req, null, "login", r.reader ? "code:known" : "code:new");
  if (r.reader) return admin.log(r.reader.id, "login", next || ""), signIn(req, res, r.reader, next);
  // A new address: its own screen for the name (Max 2026-12-21 tried the name on the code page: «каша»).
  res.send(pages.signupPage({ next, ticket: r.ticket, email, name: "", username: "" }));
});
// The last step for a new reader, from its own screen (signupPage).
// The box «Я приймаю правила сайту» (/help#rules) has to be ticked (Max 2026-12-21).
app.post("/login/signup", (req, res) => {
  if (!req.body.agree) {
    const t = auth.ticketData(req.body.ticket);
    if (t?.email) return res.status(400).send(pages.signupPage({ next: safeNext(req.body.next), ticket: req.body.ticket, email: t.email, name: req.body.name || "", error: "Позначте, що приймаєте правила сайту." }));
  }
  finishSignup(req, res, { next: safeNext(req.body.next), ticket: req.body.ticket, name: req.body.name, username: req.body.username, agree: true });
});
// A new reader with a confirmed address (`ticket`) and a name: the account, then /welcome (or where they were going).
function finishSignup(req, res, { next, ticket, name: rawName, username: rawUsername = "", agree = false }) {
  const t = auth.ticketData(ticket);
  const email = t?.email;
  if (!email) return res.status(400).send(loginPage(req, { next, error: "Час вийшов. Запросіть код ще раз." }));
  const name = auth.checkName(rawName);
  const username = auth.checkUsername(rawUsername || (name.name && auth.suggestUsername(name.name, slugify)));
  const error = name.error || username.error;
  if (error) return res.status(400).send(pages.signupPage({ next, ticket, email, name: rawName || "", username: rawUsername, error, agree }));
  if (auth.byEmail(email)) return signIn(req, res, auth.byEmail(email), next);
  const reader = newReader(req, { email, name: name.name, username: username.username, ticket, next, via: t.via });
  res.append("Set-Cookie", `chytai_came=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
  // Someone who came from the reader sees the welcome page too, «Пізніше» takes them on to the reader (Max,
  // 2026-11-09: «хто нам забороняє пустити їх на той же флоу?»).
  // So does one who signed up to save a book (/do/…): the book is saved and they are back on its page.
  // And one who signed up to answer in the Club: back to the topic (Max, 2026-11-01).
  // And one who looked at their Goodreads file as a guest: straight back to it, to save.
  signIn(req, res, reader, next.startsWith("/oauth/authorize") || next.startsWith("/do/") || next.startsWith("/club/") || next.startsWith("/import/") ? next : `/welcome${next ? `?next=${encodeURIComponent(next)}` : ""}`);
}
function newReader(req, { email, name, username, ticket, next, came, via = "" }) {
  const reader = auth.createReader({ email, name, username });
  admin.event(req, null, "login", "signup");
  if (via) admin.event(req, null, "login", `${via}:signup`);
  came = came || admin.cameFrom(cookies(req).chytai_came);
  admin.came(reader.id, came);
  admin.log(reader.id, "signup", next || "", [came.source === "Напряму" ? "" : [came.source, came.ref].filter(Boolean).join(" · "), via === "google" ? "через Google" : ""].filter(Boolean).join(" · "));
  signupWave();
  // Every sign-up from the reader (its e-mail form or Google from its landing) goes to Max's Telegram (Max 2026-12-07,
  // bot: «Пиши мені коли реєструється людина в читалці»).
  if (String(next || "").startsWith("/reader-login")) {
    const from = [came.source === "Напряму" ? "" : [came.source, came.ref].filter(Boolean).join(" · "), via === "google" ? "через Google" : ""].filter(Boolean).join(" · ");
    telegram.send(`Новий читач у Читалці: ${reader.name || reader.username}, ${SITE}/@${reader.username}${from ? `\nЗвідки: ${from}` : ""}`);
  }
  auth.useTicket(ticket);
  console.log(`new reader @${reader.username}`);
  welcomeMail.newReader(reader);
  return reader;
}
// «Увійти через Google» (google.js): off to Google, then back here with a code. A known address signs in; a new one
// gets the usual last step (name, page address) with the name from Google filled in. Counted in admin «Вхід».
const googleBack = () => `${SITE}/login/google/back`;
app.get("/login/google", (req, res) => {
  if (!google.on(req.get("user-agent") || "")) return res.redirect("/login");
  const { url, cookie } = google.start({ next: safeNext(req.query.next), redirectUri: googleBack(), key: auth.ticketKey });
  admin.event(req, null, "login", "google:start");
  // From the reader's landing: where the person first came from, so the sign-up keeps its source (cameFromReader).
  if (req.query.came && !cookies(req).chytai_came) {
    let c = null;
    try {
      c = JSON.parse(String(req.query.came).slice(0, 2000));
    } catch {}
    const came = c && admin.cameFromReader(c, { ownHosts: siteHosts(req) });
    if (came && came.source !== "Напряму") res.append("Set-Cookie", `chytai_came=${encodeURIComponent(JSON.stringify(came))}; Path=/; Max-Age=${30 * 86400}; HttpOnly; SameSite=Lax${secure(req) ? "; Secure" : ""}`);
  }
  res.append("Set-Cookie", `chytai_google=${cookie}; Path=/login/google; Max-Age=600; HttpOnly; SameSite=Lax${secure(req) ? "; Secure" : ""}`);
  res.redirect(url);
});
app.get("/login/google/back", async (req, res) => {
  res.append("Set-Cookie", `chytai_google=; Path=/login/google; Max-Age=0; HttpOnly; SameSite=Lax`);
  const st = google.checkState(cookies(req).chytai_google, req.query.state, auth.ticketKey);
  // Cancelled at Google, or the page sat too long: back to the usual login, nothing to explain.
  if (!st || !req.query.code) return res.send(loginPage(req, { next: st?.next || "", error: req.query.error || !st ? "Вхід через Google не вдався. Спробуйте ще раз або увійдіть поштою." : "" }));
  let g;
  try {
    g = await google.finish({ code: req.query.code, redirectUri: googleBack() });
  } catch (e) {
    require("./errors").record("site", e, "GET /login/google/back");
    return res.send(loginPage(req, { next: st.next, error: "Вхід через Google не вдався. Спробуйте ще раз або увійдіть поштою." }));
  }
  if (g.error) return res.send(loginPage(req, { next: st.next, error: g.error }));
  const known = auth.byEmail(g.email);
  admin.event(req, null, "login", known ? "google:known" : "google:new");
  if (known) return admin.log(known.id, "login", `${st.next || ""} google`.trim()), signIn(req, res, known, st.next);
  // A new reader: the name screen with Google's name filled in, to write it in Cyrillic or change it (Max 2026-12-21).
  res.send(pages.signupPage({ next: st.next, ticket: auth.ticketFor(g.email, "google"), email: g.email, name: g.name || "", username: "" }));
});

// A wave of sign-ups (5 or more in an hour) goes to the owner's Telegram with where they came from, at most once
// in three hours (Max, 2026-11-04, after the dev.ua article: «як я можу дізнаватись про таке, не … рефрешити адмінку»).
function signupWave() {
  try {
    const rows = store.db.prepare("SELECT came FROM readers WHERE created >= ? AND id != ?").all(new Date(Date.now() - 3600000).toISOString(), OWNER_ID);
    if (rows.length < 5) return;
    const by = {};
    for (const r of rows) {
      let src = "Напряму";
      try {
        src = JSON.parse(r.came || "null")?.source || src;
      } catch {}
      by[src] = (by[src] || 0) + 1;
    }
    const from = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ×${n}`).join(", ");
    telegram.sendOnce("signups", 3, `Хвиля реєстрацій: ${rows.length} за годину.\nЗвідки: ${from}\n\n${SITE}/admin/activity`);
  } catch (e) {
    console.error("signup wave:", e.message);
  }
}
// Someone who signed up from a book's or an author's page sees that book (or the author's best-read three) first,
// to save in one tap (usability review 2026-10-28, Max: «окремий флоу якщо людина прийшла на сторінку книжки або автора»).
// Everyone else goes straight to /add, with «Пізніше» back to where they were (Max 2026-12-21: the welcome page
// «трохи унило виглядає»). The step stays «welcome», so the admin's funnel reads the same.
app.get("/welcome", signed, (req, res) => {
  admin.step(req.user.id, "welcome");
  const next = safeNext(req.query.next);
  const from = welcomeFrom(req, next);
  if (!from) return res.redirect(`/add?next=${encodeURIComponent(next || "/")}`);
  res.send(pages.welcomePage({ user: req.user, next, from }));
});
function welcomeFrom(req, next) {
  const m = next.match(/^\/(book|author)\/([^/?#]+)/);
  if (!m) return null;
  const slug = decodeURIComponent(m[2]);
  const mark = (book) => ({ book, entry: store.entry(req.user.id, book.id) });
  if (m[1] === "book") {
    const book = bookFor(req, store.book(store.canonical(store.resolve(slug) || "")), false);
    return book ? { books: [mark(book)] } : null;
  }
  const author = store.authors.bySlug.get(slug);
  if (!author) return null;
  // One card per work, the Ukrainian edition where there is one («Повна темрява», not «Full Dark, No Stars»).
  const books = [...new Set(author.ids.map((id) => ukWork(store.book(store.canonical(id)))?.id).filter(Boolean))]
    .map((id) => bookFor(req, store.book(id), false))
    .filter((b) => b && !isRussian(b) && !b.bundle && !/комплект/i.test(b.title))
    .map((b) => ({ b, n: [b.id, ...store.translationsOf(b.id).map((t) => t.id)].reduce((n, id) => n + store.readersOf(id).length, 0), uk: /[іїєґ]/i.test(b.title) }))
    .sort((x, y) => y.uk - x.uk || y.n - x.n || !!y.b.cover - !!x.b.cover)
    .slice(0, 3)
    .map((x) => mark(x.b));
  return books.length ? { author, books } : null;
}
function signIn(req, res, reader, next) {
  res.append("Set-Cookie", auth.cookie(auth.signIn(reader.id), { secure: secure(req) }));
  res.redirect(next || "/me");
}
// The owner's magic link from before accounts still works, so Max is never locked out.
app.get("/login/:token", (req, res) => {
  if (!TOKEN || req.params.token !== TOKEN) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Перевірте посилання для входу.", user: req.user }));
  signIn(req, res, auth.reader(OWNER_ID), "/me");
});
app.get("/logout", (req, res) => {
  auth.signOut(req.token);
  res.setHeader("Set-Cookie", auth.cookie("", { clear: true, secure: secure(req) }));
  res.redirect("/");
});

// The reader (app.chytai.org.ua; chytai.fly.dev in the iPhone app) signs in with the site's account (Max, 2026-10-22):
// its login page sends the reader here, the site makes a one-time ticket for whoever is signed in and
// sends them back with it, and the reader's server trades the ticket for who it is (POST below).
// The reader keeps its own cookie after that; a ticket lasts two minutes and works once.
const READER_ORIGINS = (process.env.READER_ORIGINS || "https://app.chytai.org.ua,https://read.chytai.org.ua,https://chytai.fly.dev").split(",").map((o) => o.trim()).filter(Boolean);
const readerTickets = new Map(); // ticket -> { id, expires }
const READER_URL = (process.env.READER_URL || READER_ORIGINS[0]).replace(/\/$/, "");
// With the account the reader also gets a key for that account alone, to tell the site which books it
// has (POST /api/reader-library). The key is an HMAC with the site's own secret, kept in the database.
const readerSecret = () => store.db.get("reader:secret") || (store.db.set("reader:secret", require("crypto").randomBytes(32).toString("hex")), store.db.get("reader:secret"));
const readerKey = (id) => require("crypto").createHmac("sha256", readerSecret()).update(`reader:${id}`).digest("hex");
const readerTicket = (id) => {
  for (const [t, v] of readerTickets) if (v.expires < Date.now()) readerTickets.delete(t);
  const ticket = require("crypto").randomBytes(16).toString("hex");
  readerTickets.set(ticket, { id, expires: Date.now() + 120000 });
  return ticket;
};
// Signing in on the reader's own landing (design «11a», Max 2026-11-03): the page there asks for the e-mail
// and the code itself, here, so it never leaves the reader (the phone apps open the site in a browser).
// The same codes and limits as /login; the answer is a reader ticket, or for a new address a signup ticket
// and then one more step with the name. Only the reader's addresses may call these from a browser.
const readerCors = (req, res, next) => {
  const origin = req.get("origin");
  if (origin && !READER_ORIGINS.includes(origin)) return res.status(403).json({ error: "Невідома адреса читалки." });
  if (origin) res.set({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", Vary: "Origin" });
  if (req.method === "OPTIONS") return res.sendStatus(204);
  res.set("Cache-Control", "no-store");
  next();
};
// The two steps that mail an address a stranger can type: only from the reader's page in a browser, which always
// sends its Origin (readerCors checks it). A robot's bare POST has none (2026-12-09, see auth.formStamp).
const fromReader = (req, res, next) => (req.get("origin") ? next() : (admin.event(req, null, "login", "robot:reader"), res.status(403).json({ error: "Невідома адреса читалки." })));
app.options("/api/reader-login/:step", readerCors);
app.post("/api/reader-login/email", readerCors, fromReader, async (req, res) => {
  const { email, error } = auth.checkEmail(req.body?.email);
  if (error) return res.status(400).json({ error });
  const r = await auth.sendCode(email, req.ip);
  if (r.error) return res.status(429).json({ error: r.error });
  admin.event(req, null, "login", "page:reader");
  admin.event(req, null, "login", "email");
  res.json({ ok: true, email });
});
app.post("/api/reader-login/code", readerCors, (req, res) => {
  const { email, error } = auth.checkEmail(req.body?.email);
  if (error) return res.status(400).json({ error });
  const r = auth.verify(email, req.body?.code);
  if (r.error) return res.status(400).json({ error: r.error });
  admin.event(req, null, "login", r.reader ? "code:known" : "code:new");
  if (!r.reader) return res.json({ signup: r.ticket });
  admin.log(r.reader.id, "login", "/reader-login");
  res.json({ ticket: readerTicket(r.reader.id) });
});
app.post("/api/reader-login/signup", readerCors, (req, res) => {
  const email = auth.ticketEmail(req.body?.signup);
  if (!email) return res.status(400).json({ error: "Час вийшов. Запросіть код ще раз." });
  const name = auth.checkName(req.body?.name);
  if (name.error) return res.status(400).json({ error: name.error });
  const came = admin.cameFromReader(req.body.came, { app: /ChytaiApp/.test(req.get("user-agent") || ""), ownHosts: siteHosts(req) });
  const known = auth.byEmail(email);
  const reader = known || newReader(req, { email, name: name.name, username: auth.suggestUsername(name.name, slugify), ticket: req.body.signup, next: "/reader-login", came });
  // A new reader in a browser goes through the site's /welcome first (signed in there by a one-time link), then on
  // to the reader by its «Пізніше». The phone and Mac apps keep their own way: a site page there would leave the app.
  const origin = req.get("origin");
  const app = /ChytaiApp|Electron/.test(req.get("user-agent") || "");
  const welcome = !known && origin && READER_ORIGINS.includes(origin) && !app ? `${SITE}/login/once/${onceTicket(reader.id, `/welcome?next=${encodeURIComponent(`/reader-login?back=${origin}`)}`)}` : undefined;
  res.json({ ticket: readerTicket(reader.id), welcome });
});
// The phone app from the reader's landing (Max 2026-12-07): an address gets one letter (web/applink-mail.md, Max's
// text) with the Android link and the App Store one; no account is made. An address gets it once a day (a
// second ask answers the same, nothing sent), a visitor's network address 5 an hour. Max hears of each (Telegram +
// mail).
app.options("/api/reader-applink", readerCors);
app.post("/api/reader-applink", readerCors, fromReader, async (req, res) => {
  const { email: to, error } = auth.checkEmail(req.body?.email);
  if (error) return res.status(400).json({ error: "Перевірте адресу." });
  const day = 24 * 3600 * 1000;
  if (auth.tooMany(`applink:${to}`, 1, day, { add: false })) return res.json({ ok: true, email: to });
  if (auth.tooMany(`applink-ip:${req.ip}`, 5)) return res.status(429).json({ error: "Забагато спроб. Спробуйте за годину." });
  const letter = require("./welcome-mail").renderLetter(null, {}, SITE, "applink", undefined, { src: letters.source("applink") });
  try {
    await auth.send(to, letter.subject, letter.text, { html: letter.html, kind: "applink" });
  } catch (e) {
    console.error(`applink mail failed: ${e.message}`);
    return res.status(502).json({ error: "Не вдалося надіслати лист. Спробуйте ще раз трохи згодом." });
  }
  auth.tooMany(`applink:${to}`, 1, day);
  admin.event(req, null, "login", "applink");
  notifyOwner(`Хоче застосунок: ${to}`, `Попросили посилання на застосунок з лендінгу Читалки: ${to}. Лист «${letter.subject}» надіслано..`);
  res.json({ ok: true, email: to });
});
// One-time site sign-in for a reader who just signed up in the reader (/api/reader-login/signup): a minute, once.
const onceTickets = new Map(); // ticket -> { id, next, expires }
function onceTicket(id, next) {
  for (const [k, v] of onceTickets) if (v.expires < Date.now()) onceTickets.delete(k);
  const t = require("crypto").randomBytes(24).toString("base64url");
  onceTickets.set(t, { id, next, expires: Date.now() + 60 * 1000 });
  return t;
}
// /from-reader/<ticket>: a site link the reader follows (Max 2026-12-10, variant А, «щоб він автоматом мене логінив»).
// The reader's server asks POST /api/reader-once with the account's key; the phone apps open the link in Safari or
// Chrome, which never saw the site's sign-in. A browser already signed in as that reader just goes on.
app.get(["/login/once/:t", "/from-reader/:t"], (req, res) => {
  const v = onceTickets.get(req.params.t);
  onceTickets.delete(req.params.t);
  const fromReader = req.path.startsWith("/from-reader/");
  if (!v || v.expires < Date.now() || !auth.reader(v.id)) return res.redirect(fromReader ? v?.next || "/" : "/login");
  res.set("Cache-Control", "no-store");
  if (fromReader && req.user?.id === v.id) return res.redirect(v.next || "/");
  if (fromReader) admin.log(v.id, "login", "/from-reader");
  signIn(req, res, auth.reader(v.id), v.next);
});
app.post("/api/reader-once", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  let next = String(req.body?.next || "/").slice(0, 1000);
  if (!/^\/(?![\/\\])/.test(next) || /[\s\\]/.test(next)) next = "/";
  if (auth.tooMany(`once:${id}`, 120)) return res.status(429).json({ error: "many" });
  res.json({ url: `${SITE}/from-reader/${onceTicket(id, next)}` });
});
app.get("/reader-login", signed, (req, res) => {
  let origin = "";
  try {
    origin = new URL(String(req.query.back || "")).origin;
  } catch {}
  if (!READER_ORIGINS.includes(origin)) return res.status(400).send(pages.messagePage({ title: "Невідома адреса читалки", text: "Відкрийте читалку ще раз і натисніть «Увійти».", user: req.user }));
  const ticket = readerTicket(req.user.id);
  // The Mac app sends Google sign-in to the browser (Google refuses it inside an app); it comes back by chytai://.
  if (req.query.to === "mac") return res.set("Cache-Control", "no-store").send(pages.macBackPage({ user: req.user, link: `chytai://auth?ticket=${ticket}` }));
  res.redirect(`${origin}/auth?ticket=${ticket}`);
});
app.post("/api/reader-ticket", (req, res) => {
  const t = readerTickets.get(String(req.body?.ticket || ""));
  readerTickets.delete(String(req.body?.ticket || ""));
  const r = t && t.expires > Date.now() ? auth.reader(t.id) : null;
  if (!r) return res.status(404).json({ error: "ticket" });
  res.json({ id: r.id, name: r.name, username: r.username, key: readerKey(r.id) });
});
// The reader's list of books for one account: titles and authors only, never the files. Replaces the old list.
app.post("/api/reader-library", (req, res) => {
  const id = String(req.body?.id || "");
  const key = String(req.body?.key || "");
  const want = auth.reader(id) && readerKey(id);
  if (!want || key.length !== want.length || !require("crypto").timingSafeEqual(Buffer.from(key), Buffer.from(want))) return res.status(403).json({ error: "key" });
  const books = (Array.isArray(req.body?.books) ? req.body.books : []).slice(0, 5000);
  const had = new Set(store.db.prepare("SELECT name FROM reader_files WHERE reader = ?").all(id).map((r) => r.name));
  store.db.tx(() => {
    store.db.prepare("DELETE FROM reader_files WHERE reader = ?").run(id);
    const add = store.db.prepare("INSERT OR IGNORE INTO reader_files (reader, name, title, authors, lang, from_name) VALUES (?, ?, ?, ?, ?, ?)");
    for (const b of books) if (b?.name && b?.title) add.run(id, String(b.name).slice(0, 300), String(b.title).slice(0, 300), (Array.isArray(b.authors) ? b.authors : []).map(String).join("; ").slice(0, 300), String(b.lang || "").slice(0, 5), b.fromName ? 1 : 0);
  });
  // A file just uploaded that the catalog lacks gets a page here (readerbooks.js), in the background.
  const fresh = books.filter((b) => b?.name && b?.title && !had.has(String(b.name).slice(0, 300)));
  if (fresh.length) {
    const files = fresh.map((b) => ({ name: String(b.name).slice(0, 300), title: String(b.title).slice(0, 300), authors: (Array.isArray(b.authors) ? b.authors : []).map((a) => String(a).slice(0, 150)).slice(0, 5), lang: String(b.lang || "").slice(0, 5), fromName: !!b.fromName, gift: !!b.gift, added: Number(b.added) || 0 }));
    const made = readerBooks.take(id, files);
    // Max hears of every book a reader adds to the reader (2026-11-15: «хочу щоб бот мені писав коли хтось додає
    // книжку в Читалку»), once readerbooks.js has looked at them, so the letter says which are new on the site.
    Promise.resolve(made).then((r) => tellUploads(id, files, r?.made || []), (e) => console.error(`[uploads] ${e.message}`));
  }
  res.json({ ok: true, books: books.length });
});
// The feature flags (flags.js) on for one reader, for the reader app's page (server/index.js readerFlags):
// POST { id, key } -> { flags: [name] }. So a new thing in the reader can go live for Max first, as on the site.
app.post("/api/reader-flags", (req, res) => {
  const id = String(req.body?.id || "");
  const key = String(req.body?.key || "");
  const r = auth.reader(id);
  const want = r && readerKey(id);
  if (!want || key.length !== want.length || !require("crypto").timingSafeEqual(Buffer.from(key), Buffer.from(want))) return res.status(403).json({ error: "key" });
  res.json({ flags: flags.list().map((f) => f.name).filter((name) => flags.on(name, pub(r))) });
});
// Readers' uploads as books here (readerbooks.js), for every reader; the owner
// hears of each batch (UGC alerts) with the reader's page.
const readerBooks = new ReaderBooks({
  store,
  match: (f) => {
    const hit = readerBookHit(f.title, (f.authors || []).join("; "));
    return hit ? store.canonical(hit.book.id) : null;
  },
  search: async (q) => {
    const wait = (ms) => new Promise((r) => setTimeout(() => r([]), ms));
    const [google, ol] = await Promise.all([Promise.race([enrich.searchGoogle(q, process.env.GOOGLE_BOOKS_KEY || ""), wait(8000)]), Promise.race([enrich.searchOpenLibrary(q, { limit: 4 }), wait(8000)])]);
    return [...google.map((b) => ({ ...b, from: "Google Books" })), ...ol.map((b) => ({ ...b, from: "Open Library" }))];
  },
  // No details() here: their lookup stalled the site's main loop (16 s for the 22-book backfill, 2026-11-11; ~3 s
  // for one book). store.addBook queued them, and the jobs process fills them in a few minutes (newbooks.js).
  // The owner hears of new books with the upload itself (tellUploads below).
});
// One letter (and Telegram) per upload: who added what to the reader, each with its page here: the catalog's, a page
// just made from the file (readerbooks.js), or none. Not for the owner's own files, nor books another reader gave
// («Попросити книжку»), nor files uploaded more than two days ago (a first sync, a sign-in on a new device).
// A file seen once is not told again for two days (deleted and put back, a re-sync).
const toldUploads = new Map(); // `${reader}\n${name}` -> when
function tellUploads(id, files, made, now = Date.now()) {
  const r = auth.reader(id);
  if (!r || id === OWNER_ID) return [];
  for (const [k, at] of toldUploads) if (at < now - READER_FRESH) toldUploads.delete(k);
  const news = files.filter((f) => !f.gift && Number(f.added) > now - READER_FRESH && !toldUploads.has(`${id}\n${f.name}`));
  if (!news.length) return [];
  for (const f of news) toldUploads.set(`${id}\n${f.name}`, now);
  const line = (f) => {
    const m = made.find((b) => b.file === f.title);
    const author = f.authors?.length ? ` — ${f.authors.join(", ")}` : "";
    if (m) return `• ${f.title}${author}\n  нова на Chytai: ${SITE}${store.href(m.id)}`;
    const hit = readerBookHit(f.title, (f.authors || []).join("; "));
    const book = hit && store.canonical(hit.book.id);
    return `• ${f.title}${author}${book ? `\n  ${SITE}${store.href(book)}` : f.fromName ? "\n  (назва з імені файлу)" : "\n  (у каталозі немає)"}`;
  };
  const subject = news.length === 1 ? `Книжка в Читалці: ${news[0].title}` : `Книжки в Читалці: ${news.length}`;
  notifyOwner(subject, [`${r.name} (${SITE}/@${r.username}) додав(ла) в Читалку:`, "", ...news.map(line)].join("\n"));
  return news;
}
// What readers' files already in their lists would become (readerbooks.js backfill): threads ask /agent (a dry run,
// in the background; ask again for the answer), the owner makes them with POST /admin/reader-books (Max's OK first).
let readerBooksDry = null;
app.get("/agent/reader-books", agentOk, (req, res) => {
  if (!readerBooksDry || (req.query.again && readerBooksDry.done)) {
    readerBooksDry = { started: new Date().toISOString(), done: false };
    readerBooks.backfill({ dry: true }).then((r) => Object.assign(readerBooksDry, r, { done: true }), (e) => Object.assign(readerBooksDry, { error: e.message, done: true }));
  }
  res.json(readerBooksDry);
});
app.post("/admin/reader-books", owner, async (req, res) => res.json(await readerBooks.backfill({ dry: false, reader: String(req.body?.reader || "") })));
// The same for a thread, once Max said yes in it (CLAUDE.md: no writes to production without his OK): { run: true }.
app.post("/agent/reader-books", agentOk, async (req, res) => (req.body?.run === true ? res.json(await readerBooks.backfill({ dry: false })) : res.status(400).json({ error: "{ run: true }" })));
// A catalog pass's trial (catalogpasses.js) started by a thread, as the owner's button on /admin/ai/<key> does: a sample
// of `size` (200), nothing on the site changes. Only the trial: the whole catalog stays the owner's button.
app.post("/agent/ai-trial", agentOk, (req, res) => {
  const p = aiPasses.get(String(req.body?.key || ""));
  if (!p) return res.status(404).json({ error: "no such pass", passes: [...aiPasses.keys()] });
  if (p.running || p.allRunning) return res.json({ running: true });
  // {"all": true}: the whole catalog, only after Max said so in the thread (as his button on /admin/ai/<key>).
  if (req.body?.all) {
    if (!p.apply) return res.status(400).json({ error: "this pass has no apply" });
    p.runAll().catch((e) => console.log(`aipass ${p.key} all: ${e.message}`));
    return res.json({ started: "all", candidates: p.candidates().length - p.answered().size });
  }
  p.run().catch((e) => console.log(`aipass ${p.key}: ${e.message}`));
  res.json({ started: true, size: p.size });
});
app.get("/agent/ai-trial", agentOk, (req, res) => {
  const p = aiPasses.get(String(req.query.key || ""));
  if (!p) return res.status(404).json({ error: "no such pass", passes: [...aiPasses.keys()] });
  res.type("text/plain").send(p.state() ? p.text() : "ще не запускали");
});
// The catalog book for a file in someone's reader: by the title the reader sent or the one it listed earlier.
function readerCatalogBook(id, sentBook) {
  const name = String(sentBook?.name || "").slice(0, 300);
  if (!name) return { error: "book" };
  // A paper book added from the catalog carries its page here: that book, whatever its title in the reader.
  const m = /^https:\/\/chytai\.org\.ua\/book\/([^/?#]+)/.exec(String(sentBook?.href || ""));
  const byHref = m && store.resolve(decodeURIComponent(m[1]));
  if (byHref) return { bookId: store.canonical(byHref) };
  const sent = sentBook.title ? { name, title: String(sentBook.title).slice(0, 300), authors: (Array.isArray(sentBook.authors) ? sentBook.authors : []).map(String).join("; ") } : null;
  const file = store.db.prepare("SELECT name, title, authors FROM reader_files WHERE reader = ? AND name = ?").get(id, name) || FREE.find((f) => f.name === name) || sent;
  if (!file?.title) return { skipped: "unknown" };
  const hit = readerBookHit(file.title, file.authors || "");
  if (!hit) return { skipped: "not in catalog" };
  return { bookId: store.canonical(hit.book.id) };
}
const readerKeyOk = (id, key) => {
  const want = auth.reader(id) && readerKey(id);
  return !!want && key.length === want.length && require("crypto").timingSafeEqual(Buffer.from(key), Buffer.from(want));
};
// «Ще почитати» from the reader (server/readers.js readersToSite, Max 2026-12-02): the books readers' explanations of
// a book talk about, sent once the reader builds that book; signed with the owner's reader key. The whole list each
// time; the catalog's books shown by their page, the rest only counted.
const bookSlug = (href) => {
  const m = /\/book\/([^/?#]+)/.exec(String(href || ""));
  return m ? store.resolve(decodeURIComponent(m[1])) : null;
};
app.post("/api/reader-more", (req, res) => {
  if (!readerKeyOk(OWNER_ID, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  const id = bookSlug(req.body?.href);
  if (!id) return res.status(404).json({ error: "book" });
  const sent = (Array.isArray(req.body?.books) ? req.body.books : []).slice(0, 60);
  const seen = new Set([store.canonical(id)]);
  const books = [];
  for (const b of sent) {
    const bid = bookSlug(b?.href);
    if (!bid || seen.has(store.canonical(bid))) continue;
    seen.add(store.canonical(bid));
    books.push(store.canonical(bid));
  }
  store.db.prepare("INSERT INTO reader_more (book, books, extra, idx, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (book) DO UPDATE SET books = excluded.books, extra = excluded.extra, idx = excluded.idx, at = excluded.at").run(store.canonical(id), JSON.stringify(books), Math.max(0, sent.length - books.length), Math.max(0, Math.floor(Number(req.body?.index)) || 0), Date.now());
  res.json({ ok: true, book: store.canonical(id), books: books.length });
});
// The book page's «Ще почитати»: its books as the catalog has them now (none Russian), or null.
function moreRead(book) {
  const row = store.db.prepare("SELECT books, extra, idx FROM reader_more WHERE book = ?").get(store.canonical(book.id));
  if (!row) return null;
  const books = JSON.parse(row.books).map((id) => store.book(id)).filter((b) => b && !isRussian(b));
  return books.length ? { books, extra: row.extra, index: row.idx } : null;
}

// A book read in the reader for a few minutes (server/index.js noteReadingNow, once a day): it goes on «Читаю
// зараз» and, unless it was already, the shelf status «Читаю». Not when the reader turned this off in
// /settings, and not for a book already «Прочитано» (a look back into it is not a re-read).
app.post("/api/reader-now", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  if (!auth.reader(id).autonow) return res.json({ ok: true, skipped: "off" });
  const { bookId, error, skipped } = readerCatalogBook(id, req.body?.book);
  if (error) return res.status(400).json({ error });
  if (skipped) return res.json({ ok: true, skipped });
  const e = store.entry(id, bookId);
  if (e?.status === "read") return res.json({ ok: true, skipped: "read" });
  if (nowIds(id).has(bookId)) return res.json({ ok: true, already: true });
  if (e?.status !== "reading") store.setEntry(id, bookId, { status: "reading" });
  putNow(id, bookId);
  res.json({ ok: true, now: bookId });
});
// «Позначити прочитаною» in the reader (Max, 2026-11-01): the book is «Прочитано» on the shelf here too,
// this year unless a year was set, and leaves «Читаю зараз».
app.post("/api/reader-read", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  const { bookId, error, skipped } = readerCatalogBook(id, req.body?.book);
  if (error) return res.status(400).json({ error });
  if (skipped) return res.json({ ok: true, skipped });
  const e = store.entry(id, bookId);
  const b = req.body || {};
  const book = store.book(bookId);
  const answer = (x) => ({ ok: true, read: bookId, href: `${SITE}${store.href(bookId)}`, title: book?.title || "", author: book?.author || "", status: x?.status || "", rating: x?.rating ?? null, note: x?.note || "" });
  // The card «Прочитано» at the book's end in the reader (Max 2026-11-20, bug report №7): `peek` only asks what the
  // shelf has, nothing changes until the reader presses «Опублікувати» (Max: «поки форму не заповнив, на сайті ми
  // нічого не помічаємо»); then «Прочитано» with the stars and a few words, the same entry as /me/book's form, public
  // on the shelf and the book's page. Words from a reader mail Max.
  if (b.peek) return res.json(answer(e));
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  // Also a book that already was «Прочитано» here with no year: finished in the reader now, it kept none and stood at the
  // very end of the shelf (Max 2026-12-25).
  const patch = e?.status !== "read" ? { status: "read", kids: false, year: e?.year || Number(today.slice(0, 4)) } : e.year == null ? { year: Number(today.slice(0, 4)), readOn: today } : {};
  if ("rating" in b) patch.rating = b.rating == null ? null : Math.max(0.5, Math.min(5, Math.round(Number(b.rating) * 2) / 2)) || null;
  if (typeof b.note === "string") patch.note = b.note.replace(/\r/g, "").trim().slice(0, 4000);
  const was = e?.note || "";
  const now = Object.keys(patch).length ? store.setEntry(id, bookId, patch) : e;
  dropNow(id, bookId);
  if (now && (now.rating != null || now.note)) advice.want(bookId);
  const r = auth.reader(id);
  if (patch.note && patch.note !== was && id !== OWNER_ID && r) {
    notifyOwner(`Відгук з Читалки: ${book?.title || ""}`, [`${r.name} (${SITE}/@${r.username}) дочитав(ла) в Читалці й написав(ла):`, "", patch.note, "", `${now.rating != null ? `Оцінка: ${String(now.rating).replace(".", ",")} з 5\n` : ""}Книжка: ${SITE}${store.href(bookId)}`].join("\n"));
  }
  res.json(answer(now));
});
// «Позначити покинутою» in the reader (Max 2026-11-30, bot report №97, variant A): «Покинуто» on the shelf at once
// and off «Читаю зараз»; a book «Прочитано» stays so. The answer's `was` / `now` (the status before, on «Читаю
// зараз» or not) come back with `off` when the reader presses «Повернути»: the entry is as it was (no status before =
// no entry, unless it has stars or words), only while it still says «Покинуто».
const WAS_OK = new Set(["read", "reading", "want"]);
app.post("/api/reader-abandon", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  const { bookId, error, skipped } = readerCatalogBook(id, req.body?.book);
  if (error) return res.status(400).json({ error });
  if (skipped) return res.json({ ok: true, skipped });
  const e = store.entry(id, bookId);
  if (req.body?.off) {
    if (e?.status === "abandoned" && req.body.was !== "abandoned") {
      const was = WAS_OK.has(req.body.was) ? req.body.was : "";
      if (was) store.setEntry(id, bookId, { status: was });
      else if (e.rating == null && !e.note) store.removeEntry(id, bookId);
      else store.setEntry(id, bookId, { status: "reading" });
      if (req.body.now) putNow(id, bookId);
    }
    return res.json({ ok: true, back: bookId });
  }
  if (e?.status === "read") return res.json({ ok: true, skipped: "read" });
  const now = nowIds(id).has(bookId);
  if (e?.status !== "abandoned") store.setEntry(id, bookId, { status: "abandoned" });
  dropNow(id, bookId);
  res.json({ ok: true, abandoned: bookId, was: e?.status === "abandoned" ? "abandoned" : e?.status || "", now });
});
// Chapters of publishers' protected books read in the reader (server/reads.js), for the publishers' reports.
// Signed with the account's key; the owner's key also sends the whole protected shelf (shelf: true).
app.post("/api/reads", (req, res) => {
  const id = String(req.body?.id || "");
  const key = String(req.body?.key || "");
  const want = auth.reader(id) && readerKey(id);
  if (!want || key.length !== want.length || !require("crypto").timingSafeEqual(Buffer.from(key), Buffer.from(want))) return res.status(403).json({ error: "key" });
  const reads = Array.isArray(req.body?.reads) ? req.body.reads : [];
  const books = req.body?.books && typeof req.body.books === "object" ? req.body.books : {};
  reports.add(id, reads, books, id === OWNER_ID && req.body?.shelf === true);
  res.json({ ok: true, reads: reads.length });
});
// The reader's file of this book, if the signed-in reader has one: same title (or the original's, or
// another edition's) and, when both name an author in the same alphabet, a shared surname.
function readerFileFor(readerId, book) {
  if (!readerId || !book) return null;
  return fileFor(store.db.prepare("SELECT name, title, authors FROM reader_files WHERE reader = ?").all(readerId), book);
}
// Free books in the reader (public domain, its free/ folder), listed in seed/free.json as { name, title, authors }.
// readerOnly: given «з дозволу автора» to read in the reader, never as a file (Max, 2026-10-26: Sivers).
const FREE = JSON.parse(fs.readFileSync(path.join(__dirname, "seed", "free.json"), "utf8"));
const freeFileFor = (book) => (book ? fileFor(FREE, book) : null);
function fileFor(files, book) {
  if (!files.length) return null;
  const key = (t) => norm(workName(t));
  const titles = new Set([book.title, book.altTitle, ...(book.editions || []).map((e) => e.title), ...(book.translations || []).map((t) => t.title)].filter(Boolean).map(key).filter((t) => t.length > 1));
  const surnames = (a) => new Set(norm(a).split(" ").filter((w) => w.length > 2));
  const bookAuthors = surnames([book.author, ...(book.translations || []).map((t) => t.author)].join(" "));
  const cyr = (set) => [...set].some((w) => /[а-яіїєґ]/.test(w));
  const sameAuthor = (f) => {
    const mine = surnames(f.authors);
    if (!mine.size || !bookAuthors.size || cyr(mine) !== cyr(bookAuthors)) return true; // «Орвелл» and «Orwell» can't be compared
    return [...mine].some((w) => bookAuthors.has(w));
  };
  // A file in another language is not this book: the Ukrainian «Аліса в Країні Див» page found the English
  // «Alice's Adventures in Wonderland» by its original title and offered it as if it were the Ukrainian text (Max, 2026-10-30).
  const script = (t) => (/[а-яіїєґ]/i.test(t || "") ? "cyr" : /[a-z]/i.test(t || "") ? "lat" : "");
  const sameScript = (f) => !script(f.title) || !script(book.title) || script(f.title) === script(book.title);
  return files.find((f) => titles.has(key(f.title)) && sameAuthor(f) && sameScript(f)) || null;
}

// A free book's page here by its file name in the reader: the QR on the last page the reader prints
// (Max, 2026-10-26: «qr код має вести на сайт каталога»). Not found: a search for its title.
// The file's title can be longer than the catalog's («Лис Микита. Коли ще звірі говорили»): try its first part too.
function freeBookHref(f) {
  const queries = [...new Set([f.title, f.title.split(/[.:(]/)[0].trim()])].filter((q) => q.length > 1);
  const hit = queries
    .flatMap((q) => store.search(q, { limit: 10, alias: false }))
    .find((h) => freeFileFor(store.bookPage(h.book.id))?.name === f.name);
  return hit ? store.href(hit.book.id) : `/search?q=${encodeURIComponent(f.title)}`;
}
app.get("/free-book/:name", (req, res) => {
  const f = FREE.find((x) => x.name === req.params.name);
  res.redirect(f ? freeBookHref(f) : "/");
});

// «Про книжку» in the reader's book menu (Max, 2026-11-01, like Kindle's «About this book»): the book's page here
// when the catalog has it, otherwise /add with its title, so the reader can bring it in.
// A title whose rest after «. » or «: » only says what kind of book it is («Надзахідне сонце. Повість і коротка
// проза», Max 2026-11-10) is the book before it, when the author is the same; «Дюна. Месія Дюни» is not «Дюна».
function readerBookHit(title, authors) {
  const find = (t) => {
    const queries = [...new Set([t, t.split(/[.:(]/)[0].trim()])].filter((q) => q.length > 1);
    // The catalog's title may go on after a colon («Thing Explainer: Complicated Stuff in Simple Words»): its part
    // before the colon, when that is two words or more, is the file's title too.
    const same = (b) => {
      const head = String(b?.title || "").split(":")[0].trim();
      return fileFor([{ title: t, authors }], b) || (b && head !== b.title && /\s/.test(head) && fileFor([{ title: t, authors }], { title: head, author: b.author }));
    };
    return queries.flatMap((q) => store.search(q, { limit: 10, alias: false })).find((h) => same(store.bookPage(h.book.id))) || null;
  };
  const kind = /^(.{2,}?)(?:\.\s+|:\s+)(.+)$/.exec(title);
  const head = kind && authors && kindOnly(kind[2]) ? kind[1] : "";
  const hit = find(title) || (head ? find(head) : null);
  if (hit || !authors) return hit;
  // The catalog's title is longer («Thing Explainer: Complicated Stuff in Simple Words» for the file's «Thing
  // Explainer»): store.findWork by title and author. Not for «Дюна. Месія Дюни», which findWork would cut to «Дюна».
  if (/\.\s/.test(title) && !head) return null;
  const id = store.findWork({ title: head || title, author: authors.split(/\s*;\s*/).join(", ") });
  return id ? { book: { id } } : null;
}
const readerAddHref = (title, authors) => `/add?text=${encodeURIComponent(authors ? `${title} — ${authors.split(/[,;]/)[0].trim()}` : title)}`;
app.get("/reader-book", (req, res) => {
  const title = String(req.query.title || "").trim().slice(0, 300);
  const authors = String(req.query.author || "").trim().slice(0, 300);
  if (!title) return res.redirect("/");
  const hit = readerBookHit(title, authors);
  res.redirect(hit ? store.href(hit.book.id) : readerAddHref(title, authors));
});
// The same as data for the reader's «Про книжку» (Max, 2026-11-01: a short summary kept on the device, so it
// shows offline too): the book's page, year and the start of its description, whole sentences up to ~600 characters.
app.get("/api/reader-about", (req, res) => {
  const title = String(req.query.title || "").trim().slice(0, 300);
  const authors = String(req.query.author || "").trim().slice(0, 300);
  if (!title) return res.status(400).json({ error: "title" });
  res.setHeader("Cache-Control", "public, max-age=3600");
  const hit = readerBookHit(title, authors);
  if (!hit) return res.json({ found: false, add: `${SITE}${readerAddHref(title, authors)}` });
  const b = store.book(hit.book.id);
  let blurb = "";
  // A shop's sentence about its own app or link («Слухайте книгу в аудіоформаті у застосунку АБУК за цим посиланням») goes.
  const AD = /посиланн|застосунк|аудіоформат/i;
  const clean = (p) => p.split(/(?<=[.!?…])\s+/).filter((t) => !AD.test(t)).join(" ").trim();
  for (const p of String(b.blurb || "").split(/\n\n+/).map(clean).filter(Boolean)) {
    if (blurb && blurb.length + p.length > 600) break;
    blurb += (blurb ? "\n\n" : "") + p;
  }
  // A shop's text that opens with the author's life («Пантелеймон Куліш — визначний письменник…», Max 2026-11-17) is
  // about the author: the book's own overview says more about the book, when there is one.
  const surnames = String(b.author || "").split(/[,;]/).map((a) => a.trim().split(/\s+/).pop()).filter((w) => w && w.length > 2);
  if (surnames.some((w) => new RegExp(`^[^.!?…]{0,40}${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^.!?…]{0,20}\\s[—–-]\\s`, "u").test(blurb))) {
    const ov = advice.overviewOf(b.id)?.text;
    if (ov) blurb = String(ov).replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`>#]+/g, "").split(/\n\n+/)[0].trim();
  }
  if (blurb.length > 900) blurb = blurb.slice(0, 900).replace(/[^.!?…]*$/, "") || blurb.slice(0, 900) + "…";
  const abs = (u) => (!u ? "" : /^https?:/.test(u) ? u : `${SITE}${u}`);
  res.json({ found: true, title: b.title, author: b.author || "", year: b.published || null, pages: Number(b.pages) || null, blurb, cover: readerCover(b.cover), href: `${SITE}${store.href(hit.book.id)}` });
});

// «Додати книжку» in the reader (design v2, Max 2026-11-02): books of the catalog for what was typed, each with its
// page here, where the shops and e-book links are. A bought file is then added in the reader.
app.get("/api/reader-find", (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 100);
  res.setHeader("Cache-Control", "public, max-age=600");
  if (q.length < 2) return res.json({ books: [] });
  const abs = (u) => (!u ? "" : /^https?:/.test(u) ? u : `${SITE}${u}`);
  const books = store.search(q, { limit: 12 }).map((h) => {
    const b = store.book(h.book.id) || h.book;
    return { title: b.title, author: b.author || "", ...bookYearLine(b), cover: readerCover(b.cover), href: `${SITE}${store.href(h.book.id)}` };
  });
  res.json({ books });
});

// «Хочу прочитати» in the reader (Max 2026-11-24, in place of Scratchpad): the account's want shelf here, in the
// shelf's order, each book with where to get it. Ahead of the shops: the reader's own file of it («Відкрити»), the free
// shelf's file («Читати», the reader opens it), a free text online (openlinks.js, the free books' Wikisource /
// Gutenberg / Standard Ebooks pages, a «Слухай» recording); then the shops in stock as on the book page's «Де взяти»
// (one row a format, two shops, cheapest first) and BookFlow; the free texts abroad the book's links name (Gutenberg), and
// the same work in its other language (`other`: the original, the Ukrainian translation). Signed with the account's key.
// «Спільнота» on the reader's home (Max 2026-12-13, «книжки, які читають інші»): other readers' «Читаю» from the feed
// (social.all(): no «Покинуто», kids' shelf or Russian books), newest first, one a book, the books one has on one's own
// shelf in any status left out; a reader hidden from search (noindex) stays out, as on the homepage's «Читають зараз».
// `n` = how many readers have it on «Читаю». Two minutes' copy for all; the asker's own shelf filtered per request.
// One book a reader, the «Читаю» marked last, as the feed (Max 2026-12-13, bot №27: a new reader marked five at once
// and filled the row; «Читає він лише першу книгу»).
// Books readers wrote into their diary (Max 2026-12-14: «можна ті, що люди додали через щоденник теж»), for the
// homepage's «Читають зараз» and the reader's «Спільнота». The reader tells each change (POST /api/reader-diary), the
// site's /diary tells itself (diaryCall): meta `diary:recent` keeps the last 14 days, the book only (no minutes), 1,000
// entries at most. diaryRecent() = {id, day, at, reader} with the catalog's book: by the entry's link, else its title
// and author (diaryFill); a minute's copy.
const DIARY_DAYS = 14;
function diaryNote(acct, { put = [], del = "" } = {}) {
  const floor = new Date(Date.now() - DIARY_DAYS * 864e5).toISOString().slice(0, 10);
  const fresh = put
    .filter((e) => e && /^[a-z0-9]{6,40}$/.test(String(e.id || "")) && /^\d{4}-\d{2}-\d{2}$/.test(String(e.day || "")) && e.day >= floor && String(e.title || "").trim())
    .map((e) => ({ acct, id: String(e.id), day: e.day, at: Number(e.at) || Date.now(), title: String(e.title).slice(0, 300), author: String(e.author || "").slice(0, 200), href: /^(https?:\/\/|\/)\S{1,600}$/.test(String(e.href || "")) ? String(e.href) : "" }));
  if (!fresh.length && !del) return;
  const gone = new Set([...fresh.map((e) => `${acct} ${e.id}`), ...(del ? [`${acct} ${del}`] : [])]);
  const list = JSON.parse(store.db.get("diary:recent") || "[]").filter((e) => e.day >= floor && !gone.has(`${e.acct} ${e.id}`));
  store.db.set("diary:recent", JSON.stringify([...list, ...fresh].sort((x, y) => x.at - y.at).slice(-1000)));
  diaryRecentKept = null;
}
let diaryRecentKept = null;
function diaryRecent() {
  if (diaryRecentKept && Date.now() - diaryRecentKept.at < 60 * 1000) return diaryRecentKept.rows;
  const rows = [];
  for (const e of JSON.parse(store.db.get("diary:recent") || "[]")) {
    const reader = auth.reader(e.acct);
    if (!reader || reader.noindex || !reader.username) continue;
    const href = (e.href ? e : diaryFill(e)).href || "";
    const m = /\/book\/([^/?#]+)/.exec(href);
    const id = m && store.resolve(decodeURIComponent(m[1]));
    const book = id && store.book(id);
    if (!book || isRussian(book) || store.entry(e.acct, id)?.status === "abandoned") continue;
    rows.push({ id, day: e.day, at: new Date(e.at).toISOString(), reader });
  }
  diaryRecentKept = { at: Date.now(), rows };
  return rows;
}
app.post("/api/reader-diary", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  diaryNote(id, { put: Array.isArray(req.body.put) ? req.body.put.slice(0, 50) : [], del: typeof req.body.del === "string" ? req.body.del.slice(0, 60) : "" });
  res.json({ ok: true });
});
// Readers' reviews in the reader (Max 2027-01-01): «Спільнота» there and «Відгуки» on its book cards. The words are plain
// text (a note is markdown). Not a review: words on a wanted book, a note that says it has spoilers, Goodreads' own
// markup. `at` only for one written here: an import keeps the day the book was read.
const reviewText = (note) => {
  if (!note || /спойлер|spoiler|\[(b|a|bc):/i.test(note)) return "";
  const t = String(note).replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|`)/g, "").replace(/(^|[\s«(])[*_](\S[^*_\n]*)[*_](?=$|[\s.,!?:;»)])/gm, "$1$2").replace(/^\s*(>|#+)\s?/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > 1500 ? `${t.slice(0, 1500).replace(/\s+\S*$/, "")}…` : t;
};
const reviewOut = (reader, e, text) => ({ who: reader.name, whoHref: `${SITE}${reader.href}`, rating: e.rating ?? null, text, at: (e.updated || "").length > 10 ? e.updated : "" });
let reviewsKept = null;
function communityReviews() {
  if (reviewsKept && Date.now() - reviewsKept.at < 2 * 60 * 1000) return reviewsKept.rows;
  const when = (e) => e.updated || e.added || "";
  const rows = social.all().filter(({ reader, entry: e }) => e.note && e.status !== "want" && !reader.noindex).sort((a, b) => (when(a.entry) < when(b.entry) ? 1 : when(a.entry) > when(b.entry) ? -1 : 0));
  reviewsKept = { at: Date.now(), rows };
  return rows;
}
// «Спільнота»: others' reviews, the newest first, 40 of everyone's and 40 of those one follows (`f`); `home` = which of
// them the home shows, one a reader, a few words long at least and in Ukrainian (as the site's «Свіжі відгуки»).
app.post("/api/reader-community", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  const mine = new Set(auth.following(id));
  const reviews = [];
  const n = { all: 0, f: 0 };
  for (const { reader, id: bid, entry } of communityReviews()) {
    if (n.all >= 40 && (!mine.size || n.f >= 40)) break;
    if (reader.id === id) continue;
    const f = mine.has(reader.id);
    if (n.all >= 40 && !(f && n.f < 40)) continue;
    const text = reviewText(entry.note);
    const book = text && store.book(bid);
    if (!book) continue;
    const all = n.all < 40;
    if (all) n.all++;
    if (f) n.f++;
    reviews.push({ title: book.title, author: book.author || "", cover: readerCover(book.cover), href: `${SITE}${store.href(bid)}`, ...reviewOut(reader, entry, text), ...(f ? { f: 1 } : {}), ...(all ? {} : { old: 1 }) });
  }
  const had = new Set();
  const home = reviews.map((r, i) => i).filter((i) => ((r) => !r.old && r.text.length >= 40 && /[іїєґ]/i.test(r.text) && !had.has(r.whoHref) && had.add(r.whoHref))(reviews[i])).slice(0, 4);
  res.json({ reviews, home, follows: mine.size });
});
// The line under a book's title in the reader's cards: the year is the work's first publication, as on the site's book
// page, a translation's too (Max 2027-01-02, in place of the Ukrainian edition's year of 2026-12-16: «Звідки 2025?!»).
// The shops' items know a translator for ~5% of books (КСД writes «Прізвище Ім'я»: turned round).
function bookYearLine(book) {
  const latin = (t) => /[a-z]/i.test(t || "") && !/[а-яіїєґ]/i.test(t || "");
  const uk = /[а-яіїєґ]/i.test(book.title || "") || book.language === "українська";
  const id = store.canonical(book.id);
  const raw = [store.shelfItems?.get(id), ...(store.editions?.get(id) || [])].filter((r) => r?.item);
  // «672 стор.» on the reader's card (bot №27, 2026-12-27): a shop's edition of this very book first, a translation's
  // own `pages` may be its original's; audio left out.
  const pagesOf = (r) => ((n) => (Number.isInteger(n) && n > 0 && n < 10000 ? n : 0))(Number(r.item.pages));
  const shopPages = raw.filter((r) => !/аудіо/i.test(r.item.format || "")).map(pagesOf).find(Boolean) || null;
  const named = raw.find((r) => String(r.item.translator || "").trim());
  const translation = uk && (!!named || latin(book.altTitle) || !!book.origTitle || (book.twins || []).some((t) => latin(store.book(t.id)?.title)));
  if (!translation) return { year: book.published || null, pages: Number(book.pages) || shopPages };
  const turn = (n) => (/^[А-ЯІЇЄҐ][^\s,]+ [А-ЯІЇЄҐ][^\s,]+$/.test(n) ? n.split(" ").reverse().join(" ") : n);
  const tr = named ? String(named.item.translator).trim().split(/\s*,\s*/).map((n) => ((named.shelf?.id || named.shelf) === "ksd" ? turn(n) : n)).join(", ") : "";
  return { year: book.published || null, pages: shopPages || Number(book.pages) || null, ...(tr ? { translator: tr } : {}) };
}

// How many books are on the reader's shelf here: the reader's empty start screen names them (2026-12-27: a reader
// signed in there, saw it empty and took the shelf for lost).
app.post("/api/reader-shelf", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  res.json({ n: store.library(id).length });
});
app.post("/api/reader-want", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  const abs = (u) => (!u ? "" : /^https?:/.test(u) ? u : `${SITE}${u}`);
  const fb = freeBooks.state();
  const freeSrc = new Map((fb?.items || []).filter((x) => x.died <= fb.last && !x.check).map((x) => [x.id, x.sources || []]));
  const price = (e) => (e.price === "безкоштовно" ? 0 : Number(String(e.price || "").replace(/[^\d]/g, "")) || Infinity);
  const kindOf = (e) => (e.format === "e-book" || e.format === "аудіо" ? e.format : "папір");
  // No Amazon, Kobo or Google in the reader since 2026-12-27 (Max: «тільки з читалки прибираємо», before the App
  // Store); the site's book page keeps them.
  const FAR = /^https?:\/\/([\w-]+\.)*(amazon\.[a-z.]+|kobo\.com|(books|play)\.google\.[a-z.]+)\//i;
  // A book's shop rows, once a request (shopsOf and stockOf both read them).
  const edsKept = new Map();
  const edsOf = (book) => {
    if (!edsKept.has(book.id)) edsKept.set(book.id, ((b) => b.shops || b.editions || [])(withShops(book)).filter((e) => e.shelf?.id !== "chytai-free" && e.status !== "немає" && !e.adapted && e.links?.[0]?.url && !FAR.test(e.links[0].url)));
    return edsKept.get(book.id);
  };
  // «Мої книгарні» (Max 2026-11-26, variant A of canvas Ubw9pea9pkEN36tsnPXwRi): every shop that has the book in stock
  // now, by its name: [price, url, format, codes, label], paper before an e-book or audio, then the cheapest (the
  // site's «Формати» don't count in the reader, Max 2026-12-27). `codes` (paper, epub, pdf, kindle, audio, app)
  // and `label` («EPUB, PDF», «лише Kindle», «у застосунку») say what the row is. The reader keeps which
  // shops one picked (settings `shops`) and picks from these itself; `shops` in the answer = each name's kind and formats.
  const shopKinds = {};
  const stockOf = (book) => {
    const out = {};
    for (const e of edsOf(book)) {
      if (e.status !== "є") continue;
      const name = e.shelf.name;
      const k = shopKinds[name] || (shopKinds[name] = { kind: e.shelf.kind === "publisher" ? "publisher" : "shop", formats: [] });
      if (!k.formats.includes(kindOf(e))) k.formats.push(kindOf(e));
      const was = out[name];
      const paper = kindOf(e) === "папір";
      if (!was || (paper && was[2] !== "папір") || (paper === (was[2] === "папір") && price(e) < (was[0] || Infinity))) out[name] = [Number.isFinite(price(e)) ? price(e) : 0, e.links[0].url, kindOf(e), places.codes(e), places.label(e)];
    }
    return out;
  };
  // Per format the 2 cheapest shops (in stock first), as the book page's «Де взяти».
  const shopsOf = (book) => {
    const eds = edsOf(book);
    const get = [];
    for (const kind of ["e-book", "папір", "аудіо"]) {
      const shops = [];
      // The publisher's own shop first when it has the book (Max 2026-11-26, «Завжди першим»), as on the book page.
      for (const e of eds.filter((x) => kindOf(x) === kind).sort((a, b) => (a.own && a.status === "є" ? 0 : 1) - (b.own && b.status === "є" ? 0 : 1) || (a.status === "є" ? 0 : 1) - (b.status === "є" ? 0 : 1) || price(a) - price(b))) {
        if (shops.length >= 2 || shops.some((s) => s.shop === e.shelf.name)) continue;
        shops.push({ shop: e.shelf.name, price: e.price || "", url: e.links[0].url, fmt: places.label(e), codes: places.codes(e), note: [e.subscription ? "є в підписці" : "", pages.avail(e)].filter(Boolean).join(", ") });
      }
      if (shops.length) get.push({ kind, shops });
    }
    return get;
  };
  // The free texts the book's own links name.
  const ABROAD = /^(project gutenberg|standard ebooks)$/i;
  const abroadOf = (book, skip) => {
    const out = [];
    for (const l of book.links || []) if (ABROAD.test(l.label || "") && l.url && !skip.has(l.url) && !out.some((x) => x.label === l.label)) skip.add(l.url), out.push({ label: l.label, url: l.url });
    return out;
  };
  const isUk = (b) => /[а-яіїєґ]/i.test(b.title || "") || b.language === "українська";
  // "uk", "en" (said so, or a plain Latin title with no language known), else "" (another language).
  const langOf = (b) => (isUk(b) ? "uk" : b.language === "англійська" || (!b.language && /^[\x20-\x7E’‘“”–—]+$/.test(b.title || "")) ? "en" : "");
  const rentOf = (book) => ((bf) => (bf ? { url: bf.url, free: bf.free, price: bf.once || null } : null))(bookflow.linkFor(book));
  // `hrefs` (the reader's «Згадані книжки», Max 2026-11-26): those books of the catalog by their pages here, each with
  // the reader's shelf status, in place of the want shelf.
  const hrefs = Array.isArray(req.body?.hrefs) ? req.body.hrefs.slice(0, 40).map(String) : null;
  const byHref = (h) => {
    const m = /\/book\/([^/?#]+)/.exec(h);
    const bid = m && store.resolve(decodeURIComponent(m[1]));
    return bid && store.bookPage(bid) ? { id: store.canonical(bid), status: store.entry(id, store.canonical(bid))?.status || "" } : null;
  };
  // A card's «Відгуки»: others' words about the book, the newest first, and the mean rating.
  const reviewsOf = (bid) => {
    const list = newestNotes(readersOf(bid).filter((r) => r.entry.note && r.entry.status !== "want" && !r.entry.kids && r.note?.author !== id)).map((r) => [r, reviewText(publicNote(r.entry.note))]).filter(([r, text]) => r.entry.note && text);
    const s = social.stats(bid);
    return { reviews: list.slice(0, 20).map(([r, text]) => reviewOut(r, r.entry, text)), ...(s.rated ? { rated: { avg: s.avg, n: s.rated } } : {}) };
  };
  // A card's «Читають разом» (Max 2027-01-01, social.together): what this book's readers have read too, without what
  // the reader has read or given up; few shared readers = none.
  const nearOf = (bid) => {
    const list = togetherFor({ user: auth.reader(id) }, bid, 6);
    return list.length ? { near: list.map((b) => ({ title: b.title, author: b.author || "", cover: readerCover(b.cover), href: `${SITE}${store.href(b.id)}`, ...bookYearLine(b) })) } : {};
  };
  const rows = hrefs ? hrefs.map(byHref).filter(Boolean) : store.library(id).filter((r) => r.status === "want" && !r.kids).slice(0, 300);
  // «Бібліотеки» (Max 2026-11-25): the branches the reader picked in the reader ({lib, branch}, 5 at most); each book
  // says which of them hold it, from the cache only (libraries.picked), and the books not asked yet are asked in the
  // background within the library's budget (libraries.fill), so the page that asks again a little later sees more.
  // The choice is the site's now (places.js, Max 2026-11-28: one for the site and the reader): the reader sends its own
  // copy (`shops`, `libs`) with the time it was changed there (`placesAt`); the newer wins and comes back as `places`.
  // The mentions' card (`hrefs`) sends none and takes the site's.
  const mineNow = Array.isArray(req.body?.shops) || Array.isArray(req.body?.libs) ? places.sync(store.db, id, { shops: req.body.shops, libs: req.body.libs, formats: req.body.formats, at: req.body.placesAt }) : places.get(store.db, id);
  const placesOut = mineNow || { shops: [], libs: [], formats: [], at: 0 };
  const picks = hrefs ? [] : placesOut.libs;
  const libBook = new Map(picks.length ? rows.map((r) => [r.id, store.book(store.resolve(r.id) || r.id)]).filter(([, b]) => b) : []);
  const books = rows.map((r) => {
    const book = store.bookPage(r.id) || r.book;
    const mine = readerFileFor(id, book);
    const free = !mine && freeFileFor(book);
    const audio = sluhay.linkFor(book);
    const online = [openLinks.linkFor(store, book), ...(free ? [] : (freeSrc.get(store.canonical(r.id)) || []).map((s) => ({ label: s.site, url: s.url }))), ...(audio ? [{ label: "Слухай, аудіо", url: audio.url }] : [])].filter(Boolean);
    const seen = new Set(online.map((l) => l.url));
    // The same work in another language (store.translationsOf, no Russian): a Ukrainian book's original, an English
    // book's Ukrainian translation, each with where to get it; Max sometimes reads the original on purpose.
    const other = [];
    for (const t of (book.twins || []).slice(0, 3)) {
      const tb = store.bookPage(t.id);
      if (!tb || isRussian(tb)) continue;
      const v = { lang: langOf(tb), title: tb.title, href: `${SITE}${store.href(tb.id)}`, get: shopsOf(tb), stock: stockOf(tb), rent: rentOf(tb), abroad: abroadOf(tb, seen) };
      if (v.get.length || v.rent || v.abroad.length) other.push(v);
    }
    // `libNone`: one's own branches whose library answered and has no copy there (Max 2026-11-30: the card says so).
    const libAll = libBook.has(r.id) ? libraries.pickedAll(store.db, libBook.get(r.id), picks) : [];
    const lib = libAll.filter((l) => l.state !== "none");
    const libNone = libAll.filter((l) => l.state === "none").map((l) => l.branch);
    return { id: store.canonical(r.id), title: book.title, author: book.author || "", ...bookYearLine(book), cover: readerCover(book.cover), href: `${SITE}${store.href(r.id)}`, added: r.added || "", lang: langOf(book), mine: mine?.name || "", free: free ? free.name : "", online, get: shopsOf(book), stock: stockOf(book), rent: rentOf(book), abroad: abroadOf(book, seen), search: pages.shopSearch(book), other, ...(lib.length ? { lib } : {}), ...(libNone.length ? { libNone } : {}), ...(hrefs ? { status: r.status, ...reviewsOf(r.id), ...(hrefs.length === 1 ? nearOf(r.id) : {}) } : {}), ...(r.memo ? { memo: r.memo } : {}) };
  });
  if (!picks.length) return res.json({ books, shops: shopKinds, places: placesOut });
  const list = [...libBook.values()];
  libraries.fill(store.db, list, picks, { log: console.log });
  res.json({ books, shops: shopKinds, places: placesOut, libs: { unchecked: libraries.unchecked(store.db, list, picks) } });
});

// The reader's own shops and branches changed in the reader (want.js's dialog): kept here when newer than ours
// (places.js), the site's «Де взяти» follows at once. Signed with the account's key.
app.post("/api/reader-places", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  res.json({ places: places.sync(store.db, id, { shops: req.body.shops, libs: req.body.libs, formats: req.body.formats, at: Number(req.body.at) || Date.now() }) });
});

// «Хочу прочитати» on a mentioned book's card in the reader (Max 2026-11-26, «Згадані книжки»): the book by its page
// here onto the account's want shelf; a book already on the shelf keeps its status. Signed with the account's key.
app.post("/api/reader-wantit", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  const m = /\/book\/([^/?#]+)/.exec(String(req.body?.href || ""));
  const bid = m && store.resolve(decodeURIComponent(m[1]));
  if (!bid || !store.book(bid)) return res.status(400).json({ error: "Немає такої книжки." });
  const bookId = store.canonical(bid);
  const e = store.entry(id, bookId);
  // `off`: out of «Хочу прочитати» (the reader's list, Max 2026-11-26, bot №63); only a book that is only wanted.
  if (req.body?.off) {
    if (e?.status === "want") store.removeEntry(id, bookId);
    return res.json({ ok: true, status: e?.status === "want" ? "" : e?.status || "" });
  }
  if (e?.status) {
    store.bumpWant(id, bookId);
    return res.json({ ok: true, status: e.status });
  }
  store.setEntry(id, bookId, { status: "want" });
  res.json({ ok: true, status: "want" });
});

// «Хочу прочитати» for a book the catalog lacks (the reader's «Згадані книжки» card, Max 2026-11-26, bot №66): its
// Ukrainian edition on book.ua, else in Google Books / Open Library (as the calendar's books), never Russian or an
// audiobook; made as a book (source `mention`) and put on the shelf; Max hears of each new one. 10 new books a
// reader a day. Not found: 404. `english` (Max 2026-12-02, bot report id 116, variant Б): no Ukrainian edition, so
// the reader asks again with the English edition's title and author (Haiku names them there); Google Books / Open
// Library only. The answer's `book` = the catalog's book, which the reader keeps as that mention's match.
const wantNewDay = new Map(); // reader -> { day, n }
app.post("/api/reader-wantnew", async (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  const title = String(req.body?.title || "").trim().slice(0, 200);
  const author = String(req.body?.author || "").trim().slice(0, 200);
  const english = !!req.body?.english;
  // The work's first year (the reader's `mentions.origin`): an English edition's own year is a reprint's (2016 for
  // «Life on the Mississippi», Max 2026-12-16).
  const year = Number(req.body?.year);
  const first = Number.isInteger(year) && year > -3000 && year <= new Date().getFullYear() ? year : 0;
  if (title.length < 2) return res.status(400).json({ error: "Немає назви." });
  const put = (bookId) => {
    bookId = store.canonical(bookId);
    const e = store.entry(id, bookId);
    if (!e?.status) store.setEntry(id, bookId, { status: "want" });
    else store.bumpWant(id, bookId);
    const b = store.book(bookId) || {};
    const href = `${SITE}${store.href(bookId)}`;
    res.json({ ok: true, status: e?.status || "want", href, book: { href, title: b.title || title, author: b.author || author, year: b.published || null, cover: readerCover(b.cover) } });
  };
  const had = store.findWork({ title, author });
  if (had) return put(had);
  const day = new Date().toISOString().slice(0, 10);
  const used = wantNewDay.get(id)?.day === day ? wantNewDay.get(id) : { day, n: 0 };
  if (used.n >= 10) return res.status(429).json({ error: "На сьогодні досить нових книжок." });
  const got = await bookFromOutside(title, author, { english, year: first });
  if (!got) return res.status(404).json({ error: english ? "Не знайшли цю книжку англійською." : "Не знайшли цю книжку українською." });
  if (got.had) return put(got.had);
  const made = store.addBook({ ...got.book, source: "mention" });
  wantNewDay.set(id, { day, n: used.n + 1 });
  if (wantNewDay.size > 2000) wantNewDay.delete(wantNewDay.keys().next().value);
  details({ ids: [made.id] });
  const r = auth.reader(id);
  if (id !== OWNER_ID) notifyOwner(`Нова книжка з Читалки: ${got.book.title}`, [`${r?.name || id}${r?.username ? ` (${SITE}/@${r.username})` : ""} хоче прочитати книжку, якої не було в каталозі (згадана в Читалці); тепер вона є:`, "", `${got.book.title}${got.book.author ? ` — ${got.book.author}` : ""}  ${SITE}${store.href(made.id)}  (${got.from})`].join("\n"));
  put(made.id);
});

// A book the catalog lacks, looked up outside: its Ukrainian edition on book.ua, else Google Books / Open Library
// (readerbooks `confirm`), never Russian or an audiobook. { book, from } to add, { had } when the found edition is in
// the catalog after all, null when not found. `english`: a Latin title is looked up as an English book (Google Books /
// Open Library only), as readers' English uploads are; the book keeps the asked title (a print-on-demand edition's is
// «Life on the Mississippi (1883), by Mark Twain (Memoir by Mark Twain )», Max 2026-12-16) and `year` when given.
async function bookFromOutside(title, author, { english = false, year = 0 } = {}) {
  if (english && !/[а-яіїєґ]/i.test(title)) {
    if (!author) return null;
    const { confirm } = require("./readerbooks");
    const g = await confirm({ title, author, language: "англійська" }, (q) => readerBooks.search(q)).catch(() => null);
    if (!g || /[а-яіїєґыэъё]/i.test(g.title)) return null;
    const gl = /^https:\/\/(books\.google\.[a-z.]+|play\.google\.com)\//.test(g.google || "") ? [{ label: "Google Books", url: g.google }] : [];
    const cover = /^https:\/\/(covers\.openlibrary\.org|books\.google\.[a-z.]+|books\.googleusercontent\.com)\//.test(g.cover || "") ? g.cover : "";
    const published = year || Number(g.published) || 0;
    const book = { title: title.split(": ")[0].trim(), author: author || g.author, cover, links: gl, language: "англійська", ...(g.isbns?.length ? { isbns: g.isbns.slice(0, 20) } : {}), ...(published ? { published } : {}) };
    const again = store.findWork({ title: book.title, author: book.author, isbns: book.isbns || [] });
    return again ? { had: again } : { book, from: g.from || "Google Books" };
  }
  const head = (t) => norm(String(t || "").split(/[:(]|\.\s|\s[-–—]\s/)[0]);
  let book = null;
  let from = "";
  const hits = await catalogs.bookuaSearch(title.split(/[:(]|\.\s/)[0], { timeout: 6000 }).catch(() => []);
  const hit = hits.find((h) => head(h.title) === head(title) && (!author || sameAuthor(author, h.author)) && /українськ/i.test(h.language || "") && h.format !== "Аудіо");
  if (hit) (book = { title: hit.title.replace(/^«([^»]+)»/, "$1"), author: hit.author || author, cover: /^https:\/\/i\.book\.ua\//.test(hit.cover || "") ? hit.cover : "", links: [{ label: "book.ua", url: hit.url }], language: "українська", ...(hit.isbn ? { isbns: [hit.isbn] } : {}), ...(hit.year ? { published: hit.year } : {}) }), (from = "book.ua");
  if (!book && author) {
    const { confirm } = require("./readerbooks");
    const g = await confirm({ title, author, language: "українська" }, (q) => readerBooks.search(q)).catch(() => null);
    if (g && /[а-яіїєґ]/i.test(g.title)) {
      const gl = /^https:\/\/(books\.google\.[a-z.]+|play\.google\.com)\//.test(g.google || "") ? [{ label: "Google Books", url: g.google }] : [];
      const cover = /^https:\/\/(covers\.openlibrary\.org|books\.google\.[a-z.]+|books\.googleusercontent\.com)\//.test(g.cover || "") ? g.cover : "";
      (book = { title: title.split(": ")[0], author: author || g.author, cover, links: gl, language: "українська", ...(g.isbns?.length ? { isbns: g.isbns.slice(0, 20) } : {}), ...(Number(g.published) ? { published: Number(g.published) } : {}) }), (from = g.from || "Google Books");
    }
  }
  if (!book || isRussian(book)) return null;
  const again = store.findWork({ title: book.title, author: book.author, isbns: book.isbns || [] });
  return again ? { had: again } : { book, from };
}

// Books on a reader's «Полиці» that the catalog lacked when the photo or list was read (Max 2026-11-28: «ставити в
// чергу додавання в каталог»). The reader sends a few at a time (server/index.js `shelfFill`): each is looked for in
// the catalog again, then outside (bookFromOutside, English editions too); a found one becomes a book (source `shelf`,
// no AI: the new-books queue checks it as any reader's book) and comes back with its page and cover; `none` = not
// found (the reader asks again in a month). 60 new books a reader a day, 200 for all (meta `shelfbooks:<day>`);
// over that 429. Max hears of a batch's new books from other readers (one letter + Telegram).
app.post("/api/reader-shelfbooks", async (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  const list = (Array.isArray(req.body?.books) ? req.body.books : []).slice(0, 5).map((b) => ({ t: String(b?.t || "").trim().slice(0, 200), a: String(b?.a || "").trim().slice(0, 150) })).filter((b) => b.t.length > 1);
  const day = new Date().toISOString().slice(0, 10);
  const count = JSON.parse(store.db.get(`shelfbooks:${day}`) || "{}");
  const mine = () => count[id] || 0;
  const all = () => Object.values(count).reduce((x, y) => x + y, 0);
  const found = (bookId) => {
    const b = store.book(bookId) || {};
    return { href: `${SITE}${store.href(bookId)}`, title: b.title || "", author: b.author || "", cover: readerCover(b.cover) };
  };
  const out = [];
  const made = [];
  for (const b of list) {
    // The catalog by its title, else by the search with every word whole and the same author («Сапієнс» = «Sapiens.
    // Людина розумна»: the reader's own match wants the read words in the title).
    const had = store.findWork({ title: b.t, author: b.a }) || (b.a ? store.search(`${b.t} ${b.a}`, { limit: 5 }).find((h) => h.whole && sameAuthor(b.a, h.book.author || ""))?.book.id : null);
    if (had) {
      out.push(found(store.canonical(had)));
      continue;
    }
    if (mine() >= 60 || all() >= 200) {
      out.push({ wait: true });
      continue;
    }
    const got = await bookFromOutside(b.t, b.a, { english: true }).catch(() => null);
    if (!got) {
      out.push({ none: true });
      continue;
    }
    if (got.had) {
      out.push(found(store.canonical(got.had)));
      continue;
    }
    const m = store.addBook({ ...got.book, source: "shelf" });
    count[id] = mine() + 1;
    made.push({ id: m.id, ...got });
    out.push(found(m.id));
  }
  if (made.length) {
    store.db.set(`shelfbooks:${day}`, JSON.stringify(count));
    store.db.prepare("DELETE FROM meta WHERE key LIKE 'shelfbooks:%' AND key < ?").run(`shelfbooks:${new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)}`);
    const r = auth.reader(id);
    if (id !== OWNER_ID) notifyOwner(`Нові книжки з полиць у Читалці: ${made.length}`, [`${r?.name || id}${r?.username ? ` (${SITE}/@${r.username})` : ""} має на полиці книжки, яких не було в каталозі; тепер вони є:`, "", ...made.map((x) => `${x.book.title}${x.book.author ? ` — ${x.book.author}` : ""}  ${SITE}${store.href(x.id)}  (${x.from})`)].join("\n"));
  }
  res.status(out.some((x) => x.wait) && !out.some((x) => !x.wait) ? 429 : 200).json({ books: out });
});

// The account's whole shelf here, short, for the reader's «Нотатки» (Max 2026-11-25: a topic's books and the books it
// suggests take what the reader has read or wants here, not only the reader's files): read, reading and want first,
// the newest first, 1,000 at most; not the kids' shelf.
app.post("/api/reader-shelf", (req, res) => {
  const id = String(req.body?.id || "");
  if (!readerKeyOk(id, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  const abs = (u) => (!u ? "" : /^https?:/.test(u) ? u : `${SITE}${u}`);
  const rank = { reading: 0, read: 1, want: 2, abandoned: 3 };
  const rows = store.library(id).filter((r) => !r.kids);
  rows.sort((a, b) => (rank[a.status] ?? 4) - (rank[b.status] ?? 4));
  res.json({
    books: rows.slice(0, 1000).map((r) => ({ t: r.book.title || "", a: r.book.author || "", s: r.status || "", href: `${SITE}${store.href(r.id)}`, cover: readerCover(r.book.cover), year: r.book.published || null })),
  });
});

// The library branches a reader may pick in the reader's «Хочу прочитати» (libraries.branchList: every branch that
// held a book someone asked about), by library: { libs: [{ id, city, name, branches: [{ name, count }] }] }.
app.get("/api/reader-libraries", (req, res) => {
  res.set("Cache-Control", "public, max-age=3600").json({ libs: libraries.branchList(store.db) });
});

// «Знайти обкладинку» in the reader's book menu (Max 2026-11-22, variant A): covers for a title and author from our
// catalog (the work and its editions), book.ua, Open Library and Google Books, the same author only, 12 at most. Each
// as our own small copy (/t/, signed, so the reader fetches only those): `thumb` to show, `full` (480 px) to keep. A
// day's cache by the words asked.
const coverFinds = new Map();
async function readerCovers(title, author) {
  const key = `${norm(title)}|${norm(author)}`;
  const hit = coverFinds.get(key);
  if (hit && Date.now() - hit.at < 864e5) return hit.list;
  const out = [];
  const seen = new Set();
  const put = (src, from, t = "", a = "") => {
    if (!src || out.length >= 12 || !/^https?:\/\/|^\/covers\//.test(src)) return;
    if (a && author && !sameAuthor(a, author)) return;
    if (t && !norm(t).includes(norm(title).split(" ").slice(0, 3).join(" ")) && !norm(title).includes(norm(t).split(" ").slice(0, 3).join(" "))) return;
    const k = src.replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "");
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ thumb: `${SITE}${thumbs.url(src, 120)}`, full: `${SITE}${thumbs.url(src, 240)}`, from });
  };
  for (const h of store.search(`${title} ${author}`.trim(), { limit: 6 })) {
    const b = store.book(h.book.id);
    if (!b || (author && !sameAuthor(b.author || "", author))) continue;
    put(b.cover, "Chytai", b.title, b.author);
    for (const e of b.editions || []) put(e.cover, "Chytai", e.title || b.title, e.author || b.author);
  }
  const outside = [
    catalogs.bookuaSearch(`${title} ${author}`.trim(), { limit: 10, timeout: 6000 }).then((list) => list.map((p) => [p.cover, "book.ua", p.title, p.author])),
    fetch(`https://openlibrary.org/search.json?${new URLSearchParams({ title, ...(author ? { author } : {}), fields: "title,author_name,cover_i", limit: "10" })}`, { signal: AbortSignal.timeout(6000) })
      .then((r) => (r.ok ? r.json() : { docs: [] }))
      .then((j) => (j.docs || []).filter((d) => d.cover_i).map((d) => [`https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`, "Open Library", d.title, (d.author_name || []).join(", ")])),
    fetch(`https://www.googleapis.com/books/v1/volumes?${new URLSearchParams({ q: `intitle:${title}${author ? ` inauthor:${author}` : ""}`, maxResults: "10", ...(process.env.GOOGLE_BOOKS_KEY ? { key: process.env.GOOGLE_BOOKS_KEY } : {}) })}`, { signal: AbortSignal.timeout(6000) })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((j) => (j.items || []).map((i) => i.volumeInfo || {}).filter((v) => v.imageLinks?.thumbnail).map((v) => [v.imageLinks.thumbnail.replace(/^http:/, "https:").replace(/&edge=curl/, "").replace(/zoom=1/, "zoom=2"), "Google Books", v.title, (v.authors || []).join(", ")])),
  ];
  for (const r of await Promise.allSettled(outside)) if (r.status === "fulfilled") for (const [src, from, t, a] of r.value) put(src, from, t, a);
  if (coverFinds.size > 500) coverFinds.delete(coverFinds.keys().next().value);
  coverFinds.set(key, { at: Date.now(), list: out });
  return out;
}
app.get("/api/reader-covers", async (req, res) => {
  const title = String(req.query.title || "").trim().slice(0, 200);
  const author = String(req.query.author || "").trim().slice(0, 200);
  if (title.length < 2) return res.json({ covers: [] });
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.json({ covers: await readerCovers(title, author).catch(() => []) });
});

// A letter to the owner from the reader (its daily Claude budget ran out, 2026-11-04), signed with the owner's reader key.
app.post("/api/reader-alert", (req, res) => {
  if (!readerKeyOk(OWNER_ID, String(req.body?.key || ""))) return res.status(403).json({ error: "key" });
  // An error a reader ran into in the reader app: kept with the site's (errors.js), not mailed.
  if (req.body?.error) return errors.record("reader", { message: String(req.body.error).slice(0, 500), frames: String(req.body.stack || "").slice(0, 1500) }, String(req.body.url || "").slice(0, 220)), res.json({ ok: true });
  notifyOwner(String(req.body?.subject || "Chytai: Читалка").slice(0, 150), String(req.body?.text || "").slice(0, 3000));
  res.json({ ok: true });
});
// The reader asks once a day which of its accounts are gone (deleted here), to delete their books too.
app.post("/api/readers-gone", (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(String).slice(0, 10000);
  res.json({ gone: ids.filter((id) => !auth.reader(id)) });
});

app.get("/privacy", (req, res) => res.send(pages.privacyPage({ user: req.user })));
// 21–28.12.2026 the page was /rules and /privacy a 301 there, which browsers keep for good: a plain /privacy here would
// send them round in a circle, so the way back has a slash (another address to the browser, the same page to us).
app.get("/rules", (req, res) => res.redirect(302, "/privacy/"));
const helpPage = (req, write = {}) => require("./help").helpPage({ user: req.user, layout: pages.layout, write: { stamp: auth.formStamp(), ...write } });
app.get("/help", (req, res) => res.send(helpPage(req, { sent: req.query.sent === "1" })));
// «Написати нам» at the page's end (Max 2026-12-27, in place of the mail link): a plain form, no script. The words go
// into the morning review's queue (bugbox.js) and to Max; the address to answer only into his letter, as its Reply-To.
app.post("/help", (req, res) => {
  const b = req.body || {};
  const form = { text: String(b.text || "").trim().slice(0, 4000), email: String(b.email || "").trim().slice(0, 120) };
  const again = (status, error) => res.status(status).send(helpPage(req, { form, error }));
  const robot = loginRobot(req);
  if (robot) {
    admin.event(req, req.user?.id || "", "help", `robot:${robot}`);
    return robot === "old" ? again(400, "Сторінка була відкрита задовго. Надішліть ще раз.") : res.redirect(303, "/help?sent=1#write");
  }
  if (form.text.length < 3) return again(400, "Напишіть кілька слів.");
  let email = req.user ? auth.reader(req.user.id)?.email || "" : "";
  if (!req.user && form.email) {
    const c = auth.checkEmail(form.email);
    if (c.error) return again(400, c.error);
    email = c.email;
  }
  if (!req.owner && (auth.tooMany(`help-ip:${req.ip}`, 5, 86400000) || auth.tooMany("help-all", 30, 86400000))) return again(429, "На сьогодні досить, дякуємо! Спробуйте завтра.");
  const by = req.user ? `@${req.user.username}` : "гість";
  const { num } = bugs.fromSite(form.text, by);
  admin.event(req, req.user?.id || "", "help", "sent");
  const subject = `Написали нам: ${by}`;
  const body = `${req.user ? `${req.user.name} (${SITE}/@${req.user.username})` : "Гість"} на /help:\n\n${form.text}\n\n`;
  telegram.send(`${subject}\n\n${body}№${num} у черзі ранкового розбору. ${email ? "Відповісти можна з листа на пошті." : "Пошти не залишили."}`);
  const to = process.env.WEB_NOTIFY_EMAIL || auth.reader(OWNER_ID)?.email;
  if (to) auth.send(to, subject, `${body}${email ? `Відповідь на цей лист піде на ${email}.` : "Пошти не залишили."}`, { kind: "owner", replyTo: email }).catch((e) => console.error(`[notify] help: ${e.message}`));
  res.redirect(303, "/help?sent=1#write");
});
app.get("/updates", (req, res) => res.send(pages.updatesPage({ user: req.user })));
// «Книжковий ринок України» (Max 2026-11-16): open numbers in web/market.js, the top books as our pages.
app.get("/market", (req, res) => {
  const market = require("./market");
  const top = market.topBooks(store).map((t) => ({ ...t, book: t.book && bookFor(req, workFor(req, t.book), false) }));
  res.send(pages.marketPage({ og: ogUrl("market", { years: market.YEARS.map((y) => [y.y, y.titles]) }), user: req.user, m: market, top }));
});
// «Українські книжкові проєкти» (Max 2026-12-16): a hand count in web/projects.json, the screenshots in public/projects-img/.
app.get("/map", (req, res) => {
  const p = require("./projects");
  const s = p.stats();
  const add = { stamp: auth.formStamp(), sent: req.query.added === "1", err: req.query.err === "many" ? "На сьогодні досить, дякуємо! Спробуйте завтра." : req.query.err === "old" ? "Сторінка була відкрита задовго. Надішліть ще раз." : "", shown: mapAdd.shown(), waiting: req.owner ? mapAdd.waiting() : [] };
  const sel = { cat: String(req.query.cat || ""), year: String(req.query.year || "") };
  res.send(pages.projectsPage({ og: ogUrl("projects", { total: s.total, fresh: s.fresh, months: s.months.map((m) => m.names.length) }), user: req.user, p, add, sel }));
});
// «Додати проєкт» (mapadd.js, Max 2026-12-16): a plain form, no script; it waits for Max's «Показати».
const { MapAdd, KINDS: MAP_KINDS, DAY_ALL: MAP_DAY } = require("./mapadd");
const mapAdd = new MapAdd(store.db);
const mapButtons = (id) => [[{ text: "Показати на /map", data: `mapshow:${id}` }, { text: "Не показувати", data: `mapno:${id}` }]];
const mapDecide = (id, state) => {
  const row = mapAdd.decide(id, state);
  if (!row) return "Такого вже немає.";
  return state === "shown" ? `Показано: ${row.name}` : `Не показуємо: ${row.name}`;
};
telegram.onAction("mapshow", (id) => mapDecide(id, "shown"));
telegram.onAction("mapno", (id) => mapDecide(id, "no"));
app.post("/map/add", (req, res) => {
  const b = req.body || {};
  const back = (q) => res.redirect(303, `/map?${q}#add`);
  const robot = loginRobot(req);
  if (robot) {
    admin.event(req, req.user?.id || "", "mapadd", `robot:${robot}`);
    return robot === "old" ? back("err=old") : back("added=1");
  }
  const { row, error } = mapAdd.check(b);
  if (error) return res.status(400).send(pages.projectsPage({ user: req.user, p: require("./projects"), add: { stamp: auth.formStamp(), error, form: b, shown: mapAdd.shown(), waiting: [] } }));
  if (!req.owner && (auth.tooMany(`mapadd-ip:${req.ip}`, 3, 86400000) || mapAdd.dayCount() >= MAP_DAY)) return back("err=many");
  const by = req.user ? `@${req.user.username}` : "гість";
  const id = mapAdd.add(row, by);
  admin.event(req, req.user?.id || "", "mapadd", "sent");
  const from = req.user ? `${req.user.name} (${SITE}/@${req.user.username})` : `Гість${row.contact ? `, пошта ${row.contact}` : " без пошти"}`;
  const text = `${from} додає проєкт:\n\n${row.name} (${MAP_KINDS[row.kind]})\n${row.url}\n${row.what}${row.launched ? `\nЗапуск: ${row.launched}` : ""}\n\nПереглянути: ${SITE}/map#add`;
  telegram.send(`Проєкт для /map\n\n${text}`, null, mapButtons(id));
  const to = process.env.WEB_NOTIFY_EMAIL || auth.reader(OWNER_ID)?.email;
  if (to) auth.send(to, "Проєкт для /map", text, { kind: "owner" }).catch((e) => console.error(`[notify] mapadd: ${e.message}`));
  back("added=1");
});
// Max on /map itself: «Показати» / «Не показувати» under a waiting one, «Прибрати» under a shown one.
app.post("/map/add/:id", owner, (req, res) => {
  const state = req.body?.state === "shown" ? "shown" : "no";
  mapDecide(req.params.id, state);
  res.redirect(303, "/map#add");
});
// ---- «Що почитати далі?» (ask.js, Max 2026-11-11): a field on /ask, open to guests too; each answer at /ask/<id>.
// An answer's own page is open to anyone with the link (Max asks for someone and sends them the link).
const { Ask } = require("./ask");
const asker = new Ask(store, {
  apiKey: process.env.ANTHROPIC_API_KEY || "",
  search: (q) => readerBooks.search(q),
  bookua: (q) => catalogs.bookuaSearch(q),
  // Books an answer added to the catalog (Ask.fill): the owner hears of them, as of readers' uploads.
  made: (r, made) => notifyOwner(`Книжки з поради: ${made.length === 1 ? made[0].title : `${made.length} нових`}`, [`Порада ${SITE}/ask/${r.id} назвала книжки, яких не було в каталозі; тепер вони є:`, "", ...made.map((b) => `• ${b.title}${b.author ? ` — ${b.author}` : ""}  ${SITE}${store.href(b.id)}  (${b.from})`)].join("\n")),
  ukWork: (b) => ukWork(b),
  log: console.log,
  // A new kind of thing readers write: the owner hears of each ask with its answer (not of his own).
  notify: (r) => {
    if (!r || r.reader === OWNER_ID) return;
    const who = r.reader ? auth.reader(r.reader) : null;
    const by = who ? `${who.name || who.username} (${SITE}/@${who.username})` : "Гість";
    notifyOwner(`Порада: ${r.items.length} книжок`, [`${by} спитав(ла) на /ask:`, "", `«${r.text.slice(0, 600)}»`, "", ...r.items.map((x) => `• ${store.book(x.id)?.title || x.id}`), "", `${SITE}/ask/${r.id}`].join("\n"));
  },
});
if (bg.ROLE !== "jobs") setInterval(() => asker.cleanup(), 24 * 3600 * 1000).unref();
if (bg.ROLE !== "jobs") setTimeout(() => asker.resume(), 3000).unref();
if (bg.ROLE !== "jobs") setTimeout(() => asker.topics().catch((e) => console.error("ask topics:", e.message)), 60000).unref();
// What others asked, with the first covers of each answer.
const askOthers = (req) => asker.recent(20).map((o) => ({ ...o, books: o.ids.map((id) => store.book(id) && workFor(req, store.book(id))).filter(Boolean) }));
app.get("/ask", (req, res) => {
  admin.log(req.user?.id || "", "view", "/ask");
  // ?text= fills the field (/admin/threads «Спитати в /ask»); nothing is asked until the button.
  res.send(pages.askPage({ user: req.user, text: String(req.query.text || "").slice(0, 2000), others: askOthers(req) }));
});
app.post("/ask", (req, res) => {
  const text = String(req.body?.text || "");
  const r = asker.ask({ text, reader: req.user?.id || "", ip: req.ip || "", owner: !!req.owner });
  if (r.error) return res.status(400).send(pages.askPage({ user: req.user, text, error: r.error, others: askOthers(req) }));
  res.redirect(303, `/ask/${r.id}`);
});
app.get("/ask/:id", (req, res) => {
  const a = asker.get(req.params.id);
  if (!a) return res.status(404).send(pages.messagePage({ title: "Немає такої поради", text: "", user: req.user }));
  if (a.status === "wait" && Date.now() - Date.parse(a.created) > 5 * 60000) a.status = "fail";
  if (!req.owner) asker.opened(a.id);
  res.send(pages.askAnswerPage({ user: req.user, ask: a, items: askItems(req, a), canAsk: true, owner: !!req.owner }));
});
const askItems = (req, a) =>
  a.items.map((x) => ({ ...x, book: store.book(x.id) && workFor(req, store.book(x.id)), mine: req.user ? store.entry(req.user.id, x.id)?.status || "" : "" })).filter((x) => x.book);
// Only Max deletes an answer (Max, 2026-11-13): gone from its page and «Що питають інші»; the same text asked again is a new answer.
app.post("/ask/:id/delete", owner, (req, res) => {
  asker.remove(req.params.id);
  res.redirect(303, "/ask");
});
app.get("/api/ask/:id", (req, res) => res.set("Cache-Control", "no-store").json({ status: asker.get(req.params.id)?.status || "" }));
// A thread tries the prompt on production's catalog without keeping anything (the answer is only returned):
// POST /agent/ask {"text": "...", "model": "claude-sonnet-5-5"}. 30 a day.
let agentAsks = [];
// Books the kept answers name that the catalog lacks (Ask.fill): GET is a dry run in the background (ask again for
// the answer, ?again=1 to rerun); POST { run: true } adds them, only once Max said yes in the thread.
let askBooksDry = null;
app.get("/agent/ask-books", agentOk, (req, res) => {
  if (!askBooksDry || (req.query.again && askBooksDry.done)) {
    askBooksDry = { started: new Date().toISOString(), done: false };
    asker.backfill({ dry: true }).then((r) => Object.assign(askBooksDry, r, { done: true }), (e) => Object.assign(askBooksDry, { error: e.message, done: true }));
  }
  res.json(askBooksDry);
});
app.post("/agent/ask-books", agentOk, async (req, res) => (req.body?.run === true ? res.json(await asker.backfill({ dry: false })) : res.status(400).json({ error: "{ run: true }" })));
app.post("/agent/ask", agentOk, async (req, res) => {
  agentAsks = agentAsks.filter((t) => Date.now() - t < 86400000);
  if (agentAsks.length >= 30) return res.status(429).json({ error: "30 a day already" });
  if (!asker.client) return res.status(503).json({ error: "no API key" });
  agentAsks.push(Date.now());
  const t = Date.now();
  try {
    const text = String(req.body?.text || "").slice(0, 1500);
    const out = await asker.claude(text, { model: /^claude-[a-z0-9-]+$/.test(req.body?.model || "") ? req.body.model : undefined });
    const m = await asker.match(out.books, { model: out.model, text });
    for (const k of ["input", "output", "cost"]) out[k] += m.extra[k];
    res.json({ ms: Date.now() - t, model: out.model, cost: out.cost, input: out.input, output: out.output, topic: out.topic, off: out.off, fit: out.fit, items: m.items.map((x) => ({ ...x, title: store.book(x.id)?.title, author: store.book(x.id)?.author })), missed: m.missed, asked: out.books });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
// The weekly draw (draw.js, Max 2026-10-28): the page with the rules, «Беру участь», and the reader's state.
const draw = new (require("./draw").Draw)({ store, auth, ownerId: OWNER_ID });
app.get(pages.DRAW_PATH, (req, res) => {
  const week = require("./draw").weekOf();
  res.send(pages.drawPage({ user: req.user, week, status: draw.status(req.user, week), count: week.upcoming ? 0 : draw.participants(week).length, history: draw.history() }));
});
app.post(`${pages.DRAW_PATH}/join`, signed, (req, res) => (draw.setJoined(req.user.id, true), res.redirect(pages.DRAW_PATH)));
app.post(`${pages.DRAW_PATH}/leave`, signed, (req, res) => (draw.setJoined(req.user.id, false), res.redirect(pages.DRAW_PATH)));
// The giveaway (giveaway.js, Max 2026-12-14/21): a short landing to share with the reader's progress, no opt-in. A guest
// types a mail on the page itself (the /login form, next = /do/readcember-join, which skips /welcome) or goes by Google. The diary lives in the reader: counted there in one call.
const { Giveaway, GIVEAWAY, fillWeek } = require("./giveaway");
const giveaway = new Giveaway({ store, auth, ownerId: OWNER_ID, diaryCounts: async (ids, from, to) => (await readerAdmin("/diary-count", { ids, from, to })).counts || {} });
pages.setPromo(() => giveaway.open); // the bar over every page
let giveawayOgAt = null;
function giveawayOg() {
  if (!giveawayOgAt || Date.now() - giveawayOgAt.at > 60 * 60 * 1000) {
    const covers = [];
    for (const x of social.popular().known) {
      const b = ukWork(x.book);
      if (covers.length < 5 && b?.cover && !isRussian(b) && !covers.includes(b.cover)) covers.push(b.cover);
    }
    giveawayOgAt = { at: Date.now(), covers };
  }
  return giveawayOgAt.covers.length >= 3 ? ogUrl("giveaway", { covers: giveawayOgAt.covers, v: 5 }) : "";
}
app.get(GIVEAWAY.path, async (req, res) => {
  const g = giveaway.g;
  const st = await giveaway.status(req.user);
  res.send(pages.giveawayPage({ user: req.user, g, st, open: giveaway.open, winners: giveaway.announced(), past: g.past ? giveaway.announced(g.past.key) : [], stamp: auth.formStamp(), google: google.on(req.get("user-agent") || ""), og: giveawayOg() }));
});
// No opt-in since 2026-12-21 (Max: «без галочки»): the old sign-in return address just comes back here.
app.get(`/do${GIVEAWAY.path}-join`, (req, res) => res.redirect(`${GIVEAWAY.path}#me`));
app.get("/reader", (_req, res) => res.redirect(302, `${READER_URL}/`)); // shortcut to the reader (Max 2026-10-22)
// A blogger's own short address, for an ad (2027-01-02; docs/ops/ad-day.md): /vid/<nick> opens the homepage and
// /vid/<nick>/@shelf any page of ours, with the nick as the source in «Звідки приходять». Any nick works, no list.
app.get(/^\/vid\/([a-z0-9_-]{2,40})(\/.*)?$/i, (req, res) => {
  const to = safeNext(req.params[1]) || "/";
  res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }).redirect(302, `${encodeURI(to)}?utm_source=${req.params[0].toLowerCase()}`);
});
// The Mac app (mac/ in the repo); its DMG lives in GitHub Releases (.github/workflows/mac.yml).
app.get("/mac", (req, res) => res.send(pages.macPage({ user: req.user })));
// The Android app: a test APK from GitHub (Max, 2026-11-04) with how to install it, until it is in Google Play.
app.get("/android", (req, res) => res.send(pages.androidPage({ user: req.user })));

// ---- settings: name, username, e-mail, deleting the account ----

app.get("/settings", signed, (req, res) => {
  res.send(pages.settingsPage({ user: req.user, values: { ...req.user }, about: auth.aboutOf(req.user.id), suggested: auth.suggestUsername(req.user.name, slugify), saved: ["books", "reader"].includes(req.query.saved) ? req.query.saved : !!req.query.saved }));
});
// «Про мене» on the reader's page (about.js): others see it, so Max hears of every change.
app.post("/settings/about", signed, (req, res) => {
  const { about: next, error } = about.check(req.body);
  if (error) return res.status(400).send(pages.settingsPage({ user: req.user, values: { ...req.user }, about: { text: req.body.about, threads: req.body.threads, instagram: req.body.instagram, telegram: req.body.telegram, youtube: req.body.youtube, site: req.body.site }, aboutError: error }));
  const was = JSON.stringify(auth.aboutOf(req.user.id));
  if (JSON.stringify(next) !== was) {
    auth.setAbout(req.user.id, next);
    if (next && !req.owner) notifyOwner(`Про себе: ${req.user.name}`, [`${req.user.name} (${SITE}/@${req.user.username}) пише про себе:`, "", next.text, ...about.links(next).map(([, href]) => href)].filter((l, i) => l || i === 1).join("\n"));
  }
  res.redirect(303, `${req.user.href}#about`);
});
// Translated books as the Ukrainian edition (default) or the original, in shelves and recommendations.
app.post("/settings/books", signed, (req, res) => {
  auth.setOriginals(req.user.id, req.body.originals === "1");
  res.redirect("/settings?saved=books#books");
});
// A book read in the reader goes on «Читаю зараз» by itself (/api/reader-now), unless turned off here.
app.post("/settings/reader", signed, (req, res) => {
  auth.setAutoNow(req.user.id, req.body.autonow === "1");
  res.redirect("/settings?saved=reader#reader");
});
app.post("/settings", signed, (req, res) => {
  const name = auth.checkName(req.body.name);
  const username = auth.checkUsername(req.body.username, req.user.id);
  const email = req.body.email ? auth.checkEmail(req.body.email) : { email: req.user.email };
  const taken = email.email && auth.byEmail(email.email) && auth.byEmail(email.email).id !== req.user.id;
  const error = name.error || username.error || email.error || (taken ? "Ця пошта вже зайнята іншим читачем." : "");
  const verbForm = verbs.form(req.body.verbForm); // «Стать»: only what the reader chose, empty by default
  const values = { ...req.user, name: req.body.name, username: req.body.username, email: req.body.email, verbForm };
  if (error) return res.status(400).send(pages.settingsPage({ user: req.user, values, error }));
  auth.updateReader(req.user.id, { name: name.name, username: username.username, email: email.email || null, verb_form: verbForm });
  if (name.name !== req.user.name || username.username !== req.user.username || verbForm !== req.user.verbForm) social.readerChanged(req.user.id);
  res.redirect("/settings?saved=1");
});
// The letters' tab: the weekly letter and the «стежить за вами» letter, each on or off.
// «Мої книгарні й бібліотеки» (places.js; Max 2026-11-28: «налаштування — окремий екран»): the reader's own shops and
// library branches, first in «Де взяти» and in the reader's «Хочу прочитати». `back` = the book page «змінити» came from.
const localBack = (v) => (/^\/(?!\/)[^\s]*$/.test(String(v || "")) ? String(v) : "");
app.get("/settings/places", signed, (req, res) => {
  res.send(pages.placesSettingsPage({ user: req.user, values: places.get(store.db, req.user.id) || { shops: [], libs: [], formats: [] }, formats: places.FORMATS, choices: places.choices(store), libs: libraries.branchList(store.db), saved: !!req.query.saved, back: localBack(req.query.back) }));
});
app.post("/settings/places", signed, (req, res) => {
  const many = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String);
  const libs = many(req.body.lib).map((v) => ({ lib: v.split("|")[0], branch: v.split("|").slice(1).join("|") }));
  places.set(store.db, req.user.id, { shops: many(req.body.shop), libs, formats: many(req.body.format) });
  const back = localBack(req.body.back);
  res.redirect(back || "/settings/places?saved=1");
});
app.get("/settings/mail", signed, (req, res) => {
  res.send(pages.mailSettingsPage({ user: req.user, values: { digest: digest.enabled(req.user.id), follow_mail: auth.followMailEnabled(req.user.id), mention_mail: auth.mentionMailEnabled(req.user.id), club_mail: auth.clubMailEnabled(req.user.id), topic_mail: clubMail.enabled(req.user.id), want_mail: wantMail.enabled(req.user.id), helpful_mail: personalMail.enabled(req.user.id), ...(tipMail.current(auth.reader(req.user.id)) && { tips_mail: tipMail.enabled(req.user.id) }) }, saved: !!req.query.saved, calSubs: calendar.subs(req.user.id).map((f) => ({ name: subName(f), href: calHref(f) })) }));
});
app.post("/settings/mail", signed, (req, res) => {
  const r = req.user, b = req.body;
  const was = { digest: digest.enabled(r.id), follow: auth.followMailEnabled(r.id), mention: auth.mentionMailEnabled(r.id), club: auth.clubMailEnabled(r.id), "club-topic": clubMail.enabled(r.id), want: wantMail.enabled(r.id), helpful: personalMail.enabled(r.id) };
  const now = { digest: !!b.digest, follow: !!b.follow_mail, mention: !!b.mention_mail, club: !!b.club_mail, "club-topic": !!b.topic_mail, want: !!b.want_mail, helpful: !!b.helpful_mail };
  for (const k of Object.keys(was)) mailLog.switched(k, r.id, was[k], now[k]);
  digest.setEnabled(req.user.id, !!req.body.digest);
  auth.setFollowMail(req.user.id, !!req.body.follow_mail);
  auth.setMentionMail(req.user.id, !!req.body.mention_mail);
  auth.setClubMail(req.user.id, !!req.body.club_mail);
  clubMail.setEnabled(req.user.id, !!req.body.topic_mail);
  wantMail.setEnabled(req.user.id, !!req.body.want_mail);
  personalMail.setEnabled(req.user.id, !!req.body.helpful_mail);
  // Only a reader in their first days sees this switch.
  if (tipMail.current(auth.reader(r.id))) {
    mailLog.switched("tips", r.id, tipMail.enabled(r.id), !!b.tips_mail);
    tipMail.setEnabled(r.id, !!b.tips_mail);
  }
  res.redirect("/settings/mail?saved=1");
});
// «Вийти на всіх пристроях» (security review 2026-11-04, Max OK): every session here ends, this one too, and the
// reader is asked to end the account's sessions there.
function readerSignOut(id) {
  fetch(`${READER_URL}/api/site-signout`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, key: readerKey(id) }), signal: AbortSignal.timeout(10000) })
    .then((r) => r.status !== 200 && r.status !== 403 && console.log(`reader signout ${id}: ${r.status}`))
    .catch((e) => console.log(`reader signout ${id}: ${e.message}`));
}
app.post("/settings/signout", signed, (req, res) => {
  auth.signOutEverywhere(req.user.id);
  readerSignOut(req.user.id);
  admin.log(req.user.id, "do", "/settings/signout", "");
  res.setHeader("Set-Cookie", auth.cookie("", { clear: true, secure: secure(req) }));
  res.redirect(303, "/login");
});
function deleteAccount(id, { fromReader = false } = {}) {
  lists.forgetReader(id);
  club.forgetReader(id);
  noteLikes.forgetReader(id);
  personalMail.forgetReader(id);
  mcp.forgetReader(id);
  places.remove(store.db, id);
  if (!fromReader) readerSignOut(id);
  auth.deleteReader(id);
  store.forgetReader(id);
}
// «Видалити акаунт» in the reader's settings (App Store wants it inside the app): the reader asks with the account's
// key, the site deletes it as /settings/delete does, and the reader drops its own data itself.
app.post("/api/reader-account/delete", (req, res) => {
  const id = String(req.body?.id || "");
  const key = String(req.body?.key || "");
  const r = auth.reader(id);
  const want = r && readerKey(id);
  if (!want || key.length !== want.length || !require("crypto").timingSafeEqual(Buffer.from(key), Buffer.from(want))) return res.status(403).json({ error: "key" });
  if (id === OWNER_ID) return res.status(400).json({ error: "Власника не видаляємо." });
  console.log(`reader @${r.username} deleted the account from the reader`);
  deleteAccount(id, { fromReader: true });
  res.json({ ok: true });
});
app.post("/settings/delete", signed, (req, res) => {
  if (req.owner) return res.status(400).send(pages.messagePage({ title: "Власника не видаляємо", text: "Для цього є інший шлях.", user: req.user }));
  if (req.body.confirm !== req.user.username) return res.status(400).send(pages.settingsPage({ user: req.user, values: req.user, error: "Щоб видалити акаунт, впишіть своє ім'я для адреси." }));
  deleteAccount(req.user.id);
  res.setHeader("Set-Cookie", auth.cookie("", { clear: true, secure: secure(req) }));
  res.send(pages.messagePage({ title: "Акаунт видалено", text: "Книжки, оцінки й нотатки стерто. Дякуємо, що читали з нами." }));
});

// ---- Chytai in a chat: the MCP server at /mcp and its OAuth (mcp.js) ----
// A reader let a chat in for the first time: a line in Max's Telegram (Max 2027-01-02), never for his own.
function mcpConnected(r, chat) {
  if (r.id !== OWNER_ID) telegram.send(`Підключили MCP: ${r.name || r.username}, ${SITE}/@${r.username}\nЧат: ${chat}`);
}
const mcp = new Mcp({ store, auth, pages, site: (req) => site(req), notifyOwner, connected: mcpConnected, details, putNow: (reader, id) => putNow(reader, id), dropNow: (reader, id) => dropNow(reader, id), isNow: (reader, id) => nowIds(reader).has(store.canonical(id)), findCovers: (ids) => findCovers.shelved(store, { ids, keep: keepCover, log: console.log }).catch((e) => console.error("covers failed:", e)) });
mcp.routes(app, { signed });

// ---- adding books: /add (one page with every way in), and imports from elsewhere ----
// A pasted list (listimport.js), Goodreads (goodreads.js) or Apple Books (applebooks.js): the reader looks at
// what each row becomes, unticks what should not go, confirms. A looked-at list waits in memory for half an
// hour under a token; nothing of it is written before the reader confirms.
// ?text= fills the list: «Додати книжку, якої ще немає» from a search that found nothing (the old one-book form is gone).
// `next`: right after sign-up (/welcome), where «Пізніше» goes.
app.get("/add", signed, (req, res) => (admin.step(req.user.id, "add"), res.send(pages.addPage({ user: req.user, text: String(req.query.text || "").slice(0, 2000), skip: req.query.next ? safeNext(req.query.next) || "/" : "" }))));
// «Шукати» / «Інша книжка» on /add: our catalog first, then Open Library, so a book nobody here has yet can
// come in with its cover and ISBNs (Max, 2026-10-22: «напів-мануальне наповнення бази»).
app.get("/api/add/find", signed, async (req, res) => {
  // An address instead of words: the book from its page on a store's or a publisher's site (bookpage.js).
  if (isUrl(req.query.q)) {
    const b = await bookpage.fromUrl(String(req.query.q).trim().slice(0, 500), req.user.id, { debug: req.owner && req.query.debug === "1" });
    if (b.debug) return res.json(b.debug); // the owner's look at what the server saw on the page
    const id = !b.error && store.findWork(b);
    return res.set("Cache-Control", "no-store").send(pages.addPageResult(b, id ? store.book(id) : null));
  }
  const q = String(req.query.q || "").slice(0, 100);
  const hits = store.search(q, { limit: 6 });
  const known = new Set(hits.map((h) => h.book.id));
  const outside = (await enrich.searchOpenLibrary(q)).filter((b) => !known.has(store.findWork(b)));
  res.set("Cache-Control", "no-store").send(pages.addFindResults(hits, outside));
});
const IMPORTS = {
  list: { name: "списку", parse: null },
  goodreads: { name: "Goodreads", parse: (files) => goodreads.parseExport(files[0].body.toString("utf8")) },
  "apple-books": { name: "Apple Books", parse: (files) => applebooks.parseLibrary(files) },
};
// token -> { reader, source, rows, filename, at }: in the database, so a deploy between the review page and «Додати» loses nothing
// (Max 2026-10-29: 11 books came back to the first /add screen after a restart).
// Three days, not three hours (Max 2026-11-16, «тримай файл»): a reader who hit a snag comes back to the same page later.
const IMPORT_TTL = 3 * 24 * 3600 * 1000;
const pendingImports = {
  get: (t) => (/^[0-9a-f]{24}$/.test(t) ? JSON.parse(store.db.get(`import:${t}`) || "null") : null),
  set: (t, p) => store.db.set(`import:${t}`, JSON.stringify(p)),
  delete: (t) => store.db.prepare("DELETE FROM meta WHERE key = ?").run(`import:${t}`),
  purge: () => {
    for (const { key, value } of store.db.prepare("SELECT key, value FROM meta WHERE key LIKE 'import:%'").all()) if (Date.now() - (JSON.parse(value).at || 0) > IMPORT_TTL) store.db.prepare("DELETE FROM meta WHERE key = ?").run(key);
  },
};
const importSource = (req, res, next) => (IMPORTS[req.params.source] ? ((req.source = req.params.source), next()) : res.status(404).send(pages.messagePage({ title: "Немає такого імпорту", text: "", user: req.user })));
const importPreview = (req, res, books, { filename = "", skipped = 0, text = "" } = {}) => {
  const { rows, counts } = goodreads.plan(store, req.user?.id || "", books);
  pendingImports.purge();
  const token = require("crypto").randomBytes(12).toString("hex");
  pendingImports.set(token, { reader: req.user?.id || "", source: req.source, rows, filename, at: Date.now() });
  if (req.user) admin.step(req.user.id, "review");
  if (req.source === "list") return res.send(pages.addReviewPage({ user: req.user, token, rows, text }));
  res.send(pages.importPreviewPage({ user: req.user, source: req.source, token, rows, counts: { ...counts, skipped }, filename }));
};
app.get("/import/list", (req, res) => res.redirect("/add"));
app.post("/import/list", signed, async (req, res) => {
  req.source = "list";
  const text = String(req.body.text || "");
  const { books, error } = listimport.parseList(text, { status: "read" });
  if (error) return res.status(400).send(pages.addPage({ user: req.user, text, error }));
  // Lines that are addresses of books' pages: read at once, ten at most (the rest can go one by one via «Шукати»).
  const rows = listimport.resolve(store, books);
  await Promise.all(rows.filter((r) => r.url).map(async (r, k) => {
    const b = k < 10 ? await bookpage.fromUrl(r.url, req.user.id) : { error: "Забагато посилань за раз: до десяти." };
    if (b.error) Object.assign(r, { title: r.url, pageError: b.error });
    else Object.assign(r, fromPage(b));
  }));
  // What the catalog does not know: Open Library, so a book nobody here has yet comes with its cover (listimport.lookOutside).
  await listimport.lookOutside(store, rows, (q) => enrich.searchOpenLibrary(q), { norm, sameAuthor });
  importPreview(req, res, rows, { text });
});
// Goodreads works for a guest too, up to the preview: they see what we found before they sign up, and save after.
const signedOrGoodreads = (req, res, next) => (req.params.source === "goodreads" ? next() : signed(req, res, next));
app.get("/import/:source", signedOrGoodreads, importSource, (req, res) => res.send(pages.importPage({ user: req.user, source: req.source })));
// The guest's file after signing in: theirs now, with the ticks they left.
app.get("/import/:source/t/:token", signed, importSource, (req, res) => {
  const t = String(req.params.token);
  const p = pendingImports.get(t);
  if (!p || p.source !== req.source || (p.reader && p.reader !== req.user.id) || Date.now() - p.at > IMPORT_TTL) return res.redirect(`/import/${req.source}`);
  if (!p.reader) pendingImports.set(t, { ...p, reader: req.user.id });
  const { rows, counts } = goodreads.plan(store, req.user.id, p.rows);
  res.send(pages.importPreviewPage({ user: req.user, source: req.source, token: t, rows, counts, filename: p.filename, keep: p.keep || null }));
});
app.post("/import/:source", signedOrGoodreads, importSource, express.raw({ type: "multipart/form-data", limit: "60mb" }), (req, res) => {
  const fail = (error) => res.status(400).send(pages.importPage({ user: req.user, source: req.source, error }));
  const parts = Buffer.isBuffer(req.body) ? goodreads.parseMultipart(req.body, req.headers["content-type"]) : null;
  const files = [].concat(parts?.file || []).filter((f) => f && f.body?.length);
  if (!files.length) return fail(req.source === "goodreads" ? "Виберіть файл експорту Goodreads (.csv)." : "Виберіть файли з теки BKLibrary.");
  const { books, error, skipped = 0 } = IMPORTS[req.source].parse(files);
  if (error) return fail(error);
  importPreview(req, res, books, { filename: files.length > 1 ? `${files.length} файли` : files[0].filename, skipped });
});
// A book read from a page, as an import row: the store's link on the book page, the annotation as its blurb.
// Readeat links are fine on the site again (Max, 2026-10-23: «думаю і на сайті можемо лінки додавати насправді»).
const fromPage = (b) => ({ title: b.title, author: b.author, isbns: b.isbns || [], cover: b.cover || "", blurb: b.blurb || "", blurbSource: b.site || "", pages: b.pages || null, published: b.published || null, link: b.url ? { label: b.site || new URL(b.url).hostname, url: b.url } : null });
app.post("/import/:source/apply", signedOrGoodreads, importSource, async (req, res) => {
  const p = pendingImports.get(String(req.body.token || ""));
  // A guest: keep the ticks with the file, sign in, come back to it (GET /import/:source/t/:token).
  if (!req.user) {
    if (!p || p.reader || p.source !== req.source) return res.redirect(`/import/${req.source}`);
    const t = String(req.body.token);
    pendingImports.set(t, { ...p, keep: [].concat(req.body.keep ?? []).map(Number) });
    return res.redirect(`/login?next=${encodeURIComponent(`/import/${req.source}/t/${t}`)}`);
  }
  if (!p || p.reader !== req.user.id || p.source !== req.source || Date.now() - p.at > IMPORT_TTL) return res.status(400).send(req.source === "list" ? pages.addPage({ user: req.user, text: String(req.body.text || "").slice(0, 100000), error: "Час вийшов або список уже додано. Перевірте його і натисніть ще раз." }) : pages.importPage({ user: req.user, source: req.source, error: "Час вийшов або файл уже імпортовано. Виберіть файл ще раз." }));
  pendingImports.delete(String(req.body.token));
  admin.step(req.user.id, "saved");
  const keep = new Set([].concat(req.body.keep ?? []).map(Number));
  // «Інша книжка» on /add: the reader picked the right book for a line.
  const swapped = async (r, i) => {
    const to = String(req.body[`swap_${i}`] || "");
    const b = to && store.book(to);
    if (b) return { ...r, match: { id: b.id, title: b.title, author: b.author, href: b.href } };
    // A book from a pasted page address: read again from the cache (the browser sends only the address).
    const page = String(req.body[`page_${i}`] || "");
    if (isUrl(page)) {
      const p = await bookpage.fromUrl(page.slice(0, 500), req.user.id);
      if (!p.error) {
        const id = store.findWork(p);
        const m = id && store.book(id);
        return m ? { ...r, match: { id: m.id, title: m.title, author: m.author, href: m.href } } : { ...r, ...fromPage(p), match: null };
      }
    }
    // Filled in by hand: a title (and an author) the reader typed for a line we could not find.
    const title = String(req.body[`title_${i}`] || "").trim().slice(0, 200);
    if (!r.match && title) return { ...r, title, author: String(req.body[`author_${i}`] || "").trim().slice(0, 200), url: null, pageError: null };
    // A book picked from Open Library: the catalog's own copy if we have one after all, else a new book with its cover.
    let ol = null;
    try {
      ol = req.body[`ol_${i}`] ? JSON.parse(req.body[`ol_${i}`]) : null;
    } catch {}
    if (!ol?.title) return r;
    const book = { title: String(ol.title).slice(0, 200), author: String(ol.author || "").slice(0, 200), isbns: [].concat(ol.isbns || []).map(String).filter((x) => /^[\dX]{10,13}$/.test(x)).slice(0, 20) };
    const id = store.findWork(book);
    const m = id && store.book(id);
    if (m) return { ...r, match: { id: m.id, title: m.title, author: m.author, href: m.href } };
    return { ...r, ...book, match: null, cover: /^https:\/\/covers\.openlibrary\.org\//.test(ol.cover || "") ? ol.cover : "", ol: /^\/works\/OL\w+$/.test(ol.ol || "") ? ol.ol : "", published: Number(ol.published) || null };
  };
  // The status picked on /add for the whole list; «На папері» is no status but where the copy is.
  const as = p.source === "list" ? String(req.body.status || "read") : null;
  const kids = as === "kids";
  const batch = (r) => (kids ? { ...r, status: "", kids: true } : batchStatus(r));
  const batchStatus = (r) => (as === "paper" ? { ...r, status: "", year: null, copy: "paper" } : as && ["read", "reading", "want", "abandoned"].includes(as) ? { ...r, status: as, year: as === "read" ? r.year : null, rating: ["want", "reading"].includes(as) ? null : r.rating } : r);
  const chosen = (await Promise.all(p.rows.map(swapped))).map(batch).filter((r, i) => keep.has(i) && !r.pageError && !(p.source === "list" && r.match && store.entry(req.user.id, r.match.id)));
  // One new book once, however many lines brought it (a pasted link and «Шукати» on another line for the same book).
  const fresh = new Set();
  const unique = chosen.filter((r) => {
    const key = !r.match && `${r.title}|${r.author}`.toLowerCase();
    return !key || (!fresh.has(key) && fresh.add(key));
  });
  chosen.splice(0, chosen.length, ...unique);
  // On the shelf they sit after what is already there: the read ones by date read, oldest first, then the rest by date added.
  const key = (r) => (r.read ? `0${r.read}` : `1${r.added || "9999"}`);
  chosen.sort((a, b) => key(a).localeCompare(key(b)));
  const result = store.importEntries(req.user.id, chosen.map((r) => ({ id: r.match?.id || null, title: r.title, author: r.author, isbns: r.isbns, goodreadsId: r.goodreadsId, cycle: r.cycle, appleId: r.appleId, status: r.status, rating: r.rating, year: r.year, note: r.note, copy: r.copy, kids: r.kids, added: r.added, read: r.read, touched: r.touched, cover: r.cover, ol: r.ol, published: r.published, blurb: r.blurb, blurbSource: r.blurbSource, pages: r.pages, links: r.link ? [r.link] : [] })), { source: req.source });
  const name = IMPORTS[req.source].name;
  console.log(`${name} import @${req.user.username}: ${result.added} added, ${result.updated} updated, ${result.created.length} new books`);
  // New books by hand are mailed to the owner one by one; an import sends one letter with the list.
  if (!req.owner && result.created.length) notifyOwner(`Імпорт з ${name}: ${result.created.length} нових книжок`, [`${req.user.name} (@${req.user.username}) імпортував(ла) полицю з ${name}: ${result.added} додано, ${result.updated} доповнено.`, `Нові книжки, яких немає в каталозі (${result.created.length}):`, "", ...result.created.slice(0, 10).map((b) => `• ${b.title}${b.author ? ` — ${b.author}` : ""}  ${site(req)}${store.href(b.id)}`), result.created.length > 10 ? `… і ще ${result.created.length - 10}` : "", "", `Полиця читача: ${site(req)}${req.user.href}`].join("\n"));
  // The new books go to Readeat and Open Library for covers and details in the background, while the reader looks at the shelf.
  if (result.created.length) details({ ids: result.created.map((b) => b.id) });
  if (req.source === "list") return res.redirect(req.user.href);
  res.send(pages.importDonePage({ user: req.user, source: req.source, result, skipped: p.rows.length - chosen.length }));
});

// ---- pages ----

// Library marks on cards («Хочу прочитати», «Прочитано») are the signed-in reader's own; guests see none.
const inLibraryMap = (req) => store.inLibrary(req.user?.id);
// Draft shelves (a new catalog Max has not looked at yet) are seen only by the signed-in owner.
const isDraft = (shelfId) => !!store.shelf(shelfId)?.draft;
// A join-only shop (book.ua) is no shelf: it is only rows in «Де взяти».
const shelvesFor = (req) => store.shelves.filter((s) => !s.joinOnly && (req.owner || !s.draft));
function bookFor(req, book, hasEntry) {
  if (req.owner || !book) return book;
  const editions = book.editions && book.editions.filter((e) => !e.shelf.draft);
  const series = book.series?.items?.some((v) => v.shelf?.draft) ? null : book.series;
  if (book.shelf && isDraft(book.shelf) && !editions?.length && !hasEntry) return null;
  return { ...book, editions, series };
}
// «прочитано … як «Atonement»» names the edition a reader has, but not a Russian one (2026-12-25).
const named = (entry) => (entry.via && isRussian(store.book(entry.via.id)) ? { ...entry, via: undefined } : entry);
// The readers who have the book, for the book page and the cards: name, their page (at this book), entry.
const readersOf = (id) =>
  store
    .readersOf(id)
    .map(({ reader, entry }) => ({ reader: pub(notReview(auth.reader(reader))), entry }))
    .filter((r) => r.reader)
    .map(({ reader, entry }) => ({ name: reader.name, href: reader.href, note: entry.note ? { author: reader.id, who: reader.username, book: entry.via ? entry.via.id : id } : null, entry: named(entry), now: nowIds(reader.id).has(entry.via ? store.canonical(entry.via.id) : store.canonical(id)) }));
// The book page: notes first, the newest on top (Max 2026-12-24; it was the longest), then ratings from the highest.
// An entry's `updated` is its last news here (store.js isNews: status, first rating, first review; edits keep it), or the day read / added on Goodreads for an import; Books.md rows
// have only the year.
const noteDate = (e) => String(e.updated || e.added || e.year || "");
const newestNotes = (list) => {
  const noted = list.filter((r) => r.entry.note);
  return [...noted.sort((a, b) => noteDate(b.entry).localeCompare(noteDate(a.entry))), ...list.filter((r) => !r.entry.note)];
};
const visible = (s) => store.visible(s);
// Letters to the owner (WEB_NOTIFY_EMAIL, else the e-mail he signs in with), sent in the background.
const site = (req) => (DOMAIN ? `https://${DOMAIN}` : `${req.protocol}://${req.get("host")}`);
const SITE = DOMAIN ? `https://${DOMAIN}` : `http://localhost:${PORT}`;
function notifyOwner(subject, text) {
  telegram.send(`${subject}\n\n${text}`);
  const to = process.env.WEB_NOTIFY_EMAIL || auth.reader(OWNER_ID)?.email;
  if (!to) return console.log(`[notify] no owner e-mail: ${subject}`);
  auth.send(to, subject, text, { kind: "owner" }).catch((e) => console.error(`[notify] ${subject}: ${e.message}`));
}
// The site's disk and memory near their limit (storage.js); the jobs process watches its own memory.
storage.watch(() => (bg.ROLE === "jobs" ? storage.problems({ ...storage.now(DATA_DIR), diskTotal: 0 }, "Сайт, фонові задачі") : storage.problems(storage.now(DATA_DIR, ["chytai.db"]), "Сайт")), notifyOwner);
const librariesFor = (req) => libraries.LIBRARIES.filter((l) => req.owner || !l.draft);
// What readers do with books (social.js): ratings, the feed, «книжка навмання», recommendations.
const notReview = (r) => (r?.review ? null : r); // not the store reviewers' test account (auth.js quiet)
const social = new Social(store, (id) => pub(notReview(auth.reader(id))));
// «Списки» (lists.js): readers' own public lists of books.
const lists = new Lists(store, (id) => pub(auth.reader(id)));
const withCovers = (l) => ({ ...l, covers: lists.covers(l.id) });
// «Клуб Chytai» (club.js): the forum at /club; the comments under lists are part of it.
const { Club, mentionsIn, bookTagsIn, REACT_KINDS } = require("./club");
const club = new Club(store, (id) => pub(auth.reader(id)), lists);
// «Корисно» under readers' notes (notelikes.js).
const { NoteLikes, leader } = require("./notelikes");
const noteLikes = new NoteLikes(store);
// A book page's readers with `like` on those with a note: { n, mine, own, who, book }. The most helpful note goes
// first with `top` (Max 2026-12-29, `leader`); until there is one the newest stay on top.
const withLikes = (req, rows) => {
  const likes = noteLikes.of(rows.map((r) => r.note).filter(Boolean), req.user?.id);
  const list = rows.map((r) => (r.note ? { ...r, like: { ...likes(r.note.author, r.note.book), own: r.note.author === req.user?.id, who: r.note.who, book: r.note.book } } : r));
  const top = leader(list.filter((r) => r.like).map((r) => ({ r, n: r.like.n })))?.r;
  return top ? [{ ...top, top: true }, ...list.filter((r) => r !== top)] : list;
};
const activeStar = new (require("./activestar").ActiveStar)(store.db, () => readerAdmin("/active-days"));
// ---- Квізи (quiz.js, Max 2026-12-08, variant А of canvas NfALgj7KcLBd6zMXyDc9bj): /quiz lists them and takes a topic;
// /quiz/<id> plays one, its end gives books from the catalog (/quiz/<id>/r/<run>). For everyone.
const { Quiz } = require("./quiz");
const quizzer = new Quiz(store, {
  apiKey: process.env.ANTHROPIC_API_KEY || "",
  asker,
  lists,
  owner: OWNER_ID,
  log: console.log,
  // A reader's own quiz is a new kind of thing readers make: the owner hears of each.
  notify: (q) => {
    const who = q.reader ? auth.reader(q.reader) : null;
    const by = who ? `${who.name || who.username} (${SITE}/@${who.username})` : "Гість";
    notifyOwner(`Квіз: ${q.title}`, [`${by} зробив(ла) квіз на /quiz:`, "", `«${q.text.slice(0, 300)}»`, "", `${q.questions.length} запитань`, `${SITE}/quiz/${q.id}`].join("\n"));
  },
  // Books a quiz needed that the catalog lacked (Ask.addMissed): the owner hears of them, as of /ask's.
  made: (q, made) => notifyOwner(`Книжки з квізу: ${made.length === 1 ? made[0].title : `${made.length} нових`}`, [`Квіз «${q.text.slice(0, 120)}» назвав книжки, яких не було в каталозі; тепер вони є:`, "", ...made.map((b) => `• ${b.title}${b.author ? ` — ${b.author}` : ""}  ${SITE}${store.href(b.id)}  (${b.from})`)].join("\n")),
});
if (bg.ROLE !== "jobs") setInterval(() => quizzer.cleanup(), 24 * 3600 * 1000).unref();
if (bg.ROLE !== "jobs") setTimeout(() => quizzer.resume(), 3000).unref();
const quizRows = () => quizzer.list(60).map((q) => ({ ...q, covers: (quizzer.get(q.id)?.pool || []).slice(0, 3).map((p) => store.book(p.id)).filter(Boolean) }));
// A topic quiz with this book (or its original / translation) among its books.
const quizInPool = (ref) => {
  const canon = (x) => store.canonical(x);
  for (const id of [ref, ...store.translationsOf(ref).map((t) => t.id)]) { const q = id && quizzer.withBook(id, canon); if (q) return q; }
  return null;
};
// The line on a book's page and the button on a list: only a kept quiz. Quizzes are made only on /quiz (Max 2026-12-08:
// «Квіз: створити … поки не треба ніде, тільки в /quiz»).
const quizLink = (req, kind, ref) => {
  const q = quizzer.of(kind, kind === "book" ? store.canonical(ref) : ref) || (kind === "book" ? quizInPool(ref) : null);
  return q ? { href: `/quiz/${q.id}`, title: q.title } : null;
};
// The link's picture (Max 2026-12-08: every landing has one): a quiz's title, its about and its books' covers; /quiz
// the page's head and the first books of its quizzes. A result page shares its quiz's picture.
const quizCovers = (ids) => ids.map((id) => store.book(id)?.cover).filter(Boolean).slice(0, 5);
const quizOg = (q) => {
  // A book's quiz shows that book alone, never a stack of others (Max 2026-12-08).
  const covers = q.kind === "book" ? quizCovers([q.ref]) : quizCovers((q.pool || []).map((p) => p.id));
  return covers.length >= (q.kind === "book" ? 1 : 3) ? ogUrl("quiz", { kicker: "Квіз", title: q.title, line: q.about || "", covers }) : "";
};
app.get("/quiz", (req, res) => {
  admin.log(req.user?.id || "", "view", "/quiz");
  const quizzes = quizRows();
  const covers = quizCovers(quizzes.map((q) => quizzer.get(q.id)?.pool?.[0]?.id).filter(Boolean));
  const og = covers.length >= 3 ? ogUrl("quiz", { kicker: "Chytai", title: "Квізи", line: "Кілька запитань про тему. Наприкінці книжки, які можуть зацікавити.", covers }) : "";
  res.send(pages.quizListPage({ og, user: req.user, quizzes, text: String(req.query.text || "").slice(0, 300) }));
});
app.post("/quiz", (req, res) => {
  if (!req.user) return res.redirect(303, `/login?next=${encodeURIComponent("/quiz")}`);
  const kind = ["book", "list"].includes(req.body?.kind) ? req.body.kind : "topic";
  const ref = kind === "topic" ? String(req.body?.text || "") : kind === "book" ? store.canonical(String(req.body?.ref || "")) : String(req.body?.ref || "");
  const r = quizzer.make({ kind, ref, reader: req.user.id, owner: !!req.owner });
  if (r.error && kind === "topic") return res.status(400).send(pages.quizListPage({ user: req.user, quizzes: quizRows(), text: ref, error: r.error }));
  if (r.error) return res.status(400).send(pages.messagePage({ title: "Квізу не буде", text: r.error, user: req.user }));
  res.redirect(303, `/quiz/${r.id}`);
});
// The quiz's books, as the page shows them under a question («Про це в книжці»).
const quizBook = (req, id) => {
  const b = id && store.book(id);
  return b ? workFor(req, b) : null;
};
app.get("/quiz/:id", (req, res) => {
  const q = quizzer.get(req.params.id);
  if (!q || q.status === "off") return res.status(404).send(pages.messagePage({ title: "Немає такого квізу", text: "", user: req.user }));
  if (q.status === "wait" && Date.now() - Date.parse(q.created) > 10 * 60000) q.status = "fail";
  if (!req.owner) quizzer.opened(q.id);
  const books = {};
  // With the reader's shelf status: a book already on the shelf shows «На полиці», never «Хочу прочитати» (that would
  // turn a read book back into a wanted one).
  for (const x of q.questions) {
    if (!x.book || books[x.book]) continue;
    const b = quizBook(req, x.book);
    if (b) books[x.book] = { ...b, mine: req.user ? store.entry(req.user.id, x.book)?.status || "" : "" };
  }
  res.send(pages.quizPage({ og: q.status === "done" ? quizOg(q) : "", user: req.user, quiz: q, books, owner: !!req.owner, stats: req.owner ? quizzer.stats(q.id) : null, about: q.kind === "book" ? quizBook(req, q.ref) : q.kind === "list" ? lists.get(q.ref) : null }));
});
app.get("/api/quiz/:id", (req, res) => res.set("Cache-Control", "no-store").json({ status: quizzer.get(req.params.id)?.status || "" }));
// The end of a quiz: the answers in, the run's address out (its page has the books).
app.post("/api/quiz/:id/run", async (req, res) => {
  try {
    const r = await quizzer.run(req.params.id, { answers: Array.isArray(req.body?.answers) ? req.body.answers.slice(0, 20) : [], reader: req.user?.id || "", ip: req.ip || "", owner: !!req.owner });
    if (r.error) return res.status(400).json(r);
    admin.log(req.user?.id || "", "quiz", req.params.id);
    res.json({ url: `/quiz/${req.params.id}/r/${r.id}` });
  } catch (e) {
    console.error(`quiz ${req.params.id} run: ${e.message}`);
    res.status(500).json({ error: "Не вдалося дібрати книжки. Спробуйте ще раз." });
  }
});
app.get("/quiz/:id/r/:run", (req, res) => {
  const q = quizzer.get(req.params.id);
  const run = q && quizzer.runOf(req.params.run);
  if (!run || run.quiz !== q.id) return res.status(404).send(pages.messagePage({ title: "Немає такого квізу", text: "", user: req.user }));
  const items = run.books.map((x) => ({ ...x, book: quizBook(req, x.id), mine: req.user ? store.entry(req.user.id, x.id)?.status || "" : "" })).filter((x) => x.book);
  // The topic's other books (Max 2026-12-08: «книжок значно більше ніж питань … щоб був спосіб щось знайти для себе
  // нове, навіть якщо ти вже прочитав декілька»): the pool minus the picks and what this reader read, reads or left.
  const shown = new Set(run.books.map((x) => x.id));
  const rest = q.pool
    .filter((p) => !shown.has(p.id) && !(req.user && ["read", "reading", "abandoned"].includes(store.entry(req.user.id, p.id)?.status)))
    .map((p) => quizBook(req, p.id))
    .filter(Boolean);
  res.send(pages.quizResultPage({ og: quizOg(q), user: req.user, quiz: q, run, items, rest, mineRun: !!req.user && run.reader === req.user.id }));
});
app.post("/quiz/:id/delete", owner, (req, res) => {
  quizzer.remove(req.params.id);
  res.redirect(303, "/quiz");
});
// Threads make Chytai's own quizzes on production (as the owner) and look at them: POST /agent/quiz {"text": "…"} or
// {"kind": "book"|"list", "ref": "<id>"} -> { id } (built in the background, ~1–2 min); GET /agent/quiz = all with
// status, cost and errors, ?id=<id> = one whole (questions, dropped ones, pool) with its runs' stats.
app.get("/agent/quiz", agentOk, (req, res) => {
  if (req.query.id) {
    const q = quizzer.get(String(req.query.id));
    if (!q) return res.status(404).json({ error: "no such quiz" });
    return res.json({ ...q, pool: q.pool.map((p) => ({ ...p, title: store.book(p.id)?.title, author: store.book(p.id)?.author })), stats: quizzer.stats(q.id) });
  }
  res.json(store.db.prepare("SELECT id, kind, ref, text, status, title, cost, ms, error, created, plays, finishes FROM quizzes ORDER BY created DESC LIMIT 100").all());
});
app.post("/agent/quiz", agentOk, async (req, res) => {
  // {"remove": "<id>"}: deletes a quiz and its runs (only when Max asked for it in the thread).
  if (req.body?.remove) {
    const id = String(req.body.remove);
    if (!quizzer.get(id)) return res.status(404).json({ error: "no such quiz" });
    quizzer.remove(id);
    return res.json({ removed: id });
  }
  // {"id": "<id>", "title": "…"}: a new title Max agreed to in the thread.
  if (req.body?.id && typeof req.body.title === "string") {
    const id = String(req.body.id), title = req.body.title.trim().slice(0, 120);
    if (!title || !quizzer.get(id)) return res.status(404).json({ error: "no such quiz or empty title" });
    store.db.prepare("UPDATE quizzes SET title = ? WHERE id = ?").run(title, id);
    return res.json({ id, title });
  }
  // {"run": "<id>", "answers": [...]}: a real run with no reader, to see what books the picker gives (its page is
  // /quiz/<id>/r/<run>).
  if (req.body?.run) {
    try {
      return res.json(await quizzer.run(String(req.body.run), { answers: Array.isArray(req.body.answers) ? req.body.answers : [], owner: true }));
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }
  const kind = ["book", "list"].includes(req.body?.kind) ? req.body.kind : "topic";
  const ref = kind === "topic" ? String(req.body?.text || "") : kind === "book" ? store.resolve(String(req.body?.ref || "")) || store.canonical(String(req.body?.ref || "")) : String(req.body?.ref || "");
  res.json(quizzer.make({ kind, ref, reader: OWNER_ID, owner: true }));
});
// A wanted book the free-shelf workflow put on «Вільна полиця» mails the owner once (Max, 2026-11-01: «додавати і
// слати мені імейл»), after the deploy that brought it.
function mailFreeAdded() {
  const done = new Set(JSON.parse(store.db.get("free:mailed") || "[]"));
  for (const f of FREE.filter((x) => x.wanted && !done.has(x.name))) {
    done.add(f.name);
    notifyOwner(`На Вільній полиці: ${f.title}`, [`На Вільну полицю Читалки додано «${f.title}» (${f.authors}): цю книжку хочуть прочитати читачі, а її текст уже в суспільному надбанні.`, "", `Сторінка: ${SITE}${freeBookHref(f)}`, `Звідки файл: ${f.source}`, "", `Прибрати: напиши Claude, файл free/${f.name}.`].join("\n"));
  }
  store.db.set("free:mailed", JSON.stringify([...done]));
}
// Wanted books already out of copyright (freebooks.js): once a day, /admin/free, and the owner's list when he has it on.
const freeBooks = new (require("./freebooks").FreeBooks)({ store, lists, who: (id) => pub(auth.reader(id)), ownerId: OWNER_ID, log: console.log });
bg.register("freeBooks", freeBooks, { run: true });
bg.every("free", 24 * 3600 * 1000, () => freeBooks.run(), { db: store.db, first: 10 * 60 * 1000 });
const openLinks = require("./openlinks");
// Укрліб is gone from «Де взяти» (Max, 2026-11-11: «УкрЛіб можна прибрати», the pages are full of ads): no more
// links or daily matching; its stored copy goes too. ukrlib.js stays for the name helpers sluhay.js uses.
store.db.exec("DELETE FROM meta WHERE key LIKE 'ukrlib:%'");
// «Слухай»'s free audiobooks in «Де взяти» (sluhay.js); public since Max's «ок. Слухай +» (2026-10-29).
const SLUHAY_PUBLIC = true;
const sluhay = new (require("./sluhay").Sluhay)({ store, freeBooks, log: console.log });
// The book page reads both maps every ten minutes (linkFor), so a run doesn't reload the site (they did it hourly).
bg.register("sluhay", sluhay, { run: false });
// Hourly: a deploy can stop the first read halfway, and a daily schedule would wait a day to go on; with
// nothing left to read and matched today, a run does nothing.
bg.every("sluhay", 3600 * 1000, () => sluhay.run(), { db: store.db, first: 5 * 60 * 1000 });
// BookFlow (bookflow.com.ua), books readers lend through it, in «Де взяти» as «Напрокат» (bookflow.js; Max
// 2026-11-17). Its export every hour: whether a copy is free changes during the day.
const bookflow = new (require("./bookflow").BookFlow)({ store, log: console.log });
bg.register("bookflow", bookflow, { run: false });
bg.every("bookflow", 3600 * 1000, () => bookflow.run(), { db: store.db, first: 4 * 60 * 1000 });
// MEGOGO BOOKS' feed of paper books (megogo.js; Max 2026-11-25), one more shop in «Де взяти». Remade every morning;
// read every 6 hours, an unchanged feed is not downloaded again.
const megogo = new (require("./megogo").Megogo)({ store, log: console.log });
bg.register("megogo", megogo, { run: false });
bg.every("megogo-feed", 6 * 3600 * 1000, () => megogo.run(), { db: store.db, first: 6 * 60 * 1000 });
// The feed's books no catalog of ours has, as catalog books (megogofill.js; Max 2026-11-26): once a day, the groups
// Max chose (meta `megogo:fill`), 400 a night at most (Kyiv 02–05). Off until it is switched on (POST /agent/megogo-fill).
const megogoFill = new (require("./megogofill").MegogoFill)({ store, megogo, log: console.log });
bg.register("megogo-fill", megogoFill, { run: true, dry: false });
bg.every("megogo-fill", 3600 * 1000, () => megogoFill.run(), { db: store.db, first: 40 * 60 * 1000 }); // runs once a Kyiv night, 02–05
// Publishers' own shops (pubshops.js; Max 2026-11-26: «найкраще це їх власний сайт»): their book pages by sitemap,
// one page at a time per shop, hourly for 25 minutes until all are read; their row goes first in «Де взяти».
const pubshops = new (require("./pubshops").PubShops)({ store, log: console.log });
bg.register("pubshops", pubshops, { run: false });
bg.every("pubshops", 3600 * 1000, () => pubshops.run(), { db: store.db, first: 8 * 60 * 1000 });
// Книгарня «Сенс»'s feed (sens.js; Max 2026-11-26), one more paper shop; its address (with their key) in meta `sens:feed`.
const sens = new (require("./sens").Sens)({ store, log: console.log });
bg.register("sens", sens, { run: false });
bg.every("sens-feed", 6 * 3600 * 1000, () => sens.run(), { db: store.db, first: 7 * 60 * 1000 });
// Direct book pages in Yakaboo, «Є», Amazon and Google Play found by web search (directlinks.js; Max 2026-12-19), for
// books readers want or read: hourly, $3 a Kyiv day at most. Off: POST /agent/direct-links {"on": false}.
const directLinks = new (require("./directlinks").DirectLinks)({ store, log: console.log });
bg.register("direct-links", directLinks, { run: false, probe: false });
bg.every("direct-links", 3600 * 1000, () => directLinks.run(), { db: store.db, first: 12 * 60 * 1000 });
const withShops = (book) => directLinks.withDirect(pubshops.withOwn(sens.withShop(megogo.withShop(book))));
// GET = how far it got (per shop, today's spend, what is next); POST {"run": true, "limit": n} runs now, {"on": bool}.
app.get("/agent/direct-links", agentOk, (req, res) => res.json(directLinks.status()));
app.post("/agent/direct-links", agentOk, async (req, res) => {
  if (typeof req.body?.on === "boolean") store.db.set("direct:on", req.body.on ? "on" : "off");
  if (req.body?.probe) return res.json(await directLinks.probe(req.body.probe).catch((e) => ({ error: String(e.message || e) })));
  if (req.body?.run) directLinks.run({ limit: Number(req.body.limit) || Infinity }).catch((e) => console.error("direct-links:", e));
  res.json(directLinks.status());
});
// The feed: GET = what the last read found; POST {"feed": address} keeps the address, {"run": true} reads it now.
app.get("/agent/sens", agentOk, (req, res) => {
  const l = JSON.parse(store.db.get("sens:links") || "null");
  // `sample`: a few books whose page shows the row now (most readers first), to look at.
  const inStock = Object.entries(l?.links || {}).filter(([, v]) => v[2] === "є").map(([id]) => [id, store.readersOf(id).length]);
  const sample = inStock.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id]) => `https://chytai.org.ua${store.href(id)}`);
  res.json({ feed: !!sens.feed(), at: l?.at ? new Date(l.at).toISOString() : null, books: l?.books || 0, matched: l?.matched || 0, stock: l?.stock || 0, byIsbn: l?.byIsbn || 0, sample });
});
app.post("/agent/sens", agentOk, (req, res) => {
  const feed = String(req.body?.feed || "");
  if (feed) {
    if (!/^https:\/\/sens\.in\.ua\//.test(feed)) return res.status(400).json({ error: "not a sens.in.ua address" });
    store.db.set("sens:feed", feed);
  }
  if (req.body?.run || feed) sens.run({ force: true }).catch((e) => console.log(`sens: ${e.message}`));
  res.json({ ok: true, feed: !!sens.feed() });
});
// Per shop: pages in its sitemap, read, with an ISBN, ours; `links` = books that have the row now.
app.get("/agent/pubshops", agentOk, (req, res) => res.json({ links: JSON.parse(store.db.get("pubshops:links") || "null")?.books || 0, last: JSON.parse(store.db.get("pubshops:last") || "null"), shops: pubshops.status() }));
// «Чи варто читати?» on book pages (advice.js): Claude, by the reader's own shelf, on a click.
const bookpage = new BookPage({ apiKey: process.env.ANTHROPIC_API_KEY || "", sens, log: console.log });
const advice = new Advice({ store, social, db: store.db, apiKey: process.env.ANTHROPIC_API_KEY || "", log: console.log });
const genreTrial = new (require("./genretrial").GenreTrial)({ store, social, db: store.db, apiKey: process.env.ANTHROPIC_API_KEY || "", genres: pages.GENRES, log: console.log });
const origTrial = new (require("./origtrial").OrigTrial)({ store, social, db: store.db, apiKey: process.env.ANTHROPIC_API_KEY || "", log: console.log });
const aiPasses = new Map(require("./catalogpasses").passes({ store, social, db: store.db, apiKey: process.env.ANTHROPIC_API_KEY || "", log: console.log, thumbs }).map((p) => [p.key, p]));
const langTrial = new (require("./langtrial").LangTrial)({ store, db: store.db, apiKey: process.env.ANTHROPIC_API_KEY || "", log: console.log });
// A trial (run) changes nothing on the site; a whole-catalog run (runAll) does.
for (const [name, t] of Object.entries({ genreTrial, origTrial, langTrial })) bg.register(name, t, { run: false, runAll: true });
for (const p of aiPasses.values()) bg.register(`pass:${p.key}`, p, { run: false, runAll: true });
// New books' checks right after they come in (newbooks.js), a batch every few minutes; not while the catalogs
// are being refreshed (the refresh queues its own new books when it ends).
const newBooks = new (require("./newbooks").NewBooks)({ store, db: store.db, details, lang: langTrial, genre: genreTrial, orig: origTrial, passes: [...aiPasses.values()], keepCovers: keepOlCovers, warm: (covers) => thumbs.warm(covers), authors: (ids) => authors.lookupNew(store, ids, { log: console.log }), busy: () => !!refreshing, log: console.log });
bg.register("newBooks", newBooks, { run: true });
bg.every("newbooks", 3 * 60 * 1000, () => newBooks.run(), { db: store.db, first: 3 * 60 * 1000 });
// The books of the last week that went through the queue before it looked up authors (2026-11-04,
// Alastair Reynolds): their names once, at the start; names already asked are skipped.
if (bg.background)
  setTimeout(() => {
    const ids = store.db.prepare("SELECT id FROM book_queue WHERE added >= ?").all(new Date(Date.now() - 8 * 86400000).toISOString()).map((r) => r.id);
    authors.lookupNew(store, ids, { log: console.log }).then((n) => n && bg.changed("authors"), (e) => console.error("authors (new) failed:", e));
  }, 90 * 1000).unref();
// A lookup that learned something (authors.VERSION; 2026-11-05, Keri Lake taken for Kuprin) runs again two
// minutes after the start, not when the six-hour schedule next comes round.
if (bg.background && store.db.get("authors:v") !== authors.VERSION)
  setTimeout(() => refreshAuthors().then((done) => done && bg.changed("authors")), 120 * 1000).unref();
// Automatic overviews (advice.want/sweep/redo and their queue) are made in the jobs process; a reader's own
// «Чи варто читати?» is answered here.
bg.register("advice", advice, { want: false, sweep: false, redo: false }, ["queued", "capped"], { mirror: false, quiet: ["want"] });
// A whole-catalog run cut by a deploy goes on a minute after the start; once it has finished, books added
// since are asked about every six hours.
if (bg.background) setTimeout(() => {
  const st = genreTrial.allState();
  if (st && !st.stopped) genreTrial.runAll().catch((e) => console.log(`genreall: ${e.message}`));
  // Originals and languages (Max 2026-10-23 «включаємо і те і те»): the first run starts by itself, a cut one goes on.
  for (const t of [origTrial, langTrial]) if (!t.allState()?.finished) t.runAll().catch((e) => console.log(`${t.constructor.name}: ${e.message}`));
  for (const p of aiPasses.values()) if (p.apply && p.allState() && !p.allState().finished) p.runAll().catch((e) => console.log(`aipass ${p.key} all: ${e.message}`));
}, 60 * 1000).unref();
bg.every("aipasses", 6 * 3600 * 1000, () => {
  const st = genreTrial.allState();
  if (st?.finished) genreTrial.runAll().catch((e) => console.log(`genreall: ${e.message}`));
  for (const t of [origTrial, langTrial]) if (t.allState()?.finished) t.runAll().catch((e) => console.log(`${t.constructor.name}: ${e.message}`));
  for (const p of aiPasses.values()) if (p.apply && p.live()) p.runAll().catch((e) => console.log(`aipass ${p.key} all: ${e.message}`));
}, { db: store.db, first: 5 * 60 * 1000 });
if (!advice.enabled) console.log("ANTHROPIC_API_KEY is not set: «Чи варто читати?» is off");
// «Відгуки в інтернеті» by itself: a minute after start, overviews made with an older prompt are redone,
// and (while advice.js BACKFILL is on) rated books worth one (advice.worth) get queued, again once a day; a
// rating or a note queues its own book (advice.want). Imports wait for the backfill.
if (bg.background) setTimeout(async () => console.log(`overview: ${await advice.redo()} to redo, ${await advice.sweep()} books queued`), 60 * 1000).unref();
// Google Search Console numbers for /admin/traffic, once a day (gsc.js).
const gsc = bg.register("gsc", require("./gsc").create(store.db), { run: false });
bg.every("gsc", 24 * 3600 * 1000, () => gsc.run(), { db: store.db, first: 5 * 60 * 1000 });
// Fresh Threads posts asking for a book, for Max on /admin/threads (threadsfind.js); every 4 hours, with a key set.
const threadsFind = bg.register("threads-find", require("./threadsfind").create(store.db), { run: false });
bg.every("threads-find", 4 * 3600 * 1000, () => threadsFind.run(), { db: store.db, first: 6 * 60 * 1000 });

// «Книжкові події» on /calendar (calendar.js, Max 2026-11-15). Seeds at every start; the jobs process cleans up
// old events and, once switched on (meta calendar:ye), reads Книгарня «Є»'s calendar once a day.
const calendarLib = require("./calendar");
const calendar = require("./calendar").create(store.db, store, {
  bookua: (q) => catalogs.bookuaSearch(q),
  search: (q) => readerBooks.search(q),
  made: (made) => notifyOwner(`Книжки з подій: ${made.length === 1 ? made[0].title : `${made.length} нових`}`, ["Події в календарі назвали книжки, яких не було в каталозі; тепер вони є:", "", ...made.map((b) => `• ${b.title}${b.author ? ` — ${b.author}` : ""}  ${SITE}${store.href(b.id)}  (${b.from}; подія «${b.eventTitle}»)`)].join("\n")),
});
const calendarJobs = bg.register("calendar", { cleanup: () => calendar.cleanup(), ye: () => calendar.yeRun(), yeDry: () => calendar.yeRun({ dry: true }) }, { cleanup: false, ye: false, yeDry: false });
if (bg.ROLE !== "web") setTimeout(() => calendar.seed(), 20 * 1000);
bg.every("calendar-cleanup", 24 * 3600 * 1000, () => calendarJobs.cleanup(), { db: store.db, first: 5 * 60 * 1000 });
bg.every("calendar-ye", 24 * 3600 * 1000, () => calendarJobs.ye(), { db: store.db, first: 15 * 60 * 1000 });
// Telegram channels' posts (tgfeed.js): our own account through Telegram's API when TG_SESSION is set, else the
// public t.me/s pages; every hour. Their events go to the calendar once meta tg:events is "on" (Max's OK).
const tgFeed = bg.register("tg", require("./tgfeed").create(store.db, { calendar }), { run: false, joinMore: false, keepChannel: false, events: false, find: false, transcribe: false });
// Bug reports Max sends the Telegram bot (bugbox.js): kept by the web process, voices transcribed by the jobs one.
const bugs = require("./bugbox").create(store.db, { dir: path.join(DATA_DIR, "bugs"), telegram, transcribe: (file, duration) => tgFeed.transcribe(file, duration) });
telegram.onMessage((m, chat) => bugs.take(m, chat));
telegram.onCommand((text, chat) => bugs.command(text, chat));
bg.every("tg-feed", 3600 * 1000, () => tgFeed.run(), { db: store.db, first: 8 * 60 * 1000 });
bg.every("tg-join", 10 * 60 * 1000, () => tgFeed.joinMore(), { db: store.db, first: 12 * 60 * 1000 });
bg.every("tg-discover", 24 * 3600 * 1000, () => tgFeed.discoverWeekly(), { db: store.db, first: 25 * 60 * 1000 });
// Chytomo's calendar and Eventmate once a day (their pages through the same Haiku as Telegram posts), and the books events name
// that the catalog lacks every hour (calendar.fillBooks; new books reload the web process).
const calendarMore = bg.register(
  "calendar-more",
  {
    chytomo: () => calendar.chytomoRun({ extract: tgFeed.extract }),
    chytomoDry: () => calendar.chytomoRun({ extract: tgFeed.extract, dry: true }),
    eventmate: () => calendar.eventmateRun({ extract: tgFeed.extract }),
    eventmateDry: () => calendar.eventmateRun({ extract: tgFeed.extract, dry: true, max: 5 }),
    feeds: () => calendar.feedsRun(),
    books: () => calendar.fillBooks().then((r) => (r.made.length || r.found.length ? r : false)),
    booksDry: () => calendar.fillBooks({ dry: true }),
  },
  { chytomo: false, chytomoDry: false, eventmate: false, eventmateDry: false, feeds: false, books: true, booksDry: false },
);
bg.every("calendar-chytomo", 24 * 3600 * 1000, () => calendarMore.chytomo(), { db: store.db, first: 20 * 60 * 1000 });
bg.every("calendar-feeds", 6 * 3600 * 1000, () => calendarMore.feeds(), { db: store.db, first: 15 * 60 * 1000 });
bg.every("calendar-eventmate", 24 * 3600 * 1000, () => calendarMore.eventmate(), { db: store.db, first: 30 * 60 * 1000 });
bg.every("calendar-books", 3600 * 1000, () => calendarMore.books(), { db: store.db, first: 25 * 60 * 1000 });
// YouScan's mentions (youscan.js, Max 2026-11-17): its webhook posts them to /api/youscan/<key>, the jobs process
// turns the ones with an event into events every 15 min (the Telegram collector's Haiku, 60 calls a day).
const youscan = bg.register("youscan", require("./youscan").create(store.db, { calendar, extract: (...a) => tgFeed.extract(...a) }), { run: false });
bg.every("youscan", 15 * 60 * 1000, () => youscan.run(), { db: store.db, first: 10 * 60 * 1000 });
// The authors of a book (slugs), for its page's line about an event.
const bookAuthorSlugs = (book) => require("./authors").splitAuthors(book.author).map((n) => store.authors?.byName(n)?.slug).filter(Boolean);
const bookEvent = (book) => calendar.forBook(store.canonical(book.id), bookAuthorSlugs(book))[0] || null;
// The authors on a reader's shelf (not dropped), for «Мої автори» on /calendar: slug -> that reader's books by them,
// read first, then reading, then wanted (Max 2026-11-15: show which book, he did not remember).
const SHELF_ORDER = { read: 0, reading: 1, want: 2 };
function shelfAuthors(reader) {
  const out = new Map();
  for (const [id, e] of Object.entries(store.entriesOf(reader))) {
    if (e.status === "abandoned") continue;
    const b = store.book(id);
    if (!b) continue;
    for (const s of bookAuthorSlugs(b)) {
      if (!out.has(s)) out.set(s, []);
      out.get(s).push({ id, status: e.status, rating: e.rating });
    }
  }
  for (const list of out.values()) list.sort((a, b) => (SHELF_ORDER[a.status] ?? 3) - (SHELF_ORDER[b.status] ?? 3));
  return out;
}
// The reader's own books by an event's authors, two at most, for the line under it.
function shelfBooksFor(req, e, mineSet) {
  const seen = new Set();
  const out = [];
  for (const a of e.authors) for (const x of mineSet.get(a) || []) {
    const b = store.book(x.id);
    const w = b && workFor(req, b);
    if (!w || seen.has(w.href)) continue;
    seen.add(w.href);
    out.push({ book: w, status: x.status, rating: x.rating });
  }
  return out.slice(0, 2);
}
// The homepage's «Книжкові події» (Max, 2026-11-15): four of the next two weeks' events, the reader's own authors first,
// then meetings with authors, festivals and lectures before book clubs (four in five events are clubs); by date.
function homeEvents(req) {
  const C = require("./calendar");
  const mineSet = req.user ? shelfAuthors(req.user.id) : null;
  const isMine = (e) => !!mineSet && e.authors.some((a) => mineSet.has(a));
  // Book presentations only by the reader's own authors (Max 2026-11-20, calendar.presentation).
  const rows = C.tours(calendar.upcoming().filter((e) => isMine(e) || !C.presentation(e)));
  const until = C.addDays(C.kyivDay(), 14);
  const rank = (e) => (isMine(e) ? 0 : { author: 1, festival: 2, lecture: 2 }[e.kind] || 3);
  // Only what happens in the next few days: an event that runs 5 days or more (an exhibition, an advent
  // reading, a month's club) stays on /calendar (Max 2026-11-29, bot №99).
  const days = (e) => (e.ends ? (Date.parse(`${e.ends}T12:00:00Z`) - Date.parse(`${e.starts}T12:00:00Z`)) / 86400000 : 0);
  const pick = rows
    .filter((e) => e.starts <= until && days(e) < 4)
    .map((e, i) => ({ e, i }))
    .sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i)
    .slice(0, 3)
    .sort((a, b) => a.i - b.i)
    .map(({ e }) => calCard(req, e, mineSet));
  return { events: pick, total: rows.length };
}
// The places with 2+ upcoming events (calendar.venues, Max 2026-11-23: the place in a row leads to its events), a
// minute's cache: ~300 events, a few ms. placeOf(e) → { key, city, label, href } when its place has 2+ events.
let venueCache = null;
function venuesNow() {
  if (!venueCache || Date.now() - venueCache.at > 60000) venueCache = { at: Date.now(), v: calendarLib.venues(calendar.upcoming()) };
  return venueCache.v;
}
function placeOf(e) {
  if (e.stops?.length > 1) return null;
  const v = venuesNow();
  const g = v.list.get(`${e.city}\n${v.keyOf(e)}`);
  return g ? { ...g, href: `/calendar?city=${encodeURIComponent(g.city)}&place=${encodeURIComponent(g.key)}` } : null;
}
// A subscription's name, with its place's name when it has one.
const subName = (f) => calendarLib.subName({ ...f, placeName: f.place ? venuesNow().list.get(`${f.city}\n${f.place}`)?.label || "" : "" });
// An event as the pages show it: the reader's own books by its authors, its books as cards, its authors, who added it.
function calCard(req, e, mineSet) {
  const mine = !!mineSet && e.authors.some((a) => mineSet.has(a));
  return { ...e, venue: placeOf(e), mine: mine ? shelfBooksFor(req, e, mineSet) : null, bookCards: e.books.map((id) => store.book(id) && workFor(req, store.book(id))).filter(Boolean).slice(0, 3), authorLinks: e.authors.map((s) => store.authors?.bySlug.get(s)).filter(Boolean).slice(0, 3), byReader: e.by ? pub(auth.reader(e.by)) : null };
}
bg.every("overviews", 24 * 3600 * 1000, () => advice.sweep(), { db: store.db });
pages.setStats((id) => social.stats(id));
// The weekly letter (digest.js): Friday 9:30 Kyiv, to every reader who has not switched it off (Max,
// 2026-10-20: «Включаємо на всіх»); WEB_DIGEST_TO=owner limits it to the owner again.
const digest = new Digest({ store, auth, social, lists, club, libraries, events: calForLetter, site: SITE, ownerId: OWNER_ID, to: process.env.WEB_DIGEST_TO === "owner" ? "owner" : "all" });
// A letter to every reader about a new Club topic once someone answers it (clubmail.js, Max 2026-11-04).
const newsMail = new NewsMail({ store, auth, digest, site: SITE });
const clubMail = new ClubMail({ store, auth, club, digest, site: SITE, ownerId: OWNER_ID });
// Off from 2026-11-10, back since 2026-12-26 (Max).
bg.every("club-topic-mail", 5 * 60 * 1000, () => clubMail.run(), { db: store.db, first: 3 * 60 * 1000 });
if (bg.background) digest.schedule();
// «Ваш відгук став найкориснішим», and the day's limit for letters about a reader's own things (personalmail.js, Max 2026-12-29).
const personalMail = new (require("./personalmail").PersonalMail)({ store, auth, mailLog, noteLikes, digest, site: SITE });
bg.every("personal-mail", 30 * 60 * 1000, () => personalMail.run(), { db: store.db, first: 6 * 60 * 1000 });
// «Книжка з вашого «Хочу прочитати» тепер є» (wantmail.js): once a day, a letter of its own (Max, 2026-10-25).
const wantMail = new (require("./wantmail").WantMail)({ store, auth, digest, site: SITE, ownerId: OWNER_ID, to: process.env.WEB_WANTMAIL_TO === "owner" ? "owner" : "all" });
if (bg.background) wantMail.schedule();
// The newcomer's three letters after the welcome one (tipmail.js, Max 2026-12-29); off until he switches them on.
const tipMail = new (require("./tipmail").TipMail)({ store, auth, digest, site: SITE, ownerId: OWNER_ID });
if (bg.background) tipMail.schedule();
// Publishers' reading reports (reports.js, Max 2026-10-30): a letter with CSV on the 1st, 10:00 Kyiv, for last month.
const reports = new (require("./reports").Reports)({ db: store.db, auth, ownerEmail: () => process.env.WEB_NOTIFY_EMAIL || auth.reader(OWNER_ID)?.email || "" });
// The monthly letters are off (Max, 2026-11-04: «воно не пішло»); the reading counts still gather.
// if (bg.background) reports.schedule();
// The welcome letter right after sign-up (welcome-mail.js), while the owner has it switched on.
const welcomeMail = new WelcomeMail({ store, auth, site: SITE, ownerId: OWNER_ID });
pages.setReadersWithNote((id) => readersOf(id).filter((r) => r.entry.note));
const day = (iso) => ((iso = iso || store.shelvesFetched) ? new Date(iso).toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv" }) : "");
// A publisher in the lists: its newest books (the ones marked new first), how many there are and are new.
// A shelf's new books, newest first: a catalog appends its new books at its end (the free shelf does).
const newest = (items) => items.filter((it) => it.isNew).sort((a, b) => (b.seen || "").localeCompare(a.seen || ""));
function shelfSummary(req, shelf, n) {
  const items = visible(shelf);
  const fresh = newest(items);
  return { shelf, items: [...fresh, ...items.filter((it) => !it.isNew && it.cover)].slice(0, n), total: items.length, fresh: fresh.length, subscribed: store.subscribed(req.user?.id, shelf.id) };
}
// Each reader with their shelf in numbers, fullest first.
// How many readers have rated something and how many books have a rating (canonical works, kids' rows out):
// the head of /community and the homepage say it (Max 2026-12-22). Counted at most every 10 minutes.
let ratedKept = null;
function ratedTotals() {
  if (ratedKept && Date.now() - ratedKept.at < 10 * 60 * 1000) return ratedKept;
  const rated = social.all().filter((x) => x.entry.rating != null && !x.entry.kids);
  ratedKept = { at: Date.now(), readers: new Set(rated.map((x) => x.reader.id)).size, books: new Set(rated.map((x) => store.canonical(x.id))).size };
  return ratedKept;
}

// Everyone's shelf was built again for each visit, ~1 s of the main loop on production with 300 readers (2026-12-29): so
// a reader's numbers are kept until their entries change (store.readerV) or for five minutes, as social.all() does.
const shelfKept = new Map(); // reader id -> { v, loadV, at, ids, rated, count, read, thisYear }
function shelfNumbers(id, year) {
  const v = store.readerV.get(id) || 0;
  const had = shelfKept.get(id);
  if (had && had.v === v && had.loadV === store.loadV && Date.now() - had.at < 5 * 60 * 1000) return had;
  const rows = othersRows(store.library(id)).filter((x) => !x.kids);
  const read = rows.filter((r) => r.status === "read");
  const now = { v, loadV: store.loadV, at: Date.now(), ids: new Set(rows.map((r) => r.id)), rated: rows.some((r) => r.rating != null), count: rows.length, read: read.length, thisYear: read.filter((r) => r.year === year).length };
  shelfKept.set(id, now);
  return now;
}
function readerList() {
  const year = new Date().getFullYear();
  const readers = auth.readers().filter((r) => !r.review);
  if (shelfKept.size > readers.length) shelfKept.clear(); // someone deleted their account
  const notes = social.feed({ limit: Infinity, notes: true }); // all of them, newest first
  return readers
    .map((r) => ({ reader: pub(r), shelf: shelfNumbers(r.id, year) }))
    .filter((c) => c.shelf.rated) // no ratings yet: not listed (Max 2026-10-26)
    .sort((a, b) => b.shelf.count - a.shelf.count)
    .map(({ reader, shelf }) => {
      const newest = notes.find((x) => shelf.ids.has(x.id));
      const last = newest?.reader.id === reader.id ? newest : null;
      return { reader, star: activeStar.has(reader.id), now: nowFor(reader.id), count: shelf.count, read: shelf.read, thisYear: shelf.thisYear, note: last ? pages.inline(last.entry.note) : "", noteBook: last ? { id: store.canonical(last.id), go: pages.noteGo(reader.href, last.entry, store.book(last.id) || {}), title: last.book.title } : null };
    });
}

const followed = (req) => new Set(auth.following(req.user?.id));
app.get("/readers", (req, res) => res.redirect(301, "/community"));
// The readers' Telegram group via our own address, so letters link only to chytai.org.ua (Resend Insights:
// «Ensure link URLs match sending domain», 2026-11-08).
app.get("/telegram", (req, res) => res.redirect(302, require("./digest").TELEGRAM));
// «Книжкові події» (calendar.js): the list by days, ?city= one city, ?mine=1 the authors on one's own shelf.
app.get("/calendar", (req, res) => {
  const all = calendar.upcoming();
  const mineSet = req.user ? shelfAuthors(req.user.id) : null;
  const isMine = (e) => !!mineSet && e.authors.some((a) => mineSet.has(a));
  const city = String(req.query.city || "").slice(0, 40);
  const mine = !!req.query.mine && !!req.user;
  // ?q=: every word somewhere in the event, its authors' names or its books' titles.
  const query = String(req.query.q || "").trim().slice(0, 80);
  const words = norm(query).split(/\s+/).filter(Boolean);
  const hay = calHay;
  // ?kind= one kind of event (calendar.KINDS); no kind, no words and no «Мої автори» = the overview by kind (?all=1: the list).
  const kind = require("./calendar").KINDS.some((k) => k.key === req.query.kind) ? req.query.kind : "";
  // ?place= one place in the city (calendar.venues key, from a row's place link): all its events, presentations too.
  const place = city ? String(req.query.place || "").slice(0, 80) : "";
  const vs = venuesNow();
  const placeInfo = place ? vs.list.get(`${city}\n${place}`) || { key: place, label: place.split("|")[0] } : null;
  const matched = all.filter((e) => (!city || e.city === city) && (!place || vs.keyOf(e) === place) && (!mine || isMine(e)) && (!words.length || words.every((w) => hay(e).includes(w))));
  // Book presentations (Max 2026-11-20, «спам презентацій»): only in a search, under «Мої автори», by one's own
  // authors, at one place, or in their own list (?pres=1, a line under the list).
  const presOut = new Set(words.length || mine || place ? [] : matched.filter((e) => !isMine(e) && calendarLib.presentation(e)));
  const pres = !!req.query.pres && presOut.size > 0;
  const picked = matched.filter((e) => presOut.has(e) === pres);
  const presCount = pres ? 0 : calendarLib.tours([...presOut]).length;
  // One city: each of a tour's stops there stays a row of its own; otherwise a tour is one row (Max 2026-11-15).
  const rows = city ? picked : require("./calendar").tours(picked);
  const counts = { all: rows.length };
  for (const e of rows) if (e.kind) counts[e.kind] = (counts[e.kind] || 0) + 1;
  const events = kind ? rows.filter((e) => e.kind === kind) : rows;
  const withBooks = events.slice(0, 300).map((e) => calCard(req, e, mineSet));
  const choice = { kind, city, mine, q: query, place };
  // Nothing found for the words: the authors they name, or the authors of the books they name (a typo too), to follow
  // (Max 2026-11-16: authors only, never a book), and meanwhile the next meetings with authors (one's own first).
  let watch = null;
  if (query && !events.length) {
    const cand = watchCandidates(req, query);
    const soon = all.filter((e) => (e.kind === "author" && (isMine(e) || !calendarLib.presentation(e))) || e.kind === "festival").sort((a, b) => (isMine(b) ? 1 : 0) - (isMine(a) ? 1 : 0)).slice(0, 4).map((e) => calCard(req, e, mineSet));
    watch = { authors: cand.map((a) => ({ ...a, on: calendar.isWatching(req.user?.id, "author", a.slug) })), soon };
  }
  res.send(pages.calendarPage({ og: calendarOg(), user: req.user, events: withBooks, cities: calendar.cities(), city, mine, mineCount: mineSet ? all.filter(isMine).length : 0, owner: !!req.owner, query, kind, place: placeInfo, all: !!req.query.all || pres, pres, presCount, counts, total: rows.length, feed: calFeed(mine ? req.user.id : "", city, query, kind, place), subscribed: calendar.subscribed(req.user?.id, choice), subs: calendar.subs(req.user?.id).length, watch }));
});
// /calendar's link picture (Max 2026-12-02, variant В): a guest's count of events and cities (presentations out, a
// tour one event, «Онлайн» no city) and the books the clubs discuss first; ten minutes.
let calOgAt = null;
function calendarOg() {
  if (calOgAt && Date.now() - calOgAt.at < 10 * 60 * 1000) return calOgAt.card ? ogUrl("calendar", calOgAt.card) : "";
  const rows = calendarLib.tours(calendar.upcoming().filter((e) => !calendarLib.presentation(e)));
  const cities = new Set(rows.flatMap((e) => (e.stops || [e]).map((s) => s.city)).filter((c) => c && c !== "Онлайн"));
  const covers = [];
  for (const e of [...rows.filter((e) => e.kind === "club"), ...rows.filter((e) => e.kind !== "club")])
    for (const id of e.books) {
      const b = store.book(id) && ukWork(store.book(id));
      if (covers.length < 5 && b?.cover && !isRussian(b) && !covers.includes(b.cover)) covers.push(b.cover);
    }
  calOgAt = { at: Date.now(), card: covers.length >= 3 ? { total: rows.length, cities: cities.size, covers } : null };
  return calOgAt.card ? ogUrl("calendar", calOgAt.card) : "";
}
// The authors a search on /calendar names: one the words name (a typo forgiven: «Артр Дрон» → Артур Дронь), else the
// author of the books they name («Пісні про Бога і про війну» → Артур Дронь), at most 2, each with up to 4 covers
// (the book searched for first). → [{ slug, name, image, count, via, books: [{id, title, cover, href}] }]
function watchCandidates(req, q) {
  const r = searchAll(req, q);
  const out = [];
  const add = (a, via = "") => a?.slug && !out.some((x) => x.slug === a.slug) && out.push({ a: store.authors?.bySlug.get(a.slug) || a, via });
  (r.authors?.length ? r.authors : r.nearAuthors || []).slice(0, 2).forEach((a) => add(a));
  const found = [];
  for (const h of [...(r.hits || []), ...(r.near || [])]) {
    const b = store.book(store.canonical(h.book.id));
    if (b && !isRussian(b) && !found.some((x) => x.id === b.id)) found.push(b);
    if (found.length >= 3) break;
  }
  if (!out.length) for (const b of found.slice(0, 2)) for (const n of authors.splitAuthors(b.author)) add(store.authors?.byName(n), b.title);
  return out.slice(0, 2).map(({ a, via }) => {
    const mine = found.filter((b) => authors.splitAuthors(b.author).some((n) => store.authors?.byName(n)?.slug === a.slug));
    const ids = [...new Set([...mine.map((b) => b.id), ...(a.ids || []).map((id) => store.canonical(id))])];
    const books = ids.map((id) => store.book(id)).filter((b) => b && !isRussian(b) && b.cover).slice(0, 4);
    return { slug: a.slug, name: a.uk || a.name, image: a.image || "", count: a.ids?.length || 0, via, books: books.map((b) => ({ id: b.id, title: b.title, cover: b.cover, href: b.href || store.href(b.id) })) };
  });
}
// Every word of ?q= somewhere in the event, its authors' names or its books' titles.
function calHay(e) {
  return norm([e.title, e.sub, e.city, e.place, ...e.authors.map((a) => store.authors?.bySlug.get(a)?.name || ""), ...e.books.map((id) => store.book(id)?.title || "")].join(" "));
}
// One choice on /calendar ({ kind, city, mine, q }; mine = the authors on `reader`'s shelf) as upcoming events:
// the .ics feed and the Friday letter pick the way the page does.
function calPick(f, reader = "", events = calendar.upcoming()) {
  if (f.mine && !reader) return [];
  const mineSet = f.mine ? shelfAuthors(reader) : null;
  const words = norm(f.q || "").split(/\s+/).filter(Boolean);
  const place = f.city && f.place ? f.place : "";
  const keyOf = place ? venuesNow().keyOf : null;
  // Book presentations only for «Мої автори», words or a place (Max 2026-11-20), as on the page.
  return events.filter((e) => (!f.kind || e.kind === f.kind) && (!f.city || e.city === f.city) && (!place || keyOf(e) === place) && (!mineSet || e.authors.some((a) => mineSet.has(a))) && (!words.length || words.every((w) => calHay(e).includes(w))) && (mineSet || words.length || place || !calendarLib.presentation(e)));
}
const calHref = (f) => `/calendar${calendarLib.subKey(f) ? `?${calendarLib.subKey(f)}` : ""}`;
// «Підписатися» by e-mail (Max 2026-11-15, like a publisher's): the page's choice goes into the Friday letter.
// Turning one on switches that letter on too (a reader who asks for mail wants it).
app.post("/calendar/subscribe", signed, (req, res) => {
  const b = req.body || {};
  const f = { kind: calendarLib.KINDS.some((k) => k.key === b.kind) ? b.kind : "", city: String(b.city || "").slice(0, 40), mine: !!b.mine, q: String(b.q || "").trim().slice(0, 80), place: String(b.place || "").slice(0, 80) };
  const on = b.on === "1";
  calendar.subscribe(req.user.id, f, on);
  if (on && !digest.enabled(req.user.id)) {
    mailLog.switched("digest", req.user.id, false, true);
    digest.setEnabled(req.user.id, true);
  }
  res.redirect(303, calHref(f));
});
// A guest's «Підписатися» goes through sign-in to here (`/do/` skips /welcome): subscribed, back on the page.
app.get("/do/calendar-subscribe", signed, (req, res) => {
  const q = req.query || {};
  const f = { kind: calendarLib.KINDS.some((k) => k.key === q.kind) ? q.kind : "", city: String(q.city || "").slice(0, 40), mine: !!q.mine, q: String(q.q || "").trim().slice(0, 80), place: String(q.place || "").slice(0, 80) };
  calendar.subscribe(req.user.id, f, true);
  if (!digest.enabled(req.user.id)) {
    mailLog.switched("digest", req.user.id, false, true);
    digest.setEnabled(req.user.id, true);
  }
  res.redirect(calHref(f));
});
// The letter's «Відписатися від подій»: every event subscription of the reader, no sign-in (signed like the digest's).
app.get("/calendar/unsubscribe/:id/:token", (req, res) => {
  const reader = auth.reader(req.params.id);
  if (!reader || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Відписатися можна на сторінці подій.", user: req.user }));
  calendar.unsubscribeAll(reader.id);
  res.send(pages.messagePage({ title: "Події більше не приходитимуть", text: "Підписатися знову можна на сторінці подій, chytai.org.ua/calendar.", user: req.user }));
});
// The Friday letter's links (letters link only to chytai.org.ua): the event's own page.
app.get("/calendar/go/:id", (req, res) => {
  const e = calendar.one(req.params.id);
  res.redirect(302, e ? calendarLib.eventPath(e) : "/calendar");
});
// An event's own page, /calendar/<title>-<key> (Max 2026-11-15), and the same event as an .ics file for a phone's
// calendar. A corrected title keeps the key: the old address redirects. Hidden: only Max and who added it.
app.get(/^\/calendar\/(?:[^/]*-)?([0-9a-f]{8})(\.ics)?$/, (req, res) => {
  const e = calendar.byKey(req.params[0]);
  if (!e || (e.hidden && !(req.owner || (req.user && e.by === req.user.id)))) return res.status(404).send(pages.messagePage({ title: "Такої події немає", text: "Можливо, вона давно минула. Усі події на chytai.org.ua/calendar.", user: req.user }));
  const path = calendarLib.eventPath(e);
  if (req.params[1]) return res.set("Content-Type", "text/calendar; charset=utf-8").set("Content-Disposition", `inline; filename="chytai-${req.params[0]}.ics"`).set("Cache-Control", "public, max-age=1800").send(calendarLib.ics([e], { name: e.title, site: SITE }));
  if (decodeURIComponent(req.path) !== path) return res.redirect(301, path);
  const mineSet = req.user ? shelfAuthors(req.user.id) : null;
  const card = calCard(req, e, mineSet);
  // Its books with the reader's own status, «Хочу прочитати» when not on the shelf.
  const entries = req.user ? store.entriesOf(req.user.id) : {};
  const seen = new Set();
  const books = e.books
    .map((id) => store.book(id))
    .filter(Boolean)
    .map((b) => ({ book: workFor(req, b), entry: entries[b.id] || entries[store.canonical(b.id)] || null }))
    .filter((x) => x.book && !seen.has(x.book.href) && seen.add(x.book.href))
    .slice(0, 6);
  // A tour: all its stops (the same title without the city, the same link).
  const upcoming = calendar.upcoming();
  const stops = calendarLib.tours(upcoming).find((g) => g.stops?.some((s) => s.id === e.id))?.stops || [];
  // More: the same books or authors first, then the same kind in the same city, then the same city, two weeks on.
  const skip = new Set([e.id, ...stops.map((s) => s.id)]);
  const until = calendarLib.addDays(e.starts < calendarLib.kyivDay() ? calendarLib.kyivDay() : e.starts, 14);
  const rank = (x) => (x.books.some((b) => e.books.includes(b)) || x.authors.some((a) => e.authors.includes(a)) ? 0 : x.city === e.city && x.kind === e.kind ? 1 : x.city === e.city ? 2 : 9);
  const rel = calendarLib
    .tours(upcoming.filter((x) => !skip.has(x.id) && x.starts <= until))
    .map((x, i) => ({ x, i, r: rank(x) }))
    .filter((o) => o.r < 9 && (o.r === 0 || !calendarLib.presentation(o.x)))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, 4)
    .sort((a, b) => a.i - b.i)
    .map(({ x }) => calCard(req, x, mineSet));
  const city = e.city || "";
  const kindNow = rel.length && rel.every((x) => x.kind === e.kind) && e.kind;
  const relatedLabel = city === "Онлайн" ? "Ще онлайн" : city ? `Ще події · ${city}` : "Ще події";
  const relatedHref = `/calendar?${[kindNow ? `kind=${e.kind}` : "", city ? `city=${encodeURIComponent(city)}` : "", !kindNow ? "all=1" : ""].filter(Boolean).join("&")}`;
  // The link's picture: the head and the first book's cover (the one the page shows), else the day as a tile.
  const first = e.books.map((id) => store.book(id)).find(Boolean);
  const og = ogUrl("event", pages.eventOg(e, (first && ukWork(first)?.cover) || ""), (first && ukWork(first)?.cover) || "/icon.png");
  res.send(pages.eventPage({ og, e: card, user: req.user, owner: !!req.owner, books, stops, related: rel, relatedLabel, relatedHref, site: SITE, going: req.user ? calendar.isGoing(req.user.id, e.id) : false, goingCount: calendar.goingCount(e.id), remindOff: req.user ? calendar.remindOff(req.user.id) : false }));
});
// «Хочу піти» (Max 2026-11-16): the reader's mark, then back to the event with its calendar links open. A guest signs
// in and comes back already marked (/do/ skips /welcome).
app.post("/calendar/:id/going", signed, (req, res) => {
  const e = calendar.one(req.params.id);
  if (!e) return res.status(404).send("Немає такої події");
  calendar.going(req.user.id, e.id, req.body?.on === "1");
  res.redirect(303, calendarLib.eventPath(e));
});
app.get("/do/calendar-going", signed, (req, res) => {
  const e = calendar.one(String(req.query.id || ""));
  if (!e) return res.redirect("/calendar");
  calendar.going(req.user.id, e.id, true);
  res.redirect(calendarLib.eventPath(e));
});
// «Стежити за подіями автора» (Max 2026-11-16, authors only): on, or off; a guest signs in and comes back following.
const watchRef = (k, r) => (k === "author" && store.authors?.bySlug.get(r) ? r : "");
app.post("/calendar/watch", signed, (req, res) => {
  const k = String(req.body?.kind || "");
  const r = watchRef(k, String(req.body?.ref || ""));
  if (r) calendar.watch(req.user.id, k, r, req.body?.on === "1");
  res.redirect(303, safeNext(req.body?.back) || "/calendar");
});
app.get("/do/calendar-watch", signed, (req, res) => {
  const k = String(req.query.kind || "");
  const r = watchRef(k, String(req.query.ref || ""));
  if (r) calendar.watch(req.user.id, k, r, true);
  res.redirect(safeNext(req.query.back) || "/calendar");
});
// The letter's «Не стежити»: every author off at once (signed like the digest's, no sign-in).
const unwatch = (req, res) => {
  const reader = auth.reader(req.params.id);
  if (!reader || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Стежити можна перестати на сторінці подій.", user: req.user }));
  if (calendar.unwatchAll(reader.id)) mailLog.switched("calwatch", reader.id, true, false);
  res.send(pages.messagePage({ title: "Більше не стежимо", text: "Листів про нові події авторів більше не буде.", user: req.user }));
};
app.get("/calendar/unwatch/:id/:token", unwatch);
app.post("/calendar/unwatch/:id/:token", unwatch);
// The letter when an event with a followed author comes: hourly from 10:00 to 21:00 Kyiv, one letter a reader
// with every such event, within the day's cap for letters nobody asked for that very moment (mailLog.room).
const watchName = (w) => store.authors?.bySlug.get(w.ref)?.name || "";
async function calendarWatchMail() {
  const hour = Number(new Date().toLocaleString("en-GB", { timeZone: "Europe/Kyiv", hour: "2-digit", hour12: false }));
  if (hour < 10 || hour > 21) return false;
  let sent = 0;
  for (const [readerId, list] of calendar.dueWatch()) {
    const reader = auth.reader(readerId);
    if (!reader?.email) {
      calendar.watchSent(readerId, list.map((x) => x.event.id));
      continue;
    }
    if (!mailLog.room(reader.id)) continue;
    const off = `${SITE}/calendar/unwatch/${encodeURIComponent(reader.id)}/${digest.token(reader.id)}`;
    const when = (e) => [`${calendarLib.shortWhen(e)}${e.time ? `, ${e.time}` : ""}`, e.city, e.place].filter(Boolean).join(" · ");
    // A tour (one post, many cities and days: Артур Дронь's 22 stops) is one item with its stops in a line.
    const whyOf = new Map(list.map((x) => [x.event.id, x.why]));
    const items = calendarLib.tours(list.map((x) => x.event).sort((a, b) => (a.starts + a.time < b.starts + b.time ? -1 : 1))).map((g) => {
      const stops = g.stops || [g];
      return { event: g, stops, why: stops.flatMap((s) => whyOf.get(s.id) || []) };
    });
    const stopLine = (x) => {
      const shown = x.stops.slice(0, 10).map((s) => `${calendarLib.shortWhen(s)} ${s.city}`.trim());
      return `${shown.join(", ")}${x.stops.length > 10 ? ` і ще ${x.stops.length - 10}` : ""}`;
    };
    const whenOf = (x) => (x.stops.length > 1 ? stopLine(x) : when(x.event));
    const why = (x) => `Ви стежите за: ${[...new Set(x.why.map(watchName).filter(Boolean))].join(", ")}`;
    const l = letters.calwatch({ events: items.map((x) => ({ title: x.event.title, when: whenOf(x), why: why(x), href: calendarLib.eventPath(x.event) })), off, site: SITE });
    try {
      await auth.send(reader.email, l.subject, l.text, { kind: "calwatch", html: l.html, headers: l.headers });
      calendar.watchSent(readerId, list.map((x) => x.event.id));
      sent++;
    } catch (err) {
      console.error(`[calwatch] ${reader.id}: ${err.message}`);
    }
  }
  return sent ? { sent } : false;
}
bg.every("calendar-watch", 3600 * 1000, () => calendarWatchMail(), { db: store.db, first: 12 * 60 * 1000 });
// The reminder's «Не нагадувати»: no more letters the day before (signed like the digest's, no sign-in).
const remindSwitch = (req, res, on) => {
  const reader = auth.reader(req.params.id);
  if (!reader || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Нагадування вимикаються на сторінці події.", user: req.user }));
  mailLog.switched("calremind", reader.id, !calendar.remindOff(reader.id), on);
  calendar.setRemind(reader.id, on);
  res.send(pages.messagePage({ title: on ? "Нагадування увімкнено" : "Більше не нагадуватимемо", text: on ? "Лист прийде за день до події, на яку ви хочете піти." : "Листів за день до подій більше не буде. Увімкнути знову можна на сторінці будь-якої події.", user: req.user }));
};
app.get("/calendar/remind-off/:id/:token", (req, res) => remindSwitch(req, res, false));
app.post("/calendar/remind-off/:id/:token", (req, res) => remindSwitch(req, res, false));
app.post("/calendar/remind-on", signed, (req, res) => {
  if (calendar.remindOff(req.user.id)) mailLog.switched("calremind", req.user.id, false, true);
  calendar.setRemind(req.user.id, true);
  res.redirect(303, safeNext(req.body?.back) || "/calendar");
});
// The letter the day before (Max 2026-11-16: «нагадування на пошту за день»): from 10:00 Kyiv, one letter a reader
// with tomorrow's events they mean to go to; links only to chytai.org.ua (the event's page).
async function calendarReminders() {
  const hour = Number(new Date().toLocaleString("en-GB", { timeZone: "Europe/Kyiv", hour: "2-digit", hour12: false }));
  if (hour < 10) return false;
  let sent = 0;
  for (const [readerId, events] of calendar.dueReminders()) {
    const reader = auth.reader(readerId);
    if (!reader?.email) {
      calendar.reminded(readerId, events.map((e) => e.id));
      continue;
    }
    const off = `${SITE}/calendar/remind-off/${encodeURIComponent(reader.id)}/${digest.token(reader.id)}`;
    const l = letters.calremind({ events: events.map((e) => ({ title: e.title, when: [e.time ? `Завтра, ${e.time}` : "Завтра", e.city, e.place].filter(Boolean).join(" · "), href: calendarLib.eventPath(e) })), off, site: SITE });
    try {
      await auth.send(reader.email, l.subject, l.text, { kind: "calremind", html: l.html, headers: l.headers });
      calendar.reminded(readerId, events.map((e) => e.id));
      sent++;
    } catch (err) {
      console.error(`[calremind] ${reader.id}: ${err.message}`);
    }
  }
  return sent ? { sent } : false;
}
bg.every("calendar-remind", 3600 * 1000, () => calendarReminders(), { db: store.db, first: 10 * 60 * 1000 });
// The Friday letter's «Книжкові події» (digest.js): what the reader's subscriptions pick and starts within 9 days
// (to the Sunday after the next letter), plus later ones added since their last letter. A tour is one row.
function calForLetter(reader, since, now = new Date()) {
  const subs = calendar.subs(reader);
  if (!subs.length) return null;
  const until = calendarLib.addDays(calendarLib.kyivDay(now), 9);
  const picked = new Map();
  for (const f of subs) for (const e of calPick(f, reader)) if (e.starts <= until || (e.added || "") > since) picked.set(e.id, e);
  const events = calendarLib.tours([...picked.values()].sort((a, b) => (a.starts + a.time < b.starts + b.time ? -1 : 1)));
  return { events, names: subs.map(subName), href: subs.length === 1 ? calHref(subs[0]) : "/calendar?all=1" };
}
// «Підписатися» (Max 2026-11-15): the list as an iCalendar feed for a phone's calendar, with the same ?city= and ?q=;
// «Мої автори» goes by ?mine=<reader>.<key> (a calendar app has no cookie), the key signed with the reader secret.
const calKey = (id) => require("crypto").createHmac("sha256", readerSecret()).update(`cal:${id}`).digest("base64url").slice(0, 22);
function calFeed(reader, city, query, kind = "", place = "") {
  const qs = [kind ? `kind=${kind}` : "", city ? `city=${encodeURIComponent(city)}` : "", place && city ? `place=${encodeURIComponent(place)}` : "", reader ? `mine=${reader}.${calKey(reader)}` : "", query ? `q=${encodeURIComponent(query)}` : ""].filter(Boolean).join("&");
  return `${SITE}/calendar.ics${qs ? `?${qs}` : ""}`;
}
app.get("/calendar.ics", (req, res) => {
  const [rid, key] = String(req.query.mine || "").split(".");
  const reader = rid && key && key === calKey(rid) && auth.reader(rid) ? rid : "";
  if (req.query.mine && !reader) return res.status(404).send("Немає такого календаря.");
  const city = String(req.query.city || "").slice(0, 40);
  const kind = require("./calendar").KINDS.find((k) => k.key === req.query.kind);
  const place = String(req.query.place || "").slice(0, 80);
  const events = calPick({ kind: kind?.key || "", city, mine: !!reader, q: String(req.query.q || "").slice(0, 80), place }, reader);
  const name = ["Книжкові події", kind?.label, city, place && city ? venuesNow().list.get(`${city}\n${place}`)?.label || "" : "", reader ? "мої автори" : "", req.query.q ? String(req.query.q).slice(0, 40) : ""].filter(Boolean).join(" · ");
  res.set("Content-Type", "text/calendar; charset=utf-8").set("Cache-Control", `${reader ? "private" : "public"}, max-age=1800`).send(require("./calendar").ics(events, { name, site: SITE }));
});
// «Додати подію»: readers' events show at once; a guest's (no account, Max 2026-11-16) waits for Max on
// /admin/events, 3 a day per address. `site` is a field only robots fill: they get the thanks and nothing is kept.
const calGuest = (req) => ({ id: `guest:${require("crypto").createHash("sha1").update(`cal:${req.ip || ""}`).digest("hex").slice(0, 12)}`, guest: true });
app.get("/calendar/add", (req, res) => res.send(pages.calendarAddPage({ user: req.user })));
app.post("/calendar/add", (req, res) => {
  const b = req.body || {};
  const f = { title: b.title, url: b.url, starts: b.starts, ends: b.ends, time: b.time, city: b.city, place: b.place, sub: b.sub, contact: req.user ? "" : b.contact };
  const thanks = () => res.send(pages.messagePage({ title: "Дякуємо!", text: "Подія з’явиться в календарі, щойно ми її переглянемо.", user: req.user }));
  if (!req.user && b.site) return thanks();
  const r = calendar.add(req.user || calGuest(req), f);
  if (r.error) return res.status(400).send(pages.calendarAddPage({ user: req.user, values: f, error: r.error }));
  if (!req.user) {
    if (r.event) notifyOwner(`Подія від гостя: ${r.event.title}`, ["Гість (без акаунта) додав(ла) подію. Вона чекає на «Показати»:", "", r.event.title, `${r.event.starts}${r.event.time ? ` ${r.event.time}` : ""} · ${r.event.city}${r.event.place ? `, ${r.event.place}` : ""}`, r.event.url, ...(f.contact ? [`Пошта гостя: ${String(f.contact).trim()}`] : []), "", `${SITE}/admin/events#review`].join("\n"));
    return thanks();
  }
  // A new kind of thing readers write: Max hears of each one (CLAUDE.md).
  if (r.event && !req.owner) notifyOwner(`Нова подія: ${r.event.title}`, [`${req.user.name} (${SITE}/@${req.user.username}) додав(ла) подію в календар:`, "", r.event.title, `${r.event.starts}${r.event.time ? ` ${r.event.time}` : ""} · ${r.event.city}${r.event.place ? `, ${r.event.place}` : ""}`, r.event.url, "", `${SITE}/calendar`, "Сховати: кнопка «сховати» під подією на /calendar."].join("\n"));
  res.redirect(303, calendarLib.eventPath(calendar.one(r.id) || { id: r.id, title: f.title || "" }));
});
// «Заповнити з посилання»: what the event's page says (calendar.peek), 30 a day per reader or guest's address.
const peeks = new Map();
app.post("/api/calendar/peek", async (req, res) => {
  const day = new Date().toISOString().slice(0, 10);
  const k = `${day}:${req.user ? req.user.id : calGuest(req).id}`;
  if ((peeks.get(k) || 0) >= (req.user ? 30 : 10)) return res.status(429).json({ error: "Сьогодні вже досить." });
  if (peeks.size > 5000) peeks.clear();
  peeks.set(k, (peeks.get(k) || 0) + 1);
  try {
    res.json(await calendar.peek(String(req.body?.url || "").trim()));
  } catch (e) {
    res.json({ error: "Не вдалося прочитати цю сторінку. Заповніть самі." });
  }
});
// Max, or the reader who added it, hides an event.
app.post("/calendar/:id/hide", signed, (req, res) => {
  const e = calendar.one(req.params.id);
  if (!e || !(req.owner || e.by === req.user.id)) return res.status(403).send("Не можна.");
  calendar.hide(e.id);
  // A tour's other stops come along (its row hides them all).
  for (const id of [].concat(req.body?.also || []).slice(0, 30)) {
    const o = calendar.one(String(id));
    if (o && (req.owner || o.by === req.user.id)) calendar.hide(o.id);
  }
  res.redirect(303, "/calendar");
});
// Книгарня «Є»'s calendar: GET is a dry run in the jobs process (ask again for the answer, ?again=1 to rerun);
// POST {"on": true} / {"on": false} switches the daily run, only with Max's OK in the thread.
let yeDry = null;
app.get("/agent/calendar-ye", agentOk, (req, res) => {
  if (!yeDry || (req.query.again && yeDry.done)) {
    yeDry = { started: new Date().toISOString(), done: false };
    calendarJobs.yeDry().then((r) => Object.assign(yeDry, r, { done: true }), (e) => Object.assign(yeDry, { error: e.message, done: true }));
  }
  res.json(yeDry);
});
app.post("/agent/calendar-ye", agentOk, (req, res) => {
  if (typeof req.body?.on !== "boolean") return res.status(400).json({ error: '{"on": true|false}' });
  calendar.setMeta("calendar:ye", req.body.on ? "on" : "off");
  res.json({ on: req.body.on, last: JSON.parse(calendar.meta("calendar:ye:last") || "null") });
});
// Chytomo's calendar and the books events name: GET is a dry run in the jobs process (ask again for the answer,
// ?again=1 reruns); POST {"run": true} runs it now (writes events and books: only with Max's OK in the thread).
const calDry = {};
for (const [path, run, dry] of [["calendar-chytomo", "chytomo", "chytomoDry"], ["calendar-eventmate", "eventmate", "eventmateDry"], ["calendar-books", "books", "booksDry"]]) {
  app.get(`/agent/${path}`, agentOk, (req, res) => {
    if (!calDry[path] || (req.query.again && calDry[path].done)) {
      calDry[path] = { started: new Date().toISOString(), done: false };
      const box = calDry[path];
      calendarMore[dry]().then((r) => Object.assign(box, r, { done: true }), (e) => Object.assign(box, { error: e.message, done: true }));
    }
    res.json(calDry[path]);
  });
  app.post(`/agent/${path}`, agentOk, (req, res) => {
    if (!req.body?.run) return res.status(400).json({ error: "run: true" });
    calendarMore[run]().catch(() => {});
    res.json({ started: true });
  });
}
// MEGOGO's books we lack (megogofill.js): GET = what a run would add, by group, with samples (ask again for the
// answer, ?again=1 reruns; ?groups=a,b), its settings and last runs. POST {"run": true, "limit": 200, "groups": [...]}
// adds them now; {"on": true|false, "groups": [...]} sets the daily run. Both only with Max's OK in the thread.
let megogoDry = null;
app.get("/agent/megogo-fill", agentOk, (req, res) => {
  if (!megogoDry || (req.query.again && megogoDry.done)) {
    megogoDry = { started: new Date().toISOString(), done: false };
    const box = megogoDry;
    const groups = req.query.groups ? String(req.query.groups).split(",") : undefined;
    megogoFill.dry({ groups }).then((r) => Object.assign(box, r, { done: true }), (e) => Object.assign(box, { error: e.message, done: true }));
  }
  res.json({ settings: megogoFill.settings(), today: megogoFill.count(), log: JSON.parse(store.db.get("megogo:fill-log") || "[]").slice(0, 5), dry: megogoDry });
});
app.post("/agent/megogo-fill", agentOk, (req, res) => {
  const b = req.body || {};
  const groups = Array.isArray(b.groups) ? b.groups.filter((g) => require("./megogofill").GROUPS[g]) : undefined;
  if (b.run) {
    megogoFill.run({ byHand: true, limit: Math.min(Number(b.limit) || 200, 3000), groups }).catch(() => {});
    return res.json({ started: true });
  }
  if (typeof b.on !== "boolean" && !groups) return res.status(400).json({ error: '{"run": true} or {"on": true|false, "groups": [...]}' });
  res.json(megogoFill.set({ on: b.on, groups }));
});
// YouScan's webhook (youscan.js): the address with its key is in GET /agent/youscan; a wrong key is a 404.
const youscanKey = () => require("crypto").createHmac("sha256", readerSecret()).update("youscan").digest("base64url").slice(0, 24);
app.post("/api/youscan/:key", express.text({ type: (r) => !/json/i.test(r.headers["content-type"] || ""), limit: "1mb" }), (req, res) => {
  if (req.params.key !== youscanKey()) return res.status(404).end();
  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: "JSON" });
    }
  }
  try {
    res.json({ kept: youscan.take(body) });
  } catch (e) {
    errors.record("site", e, "POST /api/youscan");
    res.status(500).end();
  }
});
// What came in and what it made; ?dry=1 runs the last week's mentions through Haiku again without keeping anything
// (ask again for the answer; it spends calls, only with Max's OK); POST {"run": true} runs it now.
let youscanDry = null;
app.get("/agent/youscan", agentOk, (req, res) => {
  if (req.query.dry && (!youscanDry || (req.query.again && youscanDry.done))) {
    youscanDry = { started: new Date().toISOString(), done: false };
    youscan.run({ dry: true, max: 20 }).then((r) => Object.assign(youscanDry, r, { done: true }), (e) => Object.assign(youscanDry, { error: e.message, done: true }));
  }
  res.json({ hook: `${SITE}/api/youscan/${youscanKey()}`, ...youscan.status(), dry: youscanDry });
});
app.post("/agent/youscan", agentOk, (req, res) => {
  if (!req.body?.run) return res.status(400).json({ error: '{"run": true}' });
  youscan.run().catch(() => {});
  res.json({ started: true });
});
// Telegram channels (tgfeed.js): GET what is kept and how the last run went; POST {"run": true} runs it now.
app.get("/agent/tg", agentOk, (req, res) => res.json(tgFeed.status()));
app.post("/agent/tg", agentOk, async (req, res) => {
  // {"keep": "<channel>"}: back from quiet or left, and never pruned again.
  if (req.body?.keep) return res.json({ kept: await tgFeed.keepChannel(req.body.keep) });
  if (!req.body?.run) return res.status(400).json({ error: '{"run": true} or {"keep": "<channel>"}' });
  tgFeed.run().catch(() => {});
  res.json({ started: true });
});
// A channel's @name by its title (?q=words), through our account: for adding it to web/seed/tgchannels.json.
app.get("/agent/tg-find", agentOk, async (req, res) => {
  if (!req.query.q) return res.status(400).json({ error: "?q=" });
  try {
    res.json(await tgFeed.find(req.query.q));
  } catch (e) {
    res.status(500).json({ error: e.errorMessage || e.message });
  }
});
// New book channels from Telegram's «Similar Channels» (tgFeed.discover): GET starts a dry run (nothing is queued),
// ask again for the list, ?again=1 reruns. The real one runs weekly (tg-discover job); POST {"run":true} now.
let tgDiscover = null;
app.post("/agent/tg-discover", agentOk, (req, res) => {
  if (!req.body?.run) return res.status(400).json({ error: '{"run": true}' });
  tgFeed.setMeta("tg:discover-run", "");
  tgFeed.discoverWeekly().catch(() => {});
  res.json({ started: true });
});
app.get("/agent/tg-discover", agentOk, (req, res) => {
  if (!tgDiscover || (req.query.again && tgDiscover.done)) {
    tgDiscover = { started: new Date().toISOString(), done: false };
    tgFeed.discover({ dry: true }).then((r) => Object.assign(tgDiscover, r, { done: true }), (e) => Object.assign(tgDiscover, { error: e.errorMessage || e.message, done: true }));
  }
  res.json(tgDiscover);
});
// The events in the posts: GET is a dry run over the last ?days= (30) days, at most 200 Haiku calls, only with
// Max's OK in the thread (ask again for the answer, ?again=1 reruns); POST {"on": true|false} switches them into the
// calendar, only with Max's OK.
let tgDry = null;
app.get("/agent/tg-events", agentOk, (req, res) => {
  if (!tgDry || (req.query.again && tgDry.done)) {
    tgDry = { started: new Date().toISOString(), done: false };
    tgFeed.events({ dry: true, days: Math.min(+req.query.days || 30, 90), max: 200 }).then((r) => Object.assign(tgDry, r, { done: true }), (e) => Object.assign(tgDry, { error: e.message, done: true }));
  }
  res.json(tgDry);
});
// The heavy background schedules wait for this many hours (24 at most), 0 = go on now (jobs.js KEEP_GOING).
app.post("/agent/jobs-pause", agentOk, (req, res) => {
  const h = req.body?.hours;
  if (typeof h !== "number" || !(h >= 0 && h <= 24)) return res.status(400).json({ error: '{"hours": 0-24}' });
  store.db.set("jobs:pause-until", h ? new Date(Date.now() + h * 3600 * 1000).toISOString() : "");
  res.json({ until: store.db.get("jobs:pause-until") || null });
});
app.post("/agent/tg-events", agentOk, (req, res) => {
  if (typeof req.body?.on !== "boolean") return res.status(400).json({ error: '{"on": true|false}' });
  tgFeed.setMeta("tg:events", req.body.on ? "on" : "off");
  res.json({ on: req.body.on });
});
app.get("/community", (req, res) => {
  const readers = readerList();
  const all = social.all();
  const notes = req.query.show === "notes"; // «усі відгуки» on the homepage
  res.send(pages.readersPage({ user: req.user, club: club.mark(req.user?.id, club.index(20).rest.slice(0, 3)), notes, feed: social.feed(notes ? { limit: 40, notes } : { limit: 40, shelves: true }), readers, followed: followed(req), totals: { readers: ratedTotals().readers, rated: ratedTotals().books, notes: all.filter((x) => x.entry.note).length } }));
});

// «Корисно» under a reader's note: put or taken back; JSON for the page's script, a redirect without it.
app.post("/api/note-like/:username/:id", (req, res) => {
  const id = store.resolve(req.params.id);
  const back = id ? store.href(id) : "/community";
  const json = req.get("accept")?.includes("json");
  if (!req.user) return json ? res.status(401).json({ error: "Увійдіть." }) : res.redirect(303, `/login?next=${encodeURIComponent(back)}`);
  const author = auth.byUsername(req.params.username);
  const note = author && id && publicNote(store.entry(author.id, id)?.note || "");
  if (!note || author.id === req.user.id) return res.status(400).json({ error: "Не вдалося." });
  if (auth.tooMany(`note-likes:${req.user.id}`, 300)) return res.status(429).json({ error: "Забагато за годину." });
  const { n, mine } = noteLikes.toggle(author.id, id, req.user.id);
  if (json) return res.json({ n, mine });
  res.redirect(303, back);
});

// «Стежити» / «Стежу» on a reader's page: follow or unfollow them, then back to where it was pressed.
app.post("/api/follow/:username", signed, (req, res) => {
  const target = auth.byUsername(req.params.username);
  const on = target && auth.toggleFollow(req.user.id, target.id);
  if (on === null || !target) return res.status(404).send("Немає такого читача");
  if (on && auth.followMailDue(req.user.id, target.id)) followMail(req.user, target).catch((e) => console.log(`follow mail to @${target.username} failed: ${e.message}`));
  res.redirect(req.get("referer") || `/@${target.username}`);
});

// «X тепер стежить за вашою полицею» (Max, 2026-10-20): a short plain letter the first time someone
// follows a reader, with the follower's page and one click to stop such letters (the digest's signed link).
async function followMail(follower, target) {
  const off = `${SITE}/follow-mail/unsubscribe/${encodeURIComponent(target.id)}/${digest.token(target.id)}`;
  const l = letters.follow({ follower, off, site: SITE });
  if (personalMail.hold(target, "follow", l.subject, follower.href)) return;
  await auth.send(target.email, l.subject, l.text, { kind: "follow", html: l.html, headers: l.headers });
  console.log(`follow mail: @${follower.username} → @${target.username}`);
}
const followMailSwitch = (req, res, on) => {
  const reader = auth.reader(req.params.id);
  if (!reader || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Вимкнути листи можна в налаштуваннях.", user: req.user }));
  mailLog.switched("follow", reader.id, auth.followMailEnabled(reader.id), on);
  auth.setFollowMail(reader.id, on);
  if (req.method === "POST" && !req.body.page) return res.type("text").send("OK");
  res.send(pages.followMailPage({ on, action: `/follow-mail/${on ? "unsubscribe" : "resubscribe"}/${encodeURIComponent(reader.id)}/${req.params.token}`, user: req.user }));
};
app.get("/follow-mail/unsubscribe/:id/:token", (req, res) => followMailSwitch(req, res, false));
app.post("/follow-mail/unsubscribe/:id/:token", (req, res) => followMailSwitch(req, res, false));
app.post("/follow-mail/resubscribe/:id/:token", (req, res) => followMailSwitch(req, res, true));
const helpfulMailSwitch = (req, res, on) => {
  const reader = auth.reader(req.params.id);
  if (!reader || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Вимкнути листи можна в налаштуваннях.", user: req.user }));
  mailLog.switched("helpful", reader.id, personalMail.enabled(reader.id), on);
  personalMail.setEnabled(reader.id, on);
  if (req.method === "POST" && !req.body.page) return res.type("text").send("OK");
  res.send(pages.helpfulMailPage({ on, action: `/helpful-mail/${on ? "unsubscribe" : "resubscribe"}/${encodeURIComponent(reader.id)}/${req.params.token}`, user: req.user }));
};
app.get("/helpful-mail/unsubscribe/:id/:token", (req, res) => helpfulMailSwitch(req, res, false));
app.post("/helpful-mail/unsubscribe/:id/:token", (req, res) => helpfulMailSwitch(req, res, false));
app.post("/helpful-mail/resubscribe/:id/:token", (req, res) => helpfulMailSwitch(req, res, true));
const wantMailSwitch = (req, res, on) => {
  const reader = auth.reader(req.params.id);
  if (!reader || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Вимкнути листи можна в налаштуваннях.", user: req.user }));
  mailLog.switched("want", reader.id, wantMail.enabled(reader.id), on);
  wantMail.setEnabled(reader.id, on);
  if (req.method === "POST" && !req.body.page) return res.type("text").send("OK");
  res.send(pages.wantMailPage({ on, action: `/want-mail/${on ? "unsubscribe" : "resubscribe"}/${encodeURIComponent(reader.id)}/${req.params.token}`, user: req.user }));
};
app.get("/want-mail/unsubscribe/:id/:token", (req, res) => wantMailSwitch(req, res, false));
app.post("/want-mail/unsubscribe/:id/:token", (req, res) => wantMailSwitch(req, res, false));
app.post("/want-mail/resubscribe/:id/:token", (req, res) => wantMailSwitch(req, res, true));
const tipMailSwitch = (req, res, on) => {
  const reader = auth.reader(req.params.id);
  if (!reader || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Вимкнути листи можна в налаштуваннях.", user: req.user }));
  mailLog.switched("tips", reader.id, tipMail.enabled(reader.id), on);
  tipMail.setEnabled(reader.id, on);
  if (req.method === "POST" && !req.body.page) return res.type("text").send("OK");
  res.send(pages.tipMailPage({ on, action: `/tip-mail/${on ? "unsubscribe" : "resubscribe"}/${encodeURIComponent(reader.id)}/${req.params.token}`, user: req.user }));
};
app.get("/tip-mail/unsubscribe/:id/:token", (req, res) => tipMailSwitch(req, res, false));
app.post("/tip-mail/unsubscribe/:id/:token", (req, res) => tipMailSwitch(req, res, false));
app.post("/tip-mail/resubscribe/:id/:token", (req, res) => tipMailSwitch(req, res, true));
// The owner's look at it: what a reader would get now (?reader=<username>), and the last run.
app.get("/want-mail/preview", owner, (req, res) => {
  const reader = req.query.reader ? auth.byUsername(req.query.reader) : auth.reader(req.user.id);
  if (!reader) return res.status(404).type("text").send("Немає такого читача");
  const l = wantMail.preview(reader);
  res.type("text").send(l ? `Тема: ${l.subject}\n\n${l.text}` : `Для @${reader.username} зараз нічого нового (або ще не було першої перевірки).\nОстанній запуск: ${store.db.get("wantmail:last") || "ще не було"}`);
});

// «Є у ваших» on one's own «Хочу прочитати» (places.js, Max 2026-11-28): each wanted book that one's own shop has in
// stock now or one's own branch holds (the libraries' cache only; the books not asked yet are asked in the background,
// as for the reader), as one line: row id -> { shops: [{name, price, url}], libs: [{branch, state, url}] }.
function yoursOf(readerId, rows) {
  const pl = places.get(store.db, readerId);
  if (!pl || (!pl.shops.length && !pl.libs.length && !pl.formats.length)) return null;
  const out = new Map();
  const libBooks = [];
  const price = (e) => Number(String(e.price || "").replace(/[^\d]/g, "")) || Infinity;
  for (const r of rows) {
    if (r.status !== "want" || r.kids) continue;
    const shops = [];
    // «Формати» alone = any shop with the book in one of them (Max 2026-11-28, variant Б).
    if (pl.shops.length || pl.formats.length) {
      const b = store.bookPage(r.id);
      const w = b && withShops(b);
      const eds = w ? w.shops || w.editions || [] : [];
      for (const e of eds.filter((e) => e.status === "є" && !e.adapted && e.links?.[0]?.url && (!pl.shops.length || pl.shops.includes(e.shelf?.name)) && places.fits(e, pl.formats)).sort((a, b) => price(a) - price(b)))
        if (!shops.some((x) => x.name === e.shelf.name)) shops.push({ name: e.shelf.name, price: e.price || "", url: e.links[0].url });
    }
    let libs = [];
    if (pl.libs.length) {
      const lb = store.book(store.resolve(r.id) || r.id);
      if (lb) libBooks.push(lb), (libs = libraries.picked(store.db, lb, pl.libs).filter((l) => l.state !== "out" && l.state !== "queue"));
    }
    if (shops.length || libs.length) out.set(r.id, { shops, libs });
  }
  if (libBooks.length) libraries.fill(store.db, libBooks, pl.libs, { log: console.log });
  return out;
}
function libraryRows(reader, as = (rows) => rows) {
  const rows = as(store.library(reader));
  let prev;
  for (const r of rows) {
    r._prevYear = prev;
    prev = r.year ?? null;
    r.series = store.seriesOf(r.id); // pages.foldSeries folds a series' volumes into one row
  }
  return rows;
}
// A shelf as others see it: a Russian edition is shown as the Ukrainian book, when we know which (store.ukTwin); once,
// when the reader has both. One with no Ukrainian book is seen only by its reader.
function othersRows(rows) {
  const has = new Set(rows.map((r) => store.canonical(r.id)));
  return rows.flatMap((r) => {
    if (!isRussian(r.book)) return [r];
    const twin = store.ukTwin(r.id);
    if (!twin || has.has(twin.id)) return [];
    has.add(twin.id);
    return [{ ...r, id: twin.id, book: twin }];
  });
}
// /@<username> is a reader's shelf: their own (with «змінити», recommendations, «+ Додати книжку») when
// they open it, the public one for everyone else and with ?public. /me is a shortcut to your own
// (Max, 2026-10-20: one address for a shelf, so the one in the address bar can be shared).
// ?rest: the rest of a long list, which app.js fetches after the page opens (pages.twoParts); not a page for search.
const restPart = (req, res) => ("rest" in req.query ? (res.set("X-Robots-Tag", "noindex"), "rest") : "");
app.get("/me", signed, (req, res) => res.redirect(req.user.href));
// «Попросити книжку» on another reader's shelf: for the owner only for now (Max, 2026-11-08).
app.get("/@:username", (req, res) => {
  const reader = pub(auth.byUsername(req.params.username));
  if (!reader) return res.status(404).send(pages.messagePage({ title: "Немає такого читача", text: "", user: req.user }));
  if (reader.username !== req.params.username) return res.redirect(301, reader.href);
  const own = req.user?.id === reader.id && !("public" in req.query);
  const rows = own ? libraryRows(reader.id) : libraryRows(reader.id, othersRows);
  const follows = { followers: auth.followers(reader.id).map((id) => pub(auth.reader(id))).filter(Boolean), following: auth.following(reader.id).map((id) => pub(auth.reader(id))).filter(Boolean) };
  // The profile is the reader's own stats and books; recommendations live on other pages (Max, 2026-10-23).
  const theirLists = lists.of(reader.id).filter((l) => own || (l.count && !l.draft));
  const part = restPart(req, res);
  const favN = own && !part ? lists.favOffer(reader.id) : 0;
  const favOffer = favN ? { n: favN, books: fanBooks(lists.favBooks(reader.id).map((id) => ({ id, book: store.book(id) })), 4) } : null;
  if (own) return res.send(pages.libraryPage({ about: auth.aboutOf(reader.id), star: activeStar.has(reader.id), yours: yoursOf(reader.id, rows), part, favOffer, clubTopics: club.mark(req.user.id, club.of(reader.id, 5)), lists: theirLists, savedLists: lists.savedBy(reader.id), rows, user: req.user, reader: req.user, own: true, follows, now: nowFor(reader.id, { own: true }), diary: true }));
  // Others don't see the parts of notes written in Russian (store.publicNote, Max 2026-11-23).
  // Nor anyone's private note («Для себе»).
  const shown = rows.map((r) => (r.memo || (r.note && publicNote(r.note) !== r.note) ? (({ memo, ...x }) => ({ ...x, note: publicNote(r.note || "") }))(r) : r));
  const bio = auth.aboutOf(reader.id);
  if (bio) bio.text = publicNote(bio.text);
  // The link's picture: the statistics page's (Max 2026-12-02).
  const card = part ? null : statsCard(reader, othersRows(store.library(reader.id)));
  const og = card ? `/og/stats/${encodeURIComponent(reader.username)}.jpg?v=${listImage.statsName(card).slice(1, 9)}` : "";
  res.send(pages.libraryPage({ about: bio, star: activeStar.has(reader.id), og, part, clubTopics: club.of(reader.id, 5), lists: theirLists, rows: shown, user: req.user, reader, now: nowFor(reader.id), mineIds: req.user && req.user.id !== reader.id ? store.inLibrary(req.user.id) : null, mineDirect: req.user ? new Set(Object.keys(store.entriesOf(req.user.id))) : null, following: auth.follows(req.user?.id, reader.id), follows, diary: diaryShown(reader.id) }));
});
// «Статистика» of a shelf (pages.statsPage): open like the shelf itself; ?year= picks the year.
app.get("/@:username/stats", (req, res) => {
  const reader = pub(auth.byUsername(req.params.username));
  if (!reader) return res.status(404).send(pages.messagePage({ title: "Немає такого читача", text: "", user: req.user }));
  if (reader.username !== req.params.username) return res.redirect(301, `${reader.href}/stats`);
  const all = store.library(reader.id);
  const rows = (req.user?.id === reader.id ? all : othersRows(all)).map((r) => ({ ...r, series: store.seriesOf(r.id) }));
  const year = Number(req.query.year) || new Date().getFullYear();
  const card = statsCard(reader, othersRows(all));
  res.send(pages.statsPage({ user: req.user, reader, own: req.user?.id === reader.id, rows, year, og: card ? `/og/stats/${encodeURIComponent(reader.username)}.jpg?v=${listImage.statsName(card).slice(1, 9)}` : "" }));
});
// The link's picture of a statistics page (Max 2026-11-24): «Статистика читання», the name and the «За всі роки»
// numbers; made once per those (listimage.js, gone after 30 days unused).
function statsCard(reader, rows) {
  const numbers = pages.statsAll(rows);
  return numbers[0][0] === "0" ? null : { name: reader.name, nick: reader.username, numbers };
}
app.get("/og/stats/:username.jpg", async (req, res) => {
  const reader = pub(auth.byUsername(req.params.username));
  if (!reader) return res.status(404).end();
  const card = statsCard(reader, othersRows(store.library(reader.id)));
  const file = card && (await listImage.statsFile(card).catch(() => null));
  if (!file) return res.redirect(302, "/icon.png");
  res.set("Cache-Control", "public, max-age=86400").type("image/jpeg").sendFile(file);
});
// ---- «Списки» (lists.js): /@<username>/list/<slug>, /lists, and what the author does with a list ----
app.get("/@:username/list/:slug", (req, res) => {
  const reader = pub(auth.byUsername(req.params.username));
  const list = reader && lists.bySlug(reader.id, req.params.slug);
  if (!list || (list.draft && req.user?.id !== reader.id)) return res.status(404).send(pages.messagePage({ title: "Немає такого списку", text: "", user: req.user }));
  if (reader.username !== req.params.username) return res.redirect(301, list.href);
  const own = req.user?.id === reader.id;
  if (own && list.fav === 1) lists.syncFav(reader.id); // already in step through the hook; this catches merged books
  // Free-shelf books get a quiet «є в Читалці» in their row (usability review 2026-10-28: «Розстріляне відродження»).
  // «Скільки з них я вже прочитав» (Max, 2026-11-09): the reader's own status in each row and a count on top.
  const mine = req.user ? store.inLibrary(req.user.id) : null;
  // «Мої фаворити»: a book without a line of its own shows its author's note from the shelf (design E, Max 2026-11-13).
  const shelfNotes = list.fav ? new Map(Object.entries(store.entriesOf(reader.id) || {}).map(([b, e]) => [store.canonical(b), own ? e.note : publicNote(e.note)]).filter(([, n]) => n)) : null;
  const items = lists.items(list.id, { own }).map((x) => ({ ...x, shelfNote: (!x.why && shelfNotes?.get(x.id)) || "", free: !!freeFileFor(store.bookPage(x.id)), mine: mine?.get(x.id)?.status || (mine && store.readLater(mine, x.id) ? "read" : "") }));
  const q = own ? String(req.query.add || "").trim().slice(0, 100) : "";
  const inList = own && q ? lists.ids(list.id) : null;
  const find = q ? { q, hits: searchHits(req, q).slice(0, 8).map((h) => ({ book: h.book, in: inList.has(store.canonical(h.book.id)) })) } : null;
  // An editorial list shows the site's other ones, not its author's own (Max's name stays off «Добірка Chytai»).
  const more = lists.of(reader.id).filter((l) => l.id !== list.id && (own || (l.count && !l.draft)) && (own || l.editorial === list.editorial)).slice(0, 5);
  const comments = lists.comments(list.id);
  const og = list.image ? list.image : ogCovers(items).length ? `/og/list/${encodeURIComponent(list.id)}.jpg?v=${listImage.name(ogCovers(items)).slice(0, 8)}` : "";
  res.send(pages.listPage({ list: { ...list, count: items.length }, items, progress: !!mine && !(own && list.fav), user: req.user, own, owner: req.owner, saved: lists.saved(req.user?.id, list.id), more, similar: lists.similar(list), find, og, comments, commentLinks: mentioned(...comments.map((c) => c.text)), commentError: String(req.query.comment_error || "").slice(0, 200), quiz: list.draft ? null : quizLink(req, "list", list.id) }));
});
const ogCovers = (items) => fanBooks(items, 5).map((b) => b.cover);
// The picture a list's link shows in Telegram, Facebook and the rest: made of its first covers once, then kept.
app.get("/og/list/:id.jpg", async (req, res) => {
  const l = lists.get(req.params.id);
  if (!l || l.draft) return res.status(404).end();
  const covers = ogCovers(lists.items(l.id));
  const file = await listImage.file(covers).catch(() => null);
  if (!file) return res.redirect(302, covers[0] || "/icon.png");
  res.set("Cache-Control", "public, max-age=86400").type("image/jpeg").sendFile(file);
});
app.get("/lists", (req, res) => {
  const tab = ["new", "saved", "mine"].includes(req.query.tab) && (req.user || req.query.tab === "new") ? req.query.tab : "popular";
  // Others' lists of one or two books («Random · 1 книжка») stay on their readers' pages (usability review 2026-10-28).
  const shown = tab === "saved" ? lists.savedBy(req.user.id) : tab === "mine" ? lists.of(req.user.id) : lists.all({ sort: tab }).filter((l) => l.editorial || l.count >= 3);
  res.send(pages.listsPage({ user: req.user, tab, lists: shown.map(withCovers), savedCount: req.user ? lists.savedBy(req.user.id).length : 0 }));
});
// The author's own list, or 404 for anyone else.
const myList = (req, res, next) => {
  const l = lists.get(req.params.id);
  if (!l || l.reader.id !== req.user.id) return res.status(404).send(pages.messagePage({ title: "Немає такого списку", text: "", user: req.user }));
  req.list = l;
  next();
};
const bookParam = (req) => store.canonical(store.resolve(String(req.body.book || "")) || "");
// A new list; from a book's «Додати до списку…» it starts with that book and the page stays where it was.
app.post("/api/lists", signed, (req, res) => {
  if (auth.tooMany(`lists:${req.user.id}`, 30)) return res.status(429).send(pages.messagePage({ title: "Забагато нових списків за годину", text: "Спробуйте трохи згодом.", user: req.user }));
  const l = lists.create(req.user.id, { title: req.body.title, note: req.body.note, draft: true });
  if (!l) return res.redirect(req.get("referer") || "/lists");
  const id = bookParam(req);
  if (id && store.book(id)) {
    lists.add(l.id, id);
    return res.redirect(303, store.href(id));
  }
  res.redirect(303, l.href);
});
// «Мої фаворити» (lists.js): «Зібрати» makes the list and opens it; «Не треба» stops the offer.
app.post("/api/lists/favorites", signed, (req, res) => {
  if (req.body.no) return lists.favNo(req.user.id), res.redirect(303, req.user.href);
  if (!lists.favOf(req.user.id) && !lists.favOffer(req.user.id)) return res.redirect(303, req.user.href);
  res.redirect(303, lists.makeFav(req.user.id).href);
});
// «Добірка Chytai» is the owner's switch (the form shows it only to him). «Чернетка» is the author's.
app.post("/api/lists/:id", signed, myList, (req, res) => {
  const l = lists.edit(req.list.id, { title: req.body.title, note: req.body.note, source: req.body.source ?? "", editorial: req.owner && req.body.ed_shown ? req.body.editorial === "1" : undefined, draft: req.body.dr_shown ? req.body.draft === "1" : undefined, fav: req.body.fav });
  if (req.list.draft && !l.draft) published(req, l);
  res.redirect(303, l.href);
});
// The owner puts a reader's list on the homepage or takes it off.
app.post("/api/lists/:id/home", signed, (req, res) => {
  const l = lists.get(req.params.id);
  if (!req.owner || !l) return res.status(404).send(pages.messagePage({ title: "Немає такого списку", text: "", user: req.user }));
  lists.setHome(l.id, req.body.on === "1");
  res.redirect(303, l.href);
});
app.post("/api/lists/:id/publish", signed, myList, (req, res) => {
  const l = lists.edit(req.list.id, { draft: false });
  if (req.list.draft) published(req, l);
  res.redirect(303, l.href);
});
// Readers' own content mails Max (2026-10-28: «надсилай мені листа коли хтось створює список»): a list when it is
// published, since a new one starts as a draft.
const published = (req, l) => !req.owner && notifyOwner(`Новий список: ${l.title}`, [`${req.user.name} (${SITE}/@${req.user.username}) опублікував(ла) список «${l.title}».`, "", `${SITE}${l.href}`].join("\n"));
// The picture on top of a list, from the author's computer: kept here, made no wider than 1600 px.
app.post("/api/lists/:id/image", signed, myList, express.raw({ type: "image/*", limit: "15mb" }), async (req, res) => {
  // 20 pictures a day per reader: each one stays on the disk (security review 2026-11-04).
  if (!req.owner && auth.tooMany(`list-image:${req.user.id}`, 20, 24 * 3600 * 1000)) return res.status(429).json({ error: "Забагато картинок за день. Спробуйте завтра." });
  const ext = COVER_TYPES[String(req.get("content-type") || "").split(";")[0].trim()];
  if (!ext || !Buffer.isBuffer(req.body) || req.body.length < 500) return res.status(400).json({ error: "Потрібна картинка: jpg, png або webp." });
  const hash = require("crypto").createHash("sha1").update(req.body).digest("hex").slice(0, 20);
  const src = path.join(COVERS, `${hash}.src.${ext}`);
  const name = `${hash}.jpg`;
  try {
    fs.writeFileSync(src, req.body);
    await new Promise((ok, fail) => require("child_process").execFile("nice", ["-n", "10", "vipsthumbnail", src, "--size", "1600x>", "-o", `${path.join(COVERS, name)}[Q=82,strip]`], { timeout: 30000 }, (e, _o, err) => (e ? fail(new Error(String(err || e.message).trim().split("\n")[0])) : ok())));
  } catch (e) {
    console.log(`list image: ${e.message}`);
    return res.status(400).json({ error: "Не вдалося прочитати картинку." });
  } finally {
    fs.rmSync(src, { force: true });
  }
  lists.setImage(req.list.id, `/covers/${name}`);
  res.json({ url: `/covers/${name}` });
});
app.post("/api/lists/:id/image/remove", signed, myList, (req, res) => (lists.setImage(req.list.id, ""), res.redirect(303, req.list.href)));
// «Клуб Chytai»: a signed-in reader's words under a list.
app.post("/api/lists/:id/comments", signed, (req, res) => {
  const l = lists.get(req.params.id);
  if (!l || (l.draft && l.reader.id !== req.user.id)) return res.status(404).send(pages.messagePage({ title: "Немає такого списку", text: "", user: req.user }));
  const back = (err) => res.redirect(303, `${l.href}${err ? `?comment_error=${encodeURIComponent(err)}` : ""}#club`);
  if (auth.tooMany(`comments:${req.user.id}`, 10)) return back("Забагато за годину. Спробуйте трохи згодом.");
  const id = lists.addComment(l.id, req.user.id, req.body.text);
  if (!id && String(req.body.text || "").trim()) return back("На сьогодні досить, завтра можна знову.");
  const mailed = id ? mentionMails(req, req.body.text, { where: `під списком «${l.title}»`, href: `${l.href}#c-${id}` }) : new Set();
  if (id && !req.owner && !mailed.has(OWNER_ID)) notifyOwner(`Коментар у Клубі: ${l.title}`, [`${req.user.name} (${SITE}/@${req.user.username}) під списком «${l.title}»:`, "", String(req.body.text).trim().slice(0, 1000), "", `${SITE}${l.href}#club`, `Усі коментарі: ${SITE}/admin/comments`].join("\n"));
  back("");
});
// One's own words change (only the author's: nobody edits another's words).
app.post("/api/lists/comments/:cid/edit", signed, (req, res) => {
  const c = lists.comment(req.params.cid);
  const l = c && lists.get(c.list);
  if (!c || !l) return res.redirect(303, "/lists");
  if (c.reader !== req.user.id) return res.status(403).send(pages.messagePage({ title: "Це не ваш коментар", text: "", user: req.user }));
  if (lists.editComment(c.id, req.body.text)) mentionMails(req, req.body.text, { where: `під списком «${l.title}»`, href: `${l.href}#c-${c.id}`, before: c.text });
  res.redirect(303, `${l.href}#c-${c.id}`);
});
// Only the owner takes words away for now (Max, 2026-11-03: readers don't delete theirs or others').
app.post("/api/lists/comments/:cid/delete", signed, (req, res) => {
  const c = lists.comment(req.params.cid);
  const l = c && lists.get(c.list);
  if (!c || !l) return res.redirect(303, req.get("referer") || "/lists");
  if (!req.owner) return res.status(403).send(pages.messagePage({ title: "Це не ваш коментар", text: "", user: req.user }));
  lists.dropComment(c.id);
  res.redirect(303, req.body.back === "admin" ? "/admin/comments" : `${l.href}#club`);
});
// ---- «Клуб Chytai» (club.js): /club, its topics and replies ----
// «@username» in a Club text mails that reader (Max, 2026-11-01: «тегаєш Марінку, і їй приходить імейл»): not oneself,
// not a reader who switched these letters off, at most 5 a hour from one reader to another.
// Over the day's limit a letter waits for the summary (personalmail.js), here and in replyMails.
// `before`: the words as they were (an edit), whose readers already got their letter.
const oneLine = (text) => ((s) => (s.length > 200 ? s.slice(0, 200).replace(/\s+\S*$/, "") + "…" : s))(String(text).replace(/\s+/g, " ").trim());
function mentionMails(req, text, { where, href, before = "" }) {
  const mentioned = verbs.past(req.user, "згада", "згадав(ла)");
  const mailed = new Set();
  const had = new Set(mentionsIn(before));
  for (const u of mentionsIn(text).filter((u) => !had.has(u)).slice(0, 10)) {
    const r = auth.byUsername(u);
    if (!r || r.id === req.user.id || !r.email || r.mention_mail === 0 || auth.tooMany(`mention:${req.user.id}:${r.id}`, 5)) continue;
    mailed.add(r.id);
    if (personalMail.hold(r, "mention", `${req.user.name} ${mentioned} вас ${where}: ${oneLine(text)}`, href)) continue;
    const off = `${SITE}/mention-mail/unsubscribe/${encodeURIComponent(r.id)}/${digest.token(r.id)}`;
    const l = letters.mention({ by: req.user, mentioned, where, said: text, href, off, site: SITE });
    auth
      .send(r.email, l.subject, l.text, { kind: "mention", html: l.html, headers: l.headers })
      .then(() => console.log(`mention mail: @${req.user.username} → @${r.username}`))
      .catch((e) => console.log(`mention mail to @${r.username} failed: ${e.message}`));
  }
  return mailed;
}
// «Нова відповідь у темі»: each answer goes to everyone following the topic (club.watchers: its author and who answered),
// except the writer and those just mailed about a mention in it (Max, 2026-11-01: «на кожне повідомлення в треді»).
function replyMails(req, t, postId, text, skip = new Set()) {
  const mailed = new Set(skip);
  for (const id of club.watchers(t.id)) {
    const r = auth.reader(id);
    if (!r || r.id === req.user.id || skip.has(r.id) || !r.email || r.club_mail === 0) continue;
    mailed.add(r.id);
    if (personalMail.hold(r, "club", `${req.user.name} у темі «${t.title}»: ${oneLine(text)}`, `${t.href}#p-${postId}`)) continue;
    const off = `${SITE}/club-mail/unwatch/${encodeURIComponent(t.id)}/${encodeURIComponent(r.id)}/${digest.token(r.id)}`;
    const l = letters.club({ by: req.user, topic: t, said: text, href: `${t.href}#p-${postId}`, off, site: SITE });
    auth
      .send(r.email, l.subject, l.text, { kind: "club", html: l.html, headers: l.headers })
      .then(() => console.log(`club mail: «${t.title}» → @${r.username}`))
      .catch((e) => console.log(`club mail to @${r.username} failed: ${e.message}`));
  }
  return mailed;
}
// The letter's «не стежити»: this topic only; the settings switch all of them off.
const clubUnwatch = (req, res) => {
  const reader = auth.reader(req.params.reader);
  const t = club.topic(req.params.topic);
  if (!reader || !t || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Вимкнути листи можна в налаштуваннях.", user: req.user }));
  mailLog.switched("club", reader.id, club.watching(reader.id, t.id), false);
  club.setWatch(reader.id, t.id, false);
  if (req.method === "POST" && !req.body?.page) return res.type("text").send("OK");
  res.send(pages.messagePage({ title: "Більше не надсилатимемо листів про цю тему", text: `«${t.title}». Увімкнути знову можна галочкою в темі.`, user: req.user }));
};
// The new-topic letter's «не надсилати»: those letters only.
const topicMailOff = (req, res) => {
  const reader = auth.reader(req.params.reader);
  if (!reader || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Вимкнути листи можна в налаштуваннях.", user: req.user }));
  mailLog.switched("club-topic", reader.id, clubMail.enabled(reader.id), false);
  clubMail.setEnabled(reader.id, false);
  if (req.method === "POST" && !req.body?.page) return res.type("text").send("OK");
  res.send(pages.messagePage({ title: "Більше не надсилатимемо листів про нові теми Клубу", text: "Увімкнути знову можна в налаштуваннях листів.", user: req.user }));
};
app.get("/club-mail/topics/off/:reader/:token", topicMailOff);
app.post("/club-mail/topics/off/:reader/:token", topicMailOff);
app.get("/club-mail/unwatch/:topic/:reader/:token", clubUnwatch);
app.post("/club-mail/unwatch/:topic/:reader/:token", clubUnwatch);
const mentionMailSwitch = (req, res, on) => {
  const reader = auth.reader(req.params.id);
  if (!reader || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Вимкнути листи можна в налаштуваннях.", user: req.user }));
  mailLog.switched("mention", reader.id, auth.mentionMailEnabled(reader.id), on);
  auth.setMentionMail(reader.id, on);
  if (req.method === "POST" && !req.body.page) return res.type("text").send("OK");
  res.send(pages.messagePage({ title: on ? "Листи про згадки знову ввімкнено" : "Більше не надсилатимемо листів про згадки", text: "Змінити можна в налаштуваннях листів.", user: req.user }));
};
app.get("/mention-mail/unsubscribe/:id/:token", (req, res) => mentionMailSwitch(req, res, false));
app.post("/mention-mail/unsubscribe/:id/:token", (req, res) => mentionMailSwitch(req, res, false));
// The readers a Club text names, for linking them: username -> their page.
// …and the books it names (#slug), under "#slug": { href, title, author, cover }.
const mentioned = (...texts) => ({
  ...Object.fromEntries(texts.flatMap((t) => mentionsIn(t)).map((u) => [u, pub(auth.byUsername(u))]).filter(([, r]) => r).map(([u, r]) => [u, r.href])),
  ...Object.fromEntries(
    [...new Set(texts.flatMap((t) => bookTagsIn(t)))]
      .map((slug) => [slug, store.resolve(slug)])
      .filter(([, id]) => id)
      .map(([slug, id]) => {
        const b = store.bookPage(store.canonical(id));
        return [`#${slug}`, { href: b.href, title: b.title, author: b.author || "", cover: b.cover || "" }];
      }),
  ),
});

// The reader's «Клуб» tab (Max, 2026-11-01): what other readers are reading now and the Club's latest talks.
// Public data only: readers' «Читаю зараз» (not noindex readers, no given-up or Russian-language books) and
// topics with their spoiler flag; the reader shows them and links here.
let clubFeedCache = { at: 0, json: null };
app.get("/api/club-feed", (req, res) => {
  if (Date.now() - clubFeedCache.at > 60 * 1000) {
    const abs = (u) => (!u ? "" : /^https?:/.test(u) ? u : `${SITE}${u}`);
    const seen = new Set();
    const reading = auth
      .readers()
      .filter((r) => !r.noindex)
      .flatMap((r) => nowFor(r.id).books.map((n) => ({ n, r })))
      .sort((a, b) => (a.n.since < b.n.since ? 1 : -1))
      .filter(({ n }) => !seen.has(n.id) && seen.add(n.id))
      .slice(0, 18)
      .map(({ n, r }) => ({ title: n.book.title, author: n.book.author || "", cover: abs(n.book.cover), href: abs(store.href(n.id)), reader: { name: r.name, href: `${SITE}/@${r.username}` }, since: n.since }));
    const { pinned, rest } = club.index(30);
    const talk = (t) => ({ kind: t.kind, title: t.title, href: abs(t.href), by: t.reader?.name || t.by || "", replies: t.replies, active: t.active, spoiler: !!t.spoiler, official: !!t.official, book: t.book ? { title: t.book.title, href: abs(store.href(t.book.id)), cover: abs(t.book.cover) } : null });
    clubFeedCache = { at: Date.now(), json: { reading, talks: [...pinned.slice(0, 2), ...rest.slice(0, 15)].map(talk), club: `${SITE}/club`, newTopic: `${SITE}/club/new` } };
  }
  res.set("Cache-Control", "public, max-age=60").json(clubFeedCache.json);
});
// «Статті» are gone (Max, 2026-11-10: «не ліпляться вони в Читай»; they moved to his blog): an old link says so.
app.get(/^\/articles(\/.*)?$/, (req, res) => res.status(404).send(pages.messagePage({ title: "Статей тут більше немає", text: "", user: req.user })));
app.get("/club", (req, res) => {
  const { pinned, rest } = club.index();
  res.send(pages.clubPage({ user: req.user, pinned: club.mark(req.user?.id, pinned), rest: club.mark(req.user?.id, rest) }));
});
app.get("/club/new", signed, (req, res) => {
  const id = store.resolve(String(req.query.book || ""));
  res.send(pages.clubNewPage({ user: req.user, book: id ? store.bookPage(store.canonical(id)) : null, error: String(req.query.error || "").slice(0, 200) }));
});
// The book picker of a topic: a few books by title or author.
app.get("/api/club/books", (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 100);
  res.set("Cache-Control", "no-store").json(q.length < 2 ? [] : searchHits(req, q).slice(0, 12).map((h, i) => [h, (String(h.book.title).toLowerCase().includes(q.toLowerCase()) ? 0 : 100) + i]).sort((a, b) => a[1] - b[1]).slice(0, 6).map(([h]) => h).map((h) => ({ id: h.book.id, slug: String(h.book.href || "").split("/").pop(), title: h.book.title, author: byline(h.book.author || ""), cover: h.book.cover || "" })));
});
const byline = (a) => String(a || "").split(/,\s*/).slice(0, 2).join(", ");
// «@» in a Club text: readers by name or address, for signed-in readers only.
app.get("/api/club/readers", signed, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase().slice(0, 40);
  if (!q) return res.json([]);
  const like = `%${q.replace(/[%_]/g, "")}%`;
  const rows = store.db.prepare("SELECT username, name FROM readers WHERE username LIKE ? OR lower(name) LIKE ? ORDER BY (username LIKE ?) DESC, username LIMIT 6").all(like, like, `${q}%`);
  res.set("Cache-Control", "no-store").json(rows.filter((r) => r.username));
});
app.post("/api/club", signed, (req, res) => {
  if (auth.tooMany(`club:${req.user.id}`, 5)) return res.redirect(303, `/club/new?error=${encodeURIComponent("Забагато нових тем за годину.")}`);
  const t = club.create(req.user.id, { title: req.body.title, text: req.body.text, book: req.body.book, spoiler: req.body.spoiler === "1", official: req.owner && req.body.official === "1" });
  if (!t) return res.redirect(303, `/club/new?error=${encodeURIComponent(String(req.body.title || "").trim() ? "На сьогодні досить нових тем." : "Потрібна назва.")}`);
  if (!req.owner) notifyOwner(`Нова тема в Клубі: ${t.title}`, [`${req.user.name} (${SITE}/@${req.user.username}):`, "", t.title, t.text.slice(0, 1000), "", `${SITE}${t.href}`].join("\n"));
  res.redirect(303, t.href);
});
const clubTopic = (req, res, next) => {
  const t = club.topic(req.params.id);
  if (!t) return res.status(404).send(pages.messagePage({ title: "Немає такої теми", text: "", user: req.user }));
  req.topic = t;
  req.body ||= {};
  next();
};
// The topic's author and the owner change it or take it away.
const myTopic = (req, res, next) => (req.topic.reader.id === req.user.id || req.owner ? next() : res.status(403).send(pages.messagePage({ title: "Це не ваша тема", text: "", user: req.user })));
// /club/<slug>; the first addresses, /club/<id>/<slug>, lead there.
app.get("/club/:key{/:rest}", (req, res, next) => {
  const t = club.bySlug(req.params.key) || club.topic(req.params.key);
  if (!t) return res.status(404).send(pages.messagePage({ title: "Немає такої теми", text: "", user: req.user }));
  req.topic = t;
  next();
}, (req, res) => {
  const t = req.topic;
  if (req.path !== t.href) return res.redirect(301, t.href);
  const posts = club.posts(t.id);
  const seenAt = club.seenAt(req.user?.id, t.id);
  if (req.user) club.seen(req.user.id, t.id);
  // Spoilers stay hidden from a reader who has not read the book; its author sees their own topic as it is.
  const read = !!(t.book && req.user && ["read"].includes(store.entry(req.user.id, t.book.id)?.status));
  const hide = t.spoiler && !read && req.user?.id !== t.reader.id;
  res.send(pages.clubTopicPage({ user: req.user, owner: req.owner, topic: t, posts, hide, watching: !!req.user && club.watching(req.user.id, t.id), reacts: club.reacts(posts.map((p) => p.id), req.user?.id), seenAt, links: mentioned(...posts.map((p) => p.text)), error: String(req.query.error || "").slice(0, 200) }));
});
app.post("/api/club/:id", signed, clubTopic, myTopic, (req, res) => {
  const t = club.edit(req.topic.id, { title: req.body.title, text: req.body.text, book: req.body.book ?? "", spoiler: req.body.spoiler === "1", official: req.owner ? req.body.official === "1" : undefined });
  res.redirect(303, t.href);
});
app.post("/api/club/:id/delete", signed, owner, clubTopic, (req, res) => (club.remove(req.topic.id), res.redirect(303, req.body?.back === "admin" ? "/admin/comments" : "/club")));
app.post("/api/club/:id/posts", signed, clubTopic, (req, res) => {
  const t = req.topic;
  const back = (err, pid = "") => res.redirect(303, `${t.href}${err ? `?error=${encodeURIComponent(err)}` : ""}#${pid ? `p-${pid}` : "reply"}`);
  if (auth.tooMany(`club-posts:${req.user.id}`, 20)) return back("Забагато за годину. Спробуйте трохи згодом.");
  const id = club.addPost(t.id, req.user.id, req.body.text);
  if (id) club.seen(req.user.id, t.id);
  if (id) clubMail.answered(t, req.user.id);
  if (!id) return back(String(req.body.text || "").trim() ? "На сьогодні досить, завтра можна знову." : "");
  // Readers who got a letter about it (a mention or «відповідь у темі»); the owner among them gets no second one (Max, 2026-11-01).
  const mailed = replyMails(req, t, id, req.body.text, mentionMails(req, req.body.text, { where: `у темі «${t.title}»`, href: `${t.href}#p-${id}` }));
  if (!req.owner && !mailed.has(OWNER_ID)) notifyOwner(`Клуб: ${t.title}`, [`${req.user.name} (${SITE}/@${req.user.username}) у темі «${t.title}»:`, "", String(req.body.text).trim().slice(0, 1000), "", `${SITE}${t.href}#p-${id}`, `Усі коментарі: ${SITE}/admin/comments`].join("\n"));
  back("", id);
});
// A reaction under an answer: toggled; JSON for the page's script, a redirect without it.
app.post("/api/club/posts/:pid/react", signed, (req, res) => {
  const p = club.post(req.params.pid);
  const t = p && club.topic(p.topic);
  const list = t && club.react(p.id, req.user.id, String(req.body?.emoji || ""));
  if (!list) return res.status(400).json({ error: "Не вдалося." });
  if (req.get("accept")?.includes("json")) return res.json({ reacts: list, full: list.length >= REACT_KINDS });
  res.redirect(303, `${t.href}#p-${p.id}`);
});
// «Сповіщати про відповіді» in a topic.
app.post("/api/club/:id/watch", signed, clubTopic, (req, res) => (club.setWatch(req.user.id, req.topic.id, req.body.on === "1"), res.redirect(303, `${req.topic.href}#reply`)));
// One's own answer changes (only the author's).
app.post("/api/club/posts/:pid/edit", signed, (req, res) => {
  const p = club.post(req.params.pid);
  const t = p && club.topic(p.topic);
  if (!p || !t) return res.redirect(303, "/club");
  if (p.reader !== req.user.id) return res.status(403).send(pages.messagePage({ title: "Це не ваш коментар", text: "", user: req.user }));
  if (club.editPost(p.id, req.body.text)) mentionMails(req, req.body.text, { where: `у темі «${t.title}»`, href: `${t.href}#p-${p.id}`, before: p.text });
  res.redirect(303, `${t.href}#p-${p.id}`);
});
// Only the owner takes an answer away for now (Max, 2026-11-03).
app.post("/api/club/posts/:pid/delete", signed, (req, res) => {
  const p = club.post(req.params.pid);
  const t = p && club.topic(p.topic);
  if (!p || !t) return res.redirect(303, "/club");
  if (!req.owner) return res.status(403).send(pages.messagePage({ title: "Це не ваш коментар", text: "", user: req.user }));
  club.dropPost(p.id);
  res.redirect(303, req.body?.back === "admin" ? "/admin/comments" : `${t.href}#reply`);
});
app.get("/admin/publishers", owner, (req, res) => {
  const { monthName, prevMonth, dayKyiv } = require("./reports");
  const now = dayKyiv(new Date()).slice(0, 7);
  const months = [now];
  for (let i = 0; i < 5; i++) months.push(prevMonth(months[months.length - 1]));
  const month = months.includes(String(req.query.month)) ? String(req.query.month) : prevMonth(now);
  const rows = reports.month(month).map((r) => ({ ...r, href: r.site_id && store.book(r.site_id) ? store.href(r.site_id) : "" }));
  res.send(pages.publisherReportsPage({ user: req.user, month, months, monthName, publishers: reports.publishers(), rows, sent: reports.sentFor(month), saved: String(req.query.saved || ""), tested: String(req.query.tested || "") }));
});
app.post("/admin/publishers", owner, async (req, res) => {
  const name = String(req.body?.publisher || "").slice(0, 100);
  const month = /^\d{4}-\d\d$/.test(String(req.body?.month)) ? String(req.body.month) : require("./reports").prevMonth(require("./reports").dayKyiv(new Date()).slice(0, 7));
  if (!name) return res.redirect("/admin/publishers");
  if (req.body?.test) {
    const to = process.env.WEB_NOTIFY_EMAIL || req.user.email;
    try {
      await reports.send(name, month, to);
    } catch (e) {
      return res.status(500).send(`Не вдалося надіслати: ${e.message}`);
    }
    return res.redirect(`/admin/publishers?month=${month}&tested=${encodeURIComponent(name)}`);
  }
  reports.setEmails(name, req.body?.emails);
  res.redirect(`/admin/publishers?month=${month}&saved=${encodeURIComponent(name)}`);
});
app.get("/admin/threads", owner, (req, res) => res.send(pages.threadsAdminPage({ user: req.user, rows: threadsFind.list(), last: threadsFind.last(), source: threadsFind.source(), all: req.query.all === "1" })));
// The events calendar's own admin page (Max 2026-11-15): where an event lacks its page, and Max's link for it.
app.get("/admin/events", owner, (req, res) => {
  let tg = null;
  try {
    tg = tgFeed.status();
  } catch {}
  res.send(pages.eventsAdminPage({ user: req.user, rows: calendar.upcoming(), tg, saved: String(req.query.saved || ""), feeds: calendar.feeds(), feedMsg: String(req.query.feed || ""), cancelled: calendar.cancelledList(), review: calendar.pending(), recent: calendar.recent(3), goingTop: calendar.goingTop() }));
});
// An event a Telegram post took off (cancelled or moved) back on the calendar, when the post was read wrong.
app.post("/admin/events/uncancel", owner, (req, res) => {
  calendar.uncancel(String(req.body?.id || ""));
  res.redirect(303, "/admin/events#cancelled");
});
// An organizer's calendar (Google or .ics, Max 2026-11-15): read at once, then every 6 hours in the jobs process.
app.post("/admin/events/feed", owner, async (req, res) => {
  const b = req.body || {};
  const r = await calendar.addFeed({ url: b.url, name: b.name, page: b.page, city: b.city, kind: b.kind }).catch((e) => ({ error: e.message }));
  const msg = r.error ? `Помилка: ${r.error}` : `Додано, подій: ${r.n}.`;
  res.redirect(303, `/admin/events?feed=${encodeURIComponent(msg)}#feeds`);
});
app.post("/admin/events/feed/delete", owner, (req, res) => {
  calendar.removeFeed(req.body?.id);
  res.redirect(303, "/admin/events#feeds");
});
// A guest's event: «Показати» puts it on the calendar, «Прибрати» deletes it.
app.post("/admin/events/review", owner, (req, res) => {
  calendar.review(String(req.body?.id || ""), req.body?.show === "1");
  res.redirect(303, "/admin/events#review");
});
app.post("/admin/events/link", owner, (req, res) => {
  const id = String(req.body?.id || "");
  const n = calendar.setLink(id, String(req.body?.link || "").trim());
  if (n == null) return res.status(400).send("Потрібне посилання на сторінку (не на Telegram).");
  res.redirect(303, `/admin/events?saved=${encodeURIComponent(id)}#ev-${calendarLib.eventKey(id)}`);
});
app.post("/admin/threads/:id", owner, (req, res) => {
  threadsFind.mark(req.params.id, String(req.body?.state || ""));
  res.redirect(303, req.body?.all ? "/admin/threads?all=1" : "/admin/threads");
});
app.get("/admin/comments", owner, (req, res) => res.send(pages.commentsAdminPage({ user: req.user, comments: lists.recentComments(), club: club.recent() })));
app.post("/api/lists/:id/delete", signed, myList, (req, res) => (lists.remove(req.list.id), res.redirect(303, req.user.href)));
app.post("/api/lists/:id/add", signed, myList, (req, res) => {
  const id = bookParam(req);
  if (id) lists.add(req.list.id, id);
  res.redirect(303, `${req.list.href}#${encodeURIComponent(id)}`);
});
app.post("/api/lists/:id/remove", signed, myList, (req, res) => (lists.drop(req.list.id, bookParam(req)), res.redirect(303, req.list.href)));
app.post("/api/lists/:id/why", signed, myList, (req, res) => {
  const id = bookParam(req);
  lists.setWhy(req.list.id, id, req.body.why);
  res.redirect(303, `${req.list.href}#${encodeURIComponent(id)}`);
});
app.post("/api/lists/:id/section", signed, myList, (req, res) => {
  const id = bookParam(req);
  lists.setSection(req.list.id, id, req.body.section, req.body.note);
  res.redirect(303, `${req.list.href}#${encodeURIComponent(id)}`);
});
app.post("/api/lists/:id/move", signed, myList, (req, res) => {
  const id = bookParam(req);
  lists.move(req.list.id, id, Number(req.body.dir));
  res.redirect(303, `${req.list.href}#${encodeURIComponent(id)}`);
});
app.post("/api/lists/:id/save", signed, (req, res) => {
  const l = lists.get(req.params.id);
  if (!l) return res.status(404).send(pages.messagePage({ title: "Немає такого списку", text: "", user: req.user }));
  lists.toggleSave(req.user.id, l.id);
  res.redirect(303, l.href);
});
// «Додати до списку…» on a book's page: the ticks of the reader's lists shown there (`shown`), as they are now.
app.post("/api/book/:id/lists", signed, (req, res) => {
  const id = store.canonical(store.resolve(req.params.id) || "");
  if (!id || !store.book(id)) return res.status(404).send("Немає такої книжки");
  const on = new Set([].concat(req.body.list || []).map(String));
  for (const lid of new Set([].concat(req.body.shown || []).map(String))) {
    const l = lists.get(lid);
    if (!l || l.reader.id !== req.user.id) continue;
    const has = lists.has(l.id, id);
    if (on.has(l.id) && !has) lists.add(l.id, id);
    if (!on.has(l.id) && has) lists.drop(l.id, id);
  }
  res.redirect(303, store.href(id));
});

// The owner's page before usernames (/reader/max) moved to /@maxua.
app.get(OLD_READER, (req, res) => res.redirect(301, pub(auth.reader(OWNER_ID)).href));
app.get("/me/book/:id", signed, (req, res) => {
  const id = store.resolve(req.params.id);
  if (!id) return res.status(404).send(pages.messagePage({ title: "Немає такої книжки", text: "", user: req.user }));
  const book = store.book(id);
  const entry = store.entry(req.user.id, book.id);
  // «Уся серія» (Max, 2026-10-23): offered on every volume of a series; ticked when they came by «Прочитано ·
  // всю серію» (?series) or their shelf already shows the series as one row (another volume with the same
  // status and year).
  const c = store.cycleOf(book.id);
  const series = c && c.items.length > 1 ? { name: c.name, total: c.items.length, checked: "series" in req.query || (!!entry && c.items.some((v) => v.id && v.id !== book.id && ((e) => e && e.status === entry.status && (e.year ?? null) === (entry.year ?? null))(store.entry(req.user.id, v.id)))) } : null;
  res.send(pages.editPage({ book, entry, user: req.user, series, now: nowIds(req.user.id).has(store.canonical(book.id)) }));
});

// A volume in a book page's series list that no catalog has: a click makes its page (a book of the reader's
// kind, in the series at its place) and opens it, so it is marked like any other book.
app.post("/api/series-volume/:id", signed, (req, res) => {
  const c = store.cycleOf(req.params.id);
  const v = c?.items.find((x) => x.n === Number(req.body.n));
  if (!v) return res.status(404).send("Немає такої книжки");
  let id = v.id;
  if (!id) {
    id = store.addBook({ title: v.title, author: store.book(req.params.id)?.author || "", cover: "", links: [], cycle: { name: c.name, n: v.n } }).id;
    store.linkCycles();
    details({ ids: [id] });
  }
  res.redirect(store.href(id));
});

// A genre's books (/genre/biohrafii, the label on a book page): what readers have and rate first, then the
// rest with Ukrainian titles and covers ahead. Kept ten minutes per genre: it looks at every book of it.
const genreCache = new Map();
function genreList(g) {
  const hit = genreCache.get(g);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.out;
  const by = new Map(); // work -> { readers, sum, rated }
  for (const { reader, id, entry: e } of social.all()) {
    const k = store.canonical(id);
    const x = by.get(k) || by.set(k, { readers: new Set(), sum: 0, rated: 0 }).get(k);
    x.readers.add(reader.id);
    if (e.rating != null) (x.sum += e.rating), x.rated++;
  }
  const rows = [];
  for (const id of store.genreBooks(g)) {
    const book = store.book(id);
    if (!book) continue;
    const x = by.get(id);
    rows.push({ book, readers: x?.readers.size || 0, rated: x?.rated || 0, avg: x?.rated ? Math.round((x.sum / x.rated) * 10) / 10 : null, uk: /[а-яіїєґ]/i.test(book.title) });
  }
  rows.sort((a, b) => b.readers - a.readers || (b.avg ?? 0) - (a.avg ?? 0) || b.uk - a.uk || !!b.book.cover - !!a.book.cover || a.book.title.localeCompare(b.book.title, "uk"));
  const top = rows.filter((r) => r.avg >= 4).sort((a, b) => b.avg - a.avg || b.rated - a.rated).slice(0, 6);
  const out = { rows, top, works: new Set(rows.filter((r) => r.readers).map((r) => r.book.id)) };
  genreCache.set(g, { at: Date.now(), out });
  return out;
}
app.get("/genre/:slug", (req, res) => {
  const slug = req.params.slug;
  const g = store.genreBySlug(slug) || store.genreBySlug(slugify(slug));
  if (!g) return res.status(404).send(pages.messagePage({ title: "Немає такого жанру", text: "", user: req.user }));
  if (slugify(g) !== slug) return res.redirect(301, `/genre/${slugify(g)}`);
  const { rows, top, works } = genreList(g);
  const shown = rows.map((r) => ({ ...r, book: bookFor(req, r.book, false) })).filter((r) => r.book);
  const others = pages.GENRES.filter((x) => x !== g).map((x) => [x, store.genreBooks(x).length]).filter(([, n]) => n);
  res.send(pages.genrePage({ part: restPart(req, res), genre: g, rows: shown, top, feed: social.feed({ limit: 6, books: works, notes: true }), others, user: req.user }));
});

// ---- The homepage «Що почитати» (Max, 2026-10-28: tried at /new, then «робимо її головною»; it took «Популярне»'s place) ----
// Shelves by what a reader is after, not by counters: readers' advice with a note, books people finish,
// Ukrainian authors, short ones, free ones, genres. A filter (?f=) narrows every shelf at once.
const READ_FILTERS = {
  short: ["Коротке", (b) => { const n = pagesOf(b); return n > 0 && n <= 250; }],
  ua: ["Українські автори", (b) => store.aiOrigs().get(b.id)?.kind === "ukrainian"],
  // A novel about the war («Інтернат», only «війна» among the main genres) is fiction when the shop said «художня».
  fiction: ["Художнє", (b) => { const g = mainGenres(b.tags); return g.some((x) => FICTION.has(x)) || ((b.tags || []).includes("художня") && !g.some((x) => NONFICTION.has(x))); }],
  // Only books in a non-fiction genre: not children's tales, not war novels (both were in it, 2026-11-13).
  nonfiction: ["Нон-фікшн", (b) => { const g = mainGenres(b.tags); return g.some((x) => NONFICTION.has(x)) && !g.some((x) => FICTION.has(x) || x === "дитячі"); }],
};
const FICTION = new Set(["художня", "фантастика", "фентезі", "детективи", "трилери", "жахи", "любовні романи", "класика", "поезія", "гумор", "комікси", "підліткові"]);
const NONFICTION = new Set(["біографії", "історія", "психологія", "філософія", "мистецтво", "наука", "здоров'я", "подорожі", "саморозвиток", "бізнес", "менеджмент", "гроші", "розробка", "суспільство", "компанії", "продукт"]);
let readCache = null;
// Pages of a book, or of its original or translation when the catalog doesn't say.
const pagesOf = (b) => b.pages || [...(store.translations?.get(store.canonical(b.id)) || [])].map((id) => store.book(id)?.pages).find((n) => n > 0) || 0;
// The Ukrainian translation of a book when the catalog has one (with a cover if it can), else the book itself.
function ukWork(book) {
  if (!book || /[а-яіїєґ]/i.test(book.title)) return book;
  const uk = [...(store.translations?.get(store.canonical(book.id)) || [])].map((id) => store.book(id)).filter((b) => b && /[а-яіїєґ]/i.test(b.title) && !isRussian(b));
  return uk.find((b) => b.cover) || uk[0] || book;
}
// The original of a Ukrainian translation (Latin title, a cover if it can), for a reader who chose originals
// in /settings (Max, 2026-10-29: «щоб можна було обрати оригінали теж»). A Ukrainian author's book stays as it is.
function origWork(book) {
  if (!book || !CYR_RE.test(book.title) || store.aiOrigs().get(book.id)?.kind === "ukrainian") return book;
  const orig = [...(store.translations?.get(store.canonical(book.id)) || [])].map((id) => store.book(id)).filter((b) => b && !CYR_RE.test(b.title));
  return orig.find((b) => b.cover) || orig[0] || book;
}
// The edition a reader sees in shelves and recommendations: the Ukrainian one by default, the original by choice.
const workFor = (req, book) => (req.user?.originals ? origWork(ukWork(book)) : ukWork(book));
function readPool() {
  if (readCache && Date.now() - readCache.at < 10 * 60 * 1000) return readCache.out;
  // One pass over every reader's entries (social.stats per book took 0,4 s): finished, gave up, ratings, by work.
  const by = new Map();
  for (const [rid, entries] of store.entries) {
    if (!pub(auth.reader(rid))) continue;
    for (const [id, e] of Object.entries(entries)) {
      if (e.kids) continue;
      const k = store.canonical(id);
      const x = by.get(k) || by.set(k, { finished: 0, dropped: 0, sum: 0, rated: 0 }).get(k);
      if (e.status === "read") x.finished++;
      if (e.status === "abandoned") x.dropped++;
      if (e.rating != null) (x.sum += e.rating), x.rated++;
    }
  }
  // A translation and its original are one work, shown as the Ukrainian one (Max, 2026-10-28: «ставити укр переклад якщо він є»).
  const merged = new Map();
  for (const [k, x] of by) {
    const key = [k, ...(store.translations?.get(k) || [])].sort()[0];
    const m = merged.get(key);
    if (!m) merged.set(key, { ...x, id: k });
    else for (const f of ["finished", "dropped", "sum", "rated"]) m[f] += x[f];
  }
  const works = [];
  for (const x of merged.values()) {
    if (!x.rated && !x.finished) continue;
    const book = ukWork(store.book(x.id));
    if (!book || isRussian(book)) continue;
    works.push({ book, s: { finished: x.finished, dropped: x.dropped, rated: x.rated, avg: x.rated ? Math.round((x.sum / x.rated) * 10) / 10 : null } });
  }
  const out = { works };
  readCache = { at: Date.now(), out };
  return out;
}
// Kept warm, so no visitor of the homepage waits for the pass over every reader's entries.
if (bg.ROLE !== "jobs") setTimeout(() => (readGenres(), social.popular()), 20 * 1000).unref();
if (bg.ROLE !== "jobs") setInterval(() => ((readCache = null), (readGenresAt = null), readGenres(), social.popular()), 9 * 60 * 1000).unref();
// Genre tiles look at every book of each genre: kept ten minutes.
let readGenresAt = null;
const readGenres = () => {
  if (readGenresAt && Date.now() - readGenresAt.at < 10 * 60 * 1000) return readGenresAt.out;
  const best = new Map();
  for (const w of readPool().works.filter((w) => w.book.cover && w.s.avg != null).sort((a, b) => b.s.avg - a.s.avg || b.s.rated - a.s.rated)) for (const g of mainGenres(w.book.tags)) if (!best.has(g)) best.set(g, w.book);
  // The biggest genres, but «Психологія» in place of «Любовні романи» (Max, 2026-10-28).
  const all = pages.GENRES.filter((g) => g !== "любовні романи").map((g) => ({ g, n: store.genreBooks(g).length, top: best.get(g) || null })).filter((x) => x.n >= 20).sort((a, b) => b.n - a.n);
  const out = [...all.slice(0, 11), ...all.slice(11).filter((x) => x.g === "психологія")].concat(all.slice(11).filter((x) => x.g !== "психологія")).slice(0, 12).sort((a, b) => b.n - a.n);
  readGenresAt = { at: Date.now(), out };
  return out;
};
// «Читають зараз» on the homepage (Max 2026-12-03, bot №13, variant А): the books readers show as «Читаю зараз»,
// newest first, one per book, the reader's name under each (no noindex readers, no given-up or Russian books, as
// /api/club-feed). Kept two minutes: a pass over every reader.
let homeQuizCache = null;
function homeQuizzes() {
  if (homeQuizCache && Date.now() - homeQuizCache.at < 60 * 1000) return homeQuizCache.rows;
  homeQuizCache = { at: Date.now(), rows: quizzer.played(5) };
  return homeQuizCache.rows;
}
const homeNowCache = {};
// `days`: the homepage 7, /diary's «Що читають інші» 30 (fewer books are marked than the homepage needs).
function homeNow(days = 7) {
  const kept = homeNowCache[days];
  if (kept && Date.now() - kept.at < 2 * 60 * 1000) return kept.rows;
  const seen = new Set();
  // Only books marked in the last 7 days (Max 2026-12-14): fewer than 3 of them = no block.
  const weekAgo = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const rows = auth
    .readers()
    .filter((r) => !r.noindex && r.now)
    .flatMap((r) => nowFor(r.id).books.map((n) => ({ id: n.id, since: n.since || "", book: n.book, reader: { name: r.name, href: `/@${r.username}` } })))
    // and books written into the diary that week (Max 2026-12-14)
    .concat(diaryRecent().map((d) => ({ id: store.canonical(d.id), since: d.day, book: store.book(d.id), reader: { name: d.reader.name, href: `/@${d.reader.username}` } })))
    .filter((n) => n.book?.cover && n.since >= weekAgo)
    .sort((a, b) => (a.since < b.since ? 1 : -1))
    .filter((n) => !seen.has(n.id) && seen.add(n.id))
    .slice(0, 12);
  homeNowCache[days] = { at: Date.now(), rows };
  return rows;
}
// «Свіжі відгуки» on the homepage (Max 2026-12-31): the last 30 days' reviews in Ukrainian, one a reader, three stars and
// up, the newest first. A review brought by an import is dated by when the book was read, so it counts from the day of the
// import and is shown without a date; one written here goes before it. Kept two minutes: a pass over every entry.
let homeFreshCache = null;
const firstPart = (note) => String(note).trim().split(/\n\s*\n/)[0]; // what noteLine shows
function homeFresh() {
  if (homeFreshCache && Date.now() - homeFreshCache.at < 2 * 60 * 1000) return homeFreshCache.rows;
  const cutoff = new Date(Date.now() - 30 * 864e5).toISOString();
  const imported = new Map();
  for (const s of store.shelfImports(500)) if (s.at >= cutoff && !imported.has(s.reader)) imported.set(s.reader, s.at);
  const byReader = new Map();
  for (const { reader, id, entry } of social.all()) {
    if (!entry.note || reader.noindex || (entry.rating != null && entry.rating < 3)) continue;
    const own = (entry.updated || "").length > 10; // an import keeps a day only
    const at = own ? entry.updated : imported.get(reader.id) || "";
    if (at < cutoff) continue;
    const had = byReader.get(reader.id);
    const size = firstPart(entry.note).length;
    // Of one's own the newest, of an import the one nearest to a few lines long.
    if (had && (had.own !== own ? had.own : own ? had.at >= at : Math.abs(had.size - 180) <= Math.abs(size - 180))) continue;
    if (size < 60 || !/[іїєґ]/i.test(firstPart(entry.note)) || /спойлер|\[(b|a|bc):|https?:/i.test(entry.note)) continue;
    const book = store.book(id);
    if (book?.cover) byReader.set(reader.id, { reader, entry, book, at, own, size });
  }
  const seen = new Set();
  const rows = [...byReader.values()].sort((a, b) => (a.at < b.at ? 1 : -1)).filter((x) => { const k = store.canonical(ukWork(x.book).id); return !seen.has(k) && seen.add(k); }).slice(0, 12);
  homeFreshCache = { at: Date.now(), rows };
  return rows;
}
app.get("/new", (req, res) => res.redirect(301, req.query.f ? `/?${new URLSearchParams({ f: String(req.query.f) })}` : "/"));
app.get("/popular", (req, res) => res.redirect(301, "/")); // «Популярне» became the homepage (Max, 2026-10-28)
// A guest's homepage, a minute (2026-12-21: a mailing brought hundreds of guests at once, each page took up to a second
// of the processor, and the site stood still for minutes). Readers' own pages stay fresh.
let homeGuest = null;
app.get("/", (req, res) => {
  // Search results lived at /?q= before they got their own address.
  if (req.query.q) return res.redirect(301, `/search?${new URLSearchParams({ q: String(req.query.q) })}`);
  const f = READ_FILTERS[req.query.f] ? req.query.f : "";
  const guestKey = req.user ? "" : `f=${f}`;
  if (guestKey && homeGuest?.key === guestKey && Date.now() - homeGuest.at < 60 * 1000) return res.send(homeGuest.html);
  const ok = (b) => !f || READ_FILTERS[f][1](b);
  const { works } = readPool();
  // Ukrainian titles with covers first, one book per reader, so it isn't three of one reader's English business books.
  // A note in Ukrainian before one in English (usability review 2026-10-28: a guest's first line was «A book that
  // every person needs to read…»; Max: «якщо є то ставимо»).
  const byReader = new Set();
  const ukNote = (p) => /[іїєґ]/i.test(p.entry.note || "");
  const rankPick = (p) => ukNote(p) * 2 + (/[а-яіїєґ]/i.test(p.uk.title) && !!p.uk.cover);
  // A review shows the edition the reader reviewed, not its Ukrainian translation (Max, 2026-11-01: «показувати версію,
  // де я залишив відгук»); filters and ranking still look at the Ukrainian one.
  const picks = social.picks(200).map((p) => ({ ...p, uk: ukWork(p.book) })).filter((p) => ok(p.uk)).sort((a, b) => rankPick(b) - rankPick(a)).filter((p) => !byReader.has(p.reader.id) && byReader.add(p.reader.id)).slice(0, 3);
  // «Свіжі відгуки»: other books and other readers than in «Читачі радять» on top.
  const advised = new Set(picks.flatMap((p) => [p.reader.id, store.canonical(p.uk.id)]));
  const recent = f ? [] : homeFresh().filter((x) => !advised.has(x.reader.id) && !advised.has(store.canonical(ukWork(x.book).id))).slice(0, 3);
  const reviews = recent.length === 3 ? recent : [];
  const pickIds = new Set([...picks.map((p) => p.uk), ...reviews.map((x) => ukWork(x.book))].map((b) => store.canonical(b.id)));
  // Other books each day (2026-12-31: the same six stood there for weeks): the 36 finished by most readers in six steps,
  // one book of each step a day.
  const finishers = works
    .filter((w) => ok(w.book) && w.s.finished >= 2 && w.s.dropped === 0 && (w.s.avg ?? 0) >= 4 && !pickIds.has(w.book.id))
    .sort((a, b) => b.s.finished - a.s.finished || b.s.avg - a.s.avg)
    .slice(0, 36);
  const step = Math.max(1, Math.floor(finishers.length / 6));
  const dayN = Math.floor(Date.parse(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" })) / 864e5);
  const finish = finishers.length <= 6 ? finishers : [0, 1, 2, 3, 4, 5].map((k) => finishers[k * step + (dayN % step)]);
  const used = new Set([...pickIds, ...finish.map((w) => w.book.id)]);
  const liked = (pred) => works.filter((w) => ok(w.book) && pred(w.book) && (w.s.avg ?? 0) >= 4.3 && w.s.rated >= 1 && !used.has(w.book.id)).sort((a, b) => b.s.rated - a.s.rated || b.s.avg - a.s.avg);
  // The unfiltered homepage has no «Українські автори», «Хочуть прочитати», «Безкоштовно» (Max, 2026-11-15, variant A:
  // too many cover rows; 14–20 taps a fortnight each); under a chip they stay.
  const ua = !f || f === "ua" ? [] : liked(READ_FILTERS.ua[1]).slice(0, 6);
  ua.forEach((w) => used.add(w.book.id));
  const short = f === "short" ? [] : liked(READ_FILTERS.short[1]).slice(0, 6).map((w) => ({ ...w, pages: pagesOf(w.book) }));
  const freeShelf = store.shelves.find((s) => s.kind === "free");
  const free = f && freeShelf ? visible(freeShelf).filter((it) => it.cover).map((it) => store.book(it.id)).filter((b) => b && ok(b)).sort((a, b) => /[а-яіїєґ]/i.test(b.title) - /[а-яіїєґ]/i.test(a.title)).slice(0, 6) : [];
  const wanted = !f ? [] : social.popular().want.map((x) => ({ ...x, book: ukWork(x.book) })).filter((x) => ok(x.book)).slice(0, 6);
  const genres = readGenres();
  const editorials = lists.homeLists().slice(0, 4).map(withCovers); // four: two rows of two on a phone (Max, 2026-10-30)
  const shelf = req.user ? store.library(req.user.id) : [];
  // New in the publishers: one fresh book from each of six shelves, the ones the reader follows first.
  const fresh = f
    ? []
    : shelvesFor(req)
        .filter((sh) => sh.kind !== "free")
        .map((sh) => ({ sh, it: newest(visible(sh)).find((it) => it.cover && !isRussian(it)), subscribed: store.subscribed(req.user?.id, sh.id) }))
        .filter((x) => x.it)
        .sort((a, b) => b.subscribed - a.subscribed || visible(b.sh).filter((it) => it.isNew).length - visible(a.sh).filter((it) => it.isNew).length)
        .slice(0, 6)
        .map((x) => ({ book: x.it, shelf: x.sh }));
  // Chosen and ranked by the Ukrainian edition; a reader who wants originals sees those in its place.
  const as = (list) => (req.user?.originals ? list.map((x) => ({ ...x, book: workFor(req, x.book) })) : list);
  // The link's picture (Max 2026-12-02): ABOUT's words and the first screen's covers (the same for everyone).
  const ogCovers = [...new Set([...picks.map((p) => p.uk.cover), ...reviews.map((x) => x.book.cover), ...finish.map((w) => w.book.cover)].filter(Boolean))].slice(0, 5);
  const og = !f && ogCovers.length >= 3 ? ogUrl("home", pages.homeOg(ogCovers)) : "";
  // Not the books already above it; three at least, or no block.
  const nowRows = f ? [] : homeNow().filter((n) => !used.has(n.id)).slice(0, 6);
  // One quiz, at random from the last 5 someone answered (Max 2026-12-08); a minute's cache of the five.
  const played = f ? [] : homeQuizzes();
  const quiz = played.length ? played[Math.floor(Math.random() * played.length)] : null;
  const html = pages.readPage({ empty: !!req.user && !shelf.length, og, user: req.user, f, filters: READ_FILTERS, picks, reviews, reading: nowRows.length >= 3 ? nowRows : [], finish: as(finish), ua, short: as(short), free, wanted: as(wanted), genres, editorials, fresh, club: club.mark(req.user?.id, club.lively(3)), events: f ? null : homeEvents(req), quiz });
  if (guestKey && !f) homeGuest = { key: guestKey, at: Date.now(), html };
  res.send(html);
});

// «Не обов'язково купувати» (/libraries/kyiv, Max 2026-12-03: «показати людям, що модні або нові книжки можна знайти в
// бібліотеках»): modern, popular books on the shelf now at Kyiv's central library (Кониського, the lending desk) or the
// central children's library, from library_cache. «Просто сучасні й популярні» (Max): no price bar, the price only shown.
const LIB_FREE = [
  { lib: "kyiv", key: "kon", name: "Кониського", full: "Бібліотека ім. Лесі Українки, вул. Кониського, 83/85", test: (b) => b.startsWith("центральна") },
  { lib: "kyiv-kids", key: "kids", name: "Шевченка для дітей", full: "Центральна бібліотека ім. Т. Г. Шевченка для дітей", test: (b) => /^Центральна бібліотека ім\. Т/.test(b) },
];
// Popular = 2+ readers on Chytai; modern = first published from 1990 (no year known: a new book far more often than not).
const LIB_FREE_READERS = 2;
const LIB_FREE_YEAR = 1990;
function libFreeFits(book, id) {
  if (!book || isRussian(book)) return false;
  const y = Number(book.published) || 0;
  return (!y || y >= LIB_FREE_YEAR) && store.readersOf(id).length >= LIB_FREE_READERS;
}
// A paper copy's lowest price in the shops of «Де взяти»: in stock, else the last one known; 0 = none.
function paperPrice(book) {
  const cost = (e) => Number(String(e.price || "").replace(/[^\d]/g, "")) || 0;
  const full = withShops(book);
  const paper = (full.shops || full.editions || []).filter((e) => (e.format || "папір") === "папір" && !e.adapted && cost(e));
  const now = paper.filter((e) => e.status === "є");
  const rows = now.length ? now : paper;
  return rows.length ? Math.min(...rows.map(cost)) : 0;
}
let libFree = null;
function libraryFree() {
  if (libFree && Date.now() - libFree.at < 10 * 60000) return libFree.list;
  const list = [];
  const seen = new Set();
  // Answers of the last 4 days: the refresh below asks again every day (the children's catalog keeps 3 days).
  for (const x of libraries.shelfNow(store.db, LIB_FREE, 4 * 86400000)) {
    const id = store.canonical(x.id);
    const book = store.book(id);
    if (seen.has(id) || !libFreeFits(book, id)) continue;
    seen.add(id);
    list.push({ book, price: paperPrice(book), libs: x.libs, readers: store.readersOf(id).length, year: Number(book.published) || 0 });
  }
  list.sort((a, b) => b.readers - a.readers || b.year - a.year);
  libFree = { at: Date.now(), list };
  return list;
}
// A landing to share (Max 2026-12-03: «урл верхнього рівня», no links to it from other pages); /libraries/kyiv was
// its first address. The link's picture: the count and the first covers.
app.get("/libraries", (req, res) => {
  const list = libraryFree();
  const covers = list.map((x) => x.book.cover).filter(Boolean).slice(0, 5);
  const og = covers.length >= 3 ? ogUrl("libraries", { v: 2, total: list.length, covers }) : "";
  res.send(pages.libraryFreePage({ og, user: req.user, list, libs: LIB_FREE }));
});
app.get("/libraries/kyiv", (req, res) => res.redirect(301, "/libraries"));
// «Щоденник читання» on the site (Max 2026-12-14, variant А of canvas 7A1WpkN9Xq6RrFmNf7WojW): what one read and how
// long, without an account. A guest's entries stay in the browser (public/diary.js, localStorage); signed in, the page
// keeps the account's diary, the same one the reader keeps (server/index.js /api/site-admin/diary, the owner's reader
// key like the reader's stats), and a guest's entries move into it at the first signed-in visit. Nothing about it
// is kept here, and nobody is told of an entry: it is private.
const diaryBook = (b) => ({ title: b.title, author: b.author || "", cover: readerCover(b.cover), href: `${SITE}${store.href(b.id)}` });
// A cover and page for what the reader wrote by itself (a file read there: title and author only), kept an hour.
const diaryHits = new Map();
function diaryFill(e) {
  if (e.cover || e.href || !e.title) return e;
  const key = `${e.title}\t${e.author || ""}`;
  let hit = diaryHits.get(key);
  if (!hit || Date.now() - hit.at > 3600000) {
    const h = readerBookHit(e.title, e.author || "");
    const b = h && store.book(h.book.id);
    hit = { at: Date.now(), b: b ? diaryBook(b) : null };
    diaryHits.set(key, hit);
    if (diaryHits.size > 2000) diaryHits.delete(diaryHits.keys().next().value);
  }
  return hit.b ? { ...e, cover: hit.b.cover, href: hit.b.href } : e;
}
app.get("/diary", (req, res) => {
  // Signed in: the books on «Читаю» to pick from at once, before the diary's own.
  const reading = req.user ? store.library(req.user.id).filter((r) => r.status === "reading").slice(0, 8).map((r) => diaryBook(r.book)) : [];
  // «Що читають інші» (Max 2026-12-14): the homepage's «Читають зараз», minus one's own; under 3 = no block.
  const me = req.user ? `/@${req.user.username}` : "";
  const others = homeNow(30).filter((n) => n.reader.href !== me).slice(0, 6);
  res.send(pages.diaryPage({ user: req.user, reading, site: SITE, others: others.length >= 3 ? others : [] }));
});
app.get("/api/diary/find", (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 100);
  res.set("Cache-Control", "public, max-age=600");
  if (q.length < 2) return res.json({ books: [] });
  res.json({ books: store.search(q, { limit: 6 }).map((h) => diaryBook(store.book(h.book.id) || h.book)) });
});
async function diaryCall(req, res, body) {
  if (!req.user) return res.status(401).json({ error: "signin" });
  try {
    const r = await readerAdmin("/diary", { id: req.user.id, ...body });
    if (body.put?.length || body.del) diaryNote(req.user.id, body);
    res.set("Cache-Control", "no-store").json({ entries: r.entries.map(diaryFill), put: r.put });
  } catch (err) {
    console.log(`diary: ${err.message}`);
    res.status(502).json({ error: "reader" });
  }
}
app.get("/api/diary", (req, res) => diaryCall(req, res, {}));
// «Щоденник» on a reader's page (Max 2026-12-14): the owner always sees it there; others only once the owner chose
// «показувати всім» (meta `diary:shown`, reader ids): the diary was private until then. The block comes after the
// page (the reader may be asleep): GET /@nick/diary-part = its HTML, "" = none; others get a 2 minutes' copy.
const diaryShownIds = () => new Set(JSON.parse(store.db.get("diary:shown") || "[]"));
const diaryShown = (id) => diaryShownIds().has(id);
const diaryParts = new Map();
app.get("/@:username/diary-part", async (req, res) => {
  const reader = auth.byUsername(req.params.username);
  const own = !!reader && req.user?.id === reader.id && !("public" in req.query);
  res.set("Cache-Control", "no-store").type("html");
  if (!reader || (!own && !diaryShown(reader.id))) return res.send("");
  const kept = !own && diaryParts.get(reader.id);
  if (kept && Date.now() - kept.at < 2 * 60 * 1000) return res.send(kept.html);
  try {
    const r = await readerAdmin("/diary", { id: reader.id });
    const site = (u) => (u && u.startsWith(`${SITE}/`) ? u.slice(SITE.length) : u);
    // A link kept from before a merge or a new slug becomes the book's page of today, so the block counts one book.
    const page = (u) => {
      const m = /^\/book\/([^/?#]+)/.exec(u || "");
      const id = m && store.resolve(decodeURIComponent(m[1]));
      return id ? store.href(id) : u;
    };
    const entries = r.entries.map(diaryFill).map((e) => ({ ...e, cover: site(e.cover), href: page(site(e.href)) }));
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
    const html = pages.profileDiary({ entries, today, own, shown: diaryShown(reader.id) });
    if (!own) diaryParts.set(reader.id, { at: Date.now(), html });
    if (diaryParts.size > 500) diaryParts.delete(diaryParts.keys().next().value);
    res.send(html);
  } catch (err) {
    console.log(`diary part: ${err.message}`);
    res.send("");
  }
});
app.post("/api/diary/shown", (req, res) => {
  if (!req.user) return res.status(401).json({ error: "signin" });
  const ids = diaryShownIds();
  if (req.body?.on) ids.add(req.user.id);
  else ids.delete(req.user.id);
  store.db.set("diary:shown", JSON.stringify([...ids]));
  diaryParts.delete(req.user.id);
  admin.event(req, req.user.id, "diary", req.body?.on ? "shown" : "hidden");
  res.json({ ok: true, shown: ids.has(req.user.id) });
});
app.post("/api/diary", (req, res) => {
  const b = req.body || {};
  const put = Array.isArray(b.put) ? b.put.slice(0, 2000) : [];
  if (b.merge && put.length) admin.event(req, req.user?.id, "diary", `merge:${put.length}`);
  diaryCall(req, res, { put, ...(typeof b.del === "string" ? { del: b.del.slice(0, 60) } : {}) });
});
// «Читання з поясненнями» (Max 2026-12-04): texts free of copyright with explanations made ahead, a look of its own
// (web/tekst.js, web/tekst/).
require("./tekst").mount(app, { dataDir: DATA_DIR, apiKey: process.env.ANTHROPIC_API_KEY || "", notifyOwner, site: SITE });
// The page's books asked again every day: every such book these branches hold (lent or not), in the background,
// within half of each library's hourly budget (libraries.fill), the oldest answers first.
function libraryFreeRefresh() {
  const ids = new Set(libraries.shelfNow(store.db, LIB_FREE, 60 * 86400000, { any: true }).map((x) => store.canonical(x.id)));
  const list = [...ids].map((id) => [id, store.book(id)]).filter(([id, b]) => libFreeFits(b, id)).map(([, b]) => b);
  libraries.fill(store.db, list, LIB_FREE, { log: console.log });
  return list.length;
}
bg.every("library-free", 3600 * 1000, libraryFreeRefresh, { db: store.db, first: 10 * 60 * 1000 });

app.get("/publishers", (req, res) => {
  res.send(pages.publishersPage({ user: req.user, shelves: shelvesFor(req).map((s) => shelfSummary(req, s, 4)).sort((a, b) => b.fresh - a.fresh), libraries: librariesFor(req) }));
});
// The publisher's books Chytai readers like most (Max, 2026-10-30: «з найвищими оцінками читачів … або у Хочу
// прочитати»): a reader's 4–5 ★, «Хочу прочитати» or «Прочитано» is a vote for the book, a 1–2 ★ takes one back. A translation
// counts its original's entries too (many readers imported the English edition from Goodreads).
// One key for a book's editions and translations.
const workKey = (id) => {
  const c = store.canonical(id);
  const tr = store.translations?.get(c);
  return tr?.size ? [c, ...tr].sort()[0] : c;
};
function shelfFavourites(items, limit = Infinity) {
  const key = workKey;
  const mine = new Map(); // work -> the shelf's item: a Ukrainian title with a cover first
  const rank = (it) => /[а-яіїєґ]/i.test(it.title) * 2 + !!it.cover;
  for (const it of items) {
    const k = key(it.id);
    if (!mine.has(k) || rank(it) > rank(mine.get(k))) mine.set(k, it);
  }
  const by = new Map();
  for (const { id, entry: e } of social.all()) {
    const k = key(id);
    if (!mine.has(k)) continue;
    const x = by.get(k) || by.set(k, { item: mine.get(k), votes: 0, sum: 0, rated: 0, want: 0 }).get(k);
    if (e.rating != null) (x.sum += e.rating), x.rated++, (x.votes += e.rating >= 4 ? 1 : e.rating <= 2 ? -1 : 0);
    else if (e.status === "want") x.want++, x.votes++;
    else if (e.status === "read") x.votes++; // finished without a rating (Max, 2026-10-30); given-up books never get here
  }
  return [...by.values()]
    .filter((x) => x.votes > 0)
    .map((x) => ({ ...x, avg: x.rated ? Math.round((x.sum / x.rated) * 10) / 10 : null }))
    .sort((a, b) => b.votes - a.votes || (b.avg ?? 0) - (a.avg ?? 0) || !!b.item.cover - !!a.item.cover)
    .slice(0, limit);
}
// Publishers whose books the same readers have («Схожі видавництва», Max liked it on the design canvas, 2026-11-13):
// the cosine of the two shelves' readers, at least two in common. A publisher's own books only (Старий Лев sells
// other publishers' too, `edition`). Counted for all shelves at once and kept an hour (~0.1 s on 64 shelves).
let similarKept = { at: 0, map: new Map() };
function similarShelves(shelf) {
  if (Date.now() - similarKept.at > 60 * 60 * 1000) {
    const shelvesOf = new Map(); // work -> shelf ids
    for (const s of store.shelves) {
      if (s.joinOnly || s.draft || s.kind === "free") continue;
      for (const it of visible(s)) {
        if (s.kind === "publisher" && it.edition) continue;
        const k = workKey(it.id);
        (shelvesOf.get(k) || shelvesOf.set(k, new Set()).get(k)).add(s.id);
      }
    }
    const readers = new Map(); // shelf id -> reader ids
    for (const { id, reader } of social.all()) for (const sid of shelvesOf.get(workKey(id)) || []) (readers.get(sid) || readers.set(sid, new Set()).get(sid)).add(reader.id);
    const map = new Map();
    for (const [a, ra] of readers) {
      const near = [];
      for (const [b, rb] of readers) {
        if (a === b) continue;
        let n = 0;
        for (const r of ra.size < rb.size ? ra : rb) if ((ra.size < rb.size ? rb : ra).has(r)) n++;
        if (n >= 2) near.push({ id: b, score: n / Math.sqrt(ra.size * rb.size) });
      }
      map.set(a, near.sort((x, y) => y.score - x.score).slice(0, 10).map((x) => x.id));
    }
    similarKept = { at: Date.now(), map };
  }
  return similarKept.map.get(shelf.id) || [];
}
// What readers do with a publisher's books, one line a book (the page showed «Мова-меч» six times in a row,
// design review 2026-11-13): the newest act, a note first when there is one, and how many others.
function feedByBook(rows, n) {
  const by = new Map();
  for (const r of rows) {
    const k = r.series ? `s:${r.series.name}` : r.book.href;
    (by.get(k) || by.set(k, []).get(k)).push(r);
  }
  return [...by.values()].slice(0, n).map((list) => {
    const noted = list.findIndex((r) => r.entry.note);
    if (noted > 0) list.unshift(...list.splice(noted, 1));
    return list;
  });
}
const SMALL_SHELF = 24; // up to this many books: all of them at once, no search or genres
app.get("/publishers/:id", (req, res) => {
  const shelf = store.shelf(req.params.id);
  if (!shelf || shelf.joinOnly || (shelf.draft && !req.owner)) return res.status(404).send(pages.messagePage({ title: "Немає такого видавництва", text: "", user: req.user }));
  const items = visible(shelf);
  const small = items.length <= SMALL_SHELF;
  const fresh = small ? [] : newest(items).slice(0, 6);
  const works = new Set(items.map((it) => store.canonical(it.id)));
  const liked = shelfFavourites(items);
  const mine = shelvesFor(req).filter((s) => s.id !== shelf.id);
  const byId = new Map(mine.map((s) => [s.id, s]));
  const similar = similarShelves(shelf).map((id) => byId.get(id)).filter(Boolean).slice(0, 5).map((s) => ({ shelf: s, total: visible(s).length }));
  res.send(pages.publisherPage({ part: restPart(req, res), shelf, subscribed: store.subscribed(req.user?.id, shelf.id), user: req.user, fresh, liked, feed: feedByBook(social.feed({ limit: 16, books: works }), 6), similar, all: mine.length + 1, small, visible }));
});
app.get("/publishers/:id/favourites", (req, res) => {
  const shelf = store.shelf(req.params.id);
  if (!shelf || shelf.joinOnly || (shelf.draft && !req.owner)) return res.status(404).send(pages.messagePage({ title: "Немає такого видавництва", text: "", user: req.user }));
  res.send(pages.publisherFavouritesPage({ shelf, user: req.user, liked: shelfFavourites(visible(shelf)) }));
});
// The shelves' address before the 2026-10-20 design.
app.get("/shelf/:id", (req, res) => res.redirect(301, `/publishers/${encodeURIComponent(req.params.id)}`));

const searchHits = (req, q) => store.search(q, { reader: req.user?.id }).map((h) => ({ ...h, book: bookFor(req, h.book, !!h.entry) })).filter((h) => h.book);
const normQ = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// Everything /search shows: books (a genre's name lists that genre's books by rating), authors, readers,
// and books like the first hit on the side.
// How well the words typed name it (Max, 2026-11-16: «кава» put Кавагуті and Кавабата over the books about coffee):
// 2 = each is a whole word of the name, or a Latin name that sounds the same («кінг», King); 1 = each only starts one,
// is another form of one («франко», Франка) or sounds like one of its Latin words («мурак», «франко» → Frank); 0 = not.
const bare = (s) => String(s || "").replace(/ґ/g, "г").replace(/є/g, "е").normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFC"); // «гарі» is Ґарі
// A name's words, bare: kept, for every key typed in the search looked at every author's name again (17% of the page
// process's time in the rehearsal of an ad's visitors, 2026-12-30). Cleared past 60,000 names.
const nameWords = new Map();
function wordsOf(name) {
  let w = nameWords.get(name);
  if (!w) {
    if (nameWords.size > 60000) nameWords.clear();
    nameWords.set(name, (w = bare(normQ(name)).split(" ")));
  }
  return w;
}
function nameFit(nq) {
  const terms = nq.split(" ").filter(Boolean).map((t) => ({ b: bare(t), same: new Set([bare(t), ...store.latinSame(t)]), alts: [...store.latinAlts(t), ...store.forms(t)] }));
  return (name) => {
    if (!name) return 0;
    const words = wordsOf(name);
    let fit = 2;
    for (const t of terms) {
      if (words.some((w) => t.same.has(w))) continue;
      if (!words.some((w) => w.startsWith(t.b) || t.alts.includes(w))) return 0;
      fit = 1;
    }
    return fit;
  };
}
// A query that found nothing, asked again in other words (Max 2026-12-29, the log of empty searches): without what
// isn't the book's name («книга гаррі поттер…», «видавництво …», «… by emily oster», «… книга 1:», «(оригінальна
// назва …)»), or typed on the wrong keyboard («іещкн» is story, «rfdf» is кава).
const FILLER = new Set("книга книги книгу книжка книжки книжку роман автор авторка видавництво видавництва читати онлайн скачати безкоштовно купити аудіокнига pdf epub fb2 by book novel".split(" "));
function plainQuery(q) {
  const s = String(q).replace(/[([].*$/, " ").replace(/(^|[^\p{L}])(?:книга|том|частина|book|vol\.?)\s*№?\s*\d+(?!\p{L})/giu, "$1 ");
  const words = normQ(s).split(" ").filter((w) => w && !FILLER.has(w));
  return words.some((w) => w.length >= 3) ? words.join(" ") : "";
}
const KEYS_EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const KEYS_UK = "йцукенгшщзхїфівапролджєячсмитьбю";
function otherKeyboard(q) {
  const s = String(q).toLowerCase();
  const [from, to] = /[а-яіїєґ]/.test(s) ? [KEYS_UK, KEYS_EN] : [KEYS_EN, KEYS_UK];
  return [...s].map((c) => (from.includes(c) ? to[from.indexOf(c)] : c)).join("");
}
function searchAll(req, q, again = false) {
  if (!q) return {};
  const nq = normQ(q);
  const tag = [...new Set(store.library(OWNER_ID).flatMap((r) => r.book.tags || []))].find((t) => t === nq) || "";
  let hits = searchHits(req, q);
  if (tag) {
    const tagged = [...social.liked().values()].filter((x) => (x.book.tags || []).includes(tag)).sort((a, b) => b.avg - a.avg);
    const seen = new Set(hits.map((h) => h.book.id));
    hits = [...tagged.filter((x) => !seen.has(x.book.id)).map((x) => ({ book: x.book, entry: store.sharedEntry(req.user?.id, x.book.id) })), ...hits].slice(0, 40);
  }
  // A short name («grrm», «гп») finds the authors of what it stands for too.
  const nqs = [nq, normQ(store.aliasQuery(q))].filter(Boolean);
  const fits = nqs.map(nameFit);
  const fit = (name) => Math.max(...fits.map((f) => f(name)));
  const has = (name) => fit(name) > 0;
  // The authors the words name whole first, then those with more readers (of the first 20 by books).
  const authorsFound = (store.authors?.list || [])
    .map((a) => ({ a, fit: Math.max(fit(a.name), fit(a.other)) }))
    .filter((x) => x.fit)
    .sort((x, y) => y.fit - x.fit || y.a.ids.length - x.a.ids.length)
    .slice(0, 20)
    .map(({ a, fit }) => ({ ...a, fit, books: a.ids.length, readers: new Set(a.ids.flatMap((id) => store.readersOf(id).filter((r) => r.entry.status !== "abandoned").map((r) => r.reader))).size }))
    .sort((x, y) => y.fit - x.fit || y.readers - x.readers || y.books - x.books)
    .slice(0, 6);
  const readersFound = auth
    .readers()
    .filter((r) => has(r.name) || r.username.startsWith(nq))
    .map((r) => ({ reader: pub(r), count: Object.keys(store.entriesOf(r.id)).length }))
    .filter((r) => r.count)
    .slice(0, 6);
  // Publishers (and the other shelves) by name; the one named exactly («Readberry») lists its books first.
  const flat = (s) => normQ(s).replace(/ /g, "");
  const shelvesFound = shelvesFor(req)
    .filter((s) => has(s.name) || flat(s.name) === flat(q))
    .slice(0, 6)
    .map((s) => ({ shelf: s, total: visible(s).length }));
  const named = shelvesFound.find((s) => flat(s.shelf.name) === flat(q));
  if (named) {
    const seen = new Set(hits.map((h) => h.book.id));
    const own = [...new Set(visible(named.shelf).map((it) => store.canonical(it.id)))]
      .filter((id) => !seen.has(id))
      .map((id) => ({ book: bookFor(req, store.book(id), !!store.entry(req.user?.id, id)), entry: store.sharedEntry(req.user?.id, id) }))
      .filter((h) => h.book);
    hits = [...own, ...hits].slice(0, 40);
  }
  // Readers' lists by title or intro (Max, 2026-10-28: «І пошук по списках»).
  const listsFound = lists.all().filter((l) => has(l.title) || nqs.some((n) => normQ(l.note).includes(n))).slice(0, 6).map(withCovers);
  // A work's Ukrainian name from Wikidata when our book of it has another (Max, 2026-10-30: «Щоденник Анни Франк» found
  // nothing, though we have «The Diary of a Young Girl»): that book, with the Ukrainian name under it, where the words
  // would put it if it had that name: first for «щоденник анни франк», but «війна» keeps the books called «Війна» over
  // «Війна і мир», and a name the words only start goes under the books that have them whole (store.search's scores).
  const known = authors.findKnown(store, q);
  const knownFit = nameFit(nq);
  for (const w of known.filter((w) => w.books.length).reverse()) {
    const id = store.canonical(w.books[0]);
    const had = hits.find((h) => h.book.id === id);
    const h = had || { book: bookFor(req, store.book(id), !!store.entry(req.user?.id, id)), entry: store.sharedEntry(req.user?.id, id) };
    if (!h.book) continue;
    if (!CYR_RE.test(h.book.title || "") && !store.translationsOf(id).some((t) => CYR_RE.test(t.title || ""))) h.uk = w.uk;
    if (had) continue;
    const fit = knownFit(w.uk);
    const exact = folded(w.uk) === folded(q);
    h.whole = fit === 2;
    h.score = (exact ? 1000 : 0) + (fit === 2 ? 520 : fit ? 20 : 0) + Math.round(30 * Math.log2(1 + store.readersOf(id).length));
    const at = tag || named ? 0 : hits.findIndex((x) => x.score < h.score);
    hits.splice(at < 0 ? hits.length : at, 0, h);
  }
  foldTwins(hits, req);
  const similar = hits.length ? social.alsoLiked([hits[0].book.id], { limit: 4, skip: new Set(hits.map((h) => h.book.id)) }) : [];
  // No book here answers it (none has every word typed in its title or author): the books that exist elsewhere are
  // looked for after the page (/api/search/outside). Not for a genre, a publisher, a reader or a list.
  const words = (s) => folded(s).split(" ");
  const terms = words(q).filter(Boolean);
  const answers = (b) => {
    const all = [b.title, b.altTitle, b.author, b.authorOrig, ...(b.editions || []).map((e) => e.title)].flatMap(words);
    return terms.every((t) => all.some((w) => w.startsWith(t)));
  };
  const outside = !tag && !named && !readersFound.length && !listsFound.length && !hits.some((h) => h.uk || answers(h.book));
  // Nothing has every word (Max, 2026-11-15: «після вільного шляху» for «Пісня відкритого шляху» found nothing): the
  // books that have the most of them, a rarer word counting for more, under «Точно нічого. Може, ви шукали:».
  let near = [];
  let nearAuthors = [];
  let nearShelves = [];
  const nothing = !hits.length && !authorsFound.length && !readersFound.length && !shelvesFound.length && !listsFound.length;
  if (nothing && !again) {
    const plain = plainQuery(q);
    if (plain && plain !== nq) {
      const r = searchAll(req, plain, true);
      if (foundCount(r)) return r;
    }
    // The other keyboard only when it names something whole: «геката» is no «utrfnf».
    if (nq.length >= 4) {
      const r = searchAll(req, otherKeyboard(q), true);
      if (r.hits?.some((h) => h.whole) || r.authors?.some((a) => a.fit === 2)) return r;
    }
  }
  if (nothing && !again && terms.length >= 2) {
    // A word fewer books have weighs more: «історія українського мистецтва» is about «мистецтва» first (2026-11-16).
    const score = new Map();
    const weight = new Map();
    for (const t of new Set(terms.filter((t) => t.length >= 3))) {
      weight.set(t, Math.log2(1 + 200 / Math.max(1, store.docCount(t))));
      const found = searchHits(req, t).slice(0, 30);
      for (const h of found) {
        const s = score.get(h.book.id) || { h, n: 0 };
        s.n += 1 + 1 / found.length;
        score.set(h.book.id, s);
      }
    }
    // Then each found book counts the words it has, a typo of one letter too («після» for «пісня»).
    const close = (a, b) => {
      if (Math.abs(a.length - b.length) > 1 || a.length < 4) return a === b;
      let i = 0;
      while (i < a.length && a[i] === b[i]) i++;
      const [x, y] = [a.slice(i + 1), b.slice(i + 1)];
      return x === y || a.slice(i) === y || a.slice(i + 1) === b.slice(i);
    };
    for (const s of score.values()) {
      const all = [s.h.book.title, s.h.book.author].flatMap(words);
      s.n += terms.filter((t) => all.some((w) => w.startsWith(t) || close(t, w))).reduce((n, t) => n + (weight.get(t) || 1), 0);
    }
    near = [...score.values()].sort((a, b) => b.n - a.n).slice(0, 5).map((s) => s.h);
    // Authors and publishers the same way («Артур Чех» → Артем Чех): only the best scored, first three letters
    // alike count for half a word.
    const fit = (t, w) => (w.startsWith(t) || close(t, w) ? 1 : t.length >= 4 && w.length >= 4 && w.slice(0, 3) === t.slice(0, 3) ? 0.5 : 0);
    const fitName = (name) => (name ? terms.reduce((n, t) => n + Math.max(0, ...words(name).map((w) => fit(t, w))), 0) : 0);
    const best = (items, nameOf) => {
      const scored = items.map((x) => ({ x, n: Math.max(...nameOf(x).map(fitName)) })).filter((s) => s.n >= Math.max(1, terms.length / 2));
      const top = Math.max(0, ...scored.map((s) => s.n));
      return scored.filter((s) => s.n === top);
    };
    nearAuthors = best(store.authors?.list || [], (a) => [a.name, a.other])
      .sort((a, b) => b.x.ids.length - a.x.ids.length)
      .slice(0, 3)
      .map((s) => ({ ...s.x, books: s.x.ids.length }));
    nearShelves = best(shelvesFor(req), (s) => [s.name])
      .slice(0, 3)
      .map((s) => ({ shelf: s.x, total: visible(s.x).length }));
  }
  // Publishers, authors and lists go over the books when the words name them whole, or when no book has the words
  // themselves; an author the words only start («кава» → Кавагуті, Кавабата) goes under the books about coffee.
  const booksNamed = !!(tag || named || hits.some((h) => h.whole || h.uk));
  const under = booksNamed
    ? { shelves: !shelvesFound.some((s) => fit(s.shelf.name) === 2), authors: !authorsFound.some((a) => a.fit === 2), lists: !listsFound.some((l) => fit(l.title) === 2) }
    : {};
  return { hits, authors: authorsFound, readers: readersFound, shelves: shelvesFound, lists: listsFound, similar, tag, outside, near, nearAuthors, nearShelves, under };
}
const folded = (s) => normQ(s).replace(/є/g, "е").replace(/ґ/g, "г").normalize("NFKD").replace(/\p{M}/gu, "");
// How many things a search found, for the search log (admin.searched): books, authors, readers, shelves, lists.
const foundCount = (r) => r.hits.length + r.authors.length + r.readers.length + r.shelves.length + r.lists.length;
// Search as you type asks for every pause in typing; only the query the reader stopped at is counted: the page
// sends it to /api/searched (app.js), and the count of results is taken from here, from the last few queries.
const lastFound = new Map();
app.get("/search", (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 100);
  const results = searchAll(req, q);
  if (q) admin.searched(req, req.user?.id, q, foundCount(results));
  res.send(pages.searchPage({ q, user: req.user, results }));
});
// The same results as an HTML fragment, for search as you type.
app.get("/api/search", (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 100);
  const results = searchAll(req, q);
  lastFound.delete(q), lastFound.set(q, foundCount(results));
  if (lastFound.size > 500) lastFound.delete(lastFound.keys().next().value);
  res.set("Cache-Control", "no-store").send(pages.searchResults({ q, user: req.user, ...results }));
});
// Books that exist but are not on Chytai, for a search that found none here (pages.outsideResults; Max, 2026-10-30):
// book.ua (the only one that knows new Ukrainian books well, Max 2026-12-29: «я тітуба»), the known works of our authors
// (Wikidata), then Google Books and Open Library, five at most, none we have after all.
// No Claude here: a search costs nothing.
const bookuaSeen = new Map(); // query -> { at, list }, an hour
async function bookuaFor(q) {
  const had = bookuaSeen.get(q);
  if (had && Date.now() - had.at < 3600e3) return had.list;
  let hits;
  try {
    hits = await catalogs.bookuaSearch(q, { timeout: 6000 });
  } catch (e) {
    console.error(`search outside: book.ua: ${e.message}`);
    return [];
  }
  const list = hits
    .filter((h) => /українськ|англійськ/i.test(h.language) && h.format !== "Аудіо")
    .map((h) => ({ title: h.title.replace(/^«([^»]+)»/, "$1"), author: h.author, cover: /^https:\/\/i\.book\.ua\//.test(h.cover) ? h.cover : "", isbns: h.isbn ? [h.isbn] : [], published: h.year || null, bookua: h.url, language: /українськ/i.test(h.language) ? "українська" : "англійська" }))
    .filter((b) => !isRussian(b) && !catalogs.isAdult(b));
  if (bookuaSeen.size > 500) bookuaSeen.clear();
  bookuaSeen.set(q, { at: Date.now(), list });
  return list;
}
app.get("/api/search/outside", async (req, res) => {
  const asked = String(req.query.q || "").trim().slice(0, 100);
  const q = plainQuery(asked) || asked;
  const out = [];
  const seen = new Set();
  const put = (b) => {
    const key = `${folded(b.title).split(" ").slice(0, 4).join(" ")}|${folded(b.author).split(" ").pop()}`;
    if (!b.title || seen.has(key) || out.length >= 5) return;
    seen.add(key);
    // Ours after all (an edition the search missed): not offered as new.
    if (store.findWork(b)) return;
    out.push(b);
  };
  if (q.length >= 2) {
    const late = () => new Promise((r) => setTimeout(() => r([]), 6000));
    const [bookua, google, ol] = await Promise.all([
      Promise.race([bookuaFor(q), late()]),
      Promise.race([enrich.searchGoogle(q, process.env.GOOGLE_BOOKS_KEY || ""), late()]),
      Promise.race([enrich.searchOpenLibrary(q, { limit: 4 }), late()]),
    ]);
    // Only what the words name (Max 2026-10-30: «метод казана» got a Tatar anthology from Google): every word typed
    // starts a word of the title or the author, give or take a Ukrainian ending; no Russian titles.
    const terms = folded(q).split(" ").filter(Boolean);
    const named = (b) => {
      const words = folded(`${b.title} ${b.author}`).split(" ");
      return !/[ыэъё]/i.test(b.title) && terms.every((t) => words.some((w) => w.startsWith(t.length >= 5 ? t.slice(0, t.length - 2) : t)));
    };
    for (const b of bookua.filter(named)) put({ ...b, from: "book.ua" });
    for (const w of authors.findKnown(store, q)) if (!w.books.length) put({ title: w.uk, author: w.author, href: w.href, published: w.year || null, qid: w.qid, from: "Wikidata" });
    // Only Ukrainian or English (Max 2026-11-23, bot №43: a German «Call the Midwife» became a book here): Google's
    // edition language; Open Library's work languages, or none given and a Cyrillic title.
    const ukEn = (b) => (b.langs ? b.langs.some((l) => l === "eng" || l === "ukr") || (!b.langs.length && /[а-яіїєґ]/i.test(b.title)) : b.lang === "en" || b.lang === "uk");
    for (const b of google.filter((b) => named(b) && ukEn(b))) put({ ...b, from: "Google Books" });
    for (const b of ol.filter((b) => named(b) && ukEn(b))) put({ ...b, from: "Open Library" });
  }
  admin.event(req, req.user?.id, "outside", out.length ? "shown" : "none");
  res.set("Cache-Control", "no-store").send(pages.outsideResults({ q: asked, user: req.user, books: out, after: req.query.after === "1" }));
});
// A book from outside picked in search (pages.outsideResults): made here (or found, if we have it after all) and opened.
// Guests too (Max, 2026-10-30: «якщо чувак на неї клікає, то ми автоматично створюємо цю сторінку»), at most ten new
// books an hour from one address; the owner gets a letter for each new one.
const opened = new Map(); // address -> [times]
app.post("/api/search/open", (req, res) => {
  const back = `/search?${new URLSearchParams({ q: String(req.body.q || "") })}`;
  let p = {};
  try {
    p = JSON.parse(String(req.body.pick || "{}"));
  } catch {}
  const title = String(p.title || "").trim().slice(0, 200);
  if (!title) return res.redirect(back);
  const isbns = [].concat(p.isbns || []).map(String).filter((x) => /^[\dX]{10,13}$/.test(x)).slice(0, 20);
  const book = { title, author: String(p.author || "").trim().slice(0, 200), isbns };
  const had = store.findWork(book);
  if (had) return res.redirect(store.href(had));
  const ip = req.ip || "";
  const times = (opened.get(ip) || []).filter((t) => Date.now() - t < 3600e3);
  if (!req.user && times.length >= 10) return res.redirect(back);
  opened.set(ip, [...times, Date.now()]);
  if (opened.size > 5000) opened.clear();
  const links = [];
  if (/^https:\/\/(books\.google\.[a-z.]+|play\.google\.com)\//.test(p.google || "")) links.push({ label: "Google Books", url: p.google });
  // The shop's page and the edition's language come from our own copy of the answer, not from the form.
  const bookua = p.from === "book.ua" && [...bookuaSeen.values()].flatMap((x) => x.list).find((b) => b.title === book.title && b.author === book.author);
  if (bookua) links.push({ label: "book.ua", url: bookua.bookua });
  if (/^Q\d+$/.test(p.qid || "")) links.push({ label: "Wikidata", url: `https://www.wikidata.org/wiki/${p.qid}` });
  const made = store.addBook({
    ...book,
    cover: /^https:\/\/(covers\.openlibrary\.org|books\.google\.[a-z.]+|books\.googleusercontent\.com|i\.book\.ua)\//.test(p.cover || "") ? p.cover : "",
    links,
    source: "search",
    ...(bookua ? { language: bookua.language } : {}),
    ...(/^\/works\/OL\w+$/.test(p.ol || "") ? { ol: p.ol } : {}),
    ...(Number(p.published) ? { published: Number(p.published) } : {}),
  });
  admin.event(req, req.user?.id, "outside", "open");
  console.log(`search pick ${req.user ? `@${req.user.username}` : "guest"}: ${made.title} (${p.from || "?"})`);
  if (!req.owner) notifyOwner(`Нова книжка з пошуку: ${made.title}`, [`${req.user ? `${req.user.name} (@${req.user.username}, ${site(req)}${req.user.href})` : "Гість"} не знайшов(ла) на Chytai «${String(req.body.q || "").slice(0, 100)}» і відкрив(ла) книжку з ${p.from || "пошуку"}:`, "", `• ${made.title}${made.author ? ` — ${made.author}` : ""}  ${site(req)}${store.href(made.id)}`].join("\n"));
  details({ ids: [made.id] });
  res.redirect(store.href(made.id));
});
// Taps and script errors from app.js (sendBeacon), for /admin/traffic and /admin/speed: counts only (admin.tap).
app.post("/api/tap", (req, res) => {
  const b = req.body || {};
  admin.tap(req, req.user?.id, { path: b.path, block: b.block, target: b.target, pos: b.pos, visit: cookies(req).chytai_here, pid: b.pid, to: b.to });
  res.status(204).end();
});
// A page opened, and later how long it was on screen (app.js): admin.opened, guests' views and visits' paths.
// A browser a robot drives (navigator.webdriver) is no guest. The first beacon of a guest's page is kept in memory
// (400 at most: user agent, language, time zone, screen, the address's first two numbers) for /agent/guests, to tell
// a robot with scripts and no cookies apart (2026-11-23: ~80 one-page «guests» an hour since 22.11).
const guestSample = [];
// The robot of 22.11 (seen on /agent/guests 2026-11-23): time zone Asia/Shanghai, browser language English, a year-old
// Chrome or Firefox from a new address each page. A guest with that zone and language is not counted.
const robotBeacon = (b) => b.wd === "1" || (/^Asia\/(Shanghai|Chongqing|Harbin|Urumqi)$/.test(String(b.tz || "")) && /^en\b/i.test(String(b.lang || "")));
app.post("/api/seen", (req, res) => {
  const b = req.body || {};
  if (!req.user && b.phone != null && b.sec == null) {
    guestSample.push({ at: new Date().toISOString(), path: String(b.path || "").slice(0, 60), cookie: !!cookies(req).chytai_seen, wd: b.wd === "1", tz: String(b.tz || "").slice(0, 40), lang: String(b.lang || "").slice(0, 20), scr: String(b.scr || "").slice(0, 12), al: String(req.headers["accept-language"] || "").slice(0, 40), ua: String(req.headers["user-agent"] || "").slice(0, 160), net: String(req.ip || "").split(/[.:]/).slice(0, 2).join(".") });
    if (guestSample.length > 400) guestSample.shift();
  }
  if (robotBeacon(b) && !req.user) return res.status(204).end();
  admin.opened(req, req.user?.id, { visit: cookies(req).chytai_here, path: b.path, pid: b.pid, sec: b.sec, depth: b.depth, phone: b.phone === "1", blocks: b.blocks });
  res.status(204).end();
});
app.post("/api/js-error", (req, res) => {
  const where = String(req.body?.path || "").startsWith("/") ? require("./admin").sectionOf(String(req.body.path).slice(0, 200)) : "?";
  admin.event(req, req.user?.id, "js", `${where}: ${String(req.body?.message || "").slice(0, 100)}`);
  res.status(204).end();
});
// With `pick` a result was opened (its place among the results' links); `again` = the query was logged before.
app.post("/api/searched", (req, res) => {
  const q = String(req.body?.q || "").trim().slice(0, 100);
  const pick = parseInt(req.body?.pick, 10) || 0;
  if (q && !req.body?.again) admin.searched(req, req.user?.id, q, lastFound.has(q) ? lastFound.get(q) : foundCount(searchAll(req, q)));
  if (q && pick > 0) admin.picked(req, req.user?.id, q, pick);
  res.status(204).end();
});

// The sitemap: every public page, so search engines need not discover 16 thousand books by links.
// Built at most once an hour and kept in memory (walking the catalog takes a moment; crawlers ask often).
// Left out: books in Russian, draft sources, readers' pages.
let sitemap = { at: 0, xml: "" };
app.get("/sitemap.xml", (req, res) => {
  if (Date.now() - sitemap.at > 3600 * 1000) {
    const t0 = Date.now();
    const origin = `https://${DOMAIN || req.get("host")}`;
    const urls = ["/", "/community", "/publishers", "/updates", "/market", "/map", "/libraries", "/help", "/privacy", "/tekst", ...require("./tekst").load().map((t) => `/tekst/${t.slug}`)];
    for (const shelf of store.shelves) if (!shelf.draft && !shelf.joinOnly) urls.push(`/publishers/${encodeURIComponent(shelf.id)}`);
    const ru = new Set();
    // Only books a reader said something about (store.withReaders, Max 2026-12-01): the rest stay on the site, noindex.
    const kept = store.withReaders();
    for (const w of authors.allWorks(store)) {
      const b = store.book(w.id);
      if (b && !isRussian(b)) kept.has(store.canonical(w.id)) && urls.push(b.href);
      else if (b) ru.add(w.id);
    }
    // An author with fewer than two non-Russian books is left out: one book's author page mostly repeats the
    // book page (Max 2026-10-26), and none goes to Russian editions (Max 2026-10-25). The second book adds them.
    // And one of them read by someone: an author page nobody reads is noindex too (Max 2026-12-01).
    for (const a of store.authors?.list || []) {
      const ids = new Set((a.ids || []).map((id) => store.canonical(id)).filter((id) => !ru.has(id)));
      if (ids.size >= 2 && [...ids].some((id) => kept.has(id))) urls.push(a.href);
    }
    // Readers' pages are not listed: noindex (Max, 2026-10-21), their notes live on the book pages.
    // Editorial lists are (Max, 2026-10-28): a whole list answers searches like «що почитати восени».
    for (const l of lists.editorials()) urls.push(l.href);
    // The Club (Max, 2026-11-01): its topics without spoilers, not those of a reader who keeps their pages out of search.
    urls.push("/club");
    for (const t of club.forSitemap()) if (!t.reader.noindex) urls.push(t.href);
    // Book events (Max 2026-11-15): /calendar and each upcoming event's own page.
    urls.push("/calendar");
    for (const e of calendar.upcoming()) urls.push(calendarLib.eventPath(e));
    sitemap = { at: Date.now(), xml: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${pages.esc(origin + u)}</loc></url>`).join("\n")}\n</urlset>\n` };
    console.log(`sitemap: ${urls.length} addresses in ${Date.now() - t0} ms`);
  }
  res.type("application/xml").set("Cache-Control", "public, max-age=3600").send(sitemap.xml);
});

// The book's overview with the titles it names linked to their pages (advice.linkTitles).
const linkedOverview = (book) => {
  const o = advice.overviewOf(book.id);
  return o && { ...o, text: advice.linkTitles(o.text, book, `${o.book}|${o.created}|${store.canonical(book.id)}`) };
};
// «Читають разом» (Max 2027-01-01, social.together) for the book's page and the reader's card: without what this reader
// has read or given up, each in the edition they see.
function togetherFor(req, id, limit) {
  const mine = req.user?.id;
  const done = (b) => [b.id, ...(store.translations?.get(store.canonical(b.id)) || [])].some((i) => ["read", "reading", "abandoned"].includes(store.entry(mine, store.canonical(i))?.status));
  return social.together(id, { limit, skip: mine ? done : null }).map((b) => workFor(req, b));
}
// «Читають разом» where the book's readers share enough books (Max 2027-01-01: in place of «Також сподобалось»);
// else, as before, «Читали це, сподобалось і це»; when nothing is like this book yet, four of the publishers' new books instead,
// not tied to it (Max, 2026-10-23: «дефолтний сайдбар для таких книжок», «Новинки видавництв»).
function alsoFor(req, id) {
  const together = togetherFor(req, id, 4);
  if (together.length) return { also: together, alsoTitle: "Читають разом" };
  // In the Ukrainian edition, or the original by the reader's choice (workFor).
  const also = social.alsoForBook(id, { limit: 4 }).map((b) => workFor(req, b));
  // Nobody has liked this book yet, so what is here is matched by genre, not by its readers (usability review
  // 2026-10-28: «Читали це, сподобалось і це» under «Брати Райти», which no one had read).
  const liked = store.readersOf(id).some((r) => (r.entry.rating ?? 0) >= 4);
  if (also.length) return liked ? { also } : { also, alsoTitle: "Схожі книжки" };
  const seen = new Set([store.canonical(id)]);
  const fresh = shelvesFor(req).flatMap((sh) => visible(sh).filter((it) => it.isNew && it.cover));
  const out = [];
  for (const it of fresh.sort(() => Math.random() - 0.5)) {
    const b = store.book(it.id);
    if (!b || seen.has(b.id) || isRussian(b)) continue;
    seen.add(b.id);
    out.push(b);
    if (out.length >= 4) break;
  }
  return { also: out, alsoTitle: "Новинки видавництв" };
}
// Discovery blocks under «Читали це, сподобалось і це» (Max, 2026-10-23): the best rated books of the
// book's genre, the new books of its publisher, and one random book a reader rated 4,5+ and wrote about.
function discovery(req, book, also = []) {
  const skip = new Set([book.id, ...store.translationsOf(book.id).map((t) => t.id), ...also.map((b) => b.id)]);
  // By the main genre only, on both sides: «Соляріс» has «психологія» somewhere in its tags too (Max 2026-10-23).
  const genre = mainGenres(book.tags)[0];
  const inGenre = genre
    ? [...social.liked().values()]
        .filter((x) => !skip.has(x.book.id) && mainGenres(x.book.tags)[0] === genre)
        // Four of the well rated ones, different every time (Max 2026-10-23: «ті самі книжки» on every page).
        .map((x) => ({ x, r: Math.random() + (x.book.cover ? 0.5 : 0) }))
        .sort((a, b) => b.r - a.r)
        .map(({ x }) => x)
        .slice(0, 4)
        .map((x) => x.book)
    : [];
  // The publisher: the book's own shelf or an edition's, the first with new books.
  // A shop reselling another publisher's book («Старий Лев» selling Meridian Czernowitz's «Бурчак», its
  // edition names that publisher) is not the book's publisher (Max, 2026-10-25).
  const own = new Set([book.shelf, ...(book.editions || []).filter((e) => !e.edition).map((e) => e.shelf?.id || e.shelf)].filter(Boolean));
  let fresh = null;
  for (const sh of shelvesFor(req).filter((sh) => own.has(sh.id) && sh.kind !== "free")) {
    const items = [];
    for (const it of visible(sh).filter((it) => it.isNew && it.cover)) {
      const b = store.book(it.id);
      if (!b || skip.has(b.id) || isRussian(b) || items.some((x) => x.id === b.id)) continue;
      items.push(b);
      if (items.length >= 4) break;
    }
    if (items.length >= 2) {
      fresh = { shelf: sh, books: items };
      break;
    }
  }
  const pick = social.picks(3).find((p) => !skip.has(p.book.id) && !inGenre.some((b) => b.id === p.book.id)) || null;
  return { inGenre: genre && inGenre.length >= 2 ? { genre, books: inGenre } : null, fresh, pick };
}
// Off for now (Max, 2026-10-23: «Решту поки ні»): authorAbout() asks Wikidata, so it is not even called.
const SHOW_AUTHOR_ABOUT = false;
const parallels = new (require("./parallel").Parallel)(store); // «Читати паралельно» (parallel.js)
// «Ще почитати» from the reader's explanations on a book page: hidden for now (Max 2026-12-02, «щось не подобається
// мені. Будемо Читалку спочатку»); the reader still posts it to reader_more.
const SHOW_MORE_READ = false;
// «Про автора» and the book's awards (Max, 2026-10-23), from Wikidata through authors.aboutNow(): the
// first of the book's authors Wikidata knows. Nothing yet on the first view of an author's book.
function authorAbout(book) {
  const a = [book.author, book.authorOrig].flatMap((x) => authors.splitAuthors(x)).map((n) => store.authors?.byName(n)).find((x) => x?.qid);
  if (!a) return {};
  const info = authors.aboutNow(store, a.qid, { log: console.log });
  if (!info) return {};
  const ids = new Set([book.id, ...store.translationsOf(book.id).map((t) => t.id)]);
  const awards = authors
    .matchWorks(store, a, info.works || [])
    .filter((w) => w.books.some((b) => ids.has(b.id)))
    .flatMap((w) => w.awards)
    .filter((x, i, all) => all.findIndex((y) => y.name === x.name) === i)
    .sort((x, y) => (x.year || 9999) - (y.year || 9999));
  return { awards, authorInfo: info.person && { ...info.person, name: a.name, href: a.href, books: a.ids.length } };
}
// «Читати безкоштовно» and «Завантажити EPUB» on a free book's page go through here, so /admin/traffic can count
// the guests who used them; then on to the reader, which opens the book without an account.
for (const what of ["read", "epub"]) {
  app.get(`/go/${what}/:id`, (req, res) => {
    const id = store.resolve(req.params.id);
    const free = id && freeFileFor(store.bookPage(id));
    if (!free || (what === "epub" && free.readerOnly)) return res.redirect(id ? store.href(id) : "/");
    admin.guestTap(req, req.user?.id, what, cookies(req));
    res.redirect(`${READER_URL}/${what === "epub" ? "free-file" : "free"}/${encodeURIComponent(free.name)}`);
  });
}
// A book's link picture (Max 2026-12-02: only books with readers' ratings or notes, as for Google): cover, title,
// author, the stars; the rest keep the cover alone.
function bookOg(book, thin) {
  if (thin || isRussian(book) || !book.cover) return "";
  const s = social.stats(book.id);
  const notes = s.rated ? 0 : readersOf(book.id).filter((r) => publicNote(r.entry.note || "").trim()).length;
  if (!s.rated && !notes) return "";
  const year = /^\d{4}/.test(String(book.published || "")) ? String(book.published).slice(0, 4) : "";
  return ogUrl("book", { cover: book.cover, kicker: mainGenres(book.tags).slice(0, 2).join(" · "), title: book.title, author: book.author || "", year, avg: s.avg != null ? s.avg.toFixed(1).replace(".", ",") : "", rated: s.rated, notes }, book.cover);
}
app.get("/book/:id", (req, res) => {
  const id = store.resolve(req.params.id);
  if (!id) return res.status(404).send(pages.messagePage({ title: "Немає такої книжки", text: "", user: req.user }));
  // One address per work: an id, an edition id or an old slug redirects to the canonical one.
  // For a day only: addresses move as works part and merge, and a browser keeps a bare 301 forever.
  if (store.href(id) !== `/book/${encodeURIComponent(req.params.id)}`) return res.set("Cache-Control", "public, max-age=86400").redirect(301, store.href(id));
  // A Russian edition's page is for the readers who have it; others get the Ukrainian book (2026-12-25).
  if (!store.entry(req.user?.id, id) && isRussian(store.book(id))) {
    const uk = store.ukTwin(id);
    if (uk) return res.set("Cache-Control", "no-store").redirect(302, uk.href);
    return res.status(404).send(pages.messagePage({ title: "Немає такої книжки", text: "", user: req.user }));
  }
  // After bookFor: a draft shelf's rows are gone before they fold into the shop's.
  const book = withShops(bookFor(req, store.bookPage(id), !!store.entry(req.user?.id, id)));
  if (!book) return res.status(404).send(pages.messagePage({ title: "Немає такої книжки", text: "", user: req.user }));
  const file = readerFileFor(req.user?.id, book);
  const free = !file && freeFileFor(book);
  const parallel = parallels.forBook(book.id);
  const inParallel = parallel ? null : parallels.within(book.id);
  const alsoBooks = parallel ? { also: [] } : alsoFor(req, book.id);
  const myLists = req.user ? lists.of(req.user.id).map((l) => ({ id: l.id, title: l.title, count: l.count, has: lists.has(l.id, book.id) })) : null;
  const thin = !store.withReaders().has(store.canonical(book.id));
  res.send(pages.bookPage({ og: bookOg(book, thin), thin, places: req.user ? places.get(store.db, req.user.id) || { shops: [], libs: [] } : null, ukrlib: openLinks.linkFor(store, book), sluhay: SLUHAY_PUBLIC || req.owner ? sluhay.linkFor(book) : null, bookflow: bookflow.linkFor(book),...(SHOW_AUTHOR_ABOUT ? authorAbout(book) : {}), ...discovery(req, book, [...(parallel || inParallel || []).map((x) => x.book), ...alsoBooks.also]), lists: lists.withBook(book.id).map(withCovers), myLists, club: club.mark(req.user?.id, club.ofBook(book.id)), freeRead: !!free, freeFile: !!free && !free.readerOnly, book, entry: store.sharedEntry(req.user?.id, book.id), now: !!req.user && nowIds(req.user.id).has(store.canonical(book.id)), user: req.user, readUrl: file ? `${READER_URL}/?open=${encodeURIComponent(file.name)}` : free ? `${READER_URL}/free/${encodeURIComponent(free.name)}` : "", shelf: book.shelf && (req.owner || !isDraft(book.shelf)) ? store.shelf(book.shelf) : null, publisher: ((p) => (p?.shelf && !req.owner && isDraft(p.shelf.id) ? null : p))(store.publisherOf(book)), inLibrary: inLibraryMap(req), readers: withLikes(req, newestNotes(readersOf(book.id))), ...alsoBooks, writings: reviews.of(book.id), reviewError: String(req.query.review_error || "").slice(0, 300), editionError: String(req.query.edition_error || "").slice(0, 300), ukAsk: ukAskFor(req, book) || (req.user && req.query.edition_error ? "ask" : null), advice: advice.state(req.user, book.id), overview: linkedOverview(book), overviewVote: advice.voteOf(book.id, req.user?.id), moreRead: SHOW_MORE_READ ? moreRead(book) : null, parallel, inParallel, event: bookEvent(book), quiz: quizLink(req, "book", book.id) }));
});

// A translation and its original in one list are one card (Max, 2026-10-25: two rows «трохи плутає»; 2026-10-26: the same
// in search): the Ukrainian edition leads, the other pages are a line under its title. Readers and ratings are shared anyway.
// A reader who chose originals in /settings sees the original lead and «українською: …» under it.
function foldTwins(hits, req) {
  const seen = new Set();
  for (let i = 0; i < hits.length; i++) {
    if (seen.has(hits[i].book.id)) {
      hits.splice(i--, 1);
      continue;
    }
    const twins = hits[i].twins || store.translationsOf(hits[i].book.id);
    const group = [hits[i], ...twins.map((t) => hits.find((h) => h.book.id === t.id)).filter(Boolean)];
    for (const h of group) seen.add(h.book.id);
    let lead = group.find((h) => CYR_RE.test(/\p{L}/u.test(h.book.title || "") ? h.book.title : h.book.author || "")) || group[0]; // «1984»: by the author's alphabet
    const orig = req?.user?.originals && group.find((h) => h.book.id === origWork(lead.book).id);
    if (orig) lead = orig;
    hits[i] = { ...lead, entry: lead.entry || group.find((h) => h.entry)?.entry, others: group.filter((h) => h !== lead).map((h) => h.book) };
  }
  return hits;
}

// An author: their works from Wikidata (linked to our books of them) and every book of theirs we have.
app.get("/author/:slug", async (req, res) => {
  const author = store.authors.bySlug.get(req.params.slug);
  // «-2» slugs come and go as same-named authors merge or part (Google kept /author/reid-hoffman-2, 2026-10-26).
  const base = !author && req.params.slug.replace(/(-2)+$/, "");
  if (base && base !== req.params.slug && store.authors.bySlug.get(base)) return res.redirect(301, store.authors.bySlug.get(base).href);
  if (!author) return res.status(404).send(pages.messagePage({ title: "Немає такого автора", text: "", user: req.user }));
  const works = author.qid ? authors.matchWorks(store, author, await authors.wikidataWorks(store, author.qid, { log: console.log })) : [];
  const shown = new Set(works.flatMap((w) => w.books.map((b) => b.id)));
  const hits = author.ids
    .map((id) => ({ book: bookFor(req, store.book(id), !!store.entry(req.user?.id, id)), entry: store.sharedEntry(req.user?.id, id) }))
    // Box sets and workbooks are noise on an author's page (Max 2026-10-25, James Clear: «Комплект»,
    // «Посібник для змін» next to «Атомні звички»); their own pages stay. A reader's own copy still shows.
    .filter((h) => h.book && (h.entry || !(h.book.bundle || /комплект|workbook|робочий зошит/i.test(`${h.book.title} ${h.book.altTitle || ""} ${h.book.origTitle || ""}`))))
    .map((h) => {
      const { avg, readers, rated } = social.stats(h.book.id);
      return { ...h, avg, readers, rated };
    })
    // Most read first, then the best rated (one 5★ no longer beats ten 4★ ones, Max 2026-10-28), then ours.
    .sort((a, b) => b.readers - a.readers || (b.avg ?? -1) - (a.avg ?? -1) || !!b.entry - !!a.entry || shown.has(a.book.id) - shown.has(b.book.id) || a.book.title.localeCompare(b.book.title, "uk"))
    .map((h) => ({ ...h, twins: store.translationsOf(h.book.id) }));
  foldTwins(hits, req);
  for (const h of hits) {
    h.series = store.seriesOf(h.book.id);
    // A shop's lone volume («Ритм війни. Хроніки Буресвітла. Книга 4») is in its original's series.
    if (!h.series || h.series.key.startsWith("shelf:")) {
      const t = (h.others || []).map((o) => store.seriesOf(o.id)).find((s) => s && !s.key.startsWith("shelf:"));
      if (t) h.series = { ...t, name: h.series?.name && CYR_RE.test(h.book.title) ? store.cycleInfo.get(t.key)?.uk || t.name : t.name };
    }
  }
  // A volume we have only in Ukrainian, untied to the original («Танок драконів»): its title is a Wikidata member's.
  for (const h of hits.filter((h) => !h.series)) {
    const t = norm(h.book.title);
    for (const key of new Set(hits.map((x) => x.series?.key).filter(Boolean))) {
      // Or another edition's title on this page before its first dot («Бенкет круків. Пісня льоду і полум'я. Книга 4»).
      const ours = hits.filter((x) => x.series?.key === key).map((x) => ({ n: x.series.n, uk: x.book.title.split(/[.(:]/)[0] }));
      const m = [...(store.cycleInfo.get(key)?.members || []), ...ours].find((m) => [m.uk, m.en].some((x) => norm(x).length >= 4 && (t === norm(x) || t.startsWith(norm(x) + " "))));
      if (m) {
        const s = hits.find((x) => x.series?.key === key).series;
        h.series = { ...s, n: m.n };
        break;
      }
    }
  }
  // A shop edition Wikidata doesn't know («Ритм війни. Хроніки Буресвітла. Книга 4», alone in a series of
  // its own shop shelf) joins a series of the page whose name its title carries, at the number it gives.
  const size = new Map();
  for (const h of hits) if (h.series) size.set(h.series.key, (size.get(h.series.key) || 0) + 1);
  const named = [...new Map(hits.filter((h) => h.series?.name && size.get(h.series.key) > 1).map((h) => [h.series.key, h.series])).values()];
  for (const h of hits.filter((h) => !h.series || size.get(h.series.key) === 1)) {
  const n = Number((h.book.title.match(/(?:книга|кн\.|том|book)\s*(\d+)/i) || [])[1]) || h.series?.n;
  // By any of the series' names («Хроніки Буресвітла» when the page's lead volume is «The Stormlight Archive»).
  const s = n && named.find((x) => [x.name, store.cycleInfo.get(x.key)?.uk, store.cycleInfo.get(x.key)?.name].some((nm) => nm && nm.length >= 5 && h.book.title.toLowerCase().includes(nm.toLowerCase())));
  if (s) h.series = { ...s, n };
  else if (!h.series && n > 1) h.series = { key: "", name: "", n }; // a later volume all the same: not where to start
  }
  // One tile per volume: two editions at one place in a series that nobody paired («Експансія. Кн. 1» and
  // «Leviathan Wakes») are one book, the Ukrainian one shown; a whole-series entry («The Expanse») is no edition.
  {
    const at = new Map();
    for (const h of hits) if (h.series?.key) (at.get(`${h.series.key}|${h.series.n}`) || at.set(`${h.series.key}|${h.series.n}`, []).get(`${h.series.key}|${h.series.n}`)).push(h);
    const gone = new Set();
    for (const g of at.values()) {
      if (g.length < 2) continue;
      const lead = g.find((h) => CYR_RE.test(h.book.title)) || g[0];
      for (const h of g) if (h !== lead) (lead.others = [...(lead.others || []), h.book, ...(h.others || [])]), gone.add(h), (lead.entry ||= h.entry), (lead.readers += h.readers);
    }
    for (let i = hits.length - 1; i >= 0; i--) if (gone.has(hits[i])) hits.splice(i, 1);
    // Each edition once (two translations of Wool both brought the original), and not the whole series' own item.
    for (const h of hits)
      if (h.others) {
        const names = h.series ? [h.series.name, store.cycleInfo.get(h.series.key)?.name, store.cycleInfo.get(h.series.key)?.uk].filter(Boolean).map(norm) : [];
        const seen = new Set([h.book.id]);
        h.others = h.others.filter((o) => !seen.has(o.id) && seen.add(o.id) && !names.includes(norm(o.title)));
      }
  }
  const about = author.qid ? authors.aboutNow(store, author.qid, { log: console.log })?.person : null;
  // «З чого почати» written by Sonnet (catalogpasses «author-start», Max 2026-11-11), always on.
  const editorial = authorStart(author.key);
  // Who reads this author, and what else those readers rated highest.
  const ids = new Set(hits.map((h) => h.book.id));
  const mineIds = new Set(hits.flatMap((h) => [h.book.id, ...(h.twins || []).map((t) => t.id)]).map((id) => store.canonical(id)));
  const who = [...new Set(hits.flatMap((h) => store.readersOf(h.book.id).filter((r) => r.entry.status !== "abandoned").map((r) => r.reader)))]
    .map((id) => ({ reader: pub(notReview(auth.reader(id))), rows: store.library(id) }))
    .filter((r) => r.reader)
    // What each reader gave this author's books, best first («Воно ★5, Сяйво ★4»), not their shelf's size (usability review #8).
    .map(({ reader, rows }) => ({ reader, count: rows.length, read: rows.filter((r) => r.status === "read").length, mine: rows.filter((r) => mineIds.has(store.canonical(r.id))).sort((x, y) => (y.rating ?? -1) - (x.rating ?? -1)).map((r) => ({ ...r, book: workFor(req, r.book) || r.book })) }));
  // With one or two readers «також люблять» is one person's shelf, not a pattern: from three on.
  // And only books of a genre the author writes in: three readers of Applebaum «also liked» Build and Skunk Works
  // (2026-12-23). Fewer than two such books is no pattern either.
  const genres = new Set(hits.flatMap((h) => tagsOf(h.book)));
  const alike = who.length < 3 ? [] : social.alsoLiked([...ids], { limit: 12, skip: ids }).filter((b) => !author.ids.includes(b.id) && tagsOf(b).some((t) => genres.has(t))).slice(0, 4);
  const also = alike.length < 2 ? [] : alike;
  // What the reader has: a later volume read means the earlier ones too (store.readLater).
  const mine = req.user ? store.inLibrary(req.user.id) : null;
  if (mine)
    for (const h of hits) {
      const own = [h.book.id, ...(h.others || []).map((o) => o.id)].map((id) => mine.get(id) || mine.get(store.canonical(id))).find(Boolean);
      h.mine = own?.status || (h.series && [h.book.id, ...(h.others || []).map((o) => o.id)].some((id) => store.readLater(mine, id)) ? "read" : "");
    }
  const pairing = req.user?.owner ? store.translationPairing(author) : null;
  res.send(pages.authorPage({ thin: !who.length, author, about, works, hits, user: req.user, readers: who, also, pairing, editorial, events: calendar.forAuthor(author.slug), pastEvents: calendar.pastForAuthor(author.slug), watching: calendar.isWatching(req.user?.id, "author", author.slug), members: (key) => store.cycleInfo.get(key)?.members || [] }));
});

// The stored answer of the «author-start» pass for an author (table ai_answer once applied; until then the trial's),
// when it names at least one of our books.
function authorStart(key) {
  const row = store.db.prepare("SELECT answer FROM ai_answer WHERE pass = 'author-start' AND id = ?").get(key);
  const a = row ? JSON.parse(row.answer) : aiPasses.get("author-start")?.state()?.items?.find((x) => x.id === key)?.answer;
  if (!(a?.known === "yes" && a.picks?.some((p) => p.id))) return null;
  // A pick names one edition; it stays the same book when that edition is hidden, merged or re-paired later
  // (Vonnegut 2026-11-23: Старий Лев's «Бойня №5» marked Russian, and «Бойня» fell off the block): its
  // original and the original's other translations count too.
  for (const p of a.picks) {
    const ids = new Set([p.id, store.canonical(p.id)].filter(Boolean));
    for (const id of [...ids]) for (const t of store.translationsOf(id)) [t, ...store.translationsOf(t.id)].forEach((x) => ids.add(x.id));
    p.ids = [...ids];
  }
  return a;
}


// Where the book can be borrowed: libraries with open catalogs (libraries.js), asked when the page loads.
// A library marked draft in libraries.js is seen only by the signed-in owner.
app.get("/api/libraries/:id", async (req, res) => {
  const id = store.resolve(req.params.id);
  const book = id && bookFor(req, store.book(id), !!store.entry(req.user?.id, id));
  if (!book) return res.status(404).json([]);
  const list = await libraries.holdings(store.db, book, { includeDraft: req.owner, log: console.log });
  // `?mine=1` (pages.js): { list, mine } with the reader's own branches (places.js) and whether each holds it, «none»
  // too (Max 2026-11-30: one wants to know that one's own library has no copy). A page from before gets the list.
  const picks = places.get(store.db, req.user?.id)?.libs || [];
  if (!req.query.mine) return res.json(list);
  // Their branches carry `mine` in the list too, so «Інші:» leaves them out.
  const marked = list.map((l) => ({ ...l, records: l.records.map((r) => ({ ...r, branches: r.branches.map((b) => (picks.some((p) => p.lib === l.id && p.branch === libraries.place(b.branch)) ? { ...b, mine: true } : b)) })) }));
  res.json({ list: marked, mine: picks.length ? libraries.pickedAll(store.db, book, picks) : [] });
});

// ---- writes (signed-in readers; the catalog refresh is the owner's) ----

const back = (req, res, fallback) => {
  const next = String(req.body.next || "");
  res.redirect(/^\/(?!\/)/.test(next) ? next : req.body.back ? req.get("referer") || fallback : fallback);
};

// ---- «Читаю зараз» (Max, 2026-10-22: a reader's status) ----
// The book the reader has in hand right now (one: Max, 2026-10-22). A book newly marked «Читаю» takes the place
// (Max 2026-12-26: the feed said «читає зараз», the shelf had no such block); one can pick another on /me/now. A book
// leaves it when it is marked read, abandoned or wanted, or taken off the shelf.
// A reader who never had one (marked «Читаю» before 2026-12-26) shows the book marked last, if within a month.
function nowOf(readerId) {
  const v = auth.nowOf(readerId);
  if (v.at || v.books.length) return v;
  const from = new Date(Date.now() - 30 * 864e5).toISOString();
  let last = null;
  for (const [id, e] of Object.entries(store.entriesOf(readerId))) if (e.status === "reading" && !e.kids && (e.updated || "") > (last?.updated || from)) last = { id, updated: e.updated };
  return last ? { books: [{ id: last.id, since: last.updated.slice(0, 10) }], at: null } : v;
}
function nowFor(readerId, { own = false } = {}) {
  const v = nowOf(readerId);
  const books = v.books
    .map((n) => ({ id: store.canonical(n.id), since: n.since }))
    .map((n) => ({ ...n, book: store.book(n.id), entry: store.entry(readerId, n.id) }))
    .filter((n) => n.book && n.entry && (own || (n.entry.status !== "abandoned" && !isRussian(n.book))));
  return { books };
}
const nowIds = (readerId) => new Set(nowOf(readerId).books.map((n) => store.canonical(n.id)));
function dropNow(readerId, id) {
  const v = nowOf(readerId);
  const c = store.canonical(id);
  if (v.books.some((n) => store.canonical(n.id) === c)) auth.setNow(readerId, { books: v.books.filter((n) => store.canonical(n.id) !== c) });
}
// Puts a book first on «Читаю зараз» (a chat over /mcp); one already there stays where it is.
function putNow(readerId, id) {
  const c = store.canonical(id);
  const v = nowOf(readerId);
  if (!v.books.some((n) => store.canonical(n.id) === c)) auth.setNow(readerId, { books: [{ id: c, since: new Date().toISOString().slice(0, 10) }, ...v.books] });
}
// From a book page: put it first (a book that wasn't «Читаю» becomes it; a read one stays read, it's a
// re-read) or take it off. It takes the place of the book that was there.
app.post("/api/now/:id", signed, (req, res) => {
  const id = store.canonical(store.resolve(req.params.id) || "");
  if (!id || !store.book(id)) return res.status(404).send("Немає такої книжки");
  const v = nowOf(req.user.id);
  if (v.books.some((n) => store.canonical(n.id) === id)) dropNow(req.user.id, id);
  else {
    const e = store.entry(req.user.id, id);
    if (!e || !["reading", "read"].includes(e.status)) store.setEntry(req.user.id, id, { status: "reading" });
    auth.setNow(req.user.id, { books: [{ id, since: new Date().toISOString().slice(0, 10) }, ...v.books] });
  }
  req.body ||= {};
  back(req, res, store.href(id));
});
app.get("/me/now", signed, (req, res) => {
  const now = nowFor(req.user.id, { own: true });
  const ids = new Set(now.books.map((n) => n.id));
  const candidates = store.library(req.user.id).filter((r) => r.status === "reading" && !ids.has(r.id));
  res.send(pages.nowPage({ user: req.user, now, candidates }));
});
app.post("/me/now", signed, (req, res) => {
  const v = nowOf(req.user.id);
  const since = new Map(v.books.map((n) => [store.canonical(n.id), n.since]));
  const today = new Date().toISOString().slice(0, 10);
  req.body ||= {};
  const picked = [...new Set([].concat(req.body.book || []).map((id) => store.canonical(store.resolve(String(id)) || "")))].filter((id) => store.entry(req.user.id, id));
  auth.setNow(req.user.id, { books: picked.map((id) => ({ id, since: since.get(id) || today })) });
  res.redirect(req.user.href);
});

const STATUSES = ["read", "reading", "want", "abandoned"];
const kyivYear = () => Number(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" }).slice(0, 4));
app.post("/api/entry/:id", signed, (req, res) => {
  const b = req.body;
  const patch = {};
  if ("status" in b) patch.status = STATUSES.includes(b.status) ? b.status : "";
  // «Дитяча полиця» is one of the statuses in the edit form (Max, 2026-10-23: «в Статус»): any other one takes the book back.
  if ("status" in b) patch.kids = b.status === "kids";
  if ("rating" in b) patch.rating = b.rating === "none" || b.rating === "" ? null : Math.max(0, Math.min(5, Number(b.rating)));
  if ("year" in b) patch.year = b.year ? Number(b.year) : null;
  if ("copy" in b) patch.copy = ["paper", "ebook"].includes(b.copy) ? b.copy : "";
  if ("note" in b) patch.note = String(b.note).trim();
  if ("memo" in b) patch.memo = String(b.memo).trim().slice(0, 2000); // «Для себе», private
  // The «⋯» menu: kids=1 puts the book on «Дитяча полиця» (no other status), kids=0 takes it back.
  if ("kids" in b) {
    patch.kids = b.kids === "1";
    if (patch.kids) patch.status = "";
  }
  // One tap «Прочитано» on a book new to the shelf, or the first stars of a read book: this year, unless the book has one
  // (Max 2026-12-25: «по дефолту рік має бути поточним, але можна його змінити»); the year stands beside the stars.
  const had = store.entry(req.user.id, req.params.id);
  const readNow = (patch.status ?? had?.status) === "read" && !patch.kids;
  if (readNow && !("year" in patch) && !had?.year && (!had || (patch.rating != null && had.rating == null))) patch.year = kyivYear();
  const e = store.setEntry(req.user.id, req.params.id, patch);
  if (!e) return res.status(404).send("Немає такої книжки");
  // «Хочу прочитати» tapped again on a wanted book: on top of the list. The edit form sends its other fields too: no move.
  if (patch.status === "want" && had?.status === "want" && !["note", "rating", "year"].some((k) => k in b)) store.bumpWant(req.user.id, req.params.id);
  // «Уся серія»: the same on every volume (the note stays here); volumes we only knew of get a book and
  // their details. No overview for each of them: one book's worth of AI, not eight.
  if (b.series === "1") {
    const added = store.markSeries(req.user.id, req.params.id, patch);
    if (added.length) details({ ids: added });
    if (["read", "want", "abandoned"].includes(patch.status)) for (const v of store.cycleOf(req.params.id)?.items || []) if (v.id) dropNow(req.user.id, v.id);
  }
  if (["read", "want", "abandoned"].includes(patch.status)) dropNow(req.user.id, req.params.id);
  if (patch.status === "reading" && had?.status !== "reading") putNow(req.user.id, req.params.id);
  // «Хочу прочитати» from a quiz's books (the brief's first metric): the run keeps which.
  if (patch.status === "want" && b.quiz) quizzer.wanted(String(b.quiz), store.canonical(req.params.id));
  // A rating, a note, or «Хочу прочитати» (Max, 2026-10-23) gets the book its overview.
  if (e.status === "want" || (e.status !== "abandoned" && (e.rating != null || e.note))) advice.want(req.params.id);
  back(req, res, store.href(req.params.id));
});

// What a guest tapped before signing in (pages.guestDo): done once they are in, then back to the book. Only a
// book not on the shelf yet is touched, so a link followed by someone else's hand changes nothing they have.
// /start (pages.startPage): books most readers here have read, Ukrainian editions with covers; the reader's own
// rated ones first. Three ratings (four stars and up as seeds, else any) bring «Для вас» on top.
function startBooks(req) {
  const mine = store.entriesOf(req.user.id);
  return { out: startList(req), rated: Object.values(mine).filter((e) => e.rating != null).length };
}
function startList(req, n = 12) {
  // The pool: the top 100 books readers here have read (Max, 2026-11-09: «не топ-3, а топ-100»), Ukrainian
  // editions with covers. The reader's own rated ones from it stay on top; the rest is a fresh random handful
  // on every visit, so «Інші книжки» is just the page again.
  const seen = new Set();
  const rated = [];
  const rest = [];
  for (const x of social.popular().known) {
    const book = bookFor(req, ukWork(x.book), false);
    if (!book?.cover || isRussian(book) || seen.has(book.id)) continue;
    seen.add(book.id);
    const entry = store.entry(req.user.id, book.id) || store.entry(req.user.id, x.book.id);
    if (entry?.rating != null) rated.push({ book, entry });
    else if (!entry) rest.push({ book, entry: null }); // on the shelf without a rating: not asked
    if (seen.size >= 100) break;
  }
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [...rated, ...rest.slice(0, n)];
}
// The day-2 letter (newbie.js): the same books as /start, the ones not on the shelf yet.
const newbieMail = new (require("./newbie").NewbieMail)({
  store,
  auth,
  site: SITE,
  books: (reader) => startList({ user: reader, owner: false }).filter((x) => !x.entry).map((x) => ({ title: x.book.title, author: x.book.author ? pages.byline(x.book.author) : "", cover: x.book.cover, href: x.book.href, slug: (x.book.href || "").split("/").pop() || x.book.id })),
  rated: (id) => Object.values(store.entriesOf(id)).filter((e) => e.rating != null).length,
});
// Off since 2026-11-10 (Max: «зупинити зайві (маркетинг) імейли ... нехай самі повертаються на сайт»): /start stays.
// if (bg.background) newbieMail.schedule();
app.get("/start", signed, (req, res) => {
  const { out, rated } = startBooks(req);
  let forYou = [];
  if (rated >= 3) {
    const shelf = store.library(req.user.id).filter((r) => r.rating != null && !r.kids && r.book);
    const liked = shelf.filter((r) => r.rating >= 4);
    const seeds = (liked.length ? liked : shelf).sort((a, b) => b.rating - a.rating).slice(0, 5).map((r) => r.book.id);
    const own = new Map(Object.entries(store.entriesOf(req.user.id)));
    const fit = (list) => list.map((x) => ({ ...x, book: ukWork(x.book) })).filter((x) => x.book && !isRussian(x.book) && !store.sharedEntry(req.user.id, x.book.id));
    // What readers with a shelf like theirs liked (recs.js), topped up with genres and the best rated here (never empty).
    forYou = fit(social.forReader(req.user.id, seeds, { limit: 12, skip: own, own })).slice(0, 6);
  }
  admin.log(req.user.id, "view", "/start", String(rated));
  res.send(pages.startPage({ user: req.user, books: out, rated, forYou, next: safeNext(req.query.next) }));
});
// One star in the day-2 letter (newbie.js): the book read with that rating, then /start with the rest.
app.get("/do/rate/:id/:n", signed, (req, res) => {
  const id = store.canonical(store.resolve(req.params.id) || "");
  const n = Math.max(1, Math.min(5, Math.round(Number(req.params.n)) || 0));
  if (id && store.book(id) && n) {
    const e = store.entry(req.user.id, id);
    store.setEntry(req.user.id, id, { rating: n, ...(e?.status ? {} : { status: "read" }) });
    advice.want(id);
  }
  res.redirect(safeNext(req.query.next) || "/start");
});
app.get("/do/:what/:id", signed, (req, res) => {
  const id = store.canonical(store.resolve(req.params.id) || "");
  if (!id || !store.book(id)) return res.redirect("/me");
  const what = req.params.what;
  if (!store.entry(req.user.id, id)) {
    if (["want", "read", "reading"].includes(what)) store.setEntry(req.user.id, id, { status: what, ...(what === "read" ? { year: kyivYear() } : {}) });
    else if (what === "kids") store.setEntry(req.user.id, id, { kids: true, status: "" });
    else if (what === "paper") store.setEntry(req.user.id, id, { copy: "paper" });
    else if (what === "now") {
      store.setEntry(req.user.id, id, { status: "reading" });
      auth.setNow(req.user.id, { books: [{ id, since: new Date().toISOString().slice(0, 10) }, ...nowOf(req.user.id).books] });
    }
    if (what === "want") advice.want(id);
  } else if (what === "want") store.bumpWant(req.user.id, id); // only its place in the list
  res.redirect(safeNext(req.query.next) || store.href(id));
});

app.post("/api/entry/:id/remove", signed, (req, res) => {
  dropNow(req.user.id, req.params.id);
  if (req.body.series === "1") store.removeSeries(req.user.id, req.params.id);
  store.removeEntry(req.user.id, req.params.id);
  res.redirect(303, req.body.back ? req.get("referer") || "/me" : "/me");
});

app.post("/api/book", signed, (req, res) => {
  const { title, author, cover, status, copy } = req.body;
  if (!title || !title.trim()) return res.status(400).send("Потрібна назва");
  const b = store.addBook({ title, author, cover: /^https?:\/\//.test(cover || "") ? cover : "" });
  store.setEntry(req.user.id, b.id, { status: STATUSES.includes(status) ? status : "", copy: ["paper", "ebook"].includes(copy) ? copy : "" });
  if (status === "want") advice.want(b.id);
  details({ ids: [b.id] });
  // A book typed in by hand may duplicate a catalog's or be junk: the owner gets a letter and sorts it out
  // (Max, 2026-10-20: «треба … сповіщення мені на імейл. будемо поки вручну розбирати»).
  if (!req.owner) notifyOwner(`Нова книжка: ${b.title}`, [`${req.user.name} (@${req.user.username}) додав(ла) книжку вручну.`, "", `Назва: ${b.title}`, `Автор: ${b.author || "не вказано"}`, b.cover ? `Обкладинка: ${b.cover}` : "", "", `Книжка: ${site(req)}${store.href(b.id)}`, `Полиця читача: ${site(req)}${req.user.href}`].filter((l, i, a) => l || a[i - 1]).join("\n"));
  res.redirect(store.href(b.id));
});

// The same as a link for the owner (Max, 2026-10-24, after the console quest for КСД): starts the refresh,
// or one source with ?only=<id>, and shows its progress instead of waiting for the end.
app.get("/admin/refresh", owner, (req, res) => {
  refreshShelves(true, String(req.query.only || ""));
  res.redirect("/refresh-status");
});
app.post("/api/refresh", owner, async (req, res) => {
  const r = await refreshShelves(true, String(req.query.only || ""));
  res.send(pages.messagePage({ title: r.ok ? "Каталоги оновлено" : "Не вдалося оновити", text: [...(r.counts || []).map(([id, n]) => `${id}: ${n}`), ...r.errors].join("; "), user: req.user }));
});

// ---- the weekly letter (digest.js) ----

// «Відписатися» in the letter: one click, no sign-in, a signed link per reader; the page offers to turn it
// back on. The POST form of the same address is the mail client's own unsubscribe button (List-Unsubscribe).
const unsubscribe = (req, res, on) => {
  const reader = auth.reader(req.params.id);
  if (!reader || !digest.check(reader.id, req.params.token)) return res.status(404).send(pages.messagePage({ title: "Посилання не підходить", text: "Вимкнути листи можна в налаштуваннях.", user: req.user }));
  mailLog.switched("digest", reader.id, digest.enabled(reader.id), on);
  digest.setEnabled(reader.id, on);
  if (req.method === "POST" && !req.body.page) return res.type("text").send("OK");
  res.send(pages.digestPage({ on, action: `/digest/${on ? "unsubscribe" : "resubscribe"}/${encodeURIComponent(reader.id)}/${req.params.token}`, user: req.user }));
};
app.get("/digest/unsubscribe/:id/:token", (req, res) => unsubscribe(req, res, false));
app.post("/digest/unsubscribe/:id/:token", (req, res) => unsubscribe(req, res, false));
app.post("/digest/resubscribe/:id/:token", (req, res) => unsubscribe(req, res, true));
// The owner looks at a letter as it would go out (their own, or ?reader=<username>'s), and sends the run.
app.get("/digest/preview", owner, async (req, res) => {
  const reader = req.query.reader ? auth.byUsername(req.query.reader) : auth.reader(req.user.id);
  if (!reader) return res.status(404).send("Немає такого читача");
  const d = await digest.build(reader.id);
  const ed = digest.editorial();
  const editorial = ed && digest.audience(ed.audience).has(reader.id) ? ed : null;
  if (d.empty && !editorial) return res.type("text").send(`@${reader.username}: за цей період нічого нового, лист не пішов би.\n\n${JSON.stringify(d.state, null, 2)}`);
  const letter = digest.render({ ...reader }, d, editorial);
  if (req.query.text) return res.type("text").send(`Тема: ${letter.subject}\n\n${letter.text}`);
  // On top of the letter, for the owner: the subject and a button that mails it to them.
  const bar = `<div style="background:#1b1a17;color:#ece8df;font:14px -apple-system,sans-serif;padding:10px 20px;display:flex;gap:16px;align-items:center;flex-wrap:wrap"><span>Тема: <b>${pages.esc(letter.subject)}</b></span><span style="flex:1"></span><a href="/admin/digest" style="color:#a29d92">твій текст</a><a href="?text=1${req.query.reader ? `&reader=${encodeURIComponent(req.query.reader)}` : ""}" style="color:#a29d92">текстова версія</a>${reader.id === req.user.id ? `<form method="post" action="/api/digest?test=1" style="margin:0"><button style="border:1px solid #ece8df;background:none;color:#ece8df;border-radius:999px;padding:6px 14px;cursor:pointer">Надіслати собі</button></form>` : ""}</div>`;
  res.send(letter.html.replace("<body", `${bar}<body`));
});
// POST /api/digest?test=1 mails the owner their own letter without recording it; without `test` it is the
// weekly run itself (every recipient, recorded), for when the Friday timer has to be redone by hand.
app.post("/api/digest", owner, async (req, res) => {
  if (req.query.test) {
    const r = await digest.sendTo(auth.reader(req.user.id), { dry: true, force: true, editorial: digest.editorial() });
    return res.send(pages.messagePage({ title: r.sent ? "Лист надіслано" : "Листа не було б", text: r.sent ? `Тема: ${r.subject}` : r.reason, user: req.user }));
  }
  // ?skip=a@x,b@y: the same day once more, to everyone but these addresses.
  const skip = req.query.skip ? new Set(String(req.query.skip).split(",").map((e) => auth.byEmail(e.trim())?.id).filter(Boolean)) : null;
  const r = await digest.run({ skip });
  res.send(pages.messagePage({ title: "Розсилку виконано", text: `надіслано ${r.sent}, пропущено ${r.skipped}${r.errors.length ? `; помилки: ${r.errors.join("; ")}` : ""}`, user: req.user }));
});
// Max's own text on top of the next Friday letter (digest.js): a form, who gets it, what went out before.
// (Max, 2026-10-23: «урл поміняємо на admin/digest»; the old address redirects.) Also the weekend book, one for everyone.
const letterPage = (req, res, error = "", values = null) => {
  const w = digest.weekend();
  const weekend = values || (w ? { id: w.book, book: `${SITE}${store.href(w.book)}`, note: w.note, title: store.book(w.book)?.title } : { book: "", note: "" });
  res.status(error ? 400 : 200).send(pages.letterEditorPage({ user: req.user, editorial: digest.editorial(), weekend, weekends: digest.sentWeekends(), error, sent: digest.sentEditorials(), audiences: AUDIENCES, counts: digest.audienceCounts(), next: nextLetter(), at: sendTime(nextLetter()), saved: !!req.query.saved, news: { draft: newsMail.draft(), n: newsMail.recipients().length, sent: newsMail.sent() } }));
};
app.get("/admin/digest", owner, (req, res) => letterPage(req, res));
app.get("/admin/letter", owner, (req, res) => res.redirect(301, "/admin/digest"));
app.post("/admin/digest", owner, (req, res) => {
  digest.setEditorial({ subject: String(req.body.subject || ""), text: String(req.body.text || ""), audience: String(req.body.audience || "all") });
  const error = digest.setWeekend({ book: String(req.body.book || ""), note: String(req.body.book_note || "") });
  if (error) return letterPage(req, res, error, { book: req.body.book, note: req.body.book_note });
  res.redirect(303, req.body.preview ? "/digest/preview" : "/admin/digest?saved=1");
});
// A letter of its own to everyone (newsmail.js, Max 2026-12-28): saved from the same page, sent only from its preview.
app.post("/admin/news-mail", owner, (req, res) => {
  newsMail.setDraft({ subject: String(req.body.subject || ""), text: String(req.body.text || "") });
  res.redirect(303, newsMail.draft() ? "/news-mail/preview" : "/admin/digest#news");
});
app.get("/news-mail/preview", owner, (req, res) => {
  const d = newsMail.draft();
  if (!d) return res.redirect("/admin/digest#news");
  const l = newsMail.letter(auth.reader(req.user.id), d);
  if (req.query.text) return res.type("text").send(`Тема: ${l.subject}\n\n${l.text}`);
  const n = newsMail.recipients(d.id).length;
  const btn = (action, label, ask = "") => `<form method="post" action="${action}" style="margin:0"${ask ? ` onsubmit="return confirm('${ask}')"` : ""}><input type="hidden" name="rev" value="${pages.esc(d.rev)}"><button style="border:1px solid #ece8df;background:none;color:#ece8df;border-radius:999px;padding:6px 14px;cursor:pointer">${label}</button></form>`;
  const bar = `<div style="background:#1b1a17;color:#ece8df;font:14px -apple-system,sans-serif;padding:10px 20px;display:flex;gap:16px;align-items:center;flex-wrap:wrap"><span>Тема: <b>${pages.esc(l.subject)}</b></span><span style="flex:1"></span><a href="/admin/digest#news" style="color:#a29d92">змінити текст</a><a href="?text=1" style="color:#a29d92">текстова версія</a>${btn("/api/news-mail/test", "Надіслати собі")}${btn("/api/news-mail/send", `Надіслати всім (${n})`, `Надіслати лист усім? Читачів: ${n}`)}</div>`;
  res.send(l.html.replace("<body", `${bar}<body`));
});
app.post("/api/news-mail/test", owner, async (req, res) => {
  const me = auth.reader(req.user.id);
  try {
    await newsMail.test(me);
    res.send(pages.messagePage({ title: "Лист надіслано", text: `На ${me.email}`, user: req.user }));
  } catch (e) {
    res.status(500).send(pages.messagePage({ title: "Не вдалося надіслати", text: e.message, user: req.user }));
  }
});
app.post("/api/news-mail/send", owner, async (req, res) => {
  const r = await newsMail.run(String(req.body.rev || ""));
  const text = r.error || (r.failed ? `Надіслано ${r.n}, не вдалося ${r.failed}. Натисніть «Надіслати всім» ще раз, лист піде лише тим, хто його не отримав.` : `Читачів: ${r.n}`);
  res.status(r.error ? 409 : 200).send(pages.messagePage({ title: r.error ? "Не надіслано" : r.failed ? "Надіслано не всім" : "Лист надіслано всім", text, user: req.user }));
});
// The Kyiv day the next letter goes out (a Friday, unless moved: digest.js MOVED), for the form's «піде …» line (today, until the run has been).
const nextLetter = () => nextSendDay(new Date(), store.db.get("digest:lastRun"));
// The owner looks at the welcome letter (as their own, or ?reader=<username>'s), mails it to themselves and
// switches it on or off for new readers.
// The day-2 letter as a reader would get it (newbie.js): ?reader=<username>, else the owner.
app.get("/newbie-mail/preview", owner, (req, res) => {
  const r = (req.query.reader && auth.byUsername?.(String(req.query.reader))) || req.user;
  const l = newbieMail.render(r);
  if (!l) return res.type("text").send("Замало книжок для листа.");
  res.send(req.query.text ? `<pre>${pages.esc(l.text)}</pre>` : l.html);
});
// ---- /admin/mail: every letter's words (letters.js, Max 2026-12-31) ----
// The newcomers' letters can be switched off whole; the rest each reader switches off alone.
const mailSwitch = (key) =>
  key === "welcome" ? { on: welcomeMail.on, set: (on) => welcomeMail.setOn(on), what: "Вітальний лист", ask: "Надсилати вітальний лист усім, хто зареєструється відтепер? Перші два підуть і тим, хто прийшов за останній тиждень." }
  : key.startsWith("tip-") ? { on: !!tipMail.since, set: (on) => tipMail.setOn(on), what: "Три листи новачкам", ask: "Надсилати ці три листи всім, хто зареєструється відтепер? Перші два підуть і тим, хто прийшов за останній тиждень." }
  : null;
// The letter with these words, as the owner would get it; the letters about someone else's doings have a made-up one.
function mailSample(key, w, me) {
  const by = { name: "Олена", username: "olena", href: "/@olena" };
  const off = `${SITE}/settings/mail`;
  const topic = { id: "sample", title: "Що читаєте взимку?", text: "Дочитала «Місто» й шукаю щось таке ж неспішне. Що порадите на довгі вечори?", href: "/club", reader: by, spoiler: false, book: null };
  const md = letters.get(key).file ? letters.source(key, w) : "";
  const event = { title: "Зустріч із письменницею", when: "Завтра, 18:30 · Київ · Книгарня «Сенс»", why: "Ви стежите за: Софія Андрухович", href: "/calendar" };
  if (key === "welcome") return welcomeMail.render(me, md);
  if (key.startsWith("tip-")) return tipMail.render(me, key.slice(4), md);
  if (key === "applink") return require("./welcome-mail").renderLetter(null, {}, SITE, "applink", undefined, { src: md });
  if (key === "giveaway") return giveaway.letter("ABCD-1234", SITE, md);
  if (key === "giveaway-week") {
    const d = fillWeek(w, ["Олена", "Марко", "Софія"].map((name, i) => ({ name, href: `/@${["olena", "marko", "sofiia"][i]}` })), giveaway.g);
    return newsMail.letter(me, d);
  }
  if (key === "code") return letters.code({ code: "123456" }, w);
  if (key === "follow") return letters.follow({ follower: by, off, site: SITE }, w);
  if (key === "mention") return letters.mention({ by, mentioned: "згадала", where: `у темі «${topic.title}»`, said: `@${me.username}, а ви це вже читали?`, href: "/club", off, site: SITE }, w);
  if (key === "club") return letters.club({ by, topic, said: "Спробуйте «Амадоку», якраз на кілька тижнів.", href: "/club", off, site: SITE }, w);
  if (key === "club-topic") return clubMail.letter(topic, me, { words: w });
  if (key === "calremind") return letters.calremind({ events: [event], off, site: SITE }, w);
  if (key === "calwatch") return letters.calwatch({ events: [{ ...event, when: "15 січня, 18:30 · Київ · Книгарня «Сенс»" }], off, site: SITE }, w);
  const book = social.popular().top[0]?.book || { id: "sample", title: "Місто", author: "Валерʼян Підмогильний", href: "/" };
  if (key === "helpful") return personalMail.helpful(me, { book, note: "Одна з тих книжок, до яких повертаєшся. Перші сто сторінок повільні, а далі не відірватися.", n: 3 }, w);
  if (key === "want") return wantMail.render(me, [{ id: book.id, book, news: [{ kind: "free", shelf: { name: "Вільна полиця" }, item: { title: book.title, url: READER_URL }, work: book.id }] }], w);
  if (key === "summary") return personalMail.summary(me, [{ text: "Олена тепер стежить за вашою полицею", href: "/@olena" }, { text: "Олена у темі «Що читаєте взимку?»: Спробуйте «Амадоку»", href: "/club" }, { text: "Марко тепер стежить за вашою полицею", href: "/@marko" }], w);
  return null;
}
const mailAdmin = require("./mailadmin");
const theLetter = (req, res, next) => ((req.letter = letters.get(req.params.key)) ? next() : res.status(404).send(pages.messagePage({ title: "Немає такого листа", text: "", user: req.user })));
app.get("/admin/mail", owner, (req, res) => res.send(mailAdmin.listPage({ user: req.user, list: letters.LETTERS.map((l) => ({ ...l, on: mailSwitch(l.key)?.on, edited: letters.saved(l.key)?.at, subject: letters.words(l.key)[letters.fieldsOf(l)[0][0]] })), sent: mailLog.counts(30) })));
app.get("/admin/mail/:key", owner, theLetter, (req, res) => {
  const l = req.letter;
  res.set("Cache-Control", "no-store").send(mailAdmin.letterPage({ user: req.user, letter: l, fields: letters.fieldsOf(l), words: letters.words(l.key), saved: letters.saved(l.key), sw: mailSwitch(l.key), done: String(req.query.done || "") }));
});
// The page asks these three with what stands in the form: { error } or what it needs.
const mailWords = (req, res, next) => {
  const r = letters.read(req.letter, req.body);
  if (r.error) return res.status(400).json({ error: r.error });
  req.words = r.words;
  next();
};
app.post("/admin/mail/:key/preview", owner, theLetter, mailWords, (req, res) => {
  const l = mailSample(req.letter.key, req.words, auth.reader(req.user.id));
  res.json({ subject: l.subject, html: l.html });
});
app.post("/admin/mail/:key/test", owner, theLetter, mailWords, async (req, res) => {
  const me = auth.reader(req.user.id);
  const l = mailSample(req.letter.key, req.words, me);
  try {
    await auth.send(me.email, l.subject, l.text, { html: l.html, kind: "test" });
    res.json({ ok: `Надіслано на ${me.email}` });
  } catch (e) {
    res.status(502).json({ error: `Не вдалося надіслати: ${e.message}` });
  }
});
app.post("/admin/mail/:key/publish", owner, theLetter, mailWords, (req, res) => {
  letters.publish(req.letter, req.words);
  res.json({ ok: "Опубліковано" });
});
app.post("/admin/mail/:key/reset", owner, theLetter, (req, res) => {
  letters.reset(req.letter.key);
  res.redirect(303, `/admin/mail/${req.letter.key}?done=reset`);
});
app.post("/admin/mail/:key/switch", owner, theLetter, (req, res) => {
  mailSwitch(req.letter.key)?.set(req.body.on === "1");
  res.redirect(303, `/admin/mail/${req.letter.key}`);
});
app.get("/welcome-mail/preview", owner, (req, res) => res.redirect("/admin/mail/welcome"));
// A one-off catch-up for readers who signed up before it was on: GET lists them, POST sends.
app.get("/welcome-mail/catch-up", owner, (req, res) => {
  const since = String(req.query.since || "");
  res.type("text").send(welcomeMail.missed(since).map((r) => `@${r.username}\t${r.created}`).join("\n") || "нікого");
});
app.post("/api/welcome-mail/catch-up", owner, async (req, res) => {
  const r = await welcomeMail.catchUp(String(req.query.since || "9999"));
  if (req.query.json) return res.json(r);
  res.send(pages.messagePage({ title: `Надіслано: ${r.done.length}`, text: [r.done.map((u) => `@${u}`).join(", "), r.errors.join("; ")].filter(Boolean).join(". Помилки: ") || "Нікому не треба було.", user: req.user }));
});
// The owner's statistics page: readers, retention by sign-up week, what people do on the site (admin.js).
// The genres trial (genretrial.js): Haiku's genres for 200 books on readers' shelves next to ours.
app.get("/admin/genres-trial", owner, (req, res) => res.send(pages.genreTrialPage({ user: req.user, st: genreTrial.state(), running: genreTrial.running, all: { ...genreTrial.allState(), running: genreTrial.allRunning, have: store.aiGenres().size }, href: (id) => store.href(id) })));
// The results as plain text behind an unguessable link the owner can hand to Claude, who reads the site as a
// guest (Max 2026-10-23: «що треба щоб побачив?»). Only titles and genres; the link changes with every run.
app.get("/genres-trial/:key", (req, res) => {
  const st = genreTrial.state();
  if (!st?.key || req.params.key !== st.key) return res.status(404).send("Немає");
  const line = (x) => `${x.after[0] !== x.before[0] ? "*" : " "} ${x.title} — ${x.author} | було: ${x.before.join(", ") || "—"} | стало: ${x.error ? `помилка ${x.error}` : x.after.join(", ") || "—"}`;
  res.type("text/plain").send([`промпт v${st.prompt || 1}, ${st.model || ""}, ${st.at || ""}: ${st.done} з ${st.total}, $${(st.cost || 0).toFixed(3)}${st.finished ? "" : ", ще йде"}`, "* = змінився основний жанр", "", ...st.items.map(line)].join("\n"));
});
// The language trial (langtrial.js): Haiku's language for 200 doubtful Cyrillic editions next to isRussian().
app.get("/admin/lang-trial", owner, (req, res) => res.send(pages.langTrialPage({ user: req.user, st: langTrial.state(), running: langTrial.running, all: { ...langTrial.allState(), running: langTrial.allRunning, have: store.aiLangs().size }, differs: require("./langtrial").differs, href: (id) => store.href(id) })));
app.get("/lang-trial/:key", (req, res) => {
  const st = langTrial.state();
  if (!st?.key || req.params.key !== st.key) return res.status(404).send("Немає");
  const { differs } = require("./langtrial");
  const line = (x) => `${differs(x) ? "*" : " "} ${x.title} — ${x.author} | зараз: ${x.before} | Haiku: ${x.error ? `помилка ${x.error}` : x.after}`;
  res.type("text/plain").send([`промпт v${st.prompt}, ${st.model}, ${st.at}: ${st.done} з ${st.total} (сумнівних у каталозі ${st.pool}), $${(st.cost || 0).toFixed(3)}${st.finished ? "" : ", ще йде"}`, "* = Haiku не згоден з сайтом (рос чи ні)", "", ...st.items.map(line)].join("\n"));
});
app.post("/admin/lang-trial", owner, (req, res) => {
  langTrial.run().catch((e) => console.log(`langtrial: ${e.message}`));
  res.redirect(303, "/admin/lang-trial");
});
// «Якість каталогу» (Max 2026-10-24: «нормальну адмінку для всього цього, а не пачку окремих сторінок»): every
// Claude pass over the catalog on one page, with what it has done and a link to its own page and trial.
app.get("/admin/catalog", owner, (req, res) => {
  const all = (t, have) => ({ ...t.allState(), running: t.allRunning, have });
  const trial = (t) => { const st = t.state(); return st && { done: st.done, total: st.total, cost: st.cost, at: st.at, running: t.running, prompt: st.prompt }; };
  const fb = freeBooks.state();
  const waiting = [
    ["/admin/dupes", "схожі на дублі", store.dupes().filter((g) => g.some((b) => b.readers)).length],
    ["/admin/volumes", "томи однієї книжки", (store.volumeGroups || []).length],
    ["/admin/russian", "може, російською", store.russianSuspects().length],
    ["/admin/translations", "пари перекладів", store.translationCandidates().reduce((n, t) => n + t.uk.length, 0)],
    ["/admin/free", "вільні, але не в Читалці", (fb?.items || []).filter((x) => x.died <= fb.last && !x.inReader).length],
  ].filter(([, , n]) => n).map(([href, name, n]) => ({ href, name, n }));
  res.send(pages.catalogAdminPage({
    user: req.user,
    claude: `/claude/${claudeKey()}`,
    tiles: catalogBlock(store.catalogStats()),
    waiting,
    searches: admin.searches(),
    passes: [
      { key: "genres", name: "Жанри", what: "Один-два жанри для кожної книжки замість жанрів з полиць магазинів. Твій «Основний жанр» важливіший.", href: "/admin/genres-trial", all: all(genreTrial, store.aiGenres().size), trial: trial(genreTrial) },
      { key: "lang", name: "Мова", what: "Мова видань з кириличною назвою, з якої не видно мови. «Рос» ховає книжку, «укр» нічого не змінює.", href: "/admin/lang-trial", all: all(langTrial, store.aiLangs().size), trial: trial(langTrial) },
      { key: "orig", name: "Оригінали", what: "З чого перекладена українська книжка: пара з оригіналом у каталозі або рядок «Оригінал: …».", href: "/admin/orig-trial", all: all(origTrial, store.aiOrigs().size), trial: trial(origTrial) },
      ...[...aiPasses.values()].map((p) => ({ key: p.key, name: p.name, what: p.apply && p.live() ? p.what : `${p.what} Поки тільки проба.`, href: `/admin/ai/${p.key}`, all: p.apply && p.allState() ? all(p, p.answered().size) : null, trial: trial(p) })),
    ],
  }));
});
// The wanted free books the free-shelf workflow (.github/workflows/free-shelf.yml) can take into the reader as they are.
app.get("/free-ready.json", (req, res) => res.json(freeBooks.ready()));
app.get("/admin/free", owner, (req, res) => res.send(pages.freeBooksPage({ user: req.user, st: freeBooks.state(), running: freeBooks.running, list: freeBooks.list(), claude: `/claude/${claudeKey()}/free` })));
app.post("/admin/free", owner, (req, res) => {
  if (req.body?.list !== undefined) freeBooks.setList(req.body.list === "1");
  if (req.body?.run) freeBooks.run().catch((e) => console.log(`free: ${e.message}`));
  res.redirect(303, "/admin/free");
});
app.get("/claude/:key/free", (req, res) => {
  if (req.params.key !== store.db.get("claude:key")) return res.status(404).send("Немає");
  res.type("text/plain").send(freeBooks.text());
});
// Claude's own handle on the catalog passes (Max 2026-10-24: «зберігай output десь в базі, щоб ти сам міг
// читати і керувати»): plain text behind one unguessable link shown on /admin/catalog. It reads every pass's
// state and starts a trial or a whole-catalog run; GET only, since that is what Claude can send. At most 30
// starts a day, each a few cents at most.
const claudeKey = () => {
  let k = store.db.get("claude:key");
  if (!k) store.db.set("claude:key", (k = require("crypto").randomBytes(16).toString("hex")));
  return k;
};
const applies = (k, p) => (["genres", "lang", "orig"].includes(k) ? true : !!p.apply);
const passByKey = () => ({ genres: genreTrial, lang: langTrial, orig: origTrial, ...Object.fromEntries(aiPasses) });
app.get(["/claude/:key", "/claude/:key/:action/:pass"], (req, res) => {
  if (req.params.key !== store.db.get("claude:key")) return res.status(404).send("Немає");
  res.type("text/plain");
  const all = passByKey();
  const { action, pass } = req.params;
  if (action) {
    const p = all[pass];
    if (!p) return res.status(404).send(`Немає перевірки ${pass}`);
    const day = new Date().toISOString().slice(0, 10);
    const used = JSON.parse(store.db.get("claude:starts") || "{}");
    if ((used[day] || 0) >= 30) return res.send("На сьогодні вже 30 запусків, більше не можна.");
    const run = action === "run" ? p.run : action === "apply" && applies(pass, p) ? p.runAll : null;
    if (!run) return res.status(404).send("Дії: run (проба), apply (весь каталог і на сайт, де вміє)");
    if (p.running || p.allRunning) return res.send(`${pass}: уже йде`);
    store.db.set("claude:starts", JSON.stringify({ [day]: (used[day] || 0) + 1 }));
    run.call(p).catch((e) => console.log(`claude ${action} ${pass}: ${e.message}`));
    return res.send(`${pass}: ${action === "run" ? "проба" : "прогін по каталогу"} запущено`);
  }
  const fmt = (o) => (o ? Object.entries(o).filter(([k]) => !["items", "key"].includes(k)).map(([k, v]) => `${k}=${typeof v === "number" ? Math.round(v * 1000) / 1000 : v}`).join(" ") : "—");
  const share = { genres: "genres-trial", lang: "lang-trial", orig: "orig-trial" };
  const lines = [];
  for (const [k, p] of Object.entries(all)) {
    const st = p.state();
    const link = st?.key ? (share[k] ? `/${share[k]}/${st.key}` : `/ai-trial/${k}/${st.key}`) : "";
    lines.push(`## ${k}${p.name ? ` (${p.name})` : ""}${p.running ? " · проба йде" : ""}${p.allRunning ? " · прогін йде" : ""}`, `проба: ${fmt(st)}${link ? `\nрезультати: https://chytai.org.ua${link}` : ""}`, applies(k, p) ? `весь каталог: ${fmt(p.allState())}` : "весь каталог: ще не вміє застосовувати, тільки проба", "");
  }
  lines.push("Вільні книжки з «Хочу прочитати»: https://chytai.org.ua/claude/<ключ>/free", "");
  lines.push(`Дії: https://chytai.org.ua/claude/<ключ>/run/<перевірка> — проба; /apply/<перевірка> — весь каталог і на сайт. Запусків сьогодні: ${JSON.parse(store.db.get("claude:starts") || "{}")[new Date().toISOString().slice(0, 10)] || 0} з 30.`);
  res.send(lines.join("\n"));
});

// The other catalog passes (catalogpasses.js on aipass.js): a trial page each, a plain-text link for Claude.
app.get("/admin/ai/:key", owner, (req, res) => {
  const p = aiPasses.get(req.params.key);
  if (!p) return res.status(404).send(pages.messagePage({ title: "Немає такої перевірки", text: req.params.key, user: req.user }));
  res.send(pages.aiPassPage({ user: req.user, pass: p, st: p.state(), running: p.running, href: (id) => store.href(id) }));
});
app.post("/admin/ai/:key", owner, (req, res) => {
  const p = aiPasses.get(req.params.key);
  // «На весь каталог» (Max 2026-10-25, «Описи»): the owner starts the whole-catalog run himself after a trial.
  if (p && req.body?.all && p.apply) p.runAll().catch((e) => console.log(`aipass ${p.key} all: ${e.message}`));
  else if (p) p.run().catch((e) => console.log(`aipass ${p.key}: ${e.message}`));
  res.redirect(303, `/admin/ai/${encodeURIComponent(req.params.key)}`);
});
app.get("/ai-trial/:key/:token", (req, res) => {
  const p = aiPasses.get(req.params.key);
  const st = p?.state();
  if (!st?.key || req.params.token !== st.key) return res.status(404).send("Немає");
  res.type("text/plain").send(p.text());
});
// The originals trial (origtrial.js): what Haiku says a reader's Ukrainian book was translated from.
app.get("/admin/orig-trial", owner, (req, res) => res.send(pages.origTrialPage({ user: req.user, st: origTrial.state(), running: origTrial.running, all: { ...origTrial.allState(), running: origTrial.allRunning, have: store.aiOrigs().size }, href: (id) => store.href(id) })));
app.get("/orig-trial/:key", (req, res) => {
  const st = origTrial.state();
  if (!st?.key || req.params.key !== st.key) return res.status(404).send("Немає");
  const line = (x) => `${x.title} — ${x.author} | ${x.error ? `помилка ${x.error}` : x.kind === "translation" ? `оригінал: ${x.orig} — ${x.origAuthor} (${x.lang})${x.inCatalog ? " [є в каталозі]" : ""}` : x.kind === "ukrainian" ? "українська книжка" : "не знає"}`;
  res.type("text/plain").send([`промпт v${st.prompt}, ${st.model}, ${st.at}: ${st.done} з ${st.total} (без оригіналу на полицях ${st.pool}), $${(st.cost || 0).toFixed(3)}${st.finished ? "" : ", ще йде"}`, "", ...st.items.map(line)].join("\n"));
});
app.post("/admin/orig-trial", owner, (req, res) => {
  if (req.body?.all) origTrial.runAll().catch((e) => console.log(`origall: ${e.message}`));
  else origTrial.run().catch((e) => console.log(`origtrial: ${e.message}`));
  res.redirect(303, "/admin/orig-trial");
});
// The whole catalog: start, or stop (the books asked so far keep their genres).
app.post("/admin/genres-all", owner, (req, res) => {
  if (req.body?.stop) genreTrial.stopAll = true;
  else genreTrial.runAll().catch((e) => console.log(`genreall: ${e.message}`));
  res.redirect(303, "/admin/genres-trial");
});
app.post("/admin/genres-trial", owner, (req, res) => {
  genreTrial.run().catch((e) => console.log(`genretrial: ${e.message}`));
  res.redirect(303, "/admin/genres-trial");
});
app.get("/admin", owner, async (req, res) => {
  const reader = await readerStats();
  const since = new Date(Date.now() - 86400000).toISOString();
  const runs = store.db.prepare("SELECT job, ok FROM job_runs WHERE started >= ?").all(since);
  const failed = [...new Set(runs.filter((r) => r.ok === 0).map((r) => r.job))];
  const health = healthBlock({ day: speed.days(1).get(require("./admin").dayOf(new Date())) || null, jobs: { n: runs.length, failed }, reader: !!reader, errors: errors.lastDay(), mail: mailHealth(), backup: backups.row(store.db), storage: { site: storage.now(DATA_DIR, ["chytai.db"]), reader: reader?.storage || null }, gone: reader?.gone?.day || null });
  const activity = activityPage({ ...activityFor(null, 1), embed: true });
  res.send(adminPage({ user: req.user, stats: admin.stats(), gsc: gsc.data(), gscOn: gsc.configured(), reader, health, mail: require("./admin").mailBlock(mailLog.stats(7)), activity, layout: pages.layout }));
});
app.get("/admin/retention", owner, (req, res) => res.send(adminPage({ user: req.user, stats: admin.stats(), login: admin.events("login"), layout: pages.layout, page: "retention" })));
app.get("/admin/shelves", owner, (req, res) => res.send(shelvesPage({ user: req.user, catalog: store.catalogStats(), layout: pages.layout })));
// How long pages take (speed.js): the server's time for every page, and the reader's browser's own, which app.js
// sends once a page has loaded (two numbers and whether it is a phone).
app.post("/api/speed", (req, res) => {
  const { load, first, phone } = req.body || {};
  if (!BOT.test(req.headers["user-agent"] || "") && !robotBeacon(req.body || {})) {
    const kind = phone ? "phone" : "computer";
    if (Number.isFinite(load) && load > 0 && load < 120000) speed.add(kind, Math.round(load));
    if (Number.isFinite(first) && first > 0 && first < 120000) speed.add(`${kind}-first`, Math.round(first));
  }
  res.status(204).end();
});
app.get("/admin/jobs", owner, (req, res) => res.send(jobsPage({ user: req.user, layout: pages.layout, o: bg.overview(store.db), queue: newBooks.overview(), book: (id) => store.book(id), href: (id) => store.href(id), digest: JSON.parse(store.db.get("digest:last") || "null"), wantMail: JSON.parse(store.db.get("wantmail:last") || "null"), flags: flags.list() })));
app.post("/admin/flags", owner, (req, res) => {
  try {
    flags.set(String(req.body?.name || ""), String(req.body?.who || ""), "owner");
  } catch (e) {
    console.log(`flags: ${e.message}`);
  }
  res.redirect(303, "/admin/jobs#flags");
});
// Why a work is not found (owner, plain JSON): its canonical id, whether it is a work, its index row, what search returns.
app.get("/admin/debug/search", owner, (req, res) => {
  const id = store.slugs.get(String(req.query.id || "")) || String(req.query.id || "");
  const c = store.canonical(id);
  const b = store.book(c);
  const { isRussian } = require("./store");
  res.json({
    id, canonical: c, canonicalOfCanonical: store.canonical(c), isWork: store.workIds().has(c), lib: !!store.lib.books[c], shelf: !!store.shelfItems.get(c), hidden: store.hidden.has(c),
    book: b && { id: b.id, title: b.title, author: b.author, language: b.language, russian: isRussian(b) },
    row: store.db.prepare("SELECT id, title, author FROM search WHERE id = ?").all(c),
    rows: store.db.prepare("SELECT count(*) n FROM search").get(),
    notbook: store.aiAnswers("notbooks").get(c) || null,
    series: (({ name, head, volumes, items } = {}) => name !== undefined && { name, head, volumes, items: (items || []).map((si) => [si.item.id, si.item.title, si.item.volume, si.item.bundle]) })(store.series.get(c)),
    item: store.shelfItems.get(c) && (({ series, volume, bundle, title }) => ({ series, volume, bundle, title }))(store.shelfItems.get(c).item),
    pairs: [...store.pairLog.kept.map((p) => ["kept", ...p]), ...store.pairLog.dropped.map((p) => ["dropped", ...p])].filter(([, a, b]) => a === c || b === c).map(([k, a, b, t]) => [k, store.book(a)?.title, store.book(b)?.title, t]),
    same: store.decisions().same.filter((p) => p.some((x) => x === id || x === c || store.canonical(x) === c)),
    volumeGroups: (store.volumeGroups || []).filter((g) => g.items.some((si) => store.canonical(si.item.id) === c)).map((g) => ({ name: g.name, items: g.items.map((si) => [si.item.id, si.item.title, si.lib || false]) })),
    aliasesTo: [...store.aliases].filter(([, v]) => v === c).map(([k]) => k).slice(0, 20),
    search: req.query.q ? store.search(String(req.query.q), { alias: false }).slice(0, 5).map((h) => h.book.id) : null,
    raw: req.query.q ? store.db.prepare("SELECT id FROM search WHERE search MATCH ? LIMIT 10").all(`"${String(req.query.q).toLowerCase()}"*`) : null,
  });
});
app.get("/admin/speed", owner, (req, res) => res.send(speedPage({ user: req.user, days: speed.days(), bots: speed.bots(), notFound: admin.events("404"), jsErrors: admin.events("js"), errors: errors.month(), deploys: deploys.recent(14), layout: pages.layout })));
app.get("/admin/traffic", owner, (req, res) => res.send(adminPage({ user: req.user, stats: admin.stats(), taps: admin.taps(), paths: admin.paths(), gsc: gsc.data(), gscOn: gsc.configured(), layout: pages.layout, page: "traffic" })));
app.get("/admin/stats", owner, (req, res) => res.redirect(301, "/admin/traffic"));
app.get("/admin/overviews", owner, (req, res) => res.send(overviewsPage({ user: req.user, list: advice.overviewList().map((r) => ({ ...r, complaints: r.down ? advice.complaintsOf(r.book.id) : [] })), stats: advice.overviewStats(), who: (id) => (id && id !== "auto" ? pub(auth.reader(id)) : null), layout: pages.layout })));
// The reader's numbers (server/index.js /api/site-admin), asked for with the owner's reader key.
// A raw body (a Buffer with its type) goes as it is: a book file for «Попросити книжку».
const readerAdmin = async (path, body, type = "") => {
  const r = await fetch(`${READER_URL}/api/site-admin${path}`, { method: body ? "POST" : "GET", headers: { "x-reader-key": readerKey("owner"), ...(body ? { "Content-Type": type || "application/json" } : {}) }, body: body ? (type ? body : JSON.stringify(body)) : undefined, signal: AbortSignal.timeout(type ? 120000 : 15000) });
  if (!r.ok) {
    const err = new Error(r.status === 403 ? "key" : `HTTP ${r.status}`);
    if (r.status === 400) err.reader = (await r.json().catch(() => ({}))).error || ""; // the reader's own words: a Russian book, too big…
    throw err;
  }
  return r.json();
};
// Огляд shows the reader's numbers from a copy at most five minutes old, and never waits long for them.
let readerCache = { at: 0, s: null };
async function readerStats() {
  if (Date.now() - readerCache.at < 5 * 60000) return readerCache.s;
  try {
    readerCache = { at: Date.now(), s: await readerAdmin("") };
  } catch (err) {
    console.error("reader stats:", err.message);
    readerCache = { at: Date.now() - 4 * 60000, s: null }; // try again in a minute
  }
  return readerCache.s;
}
// The reader's stats are in the reader itself, its «Адмінка» (Max 2026-11-20); old links go there.
app.get("/admin/reader", (_req, res) => res.redirect(`${READER_URL}/admin`));
app.get("/admin/readers", owner, async (req, res) => {
  const g = giveaway.drawing;
  const news = giveaway.weekNews();
  const draft = newsMail.draft();
  const gw = {
    g, list: await giveaway.entrants(g), winners: giveaway.winners(g.key), history: giveaway.history(), err: String(req.query.gw || "").slice(0, 400),
    now: giveaway.g, stopped: !!giveaway.last,
    news: news && { ...news, sent: newsMail.sent().find((x) => x.id === news.id)?.sent || "", ready: draft?.id === news.id, other: draft && draft.rev !== "file" ? draft.subject : "" },
  };
  res.set("Cache-Control", "no-store").send(readersPage({ user: req.user, stats: admin.stats(), layout: pages.layout, q: req.query.q, min: Number(req.query.books) || 0, sort: String(req.query.sort || "created"), page: req.query.page, gw }));
});
// The giveaway's winners and their letters (giveaway.js, Max 2026-12-27, all codes at once 2027-01-02).
const toWinners = (res, err = "") => res.redirect(303, `/admin/readers${err ? `?gw=${encodeURIComponent(err)}` : ""}#winners`);
app.post("/admin/giveaway/add", owner, (req, res) => toWinners(res, giveaway.addWinner(req.body.who)));
app.post("/admin/giveaway/send", owner, async (req, res) => toWinners(res, await giveaway.sendCodes(req.body.codes, req.body.ids, SITE)));
app.post("/admin/giveaway/stop", owner, (req, res) => (giveaway.stop(req.body.on === "1"), toWinners(res)));
// The letter to everyone: from the template into «Окремий лист», which is sent only from its preview.
app.post("/admin/giveaway/news", owner, (req, res) => {
  const news = giveaway.weekNews();
  if (!news || news.id !== req.body.id) return toWinners(res, "Цей лист уже не на часі.");
  if (newsMail.running || newsMail.sent().some((x) => x.id === news.id)) return toWinners(res, "Цей лист уже надіслано.");
  if (newsMail.draft()?.id !== news.id) newsMail.setDraft({ ...giveaway.weekWords(news), id: news.id });
  res.redirect(303, "/news-mail/preview");
});
app.post("/admin/giveaway/:id/remove", owner, (req, res) => {
  giveaway.removeWinner(req.params.id);
  toWinners(res);
});
// What the readers do on the site, in time order (Max, 2026-10-30), with the books' titles for book addresses.
// What readers did (reader_log), for /admin/activity and, the last day of it, for Огляд.
function activityFor(who, days) {
  const readers = new Map(auth.readers().map((r) => [r.id, r]));
  const books = new Map(store.db.prepare("SELECT reader, COUNT(*) AS n FROM entries GROUP BY reader").all().map((r) => [r.reader, r.n]));
  const title = (slug) => {
    const id = store.resolve(slug);
    return id ? store.book(store.canonical(id))?.title || "" : "";
  };
  // Titles for the addresses in the log: books, Club topics (by address or id; a post by its id; a new topic by
  // who made it and when), lists, authors, genres.
  const topicBy = (reader, at) => {
    const t = new Date(at).getTime();
    const row = store.db.prepare("SELECT id FROM club_topics WHERE reader = ? AND created BETWEEN ? AND ? ORDER BY created DESC LIMIT 1").get(reader, new Date(t - 60000).toISOString(), new Date(t + 60000).toISOString());
    return row ? club.topic(row.id) : null;
  };
  const names = {
    book: title,
    topic: (key) => club.bySlug(key) || club.topic(key),
    postTopic: (pid) => {
      const p = club.post(pid);
      return p ? club.topic(p.topic) : null;
    },
    topicBy,
    list: (id) => lists.get(id),
    listBySlug: (username, slug) => {
      const r = auth.byUsername(username);
      return r ? lists.bySlug(r.id, slug) : null;
    },
    author: (slug) => store.authors?.bySlug.get(slug)?.name || "",
    genre: (slug) => store.genreBySlug(slug),
  };
  const rows = admin.activity({ reader: who?.id || null, days });
  // Before the log began (30.10) the page shows what the database already knows: sign-ups, and changes to
  // shelves gathered by the hour (an import is one line, not hundreds).
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const start = store.db.prepare("SELECT MIN(at) AS at FROM reader_log").get()?.at || new Date().toISOString();
  const mine = (id) => id !== OWNER_ID && (!who || who.id === id);
  for (const r of readers.values()) if (mine(r.id) && r.created >= since && r.created < start) rows.push({ at: r.created, reader: r.id, kind: "signup", what: "", extra: "" });
  const hours = new Map();
  for (const e of store.db.prepare("SELECT reader, book, status, updated FROM entries WHERE updated >= ? AND updated < ?").all(since, start)) {
    if (!mine(e.reader)) continue;
    const key = `${e.reader} ${e.updated.slice(0, 13)}`;
    const h = hours.get(key) || { at: e.updated, reader: e.reader, kind: "shelf", ids: [] };
    hours.set(key, h);
    h.ids.push(e.book);
  }
  for (const h of hours.values()) rows.push({ at: h.at, reader: h.reader, kind: "shelf", what: String(h.ids.length), extra: h.ids.slice(0, 3).join(" ") });
  rows.sort((a, b) => b.at.localeCompare(a.at));
  return { rows, readers, books, names, who };
}
app.get("/admin/activity", owner, (req, res) => {
  const who = req.query.reader ? auth.byUsername(String(req.query.reader)) : null;
  // Guests' visits instead of readers (page_views, the last two days).
  const guests = !who && req.query.guests ? admin.guestVisits(2) : null;
  res.send(activityPage({ user: req.user, ...activityFor(who, who ? 60 : 7), guests, layout: pages.layout }));
});
app.get("/admin.json", owner, (req, res) => res.json(admin.stats()));
// One Google Books request with the server's key, for the owner to see what Google answers from here.
app.get("/admin/google", owner, async (req, res) => {
  const params = new URLSearchParams({ q: String(req.query.q || "Солярис Лем"), maxResults: "3", printType: "books", key: process.env.GOOGLE_BOOKS_KEY || "" });
  for (const [k, v] of Object.entries(req.query)) if (!["q", "key", "nokey", "ua", "host", "ref"].includes(k)) params.set(k, String(v));
  if (req.query.nokey) params.delete("key"); // does Google answer this server at all, key aside?
  const headers = { "User-Agent": req.query.ua === "browser" ? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36" : req.query.ua === "none" ? "" : "Chytai/1.0 (https://chytai.org.ua)", Accept: "application/json" };
  if (req.query.ref) headers.Referer = "https://chytai.org.ua/";
  const host = req.query.host === "books" ? "books.googleapis.com" : "www.googleapis.com";
  try {
    if (req.query.v6) {
      // Over IPv6 (Fly machines have their own), in case Google refuses only Fly's shared IPv4 addresses.
      const https = require("https");
      const out = await new Promise((resolve, reject) => {
        const rq = https.request({ host, family: 6, path: `/books/v1/volumes?${params}`, headers, timeout: 15000 }, (r) => {
          let body = "";
          r.on("data", (c) => (body += c));
          r.on("end", () => resolve(`${r.statusCode} via ${rq.socket?.remoteAddress}\n${body.slice(0, 1500)}`));
        });
        rq.on("error", reject);
        rq.end();
      });
      return res.type("text").send(out);
    }
    const r = await fetch(`https://${host}/books/v1/volumes?${params}`, { headers, signal: AbortSignal.timeout(15000) });
    res.type("text").send(`${r.status}\n${(await r.text()).slice(0, 1500)}`);
  } catch (e) {
    res.type("text").send(`error ${e.message}`);
  }
});
// The address Google and others see this server from (Fly's shared egress), for the owner.
app.get("/admin/ip", owner, async (req, res) => {
  try {
    const r = await fetch("https://api.ipify.org?format=json", { signal: AbortSignal.timeout(10000) });
    res.type("text").send(`ipv4 ${(await r.json()).ip}\n`);
  } catch (e) {
    res.type("text").send(`error ${e.message}`);
  }
});
app.get("/admin/reviews", owner, (req, res) => {
  const done = req.query.added ? store.book(store.resolve(String(req.query.added))) : null;
  const list = reviews.all().map((w) => ({ ...w, adder: w.by ? pub(auth.reader(w.by)) : null }));
  res.send(pages.reviewsAdminPage({ user: req.user, list, error: String(req.query.error || ""), done: done && { title: done.title, href: store.href(done.id) } }));
});
// A link added by hand: any reader from a book's page (book=<id>, back=book), the owner also on
// /admin/reviews, where the book is a link to its page, an address or a title (the first search hit).
// «Чи варто мені читати?»: JSON with the answer as HTML; `fresh` asks Claude again instead of the kept one.
app.post("/api/advice/:id", signed, async (req, res) => {
  const book = bookFor(req, store.bookPage(store.resolve(req.params.id)), !!store.entry(req.user.id, req.params.id));
  if (!book) return res.status(404).json({ error: "Книжку не знайдено." });
  try {
    const a = await advice.ask(req.user.id, book, { fresh: req.body?.fresh === "1" });
    res.json({ html: pages.adviceHtml(a), cached: a.cached });
  } catch (e) {
    console.error("advice failed:", e);
    res.status(e.status >= 400 && e.status < 600 ? 502 : 400).json({ error: e.status ? "Claude зараз не відповідає, спробуйте трохи згодом." : e.message });
  }
});
// «Що кажуть про книжку»: one overview per book from the web; any signed-in reader makes it, only the owner redoes one.
app.post("/api/overview/:id", signed, async (req, res) => {
  const book = bookFor(req, store.bookPage(store.resolve(req.params.id)), !!store.entry(req.user.id, req.params.id));
  if (!book) return res.status(404).json({ error: "Книжку не знайдено." });
  // No overview for a book in Russian (Max 2026-10-23): its page has no «Про книжку» at all.
  if (isRussian(book)) return res.status(404).json({ error: "Книжку не знайдено." });
  try {
    const o = await advice.overview(book, { fresh: req.body?.fresh === "1" && req.owner, by: req.user.id });
    res.json({ html: pages.overviewHtml({ ...o, text: advice.linkTitles(o.text, book) }, req.user), cached: o.cached });
  } catch (e) {
    console.error("overview failed:", e);
    res.status(e.status >= 400 && e.status < 600 ? 502 : 400).json({ error: e.status ? "Claude зараз не відповідає, спробуйте трохи згодом." : e.message });
  }
});
// 🤩 / 🙂 / 🙁 under an overview: vote=1, 2, -1, or 0 to take it back.
app.post("/api/overview/:id/vote", signed, (req, res) => {
  const book = store.book(store.resolve(req.params.id));
  if (!book) return res.status(404).json({ error: "Немає такої книжки" });
  const v = Number(req.body?.vote);
  if (![1, 2, -1, 0].includes(v)) return res.status(400).json({ error: "Не той голос" });
  const note = String(req.body?.note || "").trim().slice(0, 1000);
  try {
    const r = advice.vote(book.id, req.user.id, v, note);
    // A complaint goes to the owner at once, like a new review.
    if (v === -1 && note && !req.owner) notifyOwner(`Скарга на огляд: ${book.title}`, [`${req.user.name} (@${req.user.username}) про «Що пишуть в інтернеті»:`, "", note || "(без слів)", "", `Книжка: ${site(req)}${store.href(book.id)}#reviews`, `Усі огляди: ${site(req)}/admin/overviews`].join("\n"));
    res.json(r);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
// The Ukrainian edition of `orig` from its page (bookpage.js): the catalog's book when it has one, else a new
// book with the store as «Де взяти»; paired with the original as its translation. Null if it is the original.
function addEdition(orig, p, by) {
  const row = fromPage(p);
  // The catalog knows the Ukrainian title as the original's other name (store.workIndex): that is no edition yet.
  const found = store.findWork(p);
  const known = found && store.canonical(found) !== store.canonical(orig.id) ? found : null;
  let book = known && store.book(known);
  if (!book) book = store.addBook({ title: row.title, author: row.author, cover: row.cover, links: row.link ? [row.link] : [], source: "tip", ...(by ? { by } : {}), ...(row.isbns.length ? { isbns: row.isbns } : {}), ...(row.blurb ? { blurb: row.blurb, blurbSource: row.blurbSource } : {}), ...(row.pages ? { pages: row.pages } : {}), ...(row.published ? { published: row.published } : {}) });
  if (store.canonical(book.id) === store.canonical(orig.id)) return null;
  store.decideTranslation(orig.id, book.id);
  return book;
}
// Our own search for those editions (ukfind.js); the owner runs it on /admin/ukfind for now.
// A reader's hint that found the edition is news for the owner, to check the pair.
// Who asked (Max, 2026-10-24: «додай в цей імейл хто»): the readers who pressed «Є український переклад».
// Who said there is a Ukrainian edition, by name and page, so Max can thank them (Max, 2026-10-28). "overview" is
// not a reader: the «Що кажуть про книжку» text named the edition (ukFromOverview).
const hintedBy = (id) => store.db.prepare("SELECT DISTINCT reader FROM uk_hint WHERE book = ? ORDER BY created").all(id).map((h) => (h.reader === "overview" ? "overview" : pub(auth.reader(h.reader)))).filter((u) => u && (u === "overview" || !u.owner));
const onUkHint = (b, r) => {
  if (r.status !== "found" || !r.edition) return;
  const by = hintedBy(b.id);
  const people = by.filter((u) => u !== "overview").map((u) => `${u.name} (${SITE}${u.href})`);
  const who = people.length ? `${people.join(", ")} ${people.length > 1 ? "підказали" : "підказав(ла)"}, що є переклад «${b.title}», і пошук знайшов:` : by.includes("overview") ? `Огляд «Що кажуть про книжку» згадує переклад «${b.title}», і пошук знайшов:` : `Знайшли переклад «${b.title}»:`;
  notifyOwner(`Знайшли українське видання: ${r.edition.title}`, [who, "", `Переклад: ${r.edition.title}${r.edition.author ? ` — ${r.edition.author}` : ""}  ${SITE}${store.href(r.edition.id)}`, `Сторінка: ${r.url}`, "", `Прибрати пару: ${SITE}/admin/dupes#decided`, `Усі пошуки: ${SITE}/admin/ukfind`].join("\n"));
};
const ukfind = new UkFinder({ store, db: store.db, apiKey: process.env.ANTHROPIC_API_KEY || "", bookpage, addEdition, onHint: onUkHint, log: console.log });
// An overview that says the book is out in Ukrainian while no catalog of ours has that edition (Max,
// 2026-10-27, Wool: «Українського перекладу в каталогах поки немає» right above «Українською роман вийшов 2018
// року у BookChef як «Бункер. Ілюзія»»): the title it names is kept for the «Українською: …» line, and the
// edition is looked for like after a reader's «Додати» (ukfind.js), once a month at most.
const UK_SAID = /українськ\p{L}*\s+(переклад|видання)|українською\s[^.]{0,80}(вийш|вийд|вид(ал|ав)|переклал|виход)/iu;
function ukFromOverview(book, text) {
  const b = store.bookPage(book.id);
  if (!b || !UK_SAID.test(text || "") || !/[a-z]/i.test(b.title) || CYR_RE.test(b.title)) return;
  if ((b.translations || []).some((t) => CYR_RE.test(t.title)) || (b.editions || []).some((e) => CYR_RE.test(e.title))) return;
  const m = String(text).match(/українськ[^.]{0,160}?«([^»]{2,80})»/iu);
  const title = m && CYR_RE.test(m[1]) && !/[ыэъё]/i.test(m[1]) ? m[1].trim() : "";
  if (title && !store.ukTitles?.[b.id]?.uk) store.db.set("overview:uk", JSON.stringify({ ...store.overviewUk(), [b.id]: title }));
  if (ukfind.state(b.id) !== "ask") return;
  const ok = ukfind.hint(b, "overview", title);
  console.log(`uk from overview: ${b.id}${title ? ` «${title}»` : ""}${ok ? "" : " (not queued)"}`);
}
advice.onOverview = ukFromOverview;
// The overviews written before this, once (the jobs process).
if (bg.ROLE !== "web" && !store.db.get("overview:uk:swept")) {
  store.db.set("overview:uk:swept", new Date().toISOString());
  setTimeout(() => {
    for (const r of store.db.prepare("SELECT book, text FROM overview").all()) {
      const book = store.book(r.book);
      if (book) ukFromOverview(book, r.text);
    }
  }, 60000);
}
// The originals of readers' translated books from before store.addOriginals ran in the queue, once, in the jobs
// process: first the search picks («Кривавий меридіан»), then all the rest (Max 2026-11-05 «Так давай», ~95 books).
if (bg.ROLE !== "web" && !store.db.get("originals:all")) {
  setTimeout(() => {
    store.db.set("originals:search", new Date().toISOString());
    store.db.set("originals:all", new Date().toISOString());
    const made = store.addOriginals(Object.keys(store.lib.books));
    console.log(`originals of readers' books: ${made.length}: ${made.join(", ") || "none"}`);
    if (made.length) bg.changed("books");
  }, 90000);
}
// Originals of shops' translations written into matches.json «originals» (store.seedOriginals), in the jobs process.
if (bg.ROLE !== "web") {
  setTimeout(() => {
    const { made, paired } = store.seedOriginals();
    if (paired) console.log(`originals from matches.json: ${paired} paired, made ${made.join(", ") || "none"}`), bg.changed("books");
  }, 90000);
}
// Editorial lists written by Claude for the owner (seed/editorial.json), made once each in the web process
// (Max, 2026-10-28: «візьмемо номер 2, тільки додай книжку якої не вистачає»). A book the catalog lacks
// comes in from its store page (cover, annotation), else from the fields given there.
async function seedEditorials() {
  for (const e of require("./seed/editorial.json")) {
    const done = `editorial:seed:${e.key}`;
    const had = e.source && store.db.get(done) && lists.bySlug(OWNER_ID, slugify(e.title).slice(0, 60).replace(/-+$/, ""));
    if (had && !had.source && !store.db.get(`${done}:source`)) store.db.set(`${done}:source`, "1"), lists.edit(had.id, { source: e.source });
    if (store.db.get(done) || !auth.reader(OWNER_ID)) continue;
    // `all`: wait until every book is in the catalog (the free shelf's new books come with the next refresh).
    const missing = e.all ? e.books.filter((b) => !store.resolve(b.id)) : [];
    if (missing.length) {
      console.log(`editorial ${e.key}: waiting for ${missing.length} books`);
      continue;
    }
    store.db.set(done, new Date().toISOString());
    // `publish`: a draft made from here goes out, when Max says so in the thread (2026-11-16: «ага публікуй»).
    if (e.publish) {
      const l = lists.bySlug(OWNER_ID, slugify(e.publish).slice(0, 60).replace(/-+$/, ""));
      if (l?.draft) lists.edit(l.id, { draft: false });
      console.log(`editorial ${e.key}: ${l ? `${l.href} published` : `no list ${e.publish}`}`);
      continue;
    }
    const ids = [];
    for (const b of e.books) {
      let id = b.id && store.resolve(b.id);
      if (!id && b.title) {
        id = !b.add && store.findWork({ title: b.title, author: b.author, isbns: b.isbns || [] });
        if (!id) {
          const p = b.page && !b.cover ? await bookpage.fromUrl(b.page, OWNER_ID).catch((err) => ({ error: err.message })) : { error: "no page" };
          const row = p.error ? { title: b.title, author: b.author, cover: b.cover || "", isbns: b.isbns || [], blurb: "", pages: b.pages || null, published: b.published || null, link: b.page ? { label: new URL(b.page).hostname, url: b.page } : null } : fromPage(p);
          id = store.addBook({ title: b.title, author: b.author, cover: row.cover, links: row.link ? [row.link] : [], source: "tip", ...(row.isbns.length ? { isbns: row.isbns } : {}), ...(row.blurb ? { blurb: row.blurb, blurbSource: row.blurbSource } : {}), pages: row.pages || b.pages || null, published: row.published || b.published || null }).id;
        }
      }
      if (id) ids.push([id, b.why || "", b.section || "", b.sectionNote || ""]);
      else console.log(`editorial ${e.key}: no book ${b.id || b.title}`);
    }
    // `append`: more books at the end of a list that is already out (Max, 2026-11-10: «Дітям» under «Грецька
    // міфологія», which readers had saved by then); its saves and comments stay.
    if (e.append) {
      const l = lists.bySlug(OWNER_ID, slugify(e.append).slice(0, 60).replace(/-+$/, ""));
      if (!l) {
        console.log(`editorial ${e.key}: no list ${e.append}`);
        continue;
      }
      for (const [id, why, section, sectionNote] of ids) lists.add(l.id, id, why) && section && lists.setSection(l.id, id, section, sectionNote);
      console.log(`editorial ${e.key}: ${l.href}, +${ids.length} books`);
      continue;
    }
    // An earlier editorial list this one takes the place of (Max, 2026-10-28: the MEGOGO vote's 35 instead of Diia's 15).
    const old = e.replaces && lists.bySlug(OWNER_ID, slugify(e.replaces).slice(0, 60).replace(/-+$/, ""));
    if (old) lists.remove(old.id);
    // `draft`: only the owner sees it until «Опублікувати» (Max, 2026-11-01: «В статусі драфт, поки нічого не публікуємо»).
    const l = lists.create(OWNER_ID, { title: e.title, note: e.note, draft: !!e.draft });
    for (const [id, why, section, sectionNote] of ids) lists.add(l.id, id, why), section && lists.setSection(l.id, id, section, sectionNote);
    lists.edit(l.id, { editorial: true, source: e.source });
    console.log(`editorial ${e.key}: ${l.href}, ${ids.length} books`);
  }
}
if (bg.ROLE !== "jobs") {
  const seed = () => seedEditorials().catch((err) => console.log(`editorial seed: ${err.message}`));
  setTimeout(seed, 5000);
  setInterval(seed, 3600 * 1000); // again for a list still waiting for its books; the rest are done at once
}
// «Додати» after «Українською: …, у каталогах поки немає» for a signed-in reader (pages.ukLine).
// Also a foreign book Wikidata knows no translation of (Max, 2026-10-23: «тут немає перекладу але він є», Feynman):
// a Latin title, no Ukrainian edition or translation linked.
const CYR_RE = /[а-яіїєґ]/i;
function ukAskFor(req, book) {
  if (!req.user) return null;
  if (!book.ukTitle && (!/[a-z]/i.test(book.title) || CYR_RE.test(book.title) || (book.translations || []).some((t) => CYR_RE.test(t.title)) || (book.editions || []).some((e) => CYR_RE.test(e.title)))) return null;
  const st = ukfind.state(book.id);
  return st === "found" ? null : !ukfind.client && st !== "none" ? "ask" : st;
}
// /admin/readeat: what Readeat would fill for the readers' own books (a trial writes nothing), and the switch.
let readeatTrial = null;
app.get("/admin/readeat", owner, (req, res) => res.send(pages.readeatPage({ user: req.user, on: readeat.on(store), waiting: readeat.wanting(store).length, trial: readeatTrial, log: store.db.get("readeat:log") || "" })));
app.post("/admin/readeat", owner, (req, res) => {
  if (req.body.on != null) store.db.set("readeat:on", req.body.on === "1" ? "1" : "0");
  else if (!readeatTrial?.running) {
    const ids = String(req.body.ids || "").split(/[\s,]+/).map((x) => store.resolve(x.replace(/^.*\/book\//, "")) || "").filter(Boolean);
    readeatTrial = { running: true, at: new Date().toISOString() };
    readeat.enrich(store, { dry: true, ids: ids.length ? ids : undefined, max: Math.min(Number(req.body.n) || 10, 30), log: console.log })
      .then((r) => (readeatTrial = { ...r, at: readeatTrial.at }))
      .catch((e) => (readeatTrial = { error: e.message, at: readeatTrial.at, rows: [] }));
  }
  if (req.body.on === "1") readeatAll();
  res.redirect(303, "/admin/readeat");
});
app.get("/admin/ukfind", owner, (req, res) => res.send(pages.ukFindPage({ user: req.user, candidates: ukfind.candidates().length, list: ukfind.list(), running: ukfind.running, enabled: !!ukfind.client })));
app.post("/admin/ukfind", owner, async (req, res) => {
  const ids = String(req.body.ids || "").split(/[\s,]+/).map((x) => store.resolve(x.replace(/^.*\/book\//, "")) || "").filter(Boolean);
  ukfind.run(Math.min(Number(req.body.n) || 5, 20), ids.length ? { ids } : {}).catch((e) => console.error("ukfind failed:", e)); // a few minutes; the page shows it running
  res.redirect(303, "/admin/ukfind");
});

// «Знаєте, де знайти?» on a foreign book whose Ukrainian translation Wikidata knows and no catalog has
// (Max, 2026-10-23: «вона насправді є, це у нас в базі її немає … щоб читачі могли нам підказати де її
// знайти»): a reader pastes the address of the Ukrainian edition's page; it is read like a link on /add
// (bookpage.js), becomes a book of its own with that store as «Де взяти», paired with the original as its
// translation. Published at once, like «Огляди»; Max gets a letter and can undo the pair on /admin/dupes.
// «Є український переклад» on a foreign book's page: with an address, that page is the edition (below);
// without one, we look for it ourselves (ukfind.js) and the page says so meanwhile.
// The field takes «Назва або посилання» (Max, 2026-10-23): an address is read as the edition's page; a
// title is looked for in our catalogs first, then searched for under that title; empty, under Wikidata's.
app.post("/api/book/:id/uk-hint", signed, async (req, res, next) => {
  const q = String(req.body.q ?? req.body.url ?? "").trim().slice(0, 500);
  if (isUrl(q)) return (req.body.url = q), next();
  const orig = store.book(store.resolve(req.params.id) || req.params.id);
  if (!orig) return res.status(404).send(pages.messagePage({ title: "Немає такої книжки", text: "", user: req.user }));
  const title = q.slice(0, 200);
  if (title && /[а-яіїєґ]/i.test(title)) {
    const id = store.findWork({ title, author: orig.author }) || store.findWork({ title, author: store.ukTitles?.[orig.id]?.ukAuthor || "" });
    if (id && store.canonical(id) !== store.canonical(orig.id) && /[а-яіїєґ]/i.test(store.book(id)?.title || "")) {
      store.decideTranslation(orig.id, id);
      console.log(`uk hint @${req.user.username}: ${orig.id} -> ${id} (catalog, «${title}»)`);
      if (!req.owner) notifyOwner(`Українське видання: ${store.book(id).title}`, [`${req.user.name} (@${req.user.username}) підказав(ла) українську назву «${title}», і вона знайшлася в каталозі.`, "", `Оригінал: ${orig.title}  ${site(req)}${store.href(orig.id)}`, `Переклад: ${store.book(id).title}  ${site(req)}${store.href(id)}`, "", `Прибрати пару: ${site(req)}/admin/dupes#decided`].join("\n"));
      return res.redirect(303, store.href(id));
    }
  }
  const ok = ukfind.hint(orig, req.user.id, title);
  console.log(`uk hint @${req.user.username}: ${orig.id}${title ? ` «${title}»` : ""}${ok ? "" : " (not queued)"}`);
  res.redirect(303, `${store.href(orig.id)}#about`);
});
app.post(["/api/book/:id/edition", "/api/book/:id/uk-hint"], signed, async (req, res) => {
  const orig = store.book(store.resolve(req.params.id) || req.params.id);
  if (!orig) return res.status(404).send(pages.messagePage({ title: "Немає такої книжки", text: "", user: req.user }));
  const back = (error) => res.redirect(303, `${store.href(orig.id)}${error ? `?edition_error=${encodeURIComponent(error)}` : ""}#about`);
  const url = String(req.body.url || "").trim().slice(0, 500);
  if (!isUrl(url)) return back("Вставте посилання на сторінку книжки в магазині чи у видавництва.");
  // A link to one of our own books (Max, 2026-10-23: «що буде якщо вказати урл з Chytai?»): no page to
  // read, the two works are paired as original and translation.
  const own = url.match(/^https?:\/\/(?:www\.)?(?:chytai\.org\.ua|chytai-web\.fly\.dev|localhost(?::\d+)?)\/book\/([^/?#\s]+)/i);
  if (own) {
    const id = store.resolve(decodeURIComponent(own[1]));
    if (!id) return back("Такої книжки в нас немає.");
    if (store.canonical(id) === store.canonical(orig.id)) return back("Це та сама книжка, а не її український переклад.");
    const uk = store.book(id);
    if (!/[а-яіїєґ]/i.test(uk.title)) return back(`На сторінці книжка «${uk.title}», а не українське видання.`);
    store.decideTranslation(orig.id, id);
    console.log(`edition tip @${req.user.username}: ${orig.id} -> ${id} (our page)`);
    if (!req.owner) notifyOwner(`Українське видання: ${uk.title}`, [`${req.user.name} (@${req.user.username}) з’єднав(ла) переклад із оригіналом.`, "", `Оригінал: ${orig.title}  ${site(req)}${store.href(orig.id)}`, `Переклад: ${uk.title}  ${site(req)}${store.href(id)}`, "", `Прибрати пару: ${site(req)}/admin/dupes#decided`].join("\n"));
    return res.redirect(303, store.href(id));
  }
  if (!req.owner && auth.tooMany(`edition:${req.user.id}`, 20)) return back("Забагато посилань за годину. Спробуйте трохи згодом.");
  const p = await bookpage.fromUrl(url, req.user.id);
  if (p.error) return back(p.error);
  if (!/[а-яіїєґ]/i.test(p.title)) return back(`На сторінці книжка «${p.title}», а не українське видання.`);
  const known = store.findWork(p) && store.canonical(store.findWork(p)) !== store.canonical(orig.id);
  const book = addEdition(orig, p, req.user.id);
  if (!book) return back("Це та сама книжка, а не її український переклад.");
  console.log(`edition tip @${req.user.username}: ${orig.id} -> ${book.id}${known ? " (known)" : ""} ${url}`);
  if (!req.owner) notifyOwner(`Українське видання: ${book.title}`, [`${req.user.name} (@${req.user.username}) підказав(ла), де знайти українське видання.`, "", `Оригінал: ${orig.title}${orig.author ? ` — ${orig.author}` : ""}  ${site(req)}${store.href(orig.id)}`, `Переклад: ${book.title}${book.author ? ` — ${book.author}` : ""}  ${site(req)}${store.href(book.id)}${known ? " (вже була в каталозі)" : ""}`, `Посилання: ${url}`, "", `Прибрати пару: ${site(req)}/admin/dupes#decided`, `Полиця читача: ${site(req)}${req.user.href}`].join("\n"));
  res.redirect(303, store.href(book.id));
});
app.post("/api/reviews/add", signed, async (req, res) => {
  const q = String(req.body.book || "").trim();
  const slug = (q.match(/\/book\/([^/?#\s]+)/) || [])[1];
  const id = (slug && store.resolve(decodeURIComponent(slug))) || store.resolve(q) || (req.owner ? store.search(q, { limit: 1 })[0]?.book.id : null);
  const fromBook = req.body.back === "book" || !req.owner;
  const back = (error) => res.redirect(303, fromBook && id ? `${store.href(id)}?review_error=${encodeURIComponent(error)}#writings` : `/admin/reviews?error=${encodeURIComponent(error)}`);
  if (!id) return back(`Не знайшов книжку «${q}». Вставте посилання на її сторінку.`);
  if (!req.owner && auth.tooMany(`review:${req.user.id}`, 20)) return back("Забагато оглядів за годину. Спробуйте трохи згодом.");
  try {
    await reviews.add(String(req.body.url || ""), id, { date: String(req.body.date || ""), by: req.user.id, owner: req.owner });
  } catch (e) {
    return back(e.message);
  }
  // Max, 2026-10-22: a letter to him for every review a reader adds, to check it.
  const r = !req.owner && reviews.row(String(req.body.url || "").trim());
  if (r) notifyOwner(`Новий огляд: ${store.book(id)?.title || id}`, [`${req.user.name} (@${req.user.username}) додав(ла) огляд до книжки.`, "", `Огляд: ${r.title}`, `Де: ${r.name}${r.date ? `, ${r.date}` : ""}`, `Посилання: ${r.url}`, "", `Книжка: ${site(req)}${store.href(id)}#writings`, `Усі огляди і «Прибрати»: ${site(req)}/admin/reviews`, `Полиця читача: ${site(req)}${req.user.href}`].join("\n"));
  res.redirect(303, fromBook ? `${store.href(id)}#writings` : `/admin/reviews?added=${encodeURIComponent(id)}`);
});
app.post("/api/reviews/date", owner, (req, res) => {
  reviews.setDate(String(req.body.url || ""), String(req.body.date || ""));
  res.redirect(303, "/admin/reviews");
});
// The owner takes any link off; a reader, the ones they added.
app.post("/api/reviews/remove", signed, (req, res) => {
  const id = store.resolve(String(req.body.work || ""));
  if (!id || !req.body.url) return res.status(400).send("Немає такої книжки чи посилання.");
  if (!req.owner && reviews.row(String(req.body.url))?.by !== req.user.id) return res.status(403).send("Прибрати можна лише свій огляд.");
  reviews.remove(id, String(req.body.url));
  res.redirect(303, req.body.back === "admin" ? "/admin/reviews" : `${store.href(id)}#writings`);
});

// The owner fixes a book's title, author, description or cover by hand (Max, 2026-10-23: «як тут дефіс в
// тайтл поправити?»); the fix outlives catalog refreshes (store.editBook, meta `edits`).
app.get("/admin/book/:id", owner, (req, res) => {
  const id = store.resolve(req.params.id);
  if (!id) return res.status(404).send(pages.messagePage({ title: "Немає такої книжки", text: "", user: req.user }));
  res.send(pages.bookEditPage({ book: store.book(id), raw: store.book(id, { edited: false }), user: req.user, coverError: String(req.query.cover_error || "").slice(0, 200) }));
});
// Suspected Russian books on readers' shelves, each marked by hand (Max, 2026-10-23: «Жук в муравейнике»).
app.get("/admin/russian", owner, (req, res) => res.send(pages.russianPage({ user: req.user, books: store.russianSuspects() })));
app.post("/admin/russian", owner, (req, res) => {
  const id = store.resolve(String(req.body.id || ""));
  if (id) store.editField(id, "language", req.body.ru === "1" ? "російська" : "українська");
  if (req.get("accept")?.includes("json")) return res.json({ ok: !!id });
  res.redirect(303, "/admin/russian");
});
// A cover file from the owner's computer, for shops that won't give the picture to our server.
app.post("/admin/book/:id/cover", owner, express.raw({ type: "image/*", limit: "8mb" }), (req, res) => {
  const id = store.resolve(req.params.id);
  const ext = COVER_TYPES[String(req.get("content-type") || "").split(";")[0].trim()];
  if (!id || !ext || !Buffer.isBuffer(req.body) || req.body.length < 500) return res.status(400).json({ error: "Потрібна картинка: jpg, png або webp." });
  const name = `${require("crypto").createHash("sha1").update(req.body).digest("hex").slice(0, 20)}.${ext}`;
  fs.writeFileSync(path.join(COVERS, name), req.body);
  res.json({ url: `/covers/${name}` });
});
// Pictures to pick a cover from: other editions in our catalogs first, then Open Library and Google Books.
app.get("/admin/book/:id/covers", owner, async (req, res) => {
  const id = store.resolve(req.params.id);
  if (!id) return res.status(404).json({ covers: [] });
  const book = store.book(id, { edited: false });
  const ours = (store.editions.get(id) || []).filter(({ item }) => item.cover).map(({ shelf, item }) => ({ src: item.cover, title: item.title, author: item.author || "", from: shelf.name }));
  const outside = await enrich.searchCovers(book, { googleKey: process.env.GOOGLE_BOOKS_KEY || "" });
  const all = [...ours, ...outside];
  res.json({ covers: all.filter((c, i) => all.findIndex((x) => x.src === c.src) === i).slice(0, 24) });
});
app.post("/admin/book/:id", owner, async (req, res) => {
  const id = store.resolve(req.params.id);
  if (!id) return res.status(404).send("Немає такої книжки");
  const body = req.body.reset ? {} : { ...req.body };
  // A cover still on someone else's site (just pasted, or one that failed before) is fetched again.
  let error = "";
  if (/^https?:/i.test(body.cover || "")) ({ url: body.cover, error = "" } = await keepCover(String(body.cover).trim()));
  const b = store.editBook(id, body);
  res.redirect(303, error ? `/admin/book/${encodeURIComponent(store.href(id).split("/").pop())}?cover_error=${encodeURIComponent(error.slice(0, 200))}` : b.href);
});
app.get("/admin/dupes", owner, (req, res) => res.send(pages.dupesPage({ user: req.user, groups: store.dupes(), decisions: store.decisions(), book: (id) => store.book(id), all: req.query.all === "1" })));
app.get("/admin/volumes", owner, (req, res) => {
  const withHref = (g) => ({ ...g, items: g.items.map((si) => ({ ...si, item: { ...si.item, href: si.item.href || store.href(si.item.id) } })) });
  res.send(pages.volumesPage({ user: req.user, groups: (store.volumeGroups || []).map(withHref), dups: (store.numDups || []).map(withHref), on: store.db.get("volumes:on") === "1", more: store.db.get("volumes:more") === "1" }));
});
app.post("/admin/volumes/more", owner, (req, res) => {
  store.setVolumesMore(req.body.on === "1");
  res.redirect(303, "/admin/volumes");
});
app.post("/admin/volumes", owner, (req, res) => {
  store.setVolumesOn(req.body.on === "1");
  res.redirect(303, "/admin/volumes");
});
app.post("/admin/volumes/apart", owner, (req, res) => {
  store.keepApart(String(req.body.ids || "").split(",").filter(Boolean));
  decidedJson(req, res, "/admin/volumes#top");
});
app.get("/admin/translations", owner, (req, res) => res.send(pages.translationsPage({ user: req.user, translations: store.translationCandidates(), decisions: store.decisions(), book: (id) => store.book(id) })));
// Every Ukrainian–foreign pair with how it was made (tier 5 owner … 1 main-title guess), and the ones the
// one-pair rule dropped, with the pair that took their place.
app.get("/admin/translations/check", owner, (req, res) => {
  const t = (id) => store.book(id)?.title || id;
  const cyr = (id) => /[а-яіїєґ]/i.test(t(id));
  const row = ([a, b, tier]) => ({ uk: t(cyr(a) ? a : b), orig: t(cyr(a) ? b : a), tier, ids: [a, b] });
  const kept = store.pairLog.kept.filter(([a, b]) => cyr(a) !== cyr(b)).map(row);
  const dropped = store.pairLog.dropped.map((p) => ({ ...row(p), instead: [...(store.translations.get(p[0]) || []), ...(store.translations.get(p[1]) || [])].map(t) }));
  // Originals with more than one Ukrainian page: the same edition twice is a dupe to merge on /admin/dupes.
  const many = new Map();
  for (const k of kept) {
    const o = cyr(k.ids[0]) ? k.ids[1] : k.ids[0];
    (many.get(o) || many.set(o, []).get(o)).push(cyr(k.ids[0]) ? k.ids[0] : k.ids[1]);
  }
  const groups = [...many].filter(([, uk]) => uk.length > 1).map(([o, uk]) => ({ orig: t(o), href: store.href(o), uk: uk.map((id) => ({ title: t(id), href: store.href(id) })) }));
  res.json({ groups, kept: kept.length, byTier: kept.reduce((m, k) => ({ ...m, [k.tier]: (m[k.tier] || 0) + 1 }), {}), dropped, weak: kept.filter((k) => k.tier <= 2), owner: kept.filter((k) => k.tier === 5) });
});
// The owner's verdict on a group of look-alikes: keep=<id> folds the rest into it, verdict=different keeps them apart.
const decidedJson = (req, res, back) => (req.get("X-Requested-With") === "fetch" ? res.json({ ok: true, decided: pages.decidedList(store.decisions(), (id) => store.book(id)) }) : res.redirect(back));
app.post("/admin/dupes/decide", owner, (req, res) => {
  const ids = String(req.body.ids || "").split(",").filter(Boolean);
  if (ids.length >= 2) store.decide(ids, req.body.verdict === "different" ? null : String(req.body.keep || ""));
  decidedJson(req, res, `/admin/dupes${req.body.all === "1" ? "?all=1" : ""}#top`);
});
app.post("/admin/dupes/translation", owner, (req, res) => {
  store.decideTranslation(String(req.body.uk || ""), String(req.body.orig || ""));
  decidedJson(req, res, "/admin/translations#top");
});
// Move readers' entries from one work to another after a wrong merge was split: from, to (ids or
// slugs), readers (usernames, comma-separated; empty moves everyone's).
app.post("/admin/entries/move", owner, (req, res) => {
  const readers = String(req.body.readers || "").split(",").map((u) => auth.byUsername(u.trim().replace(/^@/, ""))?.id).filter(Boolean);
  const moved = store.moveEntries(store.workId(String(req.body.from || "")), store.workId(String(req.body.to || "")), readers);
  res.json({ ok: true, moved });
});
// Ask Open Library (and Wikidata for Ukrainian titles) again, now: ids (ids or slugs, comma-separated)
// or, with none, every own book still wanting something, up to max (300).
app.post("/admin/enrich", owner, (req, res) => {
  const ids = String(req.body.ids || "").split(",").map((x) => store.workId(x.trim())).filter(Boolean);
  // Runs in the background (a pass of 300 books takes five minutes); /refresh-status shows the result.
  enrichMany({ ids: ids.length ? ids : undefined, force: true, max: Math.min(Number(req.body.max) || 300, 1000) }).catch((e) => console.error("enrich failed:", e));
  res.json({ started: true, ids: ids.length });
});
app.post("/admin/dupes/undo", owner, (req, res) => {
  store.undecide(["different", "translations"].includes(req.body.kind) ? req.body.kind : "same", Number(req.body.index));
  decidedJson(req, res, "/admin/dupes#decided");
});
app.get("/digest/status", owner, (req, res) => res.json({ to: digest.to, recipients: digest.recipients().map((r) => `@${r.username}`), lastRun: store.db.get("digest:lastRun"), last: JSON.parse(store.db.get("digest:last") || "null") }));

app.post("/api/subscribe/:id", signed, (req, res) => {
  if (store.toggleSubscription(req.user.id, req.params.id) === null) return res.status(404).send("Немає такої полиці");
  res.redirect(req.get("referer") || "/");
});

// Anything a page threw: the reader sees a short apology, the owner the error (errors.js).
app.use(errors.handler("site", (status, req) => pages.messagePage({ title: status >= 500 ? "Щось зламалося" : "Помилка в запиті", text: status >= 500 ? "Ми вже знаємо і полагодимо. Спробуйте ще раз трохи згодом." : "", user: req.user })));

if (bg.serving) {
  let server = null;
  const serve = () =>
    (server = app.listen(PORT, () => {
      console.log(`Chytai web on http://localhost:${PORT}  (library: ${store.file})${bg.ROLE === "web" ? ", the jobs in their own process" : ""}`);
      telegram.setWebhook(SITE);
      watchdog();
    }));
  // A new release (main.js, release.js): first only on a private port, where main.js opens a few pages; then «go».
  const probePort = Number(process.env.CHYTAI_PROBE_PORT) || 0;
  if (probePort && process.send) {
    const probe = app.listen(probePort, "127.0.0.1", () => process.send({ type: "probe-ready" }));
    process.on("message", (m) => m?.type === "go" && !server && (serve(), probe.close()));
  } else serve();
  // main.js has a fresh web process answering: finish what is in flight and go.
  process.on("message", (m) => m?.type === "shutdown" && (server ? server.close(() => process.exit(0)) : process.exit(0)));
  // main.js: the site is back after a restart, and how long it was gone (deploys.js).
  process.on("message", (m) => {
    if (m?.type !== "deploy-log") return;
    try {
      deploys.add(m.row);
      // The page process died and was started again: an error like any other, so the morning review and the rollout watch
      // see it (2026-12-29: 32 deaths in 12 hours were only in the deploy log, and nobody knew).
      if (m.row?.kind === "web") errors.record("site", `Процес сайту впав (${m.row.how}) і запустився знову`);
    } catch (e) {
      console.log(`deploy log: ${e.message}`);
    }
  });
}
// The jobs process ends itself to read fresh data only when the overview queue is empty too (or capped for today).
bg.startJobs({ idle: () => !advice.queue.size || advice.capped, db: store.db });
if (bg.ROLE === "jobs") console.log(`Chytai jobs ready (library: ${store.file})`);
// The reader app (another Fly app) not answering twice in a row, five minutes apart, goes to the owner's Telegram,
// and so does its coming back. Checked by one process only (the jobs one, or the only one).
if (bg.ROLE !== "web" && telegram.on() && DOMAIN) {
  let misses = 0;
  let chatSent = ""; // the chats the reader last got
  setInterval(async () => {
    let ok = false;
    try {
      ok = (await fetch(`${READER_URL}/`, { signal: AbortSignal.timeout(20000), redirect: "manual" })).status < 500;
    } catch {}
    misses = ok ? 0 : misses + 1;
    // The reader watches the site in turn: it needs the chats, sent while both are up and again when they change.
    const all = telegram.chats();
    if (ok && all.length && chatSent !== all.join()) chatSent = await readerAdmin("/telegram", { chat: all[0], chats: all }).then(() => all.join(), () => "");
    const down = store.db.get("telegram:reader-down");
    if (misses === 2 && !down) {
      store.db.set("telegram:reader-down", new Date().toISOString());
      telegram.send(`Читалка не відповідає: ${READER_URL}`);
    } else if (ok && down) {
      store.db.set("telegram:reader-down", "");
      telegram.send(`Читалка знову працює (лежала з ${new Date(down).toLocaleTimeString("uk-UA", { timeZone: "Europe/Kyiv", hour: "2-digit", minute: "2-digit" })}).`);
    }
  }, 5 * 60000).unref();
}

// To the owner's Telegram: yesterday's readers at 08:00, and the technical report once the night's backups and the
// morning error review are in, 10:00 Kyiv at the latest (dailyreport.js).
// AI spend: the reader's counts copied in hourly, and a Telegram line when a day or a feature costs too much (aiusage.js).
if (bg.ROLE !== "web" && DOMAIN) aiusage.schedule((day) => readerAdmin(`/day?day=${day}`));
if (bg.ROLE !== "web" && telegram.on() && DOMAIN) require("./dailyreport").schedule({ db: store.db, ownerId: OWNER_ID, site: SITE, dataDir: DATA_DIR, reader: (day) => readerAdmin(`/day?day=${day}`) });

// A process stuck in a CPU loop answers nothing but stays up (2026-10-21: an hour down). A thread beside it
// watches a heartbeat the main loop writes every 5 s and kills the process after 60 s of silence, so Fly
// starts it again.
function watchdog() {
  const { Worker } = require("worker_threads");
  const beat = new Int32Array(new SharedArrayBuffer(4));
  const now = () => Math.floor(Date.now() / 1000);
  Atomics.store(beat, 0, now());
  setInterval(() => Atomics.store(beat, 0, now()), 5000).unref();
  const code = `const { workerData: beat } = require("worker_threads");
setInterval(() => {
  const silent = Math.floor(Date.now() / 1000) - Atomics.load(beat, 0);
  if (silent > 60) { require("fs").writeSync(2, "watchdog: the server has not answered for " + silent + " s, restarting\\n"); process.kill(process.pid, "SIGKILL"); }
}, 10000);`;
  new Worker(code, { eval: true, workerData: beat }).unref();
}

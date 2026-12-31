# Production: errors, analytics, stats, unloaded pages, jobs

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Robots: table `bots` (day, name, n, pages, ms, turned) per user agent; human pages in `views`. A crawler posing as a
  browser shows as a flood of «Напряму» rows in `arrivals`, one landing each. Stats skip a guest address that opens
  >8 pages without our cookies in 10 min (`admin.js crawler()`); clean a past flood once with `dropCrawler(key, where)`; a robot that runs our script
  also left `page_views`: take each row's view off by it (`dropRobot1122`).

- Errors live in the site's `errors` table (30 days): site 500s and crashes (`site`, `jobs`), the reader's server
  (`reader`), and script errors from readers' browsers in the reader app (`reader`, message starts «[браузер]»,
  extension noise dropped; `src/renderer/web-bridge.js` → `/api/client-error`; the browser's frames come as `frames`,
  kept whole). None goes to Telegram one by one (Max, 2026-11-11: he can't act on a single error); the technical
  report counts yesterday's and names the new kinds. All of them, grouped, on /admin/speed#errors (`errors.month()`); Огляд
  shows only the day's count with a link, no list. The morning error review (below) fixes them.
  Script errors on the site's own pages are only counted (`events`, `name = 'js'`, /admin/speed).

- Product analytics (Max 2026-11-16: «аналітика по продукту», anonymous is fine, first-party only). A guest's page is
  counted only when the page itself says it opened (app.js → `POST /api/seen`, `admin.opened`): views, section views,
  arrivals, guest steps and the sign-in page's events wait in memory (`admin.later`, 2 min) and are dropped if no
  script answers (a robot that runs no script made 5–15× the real guests on 12–16.11). A browser with
  `navigator.webdriver` sends no `/api/speed` and its `/api/seen` is dropped, and so is a guest whose time zone is
  Asia/Shanghai with an English browser (`robotBeacon` in server.js: the robot of 22.11, ~80 one-page «guests» an
  hour, year-old Chrome, a new address each page; a new robot's mark goes there too); `GET /agent/guests` = the last 400 guests' first beacons grouped
  (user agent, time zone, language, screen, address's first two numbers), in memory only. Playwright locally:
  `addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }))` to be counted. Readers' views stay
  server-side. Table `page_views` (visit = random number in the `chytai_here` cookie, 30 min; order `n`, path, source
  of the visit, seconds on screen, % scrolled, phone; readers carry their id, guests ''), 30 days. Shown on
  /admin/traffic «Куди йдуть гості» (`admin.paths`) and /admin/activity?guests=1 (`admin.guestVisits`). Searches:
  `search_log.clicks`/`pos` (a result opened and its place, app.js live search → `/api/searched` with `pick`), on
  /admin/catalog «Знайшли, але нічого не відкрили» from 2026-11-17. A page with no app.js (404) can't confirm, so
  its events stay immediate. Playwright: beacons sent while a page unloads are lost in headless Chromium; the page
  also reports on a link's click.
  The reader (Max 2026-11-16): taps on its own controls by id / `data-action` (`sel-…`) / `data-act` (`act-…`) /
  `data-tab` / `data-open` (reading-time.js `count`, page turns left out; by hand `ReadingTime.count("gloss")`) go with
  `/api/reading` as `ui` → `state.stats.days[day].ui` and `uiWho` (accounts, «guest»; 90 days). `collectStats()` adds
  `ui` (30 days), `stops` (books opened in 90 days by `u.progress` pct: finished, reading, left and where) and
  `firstDays` (accounts of 60 days: opened a book, 10 min in week one, two days). «Перші дні», «Де
  кидають книжки», «Що натискають»; a new control gets a Ukrainian name in `UI_NAMES` (server/admin.js).
  «Функції» (Max 2026-11-19: «що у нас і як користуються»): every reader feature as one row (`FEATURES` in
  server/admin.js: tap names for `use`, and `seen` where the reader is shown it first), readers 7 / 30 days, taps,
  Max's own apart (`uiMax`, kept out of `ui`). Hand counts beside the taps: `gloss-book` (a book opened with underlines on; `gloss-nohl` = a device with no CSS Highlight, iOS before 17.2, no underlines), `toc-go`, `search-run` / `search-go` (once an
  opening), `psearch` / `psearch-pick` (the panel), `look-<setting>` and `look-gloss-<level>`. A new feature gets a
  row in `FEATURES`, and a hand count when no tap shows it.

- The reader's own stats are in the reader (Max 2026-11-20, «щоб воно не відправляло на сайт»): «Адмінка» in the
  panel, Max only (`settings.owner`; app.chytai.org.ua/admin or /?admin opens it). The counting itself (explanations,
  reading time, pages, taps, the daily Claude budget, `collectStats()`) is `server/stats.js`; index.js calls its
  `init()` once and keeps only the routes. `GET /api/admin` (owner session) =
  `collectStats()` with titles from the reader's own libraries and the day's cost of one word; `POST /api/admin/off`
  switches an account off. Since 2026-12-20 (Max: «хочу бачити людей, хто користується читалкою») the page is about
  people, Max left out: a line about the week, «Хто читав за 30 днів» (a row per reader with 5+ minutes: 30 day
  squares, the book now and its place, hours; the row opens a card with every book read, days, explanations, notes,
  «Вимкнути»), «Нові за 30 днів», «Ще N читали раніше». The data is `people()` in stats.js (`s.people`), from the days'
  `readSec` / `readBooks`, the users' progress and finished. Everything else (tiles, «Усі акаунти» with the device last
  used, «Перші дні», «Де кидають», «Функції», unloads, cost) is folded under «Технічне» at the bottom. Drawn by `src/renderer/admin-view.js` (home.js page `admin`), plain text, no links to the
  site. The site's /admin/reader is gone (Max 2026-11-20; it redirects here); its Огляд keeps the reader's four tiles
  (`/api/site-admin`), linked to the reader's «Адмінка»; the admin menu has no «Читалка» tab (Max 2026-12-16).

- /admin «Performance» (`healthBlock` in web/admin.js): one bullet per check, red with a link when it needs a look. Keep
  it so (Max, 2026-11-12, after it was folded into one sentence: «мені не подобається»); trim a row, don't merge rows.

- Pages of a book that jumped by themselves (2+ pages, nobody touched it for 15 s; Max 2026-12-31): the reader's day stats `jumps`
  (30 days: at, acct, dev, book, kind, from, to, pages): `select id, json_extract(value,'$.jumps') from docs where coll='days'
  and id >= '2027-01-01'` on the reader's `/agent/sql`. Why they happened before: `docs/reader/offline-sync-updates.md`.

- Pages the phone unloaded (iOS kills the WebView's page for memory, mostly in the background): the page keeps a note
  of itself in localStorage (`chytai:life`, web-bridge.js `life`), the next load reports it to the reader's
  `/api/page-gone` (in the app also a note left hidden and not closed: shell 1.3.0 tells the page nothing; row `shell`
  = the UA after «ChytaiApp/», «camera/mic/widget» from the 1.5.0 build). The book on screen has its own note (`chytai:onscreen`), kept until the reader goes to the home
  screen: any load within 12 h reopens it at its saved place, even after pages that died before the book opened
  (Max 2026-11-17); three deaths in a row with it = home screen. Until that book is drawn the page shows only its
  background and «Відкриваю книжку…», never the home screen in between (Max 2026-12-20, «блим-блим» after unlocking the
  phone, mostly a new version taking over while hidden): index.html sets `html.reopening` from the same note, the
  bridge's `reopen` answers home.js whether it opened (else the home, also after 10 s), renderer.js unveils once drawn. Rows in the reader's `state.stats.days[day].gone` (30 days);
  the reader's «Адмінка» «Вивантаження» and a line in the technical report from 3 on screen a day (not on Огляд, Max 2026-11-13). To see
  memory on a phone width locally: Playwright WebKit, RSS of `WPEWebProcess`; kill it (`pkill -9 -x WPEWebProcess`)
  to fake an unload. epub.js keeps every chapter it loaded until the book closes: load one yourself → `unload()` it
  after (renderer.js `addTocPages`; a chapter's view unloads it when destroyed). Count kept ones:
  `book.spine.spineItems.filter((s) => s.document).length`; Chromium heap snapshot (CDP) shows who holds what.

- A job registered with `{ run: true }` (`bg.register`) starts a fresh web process after every run (log «main: the jobs
  changed X; the site reloads», ~10 s of CPU). Data a page reads itself on a timer (`linkFor`'s 10-minute map: sluhay,
  bookflow) takes `run: false`; on 2026-11-18 those two reloaded the site 2–3 times an hour for nothing.
- /admin/readers shows each reader's mail address under the name, only to the owner, and its search finds by mail too (Max 2026-12-21); /agent/sql still masks addresses.
- Work over the whole catalog (`store.linkEditions`, `indexSearch`, `linkTranslations`: seconds) never runs in the web
  process after start: a reader's new book gets its details there (`details()` in server.js) and only its own search row
  (`store.detailsFound`); pairing with shops' editions waits for the jobs' new books' queue and the reload after it
  (2026-12-29: 5–6 s of a standing site after every import). The log's sign: «main loop stood still» right after «enrich …».
- Memory of the page process: its heap limit is 560 MB (`WEB_HEAP_MB` in web/main.js, `CHYTAI_WEB_HEAP_MB` to change it),
  the jobs' 420 (`NODE_OPTIONS` in web/fly.toml). Near the limit pages first get slow (garbage collection), then the process
  dies (`SIGABRT`, «heap out of memory») and is back in ~15 s. Each death is a row in `deploys` (`kind = 'web'`) and an
  error «Процес сайту впав…». `/agent/health` → `storage.heap` / `heapLimit`.

# Chytai: how to work here

Chytai is a Ukrainian reading platform: the site https://chytai.org.ua (`web/`, Fly app `chytai-web`) and the reader
https://app.chytai.org.ua (`server/` + `src/`, Fly app `chytai`). `app/` is the iOS WebView shell, `mac/` the Mac app (Swift
over WKWebView, `mac/build.sh`; branch pushes get a `mac-beta` pre-release, see `mac/README.md`). The owner is Max; he writes Ukrainian, and every word a reader sees is Ukrainian, short, one plain clause.
The repo is public: never commit secrets, keys or `data/`.

Keep this file up to date (Max, 2026-11-09): when you add a way of working, a tool, an endpoint or a rule that the
next thread should know, change this file in the same commit. Short recipes, not history.

Reader design (Max 2026-11-28): read `docs/reader-design.md` before you change how the reader looks or what it says
(colours, fonts, buttons, pages, dialogs, copy, names). A new design rule or name from Max goes there in the same commit.

## Ship

- Push straight to `main`, no pull requests. `web.yml` deploys `web/**` to chytai-web, `deploy.yml` the reader's own
  files (its `paths`: what the root Dockerfile copies) to the reader. Each has its own dependencies: web/package.json
  (site) and the root package.json (reader); a package goes only into the app that uses it. Only `server/agent.js` and
  `server/aimeter.js` are shared (both deploy). A new file the reader's image needs goes into the Dockerfile and those `paths`. Both run a smoke test first (`scripts/smoke-test.sh`, `scripts/smoke-reader.sh`); the site also runs
  `scripts/perf-check.sh` after the deploy and goes back to the previous image when a main page got slow.
- A new page or admin tab goes into the smoke test's lists.
- Don't deploy during the Friday digest (09:30 Kyiv). Batch small fixes.

## Prove it works before you push

1. `scripts/fetch-test-db.sh`: a scrubbed copy of last night's production DB into `data/web/` (e-mails are
   `<id>@test.invalid`, the owner is `owner@test.invalid`).
2. The site and the reader have their own dependencies (Max 2026-11-17): `npm ci --prefix web` for the site
   (web/package.json), `npm ci` at the root for the reader. Then `CHYTAI_ROLE=web PORT=8090 node web/server.js`. Covers in screenshots need `vipsthumbnail` (as in
   web/Dockerfile): `apt-get install -y libvips-tools`, else /t/ thumbs fail (srv log «thumbs: … vipsthumbnail») and
   pages show coloured blocks; wait for images (`networkidle`) before a screenshot. Sign in at `/login` with any test address: the code
   is printed in the server log (no mail goes out locally).
3. Go through the change itself, as a guest and as a reader: curl or Playwright (Chromium is preinstalled), phone
   (390 px) and desktop widths. Time anything that could be slow on this real-sized data.
   For an iPhone-only reader bug add WebKit (closest to iOS, not the same):
   `PLAYWRIGHT_BROWSERS_PATH=<scratch> npx -y playwright@1.63.0 install webkit && npx -y playwright@1.63.0 install-deps webkit`,
   then `webkit.launch()` with that `PLAYWRIGHT_BROWSERS_PATH`. The reader alone: `READER_SECRET=x DATA_DIR=<dir>
   ANTHROPIC_API_KEY=dummy node server/index.js`, a book in `<dir>/accounts/<16 hex>/books/`, cookie
   `reader_acct=<id>.<base64url HMAC-SHA256("acct:<id>", READER_SECRET)>`, open `/?open=<file>`.
   The reader with the site's data («Хочу прочитати», shelf, shops): the site with `READER_ORIGINS=http://localhost:8080
   READER_URL=http://localhost:8080`, the reader with `PORT=8080 WEB_URL=http://localhost:8090 READER_DOMAIN=`; sign in on
   the site, then open `http://localhost:8090/reader-login?back=http://localhost:8080`. Claude calls without a key:
   `ANTHROPIC_BASE_URL` to a small local server that answers `/v1/messages` (JSON, or SSE when `stream`).
4. `scripts/smoke-test.sh` (site), `scripts/smoke-reader.sh` (reader).
5. Show Max what you checked: screenshots, the numbers, what you could not check.

## See production (read only)

Every thread's container has `FLY_API_TOKEN`. The same token opens these endpoints (`server/agent.js`); send it as is:

```sh
H="Authorization: $FLY_API_TOKEN"
curl -s https://chytai.org.ua/agent/health -H "$H"                          # errors (24 h), speed and stalls today, jobs, mail, disk, flags
curl -s "https://chytai.org.ua/agent/health?since=2026-11-09T10:00Z" -H "$H"  # errors since a deploy
curl -s "https://chytai.org.ua/agent/health?reader=1" -H "$H"               # plus whether the reader answers the site
curl -s https://chytai.org.ua/agent/sql -H "$H" -H 'content-type: application/json' -d '{"q":"select count(*) from readers"}'
curl -s https://app.chytai.org.ua/agent/health -H "$H"                     # the reader's machine
curl -s https://app.chytai.org.ua/agent/sql -H "$H" -H 'content-type: application/json' -d '{"q":"select coll, count(*) from docs group by 1"}'
```

- SQL is SELECT / WITH / EXPLAIN only, on a read-only connection in a worker: 5 s, 500 rows, one at a time, 300 a day
  per app. E-mails and secret-looking values come back masked. Never print the token.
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
  switches an account off. «Читачі» shows the device last used (`accounts[id].dev`, deviceOf, from `/api/reading`). Drawn by `src/renderer/admin-view.js` (home.js page `admin`), plain text, no links to the
  site. The site's /admin/reader is gone (Max 2026-11-20; it redirects here); its Огляд keeps the reader's four tiles
  (`/api/site-admin`), linked to the reader's «Адмінка»; the admin menu has no «Читалка» tab (Max 2026-12-16).
- /admin «Performance» (`healthBlock` in web/admin.js): one bullet per check, red with a link when it needs a look. Keep
  it so (Max, 2026-11-12, after it was folded into one sentence: «мені не подобається»); trim a row, don't merge rows.
- Pages the phone unloaded (iOS kills the WebView's page for memory, mostly in the background): the page keeps a note
  of itself in localStorage (`chytai:life`, web-bridge.js `life`), the next load reports it to the reader's
  `/api/page-gone` (in the app also a note left hidden and not closed: shell 1.3.0 tells the page nothing; row `shell`
  = the UA after «ChytaiApp/», «camera/mic/widget» from the 1.5.0 build). The book on screen has its own note (`chytai:onscreen`), kept until the reader goes to the home
  screen: any load within 12 h reopens it at its saved place, even after pages that died before the book opened
  (Max 2026-11-17); three deaths in a row with it = home screen. Rows in the reader's `state.stats.days[day].gone` (30 days);
  the reader's «Адмінка» «Вивантаження» and a line in the technical report from 3 on screen a day (not on Огляд, Max 2026-11-13). To see
  memory on a phone width locally: Playwright WebKit, RSS of `WPEWebProcess`; kill it (`pkill -9 -x WPEWebProcess`)
  to fake an unload. epub.js keeps every chapter it loaded until the book closes: load one yourself → `unload()` it
  after (renderer.js `addTocPages`; a chapter's view unloads it when destroyed). Count kept ones:
  `book.spine.spineItems.filter((s) => s.document).length`; Chromium heap snapshot (CDP) shows who holds what.
- AI spend (`web/aiusage.js`, `server/aimeter.js`): every Claude call in both apps is counted by patching the SDK once
  per process (no caller can skip it; feature = the calling file). Site table `ai_usage` (day, app, feature, model,
  tokens, searches, cost); the reader keeps `state.stats.days[day].ai`, the site copies it hourly. Telegram once a day
  when the day passes $25 (Max) or a feature costs >2× its 7-day median and >$3; «AI за добу» in the technical report.
  A new feature file gets a Ukrainian name in `LABELS`; new models go into `PRICES`. The Console
  (platform.claude.com/cost, no admin key here) also sees what our code doesn't call.
- Prompt caching (Max 2026-11-19: watch it ourselves, not wait for Anthropic's mail). Every call puts its fixed text
  first (system prompt, then whatever repeats across calls) and `cache_control` after it; dates, a reader's data,
  book text and pictures go after the breakpoint. Below 512 tokens (all our 5.x models) nothing caches, marker or
  not. Check a new call on `ai_usage.cache_read`. The tech report's «Кеш промптів» line (`aiusage.cacheLine`, only on a day a feature broke) gives
  the day's share read from the cache, the week against the week before, and who sends most uncached; a feature
  that usually reads ≥30% from the cache and today under half of that sends one Telegram line (`cacheBroken`; judged per
  calling file, not per label: «Проби» joins genretrial, which caches, and origtrial, whose prompt is too short to, and
  their mix alone set off a false alarm on 2026-12-02). The
  total alone moves with the mix: on 2026-11-19 Anthropic's «−31%» was the overview loop gone (cached) and new
  features sending book text and pictures (never cached), no prompt broke.
- Haiku 5.5 thinks by default and its thinking counts toward `max_tokens` (2026-12-13: with 300 every «Згадані
  книжки» original came back empty, «no JSON»). A short-answer call (a lookup, a yes/no) sends
  `thinking: { type: "disabled" }` (accepted at effort high or below; the default is medium) and room to spare.
- A job registered with `{ run: true }` (`bg.register`) starts a fresh web process after every run (log «main: the jobs
  changed X; the site reloads», ~10 s of CPU). Data a page reads itself on a timer (`linkFor`'s 10-minute map: sluhay,
  bookflow) takes `run: false`; on 2026-11-18 those two reloaded the site 2–3 times an hour for nothing.
- Fly itself, same token: `https://api.fly.io/graphql` (machines, releases),
  `https://api.fly.io/prometheus/personal/api/v1/query_range` (`fly_app_http_responses_count` by status,
  `fly_instance_cpu`, memory), `https://api.fly.io/api/v1/apps/chytai-web/logs` (only the last ~100 lines).
- Never write to the production database, from here or any other way, without Max's OK in the thread.
- A one-off fix at start (a meta mark like `fix:<what>`) is taken out of the code once production has run it
  (2026-12-13 cleanup); its meta row stays as the record.

## After a push: watch the rollout

Both deploy workflows have a `watch` job (`scripts/rollout-watch.sh`): 15 minutes after a deploy it looks for errors
that were not seen in the week before; one seen twice sends a line to Max's Telegram and the
run fails. It does not roll back by default (Max: threads pushing and a watch reverting could chase each other, and an
error need not come from the deploy): the thread that pushed looks, then fixes or reverts its own commit. For a risky
change put `[rollback-on-errors]` in the commit message: then the watch sends the previous image back itself.
The watch holds up no deploy (Max 2026-12-02, the reader: a push used to wait out the last run's 15 minutes): only
the `deploy` job is one at a time. A reader deploy within 25 min of the last carries over its start and image (machine
env `ROLLOUT_SINCE` / `ROLLOUT_BEFORE` / `ROLLOUT_AT`), so the newest watch looks from the burst's first deploy.
No Actions run for a push (2026-12-02: none 18:01–19:00 UTC) = look at githubstatus.com before the workflow.

Beyond that, when the Actions run is green, check `/agent/health?since=<deploy time>` yourself, and for a risky change
schedule a wake-up in about an hour and look again. Outages are fixed or reverted without asking.

The deploy log (Max, 2026-11-16, to see whether the pause shrinks): web.yml's `scripts/deploy-probe.sh` asks
/robots.txt every second through each deploy and posts the longest pause, probes with no answer and Fly's undelivered
requests (`fly_edge_error_count`) to `/agent/deploys`; main.js keeps its stop time in `main-stop.json` and logs
stop → first page after a restart. Table `deploys` (180 days), /admin/speed «Деплої», `GET /agent/deploys?days=`.
Before it, Fly's Prometheus keeps ~2 weeks of `fly_edge_error_count` (zero outside deploys).

Deploys without a restart (Max, 2026-11-16, a week's trial; `web/release.js`): web.yml first uploads the site's files
of the commit to the volume (`scripts/hot-deploy.sh`: `flyctl ssh sftp put`, then `node /app/web/hotdeploy.js <sha>`
over ssh). main.js starts a fresh web process on them, opens /, /robots.txt, a search, /calendar, /lists, /updates on a
private port, and only then moves the site to it; the old process finishes, the jobs restart. Rules:
- An image deploy (with the pause) still happens when web/package*.json, web/main.js, web/release.js, web/hotdeploy.js,
  web/Dockerfile or web/fly.toml changed, or ssh fails (result `full`). Pages that don't open: `failed`, the old code
  stays, the run fails: fix it like any broken push.
- A machine restart starts on the release (`releases/current.json`, tied to its image); a release that dies at start
  is dropped (`dropped.json`) and the image's code runs. `/agent/health` → `commit`, `imageCommit`, `release`.
- Rollback = the same switch to the commit before (web.yml's check, rollout-watch's `hot:<sha>`); by hand:
  `flyctl ssh console -a chytai-web -C "node /app/web/hotdeploy.js <sha>"` (a release on the volume or the image's).
- Schema changes must stay additive: old and new code share the database for a few seconds.
- «HOT: failed the new code did not answer in 3 minutes» with code that starts locally: the machine spent its CPU burst
  (Prometheus `fly_instance_cpu` mode `steal` far above `user`; 2026-11-26 a 1,500-book queue). Wait until steal falls,
  then push again (the thread's token can't rerun a workflow).
- Locally: `GIT_SHA=<any> node web/main.js`, put a `git archive` tgz in `data/web/releases/incoming/<sha>.tgz`, run
  `node web/hotdeploy.js <sha>`. Off: repo variable `HOT_DEPLOY=off`.

An image deploy takes the one-machine site down while Fly swaps the image (~12 s, then ~10 s to read the catalog);
the image is built with GitHub's layer cache so Fly pulls only the changed code layer. «Сайт лежить»
right after a push: first the deploy job's log («Waiting for machine … to reach a good state») and the machine's
events (GraphQL `machines{nodes{events{kind timestamp}}}`); on 2026-11-16 Fly took 2 min 40 s there, no code at fault.

## Morning error review (scheduled task «Розбір помилок Chytai», ~07:00 Kyiv daily)

A fresh session each morning (Max, 2026-11-11: «розбирати їх», not Telegram per error). Its note completes the day's
technical report (below), so post it only after your fixes are pushed:

1. `curl -s https://chytai.org.ua/agent/triage -H "$H"` → `at` of the last review; the errors since then:
   `/agent/health?since=<at>` and `/agent/sql` on `errors` (stack, url, how often, first seen).
   `at` null: look at the last 24 h. Check `git log` first: an error from before yesterday's deploy may be fixed
   already (compare its last time with the Actions run's end); then it is only a line in the note. In SQL, strings take
   single quotes (send the query from a file: `-d @q.json`). Backups showing `today: false` early in the morning are
   normal: GitHub starts the 00:17 schedule 5–7 hours late.
   Max's bug reports from the Telegram bot (`bugs` in that answer = open ones): `curl -s https://chytai.org.ua/agent/bugs
   -H "$H"` (text, voice transcripts, forwards; screenshots at each part's `file`, fetch them with the same header and
   look; a screen recording: `ffmpeg -i v.mp4 -vf fps=2 f%02d.jpg`, then look at the frames). Fix each like an error; then `POST /agent/bugs/<id> {"status":"done","note":"…"}` (`id`, not the week's `num`; the note to
   the report names `num`) (`skip` = not a bug, `later`
   = left for Max); done / skip answer Max in Telegram under his message, so the note is one plain Ukrainian clause.
   A bug or a clear fix: fix it now. An idea that needs talking over, or one with several ways to build it (Max
   2026-11-20): build nothing; `later`, and ask the coordinator for its own thread, where the proposals (variants,
   screenshots) wait for Max's answer.
   A reader bug on Android that a desktop Chromium won't show: measure without forcing styles (a `getComputedStyle`
   each frame hides a transition bug); count `transitionrun` events instead.
2. Each kind: noise (an extension, a network drop, a bot) → widen the filter (`CLIENT_NOISE` in server/index.js) only
   if it repeats; real → reproduce on the test DB / a local reader, fix, prove, push to main like any small fix (not
   during the Friday digest). Big, risky or a product question → leave it for Max, one plain line why.
3. One short Ukrainian line for the technical report, even when there was nothing, at most 200 characters (a longer
   one is refused with 400: write it again shorter). Counts and outcomes only, how you fixed it goes into the commit;
   only what Max must do gets a few words:
   `curl -s https://chytai.org.ua/agent/triage -H "$H" -H 'content-type: application/json' -d '{"text":"нових 3: виправлено 2, вам 1: …; з бота: №4 виправлено, №6 вам: …"}'`.
   The report prints it as «Розбір помилок: …» (only a note of this Kyiv day; none = «сьогодні не запускався»).
4. Then watch your deploy as usual (`rollout-watch`), and keep this section current.

## Backups (`backup.yml`, `web/backups.js`)

- Nightly, set for 00:17 Kyiv, but GitHub starts this repo's schedules hours late or never (2026-12-01 and 12-02: no run
  by 10:00). So every try (crons 00:17, 02:47, 05:17 Kyiv and every finished «Deploy web» / «Deploy», `workflow_run`)
  takes only the copies with no good report today (`/agent/health` → `backups`); a try after a good copy is a short check. Both apps' `/data` without the big parts, encrypted with age, 90-day artifacts; the site's
  job also makes the `test-db` release. The site's own covers (`web/covers`, no `t/` cache) go apart on Sunday
  (`chytai-web-covers`, 35 days; `test-db` asset `chytai-web-covers.tar.gz.age`, fetched once by `fetch-test-db.sh`).
  A new big folder on a volume: leave it out of the nightly copy, or give it its own weekly copy. The covers' copy must hold
  pictures only: a generated non-picture folder under web/covers (og-fonts, 2026-11-29) goes into its `exclude`. Each job restores its copy on trial (`scripts/backup-restore-check.sh`: decrypt with the repo
  secret `CHYTAI_BACKUP_KEY`, compare, start the app on it) and reports to `POST /agent/backup`.
- A failure goes to Max's Telegram at once. See it in `/agent/health` → `backups`, on /admin «Performance», in the
  technical report.
- Runners get age from its GitHub release (`scripts/install-age.sh`; Ubuntu's mirror failed the deploy twice on
  2026-11-11). Without age the site's smoke test runs on an empty database.
- A change to the workflow or these scripts runs it once on push. The MCP token cannot start or rerun it (403):
  ask Max for «Run workflow» on Actions → Backup.

## The Telegram bot and its two reports (`web/telegram.js`, `web/dailyreport.js`)

- The bot (`web/telegram.js`) writes to Max's chat and to the accounts he allowed (Max 2026-11-16, his Android): a
  stranger's /start asks him with «Дозволити» / «Ні» (one a day), `telegram:extra` keeps them, /who in his chat lists
  them with «Забрати», /off in theirs stops it. `telegram.send(text)` goes to all; buttons only to Max, only he presses
  them. The reader gets the list from the site (`/api/site-admin/telegram` `chats`).
- Bug reports (Max 2026-11-18, `web/bugbox.js`): anything but a command that Max's chat or an allowed one writes to
  the bot (text, screenshot, file, voice, forward, a reply to an alert) is a report in table `bug_reports`; each
  message its own unless it comes within 30 s of the last (Max 2026-11-22, `JOIN_SEC`), or is the rest of an album,
  words within 3 min after a screenshot with none, or a reply to the bot's «Записав №N» (joins №N). The «№N» Max sees starts at
  №1 every Monday, Kyiv (Max 2026-11-30, bot №109; `week`, `num`); `/agent/bugs` gives both, POST takes the row's `id`. The bot answers «Записав №N»; a voice is transcribed by our Telegram
  account's Premium (`tgFeed.transcribe` in the jobs process: sent to its Saved Messages, `messages.transcribeAudio`
  plus its `updateTranscribedAudio` updates, the longest text wins: asking again alone cut the words mid-sentence; deleted) and the bot answers with what it heard (the Claude API takes no audio). /bugs lists the open ones. The
  morning review works them (above). Files in `DATA_DIR/web/bugs/<id>/`: gone 14 days after a report is closed, 60
  after it came; rows 180 days. Try locally: `TELEGRAM_BOT_TOKEN=test TELEGRAM_API=http://localhost:<fake> TELEGRAM_CHAT_ID=111`
  and POST updates to `telegram.hookPath()`.
- A site link in the reader signs that browser in on the site (Max 2026-12-10, variant А): web-bridge.js «Links to
  the site» sends a click on a `settings.site` link through the reader's `/site?to=<url>` (a browser: a redirect) or
  `GET /api/site-link?to=` then `location` (ChytaiApp, ChytaiMac 2.1+: the shell opens it in Safari / Chrome / the Mac's
  browser); `siteLink` asks the site's `POST /api/reader-once {id, key, next}` → `/from-reader/<ticket>` (onceTicket:
  a minute, once; a browser signed in as that reader just goes on; `next` only a path here). Guests, /login… paths, a
  slow site: the plain link. Mac 2.0 keeps plain links (its window would load /from-reader itself).
- Every sign-up from the reader (its e-mail form, or Google from its landing: `newReader` with `next` `/reader-login…`)
  is one Telegram line «Новий читач у Читалці: …» with /@username and where they came from (Max 2026-12-07, bot).
- 08:00 Kyiv: readers only (sign-ups, visits, shelves, the reader's minutes and explanations). Nothing technical in it
  (Max, 2026-11-12).
- Technical, once a day, when both nightly backups (site, reader) have reported today and the morning review posted
  today's note; at 10:00 Kyiv at the latest (`DEADLINE_HOUR`), and then a missing copy is a failed one («не вдався», Max 2026-11-12):
  headed «Технічний звіт за …» (Max 2026-11-17): backups, yesterday's errors and failed jobs, the site's downtime from the
  deploy log (`deploys.line`: probes' pauses + restarts no probe saw), the review's note, pages the phones unloaded, search health (arrivals
  from Google and Search Console impressions against the 14-day median, «різко менше/більше» at half or double), disk and memory of both
  machines (moved here from /admin, Max 2026-11-12; the reader's comes with its `/api/site-admin/day`). Meta
  `techreport:lastRun`.
  It fits one phone screen (Max 2026-11-20, «вже не вміщається в один скріншот»): a line only when something is off.
  Always: header, backups, errors (the new kinds by name only when the review didn't come), «Розбір помилок», «AI за
  добу» (total and the biggest feature; three over $25). Only when off: downtime (30 s+, a restart without a deploy or
  Fly's undelivered requests), pages unloaded on screen (3+), disk and memory (near a limit), Google («різко»), the
  prompt cache (a feature broke), Telegram channels (counts). A new line follows the same rule. Try either on the test DB: `require("./web/dailyreport").buildTech({ db, day, ownerId, site,
  reader })` with a fake `reader`.

## Feature flags (`web/flags.js`)

By default a change ships to everyone, with no flag (Max, 2026-11-11: a small project, flags are friction for him).
A flag only when Max asks for one, or when the change could break what readers use now. Then it goes live set to
`owner` (Max only) or `test` (Max and the test accounts), and Max switches it to everyone on `/admin/jobs` (block
«Прапорці»), with no deploy.

- Add the flag to `KNOWN` in `web/flags.js` with a few Ukrainian words, and check it with `flags.on("name", req.user)`.
- A thread may set `off` / `owner` / `test`:
  `curl -s https://chytai.org.ua/agent/flags -H "$H" -H 'content-type: application/json' -d '{"name":"x","who":"owner"}'`.
  `all` is only Max's.
- The reader has the same flags: its server asks the site (`POST /api/reader-flags`, a minute's cache per account) and
  puts the names that are on into `settings.flags`; the page checks `settings.flags?.includes("name")`.
- When a flag is on for everyone, soon take it out of the code and out of `KNOWN`: its stored row goes at
  the next start. Only a flag in `KNOWN` can be set.

## Editorial lists («Добірка Chytai»)

- Add an entry to `web/seed/editorial.json` (`key`, `title`, `note`, `books` as `{id, why}`; `"draft": true`). The web
  process makes it once under Max's account (`/@maxua/list/<slug>`); a draft only Max sees, he presses «Опублікувати».
  A book may carry `section` / `sectionNote`: a heading over it and the books after it. To rework a made list, add a new
  key with `"replaces": "<old title>"` (same title keeps the URL; the old list is removed). To add books to a list that
  is already out (saves and comments stay), a new key with `"append": "<title>"` and only the new `books`. A draft goes out when Max says so in the thread: a new key with `"publish": "<title>"`.
- Find work ids on the test DB with `store.search()` / `store.resolve()`; a book the catalog lacks goes in as
  `{title, author, page}` (a store page) and is added from it. Prefer Ukrainian editions, no Russian authors.
- Check it locally signed in as `owner@test.invalid`, screenshot, show Max.

## Readers' uploads become catalog books (`web/readerbooks.js`)

- Before that, `PUT /api/books` refuses Russian and other languages (`server/language.js`). The language is judged over a piece of
  every file (a PDF: 24 pages spread over it), weighed by letters (`languageOfParts`): a quarter Russian = refused; else a
  third or more Ukrainian or English lets it in, so a bilingual edition whose start is the original passes (Фоліо's
  «Пампушка / Boule de Suif», French then Ukrainian, Max 2026-12-18). No content check (Max
  2026-12-15, after de Sade was refused: «Хай пропускає. Головне щоб не російською»).

- A file just uploaded to the reader (tellSite → `/api/reader-library`, with `lang`, `fromName`, `added`) that the
  catalog lacks becomes a book (`source: "reader"`) when its metadata is clean, it is uk/en, not Russian, and Google
  Books or Open Library confirm title + author. Caps 20/reader, 200/day.
- An upload whose metadata has no author or a title that is only the file's name gets both from its first pages
  (`titleFromPages` in server/index.js, one Haiku call, kept in `bookMeta` like a reader's correction, `fromPages`).
  So does a shop's messy metadata (Max 2026-12-15, Komubook: «Власна кімната | Вірджинія Вулф» by «Komubook | MF»):
  a «|» or a shop's name as the author (`messyMeta`, `SHOP_AUTHOR`) replaces both, the metadata goes to Haiku as a hint;
  books already in a library are asked once when it is listed (`tidyListed`, `meta.pagesTried`). No thinking in that call.
- Every book a reader adds to the reader (uploaded <48 h ago, not a gift, not Max's own) sends Max one letter +
  Telegram per sync: «Книжка в Читалці: …», the reader's /@username, title — author and the book's page here (from
  the catalog, «нова на Chytai», or «у каталозі немає»). `tellUploads` in web/server.js, after readerBooks' lookup.
- Dry run over all files in readers' lists: `curl -s https://chytai.org.ua/agent/reader-books -H "$H"` (starts it;
  ask again for the answer, `?again=1` to rerun). The real backfill is `POST /admin/reader-books` (owner) or
  `POST /agent/reader-books` with `{"run":true}` (thread), only with Max's OK in the thread. Done once on 2026-11-11.

## «Що почитати далі?» (`web/ask.js`, /ask)

- A field on /ask (guests too), Claude names 15 books, `Ask.match()` keeps the catalog's (store.findWork,
  then search by title start + same author), Ukrainian edition, series start, one per author/series.
  Claude also says `fit`: how many of its books truly fit (3–10). `Ask.get()` names the top `fit`: the catalog's as cards
  (at least 3 from further down when we have them), the rest as grey text in the plain list («Інших книжок … поки немає»).
  Each answer at /ask/<id>, open to anyone; same text again = kept answer. Unopened 180 days → deleted.
  Max (owner only) deletes one with «Видалити» on its page (`POST /ask/<id>/delete`, `Ask.remove`).
  A restart (deploy) cuts answers off mid-call: at start `asker.resume()` reruns the last 10 minutes' `wait` / `fail`.
  The answer page shows a plain «Автор, «Назва»» list (copyable); /ask lists `asker.recent()` by `topic` (Claude names it in
  the same call; older rows get one from Opus at start, `asker.topics()`).
- Books an answer names that the catalog lacks become books (`Ask.fill`, after each answer, source `ask`, 50 a day,
  meta `askbooks:count`): a Ukrainian edition by book.ua's GraphQL search (`catalogs.bookuaSearch`), then by Google
  Books / Open Library (readerbooks `confirm`); else the original, only when it is English (Claude's `lang`; Calvino's
  Italian came in as English, 2026-11-13); found ones move from the grey lines to the cards, Max hears
  of them. No Ukrainian edition found → the grey line shows the original title (`ukFound: false`). Over kept answers:
  `GET /agent/ask-books` (dry, ask again for the result), `POST {"run":true}` only with Max's OK in the thread.
- Try the prompt on production's catalog without keeping anything (30 a day):
  `curl -s https://chytai.org.ua/agent/ask -H "$H" -H 'content-type: application/json' -d '{"text":"…","model":"claude-sonnet-5-5"}'`.
- Locally without a key: preload a fake `@anthropic-ai/sdk` (`node -r mock.js web/server.js`, ANTHROPIC_API_KEY=dummy).
- The homepage (2026-11-15, Max: «давай повернемо як було», then variant A on a design canvas): the search is plain again
  (h1 «Я шукаю»). The «Запитай Chytai» block under the chips is gone (2026-11-26, Max: «не такий прям популярний»). A
  guest's unfiltered homepage starts with the footer's band «Проєкт для тих, хто любить книжки» (Max's variant D,
  canvas BhbekynuRLFeUwnDyXsEjD, no ✕; taps `intro`). One text, `ABOUT` in pages.js, for that band, the footer band on
  other pages (`joinBand`, taps `join`) and /welcome's steps (`aboutSteps`): change it there. The band is the title,
  Max's one sentence (`ABOUT.band`) and «Доєднатися», no links (Max 2026-11-30: «Хай реєструються, потім все
  побачать»). The band's pages are `JOIN_PATHS`; a form opts out with `layout({ join: false })`. The welcome letter
  (web/welcome-mail.md) is Max's own text: change only what he asks.
  Fewer cover rows (Max, variant A of a second canvas, by the block taps): the unfiltered page has picks, Для вас,
  Добірки, Дочитують, Обговорюють, then Читалка (with «Безкоштовна класика →» to /publishers/chytai-free); «Українські
  автори», «Хочуть прочитати», «Безкоштовно» only under a chip. Taps per block: `taps` table, `page = '/'`.
  «Читають зараз» (Max 2026-12-03, bot №13, variant А): right after «Події», a cover row of readers' «Читаю зараз»
  (`homeNow` in server.js, 2 min cache; newest first, one per book, the reader's name under it, not the books above;
  only books marked in the last 7 days (Max 2026-12-14), books readers wrote into «Щоденник» that week too (`diaryRecent` in
  server.js: meta `diary:recent`, 14 days, the book only; the reader's diary PUT / DELETE posts to `/api/reader-diary`
  (`tellDiary`), the site's /diary notes its own in `diaryCall`); under 3 = no block; taps `reading`).
  «Обговорюють зараз» is one line a topic (`clubRow(t, { tight: true })`), only topics active in the last 14 days
  (`club.lively`); none = no block. «Події» right after Для вас: three lines (Max 2026-11-23) of the next 14
  days (`homeEvents` in server.js: own shelf's authors, then author/festival/lecture before clubs; never one
  that runs 5 days or more, bot №99; `calHome` reuses `calLine`). The test DB may have no upcoming events: copy some rows of `cal_events` from `/agent/sql` locally.
- Search with no book that has every word (`searchAll` `near`, 2026-11-15): «Може, ви шукали:» authors, publishers and books with most of the
  words, a one-letter typo counting («після вільного шляху» → «Пісня відкритого шляху»); under them the outside lookup still
  comes (`/api/search/outside?after=1`: «Немає на Chytai, можна додати», or the link / by-hand form), since that is how a
  missing book gets added (Max 2026-11-22, «my struggle»). It offers only Ukrainian or English books (Google's edition
  language, Open Library's work languages; Max 2026-11-23, bot №43: a German «Call the Midwife» became a book).
- The homepage box that took a request in one's own words (flag `smart-search`, `web/intent.js`, examples fading in
  the field; off since 2026-11-15) was taken out of the code on 2026-12-13: the box is a plain search.
- While Claude answers (20–30 s), the waiting page shows one line that changes every 4.5 s (`ASK_STEPS` in pages.js, like
  the book page's overview), then the whole answer (Max 2026-11-13: not the books one by one).

## Щоденник читання на сайті, /diary (`web/public/diary.js`, `diaryPage` in pages.js)

- Max 2026-12-14, variant А of canvas 7A1WpkN9Xq6RrFmNf7WojW: the reader's «Щоденник» as a section of the site, no
  sign-up needed. One diary for the site and the reader: it lives in the reader (items kind `diary`); the site asks
  `POST ${READER_URL}/api/site-admin/diary {id, put, del}` with the owner's reader key (`readerAdmin`), for any reader id,
  also one that never opened the reader. That route sits before the reader's sign-in wall (`/api/*` → 401 after it).
- The site: `GET /api/diary`, `POST /api/diary {put | merge | del}` (signed in, else 401), `GET /api/diary/find?q=`
  (catalog, 10 min cache). Entries without a cover get one from the catalog by title + author (`diaryFill`, an hour).
- A guest's entries stay in localStorage `chytai-diary` {acct, entries, ops}; the first signed-in visit sends them
  (`merge`, event `diary` `merge:N`, notice «Записи з цього браузера додано.»); another account's copy is dropped.
  Changes wait in `ops` while offline and go on the next visit or when the tab comes back.
- Page: phone one column («Записати читання» card, then the week and days); computer `.dy-cols`, the card right and
  sticky. Week bars Mon–Sun, ‹ › to earlier weeks, one scale (the longest day), days 14 then «Раніше». Reader's auto
  entries show «у Читалці». Nav item «Щоденник», «щоденник» on one's own shelf, og picture `public/diary-og.jpg` (its words = the lead «Читай
  більше зі щоденником.», Max 2026-12-14), the guests' band (`JOIN_PATHS`; ABOUT.band names «щоденник читання»).
  «Що читають інші» (Max 2026-12-14) under both columns: `homeNow(30)` (the homepage's «Читають зараз» over 30 days,
  since 7 gave under 3 books), minus the viewer's own, 6 covers, under 3 = no block.
  Taps blocks `diary`, `diary-days`, `diary-others` (`dy-*` targets in admin.js).
- On a reader's page /@nick (Max 2026-12-14/15, `pages.profileDiary`): the week's time, bars Mon–Sun and the week's
  books with their time (the week before when this one is empty). The owner always sees it, with «Бачите лише ви ·
  показувати всім»; others only once the owner chose that (`POST /api/diary/shown {on}`, meta `diary:shown`, events
  `diary` `shown|hidden`): the diary was private. Drawn after the page: `GET /@nick/diary-part` (HTML, "" = none;
  others a 2 min copy), app.js fills `[data-pdiary]` (phone above the shelf, computer in the sidebar). Taps `profile-diary`.

## Новорічний розіграш, /readcember (`web/giveaway.js`, `giveawayPage` in pages.js)

- Max 2026-12-14/16: 5 Yakaboo e-certificates of 1000 ₴ for readers who, in December (Kyiv), give a first rating to 5+
  books (table `rated`, a book whose FIRST `rated` row falls in the month and is still rated; imports count) and have 1+
  diary entry that month (auto entries too). Opt-in: the ticked «Погоджуюсь з правилами» box + «Беру участь»
  (`POST /readcember/join` checks `agree`); a guest's card is the /login form with `next=/do/readcember-join` (back here
  joined, no /welcome), Google the same `next` (a script asks for the box first). Table `giveaway` (key, reader, at);
  dates, counts and path in `GIVEAWAY`; rules `web/giveaway.md` (one file, Max's to change). Diary counts: the reader's
  `POST /api/site-admin/diary-count {ids, from, to}` (before its sign-in wall). Out: the owner, no mail, a throwaway or
  shared mailbox (`outs`, draw.js helpers). Progress per reader: a block on /admin/readers. og card `giveaway` (letter r).
  Events `giveaway` `join` / `leave`. The draw (1 Jan, list hash + drand) is not built yet. The old weekly /dfadsafas
  (draw.js) never ran.

## Квізи (`web/quiz.js`, /quiz)

- Max 2026-12-08 (variant А of canvas NfALgj7KcLBd6zMXyDc9bj): a few questions about a topic, a book or a list; the end is
  books from the catalog, never a score. Nonfiction first (`forBook`: genres in `QUIZ_TAGS`, none in `FICTION_TAGS`).
  For everyone (the pages, the book page's «Квіз:» line and a list's button). Quizzes are made only on /quiz (Max 2026-12-08: no «Квіз: створити» on book pages or lists; those show only a kept quiz: the book's own, else a topic or list quiz whose books hold it or its translation, `quizzer.withBook`, Max 2026-12-08). The homepage shows one quiz after «Події», at random from the last 5 someone answered (`quizzer.played`, a minute's cache; block `quiz`).
- A quiz is made once and kept (`quizzes`, one per book / list / topic key): Opus names as many books as the topic
  has worth reading, 3 to 50, well-known and less-known (Max 2026-12-08: «по деяких темах … три, по інших і 30 мало»;
  «книжок значно більше ніж питань»), `Ask.match()` keeps the catalog's (pieces of 10: match caps at 10), the rest
  become catalog books when book.ua, Google Books or Open Library know them (`Ask.addMissed` → `Ask.lookup`, the same
  path as /ask's fill: a Ukrainian edition, else an English original; source `quiz`, 100 a day, meta `quizbooks:count`;
  Max hears of them, «Книжки з квізу»; Max: «треба брати релевантні а не каталог … і потім додавати»), in Opus's order,
  the book or the list's books first, under 3 = `none`; books one can read in Ukrainian (a translation or a Ukrainian author) come first among equally good ones, in the pool and in the questions (MAKE's list marks them «українською»; Max 2026-12-08: «якщо є достойні варіанти»); Opus writes
  16 questions, each fact question from its own pool book, about the world the book shows, never what its author argues (Max 2026-12-08: «за Корнаї… якщо не читав то немає шансів») (no book gives two, «та сама книжка» is dropped, except a
  book's own quiz; fewer known books = fewer questions, under 5 = `fail`) (`book` required: what that book tells, shows or argues; one
  without a book is dropped as «без книжки»; Max 2026-12-08, variant А of canvas page «Питання v2»: a question that
  leads to no book is useless; questions don't depend on the number of books): 5 a level (`level` 1 easy, 2 for one who read a little, 3 for one who knows it well); no question about the reader's
  interests (Max 2026-12-08: «воно збиває ритм»; older quizzes' one, `right` -1, is never shown); Sonnet with web search checks them and that the named book holds
  it, a doubtful one is
  dropped (`dropped`), no check = `fail`. ~$0.3–0.5 a quiz. A restart reruns the last 15 minutes' `wait` (`resume`).
- The page follows the reader's level (Max 2026-12-08, variant А): it starts at 2, a right answer takes the next
  question a level up, a wrong one or «Не знаю» a level down. 8 shown
  (`QUIZ_SHOWN`), then «Ще питання» adds 5 while unasked ones are left (Max: «keep going»). Quizzes made before levels
  go in order. The start page has no covers (Max 2026-12-08: only its og card does). Over each question its book
  («Питання з книжки», `quiz-src`), after the answer «Про це в книжці» with «Хочу прочитати» (a signed-in reader's
  shelf gets it at once by `/api/entry`; the answer carries `want` and the run puts those books first, counted in
  `wants`); a book already on the shelf shows its status instead. A book's own quiz shows neither (one book) and keeps
  «Цікаво, хочу ще» (`more`).
- A run (`quiz_runs`): the page posts the answers (`i` = the question's index, `sig` right / wrong / dunno / skip /
  pick, `more`) to `POST /api/quiz/<id>/run`; Sonnet picks 3–5 books BY NUMBER from the quiz's pool minus the reader's
  read / reading / left ones (deeper books after right answers at level 3, starters after misses); the result is
  `/quiz/<id>/r/<run>`: books first (Max 2026-12-08: «зараз навпаки, як екзамен»): «Ще почитати», then «Ще на цю тему»
  (the rest of the pool minus what this reader read, reads or left, the homepage's cover grid), then «Відповіді» with
  «N з M правильно» beside it, no fold (every question the reader got: the right answer, a wrong one struck,
  «Не знаю» / «Не цікаво»; `quizScore`). A book's og card shows only that book's
  cover, never the pool (Max 2026-12-08); «1930-х» doesn't break at its hyphen (`keepDash`). Sonnet's two-sentence `text` is kept but not shown (Max: «звучить як слоп»). Its «Хочу прочитати» carries `quiz=<run>`
  to `/api/entry`, which marks the run's `wants` (the brief's metric: runs that led to a wanted book). Guests' clicks
  go through /login and lose it.
- Limits: readers 2 new quizzes a day, 6 for all (owner none; guests make none); runs 30 a reader or address, 200 for
  all. Runs and readers' quizzes unopened 180 days go (`cleanup`). A reader's new quiz mails + Telegrams Max.
- Chytai's own quizzes: only the few Max names (2026-12-08: Розстріляне відродження, Міфи Древньої Греції, Тоталітаризм
  в СРСР, Друга світова, «Колгосп тварин» Орвелла; «далі хай читачі»). An owner's book quiz may be a novel; readers'
  stay nonfiction. A book's quiz asks about what is inside the book (people, events, ideas, scenes), never the author's
  life or how it was published or banned (Max 2026-12-08: «якщо квіз про книжку то він має бути про книжку»; `subject`). A book that has a quiz shows its «Квіз:» line whatever its genre. Make one on production: `curl -s https://chytai.org.ua/agent/quiz -H "$H" -H 'content-type: application/json'
  -d '{"text":"…"}'` (or `{"kind":"book","ref":"<id>"}`), then `GET /agent/quiz` (all: status, cost, error) and
  `GET /agent/quiz?id=<id>` (questions, dropped ones with why, pool); a real run without a reader: `POST {"run":"<id>",
  "answers":[{"pick":1,"sig":"right","more":true}, …]}` → its books and text. `POST {"remove":"<id>"}` deletes a quiz and its runs, `{"id":"<id>","title":"…"}`
  renames one (both only with Max's OK in the thread). Titles are the topic's plain name, not a question (Max
  2026-12-08: «брр ну шо це назва»). Max deletes one under the quiz («Для вас»).
- Locally without a key: a fake SDK that answers by the system prompt's first words (`node -r mock.js`); run the site
  with `web/main.js` (with `NODE_OPTIONS=-r mock.js`) so «Хочу прочитати» has the jobs process.

## «Мої фаворити» (`web/lists.js`, `syncFav`)

- A reader with 3+ books rated 5 sees «Зібрати «Мої фаворити»?» in «Мої списки» on their own shelf. «Зібрати» makes
  a draft list of them (from 5; «Назва й опис» → «Додавати самі»: 5 / 4,5 і вище / не додавати, `lists.fav_min`), one per series, no Russian, no kids' shelf; `store.entryHooks` keeps it in step after every
  shelf change. Hand-removed books stay out (`list_skips`); a book with a line or section stays when its rating falls.
  Look: Max's B+E from a design canvas (cover fan on the offer; on the list «усі книжки тут на 5 ★» instead of readers'
  stars, and the author's shelf note under a book without its own line). Readers' publishing it mails Max like any list. Try: `lists.favBooks(id)`, `lists.syncFav(id)` on the test DB.

## Threads posts asking for a book (`web/threadsfind.js`, /admin/threads)

- Max looks at fresh Ukrainian Threads posts that ask for a book and answers some himself (Max, 2026-11-12: no
  auto-replies, nothing posted from here, no AI). The jobs process searches `QUERIES` every 4 h, keeps what
  `wanted()` passes (Ukrainian letters, a book word, a request), 30 days. «Спитати в /ask» opens `/ask?text=…`.
- Source = Fly secret `THREADS_TOKEN` (Meta's keyword search; other people's posts only after App Review). None =
  the job only prunes, the page says so. SocialFetch was taken out of the code on 2026-11-15 (out of credits; Max
  searches from his own account): don't bring it back.
- `meta threads:last` has `per` (posts each query returned: drop a phrase that brings nothing). Try the filter: `node -e 'console.log(require("./web/threadsfind").wanted("Порадьте книжку?"))'`.

## «Книжкові події», /calendar (`web/calendar.js`)

- Max's design A + D from a design canvas (2026-11-15): «Мої автори» (authors on one's shelf), «Події» on the
  author's page, one «Подія:» line on the book's page. No block on one's own shelf (Max). An event links to the
  organizer's page; we sell no tickets, and the pages don't say so (Max 2026-11-15). Every row has one shape (Max 2026-11-15, the list zigzagged): a cover or a day
  tile (`calLeft`), a green «Чт 19, 18:30» (`calWhen`), the title, kind · where; no day or time columns.
- At ~120 events (clubs 4 in 5) the list by days was a dump (Max): design B «За типом» from a second canvas
  (UwNH4YbYAYe9trVsSrwRGi). Kind chips with counts (`?kind=`, also in /calendar.ics), the city as one menu, a search.
  No kind, words or «Мої автори» = an overview (`calOverview` in pages.js): author meetings as cards, festivals with
  their days, clubs as a shelf of the books they discuss (one cover a book; it opens `?kind=club&q=<book>`), lectures,
  children's and unsorted as five lines each. Otherwise (and `?all=1`) the list (`calList`): one line an event (day,
  time, title, kind · where, a small cover), the rest behind «докладніше»; today and two weeks open, later months
  folded when the list is long.
- Every event has its own page (Max 2026-11-15, design canvas EzYcx7zJcqfYf5Bi6XgDrX): `/calendar/<short slug>-<key>`
  (`calendar.eventPath`: the name in quotes or the title without words every event has, ≤4 words / 32 letters; key = 8 hex
  of the id's sha1, the key alone finds it, so a corrected title or an older long address redirects; `calendar.byKey`), `.ics` after
  it = that event alone. `eventPage` in pages.js, the route in server.js (books with «Хочу прочитати», a tour's stops,
  4 more events: same book/author, then same kind and city). Every title, row cover, the clubs shelf (one meeting),
  the book page's «Подія:», the author's «Події» and `/calendar/go/<id>` (letters) lead there. The organizer's button
  is named by its link (`calendar.linkKind`: form / social / site / ye). Never a link to a Telegram post, on a page or
  in the .ics (Max 2026-11-15: it tells we read channels): `calendar.sourceUrl` gives Max's own link first
  (`cal_events.link`, set on /admin/events, tab «Події»: «Нові за 3 дні» (`calendar.recent`, all sources, hidden too, by Kyiv day), events without a page, «лише афіша «Є»», sources;
  `calendar.setLink` gives it to every event of the same post; no collector writes it), then an event at «Є» its city's
  afisha (`YE_CITY`, book-ye.com.ua/calendar/<city>/), the rest «Канал у Telegram»: the channel, never the post
  (`tgChannel`; Max: «хай шукають»). Є's site is behind Cloudflare's human
  check (our server, the container and Max's Chrome alike), and web search doesn't know a new event's page yet.
- Max's feedback (2026-11-15): an event by an author on one's shelf names that reader's own books by them
  (`shelfBooksFor`); one event in several cities or days (same title without its city, same link or post) is one row
  with a line per stop (`calendar.tours`), but under a city chip each stop is its own row; `?q=` searches title, words,
  place, authors' names and books; «Звідки події» only on the whole list.
- «Підписатися» by e-mail (Max 2026-11-15, like a publisher's): the button keeps the page's choice (kind, city,
  «Мої автори», words; `calendar.subKey`) in table `cal_subs` (10 a reader; `POST /calendar/subscribe`; a guest signs in
  and lands back already subscribed by `GET /do/calendar-subscribe?<choice>`, no /welcome) and switches the Friday letter on. No letter of its own (no extra mail): the digest's «Книжкові події»
  section (`calForLetter` in server.js) has what the subscriptions pick (`calPick`, the same filter as the page and
  the .ics) starting within 9 days, plus later ones added since the last letter, 3 rows (Max: «не більше трьох»), a tour one row. Links go
  through `/calendar/go/<id>` (letters link only to our domain); «Відписатися від подій» =
  `/calendar/unsubscribe/<reader>/<digest token>`; /settings/mail lists them. Try: `/digest/preview` as the owner.
- «Стежити за подіями автора» (Max 2026-11-16, design B of canvas T9FRf5g4DdjqqhvjUsnKM1; authors only, never a book:
  «стежити за книжкою це тупо»): a /calendar search with no events shows `calWatch` (pages.js): the authors the site
  search finds, or the author of the book it finds (`watchCandidates` in server.js on `searchAll`, so a typo works
  through `near`/`nearAuthors`), photo, a few covers, the button (`watchBtn`), then the next author meetings; no kind
  chips and no «Підписатися» there. Table `cal_watch` (reader, kind `author`, ref = slug; 30 a reader), `POST /calendar/watch`, a guest by `GET /do/calendar-watch?kind&ref&back`. The letter
  «Подія: …» (`calendarWatchMail`, hourly job `calendar-watch`, 10–21 Kyiv, all new events in one letter, `mailLog.room`,
  kind `calwatch`; `cal_watch_sent` marks; «Не стежити» = `/calendar/unwatch/<reader>/<digest token>`, all off). The
  author page's «Події» block: upcoming, past as one line (`calendar.pastForAuthor`), «Стежити за подіями»; no events
  ever = no block.
- «Хочу піти» on an event's page (Max 2026-11-16, in place of «Додати в календар»): `POST /calendar/<id>/going`
  (table `cal_going`, a guest signs in and lands back marked by `GET /do/calendar-going?id=`); once pressed the page
  shows «✓ Іду», the calendar links and «Нагадаємо листом за день»; others' count under it. A letter the day before
  (`calendarReminders` in server.js, hourly job `calendar-remind`, from 10:00 Kyiv, one letter a reader, `reminded`
  marks it; «Не нагадувати» = `/calendar/remind-off/<reader>/<digest token>`, meta `calremind:off:<id>`, back on with
  a button on the event page). /admin/events «Хочуть піти» lists the counts.
- In a phone's calendar (a line at the page's foot): `/calendar.ics` is the list as an iCalendar feed with the same
  `?kind=` / `?city=` / `?q=`; «Мої автори» by `?mine=<reader>.<key>` (`calKey`, HMAC with the reader secret; a
  calendar app has no cookie). Links: webcal:// (Apple), Google Calendar's `?cid=`, and the plain address.
- Only the next half a year (Max 2026-11-21): `upcoming()` stops at `AHEAD_DAYS` (183); an event's own page still opens. Today's event with an hour leaves `upcoming()` two hours after it starts (Max 2026-11-22, №42).
- Only Ukraine and online (Max 2026-11-15): the collectors' Haiku answers `abroad` and those are dropped;
  `calendar.abroad(city)` (list `ABROAD`) hides a foreign city at upsert and at start, and /calendar/add refuses it.
- Book presentations (Max 2026-11-20, «спам презентацій»: 80 of ~300, libraries' local books and one author's
  30-city tour): `calendar.presentation(e)` (title says «презентація», not a festival) keeps them out of /calendar's
  overview and list, the homepage, subscriptions, the .ics and an event page's «Ще події»; they stay in a search, under
  «Мої автори», by one's own authors, on author and book pages, in author-watch letters, and in their own list
  `/calendar?pres=1` (a line under the list). Still collected (the author pages need them).
  The ones worth it for readers anywhere come back (Max 2026-11-22, variant C, «зустріч з Артуром Дронем»):
  `cal_events.wide` (NULL = not rated = hidden, 1 = shown, 0 = not), Haiku rates upcoming unrated ones 25 to a call
  each tg run (`tgFeed.rateWide`, prompt `WIDE`: known authors and publishers, translations, big bookshops and venues
  yes; a library's local author, amateur poetry, one district's history, religious, self-help, romance no). Max's
  choices from 2026-11-22–24 (`wide_by = 'max'`, Haiku never overwrites them) stay as the prompt's examples (meta
  `calendar:wide-max`); his «Презентації» block on /admin/events and its button were taken out on 2026-11-24 (Max).
  `calendar.isPresentation(e)` = any presentation, `presentation(e)` = one still hidden. A presentation tour is one
  row by its first book (`tours`), whoever posted its stops (Дронь: two channels, 30 stops).
- Places (Max 2026-11-23, variant A of canvas KSNVhHFPtyPEwJmvveTAde): `calendar.venue(e)` turns the free-text `place`
  into a key, name + the street's first 5 letters («сенс|хреща»: «Сенс на Хрещатику» = «книгарня «Сенс» (вулиця
  Хрещатик, 34)»); `venues(events)` → places with 2+ events by city and `keyOf` (an event with no street joins its
  name's one street, never for a chain: `CHAINS`). The row's place is a link (`placeOf` in server.js, a minute's cache)
  to `/calendar?city=…&place=<key>`: the chip «Назва, вулиця ✕» in place of the search, presentations shown, and
  `place` in subscriptions (`subKey`), `calPick` and the .ics. No place chips row (Max chose A: few places have 5+ events).
- Duplicates: `findSimilar` reads ’ ʼ ' as one apostrophe (cities are kept with ’) and takes `time`: same day, city and
  hour plus one word of the «» title in common = one event. The ones that came in before were hidden once on 2026-11-20
  (meta `calendar:dedupe` lists them).
- Table `cal_events` (id `{source}:{key}`, starts/ends `YYYY-MM-DD` Kyiv, time `HH:MM`, city as shown, «Онлайн»
  for online; books/authors JSON found by name, no AI: `linkText`, a name's two words side by side, «Олександрою … книгарні» ≠ Олександр Книга; never a Russian edition, `findBook`). Gone 30 days after it ends (`cleanup`); one with an author or book linked stays a year (`KEEP_LINKED_DAYS`, for the author page's past events).
- Sources: `web/seed/calendar.json` (kept in step at every start: festivals by a thread or Max; an entry with `fix`
  = a collected event's id corrects only the fields it names: place, sub, time, city, starts, ends; `"hide": true` hides
  one that is not about books, Max's bug report №31); readers via
  /calendar/add (signed in: shown at once, 5 a day, mails + Telegram Max; Max or the reader hides one with «сховати»;
  guests too (Max 2026-11-16): hidden with `review = 1` until Max presses «Показати» on /admin/events («Від гостей»,
  «Прибрати» deletes), `by = guest:<hash of the address>`, 3 a day, an optional e-mail in `contact` (only that block
  and Max's note show it), a field `site` only robots fill; «Заповнити з посилання» = `POST /api/calendar/peek`,
  public addresses only, 10 a day for a guest); collectors call `calendar.upsert({ source, key, …,
  hidden: true })` and `findSimilar()` against duplicates (the Telegram thread uses source `tg`).
- Книгарня «Є» (`yeRun`, source `ye`): reads book-ye.com.ua/calendar/ daily in the jobs process, only once meta
  `calendar:ye` is `on`. Dry run: `curl -s https://chytai.org.ua/agent/calendar-ye -H "$H"` (ask again for the
  answer, `?again=1` reruns); switch: `POST /agent/calendar-ye {"on":true}`, only with Max's OK in the thread.
  Off: Є answers 403 to Fly's server too (dry run 2026-11-15), and the container is refused as well. We don't dress up
  as a browser; Є's events come through its Telegram channel (`knyharnia_ye`, the `tg` collector) or by asking Є.
- Telegram channels (`web/tgfeed.js`, source `tg`; Max 2026-11-15 chose our own account over scraping): the jobs process
  reads the channels in `web/seed/tgchannels.json` every hour and keeps their posts 90 days (table `tg_posts`, for more
  than events later). Through our own Telegram account (Fly secrets `TG_API_ID`, `TG_API_HASH`, `TG_SESSION`; Max makes
  them on his computer with `npm ci --prefix web && node web/scripts/tg-login.js`, a QR code the phone scans; `--code` = by a code): it joins channels in the seed's order (Max's own first; the account has Premium) as fast as Telegram lets it: a job every 10 min (`tg-join`, `joinMore`) joins until FLOOD_WAIT, whose end goes into meta `tg:flood` (`/agent/tg` → `flood`), mutes each (Max uses that number himself, 2026-11-15), and reads what is new; channels joined by hand on the account (`last.own`) are read and muted too, add them to the seed to keep them. A
  channel's @name by its title: `curl -s "https://chytai.org.ua/agent/tg-find?q=<words>" -H "$H"` (the account's search). No
  session, or Telegram refuses it: the public pages `t.me/s/<channel>`. A bot can't do this (it sees a channel only
  when the channel's admin adds it). Status: `curl -s https://chytai.org.ua/agent/tg -H "$H"`; run now:
  `POST /agent/tg {"run":true}`. A new channel: a line in the seed file (`group: "club"` = read every 3 h from its page,
  `city` = the club's city for Haiku, `account: true` = no public page, waits for the account; a channel the account
  can't join is skipped for a week, meta `tg:nojoin`). Book clubs: 72 channels from the MEGOGO BOOKS club hub (Max
  2026-11-15, list in project files `chytai-calendar/megogo-clubs-telegram.tsv`).
- Channels only, never groups (Max 2026-11-15: «в групи не додавайся… тільки канали»): `joinSome` resolves a name first
  and doesn't join a group; a seed name the account is in as a group is left (`dropGroups`, each run), its posts
  deleted, and it goes into meta `tg:group` (`/agent/tg` → `groups`), out of the list; a join request to a group is
  withdrawn once (`tg:groups-checked`). Groups not in the seed (Max's own chats) are never touched.
- A channel left by hand is never joined again (Max 2026-11-15): meta `tg:joined` = every channel the account was in;
  one it no longer is in goes into `tg:left` with `hand: true` (not read any more; the tech report names it). Back:
  `POST /agent/tg {"keep":"<name>"}`.
- Pruning (Max 2026-11-15: don't spend tokens on spam; the posts also feed «Знайти цікаве для читачів»), `prune()` each
  tg run over 30 days: 10+ Haiku calls and no event → `tg:quiet` (posts still kept, Haiku not asked, a month); a seed
  channel, not a club, with no event, 20+ posts and under 15% book words (`BOOKISH`) → `tg:left` (the account leaves it, no more reads).
  Never: `"keep": true` in the seed (Max's own), hand-joined ones. Undo: `POST /agent/tg {"keep":"<name>"}`. The
  technical report names the day's ones («Telegram: …», `tgLine`).
- New channels (Max 2026-11-16: «чи ми робимо діскавері нових книжкових каналів?», then «Сам, до 10 на день»):
  `tgFeed.discover()` asks Telegram's «Similar Channels» (`channels.getChannelRecommendations`) for every channel the
  account is in and keeps those 2+ of ours point to (top 80), then reads each one's last posts: Ukrainian, 30%+ about
  books, a post in 30 days, a channel, not left or a group. Weekly (job `tg-discover`, daily: a search when the last is
  7+ days old, meta `tg:discover-run`); those that pass wait in meta `tg:found`, `promote()` gives 10 a Kyiv day
  `added` and they join `live()`: joined, muted, read and pruned like the seed's; a hand-left one is never rejoined.
  The tech report names the day's («нові канали зі «Схожих»»). Dry list: `curl -s https://chytai.org.ua/agent/tg-discover
  -H "$H"` (ask again; `?again=1`); search now: `POST /agent/tg-discover {"run":true}`.
- Leads (Max: «звертай увагу, звідки воно… щоб можна підписатись на нього напряму»): `/agent/tg` → `leads`: the sites
  event posts link to (forms, social networks and payments left out) and t.me channels they link to that we don't read.
  A site with many: read it directly (like `yeRun`) or add its channel.
- Events from those posts: an event word and a date not past, or a day without a date in a post of the last week
  («цієї суботи», «у четвер», «завтра»: `SOON_WORDS`, Max 2026-11-16), or an event word and a picture in a post of the
  last week (`maybeEvent`, ~1 post in 10). A post's pictures go to Haiku too (Max 2026-11-17: a poster had a tour's 22
  dates and the book): `tg_posts.photo`, `pictures()` reads at most 2 from the post's public embed page
  (`t.me/<channel>/<id>?embed=1`), nothing kept; a tour on a poster = one event a stop. The letter groups a tour's
  stops into one item (`calendar.tours`) → Haiku 5.5 answers the
  events as fields (300 calls a day at most, Max 2026-11-15), `findSimilar` drops the same event from another channel (same day and city, and an author, half the title's words or the same «» book in another case), `upsert` with
  the post's event link (`eventUrl`: its one sign-up form first, then Haiku's pick, then one post of another channel)
  or the post itself (a payment or call link, `NOT_A_PAGE`, gives the post), shown at once (Max hides a bad one with «сховати»). On since 2026-11-15
  (Max's OK after a trial: 25 calls, $0.005, 20 events); switch: meta `tg:events`, `POST /agent/tg-events {"on":false}`.
  Dry run over the last 30 days (≤200 calls, only with Max's OK): `GET /agent/tg-events` (ask again, `?again=1`).

- Cancelled or moved (Max 2026-11-15: «якщо напишуть що скасовується івент треба їх ловити»): a post with
  `CANCEL_WORDS` and an event word goes to Haiku even without a date; Haiku answers `cancelled` / `was` (the old day)
  per event, `findSimilar` on that day finds ours, `calendar.cancel` hides it (`cal_events.cancelled` = JSON
  {how, post, at}); a moved one comes back as a new event on the new day. /admin/events «Скасовані й перенесені»
  lists them with the post and «Повернути» (`uncancel`). Chytomo and Eventmate drop cancelled ones (`extract`).
- Kinds (Max 2026-11-15 chose 5 chips): `cal_events.kind` is one of `calendar.KINDS` (club, author, lecture, festival,
  kids; '' = not known). The collectors' Haiku answers it with each event; `tgFeed.classify()` (every tg run) sorts
  the rest 25 to a call, within the same daily cap; «other» isn't asked again (meta `tg:other`). «author» only when the
  book's author takes part (Max 2026-11-18: «якщо автора немає на зустрічі то це книжковий клуб»): a presentation or
  discussion without the author (a translated or late author's book) is «club»; a Ukrainian author's presentation stays
  «author» unless the text shows the author is absent (`KIND_HELP` and SYSTEM).
  The events already in were sorted again once (2026-11-18, changes in meta `tg:author-recheck-log`).

- Chytomo (chytomo.com/kalendar/, Max 2026-11-15): `calendar.chytomoRun` once a day in the jobs process, its cards
  «зустрічі та враження» and «освітні» only, each new article (meta `chytomo:seen`) through the Telegram collector's
  Haiku (`tgFeed.extract`, ≤10 a day), source `chytomo`, `findSimilar` against the same event elsewhere. Its link is
  the article's one sign-up form (`articleForm`), else the article, shown as «Анонс на Читомо» (`linkKind` `news`),
  never as the organizer's site (Max 2026-11-16, «ПалімФест»). Dry run:
  `curl -s https://chytai.org.ua/agent/calendar-chytomo -H "$H"` (ask again; `?again=1`); run now: `POST {"run":true}`.
- Eventmate (eventmate.app, Max 2026-11-15: more sources): `calendar.eventmateRun` once a day in the jobs process, its
  event sitemaps' Ukrainian pages with a bookish name (`EM_BOOKISH`) not seen yet (meta `eventmate:seen`, half a year),
  the date from the page, upcoming ones through `tgFeed.extract` (≤20 a run), source `eventmate`, the event's page as
  its link. Dry run: `curl -s https://chytai.org.ua/agent/calendar-eventmate -H "$H"` (ask again); run: `POST {"run":true}`.
- podii.io (Max 2026-11-16) was read daily until 2026-11-20 (Max: «можна вимикати», 1 event in 3 days against YouScan's
  34): collector taken out, its events (source `podii`) stay. `findSimilar` leaves out words every meeting has
  (`EVENT_WORDS`: клуб, читацький, обговорення…): two clubs on one day are not one event.
- YouScan (Max's trial 2026-11-17; `web/youscan.js`, source `ys`): a topic's webhook (topic Settings → Integrations →
  Webhook, sent by its Rules; the API is a paid add-on, not used) posts mentions to `POST /api/youscan/<key>`; the
  address with its key: `curl -s https://chytai.org.ua/agent/youscan -H "$H"` (`hook`, plus what came in, `by` state,
  topics, the last 10). Kept 30 days (table `ys_mentions`, 3,000 a day). Every 15 min the jobs process skips non-Ukrainian
  ones and channels the tg collector reads, sends those `maybeEvent` passes with the post's picture to `tgFeed.extract`
  (300 calls a day, Max 2026-11-18) with the links in its text; the link is the post's one sign-up form, else the post. Dry run (spends ≤20 calls, Max's OK): `GET /agent/youscan?dry=1` (ask again);
  run now: `POST {"run":true}`. Topic «Книжкові події» (app.youscan.io/themes/544216: 26 quoted phrases, Ukrainian, ~200 a
  day) with rule «Усе на Chytai» (future mentions → the webhook), set up 2026-11-17 in Max's Chrome at his request.
  Sources by keyword: Threads, Telegram, YouTube, TikTok, X, news, some Facebook; Instagram/Facebook pages only as
  channels added one by one (the trial has no social account page). Title and text come with `<b>` round matched
  words (`plain`). Haiku leaves out reports of a meeting that already took place (SYSTEM in tgfeed.js).
- Organizers' calendars (Max 2026-11-15): /admin/events «Календарі організаторів» takes a Google Calendar link of
  any shape or an .ics (`calendar.icsAddress`), reads it at once (one that fails isn't kept) and every 6 h
  (`calendar-feeds` job, `feedsRun`): table `cal_feeds`, the next 120 days in as source `ics` (`parseIcs`, no AI;
  the feed's kind and city win), a meeting gone from the calendar goes here too; «Прибрати» takes its events off.
  A repeating event gives only its first meeting. Closed sites: letters to «Є» and Readeat asking to let our robot
  through are in project files `chytai-calendar/letters-closed-sites.md` (Max sends them).
  Looked at and not usable (2026-11-15): Karabas, concert.ua, readeat.com, Goethe (403 to robots), Є (Cloudflare),
  cityofliterature.lviv.ua (a casino now), ui.org.ua and dou.ua (no book events); publishers and shops come as channels.
- Books an event names that the catalog lacks (Max 2026-11-15): Haiku answers each event's `books` (`named`), and a
  title in quotes («», "", “”; `quotes()`) goes too when the words before it call it a book («книги», «роман», «за
  книгою»; not right after «клуб», «книгарня»: `NOT_BOOK`) or the text names one author we know; with no author we know,
  only book.ua's Ukrainian edition of that very title is taken (Max 2026-11-16, «Північ, якої не існує»). `findBook`:
  the catalog's exact title, else the search's best book a letter or two apart by the author named («Адді Ларю» →
  «Лярю»), or the same title with none; missing ones wait in `cal_events.want`.
  Never genre romance (Max 2026-11-17, «Це якийсь ромком? Давай таке не додавати»): Haiku marks each named book
  `romance`, and an event whose words are about romance (`ROMANCE_EVENT`) marks its quoted titles; such a book is linked
  when the catalog has it, never added.
  `calendar.fillBooks` every hour: book.ua's Ukrainian edition, else Google Books / Open Library, source `calendar`,
  30 a day (meta `calbooks:count`), never Russian; Max hears of them (mail + Telegram). One not found stays in `want`
  with `tried` and is asked again the next day, until the event is over (a fresh translation reaches book.ua later). Dry run:
  `curl -s https://chytai.org.ua/agent/calendar-books -H "$H"`.

## «Словничок» in the reader's classics (`server/glossary.js`, `src/renderer/gloss.js`)

- Gone for everyone (Max 2026-12-05, «Імена й поняття» in its place); the code that made lists for readers, underlined
  words and showed the menu row was taken out on 2026-12-13 (no lists by parts, none for uploads, no
  `/api/glossary/start|at|status`, no `/agent/glossary/uploads`). What stays: the lists made before (free-shelf classics
  in `DATA_DIR/glossary/` and `glossary-v2/`, readers' own in `accounts/<id>/glossary/` and `…/glossary/v2/`) and the
  book's names; `/api/glossary` gives them (v2 flattened to `{form: meaning}`, minus forms that are names, Max's
  `free/glossary-fixes.json` laid over) and gloss.js `lookup` puts a selected word's or name's meaning on the
  selection's card at once. Don't bring the underlines back unasked.
- One selected word (renderer.js `wordCard`, signed-in readers): from the book's kept list, else `POST /api/word`
  (server/word.js, Sonnet low effort, ~1 s; one word = one meaning in a book, Max 2026-11-17: the first answer is kept
  by book + word for every reader and every sentence, `DATA_DIR/word-kept.json`, 5,000 at most). A capitalised word
  gets the `NAME` prompt (only what the sentence shows, never a guessed kinship); answers go through `tidy()`. The
  reader's «Адмінка» «Одне слово» = selected words, how many were in the book's list (`word-list`), and the cost.
  Proactive hints and words prepared ahead were tried and Max said no (2026-11-17): don't bring them back.
- A free-shelf list by hand, still possible (only with Max's OK in the thread, one book at a time):
  `curl -s https://app.chytai.org.ua/agent/glossary -H "$H" -H 'content-type: application/json' -d '{"book":"kulish-chorna-rada.epub"}'`
  (`"v2":true` = Opus's levelled list, then `sweep()`, `homographs()`, `plain()`; `"tidy"`, `"strict"`, `"homographs"`,
  `"plain"`, `"dry"` rerun one step); `GET` the same address = what is made and what runs. Each Opus answer is kept in
  `<book>.json.parts/`, so a restart loses nothing (`resume()` 30 s after start). Locally: a JSON in `<DATA_DIR>/glossary/`.
- `app.chytai.org.ua/?new` shows the empty shelf's start screen over one's own books (Max, to look at it).
- «Про книжку» that helps to read (Max 2026-11-18, `server/bookguide.js`, `GET /api/guide?book&title&author`, home.js
  `showGuide`): «Про книжку» and «Чому варто читати» (`BEFORE`, `BEFORE_V`, Opus once a book, for any EPUB; made when
  the book opens, renderer.js after `bookOpened`, or «Про книжку» does; a v1 answer is made again then). No site
  description, no «Як читати» (Max 2026-11-20: condescending), no level or pages; the link «Сторінка книжки на Chytai ↗»
  (or «Додати на Chytai ↗») is back at the foot of the dialog and the panel's block (Max 2026-11-22). A paper
  book gets the same from its title, author and the site's description (`guide.paper`, kept by title + author as
  `p<hash>`, made when its panel opens; a book the model doesn't know is kept as `none`), in the dialog and in the
  panel's inline «Про книжку» (home.js `aboutBlock` / `loadGuide`); the description shows only for a PDF or when the guide can't be made. Kept by the text's hash (`DATA_DIR/guide/<key>.json`, same file = one guide for all), unused
  180 days → gone. Made also as soon as a book is added (Max 2026-12-07: an upload after `titleFromPages`, a paper book, a
  free-shelf take; `guideOnAdd` in server/index.js, same caps), so the panel has it at once. EPUBs only, no publishers' books. Caps $5 a day for all (`GUIDE_DAY_USD`, Telegram once), $1 a reader
  (guests together), Max none; stats day `guide`. Opens from the home book menu, the book's «⋯» (no panel block since 2026-12-05, Max) and the title in the
  book's top bar, e-book and paper alike (`act-title-about`; gone 2026-12-01 by bot №106, back 2026-12-02 by Max). No «Перевірте себе», no change to «Зміст» (Max).
  The recap of a started book («Де ви зупинилися / Що було досі / Хто тут хто») was taken out on 2026-11-19 (Max: it
  retold what he read the day before; «Хто тут хто» = the names card): don't bring it back, nor a recap guessed by
  days away, nor «що ви могли пропустити» (Max: condescending).
- Paper books (Max 2026-11-22, bot №14 C and the cover's card): a tap on «стор. N» under the title opens «На якій ви
  сторінці?» (paper.js `pageSheet`): a number (a lower one too) or a photo (`/api/paper/scan?kind=pagenum&learn=<book>`:
  the number at once, then the page goes into what the reader has read, `learnPage`). «Додати паперову книжку» → the
  cover's card (`showCard`): one button «Почати читати» and the small «Не та книжка» (the catalog's other matches); no
  «Про книжку», no «Хочу прочитати» there (Max 2026-12-18, bot №16; the guide is made once it is added). Not now (Max): several
  photos in one question (№9), choosing in a bookshop (№15).
  The Android app never gets a `capture` file input (paper.js `ANDROID_APP`): react-native-webview leaves it unanswered
  until Android's camera permission is granted, and Chromium then ignores every later file input («Вибрати файл» too)
  until the app restarts (2026-12-18, a tester). The cover's photo there is our own camera sheet (`camera(hint)`).
  A photo's page number: Sonnet, then Opus when it sees none (`readPageNumber`, bot №18); the reader's log says
  «paper: page number N|none, calls, ms»; a question waits 12 s for it. Misses are tracked (bot №24): stats day
  `pagenum` {n, none} and the last 40 missed photos for 30 days in `DATA_DIR/pagenum-miss`; `GET
  https://app.chytai.org.ua/agent/pagenum` (days + files), `/agent/pagenum/<file>` the photo: try a better prompt on them.
  «На якій ви сторінці?» selects the number when it opens (bot №21).
  The paper page's book is a new object each time the library arrives (the app back from the camera): compare it by
  path (paper.js `same`), never `===`; an answer streaming into it stopped on screen until the app was left (bot №31).
  A marked photo's answer opens with each passage in bold («**«…»**»); a passage of 30+ words is shortened in whole
  sentences only: the first … the last (3+ sentences, together ≤45 words), else the first and «…» (renderer.js
  `shortQuotes`, Max 2026-12-13: «я памʼятаю сторінку», then: never cut a sentence); a piece the mark cut mid-sentence
  at either end («…the gamble …») is no sentence and never the one shown (2026-12-14: Max took it for another passage);
  the prompt leaves out a line a mark's tail only touches; on screen only, the kept answer
  stays whole, so «В нотатки» saves the whole passage.
  A photo question with no words of its own is headed «Обведене на фото» / «Сторінка з фото» (Max 2026-12-16, bot
  №9: the headings Haiku made from the answer, 2026-12-14–16, went; a chat's kept `title` is not shown).
  A paper book's notes go by page, highest first (Max 2026-12-01, bot №8 of that week), also after a number is changed
  (paper.js `byPage`, also «Нотатки»'s book view); notes with no page last.
- «Перед главою» (chapter notes, flag `chapter-intro`) was taken out on 2026-12-13 (Max: «викидай»); `/api/guide/intro`
  answers `none` for old pages. Don't bring it back unasked. A recap «Що було досі» after a reading break was built and
  parked the same day (Max: «давай без цього поки»): branch `claude/project-thread-fnm48i`, `server/recap.js`.
- A wrong or needless meaning Max reports in a free-shelf book (bug reports): `free/glossary-fixes.json`, per book
  `drop` (a dictionary word with all its forms, or one form) and `set` (form → [meaning, level, word]; give every
  form of the word the same meaning), laid over the kept list by `/api/glossary` (`glossFixed`); the file on the
  volume stays as made. A first list (no levels) takes only `drop`. Forms of one word often carry different wordings (334 of 364 in «Чорна рада»).
- Names (Max 2026-11-17: the card made up who «Васюта» was): `buildNames` (glossary.js, `NAMES`) has Opus read a
  free-shelf book whole once (Чорна рада $0.93, 2.5 min) and describe its people and places, kept in
  `DATA_DIR/glossary-names/<book>.json` (`names: {form: [about, full name]}`), sent by `/api/glossary` as `names`.
  Never underlined: only the one-word card reads them, for a capitalised selection (gloss.js `lookup`, ui `word-name`).
  Forms that mean two people, and words written small more often than capitalised, stay out (`parseNames`). Made when
  a signed-in reader first opens a book (Max 2026-11-17; not guests since 2026-12-11: robots on /free/ links came as
  guests, $4 a day; `namesOnOpen` in server/index.js from `/api/book`): a
  free-shelf book once for all, a reader's own EPUB in `accounts/<id>/glossary/names/`; 10 books a day, 2 a reader, 2 at
  once, a failed one not again until a restart, Telegram once when the day's cap is hit; no PDFs, no publishers' books.
  By hand: `POST /agent/glossary {"book":…,"names":true}`; status under `names` in `GET /agent/glossary`. A reader's own
  EPUB again (Max's OK): `POST /agent/glossary {"acct":"<id>","book":"<file>","names":true}`, status `GET ?acct=<id>`.
  A book about real people (memoir, history) says who the person really was, never a retold sentence (Max 2026-12-05,
  «Любченко — письменник, який згадує про інше місце»). A card says only who or what it is to the story, ≤8 words (Max 2026-11-22, variant C of bug report №29: «Біллі —
  головний герой», not a biography); never how someone's story ends, even when the book tells it early; a publisher's
  note on the author before the text gives no cards. A name never gets an underline: `/api/glossary` drops a v2 form
  that is in the book's names (Max 2026-11-22). Trial of prompts on two books: `scripts/gloss-try/` (on branch
  claude/project-thread-slufc6; run on Max's Mac).
  word.js asks NAME only for a capital mid-sentence (`midName`): «Кармазини!» at a sentence's start is a word.
  Trial prompts and answers: project files `chytai-gloss-try/run/` (`ahead.js`: Sonnet vs Haiku, one word 1.1–1.8 s).
- New free-shelf classics from Wikisource: `scripts/wsbook.py` (recipe at its top). Many school works exist there only
  in 19th-century spelling (Кайдашева сім'я 1879, Квітка, Шевченко's 1840) or not at all (Старицький, «Сто тисяч»,
  Кобилянська's «Земля»); the 1876 Prague «Кобзарь» reads fine. A «Версії роботи» page is no text: free-shelf.py now
  skips an EPUB with under 5,000 characters («Хіба ревуть воли» came in as one line and was taken off).
- What Wikisource lacks, in modern spelling: OpenBook (sites.google.com/view/openbook2, Max's find 2026-11-16). A work's
  page embeds Google Drive files: `https://drive.google.com/uc?export=download&id=<id>`, the EPUB is the first id that
  is a zip. Same `wsbook.py` with `files` (its OPS/chapter-N.xhtml in order); a play in one file takes `split`. Leave out
  their notes and «Пояснення слів» chapters and their own covers («Відкрита книга» design); `source` in shelf.json =
  the work's page. «Сватання на Гончарівці» has Kvitka's Russian stage directions: Max chose to translate them (his lines
  stay), `tr` = `scripts/wsbook-tr/<name>.json` {source: translation}, applied per paragraph, a note on the title page.

## The reader's landing (`server/landing.js`)

- What a signed-out visitor sees at app.chytai.org.ua (Max 2026-12-07, board «А2 · з правками Макса» of canvas
  NRQirkJBsv8PqpfhEchabG; for people who read to understand). Copy is Max's: change only what he asks. Sign-in in the
  first screen's pill (e-mail → code → name, the site's `/api/reader-login/*`), Google under it. One feature a row,
  each picture from a different book (Max: never one book twice); pictures are `build/landing-*.jpg` (listed in
  `PICTURES`, served by that list; the Dockerfile copies `build/landing-*.jpg`), shot in a local reader with Max's books.
- «Застосунок для телефона» at the bottom: `POST /api/reader-applink` on the site sends one letter, `web/applink-mail.md`
  (Max's text, like welcome-mail.md, rendered by `renderLetter`), with the Android link and how to get into TestFlight
  (reply with the Apple ID). No account: that comes with the first sign-in in the app. Once a day an address, 5 an hour
  a network address; Max hears of each («Хоче застосунок: …»).

## «Читання з поясненнями», /tekst (`web/tekst.js`, `web/tekst/`)

- Max 2026-12-04: texts free of copyright (life + 70 years; Багряний 2034, Вишня and Довженко from 2027-01-01) with
  explanations made ahead, «rabbit hole», no account. Own look, no site menu (`look.css`, `read.js` inlined in the page;
  the text drawn by the page from the inline JSON). /tekst = the list (`shelf.json` = order) and «Запропонувати текст»
  (`POST /tekst/suggest`, 5 an address a day, `DATA_DIR/tekst-suggest.json` last 500, mail + Telegram Max).
- A text: `annotate.js <slug> --depth 3 --max 60 --check` on Max's Mac (project files `chytai-annotated/gen/`, texts in
  `chytai-annotated/texts/<slug>.txt|json`, outputs in `out/`): Opus notes on lines, cards that link `[words](t:id)`,
  hook, walks (`paths`: under the text as «Куди веде текст», only where each ends, `end`, ≤10 words in the nominative, a tap opens that last card with the trail from the line; Max 2026-12-04, no quotes, no steps), then a fact check with web search (~$4–7 a text).
  Then `python3 scripts/tekst-build.py <slug> <out.json> <text.txt>` → `web/tekst/<slug>.json` (prints notes not found
  in the text and links to no card) and the slug in `shelf.json`. Every step is an address (`#n3/card-id`).
- «Пояснити» on a selected passage (`POST /tekst/<slug>/explain`, streamed text): only a passage of that text, Opus low
  effort, 3 an address a day, 100 for all (`LIVE_VISITOR`, `LIVE_DAY`); the same passage again = the kept answer
  (`DATA_DIR/tekst-live.json`, 3,000). AI label «Тексти з поясненнями»; analytics: /api/seen and taps block `tekst`
  (section «Тексти з поясненнями»).
- The list shows a cover a text (Max 2026-12-04, variant А2: a public-domain picture from Commons in black and white on a
  colour, no counts of explanations anywhere): `web/tekst/covers.json` (img, bg, alt, one short line), files
  `web/public/tekst-img/<slug>-<n>.jpg` (cached a year: a new picture = a new n). A new text needs its entry.

## Google's index (Max 2026-12-01)

- Only book pages a reader said something about go to Google (`store.withReaders()`: any entry but a bare «Покинуто», on
  the work or a translation; a minute's cache): the rest are noindex and out of the sitemap, and so is an author page
  nobody reads. Google demoted the whole site on 2026-11-09 when 80% of book pages were only a shop's blurb (no manual
  action; Search Console in Max's Chrome, with his OK). Watch impressions in meta `gsc` (`/agent/sql`) before changing it.

## Search ranking (`store.search`, `searchAll` in web/server.js)

- A book's score: exact title 1000 (its part before «.»/«:» with readers 800), every word whole 500 (as typed,
  another form in the title by `store.forms`: «кава» → кави/каву/каві, only for a word the index has, never the bare
  stem; a Latin name that sounds the same, `store.latinSame`: «кінг» → king), +60 the words as typed, +15 a title that
  starts with them or an author they name, readers `30·log2(1+n)`, +20 a Ukrainian title, −300 a bundle, −i/2 the
  index's order. «Може, ви шукали» weighs a word by how few books have it (`store.docCount`). A Latin word only a letter off (`latinAlts`, 5+ letters) or a
  word's start finds a book but doesn't make it whole. Hits carry `whole`.
- Authors, publishers and lists: `nameFit(nq)` = 2 whole, 1 start/form/sound-alike. Their block goes under the books
  (`under`, pages.js `searchResults`) when the books have the words whole and the block has no fit 2 (Max 2026-11-16,
  «кава»). Wikidata's known works (`findKnown`) are put where their score would place them, not always first.
- Compare a change on the test DB: two servers (old checkout on another port) and a list of queries; keep
  кава, кінг, мурак, франко, війна, море, дюна, сапієнс, кафка, 1984 among them. Also the test DB's real ones:
  `search_log` (every query), and `reader_log` searches followed within 3 min by a `/book/` or `/author/` view
  (what the reader wanted): that page's place in the old and new results.

## «Книжковий ринок України», /market (`web/market.js`, `marketPage` in pages.js)

- Not in the footer since 2026-11-30 (Max); the page itself stays.

- Open numbers only, typed in by hand (Max 2026-11-16): Книжкова палата's yearly PDF (ukrbook.net/statistika_.html),
  УІК's «Показники книжкової галузі» (ubi.org.ua/uk/activity/doslidzhennya) and its quarterly єКнига results (a public
  Google Sheet of every title bought: `/export?format=xlsx` on the sheet linked from the report's PDF), Мінкульт /
  Gradus reading survey. Nobody publishes sales per title for the whole market. Charts are CSS bars and columns
  (`mkBars`, `mkCols`), no script. The top books find our pages by ISBN (`store.findWork`, an hour's cache), else
  they link to search. A new report: change the numbers and `UPDATED`, check the text under each chart still holds.
  Copies of the sources: project files `chytai-book-market/`.

## «Українські книжкові проєкти», /map (`web/projects.js`, `projectsPage` in pages.js)

- Max 2026-12-16: a count of Ukrainian book and reading projects (apps, services, media, clubs, blogs), made once by hand
  in a thread and kept as `web/projects.json` (fields at the top of projects.js); /market's look. Under the head
  the numbers, then ONE catalog «Застосунки й сервіси» of all 178 products, new
  and old together (Max 2026-12-17, variant А of canvas 8FsimaiYcWgjYGMjdLUkYk «/map: один каталог»; `pjAll` in pages.js):
  two rows of filters (Max 2026-12-17: «на фільтр, не навігацію… урл, який можна пошарити»): launch-year radio chips (a
  year with 5+ products has its own, the rest and undated = «Раніше») and category radios («Усі категорії» + eight), the search
  field ending that line as on /calendar (Max 2026-12-17; while it has words the chips hide, the field stays);
  CSS hides the rest (`:has` rules made per year and per category in the page's `<style>`; a category's count carries one
  `pj-n` a year, a year's one `pj-yn` a category; a chip that would show nothing under the other choice is hidden);
  the script keeps the choice in the address (`?cat=<slug>&year=<2026|earlier>`), the route ticks it for a shared
  link (`pjAll(p, sel)`), searching resets both. The eight categories
  (Max: fewer categories, merged in projects.json on 2026-12-17; their order is `PJ_ORDER` in pages.js: Трекери / Читалки /
  Книгарні / Аудіокниги / Порівняння цін / Оренда та обмін / Бібліотеки, каталоги, спільноти / Для дітей; the shops split in three and Аудіокниги split out of
  shops and readers the same day; «Вебпроза» gone: poetry and readers to Читалки, self-publishing to Бібліотеки), each category a big heading with anchor `#cat-<slug>` (`pjAnchor`),
  newest first, products without a picture or closed as one «Без знімка:» line under it; then the 2026 chart, «Що
  будують», «Аудиторія», the list of media and bloggers (no «Лише нові» box since 2026-12-17; each category a folded `<details>` with its count, Max 2026-12-17: «згорнути по дефолту»; anchors `#media-…`, `#blogs-…` open theirs, a search opens those with hits and folds them back when cleared), «Як рахували», the add form.
  A launch date is «жовтень 2026» for 2026, only the year before (`pjWhen`). No jump nav (Max took it out). The search
  (`PJ_SEARCH` + `pjFold`, the page's one script) switches the year to «Усі» and leaves only the rows that hold every word
  (`data-q`: name, what, category, numbers, address; a word of 4+ letters loses its last vowel) and the add form, `?q=`
  keeps it in the address (`img` in projects.json →
  `public/projects-img/<img>.jpg`, 640×400: the site's first screen or the app's icon with its App Store screenshots;
  not `public/projects/`: a
  static folder named like the page's address redirects it; the address was /projects at first, Max 2026-12-16 chose /map). og card `projects` (letter j). Linked from the footer
  («Книжкові проєкти», Max 2026-12-17), from nowhere else; in the sitemap. The page never says how fresh launches were found (we read Telegram
  channels, Max 2026-11-15: don't tell). A new count: a new projects.json (the research and its script: project files
  `ukr-book-projects/`), `UPDATED`, the pictures, the page's hand-written notes. Max 2026-12-16: a one-off look at
  the landscape, not kept up to date. The same evening a wider search added 75 (289 in all after Max took out The Ukrainians and Translate Ukraine): Google Play only with the developer's
  address in Ukraine (its «Про розробника»), the «Уява» catalog (uyava.net), a list Max brought; «Встановлень з Google
  Play» = the lower bound of `Google Play: 10K+` in `m` (`stats().gp`, the whole world).
- «Додати проєкт» at the page's end (Max 2026-12-16, in place of the mail link; `web/mapadd.js`, table `map_added`): a plain
  form (no script), robots stopped like /login (`loginRobot`: hidden `website`, `auth.formStamp`, Origin), 3 a day an
  address, 50 a day for all. Each one waits: Telegram with buttons «Показати на /map» / «Не показувати» (`mapshow:` /
  `mapno:`, `telegram.onAction`) and a letter; Max also sees «Чекають на перегляд» with the same buttons on /map itself.
  Shown ones = «Додані пізніше» under the list (Max can «Прибрати»), never in the count's numbers. Refused ones go
  after 30 days, unanswered after 90.

## BookFlow in «Де взяти» (`web/bookflow.js`)

- BookFlow (bookflow.com.ua) lends readers' books for one price per book (Max 2026-11-17). Vlad made a public export,
  no key: `https://api.bookflow.com.ua/api/books/export/` (`prices.one_time`, `subscription_month`; per book `isbn`,
  `title`, `authors`, `url`, `available`). The jobs process reads it hourly, matches by ISBN, else by title head and
  the same author (`match`), and keeps only meta `bookflow:links` (book id -> [url, free], ~130 KB, rewritten).
- The book page's row «Напрокат» (pages.js `where`, last, above the libraries): «є вільна» / «зараз усі в читачів»,
  «89 ₴ за книжку». Clicks: taps `where` / `out:bookflow.com.ua`. Run now: /admin/jobs, job `bookflow`.

## MEGOGO BOOKS in «Де взяти» (`web/megogo.js`)

- MEGOGO BOOKS gave us their Google Merchant Center feed (Max 2026-11-25): `https://i.mbooks.com.ua/media/merchant_center_feed.xml`,
  paper only (~26k products, ~60 MB, remade each morning; e-books «згодом», then a second feed with its `format`).
  The jobs process reads it every 6 h (If-None-Match), drops stationery, games, textbooks, magazines, matches by ISBN,
  else the same whole title and author (authors come after the title's last «. », surname first: `split`), and keeps
  only meta `megogo:links` (book id -> [url, price, status, publisher], ~10k books, ~1 MB). Not shelf items: 20k of
  them cost 2 s and 140 MB at every start. `withShop(book)` gives the book page and the reader's «Хочу прочитати» `get`
  `shops` (its `editions` stay: the publisher block reads them): every row to mbooks.com.ua (the feed's and the 51
  publisher shelves read from mbooks.com.ua) is one shop «MEGOGO BOOKS» (the full name, MEGOGO asked 2026-11-26: not the video service), one row per format, in stock first, then cheapest
  (Max 2026-11-25: «один лінк, а не 10»); `where()` and `shopsOf` read `shops || editions`. Status «очікується» = their backorder.
  Also from the feed (Max 2026-11-26): the day a book on order comes (`links[id][4]`, edition `from`; pages.js `avail`
  says «очікується з 9 грудня» while that day is ahead), and meta `megogo:info` (work id -> [description, categories],
  ~1.2 MB, rewritten each run): `store.book()` takes the publisher's description when the work, its editions and its
  translation have none (before Haiku's; «Опис: MEGOGO BOOKS»), and `genresOf` the categories all its feed editions share
  when it has no genre but «художня» (`store.megogo()`, 10 min cache). parse() gives `date`, `about`, `cats`. Run now: /admin/jobs, job `megogo`.
  Their Cloudflare answers 403 to a «Chytai» User-Agent: the request goes with Node's default until they allow it (Max asks).
- The feed's books no catalog has become catalog books (Max 2026-11-26; `web/megogofill.js`, its own daily read of
  the feed): only the groups in meta `megogo:fill` {on, groups} (`GROUPS`: fiction, nonfiction, comics,
  kids-fiction, kids-other; laws, religion, medicine, textbooks never), an author and a Cyrillic title, not Russian;
  printings of one book = one book with all ISBNs; left when any edition of ours has an ISBN, the same title by the
  same author, or the title before «.»/«:»/«(» (never across «Том N»). `store.addBook` source `megogo` (ISBNs, cover,
  a Megogo link), 400 a Kyiv night (the daily run only at 02–05), news and in stock first; then a forced
  `megogo.run` gives them the shop's row, description and genre. Their checks in the new-books queue wait for the night
  too (newbooks.js `BULK`: Kyiv 01–07, 20 a run, one run in 10 min, behind readers' books, the site reloads only when
  they are done): on 2026-11-26 1,400 at once (60 every 3 min, a site reload each) used up the machine's CPU burst for
  2.5 hours. A new source that adds books in bulk goes into `BULK`. ~3,600 such books, 2026-11-26; 3,600 more lib books
  cost the store's load nothing measurable. Status and dry run: `curl -s https://chytai.org.ua/agent/megogo-fill
  -H "$H"` (ask again; `?again=1`, `?groups=a,b`); add now: `POST {"run":true,"limit":200,"groups":[…]}` (up to 3,000, past the day's cap); daily:
  `POST {"on":true,"groups":[…]}`. Both only with Max's OK in the thread.

## Direct shop pages in «Де взяти» (`web/directlinks.js`)

- Max 2026-12-19: Yakaboo and «Є» block robots, so Claude's web search (Haiku 5.5, `allowed_domains` = one shop, one
  search a call) finds the book's page and our own check keeps it only when the address is a product page and the
  result's title is the book's (`CHECK`). Ukrainian books (or a work's Ukrainian translation) get Yakaboo and «Є»; a
  work with no Ukrainian translation, in Latin letters, gets Google Play (Books API, `country=UA`: sold to Ukraine or
  not, the price in ₴, no AI) and Amazon (`/dp/<ASIN>`). No Kobo, no Yakaboo for English books (Max: DRM, not sold to
  Ukraine, imports to order). Only books readers want (most wanted first), then the rest of `store.withReaders()`.
- Hourly in the jobs process, $15 a Kyiv day (`DAY_USD`, Max 2026-12-19); meta `direct:links` {id: {y, e, a, p}}, `direct:tried`
  (again after 180 days when all found, 30 when not), `direct:day`, `direct:err`. `withShops` adds the rows
  (`direct: true`, no price but Play's); a Yakaboo page is `pin`: always in its row, never under «ще» (Max). A shop
  with a direct page drops its «Шукати» link. Status: `curl -s https://chytai.org.ua/agent/direct-links -H "$H"`;
  run now `POST {"run":true,"limit":20}`; off `{"on":false}`. The trial and its tables: branch
  claude/project-thread-yjl3s7 `scripts/direct-links/`.
- Yakaboo's prices, stock and formats (Max 2026-12-19, «Цирцея»: paper out of stock, the e-book 299 грн): Anthropic's
  web fetch opens Yakaboo's pages (our server can't); `readPage` (Haiku, `READ`) answers format, price, stock, and a price
  is kept only when its number stands in the fetched text with «грн»/«₴» (`priceRx`). Yakaboo sells each format on its
  own page: `yakabooMore` finds the e-book's and the audiobook's by one search (`l.yf`, `l.yfAt`; a Russian /x.html =
  /ua/x.html). Meta `direct:info` {url: [price, "є"|"немає"|"", day, format]}, read again after a week (`AGAIN_PRICE`);
  each run does prices first (`priceQueue`, `PRICE_MS`), then the search. A Yakaboo row out of stock is «немає» (shown
  only when no shop has it); a format page only once read and in stock. «Є»'s page says nothing of stock (and costs 4×):
  not read. Try one book: `POST {"probe":{"id":"<work id>"}}` (`"url"` for one page, `"more":"audio"` a second search),
  nothing kept, ~2 cents.

## Книгарня «Сенс» in «Де взяти» (`web/sens.js`)

- Сенс gave us their Google Merchant Center feed (Max 2026-11-26), ~19k products, ~58 MB. Its address carries their
  key: meta `sens:feed` (never in the repo; `POST /agent/sens {"feed":"…"}` sets it and reads the feed at once), or
  the Fly secret `SENS_FEED`. The jobs process reads it every 6 h (If-None-Match), drops merch and gift cards, matches
  by ISBN (not when two Ukrainian titles share no word: their ISBN on another book), else the same whole title and
  author (megogo.js `match`; names come name first: `split(s, {nameFirst})`), keeps meta `sens:links` (book id ->
  [url, price, status, publisher], out of stock too, ~1 MB). Only a book in stock gets the row «Сенс» (paper),
  sorted with the other shops after the publisher's own: `withShops` = `pubshops.withOwn(sens.withShop(megogo.withShop(book)))`.
  Status: `curl -s https://chytai.org.ua/agent/sens -H "$H"` (`sample` = five books with the row now); read now: `POST {"run":true}`.

## Publishers' own shops in «Де взяти» (`web/pubshops.js`)

- Max 2026-11-26 (Лабораторія: a bookshop pays a year later, their own site is best for cashflow): the publisher's own
  shop row goes first in its format when in stock, even when Megogo is cheaper («Завжди першим»), on the book page
  (`where`, `own`) and in the reader's «Хочу прочитати» (`shopsOf`). `withShops(book)` in server.js =
  `pubshops.withOwn(sens.withShop(megogo.withShop(book)))`.
- `SHOPS`: base, our shelves of that publisher, a regex for book pages in its sitemap (`maps` = which child sitemaps).
  The jobs process, hourly for 25 min: the sitemap once a day into table `pub_pages`, then each page once (1.5 s apart
  per shop, shops side by side), addresses with words of our titles first; a big shop's other pages 150 a run; ours
  again after a day (a sale shows the next day), the rest after 60. `parsePage`: ISBN, price, stock, paper/e-book from JSON-LD or the page after
  its h1. Only ISBNs of the publisher's own shelf get its row (BookChef, Наш Формат sell others'). Kept: meta
  `pubshops:links`, built at a run's start, every 5 min and at its end (deploys restart the jobs). Status:
  `curl -s https://chytai.org.ua/agent/pubshops -H "$H"` (`last` = the last whole run's pages read and errors per shop).
- A shop's row shows the price one pays now, never the crossed-out one (Max 2026-11-28, Лабораторія's Black Friday
  454 ₴ showed as 649 ₴): `parsePage` drops `<del>` before its fallbacks. Лабораторія, Nebo and Жорж are catalog shelves
  (catalogs.js, a book page read weekly): their prices come from the catalog pages each refresh (`listingPrices`,
  `labPrices`: each format's `data-sku` + `data-price`; «уцінка» has no ISBN and stays out).
- A shop that also sells a sister house's books lists that shelf too (books-xxi.com.ua: Видавництво 21, Чорні вівці,
  Meridian Czernowitz, Max 2026-12-17). A page that sells the paper book and the e-book (books-xxi: `product-price-e`,
  450 ₴ / 300 ₴) gives two rows: column `pub_pages.ebook` {price, files}, `build` adds the e-book tuple; «Де взяти»
  keeps one row per page and format (`where`).
- A new shop: one line in `SHOPS` once `node -e` with `parsePage` finds ISBNs on its pages. No ISBN on the page
  (Vivat, Темпора, Комубук, Discursus, Varvar) or no sitemap (ARTBOOKS, Апріорі, Арій) = not yet. The full table and
  the shops that refuse us (ask for a feed): Claude Doc https://claude.ai/artifact/EFuvuj3A23Pb58SHVPAKbz. Never a
  browser's User-Agent or a bot check passed by script.

## Placeholder covers (`catalogs.placeholderCover`)

- A shop's stand-in for a cover not made yet (Lobster's «imortaly-N»: the original's cover blurred under «Обкладинка
  готується»; Лабораторія's «Book cover coming soon») is dropped when the shelf is built, so the book shows its title
  tile until a later refresh brings the real one (Max 2026-12-07). An announcement (status «анонс») with one is not
  added at all until its real cover comes (Max: «може тоді не додавати такі?», some due «липень 2027»). A new
  shop's stand-in goes into that regex.

## The publisher over a book's title (`store.publisherOf`)

- A book page names the publisher, never a format's shop (Max 2026-12-06: Абук, Book.ua sell what others publish): a
  publisher shelf among the editions, else an edition's publisher name (a shelf of ours when the name matches, else plain
  text), else the book's own shop (its exclusive). The «Опис з сайту …» line still names the shelf the text came from.

## Translation pairs

- A Ukrainian book and its original are paired in `web/seed/matches.json`: `translations` (`[original, uk]`, slugs or
  ids) always stand, even next to another Ukrainian translation; `different` pairs are never linked. Check with
  `store.linkTranslations()` and `store.pairLog` (kept / dropped with tier) on the test DB.
- A series the data gets wrong goes in `matches.json` `series`: `{name, uk, books: [ids or slugs in order]}`; it wins
  over Wikidata and Goodreads (`store.linkCycles`). Two editions of one book: `merges` `[keep, dup]`.
- A shop's Ukrainian book whose original no catalog has: `matches.json` `originals` `{title, author, of, published}`;
  the jobs process makes it once as a book (`store.seedOriginals`, meta `originals:seeded`) and pairs the two.

## Volumes of one work (`store.linkEditions`, /admin/volumes)

- Volumes of one work by one author are one page (Max 2026-10-25, «ти її або прочитав або ні»; meta `volumes:on`):
  `volumeWork` («… Том 1», «… (у 2 томах)»); `store.volumeGroups`. Since 2026-12-01 also `volumeWorkMore` («Перший
  том», «1 том», «Т. 3.», «Кн. 1-2», «Part 1»; no workbooks) and `numberedDup` («Трон зі скла. Книга 1» = «Трон зі
  скла», the page keeps the bare name; one name with several numbers = real volumes, left apart; «Книга III» =
  «Книга 3», «Том 21» = «Книга 21»), `store.numDups`. Both only once meta `volumes:more` is on (Max's button «З’єднати
  нові» there; `setVolumesMore`); until then a group folds as before. With both on (since 2026-12-01) the page
  says «Усе з’єднано, робити нічого не треба» and folds both lists (Max: «що мені з цим всим робити?»). «Окремі книжки» = `keepApart` (decisions
  `different`). Check on the test DB: `store.volumeGroups.filter((g) => g.fresh.length)` and `store.numDups`.

## AI passes over the catalog (`web/catalogpasses.js` on `web/aipass.js`)

- A new pass is a def in `catalogpasses.js` (`model` may be `claude-sonnet-5-5` for text readers see). Trial first:
  `curl -s https://chytai.org.ua/agent/ai-trial -H "$H" -H 'content-type: application/json' -d '{"key":"<key>"}'`
  starts 200 (only with Max's OK in the thread), `GET /agent/ai-trial?key=<key>` gives the answers as text. Max looks
  at `/admin/ai/<key>`; the whole catalog is his button there, or `{"key":"<key>","all":true}` from a thread once he
  said so in it (answers in table `ai_answer`, then `def.apply`; a live pass reruns every 6 h for new candidates).
- «З чого почати» on author pages is the pass `author-start`; `server.js authorStart()` reads it.
  A pick names one edition; `authorStart` widens it to the original and its translations (`p.ids`), so hiding or
  re-pairing an edition doesn't drop the book from the block.

## A reader's months (Max 2026-11-24, canvas AU9dirwZUmhH8iYbCmkPjM)

- `entries.read_on` (`readOn`, `YYYY-MM-DD`): Goodreads' «Date Read» on import, today (Kyiv) when a book is newly marked
  read in the current year (`setEntry`); `writeEntry` drops it when it doesn't fall in the entry's `year`. Old rows got
  `updated`'s day once (db.js), exact for Goodreads imports, near for books marked on the site.
- `/@<nick>/stats` (`statsPage` in pages.js, after Max's maxua.com/books): year tabs, the year's covers as one wall
  (newest first, no months: Max «все за рік разом»; a cover's CSS tooltip: title, author, the reader's stars; a series
  read that year is one cover with the count, `foldSeries`, the route gives rows `series`); the side column: the year's numbers, small month columns «По
  місяцях» (only when 80%+ of the year has a month; a number shows on hover or a tap), genres; then «За всі роки»,
  «Жанри» (`genreRows`: a book that is only «художня» goes in the grey line under the rows, Max: it filled them; the
  streamgraph draws only books with a precise genre, a line counts the rest; orange = «Любовні, гумор та інше»), «Оцінки» (`ratingCols`, halves), and last «Жанри по роках» (Max: all years, so at the very
  bottom; `genreStream`: an SVG streamgraph by genre family, `FAMILIES` / `--g-<key>` colours in style.css, no script; each year an HTML
  column over it with a CSS tooltip, shown at once on hover). Linked from the shelf («статистика»). Open
  to guests, noindex. Russian editions have no genres by rule: they fall in «Без жанру».
  The link's picture (Max 2026-11-24): `/og/stats/<nick>.jpg`, «Статистика читання», the name and «За всі роки»
  (`pages.statsAll`) drawn by libvips (`listImage.statsFile`, kept 30 days unused like a list's), in the site's fonts as
  TTF (`web/og-fonts/`, from public/fonts by fontTools: Pango reads no woff2; a font change = convert again).
  The profile /@nick shows the same picture.
- Shelf quick picks (`.shelf-picks`, app.js `filters.pick`): «4,5+», «Українською», the reader's 3 biggest families;
  rows carry `data-fam` and `data-uk`.
- /community «Схожий смак» (readers with most read books in common) was taken out on 2026-12-07 (Max: «давай цей блок
  приберем»): don't bring it back unasked.

## Link pictures (og:image, Max 2026-12-02, canvas QEW2EPy5j66JnzJmPNiU27)

- 1200×630 cards drawn by libvips like a list's (`listimage.js` `CARDS`): /calendar (variant В: «Книжкові події», the
  count of events and cities, the clubs' books fanned on the lists' green; `calendarOg`, 10 min), an event (its head,
  the first book's cover or the day as a tile; `pages.eventOg`), the homepage (ABOUT's words, the first screen's
  covers; `pages.homeOg`), /market (titles a year), /libraries (the count and first covers), /quiz and each quiz and its result (`quizOg` in server.js: the title, `about` and the pool's covers, 3+ covers or none), a book only with readers' ratings or notes and not noindex
  (`bookOg`; the rest keep their cover). Lists and stats keep their own routes; the reader's landing has a static
  `build/landing-og.jpg` (its H1 and lead, a piece of the hero shot with the explanation panel; drawn with Playwright
  from project files `chytai-nonfiction-landing/og/landing-og.html`; a new text = draw it again and bump `?v=` in
  landing.js, since Telegram and Facebook keep a picture by its address).
- Every landing gets its own link picture (Max 2026-12-07: «треба робити для всіх лендінгів, не забувати»): a new
  landing or a landing's new first screen ships with one, the page's own title and words, never an icon alone.
- A page calls `ogUrl(kind, card)` → `/og/c/<letter + hash of the card>.jpg` and passes it as `og` to `layout()`; the
  card waits in memory (3,000) until a network asks, then the file is drawn (calendar, home and market ahead).
  Files in `<covers>/og`: 30 days unused, 200 MB in all, 400 new cards a day (then the page's old picture). A change to
  a drawing: bump `CARD_LOOK`. Try: local site, `curl` the page's og:image, open the JPEG.

## Standing rules (Max)

- A form that mails an address anyone can type (sign-in code, the app's letter) must stop robots (2026-12-09: from
  12-02 a robot posted strangers' addresses to /login, 10–26 code letters a day nobody used, one marked as spam):
  /login takes a signed stamp of when the form was drawn (`auth.formStamp`, 1 s–6 h) plus a hidden `website` field and
  a same-site Origin (`loginRobot` in server.js); the reader's `/api/reader-login/email` and `/api/reader-applink`
  need an Origin (`fromReader`). Refusals are events `login` `robot:<why>`; complaints are `mail_blocked`.

- A private note on a shelf book («для себе», Max 2026-12-08: why he wants it, «хочу переклад»): `entries.memo`, any
  status, only the reader sees it. `store.publicEntry` drops it, so the feed, readersOf and others' shelves never carry
  it; a new place that shows someone's entry to others goes through publicEntry. No letter to Max for it (private).
  MCP: `private_note` on add_books (a book already on the shelf gets it added after its own) and update_book (replaces;
  "" clears), list_my_books gives it back; `note` stays the public one. The site's form takes `memo` on
  `POST /api/entry/:id`. Shown only to its writer (Max 2026-12-08, «Так, усюди»): «Для себе: …» under one's own shelf row
  (`memoLine`, the shelf route strips `memo` for any other viewer and for `?public`), under the status button on the
  book page («змінити» → /me/book), the form's field «Для себе» («Бачите лише ви.»), and in the reader's «Хочу
  прочитати» card (`/api/reader-want` → `memo`, want.js `.r-want-memo`, read-only).
- Chats on /mcp (`web/mcp.js`): Claude.ai and ChatGPT name themselves by their metadata document's URL. When their
  site refuses our server (claude.ai's Cloudflare 403'd Fly from 2026-11-28: «Цей чат не зареєстрований у Chytai»),
  the last good copy, else `KNOWN_CLIENTS`, stands in; a failed fetch is tried again after a minute. Log line
  «mcp: client metadata <url>: …»; a new big chat whose document fails goes into `KNOWN_CLIENTS`.
- A note is the reader's own words (Max 2026-11-30): a chat's label («Recommended by AI», «Порада від ШІ») is never
  saved by the MCP tools and never shown to others (`store.aiNote`, in `publicNote`); the 15 saved before went once
  (meta `fix:ai-notes`). Wished books of one day fold into one feed line, series volumes too (social.js `dayKey`).
- Book titles in readers' notes become links (`store.linkTitles`): exact titles, and a Cyrillic title in another
  case by word stems (`linkForms`: «На схід від Едема», Max 2026-12-15; two words only in quotes); a one-word title at
  a sentence's start never («Звичайна історія …» is no book). Try a change on all production notes before a push.
- No reviews in Russian (Max 2026-11-23): others see a reader's note through `store.publicNote` / `publicEntry`
  (Russian paragraphs out; a Russian note keeps only its Ukrainian or English ones); the writer sees it whole on their
  own shelf. A new place that shows someone's note to others goes through it.
- Never mass-regenerate AI content without Max's OK (daily auto cap 150). A new AI pass: trial of 200 on `/admin/*-trial` first.
- A new kind of thing readers write (a list, a comment, a hand-added book) notifies Max (e-mail and Telegram, with the reader's `/@username`).
- First-party analytics only, no third-party trackers. Log what helps product decisions.
- Every cache or stored file cleans itself up; disk never grows without bound.
- Think about performance and scale for every change; say when something is not optimal.
- Reuse existing designs and components; don't invent a new UI per page.
- A product decision goes into `docs/decisions.md`; a feature readers see gets a line in «Що нового», the site's and the
  reader's apart (Max 2026-12-02: «не змішувати», no «Читалка:» prefix): the site's in `web/updates.md` (/updates and
  the Friday letter's «Нове на сайті»), the reader's in `server/news.md` (its page `news` and, once, the card on top of
  «Мої книжки», localStorage `chytai-news-seen`; the card shows only the parts of a line this device hasn't seen, home.js
  `newsFresh`; `GET /api/news` reads the file itself). ONE line a day in each file
  (Max 2026-12-02): pull main first, and a change on a day that has a line means rewriting that whole line, never
  appending after a comma or a new line (Max 2026-12-13: «переписуй попередні записи теж»): the line stays about as
  short whatever the number of changes, minor ones drop out. Feature names only, no «how it works», no second sentence (Max 2026-10-22/23, 2026-11-29: «словесне
  недержання»); a busy day drops the least of it; never cram every change of the day into its line, skip minor ones and name only
  the few notable features (Max 2026-12-07: «Мінорні зміни можна і треба пропускати»). No small fixes, admin or Max-only experiments. November and before
  stay as they were (a line a feature; the site's November still has the reader's lines).
- Test on production only under a test account, never Max's. No mail to test domains.
- «Статті» (web articles and essays) were taken out on 2026-11-10 and went to Max's blog («не ліпляться вони в
  Читай»): don't bring them back, on the site or in the reader. Their tables were dropped (store.dropArticles); the export is in project files `chytai-articles-export/`.
- Reader «Пояснити» / «Запитати» model (Max, 2026-11-17): «Модель для пояснень» in the reader's settings, only the
  owner sees it, his choice is every reader's (`state.shared.model`). `claude-opus-5-5-fast` = Opus 5.5 in fast mode
  (src/ai.js `speed: "fast"`, 2× price, normal speed on a 429), counted as its own model in costs; fast for Max only,
  other readers get plain Opus 5.5 (the explain route drops `-fast` for them). «Переклад» stays
  on `translateModel` (Sonnet). Compare models on real requests: kept cards are `items` kind `chats` on the reader's
  /agent/sql; the container has no key, so run the script on Max's Mac (Desktop Commander, nvm node 22, key from
  ~/Projects/chytai/.env, `.tmp/model-bench`). 2026-11-17, 12 requests, first word / whole: Opus low 4.5 / 9.8 s,
  Opus fast 1.1 / 3.3 s, Sonnet 0.8 / 5.5 s; Haiku got facts wrong.
- Reader: an explanation put away (its card closed) is a two-line block under the paragraph its passage ends in; a
  tap opens the whole text there and closes it (Max 2026-11-17, like the old articles' inline block; the dotted
  underline before it took every tap on the passage, so «Словничок» words and a selection for a note did nothing).
  Nothing is drawn over the passage. The block is CSS only (`askBlocks` / `askTap` / `askCss` in renderer.js: the
  paragraph's `data-ask` + `::after`): never insert nodes into the book's DOM, every CFI (places, notes, explanations)
  would shift; epub.js `ignoreClass` is too buggy for that. After a layout change call `redrawMarks()`.
- Reader: a book whose own table of contents has one entry («Start», «Початок») gets one from its headings (`ownToc` in
  renderer.js, Max 2026-11-22, variant A of bug report №28): the top level of h1–h3 in each spine file; a number →
  «Розділ N», «***» → «Частина N», capitals → sentence case; short files with only a number and a link (translator's
  notes) → one «Примітки». It replaces `book.navigation.toc`, so the running head and «стор.» follow. `stripScripts`
  keeps `<base>`: epub.js sets it, and every link between files (footnotes) resolves by it (№28).
- Reader: words with a stress mark (U+0301, the free shelf's classics) get soft hyphens (`shyStressed` in renderer.js,
  Max 2026-11-20: a hole in a justified line), since browsers don't hyphenate them; where = the device's own
  hyphenation of the bare word (`breaksOf`). The patched `ePub.CFI` `pathTo` / `toRange` leave those soft hyphens out,
  so CFIs stay as before; text taken from the page drops U+00AD (context.js `clean`, gloss.js `key`). Words of a
  Ukrainian book typed with a Latin look-alike («прозрiнь», «кóпнувши») or an NFD «й» get them too (`plainWord`, Max
  2026-11-24, bot №46: Android's hyphenation gives up on them), only in a chapter with no soft hyphen of its own,
  which then carries `data-shy-odd` on <html> for `shyAt` (there every soft hyphen is ours). So do words joined by a
  no-break space («руки в\u00A0найбруднішому», Max 2026-12-16: a hole in the line before it), since Chromium's
  hyphenation (Android, Linux) gives up on the whole joined run (`GLUE`, `CHUNK`; runs over 60 characters left alone).
  Chromium never hyphenates a paragraph's last word (a hole in the line before it, Max 2026-12-18, bot №11): an empty
  inline-block `p::after` in `typographyCss` makes it a word like any other (CSS only; not on an empty paragraph, a
  picture's or one with an explanation's block).
  The in-book search skips soft hyphens (search.js `findIn`, not epub.js `find`).
  A chapter whose text is Ukrainian in a book that says `ru` (or else) is marked `lang="uk"` (`ukLang`, bot №76/80:
  Android hyphenated it by Russian rules and never broke a word with і/ї/є); then «Переклад» is hidden too (`bookUk`).
- Reader: index.html sets `body[data-theme]` from this device's `chytai-look` at once (inline script after `<body>`):
  before, a dark device showed the light page until the settings loaded (Max 2026-12-07, bot: a white flash). The app
  shell's area behind the page follows the page's `theme` message, else the phone's dark mode, and Android's killed
  page process (`onRenderProcessGone`) gets a fresh WebView (`key`).
- Reader dark theme: a book's own text and box colours give way (`themeCss`, `body *{color:inherit!important}`, bot
  №73); the app's status bar follows the reader's theme (page → shell message `theme`, App.js `barStyle`, bot №77).
- Reader «Читаю зараз» on the site: after 5 minutes of reading a book today (`readBooks`), not on opening it (bot №72).
- Reader home block «Спільнота» (Max 2026-12-13, «книжки, які читають інші»; key `comm`, on by default after «Згадані»):
  the site's `POST /api/reader-community {id, key}` = other readers' «Читаю» from `social.all()` (no «Покинуто», kids'
  shelf, Russian; no noindex reader) and books written into «Щоденник» in 14 days (`diaryRecent`, Max 2026-12-14), newest first, one a book, minus every book on the asker's own shelf, one a reader (the «Читаю» marked last, bot №27); `n` = readers
  with it on «Читаю»; 2 min cache. The reader's `GET /api/community` (2 min per account, a kept part offline). Tiles carry
  the reader's name; a tap = home.js `catalogCard(null, book, lead, who)` with «Читає X» and «Додати в тему» as on a mentioned book's
  card (mentions.js `topicsFor`; the topic shows «Читає X» as its why; no «Читаю паперову», Max 2026-12-14, bot №4)
  (taps `act-comm-*`); «Усі» = the
  site's /community. Only «Читаю» (Max: rated or wanted books would need explaining). `homeBlocks` puts a key new since
  the saved order after its default predecessor.
- Reader offline for the top parts (Max 2026-11-28, «максимально офлайн»; web-bridge.js «The top parts offline»): a
  part's GET goes through `viewed(url)` (kv `view:<url>`, the copy when the server is 3 s late, 0.5 s once offline;
  a late answer fires `chytai:view` and the page's next ask takes it, no second request), a change through
  `write(method, url, body, apply)`: `apply(answer|null)` edits the kept copies (`editView`) and, offline, gives the
  page its answer; the change waits in the IDB queue as type `call` and is sent in order (`chytai:synced` after).
  A part only late (`inTime`, 3 s) uses the copy but says nothing: «Немає з'єднання» and `body.offline` only after a
  request failed or `navigator.onLine` is false (`setOffline(v, slow)`, bot №100).
  The home's blocks draw a part's kept copy at once (`reader.kept(url)`, want.js / scratch.js `warm`, Max 2026-12-13: «Хочу прочитати» came seconds late), then the server's. No `apply` = online only. A topic made offline is `local-…` until the server's id comes (`renamed`, event
  `chytai:renamed`). Suggested books and shelf books are sent with their title (`title`, `dropBooks`), the server goes
  by it (scratch `indexOf`, shelves `change`). `warmViews` fetches the parts, every shelf and their covers 8 s after a
  load, every 6 h. sw.js keeps the site's /t/ covers in `chytai-thumbs` (1,500; /t/ sends ACAO *). Copies: the parts'
  own 60 days, others the last 150; `settings.me` changes = another account, its copies and calls go. A new part:
  its GET through `viewed`, its changes through `write` with an `apply`, a page listener for both events. Try:
  Playwright `launchPersistentContext` + `setOffline(true)`, a browser UA (a headless one gets /t/ redirects).
- Reader: the place in a book follows the newest device (Max 2026-12-07, bot №37, variant А): `u.posAt[path]` = {at,
  dev, from} next to `u.positions` (PUT /api/position takes `at` and `dev`, the page's id in localStorage `chytai-dev`;
  a place sent 2 min+ late that is older than another device's is dropped); `GET /api/position?path`, `/api/book`'s
  `X-Book-Position-From`. Opening at another device's newer place says «Продовжуєте з iPhone: стор. N.» and «← Назад»
  goes to this device's own (kv `here` / `hereAt`; renderer.js `placeFromOther`). A book opened from the device's copy
  because the server slept, or left open while the app was away 15 s+, asks `laterPlace` (web-bridge.js) and moves
  only if the reader is still on that page; meanwhile its place is held (`holding`), not sent. Taps `place-other`,
  `place-back`. Scroll mode keeps the first line on screen even when the top cuts it (renderer.js `topCfi`, caret at the
  top; also the anchor of a resize): epub.js's own start skipped it, and a line ending its paragraph gave the paragraph's
  start, so each resize or reopen moved the place (bot №6, 2026-12-15). The line at the top also stays put when a chapter above it changes
  height (renderer.js `noteAnchor` at every scroll, `keepAnchor` on a view's `resized`): epub.js corrects only for a
  chapter it prepends, so one scrolled past and laid out again taller threw the reader back (bot №13/15, 2026-12-19,
  99% → 92%). Try: a content hook that makes a chapter taller on its next render, then scroll back up into it. A new per-book key goes into posAt's rename / delete lists too.
- Reader «Інтервал» in «Аа» (Max 2026-12-08): a number 1,2–2,2 by 0,1, «− 1,6 +» like the font size (phone-read.js
  `spacingNow`, renderer.js `lineHeight`, the server clamps it); the old words tight / normal / loose still read.
- Reader: how the text looks (theme, font, sizes, spacing, margins, column, page turns) is kept per device
  (`LOOK_KEYS` in `src/renderer/web-bridge.js`); the account's copy only starts a new device (counted `look-new` in
  «Що натискають»: a device that lost its own, bot №35); a key this device never changed stays at its default
  (`LOOK_DEFAULTS`), never the account's (bot №2, 2026-12-14: the iPhone's spacing and sizes came to Android). A new
  look setting goes into both. The font size is per book (`fontSizes`); a text book with none opens at the size of the
  book opened before it on this device (`fontLast`, a look key the server drops) and keeps it (renderer.js
  `adoptFontSize`, Max 2026-12-16); a page-by-page PDF keeps 100%.
- Reader: a reader's own cover (`PUT /api/cover`, the page cuts it to 900 px JPEG; `DELETE` = the file's again) is set in
  «Назва, автор, обкладинка». No letter to Max for it (Max, 2026-11-15).
  «Знайти обкладинку» in the book menu (Max 2026-11-22, variant A; own books only, and only when the book's cover
  picture fails, bug report №30): `GET /api/cover/find?title&author`
  asks the site's `/api/reader-covers` (catalog work + editions, book.ua, Open Library, Google Books; same author;
  12; a day's cache) for signed `/t/` copies (`thumb` 240, `full` 480 px); a tap = `POST /api/cover/pick {path, url}`,
  the reader server fetches only `${WEB_URL}/t/…`. Dialog `#cover-dialog` (home.js `showCovers`), taps `cover-pick`,
  `cover-file`, `cover-reset`.
- Reader «Додати книжку» (Max 2026-11-22, variant C): the empty shelf's buttons (`startHtml`), one line,
  «Як це працює»; no drop box (a file dropped on the page is added). An added book never opens by itself, one or
  many, picked, dropped or ⌘O (Max 2026-12-17): the notice «Додано «…».» with «Відкрити» (web-bridge.js `uploadAll`). «Де ще шукаємо»: a store whose purchases download as files gets a row named by the store
  with «як додати» steps (`shopRow` in src/renderer/home.js: Yakaboo, Book.ua). No store has an API; we never sign
  in to a reader's store account.
  The app is about one's own books and explanations (Max 2026-11-17, before the store release): «Вільна полиця» is
  one row there (opens the shelf under the list), no «Каталог Chytai» row, no «Клуб Chytai» link in the panel; the
  catalog search for paper books and «Про книжку» stay.
- Android's system font size (Max 2026-11-22, bug №24, variant A): the shell sets `textZoom={100}` (the WebView grew
  only the letters: icons, covers and sheets stayed, text overflowed) and injects `app/zoom.js`, which rewrites the
  page's viewport meta to `width = screen / fontScale` with that scale (0.85–1.5): the whole page zooms, as in Chrome
  on Android (411 px at ×1.3 = 316 px; `window.__chytaiZoom`). A page in the app needs a viewport meta. So the reader
  must hold at 274 px: `@media (max-width: 340px)` at the end of style.css, the phone panel `min(318px, 100vw − 56px)`.
  Try: Playwright `isMobile` + `addInitScript(zoomScript(1.5))` (top frame); the old text-only zoom is emulated by
  `html { text-size-adjust: 130% }` in every frame.
- iPhone widget «Читаю зараз» (Max 2026-12-15, variant Б of canvas 1V4Vpo5z6panz1YYtiRoNZ; `app/targets/widget`,
  SwiftUI via `@bacons/apple-targets`, iOS 17+): small (the cover, place, bar), medium (cover, title, author, bar,
  «стор. N з M · P%», «Продовжити»), Lock Screen ring, line and inline. The page sends `{type: "widget", book, cover}`
  (home.js `widgetSync`: the book on screen, else «Читаю зараз»'s first; on a home draw, a page turn a minute apart
  at most, and when the app leaves the screen; only with «/widget» in the app's user agent), App.js `saveWidget`
  keeps it in App Group `group.com.maxua.chytai` ("now" JSON, "cover" base64 JPEG 300 px) and reloads the widget. A
  tap = `chytai://open?book=<path>` → `Shell.open`. Native: iOS runtime `1.5.0` (`ios.runtimeVersion`; Android
  stays on 1.4.0's OTA). `App widget check` (macos runner) compiles the widget on every push that touches it; a new
  TestFlight build = Actions → App build (ios).
- App shell (app/App.js): `menuItems={[]}` hides the system Copy / Paste bar over selections (the reader has its own
  toolbar); on Android it comes back while a text field has the focus (`FIELD_REPORTER`), else nothing could be pasted
  (a reader's sign-in code, 2026-11-17). No overscroll stretch: `overScrollMode="never"` there and
  `overscroll-behavior: none` on the page and the book's scroller. Android's back (also the edge swipe that opens the panel, bug №20; it reaches the page first as our own edge swipe, which a `touchcancel` undoes, №25) asks the page's `window.__chytaiBack()` (home.js):
  it closes what is open, from a book opens the panel over one's books, on «Мої книжки» after a touch at an edge
  (`edgeTouch`, 48 px, 2 s) opens the panel (left) or «Додати книжку» (right) (Max 2026-12-02); `false` = the app goes to the background.
  An App.js change reaches iPhones over the air and Android by a new APK.
- Reader's purpose (Max 2026-11-18): «Level up your reading», reading books that feel too hard. Not in the reader's UI
  any more: minutes («Цей тиждень»: «хвилини не про це»), printing a book, «Дати почитати» links, OPDS in settings
  (links to one book and `/api/opds` / `/api/shares` were taken out on 2026-12-13; only the `/opds/<token>` feed of an address made before still answers). An empty shelf shows `startHtml()` (home.js; under its buttons «Або почніть з класики» offers one book, «Чорна рада» `START_BOOK`, with «Почати читати»: never put in «Мої книжки» by itself, opening it takes it, Max 2026-12-02; its first opening shows the card «Спробуйте · Торкніться підкресленого слова або виділіть речення.», renderer.js `welcomeCheck`, localStorage `chytai:welcome-hint`, taps `act-welcome-open` / `welcome-hint`); its «Як це працює» opens
  page `how` (`howHtml`, one phone screen about paper books, photo `src/renderer/how-paper.jpg`).
  The old hidden screens (Пошук, Клуб, Бібліотека with folders and filters, all notes, «Хочу прочитати», the tab bar, the
  API key field) were taken out of the page on 2026-11-18; library-view.js keeps only the list, adding books
  (`Library.add`) and «Назва, автор, обкладинка». Of their server routes only `/api/club` stays (`/api/wish`, `/api/notes/all`, `/api/library/seen` went on 2026-12-13).
- Reader layout (Max 2026-12-02, back to the layout before 2026-11-28: «фокус читалки на читанні», «Мої книжки» is the
  main page, the rest optional; docs/reader-design.md §4). No tabs at the bottom, no menu on top, no avatar sheet.
  The left panel (`#r-panel`): logo, «Пошук» (`#r-pq`: only one's own, Max 2026-12-17, variant А «Лише моє» of canvas
  RPuJpUGoRRRUYSpmuyHbL5: one's books, notes, explanations, «Згадані книжки» by title or author (search.js kind `mention`, bot №30);
  the free shelf and the catalog only after the row «Шукати «…» в каталозі Chytai» (`.r-pgo`, `pcat-open`, `catOn` until
  the field is empty); words match at a word's start, a word of 1–3 letters only whole, the phrase first, then every word
  in one part, then newest (search.js `wordRx` / `phraseRx` / `score`, home.js `markWords` marks the same; Max 2026-12-17,
  «права на переклад»: «на» lit inside «наскільки»); «/» and ⌘F off a book focus it;
  a paper book's note or question found there opens its page scrolled to it and lit, `Paper.reveal`; nothing of one's own
  = «У ваших книжках і нотатках нічого.» with the rows «Шукати за змістом» (3+ letters, signed in, online; `mean-go`,
  never asked by itself since 2026-12-17: its list jumped in over the results) and «Шукати в каталозі Chytai»; «За змістом» (Max 2026-12-14, variant Б of canvas
  PRPjxwt4tVgjLV1aHubkyS): `POST /api/search/meaning {q, books:[{p,t}]}` = search.js `searchMeaning`, Haiku over
  `meaningCorpus` (notes + explanations, newest first, cached block), up to 8 hits `meaning: true`; 30 a reader a day,
  300 for all (Telegram once), Max none, `{capped:true}` past them; stats day `meaning`; taps `search-meaning`,
  `act-mean-hit`, `act-mean-go`), rows Мої книжки ·
  Хочу прочитати (`r-pnav-want`, page `want`) · Домашня бібліотека (`r-pnav-lib`, page `lib`, owner only) · Згадані книжки
  (`r-pnav-mentions`, page `mentions`, drawn by scratch.js `alone`; its count `#r-n-mentions`, scratch.js `count`, Max 2026-12-03) · Книжкові теми · Щоденник (page `journey`) · Що нового (page `news`) · Адмінка (owner) · Додати книжку (`.r-pnav-add`) · Видалені книжки (was «Кошик», Max 2026-12-13; only when any); the avatar with
  «Налаштування» at its foot (`.r-pme`). A phone: the home header is ☰ (`.r-panel-btn`) · logo · the circled «+»
  (`.r-add-btn`, page `add`); the panel slides in from the left (☰ or an in-app edge swipe), «+» slides «Додати книжку»
  in from the right (`slidePage`; a right-edge swipe on home, a left-edge swipe on add goes back). Other pages have ‹ and
  a title (`.r-head-*`). A computer: the panel always on, the page right of it, no headers (`.r-jh` titles). A book's edge
  swipe and Android's back open the panel over «Мої книжки» (`panelFromBook`). A new page = a panel row, only by Max.
  A trial (Max 2026-12-13, «просто хоум-скрін»; flag `reader-solo`, owner): a phone with the flag has no ☰, panel, «+» or
  edge swipes (`#shell.solo`, home.js `solo()`): the avatar «М» (`.r-hava`, `data-act="me"`) where «+» was opens
  `#me-sheet` (`meSheet`: Пошук, Додати книжку, Що нового, Налаштування, Видалені книжки (only when any), Адмінка: fixed rows,
  a switched-off home block never comes back here, Max 2026-12-13; taps `me-*`); «Пошук» = the panel over the whole screen with only its field and ‹
  (`.r-psolo-back`); with the field empty it is the notes wall (home.js `wallHtml`, `loadNotes`): `GET /api/search/notes`
  (every note, newest first, 3,000; a kept part, `searchNotes` in web-bridge.js), a cover row filtering by book
  (`wall-book`), cards opening the note's place (`wall-note`), «Ще N» (`wall-more`). Android's back from a book goes home without the panel. Try locally: a stub site answering
  `/api/reader-flags` with `{"flags":["reader-solo"]}`.
  The computer (Max 2026-12-07, variant Б «Робочий стіл» of canvas GNFn54ZGYofXaGmzaE6yyK): the same
  `#r-panel` is a 64 px bar on top by CSS (logo, search, «+ Додати книжку»
  `#r-top-add`, the avatar `.r-pme`); the avatar opens the other rows as a menu (home.js `menu()`, `#shell.menu-open`,
  closes on a tap outside, Esc or a page change); the tour rings `.r-top-add`. Its home is `deskHtml` (761 px+): left
  `nowRowHtml` (books opened within 30 days, one row: as many as fit, `fitNow`, Max 2026-12-07; «Продовжити» only under the first, Max 2026-12-10: none on hover) and «Мої книжки» as on the phone; right `.dk-side` cards
  `wantCardHtml` (Want.books), `mentCardHtml` (`Scratch.recentMentions`), `topicsCardHtml` (`Scratch.topicsBrief`),
  the diary (`Diary.card()`), «Усі» = `data-page`; taps `dk-*`. 761–1060 px stacks them.
  «Розмови» (page `talks`, 2026-12-07) were taken out of the reader on 2026-12-13 (Max: «Давай приберемо Розмови»): no
  page, panel row, top-bar link, home block or «М» sheet row. The server keeps `/api/talks*` and items kind `talks` (the
  questions asked with no book); explanations asked there are kept chats and stay in their books. Don't bring it back unasked.
  New readers get «Підсвітка» once (Max 2026-11-30, variant Б of canvas 3aJGKt32e9saut7cLoWUSe; `src/renderer/tour.js`):
  the start screen marks the account `settings.tour = "due"`, the first «Мої книжки» with a book dims the page and rings
  the real «+» (a computer: the top bar's «+ Додати книжку»); any end = `"done"` (never back), so the other device doesn't
  repeat it; a tap on the ring ends it and presses the control. `?tour` shows it anyway. A new hint for newcomers is a
  step there (`STEPS`). Taps `tour-shown`, `act-tour-*` («Функції»).
  «Прибрати з «Читаю зараз»» (Max 2026-12-07; `#bm-nowoff`, home.js `nowOff`): the book menu's first row for a book the
  block shows (`nowPaths`; the phone's hero has a «⋯» in its header, `.r-now-more`, the computer's row a hover «⋯»).
  Settings `nowOff` {path: when} (account, 200 newest); `inNow` = `isReading` and not opened since; opening it brings
  it back. No mark, no site status (Max 2026-12-01: «Покинути це статус на сайті»). Taps `bm-nowoff`, `act-nowoff-undo`.
  The phone's «Читаю зараз» with several books (Max 2026-12-08, variant Р2 of canvas EMY9vPRnQ1xgSKsB143XQU): `nowList`
  (the computer's row too: opened within 30 days, the current one first), up to 8 slides in `.r-now-car`, one whole book a
  swipe (scroll-snap, `scroll-snap-stop: always`, a 40 px gap hides the next one's edge, Max: «не показуємо край»), dots
  `.r-now-pips`. The page's html doesn't depend on the slide shown: `nowSync` (a captured scroll listener, and after each
  `renderHome`) moves the dot and the head «⋯»'s `data-menu`, and scrolls back to the book shown before a redraw (`nowAt`).
  Taps `now-swipe`.
  The pages a home block's «Усі» opens (`mine`, `want`, `mentions`; Max 2026-12-14, «на згаданих майже 300») have a
  search under the title from 13 books (home.js `qField` / `qWords` / `qFits`, `pageQ` per page, reset when the page
  opens anew): the words (title or author, an original's too) show the hits as one list (`Want.found`, scratch.js
  `mentionsHtml`; «Мої книжки» every book whatever the switches, no folders). Typing redraws only `.r-pgq-body`
  (`patchQ`), also when the page is drawn anew meanwhile, so the field keeps the keyboard. No field on the home itself.
  «Мої книжки» (`homePageHtml`) = Читаю зараз · «Мої книжки · N» (`mineHtml`: files and the paper books one reads, minus
  the books «Читаю зараз» shows (Max 2026-12-10; `nowOutOfMine` hides their cards by `nowPaths` after each draw and
  `fitNow`, unless nothing else would show; N and «Папки» stay the whole library), tabs
  with «Паперові», statuses, grid/list): no «Ще читаю» (Max 2026-12-02: «не зайшов»), no library, no
  folding. A guest keeps the one page. On a phone, between the two (Max 2026-12-09, variant А of canvas
  EViGamZi21EQvsc3LBCo7F, a trial): `phoneBlocksHtml` = «Хочу прочитати · N» and «Згадані книжки · N» as cover rows that
  scroll sideways (`.hb-row`, 12 each: `Want.books`, `Scratch.recentMentions`), «Книжкові теми · N» as three rows with
  the topics page's fan (`topicsBrief().fan`), «Усі» in each head; an empty or not yet loaded block isn't drawn (the
  data's arrival draws the home again). Taps `act-hb-*`, `hb-ment`, `hb-topic` («Функції»).
  The home's blocks are the reader's (Max 2026-12-12, 1А + Н1 + Д1 of canvas 8fje34izivLreAThYFzwSw, for all):
  `BLOCKS` in home.js (mine, want, ment, comm, topics, diary, lib (owner), free; `BLOCKS_OFF` = the last two start off; a
  saved `talks` key is dropped;
  a saved `stat` (the old «Статистика») is read and kept as `diary`),
  `homeBlocks()` = settings `home` {order, off} (account; server PATCH keeps known keys; a key the saved order lacks takes
  its default place and state). The phone draws them in that order after «Читаю зараз» (always first): «Мої книжки · N»
  is a cover row too (12, minus `nowPaths`, `keepBook`; Max 2026-12-13, variant А2 of canvas S4K3vHs734htYaBYzxXizy: no line
  under the title, the state a label on the cover like «Паперова», «⋯» a circle in its corner; a mention's tile has no «з «…»»), its «Усі» opens page `mine` (`minePageHtml`: the grid / list /
  folders and the sliders' sheet as the home had them; header `.r-head-k`; a folder opened there goes back to it,
  `backTo`); «Щоденник» = `Diary.block()` (diary.js), «Домашня бібліотека» `Shelves.lib()`, «Вільна полиця» the newest not taken. Grey
  «Налаштувати головну» (`home-set`) at the foot (the computer: under the cards) opens sheet «Головна» (`homeSheet`: ≡
  drag and `home-blk` switches, «Читаю зараз · Завжди зверху» fixed). The computer keeps «Мої книжки» as the grid on the
  left (hidden when switched off); its right cards follow the same order (`deskHtml`: want, ment, comm, topics,
  diary, lib, free cards). A new home block = a key in `BLOCKS`, the server's regex, a phone block and a card.
  The header (Max 2026-12-06, variant В of canvas Ga1ku1V48jBwT7EPu4WSiQ, «одну іконку або лінк замість 8»): «Мої книжки · N»
  and one sliders button (`.r-look-btn`, `mine-look`) whose sheet «Мої книжки» (home.js `lookSheet`; Max 2026-12-07, board Г
  variant А: no filters, «Вигляд» / «Показати» gone) holds Обкладинки · Список · Папки (localStorage `chytai-home-view` grid /
  list / fold; taps `look-home-*`), two switches «Сховати прочитані» and «Лише завантажені» · «Відкриються без інтернету»
  (`chytai-home-hide-read`, `chytai-home-only-here` = "1"; a file on this device, `onDevice`, paper books out; taps
  `look-home-read-on`…), and in «Папки» the folders themselves (`Folders.inline`). A view closes it (Max 2026-12-07), switches and folder taps keep it open. The header
  counts what shows («Мої книжки · 58», `mineLook`); cards carry `g-done` / `g-away` and the switches only hide them. No
  tabs. A folder's page has its own switch (`chytai-folder-view`).
  «Папки» (Max 2026-12-02, variant Б of canvas 8x6c9DMNExYh492FC9Ys3H; for every signed-in reader since 2026-12-07, no flag; `src/renderer/folders.js`,
  `server/folders.js`): the third view (from 6 books, `Folders.can`; Max 2026-12-06): folder tiles (three covers fanned and the name, no counts
  under it, Max 2026-12-03) holding only what the switches let through (`mineLook().keep`), an empty one not drawn; no folders that fill
  themselves and no «Прочитані» tile (Max 2026-12-06); Claude sorts the shelf the first time the view is picked; a folder opens page `folder` (header `.r-head-f`). `POST /api/folders`
  `{mode, books: [{p,t,a}], name}`: `sort` = Sonnet puts the shelf into `n` folders (3–8, first 5, the count in the user message; more than asked =
  a second call «merge them»; no folders yet or «Розкласти заново»), `place` =
  Haiku puts books in no folder into the ones there are, `pick` = Haiku's books for «+ Нова папка»'s words (nothing
  kept); 30 calls a reader a day, 600 for all, Max none; stats day `folders`. Kept as settings `folders` {list: [{id,
  name, books: [paths]}], at, n} (`folders.tidy`: a book in one folder only, 12 folders). In «Папки» the sheet «Мої книжки»
  lists the folders (Max 2026-12-07: «не треба створювати ще одну панель»; `Folders.inline`): ≡ drag, pencil renames, the bin
  deletes («Скасувати» under the list: the notice sits under a dialog), «+ Нова папка» (its own sheet, back to this one),
  «Розкласти заново» (undo in the notice) and «Скільки папок» Менше–Більше (3–8) for it. A folder's page: «N%» on an
  e-book's cover (Max: no blocks «Читаю» / «Решта»), «Прочитана» on read ones, «13 з 19 книжок» when a switch hides some, and the covers / list switch of «Мої книжки» (`Shell.bookGrid`, `viewSwitch`). The book menu's «Перенести в папку» (`#bm-folder`). Taps `act-fd-*`, `fd-move`, `bm-folder`.
  «Домашня бібліотека» (page `lib`, `libPageHtml` → `libHtml`: only `Shelves.lib()`'s books, no statuses; separate from
  «Мої книжки», Max 2026-11-30): «N книжок», «Шукати в бібліотеці» (`libQ`, 13+ books, only hides cards), the whole grid,
  «+ Додати книжки», the link with «Копіювати» (an icon, `Shelves.link()` makes the key once) and a grey line with
  «Налаштування». Friends' libraries are blocks in «Хочу прочитати» (one opened there goes back to it, `Shelves.from()`).
  «Хочу прочитати» (page `want`, `wantHtml`; Max 2026-12-02: no field, a grey «N книжок» under the title): blocks (`Want.blocks(order, off)`): «Хочу
  прочитати» by place (free, buy, rent, libs; an empty one is left out but libs) and each followed friend's library (key
  `f:<owner>:<library>`: its wanted books, «Усі» opens it), then «Налаштування» (was «Налаштувати пошук»; `sourcesHtml` in `#r-sheet`: the
  blocks with ≡ to drag and a switch, settings `sources` {order, off}; the shops / libraries / formats pickers; «Згодом:
  Мої кабінети»). A new place or catalog = a block in want.js `BLOCKS` and a row there.
  «Додати книжку» (page `add`, «+»): no search field since 2026-12-09 (`addStartHtml`: file, paper book, «Як це
  працює», «Де ще шукаємо»: Yakaboo, Book.ua, «Вільна полиця · N» unfolding `freeSection`). The catalog is in the
  panel's «Пошук» (Max 2026-12-09, bot №7, variant А of canvas CM9benx84rXs2c1CzXSYRG; home.js `foundHtml`), since
  2026-12-17 behind its row «Шукати «…» в каталозі Chytai» under one's own results: the free shelf's books not taken,
  «Каталог Chytai» (`askCat` → `catalogFind`, 250 ms after the last letter, at once after the tap, the reader keeps an
  answer 10 min; five rows and «Ще N», a book one has, by title head, left out); none = «Нічого.» and «Сфотографуйте обкладинку». A catalog row opens the
  book's card (`catalogCard`: `Paper.card` with «Хочу прочитати» (mentions.js `data-mn-want`, event `want-added`),
  «Читаю паперову» as text (paper.js `data-pf-add`), `Want.where` from `/api/mentions/card`, the book's page; no price
  line). Taps `act-pcat-open`, `act-psearch-cat`, `act-pcat-all`.
- Reader «Щоденник» (Max 2026-12-13, Г + З3 + С1 of canvas 6RFGyKLcKpBNQDbT8QMRas; in place of «Статистика», «вираховані
  хвилини … фігня»; `src/renderer/diary.js`): the reader writes by hand what they read and how long, a book of theirs or
  any other (a paper book read elsewhere). No part of the day, no pages (Max: the form «атакує ADHD»). Items kind
  `diary`, book "" (`{id, day, min, path | title, author, cover, href, at}`, 5,000 a reader, private): `GET /api/diary`,
  `PUT /api/diary/:id` (the page makes the id, so offline = the same PUT later: web-bridge.js `diaryPut` / `diaryDelete`
  with `apply`; `/api/diary` is a kept part), `DELETE /api/diary/:id` (`store.items.del`). Days are the device's own.
  The page asks `/api/diary` again when the block is drawn a minute after the last ask and when the app comes back on
  screen (Max 2026-12-13: the iPhone showed what was there before the Android's entry).
  E-books read in the reader write themselves (Max 2026-12-13, round 4 of the canvas): `diaryAuto` in server/index.js
  makes, at each GET, one entry a book a day from `days[d].readBooks[acct]` (the active seconds), from 3 minutes, no paper
  books, its `at` = the book's place's time when that is on the same day (the book read last comes first, bot №8); id `a<YYYYMMDD><sha1 of the name, 10>`, `auto: true`, nothing kept. A PUT with that id (changed) is a kept entry
  that wins; a DELETE of it keeps `{id, day, gone}` (GET drops it). The page writes «у Читалці» under such a row, a hand entry its time under the minutes (only on its own day, bot №26); the
  sheet's starting time ignores them (`lastMin`). Under the sheet's book: «Цього тижня: 3 год 43 хв» with that book's days as
  small bars in the same line, no labels, from its first entry of the last 4 weeks (7 days at least) to today (`doneHtml`,
  Max 2026-12-13: «ін лайн»); none this week = no line.
  The home's block (key `diary`; on by default where `stat` was): the week's time in its title («Щоденник · 3 год 25 хв», Monday–Sunday, Max 2026-12-13: «як у інших»; no line under it but
  for an empty week) and a cover
  row: the week's books with their time, then «Читаю зараз» (`Shell.nowBooks`) with «+ записати», last «Інша книжка».
  A cover opens «Записати читання» (#r-sheet, class `dy-sheet`, `.dy-rec`, home.js's sheet handler steps aside): the book
  with «Змінити», one row «− 25 хв +» (5 min a step up to 90, 15 up to 2 h, then 30, shown «2 год 30 хв» from 2 h, Max 2026-12-14; `STEPS` / `stepMin` / `minParts`, the same in web/public/diary.js; the number typed in minutes; starts at the book's last time) and the day
  (a hidden native select over «Сьогодні ▾»: the last 14 days), one «Записати». «Змінити» / «Інша книжка» = «Що читали?»:
  one's books, the catalog (`catalogFind`), «Записати як назву». The notice «Записано: …» has «Скасувати».
  The page (`journey`, panel row «Щоденник», header «+» `.dy-hadd`, a computer's «+ Записати»): the month line, «Цей
  тиждень» bars (Mon–Sun; ‹ ›, a swipe across it and ← → go to earlier weeks back to the first entry's: «Минулий
  тиждень», then «30 листопада – 6 грудня», Max 2026-12-14; a day's bar scrolls to its entries; one scale for all weeks, the longest day of all, so bars don't jump between weeks), the days with their rows (a row = «Змінити запис», «Видалити»), «Раніше», and «Читалка рахує
  сама» this month: explanations, notes, finished, pages from `GET /api/journey` (Max 2026-12-13: keep the counts, drop
  every guessed minute). Under it the old «Статистика»'s «По місяцях» (each month's books as covers, «N книг · M
  прочитано · пояснень · нотаток») and «Книжки · N» (most asked first, a bar of explanations), no minutes (diary.js
  `pastHtml`, Max 2026-12-13: «я б хотів це повернути»). Taps `act-dy-*`.
  `GET /api/journey` stays (explanations from `days[d].users`, per book from `store.items.tally`, finished from
  `u.finished`, seconds from `days[d].readBooks[acct]` and pages): the diary page's foot reads its month; no page shows
  minutes from it any more. Pages a day (Max 2026-12-12, bot №12): `countPages` in server/index.js keeps
  `days[d].pages[acct][book]` from PUT /api/position's `page` / `pages` and a paper book's PATCH `page`: only forward,
  past the furthest page counted (`u.pageRead[name]` {p, t, far, n}), a jump over 20 pages (paper 300; an e-book's place
  sent late: a page per 10 s since the last) counts nothing. Nothing under «Читаю зараз» (Max 2026-12-13).
- Reader «Книжкові теми» (Max 2026-12-05; «Нотатки» 2026-11-30–12-05, «Мої нотатки» 2026-11-28–30; Max 2026-11-25, variant A «Теми» of canvas 66Ec9Ssa7vR6q7qjgKfMUm; was «Scratchpad» 2026-11-23–24):
  a research folder, on the server so phone and computer show the same (Max: «як obsidian/notion в плані кросс-девайсу»).
  Panel after «Згадані книжки» (`r-pnav-scratch`, page `scratch`, `src/renderer/scratch.js`). Topics are listed by the last change
  (`updated`: `touched`, thoughts, books added; newest on top, Max 2026-11-26). The in-book «Нотатки»
  (Зміст · Нотатки · Аа) stay as they are: that book's notes. Three views: the list (Max 2026-12-05, «залишимо тільки
  це»: the field for a topic / author / book / thought with mic and photo, then «Теми»; an entry Opus answered `unclear`
  is a row there with its guesses; no search, no «Думки без теми», no «З книжок»: one's notes and explanations are found
  by the panel's «Пошук»; `GET /api/scratch` → `books` from `store.items.tally` gives a book's counts); a topic (Opus's background, «Обговорення теми» (the thoughts), «Книжки
  по темі» (own + added, not read; the newest added on top: `added` / `wanted` times), «Прочитано» (one line a book, `miniRow`), «Можуть підійти»
  (why in two lines, «+ Додати в тему» · «Не цікаво» as words); Max 2026-11-26, variant A, bot №54/№55); a book (`GET /api/notes/book`: its notes and explanations in short,
  «Перейти» = `Shell.go`, the panel search's opener; one «Тема:» line, a chip per topic with × to take it out, «+ ще» picks another, or «+ Нова тема» with the words typed = `POST /api/scratch` with `book`; Max 2026-11-25, 2026-11-28). Opus (`server/scratch.js`,
  `SYSTEM`, json_schema, effort low) answers kind, title, about, 3–5 books (catalog page and cover by `catalogFind`),
  guesses, `have` (numbers of the reader's own books, from the `lib` list the page sends: `{p, t, a}`, 300 at most)
  and `reply` (to the last «Думка читача», where to dig next). A thought (`POST /api/scratch/:id/thought`) asks the
  whole topic again; `mine` / `notMine` by hand (`PATCH {book, on}`). A topic's own books = `mine` + `have` + suggested
  books the library has, minus `notMine`; another edition counts (title before «, або» / «(» + an author's word).
  Every call names to Opus what the reader did by hand (bot №56): «Читач сам додав у тему» (`mine` + `wanted`) and
  «Читач прибрав з теми» (`notMine`), with the thoughts, `no` and, for «Порадити ще», `seen`.
  «Додати в тему» under a suggested book = `PATCH {wanted: i, on}`: only the topic's «Книжки», never the site's
  shelf (Max 2026-11-25: reading and «Хочу прочитати» have their own pages; no «Відкрити книжку» here either).
  The site's shelf counts too (Max 2026-11-25): `siteShelf` (10 min cache) → the site's `POST /api/reader-shelf`
  (read, reading, want…, 1,000 at most) goes to Opus as «Полиця читача на Chytai» (one cached block with the
  library), Opus picks the topic's (`shelf` → `ai.shelf`) and never suggests a shelf book; `withShelf` moves an older
  answer's suggestion that is on the shelf (marked `onShelf`, indexes kept). «Не цікаво» = `PATCH {no: i}` (`no`
  titles, never suggested again); «Порадити ще» = `POST /ask {more:true}` (`seen` titles); suggestions neither added
  nor declined go to a folded «Раніше радили» (`later`, 30). The list's line: «N книжок по темі · M прочитано · K
  можуть підійти · думки». The search is at the top, under the title (Max 2026-11-29); while it has words the rest is hidden. A book's tap = the topic's card (`topicCard`: Opus's why, «Про
  книжку», «Додати в тему» / «Не цікаво» or «Прибрати з теми», «Хочу прочитати» as on a mentioned book's card
  (Max 2026-11-28: `Mentions.want` fills `#mn-want`; `/api/mentions/card` with `href` asks only the shelf state; filled
  the card's filled button, the topic's «Додати в тему» · «Не цікаво» links under it), the page here; no «Додати в мої книжки»).
  Kept in `accounts/<id>/scratch.json` (500 entries, 100 thoughts each) and `accounts/<id>/scratch/<entry>.jpg` (100
  photos); private, no letter to Max. Caps: 40 Opus calls a reader a day, 400 for all (Telegram once), Max none; stats
  day `scratch`. An entry left `wait` by a deploy is asked again when the page lists it. Locally without a key: a fake
  SDK (`node -r mock.js` that answers the JSON) with the production catalog's GET `/api/reader-find`.
- Reader «Згадані книжки» (Max 2026-11-26, variant А + 1 of canvas Tr7MtCsSnwRHxpKUgyDuTS; `server/mentions.js`,
  `src/renderer/mentions.js`): books named in explanations and in the book's text. Opus writes a work's title as
  `[«Уліссі»](book:Джеймс Джойс|Улісс)` (src/ai.js systemPrompt: text as in the sentence, target author|nominative);
  it also names the book an idea in its answer comes from or is best read in, in that very sentence, 0–2 an answer,
  never a list or a «read more» line (Max 2026-12-13, bot №20, variant А of canvas V4SPsMbR8TjhXasUDsgoS9: Гоббс → «Левіафан»);
  the page turns it into `a.bk` (`Mentions.prep/post` in renderer.js / paper.js `md`), a tap opens the card. A kept
  explanation (`PUT /chats`, paper chats too) without links goes to Haiku (`CHATS_PROMPT`) for `{q, title, author}`;
  `q` = the words as written, linked on the page at render, the stored text never changes. The book's text: Haiku
  reads each bookguide piece (`guide.units`) once for all readers (`TEXT_PROMPT`, `DATA_DIR/mentions/text/<guide key>.json`,
  180 days unused); a title from the text is underlined and kept only when the catalog has that book by its author
  (`mentions.textShown`; Max 2026-12-08, bot id 148, variant Б of canvas Y2UfYySqW1pEcahyhDbfL3: «читають «Апостолів»»
  in a church was a book; `/api/mentions/text` answers `building` while it asks the catalog; older text-only titles that
  fail stay stored, unshown: `mentionShown`); `GET /api/mentions/text?book&href&c` when a chapter opens; the page underlines the first `q` of each
  book with CSS Highlight `bk` (never the DOM), «Налаштування» → «Згадані книжки» Підкреслювати / Ні (`#set-mentions`, `mentions`, per device; out of «Аа» since Max 2026-12-08: «Аа» is only how the text looks). The
  catalog match (`catalogFind`, title start + surname; a title with no author only whole, `fitsTitle`: «біблію» was «Біблія комедії», bot №38) is kept for all in `DATA_DIR/mentions/cat.json` (20k, not found
  asked again after 7 days, and by a card's tap after an hour, `mentions.again`: a book added to the catalog later, Max 2026-12-19; a card whose Cyrillic title found nothing asks Haiku for the English edition once a
  book, `mentions.viaEnglish`, bot №4 2026-12-08). A title still not found gets its original (Max 2026-12-13, bot №17/№21,
  variant Б of canvas KmfRwDUWg3EKMP2MX6brrZ): `mentions.origin` asks Haiku once a title for all (`ORIG_PROMPT`: title,
  author, year, lang, English edition), then a cover by it from the site's `/api/reader-covers` (`mentionCover`, the
  first /t/ copy), kept as `o` on the miss in cat.json (null = Haiku doesn't know); 3 at once, the mentions caps;
  started by the card, by a new title in `keepMentions` and by `/api/mentions` (a few a call). The card shows the
  original (`original` in `/api/mentions/card` and each list entry; lists and home rows take its cover); its English
  edition saves `viaEnglish` and `wantnew` their Haiku call. Then `viaEnglish` (once a title, `en2`) looks in the catalog
  for the original's title, its English edition's, and a Cyrillic book the site's search finds by those titles by the
  same author (`byOriginal`: «Багатство народів» = «Дослідження про природу і причини багатства народів»); a find is the
  card's book for all. `mentionOrigin` runs both in the background. A reader's list = items kind `mentions` per book (`{id, title, author, chats, text, gone}`,
  not in `tally`); `GET /api/mentions[?book]`, the card `GET /api/mentions/card` («Де взяти» from the site's
  `/api/reader-want` with `hrefs`), «Хочу прочитати» `POST /api/mentions/want` (site `/api/reader-wantit`),
  «Прибрати зі згаданих» `DELETE /api/mentions?book&id`. «Додати в тему» on the card (Max 2026-11-28, variant A of canvas
  4NY9k5VDz5rgvscFk2sGwV, bot №87; no «Де взяти» there, №89): a row under «Про книжку», the topics unfold in the card
  (`GET /api/scratch/topics`: names, counts, hand-added books; the last five, a search, «+ Нова тема» = `POST /api/scratch`
  with `mention`), then «Тема: … × + ще». The book goes in as a hand-added book (`PATCH /api/scratch/:id {mention, on}`,
  scratch.js `mention`: an `ai.books` entry with `wanted` and `mention` = the book it was met in, shown «Згадано в «…»»;
  out again = spliced); `run` merges the entry as it is when Opus answers, so a book added meanwhile stays. The same
  row in one's own book's «Про книжку» (Max 2026-12-05; `#ab-topic`, `Mentions.ownTopics`) puts the book in as `mine`
  (`PATCH {book, on}`, as «Нотатки»' book page); both rows are `picker()` in mentions.js, and `/api/scratch/topics` gives
  each topic's `mine` paths. Its own page in the panel (Max 2026-12-02: «не частиною нотатків, а самостійно»): one row a source book (count, first titles, a fan of covers, as a topic's row; Max: «безкінечна сторінка»), a tap opens that book's titles under its title alone, one a row with why it is there as the book's «Ще почитати» (Max 2026-12-03; scratch.js `msrc`, `mwhy`, back by ‹ / Android's back; its head, cover, title and «Продовжити читання», opens that book, `.nx-bookopen`, Max 2026-12-04). The book itself, or another edition of it, is never among its own titles (Max 2026-12-06): `mentions.isSelf` drops it before it is kept, scratch.js `notSelf` hides what older lists hold. The why (`why` on the entry, `mentionWhys` in server/index.js, queued after new titles and when `/api/mentions` sends one lacking it, answer `whys`): the book's «Ще почитати» when it has the same title, else Opus once a title (mentions.js `whys`, `WHY_PROMPT`) from the explanation's paragraph or the text round it, within the mentions caps; no words = `whyTried`, asked again in 7 days. All lists now: `POST /agent/mentions {"whys":true}`;
  «Нотатки» keeps only a book's tab «Книжки». The card from the list shows where the title was met (Max 2026-12-02:
  «як подивитися це пояснення»): `GET /api/mentions/where?book&id` → the explanations naming it (3 newest; only their
  chapter or page, no passage or paragraph: Max 2026-12-14, bot №3) and the text's chapters; the card draws no rows of
  them (Max 2026-12-16: «клікабельне пояснення краще»): «пояснення» / «у тексті» in its «Згадано в …» line are links
  (mentions.js `fromHtml`) to the newest explanation and the first chapter (`Shell.go`: `chat` /
  `paperChat` opens the explanation's card, `text` = the chapter's spine href). Caps $3 a day, $0.5 a reader, Max none; stats day `mentions`. Old
  explanations: `POST /agent/mentions {"run":true}` (`acct` for one), status `GET /agent/mentions` (done once 2026-11-26).
- Reader «Імена й поняття» (the index; «Покажчик» until Max 2026-12-02), «Ще почитати» and others' explanations in the text (Max 2026-12-02, «Усе три» on canvas
  J5QupeJmS1Kn2JE9xj3KmP; `server/readers.js`, `src/renderer/readers.js`): what earlier readers asked about a book helps
  the next one. A book (grouped by «Про книжку»'s text key, a paper book by `paperKey(title, authors)`) with 15+ kept
  explanations (`items.chatCounts()`, kinds `chats` / `paperChats`) is read once by Opus (`readersRun` every 6 h,
  `Readers.due`: again at ×1.2 and +5 after 3 days; ~$0.2–0.7 a book, $5 a day, Telegram once; stats day `readers`;
  a HEAD to its own address every 30 s keeps Fly's autostop from cutting a build; it still keeps `marks`, which nothing shows):
  an index (names, places, terms, ≤8 words, places = chapter labels or pages; the free shelf's «Словничок» names merged
  in by `withNames`); it no longer asks for books the explanations lead to («Ще почитати», Max 2026-12-17: «Вимкни»;
  a rebuild leaves `books` empty, nothing posts them to the site); typed questions pass Haiku first (only shareable ones, rewritten neutral). Kept in
  `DATA_DIR/readers/<key>.json`, 180 days unused. `GET /api/readers?book&at&page` gives only what lies before the
  reader's place (all once finished). The page: an e-book's «Імена й поняття» is the second tab of its «Зміст» (Max 2026-12-05, «Поруч зі змістом»;
  phone-read.js `renderToc` / `tocTab`, `Readers.tab`; tabs only when `Readers.kinds` says there is one, `total` too, even before its first entry; the sheet
  opens on «Зміст»); «Ще почитати» is nowhere in the reader since 2026-12-15 (Max: «давай викинемо»; the build still
  keeps `books`, `readers.js` can draw them, no menu row opens them); the «Нотатки» panel has neither, nor «Про книжку» (Max 2026-12-05, it is in «⋯»).
  A paper book keeps «Імена й поняття» in its «⋯», a sheet in `#rd-dialog` (`Readers.part`; Max
  2026-12-02, not in «Про книжку»), whole: every index entry; the index's sheet keeps one height (`.rd-full`) and its search sticks on top, so a narrowed list doesn't drop it under an iPhone's keyboard. Others' passages tinted
  in the text («Читачі вже питали тут», «Аа» → «Пояснення читачів») were taken out the same day (Max: «Не зайшло мені»):
  don't bring them back. The site's `POST /api/reader-more` (table `reader_more`) gets nothing since 2026-12-17; the book page's
  «Ще почитати» (`moreBlock` in pages.js) is hidden (`SHOW_MORE_READ` in web/server.js, Max 2026-12-02: «Будемо Читалку спочатку»). Status: `curl -s https://app.chytai.org.ua/agent/readers -H "$H"`; build
  now: `POST {"run":true}`. New books paused (Max 2026-12-02, «будемо на цих тестувати»): `READERS_NEW = false`
  in server/index.js, only the 15 built ones are rebuilt as their explanations grow. Paper books (Max 2026-12-04, bot №23, variant В of
  canvas Y7aRdNJMxPkZUKCFd9eeZG): «Імена й поняття · Підготувати» in the paper page's «⋯» (`POST /api/readers/prepare`)
  has Opus write the whole book's index from what it knows of it (`KNOWN` in readers.js, title + author + the site's
  blurb; `{known:false}` = a book it doesn't know), by part («Кн. 2») with `pct`, once a book for all readers
  (`DATA_DIR/readers/known/<paperKey>.json`, ~$0.1–0.4); a paper book's own explanations build from `MIN_PAPER` (5),
  past `READERS_NEW`, and `paperIndex` merges both: pages first, then the part; a novel's parts only up to page / pages
  (paper `pages`, else the catalog's via `/api/reader-about`), all of other books. For every reader since 2026-12-04
  (`PAPER_INDEX_ALL`, Max after Ширер's); caps $5 a day with the rest, 5 a reader. By hand: `POST /agent/readers
  {"known":{"acct","book"}}`, `GET /agent/readers` → `known`, `?key=<paperKey>` = one whole. Trial on Max's Mac: project files `chytai-readers-layer/build/`.
  E-books from their own text (Max 2026-12-03, «Одна дія, з тексту»; for every e-book since 2026-12-05, «Теж для всіх»:
  a selected name the index knows shows its line at once in the selection card (`Readers.lookup`, every word of the selection a word of one entry's name; Max 2026-12-05); the sheet's search matches word starts, names first;
  only what matters to the book (`TEXT_V` 2, 30–80 entries; only the page where an entry first comes up, and only when that place is exact (Max 2026-12-05: «краще без них чим так»): the build finds the name itself in its piece (`firstIn` / `exactFirst` in readers.js: stems, a capitalised word only capitalised, the whole name first; never in the imprint, ISBN / УДК / тираж, Max: «там де тираж і опис від типографії»; else the next listed place), keeps `x` and the words there `q`, and the page finds `q` in the chapter (`PhoneRead.spot` → CFI, `locationFromCfi`; a tap goes there, «← Назад» returns), no `q` = no page; drawn again once the pages are counted, never the chapter; `forReader` passes each place's `pct`, and `#msheet` maps the index's `--r-*` colours to the book's `--m-*`, which the reading screen lacks, a tap goes to `cfiAt(pct)`);
  `indexOnOpen` in server/index.js starts it when a signed-in reader opens one, 3 books a reader a day, 2 at a time, the
  $5 day cap; a foreword is part of the book): Opus reads the whole EPUB once for all its readers (`TEXT` in
  readers.js, `buildText`/`makeText`, `guide.units` pieces numbered, ≤1.4M characters), answers the index only with
  the pieces each entry comes up in (places carry `pct` so a long single file shows no spoilers, `forReader` `pct` =
  `u.progress`; `c` chapter, `pt` part, `chapters(toc)`: «V» of «Частина друга»), kept in
  `DATA_DIR/readers/text/<text key>.json`; `/api/readers` merges it with the explanations' build (`withText`). With it
  the index goes in the book's order (`order: "text"`, Max 2026-12-05: «не за алфавітом, а за порядком появи»): the
  sheet heads each entry's group with the chapter where it first comes up, what lies past the reader's place is left
  out (no spoilers). No «Ще почитати» from the text (Max: it depends on what a reader asks and notes; maybe later, after
  the book is finished, from the reader's own questions). By hand: `POST /agent/readers {"text":{"acct","book"}}` (`"again":true` builds a ready one anew)
  (`readersText`), `{"relabel":{"acct","book","dry"}}` = the kept build's places labelled again from the file's
  contents and made exact again (`seen` = the words round each, `missed` = no page), no model; `GET /agent/readers` → `text`, `?text=<key>` = one whole.
  The index sheet (Max, bot №26): no count line, its search behind a magnifier (`.rd-find`): a field as the first
  control raised Android's keyboard when the sheet opened.
- Reader «Хочу прочитати» (Max 2026-11-24; since 2026-12-02 page `want` from the panel, blocks only; `src/renderer/want.js`): the books on the reader's «Хочу прочитати» shelf on the site, each with where to get it.
  The panel shows their count (`#r-n-want`, Max 2026-11-26): want.js asks `/api/want` once 4 s after a signed-in load.
  `GET /api/want` (signed in; 60 s cache, `?again`) → the site's `POST /api/reader-want {id, key}` (`readerKeyOk`):
  per book `bookYearLine` (Max 2026-12-16, «Він точно не 1606 р»: a Ukrainian translation gives `translator`, from the
  shops' items, ~5% of books, and its Ukrainian edition's `year`, never the original's; the card's line «Автор · пер. … ·
  рік», paper.js; `/api/reader-find` too), `mine` (own file, `readerFileFor`), `free` (free shelf, `freeFileFor`), `online` (openLinks, public-domain
  sources of `freeBooks`, Слухай), `get` (per format the 2 cheapest in stock, no adapted), `rent` (BookFlow). A shelf of
  covers (Max's design B, canvas C4zbe7sBdsPD1z41gChjEj): «У ваших книжках» (own files) / «Вільна полиця» (was «Можна читати зараз»,
  bot №95) / «Купити або напрокат» / «Бібліотеки» /
  «Поки немає» (open, Max 2026-11-25), under a cover «Читати» (opens it) or the lowest price; a tap = `Paper.card(b, {top, foot, noAdd})` with
  «Читати», «Де взяти» (only on this card, Max 2026-12-16; a book already in «Мої книжки» gets «Читати» alone; want.js `whereAll`: friends' libraries, «Онлайн», one line a format with one's own shops first in
  bold, «Шукати», «Напрокат», abroad, «Бібліотека» = only one's branches that hold it, `libNone` unshown as on the site
  since 2026-12-13, then the other language's version; gone 2026-12-07, back 2026-12-16, Max: «насправді це зручно»;
  other cards, the panel search's catalog card too, keep only `Want.where` = «Читати»), «Додати в тему» (mentions.js
  `topicsFor`, Max 2026-12-15, bot №5), the book's page and «Прибрати з «Хочу прочитати»» (`/api/mentions/want {off}` → the site's
  `/api/reader-wantit {off}`: only a book that is only wanted). A mentioned book the catalog lacks gets «Хочу прочитати»
  too, at once (Max 2026-12-02, variant Б of canvas RbrSYKq2KAEpawHYPtWU9c, bot report id 116): `/api/mentions/wantnew`
  keeps it in the account's own list (`userState.wantNew`, ≤100) and in the background asks the site's
  `/api/reader-wantnew` (book.ua's Ukrainian edition, else Google Books / Open Library; source `mention`, 10 a reader a
  day, Max hears of each); not found = Haiku names the English edition (`mentions.english`, once a book) and the site
  is asked with `english` (Google Books / Open Library; the book keeps the asked title and the work's first year,
  `year` from `mentions.origin`: a reprint's own title and year are junk, «Life on the Mississippi (1883), by Mark Twain …», 2016). Found = on the site's shelf, out of the list, the mention's
  catalog match for all (`mentions.remember`); not found = stays (asked again in 7 days, `wantNewRound` hourly).
  `/api/want` adds the list's books as `local`; their card has «Прибрати» (`DELETE /api/mentions/wantnew`). The
  place «Українською немає» (want.js `none`) = books with no Ukrainian version that no other place shows (English
  books of the shelf were shown nowhere before). A card's failure is said in the card (`mn-err`): `showNotice` sits
  under an open `<dialog>`. Every `Paper.card` from elsewhere (want, «Нотатки»,
  «Згадані книжки») keeps «Про книжку» folded and asks the guide only once it is unfolded (Max 2026-11-26), but opens it
  by itself when the guide is made already (Max 2026-12-07; paper.js `peekGuide`, `GET /api/guide?paper=1&peek=1` makes nothing). The other language too (Max 2026-11-24: «іноді я свідомо хочу читати в
  оригіналі»): `abroad` (the book page's Amazon, Google Books, Gutenberg links and a Kobo search for a book not in Ukrainian; no Open
  Library, Max: «це якийсь фейк») and `other`, up to 3
  `twins` (original / Ukrainian translation, never Russian) with their own `get`, `rent`, `abroad`; a translation
  with no original in the catalog gets an Amazon search by `origTitle` + `origAuthor`. The tile's price may be the
  other version's, a plain «299 ₴» (Max 2026-11-25, bot №49, variant B: only a price under a cover, the lowest in a Ukrainian shop of either version, no «від», «укр.», BookFlow or Amazon; none = no caption). The card names only the language over the other version's shops, not its
  title (Max: «тільки конфьюзить»).
  «Бібліотеки» (Max 2026-11-25, «почнемо тільки з Читалки»; the site's book page unchanged): after «Купити або напрокат»,
  empty until the reader picks up to 5 library branches (`#libs-dialog` in want.js: city tabs, a search, checkboxes;
  settings `libraries` = [{lib, branch}], per account). The list: `GET /api/want/libraries` → the site's
  `GET /api/reader-libraries` (`libraries.branchList`: branch names seen 3+ times in `library_cache`, normalized by
  `place()`, an hour's cache). The reader sends the picks as `libs` to `/api/reader-want`; each book gets `lib`
  (`libraries.picked`, from the cache only, state on / held (Kyiv's branches: no loans known) / out / queue) and the answer
  `libs.unchecked`; `libraries.fill` asks the catalogs about missing or old books in the background, one at a time,
  at most half a library's `perHour` (Kyiv 60 of 120; the budget is counted in table `library_budget`, shared with
  the book page's lookups). The page asks again every 30 s while books are unchecked. `library_cache` rows older than
  60 days go once a day (`sweep`). The card's «Бібліотека» row: after the shops in its «Де взяти».
  Kyiv's central library (Max 2026-11-30, «Ми тебе не чекали» at Коніського): only the lending desk («Loan Dep.») counts;
  the stacks' copy («Stock usage Dep.», Книгосховище ВВФ) is a reserve copy and is left out. A copy with readers waiting
  isn't free: the X-server says only `requested` Y/N, the count is the copies page's «В черзі» (`alephQueue`, asked only
  then); `queue` and `due` (first copy back) per branch, «видана до 28.11 і черга з 3 людей» (Max's words; a tile
  only «видана до 28.11», two lines at most; «черга з 3» when no copy is lent). Answers kept a day. Branches and Koha (Черкаси, Ужгород) give no queue.
  Kyiv's children's libraries (Max 2026-12-01, `kyiv-kids`, kind `marcweb`, city «Київ (дитячі)»): the union catalog of
  31 of them at http://books.shevkyivlib.org.ua:8081/ (МАРК-WEB, windows-1251, ґ written as г, no robots.txt; the container's proxy
  can't reach port 8081, Max's built-in browser can). Search = POST `Exe/OPACServlet.exe` (title start + author surname,
  no ISBN index; ~20 s), copies = `Sigla.asp?DocId&DbVal=18467` (per library «Всього» / «В наявності», ~5 s): the 6
  newest matching records (a popular title from Fly: over 40 s, so 90 s allowed). 40 lookups an hour, kept 3 days; the book page waits 8 s for it (`patience`), then the
  answer lands in the cache. Its branches are listed in `branches`, so they can be picked before any book was asked.
  Down when the library has no power.
  «Не обов'язково купувати», /libraries (Max 2026-12-03, «модні або нові книжки можна знайти в бібліотеках»; a landing
  to share: no links to it from other pages, Max; /libraries/kyiv redirects; og card `libraries`):
  covers of books with 2+ readers, first published from 1990 (or no year), on the shelf now at Кониського's lending desk
  or the central children's library (`LIB_FREE`, `libraryFree` in server.js, `libraries.shelfNow` over library_cache,
  answers of 4 days, 10 min cache), most readers first, the shops' lowest paper price under each (no price bar, Max).
  The jobs process asks the libraries again about every such book they hold (`library-free`, hourly, `libraries.fill`:
  half of each library's budget). Max's own list of 500 ₴+ books: project files `chytai-library-pricey/`.
  Adding books: «Додати книжку»'s catalog rows («Хочу прочитати» on the card); the page's own field (bot №59) went with the page
  on 2026-11-29 (`GET /api/want/shelf` stays).
  Each part shows all its books (Max 2026-11-29: no «Усі», one hides or moves a block instead).
  Places (blocks of page `want`; rows in «Пошук» 2026-11-30–12-02): «Безкоштовно на Chytai» (the free shelf's), «В магазинах» (only books a Ukrainian shop sells, Max 2026-11-29; was «Купити або
  напрокат» + «Мої книгарні»: books in one's shops first with that price, «Мої книгарні» in its heading = the picker),
  «BookFlow» (rentals, «є вільна» / «усі в читачів»), «Бібліотеки», «Є в друзів»; «У ваших книжках» and «Поки немає» are gone.
  «Мої книгарні» (Max 2026-11-26, variant A of canvas Ubw9pea9pkEN36tsnPXwRi): above «Купити або напрокат», empty
  until the reader picks up to 5 shops (3 until bot №85) (the same `#libs-dialog`, tabs «Книгарні» / «Видавництва» = shelf kind
  publisher, each with «N з вашого списку»; settings `shops`, names). `/api/reader-want` gives every book and every
  `other` version `stock` = {shop name: [price, url, format]} for each shop row in stock now (withShops: Megogo, Сенс,
  Book.ua, Абук, publishers' own shops), and `shops` = {name: {kind, formats}}; the page picks the reader's itself
  (no extra call). Tile = the lowest price in a picked shop (+ its name when 2+ picked). Yakaboo, «Є», Readeat give no stock. Feeds = online stock, not a shop's own shelf.
- Yakaboo and «Є» (Max 2026-12-02): both behind Cloudflare to servers, so a row «Шукати» links to their own search
  when directlinks.js has no page for the book
  (title before «:»/«(» + author's surname, Ukrainian books only, no price): `pages.shopSearch`, the site's `where`,
  `/api/reader-want` → `search`, want.js `lines`. Feed requests sent by Max (project files `chytai-yakaboo-ye/`).
  A book in Latin letters gets Amazon and Google Books the same way (Max 2026-12-09, `pages.abroadSearch`, the site's
  `where` only): searches in «Шукати», and the book's own Amazon / Google Books links leave «Інше».
- Reader «Домашня бібліотека»: only Max for now (Max 2026-12-02, «поки виключемо для всіх, крім мене»: home.js draws it
  for `settings.owner` only, shelves.js `follows()` gives others no friends' blocks in «Хочу прочитати»; data and routes stay).
  (Max 2026-11-30, variant А of canvas RdT5nANrUni7WkrJKKBoZv; was «Полиці» of 2026-11-28,
  canvas H7RtPE5ytNgCN2uEt22xD7; `server/shelves.js`, `src/renderer/shelves.js`): one unnamed library of paper books an
  account, the second section of «Мої книжки» (home.js `libHtml`). No named shelves: `load()` merges an account's
  shelves into the one most followed (its key stays, the others' keys go into `old` and still open it, their followers
  follow it, each book once, `name` ""), `create()` gives the one there is. `GET /api/shelves` → `lib` {id, about,
  books, link, seen} (+ `mine`, `follows`). Books come from photos of spines (`POST /api/shelves-read` with a JPEG:
  Sonnet, 30 photos a reader a day, 300 for all, Telegram once) or a pasted list (`{text}`: Haiku, 20 a reader a day),
  each title found by `catalogFind` (`match`: the read title's words whole in the found one, and its head or the author
  the same), then a review with ticks (page `shelves`, «Додати в бібліотеку»; back to «Мої книжки»); added books go
  first. Kept in `accounts/<id>/shelves.json`, keys in `DATA_DIR/shelf-keys.json`. The link under the books (sheet «Налаштування
  бібліотеки» for the rest) = `/p/<key>` (on app.chytai.org.ua, `publicOrigin`: the app runs on chytai.fly.dev, so a link a
  reader passes on never takes the request's host) (→ `/?shelf=<key>`; a guest or a messenger's preview gets
  `shelfPreview`: og title «Домашня бібліотека · <name>», the owner's words or «N книжок», then the sign-in, bot №22), seen only by it; under
  it the owner's words for friends (`about`, 1,000 characters, Max 2026-11-28 «чи даю я книжки»; shown on top of the
  library to followers, Russian paragraphs left out, `shelfAbout`; a reader's new words mail + Telegram Max), who
  follows with «Прибрати», «Нове посилання» (drops the old key and `old`). A friend's «Стежити» puts it in their
  «Хочу прочитати» → their block (page `shelves`, «Домашня бібліотека · Макс», their wanted books first); `/api/want` gives
  each book `shelves` (by catalog page, else title head + surname, `shelves.index`), the cover's caption «Макс» and
  «У друзів» first in the card's «Де взяти» (`Shelves.cardRow`). No messages, no contacts: they write each other themselves. Max hears of
  a library's first books and of every follow (`alertOwner`). Stats day `shelves`; AI label `reader:shelves`. Sheets in
  `#shelf-dialog` (styled with `#libs-dialog`); one filled button a sheet («Готово»); «Копіювати» is an icon
  (`.sh-copy`, a tick once copied). A library book's card has no buttons (Max 2026-11-30): «Про книжку», the book's page,
  «Прибрати з бібліотеки»; on a friend's: whose, «Напишіть, щоб позичити», «Хочу прочитати».
  Books the catalog lacked (Max 2026-11-28, «ставити в чергу додавання в каталог»): `shelfFill` in server/index.js, every
  3 min (and 5 s after books are added), sends five of one account's book with no page to the site's
  `POST /api/reader-shelfbooks` (catalog again, also by search with every word whole and the same author; then
  `bookFromOutside`: book.ua's Ukrainian edition, else Google Books / Open Library, a Latin title as an English book;
  no AI), which adds a found one (source `shelf`, 60 a reader / 200 a day, meta `shelfbooks:<day>`; Max hears of other
  readers' new books) and answers page and cover; not found = `q` on the book, asked again in a month (`RETRY_MS`).
  Status: `curl -s https://app.chytai.org.ua/agent/shelf-fill -H "$H"` (counts per account).
  Locally without a key: `ANTHROPIC_BASE_URL` to a server that answers `{"books":[{title,author}]}`.
- «Мої книгарні й бібліотеки» on the site too (Max 2026-11-28, variant C of canvas UfKURsapQDWb2P1VA9XtD5; `web/places.js`):
  one choice for the site and the reader, kept on the site (table `reader_places`: shops by name ≤5, branches {lib,
  branch} ≤5, `at`). Set on /settings/places (tab «Книгарні й бібліотеки»; `back` = the book page «змінити» came from)
  or in the reader's dialog: the reader's PATCH /settings sends it to `POST /api/reader-places` with `placesAt`, and
  `/api/want` sends its copy to `/api/reader-want`, which answers `places`; the newer wins (`places.sync`), a reader's
  old picks came over on its first ask. «Де взяти» (pages.js `where(…, places)`): when one's own shop has the book in
  stock it leads its row in bold, the row's usual two shops after it, nothing folds (Max 2026-11-30: «теж не ховати»); `/api/libraries/:id`
  marks one's own branches `mine`; the libraries row stays last and, when one of theirs holds it, names only those
  (Max 2026-11-30: «не зміщував порядок», no other library, nothing folds for a library); none of theirs has it:
  theirs lent first, bold, «видана до …», the others on a line «Інші: …» (`/api/libraries/:id?mine=1` →
  `{list, mine}`, `libraries.pickedAll`); a library without a copy is never named, own or not (Max 2026-12-13, bot
  №24: «подробно мені пояснює, де немає»); none = no row. No «Ваші: …» line under it (Max, same day: it repeated on
  every page); only a reader who picked nothing gets «Оберіть свої…». One's own shelf: chip «Є у ваших · N»
  (`yoursOf` in server.js, want rows only, libraries from the cache + `libraries.fill`).
- «Формати» (Max 2026-11-28, variant Б of canvas SqmWq3J5cbW2yAgofvw5g7, hotsyk: «шукаю тільки epub»): `formats` in the
  same choice (column `reader_places.formats`, codes paper / epub / pdf / kindle / audio / app, `places.FORMATS`); the
  reader's dialog's third tab and a block on /settings/places; settings `formats` in the reader, synced like the shops.
  An edition row's codes and words (no longer shown after a price in «Де взяти», Max 2026-11-30): `places.codes(e)` / `places.label(e)` («EPUB, PDF», «лише Kindle», «у застосунку»)
  from shelf items' `files` (EPUB, PDF, MOBI…), `kindle`, `app`: Book.ua by GraphQL each refresh (`bookuaFiles`:
  `downloadable_product_links`, a file only when `isDownloadAllowed`; «лише на Kindle» = none allowed, Kindle yes),
  Старий Лев's product detail `ebook_formats`, Гуманітарка's «(електронна версія …)», КСД `app`. A shop that says
  nothing (MEGOGO, Yakaboo) fits no e-format. Own rows (`where`'s `mine`, the reader's `inMine`, `yoursOf`) = in a
  picked shop (or any shop when none) and `places.fits(e, formats)`; `stock` rows are [price, url, kind, codes, label],
  a row in the formats first; `get` shops carry `fmt` and `codes`.
- Reader «Прочитано» at a book's end (Max 2026-11-20, bot report №7): the last page (`bookEnd` in renderer.js: epub.js
  `atEnd` or 100% on pages, the last chapter's bottom in scroll mode; a PDF's last page) marks nothing (Max 2026-12-15:
  the book left «Читаю зараз» at its last pages, «не треба так робити замість читача»; a book at 99–100% stays «Читаю»,
  home.js `isReading`, until «Опублікувати» or «Оцінити книжку» marks it). It asks the site with
  `peek` (`POST /api/library/finished` with `auto` → `/api/reader-read`: href, title, author, status, rating, note;
  nothing changes); `jumped` = the reader has been on under 60% of it (`coverage`: `u.progress[book].cov`, 50 slots of
  2%, filled by `/api/position`; a jump by the contents to the last part, Max 2026-11-28). The card comes every time
  the end is reached (Max 2026-12-02), not once the site has it read with stars or words; in scroll mode or a PDF it comes again
  when the reader leaves the end and comes back while the book has no stars or words (`doneAway`, bot №14). When the catalog has the book, the
  whole screen opens (`#done`: cover, the site's stars, a few words; Max 2026-12-06: no small card, «її непомітно»):
  on pages with a turn past the last page that leaves the page where it was (`doneNext`, wrapped into `rendition.next`;
  the rounded 100% comes a page early), scrolled to the book's bottom or a PDF's last page at once, unless the server
  answers `jumped` (then only the «⋯» → «Оцінити книжку» or a turn past). Only «Опублікувати» changes the
  site (Max: «поки форму не заповнив, на сайті ми нічого не помічаємо»): `POST /api/library/review` → `/api/reader-read`
  with `rating` / `note` = «Прочитано» with them, the same entry as /me/book's form, public. New words from a reader (not
  Max) mail + Telegram Max. Guests get nothing. «Функції»: `done-shown`, `done-open`, `act-done-send`.
- Reader «Пошук у книжці» lives in «Зміст» (Max 2026-12-06, variant А of canvas HjzKtZYiVT6FrYWBno8k7k; no «⋯» row, no
  screen of its own): one field `#ms-q` (`#ms-find`, index.html) above the tabs «Зміст · Імена й поняття». Its words
  (phone-read.js `setFind` → `BookSearch.query`) put the tabs away for `renderFind`: the index's names
  (`Readers.find`, six at most) and the text's matches; search.js keeps the matches' list (`#search-row`,
  `#search-results`) and `#search` is only its hidden home: `park()` moves it back before the sheet is drawn again,
  never `innerHTML` over it. A jump on a phone closes the sheet with `closeSheet(true)` (bar «3 з 12 · Список»);
  any other close ends the search (`BookSearch.close` → `PhoneRead.findReset`). `BookSearch.open` (⌘F, «/», the
  computer's magnifier) = `PhoneRead.openFind`. The index tab has no field of its own (`Readers.tab`).
- Reader pictures (Max 2026-12-06, variants А + Б of canvas U9S8HcbgTR4MAZm8Z3wRPP; `src/renderer/pictures.js`): an
  `<img>` of 200×150+ not in a line of text gets `data-pic=<its index in the file>` (content hook `Pics.mark`), the block
  holding only it (or its `<figure>`) `data-pic-box` (no ⤢ since 2026-12-16, Max: «Без цих кнопок»), its caption `data-pic-cap` (figcaption, a caption
  class, «Фото. …» beside it); CSS `#chytai-pics` from `styleContents` sizes it by `--pic-w` / `--pic-h` on <html>
  (paged: `layout.columnWidth`, the body's padding is round the spread). Attributes only, never a node. A tap
  (`onTouchEnd`, the desktop click, before askTap) opens `#pv`: `scan()` reads every spine file once a book
  (`book.load`, nothing kept, ~0.1 s for 80 files) for the swipe order; the cover (`book.cover`) is left out. Pointer
  events on `#pv-stage` (pinch, pan, swipe, double tap), wheel, keys taken in capture while open (`onKey` and the
  frame's keydown step aside), Android's back closes it. Taps `pic-open`, `pic-zoom`, `pic-next`, `act-pic-*`.
  A file with pictures and no text (cover, title page, a full-page picture; Max 2026-12-16, variant А of canvas
  WftM4sYu8ChSf6M5cxPBgk) gets `data-pic-page` on <html>: each picture's box is `--pic-screen` tall (the viewer, or a
  page) and centres it; a bare <img> gets the room as padding. The height goes on the box, not the body: epub.js sizes
  a scrolled view by its content's range (`textHeight`), so a body's min-height lost the half under the picture.
- The home book menu has no «Позначити прочитаною», «Позначити покинутою» or «Зберегти на телефон» (Max 2026-12-02):
  a tap on the cover opens the book and keeps its file on the device (`openServerBook` → IDB `books`, bounded by
  `keepOnDevice`: 20 books / 300 MB, the most recently opened stay). Don't bring the rows back.
  Marks live in the book's own «⋯» menu instead (Max 2026-12-02; the paper page's «⋯», the e-book's `#m-more` in
  place of the magnifier, desktop `.m-dmore`; home.js `bookMenu(path, at, {inBook})`, `menuIn`): «Про книжку», «Імена й поняття», «Словничок», «Оцінити книжку» (`markRead`; one row for
  both marks, Max 2026-12-03, bot №20: the end-of-book screen with a small «Позначити покинутою» under it, `#done-left`,
  `window.abandonBook`; a book left already has the row «Повернути в «Читаю»»). Reading only (Max 2026-12-02, variant В): no name, cover, folder or
  «Видалити» there, those stay in «Мої книжки»'s menu; «Словничок» with «Підготувати» on its right, no subtitle. «Оцінити книжку» only opens
  the end-of-book screen (`window.showDone`; the site's stars by `GET /api/library/site`, a peek) and marks nothing (Max
  2026-12-05: «Тільки коли заповнюєш форму»): «Опублікувати» marks the book read here and on the site (`/library/review`,
  then `window.bookFinished` redraws); a book the catalog lacks (no form) is marked at once. «Про книжку» has no marks.
  «Зробити непрочитаною» (Max 2026-12-06; `#bm-unread`, home.js `unread`) is a row of a read book in every book menu (the
  book's «⋯», «Мої книжки», a folder): `POST /api/library/finished {done: false}` drops the reader's mark only (the site's
  shelf changes only by «Опублікувати»), the place stays (`u.unfinished`, list field `again`, is kept but no longer
  needed: a book at 99%+ is «Читаю» anyway); the notice «Знято «Прочитано»» has «Повернути». A new per-book key goes
  into both list builders and the rename / delete key lists.
- Reader «Покинуті» (Max 2026-11-30, bot №97; «Позначити покинутою»: the end-of-book screen, and since 2026-12-09 again «Мої книжки»'s and a folder's book menu; «Сховати прочитані» hides left books too, Max 2026-12-09): `POST /api/library/abandoned {path, on}` keeps `u.abandoned[name] = {at, was, now}`; the book leaves «Читаю зараз» and
  the tab «Читаю» for «Покинуті» (shown only when any; home.js `groups.left`). The site's `POST /api/reader-abandon`
  sets «Покинуто» (not over «Прочитано») and drops «Читаю зараз», answering `was` / `now`; `off` with them puts the
  entry back as it was. Read again for 5 minutes (`noteReadingNow`) = `abandoned` goes, the site's reader-now makes it
  «Читаю». Marking it finished clears it too.
- Reader's new version (Max 2026-11-20, «щоб не перезапускати навмання»): sw.js installs it after a deploy and it still
  takes over by itself when the page is hidden; while it waits (`body.update-ready`), Мої книжки shows a filled «● Є нова
  версія» button by the phone header's avatar and at the top of the computer's panel (`.r-upd`, Max's variant A,
  like Chrome: seen at once, never at a page's bottom or only in settings); a tap reloads on the new version. The
  settings keep «Версія від … · Оновити» (`#set-update`: asks the server, waits for the install, reloads). A new version another tab or window took over while this page stayed on screen also shows the button (`stale`; a tap reloads; Max 2026-11-26, a desktop window ran the day before's scripts), and a visible page looks for a new version on focus and every 30 min. Both on `window.chytaiUpdate` in web-bridge.js (`ready`, `apply`, `check`, `version`); sw.js answers
  the message «version» with its hash and `BUILT` (the first start of that hash, `DATA_DIR/sw-versions.json`, so a
  restart serves the same sw.js). Which version a device runs: the page posts `/api/sw-state` 20 s after a load (and sw.js when an install fails); the reader's Fly log has «sw: owner iphone-app now=<hash> [waiting=… | FAILED …]». The page also asks the server's /sw.js itself (`compare`: on load at 20 s, on focus at most every 2 min, «Оновити»):
  WebKit left register() / update() / unregister() unsettled (Playwright's WebKit always; Max's iPhone 2026-11-28:
  «Оновити» did nothing, a restart did), so `reg` comes from getRegistration() too, and a newer server version sets
  `newer` (the button). `bringIn` asks update(), waits 8 s for a waiting worker, else deletes the old worker's cache
  `chytai-<its version>` and reloads: that worker then serves the server's new files (`chytai:fresh` in localStorage
  says which version the page runs). The log line adds `files=`, `server=` and `NO-REG`.
  / answers `X-Reader-Version`: a worker that lacks / in its cache (installed while / was the landing) and gets a page of
  another version empties its cache, so the page's own scripts come with it (2026-12-14: new page, old renderer.js, blank).
  Try locally: change a file in src/renderer, restart the reader, `chytaiUpdate.check()` then `.apply()`, in Chromium
  and in WebKit (recipe above).
- Reader: covers the site sends the reader (`/api/reader-find`, `reader-want`, `reader-shelf`) are its /t/480 copies
  (`readerCover` in web/server.js), never a shop's original: dozens of full-size pictures left Android's WebView
  unpainted (bot №62). A new route that sends covers to the reader uses it. «Згадані книжки»' matches kept before 2026-11-27 with an original
  go out without it and are found again (`mentions.known`, bot №16: the page went black on Android).
- Reader: on a phone every `<dialog>` is a sheet from the bottom edge, and a swipe down closes it (Max 2026-11-26;
  `swipe` in src/renderer/motion.js: only from the sheet's scrolled top, not in a field or a sideways row). A dialog
  must be in index.html when motion.js runs.
- Reader: a button in the notice («Повернути», «Відкрити») goes into `#notice` itself, beside `.notice-text`, never
  inside it (it wrapped onto a line of its own, bot №15); `showNotice` drops the last one. Deleting a thing a tap can
  hit by mistake (a paper book's note, bot №19) gives «Повернути» there and deletes on the server after 8 s.
- Reader: the app's own UI can't be selected (`body` has `user-select: none`, end of `src/renderer/style.css`). Text a
  reader may copy (a new note, answer or field) goes into the list of selectable classes there.

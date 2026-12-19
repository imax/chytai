# The Telegram bot and its two reports (`web/telegram.js`, `web/dailyreport.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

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

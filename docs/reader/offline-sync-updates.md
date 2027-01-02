# Offline parts, place across devices, new versions, covers from the site

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader offline for the top parts (Max 2026-11-28, «максимально офлайн»; web-bridge.js «The top parts offline»): a
  part's GET goes through `viewed(url)` (kv `view:<url>`, the copy when the server is 3 s late, 0.5 s once offline;
  a late answer fires `chytai:view` and the page's next ask takes it, no second request), a change through
  `write(method, url, body, apply)`: `apply(answer|null)` edits the kept copies (`editView`) and, offline, gives the
  page its answer; the change waits in the IDB queue as type `call` and is sent in order (`chytai:synced` after).
  A part only late (`inTime`, 3 s) uses the copy but says nothing: «Немає з'єднання» and `body.offline` only after a
  request failed or `navigator.onLine` is false (`setOffline(v, slow)`, bot №100).
  The home's blocks draw a part's kept copy at once (`reader.kept(url)`, read by home.js `hydrate` before the first draw, home.md «The start without flicker»), then the server's. No `apply` = online only. A topic made offline is `local-…` until the server's id comes (`renamed`, event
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
  because the server was slow (`SLOW_BOOK`, 1.2 s), or left open while the app was away 15 s+, asks `laterPlace` (web-bridge.js) and moves
  only if the reader is still on that page; meanwhile its place is held (`holding`), not sent. Taps `place-other`,
  `place-back`. Scroll mode keeps the first line on screen even when the top cuts it (renderer.js `topCfi`, caret at the
  top; also the anchor of a resize): epub.js's own start skipped it, and a line ending its paragraph gave the paragraph's
  start, so each resize or reopen moved the place (bot №6, 2026-12-15). The line at the top also stays put when a chapter above it changes
  height (renderer.js `noteAnchor` at every scroll, `keepAnchor` on a view's `resized`): epub.js corrects only for a
  chapter it prepends, so one scrolled past and laid out again taller threw the reader back (bot №13/15, 2026-12-19,
  99% → 92%). Try: a content hook that makes a chapter taller on its next render, then scroll back up into it.
  A chapter scrolled past keeps its empty box (`keepAbove`: epub.js's `erase` above is off) and, shown again, its height
  till its fonts are in (`view.tall`): epub.js removed the boxes and set scrollTop back, which an iPhone page gliding
  after a flick ignores, so the text leapt ahead by a front page's height (bot №29, 2026-12-27). Any correction by scrollTop is
  lost while the page glides, so prefer nothing changing height above. Try: ignore scrollTop writes on the container
  while a script scrolls it, and look for text moving more than the scroll. A new per-book key goes into posAt's rename / delete lists too.

- Reader: the page jumping by itself (Max 2026-12-31, «My Early Life»: read at p. 80, opened again at 65). The book is one
  chapter of hundreds of pages, so anything above that changes height moves the place by pages. Three causes, all in renderer.js:
  the kept explanations (64 of them, two lines each under its paragraph) came from the server after the book opened and pushed
  the text down (since 2027-01-02 drawn before the text shows, below; late ones `loadChats` draws at once when the page lies still, `whenStill`, and `settleShift` puts the anchor
  line back by its height inside the chapter, also for late pictures and fonts, `watchShift`); a new font or spacing read the
  place after the relayout (`applyTypography`); a device left open on an old page sent it as a fresh place on any resize or
  opening. Now `savePlace` stamps a place with the time the reader last moved by hand (`readerMoved`); not moved since
  opening = `still: true`, and the server never puts such a place over another device's.
  A move of 2+ pages with no touch in 15 s is counted (`noteJump`, `/api/place-jump`): `docs/ops/production.md`.
  Try: an EPUB with one 1.3 MB chapter, 64 chats answered 2–5 s late by Playwright's `route`, compare the top line.

- Reader: «стор. N» and the kept place stood still while the text scrolled, and the book opened again there (Max 2026-12-31, bot
  №20/21, «My Early Life» again). epub.js's queue had stopped for good: a chapter still loading was loaded a second time by
  a scroll (`manager.update`), or removed by a resize, and the jump waited for an answer that never came; «relocated» waits in the same
  queue. `keepQueue` in renderer.js: one loading a chapter, a removed one answers, a cut jump goes again.
  Try: `rendition.display("x.xhtml")`, `manager.update()` while its view isn't `displayed`, scroll, look at `rendition.q`.

- Reader, page mode: a jump deep into a long chapter landed pages early (Max 2027-01-01: the search panel closed at p. 95, the
  text came back at p. 67). epub.js measured the chapter's frame before our type was in it and stopped the jump at that
  width's last page; `keepQueue`'s `moveTo` lets the frame take its full size first. desk-read.js `layout` measures the page
  only when the panel has finished moving. Try: 1240 px wide, the 1.3 MB chapter, search for a word past 60%, close the panel.
  The same showed a phone in page mode a page 3-7 pages off for a frame or two at every turn of the screen (the `jumps` of
  2027-01-01, a pair there and back within 0.1 s). Turning it also took the text back a page each time: the `resized`
  handler keeps the first place while it is on the page shown. Try: 393x780 to 850x393 and back six times, the top line stays.
  `scrolled()` says how the open book was opened, `wantScroll()` what the settings ask at this width: a phone on its side is
  wider than 760 px, and with «Сторінки» on the phone and «Прокрутка» on the computer it showed halves of two pages.

- Reader's new version (Max 2026-11-20, «щоб не перезапускати навмання»): sw.js installs it after a deploy and it still
  takes over by itself when the page is hidden, unless something is `unsaved()` there (2027-01-01: a half-written note was
  lost): words typed in any field and not sent (a field whose text stays after it was saved needs a `typed.delete`), a file or
  photo being picked, dictation, an explanation or change on its way, `Scratch.unsent` / `Paper.unsent`. While it waits (`body.update-ready`), Мої книжки shows a filled «● Є нова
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

- Notes and paper-book answers draw from the device at once (2026-12-28, «до 10 секунд»): `reader.notesKept(path)` /
  `paperChatsKept(name)` (kv `notes:<path>`, `view:/api/paper/<name>/chats`) first, then the server's list, joined by
  renderer.js `withNewer` (what was added or deleted on the page meanwhile stays so); drawn again only when it differs.
  An e-book's kept explanations the same way since 2027-01-02 (`chatsKept`, kv `view:/api/chats?path=…`, the last
  `VIEW_MAX`), but drawn BEFORE the first page is laid out (`askChats` → `first`, then `rendition.display`): drawn after
  it, their blocks pushed the text down, and in page mode the place went back a page at each opening. No copy on the
  device = it waits for the server's list, at most `CHATS_WAIT` (400 ms). `loadChats` then joins the server's list:
  deleted or continued elsewhere goes or is made again, what was touched here stays. Another account on the device: all
  copies go (`forget`). Try: Playwright `route("**/api/**")` with a 4 s delay, the second opening.
- The reader's machine is always on since 2026-12-28 (fly.toml `min_machines_running = 1`): asleep, it took 4–6 s to wake.

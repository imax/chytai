# Щоденник читання на сайті, /diary (`web/public/diary.js`, `diaryPage` in pages.js)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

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
  entries show «у Читалці». Entries of one book in a row on a day fold into one row with their time in all and
  «4 записи», as in the reader (`runs`, `runHtml`; Max 2026-12-25); a tap shows them under it (`.dy-in`, one line
  each: «записано о 21:05» / «записано 23 грудня» / «у Читалці» and the minutes, no title, Max 2026-12-25), each opens
  «Змінити запис». `toggleRun` changes only those rows and `setMain` keeps the loaded covers: a full redraw blinked. The book read last comes first in its day (`newest`, by `at`). No menu item (Max 2026-12-17), «щоденник» on one's own shelf, og picture `public/diary-og.jpg` (its words = the lead «Читай
  більше зі щоденником.», Max 2026-12-14), the guests' band (`JOIN_PATHS`; ABOUT.band names «щоденник читання»).
  «Що читають інші» (Max 2026-12-14) under both columns: `homeNow(30)` (the homepage's «Читають зараз» over 30 days,
  since 7 gave under 3 books), minus the viewer's own, 6 covers, under 3 = no block.
  Taps blocks `diary`, `diary-days`, `diary-others` (`dy-*` targets in admin.js).
- On a reader's page /@nick (Max 2026-12-14/15, `pages.profileDiary`, headed «Щоденник читання», Max 2026-12-20: plain on a screenshot): the week's time, bars Mon–Sun and the week's
  books with their time (the week before when this one is empty), 6 at most, a book once: summed by its page here, else by title and
  author (Max 2026-12-27). The owner always sees it, with «Бачите лише ви ·
  показувати всім»; others only once the owner chose that (`POST /api/diary/shown {on}`, meta `diary:shown`, events
  `diary` `shown|hidden`): the diary was private. Drawn after the page: `GET /@nick/diary-part` (HTML, "" = none;
  others a 2 min copy), app.js fills `[data-pdiary]` (phone above the shelf, computer in the sidebar). Taps `profile-diary`.

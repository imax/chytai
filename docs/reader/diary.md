# Reader «Щоденник» (`src/renderer/diary.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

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
  books, its `at` = when the book was last read that day (`days[d].readLast`, stats.js; for days before 2026-12-24 its place's time or its last explanation of that day), so the book read last comes first (bot №8); id `a<YYYYMMDD><sha1 of the name, 10>`, `auto: true`, nothing kept. A PUT with that id (changed) is a kept entry
  that wins; a DELETE of it keeps `{id, day, gone}` (GET drops it). The page writes «у Читалці» under such a row, a hand entry its time under the minutes (only on its own day, bot №26); the
  sheet's starting time ignores them (`lastMin`). Under the sheet's book: «Цього тижня: 3 год 43 хв» with that book's days as
  small bars in the same line, no labels, from its first entry of the last 4 weeks (7 days at least) to today (`doneHtml`,
  Max 2026-12-13: «ін лайн»); none this week = no line.
  On the page, entries of one book in a row on a day fold into one row with their time in all and «3 записи» (`runs`,
  `runRow`; Max 2026-12-23, bot №11); a tap shows them under it (`.dy-in`, one line each: when it was written or «у Читалці», and
  the minutes, no title, Max 2026-12-25; `toggleRun` touches only those rows, a redraw blinked the covers), each opens
  «Змінити запис» as before.
  What was heard with «Слухати» is an entry of its own (Max 2027-01-02), `audio: true`, from `days[d].listenBooks`, same 3 minutes:
  the row says «аудіо», the totals show it beside the reading («27 хв · аудіо 15 хв»), the bars and the home's title are reading
  only. The same on the site's /diary and shelf block (there without audio); the giveaway counts a book read and heard in a day once.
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
- The week's bars: every day is «Чт 24», today bold («сьогодні» ran over its neighbours on a narrow phone); the header's
  «+» is drawn 30 px in a 40 px button (Max 2026-12-24, bot №16).

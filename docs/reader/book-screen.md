# The book screen: end of book, search, pictures, book menu, «Покинуті»

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader «Прочитано» at a book's end (Max 2026-11-20, bot report №7): the last page (`bookEnd` in renderer.js: epub.js
  `atEnd` or 100% on pages, the last chapter's bottom in scroll mode; a PDF's last page) marks nothing (Max 2026-12-15:
  the book left «Читаю зараз» at its last pages, «не треба так робити замість читача»; a book at 99–100% stays «Читаю»,
  home.js `isReading`, until «Опублікувати» or «Оцінити книжку» marks it). It asks the site with
  `peek` (`POST /api/library/finished` with `auto` → `/api/reader-read`: href, title, author, status, rating, note;
  nothing changes); `jumped` = the reader has been on under 60% of it (`coverage`: `u.progress[book].cov`, 50 slots of
  2%, filled by `/api/position`; a jump by the contents to the last part, Max 2026-11-28). The card comes every time
  the end is reached (Max 2026-12-02), not once the site has it read with stars or words (`doneRated`); a PDF's comes again
  when the reader leaves the end and comes back while the book has no stars or words (`doneAway`, bot №14). When the catalog has the book, the
  whole screen opens (`#done`: cover, the site's stars, a few words; Max 2026-12-06: no small card, «її непомітно»):
  on pages with a turn past the last page that leaves the page where it was (`doneNext`, wrapped into `rendition.next`;
  the rounded 100% comes a page early), when scrolling with a pull or a new wheel gesture past the last line (`pullPast`,
  `wheelPast` → `donePast`; Max 2026-12-23, bot №7–8: arriving at the bottom opens nothing, the last screen is still to be
  read), on a PDF's last page at once, unless the server
  answers `jumped` (then only the «⋯» → «Оцінити книжку» or a turn past). Only «Опублікувати» changes the
  site (Max: «поки форму не заповнив, на сайті ми нічого не помічаємо»): `POST /api/library/review` → `/api/reader-read`
  with `rating` / `note` = «Прочитано» with them, the same entry as /me/book's form, public. The form fits one screen
  (Max 2026-12-24, bot №15; `@media (max-height: 800px)`, then the cover shrinks), and in scroll mode the book's last
  block has four blank lines after it (`styleContents`). New words from a reader (not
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
  `<img>` of 200×150+ not in a line of text (a `<br>` ends its line: `<p><img/><br/>caption</p>` is a picture) gets `data-pic=<its index in the file>` (content hook `Pics.mark`), the block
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
  A book rated on the site but unread here keeps «Опублікувати» on (`doneUnread`), and after publishing `#done-left` hides
  (Max 2026-12-23, bot №9: the fresh «Прочитано» was gone a second later).
  Words typed on the screen and not published stay on the device (localStorage `chytai:done-drafts`, with the stars, the
  last 20 books; renderer.js `keepDraft`) and come back when it opens again; published or emptied = no draft.
  «Зробити непрочитаною» (Max 2026-12-06; `#bm-unread`, home.js `unread`) is a row of a read book in every book menu (the
  book's «⋯», «Мої книжки», a folder): `POST /api/library/finished {done: false}` drops the reader's mark only (the site's
  shelf changes only by «Опублікувати»), the place stays (`u.unfinished`, list field `again`, is kept but no longer
  needed: a book at 99%+ is «Читаю» anyway); the notice «Знято «Прочитано»» has «Повернути». A new per-book key goes
  into both list builders and the rename / delete key lists.

- Reader «Покинуті» (Max 2026-11-30, bot №97; «Позначити покинутою»: the end-of-book screen, and since 2026-12-09 again «Мої книжки»'s and a folder's book menu, not the home page's, Max 2026-12-23, bot №10; «Сховати прочитані» hides left books too, Max 2026-12-09): `POST /api/library/abandoned {path, on}` keeps `u.abandoned[name] = {at, was, now}`; the book leaves «Читаю зараз» and
  the tab «Читаю» for «Покинуті» (shown only when any; home.js `groups.left`). The site's `POST /api/reader-abandon`
  sets «Покинуто» (not over «Прочитано») and drops «Читаю зараз», answering `was` / `now`; `off` with them puts the
  entry back as it was. Read again for 5 minutes (`noteReadingNow`) = `abandoned` goes, the site's reader-now makes it
  «Читаю». Marking it finished clears it too.

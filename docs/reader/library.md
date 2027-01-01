# Adding books, own covers, «Домашня бібліотека»

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader «Додати книжку» (Max 2026-11-22, variant C): the empty shelf's buttons (`startHtml`), one line,
  «Як це працює»; no drop box (a file dropped on the page is added). An added book never opens by itself, one or
  many, picked, dropped or ⌘O (Max 2026-12-17): the notice «Додано «…».» with «Відкрити» (web-bridge.js `uploadAll`). «Де ще шукаємо»: a store whose purchases download as files gets a row named by the store
  with «як додати» steps (`shopRow` in src/renderer/home.js: Yakaboo, Book.ua). No store has an API; we never sign
  in to a reader's store account.
  The app is about one's own books and explanations (Max 2026-11-17, before the store release): «Вільна полиця» is
  one row there (opens the shelf under the list), no «Каталог Chytai» row, no «Клуб Chytai» link in the panel; the
  catalog search for paper books and «Про книжку» stay.
  A tap on a free-shelf book (the home's block, the shelf, the panel's search: `data-free-card`) opens its card, never
  the text (Max 2027-01-01; home.js `freeCard`): «Додати в мої книжки» (`POST /api/library/take`), then the same button
  is «Читати». Reviews and rating come from `GET /api/mentions/card?free=<file>` (the page by the site's
  `/free-book/<file>`, no Claude call); «Про книжку» is the file's own guide (`paperGuide` with `book`). «Читати» in
  «Хочу прочитати» and «Почати читати» on the start screen still open the book. Taps `act-free-take`, `act-free-read`.
  Any other card of a shelf book (search, «Спільнота», «Читають разом», «Хочу прочитати») has the same button (want.js
  `where`), «Хочу прочитати» under it as text.

- Reader: a reader's own cover (`PUT /api/cover`, the page cuts it to 900 px JPEG; `DELETE` = the file's again) is set in
  «Назва, автор, обкладинка». No letter to Max for it (Max, 2026-11-15).
  «Знайти обкладинку» in the book menu (Max 2026-11-22, variant A; own files and paper books only, and only when the book's cover
  picture fails, bug report №30): `GET /api/cover/find?title&author`
  asks the site's `/api/reader-covers` (catalog work + editions, book.ua, Open Library, Google Books; same author;
  12; a day's cache) for signed `/t/` copies (`thumb` 240, `full` 480 px); a tap = `POST /api/cover/pick {path, url}`,
  the reader server fetches only `${WEB_URL}/t/…`. Dialog `#cover-dialog` (home.js `showCovers`), taps `cover-pick`,
  `cover-file`, `cover-reset`.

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

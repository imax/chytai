# Reader «Хочу прочитати» (`src/renderer/want.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader «Хочу прочитати» (Max 2026-11-24; since 2026-12-02 page `want` from the panel, blocks only; `src/renderer/want.js`): the books on the reader's «Хочу прочитати» shelf on the site, each with where to get it.
  The panel shows their count (`#r-n-want`, Max 2026-11-26): want.js asks `/api/want` once 4 s after a signed-in load.
  `GET /api/want` (signed in; 60 s cache, `?again`) → the site's `POST /api/reader-want {id, key}` (`readerKeyOk`):
  per book `bookYearLine` (Max 2026-12-16, «Він точно не 1606 р»: a Ukrainian translation gives `translator`, from the
  shops' items, ~5% of books, and its Ukrainian edition's `year`, never the original's; the card's line «Автор · пер. … ·
  рік · N стор.», paper.js; `/api/reader-find` too), `mine` (own file, `readerFileFor`), `free` (free shelf, `freeFileFor`), `online` (openLinks, public-domain
  sources of `freeBooks`, Слухай), `get` (per format the 2 cheapest in stock, no adapted), `rent` (BookFlow). A shelf of
  covers (Max's design B, canvas C4zbe7sBdsPD1z41gChjEj): «У ваших книжках» (own files) / «Вільна полиця» (was «Можна читати зараз»,
  bot №95) / «Купити або напрокат» / «Бібліотеки» /
  «Поки немає» (open, Max 2026-11-25), under a cover «Читати» (opens it) or the lowest price; a tap = `Paper.card(b, {top, foot, noAdd})` with
  «Читати», «Де взяти» (folded `buyFold` «Де взяти ›», no price on the row since 2027-01-01, on every book card: «Спільнота»'s and a mentioned book's 2026-12-20, bot №21; this card, the panel search's, a topic's and a friend's library's the same day, Max: «Хочу прочитати… де взяти теж згортати по дефолту», one card everywhere; a topic's and a friend's library's card get it in the `#mn-fold` slot that `Mentions.want` fills; «Читати» under the rows, else «✓ У вашому «Хочу прочитати»» as on a mentioned book's card; a book already in «Мої книжки» gets «Читати» alone; want.js `whereAll`: friends' libraries, «Онлайн», one line a format with one's own shops first in
  bold, «Шукати», «Напрокат», abroad, «Бібліотека» = only one's branches that hold it, `libNone` unshown as on the site
  since 2026-12-13, then the other language's version; gone 2026-12-07, back 2026-12-16, Max: «насправді це зручно»;
  the panel search's catalog card has `Want.where` = «Читати» first, then its status), «Додати в тему» (mentions.js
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
  оригіналі»): `abroad` (the book page's Gutenberg and Standard Ebooks links; Amazon, Google Books and the Kobo search only on the site since 2026-12-27; no Open
  Library, Max: «це якийсь фейк») and `other`, up to 3
  `twins` (original / Ukrainian translation, never Russian) with their own `get`, `rent`, `abroad`; a translation
  with no original in the catalog has none. The tile's price may be the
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

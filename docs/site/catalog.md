# Catalog: covers, publishers, translations, volumes, AI passes

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

## Placeholder covers (`catalogs.placeholderCover`)

- A shop's stand-in for a cover not made yet (Lobster's «imortaly-N»: the original's cover blurred under «Обкладинка
  готується»; Лабораторія's «Book cover coming soon») is dropped when the shelf is built, so the book shows its title
  tile until a later refresh brings the real one (Max 2026-12-07). An announcement (status «анонс») with one is not
  added at all until its real cover comes (Max: «може тоді не додавати такі?», some due «липень 2027»). A new
  shop's stand-in goes into that regex.

## Cut descriptions (`wooBlurb` in catalogs.js)

- Комора's API gives both short and full description cut mid-word with «…» (Max 2027-01-01, «Чому не варто боятися
  фемінізму»): its enrich reads the book page's `single-product-description-text` as `pageDesc`, which replaces a blurb
  ending in «…» when longer. A kept blurb still ending in «…» has its page read again at each refresh.

## Board games (`catalogs.isBoardGame`)

- A shop item called «Настільна гра …» is left out when the shelves are loaded (Max 2026-12-28: MEGOGO's game after
  «Колонія» joined the novel and gave it its box as the cover, and its description).

## The publisher over a book's title (`store.publisherOf`)

- A book page names the publisher, never a format's shop (Max 2026-12-06: Абук, Book.ua sell what others publish): a
  publisher shelf among the editions, else an edition's publisher name (a shelf of ours when the name matches, else plain
  text), else the book's own shop (its exclusive). «Старий Лев»'s shop sells other publishers' books too: its item's
  `edition` names the publisher (bot №20, 2026-12-25: «Темний шлях» is «Стилет і стилос»'s). The «Опис з сайту …» line still names the shelf the text came from.
- «Навчальна книга – Богдан» is shown as «Богдан» everywhere (Max 2026-12-19): the shelf's name in catalogs.js, and
  `catalogs.publisherName` for any spelling of the long name in shops' items (book.ua's `edition`, MEGOGO's brand) and
  in readers' saved «Мої книгарні». A shelf's name comes from its source at load, so a rename shows without a refresh.

## Translation pairs

- A Ukrainian book and its original are paired in `web/seed/matches.json`: `translations` (`[original, uk]`, slugs or
  ids) always stand, even next to another Ukrainian translation; `different` pairs are never linked. Check with
  `store.linkTranslations()` and `store.pairLog` (kept / dropped with tier) on the test DB.
- A Russian edition from a reader's import is paired with the Ukrainian book the same way, `[uk, ru]` (239 pairs,
  2026-12-25). Its reader sees their own row; others get the Ukrainian book on the shelf and in the statistics
  (`othersRows`, server.js), `/book/<ru>` leads there (`store.ukTwin`), and ratings are shared. One with no pair is seen only by its reader; its page is 404 for others. Russian editions are named
  in no series, author page or «Інше видання» (`store.isRu`, `translationsOf`, `cycleOf`).
- A title spelled alike in both languages («Шоша», «Жуй»): `ruIsbn` in store.js calls it Russian by a 978-5 ISBN with no
  Ukrainian one. The language of any book by hand: `matches.json` `edits` `{slug: {"language": "російська"}}`; the key
  is the slug from the address, not the id (2026-12-25: «bytva» was meant for another «Битва» and hid a Ukrainian one).
- Covers were read once on 2026-12-25 with tesseract (`ukr+rus`, free, on a container): the shops' were all right, the
  Russian ones came with readers' imports from Goodreads.
- Google Books gives some ISBNs another book's record. `store.otherTitle` (two Cyrillic titles with no word in common)
  refuses it in `enrich.same`; for books filled before, `wrongGoogle` hides that cover, text, year and pages in `book()`.
- Readeat (`readeat.js` `same`): a search hit needs our author among its authors; with no author on either side only
  the whole title will do, and an ISBN's hit must not have a plainly other title. Before 2026-12-25 seven readers'
  books had another book's cover, text or link («Розвідка: анонімності не існує» an army manual's); fixed once, the
  old rows are in meta `fix:readeat-1225:was`.
- A series the data gets wrong goes in `matches.json` `series`: `{name, uk, books: [ids or slugs in order]}`; it wins
  over Wikidata and Goodreads (`store.linkCycles`). A shop's «series» of one volume gives way to it on the page (`oneOfCycle`, pages.js). Two editions of one book: `merges` `[keep, dup]`.
  A pair joined by mistake: `different` `[id, id]` (shelf ids, one pair for each wrong edition); it wins over a stored
  decision of /admin/dupes too (2026-12-27: the audio and e-book of «Лазарус. Змій» sat on the page of the first «Лазарус»).
- A shop's Ukrainian book whose original no catalog has: `matches.json` `originals` `{title, author, of, published}`;
  the jobs process makes it once as a book (`store.seedOriginals`, meta `originals:seeded`) and pairs the two.
- A Ukrainian edition on sale that no catalog has: `matches.json` `editions` `{title, author, of, cover, yakaboo, isbns,
  pages, published}` (`of`: the original), made and paired the same way; `yakaboo` (its page) goes to `direct:links`.
  For shops whose pages our server can't read
  (Yakaboo and «Є» answer 403), where «Додати» with a link fails.
  Yakaboo's pictures answer our server 403 too: put the cover in `book-covers/` and `covers` (next line).
- Which edition leads a page (cover, text, publisher; `sorted` in `store.linkEditions`): print, then on sale, then one
  printed since 2022 (Max 2026-12-28), then the id. The year is the item's, else another shop's for the same ISBN, else
  ISBN 978-617-8… counts as new; no year at all = not known new. Never volumes or comics; a page settled by hand (an
  edit, `covers`, «Лишити цю», `main`) keeps its edition; a page that is a reader's own book keeps that book's cover.
  A shop feed's row is found through `store.rowOf`, whichever edition leads now.
- A better edition should lead a page that has several (its cover, text, publisher): `matches.json` `main` `[item id]`
  (Max 2026-12-28: Лабораторія's «Про війну» over Фоліо's). A reader's own book with that title still holds the page.
- A cover picked by hand: `matches.json` `covers` `{slug: url}` (`store.pickCovers`, wins over the catalogs'). A picture
  of our own (one from Max's reader, «Троянки» 2026-12-22) goes in `web/public/book-covers/<slug>.jpg`, url
  `https://chytai.org.ua/book-covers/<slug>.jpg` (thumbs fetch it like any other address).

## Volumes of one work (`store.linkEditions`, /admin/volumes)

- Volumes of one work by one author are one page (Max 2026-10-25, «ти її або прочитав або ні»; meta `volumes:on`):
  `volumeWork` («… Том 1», «… (у 2 томах)»); `store.volumeGroups`. Since 2026-12-01 also `volumeWorkMore` («Перший
  том», «1 том», «Т. 3.», «Кн. 1-2», «Part 1»; no workbooks) and `numberedDup` («Трон зі скла. Книга 1» = «Трон зі
  скла», the page keeps the bare name; one name with several numbers = real volumes, left apart; «Книга III» =
  «Книга 3», «Том 21» = «Книга 21»), `store.numDups`. Both only once meta `volumes:more` is on (Max's button «З’єднати
  нові» there; `setVolumesMore`); until then a group folds as before. With both on (since 2026-12-01) the page
  says «Усе з’єднано, робити нічого не треба» and folds both lists (Max: «що мені з цим всим робити?»). «Окремі книжки» = `keepApart` (decisions
  `different`). Check on the test DB: `store.volumeGroups.filter((g) => g.fresh.length)` and `store.numDups`.

## Year

- One year everywhere, site and reader, with no label: the work's first publication, never an edition's (Max 2027-01-02).
  `store.book().published`: the owner's edit, else the import's year as checked by Sonnet (`firstyear`; Haiku guessed wrong years for recent books), else the one it filled in
  (`year`). Imports bring edition years (Google Books) and stray Open Library records. Collected works («Вибрані твори») show none.

## AI passes over the catalog (`web/catalogpasses.js` on `web/aipass.js`)

- A new pass is a def in `catalogpasses.js` (`model` may be `claude-sonnet-5-5` for text readers see). Trial first:
  `curl -s https://chytai.org.ua/agent/ai-trial -H "$H" -H 'content-type: application/json' -d '{"key":"<key>"}'`
  starts 200 (only with Max's OK in the thread), `GET /agent/ai-trial?key=<key>` gives the answers as text. Max looks
  at `/admin/ai/<key>`; the whole catalog is his button there, or `{"key":"<key>","all":true}` from a thread once he
  said so in it (answers in table `ai_answer`, then `def.apply`; a live pass reruns every 6 h for new candidates).
- `coverlang` (Max 2026-12-25): the language printed on the cover of each new book readers bring (from `book_queue`), a few
  cents a month. A Russian cover on a Ukrainian title is hidden; a title spelled alike in both languages makes the book Russian
  (an owner's edit, undone on /admin/book). Each cover is acted on once (meta `coverlang:done`).
  `coverlangall`: the same once over every Cyrillic title (Max 2026-12-25); it only stores answers, read them with `/agent/sql`.
  «ru» counts only when the words copied from the cover are Russian themselves (`ruCover`): over 19,283 covers ($4.35) Haiku said
  «ru» 195 times and was right once («Симон Петлюра», Abuk), so never act on its bare answer.
  A Ukrainian title with an English cover: matches.json `covers`, or `edits` {cover} when the book has an owner's edit of its cover
  (an edit wins over `covers`).
- The author page (`pages.js authorPage`, `/author/:slug` in server.js): four books or fewer are all rows and the works list
  is «Ще не на Chytai»; more get «З чого почати», series and a grid. `authors.matchWorks` ties a Wikidata work to our books,
  also by the name before a colon («Gulag: A History») when it is the author's only one. «Також люблять»: same genre only.
  Collected works, lone volumes and other editions of a shown work fold under «Зібрання й інші видання» from three up
  (never a series volume or the reader's own copy). «Хто читає» is grouped by book; past-only events come last; only a
  note rated 4 or more stands in for a blurb. No «Що кажуть читачі» block (taken out 2026-12-24).
- «З чого почати» on author pages is the pass `author-start`; `server.js authorStart()` reads it.
  A pick names one edition; `authorStart` widens it to the original and its translations (`p.ids`), so hiding or
  re-pairing an edition doesn't drop the book from the block.
- `parallel` (Max 2026-12-28): «Читати паралельно» on the page of a non-fiction book whose first genre is історія, війна or суспільство (`PARALLEL_GENRES`), under «Що кажуть про книжку» and in place of «Також
  сподобалось» / «Схожі книжки»: the same event or question from another side, one line on why each book is here. Sonnet
  names up to 14 from what it knows, only those `findWork` finds in the catalog stay; `web/parallel.js` shows two to
  six. For everyone since 2026-12-28; the pass reruns every 6 h for new books.
  A book without a set of its own that stands in others' (a novel, a memoir) lists those sets as «У списках» does, under
  «Що кажуть про книжку» («У добірках»): up to six, the title of the book the set was made for, a stack of covers and three
  more titles; a tap goes to that book's block (`#parallel`). «Також сподобалось» stays there. No Claude call for it.

- А-БА-БА-ГА-ЛА-МА-ГА's titles on MEGOGO Books start with the author («Жадан: Динамо Харків»): `noAuthor` in store.js
  takes it off when the shelf loads, so the book joins its other editions (2026-12-29).
- An original title is shown without its Chinese, Japanese or Korean part (`readableAlt` in pages.js, Max 2026-12-29).

# Reader home, panel, layout, «Мої книжки», folders

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader's purpose (Max 2026-11-18): «Level up your reading», reading books that feel too hard. Not in the reader's UI
  any more: minutes («Цей тиждень»: «хвилини не про це»), printing a book, «Дати почитати» links, OPDS in settings
  (links to one book and `/api/opds` / `/api/shares` were taken out on 2026-12-13; only the `/opds/<token>` feed of an address made before still answers). An empty shelf shows `startHtml()` (home.js; under its buttons «Або почніть з класики» offers one book, «Чорна рада» `START_BOOK`, with «Почати читати»: never put in «Мої книжки» by itself, opening it takes it, Max 2026-12-02; its first opening shows the card «Спробуйте · Торкніться підкресленого слова або виділіть речення.», renderer.js `welcomeCheck`, localStorage `chytai:welcome-hint`, taps `act-welcome-open` / `welcome-hint`); a reader with books on their shelf on the site
  gets «Ваша полиця на сайті: N книжок →» under the intro (2026-12-27, `siteShelfHtml`, `GET /api/site-shelf` → the site's
  `POST /api/reader-shelf`; the link is `/me`, tap `act-start-site`), nobody else sees a change; its «Як це працює» opens
  page `how` (`howHtml`, one phone screen about paper books, photo `src/renderer/how-paper.jpg`).
  The old hidden screens (Пошук, Клуб, Бібліотека with folders and filters, all notes, «Хочу прочитати», the tab bar, the
  API key field) were taken out of the page on 2026-11-18; library-view.js keeps only the list, adding books
  (`Library.add`) and «Назва, автор, обкладинка». Of their server routes only `/api/club` stays (`/api/wish`, `/api/notes/all`, `/api/library/seen` went on 2026-12-13).

- Reader layout (Max 2026-12-02, back to the layout before 2026-11-28: «фокус читалки на читанні», «Мої книжки» is the
  main page, the rest optional; docs/reader-design.md §4). No tabs at the bottom, no menu on top, no avatar sheet.
  On a computer the results lie over the page: a pick (or a click past them) puts them away (`foundShow`, class `away`),
  the words stay and a click on the field brings them back. Before 2026-12-30 they stayed, and a paper book's note or
  explanation opened under them unseen (Max: «Ці нотатки не клікабельні»). A mentioned book's card keeps them.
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
  «Лише головна» (Max 2026-12-13 as a trial, «просто хоум-скрін»; for every signed-in reader since 2026-12-20, «Включай на
  всіх», no flag; a guest keeps the panel): a phone has no ☰, panel, «+» or
  edge swipes (`#shell.solo`, home.js `solo()`): the avatar «М» (`.r-hava`, `data-act="me"`) where «+» was opens
  `#me-sheet` (`meSheet`: Пошук, Додати книжку, Що нового, Налаштування, Видалені книжки (only when any), Адмінка: fixed rows,
  a switched-off home block never comes back here, Max 2026-12-13; taps `me-*`); «Пошук» = the panel over the whole screen with only its field and ‹
  (`.r-psolo-back`); with the field empty it is the notes wall (home.js `wallHtml`, `loadNotes`): `GET /api/search/notes`
  (every note, newest first, 3,000; a kept part, `searchNotes` in web-bridge.js), a cover row filtering by book
  (`wall-book`), cards opening the note's place (`wall-note`), «Ще N» (`wall-more`). Android's back from a book goes home without the panel.
  «Нотатки» (page `notes`, Max 2026-12-21, «не вистачає сторінки зі своїми нотатками»): the same wall as a page of its
  own (`notesPageHtml`, header `.r-head-o`, «Шукати в нотатках» from 13 notes, `qField`), from the «М» sheet's row
  «Нотатки» (`me-notes`, under «Пошук»), the computer's menu (`r-pnav-notes`) and the home block `notes`. Its tabs
  «Нотатки N · Пояснення N» (Max 2027-01-02, for screenshots of explanations without opening the book): every kept
  explanation and question of e-books and paper books, no translations, newest first (`expHtml`, `expCard`,
  `GET /api/search/explanations?q=&book=&n=`, 30 at a time, up to 600; the server searches the passage, questions and answers in
  one pass over the account's kept cards). A tap unfolds a card whole in its place; «Перейти» opens it in the book,
  the icon copies passage, answer and source. The first 30 are kept on the device. Until an answer comes the last list stays and only the ring on the covers moves (`patchNotes`:
  the covers and the cards still there are never drawn anew), an answer is kept for the visit, a page photo has a fixed height (Max 2027-01-02: «Flickering»). No explanations = no tabs. Each card of the wall has «Копіювати» (`wall-copy`, Max
  2026-12-27): quote, thought, «— Автор, «Назва», стор. N» (page only for a paper book; renderer.js `copyNote`,
  `noteCopyText`), so `/api/search/notes` gives whole notes and CSS cuts them on screen. No notes = a line on how to make one.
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
  the real control: a phone's avatar «М» (a guest's «+»), a computer's top bar «+ Додати книжку» (no icon row, Max
  2026-12-20); any end = `"done"` (never back), so the other device doesn't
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
  `renderHome`) moves the dot and the head «⋯»'s `data-menu`, and scrolls back to the book shown before a redraw (`nowAt`). Every slide is as tall
  as the tallest, its row centres the cover in the spare pixels (CSS only; Max 2026-12-22, bot №2: a height per book made
  the page jump while swiping; 2026-12-20: no gap under a short title's button).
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
  `BLOCKS` in home.js (mine, want, ment, notes, comm, topics, diary, lib (owner), free; `BLOCKS_OFF` = the last two start off; a
  saved `talks` key is dropped;
  a saved `stat` (the old «Статистика») is read and kept as `diary`),
  `homeBlocks()` = settings `home` {order, off} (account; server PATCH keeps known keys; a key the saved order lacks takes
  its default place and state). The phone draws them in that order after «Читаю зараз» (always first): «Мої книжки · N»
  is a cover row too (12, minus `nowPaths`, `keepBook`; Max 2026-12-13, variant А2 of canvas S4K3vHs734htYaBYzxXizy: no line
  under the title, the state a label on the cover like «Паперова», «⋯» a circle in its corner; a mention's tile has no «з «…»»), its «Усі» opens page `mine` (`minePageHtml`: the grid / list /
  folders and the sliders' sheet as the home had them; header `.r-head-k`; a folder opened there goes back to it,
  `backTo`); «Щоденник» = `Diary.block()` (diary.js), «Домашня бібліотека» `Shelves.lib()`, «Вільна полиця» the newest not taken. Grey
  «Нотатки · N» (Max 2026-12-21, variant В of canvas 18UFgwz1hAjDrVbqJC5Aen, «по стилю вписується до інших блоків»): the
  books with notes, the latest noted first, a cover row with «N нотаток» under each; the computer's card four covers
  across with the count in a dark circle (`.nv-cov`); a tap = page `notes` on that book's notes (`notes-book`). Its data
  is `GET /api/search/notes` once (`loadNotes`), again from `homeFresh` (60 s apart); no notes = no block.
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
  Haiku puts books in no folder into the ones there are (no thinking: it cut the answer and every new book fell into the first folder, Max 2027-01-02; one it doesn't answer goes to its author's folder or waits, never the first; books go with their language, and a folder of a country's writing takes only its writers, not translations), `pick` = Haiku's books for «+ Нова папка»'s words (nothing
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
  blocks with ≡ to drag and a switch, settings `sources` {order, off}; the shops / libraries pickers; «Згодом:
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

- Reader «Читаю зараз» on the site: after 5 minutes of reading a book today (`readBooks`), not on opening it (bot №72).

- Reader home block «Спільнота» (Max 2027-01-01: new reviews in place of others' «Читаю» of 2026-12-13; key `comm`, on by
  default after «Щоденник», before «Хочу прочитати»; a saved order stays as the reader left it): the site's `POST /api/reader-community {id, key}` → `{ reviews, home, follows }` from
  `social.all()` (`communityReviews`, 2 min cache): others' notes, newest first, 40 of everyone's and 40 of those one
  follows (`f`; `old` = only for that tab), plain text (`reviewText`: no markdown; a note that names spoilers or has
  Goodreads' markup is left out, so is a note on a wanted book and a noindex reader). `home` = indexes for the home, one
  a reader, Ukrainian, 40+ characters. `at` only for a review written here. The reader's `GET /api/community` (2 min
  per account, a kept part offline). Home: three rows (`commRow`), «Усі» = the page `comm` with tabs «Усі відгуки» /
  «За ким стежу» (only for one who follows somebody). A tap = `catalogCard(null, r, r, …)` with that review on top.
- «Відгуки» (no count on the row) on every catalog book's card (Max 2027-01-01; mentions.js `reviewsHtml`, `rated`): folded above «Де взяти», three and «Ще N»; the one tapped in «Спільнота» is first; no
  reviews = no row; «★ 4,6 · 17 оцінок» under the title. Data: `/api/reader-want` with `hrefs` adds `reviews` (20 at
  most, without one's own) and `rated`. Taps `act-reviews-*`, `act-comm-*`.
- A card is drawn whole (Max 2027-01-01, «прибрати або зменшити flickering»): every opening goes through paper.js
  `whole(ask, first, full, own)`. The card waits for the site's answer and its covers, half a second at most (an open
  card changing to another book's stays 1.5 s), the cover tapped is dimmed (`.card-going`); a late answer comes in with
  the height gliding. A new kind of book card: use `whole`, never draw first and fill in later. The reader's topics are
  kept between cards (mentions.js `topicsNow`), so the chips don't pop in.
- «Читають разом» at the very bottom of the card, always seen (Max 2027-01-01; mentions.js `near`, drawn by `rated`): `near`
  of the same answer (web/server.js `nearOf`), what this book's readers have read too (`social.together`, docs/recommendations.md), up to six, without what the reader
  has read; too little overlap = nothing. The card's only block of books (Max: «не хочу два»). A tap = that book's card in the same sheet.
- «Моя полиця ↗», first in the «М» sheet and the avatar's menu (Max 2027-01-01): `<site>/me`, signed in there by the link itself
  (web-bridge.js «Links to the site»). The shelf isn't drawn in the reader for now.
  `homeBlocks` puts a key new since
  the saved order after its default predecessor.
- The start without flicker (Max 2027-01-01, «чи можна позбутися цього flickering?»: blocks came one by one and pushed
  the rest down, each draw made every cover anew, the one on top turned into its stand-in and back). home.js:
  - `early`: the home is drawn whole from the device's copies (`reader.keptStart`: settings and library; `hydrate`: each
    part's `kept()`), before the server answers anything. Not with an address that asks for something (`?open`, `?admin`),
    a guest, an empty library or a book coming back on screen. Settings that come later don't send a reader back home.
  - `firstCovers`: the first screen's covers are loaded before the skeleton gives way, 250 ms at most. The skeleton itself
    fades in only after 350 ms, its header is the signed-in one (localStorage `chytai-ava`, index.html).
  - `waitRow` / `waitCard`: a block whose answer never came to this device holds its place. A new block needs a `kept()`
    in `hydrate` and a way to say it still waits.
  - `put` / `blocks`: a draw of the home changes only the blocks whose html differs, pictures already loaded are moved
    into the new block, a row keeps its sideways scroll. `homeHtml = ""` doesn't rebuild an unchanged block any more.
  - `soon`: in the first 8 s answers close together are drawn at once (`Shell.render` / `rerender`).
  - A cover still loading is a block of the page's colour; «no cover» (404) is remembered (`chytai-no-cover`).
  - The card «Нове в Читалці» comes the next time the home opens, never into one already on screen.
  - Signing out, or another account on the device, clears the kept settings and library.
  Try: a proxy that delays each part differently, log the sections' tops and the covers on every frame.
- The other pages, the panel's search and a page's search (Max 2027-01-02, «де ще може бути мерехтіння»): drawn anew whole when
  something changed, but a picture already loaded moves into its place in the new html (home.js `redrawn`, `keepPics`, `PICS`).
  Draw a page's list with `redrawn(el, html)`, not `el.innerHTML = html`; a new kind of picture goes into `PICS`.

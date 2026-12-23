# Reader «Імена й поняття» (`server/readers.js`, `src/renderer/readers.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader «Імена й поняття» (the index; «Покажчик» until Max 2026-12-02), «Ще почитати» and others' explanations in the text (Max 2026-12-02, «Усе три» on canvas
  J5QupeJmS1Kn2JE9xj3KmP; `server/readers.js`, `src/renderer/readers.js`): what earlier readers asked about a book helps
  the next one. A book (grouped by «Про книжку»'s text key, a paper book by `paperKey(title, authors)`) with 15+ kept
  explanations (`items.chatCounts()`, kinds `chats` / `paperChats`) is read once by Opus (`readersRun` every 6 h,
  `Readers.due`: again at ×1.2 and +5 after 3 days; ~$0.2–0.7 a book, $5 a day, Telegram once; stats day `readers`;
  a HEAD to its own address every 30 s keeps Fly's autostop from cutting a build; it still keeps `marks`, which nothing shows):
  an index (names, places, terms, ≤8 words, places = chapter labels or pages; the free shelf's «Словничок» names merged
  in by `withNames`); it no longer asks for books the explanations lead to («Ще почитати», Max 2026-12-17: «Вимкни»;
  a rebuild leaves `books` empty, nothing posts them to the site); typed questions pass Haiku first (only shareable ones, rewritten neutral). Kept in
  `DATA_DIR/readers/<key>.json`, 180 days unused. `GET /api/readers?book&at&page` gives `index`, what lies before the
  reader's place (all once finished), and `later`, the rest at each entry's first place (Max, bot №19, 2026-12-20,
  then «давай всі ховати»): the whole list, `index` and `later`, comes blurred (`inert`) under a card «Обережно, можуть
  бути спойлери» · «Показати» (`laterHtml`); then both as one list in the book's order (`d.full`; a «ви тут» line between went the same day, Max: «мало що дає»); no `later` (finished) = no
  blur; shown once = shown for that book (localStorage `chytai-rd-open`, the last
  100 books; stats `readers-later`). The selection card's `lookup` and the «Зміст» search still know only `index`. Explanations look in the index first (Max 2026-12-20, «Дивись спочатку імена і поняття коли даєш пояснення»: «Форестьє» got a guess while Шарль and Мадлена were there): `indexHere` in server/index.js gives the reader's entries up to the selection's CFI (+2 % of saved progress, all once finished); a selected name with several entries, or one the page's index hasn't loaded, goes to `/api/word` with `book` and `cfi`: one entry = its line, several = Sonnet picks by the sentence from their lines (`INDEX` in word.js, never kept; stats `word-index`); «Пояснити» gets the entries the passage names (`namesIn` in readers.js: the selection first, 10 at most) as `<book_index>` with `NAMES_NOTE` (src/ai.js). The index is Ukrainian, so an English book's entries also keep the name as its text prints it (`orig`, «Том Соєр» / Tom Sawyer; Max 2026-12-22, bot №3: «Sawyer» never met «Том Соєр»): `spellings` in readers.js, Haiku once a book from the text's own capitalised names (`capNames`), a name not in the text dropped; `sp` marks it done, an older index gets it when a reader opens the book (`addSpellings`, `indexOnOpen`). Latin words match only whole; the card then says «Том Соєр, …». The page: an e-book's «Імена й поняття» is the second tab of its «Зміст» (Max 2026-12-05, «Поруч зі змістом»;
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
  sheet heads each entry's group with the chapter where it first comes up, what lies past the reader's place comes in
  the same list, behind the blur above (it was left out until 2026-12-20). No «Ще почитати» from the text (Max: it depends on what a reader asks and notes; maybe later, after
  the book is finished, from the reader's own questions). By hand: `POST /agent/readers {"text":{"acct","book"}}` (`"again":true` builds a ready one anew)
  (`readersText`), `{"relabel":{"acct","book","dry"}}` = the kept build's places labelled again from the file's
  contents and made exact again (`seen` = the words round each, `missed` = no page), no model; `GET /agent/readers` → `text`, `?text=<key>` = one whole.
  The index sheet (Max, bot №26): no count line, its search behind a magnifier (`.rd-find`): a field as the first
  control raised Android's keyboard when the sheet opened.

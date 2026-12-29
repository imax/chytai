# A reader's months, /@nick/stats

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- `entries.read_on` (`readOn`, `YYYY-MM-DD`): Goodreads' «Date Read» on import, today (Kyiv) when a book is newly marked
  read in the current year (`setEntry`); `writeEntry` drops it when it doesn't fall in the entry's `year`. Old rows got
  `updated`'s day once (db.js), exact for Goodreads imports, near for books marked on the site.
- The year of a book marked «Прочитано» (Max 2026-12-25): this year when the book was on the shelf with another status and
  no year came with the tap (`setEntry`; the edit form fills «Рік» itself, app.js), and when it is published from the
  reader with no year here (`/api/reader-read`). A book new to the shelf marked by a tap gets this year too
  (`/api/entry`), changed right beside the stars;
  so do the first stars of a read book without a year, on the shelf and /start too (the year then appears beside them,
  app.js `firstYear`). Not in a chat (/mcp) or an import.
- The shelf (`store.library`) orders a year by `readOn`, the last read on top, then the books with no day in their
  old order (Max 2026-12-19: books finished in December sat under ones finished before).
- `/@<nick>/stats` (`statsPage` in pages.js, after Max's maxua.com/books): year tabs, the year's covers as one wall
  (newest first, no months: Max «все за рік разом»; a cover's CSS tooltip: title, author, the reader's stars; a series
  read that year is one cover with the count, `foldSeries`, the route gives rows `series`); the side column: the year's numbers, small month columns «По
  місяцях» (only when 80%+ of the year has a month; a number shows on hover or a tap), genres; then «За всі роки»,
  «Жанри» (`genreRows`: a book that is only «художня» goes in the grey line under the rows, Max: it filled them; the
  streamgraph draws only books with a precise genre, a line counts the rest; orange = «Любовні, гумор та інше»), «Оцінки» (`ratingCols`, halves), and last «Жанри по роках» (Max: all years, so at the very
  bottom; `genreStream`: an SVG streamgraph by genre family, `FAMILIES` / `--g-<key>` colours in style.css, no script; each year an HTML
  column over it with a CSS tooltip, shown at once on hover). Linked from the shelf («статистика»). Open
  to guests, noindex. Russian editions have no genres by rule: they fall in «Без жанру».
  The link's picture (Max 2026-11-24): `/og/stats/<nick>.jpg`, «Статистика читання», the name and «За всі роки»
  (`pages.statsAll`) drawn by libvips (`listImage.statsFile`, kept 30 days unused like a list's), in the site's fonts as
  TTF (`web/og-fonts/`, from public/fonts by fontTools: Pango reads no woff2; a font change = convert again).
  The profile /@nick shows the same picture.
- Shelf quick picks (`.shelf-picks`, app.js `filters.pick`): «4,5+», «Українською», the reader's 3 biggest families;
  rows carry `data-fam` and `data-uk`.
- `entries.updated` dates an entry in the feed and among a book's reviews: it moves on a new status, the first rating or
  the first review only (store.js `isNews`); any other edit keeps it.
- /community feed (social.js `feed({ shelves: true })`): an import of 10+ books is one line «+N книжок на полиці»; a
  reader's rows of one Kyiv day with one status and no note fold into one line with covers (wishes from 2, the rest
  from 3, `dayKey`). Since 2026-12-22 rated rows fold too (Max: @ternovyi's 19 ratings in a night filled five
  screens; in November he had kept rated rows apart): a line of their own, «оцінено 19 книжок» («19 книжок з оцінкою 4+» when none is under 4, Max), the best rated covers
  first, no stars under them (Max: «забагато зайвого шуму»), the line's `data-rating` is the best one (the «оцінки
  4,5+» filter). A day's line and its «+N →» lead to that tab of the shelf (`?shelf=read`), an import's to the shelf. A lone volume of a series joins the day's line; two or more
  volumes still make a series line. The head says how many readers (those with a rating, `readerList`) and how many
  books have a rating (canonical works, kids' rows out, Max 2026-12-22: «напишемо, скільки у нас книжок з оцінками»),
  `ratedTotals()` in server.js, kept 10 minutes. The same line beside «Читачі радять» on the homepage lived one day
  (2026-12-22–23, Max: «цієї статистики достатньо на сторінці ком'юніті»).
- The feed's verbs (`web/verbs.js`, Max 2026-12-29): a reader picks «Стать» in /settings (`readers.verb_form`: `f`, `m` or
  empty, the default) and their lines say «прочитала», «оцінила 19 книжок на 4+», «додала 190 книжок»
  (or «прочитав»…); one rating stays «оцінка ★★★★★» for everyone (Max); empty = the neutral wording above. Never guessed, not
  shown on its own. No letter speaks to its reader in a gendered form (checked 2026-12-29). Also in the Friday letter's lines
  of followed readers, the Club's mention letter («згадала вас») and an event's «Додала …». A changed name or form is in
  the feed at once (`social.readerChanged`). Admin and the letters to Max stay neutral.
- /community «Схожий смак» (readers with most read books in common) was taken out on 2026-12-07 (Max: «давай цей блок
  приберем»): don't bring it back unasked.
- The star by the name (`web/activestar.js`, Max 2026-12-27): on the shelf /@nick (own and public) and in «Читачі» on
  /community, a reader who added or rated a book, or read 10+ minutes in the reader,
  on 4+ days of the last 30 (not the Club, lists or events; the reader's days come hourly from `/api/site-admin/active-days`,
  meta `star:reader`)
  has a green circle with a star, «Серед найактивніших читачів». Days, not books, so an import doesn't earn it. No
  counter or «ще N днів» anywhere. Not beside ratings (the feed, a book's page), where it would read as one.
- «Про мене» (`web/about.js`, Max 2026-12-29, after an author signed up): up to 400 characters and links to Threads,
  Instagram, Telegram, YouTube (a nick or the address, `SOCIAL`) and one more address, under the name on /@nick; written in /settings → «Акаунт» (`#about`), offered on one's
  own shelf while empty, nothing shown to others then. `readers.about` (JSON), goes with the account. Plain text: only the
  link fields become links (http(s) only, `nofollow ugc`). Others see the words through `store.publicNote`. Max hears
  of every change (`notifyOwner`).

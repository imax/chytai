# /market and /map

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

## «Книжковий ринок України», /market (`web/market.js`, `marketPage` in pages.js)

- Not in the footer since 2026-11-30 (Max); the page itself stays.

- Open numbers only, typed in by hand (Max 2026-11-16): Книжкова палата's yearly PDF (ukrbook.net/statistika_.html),
  УІК's «Показники книжкової галузі» (ubi.org.ua/uk/activity/doslidzhennya) and its quarterly єКнига results (a public
  Google Sheet of every title bought: `/export?format=xlsx` on the sheet linked from the report's PDF), Мінкульт /
  Gradus reading survey. Nobody publishes sales per title for the whole market. Charts are CSS bars and columns
  (`mkBars`, `mkCols`), no script. The top books find our pages by ISBN (`store.findWork`, an hour's cache), else
  they link to search. A new report: change the numbers and `UPDATED`, check the text under each chart still holds.
  Copies of the sources: project files `chytai-book-market/`.

## «Українські книжкові проєкти», /map (`web/projects.js`, `projectsPage` in pages.js)

- Max 2026-12-16: a count of Ukrainian book and reading projects (apps, services, media, clubs, blogs), made once by hand
  in a thread and kept as `web/projects.json` (fields at the top of projects.js); /market's look. Under the head
  the numbers, then ONE catalog «Застосунки й сервіси» of all 178 products, new
  and old together (Max 2026-12-17, variant А of canvas 8FsimaiYcWgjYGMjdLUkYk «/map: один каталог»; `pjAll` in pages.js):
  two rows of filters (Max 2026-12-17: «на фільтр, не навігацію… урл, який можна пошарити»): launch-year radio chips (a
  year with 5+ products has its own, the rest and undated = «Раніше») and category radios («Усі категорії» + eight), the search
  field ending that line as on /calendar (Max 2026-12-17; while it has words the chips hide, the field stays);
  CSS hides the rest (`:has` rules made per year and per category in the page's `<style>`; a category's count carries one
  `pj-n` a year, a year's one `pj-yn` a category; a chip that would show nothing under the other choice is hidden);
  the script keeps the choice in the address (`?cat=<slug>&year=<2026|earlier>`), the route ticks it for a shared
  link (`pjAll(p, sel)`), searching resets both. The eight categories
  (Max: fewer categories, merged in projects.json on 2026-12-17; their order is `PJ_ORDER` in pages.js: Трекери / Читалки /
  Книгарні / Аудіокниги / Порівняння цін / Оренда та обмін / Бібліотеки, каталоги, спільноти / Для дітей; the shops split in three and Аудіокниги split out of
  shops and readers the same day; «Вебпроза» gone: poetry and readers to Читалки, self-publishing to Бібліотеки), each category a big heading with anchor `#cat-<slug>` (`pjAnchor`),
  newest first, products without a picture or closed as one «Без знімка:» line under it; then the 2026 chart, «Що
  будують», «Аудиторія», the list of media and bloggers (no «Лише нові» box since 2026-12-17; each category a folded `<details>` with its count, Max 2026-12-17: «згорнути по дефолту»; anchors `#media-…`, `#blogs-…` open theirs, a search opens those with hits and folds them back when cleared), «Як рахували», the add form.
  A launch date is «жовтень 2026» for 2026, only the year before (`pjWhen`). No jump nav (Max took it out). The search
  (`PJ_SEARCH` + `pjFold`, the page's one script) switches the year to «Усі» and leaves only the rows that hold every word
  (`data-q`: name, what, category, numbers, address; a word of 4+ letters loses its last vowel) and the add form, `?q=`
  keeps it in the address (`img` in projects.json →
  `public/projects-img/<img>.jpg`, 640×400: the site's first screen or the app's icon with its App Store screenshots;
  a replaced picture gets a new name (`litsvit-2`), they are cached for a year; not `public/projects/`: a
  static folder named like the page's address redirects it; the address was /projects at first, Max 2026-12-16 chose /map). og card `projects` (letter j). Linked from the footer
  («Книжкові проєкти», Max 2026-12-17), from nowhere else; in the sitemap. The page never says how fresh launches were found (we read Telegram
  channels, Max 2026-11-15: don't tell). A new count: a new projects.json (the research and its script: project files
  `ukr-book-projects/`), `UPDATED`, the pictures, the page's hand-written notes. Max 2026-12-16: a one-off look at
  the landscape, not kept up to date. The same evening a wider search added 75 (289 in all after Max took out The Ukrainians and Translate Ukraine): Google Play only with the developer's
  address in Ukraine (its «Про розробника»), the «Уява» catalog (uyava.net), a list Max brought; «Встановлень з Google
  Play» = the lower bound of `Google Play: 10K+` in `m` (`stats().gp`, the whole world).
- «Додати проєкт» at the page's end (Max 2026-12-16, in place of the mail link; `web/mapadd.js`, table `map_added`): a plain
  form (no script), robots stopped like /login (`loginRobot`: hidden `website`, `auth.formStamp`, Origin), 3 a day an
  address, 50 a day for all. Each one waits: Telegram with buttons «Показати на /map» / «Не показувати» (`mapshow:` /
  `mapno:`, `telegram.onAction`) and a letter; Max also sees «Чекають на перегляд» with the same buttons on /map itself.
  Shown ones = «Додані пізніше» under the list (Max can «Прибрати»), never in the count's numbers. Refused ones go
  after 30 days, unanswered after 90.

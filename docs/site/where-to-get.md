# «Де взяти»: shops, rental, libraries, formats

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

## BookFlow in «Де взяти» (`web/bookflow.js`)

- BookFlow (bookflow.com.ua) lends readers' books for one price per book (Max 2026-11-17). Vlad made a public export,
  no key: `https://api.bookflow.com.ua/api/books/export/` (`prices.one_time`, `subscription_month`; per book `isbn`,
  `title`, `authors`, `url`, `available`). The jobs process reads it hourly, matches by ISBN, else by title head and
  the same author (`match`), and keeps only meta `bookflow:links` (book id -> [url, free], ~130 KB, rewritten).
- The book page's row «Напрокат» (pages.js `where`, last, above the libraries): «є вільна» / «зараз усі в читачів»,
  «89 ₴ за книжку». Clicks: taps `where` / `out:bookflow.com.ua`. Run now: /admin/jobs, job `bookflow`.

## MEGOGO BOOKS in «Де взяти» (`web/megogo.js`)

- MEGOGO BOOKS gave us their Google Merchant Center feed (Max 2026-11-25): `https://i.mbooks.com.ua/media/merchant_center_feed.xml`,
  paper only (~26k products, ~60 MB, remade each morning; e-books «згодом», then a second feed with its `format`).
  The jobs process reads it every 6 h (If-None-Match), drops stationery, games, textbooks, magazines, matches by ISBN,
  else the same whole title and author (authors come after the title's last «. », surname first: `split`), and keeps
  only meta `megogo:links` (book id -> [url, price, status, publisher], ~10k books, ~1 MB). Not shelf items: 20k of
  them cost 2 s and 140 MB at every start. `withShop(book)` gives the book page and the reader's «Хочу прочитати» `get`
  `shops` (its `editions` stay: the publisher block reads them): every row to mbooks.com.ua (the feed's and the 51
  publisher shelves read from mbooks.com.ua) is one shop «MEGOGO BOOKS» (the full name, MEGOGO asked 2026-11-26: not the video service), one row per format, in stock first, then cheapest
  (Max 2026-11-25: «один лінк, а не 10»); `where()` and `shopsOf` read `shops || editions`. Status «очікується» = their backorder.
  Also from the feed (Max 2026-11-26): the day a book on order comes (`links[id][4]`, edition `from`; pages.js `avail`
  says «очікується з 9 грудня» while that day is ahead), and meta `megogo:info` (work id -> [description, categories],
  ~1.2 MB, rewritten each run): `store.book()` takes the publisher's description when the work, its editions and its
  translation have none (before Haiku's; «Опис: MEGOGO BOOKS»), and `genresOf` the categories all its feed editions share
  when it has no genre but «художня» (`store.megogo()`, 10 min cache). parse() gives `date`, `about`, `cats`. Run now: /admin/jobs, job `megogo`.
  Their Cloudflare answers 403 to a «Chytai» User-Agent: the request goes with Node's default until they allow it (Max asks).
- The feed's books no catalog has become catalog books (Max 2026-11-26; `web/megogofill.js`, its own daily read of
  the feed): only the groups in meta `megogo:fill` {on, groups} (`GROUPS`: fiction, nonfiction, comics,
  kids-fiction, kids-other; laws, religion, medicine, textbooks never), an author and a Cyrillic title, not Russian;
  printings of one book = one book with all ISBNs; left when any edition of ours has an ISBN, the same title by the
  same author, or the title before «.»/«:»/«(» (never across «Том N»). `store.addBook` source `megogo` (ISBNs, cover,
  a Megogo link), 400 a Kyiv night (the daily run only at 02–05), news and in stock first; then a forced
  `megogo.run` gives them the shop's row, description and genre. Their checks in the new-books queue wait for the night
  too (newbooks.js `BULK`: Kyiv 01–07, 20 a run, one run in 10 min, behind readers' books, the site reloads only when
  they are done): on 2026-11-26 1,400 at once (60 every 3 min, a site reload each) used up the machine's CPU burst for
  2.5 hours. A new source that adds books in bulk goes into `BULK`. ~3,600 such books, 2026-11-26; 3,600 more lib books
  cost the store's load nothing measurable. Status and dry run: `curl -s https://chytai.org.ua/agent/megogo-fill
  -H "$H"` (ask again; `?again=1`, `?groups=a,b`); add now: `POST {"run":true,"limit":200,"groups":[…]}` (up to 3,000, past the day's cap); daily:
  `POST {"on":true,"groups":[…]}`. Both only with Max's OK in the thread.

## Direct shop pages in «Де взяти» (`web/directlinks.js`)

- Max 2026-12-19: Yakaboo and «Є» block robots, so Claude's web search (Haiku 5.5, `allowed_domains` = one shop, one
  search a call) finds the book's page and our own check keeps it only when the address is a product page and the
  result's title is the book's (`CHECK`). Ukrainian books (or a work's Ukrainian translation) get Yakaboo and «Є»; a
  work with no Ukrainian translation, in Latin letters, gets Google Play (Books API, `country=UA`: sold to Ukraine or
  not, the price in ₴, no AI) and Amazon (`/dp/<ASIN>`). No Kobo, no Yakaboo for English books (Max: DRM, not sold to
  Ukraine, imports to order). Only books readers want (most wanted first), then those two readers have (`order()`, 2026-12-30: a
  Goodreads import of one reader queues only its «Хочу»); links found before stay and their prices are still read.
- Hourly in the jobs process, $3 a Kyiv day (`DAY_USD`; $15 for the first pass, 19–28.12.2026, ~4,500 books, ~$150); meta `direct:links` {id: {y, e, a, p}}, `direct:tried`
  (all again after 180 days; in between only the missing shops, one search each, after 30 days, then every 90;
  a search is $0.01, reading a page ~$0.001), `direct:day`, `direct:err`. `withShops` adds the rows
  (`direct: true`, no price but Play's); a Yakaboo page is `pin`: always in its row, never under «ще» (Max). A shop
  with a direct page drops its «Шукати» link. Status: `curl -s https://chytai.org.ua/agent/direct-links -H "$H"`;
  run now `POST {"run":true,"limit":20}`; off `{"on":false}`. The trial and its tables: branch
  claude/project-thread-yjl3s7 `scripts/direct-links/`.
- Yakaboo's prices, stock and formats (Max 2026-12-19, «Цирцея»: paper out of stock, the e-book 299 грн): Anthropic's
  web fetch opens Yakaboo's pages (our server can't); `readPage` (Haiku, `READ`) answers format, price, stock, and a price
  is kept only when its number stands in the fetched text with «грн»/«₴» (`priceRx`). Yakaboo sells each format on its
  own page: `yakabooMore` finds the e-book's and the audiobook's by one search (`l.yf`, `l.yfAt`; a Russian /x.html =
  /ua/x.html). Meta `direct:info` {url: [price, "є"|"немає"|"", day, format]}, read again after a week (`AGAIN_PRICE`);
  each run does prices first (`priceQueue`, `PRICE_MS`), then the search. A Yakaboo row out of stock is «немає» (shown
  only when no shop has it); a format page only once read and in stock. «Є»'s page says nothing of stock (and costs 4×):
  not read. Try one book: `POST {"probe":{"id":"<work id>"}}` (`"url"` for one page, `"more":"audio"` a second search),
  nothing kept, ~2 cents.

## Книгарня «Сенс» in «Де взяти» (`web/sens.js`)

- A Сенс address a reader pastes on /add (or in «Шукати») is looked up in the same feed (`Sens.page`, ~3 s, read in
  pieces, addresses asked together share one reading; `bookpage.js` keeps the answer a day): title, authors, cover,
  text, ISBN. Their site shows servers a cookie gate instead of the page, so before 2026-12-25 such a link failed.
- Сенс gave us their Google Merchant Center feed (Max 2026-11-26), ~19k products, ~58 MB. Its address carries their
  key: meta `sens:feed` (never in the repo; `POST /agent/sens {"feed":"…"}` sets it and reads the feed at once), or
  the Fly secret `SENS_FEED`. The jobs process reads it every 6 h (If-None-Match), drops merch and gift cards, matches
  by ISBN (not when two Ukrainian titles share no word: their ISBN on another book), else the same whole title and
  author (megogo.js `match`; names come name first: `split(s, {nameFirst})`), keeps meta `sens:links` (book id ->
  [url, price, status, publisher], out of stock too, ~1 MB). Only a book in stock gets the row «Сенс» (paper),
  sorted with the other shops after the publisher's own: `withShops` = `pubshops.withOwn(sens.withShop(megogo.withShop(book)))`.
  Status: `curl -s https://chytai.org.ua/agent/sens -H "$H"` (`sample` = five books with the row now); read now: `POST {"run":true}`.

## Publishers' own shops in «Де взяти» (`web/pubshops.js`)

- Max 2026-11-26 (Лабораторія: a bookshop pays a year later, their own site is best for cashflow): the publisher's own
  shop row goes first in its format when in stock, even when Megogo is cheaper («Завжди першим»), on the book page
  (`where`, `own`) and in the reader's «Хочу прочитати» (`shopsOf`). `withShops(book)` in server.js =
  `pubshops.withOwn(sens.withShop(megogo.withShop(book)))`.
- `SHOPS`: base, our shelves of that publisher, a regex for book pages in its sitemap (`maps` = which child sitemaps).
  The jobs process, hourly for 25 min: the sitemap once a day into table `pub_pages`, then each page once (1.5 s apart
  per shop, shops side by side), addresses with words of our titles first; a big shop's other pages 150 a run; ours
  again after a day (a sale shows the next day), the rest after 60. `parsePage`: ISBN, price, stock, paper/e-book from JSON-LD or the page after
  its h1. Only ISBNs of the publisher's own shelf get its row (BookChef, Наш Формат sell others'). Kept: meta
  `pubshops:links`, built at a run's start, every 5 min and at its end (deploys restart the jobs). Status:
  `curl -s https://chytai.org.ua/agent/pubshops -H "$H"` (`last` = the last whole run's pages read and errors per shop).
- A shop's row shows the price one pays now, never the crossed-out one (Max 2026-11-28, Лабораторія's Black Friday
  454 ₴ showed as 649 ₴): `parsePage` drops `<del>` before its fallbacks. Лабораторія, Nebo and Жорж are catalog shelves
  (catalogs.js, a book page read weekly): their prices come from the catalog pages each refresh (`listingPrices`,
  `labPrices`: each format's `data-sku` + `data-price`; «уцінка» has no ISBN and stays out).
- A shop that also sells a sister house's books lists that shelf too (books-xxi.com.ua: Видавництво 21, Чорні вівці,
  Meridian Czernowitz, Max 2026-12-17). A page that sells the paper book and the e-book (books-xxi: `product-price-e`,
  450 ₴ / 300 ₴) gives two rows: column `pub_pages.ebook` {price, files}, `build` adds the e-book tuple; «Де взяти»
  keeps one row per page and format (`where`).
- A new shop: one line in `SHOPS` once `node -e` with `parsePage` finds ISBNs on its pages. No ISBN on the page
  (Vivat, Темпора, Комубук, Discursus, Varvar) or no sitemap (ARTBOOKS, Апріорі, Арій) = not yet. The full table and
  the shops that refuse us (ask for a feed): Claude Doc https://claude.ai/artifact/EFuvuj3A23Pb58SHVPAKbz. Never a
  browser's User-Agent or a bot check passed by script.

- Yakaboo and «Є» (Max 2026-12-02): both behind Cloudflare to servers, so a row «Шукати» links to their own search
  when directlinks.js has no page for the book
  (title before «:»/«(» + author's surname, Ukrainian books only, no price): `pages.shopSearch`, the site's `where`,
  `/api/reader-want` → `search`, want.js `lines`. Feed requests sent by Max (project files `chytai-yakaboo-ye/`).
  A book in Latin letters has its foreign sites in one row, «Інше» (Max 2026-12-23: «одним рядком, а не 3»; the
  site's `where` only): a free text (Project Gutenberg, openlinks.js), the direct Amazon and Google Play pages
  (`FAR_SHOPS`), else Amazon's search (`pages.abroadSearch`, `ABROAD_SEARCH`; a new foreign search goes there). Links
  to .ua shops come first in it. No Google Books search, and no Open Library on any book.

## Мої книгарні й бібліотеки, формати

- «Мої книгарні й бібліотеки» on the site too (Max 2026-11-28, variant C of canvas UfKURsapQDWb2P1VA9XtD5; `web/places.js`):
  one choice for the site and the reader, kept on the site (table `reader_places`: shops by name ≤5, branches {lib,
  branch} ≤5, `at`). Set on /settings/places (tab «Книгарні й бібліотеки»; `back` = the book page «змінити» came from)
  or in the reader's dialog: the reader's PATCH /settings sends it to `POST /api/reader-places` with `placesAt`, and
  `/api/want` sends its copy to `/api/reader-want`, which answers `places`; the newer wins (`places.sync`), a reader's
  old picks came over on its first ask. «Де взяти» (pages.js `where(…, places)`): when one's own shop has the book in
  stock it leads its row in bold, the row's usual two shops after it, nothing folds (Max 2026-11-30: «теж не ховати»); `/api/libraries/:id`
  marks one's own branches `mine`; the libraries row stays last and, when one of theirs holds it, names only those
  (Max 2026-11-30: «не зміщував порядок», no other library, nothing folds for a library); none of theirs has it:
  theirs lent first, bold, «видана до …», the others on a line «Інші: …» (`/api/libraries/:id?mine=1` →
  `{list, mine}`, `libraries.pickedAll`); a library without a copy is never named, own or not (Max 2026-12-13, bot
  №24: «подробно мені пояснює, де немає»); none = no row. No «Ваші: …» line under it (Max, same day: it repeated on
  every page); only a reader who picked nothing gets «Оберіть свої…». One's own shelf: chip «Є у ваших · N»
  (`yoursOf` in server.js, want rows only, libraries from the cache + `libraries.fill`).
- «Формати», only on the site since 2026-12-27 (Max took them out of the reader; `/api/reader-want` ignores them) (Max 2026-11-28, variant Б of canvas SqmWq3J5cbW2yAgofvw5g7, hotsyk: «шукаю тільки epub»): `formats` in the
  same choice (column `reader_places.formats`, codes paper / epub / pdf / kindle / audio / app, `places.FORMATS`); a block on /settings/places.
  An edition row's codes and words (no longer shown after a price in «Де взяти», Max 2026-11-30): `places.codes(e)` / `places.label(e)` («EPUB, PDF», «лише Kindle», «у застосунку»)
  from shelf items' `files` (EPUB, PDF, MOBI…), `kindle`, `app`: Book.ua by GraphQL each refresh (`bookuaFiles`:
  `downloadable_product_links`, a file only when `isDownloadAllowed`; «лише на Kindle» = none allowed, Kindle yes),
  Старий Лев's product detail `ebook_formats`, Гуманітарка's «(електронна версія …)», КСД `app`. A shop that says
  nothing (MEGOGO, Yakaboo) fits no e-format. Own rows (`where`'s `mine`, `yoursOf`) = in a
  picked shop (or any shop when none) and `places.fits(e, formats)`; `stock` rows are [price, url, kind, codes, label],
  paper first, then the cheapest; `get` shops carry `fmt` and `codes`.

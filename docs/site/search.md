# Search: ranking, «Може, ви шукали», Google's index

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Search with no book that has every word (`searchAll` `near`, 2026-11-15): «Може, ви шукали:» authors, publishers and books with most of the
  words, a one-letter typo counting («після вільного шляху» → «Пісня відкритого шляху»); under them the outside lookup still
  comes (`/api/search/outside?after=1`: «Немає на Chytai, можна додати», or the link / by-hand form), since that is how a
  missing book gets added (Max 2026-11-22, «my struggle»). It offers only Ukrainian or English books (Google's edition
  language, Open Library's work languages; Max 2026-11-23, bot №43: a German «Call the Midwife» became a book).
- The homepage box that took a request in one's own words (flag `smart-search`, `web/intent.js`, examples fading in
  the field; off since 2026-11-15) was taken out of the code on 2026-12-13: the box is a plain search.
- A query that found nothing is asked again before «Може, ви шукали» (Max 2026-12-29, `searchAll` `again`): without words
  that aren't the book's name (`plainQuery`: «книга …», «видавництво …», «… by …», «… книга 1:», «(оригінальна назва …)»),
  then as typed on the other keyboard (`otherKeyboard`, «іещкн» = story), only when that names something whole.
- The outside lookup asks book.ua first (`bookuaFor`, one request a query, an hour's cache): Open Library hardly knows new
  Ukrainian books, and Google Books goes silent once our daily quota is spent (its refusal is now in the log, once an hour).
- What readers don't find: `node scripts/search-misses.js [days]` (needs `FLY_API_TOKEN`), part of the morning review
  (CLAUDE.md). It drops scanners' strings and half-typed words, asks the live search again and looks each one up on book.ua.

## Google's index (Max 2026-12-01)

- Only book pages a reader said something about go to Google (`store.withReaders()`: any entry but a bare «Покинуто», on
  the work or a translation; a minute's cache): the rest are noindex and out of the sitemap, and so is an author page
  nobody reads. Google demoted the whole site on 2026-11-09 when 80% of book pages were only a shop's blurb (no manual
  action; Search Console in Max's Chrome, with his OK). Watch impressions in meta `gsc` (`/agent/sql`) before changing it.

## Search ranking (`store.search`, `searchAll` in web/server.js)

- A book's score: exact title 1000 (its part before «.»/«:» with readers 800), every word whole 500 (as typed,
  another form in the title by `store.forms`: «кава» → кави/каву/каві, only for a word the index has, never the bare
  stem; a Latin name that sounds the same, `store.latinSame`: «кінг» → king), +60 the words as typed, +15 a title that
  starts with them or an author they name, readers `30·log2(1+n)`, +20 a Ukrainian title, −300 a bundle, −i/2 the
  index's order. «Може, ви шукали» weighs a word by how few books have it (`store.docCount`). A Latin word only a letter off (`latinAlts`, 5+ letters) or a
  word's start finds a book but doesn't make it whole. Hits carry `whole`.
- Authors, publishers and lists: `nameFit(nq)` = 2 whole, 1 start/form/sound-alike. Their block goes under the books
  (`under`, pages.js `searchResults`) when the books have the words whole and the block has no fit 2 (Max 2026-11-16,
  «кава»). Wikidata's known works (`findKnown`) are put where their score would place them, not always first.
- Compare a change on the test DB: two servers (old checkout on another port) and a list of queries; keep
  кава, кінг, мурак, франко, війна, море, дюна, сапієнс, кафка, 1984 among them. Also the test DB's real ones:
  `search_log` (every query), and `reader_log` searches followed within 3 min by a `/book/` or `/author/` view
  (what the reader wanted): that page's place in the old and new results.

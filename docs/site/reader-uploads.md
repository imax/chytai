# Readers' uploads become catalog books (`web/readerbooks.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Before that, `PUT /api/books` refuses Russian and other languages (`server/language.js`). The language is judged over a piece of
  every file (a PDF: 24 pages spread over it), weighed by letters (`languageOfParts`): a quarter Russian = refused; else a
  third or more Ukrainian or English lets it in, so a bilingual edition whose start is the original passes (Фоліо's
  «Пампушка / Boule de Suif», French then Ukrainian, Max 2026-12-18). No content check (Max
  2026-12-15, after de Sade was refused: «Хай пропускає. Головне щоб не російською»).

- A file just uploaded to the reader (tellSite → `/api/reader-library`, with `lang`, `fromName`, `added`) that the
  catalog lacks becomes a book (`source: "reader"`) when its metadata is clean, it is uk/en, not Russian, and Google
  Books or Open Library confirm title + author. Caps 20/reader, 200/day.
- An upload whose metadata has no author or a title that is only the file's name gets both from its first pages
  (`titleFromPages` in server/index.js, one Haiku call, kept in `bookMeta` like a reader's correction, `fromPages`).
  So does a shop's messy metadata (Max 2026-12-15, Komubook: «Власна кімната | Вірджинія Вулф» by «Komubook | MF»):
  a «|» or a shop's name as the author (`messyMeta`, `SHOP_AUTHOR`) replaces both, the metadata goes to Haiku as a hint;
  books already in a library are asked once when it is listed (`tidyListed`, `meta.pagesTried`). No thinking in that call.
- Every book a reader adds to the reader (uploaded <48 h ago, not a gift, not Max's own) sends Max one letter +
  Telegram per sync: «Книжка в Читалці: …», the reader's /@username, title — author and the book's page here (from
  the catalog, «нова на Chytai», or «у каталозі немає»). `tellUploads` in web/server.js, after readerBooks' lookup.
- Dry run over all files in readers' lists: `curl -s https://chytai.org.ua/agent/reader-books -H "$H"` (starts it;
  ask again for the answer, `?again=1` to rerun). The real backfill is `POST /admin/reader-books` (owner) or
  `POST /agent/reader-books` with `{"run":true}` (thread), only with Max's OK in the thread. Done once on 2026-11-11.

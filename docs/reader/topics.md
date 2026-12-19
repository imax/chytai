# Reader «Книжкові теми» (`server/scratch.js`, `src/renderer/scratch.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader «Книжкові теми» (Max 2026-12-05; «Нотатки» 2026-11-30–12-05, «Мої нотатки» 2026-11-28–30; Max 2026-11-25, variant A «Теми» of canvas 66Ec9Ssa7vR6q7qjgKfMUm; was «Scratchpad» 2026-11-23–24):
  a research folder, on the server so phone and computer show the same (Max: «як obsidian/notion в плані кросс-девайсу»).
  Panel after «Згадані книжки» (`r-pnav-scratch`, page `scratch`, `src/renderer/scratch.js`). Topics are listed by the last change
  (`updated`: `touched`, thoughts, books added; newest on top, Max 2026-11-26). The in-book «Нотатки»
  (Зміст · Нотатки · Аа) stay as they are: that book's notes. Three views: the list (Max 2026-12-05, «залишимо тільки
  це»: the field for a topic / author / book / thought with mic and photo, then «Теми»; an entry Opus answered `unclear`
  is a row there with its guesses; no search, no «Думки без теми», no «З книжок»: one's notes and explanations are found
  by the panel's «Пошук»; `GET /api/scratch` → `books` from `store.items.tally` gives a book's counts); a topic (Opus's background, «Обговорення теми» (the thoughts), «Книжки
  по темі» (own + added, not read; the newest added on top: `added` / `wanted` times), «Прочитано» (one line a book, `miniRow`), «Можуть підійти»
  (why in two lines, «+ Додати в тему» · «Не цікаво» as words); Max 2026-11-26, variant A, bot №54/№55); a book (`GET /api/notes/book`: its notes and explanations in short,
  «Перейти» = `Shell.go`, the panel search's opener; one «Тема:» line, a chip per topic with × to take it out, «+ ще» picks another, or «+ Нова тема» with the words typed = `POST /api/scratch` with `book`; Max 2026-11-25, 2026-11-28). Opus (`server/scratch.js`,
  `SYSTEM`, json_schema, effort low) answers kind, title, about, 3–5 books (catalog page and cover by `catalogFind`),
  guesses, `have` (numbers of the reader's own books, from the `lib` list the page sends: `{p, t, a}`, 300 at most)
  and `reply` (to the last «Думка читача», where to dig next). A thought (`POST /api/scratch/:id/thought`) asks the
  whole topic again; `mine` / `notMine` by hand (`PATCH {book, on}`). A topic's own books = `mine` + `have` + suggested
  books the library has, minus `notMine`; another edition counts (title before «, або» / «(» + an author's word).
  Every call names to Opus what the reader did by hand (bot №56): «Читач сам додав у тему» (`mine` + `wanted`) and
  «Читач прибрав з теми» (`notMine`), with the thoughts, `no` and, for «Порадити ще», `seen`.
  «Додати в тему» under a suggested book = `PATCH {wanted: i, on}`: only the topic's «Книжки», never the site's
  shelf (Max 2026-11-25: reading and «Хочу прочитати» have their own pages; no «Відкрити книжку» here either).
  The site's shelf counts too (Max 2026-11-25): `siteShelf` (10 min cache) → the site's `POST /api/reader-shelf`
  (read, reading, want…, 1,000 at most) goes to Opus as «Полиця читача на Chytai» (one cached block with the
  library), Opus picks the topic's (`shelf` → `ai.shelf`) and never suggests a shelf book; `withShelf` moves an older
  answer's suggestion that is on the shelf (marked `onShelf`, indexes kept). «Не цікаво» = `PATCH {no: i}` (`no`
  titles, never suggested again); «Порадити ще» = `POST /ask {more:true}` (`seen` titles); suggestions neither added
  nor declined go to a folded «Раніше радили» (`later`, 30). The list's line: «N книжок по темі · M прочитано · K
  можуть підійти · думки». The search is at the top, under the title (Max 2026-11-29); while it has words the rest is hidden. A book's tap = the topic's card (`topicCard`: Opus's why, «Про
  книжку», «Додати в тему» / «Не цікаво» or «Прибрати з теми», «Хочу прочитати» as on a mentioned book's card
  (Max 2026-11-28: `Mentions.want` fills `#mn-want`; `/api/mentions/card` with `href` asks only the shelf state; filled
  the card's filled button, the topic's «Додати в тему» · «Не цікаво» links under it), the page here; no «Додати в мої книжки»).
  Kept in `accounts/<id>/scratch.json` (500 entries, 100 thoughts each) and `accounts/<id>/scratch/<entry>.jpg` (100
  photos); private, no letter to Max. Caps: 40 Opus calls a reader a day, 400 for all (Telegram once), Max none; stats
  day `scratch`. An entry left `wait` by a deploy is asked again when the page lists it. Locally without a key: a fake
  SDK (`node -r mock.js` that answers the JSON) with the production catalog's GET `/api/reader-find`.

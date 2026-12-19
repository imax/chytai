# Link pictures (og:image)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- 1200×630 cards drawn by libvips like a list's (`listimage.js` `CARDS`): /calendar (variant В: «Книжкові події», the
  count of events and cities, the clubs' books fanned on the lists' green; `calendarOg`, 10 min), an event (its head,
  the first book's cover or the day as a tile; `pages.eventOg`), the homepage (ABOUT's words, the first screen's
  covers; `pages.homeOg`), /market (titles a year), /libraries (the count and first covers), /quiz and each quiz and its result (`quizOg` in server.js: the title, `about` and the pool's covers, 3+ covers or none), a book only with readers' ratings or notes and not noindex
  (`bookOg`; the rest keep their cover). Lists and stats keep their own routes; the reader's landing has a static
  `build/landing-og.jpg` (its H1 and lead, a piece of the hero shot with the explanation panel; drawn with Playwright
  from project files `chytai-nonfiction-landing/og/landing-og.html`; a new text = draw it again and bump `?v=` in
  landing.js, since Telegram and Facebook keep a picture by its address).
- Every landing gets its own link picture (Max 2026-12-07: «треба робити для всіх лендінгів, не забувати»): a new
  landing or a landing's new first screen ships with one, the page's own title and words, never an icon alone.
- A page calls `ogUrl(kind, card)` → `/og/c/<letter + hash of the card>.jpg` and passes it as `og` to `layout()`; the
  card waits in memory (3,000) until a network asks, then the file is drawn (calendar, home and market ahead).
  Files in `<covers>/og`: 30 days unused, 200 MB in all, 400 new cards a day (then the page's old picture). A change to
  a drawing: bump `CARD_LOOK`. Try: local site, `curl` the page's og:image, open the JPEG.

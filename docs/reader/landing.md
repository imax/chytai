# The reader's landing (`server/landing.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- What a signed-out visitor sees at app.chytai.org.ua (Max 2026-12-07, board «А2 · з правками Макса» of canvas
  NRQirkJBsv8PqpfhEchabG; for people who read to understand). Copy is Max's: change only what he asks. Sign-in in the
  first screen's pill (e-mail → code → name, the site's `/api/reader-login/*`), Google under it. One feature a row,
  each picture from a different book (Max: never one book twice); pictures are `build/landing-*.jpg` (listed in
  `PICTURES`, served by that list; the Dockerfile copies `build/landing-*.jpg`), shot in a local reader with Max's books.
- «Застосунок для телефона» at the bottom: `POST /api/reader-applink` on the site sends one letter, `web/applink-mail.md`
  (Max's text, like welcome-mail.md, rendered by `renderLetter`), with the Android link and how to get into TestFlight
  (reply with the Apple ID). No account: that comes with the first sign-in in the app. Once a day an address, 5 an hour
  a network address; Max hears of each («Хоче застосунок: …»).

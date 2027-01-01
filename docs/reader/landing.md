# The reader's landing (`server/landing.js`)

Keep it current: a change to this feature updates this file in the same commit.

- What a signed-out visitor sees at app.chytai.org.ua: the one-screen page of 2026-11-04, brought back on Max's word of
  2027-01-01 with the App Store and Google Play badges. Copy is Max's: change only what he asks. Sign-in on the page
  (e-mail → code → name, the site's `/api/reader-login/*`), Google under it, then the badges, a reader's words, «Для Mac».
- Files are listed in `PICTURES` (served by that list; the Dockerfile copies `build/landing-*`). The phone is a looping
  recording, `landing-phone.mp4` (not loaded with reduced motion); the computer is a still, `landing-desk-poster.jpg`.
- Badges are the stores' official Ukrainian ones, unchanged (`landing-app-store.svg`, `landing-google-play.svg` from
  Google's Partner Marketing Hub); Google asks that its badge is no smaller than the others. Inside our own apps
  (`ChytaiApp/`, `ChytaiMac/`) the badges and the Mac link are hidden.
- The long page with a feature a row (Max's board А2, 2026-12-07 to 2027-01) is in git: `git show 9d3411c6:server/landing.js`.
  Its form «Застосунок для телефона» went with it; the site's `POST /api/reader-applink` and `web/applink-mail.md` (Max's
  text) stay: once a day an address, 5 an hour a network address; Max hears of each («Хоче застосунок: …»).

# The homepage

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- The homepage (2026-11-15, Max: «давай повернемо як було», then variant A on a design canvas): the search is plain again
  (h1 «Я шукаю»). The «Запитай Chytai» block under the chips is gone (2026-11-26, Max: «не такий прям популярний»). A
  guest's unfiltered homepage starts with the footer's band «Проєкт для тих, хто любить книжки» (Max's variant D,
  canvas BhbekynuRLFeUwnDyXsEjD, no ✕; taps `intro`). One text, `ABOUT` in pages.js, for that band, the footer band on
  other pages (`joinBand`, taps `join`) and /welcome's steps (`aboutSteps`): change it there. The band is the title,
  Max's one sentence (`ABOUT.band`) and «Доєднатися», no links (Max 2026-11-30: «Хай реєструються, потім все
  побачать»). The band's pages are `JOIN_PATHS`; a form opts out with `layout({ join: false })`.
  Goodreads first (Max 2026-12-22, variant Б of three; 13 importers gave 54% of all ratings): on the homepage the band
  (`aboutBand(…, top)`, class `gr-two`) keeps Max's title and sentence with a secondary «Доєднатися», beside them a card
  «Є полиця на Goodreads?» with the primary «Перенести з Goodreads». The footer band elsewhere is unchanged. A guest
  may upload the file at /import/goodreads and see the preview (`signedOrGoodreads`; other sources still need sign-in):
  the pending import is kept with no reader, «Увійти й зберегти» stores the ticks and goes to
  `/login?next=/import/goodreads/t/<token>`, sign-up skips /welcome for `/import/` and that address claims the file for
  the new reader (another reader's or an expired token → /import/goodreads). A signed-in reader with an empty shelf
  sees `emptyShelfBand` on top of the homepage (taps `empty-shelf`); /add has no
  Goodreads card, only its row in «Або імпортуйте» (Max 2026-12-27). The shelf page itself stays without hints (Max 2026-10-28). The welcome letter
  (web/welcome-mail.md) is Max's own text: change only what he asks.
  After sign-up (Max 2026-12-21): /welcome shows only for one who came from a book or author page (`welcomeFrom`);
  everyone else is sent to `/add?next=<where they were>`, whose `next` draws «Пізніше» («До Читалки» for
  `/reader-login`) beside «Знайти книжки». The step logged stays `welcome`. The /login page's words are Max's own
  (2026-12-21), the button «Продовжити». A new address then gets the name screen (`signupPage`: «Останній крок»,
  the name only, the page address made from it, «Продовжити»); the name on the code page was tried and taken back
  the same day (Max: «каша»). Google sign-ups see that screen too, with Google's name filled in, to change it.
  That screen has the box «Я приймаю правила сайту» (`agree`, checked by /login/signup too). The rules are
  the last topic of «Довідка» (/help#rules, help.md); what we keep is /privacy («Приватність», `privacyPage`), in the
  footer (Max 2026-12-28). /rules 302s to `/privacy/`, with the slash: until then /privacy was a 301 to /rules, and a
  browser that kept it would loop. «Довідка» next to it in the footer: /help (web/help.js, the words in web/help.md, whose
  top comment holds Max's rules for them, 2026-12-23). «Що нового» and «Написати нам» left the footer for
  /help: the last three lines of updates.md on top, the form `#write` at the end (Max 2026-12-27; POST /help: `loginRobot`,
  5 a day per IP and 30 for all, `bugs.fromSite` → the bug queue, Telegram without the address, a letter to Max with
  the reader's address as Reply-To; events `help` `sent` / `robot:<why>`). Every «Напишіть нам» on the site leads there, no e-mail address in the texts (Max 2026-12-29). The /privacy link stays: Google sign-in wants the privacy policy linked from the home page. On
  one's own shelf an unrated read book shows the stars (`rateLine`) beside «змінити».
  «Читачі радять» (`picks`) stand first. «Свіжі відгуки» (Max 2026-12-31: «нижче, не першим») after «Події» (`homeFresh`
  in server.js, 2 min cache, block `fresh-reviews`): three reviews in Ukrainian of the last 30 days, one a reader, 3 stars
  and up, no spoilers, the newest first, no book or reader of «Читачі радять» above. An imported review counts from the
  day of its import and has no date. Under 3 or under a chip = no block. «усі відгуки» opens /community?show=notes: the
  feed's 40 newest reviews. «Дочитують до кінця» shows other six of its 36 books each day (Kyiv).
  Fewer cover rows (Max, variant A of a second canvas, by the block taps): the unfiltered page has picks,
  Добірки, Дочитують, Обговорюють, then Читалка (Apple's own Ukrainian badge to the App Store,
  `app-store-badge.svg` from toolbox.marketingtools.apple.com, never redrawn, and a link «Для Android» to /android, how
  to install the APK; no «Відкрити Читалку» or classics link, Max 2026-12-30; the picture still opens the web reader); «Українські
  автори», «Хочуть прочитати», «Безкоштовно» only under a chip. Taps per block: `taps` table, `page = '/'`.
  «Читають зараз» (Max 2026-12-03, bot №13, variant А): right after «Події», a cover row of readers' «Читаю зараз»
  (`homeNow` in server.js, 2 min cache; newest first, one per book, the reader's name under it, not the books above;
  only books marked in the last 7 days (Max 2026-12-14), books readers wrote into «Щоденник» that week too (`diaryRecent` in
  server.js: meta `diary:recent`, 14 days, the book only; the reader's diary PUT / DELETE posts to `/api/reader-diary`
  (`tellDiary`), the site's /diary notes its own in `diaryCall`); under 3 = no block; taps `reading`).
  «Обговорюють зараз» (after «Свіжі відгуки», above the quiz: Max 2026-12-26) is one line a topic (`clubRow(t, { tight: true })`), only topics active in the last 14 days
  (`club.lively`); none = no block. «Події» right after «Читачі радять»: three lines (Max 2026-11-23) of the next 14
  days (`homeEvents` in server.js: own shelf's authors, then author/festival/lecture before clubs; never one
  that runs 5 days or more, bot №99; `calHome` reuses `calLine`). The test DB may have no upcoming events: copy some rows of `cal_events` from `/agent/sql` locally.

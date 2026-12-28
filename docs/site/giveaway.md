# Новорічний розіграш, /readcember (`web/giveaway.js`, `giveawayPage` in pages.js)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Now, the second one (Max 2026-12-28: «повторимо акцію ще на тиждень»), key `week2027`: 28.12–3.01, 3 certificates, the
  draw on Sunday 3.01 at 19:00. In: 5+ books that got their first rating or first review in these days (one with both
  counts once). First reviews are the table `reviewed` (store.logReview, written since the deploy of 2026-12-28; an edit
  adds nothing). Winners of `GIVEAWAY.past` are out, by mailbox, and stay on the page under the rules. To repeat: a new
  `key`, days and `past` in `GIVEAWAY`, `PROMO.until` and the two leads in pages.js, giveaway.md, the og card's date
  (listimage.js, raise its `v` in server.js). The rest below is about the first one, whose mechanics it shares.
- The letter to all about the second week: «Окремий лист» on /admin/digest (`web/newsmail.js`, any one-off letter): Max edits
  the text there (`web/newsmail.md` is only the first draft), looks at /news-mail/preview, sends it to himself, then to
  everyone with the Friday letter on. Kind `news`; table `news_mail` keeps who got it, so nobody gets it twice.
- Max 2026-12-14/16, reworked 2026-12-21 under his Threads post («тестовий розіграш»): 3 Yakaboo e-certificates of
  1000 ₴, the draw on Sunday 27.12 at 19:00 Kyiv (`GIVEAWAY.until`: the last day ends then). In: every reader who, from
  1 December, gave a first rating to 5+ books (table `rated`, a book whose FIRST `rated` row falls in the days and is
  still rated; imports count). The diary entry condition was dropped the same evening (Max 2026-12-21: «не будемо
  ускладнювати людям життя»): `needDiary: 0` hides the diary row on the card and the admin column and asks the reader
  nothing; a number brings it back. The page lines and the og picture lost their diary words too (Max: «тексти теж»).
  No opt-in (Max: «без галочки»):
  table `giveaway` and the join / leave routes are no longer used; `/do/readcember-join` only comes back to the page
  (a guest's /login form and Google carry it as `next`, so they skip /welcome).
- The page is short (Max: «скороти максимально») and its words are Max's own (2026-12-21, no lists or links of
  our own): kicker «Читай більше», «Вигравай сертифікат на книжки від Yakaboo», one lead line, the card, the rules open below (`web/giveaway.md`, Max's dictated 5 points). A guest's card is one button «Взяти участь» to
  the site's /login (next `/do/readcember-join`); no mail form on the page. Tab and link title «Розіграш — Читай більше з Chytai» (layout `brand: false`: no « · Chytai» after it).
  A reader's card opens with the status line («✓ Ви берете участь у розіграші» or «Ви ще не берете участь: бракує …»),
  then both counts, each always with its link; with read books still unrated on the shelf the ratings link is
  «Оцінити» to the shelf (stars in the row there), else «Додати книжки».
- A green bar over every page (`promoBar` / `PROMO` in pages.js, Max: «плашку зверху, яка цей тиждень буде там висіти»)
  leads to the page; not on the page itself nor on sign-in, /welcome, /start, /add or import (Max: not on the screens
  after sign-up); text «Розігруємо сертифікати Yakaboo серед читачів». It goes by itself at the draw. Taps `promo`.
- Diary counts: the reader's `POST /api/site-admin/diary-count {ids, from, to}` (before its sign-in wall). Out: the owner,
  no mail, a throwaway mail, or a mailbox an older account has (`outs`, draw.js helpers). Every reader with a rating in
  the days and both counts: a block on /admin/readers. og card `giveaway` (letter r).
- The draw is Max's own, by random number (2026-12-27): the block on /admin/readers numbers those who met the conditions
  (№). «Обрати» in a row, or a username / any address in the field, adds a winner (`giveaway_winners`; an address with no
  account works too). In a winner's row: the certificate's code or link, «Переглянути», «Надіслати» (once; «прибрати»
  and adding again allows another). The letter is `web/giveaway-mail.md`: paragraph «З кодом:» goes with a certificate,
  «Без коду:» without. The certificate is never stored or logged; the table is left out of the test DB.
  A winner whose letter is sent stands on /readcember by name with a link to the profile, in place of the card (Max
  2026-12-27); one with no account is not shown.

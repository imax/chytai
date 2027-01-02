# Щотижневий розіграш, /readcember (`web/giveaway.js`, `giveawayPage` in pages.js)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Every week by itself since 2027-01-04 (Max 2027-01-02: «на постійній основі … я поки не планую зупиняти»): Monday to the
  draw on Sunday 19:00 Kyiv, 3 certificates; nothing to change in the code. `roundOf(day)` gives a round's key
  (`w<Monday>`; the first two are `ny2027`, `week2027`), days and words; the page, the rules ({from}, {to}, {past} in
  giveaway.md), the green bar and the admin block take them from it. Ratings after Sunday's draw count for the next week.
  In: 5+ books that got their first rating or first review in these days (one with both counts once). First reviews are
  the table `reviewed` (store.logReview, since 2026-12-28; an edit adds nothing). The winners of the draw before sit out
  one week, by mailbox, and stay on the page under the rules. «Зупинити» / «Продовжити» on /admin/readers (meta
  `giveaway:last`): this week's draw is the last, then the bar goes and the page keeps its winners.
- Sunday, on /admin/readers: Max picks the winners, pastes all the codes into one field (one a line, in the order of the
  list; each row shows the code it will get) and sends every letter with one button. Who got which code stays in the row
  (`giveaway_winners.certificate`; masked in /agent/sql, the table is not in the test DB). A letter that failed
  keeps its code in the field for another try. Until all three letters are out the block stays on last week's round.
- Monday, same page, «Лист усім»: «Переглянути лист» makes a draft of «Окремий лист» (`web/newsmail.js`) from the template
  `giveaway-week` (/admin/mail, Max's words of 2026-12-28; {winners} and {draw} fill in) and opens its preview; only Max
  sends it. Its id is `giveaway:<round>`, so a reader never gets the same one twice. Both templates are on /admin/mail.
- Below: how the first one was built, whose mechanics it all shares.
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
  account works too). The letter is `web/giveaway-mail.md`, it always has the code (/admin/mail refuses words without
  {certificate}).
  A winner whose letter is sent stands on /readcember by name with a link to the profile, in place of the card (Max
  2026-12-27); one with no account is not shown.

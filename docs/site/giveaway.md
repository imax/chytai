# Новорічний розіграш, /readcember (`web/giveaway.js`, `giveawayPage` in pages.js)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Max 2026-12-14/16, reworked 2026-12-21 under his Threads post («тестовий розіграш»): 3 Yakaboo e-certificates of
  1000 ₴, the draw on Sunday 27.12 at 19:00 Kyiv (`GIVEAWAY.until`: the last day ends then). In: every reader who, from
  1 December, gave a first rating to 5+ books (table `rated`, a book whose FIRST `rated` row falls in the days and is
  still rated; imports count) and has 1+ diary entry in those days (auto entries too). No opt-in (Max: «без галочки»):
  table `giveaway` and the join / leave routes are no longer used; `/do/readcember-join` only comes back to the page
  (a guest's /login form and Google carry it as `next`, so they skip /welcome).
- The page is short (Max: «скороти максимально»): title, one lead line, the card, the rules folded (`web/giveaway.md`,
  Max's text). A reader's card opens with the status line («✓ Ви берете участь у розіграші» or «Ви ще не берете участь:
  бракує …»), then both counts with where to do each.
- A green bar over every page (`promoBar` / `PROMO` in pages.js, Max: «плашку зверху, яка цей тиждень буде там висіти»)
  leads to the page; it goes by itself at the draw. Taps `promo`.
- Diary counts: the reader's `POST /api/site-admin/diary-count {ids, from, to}` (before its sign-in wall). Out: the owner,
  no mail, a throwaway mail, or a mailbox an older account has (`outs`, draw.js helpers). Every reader with a rating in
  the days and both counts: a block on /admin/readers. og card `giveaway` (letter r). The draw itself is by hand for now.

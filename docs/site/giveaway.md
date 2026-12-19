# Новорічний розіграш, /readcember (`web/giveaway.js`, `giveawayPage` in pages.js)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Max 2026-12-14/16: 5 Yakaboo e-certificates of 1000 ₴ for readers who, in December (Kyiv), give a first rating to 5+
  books (table `rated`, a book whose FIRST `rated` row falls in the month and is still rated; imports count) and have 1+
  diary entry that month (auto entries too). Opt-in: the ticked «Погоджуюсь з правилами» box + «Беру участь»
  (`POST /readcember/join` checks `agree`); a guest's card is the /login form with `next=/do/readcember-join` (back here
  joined, no /welcome), Google the same `next` (a script asks for the box first). Table `giveaway` (key, reader, at);
  dates, counts and path in `GIVEAWAY`; rules `web/giveaway.md` (one file, Max's to change). Diary counts: the reader's
  `POST /api/site-admin/diary-count {ids, from, to}` (before its sign-in wall). Out: the owner, no mail, a throwaway or
  shared mailbox (`outs`, draw.js helpers). Progress per reader: a block on /admin/readers. og card `giveaway` (letter r).
  Events `giveaway` `join` / `leave`. The draw (1 Jan, list hash + drand) is not built yet. The old weekly /dfadsafas
  (draw.js) never ran.

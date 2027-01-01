# Letters for newcomers (`web/tipmail.js`, words in `web/tip-*.md`)

- After the welcome letter a new reader gets up to three more (Max 2026-12-29), on days 2, 5 and 7: `tip-shelf` (Goodreads or
  a pasted list; under 5 books and nothing imported), `tip-chats` (Claude and ChatGPT; 5 books or more, no chat
  connected), `tip-places` («Хочу прочитати» and «Де взяти»; no shops or libraries chosen). The condition is looked at on
  the day of sending, so nobody is taught what they already do.
- Off by default. The owner reads them, mails himself a copy and switches them on at `/admin/mail/tip-shelf` (`mail-admin.md`); meta `tips:on`
  is that moment: later sign-ups get them, and those of the 7 days before it get the first two (`before` in `LETTERS`, Max 2027-01-01). Once a day from 10:00 Kyiv, not on the digest's day; 2 days between two
  letters; one that waited goes until day 14. They count toward the two optional letters a day (`maillog.js`).
- Table `tip_mail`: a row a letter sent, letter `off` = «Не надсилати поради» (link in the letter; in /settings/mail the
  switch shows only during a reader's first 14 days). The last run: meta `tips:last`. Sent and clicks per letter: the
  «Листи» block on /admin.
- Max edits the words on /admin/mail; `web/tip-*.md` is only the first text. Waiting for the reader app in the stores: a letter about Читалка and one about where to find
  legal EPUBs (Max 2026-12-29).

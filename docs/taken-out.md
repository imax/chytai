# Taken out

Features that were built and then removed by Max, as of the date given. This is history, not a ban: Max may bring any of
them back, and a removal says nothing about other features (a swipe taken out of one list doesn't mean no swipes
anywhere). Before bringing one back unasked, mention it to Max in one line. The why is in `docs/decisions.md`; the
feature's own file in `docs/` says more.

- Site: «Статті» (2026-11-10, to Max's blog; export in project files `chytai-articles-export/`), the homepage box for
  requests in one's own words (smart-search), SocialFetch for Threads, /community «Схожий смак», the «Запитай Chytai»
  block on the homepage, the book page's «Ще почитати» (hidden, `SHOW_MORE_READ`), the author page's «Що кажуть читачі» (2026-12-24, «поки»),
  hearts under readers' notes (2026-12-28; since 2026-12-29 the «Корисно» button on the book page instead);
  the book page's «Цитата» (2026-12-30) with the reader's sending of saved passages for it (`/api/reader-quotes`). Table
  `reader_quotes` stays as it was that day: a note deleted since is still in it, so don't show it again without a fresh
  sending, and only of what the reader chose to show.
- Reader: «Словничок» underlines, proactive hints and words prepared ahead; the recap «Що було досі» (parked on branch
  claude/project-thread-fnm48i), «Перед главою», «Як читати», «Що ви могли пропустити»; «Розмови»; «Ще почитати»;
  others' passages tinted in the text; minutes and «Цей тиждень», printing, «Дати почитати», OPDS links; the old
  screens (Пошук, Клуб, Бібліотека, the tab bar, the API key field), bottom tabs and the avatar sheet; «Ще читаю»;
  the home menu's «Позначити прочитаною» / «Зберегти на телефон»; the upload porn check (only «not Russian» stays); swipe-left row actions in «Мої книжки» («намудрили»);
  «Формати» in «Мої книгарні», Kobo / Amazon / Google Books links in «Де взяти» (2026-12-27; the site keeps both);
  a circled passage explained in a sheet right on a paper page's photo (2026-12-28, f0a1148); a page photo attached to
  the question field (2026-12-28: a question typed before the photo goes with it).

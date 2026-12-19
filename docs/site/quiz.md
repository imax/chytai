# Квізи (`web/quiz.js`, /quiz)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Max 2026-12-08 (variant А of canvas NfALgj7KcLBd6zMXyDc9bj): a few questions about a topic, a book or a list; the end is
  books from the catalog, never a score. Nonfiction first (`forBook`: genres in `QUIZ_TAGS`, none in `FICTION_TAGS`).
  For everyone (the pages, the book page's «Квіз:» line and a list's button). Quizzes are made only on /quiz (Max 2026-12-08: no «Квіз: створити» on book pages or lists; those show only a kept quiz: the book's own, else a topic or list quiz whose books hold it or its translation, `quizzer.withBook`, Max 2026-12-08). The homepage shows one quiz after «Події», at random from the last 5 someone answered (`quizzer.played`, a minute's cache; block `quiz`).
- A quiz is made once and kept (`quizzes`, one per book / list / topic key): Opus names as many books as the topic
  has worth reading, 3 to 50, well-known and less-known (Max 2026-12-08: «по деяких темах … три, по інших і 30 мало»;
  «книжок значно більше ніж питань»), `Ask.match()` keeps the catalog's (pieces of 10: match caps at 10), the rest
  become catalog books when book.ua, Google Books or Open Library know them (`Ask.addMissed` → `Ask.lookup`, the same
  path as /ask's fill: a Ukrainian edition, else an English original; source `quiz`, 100 a day, meta `quizbooks:count`;
  Max hears of them, «Книжки з квізу»; Max: «треба брати релевантні а не каталог … і потім додавати»), in Opus's order,
  the book or the list's books first, under 3 = `none`; books one can read in Ukrainian (a translation or a Ukrainian author) come first among equally good ones, in the pool and in the questions (MAKE's list marks them «українською»; Max 2026-12-08: «якщо є достойні варіанти»); Opus writes
  16 questions, each fact question from its own pool book, about the world the book shows, never what its author argues (Max 2026-12-08: «за Корнаї… якщо не читав то немає шансів») (no book gives two, «та сама книжка» is dropped, except a
  book's own quiz; fewer known books = fewer questions, under 5 = `fail`) (`book` required: what that book tells, shows or argues; one
  without a book is dropped as «без книжки»; Max 2026-12-08, variant А of canvas page «Питання v2»: a question that
  leads to no book is useless; questions don't depend on the number of books): 5 a level (`level` 1 easy, 2 for one who read a little, 3 for one who knows it well); no question about the reader's
  interests (Max 2026-12-08: «воно збиває ритм»; older quizzes' one, `right` -1, is never shown); Sonnet with web search checks them and that the named book holds
  it, a doubtful one is
  dropped (`dropped`), no check = `fail`. ~$0.3–0.5 a quiz. A restart reruns the last 15 minutes' `wait` (`resume`).
- The page follows the reader's level (Max 2026-12-08, variant А): it starts at 2, a right answer takes the next
  question a level up, a wrong one or «Не знаю» a level down. 8 shown
  (`QUIZ_SHOWN`), then «Ще питання» adds 5 while unasked ones are left (Max: «keep going»). Quizzes made before levels
  go in order. The start page has no covers (Max 2026-12-08: only its og card does). Over each question its book
  («Питання з книжки», `quiz-src`), after the answer «Про це в книжці» with «Хочу прочитати» (a signed-in reader's
  shelf gets it at once by `/api/entry`; the answer carries `want` and the run puts those books first, counted in
  `wants`); a book already on the shelf shows its status instead. A book's own quiz shows neither (one book) and keeps
  «Цікаво, хочу ще» (`more`).
- A run (`quiz_runs`): the page posts the answers (`i` = the question's index, `sig` right / wrong / dunno / skip /
  pick, `more`) to `POST /api/quiz/<id>/run`; Sonnet picks 3–5 books BY NUMBER from the quiz's pool minus the reader's
  read / reading / left ones (deeper books after right answers at level 3, starters after misses); the result is
  `/quiz/<id>/r/<run>`: books first (Max 2026-12-08: «зараз навпаки, як екзамен»): «Ще почитати», then «Ще на цю тему»
  (the rest of the pool minus what this reader read, reads or left, the homepage's cover grid), then «Відповіді» with
  «N з M правильно» beside it, no fold (every question the reader got: the right answer, a wrong one struck,
  «Не знаю» / «Не цікаво»; `quizScore`). A book's og card shows only that book's
  cover, never the pool (Max 2026-12-08); «1930-х» doesn't break at its hyphen (`keepDash`). Sonnet's two-sentence `text` is kept but not shown (Max: «звучить як слоп»). Its «Хочу прочитати» carries `quiz=<run>`
  to `/api/entry`, which marks the run's `wants` (the brief's metric: runs that led to a wanted book). Guests' clicks
  go through /login and lose it.
- Limits: readers 2 new quizzes a day, 6 for all (owner none; guests make none); runs 30 a reader or address, 200 for
  all. Runs and readers' quizzes unopened 180 days go (`cleanup`). A reader's new quiz mails + Telegrams Max.
- Chytai's own quizzes: only the few Max names (2026-12-08: Розстріляне відродження, Міфи Древньої Греції, Тоталітаризм
  в СРСР, Друга світова, «Колгосп тварин» Орвелла; «далі хай читачі»). An owner's book quiz may be a novel; readers'
  stay nonfiction. A book's quiz asks about what is inside the book (people, events, ideas, scenes), never the author's
  life or how it was published or banned (Max 2026-12-08: «якщо квіз про книжку то він має бути про книжку»; `subject`). A book that has a quiz shows its «Квіз:» line whatever its genre. Make one on production: `curl -s https://chytai.org.ua/agent/quiz -H "$H" -H 'content-type: application/json'
  -d '{"text":"…"}'` (or `{"kind":"book","ref":"<id>"}`), then `GET /agent/quiz` (all: status, cost, error) and
  `GET /agent/quiz?id=<id>` (questions, dropped ones with why, pool); a real run without a reader: `POST {"run":"<id>",
  "answers":[{"pick":1,"sig":"right","more":true}, …]}` → its books and text. `POST {"remove":"<id>"}` deletes a quiz and its runs, `{"id":"<id>","title":"…"}`
  renames one (both only with Max's OK in the thread). Titles are the topic's plain name, not a question (Max
  2026-12-08: «брр ну шо це назва»). Max deletes one under the quiz («Для вас»).
- Locally without a key: a fake SDK that answers by the system prompt's first words (`node -r mock.js`); run the site
  with `web/main.js` (with `NODE_OPTIONS=-r mock.js`) so «Хочу прочитати» has the jobs process.

# One word, names, «Про книжку», free-shelf classics (`server/glossary.js`, `server/word.js`, `server/bookguide.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Gone for everyone (Max 2026-12-05, «Імена й поняття» in its place); the code that made lists for readers, underlined
  words and showed the menu row was taken out on 2026-12-13 (no lists by parts, none for uploads, no
  `/api/glossary/start|at|status`, no `/agent/glossary/uploads`). What stays: the lists made before (free-shelf classics
  in `DATA_DIR/glossary/` and `glossary-v2/`, readers' own in `accounts/<id>/glossary/` and `…/glossary/v2/`) and the
  book's names; `/api/glossary` gives them (v2 flattened to `{form: meaning}`, minus forms that are names, Max's
  `free/glossary-fixes.json` laid over) and gloss.js `lookup` puts a selected word's or name's meaning on the
  selection's card at once. Don't bring the underlines back unasked.
- One selected word (renderer.js `wordCard`, signed-in readers): from the book's kept list, else `POST /api/word`
  (server/word.js, Sonnet low effort, ~1 s; one word = one meaning in a book, Max 2026-11-17: the first answer is kept
  by book + word for every reader and every sentence, `DATA_DIR/word-kept.json`, 5,000 at most). A capitalised word
  gets the `NAME` prompt (only what the sentence shows, never a guessed kinship); answers go through `tidy()`. A name of several words is asked about and kept whole from either half (`nameSpan` in word.js: «Tommy» and «Barnes» = «Tommy Barnes», Max 2026-12-22, bot №4; a title like «Captain» stays itself), and looked up whole in the index first. One that
  thinks aloud (a «?», «але в контексті», bot №20 2026-12-19) is asked once more and never kept (`unsure`). A name the book's «Імена й поняття» has comes from there first, never from the kept answer (Max 2026-12-20; names-index.md). The
  reader's «Адмінка» «Одне слово» = selected words, how many were in the book's list (`word-list`), and the cost.
  Proactive hints and words prepared ahead were tried and Max said no (2026-11-17): don't bring them back.
- A free-shelf list by hand, still possible (only with Max's OK in the thread, one book at a time):
  `curl -s https://app.chytai.org.ua/agent/glossary -H "$H" -H 'content-type: application/json' -d '{"book":"kulish-chorna-rada.epub"}'`
  (`"v2":true` = Opus's levelled list, then `sweep()`, `homographs()`, `plain()`; `"tidy"`, `"strict"`, `"homographs"`,
  `"plain"`, `"dry"` rerun one step); `GET` the same address = what is made and what runs. Each Opus answer is kept in
  `<book>.json.parts/`, so a restart loses nothing (`resume()` 30 s after start). Locally: a JSON in `<DATA_DIR>/glossary/`.
- `app.chytai.org.ua/?new` shows the empty shelf's start screen over one's own books (Max, to look at it).
- «Про книжку» that helps to read (Max 2026-11-18, `server/bookguide.js`, `GET /api/guide?book&title&author`, home.js
  `showGuide`): «Про книжку» and «Чому варто читати» (`BEFORE`, `BEFORE_V`, Opus once a book, for any EPUB; made when
  the book opens, renderer.js after `bookOpened`, or «Про книжку» does; a v1 answer is made again then). No site
  description, no «Як читати» (Max 2026-11-20: condescending), no level or pages; the link «Сторінка книжки на Chytai ↗»
  (or «Додати на Chytai ↗») is back at the foot of the dialog and the panel's block (Max 2026-11-22). A paper
  book gets the same from its title, author and the site's description (`guide.paper`, kept by title + author as
  `p<hash>`, made when its panel opens; a book the model doesn't know is kept as `none`), in the dialog and in the
  panel's inline «Про книжку» (home.js `aboutBlock` / `loadGuide`); the description shows only for a PDF or when the guide can't be made. Kept by the text's hash (`DATA_DIR/guide/<key>.json`, same file = one guide for all), unused
  180 days → gone. Made also as soon as a book is added (Max 2026-12-07: an upload after `titleFromPages`, a paper book, a
  free-shelf take; `guideOnAdd` in server/index.js, same caps), so the panel has it at once. EPUBs only, no publishers' books. Caps $5 a day for all (`GUIDE_DAY_USD`, Telegram once), $1 a reader
  (guests together), Max none; stats day `guide`. Opens from the home book menu, the book's «⋯» (no panel block since 2026-12-05, Max) and the title in the
  book's top bar, e-book and paper alike (`act-title-about`; gone 2026-12-01 by bot №106, back 2026-12-02 by Max). No «Перевірте себе», no change to «Зміст» (Max).
  The recap of a started book («Де ви зупинилися / Що було досі / Хто тут хто») was taken out on 2026-11-19 (Max: it
  retold what he read the day before; «Хто тут хто» = the names card): don't bring it back, nor a recap guessed by
  days away, nor «що ви могли пропустити» (Max: condescending).

- «Перед главою» (chapter notes, flag `chapter-intro`) was taken out on 2026-12-13 (Max: «викидай»); `/api/guide/intro`
  answers `none` for old pages. Don't bring it back unasked. A recap «Що було досі» after a reading break was built and
  parked the same day (Max: «давай без цього поки»): branch `claude/project-thread-fnm48i`, `server/recap.js`.
- A wrong or needless meaning Max reports in a free-shelf book (bug reports): `free/glossary-fixes.json`, per book
  `drop` (a dictionary word with all its forms, or one form) and `set` (form → [meaning, level, word]; give every
  form of the word the same meaning), laid over the kept list by `/api/glossary` (`glossFixed`); the file on the
  volume stays as made. A first list (no levels) takes only `drop`. Forms of one word often carry different wordings (334 of 364 in «Чорна рада»).
- Names (Max 2026-11-17: the card made up who «Васюта» was): `buildNames` (glossary.js, `NAMES`) has Opus read a
  free-shelf book whole once (Чорна рада $0.93, 2.5 min) and describe its people and places, kept in
  `DATA_DIR/glossary-names/<book>.json` (`names: {form: [about, full name]}`), sent by `/api/glossary` as `names`.
  Never underlined: only the one-word card reads them, for a capitalised selection (gloss.js `lookup`, ui `word-name`).
  Forms that mean two people, and words written small more often than capitalised, stay out (`parseNames`). Made when
  a signed-in reader first opens a book (Max 2026-11-17; not guests since 2026-12-11: robots on /free/ links came as
  guests, $4 a day; `namesOnOpen` in server/index.js from `/api/book`): a
  free-shelf book once for all, a reader's own EPUB in `accounts/<id>/glossary/names/`; 10 books a day, 2 a reader, 2 at
  once, a failed one not again until a restart, Telegram once when the day's cap is hit; no PDFs, no publishers' books.
  By hand: `POST /agent/glossary {"book":…,"names":true}`; status under `names` in `GET /agent/glossary`. A reader's own
  EPUB again (Max's OK): `POST /agent/glossary {"acct":"<id>","book":"<file>","names":true}`, status `GET ?acct=<id>`.
  A book about real people (memoir, history) says who the person really was, never a retold sentence (Max 2026-12-05,
  «Любченко — письменник, який згадує про інше місце»). A card says only who or what it is to the story, ≤8 words (Max 2026-11-22, variant C of bug report №29: «Біллі —
  головний герой», not a biography); never how someone's story ends, even when the book tells it early; a publisher's
  note on the author before the text gives no cards. A name never gets an underline: `/api/glossary` drops a v2 form
  that is in the book's names (Max 2026-11-22). Trial of prompts on two books: `scripts/gloss-try/` (on branch
  claude/project-thread-slufc6; run on Max's Mac).
  word.js asks NAME only for a capital mid-sentence (`midName`): «Кармазини!» at a sentence's start is a word.
  Trial prompts and answers: project files `chytai-gloss-try/run/` (`ahead.js`: Sonnet vs Haiku, one word 1.1–1.8 s).
- New free-shelf classics from Wikisource: `scripts/wsbook.py` (recipe at its top). Many school works exist there only
  in 19th-century spelling (Кайдашева сім'я 1879, Квітка, Шевченко's 1840) or not at all (Старицький, «Сто тисяч»,
  Кобилянська's «Земля»); the 1876 Prague «Кобзарь» reads fine. A «Версії роботи» page is no text: free-shelf.py now
  skips an EPUB with under 5,000 characters («Хіба ревуть воли» came in as one line and was taken off).
- What Wikisource lacks, in modern spelling: OpenBook (sites.google.com/view/openbook2, Max's find 2026-11-16). A work's
  page embeds Google Drive files: `https://drive.google.com/uc?export=download&id=<id>`, the EPUB is the first id that
  is a zip. Same `wsbook.py` with `files` (its OPS/chapter-N.xhtml in order); a play in one file takes `split`. Leave out
  their notes and «Пояснення слів» chapters and their own covers («Відкрита книга» design); `source` in shelf.json =
  the work's page. «Сватання на Гончарівці» has Kvitka's Russian stage directions: Max chose to translate them (his lines
  stay), `tr` = `scripts/wsbook-tr/<name>.json` {source: translation}, applied per paragraph, a note on the title page.
- A shelf book with `"from": "YYYY-MM-DD"` in free/shelf.json stays hidden until that Kyiv day (`notYet`, server/index.js), its file on
  the volume too. The site's web/seed/free.json has no such date: add the book there on the day itself. A text still protected in the
  US goes only on the reader's volume (`DATA_DIR/free`), never in this public repo; its line and cover are in the repo. Authors free
  from 2027-01-01 (Підмогильний, Плужник, Куліш, Довженко): texts from Вікіджерела and osvita.ua (`source`).

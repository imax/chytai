# Reader «Згадані книжки» (`server/mentions.js`, `src/renderer/mentions.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader «Згадані книжки» (Max 2026-11-26, variant А + 1 of canvas Tr7MtCsSnwRHxpKUgyDuTS; `server/mentions.js`,
  `src/renderer/mentions.js`): books named in explanations and in the book's text. Opus writes a work's title as
  `[«Уліссі»](book:Джеймс Джойс|Улісс)` (src/ai.js systemPrompt: text as in the sentence, target author|nominative);
  it also names the book an idea in its answer comes from or is best read in, in that very sentence, 0–2 an answer,
  never a list or a «read more» line (Max 2026-12-13, bot №20, variant А of canvas V4SPsMbR8TjhXasUDsgoS9: Гоббс → «Левіафан»);
  the page turns it into `a.bk` (`Mentions.prep/post` in renderer.js / paper.js `md`), a tap opens the card. A kept
  explanation (`PUT /chats`, paper chats too) without links goes to Haiku (`CHATS_PROMPT`) for `{q, title, author}`;
  `q` = the words as written, linked on the page at render, the stored text never changes. The book's text: Haiku
  reads each bookguide piece (`guide.units`) once for all readers (`TEXT_PROMPT`, `DATA_DIR/mentions/text/<guide key>.json`,
  180 days unused); a title from the text is underlined and kept only when the catalog has that book by its author
  (`mentions.textShown`; Max 2026-12-08, bot id 148, variant Б of canvas Y2UfYySqW1pEcahyhDbfL3: «читають «Апостолів»»
  in a church was a book; `/api/mentions/text` answers `building` while it asks the catalog; older text-only titles that
  fail stay stored, unshown: `mentionShown`); `GET /api/mentions/text?book&href&c` when a chapter opens; the page underlines the first `q` of each
  book with CSS Highlight `bk` (never the DOM), «Налаштування» → «Згадані книжки» Підкреслювати / Ні (`#set-mentions`, `mentions`, per device; out of «Аа» since Max 2026-12-08: «Аа» is only how the text looks). The
  catalog match (`catalogFind`, title start + surname; a title with no author only whole, `fitsTitle`: «біблію» was «Біблія комедії», bot №38) is kept for all in `DATA_DIR/mentions/cat.json` (20k, not found
  asked again after 7 days, and by a card's tap after an hour, `mentions.again`: a book added to the catalog later, Max 2026-12-19; a card whose Cyrillic title found nothing asks Haiku for the English edition once a
  book, `mentions.viaEnglish`, bot №4 2026-12-08). A title still not found gets its original (Max 2026-12-13, bot №17/№21,
  variant Б of canvas KmfRwDUWg3EKMP2MX6brrZ): `mentions.origin` asks Haiku once a title for all (`ORIG_PROMPT`: title,
  author, year, lang, English edition), then a cover by it from the site's `/api/reader-covers` (`mentionCover`, the
  first /t/ copy), kept as `o` on the miss in cat.json (null = Haiku doesn't know); 3 at once, the mentions caps;
  a cover not found is looked for again after 1, 2, 4… days, 30 at most (`coverAgain`, from `GET /api/mentions`, no Claude call; bot №12, 2026-12-24), and the home's block is drawn again when it comes (scratch.js `mentLater`); started by the card, by a new title in `keepMentions` and by `/api/mentions` (a few a call). The card shows the
  original (`original` in `/api/mentions/card` and each list entry; lists and home rows take its cover); its English
  edition saves `viaEnglish` and `wantnew` their Haiku call. Then `viaEnglish` (once a title, `en2`) looks in the catalog
  for the original's title, its English edition's, and a Cyrillic book the site's search finds by those titles by the
  same author (`byOriginal`: «Багатство народів» = «Дослідження про природу і причини багатства народів»); a find is the
  card's book for all. `mentionOrigin` runs both in the background. A reader's list = items kind `mentions` per book (`{id, title, author, chats, text, gone}`,
  not in `tally`); `GET /api/mentions[?book]`, the card `GET /api/mentions/card` («Де взяти» from the site's
  `/api/reader-want` with `hrefs`), «Хочу прочитати» `POST /api/mentions/want` (site `/api/reader-wantit`),
  «Прибрати зі згаданих» `DELETE /api/mentions?book&id` on every card, also one opened from a title in the text or an
  explanation (Max 2026-12-20: a wrong one, or one he doesn't like, met while reading; then `?book&title&author`, a title
  not kept yet is kept as gone): gone for good in that book, its line in the text goes (`/api/mentions/text` leaves it
  out) and its links in that book's explanations are plain words (`gone` in `GET /api/mentions?book`, mentions.js `prep`). «Додати в тему» on the card (Max 2026-11-28, variant A of canvas
  4NY9k5VDz5rgvscFk2sGwV, bot №87; «Де взяти · від N ₴ ›» folded under where it was met, `Want.buyFold`, Max 2026-12-20, bot №21: the whole block there
  «виглядає жахливо»; the button under the rows): a row under «Про книжку», the topics unfold in the card
  (`GET /api/scratch/topics`: names, counts, hand-added books; the last five, a search, «+ Нова тема» = `POST /api/scratch`
  with `mention`), then «Тема: … × + ще». The book goes in as a hand-added book (`PATCH /api/scratch/:id {mention, on}`,
  scratch.js `mention`: an `ai.books` entry with `wanted` and `mention` = the book it was met in, shown «Згадано в «…»»;
  out again = spliced); `run` merges the entry as it is when Opus answers, so a book added meanwhile stays. The same
  row in one's own book's «Про книжку» (Max 2026-12-05; `#ab-topic`, `Mentions.ownTopics`) puts the book in as `mine`
  (`PATCH {book, on}`, as «Нотатки»' book page); both rows are `picker()` in mentions.js, and `/api/scratch/topics` gives
  each topic's `mine` paths. Its own page in the panel (Max 2026-12-02: «не частиною нотатків, а самостійно»): one row a source book (count, first titles, a fan of covers, as a topic's row; Max: «безкінечна сторінка»), a tap opens that book's titles under its title alone, one a row with why it is there as the book's «Ще почитати» (Max 2026-12-03; scratch.js `msrc`, `mwhy`, back by ‹ / Android's back; its head, cover, title and «Продовжити читання», opens that book, `.nx-bookopen`, Max 2026-12-04). The book itself, or another edition of it, is never among its own titles (Max 2026-12-06): `mentions.isSelf` drops it before it is kept, scratch.js `notSelf` hides what older lists hold. The why (`why` on the entry, `mentionWhys` in server/index.js, queued after new titles and when `/api/mentions` sends one lacking it, answer `whys`): the book's «Ще почитати» when it has the same title, else Opus once a title (mentions.js `whys`, `WHY_PROMPT`) from the explanation's paragraph or the text round it, within the mentions caps; no words = `whyTried`, asked again in 7 days. All lists now: `POST /agent/mentions {"whys":true}`;
  «Нотатки» keeps only a book's tab «Книжки». The card from the list shows where the title was met (Max 2026-12-02:
  «як подивитися це пояснення»): `GET /api/mentions/where?book&id` → the explanations naming it (3 newest; only their
  chapter or page, no passage or paragraph: Max 2026-12-14, bot №3) and the text's chapters; the card draws no rows of
  them (Max 2026-12-16: «клікабельне пояснення краще»): «пояснення» / «у тексті» in its «Згадано в …» line are links
  (mentions.js `fromHtml`) to the newest explanation and the first chapter (`Shell.go`: `chat` /
  `paperChat` opens the explanation's card, `text` = the chapter's spine href). Caps $3 a day, $0.5 a reader, Max none; stats day `mentions`. Old
  explanations: `POST /agent/mentions {"run":true}` (`acct` for one), status `GET /agent/mentions` (done once 2026-11-26).
- The card opened from the book being read (a title in its text or in its explanation, `here`) has no «Згадано в …» line
  (Max 2026-12-22, bot №1: the reader is in that book); from the lists, topics and home it stays.

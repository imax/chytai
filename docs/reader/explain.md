# «Пояснити» / «Запитати»: model, put-away explanations

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader «Пояснити» / «Запитати» model (Max, 2026-11-17): «Модель для пояснень» in the reader's settings, only the
  owner sees it, his choice is every reader's (`state.shared.model`). `claude-opus-5-5-fast` = Opus 5.5 in fast mode
  (src/ai.js `speed: "fast"`, 2× price, normal speed on a 429), counted as its own model in costs; fast for Max only,
  other readers get plain Opus 5.5 (the explain route drops `-fast` for them). «Переклад» is
  on `translateModel` (Opus 5.6 at low since 2026-12-25: 6 passages, whole answer 3.0 → 2.1 s against Sonnet 5.5, $0.004 →
  $0.008, more natural Ukrainian; Sonnet 5.6 1.8 s, a little clumsier; Haiku got the sense wrong). Compare models on real requests: kept cards are `items` kind `chats` on the reader's
  /agent/sql; the container has no key, so run the script on Max's Mac (Desktop Commander, nvm node 22, key from
  ~/Projects/chytai/.env, `.tmp/model-bench`). 2026-11-17, 12 requests, first word / whole: Opus low 4.5 / 9.8 s,
  Opus fast 1.1 / 3.3 s, Sonnet 0.8 / 5.5 s; Haiku got facts wrong.
  Since 2026-12-25 every reader's model is Opus 5.6 at effort medium (`EFFORT` in src/ai.js; the other models run at
  low). 6 requests, first word / whole / cost: 5.5 low 2.2 / 7.6 s, $0.030; 5.6 low 0.9 / 4.9 s, $0.027 (one wrong
  fact); 5.6 medium 0.9 / 5.2 s, $0.027. Opus 5.6 has no fast mode on the Claude API, so the fast option stays 5.5.
  Book links: 31 kept cards where 5.5 had named one, asked again: 5.5 names a book in 21, 5.6 medium in 24 (24 books
  each). Always rerun the old model too: the kept answer alone overstates it.

- A selected passage that is not Ukrainian is translated on the selection's card at once (Max 2026-12-30, like one
  word's meaning), in place of the passage; no «Переклад» button in the row. renderer.js `trCard`: 0.5 s after the
  selection's ends rest (`TR_WAIT`, on top of epub.js's 250 ms), a new selection or a closed card aborts the request,
  the visit's last 50 are kept in memory. Same model and prompt as «Переклад» (`mode: "translate"`, `quick: true`: the
  cost counts, the account's daily number of explanations doesn't). Not kept in «Запитання», so «Щоденник» doesn't
  count it. «Перекласти» to tap instead: over `TR_AUTO_MAX` (1000) characters, a guest, Claude switched off, an error.
  An explanation's card keeps its «Переклад». «Вигляд» (Аа) → «Переклад виділеного: Одразу / Кнопкою» (the account's
  `autoTranslate`, on by default, every device; Max the same evening: «іноді прикольно працює, іноді не дуже»): with
  «Кнопкою» the card's row has «Переклад» again (key T), which opens a kept card. The card has no mic since then: the
  phone's keyboard dictates; the question about the book and a note's field keep theirs. Count: `auto-translate` in the reader's `ui`. December 2026: about 180
  such passages a month (questions, translations, notes) × $0.008.

- Reader: an explanation put away (its card closed) is a two-line block under the paragraph its passage ends in; a
  tap opens the whole text there and closes it (Max 2026-11-17, like the old articles' inline block; the dotted
  underline before it took every tap on the passage, so «Словничок» words and a selection for a note did nothing).
  Nothing is drawn over the passage. The block is CSS only (`askBlocks` / `askTap` / `askCss` in renderer.js: the
  paragraph's `data-ask` + `::after`): never insert nodes into the book's DOM, every CFI (places, notes, explanations)
  would shift; epub.js `ignoreClass` is too buggy for that. After a layout change call `redrawMarks()`.

- No repeats in one book (Max 2026-12-20, «Троянки», «Любий друг»: the same background 5–7 times). An account's new
  explanation of a selection in an e-book (not a translation, not a follow-up) gets the reader's recent explanations
  in that book: `earlierExplained` in server/index.js (kept `chats` before this place by CFI, by time; 8 to 11 of
  them, the window moves in steps of 4 so the list stays the same between steps), the page sends `book` and `cfi` in
  the context (runTurn). src/ai.js `firstMessage` puts each as its own block with a cache breakpoint after the last
  (the next card reads them from the cache) and adds `EARLIER_NOTE`: don't repeat them, a few words where needed, no
  «як я вже казав». The kept card's messages leave them out. A page's own `earlier` is dropped. Paper books already
  had their earlier questions; their note got the same «don't repeat background» line. The system prompt is unchanged.

- Names from the book's «Імена й поняття» (Max 2026-12-20): an account's e-book explanation gets the index entries the
  passage names, up to the reader's place, as `<book_index>` + `NAMES_NOTE` in the last text block (after the earlier
  cards' cache breakpoint): `indexHere` / `namesIn`, details in names-index.md.

- The selection's card over a phone's keyboard (Kolia's video, 2026-12-31: it flew off the top): `keyboardGap` in
  renderer.js sets `--kb`, what the keyboard covers less how far the page itself has moved (`visualViewport.offsetTop`),
  on the viewport's `resize` and `scroll`. iOS moves the page for a focused field after the resize, so without `scroll`
  the card went up twice. A tap on the field also focuses it with `preventScroll`, so the page stays where it is.
- Dragging the sheet «Пояснення і нотатки» by its head: only `transform` moves while the finger does, on a sheet already
  at its tallest; the height (`--panel-top`) is set once, at the end. A new height at each move was a full layout and jerky.
- The explanation prompt is not changed blind (Max 2026-12-31): live answers before and after first, his OK, then main. That
  day a rule «a request to translate gets only the translation» was added and taken out: «Переклад» does that.

- Context first, not grammar (Max 2027-01-02). The earlier cards in the request (2026-12-20) were copied for their form too:
  13 of his Churchill passages asked again gave a phrase-by-phrase walk through the wording in 12, on Opus 5.6 and on 5.5
  alike, and in 3 and 1 without the earlier cards. So `EARLIER_NOTE` ends with «not a model for this answer», and the system
  prompt asks for the translation in one line first, then what stands behind the passage; an idiom or wordplay is one point,
  never the whole answer; bullets open with a Ukrainian label naming the subject. With that, 0 of 13, the earlier cards kept.

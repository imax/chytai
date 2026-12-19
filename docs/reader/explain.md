# «Пояснити» / «Запитати»: model, put-away explanations

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader «Пояснити» / «Запитати» model (Max, 2026-11-17): «Модель для пояснень» in the reader's settings, only the
  owner sees it, his choice is every reader's (`state.shared.model`). `claude-opus-5-5-fast` = Opus 5.5 in fast mode
  (src/ai.js `speed: "fast"`, 2× price, normal speed on a 429), counted as its own model in costs; fast for Max only,
  other readers get plain Opus 5.5 (the explain route drops `-fast` for them). «Переклад» stays
  on `translateModel` (Sonnet). Compare models on real requests: kept cards are `items` kind `chats` on the reader's
  /agent/sql; the container has no key, so run the script on Max's Mac (Desktop Commander, nvm node 22, key from
  ~/Projects/chytai/.env, `.tmp/model-bench`). 2026-11-17, 12 requests, first word / whole: Opus low 4.5 / 9.8 s,
  Opus fast 1.1 / 3.3 s, Sonnet 0.8 / 5.5 s; Haiku got facts wrong.

- Reader: an explanation put away (its card closed) is a two-line block under the paragraph its passage ends in; a
  tap opens the whole text there and closes it (Max 2026-11-17, like the old articles' inline block; the dotted
  underline before it took every tap on the passage, so «Словничок» words and a selection for a note did nothing).
  Nothing is drawn over the passage. The block is CSS only (`askBlocks` / `askTap` / `askCss` in renderer.js: the
  paragraph's `data-ask` + `::after`): never insert nodes into the book's DOM, every CFI (places, notes, explanations)
  would shift; epub.js `ignoreClass` is too buggy for that. After a layout change call `redrawMarks()`.

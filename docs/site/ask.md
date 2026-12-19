# «Що почитати далі?» (`web/ask.js`, /ask)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- A field on /ask (guests too), Claude names 15 books, `Ask.match()` keeps the catalog's (store.findWork,
  then search by title start + same author), Ukrainian edition, series start, one per author/series.
  Claude also says `fit`: how many of its books truly fit (3–10). `Ask.get()` names the top `fit`: the catalog's as cards
  (at least 3 from further down when we have them), the rest as grey text in the plain list («Інших книжок … поки немає»).
  Each answer at /ask/<id>, open to anyone; same text again = kept answer. Unopened 180 days → deleted.
  Max (owner only) deletes one with «Видалити» on its page (`POST /ask/<id>/delete`, `Ask.remove`).
  A restart (deploy) cuts answers off mid-call: at start `asker.resume()` reruns the last 10 minutes' `wait` / `fail`.
  The answer page shows a plain «Автор, «Назва»» list (copyable); /ask lists `asker.recent()` by `topic` (Claude names it in
  the same call; older rows get one from Opus at start, `asker.topics()`).
- Books an answer names that the catalog lacks become books (`Ask.fill`, after each answer, source `ask`, 50 a day,
  meta `askbooks:count`): a Ukrainian edition by book.ua's GraphQL search (`catalogs.bookuaSearch`), then by Google
  Books / Open Library (readerbooks `confirm`); else the original, only when it is English (Claude's `lang`; Calvino's
  Italian came in as English, 2026-11-13); found ones move from the grey lines to the cards, Max hears
  of them. No Ukrainian edition found → the grey line shows the original title (`ukFound: false`). Over kept answers:
  `GET /agent/ask-books` (dry, ask again for the result), `POST {"run":true}` only with Max's OK in the thread.
- Try the prompt on production's catalog without keeping anything (30 a day):
  `curl -s https://chytai.org.ua/agent/ask -H "$H" -H 'content-type: application/json' -d '{"text":"…","model":"claude-sonnet-5-5"}'`.
- Locally without a key: preload a fake `@anthropic-ai/sdk` (`node -r mock.js web/server.js`, ANTHROPIC_API_KEY=dummy).

- While Claude answers (20–30 s), the waiting page shows one line that changes every 4.5 s (`ASK_STEPS` in pages.js, like
  the book page's overview), then the whole answer (Max 2026-11-13: not the books one by one).

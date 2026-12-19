# «Читання з поясненнями», /tekst (`web/tekst.js`, `web/tekst/`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Max 2026-12-04: texts free of copyright (life + 70 years; Багряний 2034, Вишня and Довженко from 2027-01-01) with
  explanations made ahead, «rabbit hole», no account. Own look, no site menu (`look.css`, `read.js` inlined in the page;
  the text drawn by the page from the inline JSON). /tekst = the list (`shelf.json` = order) and «Запропонувати текст»
  (`POST /tekst/suggest`, 5 an address a day, `DATA_DIR/tekst-suggest.json` last 500, mail + Telegram Max).
- A text: `annotate.js <slug> --depth 3 --max 60 --check` on Max's Mac (project files `chytai-annotated/gen/`, texts in
  `chytai-annotated/texts/<slug>.txt|json`, outputs in `out/`): Opus notes on lines, cards that link `[words](t:id)`,
  hook, walks (`paths`: under the text as «Куди веде текст», only where each ends, `end`, ≤10 words in the nominative, a tap opens that last card with the trail from the line; Max 2026-12-04, no quotes, no steps), then a fact check with web search (~$4–7 a text).
  Then `python3 scripts/tekst-build.py <slug> <out.json> <text.txt>` → `web/tekst/<slug>.json` (prints notes not found
  in the text and links to no card) and the slug in `shelf.json`. Every step is an address (`#n3/card-id`).
- «Пояснити» on a selected passage (`POST /tekst/<slug>/explain`, streamed text): only a passage of that text, Opus low
  effort, 3 an address a day, 100 for all (`LIVE_VISITOR`, `LIVE_DAY`); the same passage again = the kept answer
  (`DATA_DIR/tekst-live.json`, 3,000). AI label «Тексти з поясненнями»; analytics: /api/seen and taps block `tekst`
  (section «Тексти з поясненнями»).
- The list shows a cover a text (Max 2026-12-04, variant А2: a public-domain picture from Commons in black and white on a
  colour, no counts of explanations anywhere): `web/tekst/covers.json` (img, bg, alt, one short line), files
  `web/public/tekst-img/<slug>-<n>.jpg` (cached a year: a new picture = a new n). A new text needs its entry.

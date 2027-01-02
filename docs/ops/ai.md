# Claude calls: spend, prompt caching, models

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- AI spend (`web/aiusage.js`, `server/aimeter.js`): every Claude call in both apps is counted by patching the SDK once
  per process (no caller can skip it; feature = the calling file). Site table `ai_usage` (day, app, feature, model,
  tokens, searches, cost); the reader keeps `state.stats.days[day].ai`, the site copies it hourly. Telegram once a day
  when the day passes $25 (Max) or a feature costs >2× its 7-day median and >$3; «AI за добу» in the technical report.
  A new feature file gets a Ukrainian name in `LABELS`; new models go into `PRICES`. The Console
  (platform.claude.com/cost, no admin key here) also sees what our code doesn't call.

- Prompt caching (Max 2026-11-19: watch it ourselves, not wait for Anthropic's mail). Every call puts its fixed text
  first (system prompt, then whatever repeats across calls) and `cache_control` after it; dates, a reader's data,
  book text and pictures go after the breakpoint. Below 512 tokens (all our 5.x models) nothing caches, marker or
  not. Check a new call on `ai_usage.cache_read`. The tech report's «Кеш промптів» line (`aiusage.cacheLine`, only on a day a feature broke) gives
  the day's share read from the cache, the week against the week before, and who sends most uncached; a feature
  that usually reads ≥30% from the cache and today under half of that sends one Telegram line (`cacheBroken`; judged per
  calling file, not per label: «Проби» joins genretrial, which caches, and origtrial, whose prompt is too short to, and
  their mix alone set off a false alarm on 2026-12-02). The
  total alone moves with the mix: on 2026-11-19 Anthropic's «−31%» was the overview loop gone (cached) and new
  features sending book text and pictures (never cached), no prompt broke.

- Haiku 5.5 thinks by default and its thinking counts toward `max_tokens` (2026-12-13: with 300 every «Згадані
  книжки» original came back empty, «no JSON»). A short-answer call (a lookup, a yes/no) sends
  `thinking: { type: "disabled" }` (accepted at effort high or below; the default is medium) and room to spare. Sonnet 5.6 refuses `disabled` (400): leave `thinking` out, effort `low`.

- «Відгуки в інтернеті» (`web/advice.js`, ≈$0.07 a book, Opus + 3 searches) by itself, since 2026-12-30: at most 40 a day
  from the backlog (`AUTO_BACKLOG`), 60 with what readers rate or want by hand (`AUTO_DAILY`; those go first). The backlog is
  only books whose page a person opened in the last 30 days or two readers rated (`worth()`), most opened first; the rest
  wait for a click on their page. An import queues nothing by itself, the daily sweep picks from it.

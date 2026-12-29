# Letters about a reader's own things (`web/personalmail.js`, `web/maillog.js`)

A new follower, an answer or a mention in the Club, the most helpful review (Max 2026-12-29).

- **The day's limit:** `CAP` (4) such letters a reader a day, counted in `mail_log`. `personalMail.hold(...)` before a
  send: over the limit the news goes to `held_mails` and comes in one summary (kind `summary`) from 19:00 Kyiv, or from
  10:00 the next day. So 5 a day at most, and nothing is lost. A new letter of this sort: add its kind to `KINDS` and
  call `hold` first. The digest, news, «Хочу» and the like have their own cap (`OPTIONAL` in maillog.js).
- **«Ваш відгук на «…» тепер найкорисніший»** (kind `helpful`): only when a review gets the green «Найкорисніший відгук»
  (`leader` in notelikes.js: from 3 votes, more than any other, two reviews or more on the page), and each time it wins it
  back from another; `note_tops` keeps the last author written to for a work. The `personal-mail` job looks every half
  hour, 10:00–21:00, not on the Friday letter's day; the votes must be 30 minutes old. No names: the site doesn't show who
  voted. Switch: `readers.helpful_mail` in /settings/mail, one-click `/helpful-mail/unsubscribe/<id>/<digest token>`.
- The jobs process holds entries in memory from its start, so reviews are read from the table.

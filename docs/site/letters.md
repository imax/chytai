# Letters about a reader's own things (`web/personalmail.js`, `web/maillog.js`)

A new follower, an answer or a mention in the Club, «Корисно» under a review (Max 2026-12-29).

- **The day's limit:** `CAP` (4) such letters a reader a day, counted in `mail_log`. `personalMail.hold(...)` before a
  send: over the limit the news goes to `held_mails` and comes in one summary (kind `summary`) from 19:00 Kyiv, or from
  10:00 the next day. So 5 a day at most, and nothing is lost. A new letter of this sort: add its kind to `KINDS` and
  call `hold` first. The digest, news, «Хочу» and the like have their own cap (`OPTIONAL` in maillog.js).
- **«Ваш відгук позначили корисним»** (kind `helpful`): every half hour (`personal-mail` job, 10:00–21:00, not on the
  Friday letter's day), at most one a day with all the new votes in it. A vote waits 30 minutes; one reader's vote for one
  review is written about once, ever (`note_like_mails`). No names: the site doesn't show who voted. Switch:
  `readers.helpful_mail` in /settings/mail, one-click `/helpful-mail/unsubscribe/<id>/<digest token>`.
- The jobs process holds entries in memory from its start, so the note is read from the table.

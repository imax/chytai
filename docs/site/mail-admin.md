# /admin/mail: the words of the site's letters (`web/letters.js`, `web/mailadmin.js`)

Max changes the letters' words himself, without a thread or a deploy (Max 2026-12-31: «адмінка з імейлами»).

- `LETTERS` in letters.js lists every letter the site sends by itself. `file` = the whole letter is Markdown (welcome, the
  newcomers' three, applink, giveaway); `fields` = only the words around someone's text, a book or an event. The first
  words are in the code or the .md file; what he publishes is meta `letter:<key>` ({ words, at }) and wins over them, so
  **changing a .md or a default does nothing for a letter he has published**: look at `letters.saved(key)` first.
- Inserts are `{name}` and the like; each letter's own are in `vars`, an unknown one is refused.
- The page: the letter redraws while typing (`POST …/preview`), «Надіслати собі» mails what stands in the form,
  «Опублікувати» keeps it, «Повернути початковий текст» drops it. The welcome letter and the newcomers' three have
  a switch too. `mailSample` in server.js makes the example each letter is shown with.
- A new letter: an entry in `LETTERS` (key = its mail_log kind), its words through `letters.words(key)` / `say`, an example
  in `mailSample`. The Friday letter and the one-off one stay on /admin/digest.
- Not there: letters to Max himself, and the lines about each book in «Хочу» (wantmail.js `line`).

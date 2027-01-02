# Readers' notes, private notes, chats on /mcp

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- A private note on a shelf book («для себе», Max 2026-12-08: why he wants it, «хочу переклад»): `entries.memo`, any
  status, only the reader sees it. `store.publicEntry` drops it, so the feed, readersOf and others' shelves never carry
  it; a new place that shows someone's entry to others goes through publicEntry. No letter to Max for it (private).
  MCP: `private_note` on add_books (a book already on the shelf gets it added after its own) and update_book (replaces;
  "" clears), list_my_books gives it back; `note` stays the public one. The site's form takes `memo` on
  `POST /api/entry/:id`. Shown only to its writer (Max 2026-12-08, «Так, усюди»): «Для себе: …» under one's own shelf row
  (`memoLine`, the shelf route strips `memo` for any other viewer and for `?public`), under the status button on the
  book page («змінити» → /me/book), the form's field «Для себе» («Бачите лише ви.»), and in the reader's «Хочу
  прочитати» card (`/api/reader-want` → `memo`, want.js `.r-want-memo`, read-only).

- Chats on /mcp (`web/mcp.js`): Claude.ai and ChatGPT name themselves by their metadata document's URL. When their
  site refuses our server (claude.ai's Cloudflare 403'd Fly from 2026-11-28: «Цей чат не зареєстрований у Chytai»),
  the last good copy, else `KNOWN_CLIENTS`, stands in; a failed fetch is tried again after a minute. Log line
  «mcp: client metadata <url>: …»; a new big chat whose document fails goes into `KNOWN_CLIENTS`.
  A reader's new connection is a line in Max's Telegram, «Підключили MCP: …» with /@username and the chat's name (Max
  2027-01-02; `mcpConnected` in server.js). Not for Max's own, nor when that reader already has a chat of the same name.

- «Хочу прочитати» added again (Max 2026-12-28): a book already wanted goes to the top of the list, on the site and in the
  reader (`store.bumpWant`: `entries.bumped` = the day, plus the last `ord`; `added` and `updated` stay, so no feed line).
  From add_books (`moved_to_top`), update_book, `/api/entry`, `/do/want`, `/api/reader-wantit`, `/api/reader-wantnew`
  (not /add: its «вже на полиці» line can't be ticked); a book that returns to «Хочу» from another status too (`setEntry`). Editing a note moves nothing.

- A note is the reader's own words (Max 2026-11-30): a chat's label («Recommended by AI», «Порада від ШІ») is never
  saved by the MCP tools and never shown to others (`store.aiNote`, in `publicNote`); the 15 saved before went once
  (meta `fix:ai-notes`). Wished books of one day fold into one feed line, series volumes too (social.js `dayKey`).

- Book titles in readers' notes become links (`store.linkTitles`): exact titles, and a Cyrillic title in another
  case by word stems (`linkForms`: «На схід від Едема», Max 2026-12-15; two words only in quotes); a one-word title at
  a sentence's start never («Звичайна історія …» is no book). Try a change on all production notes before a push.
  A one-word title in any case links only when its author's surname follows within three capitalised words
  («Цирцею Мадлен Міллер», Max 2026-12-29).

- Invisible indents (Braille blank ⠀, Hangul fillers) in a note become paragraphs (`tidyNote` in store.js): on load, on
  save and on import; rows in the database are not rewritten until the reader edits them.
- No reviews in Russian (Max 2026-11-23): others see a reader's note through `store.publicNote` / `publicEntry`
  (Russian paragraphs out; a Russian note keeps only its Ukrainian or English ones); the writer sees it whole on their
  own shelf. A new place that shows someone's note to others goes through it.

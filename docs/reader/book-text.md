# The book's text: contents, hyphens, theme, look

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Reader: a book whose own table of contents has one entry («Start», «Початок») gets one from its headings (`ownToc` in
  renderer.js, Max 2026-11-22, variant A of bug report №28): the top level of h1–h3 in each spine file; a number →
  «Розділ N», «***» → «Частина N», capitals → sentence case, in an English book each word capital, Roman numbers
  stay (`fromCapitals`, Max 2026-12-31, bot №19); a file with one top heading over two or more «Chapter …» / «Розділ …» of the next level
  gives those too (`topHeadings`: «My Early Life» began with chapter VII); short files with only a number and a link (translator's
  notes) → one «Примітки». It replaces `book.navigation.toc`, so the running head and «стор.» follow. `stripScripts`
  keeps `<base>`: epub.js sets it, and every link between files (footnotes) resolves by it (№28).
  Following a link in the book shows «← Назад» to the page the link was on (`rememberReturn`, called with no argument:
  epub.js's `linkClicked` passes the link's href, and taken as the way back it reopened the footnote, 2026-12-07 till
  Max's «Троянка» on 2026-12-20).

- Reader: words with a stress mark (U+0301, the free shelf's classics) get soft hyphens (`shyStressed` in renderer.js,
  Max 2026-11-20: a hole in a justified line), since browsers don't hyphenate them; where = the device's own
  hyphenation of the bare word (`breaksOf`). The patched `ePub.CFI` `pathTo` / `toRange` leave those soft hyphens out,
  so CFIs stay as before; text taken from the page drops U+00AD (context.js `clean`, gloss.js `key`). Words of a
  Ukrainian book typed with a Latin look-alike («прозрiнь», «кóпнувши») or an NFD «й» get them too (`plainWord`, Max
  2026-11-24, bot №46: Android's hyphenation gives up on them), only in a chapter with no soft hyphen of its own,
  which then carries `data-shy-odd` on <html> for `shyAt` (there every soft hyphen is ours). So do words joined by a
  no-break space («руки в\u00A0найбруднішому», Max 2026-12-16: a hole in the line before it), since Chromium's
  hyphenation (Android, Linux) gives up on the whole joined run (`GLUE`, `CHUNK`; runs over 60 characters left alone).
  Between two Latin words a no-break space becomes a plain one (`looseLatin`, before `shyStressed`; Max 2026-12-23, bot №6:
  an English book with one after every article left holes; same length, so CFIs stay).
  Chromium never hyphenates a paragraph's last word (a hole in the line before it, Max 2026-12-18, bot №11): an empty
  inline-block `p::after` in `typographyCss` makes it a word like any other (CSS only; not on an empty paragraph, a
  picture's or one with an explanation's block).
  The in-book search skips soft hyphens (search.js `findIn`, not epub.js `find`).
  A chapter whose text is Ukrainian in a book that says `ru` (or else) is marked `lang="uk"` (`ukLang`, bot №76/80:
  Android hyphenated it by Russian rules and never broke a word with і/ї/є); then «Переклад» is hidden too (`bookUk`).

- Reader: index.html sets `body[data-theme]` from this device's `chytai-look` at once (inline script after `<body>`):
  before, a dark device showed the light page until the settings loaded (Max 2026-12-07, bot: a white flash). The app
  shell's area behind the page follows the page's `theme` message, else the phone's dark mode, and Android's killed
  page process (`onRenderProcessGone`) gets a fresh WebView (`key`).

- Reader: the page's background and base text colour are the theme's in every theme, whatever the book sets on `html` or
  `body` (`themeCss`, Max 2026-12-30: a Calibre book stayed white in the dark and in sepia).
- Reader dark theme: a book's own text and box colours give way too (`themeCss`, `body *{color:inherit!important}`, bot
  №73); the app's status bar follows the reader's theme (page → shell message `theme`, App.js `barStyle`, bot №77).

- Reader «Інтервал» in «Аа» (Max 2026-12-08): a number 1,2–2,2 by 0,1, «− 1,6 +» like the font size (phone-read.js
  `spacingNow`, renderer.js `lineHeight`, the server clamps it); the old words tight / normal / loose still read.

- Reader: how the text looks (theme, font, sizes, spacing, margins, column, page turns) is kept per device
  (`LOOK_KEYS` in `src/renderer/web-bridge.js`); the account's copy only starts a new device (counted `look-new` in
  «Що натискають»: a device that lost its own, bot №35); a key this device never changed stays at its default
  (`LOOK_DEFAULTS`), never the account's (bot №2, 2026-12-14: the iPhone's spacing and sizes came to Android). A new
  look setting goes into both. The font size is per book (`fontSizes`); a text book with none opens at the size of the
  book opened before it on this device (`fontLast`, a look key the server drops) and keeps it (renderer.js
  `adoptFontSize`, Max 2026-12-16); a page-by-page PDF keeps 100%.

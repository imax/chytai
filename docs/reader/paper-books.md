# Paper books in the reader (`src/renderer/paper.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Paper books (Max 2026-11-22, bot №14 C and the cover's card): a tap on «стор. N» under the title opens «На якій ви
  сторінці?» (paper.js `pageSheet`): a number (a lower one too) or a photo (`/api/paper/scan?kind=pagenum&learn=<book>`:
  the number at once, then the page goes into what the reader has read, `learnPage`). «Додати паперову книжку» → the
  cover's card (`showCard`): one button «Почати читати» and the small «Не та книжка» (the catalog's other matches); no
  «Про книжку», no «Хочу прочитати» there (Max 2026-12-18, bot №16; the guide is made once it is added). Not now (Max): several
  photos in one question (№9), choosing in a bookshop (№15).
  The Android app never gets a `capture` file input (paper.js `ANDROID_APP`): react-native-webview leaves it unanswered
  until Android's camera permission is granted, and Chromium then ignores every later file input («Вибрати файл» too)
  until the app restarts (2026-12-18, a tester). The cover's photo there is our own camera sheet (`camera(hint)`).
  A photo's page number: Sonnet, then Opus when it sees none (`readPageNumber`, bot №18); the reader's log says
  «paper: page number N|none, calls, ms»; a photo question doesn't wait for it (Max 2026-12-25: it goes at once with `pageOld`, the photo shows the number; the card's «стор.» comes when it is read). Misses are tracked (bot №24): stats day
  `pagenum` {n, none} and the last 40 missed photos for 30 days in `DATA_DIR/pagenum-miss`; `GET
  https://app.chytai.org.ua/agent/pagenum` (days + files), `/agent/pagenum/<file>` the photo: try a better prompt on them.
  «На якій ви сторінці?» selects the number when it opens (bot №21).
  The paper page's book is a new object each time the library arrives (the app back from the camera): compare it by
  path (paper.js `same`), never `===`; an answer streaming into it stopped on screen until the app was left (bot №31).
  A marked photo's answer opens with each passage in bold («**«…»**»); a passage of 30+ words is shortened in whole
  sentences only: the first … the last (3+ sentences, together ≤45 words), else the first and «…» (renderer.js
  `shortQuotes`, Max 2026-12-13: «я памʼятаю сторінку», then: never cut a sentence); a piece the mark cut mid-sentence
  at either end («…the gamble …») is no sentence and never the one shown (2026-12-14: Max took it for another passage);
  the prompt leaves out a line a mark's tail only touches; on screen only, the kept answer
  stays whole, so «В нотатки» saves the whole passage. A quote typed or dictated as the question: «В нотатки» saves the
  answer's bold «…» passage that shares most of its words (paper.js `askedQuote`, bot №17 2026-12-19), not the talk.
  A paper book added by a title the catalog lacked takes the catalog's cover and page once it is there (`paperFromCatalog`
  in server/index.js, from the library's list, every 6 h a book, bot №18 2026-12-19).
  A photo question with no words of its own is headed «Обведене на фото» / «Сторінка з фото» (Max 2026-12-16, bot
  №9: the headings Haiku made from the answer, 2026-12-14–16, went; a chat's kept `title` is not shown).
  A paper book's notes go by page, highest first (Max 2026-12-01, bot №8 of that week), also after a number is changed
  (paper.js `byPage`, also «Нотатки»'s book view); notes with no page last.

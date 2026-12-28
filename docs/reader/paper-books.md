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
  Models for photos (server/paper.js, 2026-12-25; 256 requests on 2 real and 4 made-up pages, 8 covers, median time of
  the whole answer): Sonnet 5.6 low reads a page (4.7 → 3.8 s), a marked passage (4.9 → 3.3 s, and it keeps to the
  mark better) and the page number (1.4 → 0.8 s); it always thinks, so never a small `max_tokens`. A big marked passage
  still takes 8–12 s, nearly all of it thinking. Covers: Sonnet 5.5 with thinking off (1.7 → 0.9 s; Haiku read
  «Пожирач тріхів»). Haiku without thinking loses most of a big marked passage. The notes on what was read
  (`updateStory`) stay on Sonnet 5.5, the question to ask and dictation on Haiku. A 1200 px photo is no quicker than 1600.
  A photo for a note fills the field as it is read (`/api/paper/scan?stream=1`, lines of JSON `{part}`, bridge
  `paperScanLive`); the field is read-only and «Зберегти» off meanwhile; cut off half way, the note's text is as it was.
  A canvas becomes a photo through `jpeg()` (paper.js), never `toBlob`: Chromium runs that only in idle time, and on
  Android the camera's screen hung for up to 10 s after the shutter (2026-12-28; Chromium with a slowed, busy page:
  1.3–2 s against 0.3–0.5 s). A shot that still takes over 3 s is in the error list as «Slow camera shot».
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
  A cover's subtitle may differ from the catalog's («і» / «та»): then the name before «:» with the surname is asked, and
  a book with the same name and half of the subtitle's words is the one (mentions.js `fitsSubtitle`; the cover's photo
  asks the same way). A title read in capitals takes the catalog's spelling (bot №17, 2026-12-25).
  Its menu has «Назва, автор, обкладинка» and «Знайти обкладинку» as one's own file has, and says «стор. N» (or
  «читаю»), never a percentage (bot №23, 2026-12-25). An own cover is kept in the library's covers, served by
  `GET /api/cover` (`coverAt`), gone with the book.
  A photo question with no words of its own is headed «Обведене на фото» / «Сторінка з фото» (Max 2026-12-16, bot
  №9: the headings Haiku made from the answer, 2026-12-14–16, went; a chat's kept `title` is not shown).
  A paper book's notes go by page, highest first (Max 2026-12-01, bot №8 of that week), also after a number is changed
  (paper.js `byPage`, also «Нотатки»'s book view); notes with no page last.
  «Видалити» on a note, here and in an e-book's sheet (Max 2026-12-27): renderer.js `dropNote` takes it off the list,
  shows «Повернути» for 8 s and only then deletes it on the server; saving the same passage meanwhile keeps it
  (`keepNote`). «Копіювати» beside it is `copyNote`, as on the notes wall (home.md).
  Marking a photo (`mark` in paper.js; Max 2026-12-28): two fingers (or the wheel) zoom it up to 5×, one finger always
  draws; zoomed in, the line is half as thick. A tap (under 6 px) marks
  nothing: an oval round the tapped word lived for an hour, Max: «Фігня». The gestures listen on `.pm-stage`, not the canvas:
  the second finger may land beside the photo. UI count `paper-zoom`.
  One circled or underlined word (or name) is explained over the photo at once, as in an e-book (Max 2026-12-28;
  `explainWord` → `POST /api/paper/scan?kind=word&book=`, `readWord` in server/paper.js, Sonnet 5.5 without thinking, ~1 s,
  about a third of a cent): a stroke under 40% × 8% of the photo goes with the lines around it, and the model answers NONE
  for more than a word, then the waiting dots go and the button is as before. Not for a note's photo. Each new stroke asks
  about itself alone. UI count `paper-word`.
  Flag `photo-explain` (Max 2026-12-28, for him first): anything longer than a word is explained on that screen too, a
  sheet over the lower part of the photo, 0.9 s after the stroke (at once when the model said NONE), with «Уточнити…»;
  no «Далі» → «Пояснити». It is an ordinary `ask()`, so it is in «Запитання» whatever closes the screen; `here` ties the
  two. The photo is lifted so that the marks stay visible. A mark before the first word of the answer: both together, the
  first question is dropped; a later one is a new question. A photo with no marks keeps «Далі» and the question field.
  Not for a note's photo. UI count `paper-here`.
  The photo on that screen is up to 2,800 px (`BIG`), so that zoomed text is sharp (Max 2026-12-28); the model still
  gets 1,600. The iPhone's camera is asked for 4032×3024 frames, Android's for 1920×1440 as before (encoding a bigger one
  is slow there). UI count `paper-shot-<long side>` = the frame a phone really gave. The answer comes in tags, all else is dropped: on a ragged circle
  the model first describes the stroke (Max 2026-12-28 saw that on the card). Bench: 36 of 36 told apart right (six pages; project files, paper-tap/bench-word).

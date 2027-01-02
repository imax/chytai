# The car: a book's sound on the car's own screen (server/car.js, server/car-api.js, app/car-player.js)

The case (Max 2027-01-02): pick a book on the car's screen and go on listening from where he was reading, without the phone.
Android Auto first; CarPlay is put off (Max 2027-01-02: «почнемо з Андроді», and «Поки ні» to asking Apple for its
permission now). Nothing for the stores yet: a test APK only.

There is no page in the car: Android starts the app's JS with no screen. So everything the page does for «Слухати»
(docs/reader/listen.md) has a second half here:

- **The text** is cut on the server: `server/car.js` opens the epub and gives the same sentences, pieces and CFIs as epub.js does in
  the page; the cutting rules are one file for both, `src/renderer/listen-cut.js`. Checked 2027-01-02 on 15 books, 79,219
  sentences, no difference. Change the cut only there, else kept sound is not found and places are off.
- **The sound** and every limit are `server/listen.js`, as for the page: one piece ahead, the day's and the month's characters, 30
  minutes without a touch. A piece takes up to 20 s to make, longer than a player waits, so the app asks `ready` first and
  plays when it answers; meanwhile it plays silence (`car-wait.mp3`) under «Готую голос…».
- **The place**: `POST /api/car/at` takes a piece and the share of it heard and saves a CFI as device `car`, so the phone opens there
  with «Продовжуєте з машини». The percentage moves by the difference in the files' sizes. The seconds heard go to the listening minutes.
- **The sign-in**: the page asks `POST /api/car-key` with its cookie and hands the key to the app (`Listen.car` → message
  `car`), once the reader agreed to the voice (`#listen-consent`), kept in the phone's secure store. It is a session of its own
  (`state.sessions[…].car` = the page's one), good only for `/api/car/`, and ends with «Вийти».

`/api/car/`: `books` (epubs opened and not finished, not put aside, not publishers'), `cover`, `open`, `more`, `ready`, `sound`, `wait`, `at`.

The app: `car-player.js` is the whole behaviour, with the library (react-native-audio-browser), the store and the network given to
it, so it runs in Node against a local reader with a fake library. No `fetch` and no timers in it: React Native
stops JS timers while the app is not on screen, and its fetch waits for one. The buttons are −15 and +15, also on the wheel. Paused over five minutes, «play»
asks the place again: the book may have been read on the phone since. A voice request finds a book by its title and author.
`plugins/android-auto.js` puts Android Auto's mark into the manifest; `react-native.config.js` keeps the library out of the
iPhone build. The user agent's `/car` tells the page that this build can.

Try it: Android Auto shows an app installed by hand only after Android Auto's settings → tap the version ten times → developer
settings → «Unknown sources». Google Play's internal testing needs no such step and no car review.

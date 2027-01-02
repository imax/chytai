# «Слухати»: a book read aloud (server/listen.js, server/voices.js, src/renderer/listen.js)

The case (Max 2027-01-01): read, go on listening in the car for 15 minutes, come back and read on. Every signed-in reader has it
since 2027-01-01 (`listens` in server/index.js), only while the reader has `ELEVENLABS_API_KEY`.

Voices: one list «модель · голос» in «Налаштування» → «Озвучка» (Max 2027-01-01: not in the player). Ours are ElevenLabs v4
(`/v1/text-to-dialogue`) Антон and Віра; a book in another language is read by Джеймс; an id is found by the voice's name
in the Voice Library. «Вимкнено» (`listenVoice: "off"`) takes the
headphones away. A reader's own key (ElevenLabs, Gemini, Cartesia; the service is known by how the key begins, `SERVICES`
in voices.js) brings all its speech models: asked once when the key is added, kept as names beside the key. The key is
sealed with AES-GCM (from `READER_SECRET`) in the state's `listen.keys`, never goes back to the page, and goes with the account.
OpenAI isn't there: its speech models close on 2027-01-06. Gemini answers in WAV (~3 MB a minute).

Page: headphones in the top bar (phone) or header (computer) open the player under the page: −15, play, +15, speed
(0,8 to 2, per book, on the device: `localStorage chytai-listen`). It starts at the sentence on top of the page. A chapter goes in
pieces of up to 900 characters with the same borders wherever one starts, so the server's copy is used again.
The first piece after a tap is at most ~350: ElevenLabs takes ~20 s for a whole one, ~10 s for a sentence (2027-01-01). The
paragraph read has an attribute (`data-listen`, never a node: CFIs), the page follows, and the place is saved as if read; with the
screen off it is saved straight. The cut itself is `listen-cut.js`, the car's too (car.md). Where the sentence is inside a piece is a guess by its share of characters. Leaving the book or
opening «Мої книжки» stops it. Not for publishers' protected books, PDFs as pages or guests. What is heard is
counted apart from reading (Max 2027-01-02: «не змішувались з читанням»): reading-time.js asks `Listen.playing()` and keeps those
seconds in `chytai-listening`, `POST /api/reading {listen}` → `days[d].listenBooks`; the diary has an entry «аудіо» of its own
(docs/reader/diary.md). Before that day, listening with the screen on went into the reading minutes.

Screen off: a browser goes on. The iPhone app 1.4.0 falls silent (Max 2027-01-02, in the car): its build may not play in the
background. `UIBackgroundModes: ["audio"]` is in app.json for the next build, 1.5.0; iOS 17.2–17.4 had a WebKit bug where the
next piece was silent behind a locked screen (webkit.org 261554, fixed in 17.5). Until a phone was heard going on behind a
locked screen (`bg` in `chytai-listen`), the phone app keeps the screen from going off by itself while it reads (wake lock).

The phone app asks once before the first sound whether the text may go to the service (`#listen-consent`, App Store 5.1.2(i)).

Spending (server, in characters, ~45,000–52,000 an hour, $0.08 a thousand): one piece ahead and only while the sound plays; one
request at a time a reader; no new piece 30 minutes after the last touch of the player. Ours also: half an hour a day
(26,000), an hour for Max and Olha; 275,000 a month for all (ElevenLabs Creator, $22), the last fifth for Max and Olha only.
At 80% of the
readers' part Max gets one Telegram message a month (`tell`), and one for each reader's first try, with the book (`listenAt`). A failed piece is given back. With one's own key only the touch counts. Made pieces are kept in `DATA_DIR/listen` (300 MB, the
least recently used go first). The counts are in the state's `listen`.

Test without a key: `ELEVENLABS_URL` (`GEMINI_URL`, `CARTESIA_URL`) to a small local server that answers `/v1/shared-voices` and
`/v1/text-to-dialogue` (any mp3), `ELEVENLABS_API_KEY=k`, an account with Olha's id.

On production: `GET /agent/listen` (the counts, the last error), `?voice=anton|vira|james` makes one fixed sentence as mp3, `&long=1` a whole piece.

Idea: a licensed voice of a known person for the free shelf (they clone
it in their own ElevenLabs account and share a link).

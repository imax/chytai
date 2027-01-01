# «Слухати»: a book read aloud (server/listen.js, src/renderer/listen.js)

A trial (Max 2027-01-01) for two people, Max and Olha (`LISTENERS` in server/index.js), and only when the reader has
`ELEVENLABS_API_KEY`; nobody else sees the button. The case: read, go on listening in the car for 15 minutes, come back
and read on. Engine: ElevenLabs v4 (`/v1/text-to-dialogue`), voices Антон and Віра (uk), Джеймс (other languages); a
voice's id is found by its name in the Voice Library.

Page: headphones in the top bar (phone) or header (computer) open the player under the page: −15, play, +15, voice, speed
(0,8 to 2, per book, on the device: `localStorage chytai-listen`). It starts at the sentence on top of the page. A chapter goes in
pieces of up to 900 characters with the same borders wherever one starts, so the server's copy is used again.
The first piece after a tap is at most ~350: ElevenLabs takes ~20 s for a whole one, ~10 s for a sentence (2027-01-01). The
paragraph read has an attribute (`data-listen`, never a node: CFIs), the page follows, and the place is saved as if read; with the
screen off it is saved straight. Where the sentence is inside a piece is a guess by its share of characters. Leaving the book or
opening «Мої книжки» stops it. Not for publishers' protected books, PDFs as pages or guests. Listening isn't counted as
reading minutes.

Spending (server, in characters, ~870 a minute, $0.08 a thousand): one piece ahead and only while the sound plays; one
request at a time a reader; no new piece 30 minutes after the last touch of the player; 52,000 characters a day a
reader; 75,000 a month for both. A failed piece is given back. Made pieces are kept in `DATA_DIR/listen` (300 MB, the least
recently used go first). The counts are in the state's `listen`.

Test without a key: `ELEVENLABS_URL` to a small local server that answers `/v1/shared-voices` and
`/v1/text-to-dialogue` (any mp3), `ELEVENLABS_API_KEY=k`, an account with Olha's id.

On production: `GET /agent/listen` (the counts, the last error), `?voice=anton|vira|james` makes one fixed sentence as mp3, `&long=1` a whole piece.

Ideas: a reader's own key without limits (Max 2027-01-01); a licensed voice of a known person for the free shelf (they clone
it in their own ElevenLabs account and share a link). Screen-off in the iPhone app would need background audio in app.json
and a new build.

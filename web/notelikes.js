// «Корисно» under readers' notes (Max, 2026-12-29, hearts before that): one a reader, no «не корисно», never one's own
// note, no letters about them. The most helpful note goes first on the book page (withLikes in server.js). A note is an entry's, so a like
// is kept by its author and book; `at` is there for a «most helpful» of a week or a month later.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS note_likes (author TEXT NOT NULL, book TEXT NOT NULL, reader TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (author, book, reader));
CREATE INDEX IF NOT EXISTS note_likes_reader ON note_likes (reader);
`;
const keyOf = (author, book) => `${author}|${book}`;

class NoteLikes {
  constructor(store) {
    this.store = store;
    this.db = store.db;
    this.db.exec(SCHEMA);
    this.tidy();
  }
  // At start: likes of a book that merged into another move with the entry; likes of a note that is gone go.
  tidy() {
    this.db.tx(() => {
      for (const { author, book } of this.db.prepare("SELECT DISTINCT author, book FROM note_likes").all()) {
        const id = this.store.canonical(book);
        if (id !== book) {
          this.db.prepare("INSERT OR IGNORE INTO note_likes (author, book, reader, at) SELECT author, ?, reader, at FROM note_likes WHERE author = ? AND book = ?").run(id, author, book);
          this.db.prepare("DELETE FROM note_likes WHERE author = ? AND book = ?").run(author, book);
        }
        if (!this.store.entry(author, id)?.note) this.db.prepare("DELETE FROM note_likes WHERE author = ? AND book = ?").run(author, id);
      }
    });
  }
  // The likes of these notes, [{ author, book }]: (author, book) => { n, mine }. One query for a whole page.
  of(notes, me = null) {
    const by = new Map();
    const authors = [...new Set(notes.map((x) => x.author))];
    const books = [...new Set(notes.map((x) => this.store.canonical(x.book)))];
    if (authors.length)
      for (const r of this.db.prepare(`SELECT author, book, COUNT(*) AS n, MAX(reader = ?) AS mine FROM note_likes WHERE author IN (${authors.map(() => "?")}) AND book IN (${books.map(() => "?")}) GROUP BY author, book`).all(me || "", ...authors, ...books)) by.set(keyOf(r.author, r.book), { n: r.n, mine: !!r.mine });
    return (author, book) => by.get(keyOf(author, this.store.canonical(book))) || { n: 0, mine: false };
  }
  // Puts or takes back the reader's like; the note's likes after it.
  toggle(author, book, reader) {
    book = this.store.canonical(book);
    if (!this.db.prepare("DELETE FROM note_likes WHERE author = ? AND book = ? AND reader = ?").run(author, book, reader).changes) this.db.prepare("INSERT INTO note_likes (author, book, reader, at) VALUES (?, ?, ?, ?)").run(author, book, reader, new Date().toISOString());
    return this.of([{ author, book }], reader)(author, book);
  }
  // The account goes: its likes, and the likes of its notes.
  forgetReader(id) {
    this.db.prepare("DELETE FROM note_likes WHERE reader = ? OR author = ?").run(id, id);
  }
}

module.exports = { NoteLikes };

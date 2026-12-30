// The web platform's database: one SQLite file on the Fly volume (DATA_DIR/web/chytai.db), through
// Node's built-in node:sqlite, so there is nothing to install. It holds
//   - catalog items of every shelf, with the day each was first seen (for «нове»),
//   - the library: manual books, readers (accounts: e-mail, username, name), their sessions, entries, subscriptions and whom they follow,
//   - which books each reader has in the reader app (reader_files: titles only, for «Читати» on a book's page),
//   - for the owner's statistics (admin.js): the days each reader opened the site, and page views a day,
//   - book addresses: a slug, once given to a work, stays with it,
//   - the search index (FTS5), rebuilt from the works whenever the shelves change.
// Max (2026-10-19): «база нам знадобиться все одно. Навіть щоб пошук нормально доробити.»
const path = require("path");
const fs = require("fs");

// node:sqlite is "experimental" in Node 22 and says so on every start; keep every other warning.
const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (String(w).includes("SQLite") ? undefined : emit.call(process, w, ...rest));
const { DatabaseSync } = require("node:sqlite");
process.emitWarning = emit;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS shelves (id TEXT PRIMARY KEY, data TEXT NOT NULL, refreshed_at TEXT);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY, shelf TEXT NOT NULL, data TEXT NOT NULL,
  first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, ord INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS items_shelf ON items (shelf, ord);
CREATE TABLE IF NOT EXISTS books (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entries (
  reader TEXT NOT NULL, book TEXT NOT NULL, status TEXT NOT NULL DEFAULT '', rating REAL, year INTEGER,
  note TEXT NOT NULL DEFAULT '', copy TEXT NOT NULL DEFAULT '', ord INTEGER, added TEXT,
  PRIMARY KEY (reader, book)
);
CREATE TABLE IF NOT EXISTS subscriptions (reader TEXT NOT NULL, shelf TEXT NOT NULL, PRIMARY KEY (reader, shelf));
CREATE TABLE IF NOT EXISTS follows (reader TEXT NOT NULL, target TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (reader, target));
CREATE TABLE IF NOT EXISTS follow_mails (reader TEXT NOT NULL, target TEXT NOT NULL, sent TEXT NOT NULL, PRIMARY KEY (reader, target));
CREATE TABLE IF NOT EXISTS want_mail (reader TEXT NOT NULL, book TEXT NOT NULL, had TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (reader, book));
CREATE TABLE IF NOT EXISTS slugs (slug TEXT PRIMARY KEY, id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_genre (id TEXT PRIMARY KEY, genres TEXT NOT NULL, prompt INTEGER NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_answer (pass TEXT NOT NULL, id TEXT NOT NULL, answer TEXT NOT NULL, prompt INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (pass, id));
CREATE TABLE IF NOT EXISTS ai_lang (id TEXT PRIMARY KEY, lang TEXT NOT NULL, prompt INTEGER NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_orig (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, lang TEXT NOT NULL, prompt INTEGER NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS readers (
  id TEXT PRIMARY KEY, email TEXT UNIQUE, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  created TEXT NOT NULL, seen TEXT
);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, reader TEXT NOT NULL, created TEXT NOT NULL, seen TEXT);
CREATE INDEX IF NOT EXISTS sessions_reader ON sessions (reader);
CREATE TABLE IF NOT EXISTS login_codes (key TEXT NOT NULL, hash TEXT NOT NULL, expires INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS login_codes_key ON login_codes (key);
CREATE TABLE IF NOT EXISTS login_limits (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS login_limits_key ON login_limits (key, at);
CREATE TABLE IF NOT EXISTS reader_files (reader TEXT NOT NULL, name TEXT NOT NULL, title TEXT NOT NULL, authors TEXT NOT NULL DEFAULT '', PRIMARY KEY (reader, name));
-- Not written or shown since 2026-12-30 (docs/taken-out.md); kept in case the block comes back.
CREATE TABLE IF NOT EXISTS reader_quotes (reader TEXT NOT NULL, name TEXT NOT NULL, id TEXT NOT NULL, book TEXT NOT NULL, text TEXT NOT NULL, page INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (reader, name, id));
CREATE INDEX IF NOT EXISTS reader_quotes_book ON reader_quotes (book);
CREATE TABLE IF NOT EXISTS reader_more (book TEXT PRIMARY KEY, books TEXT NOT NULL, extra INTEGER NOT NULL DEFAULT 0, idx INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS visits (day TEXT NOT NULL, reader TEXT NOT NULL, PRIMARY KEY (day, reader));
CREATE TABLE IF NOT EXISTS views (day TEXT PRIMARY KEY, readers INTEGER NOT NULL DEFAULT 0, guests INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS section_views (day TEXT NOT NULL, section TEXT NOT NULL, views INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, section));
CREATE TABLE IF NOT EXISTS arrivals (day TEXT NOT NULL, source TEXT NOT NULL, ref TEXT NOT NULL, landing TEXT NOT NULL, visits INTEGER NOT NULL DEFAULT 0, fresh INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, source, ref, landing));
CREATE TABLE IF NOT EXISTS bots (day TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL, pages INTEGER NOT NULL, ms INTEGER NOT NULL, turned INTEGER NOT NULL, PRIMARY KEY (day, name));
CREATE TABLE IF NOT EXISTS speed (day TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, sum INTEGER NOT NULL, buckets TEXT NOT NULL, PRIMARY KEY (day, kind));
CREATE TABLE IF NOT EXISTS reader_log (at TEXT NOT NULL, reader TEXT NOT NULL, kind TEXT NOT NULL, what TEXT NOT NULL, extra TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS reader_log_at ON reader_log (at);
CREATE TABLE IF NOT EXISTS taps (day TEXT NOT NULL, page TEXT NOT NULL, block TEXT NOT NULL, target TEXT NOT NULL, pos TEXT NOT NULL, guest INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, page, block, target, pos, guest));
-- Every tap by itself for 90 days (Max 2026-12-28, docs/ops/analytics.md): the page, the block, where it led; visit + pid = its page_views row.
CREATE TABLE IF NOT EXISTS clicks (day TEXT NOT NULL, at TEXT NOT NULL, visit TEXT NOT NULL, pid TEXT NOT NULL, guest INTEGER NOT NULL, page TEXT NOT NULL, path TEXT NOT NULL, block TEXT NOT NULL, target TEXT NOT NULL, dest TEXT NOT NULL DEFAULT '', pos TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS clicks_day ON clicks (day);
CREATE INDEX IF NOT EXISTS clicks_visit ON clicks (visit);
-- On how many opened pages a block was really seen, per day (admin.blocksSeen).
CREATE TABLE IF NOT EXISTS block_views (day TEXT NOT NULL, page TEXT NOT NULL, block TEXT NOT NULL, guest INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, page, block, guest));
CREATE TABLE IF NOT EXISTS events (day TEXT NOT NULL, name TEXT NOT NULL, prop TEXT NOT NULL, guest INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, name, prop, guest));
CREATE TABLE IF NOT EXISTS search_log (day TEXT NOT NULL, q TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, hits INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, q));
CREATE TABLE IF NOT EXISTS guest_steps (day TEXT NOT NULL, step TEXT NOT NULL, search INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, step, search));
CREATE TABLE IF NOT EXISTS page_views (day TEXT NOT NULL, at TEXT NOT NULL, visit TEXT NOT NULL, reader TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL, pid TEXT NOT NULL, path TEXT NOT NULL, src TEXT NOT NULL DEFAULT '', sec INTEGER NOT NULL DEFAULT 0, depth INTEGER NOT NULL DEFAULT 0, phone INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS page_views_visit ON page_views (visit);
CREATE INDEX IF NOT EXISTS page_views_day ON page_views (day);
CREATE TABLE IF NOT EXISTS steps (reader TEXT NOT NULL, step TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (reader, step));
CREATE TABLE IF NOT EXISTS job_runs (job TEXT NOT NULL, how TEXT NOT NULL, started TEXT NOT NULL, ms INTEGER NOT NULL, ok INTEGER NOT NULL, note TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS job_runs_started ON job_runs (started);
CREATE INDEX IF NOT EXISTS job_runs_job ON job_runs (job, started);
-- When a reader set or changed a rating (draw.js, Max 2026-10-28): entries.updated doesn't move on a changed rating.
CREATE TABLE IF NOT EXISTS rated (reader TEXT NOT NULL, book TEXT NOT NULL, rating REAL NOT NULL, at TEXT NOT NULL, how TEXT NOT NULL);
-- A shelf brought in one go (an import of 10 books or more): one line «N книжок на полиці» in the /community feed
-- (Max, 2026-11-02), as the imported entries themselves are dated by when they were read and sit deep in it.
CREATE TABLE IF NOT EXISTS shelf_imports (reader TEXT NOT NULL, at TEXT NOT NULL, n INTEGER NOT NULL, source TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS rated_at ON rated (at);
-- When a book got a review it didn't have (the giveaway counts new reviews, Max 2026-12-28); an edit of one adds nothing.
CREATE TABLE IF NOT EXISTS reviewed (reader TEXT NOT NULL, book TEXT NOT NULL, at TEXT NOT NULL, how TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS draws (week TEXT PRIMARY KEY, data TEXT NOT NULL);
-- Who pressed «Беру участь» in a one-off giveaway (giveaway.js; the New Year one of 2026-12, Max 2026-12-14).
CREATE TABLE IF NOT EXISTS giveaway (key TEXT NOT NULL, reader TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (key, reader));
-- Who won it, picked by hand on /admin/readers (Max 2026-12-27): a reader, or only an address. The certificate itself is never stored.
CREATE TABLE IF NOT EXISTS giveaway_winners (id INTEGER PRIMARY KEY, key TEXT NOT NULL, reader TEXT, email TEXT NOT NULL, added TEXT NOT NULL, sent TEXT, UNIQUE (key, email));
CREATE TABLE IF NOT EXISTS book_queue (id TEXT PRIMARY KEY, source TEXT NOT NULL, added TEXT NOT NULL, done TEXT, steps TEXT NOT NULL DEFAULT '{}', cost REAL NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS book_queue_done ON book_queue (done, added);
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5 (id UNINDEXED, title, alt, author, series, extra, tokenize = 'unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE IF NOT EXISTS search_vocab USING fts5vocab (search, 'row');
CREATE VIRTUAL TABLE IF NOT EXISTS search_tri USING fts5 (id UNINDEXED, text, tokenize = 'trigram');
`;

function open(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, "chytai.db"));
  // busy_timeout: the site and the background jobs (jobs.js) are two processes writing one database.
  db.exec("PRAGMA busy_timeout = 10000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;"); // the wait first: switching to WAL locks too
  db.exec(SCHEMA);
  // A reader's file's language and whether its title is only the file's name (readerbooks.js, 2026-11-10).
  if (!db.prepare("PRAGMA table_info(reader_files)").all().some((c) => c.name === "lang")) db.exec("ALTER TABLE reader_files ADD COLUMN lang TEXT NOT NULL DEFAULT ''; ALTER TABLE reader_files ADD COLUMN from_name INTEGER NOT NULL DEFAULT 0");
  // The blocks seen on an opened page, «,acts,where,» (Max 2026-12-28).
  if (!db.prepare("PRAGMA table_info(page_views)").all().some((c) => c.name === "blocks")) db.exec("ALTER TABLE page_views ADD COLUMN blocks TEXT NOT NULL DEFAULT ''");
  // Searches that led somewhere (Max, 2026-11-16: «аналітика по продукту»): how many times a result was opened, and the
  // sum of the places opened (their mean shows how far down people had to look).
  if (!db.prepare("PRAGMA table_info(search_log)").all().some((c) => c.name === "clicks")) db.exec("ALTER TABLE search_log ADD COLUMN clicks INTEGER NOT NULL DEFAULT 0; ALTER TABLE search_log ADD COLUMN pos INTEGER NOT NULL DEFAULT 0");
  // When an entry last changed, for the activity feed (added 2026-10-20; older rows have none).
  if (!db.prepare("PRAGMA table_info(entries)").all().some((c) => c.name === "updated")) db.exec("ALTER TABLE entries ADD COLUMN updated TEXT");
  // Whether a reader wants a letter when someone starts following them (Max, 2026-10-20); on by default.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "follow_mail")) db.exec("ALTER TABLE readers ADD COLUMN follow_mail INTEGER NOT NULL DEFAULT 1");
  // Whether a reader wants a letter when someone names them («@username») in the Club (club.js, Max 2026-11-01); on by default.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "mention_mail")) db.exec("ALTER TABLE readers ADD COLUMN mention_mail INTEGER NOT NULL DEFAULT 1");
  // Whether a reader wants a letter on each answer in the Club topics they follow (club.js, Max 2026-11-01); on by default.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "club_mail")) db.exec("ALTER TABLE readers ADD COLUMN club_mail INTEGER NOT NULL DEFAULT 1");
  // Whether a reader wants a letter when a «хочу» book turns up (wantmail.js, Max 2026-10-25); on by default.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "want_mail")) db.exec("ALTER TABLE readers ADD COLUMN want_mail INTEGER NOT NULL DEFAULT 1");
  // Books in the homepage's shelves and recommendations as originals, not Ukrainian translations (Max, 2026-10-29); off by default.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "originals")) db.exec("ALTER TABLE readers ADD COLUMN originals INTEGER NOT NULL DEFAULT 0");
  // The reader's own choice of verb form in /settings («Стать»: f, m or empty; Max 2026-12-29), for the feed's verbs (verbs.js).
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "verb_form")) db.exec("ALTER TABLE readers ADD COLUMN verb_form TEXT NOT NULL DEFAULT ''");
  // A book read in the reader goes on «Читаю зараз» by itself (Max, 2026-11-01); on by default, off in /settings.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "autonow")) db.exec("ALTER TABLE readers ADD COLUMN autonow INTEGER NOT NULL DEFAULT 1");
  // Whether search engines may list the reader's page (settings, 2026-10-21); yes by default.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "noindex")) db.exec("ALTER TABLE readers ADD COLUMN noindex INTEGER NOT NULL DEFAULT 0");
  // «Читаю зараз» (Max, 2026-10-22), a reader's status: JSON { books: [{ id, since }], at }.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "now")) db.exec("ALTER TABLE readers ADD COLUMN now TEXT");
  // Where a reader first came from before signing up (/admin, Max 2026-10-24): JSON { source, ref, landing, day }.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "came")) db.exec("ALTER TABLE readers ADD COLUMN came TEXT");
  // «Беру участь» in the weekly draw (draw.js, Max 2026-10-28): when the reader joined, null if not.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "draw")) db.exec("ALTER TABLE readers ADD COLUMN draw TEXT");
  // Gender guessed from the name (04.11) is gone: Max 2026-11-05 found hidden tracking creepy; the data is deleted.
  if (db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "gender")) db.exec("ALTER TABLE readers DROP COLUMN gender; ALTER TABLE readers DROP COLUMN gender_set");
  // «Про мене» on /@nick (about.js, Max 2026-12-29): JSON { text, threads, instagram, telegram, youtube, site }, null when empty.
  if (!db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === "about")) db.exec("ALTER TABLE readers ADD COLUMN about TEXT");
  // «Дитяча полиця» (Max, 2026-10-23): a book the reader keeps for their children, out of their own taste.
  if (!db.prepare("PRAGMA table_info(entries)").all().some((c) => c.name === "kids")) db.exec("ALTER TABLE entries ADD COLUMN kids INTEGER NOT NULL DEFAULT 0");
  // «Для себе» (Max 2026-12-08): the reader's private note on a book (why they want it: «хочу переклад»), seen only by
  // them; never in the feed, on the shelf for others or on the book page (store.publicEntry drops it).
  if (!db.prepare("PRAGMA table_info(entries)").all().some((c) => c.name === "memo")) db.exec("ALTER TABLE entries ADD COLUMN memo TEXT NOT NULL DEFAULT ''");
  // The day a wanted book was put on «Хочу прочитати» again (Max 2026-12-28): it goes back to the top (store.bumpWant).
  if (!db.prepare("PRAGMA table_info(entries)").all().some((c) => c.name === "bumped")) db.exec("ALTER TABLE entries ADD COLUMN bumped TEXT");
  // When a book was read, as a day (Max 2026-11-24, «Статистика» by months): from Goodreads' Date Read and from the
  // moment a book becomes «Прочитано». Rows before it take the day the entry last changed when its year agrees (an
  // import's `updated` is the Date Read; a book marked on the site mostly changed when it was marked).
  if (!db.prepare("PRAGMA table_info(entries)").all().some((c) => c.name === "read_on")) db.exec("ALTER TABLE entries ADD COLUMN read_on TEXT; UPDATE entries SET read_on = substr(updated, 1, 10) WHERE status = 'read' AND year IS NOT NULL AND substr(updated, 1, 4) = CAST(year AS TEXT)");
  // A work may have several addresses (an old one redirects to the current): the table once made id
  // UNIQUE, so a second slug for an id was silently dropped and lived only in memory (2026-10-21).
  if (db.prepare("PRAGMA index_list(slugs)").all().some((i) => i.unique && i.origin === "u")) {
    db.exec("CREATE TABLE slugs_new (slug TEXT PRIMARY KEY, id TEXT NOT NULL); INSERT INTO slugs_new (slug, id) SELECT slug, id FROM slugs ORDER BY rowid; DROP TABLE slugs; ALTER TABLE slugs_new RENAME TO slugs;");
  }
  db.exec("CREATE INDEX IF NOT EXISTS slugs_id ON slugs (id)");
  // IMMEDIATE: takes the write lock at the start, so the other process waits out busy_timeout. A plain BEGIN
  // that reads first and writes later fails at once with «database is locked» when the other process wrote
  // meanwhile; both rebuild the search index at start, so the jobs process fell over after deploys (2026-10-28).
  db.tx = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      db.exec("COMMIT");
      return r;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  db.get = (key) => db.prepare("SELECT value FROM meta WHERE key = ?").get(key)?.value ?? null;
  db.set = (key, value) => db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
  // The book exchange is gone (Max, 2026-10-22: «прибираємо цю фічу повністю»). Once: every book marked
  // for it goes back to «На папері»; the owner's marked books also get back their copy and date from the
  // 2026-10-21 backup, since marking dated them and they came up in the feed as yesterday's reviews.
  if (!db.get("exchange:removed")) {
    let before = {};
    try {
      before = JSON.parse(fs.readFileSync(path.join(__dirname, "seed", "exchange-undo.json"), "utf8"));
    } catch {}
    const ownerId = "owner"; // store.js OWNER
    db.tx(() => {
      for (const r of db.prepare("SELECT reader, book FROM entries WHERE copy = 'give'").all()) {
        const was = r.reader === ownerId ? before[r.book] : null;
        if (was) db.prepare("UPDATE entries SET copy = ?, updated = ? WHERE reader = ? AND book = ?").run(was[0] === "give" ? "paper" : was[0] || "paper", was[1] ?? null, r.reader, r.book);
        else db.prepare("UPDATE entries SET copy = 'paper' WHERE reader = ? AND book = ?").run(r.reader, r.book);
      }
      db.exec("DROP TABLE IF EXISTS asks");
      for (const col of ["swap", "city", "exchange"]) if (db.prepare("PRAGMA table_info(readers)").all().some((c) => c.name === col)) db.exec(`ALTER TABLE readers DROP COLUMN ${col}`);
      db.set("exchange:removed", new Date().toISOString());
    });
  }
  return db;
}

module.exports = { open };

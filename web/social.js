// What readers do with books, for the pages of the 2026-10-20 design: a book's rating across readers,
// the activity feed («Зараз читають», «Стрічка»), «Книжка навмання» and «схожі» recommendations.
// Everything is computed from the entries in memory (store.entries); there are few readers yet.
// Books in Russian are left out of all of it (store.js isRussian).
//
// `who(readerId)` turns a reader id into the public reader ({ name, href, ... }) or null.

// Tags that say nothing about what a book is like.
const { isRussian, mainGenres, slugify, publicEntry } = require("./store");
const { Recs } = require("./recs");
const PLAIN = new Set(["українською"]);
const tagsOf = (b) => (b?.tags || []).filter((t) => !PLAIN.has(t));
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// A feed line that stands for several volumes: the volume with a note (else the first) is the line's book
// and entry, with the mean rating of the volumes rated, rounded to a half.
// The day in Kyiv of an ISO time or date: the readers' evening is the next day in UTC.
const kyivDay = (t) => (t.length === 10 ? t : new Date(t).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" }));

function foldSeries(line) {
  const books = line.series.books.sort((a, b) => a.n - b.n);
  const rep = books.find((x) => x.entry.note) || books[0];
  const rated = books.filter((x) => x.entry.rating != null);
  const rating = rated.length ? Math.round((rated.reduce((s, x) => s + x.entry.rating, 0) / rated.length) * 2) / 2 : null;
  line.id = rep.book.id;
  line.book = rep.book;
  line.entry = { ...rep.entry, rating };
}

class Social {
  constructor(store, who) {
    this.store = store;
    this.who = who;
    // Collaborative filtering (recs.js, 2026-11-09): «хто любив ці книжки, любив і ці», no LLM.
    this.recs = new Recs(store, { ok: (rid) => !!who(rid), skipBook: isRussian });
  }

  // Every entry of every reader that has something to say (a status or a rating): [{ reader, id, entry }].
  // «Покинуто» never is: no feed line, no rating counted, nothing in the letters. Nor is a book on the
  // reader's «Дитяча полиця» (Max, 2026-10-23): it is their children's taste, not theirs, so it stays out of
  // the feed, ratings, picks, «Популярне» and every «схожі» / «Читали це, сподобалось і це».
  // Kept until an entry changes (store.entriesV), or for five minutes (a book's details or a reader's account
  // change elsewhere): each build looks up every reader's every book, and on 2026-10-25 a crawler on book and
  // author pages built it, and liked(), on every page, 2–3 s each, until the site stood still.
  fresh(key) {
    const c = this[key];
    return c && c.v === this.store.entriesV && Date.now() - c.at < 5 * 60 * 1000 ? c.value : null;
  }
  keep(key, value) {
    this[key] = { v: this.store.entriesV, at: Date.now(), value };
    return value;
  }

  all() {
    const had = this.fresh("_all");
    if (had) return had;
    // Between full counts (every five minutes, as the comment above says, or after the store was read again) only
    // the readers whose entries changed are counted again: each count looks every book up in the catalog, which
    // took ~0.1 s with 200 readers and grows with every shelf (scaling review, 2026-11-05).
    const prev = this._rows;
    const full = !prev || prev.loadV !== this.store.loadV || Date.now() - prev.at > 5 * 60 * 1000;
    const rows = full ? { at: Date.now(), loadV: this.store.loadV, by: new Map(), v: new Map() } : prev;
    for (const [rid, entries] of this.store.entries) {
      const v = this.store.readerV.get(rid) || 0;
      if (!full && rows.by.has(rid) && rows.v.get(rid) === v) continue;
      const reader = this.who(rid);
      const list = [];
      // A reader who rated nothing yet is in the feed too (Max 2026-10-30; from 2026-10-26 they were left out).
      if (reader) for (const [id, e] of Object.entries(entries)) if ((e.status || e.rating != null) && e.status !== "abandoned" && !e.kids && !isRussian(this.store.book(id))) list.push({ reader, id, entry: publicEntry(e) });
      rows.by.set(rid, list);
      rows.v.set(rid, v);
    }
    for (const rid of rows.by.keys()) if (!this.store.entries.has(rid)) rows.by.delete(rid), rows.v.delete(rid);
    this._rows = rows;
    const out = [];
    for (const rid of this.store.entries.keys()) for (const x of rows.by.get(rid) || []) out.push(x);
    return this.keep("_all", out);
  }

  // One reader's rows of all().
  of(rid) {
    this.all();
    return this._rows.by.get(rid) || [];
  }

  // A book across readers: the mean rating, how many rated it, want it and have it at all; how many
  // finished it and how many gave up on it (Max, 2026-10-21: like YouTube's dislikes, the ratio says
  // something about a book; only the numbers, never who).
  stats(id) {
    const all = this.store.readersOf(id, { all: true }).filter((r) => this.who(r.reader) && !r.entry.kids);
    const rs = all.filter((r) => r.entry.status !== "abandoned");
    const rated = all.filter((r) => r.entry.rating != null); // a rating given on giving up counts too (Max, 2026-10-26)
    const avg = rated.length ? Math.round((rated.reduce((s, r) => s + r.entry.rating, 0) / rated.length) * 10) / 10 : null;
    const dropped = all.length - rs.length;
    return { avg, rated: rated.length, want: rs.filter((r) => r.entry.status === "want").length, readers: rs.length, finished: rs.filter((r) => r.entry.status === "read").length, dropped };
  }

  // The feed: the newest changes first (entries carry `updated` since 2026-10-20), then the imported
  // ones by year and the reader's own order. `books` limits it to a set of works, `notes` to entries with
  // a note, `min` to ratings from that up, `readers` to a set of reader ids (whom one follows).
  // `shelves` (only /community) adds a line for each shelf brought in one go (store.shelfImports): its
  // entries are dated by when they were read, so a new reader with 190 books was nowhere near the top
  // (Max, 2026-11-02, @stefanovskyi). One line, «N книжок на полиці», with a few of their best rated books.
  feed({ limit = 6, books = null, notes = false, min = 0, readers = null, perReader = 0, shelves = false } = {}) {
    // The whole site's feed (/community) is kept like all(); one for some books or readers is counted each time.
    const memo = !books && !readers && `_feed:${limit}:${notes}:${min}:${perReader}:${shelves}`;
    const kept = memo && this.fresh(memo);
    if (kept) return kept;
    // «Читає зараз» is one book (Max 2026-11-29, bot №94: «читає зараз 3 книжки»): the reader puts «Читаю» on every
    // book read for 5 minutes, so of a reader's «Читаю» rows only the one marked last is a line. An older one with a
    // rating or a note stays: it says that.
    const lastReading = new Map(); // reader id -> [book id, when]
    for (const { reader, id, entry: e } of this.all()) {
      if (e.status !== "reading") continue;
      const t = e.updated || e.added || "";
      const was = lastReading.get(reader.id);
      if (!was || t > was[1]) lastReading.set(reader.id, [id, t]);
    }
    const stale = (rid, id, e) => e.status === "reading" && e.rating == null && !e.note && lastReading.get(rid)?.[0] !== id;
    const items = this.all().filter(({ reader, id, entry: e }) => (!readers || readers.has(reader.id)) && (!books || books.has(id)) && (!notes || e.note) && (!min || (e.rating ?? 0) >= min) && !stale(reader.id, id, e));
    // One line a reader, at their newest import; it says how many books the shelf has now.
    const had = new Set();
    const imports = new Map(); // reader id -> [{ day, till }] of their imports, whose rows the shelf line stands for
    if (shelves) for (const s of this.store.shelfImports()) {
      const till = new Date(Date.parse(s.at) + 30 * 60 * 1000).toISOString(); // fixes right after it are the same act
      (imports.get(s.reader) || imports.set(s.reader, []).get(s.reader)).push({ day: s.at.slice(0, 10), till });
      const reader = !had.has(s.reader) && this.who(s.reader);
      if (!reader || (readers && !readers.has(reader.id))) continue;
      had.add(s.reader);
      items.push({ reader, shelf: { n: Object.keys(this.store.entriesOf(s.reader)).length }, entry: { updated: s.at } });
    }
    const at = (e) => e.updated || e.added || "";
    // A book an import put on the shelf is in its line, not a line of its own: a Goodreads «to-read» shelf made
    // the same day is dated today, and 43 «хоче прочитати» lines of one reader filled /community (Max,
    // 2026-11-06, @omordach), and one more he marked read a minute later. A row with a note, or changed later, stays.
    const imported = (rid, e) => !e.note && (imports.get(rid) || []).some((s) => e.added === s.day && at(e) <= s.till);
    items.sort((a, b) => (at(b.entry) > at(a.entry) ? 1 : at(b.entry) < at(a.entry) ? -1 : 0) || (b.entry.year ?? 0) - (a.entry.year ?? 0) || (a.entry.order ?? 0) - (b.entry.order ?? 0));
    const out = [];
    const per = new Map(); // reader id -> rows taken, for `perReader`
    // The volumes of a series one reader has with the same status and year are one line (Max, 2026-10-23:
    // eight volumes read in a summer are one event, not eight): the line stands where the newest of them
    // is, says the series' name and how many books, and shows the volume with a note, else the first.
    const groups = new Map(); // reader|series|status|year -> the line
    // A reader's rows of one day with the same status are one line, «хоче прочитати 6 книжок», «прочитано 40
    // книжок», with their covers (only /community): wishes are not news one by one (2026-11-06), nor forty books
    // marked read one after another (@omordach went through his shelf by hand, 2026-11-11). Wishes fold from
    // two, the rest from three; a row with a note or a rating stays its own line. A wished book of a series is in
    // the day's line too (Max 2026-11-30: 13 wishes in one line and «Dust», «Фундація» each on its own).
    const dayKey = (it) => shelves && !it.shelf && !it.entry.note && it.entry.rating == null && (it.entry.status === "want" || !this.store.seriesOf(it.id)) && `${it.reader.id}|${it.entry.status || ""}|${kyivDay(at(it.entry))}`;
    const daySize = new Map();
    if (shelves) for (const it of items) {
      const k = dayKey(it);
      if (k && !imported(it.reader.id, it.entry)) daySize.set(k, (daySize.get(k) || 0) + 1);
    }
    const wants = new Map(); // reader|status|day -> the line
    for (const it of items) {
      if (it.shelf) {
        const books = this.shelfBooks(it.reader.id);
        if (books.length) out.push({ ...it, book: books[0], shelf: { ...it.shelf, books } });
        continue;
      }
      if (shelves && imported(it.reader.id, it.entry)) continue;
      const dk = dayKey(it);
      const wk = dk && daySize.get(dk) >= (it.entry.status === "want" ? 2 : 3) && dk;
      const w = wk && wants.get(wk);
      if (w) {
        const book = this.store.book(it.id);
        if (book) w.wants.push(book);
        continue;
      }
      const ser = this.store.seriesOf(it.id);
      const gk = ser && `${it.reader.id}|${ser.key}|${it.entry.status || ""}|${it.entry.year ?? ""}`;
      const g = gk && groups.get(gk);
      if (g) {
        const book = this.store.book(it.id);
        if (book) g.series.books.push({ book, entry: it.entry, n: ser.n });
        continue;
      }
      if (perReader && (per.get(it.reader.id) || 0) >= perReader) continue;
      const book = this.store.book(it.id);
      if (!book) continue;
      const line = { ...it, book, ...(ser ? { series: { name: ser.name, books: [{ book, entry: it.entry, n: ser.n }] } } : {}) };
      if (gk) groups.set(gk, line);
      if (wk) wants.set(wk, Object.assign(line, { wants: [book] }));
      out.push(line);
      per.set(it.reader.id, (per.get(it.reader.id) || 0) + 1);
      if (out.length >= limit * 3) break;
    }
    for (const line of out) {
      if (line.wants) {
        if (line.wants.length > 1) line.shelf = { n: line.wants.length, books: line.wants.slice(0, 5), status: line.entry.status || "" };
        delete line.wants;
      }
      if (!line.series) continue;
      if (line.series.books.length < 2) delete line.series;
      else foldSeries(line);
    }
    return memo ? this.keep(memo, out.slice(0, limit)) : out.slice(0, limit);
  }

  // A few books to show for a reader's shelf: the best rated, then the newest, with a cover.
  shelfBooks(rid, n = 5) {
    // «Хочу прочитати» last: a shelf of wishes still shows its covers, not one book and «+43» (@omordach, 2026-11-06).
    const rows = [...this.of(rid)];
    const wish = (x) => (x.entry.status === "want" ? 1 : 0);
    rows.sort((a, b) => wish(a) - wish(b) || (b.entry.rating ?? 0) - (a.entry.rating ?? 0) || ((b.entry.updated || "") > (a.entry.updated || "") ? 1 : -1));
    const out = [];
    for (const { id } of rows) {
      const book = this.store.book(id);
      if (book?.cover && !out.some((b) => b.id === book.id)) out.push(book);
      if (out.length >= n) break;
    }
    return out;
  }

  // «Книжка навмання»: books someone rated 4,5 or more and wrote about, a different order every time.
  picks(limit = 12) {
    const seen = new Set();
    const out = [];
    for (const it of shuffle(this.all().filter(({ entry: e }) => e.rating >= 4.5 && e.note))) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      const book = this.store.book(it.id);
      if (book) out.push({ ...it, book });
      if (out.length >= limit) break;
    }
    return out;
  }

  // Books readers rated 4 or more, with their mean rating: id -> { book, avg }.
  liked() {
    return this.fresh("_liked") || this.keep("_liked", this.likedNow());
  }
  likedNow() {
    const m = new Map();
    for (const { id, entry: e } of this.all()) {
      if (e.rating == null) continue;
      const x = m.get(id) || m.set(id, { sum: 0, n: 0 }).get(id);
      x.sum += e.rating;
      x.n++;
    }
    const out = new Map();
    for (const [id, x] of m) {
      const avg = Math.round((x.sum / x.n) * 10) / 10;
      if (avg < 4) continue;
      const book = this.store.book(id);
      if (book) out.set(id, { book, avg });
    }
    return out;
  }

  // «Популярне» (/popular): what readers do most, by work (a translation counts for its pair, shown as the
  // Ukrainian one). Kept for ten minutes: it looks at every entry of every reader.
  // `reading` — readers with it «Читаю» now; `want` — «Хочу прочитати»; `top` — the best mean rating
  // with a few ratings at least; `month` — readers who added, rated or changed it in the last 30 days.
  popular({ limit = 12 } = {}) {
    if (this.pop && Date.now() - this.pop.at < 10 * 60 * 1000) return this.pop.out;
    const s = this.store;
    const key = (id) => {
      const c = s.canonical(id);
      const tr = s.translations?.get(c);
      return tr?.size ? [c, ...tr].sort()[0] : c;
    };
    const cutoff = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const works = new Map(); // key -> { ids, reading, want, sum, rated, month }
    for (const { reader, id, entry: e } of this.all()) {
      const k = key(id);
      const w = works.get(k) || works.set(k, { ids: new Map(), reading: new Set(), want: new Set(), sum: 0, rated: 0, month: new Set(), all: new Set() }).get(k);
      w.ids.set(id, (w.ids.get(id) || 0) + 1);
      w.all.add(reader.id);
      if (e.status === "reading") w.reading.add(reader.id);
      if (e.status === "want") w.want.add(reader.id);
      if (e.rating != null) (w.sum += e.rating), w.rated++;
      if (e.status === "read" || e.rating != null) (w.read ||= new Set()).add(reader.id);
      if ((e.updated || e.added || "") >= cutoff) w.month.add(reader.id);
    }
    // The member to show: one with a Ukrainian title first, then the one most readers have.
    const shown = (w) => {
      const bs = [...w.ids].sort((a, b) => b[1] - a[1]).map(([id]) => s.book(id)).filter(Boolean);
      return bs.find((b) => /[а-яіїєґ]/i.test(b.title)) || bs[0] || null;
    };
    const rows = [...works.values()];
    const taken = new Set();
    const take = (list, score, min, extra, { fresh = false, max = limit } = {}) => {
      const out = [];
      for (const w of list.filter((w) => score(w) >= min).sort((a, b) => score(b) - score(a) || b.all.size - a.all.size)) {
        const book = shown(w);
        if (!book || isRussian(book) || (fresh && taken.has(book.id))) continue;
        taken.add(book.id);
        out.push({ book, avg: w.rated ? Math.round((w.sum / w.rated) * 10) / 10 : null, rated: w.rated, n: extra(w) });
        if (out.length >= max) break;
      }
      return out;
    };
    // A mean of few ratings is pulled toward 4 (the site's usual), so one reader's five doesn't top it.
    const top = (w) => (w.rated >= 2 ? (w.sum + 4 * 3) / (w.rated + 3) : 0);
    const out = {
      reading: take(rows, (w) => w.reading.size, 1, (w) => w.reading.size),
      want: take(rows, (w) => w.want.size, 2, (w) => w.want.size),
      // Books already up there are left out, so the month shows what else is moving.
      month: take(rows, (w) => w.month.size, 2, (w) => w.month.size, { fresh: true }),
      top: take(rows, top, 0.01, (w) => w.rated),
      // The books most readers have read, the top 100 or so: /start draws a different handful from them for each newcomer.
      known: take(rows, (w) => w.read?.size || 0, 1, (w) => w.read?.size || 0, { max: 120 }),
    };
    this.pop = { at: Date.now(), out };
    return out;
  }

  // «або почни з» under the home page's search (Max, 2026-10-25: «давай зробимо ці підказки динамічними»),
  // from what readers want, read or are reading («враховувати книжки або авторів або видавництва які люди
  // додають в Хочу або вже прочитане»): a genre, a book, a Ukrainian author and another author (no publishers:
  // Max took them out the same day), the more readers the likelier (each reader once, a change in the last 30 days counting three times).
  // Only things readers rated or wrote about in those 30 days, one other at most («ніхто не буде шукати те
  // що ніхто не шукав раніше ... ну або макс 1 така»), and a genre only with two such books at least; one
  // in Latin letters at most («обмежемо підказку українською, макс 1 англ.»). The tallies are kept ten
  // minutes; a visit only draws from them.
  starts() {
    if (!this.startPool || Date.now() - this.startPool.at > 10 * 60 * 1000) {
      const s = this.store;
      const cutoff = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
      const authorOf = new Map();
      for (const a of s.authors?.list || []) for (const id of a.ids) authorOf.set(id, a);
      const tally = () => new Map(); // thing -> { readers: Map(reader id -> weight), fresh: Set of books rated or noted lately }
      const count = (m, k, reader, w, book, fresh) => {
        const t = m.get(k) || m.set(k, { readers: new Map(), fresh: new Set() }).get(k);
        t.readers.set(reader, Math.max(t.readers.get(reader) || 0, w));
        if (fresh) t.fresh.add(book);
      };
      const genres = tally(), books = tally(), authors = tally();
      for (const { reader, id, entry: e } of this.all()) {
        if (!["want", "reading", "read"].includes(e.status)) continue;
        const recent = (e.updated || e.added || "") >= cutoff;
        const fresh = recent && (e.rating != null || !!e.note);
        const c = s.canonical(id);
        const book = s.book(c);
        if (!book) continue;
        const add = (m, k) => count(m, k, reader.id, recent ? 3 : 1, c, fresh);
        add(books, c);
        for (const g of mainGenres(book.tags || [])) if (g !== "художня") add(genres, g);
        const a = authorOf.get(id) || authorOf.get(c);
        if (a) add(authors, a);
      }
      // Ukrainian: Wikidata says so, or a Cyrillic name with no Latin spelling anywhere and no book of theirs
      // a translation (Haiku's ai_orig, or one paired with an original).
      const origs = s.aiOrigs();
      const translated = (id) => origs.get(id)?.kind === "translation" || s.translations?.get(id)?.size;
      const isUa = (a) => a.ua || (/[а-яіїєґ]/i.test(a.name) && !a.other && !a.ids.some(translated));
      // The things at least two readers have, most first: [{ text, href, w, fresh }].
      const top = (m, n, ok, link) =>
        [...m]
          .filter(([k, t]) => t.readers.size >= 2 && ok(k, t))
          .map(([k, t]) => ({ ...link(k), w: [...t.readers.values()].reduce((x, y) => x + y, 0), fresh: t.fresh.size > 0 }))
          .sort((x, y) => y.w - x.w)
          .slice(0, n);
      const author = (a) => ({ text: a.name, href: a.href });
      this.startPool = {
        at: Date.now(),
        genres: top(genres, 10, (g, t) => t.fresh.size >= 2 && (s.genreBooks(g) || []).length >= 20, (g) => ({ text: g[0].toUpperCase() + g.slice(1), q: g, href: `/genre/${slugify(g)}` })),
        books: top(books, 20, (id) => s.book(id).title.length <= 32, (id) => ({ text: s.book(id).title, href: s.book(id).href })),
        ua: top(authors, 12, isUa, author),
        other: top(authors, 20, (a) => !isUa(a), author),
      };
    }
    const p = this.startPool;
    const taken = new Set();
    let latin = false, stale = false;
    const isLatin = (x) => !/[а-яіїєґ]/i.test(x.text);
    // One of the list, as likely as its weight, nothing twice: a fresh one, else (once) another.
    const draw = (list) => {
      const ok = list.filter((x) => !taken.has(x.href) && !(latin && isLatin(x)));
      const left = ok.some((x) => x.fresh) ? ok.filter((x) => x.fresh) : stale ? [] : ok;
      let r = Math.random() * left.reduce((s, x) => s + x.w, 0);
      const x = left.find((x) => (r -= x.w) < 0) || left[0];
      if (x) taken.add(x.href), (latin ||= isLatin(x)), (stale ||= !x.fresh);
      return x;
    };
    // Each goes straight to its own page, author, genre or book (Max, 2026-10-26: «Підказки на автора мають
    // відправляти на сторінку автора. Те саме про жанр»), the search only when there is none.
    const [g, ua, book, other] = [draw(p.genres), draw(p.ua), draw(p.books), draw(p.other) || draw(p.ua)];
    return [g, book, ua, other].filter(Boolean).map((x) => ({ text: x.text, href: x.href || `/search?q=${encodeURIComponent(x.q || x.text)}` }));
  }

  // A recommendation list read the way people read series (Max, 2026-10-23): a later volume gives way to the
  // series' first book (or goes, when we don't have it), one book per series, and nothing from the series
  // of the books it starts from. `list` holds ids, or rows with a `book` when `row` makes a row for an id.
  // With `own` (a reader's books) a series they have started gives the first volume they don't have.
  bySeries(list, from = [], { row = null, own = null } = {}) {
    const s = this.store;
    const used = new Set(from.map((id) => s.cycleKey(id)).filter(Boolean));
    const seen = new Set(from.map((id) => s.canonical(id)));
    const out = [];
    for (const x of list) {
      const id = row ? x.book.id : x;
      const start = s.seriesStart(id, own);
      if (!start || seen.has(start)) continue;
      const key = s.cycleKey(start);
      if (key && used.has(key)) continue;
      if (key) used.add(key);
      seen.add(start);
      out.push(start === s.canonical(id) ? x : row ? row(start, x) : start);
    }
    return out;
  }

  // «Якщо сподобалась X»: well rated books sharing most of X's tags, X itself and `skip` left out.
  similar(ids, { limit = 6, skip = new Set(), own = null } = {}) {
    const want = new Map();
    for (const id of ids) for (const t of tagsOf(this.store.book(id))) want.set(t, (want.get(t) || 0) + 1);
    if (!want.size) return [];
    const out = [];
    for (const [id, x] of this.liked()) {
      if (ids.includes(id) || skip.has(id)) continue;
      const shared = tagsOf(x.book).reduce((s, t) => s + (want.get(t) || 0), 0);
      if (shared) out.push({ ...x, score: shared * 10 + x.avg + Math.random() });
    }
    out.sort((a, b) => b.score - a.score);
    const book = (id, x) => ({ ...x, book: this.store.book(id) });
    return this.bySeries(out, ids, { row: book, own }).filter((x) => x.book && !skip.has(x.book.id)).slice(0, limit);
  }

  // «Для вас» / «Для тебе» (2026-11-09): the books readers with a shelf like this one liked (recs.js), one per
  // series; when that gives too few (a new reader, rare books), books sharing the genres of `seeds`, then
  // the best rated here. Rows like similar(): { book, avg }.
  forReader(readerId, seeds = [], { limit = 6, skip = new Set(), own = null, popular = true } = {}) {
    const liked = this.liked();
    const row = (id) => ({ book: this.store.book(id), avg: liked.get(id)?.avg ?? null });
    const has = (id) => skip.has(id) || skip.has(this.store.canonical(id));
    let out = this.bySeries(this.recs.forReader(readerId, { limit: limit * 3, skip: new Set(skip.keys()) }).map((x) => row(x.id)), [], { row: (id, x) => ({ ...x, ...row(id) }), own })
      .filter((x) => x.book && !has(x.book.id));
    // Nor a volume before one they have read (the top rated here go round bySeries).
    const passed = (id) => own && this.store.cycleKey(id) && this.store.seriesStart(id, own) !== this.store.canonical(id);
    const add = (list) => {
      for (const x of list) if (out.length < limit && x.book && !has(x.book.id) && !passed(x.book.id) && !out.some((y) => y.book.id === x.book.id)) out.push(x);
    };
    if (out.length < limit && seeds.length) add(this.similar(seeds, { limit: limit * 2, skip, own }));
    if (out.length < limit && popular) add(this.popular().top);
    return out.slice(0, limit);
  }

  // Three books to start recommendations from: the reader's own latest fives, or for a guest (or a
  // reader without fives) three random well rated books with tags.
  seeds(readerId) {
    const own = readerId ? this.store.library(readerId).filter((r) => r.rating >= 5 && !r.kids && tagsOf(r.book).length) : [];
    // Volumes of one series are one seed (Max 2026-10-25: three Dungeon Crawler Carl tabs side by side).
    const seen = new Set();
    const one = own.filter((r) => {
      const k = this.store.seriesOf(r.book.id)?.key || r.book.id;
      return !seen.has(k) && seen.add(k);
    });
    if (one.length) return one.slice(0, 3).map((r) => r.book);
    return shuffle([...this.liked().values()].filter((x) => x.avg >= 4.5 && tagsOf(x.book).length && x.book.cover)).slice(0, 3).map((x) => x.book);
  }

  // «Читали це, сподобалось і це»: what the readers who liked these books rated 4,5 or more, most
  // shared first; topped up with similar books.
  alsoLiked(ids, { limit = 4, skip = new Set() } = {}) {
    // Collaborative filtering first (recs.js, 2026-11-09); the count below fills what it leaves.
    const cf = this.bySeries(this.recs.forBooks(ids, { limit: limit * 3, skip }).map((x) => x.id), ids).filter((id) => !skip.has(id) && this.store.book(id)).slice(0, limit);
    if (cf.length >= limit) return cf.map((id) => this.store.book(id));
    skip = new Set([...skip, ...cf]);
    const rest = this.alsoLikedOld(ids, { limit: limit - cf.length, skip });
    return [...cf.map((id) => this.store.book(id)), ...rest];
  }
  alsoLikedOld(ids, { limit = 4, skip = new Set() } = {}) {
    const fans = new Set(this.all().filter(({ id, entry: e }) => ids.includes(id) && (e.rating ?? 0) >= 4).map((x) => x.reader.id));
    // Each fan who loved a book counts; so does every tag it shares with these books (with few readers
    // yet, a lone reader's fives would otherwise come up at random).
    const tags = new Set(ids.flatMap((id) => tagsOf(this.store.book(id))));
    const m = new Map();
    for (const { reader, id, entry: e } of this.all()) {
      if (!fans.has(reader.id) || ids.includes(id) || skip.has(id) || (e.rating ?? 0) < 4.5) continue;
      const shared = m.has(id) ? 0 : tagsOf(this.store.book(id)).filter((t) => tags.has(t)).length * 2;
      m.set(id, (m.get(id) || Math.random()) + 1 + shared);
    }
    const pick = (list) => this.bySeries(list, ids).filter((id) => !skip.has(id) && this.store.book(id)).slice(0, limit);
    let out = pick([...m].sort((a, b) => b[1] - a[1]).map(([id]) => id));
    if (out.length < limit) out = pick([...out, ...this.similar(ids, { limit: limit * 2, skip: new Set([...skip, ...out]) }).map((x) => x.book.id)]);
    return out.map((id) => this.store.book(id));
  }

  // The same, and when that leaves room (a book nobody rated yet, with no genres: Max 2026-10-23, Піпс),
  // the author's other books, readers' favourites first.
  alsoForBook(id, { limit = 4 } = {}) {
    const out = this.alsoLiked([id], { limit });
    if (out.length >= limit) return out;
    const book = this.store.book(id);
    const have = new Set([id, ...out.map((b) => b.id)]);
    const liked = this.liked();
    const { splitAuthors } = require("./authors");
    const ids = [...new Set(splitAuthors(book?.author).flatMap((n) => this.store.authors?.byName(n)?.ids || []))].map((i) => this.store.canonical(i));
    const more = [...new Set(ids)]
      .filter((i) => !have.has(i))
      .map((i) => ({ book: this.store.book(i), avg: liked.get(i)?.avg ?? 0 }))
      .filter((x) => x.book)
      .sort((a, b) => b.avg - a.avg || !!b.book.cover - !!a.book.cover);
    return this.bySeries([...out.map((b) => b.id), ...more.map((x) => x.book.id)], [id])
      .slice(0, limit)
      .map((i) => this.store.book(i))
      .filter(Boolean);
  }
}

module.exports = { Social, tagsOf };

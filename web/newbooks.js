// The new books' checks (Max, 2026-10-27: «додавання нової книжки … теж має запускати певні перевірки?
// дублі, чистка метаданих, пошук обкладинки», «можливо нам треба саме черга, а не просто розклад»). Every
// book that comes in, a reader's (by hand, an import, a chat, «Уся серія», a Ukrainian edition) or a
// catalog's (the refresh), waits in `book_queue` (store.queueBooks), and the jobs process takes a batch
// every few minutes instead of leaving it to the six-hour passes:
//   1. details and the cover from Readeat and Open Library, for readers' own books (the site asks at once
//      too; a book asked within the month is skipped);
//   2. the language of a doubtful Cyrillic title (Haiku): a Russian book stops here, hidden;
//   3. genres and the original of a translation (Haiku);
//   4. the catalog passes already applied on the whole catalog (dupes, not-books, covers, years…), only
//      for these books;
//   5. a new author's name looked up on Wikidata (authors.lookupNew), for the author page;
//   6. an Open Library cover kept here, and the small copies made.
// Each step's answer is kept per book for /admin/jobs. The Haiku steps wait for their whole-catalog run to
// have finished, like the six-hour schedule, which stays to catch what this missed.
const { isRussian } = require("./store");

const BATCH = 60;
const WAIT = 2 * 60 * 1000; // the site's own details lookup goes first
const DAILY = 1500; // books a day at most: a new catalog of thousands goes over a few days
const KEEP = 30 * 24 * 3600 * 1000;
// Books a catalog brings in bulk (megogofill.js): on 2026-11-26 1,400 of them went through 60 every 3 minutes, each
// run reloaded the site (~10 s of CPU), and the shared 2-vCPU machine ran out of its CPU burst for 2.5 hours (82
// stalls, two deploys that could not start). They wait for the night (Kyiv 01–07), 20 a run, at most one run in 10
// minutes, behind readers' books; a run of only these reloads the site only when it empties the bulk queue.
const BULK = new Set(["megogo"]);
const BULK_BATCH = 20;
const BULK_GAP = 10 * 60 * 1000;
const kyivHour = (d = new Date()) => Number(d.toLocaleString("en-GB", { timeZone: "Europe/Kyiv", hour: "2-digit", hour12: false })) % 24;
const night = () => kyivHour() >= 1 && kyivHour() < 7;

class NewBooks {
  constructor({ store, db, details, lang, genre, orig, passes = [], keepCovers, warm, authors, busy = () => false, log = console.log }) {
    Object.assign(this, { store, db, details, lang, genre, orig, passes, keepCovers, warm, authors, busy, log });
    this.running = false;
  }

  async run() {
    if (this.running || this.busy()) return null;
    const db = this.db;
    // Books whose checks Anthropic refused for the month's spend limit are asked again the next night (2026-12-29: 420
    // books of an ad's morning went through with every check failed, and nothing would have come back to them).
    const hour = 3600 * 1000;
    if (night()) db.prepare("UPDATE book_queue SET done = NULL WHERE done >= ? AND done < ? AND steps LIKE '%usage limits%'").run(new Date(Date.now() - 7 * 24 * hour).toISOString(), new Date(Date.now() - hour).toISOString());
    const today = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
    const done = db.prepare("SELECT count(*) AS n FROM book_queue WHERE done >= ?").get(today).n;
    if (done >= DAILY) return null;
    const ready = new Date(Date.now() - WAIT).toISOString();
    const bulk = JSON.stringify([...BULK]);
    let rows = db.prepare("SELECT id, source FROM book_queue WHERE done IS NULL AND added <= ? AND source NOT IN (SELECT value FROM json_each(?)) ORDER BY added LIMIT ?").all(ready, bulk, Math.min(BATCH, DAILY - done));
    let bulkOnly = false;
    if (!rows.length) {
      const last = Number(db.get("newbooks:bulk-at") || 0);
      if (!night() || Date.now() - last < BULK_GAP) return null;
      rows = db.prepare("SELECT id, source FROM book_queue WHERE done IS NULL AND added <= ? AND source IN (SELECT value FROM json_each(?)) ORDER BY added LIMIT ?").all(ready, bulk, Math.min(BULK_BATCH, DAILY - done));
      if (!rows.length) return null;
      bulkOnly = true;
      db.set("newbooks:bulk-at", String(Date.now()));
    }
    this.running = true;
    const store = this.store;
    const out = { books: rows.length, haiku: 0, ru: 0, cost: 0, errors: 0 };
    const steps = new Map(rows.map((r) => [r.id, {}]));
    let own = [];
    const fail = (st, k, e) => ((st[k] = `✗ ${String(e?.message || e).slice(0, 120)}`), out.errors++);
    try {
      // This process read the data at its start: the books the site added since are read again.
      if (rows.some((r) => !store.book(r.id))) store.fresh();
      own = rows.map((r) => r.id).filter((id) => store.lib.books[id]);
      if (own.length)
        try {
          await this.details({ ids: own });
        } catch (e) {
          for (const id of own) fail(steps.get(id), "details", e);
        }
      const ids = new Set();
      let origs = 0;
      for (const r of rows) {
        const st = steps.get(r.id);
        const id = store.canonical(r.id);
        if (!store.book(id)) {
          st.gone = true; // merged away or deleted before its turn
          continue;
        }
        if (id !== r.id) st.work = id; // an edition of a book the site has
        ids.add(r.id).add(id);
        let cost = 0;
        for (const [k, t] of [["lang", this.lang], ["genre", this.genre], ["orig", this.orig]]) {
          if (k !== "lang" && isRussian(store.book(id))) {
            st.ru = true;
            out.ru++;
            break;
          }
          try {
            const a = await t?.one(store.book(id));
            if (!a) continue;
            st[k] = a.answer;
            cost += a.cost;
            out.haiku++;
            if (k === "orig") origs++;
          } catch (e) {
            fail(st, k, e);
          }
        }
        st.cost = cost;
        out.cost += cost;
      }
      if (origs) store.linkTranslations();
      // The original of a translation no catalog has becomes a book (store.addOriginals; Max 2026-11-05).
      try {
        const made = store.addOriginals([...ids]);
        if (made.length) out.originals = made.length;
      } catch (e) {
        out.errors++;
        this.log(`new books: originals: ${e.message}`);
      }
      if (out.haiku) store.indexSearch();
      // The passes answer about groups of books (dupes) as much as about one, so their result is the batch's.
      const passes = {};
      for (const p of this.passes)
        try {
          const r = await p.runFor(ids);
          if (!r) continue;
          passes[p.key] = `${r.asked} спитали, ${r.applied} змінили${r.errors ? `, ${r.errors} ✗` : ""}`;
          out.cost += r.cost;
          out.errors += r.errors;
        } catch (e) {
          passes[p.key] = `✗ ${e.message}`;
          out.errors++;
        }
      if (Object.keys(passes).length) out.passes = Object.entries(passes).map(([k, v]) => `${k}: ${v}`).join("; ");
      // A new author's Wikidata person (photo, bio, works on the author page), not a week later.
      if (this.authors)
        try {
          const n = await this.authors([...ids].filter((id) => !isRussian(store.book(id))));
          if (n) out.authors = n;
        } catch (e) {
          out.errors++;
          this.log(`new books: authors: ${e.message}`);
        }
      try {
        const kept = await this.keepCovers([...ids]);
        if (kept) out.covers = kept;
        await this.warm([...ids].map((id) => store.book(id)?.cover).filter(Boolean));
      } catch (e) {
        out.errors++;
        this.log(`new books: covers: ${e.message}`);
      }
    } finally {
      const at = new Date().toISOString();
      const put = db.prepare("UPDATE book_queue SET done = ?, steps = ?, cost = ? WHERE id = ?");
      for (const r of rows) {
        const { cost = 0, ...st } = steps.get(r.id);
        put.run(at, JSON.stringify(st), cost, r.id);
      }
      db.prepare("DELETE FROM book_queue WHERE done < ?").run(new Date(Date.now() - KEEP).toISOString());
      this.running = false;
    }
    out.cost = Math.round(out.cost * 10000) / 10000;
    // The site reloads (jobs.js) only when something it shows may have changed.
    out.changed = !!(out.originals || out.haiku || out.covers || out.passes || out.authors || own.length);
    if (bulkOnly && out.changed) out.changed = !db.prepare("SELECT 1 FROM book_queue WHERE done IS NULL AND source IN (SELECT value FROM json_each(?)) LIMIT 1").get(JSON.stringify([...BULK]));
    out.note = [`книжок ${out.books}`, `Haiku ${out.haiku}`, out.ru ? `російських ${out.ru}` : "", out.covers ? `обкладинок ${out.covers}` : "", out.originals ? `оригіналів ${out.originals}` : "", out.authors ? `авторів з Вікіданих ${out.authors}` : "", out.passes || "", `$${out.cost}`, out.errors ? `помилок ${out.errors}` : ""].filter(Boolean).join(", ");
    this.log(`new books: ${out.books} checked, ${out.haiku} Haiku answers, ${out.ru} Russian, $${out.cost}${out.errors ? `, ${out.errors} errors` : ""}`);
    return out;
  }

  // For /admin/jobs: what waits, what went through, the latest books with each step's answer.
  overview() {
    const db = this.db;
    const day = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const week = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
    const waiting = db.prepare("SELECT count(*) AS n, min(added) AS oldest FROM book_queue WHERE done IS NULL").get();
    const sum = (since) => db.prepare("SELECT count(*) AS n, coalesce(sum(cost), 0) AS cost, sum(steps LIKE '%✗%') AS failed FROM book_queue WHERE done >= ?").get(since);
    const bySource = db.prepare("SELECT source, count(*) AS n FROM book_queue WHERE added >= ? GROUP BY source ORDER BY n DESC").all(week);
    const latest = db.prepare("SELECT id, source, added, done, steps FROM book_queue WHERE done IS NOT NULL ORDER BY done DESC, added DESC LIMIT 30").all().map((r) => ({ ...r, steps: JSON.parse(r.steps || "{}") }));
    return { waiting: waiting.n, oldest: waiting.oldest, day: sum(day), week: sum(week), bySource, latest };
  }
}

module.exports = { NewBooks, BATCH, DAILY, BULK, kyivHour };

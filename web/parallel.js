// «Читати паралельно» on a book's page (Max 2026-12-28): the answers of the pass `parallel` (catalogpasses.js), kept in
// table ai_answer. Two ways a page gets the block:
// - its own set: a non-fiction book the pass was asked about, two to six books of the catalog, each with its line;
// - the set it stands in: a book named in others' sets (a novel, a memoir) shows one of them, the book the set was made
//   for first, then the rest with their lines (Max, same day, on «Точка нуль» from «Моя війна»: «ти не дізнаєшся про
//   інші книжки, які були в тому блоці»). Of several sets, the one whose books it meets most often elsewhere too.
const { isRussian } = require("./store");

const MOST = 6; // books in a block
const LEAST = 2;
const TTL = 10 * 60 * 1000; // the index over all sets (some 300 answers) is made again at most this often
const WEAK = -2; // a set where the book stands fourth or lower and shares nothing else with it is no reason for a block
const MAIN = "Решту підібрано до цієї книжки.";

class Parallel {
  constructor(store) {
    this.store = store;
    this.index = null;
  }

  // One key for a work and its translations.
  key(id) {
    const c = this.store.canonical(id);
    return [c, ...this.store.translationsOf(c).map((t) => this.store.canonical(t.id))].sort()[0];
  }

  // An answer's books that the catalog still has: [{ book, why, k }], or null with fewer than two.
  books(answer, self) {
    if (answer?.kind !== "nonfiction") return null;
    const seen = new Set([self]);
    const list = [];
    for (const r of answer.books) {
      const book = r.id && this.store.book(this.store.canonical(r.id));
      const k = book && this.key(book.id);
      if (!book || seen.has(k) || isRussian(book)) continue;
      seen.add(k);
      list.push({ book, why: r.why, k });
      if (list.length === MOST) break;
    }
    return list.length >= LEAST ? list : null;
  }

  sets() {
    if (this.index && Date.now() - this.index.at < TTL) return this.index;
    const sets = new Map(); // work -> { id, books: [work], all: Set } (ids only: books change under the cache)
    const inSets = new Map(); // work -> [[the set's work, place in it]]
    for (const { id, answer } of this.store.db.prepare("SELECT id, answer FROM ai_answer WHERE pass = 'parallel'").all()) {
      const k = this.key(id);
      const main = this.store.book(id);
      const list = main && !isRussian(main) && this.books(JSON.parse(answer), k);
      if (!list) continue;
      sets.set(k, { id, answer, all: new Set([k, ...list.map((x) => x.k)]) });
      list.forEach((x, i) => (inSets.get(x.k) || inSets.set(x.k, []).get(x.k)).push([k, i]));
    }
    return (this.index = { at: Date.now(), sets, inSets });
  }

  forBook(id) {
    const k = this.key(id);
    const { sets, inSets } = this.sets();
    const own = sets.get(k);
    if (own) return this.books(JSON.parse(own.answer), k);
    let best = null;
    for (const [main, place] of inSets.get(k) || []) {
      const { all } = sets.get(main);
      let shared = 0; // how often this book and the set's others meet in other sets
      for (const [other, s] of sets) if (other !== main && s.all.has(k)) for (const x of all) if (x !== k && s.all.has(x)) shared++;
      const score = shared - place;
      if (score > WEAK && (!best || score > best.score)) best = { main, score };
    }
    if (!best) return null;
    const { id: mainId, answer } = sets.get(best.main);
    const rest = (this.books(JSON.parse(answer), best.main) || []).filter((x) => x.k !== k);
    const book = this.store.ukTwin(mainId) || this.store.book(this.store.canonical(mainId));
    return book && rest.length ? [{ book, why: MAIN }, ...rest].slice(0, MOST) : null;
  }

  own(id) {
    return this.sets().sets.has(this.key(id));
  }
}

module.exports = { Parallel };

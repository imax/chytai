// «Читати паралельно» on a book's page (Max 2026-12-28): the answers of the pass `parallel` (catalogpasses.js), kept in
// table ai_answer. Two ways a page gets the block:
// - its own set: a non-fiction book the pass was asked about, two to six books of the catalog, each with its line;
// - the sets it stands in (`within`): a book named in others' sets, a novel or a memoir as often as not, lists the books
//   those sets were made for, lower on the page (Max, same day, on «Точка нуль»: whoever comes to it first should learn of
//   the sets, but «Читати паралельно» fits only the non-fiction book the set was made for). Closest sets first.
const { isRussian } = require("./store");

const MOST = 6; // books in a block
const LEAST = 2;
const TTL = 10 * 60 * 1000; // the index over all sets (some 300 answers) is made again at most this often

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
    const own = this.sets().sets.get(k);
    return own ? this.books(JSON.parse(own.answer), k) : null;
  }

  // The sets this book stands in, without a set of its own: [{ book: the one the set is for, with: the set's other books }], or
  // null. Closest first: where this book stands high and meets the set's other books in other sets as well.
  within(id) {
    const k = this.key(id);
    const { sets, inSets } = this.sets();
    if (sets.has(k) || !inSets.has(k)) return null;
    const mine = inSets.get(k);
    const out = [];
    for (const [main, place] of mine) {
      const { id: mainId, all, answer } = sets.get(main);
      let shared = 0;
      for (const [other] of mine) if (other !== main) for (const x of all) if (x !== k && sets.get(other).all.has(x)) shared++;
      const book = this.store.ukTwin(mainId) || this.store.book(this.store.canonical(mainId));
      if (book) out.push({ book, score: shared - place, answer, main });
    }
    const list = out
      .sort((a, b) => b.score - a.score)
      .slice(0, MOST)
      .map(({ book, answer, main }) => ({ book, with: (this.books(JSON.parse(answer), main) || []).filter((x) => x.k !== k).slice(0, 3).map((x) => x.book) }));
    return list.length ? list : null;
  }
}

module.exports = { Parallel };

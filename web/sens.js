// Книгарня «Сенс» (sens.in.ua) in «Де взяти» (Max 2026-11-26: they gave us their Google Merchant Center feed). One
// XML of ~19 thousand products, ~58 MB: per product its page, ISBN (gtin), price and sale price, in stock or not,
// publisher (brand), and the authors after the title's last «. », name first («Каста. Витоки наших невдоволень.
// Елізабет Вілкерсон»). The feed's address carries their key, so it is not in this public repository: meta
// `sens:feed` (POST /agent/sens {"feed": …}), or the Fly secret SENS_FEED.
// The jobs process reads it every 6 hours, leaves out their merch and gift cards, matches the books with ours by ISBN,
// else by the same title and author (megogo.js `match`), and keeps only meta `sens:links` (book id -> [url, price,
// status, publisher]), rewritten each time. Out-of-stock books are kept too («Улюблені книгарні» reads the stock), but
// only a book in stock gets the row: one more paper shop «Сенс» in «Де взяти», on the book page and in the reader's
// «Хочу прочитати», sorted with the other shops (after the publisher's own, pubshops.js).
// The same feed answers for a Сенс address a reader pastes on /add (bookpage.js, `page`): the shop shows servers a
// cookie gate instead of the page (a reader, 2026-12-25: her link gave nothing, and the book typed by hand got another
// book's cover).
const { ent } = require("./catalogs");
const megogo = require("./megogo");

const NAME = "Сенс";
const SKIP = /^(Мерч Сенсу|Подарункові сертифікати|Автори)/;
const STATUS = { "in stock": "є", "out of stock": "немає", preorder: "передзамовлення", backorder: "очікується" };
const RANK = { є: 0, передзамовлення: 1, очікується: 2, немає: 3 };
const clean = (s) => ent(String(s || "")).replace(/\s+/g, " ").trim();

// The feed's books: { url, isbn, title, author, price, status, brand }.
function parse(xml) {
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const f = {};
    for (const x of m[1].matchAll(/<g:(\w+)>([^<]*)<\/g:\1>/g)) f[x[1]] = x[2];
    if (SKIP.test(clean(f.product_type)) || f.adult === "yes" || f.adult === "True") continue;
    const url = clean(f.link);
    if (!/^https:\/\/sens\.in\.ua\//.test(url) || !STATUS[f.availability]) continue;
    const num = (v) => Number(String(v || "").replace(/[^\d.]/g, "")) || 0;
    out.push({ url, isbn: String(f.gtin || "").replace(/[^\dX]/gi, ""), ...megogo.split(f.title, { nameFirst: true }), price: Math.round(num(f.sale_price) || num(f.price)), status: STATUS[f.availability], brand: clean(f.brand) });
  }
  return out;
}

// Their ISBN on another book (2026-11-26: «Беджерс-Дрифт» carried «Взаємодія з ворогом»'s, «Аннапурна» a management
// book's): two Ukrainian titles with no word in common are not one book. A Ukrainian title on an English work is
// its translation's ISBN, kept.
const CYR = /[а-яіїєґ]/i;
const words = (s) => new Set(String(s || "").toLowerCase().replace(/ґ/g, "г").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4));
function wrongIsbn(b, w) {
  if (!w || !CYR.test(b.title) || !CYR.test(w.title || "")) return false;
  const a = words(b.title);
  const t = words(`${w.title} ${w.altTitle || ""}`);
  return a.size > 0 && t.size > 0 && ![...a].some((x) => t.has(x));
}

// The feed's own name for a page: the path, however the address was copied (srsltid, no slash, %-codes).
function pathOf(url) {
  try {
    const u = new URL(url);
    if (!/^(www\.)?sens\.in\.ua$/i.test(u.hostname)) return "";
    return decodeURIComponent(u.pathname).replace(/^\/(ru|en|uk|ua)(?=\/)/, "").replace(/\/+$/, "").toLowerCase();
  } catch {
    return "";
  }
}
// One <item> as a book the way bookpage.js gives it.
function details(item) {
  const f = {};
  for (const x of item.matchAll(/<g:(\w+)>([^<]*)<\/g:\1>/g)) f[x[1]] ??= x[2];
  if (SKIP.test(clean(f.product_type))) return null;
  const { title, author } = megogo.split(f.title, { nameFirst: true });
  if (!title) return null;
  const isbn = String(f.gtin || "").replace(/[^\dX]/gi, "");
  let blurb = ent(String(f.description || "")).replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, " ");
  blurb = ent(blurb).replace(/[^\S\n]+/g, " ").replace(/ ?\n[\s\n]*/g, "\n\n").trim();
  if (blurb.length > 1500) blurb = blurb.slice(0, 1500).replace(/(?<=[.!?…»])[^.!?…]*$/, "").trim();
  const image = clean(f.image_link);
  return { title: title.slice(0, 200), author: author.slice(0, 200), cover: /^https:\/\//.test(image) ? image : "", blurb, isbns: /^(\d{9}[\dX]|\d{13})$/.test(isbn) ? [isbn] : [], published: null, pages: null, url: clean(f.link), site: NAME };
}

class Sens {
  constructor({ store, fetchImpl = fetch, log = () => {} }) {
    Object.assign(this, { store, fetchImpl, log, db: store.db });
    this.running = false;
    this.cache = null;
    // Its matching is megogo.js's: the ISBN, else the whole title by the same author, never a Russian edition.
    this.matcher = new megogo.Megogo({ store });
  }

  feed() {
    return this.db.get("sens:feed") || process.env.SENS_FEED || "";
  }

  // page(url) -> the book at a Сенс address, from the feed, or null. Addresses asked together (a pasted list) share one
  // reading; the feed goes by in pieces and is never whole in memory (47 MB, ~3 s).
  page(url) {
    const path = pathOf(url);
    if (!path || !this.feed()) return Promise.resolve(null);
    if (!this.batch) {
      const batch = { paths: new Set(), found: null };
      batch.found = new Promise((ok) => setTimeout(ok, 50)).then(() => ((this.batch = null), this.scan(batch.paths))).catch((e) => (this.log(`sens page: ${e.name === "TimeoutError" ? "timeout" : e.message}`), new Map()));
      this.batch = batch;
    }
    this.batch.paths.add(path);
    return this.batch.found.then((m) => m.get(path) || null);
  }

  async scan(paths) {
    const r = await this.fetchImpl(this.feed(), { headers: { "User-Agent": "Chytai/1.0 (+https://chytai.org.ua)" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const found = new Map();
    const dec = new TextDecoder();
    let rest = "";
    for await (const chunk of r.body) {
      const items = (rest + dec.decode(chunk, { stream: true })).split("</item>");
      rest = items.pop();
      for (const item of items) {
        const path = pathOf(clean(/<g:link>([^<]*)</.exec(item)?.[1]));
        if (paths.has(path)) found.set(path, details(item));
      }
      if (found.size === paths.size) break; // leaving the loop closes the download
    }
    return found;
  }

  // The shop's entry for a book, or null. The web process reads the map again every ten minutes.
  linkFor(book) {
    if (!book) return null;
    if (!this.cache || Date.now() - this.cache.at > 10 * 60 * 1000) this.cache = { at: Date.now(), links: JSON.parse(this.db.get("sens:links") || "null")?.links || {} };
    const l = this.cache.links[this.store.canonical(book.id)] || this.cache.links[book.id];
    return l ? { url: l[0], price: l[1], status: l[2], brand: l[3] || "" } : null;
  }

  // The book with Сенс among its shops when they have it in stock.
  withShop(book) {
    const l = this.linkFor(book);
    if (!l || l.status !== "є") return book;
    const row = { id: `sens-${l.url}`, shelf: { id: "sens", name: NAME, kind: "shop" }, links: [{ label: NAME, url: l.url }], format: "папір", price: l.price ? `${l.price} ₴` : "", status: l.status, edition: l.brand };
    // A reader's pasted link to the same shop gives way to the row with the price.
    return { ...book, links: (book.links || []).filter((x) => !pathOf(x.url)), shops: [...(book.shops || book.editions || []), row] };
  }

  async run({ force = false } = {}) {
    if (this.running) return null;
    const url = this.feed();
    if (!url) return null;
    this.running = true;
    try {
      const was = JSON.parse(this.db.get("sens:links") || "null");
      const headers = { "User-Agent": "Chytai/1.0 (+https://chytai.org.ua)" };
      if (was?.etag && !force) headers["If-None-Match"] = was.etag;
      // A network error (Node's «fetch failed», 2026-11-26 right after a restart) gets one more try a minute later.
      const get = () => this.fetchImpl(url, { headers, signal: AbortSignal.timeout(180000) });
      const r = await get().catch(async (e) => {
        if (e.name === "TimeoutError") throw e;
        this.log(`sens: ${e.message}${e.cause ? ` (${e.cause.code || e.cause.message})` : ""}; again in a minute`);
        await new Promise((ok) => setTimeout(ok, this.retryMs ?? 60000));
        return get();
      });
      if (r.status === 304) return was.matched;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const books = parse(await r.text());
      // A broken or empty answer keeps the last links.
      if (books.length < 1000) throw new Error(`only ${books.length} books in the feed`);
      const links = {};
      let byIsbn = 0;
      let stock = 0;
      for (const b of books) {
        const id = this.matcher.match(b);
        if (!id || wrongIsbn(b, this.store.book(id))) continue;
        if (this.store.workIndex().byIsbn.get(b.isbn) === id) byIsbn++;
        // Several of its editions of one work: in stock first, then the cheapest.
        const old = links[id];
        if (!old || RANK[b.status] < RANK[old[2]] || (RANK[b.status] === RANK[old[2]] && b.price && (!old[1] || b.price < old[1]))) links[id] = [b.url, b.price, b.status, b.brand];
      }
      for (const l of Object.values(links)) if (l[2] === "є") stock++;
      const n = Object.keys(links).length;
      this.db.set("sens:links", JSON.stringify({ at: Date.now(), etag: r.headers.get("etag") || "", books: books.length, matched: n, stock, byIsbn, links }));
      this.cache = null;
      this.log(`sens: ${n} of our books, ${stock} in stock (${books.length} books in the feed, ${byIsbn} by ISBN)`);
      return n;
    } finally {
      this.running = false;
    }
  }
}

module.exports = { Sens, parse, details, pathOf, NAME };

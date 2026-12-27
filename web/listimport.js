// Import of a list typed or pasted as text (Max, 2026-10-22: «текстаріа для імпорту ручками або копіпасти з
// існуючого списка»): one book per line, in whatever shape a reader keeps their lists: «Автор — Назва»,
// «Назва — Автор», «Автор. Назва», «Назва (Автор)», «Назва, Автор», a bare title, with or without a bullet
// or a number in front, a year or a rating at the end. Each line becomes a row for the same preview as the
// Goodreads import (goodreads.plan): a row joins a book of the catalog by title and author, the rest become
// the reader's own books. Which side of the line is the author is decided by the catalog first (the
// ordering that finds a book wins), then by what looks like a person's name.

const BULLET = /^\s*(?:[-•*–—·]|\d{1,3}[.)]|\(\d{1,3}\))\s+/;
const STARS = /\s*[(\[]?\s*(★{1,5}|⭐{1,5}|(\d(?:[.,]\d)?)\s*\/\s*5)\s*[)\]]?\s*$/u;
// A year at the end only when it is set off: «(2019)», «, 2019», «2019 р.», or after the second part of a
// dashed line; a bare «Орвелл. 1984» keeps its number as the title.
const YEAR = /(?:\s*[(\[]\s*((?:19|20)\d\d)\s*(?:р\.?|рік)?\s*[)\]]|\s*[,;]\s*((?:19|20)\d\d)\s*(?:р\.?|рік)?|\s+((?:19|20)\d\d)\s*(?:р\.|рік)|(?<=\s[—–-]\s[^—–]{2,})\s+((?:19|20)\d\d))\s*$/;
// «Назва» or "Назва" anywhere in the line: the title, with the rest as the author.
const QUOTED = /[«"“]([^»"”]{2,})[»"”]/;

const clean = (s) => String(s || "").replace(/\s+/g, " ").replace(/^[\s.,;:—–-]+/, "").replace(/(?<!\s\p{Lu})[\s.,;:—–-]+$/u, "").trim();
// A person's name: up to four words, each starting with a capital or an initial («Дж. Р. Р. Толкін»), no digits.
const looksLikeName = (s) => {
  const words = clean(s).split(" ");
  return words.length >= 1 && words.length <= 4 && words.every((w) => /^(\p{Lu}[\p{L}'’-]*\.?|\p{Lu}\.)$/u.test(w)) && !/\d/.test(s);
};

// One line -> { title, author, alt, year, rating } or null for an empty line. `alt` is the other reading of
// the line (author and title swapped), when the line has two parts and either could be the author.
function parseLine(raw) {
  let line = String(raw || "").replace(/\t/g, " ").replace(BULLET, "").trim();
  if (!line) return null;
  let rating = null;
  let year = null;
  // Stars in the middle (Books.md: «Назва ★★★★ нотатка»): the stars are the rating, the rest is a note we leave out.
  const mid = /\s*[★⭐]{1,5}(?:½)?\s+\S.*$/u.exec(line);
  if (mid && mid.index > 0) {
    rating = (mid[0].match(/[★⭐]/gu) || []).length;
    line = line.slice(0, mid.index).trim();
  }
  const r = STARS.exec(line);
  if (r) {
    rating = r[2] ? Number(r[2].replace(",", ".")) : [...r[1]].length;
    if (!(rating >= 1 && rating <= 5)) rating = null;
    line = line.slice(0, r.index).trim();
  }
  const y = YEAR.exec(line);
  if (y && y.index > 0) {
    year = Number(y[1] || y[2] || y[3] || y[4]);
    line = line.slice(0, y.index).trim();
  }
  line = clean(line);
  if (!line) return null;
  const q = QUOTED.exec(line);
  if (q) {
    const author = clean(line.replace(q[0], " "));
    return { title: clean(q[1]), author, alt: null, year, rating };
  }
  // Two parts: a spaced dash, « - », « / », a bracket at the end, a comma, or «Прізвище І. Назва».
  let parts = null;
  for (const sep of [/\s+[—–]\s+/, /\s+-\s+/, /\s+\/\s+/]) {
    const m = sep.exec(line);
    if (m) {
      parts = [clean(line.slice(0, m.index)), clean(line.slice(m.index + m[0].length))];
      break;
    }
  }
  let bracket = false;
  if (!parts) {
    const b = /^(.{2,})\s+\(([^()]{2,})\)$/.exec(line);
    if (b) (parts = [clean(b[1]), clean(b[2])]), (bracket = true);
  }
  if (!parts) {
    const c = /^([^,]{2,}),\s+(.{2,})$/.exec(line);
    if (c) parts = [clean(c[1]), clean(c[2])];
  }
  if (!parts) {
    // «Шевченко Т. Кобзар», «Толкін Дж. Р. Р. Володар перснів»: initials, then the title.
    const i = /^((?:\p{Lu}[\p{L}'’-]+\s+)+(?:\p{Lu}\.\s*)+)\s*(.{2,})$/u.exec(line);
    if (i) parts = [clean(i[1]), clean(i[2])];
  }
  if (!parts) {
    // «Автор. Назва»: a sentence-like first part of one to four capitalised words.
    const d = /^(.{3,}?)\.\s+(.{2,})$/.exec(line);
    if (d && looksLikeName(d[1])) parts = [clean(d[1]), clean(d[2])];
  }
  if (!parts || parts.some((p) => !p)) return { title: line, author: "", alt: null, year, rating };
  const whole = line; // the line may be one title after all («Лазарус. Змій»): resolve asks the catalog
  const [first, second] = parts;
  const firstName = looksLikeName(first);
  const secondName = looksLikeName(second);
  // Author first unless only the second part is a name («Кобзар — Тарас Шевченко»); when both could be
  // one («Дюна, Френк Герберт»), the part with more words is the person.
  const words = (s) => s.split(" ").length;
  // A name in brackets at the end is the author («On Writing (Stephen King)»).
  const authorFirst = bracket && secondName ? false : firstName && secondName ? words(first) >= words(second) : firstName || !secondName;
  const main = authorFirst ? { author: first, title: second } : { author: second, title: first };
  return { ...main, alt: { author: main.title, title: main.author }, whole, year, rating };
}

// The whole text -> { books, error }. `status` applies to every row; rows that name a year keep it.
function parseList(text, { status = "read" } = {}) {
  const books = [];
  let headingYear = null;
  for (const raw of String(text || "").split(/\r?\n/)) {
    // A Markdown list (Max pasted his Books.md): «## 2026» is no book but the year of the books under it;
    // other headings, rules and tables are skipped, and **bold**, _italics_ and [links](…) lose their marks.
    const h = /^\s*#{1,6}\s*(.*)$/.exec(raw);
    if (h) {
      const y = /^((?:19|20)\d\d)\b/.exec(h[1].trim());
      headingYear = y ? Number(y[1]) : headingYear;
      continue;
    }
    if (/^\s*([-*_=]\s*){3,}$|^\s*\|/.test(raw)) continue;
    // The address of a book's page on a store's or a publisher's site: the server reads the page (bookpage.js).
    const url = /^\s*(?:[-*•]\s*)?(https?:\/\/\S+)\s*$/i.exec(raw)?.[1];
    if (url) {
      books.push({ line: url.slice(0, 200), url: url.slice(0, 500), title: "", author: "", alt: null, isbns: [], status, rating: null, year: status === "read" ? headingYear : null, note: "", copy: "", added: "", read: "" });
      continue;
    }
    const md = raw.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__)(.+?)\1/g, "$2").replace(/(^|\s)[*_](\S.*?\S|\S)[*_](?=\s|$|[.,;:])/g, "$1$2");
    const p = parseLine(md);
    if (!p) continue;
    const year = p.year ?? headingYear;
    books.push({ line: raw.trim().slice(0, 200), title: p.title, author: p.author, alt: p.alt, whole: p.whole, isbns: [], status, rating: p.rating, year: status === "read" ? year : null, note: "", copy: "", added: "", read: "" });
  }
  if (!books.length) return { error: "Список порожній: по одній книжці на рядок." };
  if (books.length > 1000) return { error: "Забагато рядків: до тисячі за раз." };
  return { books };
}

// Which side is the author: the catalog decides when it can (store.findWork), else the guess from
// parseLine stays. A row of a pasted list is history, not news: its entry is dated to the first of the
// year it names (or of this year), so a list of fifty books does not fill the feed as «сьогодні».
function resolve(store, books) {
  const thisYear = new Date().getFullYear();
  return books.map((b) => {
    // A book from a page: its own title and author, the catalog's book when it has one.
    if (b.url) return { ...b, touched: `${b.year || thisYear}-01-01T00:00:00.000Z` };
    let { title, author, alt, whole, ...rest } = b;
    if (alt && !store.findWork({ title, author })) {
      // Neither half is an author the catalog knows with the other half: the whole line may be a title («Лазарус. Змій»).
      if (store.findWork(alt)) ({ title, author } = alt);
      else if (whole && store.worksTitled?.(whole).length === 1) [title, author] = [whole, ""];
    }
    // No separator at all («Тигролови Іван Багряний»): try every place the line could split into a title and
    // an author, either way round, and keep the first the catalog knows (Max, 2026-10-22: the example list
    // goes without dashes).
    if (!author && !store.findWork({ title })) {
      const w = title.split(" ");
      for (let k = 1; k < w.length && w.length <= 12; k++) {
        const [a1, a2] = [w.slice(0, k).join(" "), w.slice(k).join(" ")];
        const hit = [{ title: a1, author: a2 }, { title: a2, author: a1 }].find((x) => looksLikeName(x.author) && store.findWork(x));
        if (hit) {
          ({ title, author } = hit);
          break;
        }
      }
    }
    // A bare title the catalog has once and only once («The Road»): that book, however short the title.
    // Several under that title by one author, or the title before a dot or a colon («Шьоґун. Книга 1»): store.workForTitle.
    let only = null;
    if (!author && !store.findWork({ title })) {
      const ids = store.worksTitled ? store.worksTitled(title) : [];
      const id = ids.length === 1 ? ids[0] : store.workForTitle?.(title);
      if (id && store.book(id)) only = store.book(id);
    }
    if (only) return { ...rest, workId: only.id, title: only.title, author: only.author || "", isbns: [], touched: `${b.year || thisYear}-01-01T00:00:00.000Z` };
    // Nothing known: two capitalised words at the end are the author («Неіснуюча книжка Іван Іванов»), but
    // only when the rest reads like a title in sentence case, or is one Cyrillic word («Кобзар Тарас Шевченко»):
    // an English title is in Title Case, and neither «Their Eyes Were Watching God» nor «The Big Short» has
    // an author in it (Max, 2026-10-22: «The Tipping Point» came out as «The»).
    if (!author && !store.findWork({ title })) {
      const w = title.split(" ");
      for (const n of [2]) {
        const rest = w.slice(0, -n);
        if (w.length > n && looksLikeName(w.slice(-n).join(" ")) && ((rest.length === 1 && /\p{Script=Cyrillic}/u.test(rest[0])) || rest.some((x) => /^\p{Ll}/u.test(x)))) {
          [title, author] = [w.slice(0, -n).join(" "), w.slice(-n).join(" ")];
          break;
        }
      }
    }
    return { ...rest, title, author, touched: `${b.year || thisYear}-01-01T00:00:00.000Z` };
  });
}

// Lines the catalog does not know, looked up in Open Library before the reader sees the list (Max, 2026-10-28:
// an Apple Books list of English titles came out as a column of «Не знайшли» and «Додати 0 книжок»). The first
// result is taken only when its title is the line's (before a subtitle) and, if the line named an author, by
// that author; then the row is a book with a cover, ticked like a found one, and the catalog's own copy when its
// ISBNs say so. At most `limit` lines and `wait` ms: a long list must not keep the reader waiting.
async function lookOutside(store, rows, search, { limit = 40, wait = 8000, norm, sameAuthor } = {}) {
  const head = (t) => norm(String(t || "").split(/[:(]|\.\s/)[0]);
  const todo = rows.filter((r) => !r.url && !r.workId && r.title && !store.findWork(r)).slice(0, limit);
  // A row's new fields, or null.
  const one = async (r) => {
    // «Thinking, Fast and Slow» was split at its comma: the line itself is the better question when nothing matched.
    const line = clean(r.line || "");
    for (const q of [...new Set([[r.title, r.author].filter(Boolean).join(" "), line].filter((q) => q.length >= 2))]) {
      const hit = (await search(q))[0];
      const whole = q === line && q !== r.title;
      if (!hit || head(hit.title) !== head(whole ? q : r.title) || (r.author && !whole && !sameAuthor(r.author, hit.author))) continue;
      const id = store.findWork(hit);
      if (id) return { workId: id, title: hit.title, author: hit.author };
      return { title: hit.title, author: hit.author || r.author, isbns: hit.isbns || [], cover: hit.cover || "", ol: hit.ol || "", published: hit.published || null, outside: "Open Library" };
    }
    return null;
  };
  // What came back after the reader was shown the list stays out of it: they confirm what they saw.
  let late = false;
  const worker = async () => {
    for (let r; (r = todo.shift()); ) {
      const patch = await one(r).catch(() => null);
      if (late) return;
      if (patch) Object.assign(r, patch);
    }
  };
  let timer;
  await Promise.race([Promise.all([...Array(6)].map(worker)), new Promise((ok) => (timer = setTimeout(ok, wait)))]);
  clearTimeout(timer);
  late = true;
  return rows;
}

module.exports = { parseLine, parseList, resolve, lookOutside, looksLikeName };

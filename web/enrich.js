// Details for the readers' own books from Open Library (Max, 2026-10-20: «знаходити ASIN та деталі для
// книжок типу Rubicon», which came from an Apple Books import with nothing but a title and an author).
// A book that no catalog has (added by hand or by an import) gets, when Open Library knows it: a cover,
// its ISBNs, the year it first came out, the usual page count, the language and a description. The
// ISBN-10 of a print edition doubles as Amazon's ASIN, so it becomes an Amazon link. Open Library sees
// only titles and authors, never who reads them; its covers are loaded by the reader's browser from
// covers.openlibrary.org. Each book is asked about once a month at most (meta `enrich:<id>`), a run after
// every import for the books it created and a weekly pass over everything, about one request a second.
// Open Library knows little about books in Ukrainian or Russian, so only Latin-script titles are asked
// there; with a Google Books API key (GOOGLE_BOOKS_KEY, Max made one 2026-10-21) Google Books is asked
// about every book Open Library did not cover, Cyrillic titles included, and fills what is still missing.

const SEARCH = "https://openlibrary.org/search.json";
const HEADERS = { "User-Agent": "Chytai/1.0 (https://chytai.org.ua; book details lookup)", Accept: "application/json" };
const FIELDS = "key,title,subtitle,author_name,cover_i,isbn,first_publish_year,number_of_pages_median,language,id_amazon,id_project_gutenberg";
const MONTH = 30 * 86400000;
const WEEK = 7 * 86400000;
const OWN = new Set(["manual", "goodreads", "apple-books", "office", "list", "tip", "chat", "search", "original", "reader", "ask"]);
const LANG = { eng: "англійська", ukr: "українська", rus: "російська", pol: "польська", ger: "німецька", fre: "французька", spa: "іспанська", ita: "італійська", swe: "шведська", nor: "норвезька", dan: "данська", dut: "нідерландська", cze: "чеська", por: "португальська", fin: "фінська", jpn: "японська", kor: "корейська" };
const GLANG = { en: "англійська", uk: "українська", ru: "російська", pl: "польська", de: "німецька", fr: "французька", es: "іспанська", it: "італійська", sv: "шведська", no: "норвезька", da: "данська", nl: "нідерландська", cs: "чеська", pt: "португальська", fi: "фінська", ja: "японська", ko: "корейська" };
const GOOGLE = "https://www.googleapis.com/books/v1/volumes";
// Our genres (the tags «Читали це, сподобалось і це» matches books by) from Open Library's subjects and
// Google's categories, so a book a reader added gets neighbours before anyone rates it (Max, 2026-10-23).
const GENRE_OF = [
  ["дитячі", /juvenile|children'?s (fiction|literature|stories|books)|picture books/i],
  // Only books for teens: «Teenage boys -- Fiction» is what a novel is about (Blood Meridian, Max 2026-11-05).
  ["підліткові", /young adult|\bteen(age)? (fiction|literature|readers)/i],
  ["комікси", /comic|graphic novel/i],
  ["фентезі", /fantasy/i],
  ["фантастика", /science[ -]fiction|sci-fi|dystopia/i],
  ["жахи", /horror/i],
  ["детективи", /detective|mystery|crime fiction/i],
  ["трилери", /thriller|suspense/i],
  ["любовні романи", /romance|love stories/i],
  ["поезія", /poetry|poems/i],
  ["гумор", /humou?r|satire|comic fiction|humorous/i],
  ["класика", /classic/i],
  ["художня", /^(?!.*non-?fiction).*\bfiction\b|\bnovels?\b/i],
  ["біографії", /biograph|memoir|diaries|diarists/i],
  ["історія", /\bhistory\b|historical/i],
  ["війна", /\bwar\b|military/i],
  ["психологія", /psycholog/i],
  ["філософія", /philosoph/i],
  ["мистецтво", /^art\b|\barts\b|painting|photography|architecture|graphic design|^music|motion pictures/i],
  ["наука", /^(?!.*fiction).*(science|physics|biology|mathematics|neuroscien|evolution)/i],
  ["здоров'я", /\bhealth\b|nutrition|medicine|fitness/i],
  ["подорожі", /travel/i],
  ["саморозвиток", /self-help|personal (development|growth)|self-improvement|^habits?$|^success$/i],
  ["бізнес", /business|entrepreneur|start-?ups?/i],
  ["менеджмент", /management|leadership/i],
  ["гроші", /finance|investment|investing|\bmoney\b/i],
  ["розробка", /programming|software|computer science/i],
  ["суспільство", /sociology|social science|political science|politics|economics/i],
];
// Subjects are many and noisy: a genre counts when one of the first twenty says so.
// A novel's «… -- History -- 19th century» is its setting, not a history book (Blood Meridian showed «Історія»,
// Max 2026-11-05): a book the subjects call fiction gets no non-fiction genre.
const NONFICTION = new Set(["біографії", "історія", "психологія", "філософія", "мистецтво", "наука", "здоров'я", "подорожі", "саморозвиток", "бізнес", "менеджмент", "гроші", "розробка", "суспільство"]);
const genresOf = (subjects) => {
  const first = (subjects || []).slice(0, 20).map(String);
  const fiction = first.some((x) => /^(?!.*non-?fiction).*\b(fiction|novels?)\b/i.test(x));
  return GENRE_OF.filter(([g, re]) => !(fiction && NONFICTION.has(g)) && first.some((x) => re.test(x))).map(([g]) => g).slice(0, 3);
};
// Bumped when a source is added or fixed, so every book is asked again: the per-book memory is enrich:<GEN>:<id>.
const GEN = 7; // 7: Project Gutenberg links (2026-10-30), 3: genres, 4: a genre list for every reader, «фентезі» apart from «фантастика», 5: genres through the original, 6: recent editions' covers, Ukrainian covers from Google (2026-10-23)

const norm = (s) => String(s || "").toLowerCase().replace(/^(the|a|an)\s+/, "").replace(/[’'`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const mainTitle = (t) => String(t || "").replace(/\s*\(.*?\)\s*/g, " ").split(/[:]/)[0].trim();
const isLatin = (t) => /[a-z]/i.test(t) && !/[а-яіїєґ]/i.test(t);
const firstAuthor = (a) => String(a || "").split(/\s+and\s+|\s*[,&;]\s*/)[0].replace(/\s+/g, " ").trim();
// «Kurt Vonnegut Jr.» is Vonnegut, not «jr».
const surname = (a) => norm(firstAuthor(a)).split(" ").filter((w) => w.length > 1 && !/^(jr|sr|ii|iii|iv)$/.test(w)).pop() || "";
const isbn10 = (s) => /^\d{9}[\dX]$/.test(s);
const cleanIsbns = (list) => [...new Set((list || []).map((x) => String(x).replace(/[^0-9Xx]/g, "").toUpperCase()).filter((x) => x.length === 10 || x.length === 13))];

// Does a search hit really mean this book? The title (or its main part) must match and the author's
// surname must be among the hit's authors; a hit found by ISBN is trusted unless its title is plainly another book's.
function same(book, doc, byIsbn) {
  if (byIsbn) return !otherTitle(book.title, [doc.title, doc.subtitle].filter(Boolean).join(" "));
  // «The Adventures of Sherlock Holmes [12 stories]»: Open Library's notes in brackets are not the title.
  const bare = String(doc.title || "").replace(/\s*[[(][^\])]*[\])]\s*/g, " ").trim();
  const titles = new Set([norm(doc.title), norm(mainTitle(doc.title)), norm(`${doc.title} ${doc.subtitle || ""}`), norm(bare)]);
  const mine = [norm(book.title), norm(mainTitle(book.title))];
  if (!mine.some((t) => t && titles.has(t))) return false;
  const s = surname(book.author);
  if (!s) return false;
  return (doc.author_name || []).some((a) => norm(a).split(" ").includes(s));
}

// What the description text of a work looks like once Open Library's markup and source notes are gone.
function descriptionText(d) {
  let s = typeof d === "string" ? d : d?.value || "";
  s = s
    .replace(/\r/g, "")
    .replace(/\[([^\]]+)\]\[\d+\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\(\[?source\]?[^)]*\)/gi, "")
    .replace(/^\s*-{3,}.*$/gm, "")
    .replace(/^\s*\[\d+\]:\s*\S+.*$/gm, "")
    .replace(/^\s*(Also contained in|Contains|See also|From the publisher)\b.*$/gim, "")
    .replace(/\*\*?|__?/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (s.length > 1000) {
    const cut = s.slice(0, 1000);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    s = end > 300 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + "…";
  }
  return s;
}

// Google answers Fly's shared IPv4 addresses with 503 «backendFailed» whatever the key (2026-10-21), but
// over IPv6 it works, so Google is reached by a plain https request pinned to IPv6.
function fetchV6(url, { headers = {}, timeout = 12000 } = {}) {
  const https = require("https");
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const rq = https.request({ host: u.hostname, family: 6, path: u.pathname + u.search, headers, timeout }, (r) => {
      let body = "";
      r.setEncoding("utf8");
      r.on("data", (c) => (body += c));
      r.on("end", () => resolve({ ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode, text: async () => body, json: async () => JSON.parse(body) }));
    });
    rq.on("timeout", () => rq.destroy(Object.assign(new Error("timeout"), { name: "TimeoutError" })));
    rq.on("error", reject);
    rq.end();
  });
}

async function getJson(url, fetchImpl) {
  const r = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160)}`);
  return r.json();
}

// The book's page on Project Gutenberg by its title and the author's surname, for when Open Library does not
// know it (Right Ho, Jeeves is #10554 there; Open Library gives no id). "" when it is not there.
async function gutenbergFor(book, fetchImpl) {
  const title = mainTitle(book.title);
  const surname = firstAuthor(book.author).split(" ").pop();
  if (!title || !surname) return "";
  const key = (t) => String(t || "").toLowerCase().replace(/&amp;/g, "&").replace(/&#39;|&#x27;|[’']/g, "").replace(/^(the|a|an)\s+/, "").replace(/[^a-z0-9]+/g, " ").trim();
  const r = await fetchImpl(`https://www.gutenberg.org/ebooks/search/?query=${encodeURIComponent(`${title} ${surname}`)}`, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!r.ok) return "";
  const html = await r.text();
  for (const m of html.matchAll(/<li class="booklink">[\s\S]*?href="\/ebooks\/(\d+)"[\s\S]*?<span class="title">([^<]*)<\/span>(?:\s*<span class="subtitle">([^<]*)<\/span>)?/g)) {
    if (key(m[2].split(/[:;]/)[0]) === key(title) && key(m[3]).includes(key(surname))) return `https://www.gutenberg.org/ebooks/${m[1]}`;
  }
  return "";
}

// The cover of a recent edition of a work, not the first one (Max, 2026-10-23: «часто знаходимо дуже старі
// обкладинки, перших видань. хочеться більш сучасні»): the newest edition with a cover in the first language
// of `prefer` that has one, else in any language; "" when no edition has a cover.
async function editionCover(workKey, prefer = ["eng"], fetchImpl = fetch) {
  if (!/^\/works\/OL\d+W$/.test(workKey || "")) return "";
  const data = await getJson(`https://openlibrary.org${workKey}/editions.json?limit=200`, fetchImpl).catch(() => null);
  const next = new Date().getFullYear() + 1;
  const eds = (data?.entries || [])
    .map((e) => ({ cover: (e.covers || []).find((c) => c > 0), year: Number(/\b(1[5-9]\d\d|20\d\d)\b/.exec(e.publish_date || "")?.[1] || 0), langs: (e.languages || []).map((l) => String(l.key || "").split("/").pop()) }))
    .filter((e) => e.cover && e.year <= next);
  for (const lang of [...prefer, null]) {
    const pick = eds.filter((e) => !lang || e.langs.includes(lang)).sort((a, b) => b.year - a.year)[0];
    if (pick) return `https://covers.openlibrary.org/b/id/${pick.cover}-L.jpg`;
  }
  return "";
}

// lookup(book) -> { cover, isbns, published, pages, language, blurb, ol } | null, from one or two requests.
async function lookup(book, { fetchImpl = fetch, prefer = ["eng"] } = {}) {
  const isbns = cleanIsbns(book.isbns);
  const queries = [];
  if (isbns.length) queries.push({ q: `isbn:${isbns.slice(0, 5).join(" OR isbn:")}`, byIsbn: true });
  if (isLatin(book.title) && firstAuthor(book.author)) {
    queries.push({ title: mainTitle(book.title), author: firstAuthor(book.author) });
  }
  let doc = null;
  let byIsbn = false;
  for (const q of queries) {
    const params = new URLSearchParams({ fields: FIELDS, limit: "5" });
    if (q.q) params.set("q", q.q);
    else (params.set("title", q.title), params.set("author", q.author));
    const data = await getJson(`${SEARCH}?${params}`, fetchImpl);
    const hits = (data?.docs || []).filter((d) => d.title && same(book, d, q.byIsbn));
    // The best-known edition set first: a cover, then a year, then more ISBNs.
    hits.sort((a, b) => (b.cover_i ? 1 : 0) - (a.cover_i ? 1 : 0) || (a.first_publish_year || 9999) - (b.first_publish_year || 9999) || (b.isbn?.length || 0) - (a.isbn?.length || 0));
    if (hits.length) {
      doc = hits[0];
      byIsbn = !!q.byIsbn;
      break;
    }
  }
  if (!doc) return null;
  const out = { ol: doc.key };
  // The text on Project Gutenberg, free in the US (Max, 2026-10-30: Wodehouse; a link, the file stays there).
  const pg = (doc.id_project_gutenberg || []).find((id) => /^\d+$/.test(id));
  if (pg) out.gutenberg = `https://www.gutenberg.org/ebooks/${pg}`;
  // A recent edition's cover when one has it; the work's own (often the first edition's) otherwise.
  const recent = await editionCover(doc.key, prefer, fetchImpl);
  if (recent) out.cover = recent;
  else if (doc.cover_i) out.cover = `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`;
  const found = cleanIsbns(doc.isbn);
  if (found.length) out.isbns = found.slice(0, 40);
  if (doc.first_publish_year >= 1800) out.published = doc.first_publish_year; // older ones are mostly noise («Lolita» 1777)
  if (doc.number_of_pages_median) out.pages = doc.number_of_pages_median;
  const langs = (doc.language || []).filter((l) => LANG[l]);
  // Open Library knows the original, not the Ukrainian edition: a Cyrillic-titled book keeps its own language.
  if (langs.length === 1 && !book.language && isLatin(book.title)) out.language = LANG[langs[0]];
  // The description lives on the work, one more request; a short one is worth nothing.
  try {
    const work = await getJson(`https://openlibrary.org${doc.key}.json`, fetchImpl);
    const text = descriptionText(work?.description);
    if (text.length >= 80) out.blurb = text;
    const tags = genresOf(work?.subjects);
    if (tags.length) out.tags = tags;
  } catch {}
  return out;
}

// The same from Google Books: by ISBN, else by title and author, in any script. The thumbnail link is
// turned into the larger cover image; the description comes as HTML.
async function lookupGoogle(book, key, { fetchImpl = fetchV6 } = {}) {
  const isbns = cleanIsbns(book.isbns);
  const author = firstAuthor(book.author);
  const queries = [];
  if (isbns.length) queries.push({ q: `isbn:${isbns[0]}`, byIsbn: true });
  // A plain «title author» first (the form that answers from the server), the field query as a second try.
  if (book.title && author) queries.push({ q: `${mainTitle(book.title)} ${author}` }, { q: `intitle:"${mainTitle(book.title)}" inauthor:"${author}"` });
  let lastError = null;
  for (const q of queries) {
    const params = new URLSearchParams({ q: q.q, maxResults: "5", printType: "books", key });
    let data;
    try {
      data = await getJson(`${GOOGLE}?${params}`, fetchImpl);
    } catch (e) {
      lastError = e; // one form refused, the next may answer
      continue;
    }
    const items = (data?.items || []).map((it) => it.volumeInfo || {}).filter((v) => v.title && same(book, { title: v.title, subtitle: v.subtitle, author_name: v.authors || [] }, q.byIsbn));
    items.sort((a, b) => (b.imageLinks ? 1 : 0) - (a.imageLinks ? 1 : 0) || (b.description ? 1 : 0) - (a.description ? 1 : 0));
    const v = items[0];
    if (!v) continue;
    lastError = null;
    const out = {};
    const thumb = v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail;
    if (thumb) out.cover = thumb.replace(/^http:/, "https:").replace(/&edge=curl/, "").replace(/zoom=1/, "zoom=2");
    const found = cleanIsbns((v.industryIdentifiers || []).filter((i) => /^ISBN/.test(i.type)).map((i) => i.identifier));
    if (found.length) out.isbns = found;
    const year = Number(String(v.publishedDate || "").slice(0, 4));
    if (year > 1400) out.published = year;
    if (v.pageCount > 20) out.pages = v.pageCount;
    if (GLANG[v.language]) out.language = GLANG[v.language];
    const text = descriptionText(String(v.description || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n\n").replace(/<[^>]+>/g, "").replace(/&(#\d+|#x[\da-f]+|quot|amp|nbsp|mdash|ndash|laquo|raquo|hellip|lt|gt|#39|apos);/gi, (m, e) => ({ quot: '"', amp: "&", nbsp: " ", mdash: "—", ndash: "–", laquo: "«", raquo: "»", hellip: "…", lt: "<", gt: ">", "#39": "'", apos: "'" })[e.toLowerCase()] ?? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)))));
    if (text.length >= 80) out.blurb = text;
    const tags = genresOf((v.categories || []).flatMap((c) => String(c).split(/\s*\/\s*/)));
    if (tags.length) out.tags = tags;
    if (v.canonicalVolumeLink || v.infoLink) out.google = (v.canonicalVolumeLink || v.infoLink).replace(/^http:/, "https:");
    return out;
  }
  if (lastError) throw lastError;
  return null;
}

// A cover this lookup set before may give way to a better pick (a recent edition); any other one stays.
const { fromOpenLibrary, sameCover, otherTitle } = require("./store");
// The book as it should be after the lookup: nothing the reader or a catalog set is overwritten.
function apply(book, info) {
  const patch = {};
  if (info.cover && (!book.cover || (fromOpenLibrary(book) && !sameCover(book, info.cover)))) patch.cover = info.cover;
  const isbns = cleanIsbns([...(book.isbns || []), ...(info.isbns || [])]);
  if (isbns.length > (book.isbns || []).length) patch.isbns = isbns;
  if (!book.published && info.published) patch.published = info.published;
  if (!book.pages && info.pages) patch.pages = info.pages;
  if (!book.language && info.language) patch.language = info.language;
  // A reader's own book has only the genres this lookup gave it (imports bring none), so a better mapping
  // («фентезі», 2026-10-23) replaces them.
  if (info.tags?.length && (!(book.tags || []).length || OWN.has(book.source)) && info.tags.join() !== (book.tags || []).join()) patch.tags = info.tags;
  if (!book.blurb && info.blurb) (patch.blurb = info.blurb), (patch.blurbSource = info.blurbSource || "Open Library");
  const links = [...(book.links || [])];
  const has = (re) => links.some((l) => re.test(l.url));
  // The ISBN-10 of a print edition is its ASIN, so this is the book's Amazon page; the oldest ISBN-10 Open
  // Library lists is usually the original hardcover.
  const ten = isbns.find(isbn10);
  if (ten && !has(/amazon\./)) links.push({ label: "Amazon", url: `https://www.amazon.com/dp/${ten}` });
  if (info.ol && !has(/openlibrary\.org/)) links.push({ label: "Open Library", url: `https://openlibrary.org${info.ol}` });
  if (info.gutenberg && !has(/gutenberg\.org/)) links.push({ label: "Project Gutenberg", url: info.gutenberg });
  if (info.google && !has(/books\.google\./)) links.push({ label: "Google Books", url: info.google });
  if (links.length > (book.links || []).length) patch.links = links;
  if (info.ol && book.ol !== info.ol) patch.ol = info.ol;
  return patch;
}

// Which of the library's own books are worth asking about: no catalog behind them, a Latin title or an
// ISBN to ask by, and something still missing. A book typed in Ukrainian with a Ukrainian author name
// («Інферно», Ден Браун; Max, 2026-10-23: «пачка книжок Брауна без обкладинок») is asked through its
// original: Wikidata gives the English title and author, Open Library the cover.
const isCyrillic = (t) => /[а-яіїєґ]/i.test(t);
const viaOriginal = (b) => isCyrillic(b.title) && isCyrillic(firstAuthor(b.author)) && !cleanIsbns(b.isbns).length && !(b.cover && !fromOpenLibrary(b) && b.altTitle && (b.tags || []).length);
function wanting(store, ids, { google = false } = {}) {
  const all = ids ? ids.map((id) => store.lib.books[id]).filter(Boolean) : Object.values(store.lib.books);
  return all.filter((b) => OWN.has(b.source) && (viaOriginal(b) || ((cleanIsbns(b.isbns).length || ((google || isLatin(b.title)) && firstAuthor(b.author))) && (!(b.cover && b.published && b.blurb && (b.tags || []).length && cleanIsbns(b.isbns).length) || !store.db.get(`enrich:${GEN}:${b.id}`)))));
}

// What a Ukrainian edition takes from its original's record: the cover when it has none, and the
// original title (which also pairs it with the original's page as a translation). ISBNs, year, pages
// and the Amazon link belong to the English edition, not to this one.
function applyOriginal(book, info, orig) {
  const patch = {};
  if (info?.cover && (!book.cover || (fromOpenLibrary(book) && !sameCover(book, info.cover)))) patch.cover = info.cover;
  if (!book.altTitle && orig.en) patch.altTitle = orig.en;
  // Genres belong to the work, not the edition («Володар перснів» had none, Max 2026-10-23).
  if (!(book.tags || []).length && info?.tags?.length) patch.tags = info.tags;
  return patch;
}

// enrich(store, { ids, log, fetchImpl, force }) -> { asked, found }: looks up the books not asked within a month.
async function enrich(store, { ids, log = () => {}, fetchImpl = fetch, force = false, pause = 1000, max = 300, googleKey = "" } = {}) {
  const books = wanting(store, ids, { google: !!googleKey }).filter((b) => force || Date.now() - Number(store.db.get(`enrich:${GEN}:${b.id}`) || 0) > MONTH).slice(0, max);
  let found = 0;
  const touched = [];
  let failed = 0;
  let googleFailed = 0;
  const errors = [];
  // A Ukrainian edition with an ISBN still needs its original when neither Open Library nor Google knows
  // the ISBN («Біле Ікло» from Goodreads, 2026-10-23).
  const ukrainian = (b) => isCyrillic(b.title) && isCyrillic(firstAuthor(b.author));
  const originals = books.some(ukrainian) ? await require("./wikidata").enTitles(books.filter(ukrainian), { fetchImpl, log }).catch((e) => (log(`wikidata: ${e.message}`), {})) : {};
  for (const b of books) {
    // Asked: not again for a month. A failed request (Open Library slow or away from Fly) takes the mark back
    // below, so the book is asked at the next pass, not a month later (The Gone World, Max 2026-10-27).
    store.db.set(`enrich:${GEN}:${b.id}`, String(Date.now()));
    try {
      if (viaOriginal(b)) {
        const orig = originals[b.id];
        // A Ukrainian edition's own cover from Google Books comes first (it knows Ukrainian books, Open
        // Library mostly the originals); then the newest Ukrainian, else English, edition on Open Library.
        const ukCover = googleKey && !(b.cover && !fromOpenLibrary(b)) ? (await lookupGoogle(b, googleKey).catch(() => null))?.cover : "";
        if (!orig && !ukCover) continue;
        const info = orig ? await lookup({ ...b, title: orig.en, author: orig.enAuthor, isbns: [] }, { fetchImpl, prefer: ["ukr", "eng"] }) : null;
        const patch = applyOriginal(b, ukCover ? { ...info, cover: ukCover } : info, orig || {});
        if (Object.keys(patch).length) {
          store.updateBook(b.id, patch);
          touched.push(b.id);
          found++;
        }
        if (pause) await new Promise((r) => setTimeout(r, pause));
        continue;
      }
      let info = isLatin(b.title) || cleanIsbns(b.isbns).length ? await lookup(b, { fetchImpl }) : null;
      if (isLatin(b.title) && !info?.gutenberg && !(b.links || []).some((l) => /gutenberg\.org/.test(l.url))) {
        const pg = await gutenbergFor(b, fetchImpl).catch(() => "");
        if (pg) info = { ...(info || {}), gutenberg: pg };
      }
      // Google Books fills what Open Library left out, and is the only source for Cyrillic titles.
      if (googleKey && !(info?.cover && info?.blurb && info?.published)) {
        // Google refusing (it answers Fly's servers 503 with a key, 2026-10-21) must not stop Open Library.
        const g = await lookupGoogle(b, googleKey, fetchImpl === fetch ? {} : { fetchImpl }).catch((e) => {
          const why = `${e.name === "TimeoutError" ? "timeout" : ""}${e.cause?.code || e.message}`;
          errors.push(`${b.id} (Google): ${why.slice(0, 80)}`);
          if (++googleFailed >= 3) (log("enrich: Google Books is not answering, going on with Open Library alone"), (googleKey = ""));
          return null;
        });
        if (g) info = { ...g, ...Object.fromEntries(Object.entries(info || {}).filter(([, v]) => v != null)), blurbSource: info?.blurb ? "Open Library" : "Google Books", isbns: cleanIsbns([...(info?.isbns || []), ...(g.isbns || [])]) };
      }
      if (info || originals[b.id]) {
        const patch = info ? apply(b, info) : {};
        if (originals[b.id] && !patch.cover && !(b.cover && !fromOpenLibrary(b))) {
          const orig = originals[b.id];
          const more = applyOriginal({ ...b, ...patch }, await lookup({ ...b, title: orig.en, author: orig.enAuthor, isbns: [] }, { fetchImpl, prefer: ["ukr", "eng"] }), orig);
          Object.assign(patch, more);
        }
        if (Object.keys(patch).length) {
          store.updateBook(b.id, patch);
          touched.push(b.id);
          found++;
        }
      }
    } catch (e) {
      const why = `${e.name === "TimeoutError" ? "timeout" : ""}${e.cause?.code || e.message}`;
      log(`enrich ${b.id}: ${why}`);
      errors.push(`${b.id}: ${why}`);
      store.db.prepare("DELETE FROM meta WHERE key = ?").run(`enrich:${GEN}:${b.id}`);
      if (/timeout|HTTP 429|HTTP 5\d\d|ENOTFOUND|ECONNREFUSED|fetch failed/.test(why) && ++failed >= 3) break; // Open Library is away: the rest another time
    }
    if (pause) await new Promise((r) => setTimeout(r, pause));
  }
  if (touched.length) store.detailsFound(touched);
  const own = Object.values(store.lib.books).filter((b) => OWN.has(b.source));
  const line = `${new Date().toISOString()}: ${found} of ${books.length} books got details from Open Library${googleKey ? " and Google Books" : ""}; own books ${own.length}, with cover ${own.filter((b) => b.cover).length}, never asked ${wanting(store, null, { google: !!googleKey }).filter((b) => !store.db.get(`enrich:${GEN}:${b.id}`)).length}${errors.length ? `; errors: ${errors.slice(0, 5).join(", ")}` : ""}`;
  log(`enrich ${line}`);
  store.db.set("enrich:log", line); // shown on /refresh-status
  return { asked: books.length, found, errors };
}

// The weekly pass, like wikidata.refreshUk: at most one attempt a week, even when it fails.
async function refresh(store, opts = {}) {
  const at = Number(store.db.get("enrich:at") || 0);
  // Books never asked about (a pass that hit its 300 cap or was cut short by a deploy left them) go at
  // the next tick; otherwise everything is asked again once a week.
  const fresh = wanting(store, null, { google: !!opts.googleKey }).some((b) => !store.db.get(`enrich:${GEN}:${b.id}`));
  if (!fresh && Date.now() - at < WEEK) return false;
  if (!fresh) store.db.set("enrich:at", String(Date.now()));
  await enrich(store, opts);
  return true;
}

// «Шукати» on /add (Max, 2026-10-22: «пошук по зовнішніх каталогах … напів-мануальне наповнення бази»): what
// Open Library has for typed words, as books a reader can put on the shelf: { title, author, cover, isbns,
// published, ol }. Answers are kept for an hour; a failure is an empty list.
const found = new Map();
async function searchOpenLibrary(q, { fetchImpl = fetch, limit = 6 } = {}) {
  q = String(q || "").trim().slice(0, 100);
  if (q.length < 2) return [];
  const hit = found.get(q.toLowerCase());
  if (hit && Date.now() - hit.at < 3600e3) return hit.list;
  let list = [];
  try {
    const params = new URLSearchParams({ q, fields: FIELDS, limit: String(limit * 2) });
    const data = await getJson(`${SEARCH}?${params}`, fetchImpl);
    const seen = new Set();
    for (const d of data?.docs || []) {
      if (!d.title) continue;
      const author = (d.author_name || []).slice(0, 2).join(", ");
      const key = `${norm(d.title)}|${surname(author)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ title: [d.title, d.subtitle].filter(Boolean).join(": ").slice(0, 200), author, cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : "", isbns: cleanIsbns(d.isbn).slice(0, 20), published: d.first_publish_year || null, ol: d.key || "", langs: d.language || [] });
      if (list.length >= limit) break;
    }
    list.sort((a, b) => (b.cover ? 1 : 0) - (a.cover ? 1 : 0));
  } catch {
    return [];
  }
  if (found.size > 500) found.clear();
  found.set(q.toLowerCase(), { at: Date.now(), list });
  return list;
}

// Books by a reader's search words in Google Books (Max, 2026-10-30: a search that found nothing on Chytai shows the
// books that exist elsewhere). Google knows Ukrainian books Open Library doesn't. Kept an hour; a failure gives nothing.
// Russian editions are left out (our search rejects them too).
let googleDown = 0;
async function searchGoogle(q, key, { fetchImpl = fetchV6, limit = 5 } = {}) {
  q = String(q || "").trim().slice(0, 100);
  if (q.length < 2 || !key) return [];
  const k = `g:${q.toLowerCase()}`;
  const hit = found.get(k);
  if (hit && Date.now() - hit.at < 3600e3) return hit.list;
  const list = [];
  try {
    const params = new URLSearchParams({ q, maxResults: String(limit * 3), printType: "books", key });
    const data = await getJson(`${GOOGLE}?${params}`, fetchImpl);
    const seen = new Set();
    for (const it of data?.items || []) {
      const v = it.volumeInfo || {};
      if (!v.title || v.language === "ru") continue;
      const author = (v.authors || []).slice(0, 2).join(", ");
      const key2 = `${norm(v.title)}|${surname(author)}`;
      if (seen.has(key2)) continue;
      seen.add(key2);
      const thumb = v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail;
      const year = Number(String(v.publishedDate || "").slice(0, 4));
      list.push({ title: [v.title, v.subtitle].filter(Boolean).join(": ").slice(0, 200), author, cover: thumb ? thumb.replace(/^http:/, "https:").replace(/&edge=curl/, "") : "", isbns: cleanIsbns((v.industryIdentifiers || []).map((i) => i.identifier)), published: year > 1400 ? year : null, language: GLANG[v.language] || "", lang: v.language || "", google: (v.canonicalVolumeLink || v.infoLink || "").replace(/^http:/, "https:") });
      if (list.length >= limit) break;
    }
  } catch (e) {
    // Said once an hour: with the daily quota spent Google was silent here and nothing told us (2026-12-29).
    if (Date.now() - googleDown > 3600e3) (googleDown = Date.now()), console.error(`google books search: ${String(e.message).replaceAll(key, "…")}`);
    return [];
  }
  if (found.size > 500) found.clear();
  found.set(k, { at: Date.now(), list });
  return list;
}

// «Знайти обкладинку» for the owner (Max, 2026-10-23): pictures a book could have, to pick from by hand:
// Open Library and Google Books by title and author, any script. [{ src, title, author, from }]; a source
// that fails gives nothing.
async function searchCovers(book, { googleKey = "", fetchImpl = fetch } = {}) {
  const q = [mainTitle(book.title), firstAuthor(book.author)].filter(Boolean).join(" ");
  const out = [];
  // Readeat first: it sells the Ukrainian editions, which Open Library and Google mostly don't know (Max,
  // 2026-11-02: nothing found for Наш Формат's «Берлінський щоденник»). By ISBN, then by title and author.
  try {
    const readeat = require("./readeat");
    const isbns = [book.isbn, ...(book.isbns || [])].map((i) => String(i || "").replace(/[^0-9Xx]/g, "")).filter((i) => i.length >= 10);
    let hits = [];
    for (const i of isbns.slice(0, 2)) if (!hits.length) hits = await readeat.search(i, { fetchImpl });
    if (!hits.length) hits = (await readeat.search(q, { fetchImpl })).filter((h) => readeat.same(book, h));
    for (const h of hits.slice(0, 6)) if (h.cover) out.push({ src: h.cover, title: h.title, author: h.author, from: "Readeat" });
  } catch {}
  for (const b of await searchOpenLibrary(q, { fetchImpl, limit: 8 })) if (b.cover) out.push({ src: b.cover, title: b.title, author: b.author, from: "Open Library" });
  if (googleKey) {
    try {
      const params = new URLSearchParams({ q, maxResults: "12", printType: "books", key: googleKey });
      const data = await getJson(`${GOOGLE}?${params}`, fetchV6);
      for (const it of data?.items || []) {
        const v = it.volumeInfo || {};
        const thumb = v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail;
        if (thumb) out.push({ src: thumb.replace(/^http:/, "https:").replace(/&edge=curl/, "").replace(/zoom=1/, "zoom=2"), title: [v.title, v.subtitle].filter(Boolean).join(": "), author: (v.authors || []).join(", "), from: "Google Books" });
      }
    } catch {}
  }
  return out.filter((c, i) => out.findIndex((x) => x.src === c.src) === i);
}

module.exports = { enrich, refresh, lookup, genresOf, searchOpenLibrary, searchGoogle, searchCovers, lookupGoogle, apply, wanting, descriptionText, same };

// Author pages (Max, 2026-10-19: «сторінки авторів… підтягувати їх роботи навіть якщо цих книжок
// немає зараз в продажу чи в перекладі»). An author is every spelling our books use for one person:
// «Stanisław Lem» in a library and «Станіслав Лем» on a shelf are one Wikidata person (Q6530), found by
// name weekly (meta `authors:wd`); a name Wikidata doesn't know stays an author of its own. The page lists
// the person's works from Wikidata (fetched when the page is first opened, kept 30 days in meta
// `authorworks:<qid>`), each linked to our book of it when we have one, then every book of theirs we have.

const ENDPOINT = "https://query.wikidata.org/sparql";
const HEADERS = { "User-Agent": "Chytai/1.0 (https://chytai.org.ua; author pages)", Accept: "application/sparql-results+json" };
const DAY = 86400000;
// Bumped when the lookup learns something new, so it runs again without waiting out the week.
const VERSION = "5"; // 3: Ukrainian citizenship (ua), writers with no works on Wikidata (2026-10-23); 4: by title only a like name (2026-11-05); 5: pen names (2026-11-10)

const norm = (s) => String(s || "").toLowerCase().replace(/^(the|a)\s+/, "").replace(/[’'ʼ`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const CYR = /[а-яіїєґ]/i;
// «Hunter S. Thompson and Ralph Steadman», «Остап Українець, Мар'ям Найєм» -> each name
const splitAuthors = (a) => String(a || "").split(/\s*[,;]\s*|\s+(?:and|та|&)\s+/).map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => s.length > 2 && !/^(та )?ще \d+$/.test(s));
// «Жадан Сергій» is also looked up as «Сергій Жадан»
const forms = (name) => {
  const w = name.split(" ");
  return w.length === 2 ? [name, `${w[1]} ${w[0]}`] : [name];
};

// Citizens of Ukraine or the Ukrainian SSR (P27) are «ua»: their name is Ukrainian on every book.
const UA = `OPTIONAL { ?a wdt:P27 ?ua_ FILTER(?ua_ IN (wd:Q212, wd:Q133356)) }`;
// Does our spelling sound like the person's name? Some name of ours and of theirs start alike: the same first
// letter (or both a vowel) and the same first two consonants, Cyrillic read as Latin («Б. Е. Періс» ~ «B. A. Paris»,
// «Мітч Елбом» ~ «Mitch Albom»). Loose on purpose: it only guards the lookup by a book's title, where «Anathema»
// by Keri Lake was taken for Kuprin's «Анафема» (Max, 2026-11-05).
const LAT = { а: "a", б: "b", в: "v", г: "h", ґ: "g", д: "d", е: "e", є: "e", ж: "z", з: "z", и: "i", і: "i", ї: "i", й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "c", ш: "s", щ: "s", ь: "", ю: "iu", я: "ia", ы: "i", э: "e", ё: "e", ъ: "" };
const sounds = (s) =>
  String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'’ʼ`]/g, "")
    .replace(/дж/g, "j").replace(/тч/g, "ч").replace(/./g, (c) => LAT[c] ?? c)
    .replace(/sch|sh/g, "s").replace(/tch|ch/g, "c").replace(/zh/g, "z").replace(/kh/g, "h").replace(/ph/g, "f").replace(/th/g, "t").replace(/ts|tz/g, "c")
    .replace(/c(?=[eiy])/g, "s").replace(/ck|q|x|c/g, "k").replace(/w/g, "v").replace(/y/g, "i").replace(/g/g, "h").replace(/(.)\1+/g, "$1")
    .split(/[^a-z]+/).filter((t) => t.length > 1);
const VOWEL = /^[aeiou]/;
const skeleton = (t) => t.replace(/[aeiou]/g, "").slice(0, 2);
function sameName(name, p) {
  const theirs = [...sounds(p.uk), ...sounds(p.en)];
  return sounds(name).some((a) => theirs.some((b) => (a[0] === b[0] || (VOWEL.test(a) && VOWEL.test(b))) && skeleton(a) === skeleton(b)));
}
const person = (r) => ({ qid: r.a.value.split("/").pop(), uk: r.uk?.value || "", en: r.en?.value || "", ...(r.ua ? { ua: true } : {}) });

async function sparql(query, fetchImpl) {
  // POST: thirty names make a URL too long for a GET.
  const ask = () => fetchImpl(ENDPOINT, { method: "POST", headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ query, format: "json" }), signal: AbortSignal.timeout(60000) });
  let r = await ask();
  // Too many requests: Wikidata asks to slow down, so wait and ask again (a missed batch left
  // «Frank Herbert» Latin on «Дюна» for a week, 2026-10-23).
  for (let i = 0; r.status === 429 && i < 3; i++) {
    await new Promise((ok) => setTimeout(ok, (Number(r.headers?.get?.("retry-after")) || 10 * (i + 1)) * 1000));
    r = await ask();
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).results.bindings;
}

// Every author name of every work we have -> its Wikidata person: { name: { qid, uk, en } }, weekly.
// A person must have written something on Wikidata, and of namesakes the one with most works wins.
async function refresh(store, { fetchImpl = fetch, log = () => {} } = {}) {
  const at = Number(store.db.get("authors:checked") || 0);
  if ((Date.now() - at < 7 * DAY && store.db.get("authors:v") === VERSION) || refresh.running) return false;
  refresh.running = true;
  try {
    const works = allWorks(store);
    const names = [...new Set(works.flatMap((b) => splitAuthors(b.author)))];
    const { found, errors, lastError, batches } = await lookup(store, names, works, fetchImpl);
    const line = `${new Date().toISOString()}: ${Object.keys(found).length} of ${names.length} names found on Wikidata${errors ? `, ${errors} batches failed (${lastError})` : ""}`;
    log(`authors: ${line}`);
    store.db.set("authors:log", line);
    if (errors > batches / 2) return false; // try again at the next round (every 6 hours) instead of in a week
    store.db.set("authors:checked", String(Date.now()));
    store.db.set("authors:v", VERSION);
    store.db.set("authors:wd", JSON.stringify(found));
    store.db.set("authors:tried", "{}");
    store.linkTranslations(); // rebuilds the author index too
    return true;
  } finally {
    refresh.running = false;
  }
}

// The names of new books, at once (Max 2026-11-04: a reader's 3 Alastair Reynolds books gave a page with no
// photo, bio or works, as the weekly refresh hadn't seen the name yet). The new books' queue asks for the
// names Wikidata wasn't asked about; a name it doesn't know waits for the weekly refresh (meta
// `authors:tried`). Returns how many names were found.
async function lookupNew(store, ids, { fetchImpl = fetch, log = () => {} } = {}) {
  if (refresh.running) return 0;
  const wd = JSON.parse(store.db.get("authors:wd") || "{}");
  const tried = JSON.parse(store.db.get("authors:tried") || "{}");
  const works = [...new Set(ids)].map((id) => ({ id, author: authorOf(store, id) })).filter((w) => w.author);
  const names = [...new Set(works.flatMap((w) => splitAuthors(w.author)))].filter((n) => !wd[n] && !tried[n]);
  if (!names.length) return 0;
  const { found, errors, lastError } = await lookup(store, names, works, fetchImpl);
  if (errors) log(`authors: new names: ${errors} batches failed (${lastError})`);
  // Read again: the weekly refresh may have written while Wikidata answered.
  const now = { ...JSON.parse(store.db.get("authors:wd") || "{}"), ...found };
  const t = JSON.parse(store.db.get("authors:tried") || "{}");
  if (!errors) for (const n of names) if (!found[n]) t[n] = Date.now();
  store.db.set("authors:tried", JSON.stringify(t));
  const n = Object.keys(found).length;
  if (n) {
    store.db.set("authors:wd", JSON.stringify(now));
    store.linkTranslations(); // rebuilds the author index too
    log(`authors: new names: ${n} of ${names.length} found (${Object.keys(found).join(", ")})`);
  }
  return n;
}

// Names -> { found: { name: person }, errors, lastError, batches }: by name, then writers by name, then by the
// original title of their book.
async function lookup(store, names, works, fetchImpl) {
  const found = {};
  let errors = 0;
  let lastError = "";
  for (let i = 0; i < names.length; i += 30) {
    const batch = names.slice(i, i + 30);
    const values = batch.flatMap(forms).map((f) => `${JSON.stringify(f)}@uk ${JSON.stringify(f)}@en`).join(" ");
    try {
      const rows = await sparql(`SELECT ?name ?a (SAMPLE(?uk_) AS ?uk) (SAMPLE(?en_) AS ?en) (SAMPLE(?ua_) AS ?ua) (COUNT(DISTINCT ?w) AS ?works) WHERE { VALUES ?name { ${values} } { ?a rdfs:label ?name } UNION { ?a skos:altLabel ?name } ?a wdt:P31 wd:Q5. ?w wdt:P50 ?a. OPTIONAL { ?a rdfs:label ?uk_ FILTER(lang(?uk_) = "uk") } OPTIONAL { ?a rdfs:label ?en_ FILTER(lang(?en_) = "en") } ${UA} } GROUP BY ?name ?a`, fetchImpl);
      for (const name of batch) {
        const best = rows.filter((r) => forms(name).includes(r.name.value)).sort((a, b) => b.works.value - a.works.value)[0];
        if (best) found[name] = person(best);
      }
    } catch (e) {
      errors++;
      lastError = e.cause?.code || e.message;
    }
  }
  // A pen name that is its own item (James S. A. Corey, two writers; Max 2026-11-10) wins over a person who has
  // it only as an alias (Daniel Abraham): a collective pseudonym labelled with the name, with works. One
  // person's pen name stays that person («Robert Galbraith» is on J. K. Rowling's page).
  for (let i = 0; i < names.length; i += 30) {
    const batch = names.slice(i, i + 30);
    const values = batch.map((f) => `${JSON.stringify(f)}@uk ${JSON.stringify(f)}@en`).join(" ");
    try {
      const rows = await sparql(`SELECT ?name ?a (SAMPLE(?uk_) AS ?uk) (SAMPLE(?en_) AS ?en) WHERE { VALUES ?name { ${values} } VALUES ?kind { wd:Q16017119 } ?a rdfs:label ?name; wdt:P31 ?kind. FILTER EXISTS { ?w wdt:P50 ?a } OPTIONAL { ?a rdfs:label ?uk_ FILTER(lang(?uk_) = "uk") } OPTIONAL { ?a rdfs:label ?en_ FILTER(lang(?en_) = "en") } } GROUP BY ?name ?a`, fetchImpl);
      for (const name of batch) {
        const pens = rows.filter((r) => r.name.value === name);
        if (new Set(pens.map((r) => r.a.value)).size === 1) found[name] = person(pens[0]);
      }
    } catch (e) {
      errors++;
      lastError = e.cause?.code || e.message;
    }
  }
  // A writer whose books Wikidata doesn't link to them («Max Kidruk», Max 2026-10-23): a person of that
  // name who is a writer, novelist, poet or author, when only one person fits.
  const rest = names.filter((n) => !found[n] && !CYR.test(n));
  for (let i = 0; i < rest.length; i += 30) {
    const batch = rest.slice(i, i + 30);
    const values = batch.flatMap(forms).map((f) => `${JSON.stringify(f)}@uk ${JSON.stringify(f)}@en`).join(" ");
    try {
      const rows = await sparql(`SELECT ?name ?a (SAMPLE(?uk_) AS ?uk) (SAMPLE(?en_) AS ?en) (SAMPLE(?ua_) AS ?ua) WHERE { VALUES ?name { ${values} } { ?a rdfs:label ?name } UNION { ?a skos:altLabel ?name } ?a wdt:P31 wd:Q5; wdt:P106 ?job. FILTER(?job IN (wd:Q36180, wd:Q6625963, wd:Q49757, wd:Q482980, wd:Q4853732, wd:Q28389)) OPTIONAL { ?a rdfs:label ?uk_ FILTER(lang(?uk_) = "uk") } OPTIONAL { ?a rdfs:label ?en_ FILTER(lang(?en_) = "en") } ${UA} } GROUP BY ?name ?a`, fetchImpl);
      for (const name of batch) {
        // Namesakes («John Smith»): no guess, the name stays an author of its own.
        const people = rows.filter((r) => forms(name).includes(r.name.value));
        if (new Set(people.map((r) => r.a.value)).size === 1) found[name] = person(people[0]);
      }
    } catch (e) {
      errors++;
      lastError = e.cause?.code || e.message;
    }
  }
  // A spelling Wikidata doesn't know («Майкл Льюїс») is found by its book's original title instead:
  // «The Fifth Risk» on Wikidata names its author (Max, 2026-10-20: the page showed one book).
  const byTitle = new Map(); // original title -> names
  const asked = new Set(names);
  for (const w of works) {
    const orig = altOf(store, w.id);
    if (!orig || CYR.test(orig)) continue;
    const ns = splitAuthors(w.author);
    if (ns.length !== 1 || found[ns[0]] || !asked.has(ns[0])) continue;
    byTitle.set(orig, [...new Set([...(byTitle.get(orig) || []), ns[0]])]);
  }
  const titles = [...byTitle.keys()];
  for (let i = 0; i < titles.length; i += 30) {
    const batch = titles.slice(i, i + 30);
    const values = batch.map((t) => `${JSON.stringify(t)}@en`).join(" ");
    try {
      const rows = await sparql(`SELECT ?t ?a (SAMPLE(?uk_) AS ?uk) (SAMPLE(?en_) AS ?en) (SAMPLE(?ua_) AS ?ua) WHERE { VALUES ?t { ${values} } ?w rdfs:label ?t; wdt:P50 ?a. ?a wdt:P31 wd:Q5. OPTIONAL { ?a rdfs:label ?uk_ FILTER(lang(?uk_) = "uk") } OPTIONAL { ?a rdfs:label ?en_ FILTER(lang(?en_) = "en") } ${UA} } GROUP BY ?t ?a`, fetchImpl);
      for (const t of batch) {
        const people = rows.filter((r) => r.t.value === t);
        if (people.length !== 1) continue; // two books of that title by different people: can't tell
        const p = person(people[0]);
        // A book of the same title by someone else («Anathema»: Keri Lake's, and Kuprin's «Анафема»): only a
        // person whose name sounds like ours.
        for (const name of byTitle.get(t)) if (!found[name] && sameName(name, p)) found[name] = p;
      }
    } catch (e) {
      errors++;
      lastError = e.cause?.code || e.message;
    }
  }
  const batches = 2 * Math.ceil(names.length / 30) + Math.ceil(rest.length / 30) + Math.ceil(titles.length / 30);
  return { found, errors, lastError, batches };
}

// Works of every kind we know, as { id, author } only (the libraries and each shelf's works; editions
// fold into their work). Kept light: this runs after every catalog refresh on a 256 MB machine.
function allWorks(store) {
  const out = new Map();
  // A library book folded into another work on /admin/dupes is that work, not a second one.
  for (const b of store.seedBooks) if (store.canonical(b.id) === b.id) out.set(b.id, { id: b.id, author: b.author });
  for (const b of Object.values(store.lib.books)) if (store.canonical(b.id) === b.id) out.set(b.id, { id: b.id, author: b.author });
  for (const [id, { shelf, item }] of store.shelfItems) if (!out.has(id) && store.canonical(id) === id && !store.hidden.has(id) && !shelf.draft) out.set(id, { id, author: item.author });
  return [...out.values()];
}
const altOf = (store, id) => store.lib.books[id]?.altTitle ?? store.seedBooks.find((b) => b.id === id)?.altTitle ?? store.shelfItems.get(id)?.item.altTitle ?? "";
const authorOf = (store, id) => store.lib.books[id]?.author ?? store.seedBooks.find((b) => b.id === id)?.author ?? store.shelfItems.get(id)?.item.author ?? "";

// Pairs of spellings of one person: the seed's, then the owner's (each owner join keeps its index for undo).
function seedJson() {
  try {
    return JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "seed", "matches.json"), "utf8"));
  } catch {
    return {};
  }
}
function joins(store) {
  return [...(seedJson().authors || []), ...ownerJoins(store)];
}
function ownerJoins(store) {
  try {
    const j = JSON.parse(store.db.get("authors:join") || "[]");
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

// The author index: { list, bySlug, byName(name) -> author, ofWork(id) -> [author] }.
function build(store) {
  const { slugify } = require("./store");
  const wd = JSON.parse(store.db.get("authors:wd") || "{}");
  const groups = new Map(); // key -> { key, qid, names: Map(name -> count), ids: Set }
  const keyOfName = new Map();
  const works = allWorks(store);
  // A spelling Wikidata wasn't asked about that differs from a known one only in dots and spaces
  // («James S.A. Corey» and «James S. A. Corey», Max 2026-11-10: two pages of one author) is that person.
  const qOfNorm = new Map();
  for (const [n, p] of Object.entries(wd)) if (p?.qid && !qOfNorm.has(norm(n))) qOfNorm.set(norm(n), `q:${p.qid}`);
  const keyOf = (name) => (wd[name] ? `q:${wd[name].qid}` : qOfNorm.get(norm(name)) || `n:${norm(forms(name).sort()[0])}`);
  const { isRussian } = require("./store");
  for (const b of works) {
    if (isRussian(store.book(b.id) || b)) continue; // not on author pages (Max, 2026-10-20)
    for (const name of splitAuthors(b.author)) {
      const key = keyOf(name);
      const g = groups.get(key) || groups.set(key, { key, qid: wd[name]?.qid || "", wd: wd[name] || null, names: new Map(), ids: new Set() }).get(key);
      g.names.set(name, (g.names.get(name) || 0) + 1);
      g.ids.add(b.id);
      keyOfName.set(name, key);
    }
  }
  // A translator's spelling Wikidata doesn't know («Мадлен Міллер») joins the person whose book this
  // one translates, when the book has a single author.
  for (const g of [...groups.values()].filter((g) => !g.qid)) {
    const qids = new Set();
    for (const id of g.ids) for (const t of store.translations?.get(id) || []) for (const n of splitAuthors(authorOf(store, t))) if (wd[n]) qids.add(`q:${wd[n].qid}`);
    if (qids.size !== 1 || ![...g.ids].every((id) => splitAuthors(authorOf(store, id)).length === 1)) continue;
    const into = groups.get([...qids][0]);
    if (!into) continue; // that person is known only from a book left out above (a Russian edition)
    for (const [n, c] of g.names) into.names.set(n, (into.names.get(n) || 0) + c), keyOfName.set(n, into.key);
    for (const id of g.ids) into.ids.add(id);
    groups.delete(g.key);
  }
  // Spellings the owner said are one person («Чарльз Буковскі» and «Charles Bukowski», Max 2026-10-23):
  // matches.json «authors» and the owner's joins from an author page (meta `authors:join`), [name, name].
  for (const [a, b] of joins(store)) {
    const ka = keyOfName.get(a);
    const kb = keyOfName.get(b);
    if (!ka || !kb || ka === kb || !groups.has(ka) || !groups.has(kb)) continue;
    const [into, from] = groups.get(ka).qid || !groups.get(kb).qid ? [groups.get(ka), groups.get(kb)] : [groups.get(kb), groups.get(ka)];
    for (const [n, c] of from.names) into.names.set(n, (into.names.get(n) || 0) + c), keyOfName.set(n, into.key);
    for (const id of from.ids) into.ids.add(id);
    groups.delete(from.key);
  }
  const shown = seedJson().authorNames || {};
  const bySlug = new Map();
  const list = [];
  for (const g of [...groups.values()].sort((a, b) => b.ids.size - a.ids.size || a.key.localeCompare(b.key))) {
    // Shown as our most used spelling, Cyrillic first; Wikidata's English name as the second line.
    const spellings = [...g.names].sort((a, b) => CYR.test(b[0]) - CYR.test(a[0]) || b[1] - a[1]);
    // With no Cyrillic spelling in our books, Wikidata's Ukrainian name (Max 2026-10-23: «Max Kidruk»
    // is Макс Кідрук); the old address keeps working as another spelling's.
    let name = CYR.test(spellings[0][0]) || !CYR.test(g.wd?.uk || "") ? spellings[0][0] : g.wd.uk;
    // A name fixed by hand (matches.json «authorNames», spelling -> shown name; Max 2026-10-23: «Артур Конан Дойль»).
    const fixed = [...g.names.keys()].map((n) => shown[n]).find(Boolean);
    if (fixed) (name = fixed), keyOfName.set(fixed, g.key); // a book edited to that byline links here
    const other = [g.wd?.en, ...spellings.map(([n]) => n)].find((n) => n && norm(n) !== norm(name) && !CYR.test(n)) || "";
    let slug = slugify(name);
    while (bySlug.has(slug)) slug += "-2";
    // The Ukrainian name for a Ukrainian edition's byline: our own Cyrillic spelling, else Wikidata's.
    const uk = CYR.test(name) ? name : CYR.test(g.wd?.uk || "") ? g.wd.uk : "";
    const a = { key: g.key, qid: g.qid, name, other, uk, ua: !!g.wd?.ua, slug, href: `/author/${slug}`, ids: [...g.ids], names: [...g.names.keys()] };
    bySlug.set(slug, a);
    list.push(a);
  }
  // The address of every other spelling keeps working («/author/john-steinbeck» once a Ukrainian
  // edition makes «Джон Стейнбек» the shown name): it serves the same page.
  for (const a of list) for (const g of [groups.get(a.key)]) for (const [n] of g.names) if (!bySlug.has(slugify(n))) bySlug.set(slugify(n), a);
  for (const a of list) if (a.uk && !keyOfName.has(a.uk)) keyOfName.set(a.uk, a.key);
  const byKey = new Map(list.map((a) => [a.key, a]));
  const byName = (name) => byKey.get(keyOfName.get(name)) || null;
  // «Erich Maria Remarque» -> «Еріх Марія Ремарк» for a book with a Ukrainian title, and a Ukrainian
  // author's name on any book («Max Kidruk» -> «Макс Кідрук»; Max, 2026-10-23), name by name; "" when no
  // name changes. Cached: book() asks for every card.
  const ukCache = new Map();
  const ukName = (author, ukTitle = true) => {
    const k = `${ukTitle ? 1 : 0}${author}`;
    if (!ukCache.has(k)) {
      const names = splitAuthors(author);
      const uk = names.map((n) => {
        const a = !CYR.test(n) && byName(n);
        return a?.uk && (ukTitle || a.ua) ? a.uk : n;
      });
      ukCache.set(k, uk.some((n, i) => n !== names[i]) ? uk.join(", ") : "");
    }
    return ukCache.get(k);
  };
  return { list, bySlug, byName, ukName };
}

// The person's works from Wikidata, newest knowledge kept 30 days: [{ qid, uk, en, orig, year }].
// Editions and translations are left out, and so are works no Wikipedia writes about unless they have a
// Ukrainian name.
// seed/worktitles.json adds Ukrainian titles of real translations Wikidata lacks (Max, 2026-10-27:
// Rex Stout's «Чорна гора», «Різдвяна вечірка» were published, Wikidata knows only «Дзвінок у двері»).
const WORK_UK = require("./seed/worktitles.json");
// Wikisource's chapters are works to Wikidata: Swift had 39 «Gulliver's Travels/Part I/Chapter I» (2026-12-23).
const isChapter = (w) => [w.en, w.orig].some((t) => /\/(?:part|chapter|book|act)\b/i.test(t || ""));
const withUk = (works) => works.filter((w) => !isChapter(w)).map((w) => (!w.uk && WORK_UK[w.qid] ? { ...w, uk: WORK_UK[w.qid] } : w));
async function wikidataWorks(store, qid, opts) {
  return withUk(await worksOf(store, qid, opts));
}
async function worksOf(store, qid, { fetchImpl = fetch, log = () => {} } = {}) {
  const key = `authorworks:${qid}`;
  const cached = JSON.parse(store.db.get(key) || "null");
  const fresh = cached && Date.now() - cached.at < 30 * DAY;
  if (fresh && (cached.v === 2 || cached.works.some((w) => w.sl))) return cached.works;
  // Kept from 2026-10-27 to v2 the works had no sitelinks (the query asked for ?sl_ and never returned it): the page
  // shows them as they are and they are asked again in the background, so no author page waits on Wikidata for this.
  if (fresh) {
    // One such question at a time across all authors, so crawlers walking author pages don't fan out to Wikidata.
    if (!reasking.size) reasking.add(qid), fetchWorks(store, qid, key, cached, { fetchImpl, log }).finally(() => reasking.delete(qid));
    return cached.works;
  }
  return fetchWorks(store, qid, key, cached, { fetchImpl, log });
}
const reasking = new Set();
async function fetchWorks(store, qid, key, cached, { fetchImpl, log }) {
  try {
    const rows = await sparql(`SELECT ?w (SAMPLE(?uk_) AS ?uk) (SAMPLE(?en_) AS ?en) (SAMPLE(?orig_) AS ?orig) (MIN(YEAR(?date_)) AS ?year) (MAX(?sl_) AS ?sl) WHERE { ?w wdt:P50 wd:${qid}; wikibase:sitelinks ?sl_. FILTER NOT EXISTS { ?w wdt:P31 wd:Q3331189 } OPTIONAL { ?w rdfs:label ?uk_ FILTER(lang(?uk_) = "uk") } OPTIONAL { ?w rdfs:label ?en_ FILTER(lang(?en_) = "en") } OPTIONAL { ?w wdt:P1476 ?orig_ } OPTIONAL { ?w wdt:P577 ?date_ } } GROUP BY ?w`, fetchImpl);
    const works = rows
      .map((r) => ({ qid: r.w.value.split("/").pop(), uk: r.uk?.value || "", en: r.en?.value || "", orig: r.orig?.value || "", year: Number(r.year?.value) || 0, sl: Number(r.sl?.value) || 0 }))
      .filter((w) => (w.uk || w.en || w.orig) && (w.sl >= 2 || w.uk))
      .sort((a, b) => (a.year || 9999) - (b.year || 9999) || b.sl - a.sl);
    store.db.set(key, JSON.stringify({ at: Date.now(), v: 2, works }));
    return works;
  } catch (e) {
    log(`authors: works of ${qid}: ${e.cause?.code || e.message}`);
    return cached?.works || [];
  }
}

// «Про автора» and the awards on a book page (Max, 2026-10-23): the person's short Ukrainian description,
// years, photo and Wikipedia article, and the awards (P166, with the year) their works won. Kept 30 days in
// meta `authorabout:<qid>`; a book page never waits for it: aboutNow() gives what is kept and asks Wikidata
// in the background when nothing is, so the next view has it.
const asking = new Set();
const failed = new Map(); // qid -> when Wikidata last failed; asked again an hour later
async function about(store, qid, { fetchImpl = fetch, log = () => {} } = {}) {
  const key = `authorabout:${qid}`;
  const cached = JSON.parse(store.db.get(key) || "null");
  if (cached && Date.now() - cached.at < 30 * DAY) return cached;
  try {
    const [p] = await sparql(`SELECT ?desc ?descEn ?born ?died ?img ?ukwiki ?enwiki WHERE { BIND(wd:${qid} AS ?a) OPTIONAL { ?a schema:description ?desc FILTER(lang(?desc) = "uk") } OPTIONAL { ?a schema:description ?descEn FILTER(lang(?descEn) = "en") } OPTIONAL { ?a wdt:P569 ?born } OPTIONAL { ?a wdt:P570 ?died } OPTIONAL { ?a wdt:P18 ?img } OPTIONAL { ?ukwiki schema:about ?a; schema:isPartOf <https://uk.wikipedia.org/> } OPTIONAL { ?enwiki schema:about ?a; schema:isPartOf <https://en.wikipedia.org/> } } LIMIT 1`, fetchImpl);
    const rows = await sparql(`SELECT ?w ?uk ?en ?orig ?award ?awuk ?awen (MIN(YEAR(?t)) AS ?year) WHERE { ?w wdt:P50 wd:${qid}; p:P166 ?st. ?st ps:P166 ?award. OPTIONAL { ?st pq:P585 ?t } OPTIONAL { ?w rdfs:label ?uk FILTER(lang(?uk) = "uk") } OPTIONAL { ?w rdfs:label ?en FILTER(lang(?en) = "en") } OPTIONAL { ?w wdt:P1476 ?orig } OPTIONAL { ?award rdfs:label ?awuk FILTER(lang(?awuk) = "uk") } OPTIONAL { ?award rdfs:label ?awen FILTER(lang(?awen) = "en") } } GROUP BY ?w ?uk ?en ?orig ?award ?awuk ?awen`, fetchImpl);
    const year = (v) => Number(String(v?.value || "").slice(0, 4)) || 0;
    const works = new Map();
    for (const r of rows) {
      const q = r.w.value.split("/").pop();
      const w = works.get(q) || works.set(q, { qid: q, uk: r.uk?.value || "", en: r.en?.value || "", orig: r.orig?.value || "", awards: [] }).get(q);
      const name = r.awuk?.value || r.awen?.value || "";
      if (name && !w.awards.some((a) => a.name === name)) w.awards.push({ name, year: Number(r.year?.value) || 0 });
    }
    const out = {
      at: Date.now(),
      person: p ? { desc: p.desc?.value || "", descEn: p.descEn?.value || "", born: year(p.born), died: year(p.died), image: p.img?.value || "", wiki: p.ukwiki?.value || p.enwiki?.value || "", bio: p.ukwiki ? await bioOf(p.ukwiki.value, fetchImpl) : "" } : null,
      works: [...works.values()],
    };
    store.db.set(key, JSON.stringify(out));
    return out;
  } catch (e) {
    log(`authors: about ${qid}: ${e.cause?.code || e.message}`);
    failed.set(qid, Date.now());
    return cached;
  }
}
// The first sentences of the person's Ukrainian Wikipedia article, for the author page (Max, 2026-10-28:
// «прокачаємо сторінки авторів»). No Ukrainian article, no bio: an English one is no help to our readers.
async function bioOf(url, fetchImpl) {
  try {
    const title = decodeURIComponent(url.split("/wiki/")[1] || "");
    const r = await fetchImpl(`https://uk.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, { headers: { "User-Agent": HEADERS["User-Agent"] }, signal: AbortSignal.timeout(20000) });
    return r.ok ? shortBio((await r.json()).extract) : "";
  } catch {
    return "";
  }
}
// Two sentences at most, the second only when both fit in 280 characters, without the stress marks
// («Сті́вен»). A sentence ends at «. » before a capital.
function shortBio(text) {
  const parts = String(text || "").replace(/\u0301/g, "").replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+(?=[«"A-ZА-ЯІЇЄҐ])/u);
  // «Дж. Р. Р. Толкін», «ст. Кінг»: a piece ending in an initial or «р.» is cut at an abbreviation.
  const sentences = [];
  for (const s of parts) sentences.length && /(^|\s)(\p{Lu}\p{Ll}?|ст|р|рр|нар|пом|зв)\.$/u.test(sentences[sentences.length - 1]) ? (sentences[sentences.length - 1] += ` ${s}`) : sentences.push(s);
  let out = "";
  for (const s of sentences.slice(0, 2)) {
    if (out && out.length + s.length > 280) break;
    out = out ? `${out} ${s}` : s;
  }
  return out.length > 400 ? `${out.slice(0, 380).replace(/\s+\S*$/, "")}…` : out;
}
function aboutNow(store, qid, opts) {
  const cached = JSON.parse(store.db.get(`authorabout:${qid}`) || "null");
  if ((!cached || Date.now() - cached.at > 30 * DAY) && !asking.has(qid) && !(Date.now() - (failed.get(qid) || 0) < 3600000)) {
    asking.add(qid);
    about(store, qid, opts).finally(() => asking.delete(qid));
  }
  return cached;
}

// Each work with our books of it: the same title in any language, a part of a collection's title
// («Едем. Соларіс. Повернення з зірок»), or a spelling one letter off («Соларіс» / «Соляріс»).
// One letter changed, added or dropped.
function near(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a.length < 6) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1);
}

function matchWorks(store, author, works) {
  const books = author.ids.map((id) => store.book(id)).filter(Boolean);
  const titles = (b) => {
    const all = [b.title, b.altTitle, store.ukTitles?.[b.id]?.uk, ...(b.editions || []).flatMap((e) => [e.title, e.altTitle])].filter(Boolean);
    return new Set(all.flatMap((t) => [t, t.replace(/\s*\(.*?\)\s*/g, " "), ...t.split(/\.\s+|\s*\(|\)\s*|\s+\/\s+/)]).map(norm).filter((t) => t.length >= 3));
  };
  const index = books.map((b) => ({ b, t: titles(b) }));
  // «Gulag: A History» is our «Gulag», «Red Famine» our «Red Famine: Stalin's War on Ukraine»: the name before the colon
  // on one side only, and only when no other work or book of the author starts so («Star Wars: …», «Dune: …»).
  const main = (x) => (/:\s/.test(x || "") ? norm(x.split(/:\s/)[0]) : "");
  const mains = (list) => [...new Set(list.map(main).filter((x) => x.length >= 4))];
  const tally = (lists) => lists.flat().reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
  const namesOf = (w) => [...new Set([w.uk, w.en, w.orig].map(norm).filter(Boolean))];
  const whole = tally(works.map(namesOf));
  const workMains = (w) => mains([w.uk, w.en, w.orig]);
  const bookMains = (b) => mains([b.title, b.altTitle]);
  const ofWorks = tally(works.map(workMains));
  const ofBooks = tally(books.map(bookMains));
  return works.map((w) => {
    const names = namesOf(w);
    const short = workMains(w).filter((n) => ofWorks.get(n) === 1 && !whole.has(n));
    const hits = index
      .filter(
        ({ b, t }) =>
          names.some((n) => t.has(n) || (n.length >= 6 && [...t].some((x) => near(x, n)))) ||
          short.some((n) => norm(b.title) === n || norm(b.altTitle) === n) ||
          bookMains(b).some((n) => ofBooks.get(n) === 1 && names.includes(n)),
      )
      .map(({ b }) => b);
    return { ...w, books: hits };
  });
}

// Every work with a Ukrainian name that an author page has shown (meta `authorworks:<qid>`), for search (Max,
// 2026-10-30: «Щоденник Анни Франк» found nothing, though we have «The Diary of a Young Girl»). Built once an hour;
// our books of a work are matched only for the few a query names (matchWorks for every author took half a second).
// [{ qid, uk, year, sl, author, words: Set, by: Set }]
const fold = (s) => s.replace(/є/g, "е").replace(/ґ/g, "г").normalize("NFKD").replace(/\p{M}/gu, "");
let known = { at: 0, of: null, works: [] };
function knownWorks(store) {
  if (known.of === store.authors && Date.now() - known.at < 3600e3) return known.works;
  const byQid = new Map((store.authors?.list || []).filter((a) => a.qid).map((a) => [a.qid, a]));
  const works = [];
  for (const { key, value } of store.db.prepare("SELECT key, value FROM meta WHERE key LIKE 'authorworks:%'").all()) {
    const author = byQid.get(key.slice(12));
    if (!author) continue;
    let list = [];
    try {
      list = withUk(JSON.parse(value).works || []).filter((w) => CYR.test(w.uk || ""));
    } catch {}
    const by = list.length ? new Set(fold(norm(author.name)).split(" ")) : null;
    for (const w of list) works.push({ qid: w.qid, uk: w.uk, orig: w.orig || "", year: w.year, sl: w.sl || 0, author, words: new Set(fold(norm(w.uk)).split(" ")), by });
  }
  known = { at: Date.now(), of: store.authors, works, byQid: new Map(works.map((w) => [w.qid, w])) };
  return works;
}
// A work's title in its own language (Wikidata P1476), by its Wikidata id: «Blood Meridian» for Q1060426.
const workOrig = (store, qid) => (knownWorks(store), known.byQid?.get(qid)?.orig || "");
// The known works a query names: every word of it starts a word of the Ukrainian title or of the author's name, and
// at least one is in the title. The best known first, each with our books of it: [{ qid, uk, year, author, href, books: [ids] }].
function findKnown(store, q, limit = 5) {
  const terms = fold(norm(q)).split(" ").filter(Boolean);
  if (!terms.length || terms.join("").length < 4) return [];
  const starts = (set, t) => [...set].some((w) => w.startsWith(t));
  return knownWorks(store)
    .filter((w) => terms.some((t) => starts(w.words, t)) && terms.every((t) => starts(w.words, t) || starts(w.by, t)))
    .sort((a, b) => b.sl - a.sl)
    .slice(0, limit)
    .map((w) => ({ qid: w.qid, uk: w.uk, year: w.year, author: w.author.name, href: w.author.href, books: matchWorks(store, w.author, [w])[0].books.map((b) => b.id) }));
}

module.exports = { VERSION, sameName, shortBio, sparql, refresh, lookupNew, build, wikidataWorks, about, aboutNow, matchWorks, splitAuthors, allWorks, ownerJoins, knownWorks, findKnown, workOrig };

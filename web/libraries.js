// Public libraries whose catalogs a program may read: where a book can be borrowed.
// Both run Koha, which answers a search as RSS (opac-search.pl?…&format=rss) and lists a record's
// copies, with the branch and whether each is on loan, through its public REST API
// (/api/v1/public/biblios/<id>/items). Neither has a robots.txt that forbids this.
// Survey of the others: /mnt/project-files/chytai-web/catalogs/libraries.md (most forbid robots).
// Kyiv: the union catalog of the Лесі Українки public library (ALEPH 500, base LUL01), with the books of
// all 90 public libraries for adults since 1992. Its robots.txt forbids robots; the library allowed
// Chytai to link to it on 2026-10-20 and to query it «в тестовому режимі», gently, on 2026-10-21. Its X-Server answers a search
// as XML (/X?op=find, op=present) and lists a record's copies (op=item-data): a branch («Branch39»,
// collection 039) has no loans in the system, so only that it holds a copy is known; the central library
// («Loan Dep.») shows whether a copy is out, till when, and how many readers wait. Branch names come from the copies page.
// A book is looked up when its page asks (/api/libraries/:id), by ISBN, or by title and author when
// it has none, and the answer is kept for a day.

const LIBRARIES = [
  { id: "cherkasy", name: "Черкаські міські бібліотеки", city: "Черкаси", base: "https://opac.lib.cherkasy.ua" },
  { id: "uzhhorod", name: "Ужгородська публічна бібліотека", city: "Ужгород", base: "https://lib.itc.gov.ua" },
  { id: "kyiv", kind: "aleph", name: "Бібліотека ім. Лесі Українки", city: "Київ", base: "http://alpha.lukl.kyiv.ua", home: "http://alpha.lukl.kyiv.ua/F", v: 3, perHour: 120 },
  // Kyiv's children's libraries (Max 2026-12-01, «Центральна бібліотека ім. Шевченка для дітей»): their union catalog,
  // МАРК-WEB at the Shevchenko library, no robots.txt. Slow (a search ~20 s, a book's copies ~5 s) and off when the
  // library has no power, so gently: 40 an hour, one at a time, answers kept 3 days.
  { id: "kyiv-kids", kind: "marcweb", name: "Дитячі бібліотеки Києва", city: "Київ (дитячі)", base: "http://books.shevkyivlib.org.ua:8081/MarcWeb", db: "18467", home: "http://books.shevkyivlib.org.ua:8081/", v: 3, perHour: 40, ttl: 3 * 86400000, wait: 90000,
    branches: [
      "Центральна бібліотека ім. Т. Г. Шевченка для дітей", "Центральна районна бібліотека ім. Героїв Небесної Сотні для дітей",
      "Районна бібліотека ім. П. Усенка для дітей", "Районна бібліотека для дітей № 123", "Бібліотека для дітей ім. Грицька Бойка",
      "Бібліотека для дітей № 16", "Бібліотека для дітей ім. Г. Тютюнника", "Бібліотека для дітей ім. П. Буйка", "Бібліотека для дітей № 2",
      "Бібліотека \"Книжкова світлиця\" для дітей", "Бібліотека \"Промінець\" для дітей", "Бібліотека \"Преображенська\" для дітей",
      "Бібліотека для дітей ім. О. Донченка", "Бібліотека для дітей ім. І. Світличного", "Бібліотека \"Джерело\" для дітей",
      "Бібліотека для дітей ім. Олени Пчілки", "Бібліотека на Пріорці для дітей", "Бібліотека для дітей ім. Н. Забіли",
      "Бібліотека для дітей ім. М. Коцюбинського", "Бібліотека для дітей ім. М. Трублаїні", "Бібліотека ім. А. Костецького для дітей",
      "Бібліотека для дітей ім. Г. Чубач", "Бібліотека для дітей ім. С. Васильченка", "Бібліотека для дітей № 9",
      "Бібліотека для дітей ім. Ю. Збанацького", "Бібліотека для дітей № 115", "Бібліотека для дітей № 117", "Бібліотека для дітей № 118",
      "Бібліотека для дітей № 119", "Бібліотека для дітей № 122", "Бібліотека для дітей № 142",
    ] },
];

const HEADERS = { "User-Agent": "Mozilla/5.0 (Chytai library lookup; chytai.org.ua)" };
const DAY = 86400000;

const ent = (s) => String(s || "").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const tag = (xml, name) => ent(((xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)) || [])[1] || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim();
const norm = (s) => String(s || "").toLowerCase().replace(/[’'ʼ`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// «Бібліотека Лесі Українки абонемент (Хрещатик,200)» -> «Бібліотека Лесі Українки (Хрещатик,200)»:
// a branch's departments are one place for a reader.
const branchName = (s) => s.replace(/\s+(абонемент|читальний зал|інтернет-центр|комплектування|(сектор|відділ|методичний відділ)\b[^(]*?)\s*(?=\()/i, " ").replace(/\s+/g, " ").trim();

async function get(url, fetchImpl, as = "text", opts = {}) {
  const r = await fetchImpl(url, { ...opts, headers: { ...HEADERS, ...opts.headers }, signal: AbortSignal.timeout(opts.wait || 15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (as === "cp1251") return new TextDecoder("windows-1251").decode(await r.arrayBuffer());
  return as === "json" ? r.json() : r.text();
}

// RSS search -> [{ biblio, title, desc }]
async function search(lib, params, fetchImpl) {
  const xml = await get(`${lib.base}/cgi-bin/koha/opac-search.pl?${new URLSearchParams({ ...params, format: "rss", count: "10" })}`, fetchImpl);
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => ({
    biblio: (tag(m[1], "link").match(/biblionumber=(\d+)/) || [])[1],
    title: tag(m[1], "title").replace(/\s*[/:]\s*$/, ""),
    desc: tag(m[1], "description").replace(/<[^>]+>/g, " ").replace(/\s+/g, " "),
  })).filter((x) => x.biblio);
}

const branches = new Map(); // library id -> { at, names: Map(branch id -> name) }
async function branchNames(lib, fetchImpl) {
  const c = branches.get(lib.id);
  if (c && Date.now() - c.at < 7 * DAY) return c.names;
  const list = await get(`${lib.base}/api/v1/public/libraries?_per_page=500`, fetchImpl, "json");
  const names = new Map(list.map((l) => [l.library_id, branchName(l.name)]));
  branches.set(lib.id, { at: Date.now(), names });
  return names;
}

const isbnsOf = (book) => [...new Set([book.isbn, ...(book.editions || []).map((e) => e.isbn)].map((s) => String(s || "").replace(/[^\dX]/gi, "")).filter((s) => s.length >= 10))].slice(0, 4);
const surnameOf = (book) => norm(String(book.author || "").split(/,|\sта\s|\sі\s/)[0]).split(" ").pop();

// One library's holdings of a book: the matching records, each with its copies by branch.
async function lookupOne(lib, book, fetchImpl) {
  if (lib.kind === "aleph") return lookupAleph(lib, book, fetchImpl);
  if (lib.kind === "marcweb") return lookupMarc(lib, book, fetchImpl);
  const isbns = isbnsOf(book);
  let found = [];
  for (const isbn of isbns) found.push(...(await search(lib, { idx: "nb", q: isbn }, fetchImpl)));
  if (!found.length && book.title) {
    // No ISBN (or none of them there): the same title, and the author's surname in the record.
    const titles = [book.title, book.altTitle].filter(Boolean).map(norm);
    const surname = surnameOf(book);
    const hits = await search(lib, { idx: "ti", q: book.title.replace(/[«»"]/g, "") }, fetchImpl);
    found = hits.filter((h) => titles.includes(norm(h.title)) && (!surname || norm(h.desc).includes(surname)));
  }
  const seen = new Set();
  found = found.filter((h) => !seen.has(h.biblio) && seen.add(h.biblio)).slice(0, 3);
  if (!found.length) return null;
  const names = await branchNames(lib, fetchImpl);
  const records = [];
  for (const h of found) {
    const items = await get(`${lib.base}/api/v1/public/biblios/${h.biblio}/items`, fetchImpl, "json");
    const by = new Map();
    for (const it of items) {
      if (it.withdrawn || it.lost_status) continue;
      const branch = names.get(it.holding_library_id || it.home_library_id) || it.home_library_id;
      const b = by.get(branch) || { branch, total: 0, onShelf: 0 };
      b.total++;
      if (!it.checked_out_date && !it.not_for_loan_status && !it.effective_not_for_loan_status) b.onShelf++;
      by.set(branch, b);
    }
    if (by.size) records.push({ title: h.title, url: `${lib.base}/cgi-bin/koha/opac-detail.pl?biblionumber=${h.biblio}`, branches: [...by.values()] });
  }
  return records.length ? { id: lib.id, name: lib.name, city: lib.city, records } : null;
}

// ---- ALEPH (Kyiv) ----

// The catalog types some Cyrillic letters as their Latin twins («Kaтepини Бiлokyp», «Б-ka», «Слабошnuцького»):
// in a name that has Cyrillic, every Latin letter that has a twin becomes it.
const LATIN = { a: "а", c: "с", e: "е", i: "і", k: "к", n: "п", o: "о", p: "р", u: "и", x: "х", y: "у", A: "А", B: "В", C: "С", E: "Е", H: "Н", I: "І", K: "К", M: "М", O: "О", P: "Р", T: "Т", X: "Х" };
const cyr = (s) => (/[а-яіїєґ]/i.test(s) ? s.replace(/[acekinopuxyABCEHIKMOPTX]/g, (c) => LATIN[c]) : s);
// «ім. М.Бажана» -> «Бібліотека ім. М. Бажана», «Б-ка Всесвіт» -> «Бібліотека Всесвіт»; a name the catalog
// keeps only in English («Dostoyevsky Library») is not one a Kyiv reader would look for, so it is left out.
const alephBranch = (s) => {
  const n = cyr(ent(s)).replace(/\.(?=\S)/g, ". ").replace(/^Б-ка\s+/, "Бібліотека ").replace(/\s+/g, " ").trim();
  if (!/[а-яіїєґ]/i.test(n)) return null;
  return /^(ім\.|№)/.test(n) ? `Бібліотека ${n}` : n;
};
const alephNames = new Map(); // collection code («039») -> branch name, gathered from the copies pages

async function alephFind(lib, request, fetchImpl) {
  const f = await get(`${lib.base}/X?op=find&base=LUL01&request=${encodeURIComponent(request)}`, fetchImpl);
  const set = (f.match(/<set_number>(\d+)/) || [])[1];
  const n = +((f.match(/<no_records>(\d+)/) || [])[1] || 0);
  if (!set || !n) return [];
  const p = await get(`${lib.base}/X?op=present&set_number=${set}&set_entry=1-${Math.min(n, 10)}`, fetchImpl);
  return [...p.matchAll(/<record>([\s\S]*?)<\/record>/g)]
    .map((m) => {
      const field = (id, label) => ent((m[1].match(new RegExp(`<varfield id="${id}"[^>]*>[\\s\\S]*?<subfield label="${label}">([^<]*)`)) || [])[1] || "").trim();
      return { doc: tag(m[1], "doc_number"), title: field("245", "a").replace(/\s*[/:;]\s*$/, ""), author: field("100", "a"), article: /varfield id="773"/.test(m[1]) };
    })
    .filter((r) => r.doc && !r.article);
}

// The copies page's «В черзі» per copy: barcode -> readers waiting («    3 ( 3/ 1)» = 3). Each row has the count, then
// the barcode in a comment.
function alephQueue(html) {
  const out = new Map();
  for (const m of String(html).matchAll(/<!--No Requests-->\s*<td[^>]*>\s*(\d*)[^<]*<\/td>\s*<!--Barcode-->\s*<!--\s*<td[^>]*>([^<]*)<\/td>/g)) if (+m[1]) out.set(m[2].trim(), +m[1]);
  return out;
}

async function lookupAleph(lib, book, fetchImpl) {
  let found = [];
  for (const isbn of isbnsOf(book)) found.push(...(await alephFind(lib, `020=${isbn}`, fetchImpl)));
  if (!found.length && book.title) {
    const titles = [book.title, book.altTitle].filter(Boolean).map(norm);
    const surname = surnameOf(book);
    const words = norm(book.title).split(" ").filter((w) => w.length > 1).slice(0, 6).join(" ");
    if (!words) return null;
    const hits = await alephFind(lib, `wti=(${words})${surname ? ` and wau=${surname}` : ""}`, fetchImpl);
    found = hits.filter((h) => titles.includes(norm(h.title)) && (!surname || norm(h.author).includes(surname)));
  }
  const seen = new Set();
  found = found.filter((h) => !seen.has(h.doc) && seen.add(h.doc)).slice(0, 3);
  const records = [];
  for (const h of found) {
    const xml = await get(`${lib.base}/X?op=item-data&base=LUL01&doc_number=${h.doc}`, fetchImpl);
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => ({ sub: tag(m[1], "sub-library"), code: tag(m[1], "collection"), due: tag(m[1], "loan-due-date"), barcode: tag(m[1], "barcode"), asked: tag(m[1], "requested") === "Y" || tag(m[1], "on-hold") === "Y" }));
    // The central library's lending desk. Its stacks («Stock usage Dep.», Книгосховище ВВФ) keep a reserve copy that
    // isn't lent (Max 2026-11-30, «Ми тебе не чекали»: «на полиці» there, the desk's copy lent and 3 waiting): left out.
    const central = (it) => it.sub === "Loan Dep.";
    // The copies page: branch names, and how many readers wait for each copy («В черзі»: the X-server says only
    // whether anyone does, `requested`). Asked only when a name is new or a central copy has a queue.
    let page = "";
    if (items.some((it) => (it.code && !alephNames.has(it.code)) || (central(it) && it.asked))) {
      page = await get(`${lib.base}/F/?func=item-global&doc_library=LUL01&doc_number=${h.doc}`, fetchImpl);
      for (const m of page.matchAll(/<option value=(\d{3})>([^<]+)</g)) alephNames.set(m[1], alephBranch(m[2]));
      for (const it of items) if (it.code && !alephNames.has(it.code)) alephNames.set(it.code, null); // not asked again
    }
    const queue = alephQueue(page);
    const by = new Map();
    for (const it of items) {
      if (it.sub === "Stock usage Dep.") continue;
      const branch = central(it) ? "центральна (Кониського, 83/85)" : alephNames.get(it.code);
      if (!branch) continue; // «Moved collection» and the like
      const b = by.get(branch) || { branch, total: 0, onShelf: 0, unknown: 0 };
      b.total++;
      if (central(it)) {
        // A copy is free when it is not lent and not kept for a reader who asked for it.
        const wait = queue.get(it.barcode) || (it.asked ? 1 : 0);
        if (wait) b.queue = (b.queue || 0) + wait;
        if (it.due) b.due = !b.due || it.due < b.due ? it.due : b.due; // the first copy back, YYYYMMDD
        else if (!it.asked) b.onShelf++;
      } else if (!it.due) b.unknown++; // a branch's loans are not in the catalog
      by.set(branch, b);
    }
    // Readers in the queue get the free copies first: what is left is on the shelf for someone who walks in.
    for (const b of by.values()) if (b.queue) b.onShelf = Math.max(0, b.onShelf - b.queue);
    if (by.size) records.push({ title: h.title, url: `${lib.home}/?func=direct&doc_number=${h.doc}&local_base=LUL01`, branches: [...by.values()] });
  }
  return records.length ? { id: lib.id, name: lib.name, city: lib.city, records } : null;
}

// ---- МАРК-WEB (Kyiv's children's libraries) ----

// The catalog takes its form in windows-1251; Node encodes only UTF-8, so the Cyrillic letters are mapped by hand.
const CP1251 = { 0x456: 0xb3, 0x406: 0xb2, 0x457: 0xbf, 0x407: 0xaf, 0x454: 0xba, 0x404: 0xaa, 0x491: 0xb4, 0x490: 0xa5 };
const cp1251 = (s) =>
  [...String(s)]
    .map((ch) => {
      const c = ch.codePointAt(0);
      if (c < 128) return encodeURIComponent(ch);
      const b = c >= 0x410 && c <= 0x44f ? c - 0x410 + 0xc0 : CP1251[c];
      return b ? `%${b.toString(16).toUpperCase()}` : "";
    })
    .join("");
const cyrillic = (s) => /[а-яіїєґ]/i.test(String(s || ""));
// «ЦБ ім. Т. Г. Шевченка для дітей м. Києва» -> «Центральна бібліотека ім. Т. Г. Шевченка для дітей»,
// «Бібліотека для дітей ім. Г.Тютюнника» -> «… ім. Г. Тютюнника».
const marcBranch = (s) =>
  ent(s)
    .replace(/&nbsp;/g, " ")
    .replace(/^ЦРБ\s/, "Центральна районна бібліотека ")
    .replace(/^ЦБ\s/, "Центральна бібліотека ")
    .replace(/\s+м\.\s*Києва\s*$/, "")
    .replace(/\.(?=[А-ЯІЇЄҐ])/g, ". ")
    .replace(/\s+/g, " ")
    .trim();
// The search's answer: [{ doc, title, desc }] (title = the record's own, before «[Текст]»).
function marcHits(html) {
  return [...String(html).matchAll(/name="C\d+"\s+value="(\d+)"><\/td>\s*<td>([\s\S]*?)<\/td>/g)].map((m) => {
    const desc = ent(m[2].replace(/<A [\s\S]*$/i, "").replace(/<[^>]+>/g, " ")).replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    const after = m[2].replace(/^[\s\S]*?<\/B>\s*(<BR>)?/i, "");
    const title = ent(after.split(/\[|\s\/\s|<BR>/i)[0].replace(/<[^>]+>/g, "")).replace(/\s*[:;.]\s*$/, "").trim();
    return { doc: m[1], title, desc };
  });
}
// A record's copies page: [{ branch, total, onShelf }] («Всього прим.», «В наявності»).
function marcCopies(html) {
  const cell = (s) => ent(s.replace(/&nbsp;/g, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
  return [...String(html).matchAll(/<tr>\s*<td>([\s\S]*?)<\/td>\s*<td>[\s\S]*?<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>/g)]
    .map((m) => ({ branch: marcBranch(cell(m[1])), total: +cell(m[2]) || 0, onShelf: +cell(m[3]) || 0 }))
    .filter((b) => b.branch && b.total);
}
// The search form's words: a title's start (up to 5 words, never past a quote or an apostrophe, which the catalog
// puts into its own query as they are) and the author's surname, capitalised as the catalog keeps it.
const safeStart = (s, n) => {
  const out = [];
  for (const w of String(s || "").replace(/[«»"“”„]/g, "").split(/\s+/)) {
    if (!w || /['’ʼ`%_\\]/.test(w) || out.length >= n) break;
    out.push(w.replace(/[.,:;!?]+$/, ""));
    if (/[.,:;!?]$/.test(w)) break;
  }
  return out.join(" ");
};

async function lookupMarc(lib, book, fetchImpl) {
  // The catalog is Ukrainian: a book page for an original asks by its Ukrainian translation's title and author.
  const uk = [book, ...(book.translations || []), ...(book.editions || [])].find((b) => cyrillic(b.title)) || {};
  const title = safeStart(uk.title, 5);
  // The catalog writes ґ as г («Ролінг»; ours: «Ролінґ»).
  const sur = ([uk.author, book.author].filter(cyrillic).map((a) => surnameOf({ author: a })).find(Boolean) || "").replace(/ґ/g, "г");
  if (!title) return null;
  const Sur = sur ? sur.charAt(0).toUpperCase() + sur.slice(1) : "";
  const form = { T0: lib.db, Mode: "L", D1: "IDX245a2", T1: title, D5: "AND", D2: "IDX100a", T2: Sur, D6: "AND", D3: "IDX650a", T3: "", D7: "AND", D4: "IDX600a", T4: "", S0: "DOC", D8: "0", D9: "0", T5: "50" };
  const body = Object.entries(form).map(([k, v]) => `${k}=${cp1251(v)}`).join("&");
  const html = await get(`${lib.base}/Exe/OPACServlet.exe`, fetchImpl, "cp1251", { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" }, wait: lib.wait });
  const isbns = new Set([...isbnsOf(book), ...(book.translations || []).flatMap((t) => isbnsOf(t))]);
  const g = (t) => norm(t.replace(/[.:(].*$/, "")).replace(/ґ/g, "г");
  const titles = new Set([book.title, book.altTitle, uk.title, ...(book.translations || []).map((t) => t.title)].filter(Boolean).map(g));
  const hits = marcHits(html).filter((h) => {
    const own = (h.desc.match(/ISBN\s*([\dXx-]{10,17})/g) || []).map((x) => x.replace(/[^\dX]/gi, ""));
    if (own.some((i) => isbns.has(i))) return true;
    return titles.has(g(h.title)) && (!sur || g(h.desc).includes(sur));
  });
  // The catalog lists the oldest first; the newest six printings are the ones on the shelves (a library often keeps
  // only an older one, so three missed some).
  const records = [];
  for (const h of hits.slice(-6).reverse()) {
    const url = `${lib.base}/Sigla.asp?DocId=${h.doc}&DbVal=${lib.db}`;
    const branches = marcCopies(await get(url, fetchImpl, "cp1251", { wait: lib.wait }));
    if (branches.length) records.push({ title: h.title, url, branches });
  }
  return records.length ? { id: lib.id, name: lib.name, city: lib.city, records } : null;
}

// A library that asked us to go easy on its server (Kyiv, 2026-10-21: «сподіваємось, що кількість запитів
// не перенавантажить наш сервер») gets at most perHour lookups an hour, one at a time. The count is in the database,
// so the web process (book pages) and the background fill for «Хочу прочитати» in the reader share it; the fill takes
// only up to `cap` of it, so book pages keep the rest.
function allowed(db, lib, cap = lib.perHour) {
  if (!lib.perHour) return true;
  const hour = Math.floor(Date.now() / 3600000);
  db.prepare("INSERT OR IGNORE INTO library_budget (lib, hour, used) VALUES (?, ?, 0)").run(lib.id, hour);
  const r = db.prepare("UPDATE library_budget SET used = CASE WHEN hour = ? THEN used + 1 ELSE 1 END, hour = ? WHERE lib = ? AND (hour <> ? OR used < ?)").run(hour, hour, lib.id, hour, cap);
  return r.changes > 0;
}
const queues = new Map(); // library id -> the lookup running now
function gate(lib, fn) {
  if (!lib.perHour) return fn();
  const run = (queues.get(lib.id) || Promise.resolve()).then(fn, fn);
  queues.set(lib.id, run.catch(() => {}));
  return run;
}

function tables(db) {
  if (tables.done) return;
  db.exec("CREATE TABLE IF NOT EXISTS library_cache (key TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS library_budget (lib TEXT PRIMARY KEY, hour INTEGER NOT NULL, used INTEGER NOT NULL)");
  tables.done = true;
}
const keyOf = (lib, id) => `${lib.id}${lib.v ? `@${lib.v}` : ""}:${id}`; // v: bumped when a library's answers change shape
// Answers older than 60 days go (once a day): a book nobody opened since is asked again when someone does.
let swept = 0;
function sweep(db) {
  if (Date.now() - swept < DAY) return;
  swept = Date.now();
  db.prepare("DELETE FROM library_cache WHERE at < ?").run(Date.now() - 60 * DAY);
}

// One library's answer for a book: from the cache when fresh, else asked (within the budget), else a stale one.
const asking = new Map(); // cache key -> the lookup under way: a second page for the same book waits for it
async function one(db, lib, book, { fetchImpl = fetch, log = () => {}, cap, counted = false } = {}) {
  const key = keyOf(lib, book.id);
  const row = db.prepare("SELECT data, at FROM library_cache WHERE key = ?").get(key);
  const kept = row && row.data !== "null" ? JSON.parse(row.data) : null;
  if (row && Date.now() - row.at < (lib.ttl || DAY)) return kept;
  if (asking.has(key)) return asking.get(key).then((r) => r, () => kept);
  if (!counted && !allowed(db, lib, cap)) return kept; // over budget: a stale answer or none
  try {
    const p = gate(lib, () => lookupOne(lib, book, fetchImpl));
    asking.set(key, p);
    p.catch(() => {}).finally(() => asking.delete(key));
    const r = await p;
    db.prepare("INSERT OR REPLACE INTO library_cache (key, data, at) VALUES (?, ?, ?)").run(key, JSON.stringify(r), Date.now());
    return r;
  } catch (e) {
    log(`libraries: ${lib.id}: ${e.cause?.code || e.message}`);
    return kept; // a stale answer beats none
  }
}

// Every library's holdings of a book, from the cache when it is less than a day old. A slow library (`wait`, the
// children's catalog) doesn't hold the page up: after 8 s its kept answer (or none) goes, and the lookup still
// finishes into the cache for the next visit.
const late = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback()), ms).unref?.())]);
async function holdings(db, book, { fetchImpl = fetch, log = () => {}, includeDraft = false, patience = 8000 } = {}) {
  tables(db);
  sweep(db);
  const kept = (lib) => () => {
    const row = db.prepare("SELECT data FROM library_cache WHERE key = ?").get(keyOf(lib, book.id));
    return row && row.data !== "null" ? JSON.parse(row.data) : null;
  };
  const ask = (lib) => (lib.wait ? late(one(db, lib, book, { fetchImpl, log }), patience, kept(lib)) : one(db, lib, book, { fetchImpl, log }));
  const out = (await Promise.all(LIBRARIES.filter((l) => includeDraft || !l.draft).map(ask))).filter(Boolean);
  return out.sort((a, b) => LIBRARIES.findIndex((l) => l.id === a.id) - LIBRARIES.findIndex((l) => l.id === b.id));
}

// ---- «Мої бібліотеки» in the reader's «Хочу прочитати» (Max 2026-11-25) ----

// A branch as a reader picks it: Черкаси's departments («Бібліотека №9 абонемент старшого шкільного віку 5-9 класи
// (Сумгаїтська,24/1)») are one place, «Бібліотека №9 (Сумгаїтська,24/1)»; the stored pick and the data both go through it.
const place = (s) =>
  String(s || "")
    .replace(/\s+(молодш\S*|старш\S*|абонемент|читальний зал|сектор|відділ)[^(]*?(?=\s*\()/i, "")
    .replace(/^центральна \(/, "Бібліотека ім. Лесі Українки (") // Kyiv's central library, as lookupAleph names it
    .replace(/\s+/g, " ")
    .trim();

// The branches readers can pick: every one that held a book someone asked about, with how many books (a day's copy).
let branchCache = null;
function branchList(db) {
  tables(db);
  if (branchCache && Date.now() - branchCache.at < 3600000) return branchCache.list;
  const list = LIBRARIES.filter((l) => !l.draft).map((lib) => {
    const n = new Map();
    const prefix = keyOf(lib, "");
    for (const r of db.prepare("SELECT data FROM library_cache WHERE key >= ? AND key < ? AND data != 'null'").iterate(prefix, `${prefix}\uffff`)) {
      const names = new Set();
      for (const rec of JSON.parse(r.data).records || []) for (const b of rec.branches || []) if (/[а-яіїєґ]/i.test(b.branch)) names.add(place(b.branch));
      for (const name of names) n.set(name, (n.get(name) || 0) + 1);
    }
    // A name seen once or twice is mostly a stray copy record («Moved collection», a typo). A library whose branches
    // are known (`branches`) offers them all from the start.
    for (const name of lib.branches || []) n.set(name, Math.max(n.get(name) || 0, 3));
    const branches = [...n].filter(([, c]) => c >= 3).map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, "uk"));
    return { id: lib.id, city: lib.city, name: lib.name, branches };
  });
  branchCache = { at: Date.now(), list };
  return list;
}

// Which of the picked branches hold a book, from the cache only: [{ lib, city, branch, state, url, queue?, due? }],
// state = "on" (on the shelf now), "held" (Kyiv's branches record no loans: a copy is there), "queue" (readers wait
// for it: `queue` of them) or "out" (every copy lent; `due` = the first back, YYYYMMDD, Kyiv's central library).
function picked(db, book, picks) {
  tables(db);
  const out = [];
  for (const lib of LIBRARIES.filter((l) => picks.some((p) => p.lib === l.id))) {
    const row = db.prepare("SELECT data FROM library_cache WHERE key = ?").get(keyOf(lib, book.id));
    const data = row && row.data !== "null" ? JSON.parse(row.data) : null;
    for (const p of picks.filter((p) => p.lib === lib.id)) {
      let best = null;
      for (const rec of data?.records || []) for (const b of rec.branches || []) {
        if (place(b.branch) !== p.branch) continue;
        const state = b.onShelf ? "on" : b.unknown ? "held" : b.queue ? "queue" : "out";
        const rank = RANK[state];
        if (!best || rank < best.rank) best = { rank, state, url: rec.url, queue: b.queue, due: b.due };
      }
      if (best) out.push({ lib: lib.id, city: lib.city, branch: p.branch, state: best.state, url: best.url, ...(best.state === "queue" ? { queue: best.queue } : {}), ...(best.due && best.state !== "on" && best.state !== "held" ? { due: best.due } : {}) });
    }
  }
  return out;
}
const RANK = { on: 0, held: 1, out: 2, queue: 3 }; // lent with nobody waiting comes back to you first
// Every picked branch whose library has answered about the book: `picked`'s rows, and { lib, branch, state: "none" }
// for one with no copy (Max 2026-11-30: «Це те, що я хочу знати»). A library not asked yet, or that failed, says nothing.
function pickedAll(db, book, picks) {
  const found = picked(db, book, picks);
  const q = db.prepare("SELECT 1 FROM library_cache WHERE key = ?");
  const out = [];
  for (const p of picks) {
    const f = found.find((x) => x.lib === p.lib && x.branch === p.branch);
    const lib = LIBRARIES.find((l) => l.id === p.lib);
    if (f) out.push(f);
    else if (lib && q.get(keyOf(lib, book.id))) out.push({ lib: p.lib, city: lib.city, branch: p.branch, state: "none" });
  }
  return out;
}
// How many of the books the cache has no answer for yet, for the picked libraries.
function unchecked(db, books, picks) {
  tables(db);
  const libs = LIBRARIES.filter((l) => picks.some((p) => p.lib === l.id));
  const q = db.prepare("SELECT 1 FROM library_cache WHERE key = ?");
  return books.filter((b) => libs.some((lib) => !q.get(keyOf(lib, b.id)))).length;
}

// Asks the picked libraries about the books whose answer is missing or old, one at a time in the background, the ones
// never asked first. At most half of a library's hourly budget (Kyiv: 60 of 120), the rest stays for book pages.
const filling = new Map(); // book id + library -> true while queued
let running = false;
const queue = [];
function fill(db, books, picks, { fetchImpl = fetch, log = () => {} } = {}) {
  tables(db);
  const libs = LIBRARIES.filter((l) => picks.some((p) => p.lib === l.id));
  const q = db.prepare("SELECT at FROM library_cache WHERE key = ?");
  const todo = [];
  for (const b of books) for (const lib of libs) {
    const k = keyOf(lib, b.id);
    if (filling.has(k)) continue;
    const row = q.get(k);
    if (row && Date.now() - row.at < (lib.ttl || DAY)) continue;
    todo.push({ b, lib, k, at: row?.at || 0 });
  }
  todo.sort((x, y) => x.at - y.at);
  for (const t of todo) filling.set(t.k, true), queue.push(t);
  if (running || !queue.length) return;
  running = true;
  (async () => {
    while (queue.length) {
      const t = queue.shift();
      const cap = t.lib.perHour ? Math.floor(t.lib.perHour / 2) : undefined;
      if (t.lib.perHour && !allowed(db, t.lib, cap)) {
        // Over this hour's share: the rest waits for the next time the page asks.
        for (const x of [t, ...queue]) filling.delete(x.k);
        queue.length = 0;
        break;
      }
      await one(db, t.lib, t.b, { fetchImpl, log, counted: true }).catch(() => {}); // allowed() above counted it
      filling.delete(t.k);
    }
    running = false;
  })();
}

// Every book a library holds on its shelf now, from the cache only (/libraries/kyiv, Max 2026-12-03: «показати людям,
// що модні або нові книжки можна знайти в бібліотеках»). `picks` = [{ lib, key, test(branch) }]; answers older than
// `maxAge` are left out. -> [{ id, at, libs: [{ key, on, total, url }] }]
// `any`: every book the branch holds, lent or not (the daily refresh asks about them again).
function shelfNow(db, picks, maxAge = 7 * DAY, { any = false } = {}) {
  tables(db);
  const by = new Map();
  for (const p of picks) {
    const lib = LIBRARIES.find((l) => l.id === p.lib);
    if (!lib) continue;
    const prefix = keyOf(lib, "");
    for (const r of db.prepare("SELECT key, data, at FROM library_cache WHERE key >= ? AND key < ? AND data != 'null' AND at > ?").iterate(prefix, `${prefix}\uffff`, Date.now() - maxAge)) {
      let on = 0, total = 0, url = "";
      for (const rec of JSON.parse(r.data).records || [])
        for (const b of rec.branches || [])
          if (p.test(b.branch)) {
            on += b.onShelf || 0;
            total += b.total || 0;
            if (b.onShelf && !url) url = rec.url;
          }
      if (!on && !(any && total)) continue;
      const id = r.key.slice(prefix.length);
      const x = by.get(id) || { id, at: r.at, libs: [] };
      x.libs.push({ key: p.key, on, total, url });
      x.at = Math.min(x.at, r.at);
      by.set(id, x);
    }
  }
  return [...by.values()];
}

module.exports = { LIBRARIES, holdings, branchName, alephBranch, branchList, picked, pickedAll, unchecked, fill, place, shelfNow };

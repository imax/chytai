// The public catalogs behind the Discovery shelves: how each source is fetched from its public API,
// how its products become shelf items, and the daily refresh that keeps the shelves (in the database,
// see db.js) current.
//
// Lobster and Видавництво run WooCommerce, whose Store API is public JSON:
//   https://<site>/wp-json/wc/store/v1/products?per_page=100&page=N
// A site without an API can be read the way search engines read it (sitemapProducts below): the product
// URLs from its sitemap, then each book's page, a new URL right away and the rest once a week. Only for
// sites that allow it: Віхола (tried 2026-10-19) answers robots with a JavaScript challenge and HTTP 429,
// so it is not a source; we do not get around bot checks.
// Старий Лев's site reads its catalog from its own public JSON API (28 products a page, Laravel paging):
//   https://api-k8s.starylev.com.ua/api/v1.1/products?page=N
// The raw products are normalised to a small shape (kept in web/catalogs/*.json for the seed), then
// turned into shelf items by toItem(). Max (2026-10-19):
// use feeds where a source has them, scrape where it does not; the shelves must refresh daily.

const uah = (n) => (n ? `${Math.round(n)} ₴` : "");
// WooCommerce leaves HTML entities in names («Ми &#8211; Легіон»), MEGOGO Books hex ones («П&#x27;ятий ризик»).
// Pages built on the Лабораторія/Наш Формат engine encode them twice («&amp;laquo;»).
const NAMED = { nbsp: " ", ndash: "–", mdash: "—", laquo: "«", raquo: "»", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", quot: '"', apos: "'", amp: "&",
  // and the rest shops leave in descriptions (Max 2026-11-04: «&bull; в описі» on «Дюна» from КСД)
  bull: "•", middot: "·", shy: "", thinsp: " ", ensp: " ", emsp: " ", bdquo: "„", sbquo: "‚", minus: "−", times: "×", deg: "°", prime: "′", Prime: "″", acute: "´", not: "¬", ordm: "º", ordf: "ª", reg: "®", copy: "©", trade: "™", euro: "€", pound: "£", sect: "§", para: "¶", frac12: "½", frac14: "¼", frac34: "¾", lt: "<", gt: ">",
  aacute: "á", agrave: "à", acirc: "â", auml: "ä", atilde: "ã", aring: "å", aelig: "æ", ccedil: "ç", eacute: "é", egrave: "è", ecirc: "ê", euml: "ë", iacute: "í", igrave: "ì", icirc: "î", iuml: "ï", ntilde: "ñ", oacute: "ó", ograve: "ò", ocirc: "ô", ouml: "ö", otilde: "õ", oslash: "ø", oelig: "œ", uacute: "ú", ugrave: "ù", ucirc: "û", uuml: "ü", yacute: "ý", yuml: "ÿ", szlig: "ß", scaron: "š", zcaron: "ž", ccaron: "č",
  Aacute: "Á", Eacute: "É", Oacute: "Ó", Uacute: "Ú", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", Ccedil: "Ç", Scaron: "Š", Zcaron: "Ž", Ccaron: "Č",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", pi: "π", sigma: "σ", sigmaf: "ς", tau: "τ", omega: "ω" };
const ent1 = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&([a-z][a-z0-9]*);/gi, (m, n) => NAMED[n] ?? NAMED[n.toLowerCase()] ?? m);
const ent = (s) => ent1(ent1(String(s || "")));
const text = (h) => ent(String(h || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&#8217;|&rsquo;/g, "’")).replace(/\s+/g, " ").trim();
// A book's description for its page (Max, 2026-10-20: «Про книжку» showed shop copy cut mid-word).
// Shops wrap the publisher's annotation in their own copy: MEGOGO Books writes a promo paragraph,
// «Купуй … на MEGOGO BOOKS», then «Про що книжка?», «Чому варто прочитати», «Для кого». So: when there
// is a «Про що» heading only its section is kept; otherwise the text before the first heading. Lists and
// buy calls go, paragraphs stay, and it ends on a whole sentence within `max` characters.
// Takes the shop's HTML or a description kept by an older refresh (plain text, maybe cut at 600).
// A shop's notice instead of a description (Старий Лев, Max 2026-10-26: «Відкрито передзамовлення на новий наклад
// книги! … ми надішлемо його одразу після надходження книги з друку»): those sentences go too, and when nothing
// is left the book takes another edition's description or Claude's short one (store.book).
const NOTICE = /(відкрито|оформ\p{L}*|одним|зробіть) передзамовлен|передзамовлення (на|відкрито)|деталі передпродажу|дата надходження|надходження (книги|видання|накладу) з друку|графіки друкарень|не гарантуємо|закріпити за собою примірник|наклад\p{L}* [^.]{0,60}заплановано|(ми )?надішлемо (його|її|книгу|замовлення)/iu;
const BUY = /(^|[\s«"(])(купу[йв]\p{L}*|купити|придба[йт]\p{L}*|замовля[йт]\p{L}*|замовте|обирай\p{L}*)(?=[\s,.!:]|$)|megogo|mbooks|у нашому (магазині|інтернет)|на нашому сайті|на сайті readeat|(зробіть|оформіть|оформлюйте) замовлення|доставка по україні|тарифами (служби доставки|пошти)|(ціна|вартість) доставки|замовити\s.{0,80}(онлайн|книгарн\p{L}*|на сайті)/iu;
// A shop's SEO questions standing as headings (Readeat, Max 2026-10-26: «Чому книгу "Аркан вовків" варто прочитати?»,
// «Кому буде цікава книга …?»). Only a question about the book itself: «Чому вона пішла?» stays.
const SEO_Q = /^(чому|кому|для кого|навіщо|що чекає|про що)\s(.{0,60}(книг|книжк)\p{L}*\s*["«„].{0,80}|.{0,60}(варто|слід) (обрати|купити|(про)?читати).{0,120})\?$/iu;
const ABOUT_HEAD = /^про що (ця |цей |це )?(книжк|книг|роман|історі|збірк|видання|комікс|аудіокниг)/i;
const sentences = (p) => p.split(/(?<=[.!?…»"])(?<!(?:^|\s)\p{Lu}\.)\s+(?=[«"„(—–\-\p{Lu}\d])/u);
const whole = (s) => /[.!?…»")]$/.test(s);
function about(h, max = 1000) {
  // Markup sent escaped («&lt;br&gt;», Богдан's «Соляріс», Max 2026-10-25) is markup once decoded.
  const raw = /&lt;\/?[a-z][^&]*&gt;/i.test(String(h || "")) ? String(h).replace(/&amp;(lt|gt);/g, "&$1;").replace(/&lt;/g, "<").replace(/&gt;/g, ">") : String(h || "");
  const lines = ent(
    raw
      .replace(/<h\d[^>]*>([\s\S]*?)<\/h\d>/gi, "\n\u0001$1\n")
      .replace(/<li[^>]*>/gi, "\n\u0002")
      .replace(/<\/(p|div|li|ul|ol|blockquote)>|<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .split(/\n/)
    .map((l) => l.replace(/[ \t \r]+/g, " ").trim())
    .filter((l) => l && l !== "\u0001" && l !== "\u0002");
  // A publisher's playlist for the book (КСД's «Кав'ярня «Пряний гарбузик»», Max 2026-10-26: «wtf»): the
  // «Плейліст:» line and the short lines after it go.
  for (let i = 0; i < lines.length; i++) {
    if (!/^[\u0001\u0002]?\s*(плейліст|плейлист|playlist|саундтрек|soundtrack)[^.!?]{0,30}:?\s*$/i.test(lines[i])) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].length <= 100) j++; // songs are short lines; prose after them stays
    lines.splice(i, j - i), i--;
  }
  const head = lines.findIndex((l) => l[0] === "\u0001" && ABOUT_HEAD.test(l.slice(1).trim()) && lines[lines.indexOf(l) + 1]?.[0] !== "\u0001");
  let body = head >= 0 ? lines.slice(head + 1) : lines;
  const end = body.findIndex((l) => l[0] === "\u0001");
  if (end >= 0 && (end > 0 || head >= 0)) body = body.slice(0, end);
  else body = body.filter((l) => l[0] !== "\u0001");
  // An older refresh's text cut at 600 (shorter once its entities are decoded), or any plain text ending on
  // a stub of one word (Старий Лев's «Маркетер» ended «…характеру. Лю», Max 2026-10-25).
  const cutOff = !/<\/?[a-z]/i.test(raw) && !whole(raw.trim()) && (raw.length >= 520 || /[.!?…»"]\s+\S+$/.test(raw.trim()));
  const paras = body
    .filter((l) => l[0] !== "\u0002")
    .filter((l) => !SEO_Q.test(l))
    .map((l, i, all) => {
      let s = sentences(l).filter((s) => !BUY.test(s) && !NOTICE.test(s) && !ABOUT_HEAD.test(s) && !/^(чому варто|для кого)(?=\s).*\?$/i.test(s) && !SEO_Q.test(s) && !/^рецензія на книг/i.test(s));
      if (cutOff && i === all.length - 1 && s.length > 1 && !whole(s[s.length - 1])) s = s.slice(0, -1);
      return s;
    })
    .filter((s) => s.length);
  const out = [];
  let len = 0;
  for (const p of paras) {
    const keep = [];
    for (const s of p) {
      if (len + s.length + 1 > max) break;
      keep.push(s), (len += s.length + 1);
    }
    if (keep.length) out.push(keep.join(" "));
    if (keep.length < p.length) break;
  }
  if (!out.length && paras.length) {
    const s = paras[0].join(" ");
    return s.length <= max ? s : `${s.slice(0, s.lastIndexOf(" ", max - 1))}…`;
  }
  const res = out.join("\n\n");
  return cutOff && !whole(res) ? `${res}…` : res;
}

const attr = (p, n) => ((p.attributes || []).find((a) => a.name === n) || { terms: [] }).terms.map((t) => t.name).join(", ") || "";

// «Коли завмирає серце, том шостий», «Серпанка. Том 2. Ліс зниклих духів», «Світ Едени, книга перша»:
// the series name and the volume number, so a shelf can fold the volumes into one card.
const ORD = { перший: 1, перша: 1, другий: 2, друга: 2, третій: 3, третя: 3, четвертий: 4, четверта: 4, "п’ятий": 5, "п'ятий": 5, "п’ята": 5, шостий: 6, шоста: 6, сьомий: 7, сьома: 7, восьмий: 8, восьма: 8, "дев’ятий": 9, десятий: 10 };
// Старий Лев names some books «Книжка Хроніки Амбера…».
const slTitle = (name) => ent(name).trim().replace(/^Книжка\s+/u, "");

function volumeOf(title) {
  // «Хроніки Амбера : у 10 кн. Кн. 1 : Дев’ять принців Амбера»: the count of books goes first.
  const t = title.replace(/\s*:?\s*у\s+\d+(?:-?х)?\s+(?:кн|т)\.(?=\s)/iu, "");
  const m = t.match(/^(.+?)\s*[,.:]?\s+(?:(?:том|книга|частина)\s+|кн\.\s*)(\d+|[\p{L}’']+)(?=[.:\s]|$)\s*[.:]?\s*(.*)$/iu); // «Експансія. Кн.6. У попелі Вавилону»
  if (!m) return null;
  const n = /^\d+$/.test(m[2]) ? Number(m[2]) : ORD[m[2].toLowerCase()];
  return n ? { series: m[1].trim(), volume: n, subtitle: m[3].trim() } : null;
}

// The common part of a WooCommerce product.
const woo = (p) => ({
  id: p.id,
  categories: (p.categories || []).map((c) => c.name),
  tags: (p.tags || []).map((t) => t.name),
  // Prices come in minor units: kopecks on most shops, whole hryvnias where the shop says 0 (Гуманітарка).
  price: Number(p.prices?.price || 0) / 10 ** (p.prices?.currency_minor_unit ?? 2),
  regularPrice: Number(p.prices?.regular_price || 0) / 10 ** (p.prices?.currency_minor_unit ?? 2),
  inStock: !!p.is_in_stock,
  purchasable: !!p.is_purchasable,
  url: p.permalink,
  image: (p.images?.[0] || {}).src || "",
  blurb: about(p.short_description),
});

// Старий Лев: statuses come as labels. E-books are separate products with the same
// title, sometimes without the subtitle or the authors; joinEbooks() gives them the paper book's title
// and author so they become its editions.
const SL_STATUS = (labels) => (labels.includes("pre_sale") ? "передзамовлення" : labels.includes("available") ? "є" : labels.includes("expected") ? "очікується" : "немає");
function joinEbooks(items) {
  const paper = items.filter((it) => it.format === "папір");
  for (const e of items.filter((it) => it.format === "e-book")) {
    const t = e.title.toLowerCase();
    const p = paper.find((p) => (p.title.toLowerCase() === t || p.title.toLowerCase().startsWith(`${t}.`)) && (!e.author || p.author === e.author));
    if (p) (e.title = p.title), (e.author ||= p.author), (e.altTitle ||= p.altTitle);
  }
  return items;
}

// Лабораторія's books that its site no longer lists, from the catalog the publisher sent (Max, 2026-10-30:
// «давай ці 5»). Not on sale there, so «немає»; one the site lists again (same ISBN) is left to the site.
function labExtra(items) {
  const have = new Set(items.map((it) => it.isbn).filter(Boolean));
  const list = JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "seed", "laboratoriya-extra.json"), "utf8"));
  return list.filter((b) => !have.has(b.isbn)).map((b) => ({
    id: `laboratoriya-isbn-${b.isbn}`, title: b.title, author: b.author, translator: "", altTitle: "", isbn: b.isbn, format: "папір",
    series: volumeOf(b.title)?.series || "", volume: volumeOf(b.title)?.volume || 0, bundle: false, cover: "", url: "https://laboratory.ua/",
    price: "", status: "немає", isNew: false, manual: true, genres: b.genres || [], blurb: "", pages: "", year: b.year, language: "українська",
  }));
}

// ---- sitemap + product pages ----
const HEADERS = { "User-Agent": "Mozilla/5.0 (Chytai catalog refresh; chytai.org.ua)" };
const meta = (html, prop) => ent((html.match(new RegExp(`<meta[^>]+property=["']${prop.replace(/[.:]/g, "\\$&")}["'][^>]*content=["']([^"']*)`, "i")) || [])[1] || "");
const h1 = (html) => text((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || "");
const dayOfWeek = () => Math.floor(Date.now() / 86400000) % 7;
const bucket = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 7919, 0) % 7;

async function sitemapProducts(src, opts) {
  const { fetchImpl = fetch } = opts;
  const res = await fetchImpl(src.sitemap, { headers: HEADERS, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${src.id}: HTTP ${res.status} on the sitemap`);
  const urls = [...(await res.text()).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&")).filter(src.isProduct || (() => true));
  if (!urls.length) throw new Error(`${src.id}: empty sitemap`);
  return pageProducts(src, urls, opts);
}

// The product URLs of a publisher's catalog pages (`src.listing(n)`, until a page is missing or adds
// nothing). Links found on most pages are the site's own banners, not the catalog, and are left out.
async function listingProducts(src, opts) {
  const { fetchImpl = fetch, log = () => {} } = opts;
  const found = new Map(); // url -> pages it was on
  let pages = 0;
  let idle = 0; // pages in a row that added nothing
  const prices = new Map(); // ISBN -> today's price on the catalog pages (`src.listingPrices`)
  for (let n = 1; n <= (src.maxPages || 200); n++) {
    const res = await fetchImpl(src.listing(n), { headers: HEADERS, signal: AbortSignal.timeout(60000) }).catch((e) => {
      throw new Error(`${src.id}: ${e.cause?.code || e.message}`);
    });
    if (res.status === 404 && n > 1) break;
    if (!res.ok) throw new Error(`${src.id}: HTTP ${res.status} on catalog page ${n}`);
    const html = await res.text();
    const links = new Set([...html.matchAll(src.linkRe || /href="\s*((?:https?:\/\/[^/"]+)?\/?products\/[^"\s]+)\s*"/g)].map((m) => new URL(m[1], src.listing(n)).href)); // relative to the shop, not the publisher
    if (src.listingPrices) for (const [isbn, price] of src.listingPrices(html)) prices.set(isbn, price);
    const before = found.size;
    for (const u of links) found.set(u, (found.get(u) || 0) + 1);
    pages++;
    if (found.size === before && ++idle >= 2) break;
    if (found.size > before) idle = 0;
  }
  const urls = [...found].filter(([, k]) => pages < 4 || k < 3).map(([u]) => u);
  log(`${src.id}: ${pages} catalog pages, ${urls.length} products`);
  if (!urls.length) throw new Error(`${src.id}: empty catalog`);
  const items = await pageProducts(src, urls, opts);
  // A book page is read once a week, the catalog pages every refresh: a sale that starts or ends shows the next day
  // (Max 2026-11-28: Лабораторія's Black Friday 454 ₴ showed as 649 ₴).
  let moved = 0;
  for (const it of items) {
    const p = uah(prices.get(String(it.isbn || "")));
    if (p && p !== it.price) (it.price = p), moved++;
  }
  if (moved) log(`${src.id}: ${moved} prices from the catalog pages`);
  return items;
}

// Лабораторія's shop (laboratory.ua, also Nebo and Жорж there): a catalog page's card has a <select> of the book's
// formats, each option with its ISBN and today's price (`data-sku`, `data-price`, `data-cprice` = the one crossed out).
function labPrices(html) {
  const out = [];
  for (const [tag] of html.matchAll(/<option\b[^>]*\bdata-sku="[^"]*"[^>]*>/g)) {
    const isbn = String((tag.match(/\bdata-sku="([^"]*)"/) || [])[1] || "").replace(/[^\dX]/gi, "");
    const price = Number(String((tag.match(/\bdata-price="([\d\s.,]+)"/) || [])[1] || "").replace(/\s/g, "").replace(",", "."));
    if (/^97[89]\d{10}$/.test(isbn) && price > 0) out.push([isbn, price]);
  }
  return out;
}

// Product pages fetched a few at a time: a new URL right away, the rest once a week (a seventh of the
// catalog a day); `previous` (url -> item from the last refresh) is reused for the rest. A page that is
// not a book of this publisher (parsePage gives null) is remembered in `skip` so it is not fetched daily.
async function pageProducts(src, urls, { fetchImpl = fetch, log = () => {}, previous = new Map(), skip = new Set(), checkpoint = () => {}, fresh = new Set() }) {
  const today = dayOfWeek();
  urls = urls.filter((u) => !skip.has(u) || bucket(u) === today);
  // `src.stale(item)`: a page read wrong before a parser fix is read again at once, not on its weekday.
  const due = urls.filter((u) => !previous.has(u) || (bucket(u) === today && !fresh.has(u)) || (src.stale?.(previous.get(u)) && !fresh.has(u)));
  const out = urls.filter((u) => !due.includes(u)).map((u) => previous.get(u)).filter(Boolean);
  const got = urls.filter((u) => fresh.has(u)).map((u) => previous.get(u)); // read this run or the cut-short one
  let failed = 0;
  let skipped = 0;
  // A shop that answers 429 (Абук did, 2026-10-20) is asked one page at a time with a pause (`src.pace`);
  // after a 429 we wait a minute and go on, and after three in a row the rest wait for the next refresh
  // while the books read so far are kept, so a first fill can grow over a few days instead of failing.
  const [batch, pause] = src.pace ? [1, src.pace] : [4, 0];
  let throttled = 0; // 429s in a row
  let gaveUp = false;
  const one = async (url) => {
    try {
      if (gaveUp) throw Object.assign(new Error("HTTP 429"), { later: true });
      let r = await fetchImpl(src.fetchUrl ? src.fetchUrl(url) : url, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
      while (r.status === 429 && src.pace && ++throttled < 3) {
        log(`${src.id}: HTTP 429, waiting a minute`);
        await new Promise((res) => setTimeout(res, 60000));
        r = await fetchImpl(src.fetchUrl ? src.fetchUrl(url) : url, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
      }
      if (r.status === 429) gaveUp = true;
      else throttled = 0;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const html = src.charset ? new TextDecoder(src.charset).decode(await r.arrayBuffer()) : await r.text(); // Богдан is windows-1251
      // A copy: V8 keeps a whole page alive for any substring cut from it, and a few hundred
      // MEGOGO Books pages filled the 256 MB machine (2026-10-19).
      const item = JSON.parse(JSON.stringify(src.parsePage(html, url)));
      if (item) out.push(item), got.push(item), skip.delete(url);
      else if ((skip.add(url), !skipped++)) log(`${src.id}: not a book page: ${url} ${html.replace(/\s+/g, " ").slice(0, 160)}`);
    } catch (e) {
      if (!failed && !e.later) log(`${src.id}: ${url}: ${e.cause?.code || e.message}`);
      failed++;
      if (previous.has(url)) out.push(previous.get(url));
    }
  };
  for (let i = 0; i < due.length; i += batch) {
    if (pause && !gaveUp) await new Promise((r) => setTimeout(r, pause));
    // A page that never answers (the refresh stood still on BookChef for an hour, 2026-10-20) fails after 90 s.
    await Promise.all(due.slice(i, i + batch).map((u) => Promise.race([one(u), new Promise((res) => setTimeout(res, 90000))])));
    if (i % 100 < batch && i) checkpoint(got), log(`${src.id}: ${i} of ${due.length} pages read`); // a restart half-way resumes from here
  }
  log(`${src.id}: ${urls.length} product pages, ${due.length} due${failed ? `, ${failed} failed` : ""}${gaveUp ? " (the shop kept answering 429; the rest next time)" : ""}${skipped ? `, ${skipped} not its books` : ""}, ${out.length} books`);
  if (!out.length || (!gaveUp && failed > due.length / 3 && failed > 10)) throw new Error(`${src.id}: ${failed} of ${due.length} pages failed`);
  return out;
}

// Лабораторія and Наш Формат run the same shop engine: every book page carries JSON-LD (a Product with
// the price and the publisher as `brand`, and a Book with authors, translators, ISBN, the original title).
// `brands` keeps only that publisher's books (the shops sell others' too).
const ldOf = (html) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => {
    try {
      return [].concat(JSON.parse(m[1].replace(/[\u0000-\u001f]+/g, " "))); // raw line breaks inside descriptions
    } catch {
      return [];
    }
  });
// «Stolen Focus. Why You Can't Pay Attention by Johann Hari» -> the title only; none when it is the title.
// A shop's promo item, not a book: a free excerpt («Процес. Безкоштовний фрагмент», «… (фрагмент)»), a free
// bundle («4 соціальні мальописи – безкоштовно»), a sample test (Max, 2026-10-28: «таке треба видаляти»).
// Left out when the shelves are loaded (store.js), so old rows and new ones alike.
const isPromo = (title) => /безкоштовн\S*\s+фрагмент|\((ознайомч\S*\s+)?(фрагмент|уривок)\)\s*$|[–—-]\s*безкоштовно\s*$|пробний тест/iu.test(String(title || ""));
// A language aid, not a book to read (Max, 2026-11-01, «2000 найкорисніших німецьких слів і висловів»: «Це треба
// видалити»). Left out when the shelves are loaded, like a promo.
// Max chose to drop them all: phrasebooks, «2000 слів» word lists, «100 000 слів» and other bilingual dictionaries,
// school, spelling and other language dictionaries. Books named «словник» that are read («Хозарський словник»,
// «Словник загублених слів», «Словник війни») don't match.
const LANG_AID =
  /розмовник|\d[\d\s]*(тис\.?\s*)?(слів|термінів)|слів і (вислов|вираз)|(-україн\S*|україн\S*-\S+|англ\S*|німец\S*|польськ\S*|франц\S*|італ\S*)\s+(\S+\s+)?словник|словник\S*[- ]довідник|(орфографічн|орфоепічн|правописн|пунктуаційн|паронім|омонім|синонім|фразеологічн|тематичн|астрономічн|професійної)\S*\s+(\S+\s+)?словник|словник (паронім|омонім|синонім|професій)|словникові диктанти|English Vocabulary/iu;
const isLangAid = (title) => LANG_AID.test(String(title || ""));
// A board game made after a book (Max 2026-12-28: «Настільна гра «Нові Темні Віки. Колонія»» joined the novel and gave
// it its box as the cover and its text as «Про книжку»). Left out when the shelves are loaded, like a promo.
const isBoardGame = (title) => /^\s*настільна гра(?![\p{L}])/iu.test(String(title || ""));
// A shop's set of several books («Комплект книг «Хроніки Дюни» / Дюна — 8 книг»), not a book to read (Max, 2026-11-04:
// «ми ж не магазин… це стосується конкретної книжки, а не подарункових бандлів»). Left out when the shelves are loaded.
// The word stands anywhere: «Відьмак. Комплект з 3 томів», «Нордичний комплект. …» («комплектування» is another word).
const isBundle = (it) => !!it.bundle || /(^|[^\p{L}])комплект(?!\p{L})/iu.test(String(it.title || ""));
// Erotica and dark romance, not for a site teens and 10-year-olds read (Max, 2026-11-04, «Хтива Даяна»: «не сильно
// хотів мати адалт-контент… не хочу кожного питати, чи вам виповнилось 18»). Left out when the shelves are loaded,
// like a promo, so new imports of these are skipped too. By author (they write nothing else), KSD's genre «Дарк
// романи» and «dark romance» in the blurb; shops' «18+» is no sign (abuk puts it on King, Zhadan, Zabuzhko), and
// ordinary romance with sex scenes stays (Max kept «Любовні романи», 2026-11-01).
const ADULT_AUTHOR =
  /Шана Фесті|Джен Бессер|Еріка (Л\.|Леонард) Джеймс|Сьєрра Сімоне|Пенелопа Скай|Пенелопа Дуглас|Кора Райлі|Джоді Еллен Малпас|Морган Бріджес|Моронова|RuNyx|Х\. Д\. Карлтон|Ніккі Сент-Кроу|Дж\. С\. Вонда|Ріна Кент|Ана Хван|Гарпер Л\. Вудз|Жасмін Мас|Каміла Грін|Лі Ріверс|Скарлетт Сент-Клер|Джилліан Андерсон/u;
const isAdult = (it) => ADULT_AUTHOR.test(String(it?.author || "")) || [].concat(it?.genres || []).includes("Дарк романи") || /dark romance|дарк[- ]?роман/iu.test(String(it?.blurb || ""));
const alt = (a, title) => ((a = a.replace(/\s+by\s+(\p{Lu}[\p{L}.'’-]*\s*)+$/u, "").trim()) === title ? "" : a);
const names = (v) => [].concat(v || []).map((x) => ent(x.name || x).trim()).filter(Boolean).join(", ");
function ldBookPage(src, brands) {
  return (html, url) => {
    const ld = ldOf(html);
    const book = ld.find((x) => [].concat(x["@type"]).includes("Book"));
    const prod = ld.find((x) => [].concat(x["@type"]).includes("Product")) || {};
    if (!book) return null;
    const brand = ent(prod.brand?.name || book.brand?.name || book.publisher?.name || "").trim();
    if (!brands.includes(brand)) return null;
    const title = ent(book.name || prod.name).trim();
    if (/сертифікат/i.test(title)) return null;
    const offers = prod.offers || book.offers || {};
    const avail = String(offers.availability || "");
    const fmt = String(book.bookFormat || "");
    return {
      id: `${src.id}-${url.replace(/\/$/, "").split("/").pop()}`,
      title,
      author: names(book.author),
      translator: names(book.translator),
      altTitle: alt(ent(book.alternateName || ""), title),
      isbn: String(book.isbn || prod.sku || "").replace(/[^\dX]/gi, ""),
      format: /EBook/i.test(fmt) ? "e-book" : /Audio/i.test(fmt) ? "аудіо" : "папір",
      series: volumeOf(title)?.series || "",
      volume: volumeOf(title)?.volume || 0,
      bundle: /^комплект/i.test(title),
      cover: String(prod.image || book.image || ""), // the Product's is the small one
      url,
      price: uah(Number(offers.price || offers.lowPrice)),
      status: /PreOrder/i.test(avail) ? "передзамовлення" : /InStock/i.test(avail) ? "є" : "немає",
      isNew: false,
      genres: String(ent(book.genre || "")).split(/,\s*/).filter(Boolean),
      blurb: about(prod.description || book.description),
      pages: String(book.numberOfPages || ""),
      year: String(book.datePublished || "").slice(0, 4),
      language: "українська",
    };
  };
}

// Основи and Комора run WooCommerce but keep the author and the ISBN only on the book's page: those are
// read from the page when a book is new and once a week after that, and kept from the last refresh otherwise.
function pageDetails(parse) {
  return async (products, { previous, fetchImpl = fetch, log = () => {}, id, keep = () => true }) => {
    const today = dayOfWeek();
    const due = [];
    for (const p of products.filter(keep)) {
      const old = previous.get(p.url);
      // A blurb still cut with «…» is read again from the page (a few books whose own text ends so stay due).
      if (old && bucket(p.url) !== today && !/(…|\.\.\.)\s*$/.test(old.blurb || "")) Object.assign(p, { author: old.author, isbn: old.isbn, translator: old.translator, pageDesc: old.blurb });
      else due.push(p);
    }
    let got = 0;
    for (let i = 0; i < due.length; i += 4)
      await Promise.all(
        due.slice(i, i + 4).map(async (p) => {
          try {
            const r = await fetchImpl(p.url, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
            if (!r.ok) return;
            Object.assign(p, parse(await r.text()));
            if (p.author) got++;
          } catch {
            /* next refresh tries again */
          }
        })
      );
    log(`${id}: ${due.length} book pages read, ${got} with an author`);
  };
}
const isbnIn = (s) => ((s || "").match(/97[89][\d\s\-–]{10,16}/) || [""])[0].replace(/\D/g, "");
// «ТІРЦА» -> «Тірца»: Комора writes titles in capitals.
const unshout = (s) => (s === s.toUpperCase() && /\p{Lu}{3}/u.test(s) ? s.charAt(0) + s.slice(1).toLowerCase() : s);
// The short description is a teaser on some shops (Комора cuts it mid-word with «…», Max 2026-11-06:
// «Вони б і мухи не скривдили» showed one line): then the full description is used.
const teaser = (s) => /(…|\.\.\.)$/.test(s.trim()) && !/[.!?»"]\s*(…|\.\.\.)$/.test(s.trim());
// Комора's API cuts both at the same word (2027-01-01, «Чому не варто боятися фемінізму»): the book page's
// own text (`pageDesc`, read by enrich, else last refresh's blurb) stands in for a teaser.
const wooBlurb = (p) => {
  const api = p.blurb && !(teaser(p.blurb) && (p.desc || "").length > p.blurb.length) ? p.blurb : p.desc || p.blurb || "";
  // Any «…» at the end counts here, a lone «…» line after a whole sentence too (their «Меланхолія опору»).
  return /(…|\.\.\.)\s*$/.test(api) && (p.pageDesc || "").length > api.length ? p.pageDesc : api;
};
const wooBook = (src, p, extra = {}) => ({
  id: `${src.id}-${p.id}`,
  title: p.title,
  author: p.author || "",
  translator: p.translator || "",
  isbn: p.isbn || "",
  series: volumeOf(p.title)?.series || "",
  volume: volumeOf(p.title)?.volume || 0,
  bundle: /^комплект/i.test(p.title),
  cover: p.image,
  url: p.url,
  price: uah(p.price),
  status: !p.inStock ? "немає" : /передзамовлення/i.test(p.title + p.categories.join()) ? "передзамовлення" : "є",
  isNew: false,
  genres: p.categories.filter((c) => !/передзамовлення|розпродаж|акції|новинки|без категорії|комплекти|серії/i.test(c)),
  blurb: wooBlurb(p),
  language: "українська",
  ...extra,
});

// MEGOGO Books (mbooks.com.ua) sells many publishers' books, each with a page per format: JSON-LD
// Product (ISBN as gtin, price, availability, publisher as brand), the format at the start of <title>
// («Книга», «Електронна книга», «Аудіокнига»), the authors linked to /authors/ above the <h1>, and the
// original title in the line under it. Publishers whose own sites give no data come from here
// (Max, 2026-10-19, starting with Stone Publishing).
// A book not on sale has no Product: then the publisher is the /publishers/ link on the page, the
// ISBN is in the <title>, and the book counts as out of stock.
function mbooksPage(src, brand, slug) {
  return (html, url) => {
    let prod = ldOf(html).find((x) => [].concat(x["@type"]).includes("Product"));
    if (!prod && html.includes(`href="/publishers/${slug}/"`)) {
      const head = (html.match(/<title>([^<]*)/) || [])[1] || "";
      prod = { name: h1(html), brand: { name: brand }, gtin: (head.match(/ISBN ([\d\-X]+)/) || [])[1] || "", image: meta(html, "og:image"), offers: {} };
    }
    // No brand given: the publisher's own link on the page says whose book it is («Зелений пес» pages name no brand).
    if (!prod || (brand ? ent(prod.brand?.name || "").trim().toLowerCase() !== brand.toLowerCase() : !html.includes(`href="/publishers/${slug}/"`))) return null;
    const head = (html.match(/<title>([^<]*)/) || [])[1] || "";
    const top = html.slice(0, html.indexOf('data-cy="book-title"'));
    const authors = [...top.matchAll(/href="\/authors\/[^"]+"[^>]*>([^<]+)</g)].map((m) => ent(m[1]).trim());
    const title = ent(prod.name || h1(html)).trim();
    const orig = text((html.match(/data-cy="book-title"[^>]*>[\s\S]*?<\/h1>\s*<p[^>]*>([\s\S]*?)<\/p>/) || [])[1] || "");
    const offers = prod.offers || {};
    const avail = String(offers.availability || "");
    return {
      id: `${src.id}-${(url.match(/\/book\/(\d+)/) || [])[1] || url}`,
      title,
      author: [...new Set(authors)].join(", "),
      altTitle: orig && orig !== title && !/^\d/.test(orig) ? orig : "",
      isbn: String(prod.gtin || "").replace(/[^\dX]/gi, ""),
      format: /^\s*Електронна/i.test(head) ? "e-book" : /^\s*Аудіо/i.test(head) ? "аудіо" : "папір",
      series: volumeOf(title)?.series || "",
      volume: volumeOf(title)?.volume || 0,
      bundle: /^комплект/i.test(title),
      cover: [].concat(prod.image || [])[0] || "",
      url,
      price: uah(Number(offers.price || offers.lowPrice)),
      status: /PreOrder/i.test(avail) ? "передзамовлення" : /InStock/i.test(avail) ? "є" : "немає",
      isNew: false,
      genres: [],
      blurb: about(prod.description),
      language: "українська",
    };
  };
}
const mbooks = ({ id, slug, brand, name, tagline, url, draft = true }) => ({
  id,
  kind: "publisher",
  name,
  tagline: `${tagline}. Книжки з MEGOGO Books`,
  url,
  draft,
  listing: (n) => `https://mbooks.com.ua/publishers/${slug}/${n > 1 ? `page-${n}/` : ""}`,
  linkRe: /href="\s*((?:https:\/\/mbooks\.com\.ua)?\/book\/\d+[^"\s]*)\s*"/g,
  fetchAll: (src, opts) => listingProducts(src, opts),
  parsePage: (html, u) => mbooksPage(SOURCES.find((s) => s.id === id), brand, slug)(html, u),
  normalize: (p) => p,
  keep: () => true,
  toItem: (p) => p,
  finish: joinEbooks,
});

// Навчальна книга – Богдан (bohdan-books.com, Тернопіль; Max 2026-10-20, for «Експансія» and the rest of
// its fantasy) runs Bitrix in windows-1251. Its sitemap lists all 6 thousand products, most of them school
// workbooks: only the fiction, children's and non-fiction sections (the first breadcrumb) are kept, and a
// page with no breadcrumb unless its title looks like schoolwork. The page's JSON-LD Product is often
// empty, so the name and price come from the product block's data attributes (an e-book's name starts with «eBook»), the ISBN from its
// characteristics, the authors (written «Желязни Роджер») from the author links.
const BOHDAN_SECTIONS = ["ХУДОЖНЯ ЛІТЕРАТУРА", "ДИТЯЧА ЛІТЕРАТУРА", "НЕХУДОЖНЯ ЛІТЕРАТУРА"];
const SCHOOLWORK = /клас|зошит|НУШ|ЗНО|НМТ|ДПА|підручник|посібник|хрестоматі|тренажер|атестаці|диктант|прописи|грамот|диплом|тест/i;
const initial = (w) => /^\p{Lu}\.$/u.test(w);
function bohdanPage(html, url) {
  const crumbs = [...((html.match(/table_breadcrumb[\s\S]*?<\/div>/) || [""])[0]).matchAll(/title="([^"]*)"/g)].map((m) => ent(m[1])).slice(2);
  const wrap = (html.match(/<div class="detail-page-wrap"[^>]*>/) || [""])[0]; // the page's book, not the ones in the sidebar
  const name = ent((wrap.match(/data-product-name="([^"]*)"/) || [])[1] || "").trim();
  if (!name) return null;
  if (crumbs.length ? !BOHDAN_SECTIONS.includes(crumbs[0]) : SCHOOLWORK.test(name)) return null;
  const ebook = /^eBook\s+/i.test(name);
  const title = name.replace(/^eBook\s+/i, "").replace(/\s+:\s+[\p{Ll}\s.,-]+$/u, "").trim(); // «Снотворець : роман»
  const prod = ldOf(html).find((x) => [].concat(x["@type"]).includes("Product")) || {};
  const spec = (k) => text((html.match(new RegExp(`<b class="koala_title">${k}:?</b>([\\s\\S]*?)<br`)) || [])[1] || "");
  // A link per author, written «Желязни Роджер»; a book of many authors has spans with the name in an <h2>
  // instead, already «Анна Багряна», most of them hidden behind «Показати всіх» (2026-10-27: reading on to the
  // next </a> took that button's script for an author).
  const author = [...html.matchAll(/<(a|span)[^>]*product-author-link[^>]*>([\s\S]*?)<\/\1>/g)]
    .map((m) => [text(m[2]).split(" "), m[1] === "span"])
    .map(([w, asIs]) => (!asIs && w.length > 1 && !w.some(initial) ? [...w.slice(1), w[0]] : w).join(" ")) // «Джеймс С. А. Корі» stays
    .filter((a, i, all) => a && all.indexOf(a) === i)
    .join(", ");
  const isbn = spec("ISBN").replace(/[^\dX]/gi, "");
  if (!/^97[89]/.test(isbn)) return null; // stationery and crafts kits have shop barcodes
  const avail = String(prod.offers?.availability || "");
  return {
    id: `bohdan-${(url.match(/\/book\/(\d+)/) || [])[1]}`,
    title,
    author,
    translator: "",
    isbn,
    format: ebook ? "e-book" : "папір",
    series: volumeOf(title)?.series || "",
    volume: volumeOf(title)?.volume || 0,
    bundle: /^комплект/i.test(title),
    cover: String(prod.image || meta(html, "og:image")),
    url,
    price: uah(Number((wrap.match(/data-price="([\d.]+)"/) || [])[1])),
    status: /InStock/i.test(avail) ? "є" : /PreOrder/i.test(avail) ? "передзамовлення" : avail ? "немає" : /Немає в наявності/i.test(html) ? "немає" : "є",
    isNew: false,
    genres: crumbs.slice(1, 2),
    blurb: about(prod.description || meta(html, "og:description").replace(SHOP_BLURB, "")),
    pages: spec("Кількість сторінок"),
    year: "",
    language: "українська",
    parser: 2,
  };
}
// Items read before 2026-10-20 evening turned «Джеймс С. А. Корі» into «С. А. Корі Джеймс»: put the name back.
// Without a description of its own, a Богдан page's meta says «Актуальна ціна на … | Замовити в інтернет-магазині».
const SHOP_BLURB = /^\s*Актуальна ціна на[\s\S]*$/u;

// Read before 2026-10-27, a book of many authors got «Багряна Олександр … Показати всіх $('.auth_book…» as
// its author: read again at the next refresh (stale), and shown with no author till then.
const bohdanStale = (it) => /\$\(|Показати всіх/.test(it?.author || "");
function bohdanFinish(items) {
  for (const it of items) if (SHOP_BLURB.test(it.blurb || "")) it.blurb = "";
  for (const it of items) if (bohdanStale(it)) it.author = "";
  for (const it of items)
    if (it.parser !== 2) {
      const w = it.author.split(" ");
      if (w.some(initial) && !it.author.includes(",")) it.author = [w.at(-1), ...w.slice(0, -1)].join(" ");
      it.parser = 2;
    }
  return joinEbooks(items);
}

// Абук (abuk.com.ua), the Ukrainian audiobook shop (Max, 2026-10-20: a shelf of its own and a line in
// «Де взяти»). Its site reads each book from a public JSON API, /api/web/books/<id>/ (a few KB: authors,
// narrators, duration in seconds, price, publisher); the book ids come from its sitemap. The whole catalog
// is also one call (/api/web/books), but that is 20 MB, too much for our machine. Only the page link and
// the description are kept: the API also names the audio files, which are not ours to touch.
const abukDuration = (s) => {
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return s ? [h ? `${h} год` : "", m ? `${m} хв` : ""].filter(Boolean).join(" ") : "";
};
function abukBook(json, url) {
  const b = JSON.parse(json).book;
  if (!b || !b.published || !b.title) return null;
  const title = String(b.title).trim();
  return {
    id: `abuk-${b.id}`,
    title,
    author: names(b.authors),
    narrator: names(b.narrators),
    duration: abukDuration(Number(b.duration) || 0),
    subscription: b.subscription_type === "subscription_and_paid",
    isbn: "",
    format: "аудіо",
    series: volumeOf(title)?.series || "",
    volume: volumeOf(title)?.volume || 0,
    bundle: false,
    cover: b.picture_urls?.main || b.picture_urls?.small || "",
    url,
    price: Number(b.price_uah) ? uah(Number(b.price_uah)) : "безкоштовно",
    status: "є",
    isNew: false,
    genres: (b.genre || []).map((g) => String(g.name || "").trim()).filter((g) => g && !/абук/i.test(g)),
    blurb: about(b.description),
    year: String(b.year || ""),
    language: "українська",
  };
}

// КСД (Клуб Сімейного Дозвілля, ksd.ua; a reader's suggestion, 2026-10-24). Its shop is a Next.js site on a
// public GraphQL API (prod-api.ksd.ua/graphql) that sells other publishers' books too: the list is asked
// for KSD's own (`publishing_house_slug: "ksd"`, ~2 thousand products, paper and e-books, 100 a page), and
// each book's ISBN, original title, translators, year and annotation come from its own record, a new
// book right away and the rest once a week, like product pages elsewhere. Price and stock come from the
// list, so they are fresh every day.
const KSD_API = "https://prod-api.ksd.ua/graphql";
const KSD_LIST = `query($p:Int){ catalogProducts(page:$p, per_page:100, publishing_house_slug:"ksd"){ data { id slug name type available cost authors { name surname } image { medium_x2 { url } } } meta { last_page } } }`;
const KSD_BOOK = `query($s:String!){ productPage(slug:$s){ isbn original_name translators publishing_year pages main_text categories { name } specifications { type values { name } } } }`;
const ksdAsk = async (fetchImpl, query, variables) => {
  const r = await fetchImpl(KSD_API, { method: "POST", headers: { ...HEADERS, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (!j.data) throw new Error(String(j.errors?.[0]?.message || "no data").slice(0, 120));
  return j.data;
};
// Its annotations open with the shop's bullets («• Серія художньої літератури «КУЛЬТREAD»», «• Роман було
// екранізовано…»): those lines are left out when there is text after them.
const ksdAbout = (h) => {
  const lines = String(h || "").split(/<br\s*\/?>|\r?\n/i);
  const rest = lines.filter((l) => !/^\s*(<[^>]+>\s*)*(•|&bull;|&#8226;)/.test(l));
  return about(text(rest.join(" ")).length > 80 ? rest.join("<br>") : h);
};
async function ksdProducts(src, { fetchImpl = fetch, log = () => {}, previous = new Map(), checkpoint = () => {}, fresh = new Set() }) {
  const list = [];
  for (let p = 1, last = 1; p <= last && p <= 60; p++) {
    const d = await ksdAsk(fetchImpl, KSD_LIST, { p }).catch((e) => {
      throw new Error(`${src.id}: ${e.cause?.code || e.message} on catalog page ${p}`);
    });
    list.push(...d.catalogProducts.data);
    last = d.catalogProducts.meta.last_page;
  }
  const books = list.filter((p) => p.type === "paper" || p.type === "ebook"); // «other» is gift sets and merch
  log(`${src.id}: ${list.length} products, ${books.length} books`);
  if (!books.length) throw new Error(`${src.id}: empty catalog`);
  const today = dayOfWeek();
  const out = [];
  const due = [];
  for (const p of books) {
    const url = `https://ksd.ua/product/${p.slug}`;
    const title = ent(p.name).trim();
    const cover = (p.image?.medium_x2 || []).map((i) => i.url).find((u) => !/\.webp\b/.test(u)); // the .jpg, not its .webp twin
    const item = {
      id: `ksd-${p.id}`,
      title,
      author: (p.authors || []).map((a) => ent(`${a.name || ""} ${a.surname || ""}`).trim()).filter(Boolean).join(", "),
      format: p.type === "ebook" ? "e-book" : "папір",
      ...(p.type === "ebook" ? { app: true } : {}), // «Ви можете читати електронні книги виключно у застосунку КСД»
      series: volumeOf(title)?.series || "",
      volume: volumeOf(title)?.volume || 0,
      bundle: /^комплект/i.test(title),
      cover: cover ? `https://ksd.ua${cover}` : "",
      url,
      price: uah(p.cost),
      status: p.available ? "є" : "немає",
      isNew: false,
      language: "українська",
    };
    const old = previous.get(url);
    const DETAILS = ["isbn", "altTitle", "translator", "year", "pages", "genres", "blurb", "language", "checked"];
    if (old?.checked) for (const k of DETAILS) if (k in old) item[k] = old[k];
    if (!old?.checked || (bucket(url) === today && !fresh.has(url))) due.push({ p, item });
    out.push(item);
  }
  // One record at a time with a pause: four at once got HTTP 429 (2026-10-24). After a 429 we wait a
  // minute; after three in a row the rest wait for the next refresh, so a first fill may take a few days.
  let failed = 0;
  let throttled = 0;
  const got = [];
  for (let i = 0; i < due.length && throttled < 3; i++) {
    const { p, item } = due[i];
    await new Promise((r) => setTimeout(r, src.pace));
    try {
      const b = (await ksdAsk(fetchImpl, KSD_BOOK, { s: p.slug })).productPage;
      throttled = 0;
      if (!b) throw new Error("no record");
      const spec = Object.fromEntries((b.specifications || []).map((s) => [s.type, (s.values || []).map((v) => v.name).join(", ")]));
      Object.assign(item, {
        isbn: item.bundle ? "" : String(b.isbn || "").replace(/[^\dX]/gi, "").slice(0, 13), // a set lists all its books' ISBNs run together
        altTitle: b.original_name && ent(b.original_name).trim() !== item.title ? ent(b.original_name).trim() : "",
        translator: ent(b.translators || "").trim(),
        year: b.publishing_year ? String(b.publishing_year) : "",
        pages: b.pages ? String(b.pages) : "",
        genres: (b.categories || []).map((c) => ent(c.name)),
        blurb: ksdAbout(b.main_text),
        language: spec.language || "українська",
        checked: new Date().toISOString().slice(0, 10),
      });
      got.push(item);
    } catch (e) {
      if (/HTTP 429/.test(e.message) && ++throttled < 3) {
        log(`${src.id}: HTTP 429, waiting a minute`);
        await new Promise((r) => setTimeout(r, 60000));
        i--; // the same book again
        continue;
      }
      if (!failed++) log(`${src.id}: ${item.url}: ${e.cause?.code || e.message}`);
    }
    if (i % 100 === 99) checkpoint(got), log(`${src.id}: ${i + 1} of ${due.length} books read`); // a restart half-way resumes from here
  }
  log(`${src.id}: ${books.length} books, ${due.length} records due, ${got.length} read${failed ? `, ${failed} failed` : ""}${throttled >= 3 ? " (the shop kept answering 429; the rest next time)" : ""}`);
  if (due.length > 10 && !got.length) throw new Error(`${src.id}: none of ${due.length} records read`);
  return JSON.parse(JSON.stringify(out));
}

// book.ua (Kyiv bookshops with an e-book store: EPUB and MOBI from Фоліо, Богдан, Ранок, Старий Лев, Vivat,
// Віхола and others, ~7 thousand; Max 2026-10-27, after «Тигролови» showed paper and audio only). Its e-book
// section is a list of 28 books a page (/books/elektronni-knyhy?page=N, open to robots), and the page carries
// them as Nuxt data (devalue: one array, objects pointing at other entries by index) with the title, authors,
// publisher, price, cover and, in the єКнига code, the ISBN («ua.ubi.prd.45226551.9786175221860.E.2026.1»).
// Only the list is read, once a day, no product pages. The shop only adds rows to «Де взяти» (`joinOnly`):
// a book matching nothing else in the catalog gets no page.
const BOOKUA_LIST = "https://book.ua/books/elektronni-knyhy";
function nuxtData(html) {
  const raw = (html.match(/id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/) || [])[1];
  if (!raw) return null;
  const a = JSON.parse(raw);
  const memo = new Map();
  const get = (i) => {
    if (typeof i !== "number" || i < 0) return undefined;
    if (memo.has(i)) return memo.get(i);
    const v = a[i];
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v) && typeof v[0] === "string" && v.length === 2 && /^[A-Z]/.test(v[0])) return memo.set(i, get(v[1])).get(i); // ["Reactive", i]
    const out = Array.isArray(v) ? [] : {};
    memo.set(i, out);
    for (const k of Object.keys(v)) out[k] = get(v[k]);
    return out;
  };
  return get(0);
}
function bookuaTiles(html) {
  const found = [];
  const seen = new Set();
  const walk = (o) => {
    if (!o || typeof o !== "object" || seen.has(o)) return;
    seen.add(o);
    if (o.urlKey && o.sku && o.format) return found.push(o);
    for (const k of Object.keys(o)) walk(o[k]);
  };
  walk(nuxtData(html));
  return found
    .filter((p) => p.format === "electronic")
    .map((p) => {
      const attr = (code) => ((p.attributes?.items || []).find((x) => x.code === code)?.selectedOptions || []).map((x) => text(x.label)).filter(Boolean);
      const title = text(p.name);
      const price = Number(p.priceRange?.minimumPrice?.finalPrice?.value || 0);
      return {
        id: `bookua-${(String(p.urlKey).match(/^(\d+)-/) || [])[1] || p.urlKey}`,
        title,
        author: [...new Set(attr("author"))].join(", "),
        isbn: (String(p.eKnyha || "").match(/\.(97[89]\d{10})\./) || [])[1] || "",
        format: "e-book",
        edition: attr("publisher")[0] || "",
        series: volumeOf(title)?.series || "",
        volume: volumeOf(title)?.volume || 0,
        bundle: /^комплект/i.test(title),
        cover: String(p.image || ""),
        url: `https://book.ua/book/${p.urlKey}`,
        price: uah(price),
        status: p.stockStatus === "IN_STOCK" ? "є" : "немає",
        isNew: false,
        genres: [],
        blurb: "",
        language: /[а-яіїєґ]/i.test(title) ? "українська" : "англійська",
      };
    });
}
async function bookuaProducts(src, { fetchImpl = fetch, log = () => {} }) {
  const found = new Map();
  let pages = 0;
  let idle = 0; // pages in a row that added nothing: past the last page (the list is sorted by popularity, so one page may repeat)
  for (let n = 1; n <= 400; n++) {
    const res = await fetchImpl(`${BOOKUA_LIST}${n > 1 ? `?page=${n}` : ""}`, { headers: HEADERS, signal: AbortSignal.timeout(60000) }).catch((e) => {
      throw new Error(`${src.id}: ${e.cause?.code || e.message} on list page ${n}`);
    });
    if (!res.ok) throw new Error(`${src.id}: HTTP ${res.status} on list page ${n}`);
    const tiles = bookuaTiles(await res.text());
    const before = found.size;
    for (const t of tiles) found.set(t.id, JSON.parse(JSON.stringify(t))); // a copy: the page is not kept alive
    pages++;
    if (!tiles.length || (found.size === before && ++idle >= 2)) break;
    if (found.size > before) idle = 0;
    await new Promise((r) => setTimeout(r, 300));
  }
  log(`${src.id}: ${pages} list pages, ${found.size} e-books`);
  if (!found.size) throw new Error(`${src.id}: empty catalog`);
  return [...found.values()];
}

// An e-book's files, as each shop names them: «EPUB», «PDF», «MOBI», «FB2» (Max 2026-11-28, a reader with a Kobo looks
// only for EPUB). `files` = what one downloads; `kindle` = Book.ua sends it to a Kindle; `app` = only in the shop's app.
function fileFormats(list) {
  return [...new Set((Array.isArray(list) ? list : []).map((f) => String(f?.name || f).trim().toUpperCase()).filter((f) => /^(EPUB|PDF|MOBI|FB2|DJVU|AZW3)$/.test(f)))];
}

// Book.ua's e-book files are not on its list pages; its public GraphQL gives each product's links: the file format,
// whether it may be downloaded and whether it goes to a Kindle («За вимогою видавця книга доступна до читання лише
// на Kindle» = no download). 50 url keys a request, ~150 requests a refresh; a failed one keeps the last refresh's.
async function bookuaFiles(products, { previous, fetchImpl = fetch, log = () => {} }) {
  const keyOf = (p) => decodeURIComponent(String(p.url).split("/book/")[1] || "");
  for (const p of products) {
    const old = previous.get(p.url);
    if (old?.files) p.files = old.files;
    if (old?.kindle) p.kindle = true;
  }
  const keys = products.map(keyOf).filter(Boolean);
  const byKey = new Map(products.map((p) => [keyOf(p), p]));
  let got = 0, failed = 0;
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50);
    try {
      const q = `{ products(filter: { url_key: { in: ${JSON.stringify(part)} } }, pageSize: 50) { items { url_key ... on DownloadableProduct { downloadable_product_links { file_format { name } isDownloadAllowed isSendToKindleAllowed } } } } }`;
      const r = await fetchImpl(BOOKUA_API, { method: "POST", headers: { "content-type": "application/json", ...HEADERS }, body: JSON.stringify({ query: q }), signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      for (const it of j.data?.products?.items || []) {
        const p = byKey.get(it.url_key);
        const links = it.downloadable_product_links;
        if (!p || !Array.isArray(links) || !links.length) continue;
        p.files = fileFormats(links.filter((l) => l.isDownloadAllowed).map((l) => l.file_format?.name));
        p.kindle = links.some((l) => l.isSendToKindleAllowed);
        got++;
      }
    } catch {
      failed++;
    }
    await new Promise((res) => setTimeout(res, 200));
  }
  log(`bookua: files of ${got} e-books${failed ? `, ${failed} requests failed` : ""}; ${products.filter((p) => p.files?.includes("EPUB")).length} EPUB, ${products.filter((p) => p.kindle && !p.files?.length).length} only Kindle`);
}

// The e-book's year is only on its own page («Рік видання 2025»), and «Де взяти» shows the newest of a shop's
// editions (Max, 2026-10-27: «найновіше … коли була видана електронна книжка»). The year does not change: each
// page is read once, up to 1500 a refresh, so the first fill takes about five days; «?» = the page gives none.
async function bookuaYears(products, { previous, fetchImpl = fetch, log = () => {} }) {
  for (const p of products) p.year = previous.get(p.url)?.year || "";
  const due = products.filter((p) => !p.year && /[а-яіїєґ]/i.test(p.title)).slice(0, 1500);
  let failed = 0;
  for (let i = 0; i < due.length; i += 4) {
    await Promise.all(
      due.slice(i, i + 4).map(async (p) => {
        try {
          const r = await fetchImpl(p.url, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const m = (await r.text()).match(/product-features__label">\s*Рік видання\s*<\/span>[\s\S]{0,400}?\b((?:19|20)\d\d)\b/);
          p.year = m ? String(Number(m[1])) : "?"; // a copy, not a slice of the page
        } catch {
          failed++;
        }
      }),
    );
    await new Promise((r) => setTimeout(r, 200));
  }
  log(`bookua: ${due.length} e-book pages read for the year${failed ? `, ${failed} failed` : ""}, ${products.filter((p) => /^\d/.test(p.year)).length} with a year`);
}

const SOURCES = [
  {
    id: "lobster",
    kind: "publisher",
    name: "Lobster",
    tagline: "Незалежне видавництво: фантастика та історичний нонфікшн",
    url: "https://www.lobster.net.ua/",
    api: "https://www.lobster.net.ua/wp-json/wc/store/v1/products",
    normalize: (p) => ({ ...woo(p), title: text(p.name), author: attr(p, "Автор"), originalTitle: attr(p, "Оригінальна назва"), translator: attr(p, "Перекладач"), series: attr(p, "Серія"), year: attr(p, "Рік видання"), pages: attr(p, "Кількість сторінок"), isbn: attr(p, "ISBN") }),
    keep: () => true,
    // An announced book (tag «Анонси») says when to expect it only on its page: «Орієнтовно: Грудень 2026»
    // (Max, 2026-10-20). There are few of them, so their pages are read on every refresh.
    enrich: async (products, { previous, fetchImpl = fetch, log = () => {} }) => {
      const due = products.filter((p) => p.tags.includes("Анонси") && !p.inStock);
      for (const p of due) {
        try {
          const r = await fetchImpl(p.url, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
          const m = r.ok && (await r.text()).match(/lbc-announcement-date[^>]*>\s*(?:Орієнтовно:\s*)?([^<]+?)\s*</);
          p.expected = m ? JSON.parse(JSON.stringify(ent(m[1]))) : previous.get(p.url)?.expected || ""; // a copy, not a slice that keeps the page alive
        } catch {
          p.expected = previous.get(p.url)?.expected || "";
        }
      }
      log(`lobster: ${due.length} announced, ${due.filter((p) => p.expected).length} with a date`);
    },
    toItem: (p) => ({
      id: `lobster-${p.id}`,
      title: ent(p.title),
      author: ent(p.author),
      altTitle: ent(p.originalTitle),
      translator: p.translator,
      isbn: p.isbn || "",
      series: p.series || "",
      bundle: /комплект/i.test(p.title),
      cover: p.image,
      url: p.url,
      price: uah(p.price),
      status: p.tags.includes("Анонси") && !p.inStock ? "анонс" : !p.inStock ? "немає" : p.tags.includes("Передзамовлення") || p.categories.includes("Передзамовлення") ? "передзамовлення" : "є",
      expected: p.expected || "",
      isNew: p.tags.includes("Новинки"),
      genres: p.categories.filter((c) => c !== "Lobster"),
      blurb: ent(p.blurb),
      pages: p.pages,
      year: p.year,
      language: "українська",
    }),
  },
  {
    id: "starylev",
    kind: "publisher",
    name: "Старий Лев",
    tagline: "Львівське видавництво і його книгарня: свої книжки, e-book і книжки партнерів",
    url: "https://starylev.com.ua/",
    api: "https://api-k8s.starylev.com.ua/api/v1.1/products",
    page: (n) => `https://api-k8s.starylev.com.ua/api/v1.1/products?page=${n}`,
    list: (json) => ({ items: json.data, more: json.meta && json.meta.current_page < json.meta.last_page }),
    maxPages: 400,
    normalize: (p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      type: p.type,
      price: p.price,
      isbn: p.isbn || "",
      publisher: p.edition_name || "",
      authors: (p.authors || []).filter((a) => a.types.some((t) => t.label === "author")).map((a) => a.name),
      translators: (p.authors || []).filter((a) => a.types.some((t) => t.label === "translator")).map((a) => a.name),
      statuses: (p.statuses || []).map((s) => s.label),
      image: p.image?.url || "",
      genres: (p.sub_categories || []).map((c) => c.name),
      blurb: about(p.description),
    }),
    keep: (p) => p.type === "book" || p.type === "ebook",
    toItem: (p) => ({
      id: `starylev-${p.id}`,
      title: slTitle(p.name),
      author: p.authors.join(", "),
      translator: p.translators.join(", "),
      isbn: p.isbn,
      edition: p.publisher && p.publisher !== "Видавництво Старого Лева" ? p.publisher : "", // the format is its own field
      format: p.type === "ebook" ? "e-book" : "папір",
      ...(p.files?.length ? { files: p.files } : {}),
      series: volumeOf(slTitle(p.name))?.series || "",
      volume: volumeOf(slTitle(p.name))?.volume || 0,
      bundle: /^комплект/i.test(p.name),
      cover: p.image ? `https://img.imageboss.me/sl/width/400/format:webp/${p.image}` : "",
      url: `https://starylev.com.ua/${p.slug}`,
      price: uah(p.price),
      status: p.type === "ebook" ? "є" : SL_STATUS(p.statuses),
      isNew: p.statuses.includes("new"),
      genres: p.genres,
      blurb: p.blurb,
      language: "українська",
    }),
    finish: joinEbooks,
    // The list has no descriptions; each book's own record does (/products/<slug>). Descriptions are
    // kept from the last refresh, and up to 1200 missing ones are fetched per refresh.
    enrich: async (products, { previous, fetchImpl = fetch, log = () => {} }) => {
      // An e-book's files («Доступні формати для скачування: pdf, epub, fb2, mobi») are in the same record.
      const missing = [];
      for (const p of products) {
        const old = previous.get(`https://starylev.com.ua/${p.slug}`);
        if (old?.files) p.files = old.files;
        if (old?.blurb) p.blurb = ent(old.blurb); // older refreshes kept entities like &ndash;
        if ((!old?.blurb && (p.type === "book" || p.type === "ebook")) || (p.type === "ebook" && !p.files)) missing.push(p);
      }
      let got = 0;
      const todo = missing.slice(0, 1200);
      for (let i = 0; i < todo.length; i += 4)
        await Promise.all(
          todo.slice(i, i + 4).map(async (p) => {
            try {
              const r = await fetchImpl(`https://api-k8s.starylev.com.ua/api/v1.1/products/${encodeURIComponent(p.slug)}`, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
              if (!r.ok) return;
              const j = (await r.json()).data || {};
              if (!p.blurb) p.blurb = about(j.description);
              if (p.blurb) got++;
              if (p.type === "ebook") p.files = fileFormats(j.ebook_formats);
            } catch {
              /* next refresh tries again */
            }
          })
        );
      log(`starylev: ${got} descriptions fetched, ${missing.length - got} still missing`);
    },
  },
  {
    // Product names look like «Author, «Title» (note)»; merch and returns are left out.
    id: "vydavnytstvo",
    kind: "publisher",
    name: "Видавництво",
    tagline: "Київське видавництво: комікси, фентезі, квірліт і нонфікшн",
    url: "https://vydavnytstvo.com/",
    api: "https://vydavnytstvo.com/wp-json/wc/store/v1/products",
    normalize: (p) => ({ ...woo(p), name: text(p.name), attrs: Object.fromEntries((p.attributes || []).map((a) => [a.name, a.terms.map((t) => t.name).join(", ")])), desc: about(p.description), type: p.type }),
    keep: (p) => !["Сувеніри", "Повернення з крамниць", "Гаражний розпродаж"].some((c) => p.categories.includes(c)),
    toItem: (p) => {
      let author = "", title = ent(p.name), note = "";
      const m = title.match(/^(.*?)«(.+?)»(.*)$/);
      const bundle = /(^|[\s,])(сексталогія|трилогія|комплект)(?=[\s,]|$)/i.test(m ? m[1] : "");
      if (m) {
        author = m[1].replace(/(^|[\s,])(сексталогія|трилогія|комплект)(?=[\s,]|$)/i, "$1").replace(/[,\s]+$/, "").trim();
        let rest = m[3];
        const n = rest.match(/\((.*)\)/);
        if (n) (note = n[1].trim()), (rest = rest.replace(n[0], ""));
        title = (m[2] + rest).replace(/\s+,/g, ",").replace(/[,\s]+$/, "").trim();
      }
      const pre = p.categories.includes("Передзамовлення") || /передзамовлення|відправка/i.test(note);
      // The note mixes the edition («англійська мова», «лімітоване видання») with shipping dates; keep the edition part.
      const edition = note.split(/,\s*/).filter((t) => t && !/передзамовлення|відправка|\d{4}/i.test(t)).join(", ");
      return {
        id: `vydavnytstvo-${p.id}`,
        title,
        author,
        isbn: p.attrs?.ISBN || "",
        edition,
        series: bundle ? title : volumeOf(title)?.series || "",
        volume: volumeOf(title)?.volume || 0,
        bundle,
        cover: p.image,
        url: p.url,
        price: uah(p.price),
        status: !p.inStock ? "немає" : pre ? "передзамовлення" : "є",
        isNew: pre,
        note,
        genres: p.categories.filter((c) => !["Передзамовлення", "Розпродаж"].includes(c)),
        blurb: about(p.blurb || p.desc),
        pages: p.attrs?.["Кількість сторінок"] || "",
        language: "українська",
      };
    },
  },
  {
    id: "laboratoriya",
    kind: "publisher",
    name: "Лабораторія",
    tagline: "Київське видавництво нонфікшну: історія, психологія, бізнес, наука",
    url: "https://laboratory.ua/",
    listing: (n) => `https://laboratory.ua/catalog/books/brand-laboratoriya${n > 1 ? `/page-${n}` : ""}`,
    listingPrices: labPrices,
    fetchAll: (src, opts) => listingProducts(src, opts),
    parsePage: (html, url) => ldBookPage(SOURCES.find((s) => s.id === "laboratoriya"), ["Лабораторія"])(html, url),
    normalize: (p) => p,
    keep: () => true,
    toItem: (p) => p,
    finish: (items) => joinEbooks([...items, ...labExtra(items)]),
  },
  // Наш Формат's own shop answers our server with 403 (2026-10-19), so its books come from MEGOGO Books.
  mbooks({ id: "nashformat", slug: "nash-format", brand: "Наш Формат", name: "Наш Формат", tagline: "Видавництво нонфікшну: бізнес, саморозвиток, історія, наука", url: "https://nashformat.ua/", draft: false }),
  {
    id: "osnovy",
    kind: "publisher",
    name: "Основи",
    tagline: "Київське видавництво: нонфікшн, есеїстика, художня література",
    url: "https://osnovypublishing.com/",
    api: "https://osnovypublishing.com/wp-json/wc/store/v1/products",
    normalize: (p) => ({ ...woo(p), title: text(p.name), desc: about(p.description) }),
    // Stickers, postcards and other merch have no category.
    keep: (p) => p.categories.some((c) => c !== "Без категорії") && !/стікер|листівк|сертифікат/i.test(p.title),
    toItem: (p) => wooBook({ id: "osnovy" }, p, { bundle: p.categories.includes("Комплекти") }),
    // The author is a link to the author's page; the ISBN is in the book's details.
    enrich: pageDetails((html) => ({
      author: [...new Set([...html.matchAll(/href="https:\/\/osnovypublishing\.com\/authors\/[^"\/]+\/?"[^>]*>([^<]+)</g)].map((m) => ent(m[1]).trim()))].join(", "),
      isbn: isbnIn(html.match(/ISBN[\s\S]{0,200}/)?.[0]),
    })),
  },
  {
    id: "komora",
    kind: "publisher",
    name: "Комора",
    tagline: "Київське видавництво: перекладна й українська проза, есеї, спогади",
    url: "https://komorabooks.com/",
    api: "https://komorabooks.com/wp-json/wc/store/v1/products",
    normalize: (p) => ({ ...woo(p), title: unshout(text(p.name).replace(/\s*\(розпродаж\)$/i, "")), desc: about(p.description) }),
    keep: (p) => !/сертифікат|листівк|торб|стікер/i.test(p.title),
    toItem: (p) => wooBook({ id: "komora" }, p),
    // The book's details are «key: value» rows (Автор, Переклад, ISBN…).
    enrich: pageDetails((html) => {
      const rows = Object.fromEntries([...html.matchAll(/info-item-key">([\s\S]*?)<\/div>\s*<div class="single-page-info-item-value">([\s\S]*?)<\/div>/g)].map((m) => [text(m[1]).replace(/:$/, ""), text(m[2])]));
      const desc = about((html.match(/single-product-description-text">([\s\S]*?)<\/div>/) || [])[1] || "");
      return { author: rows["Автор"] || rows["Авторка"] || "", translator: rows["Переклад"] || "", isbn: isbnIn(rows["ISBN"]), pageDesc: desc };
    }),
  },
  // «Твоя підпільна гуманітарка» (Max, 2026-11-13): WooCommerce, about 10 books among merch, music albums, combos and
  // damaged copies. The details are «key: value» lines in the short description; an e-book is its own product
  // («… (електронна версія epub)») and becomes the paper book's edition.
  {
    id: "humanitarka",
    kind: "publisher",
    name: "Твоя підпільна гуманітарка",
    tagline: "Українська гуманітаристика: мова, деколонізація, етнографія, поезія",
    url: "https://humanitarka.com/",
    api: "https://humanitarka.com/wp-json/wc/store/v1/products",
    normalize: (p) => {
      const rows = Object.fromEntries(
        ent(String(p.short_description || "").replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, ""))
          .split("\n")
          .map((l) => l.match(/^\s*([^:]{2,40}):\s*(.+?)\s*$/))
          .filter(Boolean)
          .map((m) => [m[1].trim(), m[2].replace(/\.$/, "").trim()])
      );
      const pick = (re) => Object.entries(rows).find(([k]) => re.test(k))?.[1] || "";
      const name = text(p.name);
      const authors = pick(/^Автор(и|ка|ки)?$/).split(/\s*,\s*/).filter(Boolean);
      // An anthology of many authors is its editor's book, as shops list it.
      const editor = pick(/^Упорядни(к|ця)/) || (authors.length > 3 ? pick(/^Редактор(ка)?$/) : "");
      return {
        ...woo(p),
        name,
        title: name.replace(/\s*\(електронна версія[^)]*\)\s*$/i, "").trim(),
        format: /\(електронна версія/i.test(name) ? "e-book" : "папір",
        files: [...new Set(((name.match(/\(електронна версія([^)]*)\)/i) || [])[1] || "").toUpperCase().match(/EPUB|PDF|MOBI|FB2/g) || [])],
        author: authors.length && authors.length <= 3 ? authors.join(", ") : editor || authors.slice(0, 3).join(", "),
        translator: pick(/^Переклад/),
        isbn: isbnIn(pick(/^ISBN/)),
        year: (pick(/^Рік видання/).match(/\d{4}/) || [""])[0],
        pages: (pick(/^Кількість сторінок/).match(/\d+/) || [""])[0],
        blurb: "",
        desc: about(p.description),
      };
    },
    keep: (p) => !!p.isbn && !/пошкоджений примірник|комбо|\+/i.test(p.name) && !p.categories.some((c) => /мерч|музичні/i.test(c)),
    // «Покуття» is one series in volumes with their own subtitles («Етнографічний нарис. Том 1», «Казки і небилиці. Том 3»).
    toItem: (p) => {
      const vol = p.categories.includes("Покуття") && Number((p.title.match(/Том\s+(\d+)/i) || [])[1]);
      return wooBook({ id: "humanitarka" }, p, { format: p.format, ...(p.files.length ? { files: p.files } : {}), year: p.year, pages: p.pages, genres: p.categories.filter((c) => c !== "Електронні книжки"), ...(vol ? { series: "Покуття", volume: vol } : {}) });
    },
    finish: joinEbooks,
  },
  {
    id: "nebo",
    kind: "publisher",
    name: "Nebo Booklab Publishing",
    tagline: "Харківське видавництво: фентезі, фантастика, класика. Книжки з книгарні Лабораторії",
    url: "https://nebopublishing.com.ua/",
    listing: (n) => `https://laboratory.ua/brands/nebobooklabpublishing${n > 1 ? `/page-${n}` : ""}`,
    listingPrices: labPrices,
    fetchAll: (src, opts) => listingProducts(src, opts),
    parsePage: (html, url) => ldBookPage(SOURCES.find((s) => s.id === "nebo"), ["Nebo Booklab Publishing"])(html, url),
    normalize: (p) => p,
    keep: () => true,
    toItem: (p) => p,
    finish: joinEbooks,
  },
  {
    id: "zhorzh",
    kind: "publisher",
    name: "Жорж",
    tagline: "Видавництво: фентезі, фантастика, детективи. Книжки з книгарні Лабораторії",
    url: "https://zhorzh.com.ua/",
    listing: (n) => `https://laboratory.ua/brands/zhorzh${n > 1 ? `/page-${n}` : ""}`,
    listingPrices: labPrices,
    fetchAll: (src, opts) => listingProducts(src, opts),
    parsePage: (html, url) => ldBookPage(SOURCES.find((s) => s.id === "zhorzh"), ["Жорж"])(html, url),
    normalize: (p) => p,
    keep: () => true,
    toItem: (p) => p,
    finish: joinEbooks,
  },
  mbooks({ id: "stone", slug: "stone-publishing", brand: "Stone Publishing", name: "Stone Publishing", tagline: "Фантастика, детективи й сучасна проза в перекладі", url: "https://stonepublishing.com.ua/", draft: false }),
  mbooks({ id: "vikhola", slug: "vikhola", brand: "Віхола", name: "Віхола", tagline: "Нонфікшн і сучасна проза", url: "https://vikhola.com/", draft: false }),
  mbooks({ id: "artbooks", slug: "artbooks", brand: "ARTBOOKS", name: "ARTBOOKS", tagline: "Сучасна проза, фантастика й підліткова література", url: "https://artbooks.ua/", draft: false }),
  mbooks({ id: "arthuss", slug: "arthuss", brand: "Видавництво ArtHuss", name: "ArtHuss", tagline: "Нонфікшн про мистецтво, науку й суспільство", url: "https://arthuss.com.ua/", draft: false }),
  mbooks({ id: "zhupanskyi", slug: "vydavnytstvo-zhupanskoho", brand: "Видавництво Жупанського", name: "Видавництво Жупанського", tagline: "Класика й сучасна світова проза в нових перекладах", url: "https://zhupansky.com/", draft: false }),
  mbooks({ id: "meridian", slug: "meridian-czernowitz", brand: "Meridian Czernowitz", name: "Meridian Czernowitz", tagline: "Сучасна українська та світова література", url: "https://meridiancz.com/", draft: false }),
  // More publishers from MEGOGO Books (2026-10-20, after «На схід від Едему» by BookChef was missing). Open to everyone since 2026-10-21.
  mbooks({ id: "bookchef", slug: "bookchef", brand: "BookChef", name: "BookChef", tagline: "Світова класика й сучасна проза в перекладі, нонфікшн", url: "https://bookchef.ua/", draft: false }),
  mbooks({ id: "vivat", slug: "vivat", brand: "Vivat", name: "Vivat", tagline: "Харківське видавництво: проза, нонфікшн, дитячі книжки", url: "https://vivat.com.ua/", draft: false }),
  mbooks({ id: "yakaboo-publishing", slug: "yakaboo-publishing", brand: "Yakaboo Publishing", name: "Yakaboo Publishing", tagline: "Нонфікшн і проза в перекладі", url: "https://mbooks.com.ua/publishers/yakaboo-publishing/", draft: false }),
  mbooks({ id: "ababahalamaha", slug: "a-ba-ba-ha-la-ma-ha", brand: "А-БА-БА-ГА-ЛА-МА-ГА", name: "А-БА-БА-ГА-ЛА-МА-ГА", tagline: "Дитячі книжки, класика й «Гаррі Поттер» українською", url: "https://ababahalamaha.com.ua/", draft: false }),
  mbooks({ id: "apriori", slug: "apriori", brand: "Апріорі", name: "Апріорі", tagline: "Львівське видавництво: класика, філософія, історія", url: "https://mbooks.com.ua/publishers/apriori/", draft: false }),
  mbooks({ id: "astroliabiia", slug: "astroliabiia", brand: "Астролябія", name: "Астролябія", tagline: "Львівське видавництво: Толкін, світова класика, нонфікшн", url: "https://mbooks.com.ua/publishers/astroliabiia/", draft: false }),
  mbooks({ id: "antonenko", slug: "vydavnytstvo-anetty-antonenko", brand: "Видавництво Анетти Антоненко", name: "Видавництво Анетти Антоненко", tagline: "Сучасна українська й світова проза", url: "https://mbooks.com.ua/publishers/vydavnytstvo-anetty-antonenko/", draft: false }),
  mbooks({ id: "urbino", slug: "urbino", brand: "Видавництво Урбіно", name: "Урбіно", tagline: "Сучасна світова проза в перекладі", url: "https://mbooks.com.ua/publishers/urbino/", draft: false }),
  mbooks({ id: "readberry", slug: "readberry", brand: "READBERRY", name: "Readberry", tagline: "Нонфікшн і проза в перекладі", url: "https://mbooks.com.ua/publishers/readberry/", draft: false }),
  mbooks({ id: "vyd21", slug: "vydavnytstvo-21", brand: "Видавництво 21", name: "Видавництво 21", tagline: "Чернівецьке видавництво: сучасна українська проза й есеїстика", url: "https://mbooks.com.ua/publishers/vydavnytstvo-21/", draft: false }),
  // Max 2026-10-25: groups А (fiction) and Б (nonfiction) from the MEGOGO Books shortlist, public since his «ок» the same day.
  mbooks({ id: "folio", slug: "folio", brand: "Фоліо", name: "Фоліо", tagline: "Харківське видавництво: світова класика й українська проза", url: "https://folio.com.ua/", draft: false }),
  mbooks({ id: "fabula", slug: "fabula", brand: "Фабула", name: "Фабула", tagline: "Сучасна світова проза й детективи", url: "https://www.ranok.com.ua/", draft: false }),
  mbooks({ id: "knyholav", slug: "knyholav", brand: "#книголав", name: "#книголав", tagline: "Класика в нових перекладах і нонфікшн", url: "https://knigolove.ua/", draft: false }),
  mbooks({ id: "tempora", slug: "tempora", brand: "Темпора", name: "Темпора", tagline: "Інтелектуальна проза й гуманітаристика", url: "https://tempora.com.ua/", draft: false }),
  mbooks({ id: "shcheodnu", slug: "shche-odnu-storinku", brand: "Ще одну сторінку", name: "Ще одну сторінку", tagline: "Класика й сучасна проза в перекладі", url: "https://mbooks.com.ua/publishers/shche-odnu-storinku/", draft: false }),
  mbooks({ id: "komubuk", slug: "komubuk", brand: "Комубук", name: "Комубук", tagline: "Модерністська класика: Кафка, Джойс, Вулф", url: "https://komubook.com.ua/", draft: false }),
  mbooks({ id: "vavylon", slug: "vavylonska-biblioteka", brand: "Вавилонська бібліотека", name: "Вавилонська бібліотека", tagline: "Світова класика XX століття", url: "https://mbooks.com.ua/publishers/vavylonska-biblioteka/", draft: false }),
  mbooks({ id: "stylet", slug: "stylet-i-stylos", brand: "Стилет і стилос", name: "Стилет і стилос", tagline: "Готика й класика жанрової прози", url: "https://mbooks.com.ua/publishers/stylet-i-stylos/", draft: false }),
  mbooks({ id: "safran", slug: "safran", brand: "Сафран", name: "Сафран", tagline: "Література Азії в перекладі", url: "https://mbooks.com.ua/publishers/safran/", draft: false }),
  mbooks({ id: "discursus", slug: "dyskursus", brand: "Discursus", name: "Discursus", tagline: "Сучасна українська проза", url: "https://brustury.com.ua/", draft: false }),
  mbooks({ id: "kalvariia", slug: "kalvariia", brand: "Кальварія", name: "Кальварія", tagline: "Українська проза, поезія й історичні біографії", url: "https://mbooks.com.ua/publishers/kalvariia/", draft: false }),
  mbooks({ id: "choven", slug: "choven", brand: "Човен", name: "Човен", tagline: "Історія й есеїстика: Снайдер та інші", url: "https://mbooks.com.ua/publishers/choven/", draft: false }),
  mbooks({ id: "lokalna", slug: "lokalna-istoriia", brand: "Локальна історія", name: "Локальна історія", tagline: "Популярна історія України та Європи", url: "https://mbooks.com.ua/publishers/lokalna-istoriia/", draft: false }),
  mbooks({ id: "nika", slug: "nika-tsentr", brand: "Ніка-Центр", name: "Ніка-Центр", tagline: "Нонфікшн про історію, політику й суспільство", url: "https://mbooks.com.ua/publishers/nika-tsentr/", draft: false }),
  mbooks({ id: "portal", slug: "portal", brand: "Портал", name: "Портал", tagline: "Історія України, нонфікшн і дитячі книжки", url: "https://portalbooks.com.ua/", draft: false }),
  mbooks({ id: "smoloskyp", slug: "smoloskyp", brand: "Смолоскип", name: "Смолоскип", tagline: "Розстріляне відродження, шістдесятники, сучасна поезія", url: "https://mbooks.com.ua/publishers/smoloskyp/", draft: false }),
  mbooks({ id: "klio", slug: "klio", brand: "Кліо", name: "Кліо", tagline: "Історія України", url: "https://mbooks.com.ua/publishers/klio/", draft: false }),
  mbooks({ id: "litopys", slug: "litopys", brand: "Літопис", name: "Літопис", tagline: "Львівське видавництво: історія, філософія, проза", url: "https://mbooks.com.ua/publishers/litopys/", draft: false }),
  mbooks({ id: "tamaryn", slug: "borodatyi-tamaryn", brand: "Бородатий Тамарин", name: "Бородатий тамарин", tagline: "Науково-популярні книжки", url: "https://mbooks.com.ua/publishers/borodatyi-tamaryn/", draft: false }),
  // Max 2026-10-30: «Метод Казана» was searched and missing (thread «Покращити пошук книжок, яких немає в каталозі»).
  mbooks({ id: "projector", slug: "projector-publishing", brand: "Projector Publishing", name: "Projector Publishing", tagline: "Книжки про дизайн, креативність і роботу", url: "https://mbooks.com.ua/publishers/projector-publishing/", draft: false }),
  // Max 2026-10-30 («Ок давай, але без дитячих поки що»), checked on samples of their pages: no Russian titles. Left out after
  // the samples: Оріон, Астон, Академія (textbooks), Strateg (board games), Глорія, Теза, ТУТ, ПЕРО, Каламар (kids), MAL'OPUS,
  // Molfar, LANTSUTA, Vovkulaka (manga and comics, waiting with the kids), Моноліт-Bizz (summaries), Мандрівець, Сумна вівця (mixed, notebooks).
  mbooks({ id: "varvar", slug: "varvar-publishing", brand: "Varvar Publishing", name: "Varvar Publishing", tagline: "Фантастика: «Зоряні війни», Warhammer, світ Толкіна", url: "https://mbooks.com.ua/publishers/varvar-publishing/", draft: false }),
  mbooks({ id: "ariy", slug: "ariy", brand: "Арій", name: "Арій", tagline: "Класика думки: філософія, релігія, військова теорія", url: "https://mbooks.com.ua/publishers/ariy/", draft: false }),
  mbooks({ id: "kondor", slug: "kondor", brand: "КОНДОР", name: "Кондор", tagline: "Українська класика: вибрана проза й поезія", url: "https://mbooks.com.ua/publishers/kondor/", draft: false }),
  mbooks({ id: "piramida", slug: "literaturna-ahentsiia-piramida", brand: "Літературна агенція «Піраміда»", name: "Піраміда", tagline: "Львівське видавництво: українська проза й есеїстика", url: "https://mbooks.com.ua/publishers/literaturna-ahentsiia-piramida/", draft: false }),
  mbooks({ id: "chornivivtsi", slug: "chorni-vivtsi-adult", brand: "Чорні вівці adult", name: "Чорні вівці", tagline: "Сучасна проза й нонфікшн для дорослих", url: "https://mbooks.com.ua/publishers/chorni-vivtsi-adult/", draft: false }),
  mbooks({ id: "kafedra", slug: "kafedra", brand: "Кафедра", name: "Кафедра", tagline: "Нонфікшн про психологію, безпеку й війну", url: "https://mbooks.com.ua/publishers/kafedra/", draft: false }),
  mbooks({ id: "zelenyipes", slug: "zelenyi-pes", brand: "", name: "Зелений пес", tagline: "Сучасна українська проза: Капранови, детективи, фантастика", url: "https://mbooks.com.ua/publishers/zelenyi-pes/", draft: false }),
  mbooks({ id: "zaliznyitato", slug: "zaliznyi-tato", brand: "Залізний тато", name: "Залізний тато", tagline: "Військова історія й мемуари", url: "https://mbooks.com.ua/publishers/zaliznyi-tato/", draft: false }),
  mbooks({ id: "propala", slug: "propala-hramota", brand: "Пропала Грамота", name: "Пропала грамота", tagline: "Історія, мемуари й пригоди", url: "https://mbooks.com.ua/publishers/propala-hramota/", draft: false }),
  mbooks({ id: "cwp", slug: "creative-women-publishing", brand: "Creative Women Publishing", name: "Creative Women Publishing", tagline: "Проза й нонфікшн про жінок в Україні", url: "https://mbooks.com.ua/publishers/creative-women-publishing/", draft: false }),
  mbooks({ id: "ist", slug: "ist-publishing", brand: "IST Publishing", name: "IST Publishing", tagline: "Есеї про мистецтво, дизайн і війну", url: "https://mbooks.com.ua/publishers/ist-publishing/", draft: false }),
  mbooks({ id: "ukrainer", slug: "ukrainer", brand: "Ukraїner", name: "Ukraїner", tagline: "Книжки про Україну зсередини", url: "https://mbooks.com.ua/publishers/ukrainer/", draft: false }),
  mbooks({ id: "theukrainians", slug: "the-ukrainians-publishing", brand: "The Ukrainians Publishing", name: "The Ukrainians", tagline: "Репортажі про Україну", url: "https://mbooks.com.ua/publishers/the-ukrainians-publishing/", draft: false }),
  mbooks({ id: "burlaka", slug: "vydavnytstvo-rostyslava-burlaky", brand: "Видавництво Ростислава Бурлаки", name: "Видавництво Ростислава Бурлаки", tagline: "Психологія й психотерапія", url: "https://mbooks.com.ua/publishers/vydavnytstvo-rostyslava-burlaky/", draft: false }),
  {
    id: "bohdan",
    kind: "publisher",
    name: "Богдан", // its full name «Навчальна книга – Богдан» is shown short (Max 2026-12-19), publisherName
    tagline: "Тернопільське видавництво: фантастика й світова класика в перекладах, дитячі книжки",
    url: "https://bohdan-books.com/",
    sitemap: "https://bohdan-books.com/sitemap-custom-products.xml",
    isProduct: (u) => /\/catalog\/book\/\d+\/$/.test(u),
    charset: "windows-1251",
    fetchAll: (src, opts) => sitemapProducts(src, opts),
    parsePage: bohdanPage,
    stale: bohdanStale,
    normalize: (p) => p,
    keep: () => true,
    toItem: (p) => p,
    finish: bohdanFinish,
  },
  {
    id: "ksd",
    kind: "publisher",
    name: "КСД",
    tagline: "Харківське видавництво «Клуб Сімейного Дозвілля»: світові бестселери, класика, детективи й романтика в перекладі",
    url: "https://ksd.ua/",
    draft: false, // Max 2026-10-24: «Ок давай додамо»
    pace: 300,
    fetchAll: (src, opts) => ksdProducts(src, opts),
    normalize: (p) => p,
    keep: (p) => !/рос/i.test(p.language),
    toItem: (p) => p,
    finish: joinEbooks,
  },
  {
    // The reader's «Вільна полиця» (repo free/, listed in seed/free.json): public-domain books and the ones
    // their authors let Chytai give away (Derek Sivers, 2026-10-24). On the site they are catalog books with
    // «Додати в Читалку» (Max 2026-10-25: «на сайті теж додамо їх в каталог»). Nothing is fetched.
    id: "chytai-free",
    kind: "free",
    name: "Вільна полиця Читалки",
    tagline: "Книжки, які можна читати в Читалці безкоштовно: класика в суспільному надбанні і книжки, якими поділились автори.",
    url: `${(process.env.READER_URL || "https://app.chytai.org.ua").replace(/\/$/, "")}/`,
    fetchAll: async () => {
      const seen = new Set();
      return JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "seed", "free.json"), "utf8")).filter((f) => !seen.has(f.name) && seen.add(f.name));
    },
    normalize: (p) => p,
    keep: () => true,
    toItem: (f) => ({
      id: `chytai-free-${f.name.replace(/\.[^.]+$/, "")}`,
      title: f.title,
      author: f.authors,
      altTitle: "",
      // Covers taken out of the EPUBs (or free/covers) into web/public/free-covers when a book is added.
      cover: require("fs").existsSync(require("path").join(__dirname, "public", "free-covers", f.name.replace(/\.[^.]+$/, ".jpg"))) ? `/free-covers/${f.name.replace(/\.[^.]+$/, ".jpg")}` : "",
      url: `${(process.env.READER_URL || "https://app.chytai.org.ua").replace(/\/$/, "")}/free/${encodeURIComponent(f.name)}`,
      price: "безкоштовно",
      status: "є",
      genres: f.tags || [], // the filter chips on its shelf page
      blurb: "",
      language: (f.tags || []).includes("Українською") || /[а-яіїєґ]/i.test(f.title) ? "українська" : "англійська", // «Intermezzo» is Ukrainian
      format: "e-book",
    }),
  },
  {
    id: "abuk",
    kind: "audio",
    name: "Абук",
    tagline: "Українська аудіокнигарня: класика, сучасна проза, нонфікшн, для дітей",
    url: "https://abuk.com.ua/",
    sitemap: "https://abuk.com.ua/sitemap.xml",
    isProduct: (u) => /\/catalog\/books\/\d+$/.test(u),
    fetchUrl: (u) => `https://abuk.com.ua/api/web/books/${u.split("/").pop()}/`,
    pace: 1500, // one book at a time: four at once got HTTP 429
    fetchAll: (src, opts) => sitemapProducts(src, opts),
    parsePage: abukBook,
    normalize: (p) => p,
    keep: (p) => !p.genres.includes("Подкасти, лекції"), // podcasts are not books
    toItem: (p) => p,
  },
  {
    id: "bookua",
    kind: "shop",
    name: "Book.ua",
    tagline: "Київські книгарні з магазином електронних книжок (EPUB, MOBI)",
    url: "https://book.ua/books/elektronni-knyhy",
    draft: false,
    joinOnly: true,
    fetchAll: (src, opts) => bookuaProducts(src, opts),
    enrich: async (products, opts) => {
      await bookuaYears(products, opts);
      await bookuaFiles(products, opts);
    },
    normalize: (p) => p,
    // Books in English («1984 (англійська)», «The Forsyte Saga. Volume 1») come with the author in Cyrillic and
    // would join an original to its Ukrainian translation: only Ukrainian titles are kept.
    keep: (p) => /[а-яіїєґ]/i.test(p.title) && !/\((англійська|англ\.?)\)/i.test(p.title),
    toItem: (p) => p,
  },
];

// All products of one source, normalised. Pages until a short page; a failed page fails the source.
// A source may page its own way (page(n) and list(json)); the default is the WooCommerce Store API.
const wooPage = (src) => (n) => `${src.api}?per_page=100&page=${n}`;
const wooList = (json) => ({ items: json, more: Array.isArray(json) && json.length === 100 });
async function fetchSource(src, { fetchImpl = fetch, log = () => {} } = {}) {
  const out = [];
  const pageUrl = src.page || wooPage(src);
  const list = src.list || wooList;
  for (let page = 1; page <= (src.maxPages || 20); page++) {
    const res = await fetchImpl(pageUrl(page), { headers: { "User-Agent": "Mozilla/5.0 (Chytai catalog refresh; chytai.org.ua)", Accept: "application/json" }, signal: AbortSignal.timeout(60000) }).catch((e) => {
      throw new Error(`${src.id}: ${e.cause?.code || e.message}`);
    });
    if (!res.ok) throw new Error(`${src.id}: HTTP ${res.status} on page ${page}`);
    const { items, more } = list(await res.json());
    if (!Array.isArray(items)) throw new Error(`${src.id}: unexpected response on page ${page}`);
    out.push(...items.map(src.normalize));
    if (page % 20 === 1 || !more) log(`${src.id}: page ${page}, ${out.length} products so far`);
    if (!more) break;
  }
  if (!out.length) throw new Error(`${src.id}: empty catalog`);
  return out;
}

// A shop's stand-in for a cover not made yet is no cover (Max 2026-12-07, Lobster's announced books): Lobster's
// «imortaly-N» is the original edition's cover blurred under «Обкладинка готується», Лабораторія's «Book cover
// coming soon». The book shows its title tile until the real cover comes with a later refresh; an announcement
// with one is left out (buildShelves).
const placeholderCover = (url) => /(?:^|[\/_-])(?:imortaly-\d+|bookcover-?coming-?soon|coming-?soon|placeholder|no-?image)[^\/]*$/i.test(String(url).split("?")[0]);

// Shelves from the normalised catalogs: { sourceId: [products] } -> { fetched, shelves }.
// `seen` (item id -> first seen date) makes «нове» mean "appeared since the shelf was first built":
// a source's own "new" tag counts too, and an item stops being new after 30 days.
function buildShelves(raw, { seen = {}, today = new Date().toISOString().slice(0, 10), baseline = "" } = {}) {
  const limit = new Date(Date.parse(today) - 30 * 86400000).toISOString().slice(0, 10);
  const shelves = [];
  for (const src of SOURCES) {
    const products = raw[src.id];
    if (!products) continue;
    let items = products.filter(src.keep).map(src.toItem);
    // An announcement with only a stand-in cover is not added at all (Max 2026-12-07: Lobster's are due as late as
    // «липень 2027»); it comes in once the shop puts up the real cover.
    items = items.filter((it) => !(it.status === "анонс" && it.cover && placeholderCover(it.cover)));
    for (const it of items) if (it.cover && placeholderCover(it.cover)) it.cover = "";
    if (src.finish) items = src.finish(items);
    // A source added today is not all «нове»: its first catalog counts as already seen.
    const firstTime = !items.some((it) => it.id in seen);
    for (const it of items) {
      if (src.fetchAll) it.isNew = false; // items reused from the last refresh carry its flag
      seen[it.id] ??= firstTime ? baseline || today : today;
      if (baseline && !it.manual && seen[it.id] > baseline && seen[it.id] >= limit) it.isNew = true;
    }
    shelves.push({ id: src.id, kind: src.kind, name: src.name, tagline: src.tagline, url: src.url, ...(src.draft ? { draft: true } : {}), items });
  }
  return { fetched: today, shelves };
}

// The daily refresh: fetch every source, rebuild its shelf and write it to the database. Each source is
// saved as soon as it is fetched, so a deploy that restarts the server half-way keeps what was done
// (other threads deploy often, 2026-10-20). A source that fails keeps its previous items, so one site
// being down loses nothing. `only` refreshes one source (POST /api/refresh?only=<id>).
async function refresh({ store, log = console.log, fetchImpl, only }) {
  const sources = only ? SOURCES.filter((s) => s.id === only) : SOURCES;
  if (!sources.length) return { ok: false, errors: [`no source ${only}`] };
  const errors = [];
  const seen = store.seen();
  let done = 0;
  for (const src of sources) {
    try {
      // Books read by a refresh that a restart cut short (`partial:<id>`) count as read: a slow source
      // (Абук, one book every 1.5 s) would otherwise never finish between two deploys.
      const partial = JSON.parse(store.db.get(`partial:${src.id}`) || "[]");
      const previous = new Map([...(store.shelf(src.id)?.items || []), ...partial].map((it) => [it.url, it]));
      const fresh = new Set(partial.map((it) => it.url));
      const skip = new Set(JSON.parse(store.db.get(`skip:${src.id}`) || "[]"));
      const checkpoint = (items) => store.db.set(`partial:${src.id}`, JSON.stringify(items));
      const products = src.fetchAll ? await src.fetchAll(src, { fetchImpl, log, previous, skip, checkpoint, fresh }) : await fetchSource(src, { fetchImpl, log });
      if (src.fetchAll) store.db.set(`skip:${src.id}`, JSON.stringify([...skip]));
      if (src.enrich) await src.enrich(products, { previous, fetchImpl, log, id: src.id, keep: src.keep });
      const built = buildShelves({ [src.id]: products }, { seen, baseline: store.baseline });
      store.saveShelves(built.shelves, { fetched: built.fetched, seen });
      store.db.set(`partial:${src.id}`, "[]");
      done++;
    } catch (e) {
      errors.push(e.message);
      log(`refresh: ${e.message}; keeping the previous ${src.id} catalog`);
    }
  }
  if (!done) return { ok: false, errors }; // nothing fetched: the shelves stay as they were
  if (!only) store.db.set("refreshed_at", new Date().toISOString());
  store.loadShelves();
  const counts = store.shelves.map((s) => [s.id, s.items.length]);
  // How many audiobooks found their print or e-book edition (Абук gives no ISBN, so it is by author and title).
  for (const s of store.shelves.filter((s) => s.kind === "audio" || s.joinOnly)) log(`${s.id}: ${s.items.filter((it) => (it.editions || 1) > 1 || store.aliases.has(it.id)).length} of ${s.items.length} joined with another edition`);
  log(`refresh: shelves rebuilt, ${counts.map(([id, n]) => `${id} ${n}`).join(", ")}${errors.length ? `; failed: ${errors.join("; ")}` : ""}`);
  return { ok: true, errors, counts };
}

// A title on book.ua by its public GraphQL search (api.book.ua), for /ask: a recommended Ukrainian book the catalog
// lacks becomes a book when book.ua sells that edition (Max, 2026-11-12). One request a title; Ukrainian only.
const BOOKUA_API = "https://api.book.ua/graphql";
const BOOKUA_FIELDS = "name url_key image { url } custom_attributesV2 { items { code ... on AttributeSelectedOptions { selected_options { label } } ... on AttributeValue { value } } }";
async function bookuaSearch(q, { fetchImpl = fetch, limit = 10, timeout = 10000 } = {}) {
  const r = await fetchImpl(BOOKUA_API, {
    method: "POST",
    headers: { "content-type": "application/json", ...HEADERS },
    body: JSON.stringify({ query: `{ products(search: ${JSON.stringify(String(q).slice(0, 120))}, pageSize: ${limit}) { items { ${BOOKUA_FIELDS} } } }` }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok) throw new Error(`book.ua ${r.status}`);
  const j = await r.json();
  if (j.errors?.length) throw new Error(`book.ua: ${j.errors[0].message}`);
  return (j.data?.products?.items || []).map((p) => {
    const a = {};
    for (const x of p.custom_attributesV2?.items || []) a[x.code] = x.value ?? (x.selected_options || []).map((o) => o.label).join(", ");
    return { title: text(p.name), author: text(a.author || ""), publisher: text(a.publisher || ""), isbn: String(a.isbn || "").replace(/[^\dX]/gi, ""), language: a.language || "", year: Number(a.year) || 0, format: a.format || "", cover: String(p.image?.url || ""), url: `https://book.ua/book/${p.url_key}` };
  });
}

// A publisher's name as we show it. «Навчальна книга – Богдан» (in any spelling: book.ua, MEGOGO, readers' saved
// shops) is just «Богдан» everywhere (Max 2026-12-19, «Місто»).
function publisherName(n) {
  return typeof n === "string" && /^\s*(?:видавництво\s+)?«?навчальна\s+книга»?\s*[-–—]?\s*«?богдан»?\s*$/iu.test(n) ? "Богдан" : n;
}

module.exports = { publisherName, placeholderCover, bookuaSearch, bookuaFiles, fileFormats, isPromo, isLangAid, isBoardGame, isBundle, isAdult, bookuaTiles, bookuaProducts, SOURCES, fetchSource, buildShelves, refresh, volumeOf, ent, about, pageProducts, ldBookPage };

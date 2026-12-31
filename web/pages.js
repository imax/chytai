// HTML for the web platform: plain template strings, no framework. Every page goes through
// layout(). The look is Max's Claude Design handoff of 2026-10-20 («Chytai.org.ua веб-дизайн», direction
// 2b and screens 3a–3h): paper, Source Serif 4 for titles and notes, Onest for the rest, a green accent.
// Readers first: lists show what readers made of a book; shops, prices and formats are on the book page.
const { marked, Marked } = require("marked");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { THEME_BOOT, themeSwitch } = require("./theme");
const { links: aboutLinks, TEXT_MAX: ABOUT_MAX, SOCIAL } = require("./about");
// Static files are cached for an hour; their address carries a hash of the content so a deploy reaches
// browsers at once.
const asset = (name) => `/${name}?v=${crypto.createHash("sha1").update(fs.readFileSync(path.join(__dirname, "public", name))).digest("hex").slice(0, 8)}`;
const ASSETS = { css: asset("style.css"), js: asset("app.js"), diary: asset("diary.js"), diaryOg: asset("diary-og.jpg") };
// The public origin for canonical and Open Graph addresses (search engines want absolute ones).
const ORIGIN = `https://${process.env.WEB_DOMAIN || "chytai.org.ua"}`;
// Our own covers (/covers/…) need the site in front where a page is read elsewhere: Open Graph, JSON-LD.
const abs = (u) => (u && u.startsWith("/") ? ORIGIN + u : u);
// Pages nobody should find through a search engine: one's own, the sign-in flow, the owner's tools and
// search results (an endless set of addresses). Public pages name their canonical address instead.
const NOINDEX = new Set(["/search", "/login", "/settings", "/welcome", "/me", "/admin", "/import"]);

const { past: verbPast } = require("./verbs"); // «прочитала» / «прочитав» in the form a reader chose
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// A title already in «» inside our «…» takes „…“ (Max, 2026-11-15: «Чорт»» on /ask).
const nest = (t) => String(t ?? "").trim().replace(/^[«"“„](.*)[»"”“]$/s, "$1").replace(/«/g, "„").replace(/»/g, "“");
const attr = esc;
// Markdown that readers (notes, lists) or Claude wrote: any HTML in it shows as text, and a link or picture
// goes only to http(s), mail or our own pages, so nobody's words can run a script in another reader's
// browser (security review 2026-11-04: a note with <img onerror> ran on every page that showed it).
// Max's own files (updates.md, draw.md) still go through plain `marked`.
const SAFE_HREF = /^(https?:\/\/|mailto:|\/(?!\/)|#)/i;
const ugc = new Marked({
  walkTokens(t) {
    if ((t.type === "link" || t.type === "image") && !SAFE_HREF.test(String(t.href || "").trim())) t.href = "#";
  },
  renderer: {
    html: (t) => esc(t.text),
  },
});
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
const count = (n, one, few, many) => `${n} ${plural(n, one, few, many)}`;
const uk = (n) => String(n).replace(".", ",");
const BOOKS = ["книжка", "книжки", "книжок"];
const books = (n) => count(n, ...BOOKS);
const booksAcc = (n) => count(n, "книжку", "книжки", "книжок"); // after a verb: «додала 271 книжку»

// «Покинуто» (a reader's idea, 2026-10-21): a book put down for good. Not read, and quiet: it stays on the
// reader's shelf, public like the other tabs (Max, 2026-10-22), but never reaches the feed, the letters, a
// book's «У читачів» or its rating (social.js).
const STATUS = { read: "Прочитано", reading: "Читаю", want: "Хочу прочитати", abandoned: "Покинуто" };
// «Шукаю на папері» is gone with the exchange experiment (Max, 2026-11-12); no entry carried it.
const COPY = { paper: "На папері", ebook: "E-book" };
// What a reader did, as the feed says it: «Оля К. оцінка ★★★★», «Андрій читає».
const VERB = { read: "прочитано", reading: "читає", want: "хоче прочитати", abandoned: "покинуто" };
const GENRES = ["художня", "фантастика", "фентезі", "детективи", "трилери", "жахи", "любовні романи", "класика", "поезія", "гумор", "дитячі", "підліткові", "комікси", "бізнес", "компанії", "менеджмент", "продукт", "гроші", "розробка", "історія", "війна", "біографії", "наука", "психологія", "філософія", "мистецтво", "здоров'я", "подорожі", "саморозвиток", "суспільство"];
const genreSlug = (g) => require("./store").slugify(g);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const CYR = /[а-яіїєґ]/i;
// Is the book in Ukrainian? A reader's own books can be in any language («Ненасильственное общение»,
// imported from Apple Books, was shown as «українською», 2026-10-20). The catalog's language word wins;
// otherwise the letters: ы э ъ ё are Russian only, і ї є ґ Ukrainian only. Cyrillic with neither
// («Солярис») is Ukrainian for a catalog or Books.md book (they all are) and unknown for a book a reader
// typed in or imported, and an unknown language is not called Ukrainian.
const RU_ONLY = /[ыэъё]/i;
const UK_ONLY = /[іїєґ]/i;
const OWN_SOURCES = new Set(["manual", "goodreads", "apple-books", "office", "list", "chat"]);
function isUk(book) {
  const lang = String(book.language || "").toLowerCase();
  if (lang) return /^(uk|укр)/.test(lang);
  if (require("./store").isRussian(book)) return false; // «Цветы для Элджернона» by «Деніел Кіз» (2026-12-25)
  if (book.ukLabel) return false; // a foreign work under its Wikidata Ukrainian name (store.book)
  const text = `${book.title || ""} ${book.author || ""}`;
  if (!CYR.test(text)) return false;
  if (UK_ONLY.test(text)) return true;
  if (RU_ONLY.test(text)) return false;
  return !OWN_SOURCES.has(book.source);
}
const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// The language word of a foreign book in the kicker («Англійською»), from the word Open Library gave it.
const LANG_ADV = { англійська: "англійською", російська: "російською", польська: "польською", німецька: "німецькою", французька: "французькою", іспанська: "іспанською", італійська: "італійською", турецька: "турецькою", шведська: "шведською", норвезька: "норвезькою", данська: "данською", нідерландська: "нідерландською", чеська: "чеською", португальська: "португальською", фінська: "фінською", японська: "японською", корейська: "корейською" };
// An original title as readers can read it: without its Chinese, Japanese or Korean part («조남주 82년생 김지영», Max
// 2026-12-29: «ієрогліфи?»), «流浪苍穹 (Vagabonds)» is «Vagabonds»; "" when no letters are left.
const HAN = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}";
const HAN_RE = new RegExp(`[${HAN}]`, "u");
const HAN_CUT = new RegExp(`\\([^()]*[${HAN}][^()]*\\)|「[^」]*」|（[^）]*）|[${HAN}\\u3000-\\u303f\\uff00-\\uffef]+`, "gu");
const readableAlt = (t) => {
  if (!t || !HAN_RE.test(t)) return t || "";
  const s = t.replace(HAN_CUT, " ").replace(/\s+/g, " ").trim().replace(/^[\s\d!?.,:~–—-]+/, "").replace(/^\((?:Engl?\.\s*)?(.*)\)$/, "$1").trim();
  return /\p{L}{3}/u.test(s) ? s : "";
};
const host = (url) => String(url || "").replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "");
// Availability as shown: «є» goes without saying; an announced book says when it is expected.
// A shop's day it comes (`from`, YYYY-MM-DD; megogo.js) while that day is still ahead: «очікується з 9 грудня».
const fromDay = (d) => (/^\d{4}-\d\d-\d\d$/.test(d || "") && d >= new Date().toISOString().slice(0, 10) ? `з ${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}` : "");
const avail = (e) => (!e.status || e.status === "є" ? "" : e.status === "анонс" && e.expected ? `анонс, орієнтовно ${e.expected.toLowerCase()}` : [e.status, fromDay(e.from)].filter(Boolean).join(e.status === "очікується" ? " " : ", "));

// Stars in the accent colour, as many as the rating, a half star half filled; then the number («4,5»).
function stars(r, { num = true } = {}) {
  if (r == null) return "";
  const full = Math.floor(r), half = r - full >= 0.4;
  return `<span class="stars" title="${uk(r)} з 5">${"★".repeat(full)}${half ? "<i>★</i>" : ""}</span>${num ? `<span class="num">${uk(r)}</span>` : ""}`;
}

// By the name of the most active readers (activestar.js): a star in a filled circle, so it isn't taken for a rating.
// It goes to the next line only together with the name's last word.
const ACTIVE_STAR = `<svg class="active-star" viewBox="0 0 24 24" role="img" aria-label="Серед найактивніших читачів"><title>Серед найактивніших читачів</title><circle cx="12" cy="12" r="12"/><path d="M12 4.6l2.2 4.7 5.1.6-3.8 3.5 1 5.1-4.5-2.5-4.5 2.5 1-5.1-3.8-3.5 5.1-.6z"/></svg>`;
const starName = (name, on) => (on ? esc(name).replace(/\S+\s*$/, (last) => `<span class="star-name">${last.trim()} ${ACTIVE_STAR}</span>`) : esc(name));

// A cover, or a coloured block with the title when there is none or the picture fails.
// Sizes: xl 200×300, lg 120×180, md 64×96, sm 52×78, xs 40×60, feed 48×72, card (the grid's width).
// Open Library's cover server often fails the first request for a picture it has not cached
// (Max saw «Фундація» without its cover, 2026-10-22), so a failed picture is asked twice more
// before the block stays. While it waits the picture is hidden: Safari draws its «?» icon over the block
// (Max saw it on «The Design of Everyday Things», 2026-11-02); a retry that loads shows it again.
const COVER_ERR = "this.style.visibility='hidden';this.onload=function(){this.style.visibility=''};var r=+(this.dataset.r||0);if(r<2){this.dataset.r=r+1;var s=this.src.split('?')[0];setTimeout(()=>{this.src=s+'?r='+(r+1)},1500*(r+1))}else this.remove()";
// Below the book page's own cover a small copy is shown (thumbs.js): the width shown, in px.
// The book page's big cover (xl, 200 px) too since 2026-11-02 (Max: «ага давай»): a shop's picture changing or
// going away no longer breaks it, and the page stops loading 100–300 KB from someone else's site.
const SHOWN = { xl: 200, lg: 120, card: 120, md: 64, sm: 52, feed: 48, xs: 40 };
let thumb = (src) => src;
const setThumbs = (fn) => (thumb = fn);
function cover(book, size = "md") {
  const hue = [...String(book.title)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const ph = `<span class="ph${String(book.title).length > 40 ? " long" : ""}"><span>${esc(book.title)}</span></span>`;
  // A PNG may be a product shot on a transparent field: thumbs.js trims it (Max, 2026-10-28).
  const src = SHOWN[size] ? thumb(book.cover, SHOWN[size]) : book.cover;
  return `<span class="cover ${size}" style="--h:${hue}">${ph}${book.cover ? `<img src="${attr(src)}" alt=""${size === "xl" ? ' fetchpriority="high"' : ' loading="lazy"'} onerror="${COVER_ERR}">` : ""}</span>`;
}

// A section heading: a rule, a small green label and, on the right, a quiet aside (a link, a switch).
const label = (text, aside = "") => `<div class="label"><h2>${text}</h2>${aside ? `<div class="aside">${aside}</div>` : ""}</div>`;

// The owner's «Адмінка» is in the footer again, not the menu (Max, 2026-11-01).
// The logo is the way home (Max, 2026-10-20: «для чого Відкрити в навбар?»).
// «Клуб» left the menu for a block on «Читачі» (Max, 2026-11-08: «давай спробуємо»); /club itself stays.
// «Щоденник» left the menu too (Max 2026-12-17); /diary stays, linked from one's own shelf.
const NAV = [
  ["/community", "Читачі", (p) => p === "/community" || p === "/@" || p === "/club"],
  ["/calendar", "Події", (p) => p === "/calendar"],
];

// `wide`: the image is a wide picture (a list's), shown big in a shared link.
// A bar over every page while the giveaway runs, to its page (Max 2026-12-21: «плашку зверху, яка цей тиждень буде там
// висіти і вести на сторінку»); gone by itself at the draw.
const PROMO = { href: "/readcember", text: "Розігруємо сертифікати Yakaboo серед читачів", until: Date.parse("2027-01-03T17:00:00Z") };
const promoBar = (path) => (Date.now() < PROMO.until && path !== PROMO.href && !/^\/(login|add|welcome|start|import)/.test(path) ? `<a class="promo-bar" href="${PROMO.href}" data-ev="promo">${PROMO.text}<span>Умови →</span></a>\n` : "");
function layout({ title, body, user, path = "", description = "", q = "", home = false, canonical = "", image = "", imageSize = null, wide = false, og = "", noindex = false, jsonld = null, type = "website", join = true, brand = true }) {
  // og: our own 1200×630 picture for the link (listimage.js cardFile, Max 2026-12-02).
  if (og) (image = abs(og)), (imageSize = [1200, 630]), (wide = true);
  const on =(p) => (p ? ' class="on"' : "");
  const nav = [
    ...NAV.map(([href, name, is]) => `<a href="${href}"${on(is(path))}>${name}</a>`),
    // Settings live on one's own shelf, not in the menu (Max, 2026-10-20).
    // Adding books is a page of its own in the menu, not something hidden in the profile (Max, 2026-10-22).
    ...(user ? [`<a href="/add"${on(path === "/add")}>Додати книжки</a>`] : []),
    user ? `<a href="${attr(user.href || "/me")}"${on(path === "/me" || path === "/settings")}>Моє</a>` : `<a href="/login"${on(path === "/login")}>Увійти</a>`,
  ].join("");
  const find = home || path === "/search" ? "" : `<form class="find" action="/search" role="search"><input type="search" name="q" value="${attr(q)}" placeholder="назва, автор, жанр або видавництво" autocomplete="off" aria-label="Пошук"></form>`;
  return `<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
${THEME_BOOT}
<title>${esc(title ? (brand ? `${title} · Chytai` : title) : "Chytai · читай більше")}</title>
${description ? `<meta name="description" content="${attr(description.slice(0, 200))}">` : ""}
${noindex || NOINDEX.has(path) ? `<meta name="robots" content="noindex">` : ""}
${canonical ? `<link rel="canonical" href="${attr(ORIGIN + canonical)}">
<meta property="og:url" content="${attr(ORIGIN + canonical)}">` : ""}
<meta property="og:site_name" content="Chytai">
<meta property="og:locale" content="uk_UA">
<meta property="og:type" content="${attr(type)}">
<meta property="og:title" content="${attr(title || "Chytai · читай більше")}">
${description ? `<meta property="og:description" content="${attr(description.slice(0, 200))}">` : ""}
<meta property="og:image" content="${attr(image || `${ORIGIN}/icon.png`)}">
${image ? "" : `<meta property="og:image:width" content="1024">
<meta property="og:image:height" content="1024">
<link rel="image_src" href="${ORIGIN}/icon.png">`}
${imageSize ? `<meta property="og:image:width" content="${imageSize[0]}">
<meta property="og:image:height" content="${imageSize[1]}">` : ""}
<meta name="twitter:card" content="${wide ? "summary_large_image" : "summary"}">
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, "\\u003c")}</script>` : ""}
${path === "/" ? `<meta name="google-site-verification" content="5cswdBTj0bCY9oY1I-PTqyMBiCpQJ1Xu6CzQLOEYwRI">` : ""}
<link rel="icon" href="/icon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/source-serif-4-cyrillic.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/onest-cyrillic.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${ASSETS.css}">
</head>
<body>
${promoBar(path)}<header class="top${home ? " home" : ""}">
  <div class="bar">
    <a class="brand" href="/">Chytai</a>${home ? `<span class="motto">читай більше</span>` : ""}
    ${find}
    <button class="menu" type="button" aria-expanded="false">Меню</button>
    <nav>${nav}</nav>
  </div>
</header>
<main class="${home ? "home" : ""}">
${path === "/admin" && user?.owner ? adminNav() : ""}
${body}
${!user && join && JOIN_PATHS.has(path) ? joinBand(canonical) : ""}
</main>
<footer class="foot"><div class="bar"><span class="motto">Chytai.org.ua: читай більше.</span><a href="/help">Довідка</a><a href="/map">Книжкові проєкти</a><a href="/privacy">Приватність</a>${user?.owner ? `<a href="/admin">Адмінка</a>` : ""}${themeSwitch()}</div></footer>
<script src="${ASSETS.js}"></script>
</body>
</html>`;
}

// ---- pieces shared by the pages ----

function stripMd(s) {
  return s.replace(/\*\*/g, "").replace(/\[(.+?)\]\((.+?)\)/g, "$1");
}
// Set by the server: (markdown, own book id) -> markdown with mentioned titles linked (store.linkTitles).
let titleLinks = (md) => md;
const setTitleLinks = (fn) => (titleLinks = fn);
// Set by the server too: author name -> their /author/ page, or null.
let authorHref = () => null;
const setAuthorLinks = (fn) => (authorHref = fn);
// And: book id -> { avg, rated, want, readers } across readers (social.js).
let statsOf = () => ({ avg: null, rated: 0, want: 0, readers: 0, finished: 0, dropped: 0 });
const setStats = (fn) => (statsOf = fn);

// The author line with each name linked to its page (shortened like byline() past three names).
function authorLinks(author) {
  const { splitAuthors } = require("./authors");
  const names = splitAuthors(author);
  if (!names.length) return esc(author || "");
  const link = (n) => (authorHref(n) ? `<a href="${attr(authorHref(n))}">${esc(n)}</a>` : esc(n));
  return names.length > 3 ? `${names.slice(0, 2).map(link).join(", ")} та ще ${names.length - 2}` : names.map(link).join(", ");
}

// An anthology's long list of authors on a card: the first two and how many more.
function byline(author) {
  const names = String(author || "").split(/,\s*/).filter(Boolean);
  return names.length > 3 ? `${names.slice(0, 2).join(", ")} та ще ${names.length - 2}` : String(author || "");
}

// A note's first paragraph as inline HTML.
// Markdown from AI or readers as safe HTML, links opening in a new tab.
const mdHtml = (md) => ugc.parse(String(md || "")).replace(/<a href="http/g, '<a target="_blank" rel="noopener" href="http');
function inline(md) {
  const first = md.split(/\n\s*\n/)[0];
  return ugc.parseInline(first).replace(/<a href="http/g, '<a target="_blank" rel="noopener" href="http');
}
const noteOf = (e, id) => (e.note ? inline(titleLinks(e.note, e.via ? e.via.id : id)) : "");
// The start of a note in a feed, on a shelf, on an author's page: a tap anywhere on it opens the whole note on the
// book page (Max 2026-12-29, 12-30). The link lies over the text, not around it: a note may have links of its own,
// they stay above it. No link when the book page does not show the note (store.publicNote).
const noteId = (href) => `note-${href.split("@").pop()}`;
const noteGo = (href, e, book) => (book.href && require("./store").publicNote(e.note).trim() ? `<a class="note-go" data-ev="note" href="${attr(`${book.href}#${noteId(href)}`)}" aria-label="Увесь відгук"></a>` : "");
const noteLine = (href, e, book, cls = "note") => (e?.note ? `<p class="${cls}">${noteOf(e, book.id)}${noteGo(href, e, book)}</p>` : "");

// A guest's tap on «Хочу прочитати» (or «Прочитано», «Читаю зараз», «На дитячу полицю») goes to the sign-in page
// and on to /do/<what>/<id>, which does it once they are in: the book is not lost on the way through sign-up
// (a new reader's feedback, 2026-10-24).
const guestDo = (book, what) => `/login?next=${encodeURIComponent(`/do/${what}/${(book.href || "").startsWith("/book/") ? book.href.slice(6) : encodeURIComponent(book.id || "")}`)}`;
// «Хочу прочитати» as one tap: a form for a signed-in reader, the sign-in page for a guest.
function wantButton(book, user, { size = "small", label: text = "Хочу прочитати", primary = false, status = "want", quiz = "" } = {}) {
  const cls = `btn ${primary ? "primary" : ""} ${size}`;
  if (!user) return `<a class="${cls}" rel="nofollow" href="${attr(guestDo(book, status))}">${text}</a>`;
  return `<form method="post" action="/api/entry/${attr(encodeURIComponent(book.id))}" class="inline"><input type="hidden" name="status" value="${status}"><input type="hidden" name="back" value="1">${quiz ? `<input type="hidden" name="quiz" value="${attr(quiz)}">` : ""}<button class="${cls}">${text}</button></form>`;
}
// «Хочу прочитати» and «Прочитано» side by side (`markButtons`). Not in search nor on another reader's shelf: there
// the books get the room, the buttons are on the book page (Max, 2026-10-23 and 2026-12-22).
// A book the signed-in reader already has: their status, quietly, where the buttons would be (search, shelves).
const myStatus = (e) => `<span class="muted small">${esc(e.status ? STATUS[e.status].toLowerCase() : "на полиці")}${e.via ? `, як «${esc(nest(e.via.title))}»` : ""}</span>`;
// A book just marked «Прочитано» on someone else's shelf (or read there earlier without a rating): five
// stars and the year right in the row, so it needs no trip to one's own shelf (Olena's feedback, 2026-10-23).
// app.js builds the same after the button; each tap is saved in the background.
const rateYears = () => Array.from({ length: 10 }, (_, i) => new Date().getFullYear() - i);
// `readIn`: the entry's own year. With `year: false` the year comes after the first star (app.js), this one by default.
const rateLine = (id, label = "прочитано", { year = true, rating = null, status = "", readIn = null } = {}) =>
  `<span class="rate${rating != null ? " rated" : ""}" data-id="${attr(id)}"${readIn ? ` data-year="${readIn}"` : ""}${rating != null ? ` data-rating="${rating}"` : ""}${status ? ` data-status="${attr(status)}"` : ""}>${label ? `<span class="muted small">${label}</span>` : ""}<span class="rate-stars" role="group" aria-label="Оцінка">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-r="${n}" title="${n} з 5"${rating != null && n <= rating ? ' class="on"' : rating != null && n === rating + 0.5 ? ' class="half"' : ""}>★</button>`).join("")}</span>${year ? `<select class="rate-year" aria-label="Рік"><option value="">рік?</option>${[...rateYears(), ...(readIn && !rateYears().includes(readIn) ? [readIn] : [])].map((y) => `<option${y === readIn ? " selected" : ""}>${y}</option>`).join("")}</select>` : ""}</span>`;
const markButtons = (book, user) => `<span class="marks">${wantButton(book, user)}${wantButton(book, user, { label: "Прочитано", status: "read" })}</span>`;

// The status, rating and copy of an entry as one quiet line: «★★★★★ 5 · прочитано · на папері».
function entryMeta(e) {
  const bits = [e.status ? VERB[e.status] : "", e.copy ? (COPY[e.copy] || "").toLowerCase() : ""].filter(Boolean);
  return `${stars(e.rating)}${bits.length ? `<span>${e.rating != null ? " · " : ""}${esc(bits.join(" · "))}</span>` : ""}`;
}

// «Для себе» (Max 2026-12-08): the reader's private note, only ever in their own views; the server leaves it out of others'.
const memoLine = (m) => `<p class="memo" title="Бачите лише ви"><span>Для себе:</span> ${esc(m)}</p>`;

// A book in a list (shelves, search): cover, title, author, stars and the note, an action on the right.
function bookRow(book, { entry = null, meta = "", action = "", id = "", data = "", others = [], sub = "", extra = "", by = "" } = {}) {
  const alt = others.length ? others.map((o) => ` · ${twinLabel(book, o).toLowerCase()}: <a class="text-link" href="${attr(o.href)}">${esc(o.title)}</a>`).join("") : readableAlt(book.altTitle) ? ` · ${esc(readableAlt(book.altTitle))}` : "";
  // The card that stands for a whole series is called by the series («Експансія», not «Експансія. Кн. 1. …»).
  const ser = book.series;
  const head = ser?.volumes > 1 && ser.items.find((i) => i.id === ser.head);
  const title = head && (head.id === book.id || head.work === book.id) ? ser.name : book.title;
  return `<article class="row"${id ? ` id="${attr(id)}"` : ""}${data}>
  <a class="cover-link" href="${attr(book.href)}">${cover(book, "md")}</a>
  <div class="row-body">
    <h3><a href="${attr(book.href)}">${esc(title)}</a>${book.series?.volumes ? ` <span class="badge">серія · ${count(book.series.volumes, "том", "томи", "томів")}</span>` : ""}</h3>
    <p class="by">${book.author ? authorLinks(book.author) : ""}${alt}</p>
    ${meta || entry ? `<p class="meta">${meta || entryMeta(entry)}</p>` : ""}
    ${noteLine(by, entry, book)}
    ${entry?.memo ? memoLine(entry.memo) : ""}
    ${sub ? `<p class="small muted">${sub}</p>` : ""}${extra}
  </div>
  ${action ? `<div class="row-act">${action}</div>` : ""}
</article>`;
}

// What readers think of a book in one line: «★★★★★ 5 · 1 читач».
function readersMeta(id) {
  const s = statsOf(id);
  if (!s.readers) return "";
  return `${stars(s.avg)}<span>${s.avg != null ? " · " : ""}${count(s.readers, "читач", "читачі", "читачів")}</span>`;
}

// A book in a grid: cover, title, author, readers' stars.
function card(book, { avg, extra = "", data = "", by = true } = {}) {
  const r = avg !== undefined ? avg : statsOf(book.id).avg;
  return `<article class="card"${data}>
  <a class="cover-link" href="${attr(book.href)}">${cover(book, "card")}</a>
  <h3><a href="${attr(book.href)}">${esc(book.title)}</a></h3>
  ${by && book.author ? `<p class="by">${esc(byline(book.author))}</p>` : ""}
  ${r != null ? `<p class="meta">${stars(r)}</p>` : ""}${extra}
</article>`;
}

// A small book in a sidebar: «Читали це, сподобалось і це».
function mini(book, size = "sm") {
  const r = statsOf(book.id).avg;
  return `<a class="mini" href="${attr(book.href)}">${cover(book, size)}<span><b>${esc(book.title)}</b>${book.author ? `<span class="by">${esc(byline(book.author))}</span>` : ""}${r != null ? `<span class="meta">${stars(r, { num: false })}</span>` : ""}</span></a>`;
}
const minis = (list, size) => (list.length ? `<div class="minis">${list.map((b) => mini(b, size)).join("")}</div>` : "");
// «Ще почитати» on a book's page (Max 2026-12-02): the books that readers' explanations in the reader talk about
// (server/readers.js → /api/reader-more), the catalog's with covers; the rest and the index only in the reader.
function moreBlock(m, readUrl = "") {
  if (!m?.books?.length) return "";
  const rest = m.extra ? `Ще ${m.extra}, яких немає на Chytai, і покажчик` : m.index ? "Покажчик імен і місць" : "";
  return `<section class="block" data-block="more-read">${label("Ще почитати", "з пояснень у Читалці Chytai")}<div class="minis near">${m.books.map((b) => mini(b)).join("")}</div>${rest ? `<p class="small muted">${rest} · <a href="${attr(readUrl || READER)}">у Читалці</a></p>` : ""}</section>`;
}

// «Читати паралельно» on a non-fiction book's page (Max 2026-12-28): the same event or question from another side, one
// line on why each is here; in place of «Також сподобалось» (parallel.js, the pass `parallel`).
const parallelBlock = (list) =>
  `<section class="block" id="parallel" data-block="parallel">${label("Читати паралельно")}<div class="minis par">${list.map(({ book, why }) => `<a class="mini" href="${attr(book.href)}">${cover(book, "sm")}<span><b>${esc(book.title)}</b>${book.author ? `<span class="by">${esc(byline(book.author))}</span>` : ""}<span class="why">${esc(why)}</span></span></a>`).join("")}</div></section>`;

// The «Читати паралельно» sets a book stands in (parallel.js within), as rows of «У списках»: a set is named by the book
// it was made for, then what else is there.
const inParallelBlock = (list) =>
  `<section class="block" data-block="in-parallel">${label("У добірках")}<div class="lists">${list
    .map(({ book, with: more }) => {
      const href = `${attr(book.href)}#parallel`;
      return `<div class="litem"><a href="${href}" tabindex="-1"><span class="stack">${[book, ...more].map((b) => cover(b, "md")).join("")}</span></a><span><a href="${href}"><b>${esc(book.title)}</b></a><span class="m">Читати паралельно: ${esc(more.map((b) => `«${nest(b.title.split(/[:.] /)[0])}»`).join(", "))}</span></span></div>`;
    })
    .join("")}</div></section>`;

// A reader's registration month: «з жовтня 2026» (Max, 2026-10-24).
const joined = (iso) => {
  const d = new Date(iso || "");
  return isNaN(d) ? "" : `з ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};

// When an entry changed, as people say it: «сьогодні», «вчора», «3 дні тому», «12 жовтня».
const MONTHS = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
function when(e) {
  const at = e.updated || e.added;
  if (!at) return e.status === "read" && e.year ? String(e.year) : "";
  const d = new Date(at.length === 10 ? `${at}T12:00:00Z` : at);
  // Calendar days in Kyiv, not 24-hour spans: a wish of Thursday evening is not «вчора» on Saturday afternoon,
  // next to Friday's line (Max 2026-12-06, two «хоче прочитати 4 книжки · вчора» one under the other).
  const kyiv = (x) => Date.parse(x.toLocaleDateString("en-CA", { timeZone: "Europe/Kyiv" }));
  const days = Math.round((kyiv(new Date()) - kyiv(d)) / 86400000);
  if (days < 1) return "сьогодні";
  if (days < 2) return "вчора";
  if (days < 7) return `${count(days, "день", "дні", "днів")} тому`;
  if (days < 14) return "тиждень тому";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ""}`;
}
// What the reader did, for the feed: «оцінка ★★★★», «читає», «хоче прочитати».
// «Читає» alone read like a habit; the feed says «читає зараз» (Max, 2026-10-22).
// «оцінила ★★★★» (Max 2026-12-30), «прочитала» / «прочитав» only in the form the reader chose in /settings (verbs.js), else neutral.
const did = (e, reader) => (e.rating != null ? `${verbPast(reader, "оціни", "оцінка")} ${stars(e.rating, { num: false })}` : e.status === "reading" ? "читає зараз" : e.status === "read" ? verbPast(reader, "прочита", VERB.read) : esc(VERB[e.status] || ""));

// ---- «Читаю зараз» ----
// A reader's status (Max, 2026-10-22): the book they have in hand, under their name. Set by hand, so it
// says how long it has been up: «з 12 жовтня». No comment line (Max: «спростимо, без коментарів»).
function since(day) {
  if (!day) return "";
  const d = new Date(`${day}T12:00:00Z`);
  const days = Math.floor((Date.now() - d) / 86400000);
  if (days < 1) return "з сьогодні";
  if (days < 2) return "з учора";
  return `з ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ""}`;
}
function nowBlock(now, { own = false } = {}) {
  if (!now || !now.books.length) return own ? `<p class="now-empty"><a class="text-link" href="/me/now">Що читаєте зараз?</a> <span class="muted">Поставте статус, його побачать на вашій сторінці.</span></p>` : "";
  // No date (Max, 2026-10-22); only a status up for two weeks or more says so by the heading.
  const [first] = now.books;
  const weeks = first.since ? Math.floor((Date.now() - new Date(`${first.since}T12:00:00Z`)) / (7 * 86400000)) : 0;
  const long = weeks >= 2 ? `<span class="now-age">вже ${count(weeks, "тиждень", "тижні", "тижнів")}</span>` : "";
  const books = now.books.map(({ book, entry: e }) => `<a class="now-book" href="${attr(book.href)}">${cover(book, "xs")}<span><b>${esc(book.title)}</b>${book.author ? `<span class="by">${esc(byline(book.author))}</span>` : ""}${e.status === "read" ? `<span class="meta">перечитує</span>` : ""}</span></a>`).join("");
  return `<div class="now">
  <p class="now-head"><span class="kicker">${own ? "Читаю зараз" : "Читає зараз"}</span>${long}${own ? `<a class="text-link small" href="/me/now">змінити</a>` : ""}</p>
  <div class="now-books">${books}</div>
</div>`;
}
// «Про мене» under the reader's name (about.js): their words and links; on one's own empty shelf an offer to write.
function aboutMe(about, { own = false } = {}) {
  const links = aboutLinks(about);
  if (!about?.text && !links.length) return own ? `<p class="now-empty"><a class="text-link" href="/settings#about">Розкажіть про себе</a> <span class="muted">Кілька слів і посилання на Threads, Telegram чи свій сайт.</span></p>` : "";
  const row = [...links.map(([l, href]) => `<a target="_blank" rel="nofollow ugc noopener" href="${attr(href)}">${esc(l)}</a>`), own ? `<a class="text-link small" href="/settings#about">змінити</a>` : ""].filter(Boolean).join("");
  return `<div class="about-me" id="about">${about.text ? `<p>${esc(about.text)}</p>` : ""}${row ? `<p class="about-links">${row}</p>` : ""}</div>`;
}
// One short line for lists of readers (/community): «зараз читає Цирцея, The Road».
const nowLine = (now) => (now?.books.length ? `<p class="now-line"><span class="muted">зараз читає</span> ${now.books.map(({ book }) => `<a href="${attr(book.href)}">${esc(book.title)}</a>`).join(", ")}</p>` : "");

// «Корисно» in the author's line of a reader's note, only on the book page, where the note can be read whole
// (notelikes.js; Max 2026-12-29, variant А): the number after the first vote. A guest's leads to the sign-in; one's own
// note shows only the number. Works without the script; app.js sends it in the background.
const THUMB = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10.5V20M7 10.5l4.2-7a2.3 2.3 0 0 1 2.3 2.7l-.6 3.3h5.6a2 2 0 0 1 2 2.4l-1.3 6.5a2 2 0 0 1-2 1.6H7M7 10.5H3.5V20H7"/></svg>`;
function helpful(like, user, back) {
  if (!like) return "";
  const inner = `${THUMB}<span>Корисно<span data-n>${like.n ? ` · ${like.n}` : ""}</span></span>`;
  if (like.own) return like.n ? `<span class="helpful own">${inner}</span>` : "";
  if (!user) return `<a class="btn helpful" rel="nofollow" href="/login?next=${encodeURIComponent(back)}">${inner}</a>`;
  return `<form class="helpful-form" method="post" action="/api/note-like/${encodeURIComponent(like.who)}/${encodeURIComponent(like.book)}"><button class="btn helpful" aria-pressed="${like.mine}">${inner}</button></form>`;
}

// One line of the activity feed. `wide` is the /community layout (who first, then the book).
// A line for several volumes of a series (social.feed folds them) is named by the series: «Dungeon Crawler
// Carl · серія, 8 книг».
function feedRow({ reader, book, entry: e, series = null, shelf = null }, { wide = false, followed = null } = {}) {
  const t = when(e);
  // A shelf brought in one go (social.feed `shelves`): «Oleksandr +190 книжок на полиці · вчора» («додав 190 книжок»
  // only when the reader chose the form in /settings, Max 2026-12-29) and a few of its covers, in the look of the other lines
  // (Max, 2026-11-02: no heading), and after them a
  // tile «+185 →» to the shelf, as tapping the name is not obvious. A reader's rows of one day with one status
  // look the same: «Oleh хоче прочитати 6 книжок · сьогодні», «Oleh прочитано 40 книжок · сьогодні».
  // A day of ratings (Max 2026-12-22): «оцінено 19 книжок», the best rated first, no stars under the covers. A day's
  // line leads to that tab of the shelf (?shelf=read), an import's to the whole shelf.
  const tab = shelf && ["read", "reading", "want"].includes(shelf.status) ? `${reader.href}?shelf=${shelf.status}` : reader.href;
  // All of them 4 or more: «19 книжок з оцінкою 4+» (Max 2026-12-22), else «оцінено 19 книжок».
  const high = shelf?.rated && shelf.low >= 4;
  const rated = verbPast(reader, "оціни", "");
  const verb = shelf && (shelf.rated ? rated || "оцінено" : shelf.status === "reading" ? "читає зараз" : shelf.status === "read" ? verbPast(reader, "прочита", VERB.read) : VERB[shelf.status] || verbPast(reader, "дода", ""));
  if (shelf) return `<article class="feed-row shelf-row${wide ? " wide" : ""}${followed?.has(reader.id) ? " followed" : ""}" data-rating="${shelf.best ?? ""}">
  <div><span class="who"><a href="${attr(reader.href)}"><b>${esc(reader.name)}</b></a> ${high ? (rated ? `${rated} <a href="${attr(tab)}">${booksAcc(shelf.n)}</a> на 4+` : `<a href="${attr(tab)}">${books(shelf.n)}</a> з оцінкою 4+`) : verb ? `${esc(verb)} <a href="${attr(tab)}">${booksAcc(shelf.n)}</a>` :`<a href="${attr(reader.href)}">+${books(shelf.n)}</a> на полиці`}${t ? ` · ${esc(t)}` : ""}</span>
  <p class="shelf-covers">${shelf.books.map((b) => `<a href="${attr(b.href)}" title="${attr(b.title)}">${cover(b, "feed")}</a>`).join("")}${shelf.n > shelf.books.length ? `<a class="cover feed shelf-more" href="${attr(tab)}" aria-label="Уся полиця"><span>+${shelf.n - shelf.books.length}</span><span>→</span></a>` : ""}</p></div>
</article>`;
  const who = `<span class="who"><a href="${attr(reader.href)}"><b>${esc(reader.name)}</b></a> ${did(e, reader)}${t ? ` · ${esc(t)}` : ""}</span>`;
  const title = `<a class="title" href="${attr(book.href)}">${esc(series ? series.name : book.title)}${series ? ` <span class="badge">серія · ${books(series.books.length)}</span>` : ""}</a>`;
  return `<article class="feed-row${wide ? " wide" : ""}${e.note ? " noted" : ""}${followed?.has(reader.id) ? " followed" : ""}" data-rating="${e.rating ?? ""}">
  <a class="cover-link" href="${attr(book.href)}">${cover(book, wide ? "feed" : "xs")}</a>
  <div>${wide ? `${who}${title}${book.author ? `<span class="by">${esc(byline(book.author))}</span>` : ""}` : `${title}${who}`}${noteLine(reader.href, e, book)}</div>
</article>`;
}
const feedList = (items, opts) => (items.length ? `<div class="feed">${items.map((it) => feedRow(it, opts)).join("")}</div>` : `<p class="muted">Поки тихо.</p>`);

// Page head: a green label, the title, a line under it; an action on the right.
const pageHead = ({ crumbs = "", kicker = "", title, sub = "", action = "", lead = "", about = "", extra = "" }) => `
<section class="page-head">
  <div>
    ${crumbs ? `<p class="crumbs">${crumbs}</p>` : ""}
    ${kicker ? `<p class="kicker">${kicker}</p>` : ""}
    <h1>${title}</h1>
    ${lead ? `<p class="lead">${lead}</p>` : ""}
    ${about}
    ${sub ? `<p class="sub">${sub}</p>` : ""}
    ${extra}
  </div>
  ${action ? `<div class="head-act">${action}</div>` : ""}
</section>`;

// ---- home (/) ----

// «Що почитати?»: the search, a random well rated book, the feed, recommendations, new books.
// Libraries with open catalogs: each book page says whether a copy is on their shelves now.
function librariesBlock(libraries) {
  if (!libraries.length) return "";
  return `<section class="libraries">
  ${label("Бібліотеки", "на сторінці книжки видно, чи є вона на полиці")}
  <div class="lib-list">${libraries.map((l) => `<a href="${attr(l.home || l.base)}" target="_blank" rel="noopener"><b>${esc(l.name)} ↗</b><span>${esc(l.city)}</span></a>`).join("")}</div>
</section>`;
}

// ---- book (/book/:id) ----

// Schema.org for the book page: the work with its rating and readers' notes as reviews (they are public
// on the page already; structured data lets Google show the stars and lets AI search quote them).
function bookLd(book, shelf, s, readers) {
  const { splitAuthors } = require("./authors");
  const isbn = book.isbn || (book.editions || []).map((e) => e.isbn).find(Boolean) || "";
  const ld = {
    "@context": "https://schema.org",
    "@type": "Book",
    name: book.title,
    url: ORIGIN + book.href,
    ...(book.altTitle ? { alternateName: book.altTitle } : {}),
    ...(book.author ? { author: splitAuthors(book.author).map((n) => ({ "@type": "Person", name: n, ...(authorHref(n) ? { url: ORIGIN + authorHref(n) } : {}) })) } : {}),
    ...(isbn ? { isbn } : {}),
    ...(isUk(book) ? { inLanguage: "uk" } : {}),
    ...(book.cover ? { image: abs(book.cover) } : {}),
    ...(book.published ? { datePublished: String(book.published) } : {}),
    ...(book.pages ? { numberOfPages: book.pages } : {}),
    ...(shelf ? { publisher: { "@type": "Organization", name: shelf.name } } : {}),
    ...(book.blurb ? { description: book.blurb.replace(/\s+/g, " ").slice(0, 500) } : {}),
  };
  if (s.avg != null && s.rated) ld.aggregateRating = { "@type": "AggregateRating", ratingValue: s.avg, ratingCount: s.rated, bestRating: 5, worstRating: 1 };
  const reviews = readers.filter((r) => r.entry.note).slice(0, 5).map((r) => ({ "@type": "Review", author: { "@type": "Person", name: r.name, url: ORIGIN + r.href.replace(/#.*$/, "") }, reviewBody: stripMd(r.entry.note).slice(0, 1000), ...(r.entry.rating != null ? { reviewRating: { "@type": "Rating", ratingValue: r.entry.rating, bestRating: 5, worstRating: 1 } } : {}) }));
  if (reviews.length) ld.review = reviews;
  return ld;
}

// The book, the reader's own buttons, where to get it, what readers said, what it is about.
// «Додати» next to «Українською: «…», у каталогах поки немає» (Max, 2026-10-23: «залишити той блок … а поруч
// зробити лінк Додати який відкриває форму»): a signed-in reader tells us the translation is out there; the
// address of its page is optional, without it we look ourselves (ukfind.js). `state`: ask | searching | none.
function ukLine(book, state) {
  const line = book.ukTitle ? `Українською: «${esc(nest(book.ukTitle))}», у каталогах поки немає` : "Українського перекладу в каталогах поки немає";
  // The search takes a minute or so: the page looks again by itself, staying at this block.
  if (state === "searching") return `${line} · шукаю…<script>setTimeout(() => location.reload(), 20000)</script>`;
  return state ? `${line} · <button type="button" class="text-link small" onclick="var f=document.getElementById('uk');f.hidden=!f.hidden;if(!f.hidden)f.querySelector('input').select()">Додати</button>` : line;
}
function ukForm(book, state, error) {
  if (!state || state === "searching") return "";
  return `<form method="post" action="/api/book/${attr(encodeURIComponent(book.id))}/uk-hint" class="edition-form" id="uk"${error ? "" : " hidden"}>
  <p class="small muted">${state === "none" ? "Ми вже шукали і не знайшли. " : ""}Напишіть українську назву або вставте посилання на сторінку книжки в магазині чи у видавництва.</p>
  ${error ? `<p class="error small">${esc(error)}</p>` : ""}
  <div class="edition-row"><input name="q" value="${attr(book.ukTitle || "")}" placeholder="Назва або посилання" autocomplete="off"><button class="btn">Шукати</button></div>
</form>`;
}

// How long the book takes to read (Max, 2026-10-23: «просто загально 9 годин»): about 50 pages an hour.
// Hidden since 2026-10-25 (Max: «Не зайшло мені»); flip READING_TIME to bring it back.
const READING_TIME = false;
function readingTime(pages) {
  if (!READING_TIME || !(pages > 0)) return "";
  const h = Math.round(pages / 50);
  return h < 1 ? "≈ 1 година читання" : `≈ ${count(h, "година", "години", "годин")} читання`;
}

// The awards the book won, a line under the rating, and «Про автора» (Wikidata, authors.aboutNow()).
const awardsLine = (awards) => (awards.length ? `<p class="awards"><span>Нагороди:</span> ${awards.slice(0, 4).map((a) => `${esc(a.name)}${a.year ? ` <span>${a.year}</span>` : ""}`).join(" · ")}</p>` : "");
function authorBlock(a) {
  if (!a || !(a.desc || a.born)) return "";
  const years = a.born ? (a.died ? `${a.born}–${a.died}` : `нар. ${a.born}`) : "";
  const desc = a.desc ? cap(a.desc) : "";
  const img = a.image ? `<img class="author-photo" src="${attr(a.image.replace(/^http:/, "https:"))}?width=160" alt="" loading="lazy">` : "";
  return `<section class="block author-about" data-block="author-about">
  ${label("Про автора")}
  <div class="author-card">${img}<div>
    <p class="author-name"><a href="${attr(a.href)}">${esc(a.name)}</a>${years ? ` <span class="muted">${years}</span>` : ""}</p>
    ${desc ? `<p>${esc(desc)}</p>` : ""}
    <p class="small muted">${a.books > 1 ? `<a class="text-link" href="${attr(a.href)}">${books(a.books)} на Chytai</a>` : ""}${a.books > 1 && a.wiki ? " · " : ""}${a.wiki ? `<a class="text-link" href="${attr(a.wiki)}" target="_blank" rel="noopener">Вікіпедія ↗</a>` : ""}</p>
  </div></div>
</section>`;
}

function bookPage({ og = "", thin = false, places = null, club = [], ukrlib = null, sluhay = null, bookflow = null,inGenre = null, fresh = null, pick = null, awards = [], authorInfo = null, lists = [], myLists = null, book, entry, now = false, user, shelf, inLibrary = new Map(), readers = [], also = [], alsoTitle = "Також сподобалось", writings = [], reviewError = "", editionError = "", ukAsk = null, readUrl = "", freeRead = false, freeFile = false, advice = null, overview = null, overviewVote = null, moreRead = null, parallel = null, inParallel = null, event = null, publisher = null, quiz = null }) {
  const s = statsOf(book.id);
  // A book in Russian stays on its reader's shelf, and its page shows no «Про книжку» and no side blocks
  // (Max 2026-10-23): nothing that would lead people to it or on from it.
  const ru = require("./store").isRussian(book);
  // The genre leads to its page (/genre/biohrafii; Max 2026-10-23), when it is one of ours.
  // Two of them when the book has two (Max, 2026-10-23: Atomic Habits is «Психологія» and «Саморозвиток»).
  const main = require("./store").mainGenres(book.tags);
  const other = main.length ? "" : book.tags?.find((t) => t !== "українською");
  const kicker = [...main.map((g) => `<a href="/genre/${attr(genreSlug(g))}">${esc(cap(g))}</a>`), other ? esc(cap(other)) : "", isUk(book) ? "Українською" : ru ? "Російською" : esc(cap(LANG_ADV[String(book.language || "").toLowerCase()] || ""))].filter(Boolean).join(" · ");
  const sub = [esc(readableAlt(book.altTitle)), book.author ? `<span class="authors">${authorLinks(book.author)}</span>` : "", book.published ? String(book.published) : "", book.pages ? `${book.pages} с.` : "", readingTime(book.pages)].filter(Boolean).join(" · ");
  // «Дочитали 12, покинули 3» was here until 2026-10-26 (Max: «Оцінка і є оцінка»).
  const bits = [s.avg != null ? `${stars(s.avg, { num: false })} <b>${uk(s.avg.toFixed(1))}</b> від ${count(s.rated, "читача", "читачів", "читачів")}` : "", s.want ? `${s.want} ${plural(s.want, "хоче", "хочуть", "хочуть")} прочитати` : ""].filter(Boolean);
  const score = bits.length ? `<p class="score">${bits.join(" · ")}</p>` : "";
  const body = `
<div class="split">
  <div>
    <article class="book-top">
      <div class="book-cover">${cover(book, "xl")}</div>
      <div class="book-main">
        ${publisher?.shelf ? `<p class="crumbs"><a href="/publishers/${attr(publisher.shelf.id)}">${esc(publisher.shelf.name)}</a></p>` : publisher?.name ? `<p class="crumbs">${esc(publisher.name)}</p>` : ""}
        ${kicker ? `<p class="kicker" data-block="kicker">${kicker}</p>` : ""}
        <h1>${esc(book.title)}</h1>
        ${sub ? `<p class="book-by" data-block="byline">${sub}</p>` : ""}
        ${score}
        ${awardsLine(awards)}
        ${ru ? "" : eventLine(event)}
        ${ru ? "" : quizEntry(quiz)}
        ${twins(book)}
        ${!user && !freeRead ? "" : mine(book, entry, user, now, readUrl && freeRead ? goRead(book) : readUrl)}
        ${where(book, ukrlib, sluhay, bookflow, places)}
        ${user?.owner ? `<p class="book-tools small">${ownerItems(book, user)}</p>` : ""}
      </div>
    </article>
    ${series(book, inLibrary)}
    ${cycle(book, inLibrary, user)}
    ${bookReaders(readers, book, user)}
    ${moreRead && !ru ? moreBlock(moreRead, readUrl) : ""}
    ${/* No block when the club has no topic about the book (Max 2026-11-27, bot №90). */ ru || !club.length ? "" : `<section class="block" data-block="club">${label("Клуб Chytai")}<div class="club-topics">${club.map((t) => clubRow(t, { book: false })).join("")}</div></section>`}
    ${lists.length ? `<section class="block" data-block="lists">${label("У списках", `<a href="/lists">усі списки</a>`)}<div class="lists">${lists.map(listLine).join("")}</div></section>` : ""}
    ${adviceBlock(book, advice)}
    ${SHOW_REVIEWS && (writings.length || user) ? `<section class="block" id="writings">
      ${label("Огляди")}
      ${writings.length ? writingsList(writings, book, user) : ""}
      ${user ? addWriting(book, reviewError) : ""}
    </section>` : ""}
    ${ru ? "" : aboutBlock(book, shelf, ukAsk, editionError)}
    ${ru ? "" : reviewsBlock(book, overview, user, overviewVote)}
    ${ru ? "" : parallel ? parallelBlock(parallel) : inParallel ? inParallelBlock(inParallel) : ""}
    ${authorBlock(authorInfo)}
  </div>
  <aside>
    ${ru ? "" : `${also.length && !(fresh && alsoTitle === "Новинки видавництв") ? `<div data-block="also">${label(alsoTitle)}${minis(also)}</div>` : ""}
    ${inGenre ? `<div data-block="in-genre">${label(`Ще в жанрі «${esc(nest(cap(inGenre.genre)))}»`, `<a href="/genre/${attr(genreSlug(inGenre.genre))}">усі</a>`)}${minis(inGenre.books)}</div>` : ""}
    ${fresh ? `<div data-block="fresh">${label(`Нове · ${esc(fresh.shelf.name)}`, `<a href="/publishers/${attr(fresh.shelf.id)}">усе</a>`)}${minis(fresh.books)}</div>` : ""}
    ${pick ? `<div data-block="pick">${label("Книжка навмання", "оцінка 4,5+")}${feedList([pick])}</div>` : ""}`}
  </aside>
</div>
${myLists ? listsDialog(book, myLists) : ""}`;
  const description = [book.author, book.blurb?.replace(/\s+/g, " ") || stripMd(readers.find((r) => r.entry.note)?.entry.note || "")].filter(Boolean).join(". ");
  return layout({ title: book.title, body, user, path: "/book", description, canonical: book.href, image: abs(book.cover || ""), og, type: "book", noindex: thin || require("./store").isRussian(book), jsonld: bookLd(book, shelf, s, readers) });
}

// «Огляди» are hidden on book pages for now (Max, 2026-10-23); /admin/reviews, the API and the data stay.
// Admin menu: four tabs, each with its own few pages under it (Max, 2026-10-28: 18 links in a row were «каша»).
// One row (Max, 2026-10-28): the open tab's pages sit right after the tabs, «Трафік» is a tab of its own.
// The catalog's queues (dupes, volumes, translations…) open from /admin/catalog, not from the menu.
// No «Читалка» tab (Max 2026-12-16): the reader's own «Адмінка» opens from Огляд's reader tiles.
const ADMIN_TABS = [
  ["Огляд", [["/admin", "Огляд"]], /^\/admin\/activity$/],
  ["Трафік", [["/admin/traffic", "Трафік"], ["/admin/threads", "Threads"]]],
  ["Читачі", [["/admin/readers", "Усі читачі"], ["/admin/retention", "Утримання"], ["/admin/comments", "Коментарі"], ["/admin/digest", "Дайджест"]]],
  ["Події", [["/admin/events", "Події"]]],
  // «Каталог» holds the old «Система» too (Max, 2026-11-17).
  ["Каталог", [["/admin/catalog", "Каталог"], ["/admin/jobs", "Задачі"], ["/admin/speed", "Швидкість"]], /^\/admin\/(catalog|shelves|overviews|dupes|translations|volumes|russian|ukfind|readeat|free|ai\/|book\/|reviews)|-trial$/],
];
const adminNav = () => `<nav class="admin-nav">${ADMIN_TABS.map(([name, links, more]) => `<div class="admin-tab" data-paths="${links.map(([h]) => h).join(" ")}"${more ? ` data-more="${attr(more.source)}"` : ""}><a href="${links[0][0]}">${name}</a>${links.length > 1 ? `<span class="admin-sub">${links.map(([h, n]) => `<a href="${h}">${n}</a>`).join("")}</span>` : ""}</div>`).join("")}</nav>
<script>(() => { const p = location.pathname; for (const t of document.querySelectorAll(".admin-tab")) { if (t.dataset.paths.split(" ").includes(p) || (t.dataset.more && new RegExp(t.dataset.more).test(p))) { t.classList.add("on"); for (const a of t.querySelectorAll(".admin-sub a")) if (a.getAttribute("href") === p) a.classList.add("on"); } } })();</script>`;

// For guests, at the bottom of the pages people land on from a search engine: what the site is and a way in
// (Max, 2026-10-27, variant B of three). Its words are ABOUT's (2026-11-26); on the home page it is on top instead
// (readPage). Not search, sign-in, settings or a form (`join: false`, /calendar/add). On book pages the «Хочу
// прочитати» block itself is not shown to guests. /calendar and /ask since 2026-11-30 (Max: «на
// івентах немає? глянь інші сторінки теж»); not /updates or /market (Max, same day).
const JOIN_PATHS = new Set(["/book", "/author", "/genre", "/publishers", "/@", "/lists", "/community", "/club", "/calendar", "/ask", "/diary"]);
const joinBand = (back) => aboutBand(back);
const SHOW_REVIEWS = false;
// «AI-рекомендація» (advice.js): Claude's take on the book for this reader, by their own shelf, on a click.
// A guest sees why to sign in, a reader with an empty shelf why to add books, a kept answer shows at once.
function adviceHtml(a) {
  return `<div class="advice-text">${ugc.parse(a.text).replace(/<a href="http/g, '<a target="_blank" rel="noopener" href="http')}</div>
<p class="small muted">Claude, за вашою полицею · ${writingDate(a.created.slice(0, 10))} · <button class="text-link small" data-ask="advice" data-again>Спитати ще раз</button></p>`;
}
// The per-reader «AI-рекомендація» came off the page the same day (Max, 2026-10-23: «AI-рекомендація
// викидаємо»); advice.js, /api/advice and the kept answers stay, in case it comes back.
const SHOW_ADVICE = false;
function adviceBlock(book, a) {
  if (!a || !SHOW_ADVICE) return "";
  // One dotted link in every state (Max, 2026-10-23): a guest's goes to sign in, an empty shelf's to «Додати».
  const inner =
    a.kind === "guest" ? `<p class="advice-ask"><a class="text-link" rel="nofollow" href="/login?next=${attr(encodeURIComponent(book.href))}">Чи варто мені читати?</a></p>`
    : a.kind === "empty" ? `<p class="advice-ask"><a class="text-link" href="/add">Додайте прочитане, і Claude скаже, чи варто</a></p>`
    : a.kind === "kept" ? adviceHtml(a)
    : `<p class="advice-ask"><button class="text-link" data-ask="advice">Чи варто мені читати?</button></p>`;
  return `<section class="block advice" id="advice" data-block="advice" data-book="${attr(book.id)}">
      ${label("AI-рекомендація")}
      <div class="advice-body">${inner}</div>
    </section>`;
}
// «Що пишуть в інтернеті» (advice.js overview): one summary per book from the web, the same for everyone.
// Open to all since 2026-10-23 (Max: «це треба викочувати на всіх»): any signed-in reader can make it,
// a guest sees it once made; only the owner can redo one.
const OVERVIEW_PUBLIC = true;
// Under the text, for a signed-in reader, two words on the overview itself (Max, 2026-10-23: praise or
// complain); `vote` is the reader's own, 1 or -1, and the chosen one stays marked.
// On the page the text starts folded to three lines with «Читати далі» (Max, 2026-10-23: «для захисту
// від спойлерів»); the one a reader just asked for comes whole.
function overviewHtml(o, user, vote = null, { folded = false } = {}) {
  // The actions (vote, complain, the owner's «Оновити») stay hidden while the text is folded (Max, 2026-10-23).
  // The 🤩 🙂 🙁 faces of 2026-10-23 came off on 2026-10-25 (Max: «давай приберемо і Як вам цей опис?»); the
  // votes table and API stay. Only the owner's «Оновити» remains under the text.
  const votes = user?.owner ? `<span class="advice-acts"> · <button class="text-link small" data-ask="overview" data-again>Оновити</button></span>` : "";
  return `<div class="advice-text${folded ? " folded" : ""}">${ugc.parse(o.text).replace(/<a href="http/g, '<a target="_blank" rel="noopener" href="http')}</div>
${folded ? `<p class="advice-more"><button class="text-link" data-unfold>Читати далі</button></p>` : ""}<p class="small muted">Claude, за відгуками в інтернеті · ${writingDate(o.created.slice(0, 10))}${votes}</p>`;
}
// «Про книжку»: the publisher's or shop's description, the Ukrainian edition line and the «Додати» form.
// (2026-10-23 the overview lived in here instead of the blurb; 2026-10-25 Max moved it to «Що кажуть про книжку» below.)
function aboutBlock(book, shelf, ukAsk, editionError) {
  if (!book.blurb && !book.ukTitle && !book.origTitle && !ukAsk) return "";
  const blurb = book.blurb ? `<div class="about">${book.blurb.split(/\n\n+/).map((t) => `<p>${esc(t)}</p>`).join("")}</div>` : "";
  const blurbSource = book.blurb && !book.edited?.blurb ? `<p class="small muted">${book.blurbSource ? `Опис: ${esc(book.blurbSource)}` : `Опис з сайту ${esc(shelf ? shelf.name : book.source)}`}</p>` : "";
  const uk = book.ukTitle || ukAsk ? `<p class="small muted uk-line">${ukLine(book, ukAsk)}</p>` : "";
  // The original Haiku named for a Ukrainian book while no catalog has it (store.aiOrigs).
  const orig = book.origTitle ? `<p class="small muted uk-line">Оригінал: «${esc(nest(book.origTitle))}»${book.origAuthor ? `, ${esc(book.origAuthor)}` : ""}</p>` : "";
  return `<section class="block" id="about" data-block="about">
      ${label("Про книжку")}
      ${blurb}${blurbSource}
      ${uk}${orig}
      ${ukForm(book, ukAsk, editionError)}
    </section>`;
}
// «Що кажуть про книжку» (heading since 2026-10-25 13:50, was «Відгуки»; Max, 2026-10-25: «повернемо блок Про книжку з описом видавництв, а наш ai-overview поставимо після
// нього»): Claude's overview of the reception as its own block after «Про книжку», folded; a signed-in reader
// can ask for one where there is none yet.
function reviewsBlock(book, o, user, vote) {
  const canSee = o && (OVERVIEW_PUBLIC || user?.owner);
  const canAsk = !canSee && user && (OVERVIEW_PUBLIC || user.owner);
  if (!canSee && !canAsk) return "";
  const inner = canSee ? overviewHtml(o, user, vote, { folded: true }) : `<p class="advice-ask"><button class="text-link" data-ask="overview">Що кажуть про цю книжку?</button></p>`;
  return `<section class="block advice" id="reviews" data-block="reviews" data-book="${attr(book.id)}">
      ${label("Що кажуть про книжку")}
      <div class="advice-body">${inner}</div>
    </section>`;
}
// «Огляди» (reviews.js): three links, the rest under «Ще N»; the owner, or the reader who added it, can take one off.
function writingsList(writings, book, user) {
  const line = (w) => writingLine(w, user && (user.owner || w.by === user.id) ? `<span class="writing-tools">${reviewForm("/api/reviews/remove", { work: book.id, url: w.url }, "Прибрати зі сторінки")}</span>` : "");
  const rest = writings.slice(3);
  return `<div class="others">${writings.slice(0, 3).map(line).join("")}${rest.length ? `<details class="more-writings"><summary>Ще ${rest.length}</summary>${rest.map(line).join("")}</details>` : ""}</div>`;
}
// «+ Додати огляд» under the links, for any signed-in reader (Max, 2026-10-22), like «Додати книжку».
function addWriting(book, error) {
  return `<details class="add-writing"${error ? " open" : ""}><summary class="text-link">+ Додати огляд чи відео</summary>
<form class="form review-add" method="post" action="/api/reviews/add"><input type="hidden" name="book" value="${attr(book.id)}"><input type="hidden" name="back" value="book">
  <label>Посилання на огляд чи відео про цю книжку<input name="url" type="url" required placeholder="https://…"></label>
  <label>Коли вийшов огляд<input name="date" type="date"><span class="hint">Можна не заповнювати: тоді дата зі сторінки огляду, якщо вона там є.</span></label>
  ${error ? `<p class="error">${esc(error)}</p>` : ""}
  <button class="btn primary">Додати</button>
</form></details>`;
}
const reviewForm = (action, fields, text, cls = "text-link") => `<form method="post" action="${action}">${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${attr(v)}">`).join("")}<button class="${cls}">${text}</button></form>`;
// A review or a video about the book: its title, where, when and its first sentence.
const WRITING_KIND = { youtube: "відео", site: "" };
const writingDate = (date) => {
  const d = date ? new Date(`${date}T12:00:00Z`) : null;
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ""}` : "";
};
function writingLine(w, tools = "") {
  const where = [w.source, WRITING_KIND[w.kind], writingDate(w.date)].filter(Boolean).join(" · ");
  return `<div class="writing"><a href="${attr(w.url)}" target="_blank" rel="noopener">${esc(w.title)}</a><span class="muted">${esc(where)}</span>${w.quote ? `<span class="writing-quote">${esc(w.quote)}</span>` : ""}${tools}</div>`;
}

// The owner's form for reviews (/admin/reviews): a link and its book, and every link added so far.
function reviewsAdminPage({ user, list, error = "", done = null }) {
  const body = `<div class="admin reviews-admin"><h1>Огляди</h1>
${done ? `<p class="flash">Додано до <a href="${attr(done.href)}">«${esc(nest(done.title))}»</a>.</p>` : ""}
<form class="form review-add" method="post" action="/api/reviews/add">
  <label>Посилання на огляд чи відео<input name="url" type="url" required placeholder="https://…"></label>
  <label>Книжка: назва або посилання на її сторінку<input name="book" required placeholder="Інтернат Жадан або https://chytai.org.ua/book/…"></label>
  <label>Коли вийшов огляд<input name="date" type="date"><span class="hint">Можна не заповнювати: тоді дата зі сторінки огляду, якщо вона там є.</span></label>
  ${error ? `<p class="error">${esc(error)}</p>` : ""}
  <button class="btn primary">Додати</button>
</form>
${list.length ? `<h2>Додано: ${list.length}</h2>
<div class="others">${list.map((w) => writingLine(w, `<span class="queue-book"><a href="${attr(w.book.href || "")}">${esc(w.book.title)}</a> <span class="muted">${esc(w.book.author || "")}</span>${w.adder && !w.adder.owner ? ` <span class="muted">· додав(ла) <a href="${attr(w.adder.href)}">${esc(w.adder.name)}</a></span>` : ""}</span><span class="writing-tools"><form method="post" action="/api/reviews/date" class="review-date"><input type="hidden" name="url" value="${attr(w.url)}"><input type="date" name="date" value="${attr(w.date || "")}"><button class="text-link">Зберегти дату</button></form>${reviewForm("/api/reviews/remove", { work: w.book.id, url: w.url, back: "admin" }, "Прибрати")}</span>`)).join("")}</div>` : ""}
</div>`;
  return layout({ title: "Огляди", user, path: "/admin", body, noindex: true });
}

// /admin/ukfind: our own search for Ukrainian editions (ukfind.js), run by hand for now.
function ukFindPage({ user, candidates, list, running, enabled }) {
  const found = list.filter((r) => r.status === "found").length;
  const cost = list.reduce((a, r) => a + r.input_tokens * 1e-6 + r.output_tokens * 5e-6 + r.searches * 0.01, 0);
  const st = { found: "знайшли", none: "не знайшли", error: "помилка" };
  const body = `<div class="admin"><p class="crumbs"><a href="/admin/catalog">Каталог</a></p>
<h1>Українські видання</h1>
<p class="lead">Книжки, для яких Вікідані знають український переклад, а каталоги його не мають. Claude шукає сторінку видання в магазині чи у видавництва, і знайдене стає парою «Оригінал / Українською».</p>
<p>Чекають пошуку: <b>${candidates}</b> · перевірено: ${list.length} · знайшли: ${found} · ≈ $${cost.toFixed(2)}${list.length ? ` (≈ $${(cost / list.length).toFixed(3)} за книжку)` : ""}</p>
${!enabled ? `<p class="error">Немає ANTHROPIC_API_KEY.</p>` : running ? `<p class="flash">Шукаю… Оновіть сторінку за хвилину.</p>` : `<form method="post" action="/admin/ukfind" class="form"><label>Скільки книжок<input name="n" type="number" min="1" max="20" value="5"></label><label>Або конкретні книжки (посилання чи id через пробіл)<input name="ids" placeholder="https://chytai.org.ua/book/the-selfish-gene"></label><button class="btn primary">Шукати</button></form>`}
${list.length ? `<table class="readers"><tr><th>Книжка</th><th>Результат</th><th>Сторінка</th><th>Коли</th></tr>${list.map((r) => `<tr><td><a href="${attr(r.book.href || "")}">${esc(r.book.title)}</a></td><td>${st[r.status] || r.status}${r.edition ? `: <a href="${attr(r.edition.href)}">${esc(r.edition.title)}</a>` : ""}${r.note ? `<br><span class="small muted">${esc(r.note)}</span>` : ""}</td><td>${r.url ? `<a href="${attr(r.url)}" target="_blank" rel="noopener">${esc(new URL(r.url).hostname.replace(/^www\./, ""))}</a>` : ""}</td><td class="small muted">${esc(r.created.slice(0, 16).replace("T", " "))}</td></tr>`).join("")}</table>` : ""}
</div>`;
  return layout({ title: "Українські видання", user, path: "/admin", body, noindex: true });
}

// /admin/readeat: Readeat as a source of details for the readers' own books (readeat.js). A trial shows what it
// would fill and writes nothing; «Увімкнути» lets the weekly pass, imports and ukfind use it.
function readeatPage({ user, on, waiting, trial, log }) {
  const what = (p) => [p.cover ? "обкладинка" : "", p.isbns ? "ISBN" : "", p.published ? `рік ${p.published}` : "", p.pages ? `${p.pages} с.` : "", p.language ? p.language : "", p.altTitle ? `оригінал «${p.altTitle}»` : "", p.blurb ? "опис" : "", p.links ? "посилання" : ""].filter(Boolean).join(", ");
  const row = (r) => `<tr><td><a href="${attr(r.book.href || `/book/${r.book.id}`)}">${esc(r.book.title)}</a><br><span class="small muted">${esc(r.book.author || "")}</span></td>
<td>${r.info ? `<div style="display:flex;gap:.6em;align-items:flex-start">${r.info.cover ? `<img src="${attr(r.info.cover)}" alt="" style="width:48px;height:auto;border-radius:3px">` : ""}<span><a href="${attr(r.info.url)}" target="_blank" rel="noopener">${esc(r.info.title)}</a><br><span class="small muted">${esc([r.info.author, r.info.publisher, r.info.published, r.info.translator ? `пер. ${r.info.translator}` : ""].filter(Boolean).join(" · "))}</span>${r.info.blurb ? `<br><span class="small">${esc(r.info.blurb.slice(0, 220))}${r.info.blurb.length > 220 ? "…" : ""}</span>` : ""}</span></div>` : `<span class="muted">${r.error ? `помилка: ${esc(r.error)}` : "не знайшли"}</span>`}</td>
<td class="small">${r.info ? esc(what(r.patch)) || "нічого нового" : ""}</td></tr>`;
  const found = trial?.rows ? trial.rows.filter((r) => r.info).length : 0;
  const body = `<div class="admin"><p class="crumbs"><a href="/admin/catalog">Каталог</a></p>
<h1>Readeat</h1>
<p class="lead">Readeat як джерело даних для книжок читачів, набраних українською: обкладинка українського видання, ISBN, рік, сторінки, опис, назва оригіналу і посилання. Також перший, безкоштовний крок пошуку українських видань (<a class="text-link" href="/admin/ukfind">/admin/ukfind</a>). Російськомовні видання не беремо.</p>
<p>Зараз: <b>${on ? "увімкнено" : "вимкнено"}</b> · книжок, яким чогось бракує: ${waiting}${log ? `<br><span class="small muted">${esc(log)}</span>` : ""}</p>
<form method="post" action="/admin/readeat" class="form"><button class="btn ${on ? "ghost" : "primary"}" name="on" value="${on ? "0" : "1"}">${on ? "Вимкнути" : "Увімкнути"}</button></form>
<h2>Пробний прогін</h2>
<p class="muted">Нічого не записує, лише показує, що заповнив би.</p>
${trial?.running ? `<p class="flash">Шукаю… Оновіть сторінку за хвилину.</p>` : `<form method="post" action="/admin/readeat" class="form"><label>Скільки книжок<input name="n" type="number" min="1" max="30" value="10"></label><label>Або конкретні книжки (посилання чи id через пробіл)<input name="ids" placeholder="https://chytai.org.ua/book/…"></label><button class="btn primary">Спробувати</button></form>`}
${trial && !trial.running ? `<p>${esc(trial.at.slice(0, 16).replace("T", " "))}: ${trial.error ? `помилка: ${esc(trial.error)}` : `знайшли ${found} з ${trial.asked} за ${Math.round(trial.ms / 1000)} с`}</p>
${trial.rows?.length ? `<table class="readers"><tr><th>Книжка</th><th>На Readeat</th><th>Додасть</th></tr>${trial.rows.map(row).join("")}</table>` : ""}` : ""}
</div>`;
  return layout({ title: "Readeat", user, path: "/admin", body, noindex: true });
}

// A book's other-language pages (Max, 2026-10-21: «дві сторінки і спільні оцінки»): the original under a
// Ukrainian edition, the Ukrainian edition under the original; the readers and ratings are shared.
// A title with no letters («1984») is in the alphabet of its author's name.
const cyrBook = (b) => CYR.test(/\p{L}/u.test(b.title || "") ? b.title : b.author || "");
const twinLabel = (book, t) => (cyrBook(book) && !cyrBook(t) ? "Оригінал" : !cyrBook(book) && cyrBook(t) ? "Українською" : "Інше видання");
function twins(book, list = book.twins || book.translations || []) {
  return list.length ? `<div class="twins" data-block="twins">${list.map((t) => `<a class="twin" href="${attr(t.href)}">${cover(t, "xs")}<span><span class="twin-label">${twinLabel(book, t)}</span><b>${esc(t.title)}</b></span></a>`).join("")}</div>` : "";
}

// A long note is folded (Max 2026-12-24: «щоб ці простині не так виглядали»); app.js shows the button where text is cut.
const NOTE_MORE = `<button class="text-link small note-more" data-note-more hidden>Читати далі</button>`;
const readerWhat = ({ entry: e, now }) => [now ? "читає зараз" : "", e.status && !now ? VERB[e.status] + (e.status === "read" && e.year ? ` у ${e.year}` : "") : "", e.copy ? (COPY[e.copy] || "").toLowerCase() : "", e.kids ? "для дітей" : "", e.via ? `як «${e.via.title}»` : ""].filter(Boolean).join(", ");
// A reader's note, all of them in one look: the text, under it «— Макс І ★★★★★ 5, прочитано у 2026, на папері».
function review(r, id, vote = "") {
  const { name, href, entry: e } = r;
  const what = readerWhat(r);
  return `<div class="review" id="${attr(noteId(href))}">${r.top ? `<p class="top-note">${THUMB}Найкорисніший відгук</p>` : ""}<blockquote data-note>${ugc.parse(titleLinks(e.note, e.via ? e.via.id : id)).replace(/<a href="http/g, '<a target="_blank" rel="noopener" href="http')}</blockquote>${NOTE_MORE}
<div class="review-foot"><p class="said"><span class="wide">— </span><a href="${attr(href)}"><b>${esc(name)}</b></a>${e.rating != null ? ` ${stars(e.rating)}` : ""}${what ? `<span class="wide">, </span><span class="what">${esc(what)}</span>` : ""}</p>${vote}</div></div>`;
}
// «Відгуки», the same heading on every book: notes one by one, then the names: who rated it, who read it without a
// rating, who wants to. Who reads it now or has it with no status is not named, and with nothing to show there is no
// block (Max 2026-12-28).
const NAMES_OPEN = 8;
function bookReaders(list, book, user) {
  const notes = list.filter((r) => r.entry.note);
  const name = ({ name, href, entry: e }) => `<a href="${attr(href)}"><b>${esc(name)}</b></a>${e.rating != null ? `&nbsp;<span class="muted">★&nbsp;${uk(e.rating)}</span>` : ""}`;
  const others = list.filter((r) => !r.entry.note);
  const unrated = (status) => others.filter((r) => r.entry.rating == null && !r.now && r.entry.status === status);
  const rated = others.filter((r) => r.entry.rating != null);
  const groups = [["Оцінили", rated], [rated.length ? "Прочитали без оцінки" : "Прочитали", unrated("read")], ["Хочуть прочитати", unrated("want")]].filter(([, l]) => l.length);
  if (!notes.length && !groups.length) return "";
  let names = groups.map(([title, l]) => `<div class="reader-group"><span class="muted">${title}</span><span>${l.map(name).join(", ")}</span></div>`).join("");
  // A popular book's names are one line of numbers, a tap opens them (Max 2026-12-30, variant А).
  const [read, want] = [rated.length + unrated("read").length, unrated("want").length];
  if (read + want > NAMES_OPEN) {
    const sums = [read ? count(read, "прочитав", "прочитали", "прочитали") : "", want ? `${count(want, "хоче", "хочуть", "хочуть")} прочитати` : ""];
    names = `<details class="reader-names"><summary><span>${sums.filter(Boolean).join(", ")}</span><span class="text-link"></span></summary>${names}</details>`;
  }
  return `<section class="block" data-block="readers">
      ${label("Відгуки")}
      <div class="book-readers">${notes.map((r) => review(r, book.id, helpful(r.like, user, book.href))).join("")}${names}</div>
    </section>`;
}

// The book's own actions (Max, 2026-10-30: the «⋯» menu was «unwieldy» on free books and «overwhelming» on the
// rest; «все забудемо, зробимо заново»): one status button, its «▾» opens the «На моїй полиці» form; a free book or
// one's own file has «Відкрити в Читалці» next to it (no EPUB link: the file is in the reader); the owner's tools are
// a quiet line under «Де взяти».
// The free shelf's book goes through /go/read so /admin/traffic counts it.
const goRead = (book) => `/go/read/${attr((book.href || "").split("/").pop() || encodeURIComponent(book.id))}`;

// The owner's tools for the book: a quiet line under «Де взяти».
function ownerItems(book, user) {
  if (!user?.owner) return "";
  const at = `/admin/book/${encodeURIComponent(book.href.split("/").pop())}`;
  return `<a href="${attr(at)}">Редагувати${book.edited ? ` <span class="muted">· виправлено вручну</span>` : ""}</a>${book.cover ? "" : `<a href="${attr(at)}?find=1">Знайти обкладинку</a>`}`;
}

// One tap in the «▾» menu: a form for a signed-in reader, the sign-in page (and back to the same tap) for a guest.
const dropItem = (book, user, field, value, label, on = false) =>
  on
    ? `<span class="on">${label}</span>`
    : user
      ? `<form method="post" action="/api/${field === "now" ? "now" : "entry"}/${attr(encodeURIComponent(book.id))}">${field === "now" ? "" : `<input type="hidden" name="${field}" value="${attr(value)}">`}<input type="hidden" name="back" value="1"><button>${label}</button></form>`
      : `<a rel="nofollow" href="${attr(guestDo(book, field === "copy" ? "paper" : value || field))}">${label}</a>`;
// «Прибрати з полиці»; a rating or a note asks first.
const removeItem = (book, entry) =>
  `<form method="post" action="/api/entry/${attr(encodeURIComponent(book.id))}/remove"${entry.rating != null || entry.note ? ` onsubmit="return confirm('Прибрати книжку з полиці разом з оцінкою й нотаткою?')"` : ""}><input type="hidden" name="back" value="1"><button>Прибрати з полиці</button></form>`;
const drop = (summary, cls, items) => `<details class="more-acts drop"><summary class="${cls}"${summary}</summary><div class="more-menu">${items.filter(Boolean).join("")}</div></details>`;

function mine(book, entry, user, now = false, readUrl = "") {
  // A free shelf's book or the reader's own file: «Відкрити в Читалці», the second button (Max, 2026-10-30).
  const read = readUrl ? `<a class="btn" href="${attr(readUrl)}">Відкрити в Читалці</a>` : "";
  // Read in another language: the mark comes from that book, and so does the edit link.
  const href = entry?.via ? entry.via.href : book.href;
  const edit = href ? `/me${href}` : `/me/book/${encodeURIComponent(entry?.via ? entry.via.id : book.id)}`;
  const lists = user ? `<button type="button" data-open="lists-dlg">Додати до списку…</button>` : `<a rel="nofollow" href="${attr(`/login?next=${encodeURIComponent(book.href || "")}`)}">Додати до списку…</a>`;
  // A volume of a series: «Прочитано · всю серію» opens the edit page with «Уся серія» ticked.
  const allOf = book.cycle?.items?.length > 1 ? `<a rel="nofollow" href="${attr(user ? `${edit}?series` : `/login?next=${encodeURIComponent(`${edit}?series`)}`)}">Прочитано · всю серію</a>` : "";
  // One status button; its «▾» is a short menu where each line is one tap, and the full form is one of them
  // (Max, 2026-10-30: the menu in option «А», «початок хороший»; the form behind every tap was «бред»).
  if (!entry) {
    const items = [dropItem(book, user, "status", "reading", "Читаю"), dropItem(book, user, "status", "read", "Прочитано"), allOf, dropItem(book, user, "copy", "paper", "Є в мене, ще не читав"), dropItem(book, user, "status", "kids", "Дитяча полиця"), "<hr>", lists];
    return `<div class="acts" data-block="acts"><span class="want-split">${wantButton(book, user, { size: "", primary: true })}${drop(' aria-label="Інший статус" title="Інший статус" data-ev="status">▾', "btn primary", items)}</span>${read}</div>`;
  }
  const what = entry.kids ? "Дитяча полиця" : entry.status ? STATUS[entry.status] : COPY[entry.copy] ? COPY[entry.copy] : "У моїх книжках";
  if (entry.via) return `<div class="acts" data-block="acts"><span class="have">✓ ${esc(what)} <span class="muted">як <a href="${attr(entry.via.href)}">${esc(entry.via.title)}</a></span></span>${read}</div>`;
  const cur = entry.kids ? "kids" : entry.status;
  const items = [
    dropItem(book, user, "status", "want", "Хочу прочитати", cur === "want"),
    dropItem(book, user, "status", "reading", "Читаю", cur === "reading"),
    // «Читаю зараз»: the one book under the reader's name (chytai-now-reading), a tick under «Читаю».
    cur === "reading" ? dropItem(book, user, "now", "", `${now ? "✓ " : ""}Читаю зараз <span class="muted">· на моїй сторінці</span>`).replace("<button>", '<button class="sub">') : "",
    dropItem(book, user, "status", "read", "Прочитано", cur === "read"),
    dropItem(book, user, "status", "abandoned", "Покинуто", cur === "abandoned"),
    dropItem(book, user, "status", "kids", "Дитяча полиця", cur === "kids"),
    "<hr>",
    `<a href="${attr(edit)}">Оцінка, рік, нотатка</a>`,
    lists,
    removeItem(book, entry),
  ];
  // A book read: its stars and year right under the button, saved as they change (app.js, .rate); «нотатка» opens the form.
  const r = entry.rating ?? 0;
  const years = rateYears();
  if (entry.year && !years.includes(entry.year)) years.push(entry.year);
  const line = entry.status === "read" && !entry.kids
    ? `<div class="mine-line rate" data-id="${attr(book.id)}" data-rating="${entry.rating ?? ""}"><span class="rate-stars" role="group" aria-label="Оцінка">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-r="${n}" title="${n} з 5"${n <= r ? ' class="on"' : n - 0.5 === r ? ' class="half"' : ""}>★</button>`).join("")}</span><select class="rate-year" aria-label="Рік"><option value="">рік?</option>${years.map((y) => `<option${y === entry.year ? " selected" : ""}>${y}</option>`).join("")}</select><a class="text-link" href="${attr(edit)}">${entry.note ? "нотатка" : "+ нотатка"}</a></div>`
    : "";
  const memo = entry.memo ? `<p class="memo mine-memo" title="Бачите лише ви"><span>Для себе:</span> ${esc(entry.memo)} <a class="text-link" href="${attr(edit)}">змінити</a></p>` : "";
  return `<div class="acts" data-block="acts">${drop(` title="Змінити" data-ev="status">✓ ${esc(what)} <span class="caret">▾</span>`, "btn have", items)}${read}</div>${line}${memo}`;
}

// «Де взяти»: every edition's shop (with its format, price and stock, the one place prices are shown),
// other links (a hand-picked free text, openlinks.js), and the libraries that hold the book (filled in by
// app.js from /api/libraries).
// «Мої книгарні й бібліотеки» (`places`, places.js; Max 2026-11-28, variant C): when a reader's own shop has the book in
// stock, they come first in their row, in bold; nothing folds (Max 2026-11-30: «теж не ховати»). The libraries row
// stays last and names only the reader's branches when one holds it (app.js); a library without it is not named (Max
// 2026-12-13, bot №24: «подробно мені пояснює, де немає»). No line under it naming theirs.
// «Формати» (places.js, Max 2026-11-28, variant Б): an e-book row says its files («EPUB, PDF», «лише Kindle», «у
// застосунку»); with formats picked one's own rows are only those in them, and formats without shops = any shop.
function where(book, ukrlib = null, sluhay = null, bookflow = null, places = null) {
  const seen = new Set();
  // A free recording from «Слухай» (sluhay.js) is one more audio edition.
  const free = sluhay ? [{ id: "sluhay", shelf: { id: "sluhay", name: sluhay.name }, links: [{ url: sluhay.url }], format: "аудіо", narrator: sluhay.narrator, duration: sluhay.duration, price: "безкоштовно", status: "є" }] : [];
  // In stock first, then the publisher's own over a shop reselling it (Старий Лев sells partners' books).
  const rank = (e) => (e.status === "є" ? 0 : e.status === "передзамовлення" ? 1 : 2) * 4 + (e.edition ? 2 : 0) + (e.format === "e-book" ? 1 : 0) + (e.format === "аудіо" ? 1 : 0);
  // `shops`: the editions, every row to one shop folded into one (megogo.js withShop).
  // One page may sell the book on paper and as an e-book (pubshops.js: books-xxi.com.ua): one row a format.
  const eds = [...(book.shops || book.editions || []), ...free].filter((e) => ((k) => !seen.has(k) && seen.add(k))(`${e.links[0].url}|${e.format || ""}`)).sort((a, b) => rank(a) - rank(b));
  const shopUrls = new Set(eds.map((e) => e.links[0].url));
  // A free text (openlinks.js) before the shops abroad.
  // A book in Latin letters has all its foreign sites in one row, «Інше» (Max 2026-12-23: «одним рядком, а не
  // 3»; «Онлайн» was unclear to him): the direct Amazon and Google Play pages (directlinks.js), else Amazon's search (abroadSearch), and a free
  // text. Its own Amazon and Google Books links (often a dead /dp/ ISBN or Google's «about» page, Max 2026-12-09) stay out.
  const far = abroadSearch(book);
  const isFar = (e) => far.length > 0 && e.direct && FAR_SHOPS.has(e.shelf.name);
  const farEds = eds.filter(isFar);
  // Open Library is a catalog, not a place to get the book (Max 2026-12-23).
  const links = [...(ukrlib ? [ukrlib] : []), ...(book.links || [])].filter((l) => !shopUrls.has(l.url) && host(l.url) !== "openlibrary.org" && !(far.length && /^(amazon\.|(books|play)\.google\.)/.test(host(l.url))));
  const abroad = (l) => (/\.ua$/.test(host(l.url)) ? 0 : 1);
  if (far.length) links.sort((a, b) => abroad(a) - abroad(b)); // a Ukrainian shop first
  // Only where it can be had (Max, 2026-10-20: «показувати там де є, а не там де немає»); the shops
  // that are out of it fold into one quiet line, each named once.
  const gone = (e) => e.status === "немає";
  const shown = new Set(); // the same shop, format, edition and price twice is one row
  // A join-only shop (book.ua) is one row (Max, 2026-10-27: four e-book rows of «Тигролови» were «забагато»;
  // «найновіше … коли була видана електронна книжка», «тоді можна дивитись на чиє це видавництво», «з можливістю
  // змінити через адмінку»): the owner's pick («Редагувати», `ebook`), else the latest year of issue, else the
  // publisher of the page's own edition, else the shop's newest item (the highest number in its address).
  const pubKey = (s) => String(s || "").toLowerCase().replace(/видавництв\p{L}*|видавнича група|в-во|[«»"'’]/gu, " ").replace(/старого лева/, "старий лев").split(/\s+/).filter(Boolean)[0] || "";
  const main = (book.editions || []).find((e) => e.id === book.id) || (book.editions || [])[0];
  const pub = pubKey(main?.edition || main?.shelf?.name);
  const score = (e) => [e.id === book.edited?.ebook ? 1 : 0, Number(e.issued) || 0, pub && pubKey(e.edition) === pub ? 1 : 0, Number((e.id.match(/-(\d+)$/) || [])[1]) || 0];
  const better = (a, b) => {
    const [x, y] = [score(a), score(b)];
    const i = x.findIndex((v, k) => v !== y[k]);
    return i >= 0 && x[i] > y[i];
  };
  const one = new Map(); // shelf id -> the edition shown
  for (const e of eds) if (e.shelf.joinOnly && !gone(e) && (!one.has(e.shelf.id) || better(e, one.get(e.shelf.id)))) one.set(e.shelf.id, e);
  const have = eds.filter((e) => !gone(e) && !isFar(e) && (!e.shelf.joinOnly || one.get(e.shelf.id) === e) && ((k) => !shown.has(k) && shown.add(k))([e.shelf.id, e.format, e.edition, e.price, e.narrator].join("|")));
  // Shops that have it in one edition are not «немає» for another (2026-10-28 usability review: «Meridian
  // Czernowitz, папір, 480 ₴» and below it «немає: Meridian Czernowitz»); and when it can be had anywhere,
  // the shops that are out of it are not named at all.
  const out = have.some((e) => !e.adapted) ? [] : [...new Map(eds.filter((e) => gone(e) && !e.adapted).map((e) => [e.shelf.id, e])).values()]; // a comic in stock is not the book
  // One row per kind (папір, e-book, аудіо), cheapest first; two shops show, the rest fold under «ще N»
  // (the review: «Тигролови» had nine shop rows and «Старий Лев» three times on a phone screen).
  // A comic after the book (store.linkEditions, catalogpasses.js adapt) is its own row, last.
  const kinds = [["папір", "Папір"], ["e-book", "E-book"], ["аудіо", "Аудіо"], ["комікс", "Комікс"]];
  const kindOf = (e) => (e.adapted ? "комікс" : kinds.some(([k]) => k === e.format) ? e.format : "папір");
  // Free first: «безкоштовно» has no digits and sorted last, after «Book.ua 70 ₴».
  const price = (e) => (e.price === "безкоштовно" ? 0 : Number(String(e.price || "").replace(/[^\d]/g, "")) || Infinity);
  // The free shelf's line goes to its catalog page on the site, not into the reader (Max, 2026-10-29); «Додати в Читалку» is the way in.
  const go = (e, cls = "") => (e.shelf.id === "chytai-free" ? `<a${cls} href="/publishers/chytai-free">` : `<a${cls} href="${attr(e.links[0].url)}" target="_blank" rel="noopener">`);
  // The free shelf's file sits on its line (Max, 2026-10-30: out of the «⋯» menu).
  // No file formats after the price (Max 2026-11-30: «нафіг воно тут»); places.label stays for the «Формати» filter.
  const short = (e, bold = false) => {
    const tail = [e.narrator ? `читає ${e.narrator}` : "", e.price, e.subscription ? "є в підписці" : "", avail(e)].filter(Boolean).join(", ");
    return `${bold ? "<b>" : ""}${go(e)}${esc(e.shelf.name)}</a>${bold ? "</b>" : ""}${tail ? ` <span class="muted">${esc(tail)}</span>` : ""}`;
  };
  const full = (e) => {
    const tail = [e.edition, e.narrator ? `читає ${e.narrator}` : "", e.duration, e.price, e.subscription ? "є в підписці" : "", avail(e)].filter(Boolean).join(", ");
    return `${go(e)}${esc(e.shelf.name)}</a>${tail ? ` <span class="muted">${esc(tail)}</span>` : ""}`;
  };
  const row = (label, first, rest = "") => `<div class="where-row"><span class="where-kind">${label}</span><span class="where-what">${first}${rest}</span></div>`;
  // The reader's own shops that have it now: one row a format, each shop once (its cheapest), cheapest first; they lead
  // their kind's row below.
  const myShops = places?.shops || [];
  const myFormats = places?.formats || [];
  const ours = (e) => (myShops.length ? myShops.includes(e.shelf.name) : myFormats.length > 0) && require("./places").fits(e, myFormats);
  const mine = [];
  for (const [k, label] of kinds) {
    const list = have.filter((e) => e.status === "є" && kindOf(e) === k && ours(e)).sort((a, b) => price(a) - price(b));
    const one = list.filter((e, i) => list.findIndex((x) => x.shelf.name === e.shelf.name) === i);
    if (one.length) mine.push([label, one]);
  }
  const mineEds = new Set(mine.flatMap(([, l]) => l));
  const others = have.filter((e) => !mineEds.has(e));
  const rows = [];
  for (const [k, label] of kinds) {
    // The publisher's own shop first when it has the book (pubshops.js; Max 2026-11-26: «Завжди першим», even when
    // Megogo is cheaper), then in stock, then the cheapest.
    const first = (e) => (e.own && e.status === "є" ? 0 : 1);
    const list = others.filter((e) => kindOf(e) === k).sort((a, b) => first(a) - first(b) || (a.status === "є" ? 0 : 1) - (b.status === "є" ? 0 : 1) || price(a) - price(b));
    // The reader's own shops that have it come first in their row, in bold, then the two shops the row shows anyway;
    // nothing folds (Max 2026-11-30: «теж не ховати»).
    const own = mine.find(([l]) => l === label)?.[1] || [];
    if (!list.length && !own.length) continue;
    // A shop named once in the short line; its other editions wait under «ще».
    // A direct Yakaboo page (directlinks.js `pin`) is always in the line, after the two (Max 2026-12-19).
    const firstShops = [];
    for (const e of list) if (!e.pin && firstShops.length < 2 && !firstShops.some((x) => x.shelf.id === e.shelf.id)) firstShops.push(e);
    for (const e of list) if (e.pin && !firstShops.some((x) => x.shelf.id === e.shelf.id)) firstShops.push(e);
    firstShops.sort((a, b) => list.indexOf(a) - list.indexOf(b)); // a pinned page with a price stands where its price puts it
    // The same shop, reader and price in another edition (Абук's two «Тигролови» read by Борис Лобода) is not another row.
    const said = new Set(firstShops.map((e) => [e.shelf.id, e.narrator, e.price].join("|")));
    const rest = list.filter((e) => !firstShops.includes(e) && ((k) => !said.has(k) && said.add(k))([e.shelf.id, e.narrator, e.price].join("|")));
    rows.push(row(label, [...own.map((e) => short(e, true)), ...firstShops.map((e) => short(e))].join(` <span class="muted">·</span> `), rest.length ? ` <details class="where-more"><summary>ще ${rest.length}</summary>${rest.map((e) => `<span>${full(e)}</span>`).join("")}</details>` : ""));
  }
  // A shop with a direct page (directlinks.js) needs no search link.
  const direct = new Set(eds.filter((e) => e.direct).map((e) => e.shelf.name));
  const out1 = (l) => `<a href="${attr(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`;
  const dot = ` <span class="muted">·</span> `;
  const look = shopSearch(book).filter((l) => !direct.has(l.label));
  if (look.length) rows.push(row("Шукати", look.map(out1).join(dot)));
  const other = [...links.map(out1), ...farEds.map((e) => short(e)), ...far.filter((l) => !direct.has(l.label)).map(out1)];
  if (other.length) rows.push(row("Інше", other.join(dot)));
  // No shop has it at all (a book a reader brought from outside, Max 2026-10-30): the want-mail (wantmail.js) says when one does.
  if (book.source === "search" && !have.length && !farEds.length && !out.length) rows.unshift(row("Магазини", `<span class="muted">поки немає</span>`));
  // Its kind as the label, not «Немає» over «зараз немає» (bot report 104).
  const outKinds = [...new Set(out.map(kindOf))];
  if (out.length) rows.push(row(outKinds.length === 1 ? kinds.find(([k]) => k === outKinds[0])[1] : "Магазини", `<span class="muted">немає в наявності: </span>${out.map((e) => `${go(e, ' class="muted"')}${esc(e.shelf.name)}</a>`).join(", ")}`));
  // BookFlow (bookflow.js): a copy a reader lends, one price for any book; last, right above the libraries
  // (app.js adds them), the other way to borrow. All copies out is still a row (Max 2026-11-17).
  if (bookflow) rows.push(row("Напрокат", `<a href="${attr(bookflow.url)}" target="_blank" rel="noopener">BookFlow</a>${bookflow.free ? `<span class="ok">, є вільна</span>` : `<span class="muted">, зараз усі в читачів</span>`}${bookflow.once ? `<span class="muted">, ${bookflow.once} ₴ за книжку</span>` : ""}`));
  // Under it, only for a signed-in reader who has picked nothing yet: how to pick them. Once picked, no line naming
  // them (Max 2026-12-13, bot №24: «подробний список ваші, які повторюються на кожному екрані»); /settings/places changes them.
  const picked = myShops.length || (places?.libs || []).length || myFormats.length;
  const change = `/settings/places?back=${encodeURIComponent(book.href || "")}`;
  const foot = !places || picked ? "" : `<p class="where-foot small muted"><a class="text-link" href="${attr(change)}">Оберіть свої книгарні й бібліотеки</a>, і вони будуть тут першими.</p>`;
  const src = ` data-src="/api/libraries/${attr(encodeURIComponent(book.id))}?mine=1"`;
  return `<div class="where${rows.length ? "" : " hidden"}" data-block="where"${src}><span class="where-label">Де взяти</span>${rows.join("")}${foot}</div>`;
}

// Yakaboo and Книгарня «Є» give no feed and let no robot in (2026-11-30, both behind Cloudflare): «Шукати» links to
// their own search by the title and the author's surname, opened in the reader's browser (Max 2026-12-02, variant Б;
// no price). Ukrainian books only. The reader's card shows the same row (server.js reader-want `search`).
const SHOP_SEARCH = [
  ["Yakaboo", "https://www.yakaboo.ua/ua/search?q="],
  ["Книгарня «Є»", "https://book-ye.com.ua/catalogsearch/result/?q="],
];
function shopSearch(book) {
  if (!book?.title || !isUk(book)) return [];
  const title = String(book.title).replace(/\s*[:(].*$/, "").trim();
  const surname = String(book.author || "").split(/[,;]/)[0].trim().split(/\s+/).pop() || "";
  const words = `${title} ${surname}`.trim();
  return title ? SHOP_SEARCH.map(([label, base]) => ({ label, url: base + encodeURIComponent(words) })) : [];
}

// The same for a book in Latin letters (Max 2026-12-09, «як ми для Якабу робили»): Amazon by the title and the
// author's surname, in place of the book's own link to it. Only the site's «Де взяти», the row «Інше». Google
// Books is out (2026-12-23): its search is mostly «about» pages, and Google Play stands there when it sells the book.
const ABROAD_SEARCH = [
  ["Amazon", (q) => `https://www.amazon.com/s?${new URLSearchParams({ k: q, i: "stripbooks" })}`],
];
const FAR_SHOPS = new Set(["Amazon", "Google Play"]); // directlinks.js pages that go into that row
function abroadSearch(book) {
  if (!book?.title || isUk(book) || CYR.test(book.title)) return [];
  const title = String(book.title).replace(/\s*[:(].*$/, "").trim();
  const surname = String(book.author || "").split(/[,;]/)[0].trim().split(/\s+/).pop() || "";
  return title ? ABROAD_SEARCH.map(([label, url]) => ({ label, url: url(`${title} ${surname}`.trim()) })) : [];
}

// A shop's «series» of this one volume («Літопис Сірого Ордену. Аркан вовків», 1 том) gives way to the whole one.
const oneOfCycle = (book) => book.series?.items?.length === 1 && book.cycle?.items.length > 1;
// The volumes of the series this book belongs to, each with its own page and where to get it.
function series(book, inLibrary) {
  const ser = book.series;
  if (!ser?.items || oneOfCycle(book)) return "";
  // «Хроніки Амбера : у 10 кн. Кн. 2 : Рушниці Авалону» is «2. Рушниці Авалону».
  const numbered = (v) => { const p = require("./catalogs").volumeOf(v.title); return p?.subtitle && p.volume === v.volume ? `${p.volume}. ${cap(p.subtitle)}` : ""; };
  const name = (v) => (v.bundle ? `Комплект із ${count(ser.volumes, "тому", "томів", "томів")}` : numbered(v) || cap(v.title.replace(ser.name, "").replace(/^[\s,.:]+/, "")) || `Том ${v.volume}`);
  return `<section class="block series" data-block="series">${label(`Серія «${esc(nest(ser.name))}», ${count(ser.volumes, "том", "томи", "томів")}`)}<ul>${ser.items
    .map((v) => {
      const has = inLibrary.get(v.work);
      const tail = [v.price, avail(v)].filter(Boolean).join(" · ");
      return `<li class="${v.work === book.id ? "this" : ""}"><a href="${attr(v.href)}">${esc(name(v))}</a>${has?.status ? ` <span class="muted small">${STATUS[has.status].toLowerCase()}</span>` : ""}<span class="muted small">${esc(tail)}</span><a class="text-link small" href="${attr(v.links[0].url)}" target="_blank" rel="noopener">${esc(v.shelf.name)} ↗</a></li>`;
    })
    .join("")}</ul></section>`;
}

// A series known from Wikidata or a Goodreads title (store.cycleOf), when no shop's shelf lists its volumes:
// the books in order, this one in bold, ours linked, the rest named so the reader sees where to start.
// A volume no catalog has is named, not linked; for a signed-in reader the name is a button that makes its
// page (POST /api/series-volume), where it is marked like any book (a reader, 2026-10-24: «в серії не
// зрозуміло як «прочитати» окремі книжки»; Max: no special flow for that).
function cycle(book, inLibrary, user = null) {
  const c = book.cycle;
  if (!c || (book.series?.items && !oneOfCycle(book)) || c.items.length < 2) return "";
  const last = c.items.at(-1).n;
  return `<section class="block series cycle" data-block="series">${label(`Серія «${esc(nest(c.name))}»`, `книга ${c.n} з ${last}`)}<ol>${c.items
    .map((v) => {
      const has = v.id && inLibrary.get(v.id);
      const name = v.href ? `<a href="${attr(v.href)}">${esc(v.title)}</a>` : user ? `<form method="post" action="/api/series-volume/${attr(encodeURIComponent(book.id))}" class="make"><input type="hidden" name="n" value="${v.n}"><button>${esc(v.title)}</button></form>` : `<span>${esc(v.title)}</span>`;
      return `<li class="${v.n === c.n ? "this" : ""}"><span class="num">${v.n}</span>${name}${has?.status ? ` <span class="muted small">${STATUS[has.status].toLowerCase()}</span>` : ""}</li>`;
    })
    .join("")}</ol></section>`;
}

// /admin/dupes (owner): works that look like one book twice, for a human to judge (Max, 2026-10-21:
// «потрібна нормальна адмінка, щоб я міг сказати що об'єднувати а що ні»). Each group has a button per
// book, «лишити цю» (the rest become its editions), and one «різні книжки»; decisions can be undone.
// The buttons post by fetch and the group leaves the page in place (Max: «щоб не перезавантажувала всю
// довгу сторінку»); the server answers such a post with the decisions list re-rendered.
function decidedList(decisions, book) {
  decisions = { translations: [], ...decisions };
  const name = (id) => {
    const b = book(id);
    return b ? `<a href="${attr(b.href)}" target="_blank">${esc(b.title)}</a>` : esc(id);
  };
  const undo = (kind, i) => `<form method="post" action="/admin/dupes/undo" class="inline"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="index" value="${i}"><button class="text-link small">скасувати</button></form>`;
  const n = decisions.same.length + decisions.different.length + decisions.translations.length;
  return `<h2 id="decided">Рішення <span class="muted">${n}</span></h2>
${n ? `<ul class="decided">${decisions.same.map(([k, d], i) => `<li>${name(d)} <span class="muted">→ видання</span> ${name(k)} ${undo("same", i)}</li>`).join("")}${decisions.translations.map(([a, b], i) => `<li>${name(a)} <span class="muted">— переклад</span> ${name(b)} ${undo("translations", i)}</li>`).join("")}${decisions.different.map(([a, b], i) => `<li>${name(a)} <span class="muted">і</span> ${name(b)} <span class="muted">— різні</span> ${undo("different", i)}</li>`).join("")}</ul>` : `<p class="muted">Поки жодного.</p>`}`;
}

// The script both admin pages share: a decision posts by fetch and its group leaves the page in place.
const decideScript = `<script>
(() => {
  const box = document.getElementById("decided-box");
  const count = document.getElementById("dupe-count");
  document.addEventListener("submit", async (e) => {
    const f = e.target;
    if (!f.matches(".dupe-row, .dupe-foot, .tr-row, form.inline")) return;
    e.preventDefault();
    const btn = f.querySelector("button");
    const group = f.closest(".dupe");
    const label = btn.textContent;
    // Saving relinks every edition and rebuilds the search index, a few seconds: show it.
    btn.textContent = group ? "Зберігаю…" : "скасовую…";
    for (const b of (group || f).querySelectorAll("button")) b.disabled = true;
    group?.classList.add("busy");
    try {
      const r = await fetch(f.action, { method: "POST", headers: { "X-Requested-With": "fetch" }, body: new URLSearchParams(new FormData(f)) });
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      if (f.matches(".tr-row")) {
        const g = f.closest(".dupe");
        f.remove();
        if (!g.querySelector(".tr-row")) g.remove();
      } else if (f.matches(".dupe-row, .dupe-foot")) {
        f.closest(".dupe").remove();
        const n = document.querySelectorAll("#dupes .dupe").length;
        if (count) count.textContent = n;
        document.getElementById("dupe-none").hidden = n > 0;
      }
      box.innerHTML = d.decided;
    } catch (err) {
      btn.textContent = label;
      for (const b of (group || f).querySelectorAll("button")) b.disabled = false;
      group?.classList.remove("busy");
      alert("Не вдалося зберегти: " + err.message);
    }
  });
})();
</script>`;

function dupesPage({ user, groups, decisions = { same: [], different: [], translations: [] }, book = () => null, all = false }) {
  const shown = all ? groups : groups.filter((g) => g.some((b) => b.readers));
  const meta = (b) => [b.author, b.source, b.readers ? count(b.readers, "читач", "читачі", "читачів") : "", b.editions > 1 ? count(b.editions, "видання", "видання", "видань") : ""].filter(Boolean).join(" · ");
  const group = (g) => {
    const ids = g.map((b) => b.id).join(",");
    return `<div class="dupe">
${g.map((b) => `<form method="post" action="/admin/dupes/decide" class="dupe-row"><input type="hidden" name="ids" value="${attr(ids)}"><input type="hidden" name="keep" value="${attr(b.id)}"><input type="hidden" name="all" value="${all ? "1" : ""}"><span><a href="${attr(b.href)}" target="_blank">${esc(b.title)}</a><span class="muted"> · ${esc(meta(b))}</span></span><button class="btn small" title="Решта стануть виданнями цієї книжки">Лишити цю</button></form>`).join("")}
<form method="post" action="/admin/dupes/decide" class="dupe-foot"><input type="hidden" name="ids" value="${attr(ids)}"><input type="hidden" name="verdict" value="different"><input type="hidden" name="all" value="${all ? "1" : ""}"><button class="btn small ghost">Різні книжки</button></form>
</div>`;
  };
  const body = `<div class="admin" id="top">
<p class="crumbs"><a href="/admin/catalog">Каталог</a></p>
<h1>Схожі на дублі <span class="muted" id="dupe-count">${shown.length}</span></h1>
<p class="muted">Один автор, одна головна назва, але різні сторінки. ${all ? `<a class="text-link" href="/admin/dupes">Лише ті, що є в читачів</a>` : `Тут лише ті, що є на чиїйсь полиці; <a class="text-link" href="/admin/dupes?all=1">усі ${groups.length}</a>`}. «Лишити цю» робить решту виданнями цієї книжки: їхні сторінки ведуть на неї, оцінки читачів з’їжджаються. «Різні книжки» прибирає пару зі списку. Переклади з’єднуються окремо: <a class="text-link" href="/admin/translations">/admin/translations</a>.</p>
<div id="dupes">${shown.map(group).join("")}</div>
<p class="muted" id="dupe-none"${shown.length ? " hidden" : ""}>Нічого схожого не лишилось.</p>
<div id="decided-box">${decidedList(decisions, book)}</div>
</div>
${decideScript}`;
  return layout({ title: "Схожі на дублі", body, user, path: "/admin" });
}

// /admin/volumes: the volumes of one work that fold into one book (store.volumeGroups), and the switch
// (Max, 2026-10-25: «зʼєднаємо том 1 і том 1-2 в одну книгу»). «Окремі книжки» keeps a group apart for good.
function volumesPage({ user, groups, on, dups = [], more = false }) {
  const meta = (it, shelf) => [shelf.name, it.format, it.status].filter(Boolean).join(" · ");
  const group = (g) => `<div class="dupe"><p class="dupe-author"><b>${esc(g.name)}</b> <span class="muted">· ${esc(g.author)}</span>${g.fresh?.length && !more ? ` <span class="muted">· нове</span>` : ""}</p>
${g.items.map(({ shelf, item }) => `<div class="dupe-row"><span><a href="${attr(item.href || "")}" target="_blank">${esc(item.title)}</a><span class="muted"> · ${esc(meta(item, shelf))}</span>${!more && g.fresh?.includes(item.id) ? ` <span class="muted">· нове</span>` : ""}</span></div>`).join("")}
<form method="post" action="/admin/volumes/apart" class="dupe-foot"><input type="hidden" name="ids" value="${attr(g.items.map(({ item }) => item.id).join(","))}"><button class="btn small ghost">Окремі книжки</button></form>
</div>`;
  // The groups the new shapes brought (Max 2026-12-01) go first while they wait for the owner's yes.
  const fresh = groups.filter((g) => g.fresh?.length);
  const sorted = more ? groups : [...fresh, ...groups.filter((g) => !g.fresh?.length)];
  // Both switches on = nothing waits for the owner (Max 2026-12-01: «дофіга книжок і що мені з цим всим робити?»):
  // one line, the lists folded for a look, «Окремі книжки» inside them for a wrong group.
  if (on && more) {
    const done = `<div class="admin" id="top">
<p class="crumbs"><a href="/admin/catalog">Каталог</a></p><h1>Томи однієї книжки</h1>
<p><b>Усе з’єднано, робити нічого не треба.</b> ${count(groups.length, "група", "групи", "груп")} томів і ${count(dups.length, "книжка", "книжки", "книжок")} «Назва. Книга N» тепер показані як одна книжка кожна. Побачите неправильну групу: розгорніть список і натисніть «Окремі книжки».</p>
<div id="dupes">
<details class="vol-fold"><summary>Томи однієї книжки · <span id="dupe-count">${groups.length}</span></summary>${groups.map(group).join("")}</details>
<details class="vol-fold"><summary>«Назва. Книга N» — та сама книжка · ${dups.length}</summary>${dups.map((g) => group({ ...g, fresh: [] })).join("")}</details>
</div>
<p class="muted" id="dupe-none" hidden>Нічого не знайшлося.</p>
<div id="decided-box"></div>
<div class="vol-off muted">Вимкнути: <form method="post" action="/admin/volumes/more"><input type="hidden" name="on" value="0"><button class="btn small ghost">нові правила</button></form> <form method="post" action="/admin/volumes"><input type="hidden" name="on" value="0"><button class="btn small ghost">усе з’єднання</button></form></div>
</div>
${decideScript}`;
    return layout({ title: "Томи однієї книжки", body: done, user, path: "/admin" });
  }
  const body = `<div class="admin" id="top">
<p class="crumbs"><a href="/admin/catalog">Каталог</a></p><h1>Томи однієї книжки <span class="muted" id="dupe-count">${groups.length + dups.length}</span></h1>
<p class="muted">Томи одного твору від одного автора («… Том 1», «… Перший том», «… Т. 3.», «… Кн. 1-2», «… (у 2 томах)», а з ними й видання без тому), коли їх щонайменше два. Номер тому в кінці назви, без власної назви після нього; комікси, манга, робочі зошити й томи з різними оригінальними назвами лишаються окремо. ${on ? "З’єднання <b>увімкнене</b>: кожна група нижче — одна сторінка з назвою без тому, а томи стоять у «Де взяти»." : "Поки <b>вимкнене</b>: нижче те, що з’єднається."} «Окремі книжки» лишає групу окремими сторінками назавжди.</p>
<form method="post" action="/admin/volumes"><input type="hidden" name="on" value="${on ? "0" : "1"}"><button class="btn${on ? " ghost" : ""}">${on ? "Вимкнути з’єднання" : "З’єднати всі"}</button></form>
<div class="dupe"><p class="dupe-author"><b>Нові правила</b> <span class="muted">· ${more ? "увімкнені" : "чекають вашого «так»"}</span></p>
<p class="muted">${count(fresh.length, "група", "групи", "груп")} томів у нових написаннях («Перший том», «Т. 3.», «Кн. 1-2») і ${count(dups.length, "книжка", "книжки", "книжок")}, які магазин назвав з номером у серії («Трон зі скла. Книга 1» = «Трон зі скла»).${more ? "" : " Поки це окремі сторінки; томи з позначкою «нове» з’єднаються після кнопки."}</p>
<form method="post" action="/admin/volumes/more"><input type="hidden" name="on" value="${more ? "0" : "1"}"><button class="btn small${more ? " ghost" : ""}">${more ? "Вимкнути нові правила" : "З’єднати нові"}</button></form></div>
<div id="dupes">${sorted.map(group).join("")}
<h2 id="numbered">«Назва. Книга N» — та сама книжка <span class="muted">${dups.length}</span></h2>
${dups.map((g) => group({ ...g, fresh: [] })).join("")}</div>
<p class="muted" id="dupe-none"${groups.length + dups.length ? " hidden" : ""}>Нічого не знайшлося.</p>
<div id="decided-box"></div>
</div>
${decideScript}`;
  return layout({ title: "Томи однієї книжки", body, user, path: "/admin" });
}

// /admin/translations (its own page since 2026-10-21, Max: «переклади зламали сторінку, давай їх на окремий
// урл»): authors with both a foreign-titled and a Cyrillic-titled book not yet linked; the owner picks the original.
function translationsPage({ user, translations = [], decisions = { same: [], different: [], translations: [] }, book = () => null }) {
  const body = `<div class="admin" id="top">
<p class="crumbs"><a href="/admin/catalog">Каталог</a></p><h1>Переклади? <span class="muted">${translations.reduce((n, t) => n + t.uk.length, 0)}</span></h1>
<p class="muted">Автори, у яких є книжки і з іноземною, і з кириличною назвою, ще не з’єднані як переклад. Виберіть оригінал для перекладу: прочитане одне зарахується й за інше, а сторінка книжки покаже обидві. Дублі одного видання: <a class="text-link" href="/admin/dupes">/admin/dupes</a>.</p>
<div id="dupes">${translations
    .map(
      (t) => `<div class="dupe"><p class="dupe-author"><a href="${attr(t.author.href)}" target="_blank">${esc(t.author.name)}</a></p>
${t.uk
  .map(
    (b) => `<form method="post" action="/admin/dupes/translation" class="dupe-row tr-row"><input type="hidden" name="uk" value="${attr(b.id)}"><span><a href="${attr(b.href)}" target="_blank">${esc(b.title)}</a>${b.readers ? `<span class="muted"> · ${count(b.readers, "читач", "читачі", "читачів")}</span>` : ""}</span><span class="tr-pick"><select name="orig">${t.foreign.map((o) => `<option value="${attr(o.id)}">${esc(o.title)}</option>`).join("")}</select><button class="btn small pair-btn">Позначити як переклад</button></span></form>`
  )
  .join("")}</div>`
    )
    .join("")}</div>
<p class="muted" id="dupe-none"${translations.length ? " hidden" : ""}>Нічого не лишилось.</p>
<div id="decided-box">${decidedList(decisions, book)}</div>
</div>
${decideScript}`;
  return layout({ title: "Переклади", body, user, path: "/admin" });
}

// /me/book/:id: the one place to edit a book in your library.
function editPage({ book, entry, user, series = null, now = false }) {
  // «Читаю зараз» for a book being read: it left the book page's buttons on 2026-10-30, so it is here (and on /me/now).
  const nowForm = entry?.status === "reading" ? `<form method="post" action="/api/now/${attr(encodeURIComponent(book.id))}" class="now-line"><input type="hidden" name="back" value="1"><label class="check"><span><input type="checkbox"${now ? " checked" : ""} onchange="this.form.submit()"> Читаю зараз · показувати на моїй сторінці</span></label></form>` : "";
  const body = `
<article class="book-top edit">
  <div class="book-cover">${cover(book, "lg")}</div>
  <div class="book-main">
    <p class="crumbs"><a href="/me">Моя полиця</a></p>
    <h1><a href="${attr(book.href)}">${esc(book.title)}</a></h1>
    ${book.author ? `<p class="book-by">${esc(book.author)}</p>` : ""}
    ${entryForm(book, entry, series)}
    ${nowForm}
  </div>
</article>`;
  return layout({ title: book.title, body, user, path: "/me" });
}

// /admin/russian: books on readers' shelves that look Russian but aren't caught, one click each.
function russianPage({ user, books }) {
  const row = (b) => `<form method="post" action="/admin/russian" class="dupe-row"><input type="hidden" name="id" value="${attr(b.id)}"><span><a href="${attr(b.href)}" target="_blank">${esc(b.title)}</a><span class="muted"> · ${esc([b.author, b.readers ? count(b.readers, "читач", "читачі", "читачів") : ""].filter(Boolean).join(" · "))}</span></span><button class="btn small danger" name="ru" value="1">Російська</button><button class="btn small ghost" name="ru" value="0">Ні</button></form>`;
  const body = `<div class="admin">
<p class="crumbs"><a href="/admin/catalog">Каталог</a></p><h1>Може, російською? <span class="muted" id="ru-count">${books.length}</span></h1>
<p class="muted">Книжки з полиць читачів: кирилична назва без і, ї, є, ґ, і сайт поки не знає, якою вона мовою. «Російська» ховає книжку з пошуку, рекомендацій і стрічок (на полиці читача вона лишається), «Ні» прибирає її з цього списку. Змінити потім можна в «Редагувати» на сторінці книжки.</p>
${books.length ? `<div class="dupe">${books.map(row).join("")}</div>` : `<p>Нічого підозрілого.</p>`}
</div>
<script>
// A click marks the book and takes its row away, without reloading the page (Max, 2026-10-23).
document.addEventListener("submit", async (e) => {
  const form = e.target.closest("form.dupe-row");
  if (!form) return;
  e.preventDefault();
  const body = new URLSearchParams(new FormData(form, e.submitter));
  form.style.opacity = 0.4;
  const r = await fetch(form.action, { method: "POST", body, headers: { Accept: "application/json" } }).catch(() => null);
  if (!r || !r.ok) return (form.style.opacity = 1);
  form.remove();
  const c = document.getElementById("ru-count");
  if (c) c.textContent = document.querySelectorAll("form.dupe-row").length;
});
</script>`;
  return layout({ title: "Може, російською?", body, user, path: "/admin" });
}

// The owner's fix of a book's title, author, description and cover (/admin/book/:id). An empty field
// says what the catalog says, shown as its placeholder.
// Which book.ua e-book «Де взяти» shows when the shop has several (Max, 2026-10-27): the newest unless picked here.
function ebookPick(book) {
  const eds = (book.editions || []).filter((e) => e.shelf.joinOnly && e.status !== "немає");
  if (eds.length < 2) return "";
  const pick = book.edited?.ebook || "";
  const label = (e) => [e.shelf.name, e.edition, e.title, e.issued, e.price].filter(Boolean).join(", ");
  return `<label>E-book у «Де взяти» <select name="ebook"><option value="">найновіше видання</option>${eds.map((e) => `<option value="${attr(e.id)}" ${e.id === pick ? "selected" : ""}>${esc(label(e))}</option>`).join("")}</select></label>`;
}
function bookEditPage({ book, raw, user, coverError = "" }) {
  // By its address, not its id: a reader's book id can be another work's address («…-nimechch» is «Том 1»
  // while the reader's «Том 1-2» lives at «…-nimechch-2»), and the address wins in store.resolve (2026-10-25).
  const editKey = encodeURIComponent(book.href.split("/").pop());
  const fix = book.edited || {};
  const field = (name, label, hint = "") => `<label>${label} <input name="${name}" value="${attr(fix[name] || "")}" placeholder="${attr(raw[name] || "")}">${hint ? `<span class="hint">${hint}</span>` : ""}</label>`;
  const body = `
<article class="book-top edit">
  <div class="book-cover">${cover(book, "lg")}</div>
  <div class="book-main">
    <p class="crumbs"><a href="${attr(book.href)}">До книжки</a></p>
    <h1>Редагувати</h1>
    <form method="post" action="/admin/book/${editKey}" class="form">
      ${field("title", "Назва")}
      ${field("author", "Автор", "Кілька авторів через кому")}
      <label>Опис <textarea name="blurb" rows="8" placeholder="${attr(raw.blurb || "")}">${esc(fix.blurb || "")}</textarea></label>
      ${field("cover", "Обкладинка", `Посилання на картинку · <button type="button" class="text-link small" id="find-covers">Знайти обкладинку</button> · <button type="button" class="text-link small" id="upload-cover">Завантажити файл</button><input type="file" id="cover-file" accept="image/*" hidden>`)}
${coverError ? `<p class="error">Сайт не віддав нам картинку (${esc(coverError)}), тож поки вона береться з нього. Можна зберегти її собі й натиснути «Завантажити файл».</p>` : ""}
      <div id="covers" class="cover-picks" hidden></div>
      ${field("published", "Рік", "Рік першого видання")}
      ${field("pages", "Сторінок", "Скільки сторінок у паперовому виданні")}
      ${ebookPick(book)}
      ${field("aliases", "Інші назви для пошуку", "Через кому, як люди скорочують: DCC, ГП")}
      <label>Основний жанр <select name="genre">${[["", `як у каталозі${require("./store").mainGenres(raw.tags).length ? ` (${require("./store").mainGenres(raw.tags).join(", ")})` : ""}`], ...GENRES.map((g) => [g, cap(g)])].map(([v, t]) => `<option value="${attr(v)}" ${(fix.genre || "") === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      <label>Мова <select name="language">${[["", `як у каталозі${raw.language ? ` (${raw.language})` : ""}`], ["українська", "українська"], ["англійська", "англійська"], ["російська", "російська: сховати з пошуку й рекомендацій"]].map(([v, t]) => `<option value="${v}" ${(fix.language || "") === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      <p class="hint">Порожнє поле — як у каталозі (сіре). Виправлення не злітають після оновлення каталогів.</p>
      <div class="actions">
        ${book.edited ? `<button type="submit" class="btn danger" name="reset" value="1">Повернути як було</button>` : ""}
        <span class="grow"></span>
        <a class="btn" href="${attr(book.href)}">Скасувати</a>
        <button class="btn primary">Зберегти</button>
      </div>
    </form>
  </div>
</article>`;
  // «Знайти обкладинку»: pictures from our other editions, Open Library and Google Books; a click puts the
  // address into the field, «Зберегти» keeps it (Max, 2026-10-23). ?find=1 (from the book page) starts at once.
  const script = `<script>(() => {
  const box = document.getElementById("covers"), btn = document.getElementById("find-covers"), input = document.querySelector('input[name="cover"]');
  const find = async () => {
    box.hidden = false; box.textContent = "Шукаю…";
    const { covers } = await fetch(${JSON.stringify(`/admin/book/${editKey}/covers`)}).then((r) => r.json()).catch(() => ({ covers: [] }));
    box.textContent = covers.length ? "" : "Нічого не знайшлося. Можна вставити посилання на картинку самому.";
    for (const c of covers) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "cover-pick"; b.title = [c.title, c.author, c.from].filter(Boolean).join(" · ");
      b.innerHTML = '<img loading="lazy" alt=""><span></span>';
      b.querySelector("img").src = c.src; b.querySelector("img").onerror = () => b.remove(); b.querySelector("span").textContent = c.from;
      b.onclick = () => { input.value = c.src; document.querySelector(".book-cover img")?.setAttribute("src", c.src); box.querySelectorAll(".on").forEach((x) => x.classList.remove("on")); b.classList.add("on"); };
      box.append(b);
    }
  };
  btn.onclick = find;
  const file = document.getElementById("cover-file");
  document.getElementById("upload-cover").onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    if (!f) return;
    const r = await fetch(${JSON.stringify(`/admin/book/${editKey}/cover`)}, { method: "POST", headers: { "Content-Type": f.type }, body: f }).then((x) => x.json()).catch(() => ({ error: "не вдалося" }));
    if (r.url) { input.value = r.url; document.querySelector(".book-cover img")?.setAttribute("src", r.url); }
    else alert(r.error);
  };
  if (new URLSearchParams(location.search).has("find")) find();
})();</script>`;
  return layout({ title: `Редагувати: ${book.title}`, body: body + script, user, path: "/admin" });
}

const WHY = "Чому не пішла, якщо хочеться";
// `series` ({ name, total, checked }): the book is a volume of a series, and «Уся серія» puts the status,
// rating and year on every volume (Max, 2026-10-23); checked when the reader's shelf already shows the
// series as one row, or when they came by «Прочитано · всю серію».
function entryForm(book, entry, series = null) {
  const e = entry || { status: series?.checked ? "read" : "", rating: null, year: series?.checked ? new Date().getFullYear() : "", copy: "", note: "" };
  const ratings = [5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1];
  return `
<form method="post" action="/api/entry/${encodeURIComponent(book.id)}" class="form entry-form">
  <input type="hidden" name="next" value="/me#${attr(book.id)}">
  <h2>${entry ? "На моїй полиці" : "Додати на мою полицю"}</h2>
  <div class="three">
    <label>Статус <select name="status">
      <option value="" ${!e.status && !e.kids ? "selected" : ""}>Є в мене, ще не читав</option>
      <option value="reading" ${e.status === "reading" && !e.kids ? "selected" : ""}>Читаю</option>
      <option value="read" ${e.status === "read" && !e.kids ? "selected" : ""}>Прочитано</option>
      <option value="want" ${e.status === "want" && !e.kids ? "selected" : ""}>Хочу прочитати</option>
      <option value="abandoned" ${e.status === "abandoned" && !e.kids ? "selected" : ""}>Покинуто</option>
      <option value="kids" ${e.kids ? "selected" : ""} title="Книжка для дітей: не рахується у ваші оцінки й рекомендації">Дитяча полиця</option>
    </select></label>
    <label>Оцінка <select name="rating">
      <option value="none" ${e.rating == null ? "selected" : ""}>без оцінки</option>
      ${ratings.map((r) => `<option value="${r}" ${e.rating === r ? "selected" : ""}>${uk(r)}</option>`).join("")}
      ${e.rating != null && !ratings.includes(e.rating) ? `<option value="${e.rating}" selected>${uk(e.rating)}</option>` : ""}
    </select></label>
    <label>Рік <input name="year" type="number" min="1940" max="${new Date().getFullYear()}" value="${attr(e.year || "")}" placeholder="без дати"></label>
  </div>
  ${series ? `<label class="check"><span><input type="checkbox" name="series" value="1"${series.checked ? " checked" : ""}> Уся серія «${esc(nest(series.name))}» · ${books(series.total)}</span><span class="hint">Статус, оцінка і рік стануть на всі томи, яких ще немає на полиці — додадуться. На полиці серія буде одним рядком; нотатка лишається на цій книжці.</span></label>` : ""}
  <label>Примірник <select name="copy">
    <option value="" ${!e.copy ? "selected" : ""}>не вказано</option>
    <option value="paper" ${e.copy === "paper" ? "selected" : ""}>На папері</option>
    <option value="ebook" ${e.copy === "ebook" ? "selected" : ""}>E-book</option>
  </select></label>
  <label>Нотатка <textarea name="note" rows="5" placeholder="${e.status === "abandoned" ? WHY : "Кілька слів про книжку"}" data-why="${WHY}">${esc(e.note || "")}</textarea><span class="hint">Її бачать усі під книжкою.</span></label>
  <label>Для себе <textarea name="memo" rows="2" maxlength="2000" placeholder="Чому хочу прочитати, що не забути">${esc(e.memo || "")}</textarea><span class="hint">Бачите лише ви.</span></label>
  <div class="actions">
    ${entry ? `<button type="submit" class="btn danger" formaction="/api/entry/${encodeURIComponent(book.id)}/remove" formnovalidate>Прибрати з полиці</button>` : ""}
    <span class="grow"></span>
    <button class="btn primary">Зберегти</button>
  </div>
</form>`;
}

// ---- shelves (/me and /@<username>) ----

// The volumes of one series with the same status and year fold into one row (Max, 2026-10-23: a series
// read in one summer shouldn't take eight rows of the shelf). The row stands where the first volume was,
// carries the volume with a note (else the lowest number) as its entry, and the mean rating; rows keep
// `_prevYear` so year headings stay right. `server.libraryRows` puts `series` on each row.
function foldSeries(rows) {
  const out = [];
  const groups = new Map();
  for (const r of rows) {
    const key = r.series && `${r.series.key}|${r.status || ""}|${r.year ?? ""}|${r.kids ? 1 : 0}`;
    const g = key && groups.get(key);
    if (g) g.volumes.push(r);
    else {
      const row = key ? { ...r, volumes: [r] } : r;
      if (key) groups.set(key, row);
      out.push(row);
    }
  }
  return out.map((r) => {
    if (!r.volumes) return r;
    if (r.volumes.length < 2) return r.volumes[0];
    const vols = r.volumes.sort((a, b) => a.series.n - b.series.n);
    const rep = vols.find((v) => v.note) || vols[0];
    const rated = vols.filter((v) => v.rating != null);
    const rating = rated.length ? Math.round((rated.reduce((s, v) => s + v.rating, 0) / rated.length) * 2) / 2 : null;
    // Named the way the reader's books are: «Фундація» when any of them is Ukrainian, not «Foundation series».
    const uk = vols.find((v) => /[а-яіїєґ]/i.test(v.book.title) && /[а-яіїєґ]/i.test(v.series.name));
    return { ...rep, _prevYear: r._prevYear, rating, volumes: vols, series: { ...rep.series, name: (uk || rep).series.name } };
  });
}

// A series on a shelf: the first volume's cover (Max, 2026-10-28: a fan broke the row's layout), the series' name, «серія · 8 томів» (or «3 з 8» when the
// reader has some of it), one rating and status, the note. The volumes are listed on the book page, not
// here (Max, 2026-10-23); each keeps an anchor so a feed link to /@user#<volume> still lands on the row.
function seriesRow(r, { action = "", data = "", by = "" } = {}) {
  const vols = r.volumes;
  const b = r.book;
  const badge = vols.length < r.series.total ? `серія · ${vols.length} з ${r.series.total}` : `серія · ${count(vols.length, "том", "томи", "томів")}`;
  return `<article class="row series-row" id="${attr(r.id)}"${data}>
  <a class="cover-link" href="${attr(b.href)}">${cover(vols[0].book, "md")}</a>
  <div class="row-body">
    <h3><a href="${attr(b.href)}">${esc(r.series.name)}</a> <span class="badge">${badge}</span></h3>
    <p class="by">${b.author ? authorLinks(b.author) : ""}</p>
    <p class="meta">${entryMeta(r)}</p>
    ${noteLine(by, r, b)}
    ${r.memo ? memoLine(r.memo) : ""}
    ${vols.filter((v) => v.id !== r.id).map((v) => `<span id="${attr(v.id)}"></span>`).join("")}
  </div>
  ${action ? `<div class="row-act">${action}</div>` : ""}
</article>`;
}

// The same list twice: /me is the signed-in reader's own shelf with «змінити» on every row (the only
// place where status, rating and notes are edited); /@<username> is that reader's public shelf, where a
// signed-in visitor sees what they share and can want any book in one tap.
// A long list (a reader's 1,000 books, a publisher's 8,000) comes in two parts (2026-10-26, Max: «можливо варто
// додати пейджер»): the page carries the first rows, which is all «Показати ще» shows at first anyway, and app.js
// fetches the rest with ?rest right after the page opens, so search and the tabs still find every book. On a slow
// phone the shelf was 640 KB and 7,500 elements, ready to use after 4 s. `items` are [html, counts]; counts is
// false for a row the first view hides (the reader's «Дитяча полиця»).
const FIRST = { rows: 60, grid: 24 }; // app.js's STEP: what «Показати ще» shows at first
function twoParts(items, n, part) {
  let seen = 0;
  let cut = items.length;
  if (items.filter(([, c]) => c !== false).length > n + 10) // app.js shows up to STEP + 10 without the button
    for (let i = 0; i < items.length; i++) if (items[i][1] !== false && ++seen > n) { cut = i; break; }
  const html = (xs) => xs.map(([h]) => h).join("\n");
  if (part === "rest") return html(items.slice(cut));
  return { first: html(items.slice(0, cut)), rest: cut < items.length ? ` data-rest="${items.length - cut}"` : "" };
}

function libraryPage({ about = null, star = false, og = "", yours = null, part = "", clubTopics = [], lists = [], savedLists = [], favOffer = null, rows, user, reader, own = false, mineIds = null, mineDirect = null, following = false, follows = { followers: [], following: [] }, now = null, diary = false }) {
  const year = new Date().getFullYear();
  // Stars in the row only for the reader's own entry of this very book (not one reached through a
  // translation or a series, where a rating would land on another book).
  const rateable = (e, id) => e.status === "read" && e.rating == null && !e.via && mineDirect?.has(id);
  // «Дитяча полиця» (Max, 2026-10-23): books kept for the children have a tab of their own and count in none
  // of the reader's numbers or other tabs.
  const kids = rows.filter((r) => r.kids);
  const mine = rows.filter((r) => !r.kids);
  const read = mine.filter((r) => r.status === "read").length;
  const thisYear = mine.filter((r) => r.status === "read" && r.year === year);
  const rated = thisYear.filter((r) => r.rating != null);
  const common = mineIds && !own ? rows.filter((r) => mineIds.has(r.id)) : [];
  const genres = GENRES.filter((g) => rows.some((r) => (r.book.tags || []).includes(g)));
  // Quick picks over the shelf (Max 2026-11-24, from his maxua.com/books): «4,5+», «Українською» and the
  // reader's three biggest genre families; one at a time, a second tap lets go (app.js `filters.pick`).
  const fams = new Map();
  for (const r of mine) for (const k of famsOf(r.book)) fams.set(k, (fams.get(k) || 0) + 1);
  const picks = [
    ...(mine.some((r) => r.rating >= 4.5) ? [["top", "4,5+"]] : []),
    ...(mine.some((r) => isUk(r.book)) && mine.some((r) => !isUk(r.book)) ? [["uk", "Українською"]] : []),
    ...[...fams].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => [`f:${k}`, FAMILIES.find(([key]) => key === k)[1]]),
  ];
  // «Є у ваших · N» first on one's own shelf (yours: server.js yoursOf, Max 2026-11-28): the wanted books one's own shops
  // or library branches have now.
  if (own && yours?.size) picks.unshift(["yours", `Є у ваших · ${yours.size}`]);
  const pickRow = picks.length > 1 || picks[0]?.[0] === "yours" ? `<div class="shelf-picks">${picks.map(([v, l]) => `<button type="button" class="chip" data-pick-v="${attr(v)}">${esc(l)}</button>`).join("")}</div>` : "";
  // Another reader's tabs say what they did («Читає»), since we don't know how they'd say it themselves.
  const tabs = [
    ["", "Усі", mine.length],
    ["read", own ? "Прочитано" : "Прочитане", read],
    ["reading", own ? "Читаю" : "Читає", mine.filter((r) => r.status === "reading").length],
    ["want", own ? "Хочу прочитати" : "Хоче прочитати", mine.filter((r) => r.status === "want").length],
    ["abandoned", "Покинуто", mine.filter((r) => r.status === "abandoned").length],
    ["paper", "На папері", mine.filter((r) => r.copy === "paper").length],
    ...(common.length ? [["common", "Спільні", common.length]] : []),
    ["kids", "Дитяча полиця", kids.length],
  ].filter(([k, , n]) => !k || n || (own && ["read", "reading", "want"].includes(k)));
  const sub = [books(mine.length), kids.length ? `${kids.length} на дитячій полиці` : "", count(read, "прочитана", "прочитані", "прочитаних"), thisYear.length ? `${thisYear.length} цього року` : "", read ? `<a href="${attr(reader.href)}/stats">статистика</a>` : "", own ? `<a href="/diary">щоденник</a>` : "", common.length ? `<b>${common.length} ${plural(common.length, "спільна", "спільні", "спільних")} з вами</b>` : "", follows.followers.length ? `<a href="#follows">${count(follows.followers.length, "читач стежить", "читачі стежать", "читачів стежать")}</a>` : "", own ? joined(reader.created) : "", own ? `<a href="${attr(reader.href)}?public">як бачать інші</a> · <a href="/settings">налаштування</a>` : `<span class="muted">@${esc(reader.username)}</span>`, own ? "" : joined(reader.created)].filter(Boolean).join(" · ");
  // Who follows this reader and whom they follow, as rows of names (Max, 2026-10-20: lists and counts are fine).
  const names = (list) => `<p class="small">${list.map((r) => `<a href="${attr(r.href)}">${esc(r.name)}</a>`).join(", ")}</p>`;
  const followBlock = follows.followers.length || follows.following.length ? `<div id="follows">${follows.followers.length ? `${label(own ? "Стежать за вами" : "Стежать", String(follows.followers.length))}${names(follows.followers)}` : ""}${follows.following.length ? `${label(own ? "Ви стежите за" : "Стежить за", String(follows.following.length))}${names(follows.following)}` : ""}</div>` : "";
  const list = foldSeries(rows)
    .map((r, i) => {
      const b = r.book;
      const head = r.year !== r._prevYear || i === 0 ? yearHead(r.year, rows) : "";
      const vols = r.volumes || [r];
      const search = [r.series?.name, ...vols.flatMap((v) => [v.book.title, v.book.altTitle, stripMd(v.note || "")]), b.author, b.authorOrig].join(" ").toLowerCase();
      const data = ` data-status="${r.status || ""}" data-copy="${r.copy || ""}" data-common="${vols.some((v) => common.includes(v)) ? 1 : ""}" data-kids="${r.kids ? 1 : ""}" data-tags="${attr((b.tags || []).join("|"))}" data-fam="${famsOf(b).join("|")}" data-uk="${isUk(b) ? 1 : ""}" data-rating="${r.rating ?? ""}" data-title="${attr((r.volumes ? r.series.name : b.title).toLowerCase())}" data-search="${attr(search)}" data-order="${i}"${r.volumes ? ` data-books="${vols.length}"` : ""}`;
      const edit = b.href ? `/me${b.href}` : `/me/book/${encodeURIComponent(r.id)}`;
      const y = !r.volumes && yours?.get(r.id); // only for the chip «Є у ваших»: no line of shops under the book (Max 2026-12-07, «тут зайве»)
      // A read book without a rating gets the stars right on one's own shelf: a list added on /add is rated here in
      // a tap per book (Max 2026-12-21, the giveaway asks for 5 rated books).
      const stars = own && !r.volumes && r.status === "read" && r.rating == null ? rateLine(r.id, "", { year: false, status: "read", readIn: r.year }) : "";
      const action = own ? `${stars ? `<span class="own-rate">${stars}</span>` : ""}<a class="text-link small" href="${attr(edit)}">змінити</a>` : user && mineIds ? (mineIds.has(r.id) ? (rateable(mineIds.get(r.id), r.id) ? rateLine(r.id, "прочитано", { readIn: mineIds.get(r.id).year }) : myStatus(mineIds.get(r.id))) : "") : "";
      return [head + (r.volumes ? seriesRow(r, { action, data, by: reader.href }) : bookRow(b, { entry: r, by: reader.href, action, id: r.id, data: y ? `${data} data-yours="1"` : data })), !r.kids];
    });
  const parts = twoParts(list, FIRST.rows, part);
  if (part === "rest") return parts;
  const wants = own ? [] : mine.filter((r) => r.status === "want").slice(0, 3);
  // On a phone the sidebar comes after the whole shelf, so the lists also stand above it there, in a row
  // (Max, 2026-10-28: «Треба списки на Моє»).
  const listsHead = label(own ? "Мої списки" : "Списки", own ? `<button type="button" class="text-link" data-open="new-list">+ новий</button>` : "");
  // «Мої фаворити» (lists.js): offered once there are a few books rated 5, made only on «Зібрати список».
  // Variant B from the design canvas (Max, 2026-11-13): a fan of their covers, «×» says «Не треба».
  const fav = own && favOffer ? `<form method="post" action="/api/lists/favorites" class="fav-offer">${favOffer.books.length ? `<span class="fav-fan" aria-hidden="true">${favOffer.books.map((b) => cover(b, "xs")).join("")}</span>` : ""}<div><p><b>Мої фаворити</b>${count(favOffer.n, "ваша п'ятірка", "ваші п'ятірки", "ваших п'ятірок")}. Нові додаватимуться самі.</p><p class="acts"><button class="btn small primary" name="yes" value="1">Зібрати список</button><button class="fav-x" name="no" value="1" aria-label="Не треба" title="Не треба">×</button></p></div></form>` : "";
  const topLists = lists.length || savedLists.length || own ? `<div class="top-lists">${listsHead}${fav}${lists.length || savedLists.length || fav ? "" : `<p class="small muted">Складіть список книжок, щоб поділитися ним.</p>`}<div class="lchips">${[...lists.map((l) => [l, listMeta(l, { by: false })]), ...savedLists.map((l) => [l, `${esc(l.reader.name)} · ${books(l.count)}`])].map(([l, m]) => `<a href="${attr(l.href)}"><b>${esc(l.title)}</b><span>${m}</span></a>`).join("")}</div></div>` : "";
  // «Цього року» heads the sidebar, so it is seen without scrolling (Max, 2026-11-23).
  const yearBlock = thisYear.length ? `<div class="side-year">${label("Цього року", `<a href="${attr(reader.href)}/stats">статистика</a>`)}<div class="numbers">
      <p><b>${thisYear.length}</b>прочитано</p>
      ${rated.length ? `<p><b>${uk(Math.round((rated.reduce((s, r) => s + r.rating, 0) / rated.length) * 10) / 10)}</b>середня оцінка</p>` : ""}
      <p><b>${thisYear.filter((r) => isUk(r.book)).length}</b>українською</p>
      <p><b>${thisYear.filter((r) => r.note).length}</b>з нотатками</p>
    </div></div>` : "";
  // «Щоденник» (profileDiary): a phone has it above the shelf, a computer in the sidebar; app.js fills both.
  const diarySlot = (cls) => (diary ? `<div class="${cls}" data-pdiary="${attr(reader.href)}/diary-part${own ? "" : "?public"}"></div>` : "");
  const body = `
${pageHead({ crumbs: own ? "" : `<a href="/community">Читачі</a> / ${esc(reader.name)}`, kicker: own ? "Моя полиця" : "Полиця читача", title: starName(reader.name, star), sub, about: aboutMe(about, { own }), extra: nowBlock(now, { own }), action: own ? `<div class="acts own-acts"><a class="btn primary" href="/add">+ Додати книжки</a><a class="text-link small" href="/mcp">або голосом чи текстом у Claude чи ChatGPT</a></div>` : user?.id === reader.id ? "" : `<div class="acts">${followButton(reader, following, user)}</div>` })}
<div class="split">
  <div>
    ${topLists}
    ${diarySlot("pdy-top")}
    <div class="tabs-bar">
      <div class="tabs" data-filter="status" data-param="shelf">${tabs.map(([k, l, n]) => `<a class="tab${k === "" ? " on" : ""}" href="/@${attr(reader.username)}${k ? `?shelf=${k}` : ""}" data-v="${k}">${l} <span>${n}</span></a>`).join("")}</div>
    </div>
    <div class="shelf-tools">
      <input type="search" id="q" placeholder="шукати на полиці: назва, автор, нотатка" autocomplete="off">
      <select id="genre" aria-label="Жанр"><option value="">усі жанри</option>${genres.map((g) => `<option value="${g}">${g}</option>`).join("")}</select>
      <select id="sort" aria-label="Порядок"><option value="order">за порядком</option><option value="rating">за оцінкою</option><option value="title">за назвою</option></select>
    </div>
    ${pickRow}
    <section class="rows" id="rows"${parts.rest}>
${parts.first}
    </section>
    <p class="empty hidden" id="empty">Нічого не знайшлося.</p>
    <p class="more hidden"><button type="button" class="text-link" id="more">Показати ще <span></span> →</button></p>
  </div>
  <aside>
    ${yearBlock}
    ${diarySlot("pdy-side")}
    ${lists.length || own ? `<div class="side-own-lists${topLists ? " has-top" : ""}">${listsHead}${fav}${lists.length ? sideLists(lists, (l) => listMeta(l, { by: false })) : fav ? "" : `<p class="small muted">Складіть список книжок, щоб поділитися ним: «Найкраще про війну», «Для підлітків 12+»…</p>`}${savedLists.length ? `${label("Збережені списки")}${sideLists(savedLists, (l) => `${esc(l.reader.name)} · ${books(l.count)}`)}` : ""}</div>` : ""}
    ${clubTopics.length ? `<div class="side-club">${label("Теми в Клубі")}${sideLists(clubTopics, (t) => `${t.replies ? answers(t.replies) : "без відповідей"} · ${when({ updated: t.active })}`)}</div>` : ""}
    ${own ? `<dialog id="new-list"><div class="dlg-head"><h2>Новий список</h2><button type="button" class="dlg-x" data-close aria-label="Закрити">×</button></div>${newListForm()}</dialog>` : ""}
    ${common.length ? `${label("Спільне з вами")}<p class="small muted">${books(common.length)}, які ви обоє маєте на полиці.</p><div class="grid four">${common.slice(0, 4).map((r) => `<a href="${attr(r.book.href)}">${cover(r.book, "card")}</a>`).join("")}</div>` : ""}
    ${wants.length ? `${label("Хоче прочитати")}${minis(wants.map((r) => r.book), "xs")}` : ""}
    ${followBlock}
  </aside>
</div>
`;
  return layout({ title: own ? "Моя полиця" : reader.name, body, user, path: own ? "/me" : "/@", canonical: own ? "" : reader.href, og, noindex: true, description: own ? "" : `Книжки, які читає ${reader.name}: ${books(rows.length)}, оцінки й нотатки.`, jsonld: own ? null : { "@context": "https://schema.org", "@type": "ProfilePage", mainEntity: { "@type": "Person", name: reader.name, url: ORIGIN + reader.href } } });
}

// «Статистика» of a shelf (/@user/stats, Max 2026-11-24, variant B of canvas AU9dirwZUmhH8iYbCmkPjM, from Tanya's
// «помісячна візуалізація читання»): the years as tabs, a year's months as columns, each month's covers, and the
// year's numbers and every year as bars beside them. A month is the entry's `readOn` (Goodreads' Date Read, or the
// day it was marked «Прочитано»); books of the year with none are counted under the columns.
const MONTH_SHORT = ["січ", "лют", "бер", "кві", "тра", "чер", "лип", "сер", "вер", "жов", "лис", "гру"];
// Genre families for «Жанри по роках» (Max 2026-11-24, from his maxua.com/books): every genre of ours in one band,
// a book in the family of its first specific genre; colours in style.css (`--g-<key>`).
const FAMILIES = [
  ["fant", "Фантастика", ["фантастика", "фентезі", "жахи"]],
  ["crime", "Детективи й трилери", ["детективи", "трилери"]],
  ["classic", "Класика", ["класика", "поезія"]],
  ["fic", "Художня", ["художня", "любовні романи", "гумор", "комікси", "підліткові", "дитячі"]],
  ["biz", "Бізнес", ["бізнес", "компанії", "менеджмент", "продукт", "гроші", "розробка"]],
  ["hist", "Історія й війна", ["історія", "війна"]],
  ["non", "Нонфікшн", ["біографії", "наука", "психологія", "філософія", "мистецтво", "здоров'я", "подорожі", "саморозвиток", "суспільство"]],
];
const FAMILY_OF = new Map(FAMILIES.flatMap(([k, , gs]) => gs.map((g) => [g, k])));
const bookGenres = (b) => {
  const t = (b.tags || []).filter((g) => FAMILY_OF.has(g));
  const specific = t.filter((g) => g !== "художня");
  return specific.length ? specific : t;
};
const familyOf = (b) => FAMILY_OF.get(bookGenres(b)[0]) || "none";
const famsOf = (b) => [...new Set(bookGenres(b).map((g) => FAMILY_OF.get(g)))];

// The years as a streamgraph: one band a family, centred, each year a column that links to it. The curves
// between years share one easing (horizontal tangents), so bands never cross. No script: the SVG stretches to the
// column (preserveAspectRatio none, no strokes), year labels are HTML under it.
function genreStream(read, href) {
  const counts = new Map();
  for (const r of read) if (r.year) counts.set(r.year, (counts.get(r.year) || 0) + 1);
  const busy = [...counts].filter(([, n]) => n >= 3).map(([y]) => y);
  if (busy.length < 3) return "";
  const to = Math.max(...counts.keys());
  // From the year the shelf really starts: the first years with under 5% of the books together are left out,
  // and so is all before three empty years in a row (Max's 1990 and 2000, then 2005 on).
  let from = Math.min(...busy);
  const total = [...counts.values()].reduce((s, n) => s + n, 0);
  let before = 0;
  for (const y of [...counts.keys()].sort((a, b) => a - b)) {
    if (before + counts.get(y) > total * 0.05) { from = Math.max(from, y); break; }
    before += counts.get(y);
  }
  for (let y = from, empty = 0; y <= to; y++) {
    empty = counts.get(y) ? 0 : empty + 1;
    if (empty >= 3) from = y + 1;
  }
  while (!counts.get(from) && from < to) from++;
  const years = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const keys = [...FAMILIES.map(([k]) => k), "none"];
  const grid = new Map(years.map((y) => [y, Object.fromEntries(keys.map((k) => [k, 0]))]));
  // A book that is only «художня» goes in the grey band with no genre, as in the genre rows (Max 2026-11-24): the
  // orange band is then the books with a fiction genre of their own (romance, humour, teens, children, comics).
  const plainOnly = (b) => { const g = bookGenres(b); return g.length === 1 && g[0] === "художня"; };
  for (const r of read) if (grid.has(r.year)) grid.get(r.year)[plainOnly(r.book) ? "none" : familyOf(r.book)]++;
  // The bands are the books with a genre; those without a precise one are only counted (Max 2026-11-24: in Tanya's
  // graph their grey band filled half of it).
  const shown = keys.filter((k) => k !== "none" && years.some((y) => grid.get(y)[k]));
  const vague = years.reduce((s, y) => s + grid.get(y).none, 0);
  if (!shown.length) return "";
  const W = 1000, H = 220, pad = 8;
  const top = Math.max(...years.map((y) => shown.reduce((s, k) => s + grid.get(y)[k], 0)));
  const scale = (H - 2 * pad) / top;
  const x = (i) => (years.length === 1 ? W / 2 : (i / (years.length - 1)) * W);
  // Boundaries: for each year, the y of every band's edge, centred on the middle.
  const edges = years.map((y) => {
    const total = shown.reduce((s, k) => s + grid.get(y)[k], 0);
    let at = H / 2 - (total * scale) / 2;
    const out = [at];
    for (const k of shown) out.push((at += grid.get(y)[k] * scale));
    return out;
  });
  const f = (n) => Math.round(n * 10) / 10;
  const line = (j, back) => {
    const idx = years.map((_, i) => i);
    if (back) idx.reverse();
    return idx.map((i, n) => {
      if (!n) return `${back ? "L" : "M"}${f(x(i))},${f(edges[i][j])}`;
      const p = idx[n - 1], mx = (x(p) + x(i)) / 2;
      return `C${f(mx)},${f(edges[p][j])} ${f(mx)},${f(edges[i][j])} ${f(x(i))},${f(edges[i][j])}`;
    }).join("");
  };
  const name = (k) => (k === "none" ? "Без точного жанру" : k === "fic" ? "Любовні, гумор та інше" : FAMILIES.find(([key]) => key === k)[1]);
  const bands = shown.map((k, j) => `<path class="g-${k}" d="${line(j)}${line(j + 1, true)}Z"/>`).join("");
  // Ticks: round years (every 5th, or 2nd on a short span) plus the first and last, none crowding them (a phone
  // has room for about six).
  const step = years.length > 12 ? 5 : years.length > 6 ? 2 : 1;
  const tick = (y, i) => i === 0 || i === years.length - 1 || (y % step === 0 && y - years[0] >= Math.min(2, step / 2) && to - y >= Math.min(2, step / 2));
  const cols = years.map((y, i) => {
    const g = grid.get(y), total = keys.reduce((s, k) => s + g[k], 0);
    const w = W / Math.max(1, years.length - 1);
    // An HTML column over the graph with a CSS tooltip: it shows at once on hover (Max 2026-11-24, an SVG <title>
    // waited a second or two).
    const tip = [`${y} · ${books(total)}`, ...shown.filter((k) => g[k]).sort((a, b) => g[b] - g[a]).map((k) => `${name(k)} ${g[k]}`), g.none ? `Без точного жанру ${g.none}` : ""].filter(Boolean).join("\n");
    const left = Math.max(0, x(i) - w / 2), at = x(i) / W;
    return `<a href="${attr(href(y))}" class="${at > 0.5 ? "r" : ""}" style="left:${f((left / W) * 100)}%;width:${f((Math.min(x(i) + w / 2, W) - left) / W * 100)}%" data-tip="${attr(tip)}" aria-label="${attr(tip.replace(/\n/g, ", "))}"></a>`;
  }).join("");
  const ticks = years.map((y, i) => (tick(y, i) ? `<span style="left:${f((x(i) / W) * 100)}%">${y}</span>` : "")).join("");
  return `<div class="stats-stream">${label("Жанри по роках")}
  <div class="stream-plot"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Жанри по роках, ${years[0]}–${to}">${bands}</svg><div class="stream-cols">${cols}</div></div>
  <div class="stream-years">${ticks}</div>
  <p class="stream-legend">${shown.map((k) => `<span><i class="g-${k}"></i>${name(k)}</span>`).join("")}</p>
  ${vague ? `<p class="small muted">${count(vague, "книжки", "книжок", "книжок")} без точного жанру тут немає</p>` : ""}</div>`;
}

// Genres as rows with a bar in their family's colour, most first; books with none in one line under them.
function genreRows(list, n = 12) {
  const c = new Map();
  let none = 0, plain = 0;
  // «Художня» alone says only that no finer genre is known (Max 2026-11-24: it filled the rows): those books go in
  // the grey line under the specific genres.
  for (const r of list) {
    const g = bookGenres(r.book);
    if (!g.length) none++;
    else if (g.length === 1 && g[0] === "художня") plain++;
    else for (const x of g) if (x !== "художня") c.set(x, (c.get(x) || 0) + 1);
  }
  const top = [...c].sort((a, b) => b[1] - a[1]).slice(0, n);
  if (!top.length) return "";
  const max = top[0][1];
  const rest = [plain ? `${count(plain, "книжка", "книжки", "книжок")} просто художні` : "", none ? `${count(none, "книжка", "книжки", "книжок")} без жанру` : ""].filter(Boolean).join("<br>");
  return `<div class="stats-genres">${top.map(([g, k]) => `<p><span>${esc(cap(g))}</span><i class="g-${FAMILY_OF.get(g)}" style="width:${Math.max(2, Math.round((k / max) * 100))}%"></i><span>${k}</span></p>`).join("")}</div>${rest ? `<p class="small muted stats-rest">${rest}</p>` : ""}`;
}

// The stars a reader gives, as columns: every rating used, low to high.
function ratingCols(list) {
  const c = new Map();
  // Halves: an import may carry 4.2 or 3.75.
  for (const r of list) if (r.rating != null && r.rating > 0) { const k = Math.max(0.5, Math.round(r.rating * 2) / 2); c.set(k, (c.get(k) || 0) + 1); }
  if (!c.size) return "";
  const keys = [...c.keys()].sort((a, b) => a - b);
  const max = Math.max(...c.values());
  return `<div class="stats-cols stats-stars" style="--cols:${keys.length}">${keys.map((k) => `<div class="stats-col"><span class="n">${c.get(k)}</span><i style="--h:${Math.round((c.get(k) / max) * 100) / 100}"></i><span class="m">${uk(k)}</span></div>`).join("")}</div>`;
}

// «За всі роки» as [number, words], for the page's link picture (server.js /og/stats).
function statsAll(rows) {
  const read = rows.filter((r) => r.status === "read" && !r.kids);
  const rated = read.filter((r) => r.rating != null && r.rating > 0);
  return [
    [String(read.length), "прочитано"],
    rated.length ? [uk(Math.round((rated.reduce((s, r) => s + r.rating, 0) / rated.length) * 10) / 10), "середня оцінка"] : null,
    [String(rated.filter((r) => r.rating >= 5).length), "на 5 ★"],
    [String(read.filter((r) => isUk(r.book)).length), "українською"],
  ].filter(Boolean);
}

function statsPage({ user, reader, own, rows, year, og = "" }) {
  const read = rows.filter((r) => r.status === "read" && !r.kids);
  const years = [...new Set(read.map((r) => r.year).filter(Boolean))].sort((a, b) => b - a);
  const head = pageHead({ crumbs: `<a href="${attr(reader.href)}">${own ? "Моя полиця" : esc(reader.name)}</a> / Статистика`, kicker: own ? "Моя полиця" : "Полиця читача", title: "Статистика", sub: years.length ? count(read.length, "книжка прочитана", "книжки прочитано", "книжок прочитано") : "" });
  if (!years.length) return layout({ title: "Статистика", body: `${head}<p class="empty">${own ? "Позначте прочитані книжки з роком, і тут з'являться ваші місяці й роки." : "Тут ще немає прочитаних книжок з роком."}</p>`, user, path: own ? "/me" : "/@", noindex: true });
  if (!years.includes(year)) year = years[0];
  const yr = read.filter((r) => r.year === year);
  const months = Array.from({ length: 12 }, () => []);
  for (const r of yr) if (r.readOn) months[Number(r.readOn.slice(5, 7)) - 1].push(r);
  for (const m of months) m.sort((a, b) => (b.readOn < a.readOn ? -1 : b.readOn > a.readOn ? 1 : 0));
  const dated = months.reduce((n, m) => n + m.length, 0);
  const max = Math.max(1, ...months.map((m) => m.length));
  // The year's covers are one wall, newest first (Max 2026-11-24: «все за рік разом»); the months are a small chart in
  // the side column («другорядна інфа»), only when most of the year has them (a row of zeros misleads).
  const byMonth = dated >= Math.max(1, yr.length * 0.8);
  // A cover's tooltip names the book and the reader's own stars, at once on hover (Max 2026-11-24: «цікаво ж»).
  // A series read in the year is one cover with the count, as on the shelf (Max 2026-11-24: Dungeon Crawler Carl).
  const tipOf = (r) => [r.volumes ? `${r.series.name || r.book.title} · ${books(r.volumes.length)}` : r.book.title, r.book.author ? byline(r.book.author) : "", r.rating > 0 ? `★ ${uk(r.rating)}` : ""].filter(Boolean).join("\n");
  const wall = (list) => `<div class="stats-wall">${foldSeries(list).map((r) => `<a href="${attr(r.book.href || "#")}" data-tip="${attr(tipOf(r))}" aria-label="${attr(tipOf(r).replace(/\n/g, ", "))}">${cover(r.book, "sm")}${r.volumes ? `<span class="vols">${r.volumes.length}</span>` : ""}</a>`).join("")}</div>`;
  yr.sort((a, b) => ((b.readOn || b.updated || "") > (a.readOn || a.updated || "") ? 1 : -1));
  const now = new Date();
  const later = (i) => year === now.getFullYear() && i > now.getMonth();
  const rated = yr.filter((r) => r.rating != null);
  const href = (y) => `${reader.href}/stats?year=${y}#year`;
  const allRated = read.filter((r) => r.rating != null && r.rating > 0);
  const avg = (list) => uk(Math.round((list.reduce((s, r) => s + r.rating, 0) / list.length) * 10) / 10);
  const allGenres = genreRows(read);
  const stars = ratingCols(read);
  // «За всі роки» also when one year has a date and other books none (bot report 101: 1 of 11 in 2024, no «Оцінки»).
  const body = `
${head}
<div class="tabs stats-years" id="year">${years.map((y) => `<a class="tab${y === year ? " on" : ""}" href="${attr(href(y))}">${y}</a>`).join("")}</div>
<div class="split">
  <div>
    ${label(`${year} · ${books(yr.length)}`)}
    ${wall(yr)}
  </div>
  <aside>
    ${label(String(year))}
    <div class="numbers">
      <p><b>${yr.length}</b>прочитано</p>
      ${rated.length ? `<p><b>${avg(rated)}</b>середня оцінка</p>` : ""}
      <p><b>${yr.filter((r) => isUk(r.book)).length}</b>українською</p>
      <p><b>${yr.filter((r) => r.note).length}</b>з нотатками</p>
    </div>
    ${byMonth ? `${label("По місяцях")}<div class="stats-cols stats-mini" aria-label="Прочитано по місяцях">${months.map((m, i) => `<div class="stats-col${later(i) ? " later" : ""}" tabindex="0"><span class="n">${later(i) ? "" : m.length}</span><i style="--h:${Math.round((m.length / max) * 100) / 100}"></i><span class="m">${MONTH_SHORT[i]}</span></div>`).join("")}</div>
    ${dated < yr.length ? `<p class="small muted stats-undated">${count(yr.length - dated, "книжка", "книжки", "книжок")} без місяця</p>` : ""}` : ""}
    ${genreRows(yr, 6) ? `${label(`Жанри ${year}`)}${genreRows(yr, 6)}` : ""}
  </aside>
</div>
${years.length > 1 || read.length > yr.length ? `<div class="stats-all">
  <div>${label("За всі роки")}<div class="numbers">
    <p><b>${read.length}</b>прочитано</p>
    ${allRated.length ? `<p><b>${avg(allRated)}</b>середня оцінка</p>` : ""}
    <p><b>${allRated.filter((r) => r.rating >= 5).length}</b>на 5 ★</p>
    <p><b>${read.filter((r) => isUk(r.book)).length}</b>українською</p>
  </div></div>
  ${allGenres ? `<div>${label("Жанри")}${allGenres}</div>` : ""}
  ${stars ? `<div>${label("Оцінки", `${allRated.length} з ${read.length}`)}${stars}</div>` : ""}
</div>` : ""}
${genreStream(read, href)}`;
  const description = `${count(read.length, "книжка прочитана", "книжки прочитано", "книжок прочитано")}, ${yr.length} у ${year} році`;
  return layout({ title: own ? "Моя статистика" : `Статистика · ${reader.name}`, body, user, path: own ? "/me" : "/@", canonical: `${reader.href}/stats`, noindex: true, description, image: og ? abs(og) : "", imageSize: og ? [1200, 630] : null, wide: !!og });
}

// «Стежити» on another reader's page (the design's secondary button); pressed, it reads «✓ Стежу».
// Whom one follows is private: it only puts their activity first in the feed.
function followButton(reader, on, user, small = false) {
  if (!user) return `<a class="btn" rel="nofollow" href="/login?next=${attr(encodeURIComponent(reader.href))}">Стежити</a>`;
  return `<form method="post" action="/api/follow/${attr(reader.username)}" class="inline"><button class="btn${on ? " on" : ""}${small ? " small" : ""}" title="${on ? "Більше не стежити" : "Бачити книжки цього читача першими у стрічці"}">${on ? "✓ Стежу" : "Стежити"}</button></form>`;
}

function yearHead(year, rows) {
  const n = rows.filter((r) => (r.year ?? null) === (year ?? null)).length;
  return `<h2 class="year" data-year="${year ?? ""}">${year || "Без дати"} <span>${books(n)}</span></h2>`;
}

// ---- the homepage block about the reader (Max, 2026-11-01; revived 2026-11-04 once the reader's new landing was live) ----
// Same words as app.chytai.org.ua's landing, and the same real screenshot of the reader (Emily Wilson's «Odyssey»,
// an explained word): the computer one on wide screens, a crop of the phone one on phones. Leads to the reader.
const READER = "https://app.chytai.org.ua";
const APP_STORE = "https://apps.apple.com/ua/app/id6822684944"; // Chytai Reader, Ukraine only (out 2026-12-30)
function readerBand() {
  return `<section class="block reader-band" data-block="reader">${label("Читалка Chytai")}
<div class="rb">
  <div class="rb-text">
    <h3>Читалка з AI‑поясненнями</h3>
    <p>Виділіть незрозуміле слово, назву чи складне місце, і AI пояснить його в контексті книжки.</p>
    <p class="rb-own">Завантажуйте вже куплені книжки в форматах EPUB, PDF, MOBI або читайте безкоштовні з Вільної полиці.</p>
    <p class="rb-acts"><a href="${APP_STORE}" target="_blank" rel="noopener"><img class="rb-store" src="/app-store-badge.svg" width="141" height="48" alt="Завантажити в App Store"></a> <a class="text-link" href="/android">Для Android</a></p>
  </div>
  <a class="rb-shot" href="${READER}/" tabindex="-1" aria-hidden="true"><picture>
    <source media="(max-width: 760px)" srcset="/reader-odyssey-phone.jpg" width="720" height="960">
    <img src="/reader-odyssey-desk2.jpg" width="1200" height="750" loading="lazy" decoding="async" alt="">
  </picture></a>
</div></section>`;
}

// ---- the homepage «Що почитати» (Max, 2026-10-28: tried at /new, then «робимо її головною») ----
// Shelves by what a reader is after, not by counters; the chips (?f=) narrow every shelf at once.
// #live and #browse: search as you type replaces the shelves (app.js).
// The «Запитай Chytai» block (2026-11-15) left the homepage on 2026-11-26 (Max: «не такий прям популярний»; 27 taps
// in two weeks): /ask is «Рекомендації» in the guest's band on top instead.
// ---- What Chytai is, said the same way on the guest's homepage, the footer band, /welcome and the welcome letter
// (Max 2026-11-26: «хочеться щоб вони були близькі по тому що ми комунікуємо»). One place for the words: ABOUT.
const ABOUT = {
  title: "Проєкт для тих, хто любить книжки",
  lead: "Як Goodreads, тільки український.",
  // The band's words, no links under them (Max 2026-11-30: «Хай реєструються, потім все побачать»).
  // «щоденник читання» in place of «клуб Читай» (Max 2026-12-14, the site's /diary).
  band: "Український Goodreads + читалка з AI-поясненнями. А також щоденник читання, каталог видавництв, події і багато іншого.",
  // «Рекомендації» = /ask, not «Добірки» (Max: «добірки на головній і так є»); the Goodreads import its own row.
  parts: [
    ["shelf", "Полиця", "Позначайте прочитане, ставте оцінки, пишіть пару слів."],
    ["/import/goodreads", "Імпорт з Goodreads", "Перенесіть свою полицю: оцінки й нотатки переїдуть разом із книжками."],
    ["/publishers", "Каталог", "Книжки українських видавництв: де купити, де взяти в бібліотеці."],
    ["/calendar", "Події", "Презентації, книжкові клуби й фестивалі по всій Україні."],
    ["/ask", "Рекомендації", "Напишіть, що вам подобається, і порадимо книжки."],
    [READER + "/", "Читалка", "Пояснює слова й складні місця просто в книжці."],
  ],
};
// The shelf's link: a guest signs in, a reader adds books.
const aboutHref = (href, user) => (href === "shelf" ? (user ? "/add" : "/login") : href);
// The rows of /welcome, numbered; a title is a link too (a phone hides the links on the right).
function aboutSteps(user) {
  return `<ol class="welcome-steps">${ABOUT.parts.map(([href, name, line], i) => `<li><span class="n">0${i + 1}</span><div><h3><a href="${attr(aboutHref(href, user))}">${name}</a></h3><p>${line}</p></div>${href === "shelf" ? `<a class="text-link" href="${attr(aboutHref(href, user))}">${user ? "Додати книжки" : "Доєднатися"} →</a>` : ""}</li>`).join("")}</ol>`;
}
// The band a guest sees: on top of the homepage (Max 2026-11-26, variant D: «футер … зробити шапкою», no ×),
// at the foot of the pages people land on from a search engine (joinBand).
function aboutBand(back = "", top = false) {
  const join = attr(back ? `/login?next=${encodeURIComponent(back)}` : "/login");
  // On top of the homepage Goodreads comes first, «Доєднатися» second (Max 2026-12-22, variant Б).
  if (top)
    return `<section class="join-band join-top gr-two" data-block="intro">
  <div>
    <p class="kicker">Chytai</p>
    <p class="join-title">${ABOUT.title}</p>
    <p class="join-text">${ABOUT.band}</p>
    <a class="btn" rel="nofollow" href="${join}">Доєднатися</a>
  </div>
  <div class="gr-card">
    <p class="join-title">Є полиця на Goodreads?</p>
    <p class="join-text">Перенесіть її за хвилину: оцінки, відгуки й «хочу прочитати» переїдуть разом із книжками.</p>
    <a class="btn primary" href="/import/goodreads">Перенести з Goodreads</a>
  </div>
</section>`;
  return `<section class="join-band" data-block="join">
  <div>
    <p class="kicker">Chytai</p>
    <p class="join-title">${ABOUT.title}</p>
    <p class="join-text">${ABOUT.band}</p>
  </div>
  <a class="btn primary" rel="nofollow" href="${join}">Доєднатися</a>
</section>`;
}
// A signed-in reader with nothing on the shelf: Goodreads first, then the other ways in.
const emptyShelfBand = () => `<section class="join-band join-top" data-block="empty-shelf">
  <div>
    <p class="join-title">Ваша полиця поки порожня</p>
    <p class="join-text">Є полиця на Goodreads? Перенесіть її за хвилину, з оцінками й відгуками.</p>
  </div>
  <div class="gr-acts"><a class="btn primary" href="/import/goodreads">Перенести з Goodreads</a><a class="text-link" href="/add">Додати інакше</a></div>
</section>`;
function readPage({ lab = null, v = "", empty = false, og = "", reading = [], user, f, filters, picks, finish, ua, short, free, wanted, genres, editorials, forYou, forWhy, fresh, club = [], events = null, quiz = null }) {
  const q = (k) => (k ? `/?f=${k}` : "/");
  const chips = `<nav class="read-chips" data-block="chips">${[["", "Усе"], ...Object.entries(filters).map(([k, [n]]) => [k, n])].map(([k, n]) => (k === f ? `<span class="chip on">${n}</span>` : `<a class="chip" href="${attr(q(k))}">${n}</a>`)).join("")}</nav>`;
  const advice = (p) => `<article class="advice">
  <a class="cover-link" href="${attr(p.book.href)}">${cover(p.book, "card")}</a>
  <div>
    <h3><a href="${attr(p.book.href)}">${esc(p.book.title)}</a></h3>
    ${p.book.author ? `<p class="by">${esc(byline(p.book.author))}</p>` : ""}
    ${noteLine(p.reader.href, p.entry, p.book, "quote")}
    <p class="said">— <a href="${attr(p.reader.href)}"><b>${esc(p.reader.name)}</b></a> ${stars(p.entry.rating)}</p>
  </div>
</article>`;
  // data-block names the row for the tap counts (app.js, /admin/traffic).
  const KEYS = { "Читають зараз": "reading", "Для вас": "for-you", "Дочитують до кінця": "finish", "Українські автори": "ua", Коротке: "short", "Найбільше хочуть прочитати": "wanted", Безкоштовно: "free", "Нове у видавництвах": "fresh" };
  const row = (title, aside, items, extra) => (items.length ? `<section class="block read-row" data-block="${KEYS[title] || "row"}">${label(title, aside)}<div class="grid six">${items.map((x) => card(x.book || x, { avg: x.s?.avg ?? x.avg, extra: extra ? `<p class="meta pop-n">${extra(x)}</p>` : "" })).join("")}</div></section>` : "");
  const D = lab?.duels.find((d) => d.book.title.startsWith("Спитайте Мієчку")) || lab?.duels[0];
  const side = (x, book) => `<div class="duel-side">${stars(x.entry.rating)}${noteLine(x.reader.href, x.entry, book, "quote")}<p class="said">— <a href="${attr(x.reader.href)}"><b>${esc(x.reader.name)}</b></a></p></div>`;
  const duel = D && /[1d]/.test(v) ? `<section class="block" data-block="duel">${label("Думки розійшлися", `${count(D.rated.length, "оцінка", "оцінки", "оцінок")}, у середньому ${uk(Math.round(D.avg * 10) / 10)}`)}<div class="duel"><a class="cover-link" href="${attr(D.book.href)}">${cover(D.book, "card")}</a><div><h3><a href="${attr(D.book.href)}">${esc(D.book.title)}</a></h3><p class="by">${esc(byline(D.book.author))}</p><div class="duel-two">${side(D.hi, D.book)}${side(D.lo, D.book)}</div></div></div></section>` : "";
  const newcomers = lab && /[2d]/.test(v) ? `<section class="block" data-block="newcomers">${label("Нові полиці", `<a href="/community">усі читачі</a>`)}<div class="newc">${lab.fresh.map((r) => `<article><h3><a href="${attr(r.reader.href)}">${esc(r.reader.name)}</a></h3><p class="by">${count(r.read, "прочитана", "прочитані", "прочитаних")} · ${count(r.notes, "відгук", "відгуки", "відгуків")}</p><div class="newc-row">${r.covers.map((b) => `<a class="cover-link" href="${attr(b.href)}">${cover(b, "card")}</a>`).join("")}</div>${noteLine(r.reader.href, r.pick.entry, r.pick.book, "quote")}<p class="said">про «<a href="${attr(r.pick.book.href)}">${esc(r.pick.book.title)}</a>» ${stars(r.pick.entry.rating)}</p></article>`).join("")}</div></section>` : "";
  const loved = lab && /[3d]/.test(v) ? `<section class="block read-row" data-block="loved">${label("Улюблене в читачів", "найвищі оцінки, від 8 читачів")}<div class="grid six">${lab.best.map((w) => card(w.book, { avg: Math.round(w.avg * 10) / 10, extra: `<p class="meta pop-n">${count(w.rated.length, "оцінка", "оцінки", "оцінок")}</p>` })).join("")}</div></section>` : "";
  if (loved) finish = [];
  const all = `<a href="/community">усі відгуки</a>`;
  const day = (at) => { const n = Math.floor((Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(at.slice(0, 10))) / 864e5); return n < 1 ? "сьогодні" : n < 2 ? "вчора" : `${count(n, "день", "дні", "днів")} тому`; };
  const freshA = lab && v === "a" ? `<section class="block" data-block="fresh-a">${label("Свіжі відгуки", all)}<div class="advices six">${lab.reviews.slice(0, 6).map((x) => `<article class="advice"><a class="cover-link" href="${attr(x.book.href)}">${cover(x.book, "card")}</a><div><h3><a href="${attr(x.book.href)}">${esc(x.book.title)}</a></h3><p class="by">${esc(byline(x.book.author))}</p>${noteLine(x.reader.href, x.entry, x.book, "quote")}<p class="said">— <a href="${attr(x.reader.href)}"><b>${esc(x.reader.name)}</b></a>${x.own ? `, ${day(x.at)}` : ""} ${stars(x.entry.rating)}</p></div></article>`).join("")}</div></section>` : "";
  const freshB = lab && v === "b" ? `<section class="block" data-block="fresh-b">${label("Свіжі відгуки", all)}<div class="newc">${lab.reviews.slice(0, 3).map((x) => `<article><h3><a href="${attr(x.reader.href)}">${esc(x.reader.name)}</a></h3><p class="by">${x.own ? `${day(x.at)} ` : ""}про «<a href="${attr(x.book.href)}">${esc(x.book.title)}</a>» ${stars(x.entry.rating)}</p>${noteLine(x.reader.href, x.entry, x.book, "quote")}<p class="by shelf-by">на полиці</p><div class="newc-row">${[x.book, ...x.covers].map((b) => `<a class="cover-link" href="${attr(b.href)}">${cover(b, "card")}</a>`).join("")}</div></article>`).join("")}</div></section>` : "";
  if (freshA) picks = [];
  const css = lab ? `<style>.advices.six{row-gap:36px}.shelf-by{margin-top:14px!important}@media(max-width:760px){.advices.six .advice:nth-child(n+5){display:none}}.duel{display:grid;grid-template-columns:120px minmax(0,1fr);gap:28px}.duel .cover.card{width:120px}.duel h3{font:600 22px/1.25 var(--serif)}.duel .by,.newc .by{font-size:13px;color:var(--muted);margin-top:2px}.duel-two{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-top:16px}.duel .quote,.newc .quote{position:relative;font:italic 16px/1.45 var(--serif);margin-top:8px;display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden}.newc .quote{-webkit-line-clamp:3;margin-top:12px}.newc{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px}.newc h3{font:600 19px/1.25 var(--serif)}.newc-row{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin-top:12px;align-items:end}.newc-row .cover.card{width:100%}@media(max-width:760px){.duel{grid-template-columns:80px minmax(0,1fr);gap:16px}.duel .cover.card{width:80px}.duel-two{grid-template-columns:1fr;gap:18px}.newc{grid-template-columns:1fr;gap:28px}}</style>` : "";
  const body = `
${!user && !f ? aboutBand("", true) : ""}${user && empty && !f ? emptyShelfBand() : ""}
<section class="hero">
  <h1>Я шукаю</h1>
  <form class="search-box big" action="/search" role="search">${plainBox()}<span class="enter">Enter ↵</span></form>
  ${f ? `<p class="ask-link">Або <a class="text-link" href="/ask">напишіть, що вам сподобалось</a>, і порадимо книжки.</p>` : ""}
  ${chips}
</section>
<div id="live" data-block="search"></div>
${css}<div id="browse">
${picks.length ? `<section class="block" data-block="picks">${label("Читачі радять", "оцінка 4,5+ і пару слів чому")}<div class="advices">${picks.map(advice).join("")}</div></section>` : ""}
${freshA}${freshB}${duel}${newcomers}
${row("Для вас", forWhy, forYou)}
${events ? calHome(events) : ""}
${/* «Обговорюють зараз» above the quiz (Max 2026-12-26). */ !f && club.length ? `<section class="block" data-block="club">${label("Обговорюють зараз", `<a href="/club">Клуб Chytai</a>`)}<div class="club-topics">${club.map((t) => clubRow(t, { tight: true })).join("")}</div></section>` : ""}
${quiz ?`<section class="block quiz-home" data-block="quiz">${label("Квіз", `<a href="/quiz">усі квізи</a>`)}<a class="quiz-row" href="/quiz/${attr(quiz.id)}"><span class="t">${esc(quiz.title)}</span><span class="s">${quizSub(quiz)}</span></a></section>` : ""}
${row("Читають зараз", `<a href="/community">усі читачі</a>`, reading, (x) => `<a href="${attr(x.reader.href)}">${esc(x.reader.name)}</a>`)}
${!f && editorials.length ? `<section class="block editorials" data-block="editorials">${label("Добірки Chytai", `<a href="/lists">усі списки</a>`)}<div class="lgrid">${editorials.map(listCard).join("")}</div></section>` : ""}
${loved}${row("Дочитують до кінця", "ніхто не покинув", finish, (w) => `дочитали ${w.s.finished}`)}
${!f ? readerBand() : ""}
${f ? row("Українські автори", "", ua) : ""}
${f ? row("Найбільше хочуть прочитати", "", wanted, (x) => `${x.n} ${plural(x.n, "хоче", "хочуть", "хочуть")}`) : ""}
${f ? row("Безкоштовно", "класика в Читалці", free.map((b) => ({ book: b }))) : ""}
</div>`;
  return layout({ title: "", body, user, path: "/", home: true, canonical: "/", og, description: "Що почитати далі: книжки з оцінками й нотатками читачів.", jsonld: { "@context": "https://schema.org", "@type": "WebSite", name: "Chytai", url: ORIGIN, image: `${ORIGIN}/icon.png`, inLanguage: "uk", potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${ORIGIN}/search?q={q}` }, "query-input": "required name=q" } } });
}

// ---- /admin/genres-trial: our genres next to Haiku's for 200 books (genretrial.js) ----

function genreTrialPage({ user, st, running, all = {}, href }) {
  const items = st?.items || [];
  const changed = items.filter((x) => !x.error && x.after[0] !== x.before[0]);
  const show = (gs) => (gs.length ? gs.map((g) => esc(cap(g))).join(", ") : `<span class="muted">—</span>`);
  const row = (x) => `<tr${x.after[0] !== x.before[0] ? ' class="diff"' : ""}><td><a href="${attr(href(x.id))}">${esc(x.title)}</a><br><span class="small muted">${esc(x.author)}</span></td><td>${show(x.before)}</td><td>${x.error ? `<span class="error small">${esc(x.error)}</span>` : show(x.after)}</td></tr>`;
  const body = `
${pageHead({ crumbs: `<a href="/admin/catalog">Каталог</a>`, kicker: "Проба", title: "Жанри від Haiku", sub: st ? [`промпт v${st.prompt || 1}`, `${st.done} з ${st.total}`, `основний жанр змінився у ${changed.length}`, st.errors ? `помилок ${st.errors}` : "", `$${(st.cost || 0).toFixed(3)}`, running ? "іде…" : st.finished ? "готово" : "зупинилось"].filter(Boolean).join(" · ") : "Ще не запускали. 200 випадкових книжок з полиць читачів, на сайті нічого не змінюється." })}
${st?.key ? `<p class="small muted">Посилання для Claude (тільки назви й жанри): <a href="/genres-trial/${attr(st.key)}">chytai.org.ua/genres-trial/${esc(st.key)}</a></p>` : ""}
<section class="block">
  ${label("Весь каталог", all.at ? `промпт v${all.prompt}` : "")}
  <p>${[`з жанрами від Haiku ${books(all.have || 0)}`, all.at ? `цей прогін ${all.done} з ${all.total}` : "", all.errors ? `помилок ${all.errors}` : "", all.at ? `усього $${(all.cost || 0).toFixed(2)}` : "", all.running ? "іде…" : all.finished ? "готово" : all.stopped ? "зупинено" : ""].filter(Boolean).join(" · ")}</p>
  <form method="post" action="/admin/genres-all">${all.running ? `<input type="hidden" name="stop" value="1"><button class="btn">Зупинити</button>` : `<button class="btn primary">${all.have ? "Продовжити (тільки книжки без жанру від Haiku)" : "Прогнати весь каталог"}</button>`}</form>
</section>
${running ? "" : `<form method="post" action="/admin/genres-trial"><button class="btn primary">${st ? "Прогнати ще 200 інших" : "Запустити"}</button></form>`}
${items.length ? `<div class="tabs" data-trial><button type="button" class="tab on" data-v="diff">Змінилось <span>${changed.length}</span></button><button type="button" class="tab" data-v="">Усі <span>${items.length}</span></button></div>
<table class="trial"><thead><tr><th>Книжка</th><th>Було</th><th>Стало (Haiku)</th></tr></thead><tbody>${[...changed, ...items.filter((x) => !changed.includes(x))].map(row).join("")}</tbody></table>
<script>(() => { const t = document.querySelector(".trial"); const set = (v) => t.classList.toggle("only-diff", v === "diff"); set("diff"); document.querySelector("[data-trial]").addEventListener("click", (e) => { const b = e.target.closest(".tab"); if (!b) return; document.querySelectorAll("[data-trial] .tab").forEach((x) => x.classList.toggle("on", x === b)); set(b.dataset.v); }); })();</script>` : ""}
${running || all.running ? `<script>setTimeout(() => location.reload(), 5000)</script>` : ""}`;
  return layout({ title: "Жанри від Haiku", body, user, path: "/admin" });
}

// ---- /admin/lang-trial: isRussian() next to Haiku's language for 200 doubtful editions (langtrial.js) ----

function langTrialPage({ user, st, running, all = {}, differs, href }) {
  const items = st?.items || [];
  const changed = items.filter(differs);
  const NAMES = { uk: "українська", ru: "російська", en: "англійська", other: "інша", unknown: "не знає", "не ru": "не російська" };
  const row = (x) => `<tr${differs(x) ? ' class="diff"' : ""}><td><a href="${attr(href(x.id))}">${esc(x.title)}</a><br><span class="small muted">${esc(x.author)}</span></td><td>${esc(NAMES[x.before] || x.before)}</td><td>${x.error ? `<span class="error small">${esc(x.error)}</span>` : esc(NAMES[x.after] || x.after)}</td></tr>`;
  const body = `
${pageHead({ crumbs: `<a href="/admin/catalog">Каталог</a>`, kicker: "Проба", title: "Мова від Haiku", sub: st ? [`промпт v${st.prompt}`, `${st.done} з ${st.total}`, `сумнівних у каталозі ${st.pool}`, `не згоден у ${changed.length}`, st.errors ? `помилок ${st.errors}` : "", `$${(st.cost || 0).toFixed(3)}`, running ? "іде…" : st.finished ? "готово" : "зупинилось"].filter(Boolean).join(" · ") : "Ще не запускали. Усі книжки з кириличною назвою без і/ї/є/ґ і ы/э/ъ/ё і без мови від магазину; на сайті нічого не змінюється." })}
${st?.key ? `<p class="small muted">Посилання для Claude (тільки назви й мови): <a href="/lang-trial/${attr(st.key)}">chytai.org.ua/lang-trial/${esc(st.key)}</a></p>` : ""}
<section class="block">
  ${label("На сайті: увесь каталог", all.at ? `промпт v${all.prompt}` : "")}
  <p>${[`з мовою від Haiku ${books(all.have || 0)}`, all.at ? `останній прогін ${all.done} з ${all.total}` : "", all.errors ? `помилок ${all.errors}` : "", all.at ? `усього $${(all.cost || 0).toFixed(2)}` : "", all.running ? "іде…" : all.finished ? "готово, далі нові кожні 6 годин" : ""].filter(Boolean).join(" · ")}</p>
</section>
${running ? "" : `<form method="post" action="/admin/lang-trial"><button class="btn">${st ? "Прогнати знову (усі сумнівні)" : "Запустити"}</button></form>`}
${items.length ? `<div class="tabs" data-trial><button type="button" class="tab on" data-v="diff">Не згоден <span>${changed.length}</span></button><button type="button" class="tab" data-v="">Усі <span>${items.length}</span></button></div>
<table class="trial"><thead><tr><th>Книжка</th><th>Зараз на сайті</th><th>Haiku</th></tr></thead><tbody>${[...changed, ...items.filter((x) => !changed.includes(x))].map(row).join("")}</tbody></table>
<script>(() => { const t = document.querySelector(".trial"); const set = (v) => t.classList.toggle("only-diff", v === "diff"); set("diff"); document.querySelector("[data-trial]").addEventListener("click", (e) => { const b = e.target.closest(".tab"); if (!b) return; document.querySelectorAll("[data-trial] .tab").forEach((x) => x.classList.toggle("on", x === b)); set(b.dataset.v); }); })();</script>` : ""}
${running ? `<script>setTimeout(() => location.reload(), 5000)</script>` : ""}`;
  return layout({ title: "Мова від Haiku", body, user, path: "/admin" });
}

// ---- /admin/orig-trial: the original Haiku names for readers' Ukrainian books (origtrial.js) ----

function origTrialPage({ user, st, running, all = {}, href }) {
  const items = st?.items || [];
  const found = items.filter((x) => x.kind === "translation");
  const said = (x) => (x.error ? `<span class="error small">${esc(x.error)}</span>` : x.kind === "translation" ? `<b>${esc(x.orig)}</b><br><span class="small muted">${esc(x.origAuthor)} · ${esc(x.lang)}${x.inCatalog ? ` · <a href="${attr(href(x.inCatalog))}">є в каталозі</a>` : ""}</span>` : `<span class="muted">${x.kind === "ukrainian" ? "українська книжка" : "не знає"}</span>`);
  const row = (x) => `<tr${x.kind === "translation" ? ' class="diff"' : ""}><td><a href="${attr(href(x.id))}">${esc(x.title)}</a><br><span class="small muted">${esc(x.author)}</span></td><td>${said(x)}</td></tr>`;
  const body = `
${pageHead({ crumbs: `<a href="/admin/catalog">Каталог</a>`, kicker: "Проба", title: "Оригінали від Haiku", sub: st ? [`промпт v${st.prompt}`, `${st.done} з ${st.total}`, `без оригіналу на полицях ${st.pool}`, `знайшов ${found.length}`, `з них у каталозі ${found.filter((x) => x.inCatalog).length}`, st.errors ? `помилок ${st.errors}` : "", `$${(st.cost || 0).toFixed(3)}`, running ? "іде…" : st.finished ? "готово" : "зупинилось"].filter(Boolean).join(" · ") : "Ще не запускали. 200 випадкових українських книжок з полиць читачів, для яких ми не знаємо оригіналу; на сайті нічого не змінюється." })}
${st?.key ? `<p class="small muted">Посилання для Claude (тільки назви): <a href="/orig-trial/${attr(st.key)}">chytai.org.ua/orig-trial/${esc(st.key)}</a></p>` : ""}
<section class="block">
  ${label("На сайт: увесь каталог", all.at ? `промпт v${all.prompt}` : "")}
  <p>${[`з відповіддю Haiku ${books(all.have || 0)}`, all.at ? `цей прогін ${all.done} з ${all.total}` : "", all.errors ? `помилок ${all.errors}` : "", all.at ? `усього $${(all.cost || 0).toFixed(2)}` : "", all.running ? "іде…" : all.finished ? "готово, далі нові кожні 6 годин" : ""].filter(Boolean).join(" · ")}</p>
  ${all.running ? "" : `<form method="post" action="/admin/orig-trial"><input type="hidden" name="all" value="1"><button class="btn primary">Прогнати всі й поставити на сайт</button></form>`}
</section>
${running ? "" : `<form method="post" action="/admin/orig-trial"><button class="btn">${st ? "Прогнати ще 200 інших" : "Запустити"}</button></form>`}
${items.length ? `<div class="tabs" data-trial><button type="button" class="tab on" data-v="diff">Переклади <span>${found.length}</span></button><button type="button" class="tab" data-v="">Усі <span>${items.length}</span></button></div>
<table class="trial"><thead><tr><th>Книжка</th><th>Оригінал (Haiku)</th></tr></thead><tbody>${[...found, ...items.filter((x) => !found.includes(x))].map(row).join("")}</tbody></table>
<script>(() => { const t = document.querySelector(".trial"); const set = (v) => t.classList.toggle("only-diff", v === "diff"); set("diff"); document.querySelector("[data-trial]").addEventListener("click", (e) => { const b = e.target.closest(".tab"); if (!b) return; document.querySelectorAll("[data-trial] .tab").forEach((x) => x.classList.toggle("on", x === b)); set(b.dataset.v); }); })();</script>` : ""}
${running || all.running ? `<script>setTimeout(() => location.reload(), 5000)</script>` : ""}`;
  return layout({ title: "Оригінали від Haiku", body, user, path: "/admin" });
}

// ---- /admin/ai/<key>: one catalog pass's trial (aipass.js, catalogpasses.js) ----

function aiPassPage({ user, pass, st, running, href }) {
  const items = st?.items || [];
  const changed = items.filter((x) => x.diff);
  const link = (x) => (x.links ? x.links.map((id, i) => `<a href="${attr(href(id))}">${i + 1}</a>`).join(" · ") : "");
  const row = (x) => `<tr${x.diff ? ' class="diff"' : ""}><td>${x.thumb ? `<img src="${attr(x.thumb)}" alt="" loading="lazy" style="height:72px;float:left;margin-right:.6rem">` : ""}${x.links ? esc(x.title) : `<a href="${attr(x.href || href(x.id))}">${esc(x.title)}</a>`}<br><span class="small muted">${esc(x.author || "")} ${link(x)}</span></td><td>${esc(x.before || "—")}</td><td>${x.error ? `<span class="error small">${esc(x.error)}</span>` : esc(x.after || "—")}</td></tr>`;
  const body = `
${pageHead({ crumbs: `<a href="/admin/catalog">Каталог</a>`, kicker: "Проба", title: esc(pass.name), sub: st ? [`промпт v${st.prompt}`, `${st.done} з ${st.total}`, `кандидатів ${st.pool}`, `пропонує змінити ${changed.length}`, st.errors ? `помилок ${st.errors}` : "", `$${(st.cost || 0).toFixed(3)}`, running ? "іде…" : st.finished ? "готово" : "зупинилось"].filter(Boolean).join(" · ") : `${esc(pass.what)} Ще не запускали: ${pass.size} випадкових, на сайті нічого не змінюється.` })}
${st?.key ? `<p class="small muted">Посилання для Claude: <a href="/ai-trial/${attr(pass.key)}/${attr(st.key)}">chytai.org.ua/ai-trial/${esc(pass.key)}/${esc(st.key)}</a></p>` : ""}
${running ? "" : `<form method="post" action="/admin/ai/${attr(pass.key)}"><button class="btn primary">${st ? `Прогнати ще ${pass.size} інших` : "Запустити"}</button>${st && pass.apply && !pass.allState() ? ` <button class="btn" name="all" value="1">На весь каталог (${st.pool})</button>` : ""}</form>`}
${pass.apply && pass.allState() ? `<p class="small muted">Весь каталог: ${pass.allState().done} з ${pass.allState().total}${pass.allState().finished ? ", готово" : ", іде"} · $${(pass.allState().cost || 0).toFixed(2)}</p>` : ""}
${items.length ? `<div class="tabs" data-trial><button type="button" class="tab on" data-v="diff">Пропонує змінити <span>${changed.length}</span></button><button type="button" class="tab" data-v="">Усі <span>${items.length}</span></button></div>
<table class="trial"><thead><tr><th>Що</th><th>Зараз</th><th>${/sonnet/.test(st?.model || "") ? "Sonnet" : "Haiku"}</th></tr></thead><tbody>${[...changed, ...items.filter((x) => !x.diff)].map(row).join("")}</tbody></table>
<script>(() => { const t = document.querySelector(".trial"); const set = (v) => t.classList.toggle("only-diff", v === "diff"); set("diff"); document.querySelector("[data-trial]").addEventListener("click", (e) => { const b = e.target.closest(".tab"); if (!b) return; document.querySelectorAll("[data-trial] .tab").forEach((x) => x.classList.toggle("on", x === b)); set(b.dataset.v); }); })();</script>` : ""}
${running ? `<script>setTimeout(() => location.reload(), 5000)</script>` : ""}`;
  return layout({ title: `${pass.name} · Проба`, body, user, path: "/admin" });
}

// ---- /admin/catalog: «Якість каталогу», every Claude pass over the catalog on one page ----

// What people searched for on the site in the last month (admin.searches): the most asked, and what found nothing.
function searchesBlock(s) {
  if (!s) return "";
  if (!s.total) return `<h2>Що шукають</h2>\n<p class="muted small">Поки ніхто нічого не шукав. Рахуємо з 29 жовтня; твої власні пошуки, як і роботи, не рахуються.</p>`;
  const day = (d) => new Date(`${d}T12:00`).toLocaleDateString("uk-UA", { day: "numeric", month: "short" });
  const rows = (list, hits, opened) => list.map((r) => `<tr><td><a href="/search?${attr(new URLSearchParams({ q: r.q }).toString())}">${esc(r.q)}</a></td><td>${r.n}</td>${hits ? `<td>${r.hits || `<span class="zero">0</span>`}</td>` : ""}${opened ? `<td>${r.clicks ? `${r.clicks}<span class="muted"> · №${Math.round((10 * r.pos) / r.clicks) / 10}</span>` : ""}</td>` : ""}</tr>`).join("");
  return `<h2>Що шукають</h2>
<p class="muted small">Без твоїх власних пошуків. З ${day(s.since)}: ${s.total} пошуків, ${s.queries} різних запитів, нічого не знайшли ${s.none}, переходів з результатів ${s.clicks} (<a href="/admin/traffic#taps">куди</a>).</p>
${s.outside ? `<p class="muted small">Книжки не з Chytai під результатами: показали ${s.outside.shown}, ніде не знайшли ${s.outside.none}, відкрили (нові книжки) ${s.outside.opened}.</p>` : ""}
<div class="tbl"><table><thead><tr><th>Запит</th><th>Разів</th><th>Знайдено</th>${s.picks ? `<th title="Скільки разів відкрили результат і яке в нього в середньому місце">Відкрили</th>` : ""}</tr></thead><tbody>${rows(s.top, true, !!s.picks)}</tbody></table></div>
${s.picks ? `<h2>Знайшли, але нічого не відкрили</h2>
<p class="muted small">З ${day(s.picks.since)}: щось відкрили після ${s.picks.opened} з ${s.picks.n} пошуків (${s.picks.n ? Math.round((100 * s.picks.opened) / s.picks.n) : 0}%). Нижче запити, після яких нічого не відкрили: тут промахнувся пошук або каталог.</p>
${s.picks.missed.length ? `<div class="tbl"><table><thead><tr><th>Запит</th><th>Разів</th><th>Знайдено</th></tr></thead><tbody>${rows(s.picks.missed, true)}</tbody></table></div>` : ""}` : ""}
${s.empty.length ? `<h2>Нічого не знайшли</h2>
<div class="tbl"><table><thead><tr><th>Запит</th><th>Разів</th></tr></thead><tbody>${rows(s.empty, false)}</tbody></table></div>` : ""}`;
}

function catalogAdminPage({ user, passes, claude, tiles = "", waiting = [], searches = null }) {
  const when = (iso) => (iso ? new Date(iso).toLocaleString("uk-UA", { timeZone: "Europe/Kyiv", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  const state = (a) => (a.running ? "іде" : a.finished ? when(a.finished) : a.stopped ? "зупинено" : a.at ? "перерваний" : "—");
  // One row per pass instead of a card each (Max, 2026-10-28: «каша»); what it does is in the row's tooltip and on its own page.
  const row = (p) => `<tr title="${attr(p.what)}"><th><a href="${p.href}">${esc(p.name)}</a></th>
  <td>${p.all ? books(p.all.have || 0) : `<span class="muted">лише проба</span>`}</td>
  <td>${p.all ? state(p.all) : p.trial ? when(p.trial.at) : "—"}${p.all?.errors ? ` <span class="muted">· помилок ${p.all.errors}</span>` : ""}</td>
  <td>${p.all ? `$${(p.all.cost || 0).toFixed(2)}` : p.trial ? `$${(p.trial.cost || 0).toFixed(2)}` : ""}</td></tr>`;
  const more = [["/admin/shelves", "Полиці по днях"], ["/admin/overviews", "Огляди від Claude"], ["/admin/ukfind", "Пошук українських видань"], ["/admin/readeat", "Readeat"]];
  const body = `<section class="admin">
${pageHead({ title: "Каталог" })}
${tiles}
${waiting.length ? `<h2>Чекає на тебе</h2>
<ul class="admin-queue">${waiting.map((w) => `<li><a href="${w.href}"><b>${w.n}</b>${esc(w.name)}</a></li>`).join("")}</ul>` : ""}
${searchesBlock(searches)}
<h2>Що Claude робить з каталогом</h2>
<p class="muted small">Нові книжки обробляються самі кожні 6 годин.</p>
<div class="tbl"><table class="passes"><thead><tr><th>Прогін</th><th>Зроблено</th><th>Востаннє</th><th>Коштувало</th></tr></thead>
<tbody>${passes.map(row).join("")}</tbody></table></div>
<p class="small">${more.map(([href, name]) => `<a class="text-link" href="${href}">${name}</a>`).join(" · ")}</p>
<p class="small muted">Посилання для Claude, давай тільки йому: <a href="${attr(claude)}">chytai.org.ua${esc(claude)}</a></p>
</section>
${passes.some((p) => p.all?.running || p.trial?.running) ? `<script>setTimeout(() => location.reload(), 10000)</script>` : ""}`;
  return layout({ title: "Каталог", body, user, path: "/admin" });
}

// ---- a genre (/genre/<slug>) ----

// One genre's books: the ones readers rate best, then all of them, the ones on readers' shelves first;
// what readers wrote about them on the side, and the other genres (Max, 2026-10-23).
function genrePage({ genre, rows, top, feed, others, user, part = "" }) {
  const CAP = 600; // a page of «художня» would be thousands of cards; search finds the rest
  // The note about it shows only once «Показати ще» is used up or the box filters (app.js), not under the
  // button (Max, 2026-10-28: «Що це за прикол»).
  const shelved = rows.filter((r) => r.readers).length;
  // The best rated stand above, so the list below goes on from where they end.
  const shownTop = top.length >= 3 ? top : [];
  const above = new Set(shownTop.map((x) => x.book.id));
  const rest = rows.filter((r) => !above.has(r.book.id));
  const parts = twoParts(rest.slice(0, CAP).map((r) => [card(r.book, { avg: r.avg ?? undefined, data: ` data-search="${attr([r.book.title, r.book.author, r.book.authorOrig, r.book.altTitle].join(" ").toLowerCase())}"` })]), FIRST.grid, part);
  if (part === "rest") return parts;
  const body = `
${pageHead({ kicker: "Жанр", title: esc(cap(genre)), sub: [books(rows.length), shelved ? `${shelved} на полицях читачів` : ""].filter(Boolean).join(" · ") })}
${shownTop.length ? `<section class="block">
  ${label("Найвище оцінені читачами")}
  <div class="grid six">${shownTop.map((x) => card(x.book, { avg: x.avg, extra: `<p class="meta pop-n">${count(x.rated, "оцінка", "оцінки", "оцінок")}</p>` })).join("")}</div>
</section>` : ""}
<div class="split">
  <section class="block" id="catalog">
    ${label(shownTop.length ? `Ще в жанрі · ${rest.length}` : `Усі книжки · ${rest.length}`, "спершу ті, що є в читачів")}
    <div class="shelf-tools">
      <input type="search" id="q" placeholder="назва або автор" autocomplete="off">
    </div>
    <div class="grid four" id="rows"${parts.rest}>
${parts.first}
    </div>
    <p class="empty hidden" id="empty">Нічого не знайшлося.</p>
    <p class="more hidden"><button type="button" class="text-link" id="more">Показати ще <span></span> →</button></p>
    ${rest.length > CAP ? `<p class="muted small end-note hidden" id="capnote">Тут перші ${CAP}. Решту знайде <a class="text-link" href="/search?q=${attr(encodeURIComponent(genre))}">пошук</a>.</p>` : ""}
  </section>
  <aside>
    ${feed.length ? `${label("Читачі про ці книжки")}${feedList(feed)}` : ""}
    ${others.length ? `${label("Інші жанри")}<div class="others-list">${others.map(([g, n]) => `<a href="/genre/${attr(genreSlug(g))}"><b>${esc(cap(g))}</b><span>${books(n)}</span></a>`).join("")}</div>` : ""}
  </aside>
</div>`;
  return layout({ title: cap(genre), body, user, path: "/genre", canonical: `/genre/${genreSlug(genre)}`, description: `${cap(genre)} на Chytai: ${books(rows.length)}, оцінки й нотатки читачів.` });
}

// ---- readers (/community) ----

// The note on a reader's card is their latest one and is often about another book than «зараз читає»,
// so it names its book unless that is the one being read (Max, 2026-10-23).
const noteAbout = (r) => (!r.noteBook || r.now?.books.some((n) => n.id === r.noteBook.id) ? "" : `<span class="note-book">${esc(r.noteBook.title)}:</span> `);

function readersPage({ user, feed, readers, totals, followed = new Set(), club = [] }) {
  // A reader who follows someone gets a fourth filter: only those readers.
  const tabs =[["", "усе"], ...(followed.size ? [["followed", "за ким стежу"]] : []), ["notes", "з нотатками"], ["top", "оцінки 4,5+"]];
  const body = `
${pageHead({ kicker: "Спільнота", title: "Що читають інші", sub: `${count(totals.readers, "читач", "читачі", "читачів")} · ${count(totals.rated, "книжка з оцінкою", "книжки з оцінками", "книжок з оцінками")} · ${count(totals.notes, "нотатка", "нотатки", "нотаток")}`, action: user ? "" : `<a class="btn primary" href="/login">Завести полицю</a>` })}
<div class="split wide-aside">
  <section>
    ${label("Стрічка", `<span class="tabs" data-feed-filter>${tabs.map(([v, t]) => `<button type="button" class="tab${v ? "" : " on"}" data-v="${v}">${t}</button>`).join("")}</span>`)}
    ${feedList(feed, { wide: true, followed })}
    ${club.length ? `<section class="block" data-block="club">${label("Обговорюють", `<a href="/club">усі теми</a> · <a rel="nofollow" href="/club/new">+ нова тема</a>`)}<div class="club-topics">${club.map((t) => clubRow(t)).join("")}</div></section>` : ""}
  </section>
  <aside>
    ${label("Читачі")}
    <div class="people">${readers
      .map((r) => `<div class="person"><p class="person-head"><a href="${attr(r.reader.href)}">${starName(r.reader.name, r.star)}</a>${followed.has(r.reader.id) ? `<span>стежу</span>` : r.thisYear ? `<span>${r.thisYear} цього року</span>` : ""}</p><p class="sub">${books(r.count)}, ${count(r.read, "прочитана", "прочитані", "прочитаних")}</p>${nowLine(r.now)}${r.note ? `<p class="note">${noteAbout(r)}${r.note}${r.noteBook?.go || ""}</p>` : ""}</div>`)
      .join("")}</div>
    <p class="small muted">Полиці відкриті для всіх.</p>
  </aside>
</div>`;
  return layout({ title: "Читачі", body, user, path: "/community", canonical: "/community", description: "Що читають інші: оцінки й нотатки читачів Chytai." });
}

// ---- publishers (/publishers, /publishers/:id) ----

function subscribeButton(id, on, user, primary = false) {
  const text = on ? "✓ Підписано" : primary ? "Підписатися на новинки" : "Підписатися";
  if (!user) return `<a class="btn${primary ? " primary" : ""}" rel="nofollow" href="/login?next=/publishers/${attr(id)}">${text}</a>`;
  return `<form method="post" action="/api/subscribe/${attr(id)}" class="inline"><button class="btn${primary && !on ? " primary" : ""}">${text}</button></form>`;
}

function publishersPage({ user, shelves, libraries = [] }) {
  const row = ({ shelf, items, total, fresh, subscribed }) => `<article class="pub" data-fresh="${fresh}" data-name="${attr(shelf.name.toLowerCase())}">
  <div>
    <h3><a href="/publishers/${attr(shelf.id)}">${esc(shelf.name)}</a></h3>
    <p class="tagline">${esc(shelf.tagline)}</p>
    <p class="sub">${books(total)}${fresh ? ` · ${fresh} ${plural(fresh, "нова", "нові", "нових")}` : ""}</p>
    <div class="acts">${subscribeButton(shelf.id, subscribed, user)}<a class="text-link" href="/publishers/${attr(shelf.id)}">Усі книжки →</a></div>
  </div>
  <div class="grid four">${items.map((it) => `<a class="tiny" href="${attr(it.href)}">${cover(it, "card")}<b>${esc(it.title)}</b></a>`).join("")}</div>
</article>`;
  const body = `
${pageHead({ kicker: "Вітрина", title: "Українські видавництва", sub: "Новинки підтягуються з сайтів видавництв щодня. Підпишіться, щоб бачити їх на головній." })}
<section>
  ${label(count(shelves.length, "видавництво", "видавництва", "видавництв"), `<span class="tabs" data-sort-pubs><button type="button" class="tab on" data-v="fresh">за новинками</button><button type="button" class="tab" data-v="name">за назвою</button></span>`)}
  <div class="pubs">${shelves.map(row).join("")}</div>
  <p class="muted end-note">Видавництво, якого тут немає? <a class="text-link" href="/help#write">Напишіть нам</a>, під’єднаємо.</p>
</section>
${librariesBlock(libraries)}`;
  return layout({ title: "Видавництва", body, user, path: "/publishers", canonical: "/publishers", description: "Новинки українських видавництв щодня." });
}

// A book readers like, with its stars and how many want to read it.
const favCard = (x, more = "") => card(x.item, { avg: x.avg, extra: (x.want ? `<p class="meta pop-n">${count(x.want, "хоче", "хочуть", "хочуть")} прочитати</p>` : "") + more });

// All of a publisher's books Chytai readers like (/publishers/:id/favourites, Max 2026-10-30).
function publisherFavouritesPage({ shelf, user, liked }) {
  const body = `
${pageHead({ crumbs: `<a href="/publishers">Видавництва</a> / <a href="/publishers/${attr(shelf.id)}">${esc(shelf.name)}</a>`, kicker: esc(shelf.name), title: "Фаворити читачів Chytai", sub: books(liked.length) })}
<section class="block">
  ${liked.length ? `<div class="grid six">${liked.map((x) => favCard(x)).join("")}</div>` : `<p class="empty">Читачі ще не оцінили книжок цього видавництва.</p>`}
</section>`;
  return layout({ title: `Фаворити читачів · ${shelf.name}`, body, user, path: "/publishers", canonical: `/publishers/${encodeURIComponent(shelf.id)}/favourites`, description: `Книжки ${shelf.name}, які читачі Chytai оцінили найвище або хочуть прочитати.` });
}

// What readers do with one of the publisher's books, one line a book (server.js feedByBook): two readers, then how
// many more; the note, when there is one, is the first reader's.
function bookFeedRow(list) {
  const { book, series, entry: e } = list[0];
  const who = (r, t) => `<span class="who"><a href="${attr(r.reader.href)}"><b>${esc(r.reader.name)}</b></a> ${did(r.entry)}${t ? ` · ${esc(t)}` : ""}</span>`;
  const rest = list.length - 2;
  return `<article class="feed-row${e.note ? " noted" : ""}" data-rating="${e.rating ?? ""}">
  <a class="cover-link" href="${attr(book.href)}">${cover(book, "xs")}</a>
  <div><a class="title" href="${attr(book.href)}">${esc(series ? series.name : book.title)}</a>${list.slice(0, 2).map((r, i) => who(r, i === 0 ? when(r.entry) : "")).join("")}${rest > 0 ? `<span class="who">і ще ${count(rest, "читач", "читачі", "читачів")}</span>` : ""}${noteLine(list[0].reader.href, e, book)}</div>
</article>`;
}

// The publisher's button: what a subscription gives, as a hint before and one line after (Max, 2026-11-13).
const SUB_GIVES = "Нові книжки прийдуть у п'ятничному листі й будуть першими в «Нове у видавництвах» на головній.";
function publisherSubscribe(shelf, subscribed, user) {
  if (subscribed && user) return `<div class="sub-act">${subscribeButton(shelf.id, true, user, true)}<p class="sub-note">${SUB_GIVES}</p></div>`;
  return `<div class="sub-act">${subscribeButton(shelf.id, false, user, true)}<p class="sub-tip" role="tooltip">${SUB_GIVES}</p></div>`;
}

function publisherPage({ shelf, subscribed, user, fresh, liked = [], feed = [], similar = [], all = 0, small = false, visible = (s) => s.items, part = "" }) {
  const items = visible(shelf);
  const parts = twoParts(items.map((it) => [card(it, { data: ` data-genre="${attr((it.genres || []).join("|"))}"${it.isNew ? ' data-fresh="1"' : ""} data-avail="${attr(it.status || "")}" data-search="${attr([it.title, it.author, it.authorOrig, it.altTitle].join(" ").toLowerCase())}"` })]), small ? Infinity : FIRST.grid, part);
  if (part === "rest") return parts;
  const newCount = items.filter((it) => it.isNew).length;
  // Filter chips from the publisher's own categories: only those with a few books that don't cover the
  // whole shelf, and only when there are at least two («Повне зібрання творів Лесі Українки 1» is a series,
  // not a genre; Комора's one real category alone filters nothing useful). «Нові» first; four genres in sight,
  // the rest behind «ще N» (on a phone: one row that scrolls).
  let genres = [...items.flatMap((it) => it.genres || []).reduce((m, g) => m.set(g, (m.get(g) || 0) + 1), new Map())].filter(([, n]) => n >= 3 && n < items.length).sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (genres.length < 2) genres = [];
  const SHOWN = 4;
  const chips = small || (!genres.length && !newCount) ? "" : `<div class="tabs wrap genres" data-filter="genre"><button type="button" class="tab on" data-v="">Усі <span>${items.length}</span></button>${newCount && newCount < items.length ? `<button type="button" class="tab" data-v="*new">Нові <span>${newCount}</span></button>` : ""}${genres.map(([g, n], i) => `<button type="button" class="tab${i >= SHOWN ? " more-g" : ""}" data-v="${attr(g)}">${esc(g)} <span>${n}</span></button>`).join("")}${genres.length > SHOWN ? `<button type="button" class="g-more">ще ${genres.length - SHOWN}</button>` : ""}</div>`;
  // No filter by stock («Є · Очікується · Передзамовлення · Немає»): the site is for readers, not shopping (Max, 2026-10-28).
  // A book of another publisher that this one sells (Старий Лев's shop) says whose it is.
  const whose = (x) => (shelf.kind === "publisher" && x.item.edition ? `<p class="meta muted">вид. ${esc(x.item.edition)}</p>` : "");
  const catalog = `<section class="block" id="catalog">
    ${label(small ? `Книжки · ${items.length}` : `Каталог · ${items.length}`)}
    ${small ? "" : `<div class="shelf-tools">
      <input type="search" id="q" placeholder="назва або автор" autocomplete="off">
    </div>`}
    ${chips}
    <div class="grid ${small ? "five" : "four"} cat" id="rows"${parts.rest}>
${parts.first}
    </div>
    <p class="empty hidden" id="empty">Нічого не знайшлося.</p>
    <p class="more hidden"><button type="button" class="text-link" id="more">Показати ще <span></span> →</button></p>
  </section>`;
  const readers = feed.length ? `<div data-block="pub-feed">${label("Читачі про ці книжки")}<div class="feed">${feed.map(bookFeedRow).join("")}</div></div>` : "";
  const near = `<div data-block="pub-similar">${label(similar.length ? "Схожі видавництва" : "Інші видавництва", `<a href="/publishers">усі ${all}</a>`)}${similar.length ? `<div class="others-list">${similar.map((o) => `<a href="/publishers/${attr(o.shelf.id)}"><b>${esc(o.shelf.name)}</b><span>${books(o.total)}</span></a>`).join("")}</div>` : ""}</div>`;
  const body = `
${pageHead({ crumbs: `<a href="/publishers">Видавництва</a> / ${esc(shelf.name)}`, kicker: shelf.kind === "audio" ? "Аудіокнигарня" : "Видавництво", title: esc(shelf.name), lead: esc(shelf.tagline), sub: [books(items.length), newCount ? `${newCount} ${plural(newCount, "нова", "нові", "нових")}` : "", `<a href="${attr(shelf.url)}" target="_blank" rel="noopener">${esc(host(shelf.url))} ↗</a>`].filter(Boolean).join(" · "), action: publisherSubscribe(shelf, subscribed, user) })}
${liked.length >= 3 ? `<section class="block" data-block="liked">
  ${label("Фаворити читачів Chytai", liked.length > 6 ? `<a href="/publishers/${attr(shelf.id)}/favourites">усі ${liked.length}</a>` : "")}
  <div class="grid six slide">${liked.slice(0, 6).map((x) => favCard(x, whose(x))).join("")}</div>
</section>` : ""}
${fresh.length ? `<section class="block">
  ${label("Нове", newCount > fresh.length ? `<a href="#catalog" data-pick="*new">усі ${newCount}</a>` : "")}
  <div class="grid six slide">${fresh.map((it) => card(it)).join("")}</div>
</section>` : ""}
${small ? `${catalog}
<div class="split pub-low">${readers ? `<section>${readers}</section>` : ""}<aside>${near}</aside></div>` : `<div class="split">
  ${catalog}
  <aside>
    ${readers}
    ${near}
  </aside>
</div>`}`;
  return layout({ title: shelf.name, body, user, path: "/publishers", canonical: `/publishers/${encodeURIComponent(shelf.id)}`, description: `${shelf.tagline}. ${books(items.length)} на Chytai: оцінки й нотатки читачів, де взяти.`, jsonld: { "@context": "https://schema.org", "@type": "Organization", name: shelf.name, url: shelf.url, ...(shelf.tagline ? { description: shelf.tagline } : {}) } });
}

// ---- «Не обов'язково купувати» (/libraries, Max 2026-12-03) ----

// Modern, popular books on the shelf now at Kyiv's central library or the central children's library (server.js
// libraryFree), most readers first; a tab per library; the shops' price under a cover says what one saves.
// «Щоденник читання» (Max 2026-12-14, variant А + Д1 of canvas 7A1WpkN9Xq6RrFmNf7WojW): the page is drawn by
// public/diary.js from the browser's copy (a guest's only copy) and, signed in, the account's diary. On a phone the
// card «Записати читання» comes first; on a computer it stands on the right, the week and the days on the left.
function diaryPage({ user, reading = [], site, others = [] }) {
  const data = JSON.stringify({ acct: user ? user.id : "", site, reading }).replace(/</g, "\\u003c");
  const body = `<div class="dy">
<div class="dy-h"><h1>Щоденник читання</h1><p class="lead dy-lead${user ? " hidden" : ""}">Читай більше зі щоденником.</p></div>
<div class="dy-cols">
<aside class="dy-side" data-block="diary"><div class="dy-rec" id="dy-rec"></div>
${user ? "" : `<p class="dy-more" id="dy-more">Записи лишаються в цьому браузері. <a href="/login?next=%2Fdiary">Увійдіть</a>, якщо хочете бачити їх на телефоні й у Читалці.</p>`}</aside>
<div class="dy-main" id="dy-main" data-block="diary-days"></div>
</div>
${others.length ? `<section class="block read-row dy-others" data-block="diary-others">${label("Що читають інші", `<a href="/community">усі читачі</a>`)}<div class="grid six">${others.map((x) => card(x.book, { extra: `<p class="meta pop-n"><a href="${attr(x.reader.href)}">${esc(x.reader.name)}</a></p>` })).join("")}</div></section>` : ""}
<script type="application/json" id="dy-data">${data}</script>
</div>
<script src="${ASSETS.diary}" defer></script>`;
  return layout({ title: "Щоденник читання", description: "Що читали і скільки, день за днем. Без реєстрації.", body, user, path: "/diary", canonical: "/diary", image: `${ORIGIN}${ASSETS.diaryOg}`, imageSize: [1200, 630], wide: true });
}

// «Щоденник» on a reader's page (/@nick, Max 2026-12-14): the week as on /diary (bars Mon–Sun, the time) and the
// week's books with their time. Drawn by /@nick/diary-part after the page loads (the reader may be asleep), put by
// app.js into the page's `[data-pdiary]` places. The week before stands in for an empty one; none = no block for
// others, a line with «Записати» for the owner. `shown` = others see it (meta `diary:shown`), the owner switches it.
function profileDiary({ entries = [], today, own = false, shown = false }) {
  const add = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const mon = add(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  const of = (from) => entries.filter((e) => e.day >= from && e.day <= add(from, 6) && e.min > 0);
  let from = mon;
  let week = of(mon);
  let when = "цього тижня";
  if (!week.length && of(add(mon, -7)).length) [from, week, when] = [add(mon, -7), of(add(mon, -7)), "минулого тижня"];
  if (!week.length && !own) return "";
  const hm = (m) => (m >= 60 ? `${Math.floor(m / 60)} год${m % 60 ? ` ${m % 60} хв` : ""}` : `${m} хв`);
  const total = week.reduce((s, e) => s + e.min, 0);
  const per = Array.from({ length: 7 }, (_, i) => add(from, i)).map((d) => [d, week.filter((e) => e.day === d).reduce((s, e) => s + e.min, 0)]);
  const top = Math.max(60, ...per.map(([, v]) => v));
  const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"];
  const bars = per.map(([d, v], i) => `<span class="dy-bar${d === today ? " cur" : ""}${d > today ? " ahead" : ""}"><em>${v ? (v >= 60 ? `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}` : v) : ""}</em><i style="height:${Math.round((v / top) * 56) + 2}px"></i><small>${WD[i]}</small></span>`).join("");
  const byBook = new Map();
  for (const e of week) {
    // One book, one row (Max 2026-12-27): by its page here, since a file's title and the catalog's are often written
    // differently («ТЕМНИЙ ШЛЯХ: …», «Темний шлях. …»); without a page, by title and author.
    const k = e.href || `${norm(e.title)}\t${norm(e.author)}`;
    const b = byBook.get(k) || { ...e, min: 0, names: new Map() };
    b.min += e.min;
    // Named as in the entries with most of its time.
    b.names.set(e.title, (b.names.get(e.title) || 0) + e.min);
    if (b.names.get(e.title) > b.names.get(b.title)) [b.title, b.author] = [e.title, e.author];
    b.cover ||= e.cover;
    b.href ||= e.href;
    byBook.set(k, b);
  }
  const list = [...byBook.values()].sort((a, b) => b.min - a.min);
  const row = (b) => {
    const inner = `${cover({ title: b.title, cover: b.cover }, "xs")}<span><b>${esc(b.title)}</b>${b.author ? `<span class="by">${esc(byline(b.author))}</span>` : ""}<span class="meta">${hm(b.min)}</span></span>`;
    return b.href ? `<a class="now-book" href="${attr(b.href.replace(/^https?:\/\/[^/]+/, ""))}">${inner}</a>` : `<span class="now-book">${inner}</span>`;
  };
  const who = own ? `<p class="small muted pdy-who">${shown ? "Бачать усі" : "Бачите лише ви"} · <button type="button" class="text-link" data-pdiary-show="${shown ? "" : "1"}">${shown ? "сховати" : "показувати всім"}</button></p>` : "";
  const body = week.length
    ? `<p class="pdy-sum"><b>${hm(total)}</b> ${when}</p><div class="dy-bars pdy-bars">${bars}</div><div class="pdy-books">${list.slice(0, 6).map(row).join("")}</div>${list.length > 6 ? `<p class="small muted">і ще ${count(list.length - 6, "книжка", "книжки", "книжок")}</p>` : ""}`
    : `<p class="small muted pdy-sum">Цього тижня ще нічого. <a href="/diary">Записати</a></p>`;
  return `<section class="pdy" data-block="profile-diary">${label("Щоденник читання", own ? `<a href="/diary">відкрити</a>` : "")}${body}${who}</section>`;
}

function libraryFreePage({ og = "", user, list, libs }) {
  const name = (k) => libs.find((l) => l.key === k)?.name || k;
  const tile = (x) =>
    card(x.book, {
      avg: null,
      data: ` data-genre="${attr(x.libs.map((l) => l.key).join("|"))}"`,
      extra: `${x.price ? `<p class="meta">${x.price} ₴ у книгарні</p>` : ""}<p class="meta lf-lib">є в ${esc(x.libs.map((l) => name(l.key)).join(", "))}</p>`,
    });
  const n = (k) => list.filter((x) => x.libs.some((l) => l.key === k)).length;
  const chips = `<div class="tabs wrap genres" data-filter="genre"><button type="button" class="tab on" data-v="">Усі <span>${list.length}</span></button>${libs.map((l) => `<button type="button" class="tab" data-v="${attr(l.key)}">${esc(l.name)} <span>${n(l.key)}</span></button>`).join("")}</div>`;
  const body = `${pageHead({ kicker: "Бібліотеки Києва", title: "Не обов'язково купувати", lead: "Сучасні й популярні книжки, які зараз стоять на полиці в бібліотеці.", sub: libs.map((l) => esc(l.full)).join(" · ") })}
<section class="block">${list.length ? `${chips}<div class="grid six" id="rows">${list.map(tile).join("")}</div>` : `<p class="empty">Зараз нічого не знайшли.</p>`}<p class="small muted lf-foot">Наявність — з каталогів бібліотек за останні дні, ціна — найнижча в книгарнях на Chytai.</p></section>`;
  return layout({ title: "Не обов'язково купувати · Бібліотеки Києва", body, user, path: "/libraries", canonical: "/libraries", og, description: "Сучасні й популярні книжки, які зараз є на полиці в бібліотеках Києва." });
}

// ---- search (/search) ----

function searchPage({ q, user, results }) {
  const body = `
<form class="search-box big query" action="/search" role="search">${plainBox(q, !q)}<span class="enter">Enter ↵</span></form>
<div id="live" data-block="search">${searchResults({ q, user, ...results })}</div>`;
  return layout({ title: q ? `${q} · Пошук` : "Пошук", body, user, path: "/search", q });
}

// The results in groups (books, authors, readers) with «схоже» on the side; also served alone by
// /api/search for search as you type.
const plainBox = (value = "", focus = false) => `<input type="search" name="q"${value ? ` value="${attr(value)}"` : ""} placeholder="назва, автор, жанр або видавництво" aria-label="Пошук" autocomplete="off"${focus ? " autofocus" : ""}>`;
function searchResults({ q, user, hits = [], authors = [], readers = [], shelves = [], lists = [], similar = [], tag = "", outside = false, near = [], nearAuthors = [], nearShelves = [], under = {} }) {
  if (!q.trim()) return "";
  const n = hits.length + authors.length + readers.length + shelves.length + lists.length;
  const addLink = user ? `<a class="text-link" href="/add?text=${attr(encodeURIComponent(q))}">Додати книжку, якої ще немає на Chytai</a>` : "";
  // No book on Chytai answers the query: the books that exist elsewhere, loaded after the page (outsideResults;
  // Max, 2026-10-30), in place of the «Додати» link.
  const elsewhere = `<div class="outside" data-src="/api/search/outside?${attr(new URLSearchParams({ q }).toString())}"></div>`;
  // Not a dead end (usability review 2026-10-28: «щось легке на вихідні» found nothing and left nothing to do):
  // the home page's shelves, for those who search for a mood rather than a title.
  // Nothing has every word: the books with most of them first (server.js searchAll `near`).
  const nearNames = [
    ...nearAuthors.map((a) => `<a class="name-row" href="${attr(a.href)}"><b>${esc(a.name)}</b><span>${books(a.books)}</span></a>`),
    ...nearShelves.map((s) => `<a class="name-row" href="/publishers/${attr(s.shelf.id)}"><b>${esc(s.shelf.name)}</b><span>${books(s.total)}</span></a>`),
  ].join("");
  const nearRows =
    near.length || nearNames
      ? `<p class="found">Точно за «${esc(nest(q))}» нічого. Може, ви шукали:</p>${nearNames ? `<div class="name-rows">${nearNames}</div>` : ""}${near.length ? `<div class="rows">${near.map((h) => bookRow(h.book, { meta: readersMeta(h.book.id), action: h.entry ? myStatus(h.entry) : "" })).join("")}</div>` : ""}`
      : "";
  if (!n)
    // «Може, ви шукали» doesn't take the place of the books elsewhere: they are how a missing book gets added
    // (Max 2026-11-22, «my struggle» showed only Лаюк and Хвильовий).
    return `${nearRows ? `${nearRows}<div class="outside" data-src="/api/search/outside?${attr(new URLSearchParams({ q, after: "1" }).toString())}"></div>` : elsewhere}
<p class="found muted">Шукаєте не книжку, а настрій? Почніть з полиць:</p>
<nav class="read-chips">${[["/", "Що почитати"], ["/?f=short", "Коротке"], ["/?f=ua", "Українські автори"], ["/?f=fiction", "Художнє"], ["/?f=nonfiction", "Нон-фікшн"]].map(([h, t]) => `<a class="chip" href="${h}">${t}</a>`).join("")}</nav>`;
  // Publishers, authors and lists: over the books, or under them when only the books have the words whole
  // (server.js `under`: «кава» puts Кавагуті and Кавабата under the books about coffee).
  const blocks = [
    { key: "shelves", html: shelves.length ? `<section class="block">${label(`Видавництва · ${shelves.length}`)}<div class="name-rows">${shelves.map((s) => `<a class="name-row" href="/publishers/${attr(s.shelf.id)}"><b>${esc(s.shelf.name)}</b><span>${[books(s.total), s.shelf.tagline ? esc(s.shelf.tagline) : ""].filter(Boolean).join(" · ")}</span></a>`).join("")}</div></section>` : "" },
    { key: "authors", html: authors.length ? `<section class="block">${label(`Автори · ${authors.length}`)}<div class="name-rows">${authors.map((a) => `<a class="name-row" href="${attr(a.href)}"><b>${esc(a.name)}</b><span>${[books(a.books), a.readers ? count(a.readers, "читач", "читачі", "читачів") : ""].filter(Boolean).join(" · ")}</span></a>`).join("")}</div></section>` : "" },
    { key: "lists", html: lists.length ? `<section class="block">${label(`Списки · ${lists.length}`)}<div class="lgrid">${lists.map(listCard).join("")}</div></section>` : "" },
  ].filter((b) => b.html);
  const place = (below) => blocks.filter((b) => !under[b.key] === !below).map((b) => b.html).join("\n    ");
  return `<p class="found">${count(n, "збіг", "збіги", "збігів")}${tag ? ` · жанр «${GENRES.includes(tag) ? `<a class="text-link" href="/genre/${attr(genreSlug(tag))}">${esc(tag)}</a>` : esc(tag)}»` : ""}</p>
<div class="split">
  <div>
    ${place(false)}
    ${hits.length ? `<section class="block">${label(`Книжки · ${hits.length}`)}<div class="rows">${hits.map((h) => bookRow(h.book, { meta: readersMeta(h.book.id), action: h.entry ? myStatus(h.entry) : "", others: h.others, sub: h.uk ? `Українською: «${esc(nest(h.uk))}» · у каталогах поки немає` : "" })).join("")}</div></section>` : ""}
    ${place(true)}
    ${readers.length ? `<section class="block">${label(`Читачі · ${readers.length}`)}<div class="name-rows">${readers.map((r) => `<a class="name-row" href="${attr(r.reader.href)}"><b>${esc(r.reader.name)}</b><span>${books(r.count)}</span></a>`).join("")}</div></section>` : ""}
    ${outside ? elsewhere : user ? `<p class="muted end-note">Не те? ${addLink}</p>` : ""}
  </div>
  <aside>${similar.length ? `${label("Схоже на те, що ви шукаєте")}${minis(similar)}` : ""}</aside>
</div>`;
}

// Books that exist but are not on Chytai, for a search that found none here (Max, 2026-10-30): known works of our
// authors (Wikidata), Google Books, Open Library, as plain result rows (Max: «зробив би це більш seamless», no
// heading, no explanation, no button). A click makes the book here and opens its page (POST /api/search/open); what
// the reader does with it then is up to them. Nothing anywhere: a store's link, or the title and author by hand (/add).
// `after`: under «Може, ви шукали» (searchResults), so it says what these are, and a guest gets nothing when none.
function outsideResults({ q, user, books, after = false }) {
  if (!books.length)
    return after && !user ? "" : `<section class="block">
  <p class="found">${after ? "Немає тут тієї, що шукаєте?" : `Нічого не знайшлося за «${esc(nest(q))}».`}</p>
  ${
    user
      ? `<p class="small muted">Знаєте, де вона є? Вставте посилання на книжку в магазині чи у видавництва.</p>
  <form method="post" action="/import/list" class="edition-form"><div class="edition-row"><input name="text" type="url" placeholder="Посилання на книжку" required autocomplete="off"><button class="btn">Додати</button></div></form>
  <p class="small muted">Або <a class="text-link" href="/add?text=${attr(encodeURIComponent(q))}">заповніть назву й автора вручну</a>.</p>`
      : ""
  }
</section>`;
  const row = (b) => {
    const pick = JSON.stringify({ title: b.title, author: b.author, cover: b.cover, isbns: b.isbns, published: b.published, ol: b.ol, google: b.google, qid: b.qid, from: b.from });
    const by = [esc(b.author), b.published].filter(Boolean).join(" · ");
    return `<form class="row outside-row" method="post" action="/api/search/open"><input type="hidden" name="pick" value="${attr(pick)}"><input type="hidden" name="q" value="${attr(q)}">
  <button class="cover-link">${cover({ title: b.title, cover: b.cover }, "md")}</button>
  <div class="row-body">
    <h3><button>${esc(b.title)}</button></h3>
    ${by ? `<p class="by">${by}</p>` : ""}
  </div>
</form>`;
  };
  return `${after ? `<p class="found">Немає на Chytai, можна додати:</p>` : ""}<div class="rows" data-block="outside">${books.map(row).join("")}</div>`;
}

// ---- /author/<slug> ----

// «Енн Епплбом, іноді транскрибується українською як Енн Аппелбаум та Ен Еплбаум — американська…»: Wikipedia's
// aside on spelling says nothing about the person.
const plainBio = (bio) => bio.replace(/^([^—]{3,80}?),\s[^—,]*(?:транскриб|транслітер)[^—]*—/, "$1 —");
// The books we have, with what readers said; who reads them; then the works from Wikidata.
function authorPage({ thin = false, author, about = null, works, hits, user, readers = [], also = [], pairing = null, editorial = null, events = [], pastEvents = [], watching = false, members = () => [] }) {
  // The owner pairs a translation with its original right here (Max, 2026-10-21); the same post as /admin/translations.
  const pair = (book) => {
    if (!pairing) return "";
    const l = pairing.linked[book.id];
    if (l) return l.index != null ? `<div class="pair muted small">пара з «${esc(nest(l.title))}» · <form method="post" action="/admin/dupes/undo" class="inline"><input type="hidden" name="kind" value="translations"><input type="hidden" name="index" value="${l.index}"><button class="text-link small">скасувати</button></form></div>` : "";
    const options = (pairing.options[book.id] || []).filter((f) => f.id !== book.id);
    if (!options.length || !CYR.test(book.title)) return "";
    return `<form method="post" action="/admin/dupes/translation" class="pair tr-row"><input type="hidden" name="uk" value="${attr(book.id)}"><span class="tr-pick"><select name="orig">${options.map((o) => `<option value="${attr(o.id)}">${esc(o.title)}</option>`).join("")}</select><button class="btn small pair-btn">Позначити як переклад</button></span></form>`;
  };
  const ratings = hits.map((h) => statsOf(h.book.id)).filter((s) => s.avg != null);
  const avg = ratings.length ? Math.round((ratings.reduce((s, x) => s + x.avg, 0) / ratings.length) * 10) / 10 : null;
  const inUk = hits.filter((h) => isUk(h.book)).length;
  const many = hits.length > 4;
  const sub = [`${books(hits.length)} на Chytai`, readers.length ? count(readers.length, "читач", "читачі", "читачів") : "", avg != null ? `середня оцінка <b>${uk(avg.toFixed(1))}</b>` : "", inUk && inUk < hits.length ? `${inUk} українською` : ""].filter(Boolean).join(" · ");
  const work = (w) => {
    const title = w.uk || w.en || w.orig;
    // Wikidata's «title» comes in any language («Войната на Калибан»): the English name goes first.
    const orig = [w.en, w.orig].find((t) => t && t !== title) || "";
    const b = w.books[0];
    return `<li${b ? "" : ' class="none"'}><span class="year">${w.year || ""}</span> ${b ? `<a href="${attr(b.href)}">${esc(title)}</a>` : esc(title)}${orig ? ` <span class="alt">${esc(orig)}</span>` : ""}${many && !b && !w.uk ? ` <span class="small muted">· у каталогах поки немає</span>` : ""}</li>`;
  };
  const blurbOf = (hit) => [hit.book, ...(hit.others || [])].map((b) => b.blurb || "").find((t) => CYR.test(t)) || "";
  // The words beside a book are why to read it: «The Little Prince… still don't like it» stood first on Saint-Exupéry's
  // page (Max 2026-12-24). A reader's note rated 4 or more, in Ukrainian; one in English only where there is no blurb.
  const pitch = (hit) => {
    const notes = readersWithNote(hit.book.id).filter((r) => (r.entry.rating ?? 5) >= 4);
    return notes.find((r) => CYR.test(r.entry.note)) || (blurbOf(hit) ? null : notes[0] || null);
  };
  // A shop's original title that is a list in capitals («VOL DE NUIT, TERRE DES HOMMES, … Antoine de Saint-Exupéry») is left out.
  const plainAlt = (t) => (t && !(t.length > 40 && /\p{Lu}{4}/u.test(t)) ? readableAlt(t) : "");
  const bigRow = (hit) => {
    const { book, entry } = hit;
    const s = statsOf(book.id);
    const top = pitch(hit);
    // More than a title (2026-12-23): the stars and the language when it is not Ukrainian; under them a reader's note,
    // else the blurb.
    const line = [
      s.avg != null ? `${stars(s.avg)} · ${count(s.rated, "оцінка", "оцінки", "оцінок")}` : "",
      isUk(book) ? "" : esc(LANG_ADV[String(book.language || "").toLowerCase()] || ""),
    ].filter(Boolean).map((x) => `<span>${x}</span>`).join("<span> · </span>");
    // A translation with no blurb takes its original's; КСД's «Попередження про зміст: …» and «Перевидання в новій
    // обкладинці!» don't use up the three lines.
    const blurb = blurbOf(hit).replace(/\s+/g, " ").replace(/^(?:(?:Попередження про зміст|Перевидання)[^.!?]*[.!?]+\s*)+/i, "").slice(0, 400);
    return `<article class="row big">
  <a class="cover-link" href="${attr(book.href)}">${cover(book, "lg")}</a>
  <div class="row-body">
    <h3><a href="${attr(book.href)}">${esc(book.title)}</a></h3>
    ${hit.others?.length ? hit.others.map((o) => `<p class="orig">${twinLabel(book, o).toLowerCase()}: <a href="${attr(o.href)}">${esc(o.title)}</a></p>`).join("") : plainAlt(book.altTitle) ? `<p class="orig">${esc(plainAlt(book.altTitle))}</p>` : ""}
    ${line ? `<p class="meta">${line}</p>` : ""}
    ${top ? `${noteLine(top.href, top.entry, book)}<p class="said">— <a href="${attr(top.href)}"><b>${esc(top.name)}</b></a>${top.entry.year ? `, ${top.entry.year}` : ""}</p>` : blurb ? `<p class="author-blurb">${esc(blurb)}</p>` : ""}
    <div class="acts">${entry ? myStatus(entry) : hit.mine ? `<span class="muted small">${esc(STATUS[hit.mine].toLowerCase())}</span>` : wantButton(book, user)}</div>
    ${pair(book)}
  </div>
</article>`;
  };
  const pairScript = pairing
    ? `<script>
document.addEventListener("submit", async (e) => {
  const f = e.target;
  if (!f.matches(".pair.tr-row, .pair form.inline")) return;
  e.preventDefault();
  const btn = f.querySelector("button");
  const label = btn.textContent;
  btn.textContent = f.matches(".tr-row") ? "Зберігаю…" : "скасовую…";
  btn.disabled = true;
  try {
    const r = await fetch(f.action, { method: "POST", headers: { "X-Requested-With": "fetch" }, body: new URLSearchParams(new FormData(f)) });
    if (!r.ok) throw new Error(r.status);
    const p = document.createElement("div");
    p.className = "pair muted small";
    p.textContent = f.matches(".tr-row") ? "переклад: " + f.querySelector("select option:checked").textContent + " ✓" : "зв’язок знято";
    f.closest(".pair").replaceWith(p);
  } catch (err) {
    btn.textContent = label;
    btn.disabled = false;
    alert("Не вдалося зберегти: " + err.message);
  }
});
</script>`
    : "";
  // Who the person is (Max, 2026-10-28: «прокачаємо сторінки авторів»): photo, years, a line from Wikidata
  // and the start of the Ukrainian Wikipedia article, all kept 30 days by authors.about().
  const a = about || {};
  const years = a.born ? (a.died ? `${a.born}–${a.died}` : `нар. ${a.born}`) : "";
  const wiki = a.wiki ? `<a class="text-link" href="${attr(a.wiki)}" target="_blank" rel="noopener">${/\/\/uk\./.test(a.wiki) ? "Вікіпедія" : "Вікіпедія англійською"} ↗</a>` : "";
  // With no Ukrainian article the link goes on the line with the years.
  const facts = [years, a.desc && !a.bio ? esc(cap(a.desc)) : "", a.bio ? "" : wiki].filter(Boolean).join(" · ");
  const face = a.image ? `<img class="author-face" src="${attr(a.image.replace(/^http:/, "https:"))}?width=240" alt="${attr(author.name)}" onerror="this.remove()">` : "";
  const head = `<section class="page-head author-head">
  ${face}
  <div>
    <p class="kicker">Автор</p>
    <h1>${esc(author.name)}</h1>
    ${author.other ? `<p class="lead">${esc(author.other)}</p>` : ""}
    ${facts ? `<p class="facts">${facts}</p>` : ""}
    ${a.bio ? `<p class="bio">${esc(plainBio(a.bio))} ${wiki}</p>` : ""}
    <p class="sub">${sub}</p>
  </div>
</section>`;
  // A long list of books (Stephen King has 50) reads as: where to start, the series in order, then the
  // rest as a grid, Ukrainian editions first. Four or fewer stay big rows with what readers said.
  // With four or fewer each is a row right above the works, so only the works we lack are listed there.
  const listed = many ? works : works.filter((w) => !w.books.length);
  const groups = new Map();
  for (const h of hits) if (h.series?.key) (groups.get(h.series.key) || groups.set(h.series.key, []).get(h.series.key)).push(h);
  const series = many ? [...groups.values()].filter((g) => g.length >= 2).map((g) => g.sort((x, y) => x.series.n - y.series.n)) : [];
  series.sort((x, y) => y.reduce((n, h) => n + h.readers, 0) - x.reduce((n, h) => n + h.readers, 0) || y.length - x.length);
  const inSeries = new Set(series.flat());
  // Where to start: books readers have, a series only from its first volume, Ukrainian editions first. While no book of the
  // author has five ratings here, the works most written about on Wikipedias go first instead (Wikidata
  // sitelinks; usability review #8: Stephen King began with books one or two readers had, «Воно» and «Сяйво» below).
  const fame = new Map();
  const workOf = new Map();
  for (const w of works) for (const b of w.books) if ((w.sl || 0) > (fame.get(b.id) || 0)) fame.set(b.id, w.sl || 0), workOf.set(b.id, w.qid);
  const ids = (h) => [h.book.id, ...(h.twins || []).map((t) => t.id)];
  const famous = (h) => Math.max(0, ...ids(h).map((id) => fame.get(id) || 0));
  const few = Math.max(0, ...hits.map((h) => h.rated || 0)) < 5;
  // One edition per work («Лісова пісня» comes in three).
  const taken = new Set();
  const byFame = few
    ? hits
        .filter((h) => famous(h) && !(h.series?.n > 1))
        .sort((x, y) => isUk(y.book) - isUk(x.book) || famous(y) - famous(x))
        .filter((h) => {
          const w = ids(h).map((id) => workOf.get(id)).find(Boolean);
          return !taken.has(w) && taken.add(w);
        })
        .slice(0, 3)
    : [];
  // Sonnet's picks (editorial, flag «author-start»): each pick is one of the page's books or one of its editions.
  // Its line on the author shows only where Wikipedia gave no bio above (the two said the same).
  const picked = (editorial?.picks || [])
    .map((p) => ({ p, h: hits.find((h) => [h.book.id, ...(h.others || []).map((o) => o.id), ...(h.twins || []).map((t) => t.id)].some((id) => (p.ids || [p.id]).includes(id))) }))
    .filter((x, i, all) => x.h && all.findIndex((y) => y.h === x.h) === i)
    .map(({ h }) => h) // no «why» line under the title (Max, 2026-11-11: «трохи бісить»)
    .sort((x, y) => isUk(y.book) - isUk(x.book)); // a Ukrainian edition before an English one, as in the other two orders
  const start = picked.length ? (many ? picked : [...picked, ...hits.filter((h) => !picked.includes(h))].sort((x, y) => isUk(y.book) - isUk(x.book))) : !many ? hits : byFame.length === 3 ? byFame : hits.filter((h) => h.readers && !(h.series?.n > 1)).sort((x, y) => isUk(y.book) - isUk(x.book)).slice(0, 3);
  const rest = many ? hits.filter((h) => !start.includes(h) && !inSeries.has(h)).sort((x, y) => !!y.readers - !!x.readers || isUk(y.book) - isUk(x.book)) : [];
  // Collected works, lone volumes and other editions of a work shown above fold under a button: they were seven of
  // Saint-Exupéry's nine «Інші книжки» (Max 2026-12-24). One or two stay in the grid, and so does the reader's own copy.
  const COLLECTED = /зібрання|вибрані твори|вибрані праці|(?:collected|complete|selected) works|(?:^|[\s.,(])том\s*\d/i;
  const workId = (h) => ids(h).map((id) => workOf.get(id)).find(Boolean);
  const seenWorks = new Set([...start, ...inSeries].map(workId).filter(Boolean));
  const VOLUME = /(?:книга|кн\.|частина|ч\.|book|vol\.|volume|part)\s*\d/i;
  const extra = new Set();
  // Shorter titles first, so that «Камінний господар» stays and «Кассандра. Камінний господар» folds.
  for (const h of [...rest].sort((x, y) => isUk(y.book) - isUk(x.book) || x.book.title.length - y.book.title.length)) {
    if (COLLECTED.test(h.book.title)) {
      if (!h.mine) extra.add(h);
      continue;
    }
    const w = workId(h);
    if (!w || h.series?.n || VOLUME.test(h.book.title)) continue;
    if (seenWorks.has(w) && !h.mine) extra.add(h);
    seenWorks.add(w);
  }
  const folded = extra.size >= 3 ? rest.filter((h) => extra.has(h)) : [];
  if (folded.length) rest.splice(0, rest.length, ...rest.filter((h) => !folded.includes(h)));
  // The reader's own mark on each book: «✓ прочитано», «читаю», «хочу прочитати».
  const mark = (h) => (h.mine ? `<p class="meta muted small">${h.mine === "read" ? "✓ " : ""}${esc(STATUS[h.mine].toLowerCase())}</p>` : "");
  const tile = (h, extra = "") => card(h.book, { avg: h.avg ?? null, by: false, extra: extra + mark(h) });
  // A series: how much of it the reader has read, and the volumes no catalog has yet.
  const seriesNote = (g) => {
    const total = g[0].series.total;
    const read = new Set(g.filter((h) => h.mine === "read").map((h) => h.series.n)).size;
    if (user && read) return `прочитано ${read} з ${Math.max(total, g.length)}`;
    return total > g.length ? `${g.length} з ${total} у нас` : "";
  };
  const missing = (g) => {
    const have = new Set(g.map((h) => h.series.n));
    const cyr = CYR.test(g[0].book.title);
    const gone = members(g[0].series.key).filter((m) => !have.has(m.n) && (m.uk || m.en));
    return gone.length ? `<p class="muted small series-missing">Поки немає в каталогах: ${gone.map((m) => `${m.n}. ${esc((cyr && m.uk) || m.en || m.uk)}`).join(", ")}</p>` : "";
  };
  // «Гра престолів. Пісня льоду й полум'я. Книга 1» in the series «Пісня льоду та полум'я» is «Гра престолів».
  const shortTitle = (title, name) => {
    const key = (x) => x.toLowerCase().replace(/[’'ʼ`]/g, "").replace(/\s+(й|і|та|и|and|&)\s+/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const parts = title.replace(/(?:книга|кн\.|том|book)\s*\d+/gi, "").split(/[.()]+/).map((x) => x.trim()).filter(Boolean);
    const kept = parts.filter((x) => key(x) !== key(name || ""));
    return kept.length && kept.join(". ").length >= 2 ? kept.join(". ") : title;
  };
  // «Ще 1 книжка» behind a button is a click for nothing: up to 18 show at once.
  const cut = rest.length <= 18 ? 18 : 15;
  const shelf = !hits.length
    ? `<section class="block">${label("Книжки")}<p class="muted">Поки ні в каталогах, ні в читачів.</p></section>`
    : `${start.length ? `<section class="block">${label(many ? "З чого почати" : "Книжки", picked.length ? "" : many ? (start === byFame ? "найвідоміші" : "найбільше читають") : "")}${picked.length && editorial.about && !a.bio ? `<p class="author-note">${esc(editorial.about)}</p>` : ""}<div class="rows">${start.map(bigRow).join("")}</div></section>` : ""}
    ${series.map((g) => `<section class="block">${label(`Серія «${esc(nest(g[0].series.name))}»`, seriesNote(g))}<div class="grid five author-grid">${g.map((h) => tile({ ...h, book: { ...h.book, title: shortTitle(h.book.title, h.series.name) } }, `<p class="meta">Книга ${h.series.n}</p>`)).join("")}</div>${missing(g)}</section>`).join("")}
    ${rest.length || folded.length ? `<section class="block">${label(start.length || series.length ? "Інші книжки" : "Книжки", rest.length > 1 ? "спершу українською" : "")}${rest.length ? `<div class="grid five author-grid">${rest.slice(0, cut).map((h) => tile(h)).join("")}</div>` : ""}${rest.length > cut ? `<details class="more-books"><summary class="btn">Ще ${books(rest.length - cut)}</summary><div class="grid five author-grid">${rest.slice(cut).map((h) => tile(h)).join("")}</div></details>` : ""}${folded.length ? `<details class="more-books"><summary class="btn">Зібрання й інші видання · ${folded.length}</summary><div class="grid five author-grid">${folded.map((h) => tile(h)).join("")}</div></details>` : ""}</section>` : ""}`;
  // Coming events lead the page; with only past ones the block goes last (it said «Найближчих подій немає» over the books).
  const eventsBlock = authorEvents(events, { past: pastEvents, user, slug: author.slug, on: watching });
  // Who reads, by book (Max 2026-12-24: «Маленький принц ★5» stood under each of 14 names): the title, then the names
  // with their ratings, best first. Five books and ten names a book, the other books under a button.
  const byBook = new Map();
  for (const r of readers) for (const e of r.mine || []) (byBook.get(e.book.id) || byBook.set(e.book.id, { book: e.book, who: [] }).get(e.book.id)).who.push({ reader: r.reader, rating: e.rating });
  const readRows = [...byBook.values()].sort((x, y) => y.who.length - x.who.length);
  const shownRows = readRows.length <= 6 ? 6 : 5;
  const readRow = ({ book, who }) => {
    who.sort((x, y) => (y.rating ?? -1) - (x.rating ?? -1));
    return `<div class="author-read"><a class="t" href="${attr(book.href)}">${esc(book.title)}</a><p>${who.slice(0, 10).map((w, i, all) => `<span><a href="${attr(w.reader.href)}">${esc(w.reader.name)}</a>${w.rating != null ? ` ★${uk(String(w.rating))}` : ""}${i < all.length - 1 ? "," : ""}</span>`).join(" ")}${who.length > 10 ? ` і ще ${who.length - 10}` : ""}</p></div>`;
  };
  const body = `
${head}
<div class="split">
  <div>
    ${events.length ? eventsBlock : ""}
    ${shelf}
    ${listed.length ? `<section class="block">
      ${label(many ? "Усі твори" : "Ще не на Chytai", author.qid ? `<a href="https://www.wikidata.org/wiki/${attr(author.qid)}" target="_blank" rel="noopener">Wikidata ↗</a>` : "")}
      ${many || listed.length > 8 ? `<details class="works-all"${listed.length <= 12 ? " open" : ""}><summary>${count(listed.length, "твір", "твори", "творів")}${many ? `, ${works.filter((w) => w.books.length).length} з них у нас` : ""}</summary><ul class="works">${listed.map(work).join("")}</ul></details>` : `<ul class="works">${listed.map(work).join("")}</ul>`}
    </section>` : ""}
    ${events.length ? "" : eventsBlock}
    ${pairing && many && hits.some((h) => !start.includes(h) && pair(h.book)) ? `<section class="block">${label("Переклади", "лише власнику")}<div class="rows">${hits.filter((h) => !start.includes(h) && pair(h.book)).map((h) => `<div class="pair-line"><a href="${attr(h.book.href)}">${esc(h.book.title)}</a>${pair(h.book)}</div>`).join("")}</div></section>` : ""}
  </div>
  <aside>
    ${readRows.length ? `${label("Хто читає")}<div class="author-reads">${readRows.slice(0, shownRows).map(readRow).join("")}</div>${readRows.length > shownRows ? `<details class="more-books"><summary class="btn small">Ще ${books(readRows.length - shownRows)}</summary><div class="author-reads">${readRows.slice(shownRows).map(readRow).join("")}</div></details>` : ""}` : ""}
    ${also.length ? `${label("Ті, хто читає автора, також люблять")}${minis(also)}` : ""}
  </aside>
</div>${pairScript}`;
  const ld = { "@context": "https://schema.org", "@type": "Person", name: author.name, url: ORIGIN + author.href, ...(author.other ? { alternateName: author.other } : {}), ...(author.qid ? { sameAs: `https://www.wikidata.org/wiki/${author.qid}` } : {}) };
  return layout({ title: author.name, body, user, path: "/author", canonical: author.href, description: `Книжки ${author.name} на Chytai: ${books(hits.length)}${inUk && inUk < hits.length ? `, ${inUk} українською` : ""}, оцінки й нотатки читачів, де взяти.`, noindex: thin, jsonld: ld });
}
// The readers with a note on a book, for the author page.
let readersWithNote = () => [];
const setReadersWithNote = (fn) => (readersWithNote = fn);

// ---- «Книжкові події», /calendar (calendar.js; Max 2026-11-15, design B «За типом» from a design canvas) ----
// ~120 events, four in five a book club: the whole page is an overview by kind (author meetings as cards, clubs as a
// shelf of the books they discuss, lectures and children's as short lists); a kind chip, a search or «Мої автори»
// gives the plain list, one line an event, by weeks, the far months folded.

const cal = () => require("./calendar");
// The organizer's link, named by what it is (a sign-up form, a Telegram post, a site); we sell nothing.
const ORG_LINK = { form: "Зареєструватися", tg: "Канал у Telegram", social: "Сторінка організатора", site: "Сайт організатора", ye: "Афіша книгарні «Є»", news: "Анонс на Читомо" };
const orgText = (e) => ORG_LINK[cal().linkKind(cal().sourceUrl(e))] || "";
// No link to a Telegram post (calendar.sourceUrl).
const eventLink = (e) => (cal().sourceUrl(e) ? `<a class="text-link" href="${attr(cal().sourceUrl(e))}" target="_blank" rel="noopener nofollow ugc">${orgText(e).replace(/^./, (c) => c.toLowerCase())} ↗</a>` : "");
// One event of a kind, for the line under a title.
const KIND_ONE = { club: "Клуб", author: "Зустріч з автором", lecture: "Лекція", festival: "Фестиваль", kids: "Для дітей" };
const KIND_ORDER = ["author", "club", "lecture", "festival", "kids"];
// A title leads to the event's own page (calendar.eventPath).
const calTitle = (e) => `<a href="${attr(cal().eventPath(e))}">${esc(e.title)}</a>`;
// «Київ · Книгарня «Є»», or a tour's cities: «Ужгород, Львів, Чернівці, Одеса, Рівне».
function calWhere(e, { more = false } = {}) {
  if (e.stops?.length > 1) {
    const cities = [...new Set([...e.stops].sort((a, b) => (a.starts < b.starts ? -1 : a.starts > b.starts ? 1 : 0)).map((s) => s.city).filter(Boolean))];
    // A long tour: the two nearest cities and «+9 інших міст»; «докладніше» opens every stop (Max, 2026-11-17).
    if (cities.length > 3) {
      const n = cities.length - 2, d = n % 10, h = n % 100;
      const rest = d === 1 && h !== 11 ? "інше місто" : d >= 2 && d <= 4 && (h < 12 || h > 14) ? "інші міста" : "інших міст";
      return `${cities.slice(0, 2).map(esc).join(", ")} ${more ? `<span class="cal-open">+${n} ${rest}</span>` : `+${n} ${rest}`}`;
    }
    return cities.length > 1 ? cities.map(esc).join(", ") :`${esc(cities[0] || "")}${cities[0] ? " · " : ""}${e.stops.length} зустрічі`;
  }
  // A place with 2+ events leads to them (Max 2026-11-23, server.js placeOf).
  return [esc(e.city || ""), e.place && e.venue ? `<a class="text-link" href="${attr(e.venue.href)}" data-ev="cal-place">${esc(e.place)}</a>` : esc(e.place || "")].filter(Boolean).join(" · ");
}
const calShelfLine = (e) => (e.mine?.length ? `<p class="meta cal-shelf">${e.mine.map((x) => `<span class="mine">✓ ${MY_STATUS[x.status] || "На полиці"}</span> <a class="text-link" href="${attr(x.book.href)}">«${esc(nest(x.book.title))}»</a>${x.rating != null ? ` ★${uk(String(x.rating))}` : ""}`).join(" · ")}</p>` : "");
// «Сьогодні, 17:00», «Чт 19, 18:30», «Ср 25 листопада», «до 30 листопада» (a festival that goes on), «19–22 листопада».
function calWhen(e, today) {
  if (e.starts < today) return `до ${cal().span({ starts: e.ends })}`;
  if (e.ends) return cal().span(e);
  if (e.stops?.length > 1 && e.stops.at(-1).starts > e.stops[0].starts) return cal().span({ starts: e.stops[0].starts, ends: e.stops.at(-1).starts });
  const d = new Date(`${e.starts}T12:00:00Z`);
  const days = Math.round((Date.parse(e.starts) - Date.parse(today)) / 86400000);
  return `${days === 0 ? "Сьогодні" : days === 1 ? "Завтра" : `${cal().SHORT_DAYS[d.getUTCDay()].replace(/^./, (c) => c.toUpperCase())} ${d.getUTCDate()} ${cal().MONTHS[d.getUTCMonth()]}`}${e.time && !(e.stops?.length > 1) ? `, ${e.time}` : ""}`;
}
// A book's cover, or the day on a tile: every row has the same left column (Max, 2026-11-15: the day and time columns,
// empty on some rows, made the list zigzag).
function calLeft(e, today, size = "md") {
  const c = e.bookCards?.[0];
  const d = new Date(`${e.starts < today ? today : e.starts}T12:00:00Z`);
  return c ? `<a class="cal-cv" href="${attr(cal().eventPath(e))}" tabindex="-1" aria-hidden="true">${cover(c, size)}</a>` : `<span class="cal-tile"><b>${d.getUTCDate()}</b>${esc(cal().MONTHS[d.getUTCMonth()].slice(0, 4))}</span>`;
}
// One line of the list, the shape of the author cards: cover or day, «Чт 19, 18:30», the title, kind · where; the rest
// (what it is about, a tour's stops, the books, the organizer's page, «сховати») behind «докладніше».
function calLine(e, { user, owner, today, kind = "" }) {
  const tour = e.stops?.length > 1;
  const meta = [e.kind && e.kind !== kind ? `<span class="cal-k">${KIND_ONE[e.kind]}</span>` : "", calWhere(e, { more: true })].filter(Boolean).join(" · ");
  const stops = tour ? `<ul class="cal-stops">${e.stops.map((s) => `<li><b>${esc(cal().shortWhen(s))}${s.time ? ` · ${esc(s.time)}` : ""}</b> ${[s.city, s.place].filter(Boolean).map(esc).join(" · ")}</li>`).join("")}</ul>` : "";
  const books = e.bookCards?.length ? `<div class="cal-books">${e.bookCards.map((b) => `<a href="${attr(b.href)}">${cover(b, "xs")}<span>${esc(b.title)}</span></a>`).join("")}</div>` : e.authorLinks?.length ? `<p class="meta">${e.authorLinks.map((a) => `<a class="text-link" href="${attr(a.href)}">${esc(a.name)}</a>`).join(", ")}</p>` : "";
  const also = tour ? e.stops.slice(1).map((s) => `<input type="hidden" name="also" value="${attr(s.id)}">`).join("") : "";
  const hide = user && (owner || e.by === user.id) ? `<form method="post" action="/calendar/${attr(encodeURIComponent(e.id))}/hide" class="inline">${also}<button class="text-link small muted">сховати</button></form>` : "";
  const by = e.byReader ? `від <a href="${attr(e.byReader.href)}">${esc(e.byReader.name)}</a>` : "";
  const links = [eventLink(e), by, hide].filter(Boolean).join(" · ");
  // The line under the title opens the rest, so «докладніше» takes no line of its own.
  const line = e.sub || stops || books || links ? `<details class="cal-more"><summary class="meta">${meta}<span class="cal-dot"> · </span><span class="cal-open">докладніше</span></summary>${e.sub ? `<p class="by">${esc(e.sub)}</p>` : ""}${stops}${books}${links ? `<p class="meta">${links}</p>` : ""}</details>` : `<p class="meta">${meta}</p>`;
  return `<article class="cal-ln" id="${attr(e.id)}">
  ${calLeft(e, today)}
  <div class="cal-body">
    <p class="cal-when">${esc(calWhen(e, today))}</p>
    <h3>${calTitle(e)}</h3>
    ${line}
    ${calShelfLine(e)}
  </div>
</article>`;
}
// The homepage's «Книжкові події» (Max, 2026-11-15): a few lines of the list (server.js homeEvents), «усі N» to /calendar.
function calHome({ events, total }) {
  if (!events?.length) return "";
  const today = cal().kyivDay();
  const rows = events.map((e) => calLine(e, { today }));
  return `<section class="block cal-home" data-block="events">${label("Події", `<a href="/calendar">усі події</a>`)}<div class="cal-lns">${rows.join("")}</div></section>`;
}
// The list by weeks: today, this week and the next one open; when the list is long, the later months folded.
function calList(events, { user, owner, today, kind = "" }) {
  const { addDays, MONTHS } = cal();
  const MONTHS_IN = ["січні", "лютому", "березні", "квітні", "травні", "червні", "липні", "серпні", "вересні", "жовтні", "листопаді", "грудні"];
  const MONTH_NAMES = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
  const monday = (d) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
  const buckets = [];
  let weeks = 0;
  for (const e of events) {
    const d = e.starts < today ? today : e.starts;
    let key, name;
    if (d === today) (key = "today"), (name = "Сьогодні");
    else {
      const m = monday(d);
      const isWeek = buckets.some((b) => b.key === m) || weeks < 2 || events.length <= 25;
      if (isWeek) {
        key = m;
        const sun = addDays(m, 6);
        const [a, b] = [new Date(`${m}T12:00:00Z`), new Date(`${sun}T12:00:00Z`)];
        name = a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()} — ${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}` : `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]} — ${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`;
      } else {
        key = d.slice(0, 7);
        // The rest of this month after the open weeks: «Ще в листопаді».
        name = key === today.slice(0, 7) ? `Ще в ${MONTHS_IN[Number(d.slice(5, 7)) - 1]}` : MONTH_NAMES[Number(d.slice(5, 7)) - 1] + (d.slice(0, 4) !== today.slice(0, 4) ? ` ${d.slice(0, 4)}` : "");
      }
    }
    let b = buckets.find((x) => x.key === key);
    if (!b) {
      buckets.push((b = { key, name, folded: key.length === 7, rows: [] }));
      if (key.length === 10) weeks++;
    }
    b.rows.push({ e, d });
  }
  const n = (k) => `${k} ${k % 10 === 1 && k % 100 !== 11 ? "подія" : [2, 3, 4].includes(k % 10) && ![12, 13, 14].includes(k % 100) ? "події" : "подій"}`;
  return buckets
    .map((b) => {
      let last = "";
      const rows = b.rows.map(({ e, d }) => calLine(e, { user, owner, today, kind, day: d !== last ? (last = d) : "" })).join("");
      if (b.folded) return `<details class="cal-fold"><summary>${label(esc(b.name), `<span class="text-link">${n(b.rows.length)} · показати</span>`)}</summary><div class="cal-lns">${rows}</div></details>`;
      return `<section class="cal-week">${label(esc(b.name), b.key === "today" ? esc(cal().dayName(today)).toLowerCase() : n(b.rows.length))}<div class="cal-lns">${rows}</div></section>`;
    })
    .join("");
}
// The overview: each kind in its own shape, the soonest first; «усі N» opens the kind's list.
function calOverview(events, { user, owner, today, href, counts }) {
  const of = (k) => events.filter((e) => (e.kind || "") === k);
  const more = (k) => (counts[k] > 0 ? `<a href="${attr(href({ kind: k }))}">усі</a>` : "");
  const short = (e) => calWhen(e, today);
  const out = [];
  // Meetings with authors: cards, a book's cover or the day.
  const authors = of("author").slice(0, 6);
  if (authors.length)
    out.push(`<section class="cal-sec">${label("Зустрічі з авторами", more("author"))}<div class="cal-cards">${authors
      .map((e) => {
        return `<article class="cal-card" id="${attr(e.id)}">${calLeft(e, today)}<div><p class="cal-when">${esc(short(e))}</p><h3>${calTitle(e)}</h3><p class="meta">${calWhere(e)}</p>${calShelfLine(e)}</div></article>`;
      })
      .join("")}</div></section>`);
  // Festivals and fairs: a few, each with its days.
  const fests = of("festival");
  if (fests.length)
    out.push(`<section class="cal-sec">${label("Фестивалі та ярмарки", fests.length > 4 ? more("festival") : "")}<div class="cal-fests">${fests
      .slice(0, 4)
      .map((e) => `<article class="cal-fest" id="${attr(e.id)}"><span class="cal-span">${esc(e.starts < today ? `до ${cal().span({ starts: e.ends })}` : cal().span(e))}</span><div><h3>${calTitle(e)}</h3>${e.sub ? `<p class="meta">${esc(e.sub)}</p>` : ""}</div><span class="meta cal-fest-where">${calWhere(e)}</span></article>`)
      .join("")}</div></section>`);
  // Book clubs: the books they discuss, one cover a book however many clubs meet over it.
  const clubs = of("club");
  if (clubs.length) {
    const groups = new Map();
    for (const e of clubs) {
      const b = e.bookCards?.[0];
      const named = (/«([^»]+)»/.exec(e.title) || [])[1];
      const key = b ? b.href : (named || e.title).toLowerCase();
      if (!groups.has(key)) groups.set(key, { book: b || { title: named || e.title, cover: "" }, q: b ? b.title : named || e.title, events: [] });
      groups.get(key).events.push(...(e.stops?.length > 1 ? e.stops : [e]));
    }
    const line = (g) => {
      const ev = g.events;
      if (ev.length === 1) return `${esc(ev[0].city || "")}${ev[0].city ? " · " : ""}${esc(short(ev[0]).replace(/, \d\d:\d\d$/, ""))}`;
      const cities = new Set(ev.map((x) => x.city).filter(Boolean));
      const first = short(ev[0]).replace(/, \d\d:\d\d$/, "");
      return cities.size > 1 ? `${cities.size} міст${cities.size < 5 ? "а" : ""} · з ${esc(first.toLowerCase())}` : `${ev.length} зустрічі · ${esc(first.toLowerCase())}`;
    };
    out.push(`<section class="cal-sec">${label("Книжкові клуби: що обговорюють", more("club"))}<div class="cal-shelf-row">${[...groups.values()]
      .slice(0, 16)
      .map((g) => `<a class="cal-bk" href="${attr(g.events.length === 1 ? cal().eventPath(g.events[0]) : href({ kind: "club", q: g.q }))}">${cover(g.book, "lg")}<span class="cal-bt">${esc(g.book.title)}</span><span class="cal-bm">${line(g)}</span></a>`)
      .join("")}</div></section>`);
  }
  // Lectures, children's events and the not yet sorted: short lists.
  for (const [k, name] of [["lecture", "Лекції й курси"], ["kids", "Для дітей"], ["", "Інші події"]]) {
    const list = of(k);
    if (!list.length) continue;
    out.push(`<section class="cal-sec">${label(name, list.length > 5 && k ? more(k) : "")}<div class="cal-lns">${list
      .slice(0, 5)
      .map((e) => calLine(e, { user, owner, today, day: e.starts < today ? today : e.starts }))
      .join("")}</div></section>`);
  }
  return out.join("");
}
// An empty search on /calendar (Max 2026-11-16, «Артур Дронь»): the authors the words name (or of the book they name),
// each with «Стежити за подіями автора» (a letter when an event with them comes), then the next meetings with authors.
// «Стежити» for an author (slug): a guest signs in and comes back following (/do/calendar-watch).
function watchBtn(k, r, on, back, user, text = "Стежити") {
  return !user
    ? `<a class="btn" rel="nofollow" href="/login?next=${attr(encodeURIComponent(`/do/calendar-watch?kind=${k}&ref=${encodeURIComponent(r)}&back=${encodeURIComponent(back)}`))}" data-ev="cal-watch">${text}</a>`
    : `<form method="post" action="/calendar/watch" class="inline"><input type="hidden" name="kind" value="${k}"><input type="hidden" name="ref" value="${attr(r)}"><input type="hidden" name="back" value="${attr(back)}"><input type="hidden" name="on" value="${on ? "" : "1"}"><button class="btn${on ? " on" : ""}" data-ev="${on ? "cal-unwatch" : "cal-watch"}">${on ? "✓ Стежу" : text}</button></form>`;
}
function calWatch(w, { query, back, user, owner, today }) {
  const initials = (n) => esc(String(n).split(/\s+/).map((x) => x[0] || "").slice(0, 2).join(""));
  // One block an author (design B of the canvas): photo, name, why they are here, a few covers, «Стежити за подіями автора».
  const rows = w.authors.map((a) => {
    const sub = a.via ? `Автор книжки «${esc(a.via)}»` : `Автор · ${a.count} ${plural(a.count, "книжка", "книжки", "книжок")}`;
    const covers = a.books.length ? `<div class="cal-w-covers">${a.books.map((b) => `<a href="${attr(b.href)}" title="${attr(b.title)}">${cover(b, "sm")}</a>`).join("")}</div>` : "";
    return `<div class="cal-w"><div class="cal-w-who"><a class="cal-w-pic" href="/author/${attr(a.slug)}">${a.image ? `<img src="${attr(a.image.replace(/^http:/, "https:"))}?width=120" alt="" loading="lazy">` : `<span>${initials(a.name)}</span>`}</a><div class="cal-w-txt"><a href="/author/${attr(a.slug)}">${esc(a.name)}</a><span class="small muted">${sub}</span></div></div>${covers}${watchBtn("author", a.slug, a.on, back, user, "Стежити за подіями автора")}</div>`;
  });
  const head = rows.length
    ? `<div class="cal-watch"><p class="cal-w-head">Подій за «${esc(query)}» поки немає</p><p class="muted">Стежте за автором, і ми напишемо листа, щойно зʼявиться подія з ним.</p><div class="cal-w-list">${rows.join("")}</div></div>`
    : `<p class="muted">Нічого не знайшли за «${esc(query)}». <a class="text-link" href="/calendar">Усі події</a></p>`;
  const soon = w.soon.length ? `<section class="cal-sec">${label("Найближчі зустрічі з авторами", `<a href="/calendar">Усі події</a>`)}<div class="cal-lns">${w.soon.map((e) => calLine(e, { user, owner, today })).join("")}</div></section>` : "";
  return head + soon;
}
function calendarPage({ og = "", user, events, cities, city = "", mine = false, mineCount = 0, owner = false, query = "", feed = "", kind = "", place = null, all = false, counts = {}, total = 0, subscribed = false, watch = null, pres = false, presCount = 0 }) {
  const today = cal().kyivDay();
  // An address with today's choice, changed by `over` (kind, city, mine, q, place, all). Another city drops the place.
  const href = (over = {}) => {
    const s = { kind, city, mine, q: query, place: place?.key || "", all, ...over };
    if (over.city !== undefined && over.city !== city) s.place = "";
    const qs = [s.kind ? `kind=${s.kind}` : "", s.city ? `city=${encodeURIComponent(s.city)}` : "", s.place && s.city ? `place=${encodeURIComponent(s.place)}` : "", s.mine ? "mine=1" : "", s.q ? `q=${encodeURIComponent(s.q)}` : "", s.all && !s.kind ? "all=1" : ""].filter(Boolean).join("&");
    return `/calendar${qs ? `?${qs}` : ""}`;
  };
  const overview = !kind && !all && !query && !mine && !place;
  // The search keeps the kind, the city and «Мої автори» chosen; the chips keep the words.
  const find = `<form class="shelf-tools cal-find" action="/calendar" role="search">${kind ? `<input type="hidden" name="kind" value="${attr(kind)}">` : ""}${city ? `<input type="hidden" name="city" value="${attr(city)}">` : ""}${mine ? `<input type="hidden" name="mine" value="1">` : ""}${place ? `<input type="hidden" name="place" value="${attr(place.key)}">` : ""}<input type="search" name="q" value="${attr(query)}" placeholder="автор, книжка або місце" autocomplete="off" aria-label="Шукати подію"></form>`;
  const chip = (on, to, text, cls = "") => (on ? `<span class="chip on${cls}">${text}</span>` : `<a class="chip${cls}" href="${attr(to)}">${text}</a>`);
  const count = (k) => (counts[k] ? `<span class="cal-n">${counts[k]}</span>` : "");
  const kinds = `<nav class="read-chips cal-chips" data-block="cal-kinds" aria-label="Тип події">${chip(!kind, href({ kind: "", all: false }), `Усі${count("all")}`)}${KIND_ORDER.filter((k) => counts[k] || kind === k)
    .map((k) => chip(kind === k, href({ kind: k }), `${esc(cal().KINDS.find((x) => x.key === k).label)}${count(k)}`))
    .join("")}</nav>`;
  // The city: one button with a list (22 chips were a wall, Max 2026-11-15).
  const cityMenu =
    cities.length > 1
      ? drop(`>${city ? esc(city) : "Усі міста"} <span class="caret">▾</span>`, `chip${city ? " on" : ""}`, [city ? `<a href="${attr(href({ city: "" }))}">Усі міста</a>` : "", ...cities.map((c) => (c === city ? `<span class="on">${esc(c)}</span>` : `<a href="${attr(href({ city: c }))}">${esc(c)}</a>`))])
      : "";
  const mineChip = user && mineCount ? chip(mine, href({ mine: !mine }), `Мої автори · ${mineCount}`, " cal-mine-chip") : "";
  // One place (from a row's place link): its chip, ✕ takes it off; the search field gives way to it.
  const placeChip = place ? `<a class="chip on" href="${attr(href({ place: "" }))}" title="Усі місця">${esc(place.label)} ✕</a>` : "";
  const tools = `<div class="cal-tools">${cityMenu}${mineChip}${placeChip || find}</div>`;
  // «Підписатися» (Max 2026-11-15, like a publisher's): the events of this choice come in the Friday letter. A guest
  // signs in first and comes back here already subscribed (/do/calendar-subscribe, no /welcome on the way).
  const hidden = (n, v) => (v ? `<input type="hidden" name="${n}" value="${attr(v)}">` : "");
  const subscribe = !user
    ? `<a class="btn" rel="nofollow" href="/login?next=${attr(encodeURIComponent(`/do/calendar-subscribe${href().replace(/^\/calendar/, "")}`))}" data-ev="cal-subscribe">Підписатися</a>`
    : `<form method="post" action="/calendar/subscribe" class="inline">${hidden("kind", kind)}${hidden("city", city)}${hidden("mine", mine ? "1" : "")}${hidden("q", query)}${hidden("place", place?.key || "")}<input type="hidden" name="on" value="${subscribed ? "" : "1"}"><button class="btn" data-ev="${subscribed ? "cal-unsubscribe" : "cal-subscribe"}">${subscribed ? "✓ Підписано" : "Підписатися"}</button></form>`;
  // The line under the buttons is there in both states, so nothing moves when it changes (Max 2026-11-16: the button
  // jumped); app.js swaps its text when the button is pressed in the background.
  const scope = place ? " цього місця" : kind || city || mine || query ? " за цим вибором" : "";
  const subOn = `Події${scope} прийдуть у пʼятничному листі.`;
  const subOff = `Підписка: події${scope} у пʼятничному листі.`;
  const subLine = `<p class="small muted cal-subbed" data-on="${attr(subOn)}" data-off="${attr(subOff)}">${subscribed ? subOn : subOff}</p>`;
  // The same choice in a phone's calendar (Apple's opens webcal://, Google's takes the address).
  const webcal = feed.replace(/^https?:/, "webcal:");
  const inCalendar = feed
    ? `<p class="small cal-ics">У календар телефону: <a class="text-link" href="${attr(webcal)}" data-ev="cal-sub-apple">iPhone чи Mac</a> · <a class="text-link" href="${attr(`https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`)}" target="_blank" rel="noopener" data-ev="cal-sub-google">Google</a> · <a class="text-link" href="${attr(feed)}" data-ev="cal-sub-file">адреса для інших</a></p>`
    : "";
  const body = events.length
    ? overview
      ? `${calOverview(events, { user, owner, today, href, counts })}<p class="cal-all"><a class="text-link" href="${attr(href({ all: true }))}">Усі ${total} подій за датою</a></p>`
      : `${pres ? `<p class="muted cal-pres-head">Інші презентації книжок. <a class="text-link" href="${attr(href({ all: false }))}">Усі події</a></p>` : ""}${calList(events, { user, owner, today, kind })}`
    : watch
      ? calWatch(watch, { query, back: href(), user, owner, today })
      : `<p class="muted">${query ? `Нічого не знайшли за «${esc(nest(query))}». <a class="text-link" href="/calendar">Усі події</a>` : city || mine || kind ? `Тут поки нічого. <a class="text-link" href="/calendar">Усі події</a>` : "Поки подій немає."}</p>`;
  const page = `
<section class="page-head">
  <div>
    <h1>Книжкові події</h1>
    <p class="lead">Зустрічі з авторами, клуби, лекції й фестивалі.</p>
  </div>
  <div class="cal-acts">${watch || pres ? "" : subscribe}<a class="btn" href="/calendar/add">Додати подію</a>${watch || pres ? "" : subLine}</div>
</section>
${watch || pres ? "" : kinds}
${tools}
<div data-block="calendar" class="cal-page">${body}</div>
${presCount && !watch ? `<p class="small cal-pres"><a class="text-link" href="${attr(`/calendar?pres=1${city ? `&city=${encodeURIComponent(city)}` : ""}`)}">Інші презентації книжок · ${presCount}</a></p>` : ""}
<p class="small cal-about">З афіш книгарень і фестивалів, від видавців і читачів. <a class="text-link" href="/calendar/add">Знаєте подію? Додайте</a></p>
${inCalendar}`;
  return layout({ title: "Книжкові події", body: page, user, path: "/calendar", canonical: "/calendar", og, noindex: !overview, description: "Зустрічі з авторами, книжкові клуби, лекції й фестивалі в Україні та онлайн." });
}
function calendarAddPage({ user, values = {}, error = "" }) {
  const v = (k) => attr(values[k] || "");
  const today = cal().kyivDay();
  const body = `
<section class="page-head"><div><h1>Додати подію</h1><p class="lead">Презентація, читання, фестиваль. Лише про книжки.</p></div></section>
<form method="post" action="/calendar/add" class="form cal-form prose">
  ${errorLine(error)}
  <label>Посилання на подію<input type="url" name="url" value="${v("url")}" required placeholder="https://" data-peek></label>
  <p class="hint cal-peek" hidden></p>
  <label>Назва<input type="text" name="title" value="${v("title")}" required maxlength="160"></label>
  <div class="two">
    <label>Дата<input type="date" name="starts" value="${v("starts")}" min="${today}" required></label>
    <label>Час<input type="time" name="time" value="${v("time")}"></label>
  </div>
  <div class="two">
    <label>Місто<input type="text" name="city" value="${v("city")}" required maxlength="40" list="cal-cities" placeholder="Київ або Онлайн"></label>
    <label>Де саме<input type="text" name="place" value="${v("place")}" maxlength="120" placeholder="Книгарня, адреса"></label>
  </div>
  <datalist id="cal-cities">${["Онлайн", "Київ", "Львів", "Харків", "Одеса", "Дніпро", "Вінниця", "Рівне", "Тернопіль", "Івано-Франківськ", "Ужгород", "Чернівці", "Луцьк", "Житомир", "Полтава"].map((c) => `<option value="${c}">`).join("")}</datalist>
  <label>Коротко, про що<input type="text" name="sub" value="${v("sub")}" maxlength="200"></label>
  <label>Остання дата, якщо подія на кілька днів<input type="date" name="ends" value="${v("ends")}" min="${today}"></label>
  ${user ? "" : `<label>Ваша пошта, якщо хочете<input type="email" name="contact" value="${v("contact")}" maxlength="120" placeholder="На сайті її не видно"></label>
  <label class="hp" aria-hidden="true">Сайт<input type="text" name="site" tabindex="-1" autocomplete="off"></label>`}
  <div class="actions"><button class="btn primary">Додати</button><span class="small muted">${user ? "З’явиться одразу, з вашим ім’ям." : "З’явиться на сайті після перевірки модератором."}</span></div>
</form>
<script>
(() => {
  const f = document.querySelector(".cal-form");
  const url = f.querySelector("[data-peek]");
  const note = f.querySelector(".cal-peek");
  let last = "";
  url.addEventListener("change", async () => {
    const u = url.value.trim();
    if (!/^https?:\\/\\/\\S+\\.\\S+/.test(u) || u === last) return;
    last = u;
    note.hidden = false;
    note.textContent = "Читаю сторінку…";
    try {
      const r = await (await fetch("/api/calendar/peek", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: u }) })).json();
      if (r.error) return (note.textContent = r.error);
      const put = (name, val) => { const el = f.elements[name]; if (val && el && !el.value) el.value = val; };
      put("title", r.title); put("starts", r.starts); put("ends", r.ends); put("time", r.time); put("city", r.city); put("place", r.place);
      note.textContent = r.title || r.starts ? "Заповнили, що знайшли. Перевірте." : "Нічого не знайшли. Заповніть самі.";
    } catch {
      note.textContent = "Не вдалося прочитати. Заповніть самі.";
    }
  });
})();
</script>`;
  return layout({ title: "Додати подію", body, user, path: "/calendar", noindex: true, join: false });
}
// «Події» on an author's page (Max 2026-11-16, was «Наживо»): the next events (calendar.forAuthor), the ones that were
// (a year back, calendar.pastForAuthor) and «Стежити за подіями» (a letter when a new one comes). No events ever: no block.
const authorEvents = (events, { past = [], user = null, slug = "", on = false } = {}) => {
  if (!events.length && !past.length) return "";
  const rows = events
    .map((e) => `<article class="row cal-mini"><div class="cal-date"><b>${new Date(`${e.starts}T12:00:00Z`).getUTCDate()}</b><span>${esc(cal().MONTHS[new Date(`${e.starts}T12:00:00Z`).getUTCMonth()].slice(0, 4))}</span></div><div class="row-body"><h3><a href="${attr(cal().eventPath(e))}">${esc(e.title)}</a></h3><p class="meta">${[(e.ends ? esc(cal().shortWhen(e)) : esc(cal().shortWhen(e).split(",")[0])) + (e.time ? `, ${e.time}` : ""), esc(e.city), e.place ? esc(e.place) : ""].filter(Boolean).join(" · ")}</p></div></article>`)
    .join("");
  const was = past.length ? `<p class="small muted ev-past">Були: ${past.map((e) => `<a class="text-link" href="${attr(cal().eventPath(e))}">${esc(e.title)}</a>, ${esc(cal().span(e).replace(/, \d\d:\d\d$/, ""))}${e.city ? `, ${esc(e.city)}` : ""}`).join("; ")}</p>` : "";
  const follow = slug ? `<div class="ev-follow">${watchBtn("author", slug, on, `/author/${slug}`, user, "Стежити за подіями")}<span class="small muted">${on ? "Напишемо листа, щойно буде нова подія." : "Лист, щойно зʼявиться нова подія."}</span></div>` : "";
  return `<section class="block" data-block="author-events">${label("Події", `<a href="/calendar">Усі події</a>`)}${events.length ? `<div class="rows">${rows}</div>` : `<p class="muted">Найближчих подій немає.</p>`}${was}${follow}</section>`;
};
// One line on a book's page about the next event with it or its author.
const eventLine = (e) => (e ? `<p class="awards cal-line" data-block="book-event"><span>Подія:</span> <a class="text-link" href="${attr(cal().eventPath(e))}">${esc(e.title)}</a>, ${esc(cal().shortWhen(e))}${e.city ? `, ${esc(e.city)}` : ""}</p>` : "");

// The link's picture of an event (listimage.js CARDS.event): the page's head as it is, and its first book's cover.
function eventOg(e, cover = "") {
  const C = cal();
  const d = new Date(`${e.starts}T12:00:00Z`);
  const kind = C.KINDS.find((k) => k.key === e.kind);
  const day = (e.ends ? C.span(e) : C.dayName(e.starts)).replace(/^./, (c) => c.toUpperCase());
  return { kicker: kind ? (kind.key === "club" ? "Книжковий клуб" : KIND_ONE[kind.key]) : "Книжкова подія", day, time: e.time || "", title: e.title, meta: [e.city, e.place].filter(Boolean).join(" · "), cover: cover || "", dd: String(d.getUTCDate()), mon: C.MONTHS[d.getUTCMonth()].slice(0, 4) };
}
// The homepage's (CARDS.home): ABOUT's title and the band's first sentence.
const homeOg = (covers) => ({ title: ABOUT.title, line: ABOUT.band.split(/(?<=\.) /)[0], covers });
// An event's own page, /calendar/<title>-<key> (Max 2026-11-15, variant A of a design canvas: the shape of a book's
// page). The book's cover or the day, the day and time, the title, where (with a map), what it is, the organizer's
// link and «Додати в календар»; the books with «Хочу прочитати»; a tour's other stops; more events nearby.
function eventPage({ og = "", e, user, owner = false, books = [], stops = [], related = [], relatedLabel = "", relatedHref = "/calendar", site = "", going = false, goingCount = 0, remindOff = false }) {
  const C = cal();
  const today = C.kyivDay();
  const past = (e.ends || e.starts) < today;
  const d = new Date(`${e.starts}T12:00:00Z`);
  const days = Math.round((Date.parse(e.starts) - Date.parse(today)) / 86400000);
  const soon = past ? "минула" : e.starts < today ? `триває до ${C.span({ starts: e.ends })}` : days === 0 ? "сьогодні" : days === 1 ? "завтра" : days < 7 ? `за ${days} ${days < 5 ? "дні" : "днів"}` : "";
  const day = e.ends ? C.span(e) : C.dayName(e.starts);
  const kind = C.KINDS.find((k) => k.key === e.kind);
  const book = books[0]?.book;
  const left = book ? `<a class="ev-cover" href="${attr(book.href)}" aria-label="${attr(book.title)}">${cover(book, "xl")}</a>` : `<span class="ev-cover cal-tile ev-tile"><b>${d.getUTCDate()}</b>${esc(C.MONTHS[d.getUTCMonth()].slice(0, 4))}</span>`;
  const online = e.city === "Онлайн";
  const map = !online && e.place && !/повідом|уточн|після реєстрац/i.test(e.place) ? ` · <a class="text-link" href="${attr(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([e.place, e.city].filter(Boolean).join(", "))}`)}" target="_blank" rel="noopener" data-ev="ev-map">на мапі</a>` : "";
  const where = calWhere({ ...e, stops: null });
  const page = `${site}${C.eventPath(e)}`;
  const src = C.sourceUrl(e);
  const org = src ? `<a class="btn primary" href="${attr(src)}" target="_blank" rel="noopener nofollow ugc" data-ev="ev-organizer">${esc(orgText(e))} ↗</a>` : "";
  // «Хочу піти» (Max 2026-11-16, in place of «Додати в календар»): we see who goes, a letter comes the day before,
  // and once pressed the calendar links show (the .ics opens Apple's calendar, Google's has its own link). A guest
  // signs in and comes back marked.
  const ics = C.eventPath(e) + ".ics";
  const calLinks = `<a class="text-link" href="${attr(ics)}" data-ev="ev-ics">iPhone чи Mac</a> · <a class="text-link" href="${attr(C.googleLink(e, page))}" target="_blank" rel="noopener" data-ev="ev-google">Google</a> · <a class="text-link" href="${attr(ics)}" download data-ev="ev-ics-file">файл .ics</a>`;
  const goForm = (on, text, ev) => `<form method="post" action="/calendar/${attr(encodeURIComponent(e.id))}/going" class="inline"><input type="hidden" name="on" value="${on ? "1" : ""}"><button class="btn" data-ev="${ev}">${text}</button></form>`;
  const addCal = past ? "" : !user ? `<a class="btn" rel="nofollow" href="/login?next=${attr(encodeURIComponent(`/do/calendar-going?id=${encodeURIComponent(e.id)}`))}" data-ev="ev-going">Хочу піти</a>` : going ? goForm(false, "✓ Іду", "ev-not-going") : goForm(true, "Хочу піти", "ev-going");
  const tomorrowOrLater = e.starts > today;
  const goingLine = going && !past ? `<p class="small ev-going">${tomorrowOrLater ? (remindOff ? `Нагадування вимкнені. <form method="post" action="/calendar/remind-on" class="inline"><input type="hidden" name="back" value="${attr(C.eventPath(e))}"><button class="text-link">Увімкнути</button></form> · ` : "Нагадаємо листом за день. ") : ""}У календар: ${calLinks}</p>` : "";
  const others = goingCount - (going ? 1 : 0);
  const hide = user && (owner || e.by === user.id) ? `<form method="post" action="/calendar/${attr(encodeURIComponent(e.id))}/hide" class="inline"><button class="text-link small muted">сховати</button></form>` : "";
  const by = e.byReader ? `${verbPast(e.byReader, "Дода", "Додав(ла)")} <a class="text-link" href="${attr(e.byReader.href)}">${esc(e.byReader.name)}</a>` : "";
  const foot = [by, hide].filter(Boolean).join(" · ");
  const tour = stops.length > 1 ? `<section class="block" data-block="ev-stops">${label("Усі зустрічі")}<div class="cal-lns">${stops.map((s) => `<div class="ev-stop${s.id === e.id ? " on" : ""}"><b>${esc(C.shortWhen(s))}${s.time ? `, ${esc(s.time)}` : ""}</b> ${s.id === e.id ? `<span>${[s.city, s.place].filter(Boolean).map(esc).join(" · ")}</span>` : `<a href="${attr(C.eventPath(s))}">${[s.city, s.place].filter(Boolean).map(esc).join(" · ")}</a>`}</div>`).join("")}</div></section>` : "";
  const bookRows = books.length
    ? `<section class="block" data-block="ev-books">${label(books.length > 1 ? "Книжки" : "Книжка")}<div class="ev-books">${books
        .map(({ book: b, entry }) => `<div class="ev-book">${`<a href="${attr(b.href)}" tabindex="-1" aria-hidden="true">${cover(b, "sm")}</a>`}<div><a class="ev-bt" href="${attr(b.href)}">${esc(b.title)}</a>${b.author ? `<p class="meta">${authorLinks(b.author)}</p>` : ""}</div>${entry ? myStatus(entry) : wantButton(b, user)}</div>`)
        .join("")}</div></section>`
    : e.authorLinks?.length
      ? `<section class="block" data-block="ev-authors">${label(e.authorLinks.length > 1 ? "Автори" : "Автор")}<p>${e.authorLinks.map((a) => `<a class="text-link" href="${attr(a.href)}">${esc(a.name)}</a>`).join(", ")}</p></section>`
      : "";
  const more = related.length ? `<div data-block="ev-related">${label(esc(relatedLabel || "Ще події"), `<a href="${attr(relatedHref)}">усі</a>`)}<div class="cal-lns">${related.map((r) => calLine(r, { user, owner, today })).join("")}</div></div>` : "";
  const body = `
<div class="split ev-split">
  <div>
    <p class="crumbs"><a href="/calendar">Книжкові події</a>${kind ? ` · <a href="/calendar?kind=${attr(kind.key)}">${esc(kind.label)}</a>` : ""}</p>
    <article class="ev-top">
      ${left}
      <div class="ev-head">
        ${kind ? `<p class="kicker">${esc(kind.key === "club" ? "Книжковий клуб" : KIND_ONE[kind.key])}</p>` : ""}
        <p class="ev-day">${esc(day.replace(/^./, (c) => c.toUpperCase()))}</p>
        ${e.time || soon ? `<p class="ev-time">${[esc(e.time), esc(soon)].filter(Boolean).join(" · ")}</p>` : ""}
      </div>
      <div class="ev-main">
        <h1>${esc(e.title)}</h1>
        ${where ? `<p class="ev-where">${where}${map}</p>` : ""}
        ${e.sub ? `<p class="ev-sub">${esc(e.sub)}</p>` : ""}
        ${calShelfLine(e)}
        ${past ? `<p class="ev-past muted">Ця подія вже минула. <a class="text-link" href="/calendar">Що попереду</a></p>` : org || addCal ? `<div class="ev-acts">${org}${addCal}</div>${goingLine}` : ""}
        ${others > 0 && !past ? `<p class="small muted ev-others">${going ? "Ще " : ""}${others} ${plural(others, "читач хоче", "читачі хочуть", "читачів хочуть")} піти</p>` : ""}
        ${foot ? `<p class="small muted ev-foot">${foot}</p>` : ""}
      </div>
    </article>
    ${tour}
    ${bookRows}
  </div>
  <aside>${more}</aside>
</div>`;
  const when = `${C.dayName(e.starts)}${e.time ? `, ${e.time}` : ""}`;
  // schema.org Event, for search: a time in Kyiv's offset that day.
  const offset = (() => {
    const p = new Intl.DateTimeFormat("en", { timeZone: "Europe/Kyiv", timeZoneName: "longOffset" }).formatToParts(new Date(`${e.starts}T12:00:00Z`)).find((x) => x.type === "timeZoneName")?.value || "GMT+02:00";
    return p.replace("GMT", "") || "+00:00";
  })();
  const jsonld = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: e.title,
    startDate: e.time ? `${e.starts}T${e.time}:00${offset}` : e.starts,
    ...(e.ends ? { endDate: e.ends } : {}),
    eventAttendanceMode: online ? "https://schema.org/OnlineEventAttendanceMode" : "https://schema.org/OfflineEventAttendanceMode",
    eventStatus: "https://schema.org/EventScheduled",
    location: online ? { "@type": "VirtualLocation", url: src || page } : { "@type": "Place", name: e.place || e.city, address: { "@type": "PostalAddress", addressLocality: e.city, addressCountry: "UA", ...(e.place ? { streetAddress: e.place } : {}) } },
    ...(e.sub ? { description: e.sub } : {}),
    ...(book?.cover ? { image: abs(book.cover) } : {}),
    url: page, // our page is the event's address for search; the organizer's link stays on the button
  };
  return layout({ title: e.title, body, user, path: "/calendar", canonical: C.eventPath(e), noindex: past || e.hidden, description: [when, [e.city, e.place].filter(Boolean).join(", "), e.sub].filter(Boolean).join(". ").slice(0, 300), image: book?.cover ? abs(book.cover) : "", og, jsonld });
}

// ---- sign in / sign up / settings ----

const hidden = (name, v) => (v ? `<input type="hidden" name="${name}" value="${attr(v)}">` : "");
// «chytai.org.ua/help» in an error (auth.js: too many wrong codes; the reader shows it as plain text) is a link here.
const errorLine = (error) => (error ? `<p class="error">${esc(error).replace("chytai.org.ua/help", `<a href="/help#write">$&</a>`)}</p>` : "");
function authLayout({ title, lead, form, user = null, path = "/login", before = "" }) {
  return layout({ title, user, path, body: `<section class="auth"><h1>${esc(title)}</h1>${before}${lead ? `<p class="lead">${lead}</p>` : ""}${form}</section>` });
}
// What a guest's tap on a book page will do once they are in (Max, 2026-10-26: a visitor from Google tapped
// «Хочу прочитати» and saw a bare «Увійти»).
const DO_WHAT = { want: "буде у вашому «Хочу прочитати»", read: "буде у ваших прочитаних", now: "буде у «Читаю зараз»", kids: "буде на вашій дитячій полиці" };

// Step one: the e-mail. The same page signs in and signs up; nobody has to know which they are doing.
// Many take «Хочу прочитати» for «sign up and read it here» (Max, 2026-10-26), so the card says plainly that we
// don't have the book itself, unless it is on the free shelf.
function loginPage({ next = "", email = "", error = "", book = null, what = "", free = false, google = false, stamp = "" }) {
  return authLayout({
    title: book ? "Зберегти книжку" : "Вітаємо в Chytai",
    before: book ? `<div class="login-book">${cover(book, "sm")}<p><b>${esc(book.title)}</b><br>одразу після входу ${DO_WHAT[what] || DO_WHAT.want}</p></div>${free || what !== "want" ? "" : `<p class="want-why">Самої книжки тут немає: Chytai — сайт про книжки. Напишемо, коли вона зʼявиться в продажу чи безкоштовно.</p>`}` : "",
    // Max's text, 2026-12-21.
    lead: "Два кроки, щоб доєднатися до спільноти читачів Chytai.",
    // `t`: when the form was drawn (auth.formStamp); `website`: a field only robots see and fill.
    form: `<form method="post" action="/login" class="form">
  ${hidden("next", next)}${hidden("t", stamp)}${errorLine(error)}
  <input type="text" name="website" value="" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
  <label>Ваша пошта<input type="email" name="email" value="${attr(email)}" required autofocus autocomplete="email" inputmode="email"></label>
  <div class="actions"><button class="btn primary">Продовжити</button></div>
</form>${google ? `<p class="auth-or">або</p><a class="btn google" href="/login/google${next ? `?next=${encodeURIComponent(next)}` : ""}">${GOOGLE_G}Увійти через Google</a>` : ""}`,
  });
}
// Google's «G», as their sign-in button guidelines ask.
const GOOGLE_G = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

// Step two: the code from the letter.
function codePage({ next = "", email, error = "" }) {
  return authLayout({
    title: "Код з листа",
    lead: `Надіслали шість цифр на <b>${esc(email)}</b>. Код діє десять хвилин.`,
    form: `<form method="post" action="/login/code" class="form">
  ${hidden("next", next)}${hidden("email", email)}${errorLine(error)}
  <label>Код<input type="text" name="code" required autofocus inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" placeholder="000000" class="code"></label>
  <div class="actions"><button class="btn primary">Увійти</button><a class="text-link small" href="/login${next ? `?next=${encodeURIComponent(next)}` : ""}">Інша пошта або новий код</a></div>
</form>`,
  });
}

// Step three, for a new address: only the name; the page address is made from it (Max 2026-12-21: «Готово», хоча
// нічого не готово). Google's name comes filled in, to change.
function signupPage({ next = "", ticket, email, name = "", username = "", error = "", agree = false }) {
  return authLayout({
    title: "Останній крок",
    lead: "Ім'я побачать інші читачі.",
    form: `<form method="post" action="/login/signup" class="form" data-username>
  ${hidden("next", next)}${hidden("ticket", ticket)}${errorLine(error)}
  <label>Ваше ім'я<input type="text" name="name" value="${attr(name)}" required autofocus maxlength="60" autocomplete="name" placeholder="Марія Коваль"></label>
  <label class="agree"><input type="checkbox" name="agree" value="1" required${agree ? " checked" : ""}><span>Я приймаю <a class="text-link" href="/help#rules" target="_blank">правила сайту</a></span></label>
  ${username ? `<label>Адреса сторінки<span class="prefix">chytai.org.ua/@<input type="text" name="username" value="${attr(username)}" maxlength="30" autocomplete="username" spellcheck="false" placeholder="maria.koval"></span><span class="hint">Латинські літери, цифри, крапка чи підкреслення. Порожнє поле: складемо з імені.</span></label>` : ""}
  <div class="actions"><button class="btn primary">Продовжити</button></div>
</form>`,
  });
}

// /welcome: shown once, right after sign-up: what Chytai is and what one can do here (design 4a of
// 2026-10-20, texts by Max). «Почати» goes to the homepage, or back to where sign-up started.
// A book row with «Хочу прочитати» and «Прочитано» as plain links through /do/…, back to `back` after the tap
// (/welcome); ✓ and the status once it is on the shelf.
const MY_STATUS = { read: "Прочитано", reading: "Читаю", want: "Хочу прочитати", abandoned: "Покинуто" };
function pickRow({ book, entry }, back) {
  const slug = attr((book.href || "").split("/").pop() || encodeURIComponent(book.id));
  const next = `?next=${attr(encodeURIComponent(back))}`;
  return `<div class="hit">${cover(book, "sm")}<span><b><a href="${attr(book.href)}">${esc(book.title)}</a></b>${book.author ? `<span class="by">${esc(byline(book.author))}</span>` : ""}</span>${entry ? `<span class="muted small">✓ ${MY_STATUS[entry.status] || "На полиці"}</span>` : `<span class="marks"><a class="btn small" href="/do/read/${slug}${next}">Прочитано</a><a class="btn small" href="/do/want/${slug}${next}">Хочу прочитати</a></span>`}</div>`;
}

// `from`: the book (or the author's three) the reader came from, each with «Хочу прочитати» and «Прочитано» in one tap.
function welcomePage({ user, next = "", from = null }) {
  // From the reader (/reader-login): «Пізніше» says where it goes.
  const later = next.startsWith("/reader-login") ? "До Читалки" : "Пізніше";
  const mark = `<b class="wordmark">Chytai</b>`;
  const came = from ? `<div class="welcome-from">
    <h2>${from.author ? `${esc(from.author.name)}: з чого почати` : "Книжка, з якої ви прийшли"}</h2>
    <div class="list-hits">${from.books.map((x) => pickRow(x, `/welcome?next=${encodeURIComponent(next)}`)).join("")}</div>
    ${next ? `<p><a class="text-link" href="${attr(next)}">Повернутися ${from.author ? "до автора" : "до книжки"} →</a></p>` : ""}
  </div>` : "";
  const body = `<section class="welcome">
  <div class="welcome-intro">
    <h1>Вітаємо в ${mark}!</h1>
    <p class="lead">${mark}: ${ABOUT.title.toLowerCase()}. ${ABOUT.lead}</p>
    ${came || `<div class="acts"><a class="btn primary" href="/add">Додати книжки</a><a class="text-link" href="${attr(next || "/")}">${later}</a></div>`}  </div>
  ${aboutSteps(user)}
  <div class="welcome-end"><a class="btn primary" href="/add">Додати книжки</a><a class="text-link" href="${attr(next || "/")}">${later}</a></div>
</section>`;
  return layout({ title: "Вітаємо", body, user, path: "/welcome" });
}

// /start: a newcomer rates books they have read, from the ones most readers here have read (onboarding,
// Max 2026-11-09: «попросити його оцінити хоча б три книжки»). Three ratings bring «Для вас» right here.
// Each star is saved in the background (app.js rateLine); the day-2 letter links here with one star already set.
const START_GOAL = 3;
// «Медитації для смертних», not «Медитації для смертних. Чотири тижні…» (the design review, 2026-11-09).
const shortTitle = (t) => String(t || "").split(/\s*[.:]\s+/)[0] || t;
function startPage({ user, books, rated, forYou = [], next = "" }) {
  const done = rated >= START_GOAL;
  const row = ({ book, entry }) => `<div class="hit">${cover(book, "sm")}<span><b><a href="${attr(book.href)}">${esc(book.title)}</a></b>${book.author ? `<span class="by">${esc(byline(book.author))}</span>` : ""}</span>${rateLine(book.id, "", { year: entry?.rating != null, rating: entry?.rating ?? null, status: "read", readIn: entry?.year })}</div>`;
  const body = `
${pageHead({ kicker: "Перші кроки", title: forYou.length ? "Що читати далі" : "Оцініть три книжки", lead: forYou.length ? "Підібрали за вашими оцінками. Що більше оцінок, то точніше." : "Які з них ви читали? За оцінками підберемо, що читати далі." })}
<section class="start" data-start data-goal="${START_GOAL}" data-rated="${rated}">
  ${forYou.length ? `<section class="block read-row" id="for-you">${label("Для вас")}<div class="grid six">${forYou.map((x) => card({ ...x.book, title: shortTitle(x.book.title) }, { avg: x.avg })).join("")}</div></section>` : ""}
  ${forYou.length ? `<h2 class="start-again">Оцініть ще</h2>` : `<div class="start-bar"><span class="start-n"><span>Оцінено <b data-start-n>${Math.min(rated, START_GOAL)} з ${START_GOAL}</b></span><span class="start-dots" aria-hidden="true">${Array.from({ length: START_GOAL }, (_, i) => `<i${i < rated ? ' class="on"' : ""}></i>`).join("")}</span></span><a class="btn primary${done ? "" : " off"}" href="/start?for=1${next ? `&amp;next=${attr(encodeURIComponent(next))}` : ""}#for-you" data-start-done${done ? "" : ' aria-disabled="true" tabindex="-1"'}>Що читати далі</a></div>`}
  <div class="list-hits">${books.map(row).join("")}</div>
  <p class="start-more"><a class="btn" href="/start${next ? `?next=${attr(encodeURIComponent(next))}` : ""}">Інші книжки</a><span class="muted small">або <a class="text-link" href="/add">знайдіть свою</a></span></p>
  ${next ? `<p><a class="text-link" href="${attr(next)}">${next.startsWith("/reader-login") ? "До Читалки" : "Далі"} →</a></p>` : ""}
</section>`;
  return layout({ title: "Оцініть три книжки", body, user, path: "/start" });
}

// /me/now: the status itself. The book in it, the shelf's other «Читаю» books, or none.
function nowPage({ user, now, candidates }) {
  const row = (book, on, meta = "") => `<label class="now-pick">${cover(book, "xs")}<span><b>${esc(book.title)}</b>${book.author ? `<span class="by">${esc(byline(book.author))}</span>` : ""}${meta ? `<span class="meta">${meta}</span>` : ""}</span><input type="radio" name="book" value="${attr(book.id)}"${on ? " checked" : ""}></label>`;
  const body = `
${pageHead({ crumbs: `<a href="${attr(user.href)}">Моя полиця</a>`, kicker: "Статус", title: "Читаю зараз", lead: "Що у вас у руках зараз. Видно під вашим ім’ям на сторінці й у списку читачів." })}
<form method="post" action="/me/now" class="form now-form">
  <h2>Книжка</h2>
  <div class="now-picks">
    ${now.books.map((n) => row(n.book, true, since(n.since))).join("")}
    ${candidates.map((r) => row(r.book, false, "на полиці «Читаю»")).join("")}
    ${now.books.length || candidates.length ? `<label class="now-pick"><span>Нічого зараз не читаю</span><input type="radio" name="book" value=""${now.books.length ? "" : " checked"}></label>` : ""}
  </div>
  ${!now.books.length && !candidates.length ? `<p class="muted small">На полиці немає книжок зі статусом «Читаю». Відкрийте сторінку книжки і натисніть «Читаю зараз».</p>` : `<p class="muted small">Іншої книжки тут немає? Відкрийте її сторінку і натисніть «Читаю зараз». Прочитана чи покинута книжка зникає зі статусу сама.</p>`}
  <div class="actions"><span class="grow"></span><button class="btn primary">Зберегти</button></div>
</form>`;
  return layout({ title: "Читаю зараз", body, user, path: "/me" });
}

function settingsPage({ user, values, about = null, aboutError = "", error = "", suggested = "", saved = false }) {
  const form = `<form method="post" action="/settings" class="form" data-username>
  ${errorLine(error)}${saved === true ? `<p class="saved">Збережено.</p>` : ""}
  <label>Ім'я<input type="text" name="name" value="${attr(values.name || "")}" required maxlength="60"></label>
  <label>Адреса сторінки<span class="prefix">chytai.org.ua/@<input type="text" name="username" value="${attr(values.username || "")}" required maxlength="30" spellcheck="false" placeholder="${attr(suggested)}"></span><span class="hint">Якщо змінити, стара адреса перестане працювати.</span></label>
  <label>Пошта для входу<input type="email" name="email" value="${attr(values.email || "")}" ${user.owner ? "" : "required"} autocomplete="email"></label>
  <label>Стать<select name="verbForm">${[["", "Не вказано"], ["f", "Жіноча"], ["m", "Чоловіча"]].map(([v, l]) => `<option value="${v}"${(values.verbForm || "") === v ? " selected" : ""}>${l}</option>`).join("")}</select><span class="hint">Щоб у стрічці було «прочитала» чи «прочитав».</span></label>
  <!-- Search-engine listing is always on for now (Max, 2026-10-21): readers.noindex stays in the database for later. The letters have their own tab, /settings/mail. -->
  <div class="actions"><button class="btn primary">Зберегти</button><a class="text-link small" href="${attr(user.href)}">Моя сторінка</a><span class="grow"></span><a class="text-link small" href="/logout">Вийти</a></div>
</form>
<form method="post" action="/settings/about#about" class="form import-box" id="about">
  <h2>Про мене</h2>
  ${errorLine(aboutError)}
  <label>Кілька слів про себе<textarea name="about" rows="4" maxlength="${ABOUT_MAX}">${esc(about?.text || "")}</textarea><span class="hint">Видно всім на вашій сторінці.</span></label>
  ${[["threads", "instagram"], ["telegram", "youtube"]].map((pair) => `<div class="two">${pair.map((k) => `<label>${SOCIAL[k].name}<input type="text" name="${k}" value="${attr(about?.[k] || "")}" maxlength="200" placeholder="нікнейм" autocapitalize="none" spellcheck="false"></label>`).join("")}</div>`).join("\n  ")}
  <label>Інше посилання<input type="text" name="site" value="${attr(about?.site || "")}" maxlength="200" placeholder="https://" inputmode="url" autocapitalize="none" spellcheck="false"></label>
  <div class="actions"><button class="btn">Зберегти</button></div>
</form>
<section class="form import-box">
  <h2>Книжки</h2>
  <p class="muted small">Додати книжки на полицю: списком текстом, по одній або перенести з Goodreads чи Apple Books.</p>
  <div class="actions"><a class="btn" href="/add">Додати книжки</a></div>
</section>
<form method="post" action="/settings/books" class="form import-box" id="books">
  <h2>Перекладні книжки</h2>
  ${saved === "books" ? `<p class="saved">Збережено.</p>` : ""}
  <p class="muted small">Як показувати в добірках і рекомендаціях.</p>
  <label class="check"><span><input type="radio" name="originals" value="0"${user.originals ? "" : " checked"}> Український переклад</span></label>
  <label class="check"><span><input type="radio" name="originals" value="1"${user.originals ? " checked" : ""}> Оригінал</span></label>
  <div class="actions"><button class="btn">Зберегти</button></div>
</form>
<form method="post" action="/settings/reader" class="form import-box" id="reader">
  <h2>Читалка</h2>
  ${saved === "reader" ? `<p class="saved">Збережено.</p>` : ""}
  <label class="check"><span><input type="checkbox" name="autonow" value="1"${user.autonow === 0 ? "" : " checked"}> Книжка, яку читаю в Читалці, стає «Читаю зараз»</span></label>
  <div class="actions"><button class="btn">Зберегти</button></div>
</form>
<form method="post" action="/settings/signout" class="form import-box" id="signout">
  <h2>Вихід</h2>
  <p class="muted small">Сайт і Читалка попросять увійти знову на всіх пристроях.</p>
  <div class="actions"><button class="btn">Вийти на всіх пристроях</button></div>
</form>
${user.owner ? "" : `<form method="post" action="/settings/delete" class="form danger-zone" onsubmit="return window.confirm('Видалити акаунт разом з усіма книжками, оцінками й нотатками?')">
  <h2>Видалити акаунт</h2>
  <p class="muted small">Зітре всі ваші книжки, оцінки, нотатки й підписки. Назад не повернути.</p>
  <label>Впишіть ${esc(user.username)}, щоб підтвердити<input type="text" name="confirm" autocomplete="off"></label>
  <div class="actions"><button class="btn danger">Видалити назавжди</button></div>
</form>`}`;
  return authLayout({ title: "Налаштування", lead: "", form: settingsTabs("account") + form, user, path: "/settings" });
}

// The settings' two tabs: the account itself, and the letters (Max, 2026-10-22: «вкладку в налаштуваннях, де
// будуть різні імейли»).
const settingsTabs = (on) => `<nav class="tabs settings-tabs">${[["account", "/settings", "Акаунт"], ["mail", "/settings/mail", "Листи"], ["chats", "/settings/chats", "AI-чати"], ["places", "/settings/places", "Книгарні й бібліотеки"]].map(([k, href, l]) => (k === on ? `<span class="tab on">${l}</span>` : `<a class="tab" href="${href}">${l}</a>`)).join("")}</nav>`;

// /settings/mail: every letter the site sends, the ones a reader can switch and the ones that come only when asked.
function mailSettingsPage({ user, values, saved = false, calSubs = [] }) {
  const sw = (name, title, hint) => `<label class="check"><span><input type="checkbox" name="${name}" value="1"${values[name] ? " checked" : ""}> ${title}</span><span class="hint">${hint}</span></label>`;
  const form = `${settingsTabs("mail")}<form method="post" action="/settings/mail" class="form">
  ${saved ? `<p class="saved">Збережено.</p>` : ""}
  ${user.email ? `<p class="muted small">Листи приходять на ${esc(user.email)}. <a class="text-link" href="/settings">Змінити пошту</a></p>` : `<p class="muted small">Пошти не вказано, тож листів не буде. <a class="text-link" href="/settings">Додати пошту</a></p>`}
  ${sw("digest", "Пʼятничний дайджест", "Новинки на сайті, полиці та видавництва, на які ви підписані.")}
  ${calSubs.length ? `<p class="muted small">У ньому й книжкові події: ${calSubs.map((s) => `<a class="text-link" href="${attr(s.href)}">${esc(s.name)}</a>`).join(" · ")}. Відписатися можна на сторінці подій.</p>` : ""}
  ${sw("follow_mail", "Новий читач стежить за вами", "Лист, коли хтось уперше почне стежити за вашою полицею.")}
  ${sw("helpful_mail", "Ваш відгук найкорисніший", "Лист, коли читачі оцінили ваш відгук як найкорисніший на сторінці книжки.")}
  ${sw("topic_mail", "Нові теми в Клубі", "Лист, коли в Клубі зʼявляється нова тема з відповідями. Не частіше ніж раз на день.")}
  ${sw("club_mail", "Відповіді в темах Клубу", "Лист на кожну відповідь у темах, які ви почали або де відповідали.")}
  ${sw("mention_mail", "Вас згадали в Клубі", "Лист, коли хтось напише @${esc(user.username)} у темі чи коментарі.")}
  ${sw("want_mail", "Книжка з «Хочу прочитати» тепер є", "Лист, коли книжка зі списку зʼявилась у продажу, українською чи безкоштовно в Читалці.")}
  <div class="actions"><button class="btn primary">Зберегти</button></div>
</form>
<section class="form import-box">
  <h2>Ці листи приходять завжди</h2>
  <p class="muted small">Код для входу: лише коли ви самі входите на сайт.<br>Вітальний лист: після реєстрації.</p>
</section>`;
  return authLayout({ title: "Налаштування", lead: "", form, user, path: "/settings" });
}

// /settings/places (places.js; Max 2026-11-28, variant C of canvas UfKURsapQDWb2P1VA9XtD5, a page of its own): the
// reader's shops and library branches, 5 of each, one choice for the site and the reader. A city's branches fold.
function placesSettingsPage({ user, values, formats = [], choices, libs, saved = false, back = "" }) {
  const box = (name, value, title, note = "", on = false) => `<label class="check"><span><input type="checkbox" name="${name}" value="${attr(value)}"${on ? " checked" : ""}> ${esc(title)}${note ? ` <span class="muted small">${esc(note)}</span>` : ""}</span></label>`;
  const shopOn = (n) => values.shops.includes(n);
  const pubsOn = choices.publishers.filter(shopOn);
  const libOn = (l, b) => values.libs.some((p) => p.lib === l && p.branch === b);
  const sameCity = (l) => libs.filter((x) => x.city === l.city).length > 1;
  const cities = libs.filter((l) => l.branches.length).map((l) => {
    const on = l.branches.filter((b) => libOn(l.id, b.name));
    const list = [...on, ...l.branches.filter((b) => !on.includes(b))];
    return `<details class="city"${on.length ? " open" : ""}><summary>${esc(l.city)}${sameCity(l) ? ` <span class="muted small">${esc(l.name)}</span>` : ""}${on.length ? ` <span class="muted small">· обрано ${on.length}</span>` : ""}</summary><div class="lib-list">${list.map((b) => box("lib", `${l.id}|${b.name}`, b.name, "", libOn(l.id, b.name))).join("")}</div></details>`;
  });
  const form = `${settingsTabs("places")}<form method="post" action="/settings/places" class="form places-form">
  ${saved ? `<p class="saved">Збережено.</p>` : ""}
  ${back ? `<input type="hidden" name="back" value="${attr(back)}">` : ""}
  <p class="muted small">Коли книжка є в них, «Де взяти» на сторінці книжки і в Читалці покаже тільки їх, а решту згорне. До ${PLACES_MAX} книгарень і ${PLACES_MAX} бібліотек.</p>
  <h3>Книгарні</h3>
  ${choices.shops.map((s) => box("shop", s.name, s.name, s.note, shopOn(s.name))).join("")}
  <details class="city"${pubsOn.length ? " open" : ""}><summary>Магазини видавництв${pubsOn.length ? ` <span class="muted small">· обрано ${pubsOn.length}</span>` : ""}</summary><div class="lib-list">${[...pubsOn, ...choices.publishers.filter((n) => !shopOn(n))].map((n) => box("shop", n, n, "", shopOn(n))).join("")}</div></details>
  <h3>Формати</h3>
  <p class="muted small">Лише книжки в цих форматах. Kindle: ті, що Book.ua надсилає на Kindle.</p>
  ${formats.map((f) => box("format", f.code, f.name, "", (values.formats || []).includes(f.code))).join("")}
  <h3>Бібліотеки</h3>
  <label class="lib-search"><input type="search" class="lib-q" placeholder="назва або вулиця" aria-label="Шукати бібліотеку"></label>
  ${cities.join("")}
  <p class="muted small places-note" hidden>Можна обрати до ${PLACES_MAX}.</p>
  <div class="actions"><button class="btn primary">Зберегти</button>${back ? `<a class="text-link small" href="${attr(back)}">Назад до книжки</a>` : ""}</div>
</form>`;
  return authLayout({ title: "Налаштування", lead: "", form, user, path: "/settings" });
}
const PLACES_MAX = 5; // places.js SHOPS_MAX, LIBS_MAX

// /mcp in a browser: what Chytai in Claude or ChatGPT is and how to connect it (Max, 2026-10-23: «маленький лендінг про цей mcp»).
// The same 5/7 frame as /welcome: what it is on the left, the steps on the right.
function chatsPage({ user, url }) {
  const step = (n, title, text) => `<li><span class="n">${n}</span><div><h3>${title}</h3><p>${text}</p></div></li>`;
  const say = (t) => `<li>«${t}»</li>`;
  const body = `<section class="welcome chats">
  <div class="welcome-intro">
    <p class="kicker">Chytai у чаті</p>
    <h1>Додавайте книжки просто з Claude чи ChatGPT</h1>
    <p class="lead">Підключіть Chytai до свого AI-чату й кажіть текстом або голосом, що прочитали. Чат сам знайде книжки в каталозі й покладе на вашу полицю.</p>
    <label class="chats-url">Адреса для підключення<input type="text" value="${attr(url)}" readonly onclick="this.select()"></label>
    <h2>Що можна попросити</h2>
    <ul class="chats-say">${[
      "Додай «Тигроловів» Багряного в прочитане, пʼять зірок",
      "Додай на мою полицю всі книжки, які ти знаєш, що я читав",
      "Я зараз читаю «Інтернат» Жадана",
      "Що в мене в «Хочу прочитати»?",
      "Постав «Пісні Ахілла» чотири зірки й нотатку: плакав у кінці",
    ].map(say).join("")}<li>Фото своєї книжкової полиці і «Додай ось ці книжки»: чат сам розпізнає корінці</li></ul>
  </div>
  <ol class="welcome-steps">
    ${step("01", "Claude", `Відкрийте Налаштування → Конектори → Додати власний конектор. Назва будь-яка, наприклад Chytai, адреса ${esc(url)}. Працює в claude.ai, у застосунках на телефоні й компʼютері.`)}
    ${step("02", "ChatGPT", "Налаштування → Застосунки й конектори → увімкніть режим розробника → Створити, вставте ту саму адресу. Поки що ChatGPT пускає власні конектори лише так.")}
    ${step("03", "Увійдіть у Chytai", "Чат відкриє наш сайт: вхід кодом на пошту, як завжди, і кнопка «Дозволити». Якщо акаунта ще немає, він створиться тут же.")}
    ${step("04", "Що чат може, а чого ні", "Шукати книжки, бачити вашу полицю, додавати книжки й міняти статус, оцінку чи нотатку. Видаляти книжки й чіпати акаунт не може. Відключити чат можна будь-коли в <a class=\"text-link\" href=\"/settings/chats\">налаштуваннях</a>.")}
  </ol>
</section>`;
  return layout({ title: "Chytai у Claude і ChatGPT", body, user, path: "/mcp", canonical: "/mcp", description: "Підключіть Chytai до Claude чи ChatGPT і додавайте прочитані книжки на свою полицю просто в чаті." });
}

// /settings/chats (mcp.js): how to let Claude or ChatGPT add books to the shelf, and the chats already let in.
const dayUk = (iso) => (iso ? new Date(iso).toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv", day: "numeric", month: "long", year: "numeric" }) : "");
function chatsSettingsPage({ user, url, grants }) {
  const list = grants.length
    ? grants.map((g) => `<div class="chat-grant"><span><b>${esc(g.name)}</b><span class="hint">Підключено ${esc(dayUk(g.created))}${g.used ? ` · востаннє ${esc(dayUk(g.used))}` : ""}</span></span><form method="post" action="/settings/chats/${attr(g.id)}/revoke"><button class="btn small">Відключити</button></form></div>`).join("")
    : `<p class="muted small">Поки жодного.</p>`;
  const form = `${settingsTabs("chats")}<section class="form">
  <p class="muted small">Підключіть Chytai до Claude чи ChatGPT, і просіть просто в чаті: «додай Тигроловів у прочитане, пʼять зірок» або «додай на полицю всі книжки, які ти знаєш, що я читав». Чат знаходить книжки в каталозі й кладе на вашу полицю. Видаляти книжки він не може.</p>
  <label>Адреса для конектора<input type="text" value="${attr(url)}" readonly onclick="this.select()"></label>
  <p class="muted small"><b>Claude:</b> Налаштування → Конектори → Додати власний конектор, вставте адресу, далі увійдіть у Chytai і натисніть «Дозволити».<br><b>ChatGPT:</b> Налаштування → Застосунки й конектори, у режимі розробника створіть конектор з цією адресою.<br><a class="text-link" href="/mcp">Докладніше й приклади</a></p>
</section>
<section class="form import-box">
  <h2>Підключені чати</h2>
  ${list}
</section>`;
  return authLayout({ title: "Налаштування", lead: "", form, user, path: "/settings" });
}

// /oauth/authorize: a chat asks to see and fill the reader's shelf.
function consentPage({ user, client, host, fields }) {
  const hidden = Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${attr(k)}" value="${attr(v)}">`).join("");
  const form = `<form method="post" action="/oauth/authorize" class="form">${hidden}
  <p>«${esc(nest(client.name))}» просить доступ до полиці <b>${esc(user.name)}</b> (@${esc(user.username)}). Він зможе:</p>
  <ul class="small"><li>шукати книжки в каталозі Chytai;</li><li>бачити ваші книжки, оцінки й нотатки;</li><li>додавати книжки на полицю й змінювати їхній статус та оцінку.</li></ul>
  <p class="muted small">Видаляти книжки чи змінювати акаунт він не зможе. Відключити чат можна будь-коли в <a class="text-link" href="/settings/chats">налаштуваннях</a>. Після дозволу вас поверне на ${esc(host)}.</p>
  <div class="actions"><button class="btn primary" name="allow" value="1">Дозволити</button><button class="btn" name="allow" value="0">Скасувати</button></div>
</form>`;
  return authLayout({ title: "Підключити чат до Chytai", lead: "", form, user, path: "/settings" });
}

// Max (2026-10-20): any new outside service that sees readers' data (mail, hosting, fonts, analytics, AI) must be added here.
// /mac: the Mac app (mac/ in the repo, DMG from GitHub Releases). Not signed yet (Max, 2026-11-02), hence the first-open step.
function macPage({ user }) {
  return layout({ title: "Chytai для Mac", user, path: "/mac", canonical: "/mac", description: "Читалка Chytai для Mac: ті самі книжки, нотатки й акаунт, що в браузері й на телефоні.", body: `<section class="auth prose"><h1>Chytai для Mac</h1>
<p>Та сама Читалка, що в браузері, окремим вікном: ваш акаунт, книжки й нотатки. Книжки, які ви вже відкривали, читаються й без інтернету.</p>
<p><a class="btn primary" href="https://github.com/imax/chytai/releases/latest/download/Chytai.dmg">Завантажити для Mac</a></p>
<p class="small muted">Apple Silicon і Intel, macOS 12 і новіші.</p>
<h2>Перше відкриття</h2>
<p>Перетягніть Chytai у «Програми» і відкрийте. macOS скаже, що не може перевірити розробника: натисніть «Готово», відкрийте Системні параметри → Приватність і безпека, внизу «Усе одно відкрити». Це один раз.</p>
</section>` });
}

// /android: the test APK from GitHub (one link for every build) and how to install it, until the app is in Google Play.
function androidPage({ user }) {
  return layout({ title: "Chytai для Android", user, path: "/android", canonical: "/android", description: "Читалка Chytai для Android: як завантажити й встановити застосунок.", body: `<section class="auth prose"><h1>Chytai для Android</h1>
<p>Та сама Читалка, що в браузері: ваш акаунт, книжки й нотатки. У Google Play її ще немає, тому застосунок ставиться з файлу.</p>
<p><a class="btn primary" href="https://github.com/imax/chytai/releases/download/android-test/chytai.apk">Завантажити для Android</a></p>
<p class="small muted">Файл APK, 30 МБ.</p>
<h2>Як встановити</h2>
<p>Відкрийте завантажений файл на телефоні. Android спитає, чи дозволити встановлення з браузера: дозвольте й натисніть «Встановити». Це один раз.</p>
</section>` });
}

// The way back into the Mac app after signing in through Google in the browser (Max, 2026-11-10): the browser asks
// to open Chytai, the app takes the ticket to its window. The ticket lives two minutes, so the button is a second try.
function macBackPage({ user, link }) {
  return layout({ title: "Повертаємось у Chytai", user, noindex: true, body: `<section class="auth prose"><h1>Повертаємось у Chytai</h1>
<p>Якщо браузер питає, дозвольте відкрити Chytai.</p>
<p><a class="btn primary" href="${attr(link)}">Відкрити Chytai</a></p>
<script>location.href = ${JSON.stringify(link).replace(/</g, "\\u003c")};</script>
</section>` });
}

function privacyPage({ user }) {
  // What we keep. The rules people agree to at sign-up are in «Довідка» (help.md, /help#rules; Max 2026-12-28).
  return layout({ title: "Приватність", user, path: "/privacy", canonical: "/privacy", description: "Приватність на Chytai.org.ua: що ми зберігаємо про читачів, що бачать інші і як усе видалити.", body: `<section class="auth prose"><h1>Приватність</h1>
<h2>Що ми зберігаємо</h2>
<p>Рахуємо загальну статистику за день: перегляди, звідки приходять, що шукають та інші дані, які допомагають нам покращити сайт. IP-адрес не зберігаємо, сторонні сервіси аналітики не використовуємо.</p>
<p>Для зареєстрованих читачів бачимо, які сторінки вони відкривають, що натискають і що шукають на сайті, щоб його покращувати. Зберігаємо 60 днів.</p>
<p>Гостей не знаємо: для відвідування тримаємо випадковий номер на 30 хвилин, щоб бачити, які сторінки відкривали одна за одною, що натискали і скільки часу кожна була на екрані. Зберігаємо 30 днів.</p>
<p><strong>Якщо ви завели полицю:</strong></p>
<p>Пошта, імʼя та нікнейм, стать, якщо ви її вказали, вашу полицю з книгами і тд.</p>
<p>Зберігаємо кукіс на вхід та дату останнього входу на сайт.</p>
<p>Імпорт з Goodreads або Apple Books: файл експорту читаємо один раз і не зберігаємо. Беремо назву книги, опис, публічні нотатки, якщо вони є. Перед імпортом ви бачите список і вибираєте, що саме переносити.</p>
<p><strong>Якщо ви читаєте в читалці Chytai</strong> (вона входить тим самим акаунтом): книжки, які ви туди завантажили, де ви зупинились, скільки хвилин читали, нотатки й налаштування. Ваші файли бачите лише ви, ми не показуємо їх іншим читачам. Щоб давати пояснення, Читалка надсилає текст книжки, фото сторінок, нотатки й запитання до Claude від Anthropic. У застосунку ми спершу питаємо дозволу, і його можна забрати в налаштуваннях.</p>
<h2>Що бачать інші</h2>
<p><strong>Ваша публічна полиця з книжками та оцінками.</strong> Будь-хто може відкрити chytai.org.ua/@нікнейм і побачити ваше ім’я, те, що ви написали про себе, книжки, оцінки й нотатки. Так і задумано, бо Читай це про те, щоб знаходити цікаві книжки. Тож пишіть у нотатках лише те, чим готові поділитися.</p>
<h2>Розсилки</h2>
<p>У нас є щотижнева розсилка з новинками на сайті і ми також надсилаємо вам листа коли хтось починає стежити за вашою полицею або коли книжка з вашого «Хочу прочитати» зʼявляється в продажу, українською чи безкоштовно, а також коли вас згадали в Клубі чи відповіли в темі, за якою ви стежите. Вимкнути розсилки можна одним кліком за посиланням у листі або в <a class="text-link" href="/settings">налаштуваннях</a>.</p>
<h2 id="delete">Видалення акаунту</h2>
<p>У <a class="text-link" href="/settings">налаштуваннях</a> є кнопка «Видалити акаунт». Вона стирає ваші дані і виходить з усіх пристроїв. Відновити це не можна, тільки створіть новий акаунт.</p>
<p>Така сама кнопка є в застосунку Chytai Reader, у налаштуваннях. Якщо не можете увійти, напишіть нам з пошти свого акаунта, і ми його видалимо.</p>
<p>З резервних копій ваші дані зникнуть самі, коли старі копії видаляться (до 90 днів). Якщо хочете швидше — напишіть нам.</p>
<p>Там само в налаштуваннях можна змінити ім’я, нікнейм чи пошту.</p>
<h2>Хто ще має доступ</h2>
<p>Щоб сайт працював, ми користуємося кількома сервісами: Fly.io (сервери), Anthropic (пояснення в читалці), Google (вхід через Google), Resend (пошта) та інші. Вони отримують лише те, що потрібно для їхньої роботи.</p>
<p>Якщо ви підключили Claude чи ChatGPT у <a class="text-link" href="/settings/chats">налаштуваннях</a>, чат бачить вашу полицю. Більше ніхто ваших даних не отримує, ми нічого не продаємо і не передаємо рекламодавцям.</p>
<h2>Ваші права</h2>
<p>За Законом України «Про захист персональних даних» ви маєте право знати, які дані про вас є, виправити їх, заборонити їх обробку або вимагати видалення. Більшість цього можна зробити самостійно в налаштуваннях.</p>
<h2>Хто відповідає</h2>
<p>Власник сайту і даних — ФОП Іщенко М. Ф. <a class="text-link" href="/help#write">Напишіть нам</a> — відповімо.</p>
<p>Якщо ми щось змінимо в цих правилах, оновимо цю сторінку і дату нижче.</p>
<p><em>Оновлено 29 грудня 2026 року.</em></p>
</section>` });
}

// «Що нового»: Max edits web/updates.md (newest day on top); read again when the file changes.
let updatesCache = { mtime: 0, html: "" };
function updatesPage({ user }) {
  const file = path.join(__dirname, "updates.md");
  const mtime = fs.statSync(file).mtimeMs;
  if (mtime !== updatesCache.mtime) updatesCache = { mtime, html: marked.parse(fs.readFileSync(file, "utf8").replace(/<!--[\s\S]*?-->/g, "")) };
  return layout({ title: "Що нового", user, path: "/updates", canonical: "/updates", description: "Що змінилось на Chytai.org.ua і куди він рухається.", body: `<section class="auth prose updates"><h1>Що нового</h1>
${updatesCache.html}
</section>` });
}

// ---- «Книжковий ринок України» (/market, Max 2026-11-16): open numbers from web/market.js as plain bars and columns,
// no chart library and no script. `top` = the most bought books, each with our page when the catalog has it.
const mkNum = (n) => Math.round(n).toLocaleString("uk-UA");
const mkMln = (thousands) => `${(thousands / 1000).toFixed(1).replace(".", ",")} млн`;
const mkPct = (p) => `${String(p).replace(".", ",")}%`;
// Rows of name · bar · value; the longest bar is the biggest value, or `max` when the values are shares of a whole.
function mkBars(rows, { val, text, max, uk } = {}) {
  const top = max || Math.max(...rows.map(val));
  return `<ul class="mk-bars${uk ? " mk-uk" : ""}">${rows
    .map((r) => `<li${uk && uk(r) ? ' class="uk"' : ""}><span class="mk-name">${esc(r.name)}</span><span class="mk-track"><span class="mk-fill" style="width:${Math.max(1, (val(r) / top) * 100).toFixed(1)}%"></span></span><span class="mk-val">${text(r)}</span></li>`)
    .join("")}</ul>`;
}
// Columns by year with the value over each.
function mkCols(rows, { val, text, label: name }) {
  const top = Math.max(...rows.map(val));
  return `<div class="mk-cols">${rows
    .map((r) => `<div class="mk-col"><span class="mk-val">${text(r)}</span><span class="mk-colbar" style="height:${Math.max(2, (val(r) / top) * 100).toFixed(1)}%"></span><span class="mk-year">${esc(String(name(r)))}</span></div>`)
    .join("")}</div>`;
}
function marketPage({ og = "", user, m, top }) {
  const y25 = m.YEARS[m.YEARS.length - 1], y21 = m.YEARS[0];
  const fiction = m.SUBJECTS.find((s) => s.name === "Художня література");
  const uk25 = 13379, ukCopies25 = 30785.6; // Книжкова палата 2025, Ukrainian-language books
  const small = m.RUNS[0];
  const nums = `<div class="mk-nums">${m.NUMS.map((x) => `<div><b>${esc(x.n)}</b><span>${esc(x.what)}</span><em>${esc(x.src)}</em></div>`).join("")}</div>`;
  const topCards = top
    .map((t) => {
      const b = t.book || { title: t.title, author: t.author, href: `/search?q=${encodeURIComponent(t.title)}` };
      return card(b, { avg: t.book ? undefined : null, extra: `<p class="meta pop-n">${mkNum(t.n)} прим.</p>` });
    })
    .join("");
  const body = `<section class="market">
<p class="kicker">Відкриті дані</p>
<h1>Книжковий ринок України</h1>
<p class="lead">Скільки книжок видають, що купують і як часто читають. Зібрали в одному місці відкриті звіти Книжкової палати, Українського інституту книги й Мінкульту.</p>
<p class="small muted">Оновлено ${esc(m.UPDATED)}. Дані за 2025 рік, де не сказано інакше.</p>
${nums}

<section class="block">${label("Скільки видають")}
<div class="mk-two">
<div><h3>Назв книжок і брошур</h3>${mkCols(m.YEARS, { val: (r) => r.titles, text: (r) => mkNum(r.titles), label: (r) => r.y })}</div>
<div><h3>Примірників</h3>${mkCols(m.YEARS, { val: (r) => r.copies, text: (r) => mkMln(r.copies), label: (r) => r.y })}</div>
</div>
<p class="mk-note">У 2022 році випуск упав більш ніж удвічі. Відтоді він росте, але назв досі майже на третину менше, ніж у ${y21.y}-му, а примірників на чверть. У 2025 році назв стало на 4% більше, а наклади трохи зменшились.</p>
</section>

<section class="block">${label("Що видають", "примірники за темами")}
${mkBars(m.SUBJECTS, { val: (r) => r.copies, text: (r) => `${mkMln(r.copies)} · ${mkNum(r.titles)} назв` })}
<p class="mk-note">Половина всіх надрукованих примірників це підручники й навчальні книжки. Художньої літератури у 2025 році надрукували ${mkMln(fiction.copies)} примірників, у ${(fiction.copies / 3599.7).toFixed(1).replace(".", ",")} раза більше, ніж у 2021-му. Дитячих книжок навпаки менше: 4,2 млн проти 5,2 млн.</p>
</section>

<section class="block">${label("Якою мовою")}
<div class="mk-two">
<div><h3>Українською у 2025 році</h3><p class="mk-big">${mkPct(((uk25 / y25.titles) * 100).toFixed(0))}</p><p class="muted small">назв і ${mkPct(((ukCopies25 / y25.copies) * 100).toFixed(0))} примірників</p></div>
<div><h3>Назв російською</h3>${mkCols(m.YEARS, { val: (r) => r.ru, text: (r) => mkNum(r.ru), label: (r) => r.y })}</div>
</div>
<p class="mk-note">Кожна четверта нова книжка перекладна: 3 642 назви, а за накладом це третина всіх примірників. Англійською вийшло 433 назви.</p>
</section>

<section class="block">${label("Наклади", "скільки назв виходить таким накладом")}
${mkBars(m.RUNS, { val: (r) => r.titles, text: (r) => `${mkNum(r.titles)} назв` })}
<p class="mk-note">Майже половина книжок (${mkNum(small.titles)} назв) виходить накладом до 500 примірників. А 52 книжки з накладом понад 50 тисяч дали майже чверть усіх примірників. Майже все друкують Київ (45% примірників) і Харків (40%).</p>
</section>

<section class="block">${label("Що купують", m.YEK.period)}
<p class="mk-note first">Загальної статистики продажів по книжках у відкритому доступі немає: книгарні й видавці її не публікують. Єдине відкрите джерело це «єКнига»: держава дає 18-річним по 998 ₴ на книжки, а Інститут книги публікує, що вони купили. За дев'ять місяців 2026 року це ${mkNum(m.YEK.books)} книжок, ${mkNum(m.YEK.titles)} назв від ${m.YEK.pubCount} видавництв. Покупці тут молоді, тож романтики й саморозвитку більше, ніж на ринку загалом.</p>
<h3 class="mk-h">Найчастіше купували</h3>
<div class="grid six">${topCards}</div>
<div class="mk-two">
<div><h3>Автори</h3>${mkBars(m.YEK.authors, { val: (r) => r.n, text: (r) => `${mkNum(r.n)} прим.`, uk: (r) => r.uk })}<p class="muted small">Зеленим українські автори.</p></div>
<div><h3>Топ-100 книжок</h3>${mkBars(m.YEK.kinds, { val: (r) => r.pct, max: 100, text: (r) => mkPct(r.pct) })}${mkBars(m.YEK.origin, { val: (r) => r.pct, max: 100, text: (r) => mkPct(r.pct) })}<p class="muted small">Частка куплених примірників.</p></div>
</div>
<div class="mk-two">
<div><h3>Видавництва</h3>${mkBars(m.YEK.publishers, { val: (r) => r.pct, text: (r) => mkPct(r.pct) })}</div>
<div><h3>Де купували</h3>${mkBars(m.YEK.shops, { val: (r) => r.pct, text: (r) => mkPct(r.pct) })}<p class="muted small">${m.YEK.online}% грошей витратили в інтернет-книгарнях.</p></div>
</div>
</section>

<section class="block">${label("Хто заробляє")}
<p class="mk-note first">Видавці разом заробили 8,9 млрд ₴, на 8,5% більше, ніж роком раніше. Але інфляція була 9,2%, тож насправді галузь стоїть на місці, а книжки дорожчають і їх купують менше. 22 найбільші видавництва, з доходом понад 100 млн ₴, отримали 70% усіх грошей. Половина видавців заробляє менше ніж 1,6 млн ₴ на рік.</p>
<p class="mk-note">Самі видавці бачать гірше. Малі кажуть, що у 2025 році продажі впали (у «Вовкулаки» на 20–25%), а Асоціація видавців пише про борги й перевиробництво. Дитяча книжка страждає найбільше, бо багато сімей з дітьми виїхали.</p>
</section>

<section class="block">${label("Як читають", "опитування 2 200 людей від 14 років")}
<div class="mk-two">
<div><h3>Як часто читали за рік</h3>${mkBars(m.READING.often, { val: (r) => r.pct, max: 100, text: (r) => mkPct(r.pct) })}</div>
<div><h3>Як обирають книжку</h3>${mkBars(m.READING.choose, { val: (r) => r.pct, max: 100, text: (r) => mkPct(r.pct) })}</div>
</div>
<p class="mk-note">Третина українців читає щотижня. 87% читачів читали українською. Найчастіше читати більше спонукає випадкова зустріч із цікавою книжкою (37%). Лише третина вважає, що книгарень поруч достатньо, а 21% кажуть, що їх немає зовсім.</p>
</section>

<section class="block">${label("Художня і нонфікшн", "що читають і що друкують")}
<div class="mk-two">
<div><h3>Що читають найчастіше, % читачів</h3>${mkBars(m.GENRES, { val: (r) => r.pct, max: 100, text: (r) => mkPct(r.pct), uk: (r) => !r.non })}<p class="muted small">Сірим нонфікшн. Можна було назвати кілька жанрів.</p></div>
<div><h3>Чиїх авторів</h3>${mkBars(m.LIT, { val: (r) => r.pct, max: 100, text: (r) => mkPct(r.pct), uk: (r) => r.uk })}<p class="muted small">Зеленим українські автори.</p>
<h3 class="mk-h">Середній наклад у 2025 році</h3>${mkBars(m.PURPOSE, { val: (r) => r.copies / r.titles, text: (r) => `${mkNum((r.copies * 1000) / r.titles)} прим.` })}</div>
</div>
<p class="mk-note">Найбільше читають детективи й історичні романи, а найбільше їх люблять люди за 55: детективи читають 57% із них. Жінки й чоловіки читають різне: романтику 39% жінок і 9% чоловіків, наукову фантастику 8% жінок і 30% чоловіків, науково-популярні книжки 10% жінок і 26% чоловіків. Психологію найчастіше читають від 14 до 34 років, майже кожен третій.</p>
<p class="mk-note">Художньої літератури друкують у чотири з половиною раза більше, ніж науково-популярної: 8,3 млн примірників проти 1,9 млн. Наукових книжок виходить більше назв, ніж науково-популярних, але друкують їх у середньому по 190 примірників. Серед того, що купили на «єКнигу», художня теж займає три чверті.</p>
</section>

<section class="block">${label("Джерела")}
<ul class="mk-src">${m.SOURCES.map((s) => `<li><a class="text-link" href="${attr(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a><span class="muted"> ${esc(s.what)}</span></li>`).join("")}</ul>
<p class="mk-note">Книжкова палата рахує те, що видавці їй надіслали, тож справжній випуск трохи більший. Помітили помилку чи знаєте ще відкриті дані? <a class="text-link" href="/help#write">Напишіть нам</a>.</p>
</section>
</section>`;
  return layout({ title: "Книжковий ринок України", user, path: "/market", canonical: "/market", og, description: "Скільки книжок видають в Україні, що купують і як часто читають: відкриті дані Книжкової палати, Інституту книги й Мінкульту з графіками.", body });
}

// ---- «Українські книжкові проєкти» (/map, Max 2026-12-16): web/projects.js, in /market's look.
const PJ_MON = ["січ", "лют", "бер", "кві", "тра", "чер", "лип", "сер", "вер", "жов", "лис", "гру"];
const PJ_MONTH = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
// A launch: month and year in 2026 («жовтень 2026»), only the year before (Max 2026-12-17).
const pjWhen = (l) => (!l ? "" : l.startsWith("2026") && l.length >= 7 ? `${PJ_MONTH[+l.slice(5, 7) - 1].toLowerCase()} ${l.slice(0, 4)}` : l.slice(0, 4));
const pjName = (n) => n.split(/[:(]/)[0].trim();
// The search's text (Max 2026-12-17: «Думаю тепер ще пошук треба»): lower case, one apostrophe, no quotes; the page's
// script folds the query the same way (PJ_SEARCH).
const pjFold = (s) => String(s).toLowerCase().replace(/[’ʼ`]/g, "'").replace(/[«»"“”]/g, "").replace(/ё/g, "е");
// The search field ends the line of categories, as on /calendar (Max 2026-12-17: «рядок пошуку перенесемо там де категорії»).
const PJ_FIND = `<form class="pj-search" role="search" onsubmit="return false"><input type="search" id="pj-q" placeholder="Знайти проєкт" autocomplete="off" aria-label="Знайти проєкт"></form>`;
// While the field has words the page shows only the full list, its rows that hold every word, and the form to add one.
const PJ_SEARCH = `<script>(() => {
  const f = document.getElementById("pj-q"), page = f.closest(".pj"), out = document.getElementById("pj-found");
  const fold = (s) => s.toLowerCase().replace(/[’ʼ\`]/g, "'").replace(/[«»"“”]/g, "").replace(/ё/g, "е");
  const run = () => {
    // A word of 4+ letters without its ending vowel, so «франко» finds «Рукописи Франка».
    const words = fold(f.value).split(/\\s+/).filter(Boolean).map((w) => (w.length >= 4 ? w.replace(/[аеиіоуюяьйїє]$/, "") : w));
    page.classList.toggle("q", !!words.length);
    let n = 0;
    for (const li of page.querySelectorAll("[data-q]")) {
      const hit = words.every((w) => li.dataset.q.includes(w));
      li.classList.toggle("qx", !hit);
      if (hit && words.length) n++;
    }
    // The catalog's cards are searched too (the list has no products since Max 2026-12-17), in every year and category.
    if (words.length) document.getElementById("pj-y-all").checked = document.getElementById("pj-c-all").checked = true;
    // The catalog itself stays: it holds the field (Max 2026-12-17: «?q=das» lost it).
    for (const box of page.querySelectorAll(".pj-grp, .pj-rest, #list .pj-cat, #list > section")) box.classList.toggle("qx", !!words.length && !box.querySelector("[data-q]:not(.qx)"));
    // Folded media and blog categories open while they hold a hit, and go back as they were when the field empties.
    for (const d of page.querySelectorAll("details.pj-cat")) {
      if (words.length) {
        if (!("was" in d.dataset)) d.dataset.was = d.open ? "1" : "";
        d.open = !!d.querySelector("[data-q]:not(.qx)");
      } else if ("was" in d.dataset) {
        d.open = !!d.dataset.was;
        delete d.dataset.was;
      }
    }
    out.hidden = !words.length;
    out.innerHTML = n ? "Знайшлося: " + n : 'Нічого не знайшлося. <a class="text-link" href="#add">Додайте проєкт</a>, якщо його тут немає.';
    const u = new URL(location.href);
    words.length ? u.searchParams.set("q", f.value) : u.searchParams.delete("q");
    if (words.length) for (const k of ["cat", "year"]) u.searchParams.delete(k);
    history.replaceState(null, "", u);
  };
  f.addEventListener("input", run);
  // A year or category chip goes into the address, so the filtered page can be shared (\`?cat=…&year=…\`).
  page.addEventListener("change", (e) => {
    const r = e.target;
    if (!r.matches(".pj-yr, .pj-cr")) return;
    const u = new URL(location.href), k = r.name === "pj-c" ? "cat" : "year";
    r.value === "all" ? u.searchParams.delete(k) : u.searchParams.set(k, r.value);
    u.hash = "";
    history.replaceState(null, "", u);
  });
  f.addEventListener("keydown", (e) => { if (e.key === "Escape") { f.value = ""; run(); } });
  // The field is always open again (Max 2026-12-17: «пошук давай повернемо, як був, зразу рядок»).
  const q = new URL(location.href).searchParams.get("q");
  if (q) { f.value = q; run(); }
  // A link to a folded category (#media-podkasty) opens it.
  const reveal = () => {
    const t = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
    const d = t && t.closest("details");
    if (d && !d.open) { d.open = true; t.scrollIntoView(); }
  };
  reveal();
  addEventListener("hashchange", reveal);
})();</script>`;
const pjNum = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(".0", "").replace(".", ",")} тис.` : String(n));
// Bars of a whole with its new part: grey before 2025, green since.
function pjStack(rows) {
  const top = Math.max(...rows.map((r) => r.n));
  return `<ul class="mk-bars pj-stack">${rows
    .map((r) => `<li><span class="mk-name">${esc(r.label || r.name)}</span><span class="mk-track"><span class="mk-fill pj-old" style="width:${(((r.n - r.fresh) / top) * 100).toFixed(1)}%"></span><span class="mk-fill" style="width:${((r.fresh / top) * 100).toFixed(1)}%"></span></span><span class="mk-val">${r.n}${r.fresh ? ` · ${r.fresh} ${r.fresh % 10 === 1 && r.fresh % 100 !== 11 ? "новий" : r.fresh % 10 >= 2 && r.fresh % 10 <= 4 && (r.fresh % 100 < 10 || r.fresh % 100 >= 20) ? "нові" : "нових"}` : ""}</span></li>`)
    .join("")}</ul>`;
}
const PJ_ADD_KINDS = { app: "Застосунок або сервіс", media: "Медіа або спільнота", blog: "Блог" }; // mapadd.js KINDS
// «Додати проєкт» (mapadd.js, Max 2026-12-16): the form at the page's end; Max sees the waiting ones above it.
function pjAddBlock(add) {
  const v = (k) => attr(add.form?.[k] || "");
  const opt = Object.entries(PJ_ADD_KINDS).map(([k, n]) => `<option value="${k}"${add.form?.kind === k ? " selected" : ""}>${esc(n)}</option>`).join("");
  const wait = (add.waiting || [])
    .map(
      (r) => `<li><div class="pj-head"><b><a href="${attr(r.url)}" target="_blank" rel="noopener nofollow">${esc(r.name)}</a></b><span class="pj-tag">${esc(PJ_ADD_KINDS[r.kind] || "")}</span><span class="pj-when">${esc(r.launched)}</span></div><p>${esc(r.what)}</p><p class="pj-m">${esc(r.url)} · ${esc(r.by)}${r.contact ? ` · ${esc(r.contact)}` : ""}</p>
<form method="post" action="/map/add/${r.id}" class="pj-decide"><button class="btn primary" name="state" value="shown">Показати</button><button class="btn" name="state" value="no">Не показувати</button></form></li>`,
    )
    .join("");
  return `<section class="block" id="add">${label("Додати проєкт")}
${wait ? `<div class="pj-wait"><h3>Чекають на перегляд · ${add.waiting.length}</h3><ul class="pj-list">${wait}</ul></div>` : ""}
<p class="mk-note first">Знаєте український проєкт про книжки чи читання, якого тут немає? Додайте його. Він з’явиться в списку, коли ми його переглянемо.</p>
${add.sent ? `<p class="flash pj-flash">Дякуємо! Проєкт з’явиться тут, коли ми його переглянемо.</p>` : ""}${errorLine(add.error || add.err)}
<form method="post" action="/map/add" class="form pj-form prose">
  <input type="hidden" name="t" value="${attr(add.stamp || "")}">
  <div class="two">
    <label>Назва<input type="text" name="name" value="${v("name")}" required maxlength="80"></label>
    <label>Посилання<input type="text" name="url" value="${v("url")}" required maxlength="300" inputmode="url" placeholder="https://"></label>
  </div>
  <label>Що це, одним реченням<input type="text" name="what" value="${v("what")}" required maxlength="300"></label>
  <div class="two">
    <label>Категорія<select name="kind" required><option value="">Оберіть</option>${opt}</select></label>
    <label>Коли запустили<input type="text" name="launched" value="${v("launched")}" maxlength="40" placeholder="Наприклад, березень 2026"></label>
  </div>
  ${add.guest ? `<label>Ваша пошта, якщо хочете<input type="email" name="contact" value="${v("contact")}" maxlength="120" placeholder="На сайті її не видно"></label>` : ""}
  <label class="hp" aria-hidden="true">Сайт<input type="text" name="website" tabindex="-1" autocomplete="off"></label>
  <div class="actions"><button class="btn primary">Надіслати</button></div>
</form>
</section>`;
}
// Projects Max showed (mapadd.js), under the count's list: they are not in its numbers.
function pjAdded(add) {
  const rows = add.shown || [];
  if (!rows.length) return "";
  return `<section class="block" id="added">${label("Додані пізніше", `${rows.length}`)}
<ul class="pj-list">${rows
    .map(
      (r) => `<li><div class="pj-head"><b><a href="${attr(r.url)}" target="_blank" rel="noopener nofollow">${esc(r.name)}</a></b><span class="pj-tag">${esc(PJ_ADD_KINDS[r.kind] || "")}</span><span class="pj-when">${esc(r.launched)}</span></div><p>${esc(r.what)}</p>${add.owner ? `<form method="post" action="/map/add/${r.id}" class="pj-decide"><button class="text-link" name="state" value="no">Прибрати</button></form>` : ""}</li>`,
    )
    .join("")}</ul>
</section>`;
}
// Every block and category has a readable anchor to share (Max 2026-12-17: «треба якорі для розділів, щоб можна було
// пошарити»): the block's id and the category's first words in Latin letters («cat-trekery», «media-podkasty»); the
// heading itself links to it.
const pjAnchor = (id, name) => `${id}-${require("./store").slugify(name.split(/[,:]| й | і /)[0])}`;
// What the search reads in a project (`data-q`, PJ_SEARCH).
const pjQ = (x) => pjFold([x.n, x.w, x.c, x.m, x.u].filter(Boolean).join(" "));
// The categories' short names in the line of links over the catalog.
const PJ_CHIP = { "Трекери й читацькі щоденники": "Трекери", "Бібліотеки, каталоги, спільноти": "Бібліотеки" };
// The catalog's order (Max 2026-12-17: «Магазини поставимо перед Бібліотеками», «Аудіо винести» as its own category; shops split into
// книгарні / ціни / обмін, variant «на три»; «Вебпроза» gone the same day: poetry and readers to Читалки, self-publishing to Бібліотеки);
// a category not named here goes after them, the biggest first.
const PJ_ORDER = ["Трекери й читацькі щоденники", "Читалки", "Книгарні", "Аудіокниги", "Порівняння цін", "Оренда та обмін", "Бібліотеки, каталоги, спільноти", "Для дітей"];
// One catalog of every app and service, new and old together (Max 2026-12-17, variant А of canvas
// 8FsimaiYcWgjYGMjdLUkYk «/map: один каталог»: two catalogs with the same categories were one too many). A category is
// a big heading with its count, newest first inside; products with no picture (and closed ones) are one line under
// their category. Over it the launch years as radio chips (a year with 5+ products has its own, the rest is «Раніше»,
// Max: «додати більше років… а решту вже зібрати в інше») and a line of links to the categories (Max: fewer
// categories, so it fits one line). The year filter is CSS only (:has on the checked radio, rules made here from the
// years), every count carries one number a year (`pj-n`), the one for the checked year shows.
// Both the years and the categories are filters (Max 2026-12-17: «категорії та рік переробимо на фільтр, не навігацію.
// щоб решта ховалась. і залишався урл, який можна пошарити»): two rows of radios, CSS hides the rest, the page's script
// keeps the choice in the address (`?cat=<slug>&year=<2026|earlier>`) and the server ticks it for a shared link. A chip
// that would show nothing under the other choice is hidden, so clicks never reach an empty catalog.
function pjAll(p, sel = {}) {
  const prods = p.LIST.filter((x) => x.k === "Продукт");
  const per = {};
  for (const x of prods) if (x.y) per[x.y] = (per[x.y] || 0) + 1;
  const years = Object.keys(per).filter((y) => per[y] >= 5).sort((a, b) => b - a);
  const key = (x) => (years.includes(String(x.y)) ? String(x.y) : "old");
  const keys = ["all", ...years, "old"];
  const counts = (rows) => keys.map((k) => `<small class="pj-n" data-n="${k}">${k === "all" ? rows.length : rows.filter((x) => key(x) === k).length}</small>`).join("");
  const groups = {};
  for (const x of prods) (groups[x.c] ||= []).push(x);
  const cats = Object.entries(groups)
    .map(([name, rows]) => ({ name, slug: pjAnchor("cat", name).slice(4), rows: rows.sort((a, b) => (b.l || "").localeCompare(a.l || "") || (b.a || 0) - (a.a || 0)) }))
    .sort((a, b) => (PJ_ORDER.indexOf(a.name) + 1 || 99) - (PJ_ORDER.indexOf(b.name) + 1 || 99) || b.rows.length - a.rows.length);
  // The choice from the address: a year chip's value is its year or «earlier»; an empty pair falls back to every year.
  let cat = cats.find((g) => g.slug === sel.cat) ? sel.cat : "all";
  let yr = sel.year === "earlier" ? "old" : keys.includes(String(sel.year)) && sel.year !== "all" && sel.year !== "old" ? String(sel.year) : "all";
  if (cat !== "all" && yr !== "all" && !cats.find((g) => g.slug === cat).rows.some((x) => key(x) === yr)) yr = "all";
  const card = (x) => {
    const go = (inner) => `<a href="${attr(x.u)}" target="_blank" rel="noopener nofollow">${inner}</a>`;
    const img = `<img src="/projects-img/${x.img}.jpg" alt="${attr(x.n)}" width="640" height="400" loading="lazy">`;
    const when = [pjWhen(x.l), x.s].filter(Boolean).join(" · ");
    return `<figure data-y="${key(x)}" data-q="${attr(pjQ(x))}">${go(img)}<figcaption><b>${go(esc(x.n))}</b><span class="pj-cw">${esc(when)}</span><span>${esc(x.w)}</span></figcaption></figure>`;
  };
  const rest = (rows) =>
    rows.length
      ? `<p class="small muted pj-rest">Без знімка: ${rows
          .sort((a, b) => !!p.gone(a) - !!p.gone(b))
          .map((x) => `<span class="pj-ri" data-y="${key(x)}" data-q="${attr(pjQ(x))}"><a href="${attr(x.u)}" target="_blank" rel="noopener nofollow">${esc(x.n)}</a>${p.gone(x) ? ` (${esc(x.s)})` : ""}</span>`)
          .join("")}<span class="pj-end">.</span></p>`
      : "";
  const shown = (x) => x.img && !p.gone(x);
  // A year chip's count follows the chosen category (`pj-yn`, one a category), a category's the chosen year (`pj-n`).
  const ynum = (k) => [{ slug: "all", rows: prods }, ...cats].map((g) => `<small class="pj-yn" data-c="${g.slug}">${k === "all" ? g.rows.length : g.rows.filter((x) => key(x) === k).length}</small>`).join("");
  const chips = keys
    .map((k) => {
      const v = k === "old" ? "earlier" : k;
      const has = cats.filter((g) => k === "all" || g.rows.some((x) => key(x) === k)).map((g) => g.slug).join(" ");
      return `<input type="radio" name="pj-y" id="pj-y-${k}" class="pj-yr" value="${v}"${k === yr ? " checked" : ""}><label for="pj-y-${k}" data-cats="${has}">${k === "all" ? "Усі" : k === "old" ? "Раніше" : k}${ynum(k)}</label>`;
    })
    .join("");
  const cchips = [{ slug: "all", name: "Усі категорії", rows: prods }, ...cats]
    .map((g) => `<input type="radio" name="pj-c" id="pj-c-${g.slug}" class="pj-cr" value="${g.slug}"${g.slug === cat ? " checked" : ""}><label for="pj-c-${g.slug}" data-has="${[...new Set(g.rows.map(key))].join(" ")}">${esc(PJ_CHIP[g.name] || g.name)}${counts(g.rows)}</label>`)
    .join("");
  const css =
    keys
      .slice(1)
      .map((k) => {
        const on = `.pj:has(#pj-y-${k}:checked)`;
        return `${on} #catalog [data-y]:not([data-y="${k}"]),${on} #catalog .pj-grp:not(:has([data-y="${k}"])),${on} #catalog .pj-rest:not(:has([data-y="${k}"])),${on} .pj-cr:not(:checked) + label:not([data-has~="${k}"]),${on} .pj-n[data-n="all"]{display:none}${on} .pj-n[data-n="${k}"]{display:inline}`;
      })
      .join("") +
    cats
      .map((g) => {
        const on = `.pj:has(#pj-c-${g.slug}:checked)`;
        return `${on} #catalog .pj-grp:not([data-c="${g.slug}"]),${on} .pj-yr:not(:checked) + label:not([data-cats~="${g.slug}"]),${on} .pj-yn[data-c="all"]{display:none}${on} .pj-yn[data-c="${g.slug}"]{display:inline}`;
      })
      .join("");
  const body = cats
    .map((g) => {
      const a = pjAnchor("cat", g.name);
      return `<div class="pj-grp" data-c="${g.slug}"><h3 class="pj-gh" id="${a}"><a class="pj-a" href="#${a}">${esc(g.name)}</a>${counts(g.rows)}</h3><div class="pj-shots">${g.rows.filter(shown).map(card).join("")}</div>${rest(g.rows.filter((x) => !shown(x)))}</div>`;
    })
    .join("\n");
  return { n: prods.length, html: `<style>${css}</style><div class="pj-ctl"><div class="pj-years" role="radiogroup" aria-label="Рік запуску">${chips}</div><div class="pj-cats">${cchips}${PJ_FIND}</div><p id="pj-found" class="small muted" hidden></p></div>\n${body}` };
}
function projectsPage({ og = "", user, p, add = {}, sel = {} }) {
  add = { ...add, owner: !!user?.owner, guest: !user };
  const s = p.stats();
  const max = Math.max(...s.months.filter((m) => m.y === 2026).map((m) => m.names.length));
  const year = (y) => `<div class="pj-year${y === 2026 ? " pj-y26" : ""}"><div class="mk-cols pj-cols">${s.months
    .filter((m) => m.y === y)
    .map((m) => {
      const n = m.names.length;
      const tip = n ? `${PJ_MONTH[m.m - 1]} ${y}: ${m.names.map(pjName).join(", ")}` : "";
      return `<div class="mk-col"${tip ? ` title="${attr(tip)}"` : ""}><span class="mk-val">${n || ""}</span><span class="mk-colbar" style="height:${n ? Math.max(2, (n / max) * 100).toFixed(1) : 0}%"></span><span class="mk-year">${PJ_MON[m.m - 1]}</span></div>`;
    })
    .join("")}</div><span class="pj-y">${y}</span></div>`;
  const all = pjAll(p, sel);
  // The whole count, new and old (Max 2026-12-17: «у нас же тепер всі проєкти, а не тільки нові»; no tile for closed ones).
  const kn = (k) => s.kinds.find((x) => x.k === k)?.n || 0;
  const nums = [
    [s.total, "українських проєктів про книжки й читання"],
    [s.fresh, "з'явилися з початку 2025 року"],
    [kn("Продукт"), "застосунків і сервісів"],
    [kn("Медіа й спільноти") + kn("Блогери"), "медіа, спільнот і блогів"],
  ];
  const audience = (rows, unit) => mkBars(rows.map((r) => ({ ...r, name: pjName(r.n) })), { val: (r) => r.a, text: (r) => (unit ? pjNum(r.a) : mkNum(r.a)), uk: (r) => r.new });
  const list = p.KINDS.filter((k) => k !== "Продукт").map((k) => {
    const items = p.LIST.filter((x) => x.k === k);
    const cats = [...new Set(s.cats.filter((c) => c.kind === k).map((c) => c.name))];
    return `<section class="block" id="${k === "Продукт" ? "apps" : k === "Блогери" ? "blogs" : "media"}">${label(p.KIND_NAMES[k], `${items.length}`)}
${cats
  .map((c) => {
    const rows = items.filter((x) => x.c === c).sort((a, b) => !!p.gone(a) - !!p.gone(b) || (b.l || "").localeCompare(a.l || ""));
    const a = pjAnchor(k === "Блогери" ? "blogs" : "media", c);
    // Folded by default (Max 2026-12-17: «довга сторінка за рахунок каталогів медіа блогерів… згорнути по дефолту»):
    // a line a category with its count; a link to its anchor or a search opens it (PJ_SEARCH).
    return `<details class="pj-cat${rows.some((x) => x.new) ? "" : " old"}"><summary><h3 id="${a}">${esc(c)}<small>${rows.length}</small></h3></summary><ul class="pj-list">${rows
      .map((x) => {
        const name = x.u ? `<a href="${attr(x.u)}" target="_blank" rel="noopener nofollow">${esc(x.n)}</a>` : esc(x.n);
        const tags = `${x.new ? '<span class="pj-tag new">нове</span>' : ""}${x.s ? `<span class="pj-tag">${esc(x.s)}</span>` : ""}`;
        return `<li class="${x.new ? "new" : ""}${p.gone(x) ? " gone" : ""}" data-q="${attr(pjQ(x))}"><div class="pj-head"><b>${name}</b>${tags}<span class="pj-when">${esc(pjWhen(x.l))}</span></div><p>${esc(x.w)}</p>${x.m ? `<p class="pj-m">${esc(x.m)}</p>` : ""}</li>`;
      })
      .join("")}</ul></details>`;
  })
  .join("")}</section>`;
  }).join("");
  const body = `<section class="market pj">
<p class="kicker keep">Огляд</p>
<h1 class="keep">Українські книжкові проєкти</h1>
<p class="lead keep">Здається, нові проєкти про книжки запускаються ледь не щодня. Ми спробували їх порахувати: застосунки, сервіси, медіа, клуби й блоги, нові й давні.</p>
<p class="small muted keep">Зібрано ${esc(p.UPDATED)}. Не знайшли свій проєкт? <a class="text-link" href="#add">Додайте його</a>.</p>
<div class="mk-nums pj-nums">${nums.map(([n, what]) => `<div><b>${n}</b><span>${esc(what)}</span></div>`).join("")}</div>

<section class="block" id="catalog">${label("Застосунки й сервіси", `${all.n}`)}
${all.html}
</section>

<section class="block" id="chart">${label("Нові застосунки й сервіси")}
${year(2026)}
<p class="mk-note">У 2026 році вийшло ${s.y26} нових продуктів, ушестеро більше, ніж у 2025-му. З серпня по жовтень по 9–11 на місяць, у листопаді 18 і за першу половину грудня 17. Десять сайтів, для яких відомий лише рік, у графіку не показані.</p>
</section>

<section class="block" id="build">${label("Що будують", "зеленим з 2025 року")}
<div class="mk-two">
<div><h3>Застосунки й сервіси</h3>${pjStack(s.cats.filter((c) => c.kind === "Продукт"))}</div>
<div><h3>Медіа, спільноти й блоги</h3>${pjStack(s.cats.filter((c) => c.kind !== "Продукт"))}</div>
</div>
<p class="mk-note">Найбільший бум це читацькі щоденники й трекери: їх ${s.trackers.n}, і ${s.trackers.fresh} з них вийшли з 2025 року. У половини з тих, що є в App Store, дві оцінки або жодної. Найбільше оцінок серед нових трекерів у ReadRoom: 485 за три з половиною місяці. Друга хвиля дитяча: з 2025 року вийшло десять застосунків з казками на ніч і сім, що вчать читати. І новий жанр, сайти, що порівнюють ціни на книжки: 8 з 10 з'явилися з 2025 року, більшість у 2026-му.</p>
</section>

<section class="block" id="audience">${label("Аудиторія", "зеленим з 2025 року")}
<div class="mk-two">
<div><h3>Оцінок в App Store Україна</h3>${audience(s.apps)}<p class="muted small">Кількість оцінок найближча до кількості користувачів з того, що видно публічно.</p>
<h3 class="mk-h">Встановлень з Google Play</h3>${mkBars(s.gp.map((r) => ({ ...r, name: pjName(r.n) })), { val: (r) => r.a, text: (r) => (r.a >= 1e6 ? `${r.a / 1e6} млн+` : r.a >= 1000 ? `${r.a / 1000} тис.+` : `${r.a}+`), uk: (r) => r.new })}<p class="muted small">По всьому світу, не лише в Україні.</p></div>
<div><h3>Підписників у Telegram</h3>${audience(s.tg, true)}
<h3 class="mk-h">На YouTube і в TikTok</h3>${audience(s.yt, true)}<p class="muted small">«Палає» пише не лише про книжки.</p></div>
</div>
<p class="mk-note">Аудиторія досі в давніх магазинів і читалок. Найбільше встановлень в українських читалок для Android, Librera і AlReader: ними користуються по всьому світу. MEGOGO BOOKS випустив застосунок з підпискою 17 листопада 2026 року і за місяць став другим серед безкоштовних «Книг» в App Store. На YouTube «Бунт у Бібліотеці» за неповні два роки зібрав 133 тисячі підписників.</p>
</section>

<section class="pj-all" id="list">
${list}
</section>
${pjAdded(add)}

<section class="block" id="how">${label("Як рахували")}
<p class="mk-note first">Застосунки: топ-100 безкоштовних «Книг» в App Store Україна, пошук в App Store і Google Play (у Google Play лише розробники з адресою в Україні), каталог українських застосунків «Уява», сайти розробників. Оцінки й дати першого випуску з App Store, встановлення з Google Play. Сервіси, медіа й клуби: новини (Читомо, dev.ua, Forbes, mezha, rubryka), сайти проєктів, сторінки Telegram і YouTube, анонси в соцмережах.</p>
<p class="mk-note">Український проєкт тут означає українську команду чи компанію; чотири застосунки, де ми цього не підтвердили, не враховано. Видавництва й книгарні самі по собі не рахували, лише їхні окремі цифрові продукти. Блоги лише найбільші. Дата Telegram-каналу це дата найстаршого допису, який ще видно. Відвідуваність сайтів ніде не публічна, тож її тут немає.</p>
<p class="mk-note">Підрахунок занижений: маленьких нових проєктів більше, ніж видно пошуком, а закриті знайти важче, ніж живі. Знаєте проєкт, якого тут немає? <a class="text-link" href="#add">Додайте його</a>.</p>
</section>
${pjAddBlock(add)}
</section>${PJ_SEARCH}`.replace(/(<section class="block" id="([\w-]+)"><div class="label"><h2>)([^<]*)<\/h2>/g, '$1<a class="pj-a" href="#$2">$3</a></h2>');
  return layout({ title: "Українські книжкові проєкти", user, path: "/map", canonical: "/map", og, description: `${s.total} українських проєктів про книжки й читання: застосунки, сервіси, медіа, клуби й блоги. ${s.fresh} з'явилися з 2025 року. Графіки, скріншоти й повний список.`, body });
}

// ---- The weekly draw page (draw.js, Max 2026-10-28). The title, lead, steps and rules (draw.md) were
// drafted from the plan at Max's ask (2026-10-28: «в тебе вже є нормально описано»).
const DRAW_PATH = "/dfadsafas"; // temporary, unlisted (Max 2026-10-28)
let drawRulesCache = { mtime: 0, html: "" };
const drawDay = (d) => d.toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv", day: "numeric", month: "long" });
const drawSpan = (w) => {
  const [a, b] = [new Date(`${w.from}T12:00:00Z`), new Date(`${w.to}T12:00:00Z`)];
  const month = (d) => d.toLocaleDateString("uk-UA", { timeZone: "UTC", month: "long", day: "numeric" }).replace(/^\d+\s*/, "");
  return a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()}–${b.getUTCDate()} ${month(b)}` : `${a.getUTCDate()} ${month(a)} – ${b.getUTCDate()} ${month(b)}`;
};
function drawPage({ user, week, status, count, history = [], copy = {} }) {
  const file = path.join(__dirname, "draw.md");
  const mtime = fs.statSync(file).mtimeMs;
  if (mtime !== drawRulesCache.mtime) drawRulesCache = { mtime, html: marked.parse(fs.readFileSync(file, "utf8").replace(/<!--[\s\S]*?-->/g, "")) };
  const leave = `<form method="post" action="${DRAW_PATH}/leave" class="draw-leave"><button class="text-link">Не брати участь</button></form>`;
  const card = {
    guest: `<a class="btn primary" rel="nofollow" href="/login?next=${encodeURIComponent(DRAW_PATH)}">Увійти й узяти участь</a>`,
    out: `<form method="post" action="${DRAW_PATH}/join"><button class="btn primary">Беру участь</button></form><p class="muted small">Ви погоджуєтесь із <a class="text-link" href="#rules">правилами</a>.</p>`,
    joined: `<p class="draw-state">Ви берете участь. Цього тижня оцінок ще немає.</p>${leave}`,
    in: `<p class="draw-state ok">Цього тижня ви в розіграші${status.book ? `: <a href="${attr(status.book.href || "")}">${esc(status.book.title)}</a>` : ""}.</p>${leave}`,
    mail: `<p class="draw-state">${status.why === "no mail" ? "Потрібна пошта, на неї прийде сертифікат." : "З цією поштою вже бере участь інший акаунт або вона тимчасова."} <a class="text-link" href="/settings">Налаштування</a></p>${leave}`,
  }[status.state];
  const when = `${week.upcoming ? "Перший тиждень" : "Цей тиждень"}: ${drawSpan(week)} · розіграш ${drawDay(week.drawAt)} о 8:05${week.upcoming ? "" : ` · ${count} ${plural(count, "учасник", "учасники", "учасників")}`}`;
  const past = history.length
    ? `<section class="draw-past"><h2>Минулі тижні</h2><table class="draw-table"><tr><th>Тиждень</th><th>Учасників</th><th>Переможець</th><th></th></tr>${history
        .map((h) => `<tr><td>${esc(drawSpan(h))}</td><td>${h.count}</td><td>${h.winner ? `<a href="/@${attr(h.winner)}">@${esc(h.winner)}</a>` : "—"}</td><td><a class="text-link" href="${DRAW_PATH}/${attr(h.week)}">Перевірити</a></td></tr>`)
        .join("")}</table></section>`
    : "";
  const step = (n, title, text) => `<li><span class="n">0${n}</span><div><h3>${title}</h3><p>${text}</p></div></li>`;
  const body = `<section class="welcome draw">
  <div class="welcome-intro">
    <p class="kicker">Розіграш</p>
    <h1>Сертифікат Yakaboo на 500 ₴ щотижня</h1>
    <p class="lead">Щотижня розігруємо сертифікат серед читачів, які оцінили хоча б одну прочитану книжку. Ваші оцінки допомагають іншим знайти, що почитати.</p>
    <div class="draw-card"><p class="draw-when">${esc(when)}</p>${card}</div>
  </div>
  <ol class="welcome-steps">
    ${step(1, "Натисніть «Беру участь»", "Один раз, далі ви в розіграші щотижня.")}
    ${step(2, "Оцініть прочитану книжку", "Хоча б одну за тиждень, з пʼятниці до четверга. Шанс один, скільки б оцінок не було.")}
    ${step(3, "Розіграш у пʼятницю о 8:05", "Переможця обирає публічне випадкове число. Перевірити може кожен.")}
    ${step(4, "Сертифікат на пошту", "Код Yakaboo приходить на пошту вашого акаунта.")}
  </ol>
</section>
<section class="auth prose draw-rules" id="rules"><h2>Правила</h2>${drawRulesCache.html}</section>
${past}`;
  return layout({ title: "Розіграш", user, path: DRAW_PATH, canonical: DRAW_PATH, noindex: true, description: "", body });
}

// ---- The giveaway (giveaway.js, Max 2026-12-14/21): a short landing to share, no opt-in («без галочки … скороти
// максимально»). A guest's card is the sign-in form (its next comes back here); a reader sees the status line and both
// counts with where to do each. The rules are giveaway.md, folded.
let giveawayRulesCache = { mtime: 0, html: "" };
function giveawayPage({ user, g, st, open, winners = [], past = [], stamp = "", google = false, og = "" }) {
  const file = path.join(__dirname, "giveaway.md");
  const mtime = fs.statSync(file).mtimeMs;
  if (mtime !== giveawayRulesCache.mtime) giveawayRulesCache = { mtime, html: marked.parse(fs.readFileSync(file, "utf8").replace(/<!--[\s\S]*?-->/g, "")) };
  const back = `/do${g.path}-join`;
  // Each row keeps its link even when done (Max 2026-12-21: «лінки на дії — додати, щоденник»).
  const row = (ok, what, have, need, href, link) => `<li class="${ok ? "ok" : ""}"><span class="gw-what">${what}</span><b>${have == null ? "…" : `${Math.min(have, need)} з ${need}`}</b><a class="text-link" href="${href}">${link}</a></li>`;
  const why = { "no mail": "Потрібна пошта, на неї прийде сертифікат.", "throwaway mail": "З тимчасовою поштою участі не беремо.", "same mailbox": "З цією поштою вже бере участь інший акаунт.", owner: "Організатор участі не бере.", won: "Ви вже виграли минулого разу, тож у цьому розіграші участі не берете." }[st.why];
  // The status line (Max 2026-12-21: «беру участь в розіграші» або ні, якщо не вистачає чогось).
  const left = st.state === "in" ? g.needRated - Math.min(st.rated, g.needRated) : 0;
  const lack = [left && `${left} ${left === 1 ? "оцінки чи відгуку" : "оцінок чи відгуків"}`, g.needDiary && st.diary != null && st.diary < g.needDiary && "запису в щоденнику"].filter(Boolean);
  const status = why
    ? `<p class="draw-state">${why}</p>`
    : st.done
      ? `<p class="gw-done">✓ Ви берете участь у розіграші</p>`
      : `<p class="draw-state">Ви ще не берете участь${lack.length ? `: бракує ${lack.join(" і ")}` : ""}.</p>`;
  const names = (list) => `<ul class="gw-won">${list.map((w) => `<li><a class="text-link" href="${attr(w.href)}">${esc(w.name)}</a></li>`).join("")}</ul>`;
  const card = winners.length
    ? `<p class="gw-done">${winners.length === 1 ? "Переможець" : "Переможці"}</p>${names(winners)}`
    : !open
    ? `<p class="draw-state">Участь закрита.</p>`
    : st.state === "guest"
      ? `<a class="btn primary" href="/login?next=${encodeURIComponent(back)}" data-ev="gw-join">Взяти участь</a>` // the site's own sign-in page (Max 2026-12-21: no mail form here)
      : `${status}<ul class="gw-list">${row(st.rated >= g.needRated, `Оцінки й відгуки з ${g.fromText}`, st.rated, g.needRated, ...(st.unrated ? [attr(user.href || "/me"), "Оцінити"] : ["/add", "Додати книжки"]))}${g.needDiary ? row(st.diary >= g.needDiary, "Записи в щоденнику", st.diary, g.needDiary, "/diary", "Записати читання") : ""}</ul>`;
  const body = `<section class="gw-short">
  <p class="kicker">Читай більше</p>
  <h1>Вигравай сертифікат 1000 грн від Yakaboo</h1>
  ${user // a signed-in reader gets the short line (Max 2026-12-21), a guest Max's full text
    ? `<p class="lead">Оцініть цього тижня 5 прочитаних книжок або напишіть про них відгуки. Розіграш у неділю, 3 січня, о 19:00.</p>`
    : `<div class="gw-text"><p><b>Умови:</b><br>Створіть профіль Chytai, додайте пʼять або більше книжок з оцінками чи відгуками. Все!</p>
  <p>Розіграш в неділю, 3-го січня о 19:00.</p></div>`}
  <div class="draw-card gw-card" id="me">${card}</div>
  <section class="gw-rules" id="rules"><h2>Правила розіграшу</h2><div class="prose">${giveawayRulesCache.html}</div></section>
  ${past.length ? `<section class="gw-rules"><h2>Переможці ${g.past.text}</h2>${names(past)}</section>` : ""}
</section>`;
  // Title is Max's own (2026-12-21), without « · Chytai» after it.
  return layout({ title: "Розіграш — Читай більше з Chytai", brand: false, user, path: g.path, canonical: g.path, og, description: `Розігруємо три сертифікати Yakaboo на 1000 грн для читачів Chytai. Розіграш ${g.drawText}.`, body });
}

// ---- /add «Додати книжки» (design 4b of 2026-10-22, Max: «окрему сторінку для додавання, а не як зараз
// захована в профіль»). Reachable any time: the menu, the shelf, /welcome, the welcome letter. Left: what
// this is and the imports; right: a list to paste, one book per line, any shape. «Знайти книжки» shows
// what each line matched (addReviewPage), with one status for the whole list («Прочитано» by default).
function addAside() {
  const row = (href, name, what) => `<a class="add-imp" href="${href}"><span>${name}</span><span class="muted">${what} →</span></a>`;
  return `<div class="add-imports"><p class="add-k">Або імпортуйте</p>${row("/import/goodreads", "Goodreads", "Імпорт з Goodreads")}${row("/import/apple-books", "Apple Books", "Імпорт з Мака")}${row("/mcp", "Claude чи ChatGPT", "Попросіть у чаті")}</div>`;
}
const addCrumbs = `<p class="add-k"><a href="/me">Моя полиця</a> · <b>Додати книжки</b></p>`;
// The example shows a few shapes a line can take, so nobody thinks there is one right way (Max, 2026-10-22).
const ADD_EXAMPLE = "Тигролови\nПісня відкритого шляху\nExpanse\nГейман Американські боги";
// `skip`: right after sign-up, «Пізніше» (or «До Читалки» for one who came from the reader) goes there.
function addPage({ user, text = "", error = "", skip = "" }) {
  const later = skip ? `<a class="text-link" href="${attr(skip)}">${skip.startsWith("/reader-login") ? "До Читалки" : "Пізніше"}</a>` : "";
  const body = `<section class="add">
  <div class="add-intro">
    <p class="add-k"><a href="/me">Моя полиця</a></p>
    <h1>Додати книжки</h1>
    <p class="lead">Можна й ті, яких ще немає на Chytai.</p>
    <div class="wide-only">${addAside()}</div>
  </div>
  <form method="post" action="/import/list" class="add-paste">
    ${errorLine(error)}
    <div class="add-field"><textarea name="text" required spellcheck="false" placeholder="${attr(ADD_EXAMPLE)}">${esc(text)}</textarea><span class="add-hint">Один рядок — одна книжка</span></div>
    <p class="small muted">Формат вільний: назва й автор, просто назва або посилання на сторінку книжки в магазині чи у видавництва.</p>
    ${later ? `<div class="acts add-acts"><button class="btn primary">Знайти книжки</button>${later}</div>` : `<button class="btn primary">Знайти книжки</button>`}
  </form>
  <div class="narrow-only">${addAside()}</div>
</section>`;
  return layout({ title: "Додати книжки", body, user, path: "/add", noindex: true });
}

// Step two of /add: every line with what it matched. A found book is ticked; «Інша книжка» looks for the right
// one (addFindResults); a line with no match can be looked for or added as the reader's own book, without a cover.
// One status for the whole list, picked right before «Додати» (Max: «один для всіх, не кожній окремо»):
// a pasted list can be books read, a pile of «Хочу прочитати» or the reader's paper shelf.
const ADD_STATUS = [["read", "Прочитано"], ["reading", "Читаю"], ["want", "Хочу прочитати"], ["abandoned", "Покинуто"], ["paper", "На папері"], ["kids", "Дитяча полиця"]];
function addReviewPage({ user, token, rows, text }) {
  // A line that was a page address and was read is found too: the book comes from that page.
  // So is a line Open Library knew (listimport.lookOutside): the book comes with its cover.
  const fromPage = (r) => !r.match && ((r.url && !r.pageError) || r.outside);
  const found = rows.filter((r) => r.match || fromPage(r)).length;
  // Found books first, then the ones already on the shelf, then what we could not find (Max: «щоб довго не гортати»).
  const rank = (r) => (r.match && !r.own ? 0 : fromPage(r) ? 0 : r.own ? 1 : 2);
  const order = rows.map((r, i) => i).sort((a, b) => rank(rows[a]) - rank(rows[b]) || a - b);
  const line = (r, i) => {
    const own = !!r.own;
    const page = fromPage(r);
    const b = r.match || (page ? r : null);
    const from = page && r.outside ? `з ${r.outside}` : page ? `з сайту ${r.link?.label || ""}` : `з рядка «${r.line || r.title}»`;
    return `<li class="add-row${b ? "" : " missing"}${own ? " own" : ""}" data-i="${i}">
  <label class="add-tick"><input type="checkbox" name="keep" value="${i}"${b && !own ? " checked" : ""}${own ? " disabled" : ""}><span></span></label>
  <span class="add-cover">${b ? cover(b, "sm") : `<span class="cover-none"></span>`}</span>
  <span class="add-body">
    <b class="add-title">${esc(b ? b.title : r.pageError ? "Посилання не відкрилося" : r.title)}</b>
    <span class="add-by">${b ? esc(byline(b.author || "")) : esc(r.pageError || "Ще немає на Chytai")}${own ? ` · <span class="badge">вже на полиці</span>` : ""}</span>
    ${b ? `<span class="add-from">${esc(from)}</span>` : `<button type="button" class="text-link small" data-own>${r.pageError ? "Заповнити вручну" : "Додати цю книжку"}</button>`}
  </span>
  <span class="add-act"><button type="button" class="text-link" data-find>${b ? "Інша книжка" : "Шукати"}</button></span>
  <input type="hidden" name="swap_${i}" value=""><input type="hidden" name="ol_${i}" value=""><input type="hidden" name="page_${i}" value="">
  ${b || own ? "" : `<div class="add-manual" hidden><label>Назва<input name="title_${i}" value="${attr(r.pageError ? "" : r.title)}" autocomplete="off" disabled></label><label>Автор<input name="author_${i}" value="${attr(r.pageError ? "" : r.author || "")}" autocomplete="off" disabled></label></div>`}
  <div class="add-find" hidden><input type="search" value="${attr(r.pageError ? r.url : r.title)}" placeholder="назва, автор або посилання на книжку" autocomplete="off"><div class="add-found"></div></div>
</li>`;
  };
  const body = `<form method="post" action="/import/list/apply" class="add add-review">
  <input type="hidden" name="token" value="${attr(token)}"><input type="hidden" name="text" value="${attr(text || "")}">
  <div class="add-intro">
    ${addCrumbs}
    <h1>Знайшли ${found} з ${rows.length}</h1>
    <p class="lead">Перевірте, чи ті книжки. Якщо ні — «Інша книжка».</p>
    <label class="add-status">Статус <select name="status">${ADD_STATUS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
    <button class="btn primary" data-cta>Додати <span data-n></span> на полицю</button>
  </div>
  <ol class="add-rows">${order.map((i) => line(rows[i], i)).join("")}</ol>
</form>
<script>
(() => {
  const form = document.querySelector(".add-review");
  const word = (n) => (n % 10 === 1 && n % 100 !== 11 ? "книжку" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "книжки" : "книжок");
  const count = () => { const n = form.querySelectorAll("input[name=keep]:checked").length; form.querySelectorAll("[data-n]").forEach((s) => (s.textContent = n + " " + word(n))); form.querySelectorAll("[data-cta]").forEach((b) => (b.disabled = !n)); };
  form.addEventListener("change", count);
  let timer;
  const look = (row) => {
    const box = row.querySelector(".add-found");
    const q = row.querySelector(".add-find input").value.trim();
    clearTimeout(timer);
    timer = setTimeout(async () => {
      box.innerHTML = q.length < 2 ? "" : await (await fetch("/api/add/find?q=" + encodeURIComponent(q))).text();
      if (!row.querySelector(".add-manual")) box.querySelector("[data-own]")?.remove();
    }, 200);
  };
  form.addEventListener("input", (e) => { const row = e.target.closest(".add-find") && e.target.closest(".add-row"); if (row) look(row); });
  form.addEventListener("input", (e) => { const m = e.target.closest(".add-manual"); if (m) { const row = m.closest(".add-row"); row.querySelector(".add-title").textContent = m.querySelector("input[name^=title_]").value || "Без назви"; row.querySelector(".add-by").textContent = m.querySelector("input[name^=author_]").value; } });
  form.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.closest(".add-manual")) e.preventDefault(); });
  form.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.closest(".add-find")) e.preventDefault(); });
  form.addEventListener("click", (e) => {
    const row = e.target.closest(".add-row");
    if (!row) return;
    if (e.target.closest("[data-find]")) { const f = row.querySelector(".add-find"); f.hidden = !f.hidden; if (!f.hidden) { f.querySelector("input").focus(); look(row); } }
    // «Заповнити вручну»: a title and an author typed in for a line nobody found; the inputs go with the form only then.
    if (e.target.closest("[data-own]")) {
      const m = row.querySelector(".add-manual");
      if (!m) return;
      m.hidden = false;
      m.querySelectorAll("input").forEach((x) => (x.disabled = false));
      row.querySelector(".add-find").hidden = true;
      row.querySelector("input[name=keep]").checked = true;
      row.classList.add("as-own");
      (m.querySelector("input[name^=title_]").value ? m.querySelector("input[name^=author_]") : m.querySelector("input")).focus();
      count();
    }
    const pick = e.target.closest("[data-pick], [data-ol], [data-page]");
    if (pick) {
      row.querySelector("input[name=swap_" + row.dataset.i + "]").value = pick.dataset.pick || "";
      row.querySelector("input[name=ol_" + row.dataset.i + "]").value = pick.dataset.ol || "";
      row.querySelector("input[name=page_" + row.dataset.i + "]").value = pick.dataset.page || "";
      row.querySelector(".add-manual")?.remove();
      row.querySelector(".add-cover").innerHTML = pick.querySelector(".cover").outerHTML;
      row.querySelector(".add-title").textContent = pick.dataset.title;
      row.querySelector(".add-by").textContent = pick.dataset.author;
      row.classList.remove("missing", "as-own", "own");
      row.querySelector("[data-own]")?.remove();
      row.querySelector("[data-find]").textContent = "Інша книжка";
      row.querySelector(".add-find").hidden = true;
      row.querySelector("input[name=keep]").disabled = false; // off while the line was a book already on the shelf
      row.querySelector("input[name=keep]").checked = true;
      count();
    }
  });
  count();
})();
</script>`;
  return layout({ title: "Додати книжки", body, user, path: "/add", noindex: true });
}
// «Інша книжка»: what the catalog has for the typed words, each a button that takes its place.
function addFindResults(hits, outside = []) {
  if (!hits.length && !outside.length) return `<p class="small muted">Нічого не знайшлося. Вставте сюди посилання на сторінку книжки в інтернет-магазині чи у видавництва, і ми візьмемо звідти назву, автора, обкладинку й опис. Або заповніть вручну.</p>`;
  const ours = hits.map(({ book: b }) => `<button type="button" class="add-pick" data-pick="${attr(b.id)}" data-title="${attr(b.title)}" data-author="${attr(byline(b.author || ""))}">${cover(b, "xs")}<span><b>${esc(b.title)}</b><span class="muted">${esc(byline(b.author || ""))}</span></span></button>`).join("");
  const theirs = outside.map((b) => `<button type="button" class="add-pick" data-ol="${attr(JSON.stringify(b))}" data-title="${attr(b.title)}" data-author="${attr(b.author)}">${cover(b, "xs")}<span><b>${esc(b.title)}</b><span class="muted">${esc(b.author)}${b.published ? ` · ${b.published}` : ""}</span></span></button>`).join("");
  return `${ours}${theirs ? `<p class="add-src">Open Library</p>${theirs}` : ""}`;
}

// An address pasted into «Шукати»: the book read from that page (bookpage.js), or the catalog's own copy of it.
function addPageResult(b, known) {
  if (b.error) return `<p class="small muted">${esc(b.error)}</p><button type="button" class="text-link small" data-own>Заповнити вручну</button>`;
  if (known) return `<button type="button" class="add-pick" data-pick="${attr(known.id)}" data-title="${attr(known.title)}" data-author="${attr(byline(known.author || ""))}">${cover(known, "xs")}<span><b>${esc(known.title)}</b><span class="muted">${esc(byline(known.author || ""))} · вже є на Chytai</span></span></button>`;
  const by = byline(b.author || "");
  return `<p class="add-src">З сайту ${esc(b.site)}</p><button type="button" class="add-pick" data-page="${attr(b.url)}" data-title="${attr(b.title)}" data-author="${attr(by)}">${cover(b, "xs")}<span><b>${esc(b.title)}</b><span class="muted">${esc([by, b.published].filter(Boolean).join(" · "))}</span>${b.blurb ? `<span class="add-blurb">${esc(b.blurb.length > 160 ? b.blurb.slice(0, 160).replace(/\s+\S*$/, "") + "…" : b.blurb)}</span>` : ""}</span></button>`;
}

// ---- import from elsewhere (/import/goodreads, /import/apple-books, /import/list) ----

const IMPORT_NAMES = { goodreads: "Goodreads", "apple-books": "Apple Books", list: "списку" };
const IMPORT_BACK = (source) => (source === "list" ? "/add" : `/import/${source}`);

// Step one: where to get the file and where to drop it.
function importPage({ user, source = "goodreads", error = "" }) {
  const apple = source === "apple-books";
  const steps = apple
    ? `<p class="lead">Працює лише з Mac: на iPhone Apple Books свою бібліотеку не віддає. Переносяться книжки і статуси (прочитано, читаю, не почато); оцінок і рецензій в Apple Books немає.</p>
<ol class="steps">
  <li>У Finder натисніть <b>⇧⌘G</b> («Перейти до теки») і вставте: <code class="path">~/Library/Containers/com.apple.iBooksX/Data/Documents/BKLibrary</code></li>
  <li>Відкриється тека з трьома файлами <code>BKLibrary-….sqlite</code>, <code>…sqlite-wal</code> і <code>…sqlite-shm</code>. Виділіть усі три (⌘A).</li>
  <li>Перетягніть їх у поле нижче (або натисніть його і виберіть ті самі три файли). Ми покажемо, що потрапить на полицю, і спитаємо підтвердження.</li>
</ol>`
    : `<ol class="steps">
  <li>На Goodreads відкрийте <a class="text-link" href="https://www.goodreads.com/review/import" target="_blank" rel="noopener">My Books → Import and export</a> і натисніть <b>Export Library</b>. У застосунку Goodreads на телефоні експорту немає, лише на сайті: з телефона відкрийте посилання в браузері.</li>
  <li>За хвилину-дві там з’явиться посилання на файл <code>goodreads_library_export.csv</code>. Завантажте його.</li>
  <li>Виберіть цей файл тут. Ми покажемо, що саме потрапить на полицю, і спитаємо підтвердження.</li>
</ol>`;
  return authLayout({
    title: `Імпорт з ${IMPORT_NAMES[source]}`,
    lead: apple ? "Перенесіть бібліотеку з Apple Books на Mac: що прочитали, що читаєте, що лежить непочате." : "Перенесіть свою бібліотеку з Goodreads: прочитане, оцінки, дати, рецензії і список «хочу прочитати».",
    user,
    path: "/add",
    form: `${steps}
<form method="post" action="/import/${source}" enctype="multipart/form-data" class="form">
  ${errorLine(error)}
  <label>${apple ? "Файли з теки BKLibrary" : "Файл експорту"}<input type="file" name="file" ${apple ? "multiple" : 'accept=".csv,text/csv"'} required></label>
  <div class="actions"><button class="btn primary">Переглянути</button><a class="text-link small" href="${user ? "/add" : "/"}">Назад</a></div>
</form>
<p class="muted small">${apple ? "Файли читаються один раз і не зберігаються: з них ми беремо лише назви, авторів і прогрес читання." : "Файл читається один раз і не зберігається; приватних нотаток Goodreads ми не читаємо."} <a class="text-link" href="/privacy">Приватність</a>.</p>`,
  });
}

// Step two: every row of the file as it would land on the shelf, in three groups, each row with a tick.
function importPreviewPage({ user, source = "goodreads", token, rows, counts, filename = "", keep = null }) {
  const what = (r) => [r.status ? STATUS[r.status] : "", r.rating != null ? stars(r.rating) : "", r.year || "", r.progress > 0 && r.progress < 98 && r.status === "reading" ? `${r.progress}%` : "", r.copy ? (COPY[r.copy] || "").toLowerCase() : ""].filter(Boolean).join(" · ");
  const line = (r, i) => `<label class="imp-row">
  <input type="checkbox" name="keep" value="${i}"${!keep || keep.includes(i) ? " checked" : ""}>
  <span class="imp-body">
    <span class="imp-title">${r.match ? `<a href="${attr(r.match.href)}">${esc(r.match.title)}</a>${norm(r.match.title) !== norm(r.title) ? ` <span class="muted">· ${esc(r.title)}</span>` : ""}` : esc(r.title)}</span>
    <span class="imp-by">${esc(r.match?.author || r.author)}${r.also ? ` · <span class="badge">${r.also + 1} видання в одне</span>` : ""}</span>
    <span class="imp-meta">${what(r)}${r.note ? ` · <span class="muted">${esc(r.note.length > 90 ? `${r.note.slice(0, 90)}…` : r.note)}</span>` : ""}</span>
  </span>
</label>`;
  // Each group has its own «зняти всі / вибрати всі» (Max, 2026-10-20: «імпортувати лише обране»), the bar has them for the whole list.
  const toggles = `<span class="imp-toggle"><button type="button" class="text-link small" data-all="1">вибрати всі</button> · <button type="button" class="text-link small" data-all="0">зняти всі</button></span>`;
  const group = (title, lead, list) => (list.length ? `<section class="imp-group"><h2>${title} <span>${list.length}</span>${toggles}</h2><p class="muted small">${lead}</p>${list.map(([r, i]) => line(r, i)).join("")}</section>` : "");
  const indexed = rows.map((r, i) => [r, i]);
  const skipped = counts.skipped ? ` · ${counts.skipped} PDF пропущено` : "";
  const body = `
${pageHead({ crumbs: `<a href="/add">Додати книжки</a> / <a href="${IMPORT_BACK(source)}">${source === "list" ? "Список" : `Імпорт з ${IMPORT_NAMES[source]}`}</a>`, title: "Що потрапить на полицю", sub: [books(counts.all), counts.read ? `${counts.read} прочитано` : "", counts.want ? `${counts.want} ${source === "apple-books" ? "не почато" : "хочу прочитати"}` : "", counts.reading ? `${counts.reading} читаю` : "", counts.abandoned ? `${counts.abandoned} покинуто` : "", counts.rated ? `${counts.rated} з оцінками` : "", counts.notes ? `${counts.notes} з рецензіями` : ""].filter(Boolean).join(" · ") + skipped })}
<form method="post" action="/import/${source}/apply" class="import-preview">
  <input type="hidden" name="token" value="${attr(token)}">
  <div class="imp-bar">
    <span class="small muted">${filename ? `${esc(filename)} · ` : ""}${source === "list" ? "переплутали автора з назвою? поправити можна буде на полиці · " : ""}зніміть галочку з того, що переносити не треба, або зніміть усі й виберіть лише обране</span>
    ${toggles}
    <span class="grow"></span>
    <button class="btn primary">${user ? "Імпортувати" : "Увійти й зберегти"} <span id="imp-n">${keep ? keep.length : counts.all}</span></button>
  </div>
  ${group("Є в каталозі", "Ці книжки ми знайшли за ISBN або назвою й автором; вони стануть на полицю як є, з обкладинкою і сторінкою.", indexed.filter(([r]) => r.match && !r.own))}
  ${group("Вже на вашій полиці", "Ці книжки у вас уже є. Те, що на полиці вже записано, лишиться; візьмемо лише те, чого бракує (оцінку, рік, рецензію).", indexed.filter(([r]) => r.own))}
  ${group("Нові книжки", "Таких у каталозі поки немає: додамо як ваші книжки, за назвою й автором, без обкладинки. Коли вони з’являться в якомусь каталозі, самі з’єднаються.", indexed.filter(([r]) => !r.match))}
  <div class="imp-bar bottom"><a class="text-link small" href="${IMPORT_BACK(source)}">${source === "list" ? "Інший список" : "Інший файл"}</a><span class="grow"></span><button class="btn primary">${user ? "Імпортувати" : "Увійти й зберегти"} <span>${keep ? keep.length : counts.all}</span></button></div>
  ${user ? "" : `<p class="small muted">Щоб книжки стали на полицю, увійдіть: потрібна лише пошта. Файл чекатиме три дні.</p>`}
</form>
<script>
(() => {
  const form = document.querySelector(".import-preview");
  const ns = form.querySelectorAll(".btn span");
  const count = () => { const n = form.querySelectorAll("input[name=keep]:checked").length; ns.forEach((s) => (s.textContent = n)); form.querySelectorAll(".btn.primary").forEach((b) => (b.disabled = !n)); };
  form.addEventListener("change", count);
  form.addEventListener("click", (e) => {
    const t = e.target.closest("[data-all]");
    if (!t) return;
    const scope = t.closest(".imp-group") || form;
    scope.querySelectorAll("input[name=keep]").forEach((c) => (c.checked = t.dataset.all === "1"));
    count();
  });
})();
</script>`;
  return layout({ title: source === "list" ? "Додати книжки" : `Імпорт з ${IMPORT_NAMES[source]}`, body, user, path: "/add" });
}

// Step three: done.
function importDonePage({ user, source = "goodreads", result, skipped = 0 }) {
  const bits = [result.added ? `${books(result.added)} додано` : "", result.updated ? `${result.updated} ${plural(result.updated, "доповнена", "доповнені", "доповнено")}` : "", result.created.length ? `${result.created.length} ${plural(result.created.length, "нова", "нові", "нових")} у каталозі` : "", skipped ? `${skipped} пропущено` : ""].filter(Boolean);
  return authLayout({
    title: "Готово",
    lead: bits.length ? `${cap(bits.join(", "))}.` : "Нічого не змінилося.",
    user,
    path: "/add",
    form: `<div class="form"><div class="actions"><a class="btn primary" href="${attr(user.href)}">Моя полиця</a><a class="text-link small" href="${IMPORT_BACK(source)}">${source === "list" ? "Додати ще" : "Імпортувати ще один файл"}</a></div></div>
${result.created.length ? `<p class="muted small" style="margin-top:24px">Нові книжки без обкладинок: якщо котрась із них насправді вже є в каталозі під іншою назвою, напишіть нам, з’єднаємо.</p>` : ""}`,
  });
}

// ---- misc ----

// After «Відписатися» in the weekly letter: done, with a way back.
function followMailPage({ on, action, user }) {
  const title = on ? "Листи знову приходять" : "Листів більше не буде";
  return layout({ title, user, body: `<section class="auth prose"><h1>${title}</h1>
<p>${on ? "Коли хтось почне стежити за вашою полицею, ви знову отримаєте лист." : "Листів про нових читачів більше не буде. Стежити за вами, як і раніше, можна."}</p>
<form method="post" action="${attr(action)}"><input type="hidden" name="page" value="1"><button class="btn">${on ? "Вимкнути" : "Увімкнути знову"}</button></form>
</section>` });
}
function helpfulMailPage({ on, action, user }) {
  const title = on ? "Листи знову приходять" : "Листів більше не буде";
  return layout({ title, user, body: `<section class="auth prose"><h1>${title}</h1>
<p>${on ? "Коли ваш відгук стане найкориснішим на сторінці книжки, ви знову отримаєте лист." : "Листів про найкорисніші відгуки більше не буде. Позначки під відгуками лишаються."}</p>
<form method="post" action="${attr(action)}"><input type="hidden" name="page" value="1"><button class="btn">${on ? "Вимкнути" : "Увімкнути знову"}</button></form>
</section>` });
}
function wantMailPage({ on, action, user }) {
  const title = on ? "Листи знову приходять" : "Листів більше не буде";
  return layout({ title, user, body: `<section class="auth prose"><h1>${title}</h1>
<p>${on ? "Коли книжка з вашого «Хочу прочитати» зʼявиться в продажу, українською чи безкоштовно, ви отримаєте лист." : "Листів про книжки з «Хочу прочитати» більше не буде. Список лишається як був."}</p>
<form method="post" action="${attr(action)}"><input type="hidden" name="page" value="1"><button class="btn">${on ? "Вимкнути" : "Увімкнути знову"}</button></form>
</section>` });
}
function digestPage({ on, action, user }) {
  const title = on ? "Листи знову приходять" : "Листів більше не буде";
  return layout({ title, user, body: `<section class="auth prose"><h1>${title}</h1>
<p>${on ? "Щотижневий лист знову приходитиме в п'ятницю вранці, коли буде що розповісти." : "Щотижневий лист вимкнено. Полиця, підписки й усе інше лишаються як були."}</p>
<form method="post" action="${attr(action)}"><input type="hidden" name="page" value="1"><button class="btn">${on ? "Вимкнути" : "Увімкнути знову"}</button></form>
</section>` });
}

// /admin/letter: Max's own text on top of the next Friday letter (digest.js). He writes it; the page only keeps it.
function letterEditorPage({ user, editorial: e, weekend = {}, weekends = [], error = "", sent, audiences, counts, next, at = "9:30", saved, news = null }) {
  const MONTHS = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
  const day = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const iso = (s) => day(new Date(s));
  const aud = e?.audience || "all";
  const noon = new Date(`${next}T12:00:00Z`); // `next`: the Kyiv day the letter goes out, 2026-12-24
  const on = ["у неділю", "у понеділок", "у вівторок", "у середу", "у четвер", "у п’ятницю", "у суботу"][noon.getUTCDay()];
  const body = `
${pageHead({ kicker: "Дайджест", title: "Твій текст у листі", sub: `Стоїть на початку листа, над тим, що сталося на полицях читача. Піде з листом ${on}, ${day(noon)}, о ${at}, і більше не повториться.` })}
<form method="post" action="/admin/digest" class="form">
  ${errorLine(error)}${saved ? `<p class="saved">Збережено.</p>` : ""}
  <label>Тема листа<input type="text" name="subject" value="${attr(e?.subject || "")}" maxlength="120" placeholder="Як порожньо, тема складається сама з новин полиць"></label>
  <label>Текст<textarea name="text" rows="14" placeholder="Абзаци через порожній рядок. Посилання: [текст](https://…)">${esc(e?.text || "")}</textarea></label>
  <label>Кому<select name="audience">${Object.entries(audiences).map(([k, l]) => `<option value="${k}"${k === aud ? " selected" : ""}>${esc(l)} (${counts[k]})</option>`).join("")}</select><span class="hint">Решта отримають свій звичайний лист без цього тексту, якщо на їхніх полицях є новини.</span></label>
  <h2>Одна книжка на вихідні</h2>
  <label>Книжка<input type="url" name="book" value="${attr(weekend.book || "")}" placeholder="https://chytai.org.ua/book/…"><span class="hint">${weekend.title ? `Зараз: «${esc(nest(weekend.title))}». ` : ""}Адреса сторінки книжки на сайті. Одна для всіх листів. Як порожньо, візьметься нотатка читача про книжку з високою оцінкою.</span></label>
  ${weekend.id && weekends.some((x) => x.book === weekend.id) ? `<p class="error">Ця книжка вже була ${iso(weekends.find((x) => x.book === weekend.id).sent)}.</p>` : ""}
  <label>Кілька слів про неї<textarea name="book_note" rows="3">${esc(weekend.note || "")}</textarea><span class="hint">Під ними в листі стоїть оцінка читачів сайту й кількість відгуків.</span></label>
  ${weekends.length ? `<details><summary class="small">Уже були: ${weekends.length}</summary><p class="muted small">${weekends.map((x) => `${iso(x.sent)} · «${esc(nest(x.title))}»`).join("<br>")}</p></details>` : ""}
  <div class="actions"><button class="btn primary">Зберегти</button><button class="btn" name="preview" value="1">Зберегти й подивитись лист</button><span class="grow"></span>${e ? `<span class="muted small">Змінено ${iso(e.updated)}</span>` : ""}</div>
  <p class="muted small">Щоб нічого не додавати до листа, зітри текст і збережи.</p>
</form>
${sent.length ? `<section class="form"><h2>Уже надіслані</h2>${sent.map((x) => `<details><summary>${iso(x.sent)}${x.subject ? ` · ${esc(x.subject)}` : ""} · ${x.readers} ${x.readers % 10 === 1 && x.readers % 100 !== 11 ? "читачу" : "читачам"}</summary><p class="muted small" style="white-space:pre-wrap">${esc(x.text)}</p></details>`).join("")}</section>` : ""}
${news ? `<form method="post" action="/admin/news-mail" class="form" id="news"><h2>Окремий лист</h2>
  <p class="muted small">Не чекає п’ятниці. Отримають ті, хто не відписався від дайджесту: ${news.n}. Надіслати можна з перегляду.</p>
  <label>Тема листа<input type="text" name="subject" value="${attr(news.draft?.subject || "")}" maxlength="120"></label>
  <label>Текст<textarea name="text" rows="14" placeholder="Абзаци через порожній рядок. Посилання: [текст](https://…), кнопка: окремий абзац «Кнопка: [текст](https://…)»">${esc(news.draft?.text || "")}</textarea></label>
  <div class="actions"><button class="btn primary">Зберегти й подивитись лист</button></div>
  ${news.sent.map((x) => `<details><summary>${iso(x.sent)} · ${esc(x.subject)} · ${x.readers}</summary><p class="muted small" style="white-space:pre-wrap">${esc(x.text)}</p></details>`).join("")}
</form>` : ""}`;
  return layout({ title: "Дайджест · Адмінка", body, user, path: "/admin", noindex: true });
}

function messagePage({ title, text, user }) {
  // «Немає такої книжки» (or author, list…) leads on: a search and the home page (usability review 2026-10-28).
  const gone = /^Немає так/.test(title)
    ? `<form class="search-box big query" action="/search" role="search"><input type="search" name="q" placeholder="назва, автор, жанр або видавництво" aria-label="Пошук" autocomplete="off"><span class="enter">Enter ↵</span></form>
<p class="found">Або <a class="text-link" href="/">що почитати</a>.</p>`
    : "";
  return layout({ title, body: pageHead({ title: esc(title), sub: esc(text) }) + gone, user, noindex: true });
}

// ---- «Списки» (lists.js): readers' own public lists of books ----

const listMeta = (l, { by = true } = {}) => [l.draft ? "чернетка" : "", by ? (l.editorial ? esc(l.by) : `<a href="${attr(l.reader.href)}">${esc(l.reader.name)}</a>`) : "", books(l.count), l.saves ? `${l.saves} ${plural(l.saves, "зберіг", "зберегли", "зберегли")}` : ""].filter(Boolean).join(" · ");
// A fan of the list's first covers.
const stack = (list) => `<span class="stack">${list.map((b) => cover(b, "md")).join("")}</span>`;
// A list as a line (the book page's «У списках»): covers, title, who and how many.
const listLine = (l) => `<div class="litem"><a href="${attr(l.href)}" tabindex="-1">${stack(l.covers)}</a><span><a href="${attr(l.href)}"><b>${esc(l.title)}</b></a><span class="m">${listMeta(l)}</span></span></div>`;
// A list as a card (/lists): covers, title, who, the first words of its note.
const listCard = (l) => `<article class="lcard"><a href="${attr(l.href)}" tabindex="-1">${stack(l.covers)}</a><h3><a href="${attr(l.href)}">${esc(l.title)}</a></h3><p class="m">${listMeta(l)}</p>${l.note ? `<p class="d">${esc(firstWords(l.note, 140))}</p>` : ""}</article>`;
// The start of a list's intro, up to `n` characters and cut at a word.
const firstWords = (t, n) => ((t = t.split(/\n\s*\n/)[0].replace(/\s+/g, " ").trim()).length > n ? `${t.slice(0, n - 3).replace(/[\s,.;:—-]+\S*$/, "")}…` : t);
// The top of a list's page: the author's picture, or its first covers fanned out on green (the same look as
// its picture for social networks, listimage.js). Nothing for a list of fewer than three books with covers.
function listHero(list, items) {
  if (list.image) return `<div class="lhero photo"><img src="${attr(list.image)}" alt="" fetchpriority="high"></div>`;
  return coverFan(require("./lists").fanBooks(items, 5));
}
// Covers fanned out on green (a list's top, a quiz's start); nothing under three.
function coverFan(books) {
  if (books.length < 3) return "";
  const n = books.length;
  const order = [...books.keys()].sort((a, b) => Math.abs(b - (n - 1) / 2) - Math.abs(a - (n - 1) / 2));
  return `<div class="lhero" aria-hidden="true"><div class="fan">${order.map((i) => { const off = i - (n - 1) / 2; return `<span class="fc" style="--off:${off};--abs:${Math.abs(off)};order:${i}">${cover(books[i], "lg")}</span>`; }).join("")}</div></div>`;
}
// An intro of a few paragraphs: Markdown inside each, a single line break kept.
const paragraphs = (md) => md.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${ugc.parseInline(p).replace(/<a href="http/g, '<a target="_blank" rel="noopener" href="http').replace(/\n/g, "<br>")}</p>`).join("");
// «змінити» under one's own words: this form in place of the text until «Зберегти» or «Скасувати» (app.js).
const cmtEdit = (action, text) => `<form method="post" action="${attr(action)}" class="cmt-form cmt-edit" hidden><textarea name="text" rows="3" maxlength="2000" required aria-label="Текст">${esc(text)}</textarea><div><button class="btn primary small">Зберегти</button> <button type="button" class="text-link small" data-edit-cancel>Скасувати</button></div></form>`;
// «Клуб Chytai» under a list: what readers said, oldest first; plain text, links not made clickable.
function listClub({ list, comments, user, own, owner, error, links = {} }) {
  const can = () => owner; // «видалити»: only the owner for now (Max, 2026-11-03)
  const item = (c) => `<div class="cmt" id="c-${attr(c.id)}"><p class="who"><a href="${attr(c.reader.href)}"><b>${esc(c.reader.name)}</b></a> · ${when({ updated: c.created })}${c.edited ? ` · змінено` : ""}${user && c.reader.id === user.id ? ` · <button type="button" class="text-link small muted" data-edit>змінити</button>` : ""}${can(c) ? ` · <button class="text-link small muted" form="del-${attr(c.id)}">видалити</button>` : ""}</p><div class="txt">${clubText(c.text, links)}</div>${user && c.reader.id === user.id ? cmtEdit(`/api/lists/comments/${c.id}/edit`, c.text) : ""}${can(c) ? `<form method="post" action="/api/lists/comments/${attr(c.id)}/delete" id="del-${attr(c.id)}" onsubmit="return confirm('Видалити коментар?')"></form>` : ""}</div>`;
  const form = user
    ? `<form method="post" action="/api/lists/${attr(encodeURIComponent(list.id))}/comments" class="cmt-form"><textarea name="text" rows="3" maxlength="2000" required placeholder="${comments.length ? "Що думаєте про цей список або яку книжку додали б?" : "Що думаєте про цей список або яку книжку додали б?"}" aria-label="Коментар"></textarea>${error ? `<p class="error small">${esc(error)}</p>` : ""}<div><button class="btn primary">Додати коментар</button></div></form>`
    : `<p class="small"><a class="text-link" rel="nofollow" href="/login?next=${attr(encodeURIComponent(`${list.href}#club`))}">Увійдіть</a>, щоб додати коментар.</p>`;
  return `<section class="club" id="club"><h2><a href="/club">Клуб Chytai</a></h2>${comments.map(item).join("")}${form}</section>`;
}
// Lists in a sidebar: title and one line under it.
const sideLists = (lists, line) => `<div class="side-lists">${lists.map((l) => `<a href="${attr(l.href)}"><b>${esc(l.title)}</b><span>${line(l)}</span></a>`).join("")}</div>`;
const newListForm = (book = null) => `<form method="post" action="/api/lists" class="new-list">${book ? `<input type="hidden" name="book" value="${attr(book.id)}">` : ""}<input name="title" maxlength="100" placeholder="${book ? "+ Новий список: назва" : "Назва, напр. «Найкраще про війну»"}" required aria-label="Назва нового списку"><button class="btn small primary">Створити</button></form>`;

// «Додати до списку…» from a book's «⋯» menu: the reader's lists with ticks, and a new one.
function listsDialog(book, mine) {
  return `<dialog id="lists-dlg" class="sheet">
  <div class="dlg-head"><h2>Додати до списку</h2><button type="button" class="dlg-x" data-close aria-label="Закрити">×</button></div>
  <p class="muted small">${esc(book.title)}${book.author ? ` · ${esc(byline(book.author))}` : ""}</p>
  ${mine.length ? `<form method="post" action="/api/book/${attr(encodeURIComponent(book.id))}/lists" class="pick-lists">
    ${mine.map((l) => `<input type="hidden" name="shown" value="${attr(l.id)}"><label><input type="checkbox" name="list" value="${attr(l.id)}"${l.has ? " checked" : ""}> <span>${esc(l.title)}</span><small>${books(l.count)}</small></label>`).join("")}
    <p class="dlg-acts"><button class="btn">Готово</button></p>
  </form>` : `<p class="small muted" style="margin-top:14px">У вас ще немає списків. Назвіть перший, і ця книжка стане в ньому першою.</p>`}
  ${newListForm(book)}
</dialog>`;
}

// /@<username>/list/<slug>. The author sees the tools: the books' order, a line on each, the title and note,
// adding books by search (`find`: the query and what it found).
function listPage({ list, items, progress = false, user, own = false, owner = false, saved = false, more = [], similar = [], find = null, og = "", comments = [], commentError = "", commentLinks = {}, quiz = null }) {
  const id = attr(encodeURIComponent(list.id));
  const save = own
    ? ""
    : user
      ? `<form method="post" action="/api/lists/${id}/save" class="inline"><button class="btn${saved ? " on" : " primary"}">${saved ? "✓ Збережено" : "Зберегти список"}</button></form>`
      : `<a class="btn primary" rel="nofollow" href="/login?next=${attr(encodeURIComponent(list.href))}">Зберегти список</a>`;
  // A draft is the author's alone: no sharing yet, «Опублікувати» instead.
  const share = list.draft ? `<form method="post" action="/api/lists/${id}/publish" class="inline"><button class="btn primary">Опублікувати</button></form>` : `<button type="button" class="btn" data-share="${attr(ORIGIN + list.href)}" data-title="${attr(list.title)}">Поділитися</button>`;
  // The author's tools under the books and the search to add one stay hidden until «Редагувати» (Max, 2026-10-28:
  // «ці actions сховаємо в edit menu»); the mode survives the reload after each move or save, per tab.
  const tools = own ? `<button type="button" class="btn" id="list-edit-toggle" aria-pressed="false">Редагувати</button><button type="button" class="btn list-edit-only" data-open="list-edit">Назва й опис</button>` : owner && !list.editorial && !list.draft ? `<form method="post" action="/api/lists/${id}/home" class="inline"><input type="hidden" name="on" value="${list.home ? "" : "1"}"><button class="btn">${list.home ? "Прибрати з головної" : "На головну"}</button></form>` : "";
  const updated = when({ updated: list.updated });
  const rows = items
    .map((x, i) => {
      const b = x.book;
      const ownTools = own
        ? `<div class="list-tools">
      <form method="post" action="/api/lists/${id}/move" class="inline"><input type="hidden" name="book" value="${attr(x.id)}"><input type="hidden" name="dir" value="-1"><button class="text-link small" title="Вище"${i ? "" : " disabled"}>↑</button></form>
      <form method="post" action="/api/lists/${id}/move" class="inline"><input type="hidden" name="book" value="${attr(x.id)}"><input type="hidden" name="dir" value="1"><button class="text-link small" title="Нижче"${i < items.length - 1 ? "" : " disabled"}>↓</button></form>
      <details class="why-edit"><summary class="text-link small">${x.why ? "змінити рядок" : "+ чому вона тут"}</summary><form method="post" action="/api/lists/${id}/why"><input type="hidden" name="book" value="${attr(x.id)}"><textarea name="why" rows="2" maxlength="300" placeholder="Один-два рядки: чому ця книжка в списку">${esc(x.why)}</textarea><button class="btn small">Зберегти</button></form></details>
      <details class="why-edit"><summary class="text-link small">${x.section ? "змінити розділ" : "+ розділ звідси"}</summary><form method="post" action="/api/lists/${id}/section"><input type="hidden" name="book" value="${attr(x.id)}"><input name="section" maxlength="100" value="${attr(x.section)}" placeholder="Назва розділу (порожня прибирає його)"><textarea name="note" rows="2" maxlength="300" placeholder="Кілька слів про розділ (необов'язково)">${esc(x.sectionNote)}</textarea><button class="btn small">Зберегти</button></form></details>
      <form method="post" action="/api/lists/${id}/remove" class="inline"><input type="hidden" name="book" value="${attr(x.id)}"><button class="text-link small muted">прибрати</button></form>
    </div>`
        : "";
      const head = x.section ? `<header class="lsec"><h2>${esc(x.section)}</h2>${x.sectionNote ? `<p>${inline(x.sectionNote)}</p>` : ""}</header>` : "";
      return `${head}<article class="lrow${x.mine === "read" ? " done" : ""}" id="${attr(x.id)}"><span class="n">${i + 1}</span><a class="cover-link" href="${attr(b.href)}">${cover(b, "md")}</a><div class="row-body">
    <h3><a href="${attr(b.href)}">${esc(b.title)}</a></h3>
    ${b.author ? `<p class="by">${authorLinks(b.author)}</p>` : ""}
    ${x.mine || (!list.fav && readersMeta(x.id)) || x.free ? `<p class="meta">${[x.mine ? `<span class="mine">✓ ${MY_STATUS[x.mine] || "На полиці"}</span>` : "", list.fav ? "" : readersMeta(x.id), x.free ? `<a class="text-link" href="/go/read/${attr((b.href || "").split("/").pop())}">є в Читалці</a>` : ""].filter(Boolean).join(" · ")}</p>` : ""}
    ${x.why ? `<p class="why">${inline(x.why)}</p>` : x.shelfNote ? `<p class="small muted shelf-note">З полиці: «${esc(nest(firstWords(stripMd(x.shelfNote), 220)))}»</p>` : ""}
    ${ownTools}
  </div></article>`;
    })
    .join("\n");
  const adder = own
    ? `<section class="list-add" id="add">
    <form method="get" action="${attr(list.href)}#add" class="list-find"><input type="search" name="add" value="${attr(find?.q || "")}" placeholder="Додати книжку: назва або автор" autocomplete="off" aria-label="Знайти книжку для списку"><button class="btn small">Знайти</button></form>
    ${find ? (find.hits.length ? `<div class="list-hits">${find.hits.map((h) => `<div class="hit">${cover(h.book, "xs")}<span><b>${esc(h.book.title)}</b>${h.book.author ? `<span class="by">${esc(byline(h.book.author))}</span>` : ""}</span>${h.in ? `<span class="muted small">уже в списку</span>` : `<form method="post" action="/api/lists/${id}/add"><input type="hidden" name="book" value="${attr(h.book.id)}"><button class="btn small">+ Додати</button></form>`}</div>`).join("")}</div>` : `<p class="small muted">Нічого не знайшлося. Книжки, якої немає в каталозі, можна <a href="/add">додати на свою полицю</a>, тоді вона знайдеться й тут.</p>`) : ""}
  </section>`
    : "";
  const edit = own
    ? `<dialog id="list-edit">
  <div class="dlg-head"><h2>Список</h2><button type="button" class="dlg-x" data-close aria-label="Закрити">×</button></div>
  <form method="post" action="/api/lists/${id}" class="form">
    <label>Назва<input name="title" value="${attr(list.title)}" maxlength="100" required></label>
    <label>Про список<textarea name="note" rows="8" maxlength="4000" placeholder="Для кого він і чому саме ці книжки. Можна кілька абзаців: між ними порожній рядок.">${esc(list.note)}</textarea></label>
    <label>Джерело<input name="source" type="url" maxlength="500" placeholder="https://… (необов'язково)" value="${attr(list.source || "")}"></label>
    <input type="hidden" name="dr_shown" value="1"><label class="check"><span><input type="checkbox" name="draft" value="1"${list.draft ? " checked" : ""}> Чернетка: бачите тільки ви</span></label>
    ${list.fav ? `<label>Додавати самі<select name="fav">${[["5", "книжки з оцінкою 5"], ["4.5", "книжки з оцінкою 4,5 і вище"], ["off", "не додавати"]].map(([v, t]) => `<option value="${v}"${(list.fav === 2 ? "off" : String(list.fav_min)) === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>` : ""}
    ${owner ? `<input type="hidden" name="ed_shown" value="1"><label class="check"><span><input type="checkbox" name="editorial" value="1"${list.editorial ? " checked" : ""}> Добірка Chytai: від «Редакції Chytai», на головній</span></label>` : ""}
    <div class="actions"><button class="btn primary">Зберегти</button></div>
  </form>
  <div class="form list-image">
    <p class="small"><b>Картинка зверху</b> · ${list.image ? "своя" : "з обкладинок списку"}</p>
    <p class="actions"><button type="button" class="btn small" id="list-image-btn">${list.image ? "Замінити" : "Завантажити свою"}</button>${list.image ? `<button class="btn small ghost" form="list-image-off">Повернути обкладинки</button>` : ""}<input type="file" id="list-image-file" accept="image/*" hidden><span class="small muted" id="list-image-msg"></span></p>
  </div>
  <form method="post" action="/api/lists/${id}/image/remove" id="list-image-off"></form>
  <form method="post" action="/api/lists/${id}/delete" class="form" onsubmit="return confirm('Видалити список «${attr(list.title.replace(/'/g, "’"))}»? Книжки на полиці лишаться.')"><div class="actions"><button class="btn danger small">Видалити список</button></div></form>
</dialog>
<script>(() => {
  const file = document.getElementById("list-image-file"), msg = document.getElementById("list-image-msg");
  document.getElementById("list-image-btn").onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    if (!f) return;
    msg.textContent = "Завантажую…";
    const r = await fetch(${JSON.stringify(`/api/lists/${encodeURIComponent(list.id)}/image`)}, { method: "POST", headers: { "Content-Type": f.type }, body: f }).then((x) => x.json()).catch(() => ({ error: "Не вдалося." }));
    if (r.url) location.reload();
    else msg.textContent = r.error;
  };
  const col = document.querySelector(".lcol"), btn = document.getElementById("list-edit-toggle"), key = ${JSON.stringify(`list-edit:${list.id}`)};
  const set = (on) => {
    col.classList.toggle("editing", on);
    btn.textContent = on ? "Готово" : "Редагувати";
    btn.classList.toggle("primary", on);
    btn.setAttribute("aria-pressed", on);
    try { on ? sessionStorage.setItem(key, "1") : sessionStorage.removeItem(key); } catch {}
  };
  let on = ${!items.length || !!find};
  try { on ||= sessionStorage.getItem(key) === "1"; } catch {}
  set(on);
  btn.onclick = () => set(!col.classList.contains("editing"));
})();</script>`
    : "";
  const body = `
${listHero(list, items)}
<div class="split">
<div${own ? ` class="lcol"` : ""}>
<section class="list-head">
  <p class="kicker">${list.draft ? "Чернетка · " : ""}${list.editorial ? "Добірка Chytai" : "Список"} · ${books(items.length)}</p>
  <h1>${esc(list.title)}</h1>
  ${list.note ? `<div class="intro">${paragraphs(list.note)}</div>` : own ? `<p class="lead muted"><button type="button" class="text-link" data-open="list-edit">Додайте кілька слів про список</button></p>` : ""}
  ${list.source ? `<p class="small muted">Джерело: <a class="text-link" href="${attr(list.source)}" target="_blank" rel="noopener nofollow">${esc(host(list.source))}</a></p>` : ""}
  <p class="by-line">${list.editorial ? `<b>${esc(list.by)}</b>` : `<a href="${attr(list.reader.href)}"><b>${esc(list.reader.name)}</b></a>`}${list.fav === 1 ? ` · ${own ? "книжки на" : "усі книжки тут на"} ${list.fav_min >= 5 ? "5 ★" : "4,5 ★ і вище"}${own ? " додаються самі" : ""}` : updated ? ` · оновлено ${updated}` : ""}${list.saves ? ` · ${list.saves} ${plural(list.saves, "зберіг", "зберегли", "зберегли")}` : ""}</p>
  ${progress && items.length ? listProgress(items) : ""}
  <div class="acts">${save}${share}${quizEntry(quiz, { line: false })}${tools}</div>
</section>
${adder}
${items.length ? `<section class="lrows">${rows}</section>` : `<p class="muted">${own ? "Список порожній. Знайдіть книжку вище або на її сторінці натисни «⋯» → «Додати до списку…»." : "У списку поки немає книжок."}</p>`}
${(items.length && !list.draft) || comments.length ? listClub({ list, comments, user, own, owner, error: commentError, links: commentLinks }) : ""}
</div>
<aside>
  ${more.length ? `${label(own ? "Мої інші списки" : list.editorial ? "Ще добірки Chytai" : `Ще списки: ${esc(list.reader.name)}`)}${sideLists(more, (l) => listMeta(l, { by: false }))}` : ""}
  ${similar.length ? `${label("Схожі списки")}${sideLists(similar, (l) => `${esc(l.reader.name)} · ${books(l.count)}`)}` : ""}
  <p class="small${more.length || similar.length ? " side-more" : ""}"><a class="text-link" href="/lists">Усі списки читачів →</a></p>
</aside>
</div>
${edit}`;
  const description = [list.note ? firstWords(list.note, 220) : "", `${books(items.length)}: ${items.slice(0, 5).map((x) => x.book.title).join(", ")}`].filter(Boolean).join(" ");
  // An editorial list tells search engines it is a list of books, in order (Max, 2026-10-28: «в сайтмап і розмітку так»).
  const jsonld = list.editorial ? { "@context": "https://schema.org", "@type": "ItemList", name: list.title, url: ORIGIN + list.href, ...(list.note ? { description: firstWords(list.note, 300) } : {}), author: { "@type": "Organization", name: list.by, url: ORIGIN }, numberOfItems: items.length, itemListOrder: "https://schema.org/ItemListOrderAscending", itemListElement: items.map((x, i) => ({ "@type": "ListItem", position: i + 1, item: { "@type": "Book", name: x.book.title, url: ORIGIN + x.book.href, ...(x.book.author ? { author: { "@type": "Person", name: x.book.author } } : {}), ...(x.book.cover ? { image: abs(x.book.cover) } : {}) } })) } : null;
  return layout({ title: list.title, body, user, path: "/lists", canonical: list.href, noindex: !!list.reader.noindex && !list.editorial, description, image: abs(og || items.find((x) => x.book.cover)?.book.cover || ""), imageSize: og && !list.image ? [1200, 630] : null, wide: !!og, type: "article", jsonld });
}

// The reader's way through a list: how many read, a thin bar, and how many are being read now.
function listProgress(items) {
  const read = items.filter((x) => x.mine === "read").length;
  const now = items.filter((x) => x.mine === "reading").length;
  const pct = Math.round((read / items.length) * 100);
  return `<div class="list-progress"><p>${read ? `Ви прочитали <b>${read} з ${items.length}</b>` : `Ви ще не читали жодної з ${items.length}`}${now ? ` · ${now} читаєте зараз` : ""}</p><span class="track"><span style="width:${pct}%"></span></span></div>`;
}

// /lists «Списки читачів»: popular, new, and the ones the reader saved.
function listsPage({ user, tab = "popular", lists, savedCount = 0 }) {
  const tabs = [["popular", "Популярні"], ["new", "Нові"], ...(user ? [["saved", `Збережені мною${savedCount ? ` · ${savedCount}` : ""}`], ["mine", "Мої"]] : [])];
  const body = `
${pageHead({ title: "Списки читачів", lead: "Добірки книжок, які склали читачі Chytai. Збережіть список, і нові книжки з нього прийдуть у п'ятничному листі.", action: user ? `<button type="button" class="btn primary" data-open="new-list">+ Новий список</button>` : "" })}
<div class="tabs list-tabs">${tabs.map(([k, l]) => `<a class="tab${k === tab ? " on" : ""}" href="/lists${k === "popular" ? "" : `?tab=${k}`}">${l}</a>`).join("")}</div>
${lists.length ? `<div class="lgrid">${lists.map(listCard).join("")}</div>` : `<p class="muted">${tab === "saved" ? "Ви ще не зберегли жодного списку. На сторінці списку є кнопка «Зберегти список»." : tab === "mine" ? "У вас ще немає списків." : "Списків ще немає. Складіть перший!"}</p>`}
${user ? `<dialog id="new-list"><div class="dlg-head"><h2>Новий список</h2><button type="button" class="dlg-x" data-close aria-label="Закрити">×</button></div>${newListForm()}</dialog>` : ""}`;
  return layout({ title: "Списки читачів", body, user, path: "/lists", canonical: "/lists", description: "Добірки книжок від читачів Chytai: що почитати про війну, підліткам, коли важко зосередитись." });
}

// ---- «Клуб Chytai» (club.js): /club, a topic, a new topic ----

// A Club text: paragraphs, line breaks, links made clickable (nofollow), and «@username» linked to the reader
// when there is one (`links`: username -> page).
const CLUB_TOKEN = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)»])|(^|[^\w@.])@([a-z0-9][a-z0-9_.-]{1,30}[a-z0-9])|(^|[^\w&#/])#([a-z0-9][a-z0-9-]{1,80})/gi;
function clubText(text, links = {}, { tags = true } = {}) {
  let out = "";
  let at = 0;
  const t = String(text || "");
  const books = [];
  const book = (b) => (books.includes(b) || books.push(b), `<a class="at" href="${attr(b.href)}">«${esc(nest(b.title))}»</a>`);
  // A topic's own text takes no @ or # (Max, 2026-11-01: only in comments), links only.
  for (const m of t.matchAll(CLUB_TOKEN)) {
    if (!tags && !m[1]) continue;
    out += esc(t.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1]) {
      // A link to a book here reads as the book.
      const slug = (m[1].match(/^https?:\/\/(?:www\.)?chytai\.org\.ua\/book\/([a-z0-9-]+)\/?$/i) || [])[1];
      const b = slug && links[`#${slug.toLowerCase()}`];
      out += b ? book(b) : `<a class="text-link" href="${attr(m[1])}" target="_blank" rel="noopener nofollow ugc">${esc(m[1].replace(/^https?:\/\/(www\.)?/, "").slice(0, 60))}${m[1].length > 70 ? "…" : ""}</a>`;
    } else if (m[3]) {
      const href = links[m[3].toLowerCase()];
      out += esc(m[2]) + (href ? `<a class="at" href="${attr(href)}">@${esc(m[3])}</a>` : `@${esc(m[3])}`);
    } else {
      const b = links[`#${m[5].toLowerCase()}`];
      out += esc(m[4]) + (b ? book(b) : `#${esc(m[5])}`);
    }
  }
  out += esc(t.slice(at));
  // A named book is a link only, no card under the text (Max, 2026-11-01).
  return out.split(/\n\s*\n/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");
}
const answers = (n) => count(n, "відповідь", "відповіді", "відповідей");
// A talk in a list: its title (with «спойлери» and the book), who started it, how many answers, when the last.
// `tight` (the homepage, Max 2026-11-15, variant A of the canvas): one line, the title and on the right how many answers.
function clubRow(t, { book = true, tight = false } = {}) {
  if (tight) {
    const n = t.replies ? answers(t.replies) : when({ updated: t.active });
    const m = t.unread ? `<span class="news">${t.unread} ${plural(t.unread, "нова", "нові", "нових")}</span> · ${n}` : t.isNew ? `<span class="news">нова тема</span>` : n;
    return `<a class="ctopic tight${t.unread || t.isNew ? " unread" : ""}" href="${attr(t.href)}${t.unread ? "#unread" : ""}"><span class="t"><b>${esc(t.title)}</b>${t.spoiler ? ` <span class="tag spoil-tag">спойлери</span>` : ""}</span><span class="m">${m}</span></a>`;
  }
  const meta = [t.kind === "list" ? "Список" : "", t.official ? "Chytai" : t.reader ? esc(t.reader.name) : esc(t.by || ""), t.replies ? (t.kind === "list" ? count(t.replies, "коментар", "коментарі", "коментарів") : answers(t.replies)) : "", when({ updated: t.active })].filter(Boolean).join(" · ");
  const news = t.unread ? `<span class="news">${t.unread} ${plural(t.unread, "нова", "нові", "нових")}</span> · ` : t.isNew ? `<span class="news">нова тема</span> · ` : "";
  return `<a class="ctopic${t.official ? " pinned" : ""}${news ? " unread" : ""}" href="${attr(t.href)}${t.unread ? "#unread" : ""}"><span class="t"><b>${esc(t.title)}</b>${t.spoiler ? ` <span class="tag spoil-tag">спойлери</span>` : ""}</span>${book && t.book ? `<span class="bk">${cover(t.book, "xs")}<span>${esc(t.book.title)}</span></span>` : ""}<span class="m">${news}${meta}</span></a>`;
}

// Reactions under an answer: the ones given (with a count; the reader's own marked), and «🙂+» opening the five.
// Plain forms work without the script; app.js sends them in the background.
// Reactions are hidden from readers for now, only the owner sees them (Max, 2026-11-01: «я ще подумаю над дизайном»).
const { REACTS, REACT_KINDS } = require("./club");
// Not shown anywhere for now (Max, 2026-11-03: «повернемось до цієї ідеї пізніше»); the data stays.
function reactBar(postId, list, user) {
  const form = (emoji, inner, cls, title = "") => `<form method="post" action="/api/club/posts/${attr(postId)}/react" class="react-form"><input type="hidden" name="emoji" value="${attr(emoji)}"><button class="${cls}"${title ? ` title="${attr(title)}"` : ""}${user ? "" : " disabled"}>${inner}</button></form>`;
  const given = list.map((x) => form(x.emoji, `${x.emoji} <span>${x.n}</span>`, `react${x.mine ? " mine" : ""}`, x.who.join(", ")));
  const own = `<form method="post" action="/api/club/posts/${attr(postId)}/react" class="react-form react-own"><input name="emoji" maxlength="16" autocomplete="off" placeholder="свій" aria-label="Свій емодзі"><button class="react-one" title="Додати">↵</button></form>`;
  const add = user ? `<details class="react-add"${list.length >= REACT_KINDS ? " hidden" : ""}><summary title="Реакція">🙂+</summary><div class="react-pick">${REACTS.map((e) => form(e, e, "react-one")).join("")}${own}</div></details>` : "";
  return given.length || add ? `<div class="reacts" data-post="${attr(postId)}">${given.join("")}${add}</div>` : "";
}

function clubPage({ user, pinned = [], rest = [] }) {
  const add = user ? `<a class="btn primary" href="/club/new">+ Нова тема</a>` : `<a class="btn primary" rel="nofollow" href="/login?next=${encodeURIComponent("/club/new")}">+ Нова тема</a>`;
  const body = `
${pageHead({ title: "Клуб Chytai", lead: "Розмови про книжки.", action: add })}
<div class="club-index">
${pinned.length ? `${label("Від Chytai")}<div class="club-topics">${pinned.map((t) => clubRow(t)).join("")}</div>` : ""}
${label("Теми")}
${rest.length ? `<div class="club-topics">${rest.map((t) => clubRow(t)).join("")}</div>` : `<p class="muted">Тем ще немає. Почніть першу!</p>`}
</div>`;
  return layout({ title: "Клуб Chytai", body, user, path: "/club", canonical: "/club", description: "Клуб Chytai: читачі говорять про книжки, які читають." });
}

// The book a topic is about: a picker (search as you type, /api/club/books) with the chosen one shown.
const bookPick = (book) => `<div class="book-pick" data-book-pick>
  <input type="hidden" name="book" value="${attr(book?.id || "")}">
  <div class="picked"${book ? "" : " hidden"}>${book ? `${cover(book, "xs")}<span><b>${esc(book.title)}</b>${book.author ? `<span class="by">${esc(byline(book.author))}</span>` : ""}</span>` : ""}<button type="button" class="text-link small muted" data-unpick>прибрати</button></div>
  <input type="search" class="pick-q" placeholder="Назва або автор"${book ? " hidden" : ""} autocomplete="off" aria-label="Книжка">
  <div class="pick-hits"></div>
</div>`;
const topicFields = ({ t = null, book = null, owner = false }) => `
    <label>Назва<input name="title" maxlength="120" required value="${attr(t?.title || "")}" placeholder="${book ? `Напр. «${esc(nest(book.title))}»: як вам фінал?` : "Напр. Хто йде на Книжковий Арсенал?"}"></label>
    <label>Текст<textarea name="text" rows="7" maxlength="4000" placeholder="Про що хочете поговорити?">${esc(t?.text || "")}</textarea></label>
    <div class="field"><span class="small">Про книжку <span class="muted">· необов'язково</span></span>${bookPick(book)}</div>
    <label class="check"><span><input type="checkbox" name="spoiler" value="1"${t?.spoiler ? " checked" : ""}> Містить спойлери</span><span class="hint">Сховаємо від тих, хто книжку ще не прочитав.</span></label>
    ${owner ? `<label class="check"><span><input type="checkbox" name="official" value="1"${t?.official ? " checked" : ""}> Від Chytai: угорі Клубу</span></label>` : ""}`;

function clubNewPage({ user, book = null, error = "" }) {
  const body = `
${pageHead({ crumbs: `<a href="/club">Клуб Chytai</a>`, title: "Нова тема" })}
<form method="post" action="/api/club" class="form club-form">
  ${error ? `<p class="error">${esc(error)}</p>` : ""}
  ${topicFields({ book, owner: user.owner })}
  <div class="actions"><button class="btn primary">Створити тему</button></div>
</form>`;
  return layout({ title: "Нова тема", body, user, path: "/club", noindex: true });
}

// A topic: what its author wrote, then the answers, oldest first. `hide`: spoilers this reader has not read, under
// a blur until «Показати» (remembered in the browser for this topic).
function clubTopicPage({ user, owner = false, topic: t, posts, hide = false, watching = false, reacts = {}, seenAt = "", links = {}, error = "" }) {
  const id = attr(t.id);
  const mine = user && (t.reader.id === user.id || owner);
  const who = (r) => `<a href="${attr(r.href)}"><b>${esc(r.name)}</b></a>`;
  const reply = (r) => (user ? ` · <button type="button" class="text-link small muted" data-reply="${attr(r.username)}">відповісти</button>` : "");
  // Answers by others since the reader last looked: a mark on each, and #unread at the first one.
  const firstNew = seenAt && user ? posts.find((p) => p.created > seenAt && p.reader.id !== user.id)?.id : null;
  const isNew = (p) => seenAt && user && p.created > seenAt && p.reader.id !== user.id;
  const post = (p) => `${p.id === firstNew ? `<span id="unread"></span>` : ""}<div class="cmt${isNew(p) ? " new" : ""}" id="p-${attr(p.id)}"><p class="who">${who(p.reader)} · ${when({ updated: p.created })}${p.edited ? ` · змінено` : ""}${reply(p.reader)}${user && p.reader.id === user.id ? ` · <button type="button" class="text-link small muted" data-edit>змінити</button>` : ""}${owner ? ` · <button class="text-link small muted" form="del-${attr(p.id)}">видалити</button><form method="post" action="/api/club/posts/${attr(p.id)}/delete" id="del-${attr(p.id)}" onsubmit="return confirm('Видалити відповідь?')"></form>` : ""}</p><div class="txt">${clubText(p.text, links)}</div>${user && p.reader.id === user.id ? cmtEdit(`/api/club/posts/${p.id}/edit`, p.text) : ""}</div>`;
  const form = user
    ? `<form method="post" action="/api/club/${id}/posts" class="cmt-form" id="reply"><textarea name="text" rows="3" maxlength="2000" required placeholder="Ваша відповідь" aria-label="Відповідь"></textarea>${error ? `<p class="error small">${esc(error)}</p>` : ""}<div><button class="btn primary">Відповісти</button></div></form><form method="post" action="/api/club/${id}/watch" class="watch"><label><input type="checkbox" name="on" value="1"${watching ? " checked" : ""} onchange="this.form.submit()"> Сповіщати про відповіді на пошту</label><noscript><button class="text-link small">Зберегти</button></noscript></form>`
    : ""; // a guest gets the site's «Доєднатися» band at the bottom, which brings them back here (Max, 2026-11-01)
  const talk = `<div class="op">${t.text ? `<div class="txt">${clubText(t.text, {}, { tags: false })}</div>` : ""}</div>
<section class="club-posts">${label(posts.length ? answers(posts.length) : "Відповіді")}${posts.length ? posts.map(post).join("") : `<p class="muted small">Відповідей ще немає.</p>`}${form}</section>`;
  // Max's words (2026-11-01); once per topic: the browser remembers it was opened.
  const gate = `<div class="spoil-gate"><p class="g-t">Увага: топік містить спойлери</p><p class="muted small">В цьому топіку можуть бути спойлери${t.book ? ` про книжку «${esc(nest(t.book.title))}»` : ""}.</p><button type="button" class="btn" data-unspoil>Відкрити топік</button></div>`;
  const edit = mine
    ? `<dialog id="topic-edit"><div class="dlg-head"><h2>Тема</h2><button type="button" class="dlg-x" data-close aria-label="Закрити">×</button></div>
  <form method="post" action="/api/club/${id}" class="form">${topicFields({ t, book: t.book, owner })}<div class="actions"><button class="btn primary">Зберегти</button></div></form>
  ${owner ? `<form method="post" action="/api/club/${id}/delete" class="form" onsubmit="return confirm('Видалити тему разом з відповідями?')"><div class="actions"><button class="btn danger small">Видалити тему</button></div></form>` : ""}
</dialog>`
    : "";
  const body = `
<div class="split">
<div class="topic">
<section class="topic-head">
  <p class="kicker"><a href="/club">Клуб</a>${t.official ? " · Від Chytai" : ""}${t.spoiler ? ` · <span class="spoil-tag">спойлери</span>` : ""}</p>
  <h1>${esc(t.title)}</h1>
  <p class="by-line">${t.official ? "<b>Chytai</b>" : who(t.reader)} · ${when({ updated: t.created })}${mine ? ` · <button type="button" class="text-link small" data-open="topic-edit">змінити</button>` : ""}</p>
</section>
${hide ? `<div class="spoil" data-spoil="${id}">${gate}<div class="spoil-body" aria-hidden="true">${talk}</div></div><script>try{localStorage.getItem("spoil:${id}")&&document.querySelector('[data-spoil="${id}"]').classList.add("open")}catch{}</script>` : talk}
</div>
<aside>
  ${t.book ? `${label("Книжка")}<a class="topic-book" href="${attr(t.book.href)}">${cover(t.book, "md")}<span><b>${esc(t.book.title)}</b>${t.book.author ? `<span class="by">${esc(byline(t.book.author))}</span>` : ""}</span></a>` : ""}
  <p class="small${t.book ? " side-more" : ""}"><a class="text-link" href="/club">Усі теми Клубу →</a></p>
</aside>
</div>
${edit}`;
  const description = t.spoiler ? `Тема в Клубі Chytai${t.book ? ` про «${t.book.title}»` : ""}.` : (t.text || t.title).replace(/\s+/g, " ").slice(0, 200);
  return layout({ title: t.title, body, user, path: "/club", canonical: t.href, description, type: "article", noindex: !!t.reader.noindex });
}

// /admin/comments: «Клуб Chytai» everywhere, the newest first, each with «видалити».
function commentsAdminPage({ user, comments, club = { posts: [], topics: [] } }) {
  // Everything said in the Club in one feed: list comments, topics and answers.
  const del = (action, id) => `<button class="text-link small muted" form="del-${attr(id)}">видалити</button><form method="post" action="${attr(action)}" id="del-${attr(id)}"><input type="hidden" name="back" value="admin"></form>`;
  const who = (r) => (r ? `<a href="${attr(r.href)}"><b>${esc(r.name)}</b></a>` : "?");
  const rows = [
    ...comments.map((c) => ({ at: c.created, html: `<p class="who">${who(c.reader)} · ${when({ updated: c.created })} · список <a href="${attr(c.list.href)}#club">«${esc(nest(c.list.title))}»</a> · ${del(`/api/lists/comments/${c.id}/delete`, c.id)}</p><p class="txt">${esc(c.text).replace(/\n/g, "<br>")}</p>` })),
    ...club.topics.map((t) => ({ at: t.created, html: `<p class="who">${who(t.reader)} · ${when({ updated: t.created })} · нова тема <a href="${attr(t.href)}">«${esc(nest(t.title))}»</a> · ${del(`/api/club/${t.id}/delete`, t.id)}</p>${t.text ? `<p class="txt">${esc(t.text.slice(0, 600)).replace(/\n/g, "<br>")}</p>` : ""}` })),
    ...club.posts.map((p) => ({ at: p.created, html: `<p class="who">${who(p.reader)} · ${when({ updated: p.created })} · у темі <a href="${attr(p.topic.href)}#p-${attr(p.id)}">«${esc(nest(p.topic.title))}»</a> · ${del(`/api/club/posts/${p.id}/delete`, p.id)}</p><p class="txt">${esc(p.text).replace(/\n/g, "<br>")}</p>` })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 300);
  const body = `
${pageHead({ title: "Клуб Chytai", sub: rows.length ? `останні ${rows.length}` : "Коментарів ще немає.", action: `<a class="btn" href="/club">Відкрити Клуб</a>` })}
${rows.map((r) => `<div class="cmt">${r.html}</div>`).join("")}`;
  return layout({ title: "Клуб Chytai", body, user, path: "/admin", noindex: true });
}

// ---- /admin/threads: fresh Threads posts asking for a book (threadsfind.js) ----
// Max looks at each, answers some himself; «Спитати в /ask» opens /ask with the post's text in the field.
function threadsAdminPage({ user, rows, last, source, all }) {
  const ago = (at) => {
    const m = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000));
    return m < 60 ? `${m} хв тому` : m < 24 * 60 ? `${Math.round(m / 60)} год тому` : when({ updated: at });
  };
  const fresh = rows.filter((r) => !r.state);
  const shown = all ? rows : fresh;
  // The buttons sit in the row of links; their forms come after it (form="…"), as on /admin/comments.
  const mark = (r, state, text) => `<button class="text-link small" form="tf-${attr(r.id)}-${state || "back"}">${text}</button>`;
  const form = (r, state) => `<form method="post" action="/admin/threads/${attr(r.id)}" id="tf-${attr(r.id)}-${state || "back"}"><input type="hidden" name="state" value="${state}">${all ? `<input type="hidden" name="all" value="1">` : ""}</form>`;
  const row = (r) => `<div class="cmt"${r.state ? ` style="opacity:.55"` : ""}><p class="who"><b>@${esc(r.author || "?")}</b> · ${ago(r.posted)}${r.replies != null ? ` · відповідей ${r.replies}` : ""}${r.state ? ` · ${r.state === "done" ? "відповів" : "пропущено"}` : ""}</p>
<p class="txt">${esc(r.text).replace(/\n/g, "<br>")}</p>
<p class="small" style="display:flex;gap:1em;flex-wrap:wrap;margin-top:6px"><a href="${attr(r.url)}" target="_blank" rel="noopener">Відкрити в Threads</a><a href="/ask?text=${attr(encodeURIComponent(r.text.slice(0, 1500)))}" target="_blank">Спитати в /ask</a>${r.state ? mark(r, "", "Повернути") : `${mark(r, "done", "Відповів")}${mark(r, "skip", "Пропустити")}`}</p>${r.state ? form(r, "") : form(r, "done") + form(r, "skip")}</div>`;
  const status = !source
    ? "Пошук не підключено: немає ключа THREADS_TOKEN."
    : last
      ? `Пошук ${ago(last.at)}: переглянуто ${last.seen}, підходять ${last.kept}, нових ${last.added}.${last.errors?.length ? ` Помилки: ${esc(last.errors.join("; "))}` : ""}`
      : "Пошук ще не запускався.";
  const body = `
${pageHead({ title: "Threads", sub: "Пости, де питають порадити книжку" })}
<p class="small muted">${status}</p>
<p class="small">${all ? `<a href="/admin/threads">Нові (${fresh.length})</a> · <b>Усі (${rows.length})</b>` : `<b>Нові (${fresh.length})</b> · <a href="/admin/threads?all=1">Усі (${rows.length})</a>`}</p>
${shown.length ? shown.map(row).join("") : `<p class="muted">${all ? "Поки нічого не знайшлося." : "Нових немає."}</p>`}`;
  return layout({ title: "Threads", body, user, path: "/admin", noindex: true });
}

// ---- /admin/events: the calendar of book events (Max 2026-11-15: its own page; where an event lacks its page) ----

function eventsAdminPage({ user, rows, tg, saved, feeds = [], feedMsg = "", cancelled = [], review = [], recent = [], goingTop = [] }) {
  const C = cal();
  const n = (v) => String(v);
  const kindOf = (e) => C.linkKind(C.sourceUrl(e)) || "none";
  const KIND_NAME = { form: "форма запису", site: "сайт", social: "соцмережі", ye: "афіша «Є»", news: "анонс на Читомо", tg: "лише канал у Telegram", none: "без посилання" };
  const count = (f) => rows.reduce((m, e) => ((m[f(e)] = (m[f(e)] || 0) + 1), m), {});
  const byLink = count(kindOf);
  const bySource = count((e) => e.source);
  const SOURCE_NAME = { tg: "Telegram", chytomo: "Chytomo", eventmate: "Eventmate", podii: "podii.io", ics: "календарі організаторів", seed: "вручну (seed)", reader: "читачі", ye: "сайт «Є»", ys: "YouScan" };
  const chan = (e) => (C.linkKind(e.url) === "tg" ? (e.url.match(/t\.me\/([^/]+)/) || [])[1] || "" : "");
  // One row a post: a series of meetings from one post is one line with its dates.
  const lines = (pick) => {
    const g = new Map();
    for (const e of rows.filter(pick)) {
      const k = e.url || e.id;
      if (!g.has(k)) g.set(k, { e, days: [], titles: new Set(), n: 0 });
      const x = g.get(k);
      x.n++;
      x.titles.add(e.title);
      const d = e.starts.slice(8, 10) + "." + e.starts.slice(5, 7);
      if (!x.days.includes(d)) x.days.push(d);
    }
    return [...g.values()];
  };
  const when = (days) => `${days.slice(0, 3).join(", ")}${days.length > 3 ? ` і ще ${days.length - 3}` : ""}`;
  const row = ({ e, days, titles }) => `<div class="cmt" id="ev-${attr(C.eventKey(e.id))}"><p><a href="${attr(C.eventPath(e))}">${esc(e.title)}</a>${titles.size > 1 ? `<span class="small muted"> і ще ${titles.size - 1} з цього поста: ${esc([...titles].slice(1, 4).join("; "))}</span>` : ""}</p>
<p class="small muted">${[esc(when(days)), ...[e.city, e.place].filter(Boolean).map(esc), chan(e) ? `<a href="${attr(e.url)}" target="_blank" rel="noopener">@${esc(chan(e))}</a>` : "", C.sourceUrl(e) ? `<a href="${attr(C.sourceUrl(e))}" target="_blank" rel="noopener">${esc(KIND_NAME[kindOf(e)])}</a>` : ""].filter(Boolean).join(" · ")}</p>
<form method="post" action="/admin/events/link" style="display:flex;gap:.5em;margin-top:.4em"><input type="hidden" name="id" value="${attr(e.id)}"><input name="link" type="url" value="${attr(e.link || "")}" placeholder="Сторінка події" style="flex:1;min-width:0"><button class="btn small" style="flex:none">Зберегти</button></form>${saved === e.id ? `<p class="small"><b>Збережено.</b></p>` : ""}</div>`;
  const table = (list, empty) => (list.length ? list.map(row).join("") : `<p class="muted">${empty}</p>`);
  const none = lines((e) => kindOf(e) === "none" || kindOf(e) === "tg");
  const ye = lines((e) => kindOf(e) === "ye");
  const mine = lines((e) => e.link);
  const total = (list) => list.reduce((s, g) => s + g.n, 0);
  const leads = tg?.leads?.sites || [];
  const top = (tg?.per || []).filter((c) => c.events > 0).sort((a, b) => b.events - a.events).slice(0, 12);
  // What came in over 3 days, by the Kyiv day it came (Max 2026-11-16: «глянути що ми додаємо»): today open.
  const kyiv = (iso) => new Date(iso).toLocaleString("sv-SE", { timeZone: "Europe/Kyiv" });
  const byDay = new Map();
  for (const e of recent) {
    const d = kyiv(e.added).slice(0, 10);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(e);
  }
  const dayName = (d, i) => (i === 0 && d === kyiv(new Date().toISOString()).slice(0, 10) ? "Сьогодні" : `${d.slice(8, 10)}.${d.slice(5, 7)}`);
  const recentLine = (e) => `<p class="small" style="margin:.3em 0">${esc(kyiv(e.added).slice(11, 16))} · ${e.source === "reader" ? (String(e.by).startsWith("guest:") ? "гість" : "читач") : esc(SOURCE_NAME[e.source] || e.source)} · <a href="${attr(C.eventPath(e))}">${esc(e.title)}</a> <span class="muted">· ${esc(e.starts.slice(8, 10) + "." + e.starts.slice(5, 7))}${e.city ? ` · ${esc(e.city)}` : ""}${e.url ? ` · <a href="${attr(e.url)}" target="_blank" rel="noopener nofollow">${C.linkKind(e.url) === "tg" ? "пост" : "джерело"}</a>` : ""}${e.hidden ? (e.cancelled ? " · <b>скасовано</b>" : e.review ? " · <b>чекає перевірки</b>" : " · <b>сховано</b>") : ""}</span></p>`;
  const recentBlock = `<section class="block" id="recent">${label(`Нові за 3 дні · ${recent.length}`)}
<p class="small muted">Що додали збирачі, читачі й гості, найновіші вгорі. Сховані теж.</p>
${recent.length ? [...byDay.entries()].map(([d, list], i) => `<details${i === 0 ? " open" : ""}><summary>${dayName(d, i)} · ${list.length} <span class="small muted">(${Object.entries(list.reduce((m, e) => ((m[e.source] = (m[e.source] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(SOURCE_NAME[k] || k)} ${v}`).join(", ")})</span></summary>${list.map(recentLine).join("")}</details>`).join("") : `<p class="muted">За 3 дні нічого нового.</p>`}</section>`;
  const body = `
${pageHead({ title: "Події", sub: `${n(rows.length)} майбутніх подій на <a href="/calendar">/calendar</a>` })}
${review.length ? `<section class="block" id="review">${label(`Від гостей · ${review.length}`)}
<p class="small muted">Додали без входу. На сайті їх немає, поки не покажете.</p>
${review.map((e) => `<div class="cmt"><p><a href="${attr(C.eventPath(e))}">${esc(e.title)}</a></p>
<p class="small muted">${[esc(e.starts.slice(8, 10) + "." + e.starts.slice(5, 7)) + (e.time ? ` ${esc(e.time)}` : ""), ...[e.city, e.place].filter(Boolean).map(esc), e.url ? `<a href="${attr(e.url)}" target="_blank" rel="noopener nofollow">${esc(e.url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40))}</a>` : "", e.contact ? esc(e.contact) : ""].filter(Boolean).join(" · ")}</p>
${e.sub ? `<p class="small">${esc(e.sub)}</p>` : ""}
<div style="display:flex;gap:.5em;margin-top:.4em"><form method="post" action="/admin/events/review"><input type="hidden" name="id" value="${attr(e.id)}"><input type="hidden" name="show" value="1"><button class="btn small primary">Показати</button></form>
<form method="post" action="/admin/events/review"><input type="hidden" name="id" value="${attr(e.id)}"><button class="btn small">Прибрати</button></form></div></div>`).join("")}</section>` : ""}
${goingTop.length ? `<section class="block" id="going">${label(`Хочуть піти · ${goingTop.reduce((s, e) => s + e.going, 0)}`)}
${goingTop.map((e) => `<p class="small" style="margin:.3em 0"><b>${e.going}</b> · <a href="${attr(C.eventPath(e))}">${esc(e.title)}</a> <span class="muted">· ${esc(e.starts.slice(8, 10) + "." + e.starts.slice(5, 7))}${e.city ? ` · ${esc(e.city)}` : ""}</span></p>`).join("")}</section>` : ""}
${recentBlock}
<section class="block">${label("Посилання")}
<p>${Object.keys(KIND_NAME).filter((k) => byLink[k]).map((k) => `${esc(KIND_NAME[k])}: <b>${byLink[k]}</b>`).join(" · ")}</p>
<p class="small muted">Звідки: ${Object.entries(bySource).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(SOURCE_NAME[k] || k)} ${v}`).join(" · ")}</p></section>
<section class="block">${label(`Без сторінки події · ${total(none)}`)}
<p class="small muted">Кнопка веде лише на канал у Telegram (або її немає). Вставте сторінку події, і кнопка поведе туди. Зустрічі з одного поста тут одним рядком і отримають посилання разом.</p>
${table(none, "Усі події мають посилання.")}</section>
<section class="block">${label(`Лише афіша «Є» · ${total(ye)}`)}
<p class="small muted">Веде на афішу «Є» в місті, бо до сторінок подій на book-ye.com.ua робот не доходить.</p>
${table(ye, "Немає.")}</section>
${mine.length ? `<section class="block">${label(`Ваші посилання · ${total(mine)}`)}${table(mine, "")}</section>` : ""}
${cancelled.length ? `<section class="block" id="cancelled">${label(`Скасовані й перенесені · ${cancelled.length}`)}
<p class="small muted">Пост у Telegram сказав, що подію скасовано або перенесено: її сховано (перенесена з'являється з новою датою). Якщо пост прочитано неправильно, поверніть.</p>
${cancelled.map((e) => `<div class="cmt"><p>${esc(e.title)}</p><p class="small muted">${esc(e.starts.slice(8, 10) + "." + e.starts.slice(5, 7))}${e.city ? ` · ${esc(e.city)}` : ""} · ${esc(String(e.cancelled.how || "").startsWith("moved:") ? `перенесено на ${e.cancelled.how.slice(14, 16)}.${e.cancelled.how.slice(11, 13)}` : "скасовано")}${e.cancelled.post ? ` · <a href="${attr(e.cancelled.post)}" target="_blank" rel="noopener">пост</a>` : ""}</p>
<form method="post" action="/admin/events/uncancel"><input type="hidden" name="id" value="${attr(e.id)}"><button class="btn small">Повернути</button></form></div>`).join("")}</section>` : ""}
<section class="block" id="feeds">${label(`Календарі організаторів · ${feeds.length}`)}
<p class="small muted">Клуб чи книгарня веде Google-календар або дає файл .ics: вставте посилання, і їхні події на 120 днів наперед з'являться тут. Оновлюємо кожні 6 годин.</p>
${feedMsg ? `<p class="small"><b>${esc(feedMsg)}</b></p>` : ""}
${feeds.map((f) => `<div class="cmt"><p>${esc(f.name || f.url)}${f.kind ? ` <span class="small muted">· ${esc((C.KINDS.find((k) => k.key === f.kind) || {}).label || "")}</span>` : ""}${f.city ? ` <span class="small muted">· ${esc(f.city)}</span>` : ""}</p>
<p class="small muted">${f.error ? `<b>Помилка:</b> ${esc(f.error)}` : `подій: ${n(f.n)}`}${f.last ? ` · ${esc(f.last.slice(0, 16).replace("T", " "))} UTC` : ""} · <a href="${attr(f.url)}" target="_blank" rel="noopener">календар</a></p>
<form method="post" action="/admin/events/feed/delete"><input type="hidden" name="id" value="${attr(String(f.id))}"><button class="btn small">Прибрати</button></form></div>`).join("")}
<form method="post" action="/admin/events/feed" style="display:grid;grid-template-columns:minmax(0,1fr);gap:.5em;margin-top:.6em">
<input name="url" required placeholder="Посилання на календар (Google або .ics)">
<input name="name" placeholder="Назва, напр. клуб «Лісові читання»">
<input name="page" type="url" placeholder="Сторінка організатора (необов'язково)">
<div style="display:flex;gap:.5em"><input name="city" placeholder="Місто" style="flex:1;min-width:0"><select name="kind" style="flex:1;min-width:0"><option value="">Тип: різне</option>${C.KINDS.map((k) => `<option value="${attr(k.key)}">${esc(k.label)}</option>`).join("")}</select></div>
<button class="btn small" style="justify-self:start">Додати календар</button></form></section>
<section class="block">${label("Звідки беремо")}
<p class="small">Telegram: ${tg ? `${tg.account ? "наш акаунт" : "публічні сторінки"}, ${n((tg.channels || []).length)} каналів, події ${tg.events === "on" ? "збираються" : "вимкнено"}${tg.last?.at ? `, останній раз ${esc(tg.last.at.slice(11, 16))} UTC` : ""}` : "—"}.</p>
${top.length ? `<p class="small muted">Найбільше подій: ${top.map((c) => `<a href="https://t.me/${attr(c.channel)}" target="_blank" rel="noopener">@${esc(c.channel)}</a> ${c.events}`).join(" · ")}</p>` : ""}
${leads.length ? `<p class="small muted">Сайти, на які ведуть пости з подіями (можна читати напряму): ${leads.slice(0, 10).map((s) => `<a href="${attr(s.example)}" target="_blank" rel="noopener">${esc(s.host)}</a> ${s.n}`).join(" · ")}</p>` : ""}
</section>`;
  return layout({ title: "Події", body, user, path: "/admin", noindex: true });
}

// ---- /admin/publishers: the publishers' monthly reading reports (reports.js) ----

function publisherReportsPage({ user, month, months, monthName, publishers, rows, sent, saved, tested }) {
  const n = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const table = (list) => `<table class="trial"><thead><tr><th>Книжка</th><th>Читачів</th><th>≥10%</th><th>Дочитали</th><th>Сторінок</th></tr></thead><tbody>${list.map((r) => `<tr><td>${r.href ? `<a href="${attr(r.href)}">${esc(r.title || r.book)}</a>` : esc(r.title || r.book)}${r.authors ? `<br><span class="small muted">${esc(r.authors)}</span>` : ""}${r.on_shelf ? "" : ` <span class="small muted">· знято з полиці</span>`}</td><td>${n(r.readers)}</td><td>${n(r.started)}</td><td>${n(r.finished)}</td><td>${n(r.pages)}</td></tr>`).join("")}</tbody></table>`;
  const block = (p) => {
    const list = rows.filter((r) => r.publisher === p.name);
    return `<section class="block">${label(`${esc(p.name)} · ${books(p.books)}`)}
<form method="post" action="/admin/publishers" style="display:flex;gap:.6em;flex-wrap:wrap;align-items:center;margin:.4em 0 .8em">
  <input type="hidden" name="publisher" value="${attr(p.name)}"><input type="hidden" name="month" value="${attr(month)}">
  <input name="emails" value="${attr(p.emails.join(", "))}" placeholder="e-mail видавництва" style="flex:1;min-width:16em">
  <button class="btn" name="save" value="1">Зберегти</button>
  <button class="btn ghost" name="test" value="1">Пробний лист мені</button>
</form>
<p class="small muted">${p.emails.length ? (sent.includes(p.name) ? `Звіт за ${esc(monthName(month))} надіслано.` : "Звіт піде 1-го числа о 10:00, копія тобі.") : "Без адреси звіт не надсилається."}${saved === p.name ? " <b>Збережено.</b>" : ""}${tested === p.name ? " <b>Пробний лист надіслано тобі.</b>" : ""}</p>
${list.length ? table(list) : `<p class="muted">Книжок ще немає.</p>`}</section>`;
  };
  const loose = rows.filter((r) => !r.publisher);
  const body = `
${pageHead({ crumbs: `<a href="/admin/readers">Читачі</a>`, title: "Звіти видавцям", sub: `${esc(monthName(month))}` })}
<p class="lead">Захищені книжки видавців: скільки їх читали. Видавництво отримує цю таблицю листом 1-го числа за минулий місяць, з CSV. Хто саме читав, видавець не бачить.</p>
<p class="small">${months.map((m) => m === month ? `<b>${esc(monthName(m))}</b>` : `<a href="/admin/publishers?month=${attr(m)}">${esc(monthName(m))}</a>`).join(" · ")}</p>
${publishers.length ? publishers.map(block).join("") : `<p class="muted">Захищених книжок ще немає.</p>`}
${loose.length ? `<section class="block">${label("Без видавництва")}<p class="small muted">Видавництво береться з shelf.json читалки.</p>${table(loose)}</section>` : ""}
<p class="small muted">Читачів: хто читав книжку цього місяця. ≥10% і дочитали (≥90% тексту): кожна людина один раз, у місяці, коли пройшла межу. Сторінок: прочитане вперше, 1500 знаків.</p>`;
  return layout({ title: "Звіти видавцям", body, user, path: "/admin", noindex: true });
}

// ---- /admin/free: wanted books already out of copyright (freebooks.js) ----

function freeBooksPage({ user, st, running, list, claude }) {
  const items = st?.items || [];
  const free = items.filter((x) => x.died <= st.last);
  const years = (x) => `${x.born < 9999 ? `${x.born}–` : "п. "}${x.died}`;
  const text = (x) => {
    if (x.ukText) return `Український текст автора${x.inReader ? " · <b>уже в Читалці</b>" : ""}`;
    const tr = x.translators.length ? x.translators.map((t, i) => `${esc(t)}${x.translatorsDied[i] ? ` (п. ${x.translatorsDied[i]})` : ""}`).join(", ") : "перекладача не знаємо";
    return `Оригінал${x.orig ? ` «${esc(nest(x.orig))}»` : ""} вільний${x.inReader ? " · <b>уже в Читалці</b>" : ""}<br><span class="small muted">Переклад: ${tr} — ${x.ukFree ? "теж вільний" : "мабуть, захищений"}</span>`;
  };
  const where = (x) => (x.sources || []).map((s) => `<a href="${attr(s.url)}" target="_blank" rel="noopener">${esc(s.site)}</a>`).join("<br>") || `<span class="muted">не знайшли</span>`;
  const row = (x, soon = false) => `<tr${x.check ? ' class="diff"' : ""}><td><a href="${attr(x.href)}">${esc(x.title)}</a><br><span class="small muted">${esc(x.author)}, ${years(x)}</span>${x.check ? `<br><span class="small error">Перевір реабілітацію: тоді 70 років рахують від неї</span>` : ""}</td><td>${x.readers}</td><td>${soon ? `з 1 січня ${x.freeFrom}` : text(x)}</td>${soon ? "" : `<td class="small">${where(x)}</td>`}</tr>`;
  const soon = items.filter((x) => x.died > st.last);
  const body = `
${pageHead({ crumbs: `<a href="/admin/catalog">Каталог</a>`, title: "Вільні книжки з «Хочу прочитати»", sub: st ? [`${books(st.wanted)} у «Хочу прочитати»`, `вільних ${free.length}`, st.unknown ? `автора не знаємо у ${st.unknown}` : "", `перевірено ${new Date(st.at).toLocaleString("uk-UA", { timeZone: "Europe/Kyiv", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`, running ? "перевіряю…" : ""].filter(Boolean).join(" · ") : running ? "Перевіряю…" : "Ще не перевіряли." })}
<p class="lead">Книжки, які читачі хочуть прочитати і автори яких померли у ${st?.last || "…"} або раніше: в Україні їхні тексти вже в суспільному надбанні (70 років після смерті). У перекладу свій строк, від смерті перекладача. Перевіряється раз на день за Вікіданими, тексти шукаю на Вікіджерелах, Gutenberg і Standard Ebooks.</p>
<form method="post" action="/admin/free" style="display:flex;gap:.6em;flex-wrap:wrap;align-items:center;margin:1em 0">
  ${list ? `<a class="btn" href="${attr(list.href)}">Мій список (${list.count})</a><button class="btn ghost" name="list" value="0">Не оновлювати список</button>` : `<button class="btn primary" name="list" value="1">Вести список у моєму акаунті</button>`}
  ${running ? "" : `<button class="btn ghost" name="run" value="1">Перевірити зараз</button>`}
</form>
<p class="small muted">${list ? "Нові вільні книжки додаються в кінець списку самі; ту, яку ти прибрав, я не додам знову. Книжки з позначкою «перевір реабілітацію» в список не йдуть." : "Список буде публічним, як інші списки, на твоїй сторінці: тільки книжки, без імен читачів."}${claude ? ` Для Claude: <a href="${attr(claude)}">текстом</a>.` : ""}</p>
${free.length ? `<section class="block">${label("Вже вільні")}<table class="trial"><thead><tr><th>Книжка</th><th>Хочуть</th><th>Що вільне</th><th>Де текст</th></tr></thead><tbody>${free.map((x) => row(x)).join("")}</tbody></table></section>` : st ? `<p class="muted">Поки жодної.</p>` : ""}
${soon.length ? `<section class="block">${label("Звільняться скоро")}<table class="trial"><thead><tr><th>Книжка</th><th>Хочуть</th><th>Коли</th></tr></thead><tbody>${soon.map((x) => row(x, true)).join("")}</tbody></table></section>` : ""}
${running ? `<script>setTimeout(() => location.reload(), 10000)</script>` : ""}`;
  return layout({ title: "Вільні книжки", body, user, path: "/admin" });
}

// ---- «Що почитати далі?» (ask.js, Max 2026-11-11): a field, and an answer with its own address ----
// The wait (20–30 s): one line that changes every few seconds, as under «Що кажуть про книжку» (Max, 2026-11-13:
// «краще як для AI overview … змінюється просто підпис», not the books one by one).
const ASK_STEPS = ["Читаю, що вам сподобалось…", "Згадую схожі книжки…", "Шукаю їх у каталозі…", "Відбираю ті, що пасують найбільше…", "Пишу, чому кожна…", "Ще трохи…"];
const askText = (t) => t.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
const ASK_HINT = "Наприклад: класно зайшли цикли Тесс Ґеррітсен про Ріццолі й Саймона Бекетта про антрополога Гантера. Порадьте ще детективні серії.";
// A question fit to be the example: Ukrainian letters, nothing Russian (Max 2026-11-27, bot №71: the example stays as
// it was, only never in Russian).
const askUkrainian = (t) => /[іїєґ]/i.test(t) && !/[ыэъё]/i.test(t) && require("./store").publicNote(t) === t;
function askForm(text = "", error = "", latest = "") {
  // One of the 10 newest Ukrainian questions, at random, as the example (Max, 2026-11-12: «рандомно одне з 10 останніх»).
  const t = String(latest || "").replace(/\s+/g, " ").trim();
  const hint = t ? `Наприклад: ${t.length > 300 ? `${t.slice(0, 297).replace(/\s+\S*$/, "")}…` : t}` : ASK_HINT;
  return `<form method="post" action="/ask" class="form ask-form" id="ask-form">
  ${error ? `<p class="error">${esc(error)}</p>` : ""}
  <textarea name="text" rows="6" minlength="15" maxlength="1500" required placeholder="${attr(hint)}" aria-label="Що вам сподобалось">${esc(text)}</textarea>
  <div class="actions"><button class="btn primary">Порадити</button><span class="hint">Питання й відповідь побачать інші.</span></div>
</form>
<script>document.getElementById("ask-form").addEventListener("submit", (e) => { const b = e.target.querySelector("button"); b.disabled = true; b.textContent = "Добираю книжки…"; });</script>`;
}
// others: answers already made, newest first, as { id, text, books } (ask.js recent()): ideas to click, no new tokens.
function askPage({ user, text = "", error = "", others = [] }) {
  // One or two lines each, no covers: there may be dozens (Max, 2026-11-11: «буде полотно»).
  const short = (t) => ((t = t.replace(/\s+/g, " ").trim()).length > 120 ? `${t.slice(0, 117).replace(/\s+\S*$/, "")}…` : t);
  const body = `<section class="list-head ask-head">
  <h1>Що почитати далі?</h1>
  <p class="lead">Напишіть, що вам сподобалось. Порадимо книжки з каталогу.</p>
</section>
${askForm(text, error, ((uk) => uk[Math.floor(Math.random() * uk.length)]?.text)(others.filter((o) => askUkrainian(String(o.text || ""))).slice(0, 10)))}
${others.length ? `<section class="ask-others">${label("Що питають інші")}${others.map((o) => `<a class="ask-other" href="/ask/${attr(o.id)}"><span class="q">${esc(o.topic || short(o.text))}</span></a>`).join("")}</section>` : ""}`;
  return layout({ title: "Що почитати далі?", body, user, path: "/ask", canonical: "/ask", description: "Напишіть, що вам сподобалось, і Chytai порадить книжки." });
}
// The answer's books as numbered rows; also served alone while the answer is still coming (/api/ask/<id>).
function askRows(items) {
  return items
    .map(
      (x, i) => `<article class="lrow${x.mine === "read" ? " done" : ""}" id="b${i + 1}"><span class="n">${i + 1}</span><a class="cover-link" href="${attr(x.book.href)}">${cover(x.book, "md")}</a><div class="row-body">
    <h3><a href="${attr(x.book.href)}">${esc(x.book.title)}</a></h3>
    ${x.book.author ? `<p class="by">${authorLinks(x.book.author)}</p>` : ""}
    ${x.mine || x.series || readersMeta(x.id) ? `<p class="meta">${[x.mine ? `<span class="mine">✓ ${MY_STATUS[x.mine] || "На полиці"}</span>` : "", x.series ? `серія «${esc(nest(x.series))}»` : "", readersMeta(x.id)].filter(Boolean).join(" · ")}</p>` : ""}
    ${x.why ? `<p class="why">${esc(x.why)}</p>` : ""}
  </div></article>`
    )
    .join("\n");
}
// ask: the row from ask.js; items: [{ id, book, why, series, mine }]; canAsk: the field is open to this visitor.
function askAnswerPage({ user, ask, items, canAsk = false, owner = false }) {
  const wait = ask.status === "wait";
  const say = { fail: "Не вдалося дібрати книжки. Спробуйте ще раз.", none: "У каталозі не знайшлося книжок для цієї поради.", off: "Тут радимо лише книжки. Напишіть, що читали і що сподобалось." }[ask.status];
  const rows = askRows(items);
  const href = `/ask/${ask.id}`;
  // The plain list: the catalog's books, then the ones Chytai lacks as grey text (Max, 2026-11-11: «список текстовий …
  // в каталозі вже вибирати ті, що є»); how many is the answer's fit (Ask.get).
  const more = items.length ? ask.more || [] : [];
  const count = items.length + more.length;
  const body = `<section class="list-head ask-head">
  <p class="kicker">${canAsk ? `<a href="/ask">Що почитати далі</a>` : "Що почитати далі"}${count ? ` · ${books(count)}` : ""}</p>
  <blockquote class="ask-q">${askText(ask.text)}</blockquote>
  ${items.length && !wait ? `<ol class="ask-sum">${items.map((x, i) => `<li><a href="#b${i + 1}">${x.book.author ? `${esc(byline(x.book.author))}, ` : ""}«${esc(nest(x.book.title))}»</a></li>`).join("")}${more.map((m) => {
    // No Ukrainian edition anywhere (Ask.fill looked on book.ua): the original's name, not Claude's own translation.
    const [t, a] = m.ukFound === false && m.en ? [m.en, m.ea || m.author] : [m.title, m.author];
    return `<li class="out">${a ? `${esc(a)}, ` : ""}«${esc(nest(String(t).split(": ")[0]))}»</li>`;
  }).join("")}</ol>` : ""}
  ${wait ? `<p class="ask-wait advice-wait" id="ask-wait">${ASK_STEPS[0]}</p>` : say ? `<p class="lead muted">${say}</p>` : ""}
  ${wait ? "" : `<div class="acts ask-acts">${items.length ? `<button type="button" class="btn small" data-share="${attr(ORIGIN + href)}" data-title="Що почитати далі">Поділитися</button><button type="button" class="btn small" id="ask-copy">Скопіювати</button>` : ""}${canAsk ? `<a class="btn small primary" href="/ask">Спитати ще</a>` : ""}${owner ? `<button class="btn small danger" form="ask-del">Видалити</button>` : ""}</div>`}
  ${owner ? `<form method="post" action="${attr(href)}/delete" id="ask-del" onsubmit="return confirm('Видалити цю пораду?')"></form>` : ""}
</section>
${items.length && !wait ? `<section class="lrows">${rows}</section>${more.length ? `<p class="ask-out">Інших книжок зі списку на Chytai поки немає.</p>` : ""}<p class="small muted ask-note">Порадив Claude (AI).</p>` : ""}
${owner && !wait ? `<details class="small muted ask-note"><summary>Для вас: ${esc(ask.model)} · $${Number(ask.cost).toFixed(3)} · ${(ask.ms / 1000).toFixed(1)} с · переглядів ${ask.views}${ask.missed.length ? ` · немає в каталозі ${ask.missed.length}` : ""}</summary>${ask.missed.map((m) => `<p>${esc(m.title)}${m.author ? ` · ${esc(m.author)}` : ""}</p>`).join("")}</details>` : ""}
${items.length ? `<script>document.getElementById("ask-copy")?.addEventListener("click", async (e) => {
  // The list as plain lines with the answer's address, to paste into a post or a message.
  const lines = [...document.querySelectorAll(".ask-sum li")].map((li, i) => (i + 1) + ". " + li.textContent.trim());
  try { await navigator.clipboard.writeText(lines.join("\\n") + "\\n\\n" + ${JSON.stringify(ORIGIN + href)}); e.target.textContent = "Скопійовано"; setTimeout(() => (e.target.textContent = "Скопіювати"), 2000); } catch {}
});</script>` : ""}
${wait ? `<script>(() => { const steps = ${JSON.stringify(ASK_STEPS)}; const line = document.getElementById("ask-wait"); let n = 0, step = 0; const tick = setInterval(() => (line.textContent = steps[Math.min(++step, steps.length - 1)]), 4500); const go = async () => { const r = await fetch(${JSON.stringify(`/api${href}`)}).then((x) => x.json()).catch(() => ({})); if (r.status && r.status !== "wait") return clearInterval(tick), location.reload(); if (++n < 120) setTimeout(go, 1500); }; setTimeout(go, 1500); })();</script>` : ""}`;
  const first = ask.text.replace(/\s+/g, " ").trim();
  return layout({ title: ask.topic || "Що почитати далі", body, user, path: "/ask", canonical: href, noindex: true, description: [first.length > 160 ? `${first.slice(0, 157)}…` : first, items.length ? `${books(items.length)}: ${items.slice(0, 4).map((x) => x.book.title).join(", ")}` : ""].filter(Boolean).join(" "), image: abs(items.find((x) => x.book.cover)?.book.cover || ""), type: "article" });
}

// ---- Квізи (quiz.js, Max 2026-12-08, variant А of canvas NfALgj7KcLBd6zMXyDc9bj) ----
// The way in: a link under a quiz's question, the book page's line and a list's button go to a quiz; a made quiz is
// one question a screen (script below), its end is its own page with the books.
const QUIZ_SHOWN = 8; // questions in one go (quiz.js QUESTIONS)
const QUIZ_MORE = 5; // «Ще питання» adds this many
const QUIZ_STEPS = ["Добираю книжки з каталогу…", "Пишу запитання…", "Перевіряю факти…", "Перевіряю факти…", "Ще трохи…"];
// «1930-х» never breaks at its hyphen (Max 2026-12-08: «х» alone on the next line). Text already escaped.
const keepDash = (html) => html.replace(/(\d+-\p{L}+)/gu, '<span class="nw">$1</span>');
const quizSub = (q) => (q.kind === "book" ? `За книжкою «${esc(nest(q.text))}»` : q.kind === "list" ? `За добіркою «${esc(nest(q.text))}»` : keepDash(esc(q.about || "")));
// The book page's line and the list's button: the kept quiz, or a form that makes one (`make`).
function quizEntry(quiz, { line = true } = {}) {
  if (!quiz) return "";
  const go = quiz.make
    ? `<form method="post" action="/quiz" class="quiz-make"><input type="hidden" name="kind" value="${attr(quiz.kind)}"><input type="hidden" name="ref" value="${attr(quiz.ref)}"><button class="${line ? "text-link" : "btn"}">${line ? "створити" : "Створити квіз"}</button></form>`
    : `<a class="${line ? "text-link" : "btn"}" href="${attr(quiz.href)}" data-ev="quiz-entry">${line ? esc(quiz.title || "за книжкою") : "Пройти квіз"}</a>`;
  return line ? `<div class="quiz-line" data-block="book-quiz"><b>Квіз:</b> ${go}</div>` : go;
}
function quizListPage({ og = "", user, quizzes = [], text = "", error = "" }) {
  const body = `<section class="list-head ask-head">
  <h1>Квізи</h1>
  <p class="lead">Кілька запитань про тему. Наприкінці книжки, які можуть зацікавити.</p>
</section>
${user ? `<form method="post" action="/quiz" class="form ask-form quiz-form" id="quiz-form">
  ${error ? `<p class="error">${esc(error)}</p>` : ""}
  <label>Про що квіз<input name="text" value="${attr(text)}" minlength="4" maxlength="300" required placeholder="Тема, книжка або добірка"></label>
  <div class="actions"><button class="btn primary">Створити квіз</button><span class="hint">Квіз побачать інші.</span></div>
</form>
<script>document.getElementById("quiz-form").addEventListener("submit", (e) => { const b = e.target.querySelector("button"); b.disabled = true; b.textContent = "Створюю квіз…"; });</script>` : ""}
${quizzes.length ? `<section class="quiz-list">${label("Квізи Chytai")}${quizzes.map((q) => `<a class="quiz-row" href="/quiz/${attr(q.id)}"><span class="t">${esc(q.title)}</span><span class="s">${quizSub(q)}</span></a>`).join("")}</section>` : `<p class="muted">Квізів поки немає.</p>`}`;
  return layout({ title: "Квізи", body, user, path: "/quiz", canonical: "/quiz", og, description: "Кілька запитань про тему. Наприкінці книжки, які можуть зацікавити." });
}
// quiz: quiz.js get(); books: { id: book } under the questions; about: the quiz's book or list.
function quizPage({ og = "", user, quiz, books = {}, owner = false, stats = null }) {
  const href = `/quiz/${quiz.id}`;
  const say = { fail: "Не вдалося створити квіз. Спробуйте ще раз.", none: "У каталозі замало книжок на цю тему, тож квізу не буде." }[quiz.status];
  const wait = quiz.status === "wait";
  const ownerLine =
    owner && !wait
      ? `<details class="small muted ask-note"><summary>Для вас: $${Number(quiz.cost).toFixed(3)} · ${(quiz.ms / 1000).toFixed(0)} с · відкрили ${quiz.plays} · дійшли до книжок ${quiz.finishes}${stats ? ` · з «Хочу прочитати» ${stats.wanted} · поради $${Number(stats.cost).toFixed(3)}` : ""}${quiz.dropped.length ? ` · знято ${quiz.dropped.length}` : ""}</summary>${quiz.error ? `<p>${esc(quiz.error)}</p>` : ""}${quiz.dropped.map((d) => `<p>Знято: ${esc(d.q)} <i>${esc(d.why)}</i></p>`).join("")}<form method="post" action="${attr(href)}/delete" onsubmit="return confirm('Видалити цей квіз?')"><button class="btn small danger">Видалити</button></form></details>`
      : "";
  if (quiz.status !== "done") {
    const body = `<section class="list-head ask-head quiz-head">
  <p class="kicker"><a href="/quiz">Квізи</a></p>
  <h1>${esc(quiz.text)}</h1>
  ${wait ? `<p class="ask-wait advice-wait" id="quiz-wait">${QUIZ_STEPS[0]}</p>` : `<p class="lead muted">${say}</p>`}
</section>${ownerLine}
${wait ? `<script>(() => { const steps = ${JSON.stringify(QUIZ_STEPS)}; const line = document.getElementById("quiz-wait"); let n = 0, step = 0; const tick = setInterval(() => (line.textContent = steps[Math.min(++step, steps.length - 1)]), 12000); const go = async () => { const r = await fetch(${JSON.stringify(`/api${href}`)}).then((x) => x.json()).catch(() => ({})); if (r.status && r.status !== "wait") return clearInterval(tick), location.reload(); if (++n < 200) setTimeout(go, 3000); }; setTimeout(go, 3000); })();</script>` : ""}`;
    return layout({ title: quiz.text, body, user, path: "/quiz", canonical: href, noindex: true });
  }
  const card = (b) => (b ? `<a class="quiz-book" href="${attr(b.href)}">${cover(b, "xs")}<span><span class="k">Про це в книжці</span><b>${esc(b.title)}</b>${b.author ? `<span class="by">${esc(byline(b.author))}</span>` : ""}</span></a>` : "");
  // Every question comes from a book (Max 2026-12-08, variant А of the canvas page «Питання v2»): the book over the
  // question, «Про це в книжці» after the answer with «Хочу прочитати». A book's own quiz shows neither (it is one book).
  const own = quiz.kind === "book";
  const src = (b) => (b ? `<p class="quiz-src">${cover(b, "xs")}<span>Питання з книжки<br><b>${esc(b.title)}</b>${b.author ? ` · ${esc(byline(b.author))}` : ""}</span></p>` : "");
  const data = quiz.questions.map((x) => {
    const b = own ? null : books[x.book];
    return { q: x.q, options: x.options, right: x.right, explain: x.explain, level: x.level || 0, book: card(b), src: src(b), bid: b ? x.book : "", mine: b?.mine ? MY_STATUS[b.mine] || "На полиці" : "" };
  });
  const body = `<section class="quiz" id="quiz" data-block="quiz" data-run="/api${attr(href)}/run">
  <p class="kicker"><a href="/quiz">Квізи</a></p>
  <h1 class="quiz-title">${esc(quiz.title)}</h1>
  ${quiz.about ? `<p class="lead">${keepDash(esc(quiz.about))}</p>` : ""}
  <div class="actions"><button type="button" class="btn primary" id="quiz-start" data-ev="quiz-start">Почати</button><button type="button" class="btn" data-share="${attr(ORIGIN + href)}" data-title="${attr(quiz.title)}">Поділитися</button></div>
  <noscript><p class="muted">Для квізу потрібен JavaScript.</p></noscript>
</section>
<p class="small muted ask-note">Запитання від Claude (AI), факти перевірені пошуком. Книжки лише з каталогу Chytai.</p>
${ownerLine}
<script>(() => {
  const Q = ${JSON.stringify(data).replace(/</g, "\\u003c")};
  const title = ${JSON.stringify(quiz.title)};
  const box = document.getElementById("quiz");
  // The quiz follows the reader's level (Max 2026-12-08, variant А): it starts at level 2, a right answer takes the
  // next question a level up, a wrong one or «Не знаю» a level down; the interest question comes third. After ${QUIZ_SHOWN}
  // questions «Ще питання» goes on while unasked ones are left (Max: «keep going»). Older quizzes have no levels: in order.
  const answers = [];
  const used = new Set();
  const wanted = new Set();
  const interest = Q.findIndex((x) => x.right === -1);
  const facts = Q.length - (interest >= 0 ? 1 : 0);
  let level = 2, total = Math.min(${QUIZ_SHOWN}, Q.length);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]).replace(/(\\d+-\\p{L}+)/gu, '<span class="nw">$1</span>');
  const bar = (p) => '<div class="quiz-bar" aria-hidden="true">' + Array.from({ length: total }, (_, k) => '<span' + (k <= p ? ' class="on"' : "") + "></span>").join("") + "</div>";
  const head = (p) => '<p class="kicker">' + esc(title) + ' · <span class="n">' + (p + 1) + " з " + total + "</span></p>" + bar(p);
  function next(p) {
    // No question about interests (Max 2026-12-08: «воно збиває ритм»): older quizzes keep one, never shown.
    let best = -1, far = 9;
    Q.forEach((x, k) => {
      if (used.has(k) || x.right === -1) return;
      const d = Math.abs((x.level || 2) - level) + ((x.level || 2) > level ? 0.5 : 0);
      if (d < far) (far = d), (best = k);
    });
    return best;
  }
  function step(sig) {
    if (sig === "right") level = Math.min(3, level + 1);
    else if (sig === "wrong" || sig === "dunno") level = Math.max(1, level - 1);
  }
  function show(p) {
    const i = p < total ? next(p) : -1;
    if (i < 0) return p > 0 ? end() : finish();
    used.add(i);
    const x = Q[i];
    if (x.right === -1) {
      box.innerHTML = head(p) + '<h1 class="quiz-q">' + esc(x.q) + '</h1><div class="quiz-chips">' + x.options.map((o, k) => '<button type="button" data-ev="quiz-chip" data-k="' + k + '">' + esc(o) + "</button>").join("") + "</div>";
      box.querySelectorAll(".quiz-chips button").forEach((b) => (b.onclick = () => { answers.push({ i, pick: +b.dataset.k, sig: "pick", more: false }); show(p + 1); }));
    } else {
      box.innerHTML = head(p) + (x.src || "") + '<h1 class="quiz-q">' + esc(x.q) + '</h1><div class="quiz-opts">' + x.options.map((o, k) => '<button type="button" data-ev="quiz-opt" data-k="' + k + '">' + esc(o) + "</button>").join("") + '</div><p class="quiz-skip"><button type="button" class="text-link" data-ev="quiz-dunno" data-s="dunno">Не знаю</button><button type="button" class="text-link" data-ev="quiz-skip" data-s="skip">Не цікаво</button></p>';
      box.querySelectorAll(".quiz-opts button").forEach((b) => (b.onclick = () => reveal(p, i, +b.dataset.k)));
      box.querySelector('[data-s="dunno"]').onclick = () => reveal(p, i, -1);
      box.querySelector('[data-s="skip"]').onclick = () => { answers.push({ i, pick: -1, sig: "skip", more: false }); show(p + 1); };
    }
    box.scrollIntoView({ block: "start" });
  }
  function reveal(p, i, pick) {
    const x = Q[i];
    const a = { i, pick, sig: pick === -1 ? "dunno" : pick === x.right ? "right" : "wrong", more: false };
    answers.push(a);
    step(a.sig);
    const last = p + 1 >= total;
    const left = facts - answers.filter((y) => Q[y.i].right !== -1).length;
    const opt = (o, k) => k === x.right ? '<div class="quiz-opt right"><span>' + esc(o) + '</span><span class="m">✓</span></div>' : k === pick ? '<div class="quiz-opt wrong"><span>' + esc(o) + '</span><span class="m">ваша відповідь</span></div>' : "";
    const go = last ? (left > 0 ? '<button type="button" class="btn" id="quiz-on" data-ev="quiz-on">Ще питання</button>' : "") + '<button type="button" class="btn primary" id="quiz-go" data-ev="quiz-next">До книжок</button>' : '<button type="button" class="btn primary" id="quiz-go" data-ev="quiz-next">Далі</button>';
    box.innerHTML = head(p) + '<h1 class="quiz-q small">' + esc(x.q) + '</h1><div class="quiz-opts">' + x.options.map(opt).join("") + "</div>" + (x.explain ? '<p class="quiz-explain">' + esc(x.explain) + "</p>" : "") + x.book + '<div class="quiz-next">' + (x.bid ? (x.mine ? '<span class="quiz-mine">✓ ' + esc(x.mine) + "</span>" : '<button type="button" class="btn' + (wanted.has(x.bid) ? ' on"' : '"') + ' id="quiz-want" data-ev="quiz-want">' + (wanted.has(x.bid) ? "✓ " : "") + "Хочу прочитати</button>") : '<button type="button" class="btn" id="quiz-more" data-ev="quiz-more">Цікаво, хочу ще</button>') + go + "</div>";
    if (x.bid && wanted.has(x.bid)) a.want = a.more = true;
    const more = document.getElementById("quiz-more");
    if (more) more.onclick = () => { a.more = !a.more; more.textContent = a.more ? "✓ Цікаво" : "Цікаво, хочу ще"; more.classList.toggle("on", a.more); };
    // «Хочу прочитати» under a question: a signed-in reader's shelf gets it now; the run puts the book first either way.
    const want = document.getElementById("quiz-want");
    if (want) want.onclick = () => {
      if (wanted.has(x.bid)) return;
      wanted.add(x.bid);
      a.want = a.more = true;
      want.textContent = "✓ Хочу прочитати";
      want.classList.add("on");
      if (${user ? "true" : "false"}) fetch("/api/entry/" + encodeURIComponent(x.bid), { method: "POST", body: new URLSearchParams({ status: "want", back: "1" }), credentials: "same-origin" }).catch(() => {});
    };
    document.getElementById("quiz-go").onclick = () => (last ? finish() : show(p + 1));
    const on = document.getElementById("quiz-on");
    if (on) on.onclick = () => { total = Math.min(total + ${QUIZ_MORE}, answers.length + left); show(p + 1); };
  }
  const end = () => finish();
  async function finish() {
    box.innerHTML = '<p class="kicker">' + esc(title) + '</p><p class="ask-wait advice-wait">Добираю книжки…</p>';
    const r = await fetch(box.dataset.run, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ answers }), credentials: "same-origin" }).then((x) => x.json()).catch(() => ({}));
    if (r.url) return location.assign(r.url);
    box.innerHTML = '<p class="kicker">' + esc(title) + '</p><p class="error">' + esc(r.error || "Не вдалося дібрати книжки. Спробуйте ще раз.") + '</p><button type="button" class="btn primary" id="quiz-again">Ще раз</button>';
    document.getElementById("quiz-again").onclick = finish;
  }
  document.getElementById("quiz-start").onclick = () => show(0);
})();</script>`;
  return layout({ title: quiz.title, body, user, path: "/quiz", canonical: href, noindex: true, description: quiz.about || quiz.title, og, image: og ? "" : abs(Object.values(books).find((b) => b?.cover)?.cover || "") });
}
// The end of a run: what drew the reader, and the books (run.books from quiz.js, items with the book and the reader's status).
// The run's answers in place of the picker's two sentences (Max 2026-12-08: «звучить як слоп», show the right ones and
// where one went wrong): «5 з 7 правильно», then each missed question with its right answer. Older runs kept answers
// in the questions' order (no `i`).
function quizScore(quiz, run) {
  const got = (run.answers || []).map((a, k) => ({ ...a, i: Number.isInteger(a.i) ? a.i : k })).filter((a) => quiz.questions[a.i] && quiz.questions[a.i].right >= 0);
  const asked = got.filter((a) => a.sig === "right" || a.sig === "wrong" || a.sig === "dunno");
  if (!asked.length) return "";
  const right = asked.filter((a) => a.sig === "right").length;
  // Every question the reader got, in order (Max 2026-12-08: «і правильні і неправильні … всі питання»):
  // a right one shows its answer, a wrong one the reader's answer struck and the right one, «Не знаю» / «Не цікаво» too.
  const opt = (x, k) => keepDash(esc(x.options[k] || ""));
  // No fold and no «▶» (Max 2026-12-08: «жахливий дизайн»), and not the page's head («зараз навпаки, як екзамен»):
  // under the books, the site's section label with the count beside it.
  return `<section class="quiz-missed">${label("Відповіді", `${right} з ${asked.length} правильно`)}<ul>${got
    .map((a) => {
      const x = quiz.questions[a.i];
      const mine = a.sig === "right" ? "" : a.sig === "wrong" ? `<span class="w">${opt(x, a.pick)}</span>` : `<span class="s">${a.sig === "dunno" ? "Не знаю" : "Не цікаво"}</span>`;
      return `<li class="${a.sig === "right" ? "ok" : "no"}"><span class="q">${keepDash(esc(x.q))}</span>${mine}<span class="a">${opt(x, x.right)}</span></li>`;
    })
    .join("")}</ul></section>`;
}
// rest: the topic's other books, as the homepage's cover grid (Max 2026-12-08: «книжок значно більше ніж питань»).
function quizResultPage({ og = "", user, quiz, run, items, rest = [], mineRun = false }) {
  const rows = items
    .map(
      (x, i) => `<article class="lrow${x.mine === "read" ? " done" : ""}"><span class="n">${i + 1}</span><a class="cover-link" href="${attr(x.book.href)}">${cover(x.book, "md")}</a><div class="row-body">
    <h3><a href="${attr(x.book.href)}">${esc(x.book.title)}</a></h3>
    ${x.book.author ? `<p class="by">${authorLinks(x.book.author)}</p>` : ""}
    ${x.why ? `<p class="why">${esc(x.why)}</p>` : ""}
    <p class="meta">${x.mine ? `<span class="mine">✓ ${MY_STATUS[x.mine] || "На полиці"}</span>` : wantButton(x.book, user, { quiz: mineRun ? run.id : "" })}</p>
  </div></article>`
    )
    .join("\n");
  const body = `<section class="list-head ask-head quiz-head">
  <p class="kicker"><a href="/quiz">Квізи</a></p>
  <h1><a href="/quiz/${attr(quiz.id)}">${esc(quiz.title)}</a></h1>
</section>
${items.length ? `<section class="quiz-picks" data-block="quiz-result">${label("Ще почитати")}<section class="lrows">${rows}</section></section>` : `<p class="muted">Книжок для вас тут не знайшлося.</p>`}
${rest.length ? `<section class="block read-row" data-block="quiz-rest">${label("Ще на цю тему", String(rest.length))}<div class="grid six">${rest.map((b) => card(b)).join("")}</div></section>` : ""}
${quizScore(quiz, run)}
<div class="acts ask-acts"><button type="button" class="btn small" data-share="${attr(`${ORIGIN}/quiz/${quiz.id}`)}" data-title="${attr(quiz.title)}">Поділитися квізом</button><a class="btn small" href="/quiz">Ще квізи</a></div>
<p class="small muted ask-note">Запитання й поради від Claude (AI). Книжки лише з каталогу Chytai.</p>`;
  return layout({ title: quiz.title, body, user, path: "/quiz", canonical: `/quiz/${quiz.id}`, og, noindex: true, description: quiz.about || quiz.title });
}

module.exports = {
  profileDiary,
  avail,
  libraryFreePage,
  diaryPage,
  shopSearch,
  statsPage,
  statsAll,
  calendarPage, calendarAddPage, eventPage, eventOg, homeOg,
  askPage, askAnswerPage, askRows,
  quizListPage, quizPage, quizResultPage,
  commentsAdminPage,
  threadsAdminPage,
  eventsAdminPage,
  clubPage, clubNewPage, clubTopicPage,
  publisherReportsPage,
  freeBooksPage,
  chatsPage,
  chatsSettingsPage,
  consentPage,
  listPage, listsPage,
  readeatPage,
  nowPage,
  letterEditorPage,
  mailSettingsPage,
  placesSettingsPage,
  dupesPage,
  volumesPage,
  reviewsAdminPage,
  adviceHtml,
  overviewHtml,
  translationsPage,
  decidedList,
  welcomePage,
  startPage,
  outsideResults,
  addPage, addReviewPage, addFindResults, addPageResult, ukFindPage,
  layout, noteGo, bookPage, bookEditPage, russianPage, editPage, libraryPage, readersPage, readPage, genrePage, genreTrialPage, langTrialPage, origTrialPage, catalogAdminPage, aiPassPage, publishersPage, publisherPage, publisherFavouritesPage, searchPage, searchResults, authorPage,
  loginPage, codePage, signupPage, settingsPage, privacyPage, macPage, androidPage, macBackPage, updatesPage, marketPage, projectsPage, drawPage, DRAW_PATH, giveawayPage, messagePage, digestPage, followMailPage, helpfulMailPage, wantMailPage, importPage, importPreviewPage, importDonePage,
  GENRES, esc, mdHtml, byline, STATUS, COPY, inline, isUk, setTitleLinks, setAuthorLinks, setThumbs, setStats, setReadersWithNote,
};

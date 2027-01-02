/* global ePub, marked, DOMPurify, extractContext */
const $ = (sel) => document.querySelector(sel);
const BOOK_EXT = /\.(epub|pdf|mobi|azw|azw3|azw4|prc|kfx|fb2|docx|rtf|odt|txt|htmlz|lit|pdb)$/i;

const THEMES = {
  light: { body: { background: "#ffffff", color: "#1d1d1f" } },
  sepia: { body: { background: "#f6efe0", color: "#3b2f1e" } },
  dark: { body: { background: "#1e1e20", color: "#dcdcdc" }, a: { color: "#8ab4f8" } },
};
// Turn 9 on a phone, turn 10 on a computer (Claude Design, 2026-11-02): paper, ink and ochre like Мої книжки; the
// book text in the dark theme a little dimmer than the interface. Selection and the passage open in a sheet or the
// panel get the design's colours.
const THEMES_PHONE = {
  light: { body: { background: "#f7f4ee", color: "#1b1a17" }, "::selection": { background: "#e9d3a3" } },
  sepia: { body: { background: "#f2e8d5", color: "#3a3024" }, "::selection": { background: "#e3cc9c" } },
  dark: { body: { background: "#1a1916", color: "#d9d2c5" }, a: { color: "#d9a35a" }, "::selection": { background: "#5a4526" } },
};
const DARK_QUERY = window.matchMedia("(prefers-color-scheme: dark)");
const resolvedTheme = () => {
  const theme = settings?.theme || "auto";
  return theme === "auto" ? (DARK_QUERY.matches ? "dark" : "light") : THEMES[theme] ? theme : "light";
};
const themeCss = (name) =>
  Object.entries(THEMES_PHONE[name])
    .map(([sel, rules]) => `${sel}{${Object.entries(rules).map(([k, v]) => `${k}:${v}`).join(";")}}`)
    .join("\n") +
  // The page itself is the theme's in every theme (Max 2026-12-30: a Calibre book with «.calibre { background: white;
  // color: black }» on its body stayed white in the dark and in sepia; a class beats our plain «body»).
  `\nhtml:root,html:root body{background:${THEMES_PHONE[name].body.background}!important}\nhtml:root body{color:${THEMES_PHONE[name].body.color}!important}` +
  // In the dark theme a book's own text and box colours give way (Max 2026-11-27, bot №73: a book that sets
  // «color: black» on its paragraphs was black on the dark page); links keep the theme's colour.
  (name === "dark" ? `\nbody *{color:inherit!important;background-color:transparent!important}\nbody a,body a *{color:${THEMES_PHONE.dark.a.color}!important}` : "");

function applyTheme() {
  document.body.dataset.theme = resolvedTheme();
  // The app's status bar follows the reader's theme, not the phone's (Max 2026-11-27, bot №77: white icons over the
  // light page on a phone in dark mode). Shells before this ignore the message.
  try { window.ReactNativeWebView?.postMessage(JSON.stringify({ type: "theme", dark: resolvedTheme() === "dark" })); } catch {}
  rendition?.getContents().forEach(styleContents);
}
const FONTS = {
  literata: "'Literata Variable', Literata, Georgia, serif",
  georgia: "Georgia, 'Iowan Old Style', serif",
  publisher: null, // keep the book's own fonts
};
const FONT_CSS = ["wght.css", "wght-italic.css"].map(
  (f) => new URL(`../../node_modules/@fontsource-variable/literata/${f}`, location.href).href
);
// Book text a bit larger than browser default, closer to the Kindle apps at 100%: 19px on a phone, 21px on a
// computer (turn 10).
const BASE_SCALE = matchMedia("(max-width: 760px)").matches ? 1.2 : 1.3125;
// The passage whose explanation is open in the sheet or the panel (turns 9, 10): a see-through ochre over the text.
const highlightStyle = () =>
  document.body.dataset.theme === "dark" ? { fill: "#d9a35a", "fill-opacity": "0.24" } : { fill: "#cd9646", "fill-opacity": "0.3" };

// epub.js draws a mark from range.getClientRects(), which also gives the box of every block the range covers whole:
// over verse with hanging lines that box filled the gaps and the indents, and the lines over it came out twice as
// dark. Marks are drawn instead from the text alone: one rect per line, touching the next line, never overlapping.
// Patched once on the marks' shared prototype, as soon as the first mark exists (marks-pane is not exported).
let evenMarksDone = false;
function evenMarks() {
  if (evenMarksDone || !rendition) return;
  const views = rendition.views();
  const all = views?.all ? views.all() : views || [];
  let mark = null;
  for (const v of all) mark ||= Object.values(v.highlights || {})[0]?.mark || Object.values(v.underlines || {})[0]?.mark;
  if (!mark) return;
  let proto = Object.getPrototypeOf(mark);
  while (proto && !Object.prototype.hasOwnProperty.call(proto, "filteredRanges")) proto = Object.getPrototypeOf(proto);
  if (!proto) return;
  const original = proto.filteredRanges;
  proto.filteredRanges = function () {
    try {
      const lines = markLines(this.range, true);
      if (lines.length) return lines;
    } catch {
      /* fall back to epub.js's own boxes */
    }
    return original.call(this);
  };
  evenMarksDone = true;
  for (const v of all) v.pane?.render();
}
function markLines(range, closeGaps) {
  const doc = range.startContainer.ownerDocument;
  const boxes = [];
  const take = (r) => {
    for (const b of r.getClientRects()) if (b.width > 0.5 && b.height > 0.5) boxes.push({ l: b.left, t: b.top, r: b.right, b: b.bottom });
  };
  const root = range.commonAncestorContainer;
  if (root.nodeType === 3) take(range);
  else {
    const walk = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!range.intersectsNode(n)) {
        if (range.comparePoint(n, 0) > 0) break;
        continue;
      }
      if (!n.nodeValue.trim()) continue;
      const r = doc.createRange();
      r.selectNodeContents(n);
      if (n === range.startContainer) r.setStart(n, range.startOffset);
      if (n === range.endContainer) r.setEnd(n, range.endOffset);
      take(r);
    }
  }
  // Pieces on one line (same height, close side by side, so not across a column gap) become one rect.
  boxes.sort((a, b) => a.t - b.t || a.l - b.l);
  const lines = [];
  for (const x of boxes) {
    const h = x.b - x.t;
    const line = lines.find((y) => Math.min(y.b, x.b) - Math.max(y.t, x.t) > 0.5 * Math.min(h, y.b - y.t) && Math.max(x.l - y.r, y.l - x.r) < 1.5 * h);
    if (!line) lines.push({ ...x });
    else Object.assign(line, { l: Math.min(line.l, x.l), t: Math.min(line.t, x.t), r: Math.max(line.r, x.r), b: Math.max(line.b, x.b) });
  }
  // A narrow gap to the line below closes halfway from each side, so a passage reads as one even shape.
  if (closeGaps)
    for (const a of lines) {
      let below = null;
      for (const b of lines) if (b !== a && b.t >= a.b - 1 && Math.min(a.r, b.r) > Math.max(a.l, b.l) && (!below || b.t < below.t)) below = b;
      const gap = below ? below.t - a.b : 0;
      if (gap > 0 && gap < 0.8 * Math.min(a.b - a.t, below.b - below.t)) a.b = below.t = a.b + gap / 2;
    }
  return lines.map((x) => ({ left: x.l, top: x.t, width: x.r - x.l, height: x.b - x.t }));
}

// The explanations panel opens with the first explanation (a sheet on a phone, the right panel on a computer).
document.body.classList.add("panel-hidden");
let touchStart = null;
const PHONE = matchMedia("(max-width: 760px)");
// Touch screens wider than a phone (iPad): desktop layout, but finger-sized controls and the
// selection bar at the bottom, clear of the system Copy / Translate menu.
const TOUCH = matchMedia("(pointer: coarse)");
document.documentElement.classList.toggle("touch", TOUCH.matches);
TOUCH.addEventListener("change", () => document.documentElement.classList.toggle("touch", TOUCH.matches));
// iPad held upright: the panel would squeeze the book into a narrow column, so it waits for the first explanation.
if (TOUCH.matches && matchMedia("(orientation: portrait)").matches) document.body.classList.add("panel-hidden");
// Inside the iPhone app (app/App.js adds ChytaiApp to the user agent) rather than Safari.
const IN_APP = /ChytaiApp/.test(navigator.userAgent);
document.documentElement.classList.toggle("in-app", IN_APP);
let settings = {};
let settingsReady = null; // set at the bottom once the wiring is done
let book = null;
let rendition = null;
let pdfView = null; // set instead of book/rendition when a PDF is open
let current = null; // { path, title, author }

// A saved place can point past the end of its text (the book's file changed, another edition): epub.js threw
// inside display() and left the book blank (an error of 2026-11-14). Such a place now falls back to the start
// of the paragraph it names.
if (window.ePub?.CFI) {
  const toRange = ePub.CFI.prototype.toRange;
  ePub.CFI.prototype.toRange = function (doc, ignoreClass) {
    try {
      return toRange.call(this, doc, ignoreClass);
    } catch {
      const near = new ePub.CFI(this.toString());
      for (const part of [near.path, near.start, near.end]) if (part?.terminal) part.terminal.offset = null;
      try {
        return toRange.call(near, doc, ignoreClass);
      } catch {
        return null;
      }
    }
  };
}

// Hyphens in words with a stress mark (Max 2026-11-20, a hole in the middle of a justified line in «Чорна рада»):
// the browser's hyphenation gives up on a word with U+0301 («літопи́сами»), so such a word never broke and the line
// before it stretched. Each one gets soft hyphens where the same word without the mark breaks (the browser itself
// says where: `breaksOf` lays the bare word out in a 1 px column). Characters put into the text would move every
// place, note and explanation after them in that paragraph, so the CFI code below leaves them out both ways: a soft
// hyphen in a word with a stress mark is not counted (`shyOrig` / `shyMod`).
const STRESSED = /[̀́]/;
const STRESS_WORD = /[\p{L}\p{M}­]+/gu;
const shyBreaks = new Map(); // lang|bare word -> break positions
let shyProbe = null;
function breaksOf(bare, lang) {
  const key = `${lang}|${bare}`;
  if (shyBreaks.has(key)) return shyBreaks.get(key);
  if (!shyProbe) {
    shyProbe = document.createElement("div");
    shyProbe.setAttribute("aria-hidden", "true");
    shyProbe.style.cssText = "position:absolute;left:-9999px;top:0;visibility:hidden;font:16px serif;white-space:normal;word-break:normal;overflow-wrap:normal;hyphens:auto;-webkit-hyphens:auto";
    document.body.append(shyProbe);
  }
  // The column is made just wide enough for the first k letters and a hyphen: the browser breaks there only when
  // it may hyphenate there, else earlier or not at all. Where it broke is read from the first line's width (the box
  // of the letter right after a break is reported on the line before it, so letters' own boxes would mislead).
  shyProbe.lang = lang;
  shyProbe.style.width = "10000px";
  shyProbe.textContent = `${bare}-`;
  const text = shyProbe.firstChild;
  const r = document.createRange();
  const widths = [];
  for (let k = 0; k <= bare.length + 1; k++) r.setStart(text, 0), r.setEnd(text, k), widths.push(r.getBoundingClientRect().width);
  const hyphen = widths[bare.length + 1] - widths[bare.length];
  text.data = bare;
  const out = [];
  for (let k = 2; k <= bare.length - 2; k++) {
    shyProbe.style.width = `${widths[k] + hyphen + 0.4 * (widths[k + 1] - widths[k])}px`;
    r.setStart(text, 0);
    r.setEnd(text, bare.length);
    const lines = [...r.getClientRects()].filter((x) => x.width > 0);
    if (lines.length < 2) continue;
    // Chromium gives the hyphen its own box; a browser that doesn't counts it in the first line.
    const own = lines.some((x) => Math.abs(x.width - hyphen) < 0.3);
    if (Math.abs(lines[0].width - (own ? 0 : hyphen) - widths[k]) < 0.5) out.push(k);
  }
  if (shyBreaks.size > 10000) shyBreaks.clear();
  shyBreaks.set(key, out);
  return out;
}
// Words of a Ukrainian book typed with a Latin letter or two (Max 2026-11-23, bot №46–47, «Бойня номер п'ять»:
// «прозрiнь» with a Latin i, «кóпнувши» with a Latin ó for the stress) or with a letter's own mark apart (NFD «й»)
// never broke on Android either: its hyphenation gives up on a letter outside its alphabet. They get soft hyphens the
// same way, from the word with Cyrillic look-alikes. Unlike the stressed ones, these are known by where they were
// put: only in a chapter with no soft hyphen of its own, marked `data-shy-odd` (a book's own soft hyphens stay text).
const CYR_ALL = /[\u0400-\u04FF]/g;
const LAT_ALL = /[A-Za-z\u00C0-\u024F]/g;
const LAT = /[A-Za-z\u00C0-\u024F]/;
const ODD_NEAR = /[\u0400-\u04FF][A-Za-z\u00C0-\u024F\u0302-\u036F]|[A-Za-z\u00C0-\u024F][\u0400-\u04FF]/;
const LOOK = { a: "а", e: "е", i: "і", o: "о", p: "р", c: "с", x: "х", y: "у", k: "к", A: "А", B: "В", C: "С", E: "Е", H: "Н", I: "І", K: "К", M: "М", O: "О", P: "Р", T: "Т", X: "Х", Y: "У", "á": "а", "é": "е", "í": "і", "ó": "о", "ý": "у", "ï": "ї", "Á": "А", "É": "Е", "Í": "І", "Ó": "О", "Ý": "У", "Ï": "Ї" };
const isMark = (c) => /\p{M}/u.test(c);
// Words joined by a no-break space («руки в\u00A0найбруднішому», «Mr.\u00A0Smith») never broke either (Max 2026-12-16,
// a hole before «руки» in Twain's «Янкі»): Chromium hyphenates what lies between two break points as one word, and
// Android's and Linux's hyphenation give up on a word with a no-break space in it. Such words get soft hyphens too,
// the same way and on the same terms as the odd ones (only in a chapter with no soft hyphen of its own).
const GLUE = /[\u00A0\u202F\u2007]/;
const CHUNK = /[^ \t\n\r\f]+/g; // what the line breaker keeps together: no-break spaces don't split it
const LETTERS = /^\p{L}+$/u;
// The word as a hyphenation dictionary knows it, and the index in w where each of its letters starts; null when
// there is nothing to help (a Latin word, a letter with no Cyrillic look-alike). A word with a stress mark the old
// way: only the stress marks go.
function plainWord(w, stressed) {
  const old = () => {
    const base = [];
    for (let i = 0; i < w.length; i++) if (!STRESSED.test(w[i])) base.push(i);
    return { bare: base.map((i) => w[i]).join(""), base };
  };
  if ((w.match(LAT_ALL) || []).length >= (w.match(CYR_ALL) || []).length) return stressed ? old() : null;
  let bare = "";
  const base = [];
  for (let i = 0; i < w.length; i++) {
    if (isMark(w[i])) continue;
    let c = w[i];
    if (LAT.test(c)) {
      if (!LOOK[c]) return stressed ? old() : null;
      c = LOOK[c];
    }
    let marks = "";
    for (let j = i + 1; j < w.length && isMark(w[j]); j++) if (!STRESSED.test(w[j])) marks += w[j];
    const one = (c + marks).normalize("NFC");
    bare += one.length === 1 ? one : c;
    base.push(i);
  }
  return { bare, base };
}
// An English book set with a no-break space after every article («the\u00A0preparations», «a\u00A0fox»; Max 2026-12-23,
// bot №6, «The Little Prince»): the joined pair went to the next line whole and left a hole. Between two Latin words
// it becomes a plain space (one character for one, so no place moves); «Mr.\u00A0Smith», «10\u00A0km» and Ukrainian
// text keep theirs.
const LATIN_GLUE = /(?<=[A-Za-z\u00C0-\u024F])\u00A0(?=[A-Za-z\u00C0-\u024F])/g;
function looseLatin(doc) {
  if (!doc?.body?.textContent.includes("\u00A0")) return;
  const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode;
    const data = node.data.replace(LATIN_GLUE, " ");
    if (data !== node.data) node.data = data;
  }
}
function shyStressed(doc) {
  const body = doc?.body;
  const all = body?.textContent || "";
  // Odd and joined words only where the chapter has no soft hyphen of its own: then every one in it is ours (shyAt).
  const oddOk = !all.includes("­");
  const needs = (t) => STRESSED.test(t) || (oddOk && (ODD_NEAR.test(t) || GLUE.test(t)));
  if (!body || !needs(all)) return;
  const walk = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walk.nextNode()) texts.push(walk.currentNode);
  // A word in its own element right by a no-break space («<i>Лондона</i>\u00A0я») is joined as well.
  const edge = (k, at) => oddOk && GLUE.test(texts[k]?.data.at(at) || "");
  let odd = false;
  texts.forEach((node, k) => {
    const before = edge(k - 1, -1), after = edge(k + 1, 0);
    if (!needs(node.data) && !before && !after) return;
    const el = node.parentElement?.closest("[lang], [xml\\:lang]") || doc.documentElement;
    const lang = el.getAttribute("lang") || el.getAttribute("xml:lang") || "uk";
    const word = (w, glued) => {
      if (w.includes("­")) return w;
      const stressed = STRESSED.test(w);
      const oddWord = oddOk && ODD_NEAR.test(w);
      if (!stressed && !oddWord && !(glued && w.length >= 5)) return w;
      // A joined word that is neither odd nor stressed goes to the probe as it is (a Latin one too).
      const plain = plainWord(w, stressed) || (glued && !stressed && LETTERS.test(w) ? { bare: w, base: [...w.keys()] } : null);
      if (!plain) return w;
      const cuts = breaksOf(plain.bare, lang).map((k) => plain.base[k]).filter((i) => i > 0);
      if (cuts.length && !stressed) odd = true;
      let out = "", from = 0;
      for (const i of cuts) (out += w.slice(from, i) + "­"), (from = i);
      return out + w.slice(from);
    };
    const text = node.data;
    const data = text.replace(CHUNK, (chunk, at) => {
      // A long run of joined words is a file with no-break spaces for every space: left as it was.
      const glued = oddOk && chunk.length <= 60 && (GLUE.test(chunk) || (at === 0 && before) || (at + chunk.length === text.length && after));
      return chunk.replace(STRESS_WORD, (w) => word(w, glued));
    });
    if (data !== text) node.data = data;
  });
  // An attribute moves no place (a CFI counts elements and letters), and it goes with the chapter into the page.
  if (odd) doc.documentElement.setAttribute("data-shy-odd", "");
}
// A Ukrainian text in a book that calls itself Russian (or something else): the browser hyphenated it with that
// language's rules and gave up on every word with і/ї/є (Max 2026-11-27, bot №76, №80: «безперспективність», «відмовився»
// never broke), and «Переклад» showed for its words (№75). Such a chapter is marked Ukrainian; an attribute moves no
// place. `bookUk` tells isUkrainian.
let bookUk = false;
function ukLang(doc) {
  const root = doc?.documentElement;
  const text = (doc?.body?.textContent || "").slice(0, 20000);
  const uk = (text.match(/[іїєґ]/gi) || []).length;
  if (uk < 5 || uk < 3 * (text.match(/[ыэъё]/gi) || []).length) return;
  bookUk = true;
  for (const el of [root, ...doc.querySelectorAll("[lang], [xml\\:lang]")]) {
    for (const a of ["lang", "xml:lang"]) {
      const v = el.getAttribute(a);
      if (el === root ? !/^uk/i.test(v || "") : v && /^ru/i.test(v)) el.setAttribute(a, "uk");
    }
  }
}
// Positions in a text node of the soft hyphens shyStressed put in. A chapter marked `data-shy-odd` had none of its
// own, so every one there is ours; elsewhere only those in a word with a stress mark.
function shyAt(node) {
  const text = node.data;
  const at = [];
  if (!text.includes("­")) return at;
  if (node.ownerDocument?.documentElement?.hasAttribute("data-shy-odd")) {
    for (let i = 0; i < text.length; i++) if (text[i] === "­") at.push(i);
    return at;
  }
  if (!STRESSED.test(text)) return at;
  for (const m of text.matchAll(STRESS_WORD)) {
    if (!STRESSED.test(m[0])) continue;
    for (let i = 0; i < m[0].length; i++) if (m[0][i] === "­") at.push(m.index + i);
  }
  return at;
}
const shyOrig = (node, offset) => (node?.nodeType === 3 && offset > 0 ? offset - shyAt(node).filter((i) => i < offset).length : offset);
function shyMod(node, offset) {
  if (node?.nodeType !== 3 || offset == null) return offset;
  let m = offset;
  for (const i of shyAt(node)) if (i < m) m++;
  return Math.min(m, node.data.length);
}
if (window.ePub?.CFI) {
  const proto = ePub.CFI.prototype;
  const pathTo = proto.pathTo;
  proto.pathTo = function (node, offset, ignoreClass) {
    return pathTo.call(this, node, offset != null && offset >= 0 ? shyOrig(node, offset) : offset, ignoreClass);
  };
  const toRange = proto.toRange;
  proto.toRange = function (doc, ignoreClass) {
    const range = toRange.call(this, doc, ignoreClass);
    if (!range) return range;
    const [sc, so, ec, eo] = [range.startContainer, range.startOffset, range.endContainer, range.endOffset];
    const s = shyMod(sc, so), e = shyMod(ec, eo);
    if (e !== eo) range.setEnd(ec, e);
    if (s !== so) range.setStart(sc, s);
    return range;
  };
}

// Books a publisher lets us show only in the app: while one is on screen, the app blocks screenshots
// and screen recording (app/App.js: FLAG_SECURE on Android, a blank capture on iOS). Off on the home
// screen, so a reader can still screenshot the library or a list.
let appProtected = false;
let bookShown = false; // current is kept after closeBook(), so this says whether it is on screen
function syncAppProtection() {
  const on = bookShown && (settings.protectedBooks || []).includes(current.path) && !document.body.classList.contains("library-open");
  if (!IN_APP || on === appProtected) return;
  appProtected = on;
  try { window.ReactNativeWebView?.postMessage(JSON.stringify({ type: "protect", on })); } catch {}
}
new MutationObserver(syncAppProtection).observe(document.body, { attributes: true, attributeFilter: ["class"] });
// The book loaded now, for the page's note of itself (web-bridge.js life): reopened after the phone unloads the page.
window.readerNow = () => (current && (rendition || pdfView) && !current.preview ? { path: current.path, pdf: !!current.pdf } : null);
// Leaving the reader page (login, a site page) must not leave the block on behind it.
addEventListener("pagehide", () => {
  bookShown = false;
  syncAppProtection();
});
let pendingSelection = null; // last selection, for the floating toolbar
let reqCounter = 0;
const conversations = new Map(); // request id -> conversation state

// ---------- Settings ----------

async function loadSettings() {
  settings = await window.reader.getSettings();
  document.body.dataset.margins = settings.margins || "normal";
  applyTheme();
  window.Listen?.car();
}

function openSettings() {
  $("#set-theme").value = settings.theme || "auto";
  drawModelSet();
  $("#set-language").value = settings.language;
  $("#del-no").onclick();
  drawListenSet();
  showVersion();
  $("#settings").showModal();
}

// «Модель для пояснень»: Max picks every reader's model; a reader sees that one alone. «Вимкнено» is only one's own.
function drawModelSet() {
  const sel = $("#set-model");
  const now = [...sel.options].find((o) => o.value === settings.model);
  if (!settings.owner) for (const o of sel.options) o.hidden = o.disabled = o !== now && o.value !== "off";
  if (!settings.owner && now) now.textContent = now.textContent.split(",")[0]; // the fast mode is only Max's
  sel.value = AiConsent.off() ? "off" : settings.model;
}

// «Озвучка» (listen.js, server/voices.js): one list «модель · голос», the reader's own key's first. The key goes to the
// server at once and never comes back; the voice is kept with «Зберегти».
function drawListenSet() {
  const l = settings.listen;
  $("#set-listen").hidden = !l;
  if (!l) return;
  const group = (name, list) => {
    const g = Object.assign(document.createElement("optgroup"), { label: name });
    g.append(...list.map((v) => new Option(v.label, v.id)));
    return g;
  };
  const own = l.voices.filter((v) => v.own);
  const ours = l.voices.filter((v) => !v.own);
  $("#set-voice").replaceChildren(...(own.length ? [group(`Ваш ключ ${l.key}`, own), group("Від Chytai", ours)] : ours.map((v) => new Option(v.label, v.id))));
  $("#set-voice").append(new Option("Вимкнено", "off"));
  $("#set-voice").value = l.voice;
  $("#set-voice").onchange = () => {
    const off = $("#set-voice").value === "off"; // no headphones in the book (Max 2027-01-01)
    $("#set-key-add").hidden = off || !!l.key;
    if (off) return ($("#set-voice-note").textContent = "");
    $("#set-voice-note").textContent = own.some((v) => v.id === $("#set-voice").value) ? "Без ліміту, за ваш рахунок." : `${l.hour ? "Година" : "30 хвилин"} на день. Англійські книжки читає Джеймс.`;
  };
  $("#set-voice").onchange();
  $("#set-key").value = "";
  $("#set-key-err").textContent = "";
  $("#set-key-has").hidden = !l.key;
  $("#set-key-name").textContent = l.key ? `Ваш ключ ${l.key} додано.` : "";
}
async function sendListenKey(key) {
  const go = $("#set-key-go");
  go.disabled = true;
  go.textContent = "Перевіряю…";
  $("#set-key-err").textContent = "";
  try {
    const res = await fetch("/api/listen/key", { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
    const j = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(j?.error || "Не вдалося зберегти. Спробуйте ще раз."), { said: true });
    settings.listen = j;
    drawListenSet();
    if (key && $("#set-voice").value === "off") ($("#set-voice").selectedIndex = 0), $("#set-voice").onchange(); // off until now: the first voice, kept with «Зберегти»
    return true;
  } catch (err) {
    $("#set-key-err").textContent = err.said ? err.message : "Немає з'єднання. Спробуйте ще раз.";
    return false;
  } finally {
    go.disabled = false;
    go.textContent = "Додати";
  }
}
$("#set-key-go").onclick = () => ($("#set-key").value.trim() ? sendListenKey($("#set-key").value.trim()) : $("#set-key").focus());
$("#set-key").onkeydown = (e) => e.key === "Enter" && (e.preventDefault(), $("#set-key-go").click());
$("#set-key-drop").onclick = () => sendListenKey("");
// «Зберегти» with a key typed in and not added yet: added first, and the dialog stays when it doesn't work.
$("#settings-save").addEventListener("click", async (e) => {
  const key = !$("#set-listen").hidden && $("#set-key").value.trim();
  if (!key) return;
  e.preventDefault();
  if (await sendListenKey(key)) $("#settings").close("save");
});

// ---------- A new version of the reader (Max 2026-11-20: «щоб не перезапускати навмання») ----------
// web-bridge.js keeps the new version on the device and offers it here: «Нова версія Читалки · Оновити» on Мої книжки
// once it waits, and in the settings «Версія від …» with «Оновити», which asks the server first.
const readerUpdate = window.chytaiUpdate;
const builtText = (v) => (v?.built ? new Date(v.built).toLocaleString("uk-UA", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "");
async function showVersion() {
  if (!readerUpdate) return;
  $("#set-update").disabled = false;
  if (readerUpdate.ready()) return ($("#set-version").textContent = "Є нова версія");
  const when = builtText(await readerUpdate.version());
  $("#set-version").textContent = when ? `Версія від ${when}` : "Версія Читалки";
}
function applyUpdate(where) {
  $(where).textContent = "Оновлюю…";
  if (!readerUpdate.apply()) $(where).textContent = "Не вдалося, спробуйте ще";
}
if (readerUpdate) {
  const offer = () => {
    if (!readerUpdate.ready() || document.body.classList.contains("update-ready")) return;
    document.body.classList.add("update-ready");
    window.ReadingTime?.count?.("update-shown");
  };
  document.addEventListener("chytai:update", offer);
  offer();
  for (const btn of document.querySelectorAll(".r-upd"))
    btn.onclick = () => {
      btn.disabled = true;
      btn.textContent = "Оновлюю…";
      if (!readerUpdate.apply()) btn.textContent = "Не вдалося";
    };
  $("#set-update").onclick = async () => {
    const btn = $("#set-update");
    btn.disabled = true;
    if (!readerUpdate.ready()) $("#set-version").textContent = "Шукаю нову версію…";
    const got = await readerUpdate.check();
    if (got === "ready") return applyUpdate("#set-version");
    $("#set-version").textContent = got === "offline" ? "Немає з'єднання, спробуйте пізніше" : "У вас найновіша версія";
    setTimeout(() => $("#settings").open && showVersion(), 4000);
  };
}

$("#settings").addEventListener("close", async () => {
  if ($("#settings").returnValue !== "save") return;
  const patch = {
    theme: $("#set-theme").value,
    ...($("#set-model").value !== "off" ? { model: $("#set-model").value } : {}),
    language: $("#set-language").value.trim() || "українська",
  };
  if (settings.listen && $("#set-voice").value !== settings.listen.voice) patch.listenVoice = $("#set-voice").value;
  if (($("#set-model").value === "off") !== AiConsent.off()) patch.aiConsent = AiConsent.off() ? "yes" : "no";
  settings = await window.reader.setSettings(patch);
  applyTheme();
  if (patch.listenVoice === "off") window.Listen?.stop();
  window.Listen?.offer();
});
$("#btn-logout").onclick = () => window.reader.logout?.();
$("#del-ask").onclick = () => (($("#del-confirm").hidden = false), ($("#del-ask").hidden = true), $("#del-go").focus());
$("#del-no").onclick = () => (($("#del-confirm").hidden = true), ($("#del-ask").hidden = false), ($("#del-err").textContent = ""));
$("#del-go").onclick = async () => {
  $("#del-go").disabled = true;
  $("#del-err").textContent = "";
  try {
    await window.reader.deleteAccount();
    location.replace("/login");
  } catch (err) {
    $("#del-err").textContent = err instanceof TypeError ? "Немає з'єднання. Спробуйте ще раз." : err.message;
    $("#del-go").disabled = false;
  }
};

// ---------- «Пояснення від Claude»: the reader's word before anything goes to Claude (App Store 5.1.2(i)) ----------
// The phone app asks once, on the first screen; a "no" stops every way to Claude on the server (aiOff) until the
// reader turns it on in the settings or answers the question again by asking for an explanation (`ensure`).
const AiConsent = (window.AiConsent = (() => {
  const box = $("#ai-consent");
  let waiting = null; // the question on screen: its promise, so two askers share one answer
  const off = () => !settings.guest && ["ask", "no"].includes(settings.aiConsent);
  function ask() {
    return (waiting ??= new Promise((resolve) => {
      let yes = false;
      // Closed any other way (a sheet swiped down): no answer, nothing is sent, and it is asked again.
      box.onclose = () => ((waiting = null), resolve(yes));
      const answer = async (v) => {
        for (const b of box.querySelectorAll("button")) b.disabled = true;
        $("#aic-err").textContent = "";
        try {
          settings = await window.reader.setSettings({ aiConsent: v });
        } catch {
          $("#aic-err").textContent = "Не вдалося зберегти. Спробуйте ще раз.";
          return;
        } finally {
          for (const b of box.querySelectorAll("button")) b.disabled = false;
        }
        yes = v === "yes";
        box.close();
      };
      $("#aic-yes").onclick = () => answer("yes");
      $("#aic-no").onclick = () => answer("no");
      box.oncancel = (e) => e.preventDefault(); // Esc is not an answer
      $("#aic-err").textContent = "";
      box.showModal();
    }));
  }
  return {
    off,
    ensure: async () => !off() || ask(),
    // At the start: an app that never asked marks the account first, so the server waits for the answer too.
    async start() {
      if (settings.guest || !(settings.aiConsent === "ask" || (IN_APP && !settings.aiConsent))) return;
      if (!settings.aiConsent) settings = await window.reader.setSettings({ aiConsent: "ask" }).catch(() => settings);
      ask();
    },
  };
})());

// «Поскаржитися» under an answer from Claude: Google Play wants such a report inside the app (AI-Generated Content
// policy), so only the Android app has it. A second tap sends the passage, the questions and the answers to Max
// (POST /api/ai-report). One listener for both kinds of cards: an e-book's (.card) and a paper book's (.pp-chat).
const ANDROID_APP = IN_APP && /Android/.test(navigator.userAgent);
function aiReportButton(cls) {
  return ANDROID_APP ? `<button type="button" class="${cls} ai-report">Поскаржитися</button>` : "";
}
if (ANDROID_APP) document.addEventListener("click", async (e) => {
  const btn = e.target.closest?.(".ai-report");
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  if (!btn.dataset.sure) {
    btn.dataset.sure = "1";
    btn.textContent = "Надіслати скаргу?";
    return;
  }
  const card = btn.closest(".card, .pp-chat");
  const text = (sel) => [...card.querySelectorAll(sel)].map((el) => el.innerText.trim()).filter(Boolean).join("\n\n");
  btn.disabled = true;
  try {
    const res = await fetch("/api/ai-report", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quote: text(".quote, .pp-chat-q"), question: text(".question, .pp-chat-fq"), answer: text(".answer") }),
    });
    if (!res.ok) throw new Error();
    btn.textContent = "Скаргу надіслано";
  } catch {
    btn.disabled = false;
    toast("Не вдалося надіслати. Спробуйте ще раз.");
  }
}, true);

$("#btn-search").onclick = () => window.BookSearch?.open();

// On a phone the book scrolls as one continuous column unless page turns were chosen in settings;
// on a computer it turns pages unless continuous scrolling was chosen.
// An open book stays as it was opened: a phone turned on its side is wider than PHONE, and the pages took the other mode's
// column (half of two pages on screen) while epub.js still turned them, or a scrolled text lost what keeps its place.
function wantScroll() {
  return PHONE.matches ? !settings.pageTaps : !!settings.deskScroll;
}
let openScroll = false; // how `rendition` was opened
function scrolled() {
  return rendition ? openScroll : wantScroll();
}

// Opens the current book again at the place we are reading, e.g. after switching scroll/pages.
async function reopenBook() {
  if (!current?.source || current.pdf) return;
  const latest = await window.reader.getSettings();
  openBook({ ...current.source, position: latest.positions[current.posKey] || null, reflowPosition: latest.positions[current.posKey] || null });
}

// A little tighter on a phone, where every line counts; 21/34 on a computer (turn 10).
// «Інтервал» in «Вигляд»: a number, 1,2–2,2 by 0,1 (Max 2026-12-08, «більш гнучкий вибір», like the font size).
// The three words of 2026-11-08 (tight, normal, loose) stay readable until the reader steps it.
const SPACING = { tight: [1.4, 1.45], normal: [1.6, 1.62], loose: [1.85, 1.9] };
function lineHeight() {
  if (typeof settings.spacing === "number") return settings.spacing;
  return (SPACING[settings.spacing] || SPACING.normal)[PHONE.matches ? 0 : 1];
}

// The text column on a computer (turn 10, «Колонка» in «Вигляд»): narrow, normal or wide.
const COLUMNS = { narrow: 560, normal: 640, wide: 760 };
function columnWidth() {
  return COLUMNS[settings.column] || COLUMNS.normal;
}

// Kindle-like typography: book font replaced, justified text with hyphenation, calm line spacing.
function typographyCss() {
  const family = FONTS[settings.font];
  const font = family
    ? `body, p, div, span, li, blockquote, a, em, i, b, strong, h1, h2, h3, h4, h5, h6 { font-family: ${family} !important; }`
    : "";
  return `${font}
    body { line-height: ${lineHeight()} !important; font-kerning: normal; text-rendering: optimizeLegibility;
      -webkit-font-smoothing: antialiased; font-optical-sizing: auto; }
    p, li, blockquote { line-height: inherit !important; }
    p { text-align: justify; hyphens: auto; -webkit-hyphens: auto; widows: 2; orphans: 2; }
    /* Chromium never hyphenates a paragraph's last word, so a long one left a hole in the line before it (Max
       2026-12-18, bot: «майже нещасною.»). An empty box after it makes it a word like any other. Zero size, no node
       (CFIs stay); not in an empty paragraph (it would get a line), a picture's or one with an explanation's block. */
    :where(p:not(:empty):not([data-pic-box]):not([data-ask]))::after { content: ""; display: inline-block; }
    h1, h2, h3 { line-height: 1.3 !important; hyphens: manual; }
    pre, code, kbd, samp { font-family: ui-monospace, Menlo, monospace !important; }
    /* epub.js pads a scrolled page by 1/12 of its width; use the same side space as page mode instead. */
    ${scrolled() ? "body { padding-left: 14px !important; padding-right: 14px !important; }" : ""}
    ${scrolled() && !PHONE.matches ? `body { max-width: ${columnWidth() + 28}px !important; margin-left: auto !important; margin-right: auto !important; }` : ""}`;
}

function styleContents(contents) {
  const doc = contents.document;
  FONT_CSS.forEach((href) => {
    if (!doc.querySelector(`link[href="${href}"]`)) {
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      doc.head.appendChild(link);
    }
  });
  let style = doc.getElementById("ai-reader-typography");
  if (!style) {
    style = doc.createElement("style");
    style.id = "ai-reader-typography";
    doc.head.appendChild(style);
  }
  style.textContent = typographyCss();
  // Scrolling, a few blank lines after the book's last one (Max 2026-12-24, bot №15: the rating screen came abrupt).
  // On the last block, not the body: epub.js measures a scrolled chapter by its content.
  if (scrolled() && !doc.documentElement.hasAttribute("data-pic-page") && contents.sectionIndex === (book?.spine?.length || 0) - 1) style.textContent += `\nbody > :last-child { padding-bottom: ${(4 * lineHeight()).toFixed(1)}em !important; }`;
  // The book's colours live in one element whose text is replaced on every switch. epub.js themes
  // kept a stylesheet per theme in the frame and re-filled the older one, so after light → dark →
  // light the dark sheet still came later and won: the page stayed black until the next chapter.
  let colors = doc.getElementById("chytai-theme");
  if (!colors) {
    colors = doc.createElement("style");
    colors.id = "chytai-theme";
    doc.head.appendChild(colors);
  }
  colors.textContent = themeCss(resolvedTheme()) + "\n" + askCss(resolvedTheme());
  window.Pics?.style(contents);
  if (!doc.documentElement.lang) doc.documentElement.lang = book?.packaging?.metadata?.language || "en";
}

function applyTypography(reflow) {
  if (!rendition) return;
  // The place first: read after the new look it was whatever text had come to the same height, pages away in a long chapter.
  const cfi = reflow && topCfi(locNow());
  rendition.getContents().forEach(styleContents);
  if (reflow && cfi) rendition.display(cfi);
}

// ---------- Book ----------

async function openBook(payload) {
  await settingsReady;
  $("#notice").classList.add("hidden");
  // Explanations belong to the book they were asked in; reopening the same book (PDF view switch) keeps them.
  if (payload.path !== current?.path) clearExplanations();
  closeBook();
  hideSelToolbar(true);
  $("#empty").classList.add("hidden");
  // A PDF is read as a book (Max, 2026-11-01: no «Оригінал PDF» switch any more). New uploads already come as
  // EPUB; an older PDF is converted here once and kept. A scan without text opens as pages.
  if (/\.pdf$/i.test(payload.name)) {
    const epub = await reflowPdf(payload);
    if (epub) return openEpub({ ...payload, data: epub, position: payload.reflowPosition }, { posKey: `${payload.path}#reflow`, source: payload });
    return openPdf(payload);
  }
  return openEpub(payload, { posKey: payload.path, source: payload });
}

// PDF -> EPUB in the renderer (pdf.js text), cached on disk by the main process.
async function reflowPdf(payload) {
  const PdfView = await waitForPdfModule();
  const cached = await window.reader.reflowGet(payload.path, PdfView.REFLOW_VERSION);
  if (cached) return cached;
  showNotice("Готую текст PDF для читання…", true);
  try {
    const epub = await PdfView.reflow(payload.data, (n, total) => showNotice(`Готую текст PDF для читання… ${n} / ${total}`, true));
    window.reader.reflowPut(payload.path, PdfView.REFLOW_VERSION, epub);
    $("#notice").classList.add("hidden");
    return epub;
  } catch (err) {
    const scan = err.message === "NO_TEXT";
    if (!scan) showNotice(`Не вдалося перетворити PDF на текст, відкриваю сторінки.\n${err.message}`, false);
    else $("#notice").classList.add("hidden");
    return null;
  }
}

async function openEpub(payload, { posKey, source }) {
  $("#viewer").classList.remove("hidden");
  $("#pdf-container").classList.add("hidden");

  // A publisher's book comes chapter by chapter from the server (payload.url), any other as a whole file.
  book = payload.url ? ePub(payload.url, { openAs: "directory" }) : ePub(payload.data);
  book.spine.hooks.content.register(stripScripts);
  // Our typography goes into the chapter before epub.js lays it out and finds the target page.
  // The rendition's content hook runs only after that, so a jump into the middle of a chapter (a
  // contents entry, a saved position) was measured in the book's own styles and landed elsewhere
  // once line height and font changed.
  book.spine.hooks.content.register((doc) => styleContents({ document: doc }));
  book.spine.hooks.content.register(ukLang);
  book.spine.hooks.content.register(looseLatin);
  book.spine.hooks.content.register(shyStressed);
  current = { path: payload.path, posKey, source, title: payload.name.replace(/\.[^.]+$/, ""), author: "", protected: !!payload.url, preview: !!payload.preview };
  bookShown = true;
  adoptFontSize();
  syncAppProtection();

  window.DeskRead?.layout(false); // the column and the spread for this mode, before the first layout
  readerMoved = { at: 0, input: 0, cfi: null };
  openScroll = wantScroll();
  rendition = book.renderTo("viewer", {
    width: "100%",
    height: "100%",
    // A computer turns a spread of two 440px pages, 96px apart, once the window has room for it (turn 10, 10k).
    ...(openScroll ? { flow: "scrolled", manager: "continuous" } : PHONE.matches ? { flow: "paginated", spread: "auto", minSpreadWidth: 960 } : { flow: "paginated", spread: "auto", minSpreadWidth: 1000, gap: 96 }),
    // WebKit (iOS Safari) does not run our touch/selection listeners inside an iframe sandboxed
    // without allow-scripts, so allow scripts and strip the book's own ones in stripScripts.
    allowScriptedContent: true,
  });
  // A place the book does not have (a link to a file outside its spine, a saved place from another edition of the
  // file) made epub.js reject display() with «No Section Found», and most calls (a link tap is epub.js's own) don't
  // wait for it: an unhandled error, and nothing else happened (Max's iPhone, 2026-11-11). Now such a jump just stays
  // put; display() answers false, so the opening can fall back to the start.
  const display = rendition.display.bind(rendition);
  rendition.display = (target) =>
    display(target).catch((err) => {
      if (!/No Section Found/.test(err?.message || "")) throw err;
      console.warn("no such place in the book", target);
      return false;
    });
  // A turn past the last page opens «Прочитано» (doneNext), whichever way it was asked for.
  const next = rendition.next.bind(rendition);
  rendition.next = (...args) => {
    const from = rendition.currentLocation?.()?.start?.cfi;
    const turned = next(...args);
    doneNext(from, turned);
    return turned;
  };
  keepQueue(rendition);
  followFontLoad(rendition);
  rendition.hooks.content.register(styleContents);
  // void: it gives back the chapter's request, and epub.js held its «rendered» (the notes' marks) until that was answered.
  rendition.hooks.content.register((contents) => window.Pics?.mark(contents));
  rendition.hooks.content.register(askBlocks);
  window.Gloss?.load(payload.path);
  window.Listen?.offer();
  window.Mentions?.load(payload.path);
  window.Readers?.load(payload.path, () => renderAbout());
  // Not rememberReturn itself: epub.js passes the link's href, and taken as the place to go back to it made «← Назад»
  // open the footnote again (from 2026-12-07 till Max's «Троянка», 2026-12-20).
  rendition.hooks.content.register((contents) => contents.on("linkClicked", () => rememberReturn()));
  if (current.protected) rendition.hooks.content.register(limitCopy);
  rendition.themes.fontSize(`${bookFontSize() * BASE_SCALE}%`);

  rendition.on("selected", onSelected);
  rendition.on("relocated", onRelocated);
  welcomeHintDue = welcomeHintFor() === payload.path;
  const addMark = rendition.annotations.add.bind(rendition.annotations);
  rendition.annotations.add = (...args) => {
    // One mark a passage and kind: epub.js keeps them by cfi + type, and a second one on the same passage (the
    // question's «st-hl», then the explanation's yellow) took the first one's place in its lists while its drawing
    // stayed on the page for good: two yellows over one passage (bot №11, 2026-12-11). The old one goes first.
    try {
      rendition.annotations.remove(args[1], args[0]);
    } catch {
      /* nothing there */
    }
    const out = addMark(...args);
    evenMarks();
    return out;
  };
  const r = rendition;
  rendition.on("rendered", (section, view) => {
    evenMarks();
    decorateNoteMarks();
    // A chapter scrolled or turned away from keeps its parsed document and its text in epub.js until the book
    // closes; a long read held every chapter passed (iPhone, 2026-11-17: the page killed while the phone was
    // locked). Let go with its frame; coming back parses it again, a few milliseconds.
    if (view && !view.unloads) {
      const destroy = view.destroy.bind(view);
      view.destroy = () => {
        const shown = view.displayed;
        if (view._height) view.tall = view._height;
        destroy();
        // Called for every chapter off screen after each scroll; one let go already stays as it is.
        if (shown) section?.unload?.();
      };
      // Shown again, a chapter is a third shorter for a frame or more, until its fonts are in: its box keeps the height
      // it had, else the text around it moved (and the box, now off screen, was dropped and shown over and over).
      const reframe = view.reframe.bind(view);
      view.reframe = (w, h) => reframe(w, Math.max(h || 0, view.tall || 0) || h);
      view.unloads = true;
      view.on("resized", () => keepAnchor(r));
    }
    watchShift(r, view);
    if (view?.tall) {
      const { contents } = view;
      setTimeout(() => {
        if (rendition !== r || !view.displayed || view.contents !== contents) return;
        view.tall = 0;
        view.expand();
      }, 1500);
    }
    keepAbove(r.manager);
    // The line at the top stays put when a chapter above changes height (keepAnchor).
    const box = r.manager?.container;
    if (box && !box.anchors) (box.anchors = true), box.addEventListener("scroll", () => noteAnchor(r), { passive: true });
  });
  rendition.on("keyup", onKey);
  rendition.hooks.content.register((contents) => contents.document.addEventListener("wheel", onWheel, { passive: true }));
  rendition.hooks.content.register((contents) => pullPast(contents.document));
  rendition.hooks.content.register((contents) => { for (const ev of INPUTS) contents.document.addEventListener(ev, noteInput, { passive: true }); });
  // Taps, keys and scrolls inside the book's frame are signs of reading too (reading-time.js).
  rendition.hooks.content.register((contents) => { for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) contents.document.addEventListener(ev, () => window.ReadingTime?.poke(), { passive: true }); });
  // Keys pressed while the page has focus reach only the book's frame; pass them on.
  rendition.on("keydown", (e) => window.Pics?.isOpen() || (window.DeskRead?.key(e), e.defaultPrevented || window.Shell?.key(e), window.DeskRead?.escFull(e)));
  window.DeskRead?.watchFrames(rendition);
  rendition.on("click", (e) => {
    // A click on a picture, a put-away explanation or a mentioned book; a touch tap comes through onTouchEnd.
    if (!TOUCH.matches && e.view?.getSelection()?.isCollapsed !== false) window.Pics?.tap(e.clientX, e.clientY, e.view?.document) || askTap(e.clientX, e.clientY, e.view?.document);
    // A plain click inside the page clears the selection. Touch taps are handled in onTouchEnd:
    // iOS Safari does not deliver clicks on plain text to the iframe's document listener.
    setTimeout(() => {
      const sel = rendition.getContents()[0]?.window.getSelection();
      if (!sel || sel.isCollapsed) hideSelToolbar();
    }, 0);
  });
  rendition.on("touchstart", (e) => (touchStart = { x: e.changedTouches[0].screenX, y: e.changedTouches[0].screenY, t: Date.now() }));
  rendition.on("touchend", onTouchEnd);
  // Touch taps that clear a selection send no click, so watch the selection itself: once it is gone,
  // its toolbar fades out instead of lingering over the page.
  rendition.hooks.content.register((contents) => {
    contents.document.addEventListener("selectionchange", () => {
      clearTimeout(selGoneTimer);
      selGoneTimer = setTimeout(() => {
        const sel = contents.window.getSelection();
        if (!sel || sel.isCollapsed) hideSelToolbar();
      }, 150);
    });
  });
  syncReading();

  // epub.js drops its views on a resize and shows the page again only once a location is known.
  // A resize while the first page is still loading (the library closing, the phone toolbar
  // hiding) therefore left a blank book; show the opening position again in that case.
  const mine = rendition;
  // Full screen on a computer comes as several resizes in a row: epub.js went back to the page's first words each
  // time, read off the page it had just laid out, and the place drifted, by a chapter at times (Max, 2026-11-17).
  // Every resize of one burst now goes back to where the reader was before it.
  let anchor = null;
  let resizedAt = 0;
  rendition.on("resized", () => {
    if (rendition !== mine) return;
    const now = Date.now();
    // Scroll mode: the first line on screen even when cut (topCfi, kept at the last relocation): epub.js's own start
    // skipped it, so every resize (the panel, the app back on screen) took the reader a line or two on (bot №6).
    const start = mine.location?.start?.cfi || null;
    // Page mode: the page that holds the place starts a little before it, so a phone turned on its side and back went a
    // page back each time. The first place stays while it is on the page shown.
    if (now - resizedAt > 1500 && !(anchor && !scrolled() && onPageNow(mine, anchor))) anchor = (start && placeTop?.cfi === start && placeTop.top) || start;
    resizedAt = now;
    if (!mine.location?.start) mine.display(payload.position || undefined);
    else if (anchor) mine.location.start.cfi = anchor; // epub.js shows location.start.cfi right after this event
  });

  // display() lays the page out again once the book's fonts are in (followFontLoad); the first layout
  // flashed for a moment before it (Max, 2026-11-02). The page shows when the second one is done, or
  // after a second and a half if the fonts are slow.
  const viewer = $("#viewer");
  viewer.style.opacity = "0";
  const reveal = () => (viewer.style.opacity = "");
  const revealLate = setTimeout(reveal, 1500);
  // The kept explanations first: their blocks are then in the text when it shows, not pushing it down after.
  const chats = askChats(payload.path);
  await chats.first;
  if (rendition !== mine) return clearTimeout(revealLate);
  try {
    if ((await rendition.display(payload.position || undefined)) === false && payload.position) await rendition.display();
  } finally {
    clearTimeout(revealLate);
    reveal();
  }
  // The reading area may have been measured before the layout settled (first load, toolbar
  // hiding on a phone); a re-measure now re-renders only if the size actually changed.
  requestAnimationFrame(resizeView);
  setTimeout(() => showOnScreen(mine), 2500); // and holdPlace does it as the place settles after a jump
  loadNotes();
  loadChats(chats);
  watchFirstPage();
  jumpIfPending();
  if (payload.from && rendition === mine) placeFromOther(payload.from.from, payload.from.back);

  const meta = await book.loaded.metadata;
  current.title = meta.title || current.title;
  current.author = meta.creator || "";
  current.meta = meta;
  $("#book-title").textContent = current.author ? `${current.title} · ${current.author}` : current.title;
  $("#running-head").textContent = current.title;
  document.title = current.title;
  window.PhoneRead?.bookOpened();
  // «Про книжку» is made when a book opens (Max 2026-11-20), so it is there when asked, and kept for offline.
  if (!current.preview && !current.protected && /\.epub$/i.test(current.path)) {
    const b = { path: current.path, title: current.title, authors: current.author ? [current.author] : [] };
    setTimeout(() => current?.path === b.path && window.reader.bookGuide?.(b), 4000);
  }

  const nav = await book.loaded.navigation;
  renderToc(nav.toc);
  $("#btn-toc").disabled = false;
  $("#btn-search").classList.remove("hidden");

  // Page-accurate progress needs the locations index; build it in the background.
  // The reader may close the book or open another before it is done: closing destroys this book's
  // locations under the running job (iPhone, «this._locations.length», 2026-11-12), so that failure
  // is expected, and the result must not touch the next book.
  const opened = book;
  if (!opened) return;
  ownToc(opened, nav.toc).then((toc) => {
    if (book !== opened || toc === nav.toc) return;
    opened.navigation.toc = toc; // the running head, «розділ N з M» and search results read it too
    renderToc(toc);
    if (opened.locationsReady) addTocPages(opened).then(() => window.PhoneRead?.ticks());
  }, () => {});
  opened.locations.generate(1600).then(() => {
    if (book !== opened) return;
    book.locationsReady = true; // before this, length() counts only the chapters done so far
    const location = locNow();
    updateProgress(location);
    if (current && location?.start) savePlace(location, topCfi(location));
    addTocPages(book).then(() => window.PhoneRead?.ticks());
    for (const conv of conversations.values()) convWhere(conv);
    // The notes' «стор. N» too (Max 2026-12-05: a panel drawn before the pages were counted had none), unless one is being typed in.
    if (!document.activeElement?.closest?.("#notes, #note-form")) renderNotes();
    // «Імена й поняття» in the contents: its page numbers (Max 2026-12-05: chapters showed till then).
    window.PhoneRead?.tocFollow?.(true);
  }, (err) => {
    if (book === opened) throw err;
  });
}

// epub.js does everything to a book in one queue, and «relocated» (the page number, the kept place) waits in it too. One
// task that never ends stops them all: the text scrolls on, «стор. 63» and the saved place stay where the book opened
// (Max 2026-12-31, bot №20/21, My Early Life: a big chapter loads long enough to be caught). Two ways into it: a
// scroll shows a chapter that is still loading once more, and the second loading takes the first one's answer away; a
// resize removes a chapter while it loads, and its answer never comes. So a chapter loading is loaded once, one removed
// answers with an error, and a jump cut short that way goes again. A resize in the middle of a jump keeps to where the jump
// goes (`going`), not to the page before it.
function keepQueue(r) {
  const goTo = r._display.bind(r);
  let going = null;
  const resized = r.onResized.bind(r);
  r.onResized = (size, cfi) => resized(size, cfi || going);
  r._display = (target) =>
    new Promise((ok, no) => {
      let left = 3;
      going = target || null;
      const end = (fn, x) => ((going = null), r.off("displayerror", failed), fn(x));
      const go = () => Promise.resolve(goTo(target)).then((x) => end(ok, x), (e) => end(no, e));
      const failed = (e) => (e?.removed && left-- && rendition === r ? go() : end(no, e));
      r.on("displayerror", failed);
      go();
    });
  r.on("attached", () => {
    const m = r.manager;
    // A jump goes where the chapter's frame already reaches: the frame is measured before our type is in it, half as wide as
    // it will be in a long chapter, and epub.js stopped at that width's last page (Max 2027-01-01, My Early Life: the
    // search panel closed at p. 95, the text came back at p. 67). So the frame takes its full size first.
    const moveTo = m.moveTo.bind(m);
    m.moveTo = (...args) => {
      for (const v of m.views.all()) if (v.contents) v.expand();
      moveTo(...args);
    };
    const create = m.createView.bind(m);
    m.createView = (...args) => {
      const view = create(...args);
      const display = view.display.bind(view);
      let loading = null;
      view.display = (request) => {
        if (view.displayed) return display(request);
        return (loading ??= new Promise((ok, no) => {
          view.removed = () => no(Object.assign(new Error("chapter removed while loading"), { removed: true }));
          display(request).then(ok, no);
        }).finally(() => (loading = view.removed = null)));
      };
      return view;
    };
    const drop = m.views.destroy.bind(m.views);
    m.views.destroy = (view) => {
      drop(view);
      view.removed?.();
    };
  });
}

// Literata may still be loading when a chapter appears: the target page is then found in a
// fallback font and drifts away once the real one arrives (first open, a slow phone connection).
// So every jump looks for its target again after the fonts are in, unless the reader has turned
// the page since. Wrapping display() also covers epub.js's own re-display after a resize.
function followFontLoad(r) {
  let seq = 0;
  const display = r.display.bind(r);
  r.display = async (target) => {
    const mine = ++seq;
    await display(target);
    if (target && scrolled()) holdPlace(r, target, () => mine === seq);
    const fonts = r.getContents().map((c) => c.document.fonts);
    if (!target || fonts.every((f) => f.status === "loaded")) return;
    // At most 3 s: a chapter's frame that scroll mode drops while its fonts load never gets its fonts.ready
    // (Chromium keeps a removed frame's promise pending), and the opening of the book waited for it for ever:
    // no contents, notes or page numbers («Одіссея» on Android, Max 2026-11-10).
    await Promise.race([Promise.all(fonts.map((f) => f.ready)), new Promise((ok) => setTimeout(ok, 3000))]);
    if (mine === seq && rendition === r) await display(target);
  };
  for (const turn of ["next", "prev"]) {
    const go = r[turn].bind(r);
    r[turn] = () => (seq++, go());
  }
}

// Scroll mode: after a jump epub.js puts the previous chapter above the target and keeps the
// place by scrolling down as much as that chapter grows while it lays out. In WebKit (the iPhone
// app) that did not hold: Chapter 7 from the contents ended up in the second half of Chapter 6.
// So after a jump keep the target at the top ourselves until the chapters around it have settled
// (no correction needed for a second and a half) or the reader scrolls.
// A wheel over the text happens inside the chapter's frame and never reaches the container, so it is seen through
// onWheel (wheelAt): before, the hold kept putting the place back for up to 10 s after a book opened and the wheel
// did nothing (Max 2026-11-17, desktop web).
function holdPlace(r, target, current) {
  const container = r.manager?.container;
  const section = book?.spine.get(target);
  if (!container || !section) return;
  let stopped = false;
  const stop = () => (stopped = true);
  const events = ["wheel", "touchstart", "mousedown", "keydown"];
  events.forEach((e) => container.addEventListener(e, stop, { passive: true }));
  ["touchstart", "keydown", "mousedown"].forEach((e) => r.on(e, stop));
  const start = Date.now();
  let moved = start;
  const tick = () => {
    const now = Date.now();
    if (wheelAt > start) stopped = true;
    if (stopped || !current() || rendition !== r || now - moved > 1500 || now - start > 10000) {
      events.forEach((e) => container.removeEventListener(e, stop));
      ["touchstart", "keydown", "mousedown"].forEach((e) => r.off(e, stop));
      if (!stopped && current()) showOnScreen(r);
      return;
    }
    const view = r.manager.views.find(section);
    if (view?.contents) {
      const inside = target.includes("#") || target.startsWith("epubcfi(") ? view.locationOf(target).top : 0;
      const top = Math.round(view.offset().top + inside);
      if (Math.abs(container.scrollTop - top) > 1) {
        container.scrollTop = top;
        moved = now;
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// Scroll mode: a chapter scrolled past keeps its empty box above the reader. epub.js took all but the last of them away
// 250 ms later and set scrollTop back by their height; on the iPhone a page still gliding after a flick ignores that
// scrollTop, so the text leapt ahead by the box's height (Max 2026-12-27, bot №29: «Animal Farm», 559 px, a front
// page gone 500 px into Chapter I). The boxes hold no frame and no text; the next jump clears them. Scrolling back up
// also needs no correction now: the boxes are there at their height.
function keepAbove(m) {
  if (!m?.erase || m.keepsAbove) return;
  const erase = m.erase.bind(m);
  m.erase = (view, above) => (above ? undefined : erase(view));
  m.keepsAbove = true;
}

// Scroll mode: the line at the screen's top stays put when a chapter changes height. epub.js keeps the place only for a
// chapter it put above the screen (prepend); one that came below and was scrolled past (appended) and then laid out
// again (shown anew after being dropped off screen, its fonts arriving) moved the text under the reader (Max
// 2026-12-18, bot №13/15: scrolling back from the end of «Ми тебе не чекали» went from 99% to 92%). The anchor is the
// text at the top, noted at every scroll; after a chapter's resize the page moves back under it.
let anchorAt = null; // { r: rendition, range, iframe, y: its top on screen, inY: its top in the chapter }
let anchorFix = 0;
function noteAnchor(r) {
  scrolledAt = Date.now();
  if (rendition !== r || !scrolled() || anchorFix) return;
  settleShift(r); // the text moved since the last note: put right first, else the wrong line is noted
  anchorAt = null;
  try {
    const box = r.manager.container.getBoundingClientRect();
    const view = r.manager.views.all().find((v) => {
      const b = v.iframe?.getBoundingClientRect();
      return v.contents && b && b.bottom > box.top + 1 && b.top < box.bottom;
    });
    const f = view?.iframe.getBoundingClientRect();
    if (!f) return;
    const doc = view.contents.document;
    const range = doc.caretRangeFromPoint?.(doc.body.getBoundingClientRect().width / 2, Math.max(0, box.top - f.top) + 2);
    if (!range || !doc.body.contains(range.startContainer)) return;
    const rect = range.getClientRects()[0] || range.getBoundingClientRect();
    anchorAt = { r, range, iframe: view.iframe, view, y: f.top + rect.top - box.top, inY: rect.top };
  } catch {
    anchorAt = null;
  }
}
// The text above grew or shrank inside the chapter itself: the kept explanations came and each took two lines under its
// paragraph, a picture or the fonts loaded. In a book that is one long chapter (Max 2026-12-31, My Early Life: 64
// explanations) the page stayed at the same height and showed text many screens back, which was then saved as the
// place. The anchor's height within its chapter says by how much, whatever the reader scrolled meanwhile.
let scrolledAt = 0;
function settleShift(r) {
  const a = anchorAt;
  if (!a || a.r !== r || rendition !== r || !scrolled()) return;
  try {
    if (!a.iframe.isConnected || !a.range.startContainer.isConnected) return;
    const rect = a.range.getClientRects()[0] || a.range.getBoundingClientRect();
    const by = rect.top - a.inY;
    if (Math.abs(by) < 1) return;
    a.inY = rect.top;
    a.view.expand(); // the chapter's frame first takes its new height
    r.manager.container.scrollTop += by;
  } catch {
    /* the chapter went meanwhile */
  }
}
function watchShift(r, view) {
  const body = view?.contents?.document?.body;
  if (!body || body.chytaiShift || typeof ResizeObserver === "undefined") return;
  body.chytaiShift = new ResizeObserver(() => settleShift(r)); // before the frame is painted: no flash
  body.chytaiShift.observe(body);
}
// Runs once the page lies still: an iPhone page gliding after a flick ignores scrollTop, so what moves the text waits.
function whenStill(fn) {
  const r = rendition;
  const look = () => {
    if (rendition !== r) return;
    if (scrolled() && (fingerDown || Date.now() - scrolledAt < 250)) return void setTimeout(look, 120);
    fn();
  };
  look();
}
function keepAnchor(r) {
  if (anchorFix || rendition !== r || !scrolled() || anchorAt?.r !== r) return;
  anchorFix = requestAnimationFrame(() => {
    anchorFix = 0;
    const a = anchorAt;
    try {
      if (rendition !== r || !a?.iframe.isConnected || !a.range.startContainer.isConnected) return;
      const box = r.manager.container.getBoundingClientRect();
      const rect = a.range.getClientRects()[0] || a.range.getBoundingClientRect();
      const diff = a.iframe.getBoundingClientRect().top + rect.top - box.top - a.y;
      if (Math.abs(diff) > 2) r.manager.container.scrollTop += diff;
    } catch {
      /* the chapter went meanwhile */
    }
  });
}

// Scroll mode, iPhone: the text of a book showed for a moment as it opened and then the page stayed blank until
// the reader scrolled (Max, 2026-11-10, «Одіссея»). While the place is still moving, epub.js can drop the frame of
// a chapter it measured as off screen, and WebKit can leave a frame unpainted after a jump; a scroll fixes both,
// since epub.js then shows every chapter on screen again. So once the place has settled, do what a scroll does:
// show again a chapter on screen that has lost its frame, and move the page by a pixel and back.
function showOnScreen(r) {
  const m = r?.manager;
  if (rendition !== r || !scrolled() || !m?.views || !m.container) return;
  const box = m.container.getBoundingClientRect();
  const views = m.views.all().filter((v) => m.isVisible(v, 0, 0, box));
  if (!views.length || views.some((v) => !v.displayed)) m.q.enqueue(() => m.check());
  const c = m.container;
  const top = c.scrollTop;
  c.scrollTop = top > 0 ? top - 1 : top + 1;
  requestAnimationFrame(() => (c.scrollTop = top));
}

// epub.js throws from resize() until its stage exists (the book is still being parsed), and a
// resize with unchanged bounds is a no-op, so this is safe to call at any time.
function resizeView() {
  if (pdfView) pdfView.resize();
  else if (rendition?.manager?.stage) rendition.resize();
}

function closeBook() {
  window.Listen?.closing(); // the place heard last is saved while the book is still here
  bookUk = false;
  window.Gloss?.load(null);
  window.Mentions?.load(null);
  window.Readers?.load(null);
  $("#btn-search").classList.add("hidden");
  // A failure while tearing down the previous book must never block opening the next one.
  for (const item of [rendition, book, pdfView]) {
    try {
      item?.destroy();
    } catch (err) {
      console.warn("close failed", err);
    }
  }
  rendition = book = pdfView = null;
  bookShown = false;
  syncAppProtection();
  returnCfi = null;
  returnPlace = false;
  $("#btn-back").classList.add("hidden");
  $("#done").classList.add("hidden");
  doneFor = doneBook = doneSite = null;
  doneWant = false;
  doneAway = false;
  syncReading();
}

// ---------- The start screen's book (Max 2026-12-02: «Чорна рада», offered, never added by itself) ----------
// «Почати читати» under it (home.js startHtml) leaves its name in localStorage; its first opening then shows a small
// card at the page's foot: what to try. × puts it away, and so do a tap on an underlined word, a selection or three
// page turns. Once.
const WELCOME_HINT = "chytai:welcome-hint";
let welcomeHintDue = false;
let welcomeTurns = 0;
let welcomePlace = "";
function welcomeHintFor() {
  try {
    return localStorage.getItem(WELCOME_HINT) || "";
  } catch {
    return "";
  }
}
function hideWelcomeHint() {
  welcomeHintDue = false;
  $("#hint-card").classList.add("hidden");
}
function welcomeCheck(location) {
  const box = $("#hint-card");
  const here = location?.start?.cfi || "";
  if (!box.classList.contains("hidden")) {
    if (here !== welcomePlace && ++welcomeTurns > 3) hideWelcomeHint(), window.ReadingTime?.count("welcome-hint-gone");
    welcomePlace = here;
    return;
  }
  if (!welcomeHintDue || !current || welcomeHintFor() !== current.path) return;
  welcomeHintDue = false;
  welcomeTurns = 0;
  welcomePlace = here;
  box.classList.remove("hidden");
  try {
    localStorage.setItem(WELCOME_HINT, "shown");
  } catch {}
  window.ReadingTime?.count("welcome-hint");
}
$("#hint-x").addEventListener("click", hideWelcomeHint);
document.addEventListener("chytai:gloss", hideWelcomeHint);

// ---------- «Прочитано» at the book's end (Max 2026-11-19, bug report №7; reworked 2026-11-20, 2026-12-06) ----------
// The last page marks nothing (Max 2026-12-15: the book stays in «Читаю зараз» until the reader marks it); it asks
// the site whether its catalog has the book (server: POST /api/library/finished `auto`). When it does, the whole screen opens (Max
// 2026-12-06: the small card «Прочитано · Як вам книжка?» went unnoticed): the cover, the site's stars (a second tap
// on the same star makes it half, as on the site), a few words and «Опублікувати». It comes with a turn past the last
// page (doneNext), or when scrolling, with a pull past the last line (pullPast; Max 2026-12-23, bot №7–8: at the bottom
// the last screen is still to be read); each time, until the book has stars or words. A PDF's last page opens it at
// once, unless the end was reached by a jump (the contents, a search: `jumped`). Only «Опублікувати» puts the
// book on the site's shelf as «Прочитано» (POST /api/library/review; Max: «поки форму не заповнив, на сайті ми нічого
// не помічаємо»). The book's «⋯» → «Оцінити книжку» opens the same screen anywhere. Guests get nothing.
let doneFor = null; // the book whose end was reached in this opening
let doneBook = null; // the book the screen is for, while it can open
let doneSite = null; // the site's shelf entry as it is
let doneUnread = false; // rated on the site, but not read here: «Опублікувати» stays on (Max 2026-12-23, bot №9)
let doneWant = false; // a turn past the last page came before the site answered
let doneAway = false; // the reader left the end after the screen came (it comes again on coming back, bot №14)
const doneRated = () => doneSite?.status === "read" && (doneSite.rating != null || !!(doneSite.note || "").trim());
function doneCheck(atEnd) {
  if (!atEnd) return void (doneAway = true);
  if (!current || current.preview) return;
  // Back at a PDF's end (a book: a turn or a pull past it) with the book still not rated: the screen again (Max
  // 2026-12-18, bot №14: closed once to look for something, it never came back).
  if (doneFor === current.path) {
    const again = doneAway && doneBook === current.path && !doneRated();
    doneAway = false;
    if (again && current.pdf && $("#done").classList.contains("hidden")) openDone();
    return;
  }
  doneAway = false;
  doneFor = current.path;
  const forBook = current;
  window.reader
    .libraryFinished(current.path, true, true)
    .then((r) => r?.json?.())
    .then((r) => current === forBook && r?.site && offerDone(forBook, r.site, r.jumped))
    .catch(() => {});
}
function offerDone(forBook, site, jumped) {
  doneBook = forBook.path;
  doneSite = site;
  window.ReadingTime?.count("done-shown");
  const now = doneWant || (!jumped && forBook.pdf);
  doneWant = false;
  if (now && $("#done").classList.contains("hidden")) openDone();
}
// The place on screen is the book's end: epub.js says so on pages; in scroll mode (it never does there) the last
// chapter scrolled to its bottom.
function bookEnd(location) {
  if (!location?.start) return false;
  if (location.atEnd) return true;
  if (!scrolled()) return readingProgress(location)?.pct >= 100;
  const n = book?.spine?.length || book?.spine?.spineItems?.length || 0;
  const box = rendition?.manager?.container;
  return !!box && location.end?.index === n - 1 && box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
}
// A turn past the last page opens the screen. Near the end the rounded percentage says 100 a page or two early, so
// only a turn that left the page where it was (nothing after it) counts.
function doneNext(from, turned) {
  if (!current || !from || !$("#done").classList.contains("hidden") || !bookEnd(rendition?.currentLocation?.())) return;
  const forBook = current;
  Promise.resolve(turned)
    .then(() => new Promise((r) => setTimeout(r, 120)))
    .then(() => {
      if (current !== forBook || rendition?.currentLocation?.()?.start?.cfi !== from || !$("#done").classList.contains("hidden")) return;
      donePast();
    })
    .catch(() => {});
}
// Past the end of the open book: the screen, now or as soon as the site answers.
function donePast() {
  if (doneBook === current.path) doneRated() || openDone();
  else if (doneFor === current.path) doneWant = true;
}
// Scroll mode: a finger or a wheel that goes on down when the book already stands at its bottom. A scroll that only
// arrives there does nothing: its last screen is still to be read.
let pullFrom = null; // where a finger went down with the book at its end
let wheelLast = 0;
function atBottom() {
  if (!scrolled() || !current || current.pdf || current.preview || !$("#done").classList.contains("hidden")) return false;
  const box = rendition?.manager?.container; // the cheap question first: this runs at every touch
  return !!box && box.scrollTop + box.clientHeight >= box.scrollHeight - 4 && bookEnd(locNow());
}
function pullPast(doc) {
  const passive = { passive: true };
  doc.addEventListener("touchstart", (e) => (pullFrom = e.touches.length === 1 && atBottom() ? e.touches[0].screenY : null), passive);
  doc.addEventListener("touchmove", (e) => {
    if (pullFrom == null) return;
    if (e.touches.length !== 1) return void (pullFrom = null);
    if (pullFrom - e.touches[0].screenY < 50) return;
    pullFrom = null;
    if (doc.getSelection()?.isCollapsed === false || !atBottom()) return;
    doneCheck(true);
    donePast();
  }, passive);
}
function wheelPast(e) {
  const fresh = Date.now() - wheelLast > 300; // a new gesture, not the coasting of the one that came here
  wheelLast = Date.now();
  if (!fresh || e.deltaY < 4 || !atBottom()) return;
  doneCheck(true);
  donePast();
}
function doneStars(n) {
  $("#done").dataset.rating = n ?? "";
  for (const b of document.querySelectorAll("#done-stars button")) {
    const r = Number(b.dataset.r);
    b.classList.toggle("on", n != null && r <= n);
    b.classList.toggle("half", n != null && r === n + 0.5);
  }
}
// Words typed on the screen and not published yet stay on this device (2026-12-24: closing the screen lost them), the
// last 20 books: { path: { note, rating, was, user, at } }. Another reader's draft on the same device, or one begun
// before the site's words changed (`was`), is not used. An emptied field keeps no draft: the site's words come back.
const DONE_DRAFTS = "chytai:done-drafts";
function doneDrafts() {
  try {
    return JSON.parse(localStorage.getItem(DONE_DRAFTS)) || {};
  } catch {
    return {};
  }
}
function doneDraft(path) {
  const d = doneDrafts()[path];
  return d && d.user === (settings.user || "") && d.was === (doneSite?.note || "").trim() ? d : null;
}
function keepDraft() {
  if (!doneBook || !doneSite) return;
  const note = $("#done-note").value;
  const was = (doneSite.note || "").trim();
  const all = doneDrafts();
  if (!note.trim() && !all[doneBook]) return;
  delete all[doneBook];
  if (note.trim() && note.trim() !== was) all[doneBook] = { note, rating: $("#done").dataset.rating, was, user: settings.user || "", at: Date.now() };
  const last = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 20);
  try {
    localStorage.setItem(DONE_DRAFTS, JSON.stringify(Object.fromEntries(last)));
  } catch {}
}
function doneState() {
  const rating = $("#done").dataset.rating === "" ? null : Number($("#done").dataset.rating);
  const note = $("#done-note").value.trim();
  // The book may have closed meanwhile (closeBook clears doneSite): nothing is published then.
  const site = doneSite || {};
  const published = !doneUnread && site.status === "read" && rating === (site.rating ?? null) && note === (site.note || "").trim();
  $("#done-send").disabled = published || (rating == null && !note);
  $("#done-send").textContent = published ? "✓ Опубліковано" : "Опублікувати";
  $("#done").classList.toggle("sent", published);
  return { rating, note };
}
function openDone() {
  if (!doneSite) return;
  doneUnread = false;
  $("#done-title").textContent = doneSite.title || current?.title || "";
  $("#done-author").textContent = doneSite.author || current?.author || "";
  $("#done-link").removeAttribute("href");
  if (doneSite.status === "read" && doneSite.href) $("#done-link").href = doneSite.href;
  const draft = doneDraft(doneBook);
  doneStars(draft ? (draft.rating === "" ? null : Number(draft.rating)) : doneSite.rating);
  $("#done-note").value = draft?.note ?? (doneSite.note || "");
  doneState();
  // The cover the home screen shows (the reader's own, else the file's); none = no picture.
  const img = $("#done-cover img");
  $("#done-cover").classList.remove("on");
  img.onload = () => $("#done-cover").classList.add("on");
  img.onerror = () => $("#done-cover").classList.remove("on");
  img.src = `/api/cover?path=${encodeURIComponent(doneBook)}`;
  $("#done-left").hidden = true;
  $("#done").classList.remove("hidden");
  $("#done").scrollTop = 0;
  window.ReadingTime?.count("done-open");
}
// «Позначити прочитаною» and «Оцінити» in the book's «⋯» (home.js `markRead`): the same screen for that book.
window.showDone = (path, site, opts = null) => {
  if (!site) return;
  doneBook = path;
  doneSite = site;
  openDone();
  // «Оцінити книжку» in the «⋯» (bot №20): a small «Позначити покинутою» under the stars, for the one in ten.
  $("#done-left").hidden = !opts?.left;
  doneUnread = !!opts?.unread;
  doneState();
};
$("#done-left").addEventListener("click", () => {
  $("#done").classList.add("hidden");
  window.abandonBook?.(doneBook);
});
$("#done-x").addEventListener("click", () => $("#done").classList.add("hidden"));
$("#done-stars").addEventListener("click", (e) => {
  const star = e.target.closest("button");
  if (!star) return;
  const r = Number(star.dataset.r);
  doneStars(Number($("#done").dataset.rating) === r ? r - 0.5 : r);
  doneState();
  keepDraft();
});
$("#done-note").addEventListener("input", () => (doneState(), keepDraft()));
$("#done-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { rating, note } = doneState();
  if (!doneBook || (rating == null && !note)) return;
  $("#done-send").disabled = true;
  $("#done").classList.add("saving");
  try {
    const r = await window.reader.libraryReview(doneBook, { rating, note });
    if (!r?.site) throw new Error(r?.error || "site");
    doneSite = r.site;
    doneUnread = false;
    keepDraft(); // published: the draft goes (words typed meanwhile stay)
    // Published = read: a stray tap here took the mark off again a second later (Max 2026-12-23, bot №9).
    $("#done-left").hidden = true;
    window.bookFinished?.(doneBook);
    if (r.site.href) $("#done-link").href = r.site.href;
    $("#done-note").blur();
  } catch {
    showNotice("Не вдалося опублікувати. Спробуйте ще раз.", false);
  } finally {
    $("#done").classList.remove("saving");
    doneState();
  }
});

// ---------- Footnotes: a way back after following a link inside the book ----------

let returnCfi = null;
// The button goes by itself after a while or a few pages read on from the jump (Max 2026-11-27, bot №81: it stayed
// over the text).
let returnTimer = null, returnTurns = 0;
let returnPlace = false; // the way back is from another device's place (placeFromOther)
const BACK_SHOWN_MS = 30 * 1000;

function rememberReturn(at) {
  // Still the page with the link: epub.js only starts moving after this event.
  const cfi = at || locNow()?.start?.cfi;
  if (!cfi) return;
  returnCfi = cfi;
  returnTurns = 0;
  $("#btn-back").classList.remove("hidden");
  clearTimeout(returnTimer);
  returnTimer = setTimeout(forgetReturn, BACK_SHOWN_MS);
}
function forgetReturn() {
  clearTimeout(returnTimer);
  returnCfi = null;
  returnPlace = false;
  $("#btn-back").classList.add("hidden");
}
// Each «relocated» while it shows: the jump itself is the first, then pages turned.
function returnTurned() {
  if (returnCfi && ++returnTurns > 3) forgetReturn();
}

// The place read on another device (Max 2026-12-07, bot №37, variant А; web-bridge.js «The place read on another
// device»): the book goes there by itself, a notice says from where, and «← Назад» (Max: «вона для будь якої
// навігації, тут теж») returns to this device's own place. Asked again after the book opened (a sleeping server, a book
// left open): it moves only when the reader is still on the page it was asked from.
const PLACE_FROM = { car: "машини", iphone: "iPhone", ipad: "iPad", android: "Android", mac: "Mac", computer: "комп'ютера" };
// A rendition closing or not shown yet has no manager: epub.js's currentLocation() throws then (bot №14, Android).
function locNow() {
  try {
    return rendition?.currentLocation() || null;
  } catch {
    return null;
  }
}
// Scroll mode: the place kept is the first line on screen, even one the top edge cuts (Max 2026-12-15, bot №6: a book
// left and opened again half a minute later moved). epub.js takes the first word whose top is below the screen's top,
// so a cut line was skipped (a line lost each time), and when that line ended its paragraph, the paragraph's start
// came instead (up to half a page back). The caret at the screen's top, in the middle of the column, is that line; a
// jump puts it at the top whole.
function topCfi(location) {
  const cfi = location?.start?.cfi || null;
  if (!cfi || !scrolled()) return cfi;
  try {
    const m = rendition.manager;
    const box = m.container.getBoundingClientRect();
    const view = m.views.all().find((v) => {
      const r = v.iframe?.getBoundingClientRect();
      return v.contents && r && r.bottom > box.top + 1 && r.top < box.bottom;
    });
    const r = view?.iframe.getBoundingClientRect();
    if (!r || r.top >= box.top) return cfi; // the chapter starts on screen: epub.js's place is its first line
    const doc = view.contents.document;
    const y = box.top - r.top + 2;
    const range = doc.caretRangeFromPoint?.(doc.body.getBoundingClientRect().width / 2, y);
    if (!range || range.startContainer.nodeType !== Node.TEXT_NODE || !doc.body.contains(range.startContainer)) return cfi;
    const line = range.getClientRects()[0] || range.getBoundingClientRect();
    if (!line || line.bottom < y - 4 || line.top > y + 80) return cfi; // a gap or a picture: keep epub.js's
    return view.contents.cfiFromRange(range) || cfi;
  } catch {
    return cfi;
  }
}
window.readerPlace = () => topCfi(locNow());
function onPageNow(r, place) {
  const { start, end } = r.location || {};
  if (!start?.cfi || !end?.cfi) return false;
  const cfi = new ePub.CFI();
  return cfi.compare(place, start.cfi) >= 0 && cfi.compare(place, end.cfi) <= 0;
}
let placeTop = null; // { cfi: epub.js's start, top: topCfi } at the last relocation
function onPage(cfi) {
  const loc = locNow();
  if (!loc?.start || !cfi) return !loc?.start;
  try {
    const c = new ePub.CFI();
    const start = topCfi(loc);
    return (c.compare(cfi, start) >= 0 || c.compare(cfi, loc.start.cfi) >= 0) && c.compare(cfi, loc.end.cfi) <= 0;
  } catch {
    return cfi === loc.start.cfi;
  }
}
async function placeFromOther(from, back) {
  if (back) rememberReturn(back), (returnPlace = true);
  const forBook = current;
  // The page number once the book's pages are counted (a second or two after it opens).
  for (let i = 0; i < 12 && !book?.locationsReady && current === forBook; i++) await new Promise((r) => setTimeout(r, 250));
  if (current !== forBook) return;
  const page = window.PhoneRead?.pageOf(locNow()?.start?.cfi)?.page;
  showNotice(`Продовжуєте з ${PLACE_FROM[from] || "іншого пристрою"}${page ? `: стор. ${page}` : ""}.`, false);
  window.ReadingTime?.count("place-other");
}
window.reader.onBookPlace?.((p) => {
  if (!rendition || current?.path !== p.path || current.pdf || !onPage(p.back)) return;
  // Already there (the settings brought the newer place before the book's own answer): back = this device's place.
  const here = locNow()?.start?.cfi;
  const back = here && !onPage(p.cfi) ? here : p.here;
  readerMoved.cfi = null; // our own move, not a jump to count
  rendition.display(p.cfi).then(() => placeFromOther(p.from, back));
});

$("#btn-back").onclick = () => {
  if (returnPlace) window.ReadingTime?.count("place-back"), $("#notice").classList.add("hidden");
  if (returnCfi) rendition?.display(returnCfi);
  forgetReturn();
};

// ---------- Phone: full-height reading ----------
// While a book is on screen the toolbar is hidden; a tap in the middle of the page shows it.

function syncReading() {
  if (document.body.classList.contains("library-open")) hideSelToolbar(true); // the bar has no book to act on there
  const reading = !!(rendition || pdfView) && !document.body.classList.contains("library-open");
  if (reading === document.body.classList.contains("reading")) return;
  document.body.classList.toggle("reading", reading);
  document.body.classList.remove("chrome-shown");
  // The page area just changed height, so epub.js has to re-paginate.
  setTimeout(resizeView, 50);
}

function toggleChrome(show = !document.body.classList.contains("chrome-shown")) {
  if (!document.body.classList.contains("reading")) return;
  document.body.classList.toggle("chrome-shown", show);
  if (!show) $("#toc").classList.add("hidden");
  window.PhoneRead?.chrome(show);
}

// Escape hatch: when a chapter never renders (a broken book, a WebKit quirk), taps inside the page
// never reach us and the toolbar could not be brought back. The running head at the top and the
// bare page area outside the chapter frames still get taps, so a tap there shows the toolbar.
$("#running-head").addEventListener("click", () => toggleChrome(true));
const panelOverPage = () => PHONE.matches && (!document.body.classList.contains("panel-hidden") || !!window.PhoneRead?.sheetOpen());
$("#viewer").addEventListener("click", (e) => {
  if (panelOverPage()) return closeSheets();
  if (e.target.tagName !== "IFRAME") toggleChrome();
});

function closeSheets() {
  window.PhoneRead?.closeSheet();
  if (!document.body.classList.contains("panel-hidden")) showPanel(false);
}

// Original-layout PDFs scroll instead of paging, so any tap in the middle band toggles the toolbar.
$("#pdf-container").addEventListener("click", (e) => {
  const x = e.clientX / window.innerWidth;
  if (x > 0.25 && x < 0.75 && !e.target.closest("a")) toggleChrome();
});

new MutationObserver(syncReading).observe(document.body, { attributes: true, attributeFilter: ["class"] });
PHONE.addEventListener("change", syncReading);

async function waitForPdfModule() {
  while (!window.PdfView) await new Promise((r) => setTimeout(r, 50));
  return window.PdfView;
}

async function openPdf(payload) {
  $("#viewer").classList.add("hidden");
  $("#pdf-container").classList.remove("hidden");
  current = { path: payload.path, posKey: payload.path, source: payload, title: payload.name.replace(/\.[^.]+$/, ""), author: "", pdf: true };
  bookShown = true;
  syncAppProtection();
  const PdfView = await waitForPdfModule();
  pdfView = await PdfView.open($("#pdf-container"), payload.data, {
    position: payload.position,
    onPageChange: (page, total) => {
      window.reader.savePosition(current.posKey, `pdf:${page}`, { pct: Math.round((page / total) * 100), chapter: "", page, pages: total });
      doneCheck(total > 1 && page >= total);
      $("#progress-label").textContent = `${page} / ${total}`;
      window.PhoneRead?.pdfPage(page, total);
      hideSelToolbar();
    },
  });
  pdfView.setZoom(bookFontSize());
  syncReading();
  const meta = await pdfView.metadata();
  current.title = meta.title || current.title;
  current.author = meta.author;
  $("#book-title").textContent = current.author ? `${current.title} · ${current.author}` : current.title;
  $("#running-head").textContent = current.title;
  $("#chapter-label").textContent = "";
  document.title = current.title;
  window.PhoneRead?.bookOpened();
  // «Про книжку» is made when a book opens (Max 2026-11-20), so it is there when asked, and kept for offline.
  if (!current.preview && !current.protected && /\.epub$/i.test(current.path)) {
    const b = { path: current.path, title: current.title, authors: current.author ? [current.author] : [] };
    setTimeout(() => current?.path === b.path && window.reader.bookGuide?.(b), 4000);
  }
  const toc = await pdfView.toc();
  renderToc(toc);
  $("#btn-toc").disabled = !toc.length;
  loadNotes();
  loadChats();
  jumpIfPending();
}

async function onPdfMouseUp() {
  // Let the browser finish updating the selection first.
  await new Promise((r) => setTimeout(r, 0));
  const sel = window.getSelection();
  if (!pdfView || !sel || sel.isCollapsed || !sel.rangeCount) return hideSelToolbar();
  const range = sel.getRangeAt(0);
  if (!$("#pdf-container").contains(range.commonAncestorContainer)) return;
  const text = range.toString().trim();
  if (!text) return;
  const ctx = await pdfView.extractContext(range);
  handleSelection(range, `pdf:${ctx.page}:${ctx.selection}`, { ...ctx, chapter: `сторінка ${ctx.page}` }, { top: 0, left: 0 });
}

// A book whose contents has one entry or none (an EPUB 2 «Start» that leads to the cover, bug report №28) gets one
// from its own headings, no model (Max 2026-11-22, variant A): each spine file's top headings (h1–h3); «1» is
// «Розділ 1», «ПРО АВТОРА» is «Про автора», «***» inside a file is «Частина N». A run of tiny files whose only heading
// is a number and that link back (translator's notes, link1.xhtml…) is one «Примітки» entry. A heading further into
// a file is found by its CFI (`cfi`), so nothing is added to the book's DOM. Chapters loaded for it are let go again.
// A file whose one top heading is the book's own title over its first chapters gives those too (Max 2026-12-31, bot №19:
// «My Early Life», chapters I–VI in one file under it, and the contents began with VII).
const CHAPTER = /^(chapter|part|book|розділ|глава|частина|книга)(?![\p{L}])/iu;
function topHeadings(doc) {
  const all = [...doc.querySelectorAll("h1, h2, h3")];
  const levels = [...new Set(all.map((h) => Number(h.localName[1])))].sort();
  const at = (n) => all.filter((h) => Number(h.localName[1]) === levels[n]);
  const heads = at(0);
  const under = levels.length > 1 ? at(1) : [];
  if (heads.length !== 1 || under.length < 2 || CHAPTER.test(heads[0].textContent.trim())) return heads;
  if (under.filter((h) => CHAPTER.test(h.textContent.trim())).length < 2) return heads;
  return all.filter((h) => h === heads[0] || under.includes(h));
}
// A heading in capitals: Ukrainian as a sentence, English with its words capital («Chapter VII Hounslow»; Max 2026-12-31:
// «чому lower case»); a Roman number keeps its capitals in both.
const ROMAN = /^(?=[IVXLCDM])M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;
const NUMBERED = /^(chapter|part|book|розділ|глава|частина|книга)\s+$/i;
const SMALL = new Set("a an and as at but by for from in nor of on or the to with".split(" "));
function fromCapitals(label) {
  const latin = !/[\u0400-\u04FF]/.test(label);
  let first = true; // the first word, of the heading or after its number
  return label.replace(/[\p{L}\p{M}'’]+/gu, (w, at) => {
    // I, V and X anywhere («Henry VIII»); «MIX», «DIM» and a number typed with Ukrainian «І» only right after «Chapter».
    const numbered = NUMBERED.test(label.slice(0, at));
    if ((ROMAN.test(w) && (/^[IVX]+$/.test(w) || numbered)) || (numbered && /^[ІХ]+$/.test(w))) return (first = true), w;
    const low = w.toLowerCase();
    const up = first || (latin && !SMALL.has(low));
    first = false;
    return up ? low[0].toUpperCase() + low.slice(1) : low;
  });
}
async function ownToc(forBook, toc) {
  const count = (items) => items.reduce((n, i) => n + 1 + count(i.subitems || []), 0);
  const sections = forBook.spine.spineItems || [];
  if (count(toc) > 1 || sections.length > 600) return toc;
  const name = (el) => el.textContent.replace(/\u00AD/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
  const out = [];
  let notes = false;
  let part = 0;
  for (const section of sections) {
    if (book !== forBook || !forBook.spine) return toc;
    if (!section.linear) continue;
    const had = !!section.contents;
    try {
      const doc = await section.load(forBook.load.bind(forBook)); // the <html> element
      const heads = topHeadings(doc);
      const chars = (doc.querySelector("body")?.textContent || "").replace(/\s+/g, " ").trim().length;
      if (heads.length === 1 && /^\d+$/.test(name(heads[0])) && chars < 2000 && doc.querySelector("a[href]")) {
        if (!notes) out.push({ label: "Примітки", href: section.href });
        notes = true;
        continue;
      }
      heads.forEach((h, i) => {
        let label = name(h);
        if (!/[\p{L}\d]/u.test(label)) label = `Частина ${++part}`;
        else if (/^\d+$/.test(label)) label = `Розділ ${label}`;
        else if (label === label.toUpperCase()) label = fromCapitals(label);
        if (i === 0 && !h.previousElementSibling?.textContent.trim()) return out.push({ label, href: section.href });
        // A place at the heading's first letter: epub.js turns an element's CFI into a broken range.
        const text = h.ownerDocument.createTreeWalker(h, NodeFilter.SHOW_TEXT).nextNode();
        const at = h.ownerDocument.createRange();
        if (text) at.setStart(text, 0);
        else at.setStartBefore(h);
        at.collapse(true);
        out.push({ label, href: section.href, cfi: section.cfiFromRange(at) });
      });
    } catch {
      /* a file that won't load: no entry */
    } finally {
      if (!had) section.unload();
    }
  }
  return out.length > 1 ? out : toc;
}

function renderToc(items) {
  const list = $("#toc-list");
  list.innerHTML = "";
  const add = (entries, depth) => {
    entries.forEach((item) => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.textContent = item.label.trim();
      a.dataset.href = item.href;
      if (item.cfi) a.dataset.cfi = item.cfi;
      a.style.paddingLeft = `${12 + depth * 14}px`;
      a.onclick = () => {
        window.ReadingTime?.count("toc-go"); // the phone's sheet presses this link too
        if (pdfView) pdfView.goTo(item.href);
        else {
          // «← Назад» returns to where the reader was, as after a footnote (Max 2026-11-22, bug report №38).
          if ($("#btn-back").classList.contains("hidden")) rememberReturn();
          rendition.display(item.cfi || item.href);
        }
        $("#toc").classList.add("hidden");
        toggleChrome(false);
      };
      li.appendChild(a);
      list.appendChild(li);
      if (item.subitems?.length) add(item.subitems, depth + 1);
    });
  };
  add(items, 0);
}

// Page numbers are the ~1600-character chunks of the locations index, not screen pages,
// so they stay the same across font sizes, devices and scroll mode.
async function addTocPages(forBook) {
  const links = [...$("#toc-list").querySelectorAll("a[data-href]")];
  for (const a of links) {
    // The book may be closed (epub.js destroy() drops its spine) while a chapter was loading (2026-12-14, iPhone).
    if (book !== forBook || !forBook.spine) return;
    const [path, fragment] = a.dataset.href.split("#");
    const section = forBook.spine.get(path);
    if (!section) continue;
    let cfi = a.dataset.cfi; // a heading inside a file (ownToc)
    // A chapter loaded only for this is let go again: epub.js keeps every loaded chapter's document, and a long
    // book's whole text stayed in memory for as long as it was open (War and Peace: 393 chapters, +55 MB).
    const had = !!section.contents;
    if (!cfi)
      try {
        const doc = await section.load(forBook.load.bind(forBook)); // the <html> element
        const el = (fragment && doc.getElementById(decodeURIComponent(fragment))) || doc.body || doc.documentElement;
        cfi = section.cfiFromElement(el);
      } catch {
        continue;
      } finally {
        if (!had) section.unload();
      }
    if (book !== forBook) return;
    const span = document.createElement("span");
    span.className = "toc-page";
    span.textContent = forBook.locations.locationFromCfi(cfi) + 1;
    a.appendChild(span);
  }
}

// Several contents entries can point into one file (a whole book in one file, chapters as anchors). Then
// the chapter is the last of them whose anchor comes before the place being read; without a place (search
// results) or the anchors, the first one. «Тигролови» showed «Розділ шостий» on page ten (Max, 2026-10-28).
function chapterTitle(href, cfi) {
  if (!book?.navigation || !href) return "";
  const base = href.split("#")[0];
  const found = [];
  const walk = (items) => {
    for (const item of items) {
      const file = item.href.split("#")[0];
      if (file.endsWith(base) || base.endsWith(file)) found.push(item);
      if (item.subitems?.length) walk(item.subitems);
    }
  };
  walk(book.navigation.toc);
  if (found.length < 2) return found[0]?.label.trim() || "";
  let range = null;
  try {
    range = cfi && rendition?.getRange(cfi);
  } catch {
    /* not laid out */
  }
  if (!range) return found[0].label.trim();
  const doc = range.startContainer.ownerDocument;
  const here = doc.createRange();
  here.setStart(range.startContainer, range.startOffset);
  let best = found[0];
  for (const item of found) {
    if (item.cfi && cfi) {
      if (new ePub.CFI().compare(item.cfi, cfi) <= 0) best = item;
      continue;
    }
    const frag = item.href.split("#")[1];
    if (!frag) continue;
    const el = doc.getElementById(decodeURIComponent(frag));
    if (!el) continue;
    const at = doc.createRange();
    at.setStartBefore(el);
    if (at.compareBoundaryPoints(Range.START_TO_START, here) <= 0) best = item;
  }
  return best.label.trim();
}

// When the reader last moved in this book by their own hand (0 = not since it opened). A book also reports its place when
// nobody touched it: as it opens, on a resize, once its pages are counted. Sent as a fresh place, such a report from a
// phone left open on an old page took the reader back from where another one had read on (Max 2026-12-31, My Early Life).
const INPUTS = ["pointerdown", "touchstart", "touchmove", "touchend", "wheel", "keydown"];
const INPUT_MS = 15000; // a jump or a glide ends well within this after the touch
let readerMoved = { at: 0, input: 0, cfi: null };
let fingerDown = false;
function noteInput(e) {
  if (e.type === "touchstart") fingerDown = true;
  else if (e.type === "touchend") fingerDown = e.touches.length > 0;
  readerMoved.input = Date.now();
}
for (const ev of [...INPUTS, "touchcancel"]) addEventListener(ev, (e) => (ev === "touchcancel" ? (fingerDown = false) : noteInput(e)), { passive: true, capture: true });
function savePlace(location, top) {
  const m = readerMoved;
  const now = Date.now();
  const byHand = now - m.input < INPUT_MS;
  if (m.cfi && m.cfi !== top) {
    if (byHand) m.at = now;
    else noteJump("still", m.cfi, top);
  }
  m.cfi = top;
  window.reader.savePosition(current.posKey, top, readingProgress(location), m.at);
}
// The page moved by itself (Max 2026-12-31: «чи можеш трекати ці стрибки»): two pages or more, with nobody touching the
// book. Page numbers only, into the day's stats (server `/api/place-jump`, docs/ops/production.md).
function noteJump(kind, from, to) {
  if (!book?.locationsReady || !current) return;
  try {
    const page = (cfi) => book.locations.locationFromCfi(cfi) + 1;
    const [a, b] = [page(from), page(to)];
    if (a > 0 && b > 0 && Math.abs(a - b) > 1) window.reader.placeJump?.({ path: current.path, kind, from: a, to: b, pages: book.locations.length() });
  } catch {
    /* only a count */
  }
}

function onRelocated(location) {
  // A late «relocated» from a book just closed (book is null by then; iPhone app 2026-11-23).
  if (!book || !location?.start) return;
  returnTurned();
  const top = topCfi(location);
  placeTop = { cfi: location.start.cfi, top };
  if (current) savePlace(location, top);
  if (current?.protected) reportChapter(location.start?.index);
  updateProgress(location);
  welcomeCheck(location);
  doneCheck(bookEnd(location));
  // While scrolling, a selection may move off screen and back; its toolbar is pinned at the bottom anyway.
  if (!scrolled()) hideSelToolbar();
  // On a computer the mouse shows and hides the header (desk-read.js); a relayout must not take it away.
  if (!window.DeskRead?.mouseChrome()) toggleChrome(false);
}

// How far into the book and which chapter, for the home screen; nothing until the locations index exists.
function readingProgress(location) {
  // Outside the app a publisher's book is only its beginning, so a percentage would mislead.
  // Until the index is whole its total is 0 and every place reads 0% (bot №13, 2026-12-11: «0%» at 61%, and that 0
  // went to the home screen): no percentage till then.
  if (!book?.locationsReady || !location?.start || current?.preview) return undefined;
  const snip = snipAt(location.start.cfi);
  // `page` / `pages`: the «стор. N з M» the reader sees, for pages read a day (server countPages).
  let page = {};
  try {
    page = { page: book.locations.locationFromCfi(location.start.cfi) + 1, pages: book.locations.length() };
  } catch {}
  return { pct: Math.round(book.locations.percentageFromCfi(location.start.cfi) * 100), chapter: chapterTitle(location.start.href, location.start.cfi), ...chapterNumber(location.start.index), ...(snip ? { snip } : {}), ...page };
}
// The page's first words: «Про книжку» finds the exact place in the text with them, for «що було досі».
function snipAt(cfi) {
  try {
    const r = rendition?.getRange?.(cfi);
    if (!r) return "";
    const doc = r.startContainer.ownerDocument;
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    let n = r.startContainer;
    let text = n.nodeType === 3 ? n.textContent.slice(r.startOffset) : "";
    walk.currentNode = n;
    while (text.replace(/\s+/g, " ").trim().length < 80 && (n = walk.nextNode())) text += " " + n.textContent;
    return text.replace(/\u00AD/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
  } catch {
    return "";
  }
}
// «розділ 8 з 23» on the home screen: the contents' top-level entries, the last one at or before this page.
function chapterNumber(spineIndex) {
  const top = (book?.navigation?.toc || []).map((t) => book.spine.get(t.href)?.index).filter((i) => Number.isInteger(i));
  if (top.length < 2 || !Number.isInteger(spineIndex)) return {};
  const part = top.filter((i) => i <= spineIndex).length;
  return part ? { part, parts: top.length } : {};
}

function updateProgress(location) {
  if (!location?.start || !book) return;
  window.PhoneRead?.progress(location);
  $("#chapter-label").textContent = chapterTitle(location.start.href, location.start.cfi);
  if (current?.preview) return;
  if (book.locationsReady) $("#progress-label").textContent = `${Math.round(book.locations.percentageFromCfi(location.start.cfi) * 100)}%`;
  else {
    // While the pages are counted: the place the home screen knows, never a 0% of an index half made.
    const known = window.Shell?.books?.().find((b) => b.path === current?.path)?.pct;
    $("#progress-label").textContent = Number.isFinite(known) && known > 0 ? `${known}%` : "";
  }
}

// A publisher's book: the chapter on screen counts for the publisher's report (server/protected.js); a
// chapter that was only measured or searched does not.
function reportChapter(index) {
  if (!Number.isInteger(index) || current.reported === index) return;
  current.reported = index;
  fetch("/api/pbook-read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: current.path, chapter: index }), credentials: "same-origin" }).catch(() => {});
}

// A publisher's book gives a quote to the clipboard, not whole chapters.
const COPY_MAX = 500;
function limitCopy(contents) {
  contents.document.addEventListener("copy", (e) => {
    const text = String(contents.window.getSelection() || "");
    if (text.length <= COPY_MAX) return;
    e.preventDefault();
    e.clipboardData?.setData("text/plain", text.slice(0, COPY_MAX));
  });
}

// «Копіювати» on a note (Max 2026-12-27): the quote, the reader's thought, then «— Автор, «Назва», стор. N» (a page
// only where the book has fixed ones: paper). `short` = a publisher's book, the quote as limitCopy gives it. The
// button (Shelves.COPY) shows a tick for two seconds.
function noteCopyText({ text, comment, author, title, page, short }) {
  const quote = String(text || "").trim();
  const from = [author, title && `«${title}»`, page].filter(Boolean).join(", ");
  return [short ? quote.slice(0, COPY_MAX) : quote, String(comment || "").trim(), from && `— ${from}`].filter(Boolean).join("\n\n");
}
async function copyNote(btn, note) {
  try {
    await navigator.clipboard.writeText(noteCopyText(note));
  } catch {
    return toast("Не вдалося скопіювати");
  }
  const face = (icon, label, on) => ((btn.innerHTML = icon), (btn.title = btn.ariaLabel = label), btn.classList.toggle("on", on));
  face(window.Shelves.DONE, "Скопійовано", true);
  clearTimeout(btn.copyTimer);
  btn.copyTimer = setTimeout(() => face(window.Shelves.COPY, "Копіювати", false), 2000);
}

// Books never get to run code: drop <script> elements and inline on* handlers before rendering.
// A book's own code never runs: scripts and event attributes go, and so (security review 2026-11-04) do frames
// and embeds (an <iframe srcdoc> runs as this page), <meta http-equiv>, and javascript: in any spelling (browsers skip
// tabs and line breaks inside the scheme). <base> stays: epub.js's own hook (registered before ours) has already set it
// to the chapter's own address, over any the book had, and every link to another chapter or a note is resolved by it.
// Dropping it sent links to «../link1.xhtml», a place the book doesn't have: no footnote opened (bug report №28).
const BOOK_DROP = new Set(["script", "iframe", "frame", "frameset", "object", "embed", "applet", "portal"]);
function stripScripts(doc) {
  for (const el of [...doc.querySelectorAll("*")]) {
    if (BOOK_DROP.has(el.localName) || (el.localName === "meta" && el.hasAttribute("http-equiv"))) { el.remove(); continue; }
    for (const attr of [...el.attributes]) {
      if (/^on/i.test(attr.name) || attr.name === "srcdoc" || /^(javascript|vbscript):/i.test(attr.value.replace(/[\s\u0000-\u001f]+/g, ""))) el.removeAttribute(attr.name);
    }
  }
}

// Touch screens: swipe left/right to turn pages; a tap near the edge does the same.
// In scroll mode the finger scrolls the page, and any tap just shows or hides the toolbar.
function onTouchEnd(e) {
  if (!touchStart) return;
  const t = e.changedTouches[0];
  const dx = t.screenX - touchStart.x;
  const dy = t.screenY - touchStart.y;
  const ms = Date.now() - touchStart.t;
  const fromEdge = touchStart.x < EDGE_SWIPE;
  touchStart = null;
  if (edgeSwipe(fromEdge, dx, dy, ms)) return;
  if (Math.abs(dx) >= 12 || Math.abs(dy) >= 12) fontPlace = null;
  const sel = rendition?.getContents()[0]?.window.getSelection();
  if (sel && !sel.isCollapsed) return;
  if (!scrolled() && ms < 600 && Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) {
    dx < 0 ? rendition?.next() : rendition?.prev();
  } else if (ms < 400 && Math.abs(dx) < 12 && Math.abs(dy) < 12 && !e.target?.closest?.("a")) {
    // On a phone a tap on the page puts the open panel away first (Max, 2026-11-01).
    if (panelOverPage()) return closeSheets();
    if (window.Pics?.tap(t.clientX, t.clientY, e.view?.document)) return;
    if (askTap(t.clientX, t.clientY, e.view?.document)) return;
    tapToPage(t, e.view);
  }
}

// In the phone app a swipe to the right from the screen's left edge opens the panel with your books, as it does on
// a paper book (Max 2026-11-05). Safari keeps that edge for «back».
const EDGE_SWIPE = 24;
function edgeSwipe(fromEdge, dx, dy, ms) {
  if (!IN_APP || !PHONE.matches || !fromEdge || ms > 800 || dx < 50 || Math.abs(dx) < 2 * Math.abs(dy)) return false;
  if (document.body.classList.contains("library-open") || panelOverPage() || document.querySelector("dialog[open]")) return false;
  window.Shell?.panelFromBook();
  return true;
}
// Outside the book's frame (its margins, a PDF) the touches reach this page.
{
  let start = null;
  addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    start = e.target.closest?.("#shell") ? null : { x: t.clientX, y: t.clientY, t: Date.now() };
  }, { passive: true });
  addEventListener("touchend", (e) => {
    if (!start) return;
    const t = e.changedTouches[0];
    edgeSwipe(start.x < EDGE_SWIPE, t.clientX - start.x, t.clientY - start.y, Date.now() - start.t);
    start = null;
  }, { passive: true });
}

// The iframe is as wide as the whole chapter (one column per page), so translate the touch
// into page coordinates before deciding which edge was tapped.
function tapToPage(t, win) {
  const frame = win?.frameElement?.getBoundingClientRect();
  const box = $("#viewer").getBoundingClientRect();
  const x = t.clientX + (frame ? frame.left : 0) - box.left;
  if (scrolled()) toggleChrome();
  else if (x < box.width * 0.3) rendition?.prev();
  else if (x > box.width * 0.7) rendition?.next();
  else toggleChrome();
}

function onKey(e) {
  if (e.target?.closest?.("input, textarea, select, dialog")) return;
  if (window.Pics?.isOpen()) return; // a picture over the book takes the keys (pictures.js)
  if (!$("#done").classList.contains("hidden")) return void (e.key === "Escape" && $("#done").classList.add("hidden")); // «Прочитано» covers it
  if (document.body.classList.contains("library-open")) return; // the home screen covers the book
  // Esc stops an explanation still being written (Max, 2026-11-01).
  if (e.key === "Escape") {
    for (const conv of conversations.values()) if (conv.busy) window.reader.abort(conv.reqId);
    return;
  }
  const view = pdfView || rendition;
  if (!view) return;
  // In page mode the up/down arrows turn pages too; while scrolling they scroll.
  const paged = !scrolled();
  if (/^(Arrow|Page)|^ $/.test(e.key)) fontPlace = null; // moved on: a font change starts from here
  if (e.key === "ArrowLeft" || e.key === "PageUp" || (paged && e.key === "ArrowUp") || (e.key === " " && e.shiftKey)) view.prev();
  if (e.key === "ArrowRight" || e.key === "PageDown" || (paged && e.key === "ArrowDown") || (e.key === " " && !e.shiftKey)) view.next();
}

// Page mode on a computer: scrolling down with the mouse wheel or trackpad turns the page, as people
// expect it to. One turn per gesture: a trackpad keeps sending wheel events while it coasts.
let wheelQuietAt = 0;
let wheelAt = 0; // the last wheel in the book or around it: holdPlace lets go of the place then
function onWheel(e) {
  fontPlace = null;
  wheelAt = Date.now();
  if (!rendition || document.body.classList.contains("library-open")) return;
  if (scrolled()) return wheelPast(e);
  const now = Date.now();
  const busy = now < wheelQuietAt;
  const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  if (!busy && Math.abs(d) < 4) return;
  wheelQuietAt = now + 250;
  if (busy) return;
  if (d > 0) rendition.next();
  else rendition.prev();
}

// ---------- Selection ----------

function onSelected(cfiRange, contents) {
  const sel = contents.window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const text = rangeText(range);
  if (!text) return;

  const ctx = extractContext(contents.document, range);
  const chapter = chapterTitle(contents.section?.href || rendition.currentLocation()?.start?.href, cfiRange);
  handleSelection(range, cfiRange, { ...ctx, chapter }, contents.document.defaultView.frameElement.getBoundingClientRect());
}

// Shared by EPUB and PDF: remember the selection and show the toolbar; «Пояснити» there explains it.
// `frame` is the offset of the document holding the range (the epub iframe, or 0,0 for PDF).
function handleSelection(range, cfiRange, ctx, frame) {
  pendingSelection = {
    cfiRange,
    text: rangeText(range),
    context: { ...ctx, bookTitle: current.title, author: current.author },
  };
  const bar = $("#sel-toolbar");
  bar.classList.remove("mark");
  const quote = pendingSelection.text.replace(/\s+/g, " ");
  bar.querySelector(".st-quote").textContent = quote.length > 300 ? quote.slice(0, 300) + "…" : quote;
  wordCard(pendingSelection);
  barAt = { range: range.cloneRange(), frame };
  trCard(pendingSelection);
  // A new selection starts with an empty field; moving the ends of the one on screen keeps what is written.
  if (bar.classList.contains("hidden")) setAskField("");
  showSelToolbar(range, frame);
}

// «Словничок 2» (Max, 2026-11-17: «натискаєш на слово і зразу тобі щось показується»): one selected
// word shows its meaning on the card at once, from the book's own list or by a quick question (server/word.js,
// about a second). «Пояснити» and the rest stay under it for more.
let wordAsked = 0;
function wordCard(sel) {
  const bar = $("#sel-toolbar");
  const box = bar.querySelector(".st-word");
  const text = sel.text.trim();
  // A name of a few words the book's index knows shows at once too (readers.js lookup).
  const known = !settings.free && !settings.guest ? window.Readers?.lookup?.(text) : null;
  const one = (!settings.free && !settings.guest && /^[\p{L}\p{M}'’ʼ-]{2,40}$/u.test(text)) || !!known;
  bar.classList.toggle("one-word", !!one);
  box.hidden = !one;
  const n = ++wordAsked;
  if (!one) return;
  const put = (meaning, wait) => {
    const b = document.createElement("b");
    b.textContent = text.replace(/\u0301/g, "");
    box.replaceChildren(b, ` — ${meaning}`);
    box.classList.toggle("wait", !!wait);
  };
  window.ReadingTime?.count("word");
  const mine = window.Gloss?.lookup(text) || known;
  // A name from the book's list counts as one from the list too (the hit rate on /admin/reader), and apart.
  if (mine) return window.ReadingTime?.count("word-list"), mine.name && window.ReadingTime?.count("word-name"), put(mine.gloss);
  put("…", true);
  const c = sel.context || {};
  const sentence = [String(c.before || "").split(/(?<=[.!?…])\s+/).pop(), text, String(c.after || "").split(/(?<=[.!?…])\s/)[0]].join(" ").replace(/\s+/g, " ").trim().slice(-600);
  window.reader
    .word({ word: text, sentence, title: c.bookTitle || "", author: c.author || "", book: current?.path || "", cfi: typeof sel.cfiRange === "string" ? sel.cfiRange : "" })
    .then((r) => {
      if (r.index) window.ReadingTime?.count("word-index");
      if (n === wordAsked) put(r.text || "не вдалося", !r.text);
    })
    .catch(() => n === wordAsked && put("немає зв'язку", true));
}

// A passage that is not Ukrainian is translated on the card at once, like one word's meaning (Max 2026-12-30: no
// «Переклад» button, it did not fit on his Android). It waits until the selection's ends rest, a new selection stops
// the one under way, and the same passage again comes from memory. Nothing is kept in «Запитання»: more is asked with
// «Пояснити» or a question. A long passage (a page taken for a note), a guest (a daily limit of explanations) and a
// reader who switched Claude off get «Перекласти» to tap instead. Who doesn't like it turns it off in «Вигляд»
// (settings.autoTranslate, Max the same day): the card has «Переклад» in its row again, a kept card in the panel.
const TR_AUTO_MAX = 1000;
const TR_WAIT = 500; // ms, on top of epub.js's own 250 after the last change of the selection
const trKept = new Map(); // `${book}|${passage}` -> its translation, this visit's last 50
let barAt = null; // the selection's place: a computer's card is placed again when it grows
let tr = null; // the translation under way: { id, key, text, timer }
let trCount = 0;
const trKey = (sel) => `${current?.path}|${sel.text}`;
function trStop() {
  if (!tr) return;
  clearTimeout(tr.timer);
  const { id } = tr;
  tr = null;
  window.reader.abort(id);
}
// text: the translation so far; wait: a grey line instead of it; go: «Перекласти» to tap. All empty: only the passage.
function trShow({ text = "", wait = "", go = false } = {}) {
  const bar = $("#sel-toolbar");
  const box = bar.querySelector(".st-tr");
  box.hidden = !text && !wait;
  box.classList.toggle("wait", !text);
  if (text) box.innerHTML = md(text);
  else box.textContent = wait;
  bar.classList.toggle("translated", !!text || wait === "…");
  bar.querySelector(".st-tr-go").hidden = !go;
  if (barAt && !bar.classList.contains("hidden") && !PHONE.matches && !TOUCH.matches) showSelToolbar(barAt.range, barAt.frame);
}
function trCard(sel) {
  // The same passage again (a tap on the card, an end moved and put back): what is there or on its way stays.
  if (tr?.key === trKey(sel)) return;
  trStop();
  $("#sel-toolbar .st-tr").scrollTop = 0;
  const foreign = /\p{L}{2}/u.test(sel.text) && !isUkrainian(sel.text, sel.context);
  const byButton = settings.autoTranslate === "off";
  $('#sel-toolbar [data-action="translate"]').hidden = !foreign || !byButton;
  if (!foreign || byButton || $("#sel-toolbar").classList.contains("one-word")) return trShow();
  const kept = trKept.get(trKey(sel));
  if (kept) return trShow({ text: kept });
  if (navigator.onLine === false) return trShow();
  if (settings.free || settings.guest || AiConsent.off() || sel.text.length > TR_AUTO_MAX) return trShow({ go: true });
  trStart(sel, TR_WAIT);
}
function trStart(sel, delay) {
  trStop();
  const mine = (tr = { id: `tr${++trCount}`, key: trKey(sel), text: "", timer: 0 });
  trShow({ wait: "…" });
  mine.timer = setTimeout(() => {
    if (delay) window.ReadingTime?.count("auto-translate");
    window.reader.explain(mine.id, { context: { ...sel.context, book: current?.path }, mode: "translate", quick: true });
  }, delay);
}
window.reader.onAiEvent((id, ev) => {
  if (!tr || id !== tr.id) return;
  if (ev.type === "text") {
    tr.text += ev.text;
    return trShow({ text: tr.text });
  }
  const { key, text } = tr;
  tr = null;
  if (ev.type === "done" && text) {
    trKept.set(key, text);
    if (trKept.size > 50) trKept.delete(trKept.keys().next().value);
  } else trShow({ wait: ev.type === "error" ? ev.message : "Не вдалося перекласти.", go: true });
});

// The selection's question field: «Пояснити» asks for an explanation, a question turns it into «Запитати».
function setAskField(text) {
  const field = $("#st-q");
  field.value = text;
  syncAskField();
}
function syncAskField() {
  const has = !!$("#st-q").value.trim();
  const bar = $("#sel-toolbar");
  bar.classList.toggle("asking", has);
  bar.querySelector('[data-action="explain"] span').textContent = has ? "Запитати" : "Пояснити";
}
$("#st-q").addEventListener("input", syncAskField);
$("#st-q").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("#sel-toolbar [data-action=explain]").click();
  } else if (e.key === "Escape") {
    e.preventDefault();
    hideSelToolbar(true);
  }
});
// The card rides above the keyboard by itself (keyboardGap), so an iPhone must not move the page for the field as well:
// a tap focuses it here, without the scroll (2026-12-31). A tap in the focused field moves the cursor as usual.
{
  const field = $("#st-q");
  let at = null;
  field.addEventListener("touchstart", (e) => (at = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp } : null), { passive: true });
  field.addEventListener("touchend", (e) => {
    const from = at;
    const to = e.changedTouches[0];
    at = null;
    if (!from || !PHONE.matches || document.activeElement === field) return;
    if (Math.hypot(to.clientX - from.x, to.clientY - from.y) > 10 || e.timeStamp - from.t > 500) return;
    e.preventDefault();
    field.focus({ preventScroll: true });
  });
}
// Typing a question takes the focus out of the book, and the browser may drop the selection there; the passage
// stays marked while the question is written.
let askMark = "";
$("#st-q").addEventListener("focus", () => {
  const cfi = pendingSelection?.cfiRange;
  if (!rendition || !cfi || !String(cfi).startsWith("epubcfi") || askMark === cfi) return;
  dropAskMark();
  try {
    rendition.annotations.highlight(cfi, {}, () => {}, "st-hl", highlightStyle());
    askMark = cfi;
    for (const c of rendition.getContents()) c.window.getSelection()?.removeAllRanges();
  } catch {
    /* cosmetic */
  }
});
function dropAskMark() {
  if (!askMark) return;
  try {
    // The explanation's yellow may have taken the passage's mark over (same cfi): that one stays.
    const now = rendition?.annotations._annotations?.[encodeURI(askMark + "highlight")];
    if (!now || now.className === "st-hl") rendition?.annotations.remove(askMark, "highlight");
  } catch {
    /* ignore */
  }
  askMark = "";
}
// The phone's keyboard covers the bottom of the screen: the card rides above it. Android's app shrinks the window
// itself for the keyboard, and its own resize can come after the visual viewport's: counted only then, the card
// stayed a keyboard's height up the page until the next key moved it down (bug report №21, 2026-11-20).
// When the window itself got a keyboard's height shorter than it was at this width, nothing covers the page any
// more: the visual viewport of Android's web view still came out a keyboard shorter, so the card went up twice, to the
// top of the screen under the status bar (bug report №41, 2026-11-22). A browser (and iOS) keeps the window's height.
const fullHeight = new Map(); // window width → its tallest height seen
function keyboardGap() {
  const vv = window.visualViewport;
  const tall = Math.max(fullHeight.get(innerWidth) || 0, innerHeight);
  fullHeight.set(innerWidth, tall);
  const shrunk = tall - innerHeight > 120;
  const kb = shrunk ? 0 : Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
  document.body.style.setProperty("--kb", `${Math.round(kb)}px`);
}
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", keyboardGap);
  // An iPhone also moves the whole page up for a focused field, after the resize: uncounted, the card went up twice, off
  // the top of the screen (Kolia's video, 2026-12-31).
  window.visualViewport.addEventListener("scroll", keyboardGap);
  addEventListener("resize", keyboardGap);
  keyboardGap(); // the window's height before any keyboard
}

// No translation in Ukrainian books (Max, 2026-10-26): the book says so, or the text has і/ї/є/ґ. A word without
// them («вигнання») is judged with the text around it (Max 2026-11-27, bot №75).
function isUkrainian(text, ctx) {
  const lang = String(book?.packaging?.metadata?.language || "").toLowerCase();
  return lang.startsWith("uk") || (bookUk && /[а-я]/i.test(text)) || /[іїєґ]/i.test(text) || (/[а-я]/i.test(text) && !/[ыэъё]/i.test(text) && /[іїєґ]/i.test(`${String(ctx?.before || "").slice(-400)} ${String(ctx?.after || "").slice(0, 400)}`));
}

function showSelToolbar(range, frame) {
  hideWelcomeHint();
  const rect = range.getBoundingClientRect();
  const bar = $("#sel-toolbar");
  bar.classList.remove("hidden");
  // A notice at the bottom (a guest's welcome, «Додано книжку») would cover the bar on a phone; it has
  // been read by now. An upload still running keeps its progress.
  if (!$("#notice").classList.contains("busy")) $("#notice").classList.add("hidden");
  // Phone (Safari and the app alike): the bar sits at the bottom of the screen (CSS), clear of
  // the system Copy / Translate menu, which the app cannot reliably hide either.
  // Desktop: above the selection, or below when there is no room.
  if (PHONE.matches) return bar.removeAttribute("style");
  if (TOUCH.matches) {
    // iPad: bottom of the page column (CSS), centred under the book rather than the whole window.
    const r = $("#reader").getBoundingClientRect();
    bar.removeAttribute("style");
    bar.style.left = `${r.left + r.width / 2}px`;
    return;
  }
  // The yellow's menu: over the start of the passage, ~10px above the line; under its end when there is no room
  // (turn 10, 10c). The question card (2026-11-03): under the selection, so it stays in sight; over it when the
  // card does not fit below.
  const first = range.getClientRects()[0] || rect;
  let top, left;
  if (bar.classList.contains("mark")) {
    const above = frame.top + first.top - bar.offsetHeight - 10;
    left = frame.left + first.left + Math.min(first.width, 200) / 2 - bar.offsetWidth / 2;
    top = Math.max(8, above < 8 ? frame.top + rect.bottom + 10 : above);
  } else {
    const below = frame.top + rect.bottom + 12;
    const above = frame.top + rect.top - bar.offsetHeight - 12;
    left = frame.left + first.left;
    top = below + bar.offsetHeight <= window.innerHeight - 8 ? below : Math.max(8, above);
  }
  bar.style.top = `${top}px`;
  bar.style.left = `${Math.min(Math.max(8, left), window.innerWidth - bar.offsetWidth - 8)}px`;
}

// A chapter that epub.js reports as displayed can still come up blank (seen in the iPhone app).
// Say so after a moment, with the way out, instead of a silent white screen.
function watchFirstPage() {
  const mine = rendition;
  setTimeout(() => {
    if (!rendition || rendition !== mine) return;
    const doc = rendition.getContents()[0]?.document;
    const shown = doc?.body && (doc.body.scrollHeight > 0 || doc.body.textContent.trim());
    if (shown) return;
    showNotice("Сторінка не відобразилась. Тапніть назву книжки вгорі, щоб повернутись у бібліотеку.", false);
  }, 4000);
}

let selGoneTimer = 0;
// force: the book closed or the reader said so (Esc, a question sent); otherwise a question being written
// keeps the card, though the selection it came from is gone.
function hideSelToolbar(force) {
  const bar = $("#sel-toolbar");
  // The tap that opened the yellow's menu also looks like a click that clears the selection.
  if (bar.classList.contains("mark") && Date.now() - markShownAt < 400) return;
  if (force !== true && !bar.classList.contains("hidden") && !bar.classList.contains("mark") && document.activeElement === $("#st-q")) return;
  if (document.activeElement === $("#st-q")) $("#st-q").blur();
  bar.classList.add("hidden");
  trStop();
  dropAskMark();
}

// A click on the card keeps the selection in the book; the question field takes the focus as usual.
$("#sel-toolbar").addEventListener("mousedown", (e) => e.target.closest("textarea") || e.preventDefault());
$("#sel-toolbar").addEventListener("click", (e) => {
  const action = e.target.closest("[data-action]")?.dataset.action;
  if (!action) return;
  if ($("#sel-toolbar").classList.contains("mark")) return onMarkAction(action);
  if (!pendingSelection) return;
  const snapshot = pendingSelection;
  const question = $("#st-q").value.trim();
  // A free book read without an account: explanations and notes come with one (they cost Max tokens).
  if (settings.free) {
    hideSelToolbar();
    showNotice("Пояснення, питання і нотатки працюють після входу. Це безкоштовно, потрібна лише пошта.", false);
    return noticeLink(settings.free.signIn, "Увійти");
  }
  if (action === "tr-now") return trStart(snapshot, 0);
  hideSelToolbar(true);
  try {
    for (const c of rendition?.getContents?.() || []) c.window.getSelection()?.removeAllRanges();
  } catch {
    /* ignore */
  }
  if (action === "note") {
    // A question written but kept as a note: it becomes the note's thought.
    addNote({ ...snapshot, comment: question });
  } else {
    startExplanation(snapshot, action === "translate" ? { mode: "translate" } : { question });
  }
});

// Dictated words tidied with this book's title (dictation.js).
const dictationTidy = (said) => (window.reader.tidy && current && !settings.free ? window.reader.tidy(current.title, current.author, said) : said);

function onMarkAction(action) {
  const conv = pendingMark;
  markShownAt = 0;
  hideSelToolbar();
  if (!conv) return;
  if (action === "open") return openConvCard(conv);
  // A note takes the yellow's place: its own bars or underline mark the passage from now on.
  unhighlightConv(conv);
  if (action === "mark-note") addNote({ cfiRange: conv.cfiRange, text: conv.context.selection, context: conv.context });
}

// ---------- Explanations panel ----------

// «Згадані книжки» (mentions.js): a book's title is a link the reader can tap; an explanation kept before the links
// (`chatId`) gets them on the words the server found.
// A passage quoted whole at a paragraph's start (**«…»**, how a marked photo's answer begins) is shown shorter (Max
// 2026-12-13: «я памʼятаю сторінку, яку щойно сфоткав»), in whole sentences only (Max the same day: a sentence cut at
// both ends was hard to follow): the first and the last, or only the first and «…». Only on screen: the kept answer
// stays whole, so «В нотатки» still saves the whole passage (paper.js marksQuoted).
function quoteSentences(q) {
  return q.trim().split(/(?<=[.!?…][»"”)]?)\s+(?=[«"“„(]?[A-ZА-ЯІЇЄҐ])/u);
}
function shortQuote(q, open) {
  const words = (x) => x.split(/\s+/).length;
  if (words(q) <= 30) return q;
  // The marks often start or end mid-sentence («…the gamble and secret of the chromosomes. In any case a challenge…»):
  // such a piece is no whole sentence, so it is never the one shown (Max 2026-12-14: only the piece before the sentence
  // he circled showed, and he took it for another passage).
  const ss = quoteSentences(q);
  const head = ss.length > 1 && /^(…|\.\.\.|[a-zа-яіїєґ])/u.test(ss[0]);
  const tail = !open && ss.length > 1 && /(…|\.\.\.)$/.test(ss[ss.length - 1]);
  const whole = ss.slice(head ? 1 : 0, tail ? -1 : undefined);
  const pre = head ? "… " : "";
  if (open) return whole.length > 1 ? `${pre}${whole[0]} …` : q; // still streaming in: its first whole sentence once it is whole
  if (!whole.length) return q;
  if (whole.length === 1) return head || tail ? `${pre}${whole[0]}${tail ? " …" : ""}` : q;
  const [first, last] = [whole[0], whole[whole.length - 1]];
  if (whole.length > 2 && words(first) + words(last) <= 45) return `${pre}${first} … ${last}`;
  return `${pre}${first} …`;
}
function shortQuotes(text) {
  return String(text || "")
    .replace(/^\*\*([«"“„])([^\n]+?)([»"”“])\*\*/gm, (m, o, q, c) => `**${o}${shortQuote(q)}${c}**`)
    .replace(/^\*\*([«"“„])([^\n»"”]+)$(?![\s\S])/m, (m, o, q) => `**${o}${shortQuote(q, true)}**`);
}
function md(text, chatId) {
  const M = window.Mentions;
  const html = DOMPurify.sanitize(marked.parse(M ? M.prep(text, chatId) : text || ""));
  return M ? M.post(html) : html;
}
// The kept explanations drawn before the book's list of titles came: drawn again with their links.
window.relinkAnswers = () => {
  for (const conv of conversations.values()) {
    if (!conv.sid || conv.busy) continue;
    const els = conv.card.querySelectorAll(".thread .answer");
    if (els.length === conv.turns.length) conv.turns.forEach((t, i) => (els[i].innerHTML = md(t.a, conv.sid)));
  }
};

function modelLabel(model) {
  const fast = /-fast$/.test(model || "");
  return (model || "")
    .replace(/-fast$/, "")
    .replace(/^claude-/, "")
    .replace(/-(\d+)-(\d+)$/, " $1.$2")
    .replace(/-(\d+)$/, " $1")
    .replace(/^./, (c) => c.toUpperCase()) + (fast ? ", швидко" : "");
}

// «Пояснити» explains; «Переклад» (on an explanation's card) only translates the same passage.
function startExplanation(selection, { mode = "explain", question = "" } = {}) {
  showPanel(true, "cards");

  // Same selection already explained: just bring that card into view. A question about it is a new one.
  for (const conv of question ? [] : conversations.values()) {
    if ((conv.cfiRange === selection.cfiRange || conv.context.selection === selection.context.selection) && conv.mode === mode) {
      highlightConv(conv);
      window.PhoneRead?.showConv(conv);
      conv.card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      flash(conv.card);
      return conv.card;
    }
  }

  const conv = makeConv({ cfiRange: selection.cfiRange, context: selection.context, mode });
  // The new card is at the top; bring it into view even if the list was scrolled down.
  $("#panel-body").scrollTop = 0;
  highlightConv(conv);
  window.PhoneRead?.convStarted(conv);
  runTurn(conv, question || null);
  return conv.card;
}

// A card in the panel with its talk. New ones and kept ones (reopening the book) are made the same way.
function makeConv({ cfiRange, context, mode, sid: keptId }) {
  const id = `r${++reqCounter}`;
  const card = document.createElement("article");
  card.className = mode === "translate" ? "card translation" : "card";
  card.dataset.id = id;
  const quote = context.selection || "";
  card.innerHTML = `
    <blockquote class="quote"></blockquote>
    <div class="thread"></div>
    <div class="meta"><span class="model"></span>
      <span class="actions">
        <button class="link more hidden" title="Пояснити детальніше">Детальніше</button>
        <button class="link stop hidden">Зупинити</button>
        <button class="link retry hidden">Ще раз</button>
      </span>
    </div>
    <div class="c-acts"><span class="where"></span><button type="button" class="link c-note hidden">В нотатки</button><button type="button" class="link c-other hidden"></button><button type="button" class="link forget hidden">Видалити</button>${aiReportButton("link")}</div>
    <form class="followup"><input type="text" placeholder="Уточнити…" enterkeyhint="send" /><button type="submit" class="ask" aria-label="Запитати"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></form>`;
  card.querySelector(".quote").textContent = quote.length > 280 ? quote.slice(0, 280) + "…" : quote;
  if (!quote) card.classList.add("c-book"); // a question about the book, no passage
  $("#q-head").after(card);

  // sid: the id it is kept under on the server; turns: [{ q, a }] answered so far.
  const sid = keptId || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const conv = { id, sid, card, mode, cfiRange, context, messages: null, turns: [], at: Date.now(), busy: false };
  conversations.set(id, conv);

  card.querySelector(".forget").onclick = () => forgetConv(conv);
  // «Запитання» (2026-11-03): a folded question opens in its place; «До тексту» goes to its passage (or the page
  // it was asked on), «В нотатки» keeps the passage.
  card.addEventListener("click", (e) => {
    if (e.target.closest("button, a, input, form")) return;
    // An open one folds by a tap on its first line, the passage (or a book question's first question), as a paper
    // book's question does (Max 2026-12-05).
    if (!card.classList.contains("m-off")) {
      const head = card.querySelector(".quote:not(:empty)") || card.querySelector(".thread > .question");
      if (head && head.contains(e.target) && !getSelection().toString()) {
        window.ReadingTime?.count("card-fold");
        if (window.PhoneRead?.showConv) window.PhoneRead.showConv(null);
        else card.classList.add("m-off"), listCards();
      }
      return;
    }
    openConvCard(conv);
    highlightConv(conv);
  });
  // The chapter · page line takes you to the passage (Max 2026-11-03: no «До тексту» button).
  card.querySelector(".c-acts .where").onclick = (e) => {
    if (!e.currentTarget.classList.contains("c-go")) return;
    e.stopPropagation();
    goToConv(conv);
  };
  card.querySelector(".c-note").onclick = () =>
    addNote({ cfiRange: conv.cfiRange, text: conv.context.selection, context: conv.context }).then(() => syncConvActs(conv));
  // A translation can be explained and an explanation translated without selecting the passage again
  // (Max, 2026-11-10); a card the passage already has just comes into view.
  card.querySelector(".c-other").textContent = mode === "translate" ? "Пояснити" : "Переклад";
  card.querySelector(".c-other").onclick = async (e) => {
    e.stopPropagation();
    // A card kept from an earlier visit has only its words; the text around them comes from the book again.
    const context = conv.context.before === undefined ? await noteContext({ text: conv.context.selection, cfi: conv.cfiRange, chapter: conv.context.chapter }) : conv.context;
    startExplanation({ cfiRange: conv.cfiRange, context }, { mode: conv.mode === "translate" ? "explain" : "translate" });
  };
  syncConvActs(conv);
  queueMicrotask(listCards);
  card.querySelector(".followup input").oninput = (e) => card.querySelector(".followup").classList.toggle("filled", !!e.target.value.trim());

  card.querySelector(".stop").onclick = () => window.reader.abort(conv.reqId);
  card.querySelector(".more").onclick = () => {
    if (conv.busy || !conv.messages) return;
    card.querySelector(".more").classList.add("hidden");
    runTurn(conv, "Детальніше");
  };
  card.querySelector(".retry").onclick = () => {
    // The failed turn never reached conv.messages, so only its DOM needs undoing.
    const thread = conv.card.querySelector(".thread");
    thread.lastElementChild?.remove();
    if (conv.lastQuestion) thread.lastElementChild?.remove();
    runTurn(conv, conv.lastQuestion);
  };
  card.querySelector(".followup").onsubmit = (e) => {
    e.preventDefault();
    const input = card.querySelector(".followup input");
    const q = input.value.trim();
    if (!q || conv.busy) return;
    input.value = "";
    card.querySelector(".followup").classList.remove("filled");
    runTurn(conv, q);
    window.PhoneRead?.sheetFull();
  };

  if (mode === "translate") card.querySelector(".followup input").placeholder = "Запитати про переклад…";
  return conv;
}

function runTurn(conv, question) {
  conv.lastQuestion = question;
  const thread = conv.card.querySelector(".thread");
  if (question) {
    const q = document.createElement("div");
    q.className = "question";
    q.textContent = question;
    thread.appendChild(q);
  }
  const answer = document.createElement("div");
  answer.className = "answer streaming";
  answer.innerHTML = `<span class="dots"><i></i><i></i><i></i></span>`;
  thread.appendChild(answer);

  let request;
  if (!conv.messages) {
    // The book and the place let the server add this reader's recent explanations in the book (server/index.js
    // earlierExplained), so a new one doesn't retell them.
    request = { context: { ...conv.context, question: question || undefined, book: current?.path, cfi: typeof conv.cfiRange === "string" ? conv.cfiRange : undefined }, mode: conv.mode };
  } else {
    request = { messages: [...conv.messages, { role: "user", content: question }], mode: conv.mode };
  }

  const reqId = `${conv.id}-${Date.now()}`;
  conv.reqId = reqId;
  conv.busy = true;
  conv.answerEl = answer;
  conv.text = "";
  setBusy(conv, true);
  window.reader.explain(reqId, request);
}

function setBusy(conv, busy) {
  conv.card.querySelector(".stop").classList.toggle("hidden", !busy);
  conv.card.querySelector(".retry").classList.add("hidden");
  if (busy) conv.card.querySelector(".more").classList.add("hidden");
  conv.card.querySelector(".followup input").disabled = busy;
}

window.reader.onAiEvent((reqId, ev) => {
  const conv = [...conversations.values()].find((c) => c.reqId === reqId);
  if (!conv) return;
  const el = conv.answerEl;
  if (ev.type === "text") {
    conv.text += ev.text;
    el.innerHTML = md(conv.text);
    return;
  }
  conv.busy = false;
  setBusy(conv, false);
  el.classList.remove("streaming");
  if (ev.type === "done") {
    conv.messages = ev.messages;
    if (conv.text) {
      conv.turns.push({ q: conv.lastQuestion || "", a: conv.text });
      conv.model = ev.model || "";
      saveConv(conv);
    }
    conv.card.querySelector(".forget").classList.remove("hidden");
    // One "more detail" per card: after it, the follow-up field is the way to ask further.
    if (conv.mode !== "translate" && conv.lastQuestion !== "Детальніше") conv.card.querySelector(".more").classList.remove("hidden");
    conv.card.querySelector(".model").textContent = (conv.mode === "translate" ? "Переклад · " : "") + modelLabel(ev.model) + (ev.truncated ? " · обрізано" : "");
    if (!conv.text) el.innerHTML = `<em>Порожня відповідь.</em>`;
  } else if (ev.type === "aborted") {
    if (!conv.text) el.innerHTML = `<em>Зупинено.</em>`;
    conv.card.querySelector(".retry").classList.remove("hidden");
  } else if (ev.type === "error") {
    el.innerHTML = "";
    const err = document.createElement("div");
    err.className = "error";
    err.textContent = ev.message;
    el.appendChild(err);
    conv.card.querySelector(".retry").classList.remove("hidden");
    if (/налаштуваннях/.test(ev.message)) openSettings();
  }
});

function flash(card) {
  card.classList.remove("flash");
  void card.offsetWidth;
  card.classList.add("flash");
}

// Phone: the explanations sheet is resized by dragging its header; the height is remembered on this device.
// Dragging it down past the lowest height, or flicking it down, puts it away like an iOS sheet.
(() => {
  const head = $("#panel .panel-head");
  const panel = $("#panel");
  const MIN = 0.15, MAX = 0.85;
  const clamp = (f) => Math.min(MAX, Math.max(MIN, f));
  const setTop = (f) => document.body.style.setProperty("--panel-top", `${(f * 100).toFixed(1)}%`);
  let rest = 0.6; // the height the sheet comes back at
  try {
    const saved = Number(localStorage.getItem("panelTop"));
    if (saved) rest = clamp(saved);
  } catch {}
  setTop(rest);
  // While the finger moves, the sheet is only shifted (transform), at the tallest it can get: a new height at every
  // move laid the whole list out again and went in jerks on an iPhone (2026-12-31). The height is set once, at the end.
  const list = $("#panel-body");
  let drag = null;
  head.addEventListener("pointerdown", (e) => {
    if (!PHONE.matches || e.target.closest("button")) return;
    drag = { id: e.pointerId, from: e.clientY, y: e.clientY, t: e.timeStamp, v: 0 };
    head.setPointerCapture(e.pointerId);
  });
  function lift() {
    const { top, height } = $("#layout").getBoundingClientRect();
    const at = panel.getBoundingClientRect().top;
    const tall = Math.min(at, top + height * MIN);
    Object.assign(drag, { box: { top, height }, at, tall, moved: true });
    panel.classList.add("dragging");
    const kept = list.scrollTop;
    list.style.paddingBottom = `${at - tall}px`; // the list keeps its place in the taller sheet
    panel.style.top = `${tall}px`;
    panel.style.transform = `translateY(${at - tall}px)`;
    list.scrollTop = kept;
  }
  head.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved) {
      if (Math.abs(e.clientY - drag.from) < 3) return;
      lift();
    }
    const dt = e.timeStamp - drag.t;
    if (dt > 0) drag.v = (e.clientY - drag.y) / dt; // px per ms, positive is down
    drag.y = e.clientY;
    drag.t = e.timeStamp;
    // The head stays under the finger where it was taken. Below the lowest height the sheet follows the finger off the
    // screen; above the top it stops.
    const y = Math.max(drag.tall, drag.at + e.clientY - drag.from);
    drag.f = (y - drag.box.top) / drag.box.height;
    panel.style.transform = `translateY(${y - drag.tall}px)`;
  });
  const end = (e) => {
    if (!drag) return;
    const { f, v, moved } = drag;
    drag = null;
    if (!moved) return;
    const away = e.type === "pointerup" && (f > MAX + 0.04 || (v > 0.8 && f > rest));
    if (!away) rest = clamp(f);
    // The real height where the finger left it, with no transition; only then may it slide.
    setTop(f);
    panel.style.top = panel.style.transform = list.style.paddingBottom = "";
    void panel.offsetHeight;
    panel.classList.remove("dragging");
    if (away) {
      // Put away: it slides down from where the finger left it, and opens next time at its old height.
      showPanel(false);
      setTimeout(() => setTop(rest), 260);
      return;
    }
    setTop(rest);
    try { localStorage.setItem("panelTop", String(rest)); } catch {}
  };
  head.addEventListener("pointerup", end);
  head.addEventListener("pointercancel", end);
})();

// The yellow marks only the explanation being read. Once its card is out of sight (the panel closed, the
// Notes tab, a newer explanation) the yellow goes and a small asterisk after the passage stays, like a
// footnote: a tap on it opens the explanation again (Max, 2026-10-27: «прибирати автоматично, але залишати
// asterisk як типу сноску»). A tap on the yellow offers the explanation, a note or removing it.
function highlightConv(conv) {
  if (!conv.context.selection || !String(conv.cfiRange).startsWith("epubcfi")) return;
  for (const other of conversations.values()) if (other !== conv && other.marked === "yellow") starConv(other);
  try {
    unhighlightConv(conv);
    rendition.annotations.highlight(conv.cfiRange, { id: conv.id }, () => showMarkToolbar(conv), "ai-hl", highlightStyle());
    conv.marked = "yellow";
  } catch {
    /* highlighting is cosmetic */
  }
}

// Put away, an explanation shows its first two lines under the paragraph its passage ends in; a tap opens the whole
// of it there and closes it again (Max 2026-11-17, like the articles' inline block: a long explanation's underline
// took every tap on its lines, so a «Словничок» word or a selection for a note under it did nothing). Nothing is
// drawn over the passage. The block is CSS (the paragraph's ::after, its text in data-ask): the book's own DOM, and
// so every saved place, note and CFI, stay as they are; the pages after it move down, as in a book with a note.
function starConv(conv, draw = true) {
  unhighlightConv(conv);
  if (!conv.context.selection || !String(conv.cfiRange).startsWith("epubcfi")) return;
  conv.marked = "star";
  if (draw) for (const contents of rendition?.getContents() || []) askBlocks(contents);
}

function askText(conv) {
  const div = document.createElement("div");
  div.innerHTML = md(conv.turns?.[0]?.a || "");
  const out = [];
  for (const el of div.children) {
    if (el.matches("ul, ol")) out.push([...el.children].map((li) => `• ${li.textContent.trim()}`).join("\n"));
    else if (el.textContent.trim()) out.push(el.textContent.trim());
  }
  return out.join("\n\n");
}

// The block element (a paragraph, a verse line, a list item) the passage's last words are in.
function askHost(range) {
  const doc = range.startContainer.ownerDocument;
  let node = range.endContainer;
  if (range.endOffset === 0 && node !== range.startContainer) {
    // The selection ran up to the start of the next paragraph: its last words are in the one before.
    const walk = doc.createTreeWalker(range.commonAncestorContainer, 4 /* NodeFilter.SHOW_TEXT */);
    let last = null;
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n !== node && range.intersectsNode(n) && n.nodeValue.trim()) last = n;
    if (last) node = last;
  }
  let el = node.nodeType === 1 ? node : node.parentElement;
  const win = doc.defaultView;
  while (el && el !== doc.body && win.getComputedStyle(el).display.startsWith("inline")) el = el.parentElement;
  return el && el !== doc.body ? el : null;
}

// Every put-away explanation of this chapter gets its block; one paragraph holds all that end in it.
function askBlocks(contents) {
  const doc = contents?.document;
  if (!doc?.body) return;
  const hosts = new Map();
  for (const conv of conversations.values()) {
    if (conv.marked !== "star" || !conv.turns?.[0]?.a) continue;
    let host = null;
    try {
      if (new ePub.CFI(conv.cfiRange).spinePos !== contents.sectionIndex) continue;
      const range = contents.range(conv.cfiRange);
      host = range && askHost(range);
    } catch {
      continue;
    }
    if (host) hosts.set(host, [...(hosts.get(host) || []), conv]);
  }
  let moved = false;
  for (const el of doc.querySelectorAll("[data-ask]")) if (!hosts.has(el)) el.removeAttribute("data-ask"), el.removeAttribute("data-ask-open"), (moved = true);
  for (const [el, convs] of hosts) {
    const text = convs.map(askText).join("\n\n");
    if (el.getAttribute("data-ask") !== text) el.setAttribute("data-ask", text), (moved = true);
    const open = convs.some((c) => c.askOpen);
    if (el.hasAttribute("data-ask-open") !== open) el.toggleAttribute("data-ask-open", open), (moved = true);
    el.chytaiAsks = convs;
  }
  if (moved) settleShift(rendition), redrawMarks();
}

// The text under a block moved: notes and the yellow are drawn again where their words are now.
function redrawMarks() {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const views = rendition?.views();
      for (const view of views?.all ? views.all() : views || []) view.pane?.render();
    })
  );
}

// A tap or a click at (x, y) in a chapter's frame on a block opens or closes it.
function askTap(x, y, doc) {
  for (const el of doc?.querySelectorAll("[data-ask]") || []) {
    const boxes = [...el.getClientRects()];
    const box = boxes.find((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom);
    if (!box) continue;
    // Below the paragraph's last line of text is the block.
    const text = doc.createRange();
    text.selectNodeContents(el);
    const lines = [...text.getClientRects()].filter((r) => r.left < box.right && r.right > box.left && r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
    const bottom = Math.max(box.top, ...lines.map((r) => r.bottom));
    if (y <= bottom + 2) continue;
    const open = !el.hasAttribute("data-ask-open");
    for (const conv of el.chytaiAsks || []) conv.askOpen = open;
    el.toggleAttribute("data-ask-open", open);
    redrawMarks();
    window.ReadingTime?.count(open ? "ask-open" : "ask-close");
    return true;
  }
  return false;
}

// The block's look, in the book's frame: the reader's sans, ochre like the explanation's card. The space under the
// text is a clear border, not padding: Safari's clamp leaves the third line showing in the padding.
function askCss(theme) {
  const dark = theme === "dark";
  const bar = dark ? "#d9a35a" : "#b5803a";
  // Its size follows the book's text, not its host's (bot №9, 2026-12-10: under a heading it was a heading's size):
  // --ask-base is the body's size in px, and a registered length keeps that px down the tree; without @property
  // (iOS before 16.4) it falls back to the host's em, as before.
  return `@property --ask-base{syntax:'<length>';inherits:true;initial-value:16px}
body{--ask-base:1em}
[data-ask]::after{content:attr(data-ask);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;
white-space:pre-line;margin:.6em 0 .9em;padding:.4em .75em 0 calc(.75em + 3px);box-shadow:inset 3px 0 ${bar};border-bottom:.45em solid transparent;border-radius:0 6px 6px 0;
background:${dark ? "rgba(217,163,90,.10)" : "rgba(181,128,58,.09)"};color:${dark ? "#bdb5a6" : "#4a453c"};
font:400 .78em/1.45 "Onest Variable",Onest,-apple-system,BlinkMacSystemFont,sans-serif;font-size:calc(var(--ask-base) * .78);font-style:normal;font-weight:400;
text-indent:0;text-align:left;hyphens:manual;letter-spacing:0;word-spacing:normal;text-transform:none;font-variant:normal;text-shadow:none;cursor:pointer;-webkit-user-select:none;user-select:none}
[data-ask][data-ask-open]::after{display:block;-webkit-line-clamp:unset;overflow:visible}`;
}

function unhighlightConv(conv) {
  try {
    if (conv.marked === "yellow") rendition?.annotations.remove(conv.cfiRange, "highlight");
  } catch {
    /* ignore */
  }
  const was = conv.marked;
  conv.marked = "";
  if (was === "star") for (const contents of rendition?.getContents() || []) askBlocks(contents);
}

function unhighlightConvs() {
  for (const conv of conversations.values()) unhighlightConv(conv);
}

// Panel closed or on another tab: the yellow turns into asterisks.
function starConvs() {
  for (const conv of conversations.values()) if (conv.marked === "yellow") starConv(conv);
}

let pendingMark = null; // the explanation whose yellow was tapped, for the toolbar
let markShownAt = 0;
function showMarkToolbar(conv) {
  let range;
  try {
    range = rendition.getRange(conv.cfiRange);
  } catch {
    /* fall back to opening the card */
  }
  // A click on a mark opens it in the sheet or the panel (turns 9, 10).
  if (!range || PHONE.matches || !TOUCH.matches) return openConvCard(conv);
  pendingMark = conv;
  markShownAt = Date.now();
  const bar = $("#sel-toolbar");
  bar.classList.add("mark");
  bar.querySelector('[data-action="open"]').textContent = conv.mode === "translate" ? "Переклад" : "Пояснення";
  showSelToolbar(range, range.startContainer.ownerDocument.defaultView.frameElement.getBoundingClientRect());
}

// An explanation's line under it: its page, as a paper book's (Max 2026-12-05: «І в поясненнях теж номер сторінки»),
// the chapter only until the pages are counted, then when.
function convWhere(conv) {
  const p = String(conv.cfiRange || "").startsWith("epubcfi") ? window.PhoneRead?.pageOf?.(conv.cfiRange) : null;
  conv.card.querySelector(".where").textContent = [p ? `стор. ${p.page}` : conv.context?.chapter, conv.when].filter(Boolean).join(" · ");
}
function openConvCard(conv) {
  showPanel(true, "cards");
  window.PhoneRead?.showConv(conv);
  conv.card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  flash(conv.card);
}

function showPanel(show, tab) {
  document.body.classList.toggle("panel-hidden", !show);
  if (tab) showTab(tab);
  window.PhoneRead?.panelShown(show);
  if (!show) starConvs();
  // epub.js needs a resize to reflow pages after the layout changes width.
  setTimeout(resizeView, 220);
}

function clearExplanations() {
  for (const conv of conversations.values()) if (conv.busy) window.reader.abort(conv.reqId);
  unhighlightConvs();
  conversations.clear();
  for (const c of $("#cards").querySelectorAll(".card")) c.remove();
  cardsAll = false;
  listCards();
}

// «Очистити» in the panel: the book's kept explanations go too.
$("#btn-clear").onclick = () => {
  if (current && window.reader.chatsClear) window.reader.chatsClear(current.path).catch(() => {});
  clearExplanations();
};

// Phone: «Очистити розмову» at the end of one explanation removes it and its mark in the text.
function forgetConv(conv) {
  if (conv.busy) window.reader.abort(conv.reqId);
  unhighlightConv(conv);
  conversations.delete(conv.id);
  conv.card.remove();
  if (current && conv.turns.length) window.reader.chatDelete?.(current.path, conv.sid).catch(() => {});
  listCards();
  renderNotes();
}

// ---------- «Запитання»: the list in the panel (2026-11-03, like a paper book's questions) ----------

// The open question on top of the others, then the last three folded and «Показати всі N» for the rest.
let cardsAll = false;
function listCards() {
  const cards = [...$("#cards").querySelectorAll(".card")];
  let folded = 0;
  let open = null;
  for (const c of cards) {
    // One question open at a time, as on a paper book's page; any other open one folds (Max 2026-11-03: he saw ~10).
    if (!c.classList.contains("m-off")) {
      if (!open) open = c;
      else c.classList.add("m-off");
    }
    const off = c.classList.contains("m-off");
    if (off) folded++;
    c.classList.toggle("c-more", !cardsAll && off && folded > 3);
  }
  const more = $("#cards-more");
  const hidden = cards.filter((c) => c.classList.contains("c-more")).length;
  more.textContent = `Показати всі ${cards.length}`;
  more.classList.toggle("hidden", !hidden);
  $("#panel-empty").classList.toggle("hidden", cards.length > 0);
  for (const conv of conversations.values()) syncConvActs(conv);
  $("#q-head").innerHTML = `Пояснення${cards.length ? ` · ${cards.length}` : ""}`;
  window.PhoneRead?.notesCount();
  window.PhoneRead?.syncPanelHead?.();
}
$("#cards-more").onclick = () => ((cardsAll = true), listCards());

function syncConvActs(conv) {
  const card = conv.card;
  const saved = notes.some((n) => n.cfi === conv.cfiRange);
  card.querySelector(".c-note").classList.toggle("hidden", !conv.context.selection || saved || !String(conv.cfiRange).startsWith("epubcfi"));
  card.querySelector(".c-other").classList.toggle("hidden", !conv.context.selection || (conv.mode !== "translate" && isUkrainian(conv.context.selection, conv.context)));
  card.querySelector(".c-acts .where").classList.toggle("c-go", !(!conv.cfiRange || !String(conv.cfiRange).startsWith("epubcfi") || !rendition));
}

// To the passage (or the page a book question was asked on); a phone puts the list away to show it.
function goToConv(conv) {
  if (!rendition || !String(conv.cfiRange).startsWith("epubcfi")) return;
  if (PHONE.matches) showPanel(false);
  rememberReturn();
  rendition.display(conv.cfiRange).then(() => highlightConv(conv)).catch(() => {});
}

// What is on the screen and just before it, for a question about the book.
function pageContext() {
  try {
    const loc = rendition?.currentLocation?.();
    if (!loc?.start) return {};
    const contents = rendition.getContents().find((c) => c.sectionIndex === loc.start.index) || rendition.getContents()[0];
    const doc = contents.document;
    const a = rendition.getRange(loc.start.cfi);
    let b = null;
    try {
      b = loc.end?.index === loc.start.index ? rendition.getRange(loc.end.cfi) : null;
    } catch {
      /* the end is in another chapter */
    }
    const r = doc.createRange();
    r.setStart(a.startContainer, a.startOffset);
    if (b) r.setEnd(b.endContainer, b.endOffset);
    else r.setEnd(doc.body, doc.body.childNodes.length);
    const ctx = extractContext(doc, r);
    return { page: ctx.selection.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim().slice(0, 5000), before: ctx.before };
  } catch {
    return {};
  }
}

// «Запитати» (the bottom bar on a phone, the header or Q on a computer): the list, its field ready.
function openAsk() {
  if (!current) return;
  showPanel(true, "cards");
  window.PhoneRead?.sheetFull();
  $("#panel-body").scrollTop = 0;
  setTimeout(() => $("#ab-q").focus(), PHONE.matches ? 0 : 60);
}

function askBook(question) {
  if (!current || !question) return;
  if (settings.free) {
    showNotice("Пояснення, питання і нотатки працюють після входу. Це безкоштовно, потрібна лише пошта.", false);
    return noticeLink(settings.free.signIn, "Увійти");
  }
  const loc = rendition?.currentLocation?.();
  const cfiRange = loc?.start?.cfi || (pdfView ? `pdf:${pdfView.viewer.currentPageNumber}` : "");
  const chapter = $("#chapter-label").textContent.trim();
  const conv = makeConv({ cfiRange, context: { selection: "", ...pageContext(), chapter, bookTitle: current.title, author: current.author }, mode: "explain" });
  window.PhoneRead?.convStarted(conv);
  runTurn(conv, question);
  listCards();
}

$("#ask-book").addEventListener("submit", (e) => {
  e.preventDefault();
  const field = $("#ab-q");
  const q = field.value.trim();
  if (!q) return field.focus();
  if (window.Dictation?.field() === "ab-q") window.Dictation.stop();
  field.value = "";
  field.blur();
  askBook(q);
});
$("#ab-q").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) e.preventDefault(), $("#ask-book").requestSubmit();
});
// «+ Нотатка»: a thought of the reader's own, kept at the page on screen.
function noteForm(open) {
  const form = $("#note-form");
  if (!open) window.Dictation.field() === "nf-text" && window.Dictation.stop();
  form.classList.toggle("hidden", !open);
  if (open) setTimeout(() => $("#nf-text").focus(), 30);
}
$("#note-add").onclick = () => noteForm($("#note-form").classList.contains("hidden"));
$("#note-form .nf-mic").onclick = () => window.Dictation.toggle("nf-text", "#note-form .nf-mic", dictationTidy);
$("#note-form").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("#nf-text").value.trim();
  if (!text || !current) return;
  const at = rendition?.currentLocation?.()?.start?.cfi || "";
  const note = { cfi: `mine:${Date.now().toString(36)}:${at}`, posKey: current.posKey, text, chapter: $("#chapter-label")?.textContent.trim() || "" };
  try {
    const saved = await notesStore.notesAdd(current.path, note);
    if (!notes.some((n) => n.id === saved.id)) notes.push(saved);
    $("#nf-text").value = "";
    noteForm(false);
    renderNotes();
  } catch (err) {
    if (err.message !== "login") showNotice(`Не вдалося зберегти нотатку: ${err.message}`, false);
  }
};
$("#ask-book .ab-mic").onclick = () => window.Dictation.toggle("ab-q", "#ask-book .ab-mic", dictationTidy);

// ---------- Kept explanations (Max 2026-11-03: saved like a paper book's questions) ----------

// Every answered turn keeps the card on the server, with the talk so far for follow-ups after a reopen.
function saveConv(conv) {
  if (!current || !window.reader.chatSave) return;
  conv.at = Date.now();
  // Put away while it was still coming: its block appears now that there is a text.
  if (conv.marked === "star") for (const contents of rendition?.getContents() || []) askBlocks(contents);
  window.reader
    .chatSave(current.path, {
      id: conv.sid, cfi: conv.cfiRange, posKey: current.posKey, mode: conv.mode, sel: conv.context.selection || "",
      chapter: conv.context.chapter || "", turns: conv.turns, messages: conv.messages, model: conv.model || "", at: conv.at,
    })
    .catch(() => {});
}

// Opening a book: its kept explanations, the device's copy at once (kv, a few ms) and the server's list when it comes.
// `first` is done once the cards are made, before the book's first page is laid out (askBlocks runs as a chapter
// renders): drawn after it, their blocks pushed the text down under the reader's eyes (Max 2027-01-02). With no copy
// on this device (the first opening) it waits for the server, never long.
const CHATS_WAIT = 400;
function askChats(path) {
  const list = window.reader.chatsList;
  const chats = { path, drawn: new Map() }; // drawn: id -> when it was last answered, of the cards made from the copy
  chats.asked = list && path ? list(path) : Promise.resolve([]);
  chats.asked.catch(() => {});
  const draw = (kept) => {
    if (chats.late || current?.path !== path || !kept?.length) return;
    for (const c of addChats(kept, path)) chats.drawn.set(c.id, c.at || 0);
  };
  const read = async () => draw((await window.reader.chatsKept?.(path).catch(() => null)) || (await chats.asked.catch(() => [])));
  chats.first = Promise.race([read().catch((err) => console.warn("could not draw explanations", err)), new Promise((done) => setTimeout(done, CHATS_WAIT))]).then(() => (chats.late = true));
  return chats;
}

// Cards for those of the list that have none yet; gives back the ones made.
function addChats(list, path) {
  const have = new Set([...conversations.values()].map((c) => c.sid));
  const reachable = (c) => (c.cfi.startsWith("pdf:") ? !!pdfView : !!rendition && (c.posKey || path) === current.posKey);
  const kept = list.filter((c) => !have.has(c.id) && reachable(c)).sort((a, b) => (a.at || 0) - (b.at || 0));
  for (const c of kept) {
    const conv = makeConv({ cfiRange: c.cfi, context: { selection: c.sel, chapter: c.chapter, bookTitle: current.title, author: current.author }, mode: c.mode, sid: c.id });
    conv.turns = c.turns || [];
    conv.messages = c.messages || null;
    conv.model = c.model || "";
    conv.at = c.at || 0;
    const thread = conv.card.querySelector(".thread");
    conv.turns.forEach((t) => {
      if (t.q) thread.insertAdjacentHTML("beforeend", `<div class="question"></div>`), (thread.lastElementChild.textContent = t.q);
      thread.insertAdjacentHTML("beforeend", `<div class="answer">${md(t.a, c.id)}</div>`);
    });
    conv.when = c.at ? new Date(c.at).toLocaleDateString("uk-UA", { day: "numeric", month: "long" }) : "";
    convWhere(conv);
    conv.card.querySelector(".forget").classList.remove("hidden");
    if (conv.mode !== "translate" && !conv.turns.some((t) => t.q === "Детальніше")) conv.card.querySelector(".more").classList.remove("hidden");
    conv.card.querySelector(".model").textContent = (conv.mode === "translate" ? "Переклад · " : "") + modelLabel(conv.model);
    conv.card.classList.add("m-off"); // a phone shows one explanation at a time
    if (!c.cfi.startsWith("pdf:")) starConv(conv, false);
  }
  return kept;
}

// The book is on screen: the server's list is joined to the cards made from the device's copy. One deleted or answered
// further on another device goes or is made again; what the reader touched here meanwhile stays as it is.
async function loadChats(chats = askChats(current?.path)) {
  const { path, drawn } = chats;
  await chats.first;
  if (!path || current?.path !== path) return;
  const show = () => {
    // The panel shows one explanation at a time: the newest kept one, until another is opened (one made again: the same).
    const all = [...conversations.values()];
    const was = window.PhoneRead?.shownConv();
    if (all.length && !all.includes(was)) window.PhoneRead?.showConv(all.find((c) => c.sid === was?.sid) || all.pop());
    listCards();
    showPendingChat();
  };
  if (drawn.size) show();
  let list;
  try {
    list = await chats.asked;
  } catch {
    return;
  }
  if (current?.path !== path) return;
  const now = new Map(list.map((c) => [c.id, c.at || 0]));
  const mine = [...conversations.values()];
  const gone = mine.filter((c) => drawn.has(c.sid) && !c.busy && c.at === drawn.get(c.sid) && now.get(c.sid) !== c.at);
  for (const conv of gone) {
    if (conv.marked === "yellow") unhighlightConv(conv);
    conversations.delete(conv.id);
    conv.card.remove();
  }
  // One of the copy's the reader deleted here while the list was on its way doesn't come back.
  const here = new Set(mine.map((c) => c.sid));
  const added = addChats(list.filter((c) => here.has(c.id) || !drawn.has(c.id)), path);
  if (!gone.length && !added.length) return;
  whenStill(() => { for (const contents of rendition?.getContents() || []) askBlocks(contents); });
  show();
}

// ---------- Notes: passages saved with "Зберегти", per reader and per book ----------

// The web bridge keeps notes on the server; the Mac app keeps them in this window's storage.
const notesStore = window.reader.notesList
  ? window.reader
  : (() => {
      const key = (bookPath) => `notes:${bookPath}`;
      const read = (bookPath) => {
        try {
          return JSON.parse(localStorage.getItem(key(bookPath))) || [];
        } catch {
          return [];
        }
      };
      const write = (bookPath, list) => localStorage.setItem(key(bookPath), JSON.stringify(list));
      return {
        notesList: async (bookPath) => read(bookPath),
        notesAdd: async (bookPath, note) => {
          const list = read(bookPath);
          const saved = list.find((n) => n.cfi === note.cfi) || { ...note, id: `n${Date.now()}`, comment: "", createdAt: Date.now() };
          if (!list.includes(saved)) write(bookPath, [...list, saved]);
          return saved;
        },
        notesUpdate: async (bookPath, id, patch) => write(bookPath, read(bookPath).map((n) => (n.id === id ? { ...n, ...patch } : n))),
        notesDelete: async (bookPath, id) => write(bookPath, read(bookPath).filter((n) => n.id !== id)),
      };
    })();

let notes = []; // notes of the open book, oldest first

// One panel like a paper book's page (Max 2026-11-03): the question field and «Запитання» on top, «Нотатки» under
// them. A «tab» is now where the panel is scrolled to: the top, or the notes (a note opened from the text).
let lastTab = "cards";
const panelTab = () => "cards";
function showTab(tab) {
  lastTab = tab;
  $("#btn-clear").classList.add("hidden");
  requestAnimationFrame(() => document.querySelectorAll(".note-comment").forEach(fitComment));
}

const notesTabShown = () => !document.body.classList.contains("panel-hidden") && lastTab === "notes";

// «Видалити» on a note, an e-book's or a paper book's (Max 2026-12-27; paper since bot №19): it leaves the list at once,
// the server deletes it when the notice with «Повернути» is gone. `back` puts it into the list again.
const NOTE_UNDO_MS = 8000;
const droppedNotes = new Map(); // note id → { timer, commit }
function dropNote(path, note, back) {
  const commit = () => {
    if (!keepNote(note.id)) return;
    notesStore.notesDelete(path, note.id).catch((err) => {
      if (err.message === "login") return;
      back();
      showNotice(`Не вдалося видалити нотатку: ${err.message}`, false);
    });
  };
  droppedNotes.set(note.id, { commit, timer: setTimeout(commit, NOTE_UNDO_MS) });
  showNotice("Нотатку видалено", false);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $("#notice").classList.add("hidden"), NOTE_UNDO_MS);
  const undo = document.createElement("button");
  undo.className = "link notice-link";
  undo.textContent = "Повернути";
  undo.dataset.act = "note-undo";
  undo.onclick = () => {
    $("#notice").classList.add("hidden");
    if (keepNote(note.id)) back();
  };
  $("#notice").append(undo);
}
// The deletion is called off: by «Повернути», or because the same passage was saved again (the server gives the same note).
function keepNote(id) {
  clearTimeout(droppedNotes.get(id)?.timer);
  return droppedNotes.delete(id);
}
window.addEventListener("pagehide", () => [...droppedNotes.values()].forEach((d) => d.commit()));

async function loadNotes() {
  const path = current?.path;
  notes = [];
  renderNotes();
  if (!path) return;
  // The device's copy at once, the server's list when it comes.
  const asked = notesStore.notesList(path);
  asked.catch(() => {});
  const kept = (await notesStore.notesKept?.(path).catch(() => null)) || [];
  if (current?.path !== path) return;
  if (kept.length) {
    notes = withNewer(kept.filter((n) => !droppedNotes.has(n.id)), notes, []);
    renderNotes();
    notes.forEach(markNote);
  }
  try {
    const list = await asked;
    if (current?.path !== path) return;
    const was = notes;
    notes = withNewer(list.filter((n) => !droppedNotes.has(n.id)), was, kept.filter((n) => !droppedNotes.has(n.id)));
    if (kept.length && JSON.stringify(notes) === JSON.stringify(was)) return;
    const have = new Set(was.map((n) => n.cfi));
    const now = new Set(notes.map((n) => n.cfi));
    was.filter((n) => !now.has(n.cfi)).forEach(unmarkNote);
    renderNotes();
    notes.filter((n) => !have.has(n.cfi)).forEach(markNote);
  } catch (err) {
    console.warn("could not load notes", err);
    if (!kept.length) renderNotes();
  }
}
// The server's list with what the reader did on the page while it was on its way: `kept` is the copy the page began
// with, `now` what it shows (one added is not in the copy, one deleted is only there).
function withNewer(list, now, kept) {
  const ids = (l) => new Set(l.map((x) => x.id));
  const [inList, inNow, inKept] = [ids(list), ids(now), ids(kept)];
  return [...list.filter((x) => inNow.has(x.id) || !inKept.has(x.id)), ...now.filter((x) => !inList.has(x.id) && !inKept.has(x.id))];
}

// Notes taken in one view of a PDF (as a book, or the original pages) only point into that view.
function noteReachable(note) {
  if (note.cfi.startsWith("pdf:")) return !!pdfView;
  return !!rendition && (note.posKey || current.path) === current.posKey;
}

// A note in the reader's own words («+ Нотатка», 2026-11-03) has no passage: its cfi is «mine:<id>:<the page's cfi>»,
// unique so that two thoughts on one page stay two notes, and nothing is drawn in the text for it.
const isMine = (note) => String(note?.cfi || "").startsWith("mine:");
const noteTarget = (note) => (isMine(note) ? note.cfi.split(":").slice(2).join(":") : note.cfi);

function markNote(note) {
  if (!rendition || !noteReachable(note) || isMine(note)) return;
  try {
    rendition.annotations.underline(note.cfi, { note: note.id }, () => openNote(note.id), "note-ul");
    decorateNoteMarks();
  } catch {
    /* marking is cosmetic */
  }
}

// epub.js draws a note as an underline mark (an SVG group over the page, with a rect per line);
// we draw a bar in each margin alongside those lines instead.
// The mark redraws itself on every relayout, so its render is wrapped once per mark.
function decorateNoteMarks() {
  const views = rendition?.views();
  for (const view of views?.all ? views.all() : views || []) {
    for (const { mark } of Object.values(view.underlines || {})) {
      if (mark.className !== "note-ul" || mark.bracketed) continue;
      const render = mark.render;
      mark.render = function () {
        render.call(this);
        drawBars(this);
      };
      mark.bracketed = true;
      mark.render();
    }
  }
}

// Turns 9 and 10: a note is a soft fill behind its lines (CSS on the line rects).
function drawBars(mark) {
  mark.element.classList.add("m-fill");
}

// Redraw a note's marks after its comment appeared or went away.
function redrawNote(note) {
  const views = rendition?.views();
  for (const view of views?.all ? views.all() : views || []) view.underlines?.[note.cfi]?.mark.render();
}

function unmarkNote(note) {
  try {
    rendition?.annotations.remove(note.cfi, "underline");
  } catch {
    /* ignore */
  }
}

async function addNote(selection) {
  if (!current) return;
  const note = {
    cfi: selection.cfiRange,
    posKey: current.posKey,
    text: selection.text || selection.context.selection,
    chapter: selection.context.chapter || "",
  };
  // The selection is done with once it is saved; clear it so the next tap turns the page.
  try {
    rendition?.getContents()[0]?.window.getSelection().removeAllRanges();
    if (pdfView) window.getSelection().removeAllRanges();
  } catch {
    /* ignore */
  }
  try {
    const saved = await notesStore.notesAdd(current.path, note);
    keepNote(saved.id);
    if (selection.comment && !saved.comment) {
      saved.comment = selection.comment;
      await notesStore.notesUpdate(current.path, saved.id, { comment: saved.comment }).catch(() => {});
    }
    if (!notes.some((n) => n.id === saved.id)) {
      notes.push(saved);
      markNote(saved);
    }
    renderNotes();
    toast("Додано в нотатки");
    if (notesTabShown()) openNote(saved.id);
  } catch (err) {
    if (err.message !== "login") showNotice(`Не вдалося зберегти нотатку: ${err.message}`, false);
  }
}

function openNote(id) {
  showPanel(true, "notes");
  const el = $(`#notes [data-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  flash(el);
}

// A note picked on the home screen: open its book (unless it is the one on screen) and go to the passage.
let pendingJump = null; // { path, note }
function openNoteInBook(path, note) {
  if (current?.path === path && (rendition || pdfView)) return goToNote(note);
  pendingJump = { path, note };
  window.reader.openPath(path);
}
// A kept explanation picked elsewhere (search): open its book, go to the passage and open its card.
let pendingChat = null; // { path, id }
function openChatInBook(path, id) {
  pendingChat = { path, id };
  if (current?.path === path && (rendition || pdfView)) return showPendingChat();
  window.reader.openPath(path);
}
function showPendingChat() {
  if (!pendingChat || pendingChat.path !== current?.path) return;
  const conv = [...conversations.values()].find((c) => c.sid === pendingChat.id);
  readerMoved.input = Date.now(); // the tap was on another screen
  if (!conv) return;
  pendingChat = null;
  goToNote({ cfi: conv.cfiRange });
  highlightConv(conv);
  openConvCard(conv);
}
function jumpIfPending() {
  if (!pendingJump || pendingJump.path !== current?.path) return;
  const { note } = pendingJump;
  readerMoved.input = Date.now(); // the tap was on another screen
  pendingJump = null;
  if (note.cfi.startsWith("pdf:") ? pdfView : rendition && (note.posKey || current.path) === current.posKey) goToNote(note);
}

function goToNote(note) {
  if (note.cfi.startsWith("pdf:")) {
    const page = Number(note.cfi.split(":")[1]);
    if (pdfView && page) pdfView.viewer.currentPageNumber = page;
  } else if (noteTarget(note)) {
    rendition?.display(noteTarget(note));
  }
  if (PHONE.matches) showPanel(false);
}

function aboutBook() {
  if (!current || current.preview) return null;
  return window.Shell?.book?.(current.path) || { path: current.path, title: current.title, authors: current.author ? [current.author] : [] };
}
// «Про книжку» is no longer at the panel's end (Max 2026-12-05: «прибирати Про книжку з нотатків»): the book's «⋯» and
// its title in the top bar open it. «Імена й поняття» is a tab of «Зміст» (phone-read.js), drawn again when the
// book's index or pages arrive.
function renderAbout() {
  window.PhoneRead?.tocFollow?.(true);
}
// The book's title in the top bar opens «Про книжку» (back by Max's wish, 2026-12-02: «прям складно знайти»), as a
// paper book's title does (paper.js).
document.querySelector("#m-top .m-ttl")?.addEventListener("click", () => {
  const b = aboutBook();
  if (b && window.Shell?.showAbout) window.Shell.showAbout(b);
});


function renderNotes() {
  renderAbout();
  const box = $("#notes");
  box.innerHTML = "";
  window.PhoneRead?.notesCount();
  for (const conv of conversations.values()) syncConvActs(conv);
  if (!current) {
    box.innerHTML = `<div class="panel-empty">Відкрийте книжку, щоб побачити її нотатки.</div>`;
    return;
  }
  if (!notes.length) {
    box.innerHTML = `<div class="panel-empty">Нотаток ще немає. Виділіть текст і натисніть «В нотатки».</div>`;
    return;
  }
  // One list on a phone and a computer (turns 9, 10): grouped by chapter, with tabs (phone-read.js).
  window.PhoneRead.renderNotes(box);
}

// The passage around a note, for its explanation: from the chapter the note is in when the book can give it,
// otherwise the note's own text only.
async function noteContext(note) {
  let ctx = { selection: note.text, before: "", after: "" };
  try {
    if (book && rendition && String(note.cfi || "").startsWith("epubcfi")) {
      let range = rendition.getRange(note.cfi);
      if (!range) {
        const section = book.spine.get(note.cfi);
        const el = section && (await section.load(book.load.bind(book)));
        const doc = el?.ownerDocument || el;
        if (doc) range = new ePub.CFI(note.cfi).toRange(doc);
      }
      if (range) ctx = { ...extractContext(range.startContainer.ownerDocument, range), selection: note.text };
    }
  } catch {
    /* the note's text alone will do */
  }
  return { ...ctx, chapter: note.chapter || "", bookTitle: current.title, author: current.author };
}

// Grow the comment field with its text; a hidden panel measures 0, so it is fitted again when shown.
function fitComment(el) {
  if (!el.offsetParent) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

let toastTimer = null;
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("shown");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("shown"), 1600);
}

$("#btn-notes").onclick = () => (notesTabShown() ? showPanel(false) : showPanel(true, "notes"));

// ---------- Toolbar and window wiring ----------

$("#btn-open").onclick = () => window.reader.chooseBook();
$("#btn-open-empty").onclick = () => window.reader.chooseBook();
$("#btn-toc").onclick = () => $("#toc").classList.toggle("hidden");
// A click anywhere else puts the contents away (taps inside the page close it through toggleChrome).
document.addEventListener("click", (e) => {
  if (!e.target.closest("#toc, #btn-toc")) $("#toc").classList.add("hidden");
});
$("#btn-panel").onclick = () => showPanel(document.body.classList.contains("panel-hidden") || notesTabShown(), "cards");
$("#btn-panel-close").onclick = () => showPanel(false);
$("#btn-settings").onclick = openSettings;
$("#prev").onclick = () => (pdfView || rendition)?.prev();
$("#next").onclick = () => (pdfView || rendition)?.next();

// Font size belongs to the book: changed in one book, it stays there. A book with no size of its own opens at the
// size of the book read before it on this device (`fontLast`, kept per device like the rest of the look), not at
// 100% (Max 2026-12-16: a new book on Android opened at the default size). A page-by-page PDF keeps its own zoom.
function bookFontSize() {
  return settings.fontSizes?.[current?.path] || (current?.pdf ? 100 : settings.fontLast) || 100;
}
// On opening a text book: a book with no size takes the last one and keeps it, so it doesn't follow later changes in
// other books; the book on screen becomes the one the next new book takes its size from.
function adoptFontSize() {
  const size = bookFontSize();
  const patch = {};
  if (!settings.fontSizes?.[current.path] && size !== 100) patch.fontSizes = { ...settings.fontSizes, [current.path]: size };
  if (settings.fontLast !== size) patch.fontLast = size;
  if (!Object.keys(patch).length) return;
  settings = { ...settings, ...patch };
  window.reader.setSettings(patch).catch((err) => console.warn("font size not kept", err));
}

let fontPlace = null; // where the reader was when the font size started changing
async function setFont(delta) {
  if (!current) return;
  const size = Math.min(200, Math.max(70, bookFontSize() + delta));
  settings.fontSizes = { ...settings.fontSizes, [current.path]: size };
  // A new size reflows every page; go back to the words that were on screen, or the place drifts away
  // (Max, 2026-10-28: «губиться позиція в тексті»).
  // Several taps in a row keep coming back to the place of the first one, so they don't drift.
  const now = Date.now();
  if (!fontPlace || now - fontPlace.at > 15000 || fontPlace.book !== current.path) {
    fontPlace = { cfi: rendition?.currentLocation?.()?.start?.cfi, book: current.path };
  }
  fontPlace.at = now;
  const place = fontPlace.cfi;
  rendition?.themes.fontSize(`${size * BASE_SCALE}%`);
  if (place) requestAnimationFrame(() => rendition?.display(place));
  pdfView?.setZoom(size);
  if (!current.pdf) settings.fontLast = size;
  settings = await window.reader.setSettings({ fontSizes: settings.fontSizes, ...(current.pdf ? {} : { fontLast: size }) });
}
$("#btn-font-down").onclick = () => setFont(-10);
$("#btn-font-up").onclick = () => setFont(10);

// "Як у системі" follows the phone's or Mac's light/dark switch, also while a book is open.
DARK_QUERY.addEventListener("change", () => settings?.theme === "auto" && applyTheme());

document.addEventListener("keyup", onKey);
["#viewer", "#prev", "#next"].forEach((id) => $(id).addEventListener("wheel", onWheel, { passive: true }));
window.addEventListener("resize", () => hideSelToolbar());
$("#pdf-container").addEventListener("mouseup", onPdfMouseUp);
$("#pdf-container").addEventListener("scroll", () => hideSelToolbar(), { passive: true });

// Drag & drop a book anywhere on the window. A drop on the library is handled there (home.js), and only that:
// this one used to open the first file of a batch too, uploading it twice (Max, 2026-11-10).
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  if (e.defaultPrevented) return;
  e.preventDefault();
  const files = [...e.dataTransfer.files];
  if (files.some((f) => BOOK_EXT.test(f.name))) window.Library?.addFiles(files);
});

window.reader.onBookOpen((payload) =>
  openBook(payload)
    .catch((err) => {
      // Never leave a half-opened book on screen with no way out: back to the library, with the reason.
      console.error(err);
      closeBook();
      showNotice(`Не вдалося відкрити книжку: ${err.message}`, false);
      window.Shell?.show("home");
    })
    // A book opened again after a reload is drawn now: the page shows again (web-bridge.js `reopen`).
    .finally(() => window.reader.unveil?.()),
);
window.reader.onShowSettings(openSettings);
window.reader.onBookConverting((name) => showNotice(`Конвертую «${name}» через Calibre…`, true));
window.reader.onBookError((message) => showNotice(message, false));

// A finished notice goes away by itself after a few seconds, longer for a longer text (Max, 2026-11-01:
// no «Закрити» button); a tap on it hides it at once. A busy one stays until the next notice.
let noticeTimer = 0;
function showNotice(text, busy) {
  const box = $("#notice");
  box.querySelector(".notice-text").textContent = text;
  // A notice's button sits beside the text, never on a line of its own under it (bot №15); the next notice drops it.
  box.querySelectorAll(":scope > .notice-link").forEach((l) => l.remove());
  box.classList.toggle("busy", busy);
  box.classList.remove("hidden");
  clearTimeout(noticeTimer);
  if (!busy) noticeTimer = setTimeout(() => box.classList.add("hidden"), Math.min(12000, 4000 + 40 * text.length));
}
$("#notice").addEventListener("click", (e) => !e.target.closest("a, button") && !$("#notice").classList.contains("busy") && $("#notice").classList.add("hidden"));
// A link at the end of the notice shown last («Увійти», «Завантажити EPUB»); the next notice drops it.
function noticeLink(href, label) {
  const a = document.createElement("a");
  a.href = href;
  a.textContent = label;
  a.className = "notice-link";
  $("#notice").append(a);
}
window.reader.onTogglePanel(() => showPanel(document.body.classList.contains("panel-hidden")));

// ---------- Print: the browser's own Print menu gives the chapter on screen, without the panel or toolbar ----------
// The «Друкувати» button and ⌘P for the whole book were taken out on 2026-11-18 (Max: not what the reader is for).

// The book's font lives in the page frames; the printed copy needs it here too (it loads only when used).
for (const href of FONT_CSS) document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href }));
const printBox = document.createElement("div");
printBox.id = "print-book";
document.body.append(printBox);

function printHead() {
  const h = document.createElement("header");
  h.className = "print-head";
  h.innerHTML = `<div class="print-title"></div><div class="print-author"></div>`;
  h.querySelector(".print-title").textContent = current?.title || "";
  h.querySelector(".print-author").textContent = current?.author || "";
  return h;
}

function printSection(body) {
  const sec = document.createElement("section");
  sec.className = "print-section";
  for (const el of body.querySelectorAll("script, style, link")) el.remove();
  for (const a of body.querySelectorAll("a[href]")) a.removeAttribute("href");
  sec.innerHTML = body.innerHTML;
  return sec;
}

// What is on screen now: the chapter being read (or every chapter laid out, for a whole book).
function fillPrintFromScreen() {
  const index = rendition?.currentLocation?.()?.start?.index;
  const all = rendition?.getContents() || [];
  const shown = all.filter((c) => c.sectionIndex === index);
  printBox.replaceChildren(printHead(), ...(shown.length ? shown : all).map((c) => printSection(c.document.body.cloneNode(true))), printColophon());
  printBox.style.fontFamily = FONTS[settings.font] || "";
}

// The last page: where the text comes from, and a way back to it in Chytai (Max: «звідки книжка і
// посилання на сайт + qr маленький»). A free-shelf book's QR opens its page in the site's catalog
// («qr код має вести на сайт каталога»); any other book's, the site.
const READER_URL = "https://app.chytai.org.ua";
const SITE_URL = "https://chytai.org.ua";

function printSource() {
  const m = current?.meta || {};
  const rights = String(m.rights || "").trim();
  const publisher = String(m.publisher || "").trim();
  const id = String(m.identifier || "");
  const permitted = (settings.noFileBooks || []).includes(current?.path);
  if (/^Суспільне надбання/.test(rights)) return rights;
  if (publisher === "Standard Ebooks") return "Суспільне надбання. Текст: Standard Ebooks (standardebooks.org).";
  if (/gutenberg\.org/.test(id) || /^Public domain/i.test(rights)) return "Суспільне надбання. Текст: Project Gutenberg (gutenberg.org).";
  const parts = [];
  if (permitted) parts.push("Публікується з дозволу автора.");
  if (publisher) parts.push(`Видавець: ${publisher}.`);
  if (rights && rights.length < 120) parts.push(rights.replace(/\.?$/, "."));
  return parts.join(" ");
}

function printColophon() {
  const free = (settings.freeBooks || []).includes(current?.path);
  const link = free ? `${SITE_URL}/free-book/${encodeURIComponent(current.path)}` : SITE_URL;
  const foot = document.createElement("footer");
  foot.className = "print-colophon";
  foot.innerHTML = `<div class="pc-book"></div><div class="pc-author"></div><div class="pc-source"></div>
    <div class="pc-qr"></div><div class="pc-from"></div><div class="pc-link"></div>`;
  foot.querySelector(".pc-book").textContent = current?.title || "";
  foot.querySelector(".pc-author").textContent = current?.author || "";
  foot.querySelector(".pc-source").textContent = printSource();
  foot.querySelector(".pc-from").textContent = free
    ? "Надруковано з Chytai. Цю книжку можна безкоштовно читати на телефоні чи комп'ютері:"
    : "Надруковано з Chytai, читалки й сайту про книжки:";
  foot.querySelector(".pc-link").textContent = SITE_URL.replace(/^https:\/\//, "");
  try {
    const qr = qrcode(0, "M");
    qr.addData(link);
    qr.make();
    foot.querySelector(".pc-qr").innerHTML = qr.createSvgTag({ cellSize: 2, margin: 0, scalable: true });
  } catch {
    /* no QR, the link is there */
  }
  return foot;
}

window.addEventListener("beforeprint", () => {
  if (!rendition || current?.pdf) return;
  if (current?.protected) printBox.replaceChildren(printHead(), Object.assign(document.createElement("p"), { textContent: "Цю книжку не можна друкувати." }));
  else fillPrintFromScreen();
  document.body.classList.add("printing");
});
window.addEventListener("afterprint", () => {
  document.body.classList.remove("printing");
  printBox.replaceChildren();
});

settingsReady = loadSettings();
settingsReady.then(() => {
  if (!settings.hasApiKey) setTimeout(openSettings, 300);
  AiConsent.start();
});

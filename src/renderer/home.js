// Home screen (design v2 from Claude Design, 2026-11-02): «Мої книжки» and «Додати книжку», with a panel on the
// left. It covers the reader while it is open; a book opening puts it away, «←» in the book brings it back.
// The old tabs (Пошук, Клуб, Бібліотека, Нотатки, Хочу прочитати) were taken out on 2026-11-18.
(() => {
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ESC[c]);
  const DAY = 864e5;

  let lib = null; // the library list (library-view.js)

  // ---------- Showing and hiding ----------

  const isOpen = () => !$("#shell").classList.contains("hidden");

  function show() {
    newsNow();
    window.Listen?.stop(); // no sound (and no spending) without its player on screen
    $("#shell").classList.remove("hidden");
    // Keys go to the home screen now, not to the page of the book left focused underneath.
    if (document.activeElement?.tagName === "IFRAME") document.activeElement.blur();
    document.body.classList.add("library-open");
    $("#home").scrollTop = 0;
    load();
    if (page === "home") homeFresh();
  }
  // Back on the home (from a book or another page): its «Хочу прочитати» and «Згадані книжки» are asked again, so a book
  // wanted or met meanwhile shows without opening «Усі» first (bot №18). Only lists asked before, at most every 15 s.
  let freshAt = 0;
  function homeFresh() {
    if (settings.guest || Date.now() - freshAt < 15000) return;
    freshAt = Date.now();
    if (window.Want?.loaded?.()) window.Want.refresh();
    if (window.Scratch?.recentMentions?.(1)) window.Scratch.warm();
    if (notesAll && homeOn().includes("notes")) loadNotes(); // a note made in a book since: the block's counts
  }

  function hide() {
    $("#shell").classList.add("hidden");
    document.body.classList.remove("library-open");
  }

  // ---------- Data ----------

  let loadingAll = null;
  let waitTimer = null;
  function load() {
    render();
    // A server that was asleep (Fly stops it when nobody reads) takes a few seconds to wake.
    clearTimeout(waitTimer);
    if (!lib) waitTimer = setTimeout(() => !lib && $("#home-wait").classList.remove("hidden"), 2500);
    loadingAll ??= Promise.all([
      // The books are drawn once they are here, if the rest is still on its way: on a weak network it may not
      // answer for a long time (Max, 2026-11-11).
      window.Library.data(true).then((d) => ((lib = d), setTimeout(() => loadingAll && render(), document.body.classList.contains("offline") ? 0 : 1000))),
      loadTrashCount(),
    ])
      .catch((err) => {
        if (!lib) $("#home-body").innerHTML = `<div class="lib-empty">${esc(err.message)}</div>`;
      })
      .finally(() => {
        loadingAll = null;
        clearTimeout(waitTimer);
        soon();
      });
    return loadingAll;
  }

  // ---------- The first seconds, calmly (Max 2027-01-01: «чи можна позбутися цього flickering?») ----------
  // The home used to grow on screen: the books, then each block as its answer came, pushing the rest down, every draw
  // making every cover anew. Now the device's copies of all its parts are read first and it is drawn whole, once, before
  // the server answers anything (`early`); a block never kept here holds its place (`waitRow`); the server's answers
  // change only the blocks that differ, a few at a time (`soon`, `put`).
  const scriptsIn = new Promise((done) => (function look() { window.Folders ? done() : setTimeout(look, 4); })());
  let hydrated = null;
  const hydrate = () => (hydrated ??= scriptsIn.then(() => Promise.all([
    window.Want.kept(), window.Scratch.kept(), window.Diary.kept(), window.Shelves.kept(),
    window.reader.kept?.("/api/search/notes").then((d) => Array.isArray(d?.notes) && (notesAll ??= d.notes)),
    window.reader.kept?.("/api/community").then((d) => d?.reviews && (comm ??= d)),
    window.reader.kept?.("/api/news").then((d) => d?.rows && !news && newsTake(d)),
  ])).catch((err) => console.warn("hydrate", err)));
  // true = the home stands drawn from the last visit before the settings came. Not when the address asks for
  // something else (a book, «Адмінка»).
  const early = (async () => {
    if (location.search || !window.reader.keptStart) return false;
    const k = await window.reader.keptStart();
    if (!k) return false;
    await hydrate();
    if (settings?.guest || lib || !isOpen()) return false;
    if (!Object.keys(settings).length) settings = k.settings; // renderer.js starts with {}
    lib = k.library;
    document.body.classList.add("library-open");
    renderHome();
    return true;
  })().catch((err) => (console.warn("early home", err), false));
  // Answers that come within a moment of each other are drawn together in the first seconds after the home opens.
  const openedAt = Date.now();
  let soonTimer = 0;
  let soonFrom = 0;
  function soon() {
    if (page !== "home" || drawn.page !== "home" || Date.now() - openedAt > 8000) return renderHome();
    soonFrom ||= Date.now();
    clearTimeout(soonTimer);
    soonTimer = setTimeout(() => ((soonFrom = 0), renderHome()), Math.max(0, Math.min(200, soonFrom + 800 - Date.now())));
  }
  // The covers the first screen shows are fetched before the page is swapped in for its skeleton, 250 ms at most.
  const ahead = new Map(); // address -> the picture, loaded
  let aheadDone = false;
  async function firstCovers(html) {
    const t = document.createElement("template");
    t.innerHTML = html;
    const n = phone() ? 4 : 8;
    const urls = [...t.content.querySelectorAll("section")].slice(0, phone() ? 4 : 6)
      .flatMap((s) => [...s.querySelectorAll(".r-cover img")].slice(0, s.matches(".r-now-swipe") ? 1 : n)).map((i) => i.getAttribute("src"));
    const all = [...new Set(urls)].map((src) => new Promise((done) => {
      const i = new Image();
      i.onload = () => ((i.onload = i.onerror = null), ahead.set(src, i), i.decode ? i.decode().then(done, done) : done());
      i.onerror = done;
      i.src = src;
    }));
    await Promise.race([Promise.all(all), new Promise((r) => setTimeout(r, 250))]);
    aheadDone = true;
    renderHome();
    setTimeout(() => ahead.clear(), 5000);
  }
  // The home drawn into what is on screen: a block whose html is the same stays the very element it was (its covers,
  // its sideways scroll); a changed one takes the pictures already loaded in the old one.
  const made = new WeakMap(); // a block on screen -> the html it was made from
  const keyOf = (n) => n.className + "|" + (n.querySelector("h2")?.textContent || "").split(" ·")[0];
  function put(live, html) {
    const t = document.createElement("template");
    t.innerHTML = html;
    const a = live.firstElementChild;
    const b = t.content.firstElementChild;
    const desk = (n) => !!n?.matches(".dk");
    if (desk(a) && desk(b)) return [...b.children].forEach((col, i) => blocks(a.children[i], col));
    if (desk(b)) for (const col of b.children) for (const n of col.children) made.set(n, n.outerHTML);
    blocks(live, t.content);
  }
  function blocks(live, next) {
    const olds = new Map();
    for (const n of live.children) if (made.has(n)) olds.set(made.get(n), n);
    const want = [...next.children].map((n) => {
      const s = n.outerHTML;
      const old = olds.get(s);
      if (old) return olds.delete(s), old;
      document.adoptNode(n); // out of the template's document first: a picture moved through it loads again
      return made.set(n, s), n;
    });
    const stay = new Set(want);
    const gone = [...live.childNodes].filter((n) => !stay.has(n));
    const pics = new Map(ahead);
    const sides = new Map();
    for (const g of gone) {
      if (g.nodeType !== 1) continue;
      for (const i of g.querySelectorAll(".r-cover img")) if (i.complete && i.naturalWidth) pics.set(i.getAttribute("src"), i);
      const x = g.querySelector(".hb-row")?.scrollLeft;
      if (x) sides.set(keyOf(g), x);
    }
    for (const n of want) {
      if (n.isConnected) continue;
      for (const i of n.querySelectorAll(".r-cover img")) {
        const src = i.getAttribute("src");
        const had = pics.get(src);
        if (!had) continue;
        pics.delete(src);
        ahead.delete(src);
        for (const at of i.attributes) if (at.name !== "src" && at.name !== "loading") had.setAttribute(at.name, at.value);
        i.replaceWith(had);
      }
    }
    for (const g of gone) g.remove();
    let at = live.firstChild;
    for (const n of want) n === at ? (at = at.nextSibling) : live.insertBefore(n, at);
    for (const n of want) if (sides.has(keyOf(n))) { const r = n.querySelector(".hb-row"); if (r && !r.scrollLeft) r.scrollLeft = sides.get(keyOf(n)); }
  }

  // The other pages are drawn anew whole when anything in them changed. Each picture already loaded in what goes
  // (`from`) moves into the same place of what comes (`into`): a new <img> of the same address shows its stand-in for a
  // moment before the picture (Max 2027-01-02: «подивитись, де ще може бути мерехтіння»). Both are lists of nodes.
  const PICS = ".r-cover img, .r-exp-img, .pp-chat-img";
  const picsOf = (nodes) => nodes.flatMap((n) => (n.nodeType !== 1 ? [] : n.matches(PICS) ? [n] : [...n.querySelectorAll(PICS)]));
  function keepPics(from, into) {
    const pics = new Map();
    for (const i of picsOf(from)) if (i.complete && i.naturalWidth) pics.set(i.getAttribute("src"), [...(pics.get(i.getAttribute("src")) || []), i]);
    if (!pics.size) return;
    for (const i of picsOf(into)) {
      const same = pics.get(i.getAttribute("src"));
      const had = same?.shift();
      if (had) {
        for (const at of i.attributes) if (at.name !== "src" && at.name !== "loading") had.setAttribute(at.name, at.value);
        i.replaceWith(had);
      } else if (same) (i.loading = "eager"), (i.decoding = "sync"); // one more of a picture that is here
    }
  }
  // Html as nodes of this document, not the template's (a picture moved through that one loads again).
  function nodesOf(html) {
    const t = document.createElement("template");
    t.innerHTML = html;
    const f = document.createDocumentFragment();
    f.append(...t.content.childNodes);
    return f;
  }
  // `el.innerHTML = html` with the pictures kept; `from`: where the old ones are, when not in `el` itself.
  function redrawn(el, html, from = el) {
    const f = nodesOf(html);
    keepPics([...from.childNodes], [...f.childNodes]);
    el.replaceChildren(f);
  }

  // ---------- Helpers ----------

  const norm = (s) => String(s || "").toLowerCase().replace(/[«»"'’ʼ.,:;!?()—–-]/g, " ").replace(/\s+/g, " ").trim();
  const author = (b) => b.authors.slice(0, 2).join(", ") + (b.authors.length > 2 ? "…" : "");

  function when(ms) {
    const days = Math.floor((new Date().setHours(24, 0, 0, 0) - ms) / DAY);
    if (days <= 0) return "сьогодні";
    if (days === 1) return "вчора";
    return new Date(ms).toLocaleDateString("uk-UA", { day: "numeric", month: "long" });
  }

  // 1 нотатка, 2 нотатки, 5 нотаток.
  function plural(n, one, few, many) {
    const t = n % 100;
    const u = n % 10;
    return t > 10 && t < 20 ? many : u === 1 ? one : u >= 2 && u <= 4 ? few : many;
  }

  // ---------- Головна ----------

  const render = () => renderHome();

  // ---------- Мої книжки: design «3a» from Claude Design (Max, 2026-11-01) ----------
  // One page: «Читаю зараз» (that book is in the list too), your books with filters and a «+» tile, what others read now, the free shelf.
  // A query in the search field replaces it with results from your books and the free shelf.
  // «Мої книжки» (Max 2026-12-06, variant В of canvas Ga1ku1V48jBwT7EPu4WSiQ: «одну іконку або лінк замість 8»; 2026-12-07
  // board Г, variant А: no filters): one button by the title opens a sheet with Обкладинки · Список · Папки, two switches
  // «Сховати прочитані» and «Лише завантажені», and in «Папки» the folders themselves. All kept on the device.
  const flagOf = (k) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };
  let hideRead = flagOf("chytai-home-hide-read");
  let onlyHere = flagOf("chytai-home-only-here");
  const onHere = (b) => !!b.onDevice && !b.paper; // the file is on this device: opens without a network
  let libQ = ""; // the search in «Домашня бібліотека»
  const pageQ = {}; // the search on «Мої книжки», «Хочу прочитати», «Згадані книжки» (qField): page -> the words typed
  // Мої книжки as covers or as a list (Max 2026-11-04: a label on the cover hides part of the title).
  // «Папки» (folders.js) is a third look, for every signed-in reader with 6+ books.
  let homeView = (() => { try { return ["list", "fold"].find((v) => v === localStorage.getItem("chytai-home-view")) || "grid"; } catch { return "grid"; } })();
  // A folder's page keeps its own covers / list switch.
  let fdView = (() => { try { return localStorage.getItem("chytai-folder-view") || (homeView === "list" ? "list" : "grid"); } catch { return "grid"; } })();
  const viewIcon = { fold: `<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M2 4.5h5l1.6 2H16v7.5H2z"/></svg>`, grid: `<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="2" y="2" width="5.5" height="6" rx="1"/><rect x="10.5" y="2" width="5.5" height="6" rx="1"/><rect x="2" y="10" width="5.5" height="6" rx="1"/><rect x="10.5" y="10" width="5.5" height="6" rx="1"/></svg>`, list: `<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="2" y="2.5" width="3.5" height="4.5" rx=".8"/><rect x="2" y="11" width="3.5" height="4.5" rx=".8"/><path d="M8 4.75h8M8 13.25h8"/></svg>` };
  const viewSwitch = () => `<span class="r-view">${["grid", "list"].map((v) => `<button type="button" class="${v === fdView ? "on" : ""}" data-fview="${v}" title="${v === "grid" ? "Обкладинки" : "Список"}" aria-label="${v === "grid" ? "Обкладинки" : "Список"}">${viewIcon[v]}</button>`).join("")}</span>`;
  // On a computer the list has columns, sorted by a click on their heading (Max 2026-11-04).
  let homeSort = (() => { try { return localStorage.getItem("chytai-home-sort") || "opened"; } catch { return "opened"; } })();
  const fmt = (b) => (b.paper ? "Паперова" : (/\.([a-z0-9]+)$/i.exec(b.path)?.[1] || "").toUpperCase());
  const sorters = {
    opened: (x, y) => lastTouched(y) - lastTouched(x),
    title: (x, y) => x.title.localeCompare(y.title, "uk"),
    format: (x, y) => fmt(x).localeCompare(fmt(y)) || lastTouched(y) - lastTouched(x),
  };
  const listHead = (on = homeSort) => `<div class="r-lhead">${[["title", "Назва"], ["opened", "Відкривали"], ["format", "Формат"]].map(([k, label]) => `<button type="button" class="${k === on ? "on" : ""}" data-sort="${k}">${label}</button>`).join("")}</div>`;
  // A folder keeps its own order in the list too, as its covers show it (bot №25, 2026-12-04: the two views
  // differed); a column's heading on a computer sorts it until the page is left.
  let foldSort = "";
  const rowCols = (b) => `<span class="r-lc r-lc-o">${b.openedAt ? when(b.openedAt) : "—"}</span><span class="r-lc r-lc-f">${esc(fmt(b))}</span>`;
  const rowStatus = (b, done = true) => `<span class="r-st${b.finished && done ? " done" : !b.finished && !b.abandoned && b.paper ? " paper" : ""}">${b.finished ? (done ? "Прочитана" : "") : b.abandoned ? "Покинута" : b.paper ? "Паперова" : b.pct > 0 ? `${b.pct}%` : ""}</span>`;
  // A folder's books (folders.js): covers or the list, as «Мої книжки» draws them, the same switch.
  // `done` false = «Прочитані»: no «Прочитана» on every row there either (bot №17, 2026-12-02).
  const bookGrid = (bs, foot = mark, done = true) => {
    const lst = fdView === "list";
    return `<div class="r-grid${lst ? " r-list" : ""}">${lst && bs.length ? listHead(foldSort) : ""}${(lst && sorters[foldSort] ? [...bs].sort(sorters[foldSort]) : bs).map((b) => card(b, lst ? rowCols(b) + rowStatus(b, done) : foot(b))).join("")}</div>`;
  };
  let freeTab = "new"; // new | kids | classics | all
  let homeHtml = "";
  const kept = new Map(); // page -> { html, f }: the page left, as it was drawn
  let drawn = { page: "", html: "" }; // what #home-body shows now
  const lastTouched = (b) => Math.max(b.openedAt || 0, b.addedAt || 0);
  const matches = (b, q) => norm(`${b.title} ${b.authors.join(" ")}`).includes(q);
  const hue = (t) => [...String(t || "")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0) % 360;
  // A paper book has no percentage (v2: no «Я на сторінці»): opened and not finished is being read.
  // A book at its last pages, or at 100%, stays «Читаю» until the reader marks it (Max 2026-12-15: the page never
  // hides a book for the reader; «Опублікувати» on the end-of-book screen or «Оцінити книжку» marks it read).
  const isReading = (b) => !b.finished && !b.abandoned && (b.paper ? !!b.openedAt : b.pct != null && b.pct >= 1);
  // «Прибрати з «Читаю зараз»» (Max 2026-12-07): the book leaves the block only, nothing else changes (no mark, no
  // site status: «Покинути» is a status on the site, Max 2026-12-01); opening it again brings it back.
  const offNow = (b) => (settings.nowOff?.[b.path] || 0) >= (b.openedAt || 1);
  const inNow = (b) => isReading(b) && !offNow(b);
  let nowPaths = new Set(); // what «Читаю зараз» shows now: the book menu's row
  // Progress sits on the cover itself: a thin bar while reading, a small mark when finished. A line of text
  // under each cover took height and said little (Max).
  // Design v2: a 3px strip at the cover's foot, full for a book read to the end.
  // Finished (Max 2026-11-04: the full strip was too quiet): a «Прочитана» label on the cover, like «Паперова».
  const doneMark = () => `<span class="r-done-tag">Прочитана</span>`;
  const mark = (b) => b.finished ? doneMark() : (b.pct > 0 ? `<span class="r-bar" title="${b.finished ? "Прочитано" : `${b.pct}%`}"><span style="width:${b.finished ? 100 : Math.max(b.pct, 3)}%"></span></span>` : "");
  // A paper book has a page, not a percentage (bot №23, 2026-12-25: «не почато» on one being read).
  const statusText = (b) => (b.finished ? "прочитано" : b.abandoned ? "покинуто" : b.paper && b.page ? `стор. ${b.page}` : b.paper && isReading(b) ? "читаю" : b.pct > 0 ? `${b.pct}%` : "не почато");
  // A cover: the picture when there is one, the site's typographic stand-in under it otherwise.
  // An address that answered «no cover» is remembered, or the iPhone shows its broken picture for a moment at each start.
  let noCover = (() => { try { return new Set(JSON.parse(localStorage.getItem("chytai-no-cover")) || []); } catch { return new Set(); } })();
  document.addEventListener("error", async (e) => {
    const src = e.target?.matches?.(".r-cover img") && e.target.getAttribute("src");
    if (!src?.startsWith("/api/cover") || noCover.has(src)) return;
    const r = await caches.open("chytai-covers").then((c) => c.match(src)).catch(() => null);
    if (r?.status !== 404) return; // no network, a slow server: it may well have one
    noCover = new Set([...noCover, src].slice(-300));
    try { localStorage.setItem("chytai-no-cover", JSON.stringify([...noCover])); } catch {}
  }, true);
  const rcover = (b, url = window.reader.coverUrl?.(b)) => `<span class="r-cover" style="--h:${hue(b.title)}" lang="${esc(b.language || "uk")}">
      <span class="r-cover-t">${esc(b.title)}</span><span class="r-cover-a">${esc((b.authors || [b.author])[0] || "")}</span>
      ${url && !noCover.has(url) ? `<img src="${esc(url)}" alt="" loading="lazy" draggable="false" onerror="this.remove()" />` : ""}</span>`;
  const more = (b) => (settings.guest ? "" : `<span class="r-more" role="button" tabindex="0" data-menu="${esc(b.path)}" title="Ще" aria-label="Ще"><i></i><i></i><i></i></span>`);
  const card = (b, foot, menu = true, cls = "", attrs = "") => `<button class="r-card${cls}${b.unavailable ? " unavailable" : ""}" data-open="${esc(b.path)}"${attrs}>${rcover(b)}${b.paper && !b.finished ? `<span class="pp-ctag">Паперова</span>` : ""}${menu ? more(b) : ""}
      <span class="r-t">${esc(b.title)}</span><span class="r-a">${esc(author(b))}</span>${foot}</button>`;
  const head = (title, aside = "", plain = false) => `<div class="r-sec-head${plain ? " plain" : ""}">${title ? `<h2>${title}</h2>` : ""}${aside}</div>`;
  const tabs = (list, active, attr) => `<div class="r-tabs">${list.map(([k, label, n]) => `<button class="${k === active ? "on" : ""}" ${attr}="${k}">${label}${n != null ? ` <i>${n}</i>` : ""}</button>`).join("")}</div>`;

  function myBooks() {
    return lib.books.filter((b) => !(b.aside && (b.free || b.protected || b.paper))).sort((x, y) => lastTouched(y) - lastTouched(x));
  }
  // The book you are reading now: the one opened last, if it is between 1% and 99%.
  function nowBook(books) {
    const last = books.find((b) => b.path === lib.lastBook);
    const paperNow = books.filter((b) => b.paper && b.openedAt && inNow(b)).sort((x, y) => y.openedAt - x.openedAt)[0];
    if (last && inNow(last) && !(paperNow && paperNow.openedAt > (last.openedAt || 0))) return last;
    return books.filter((b) => b.openedAt && inNow(b)).sort((x, y) => y.openedAt - x.openedAt)[0] || null;
  }

  // ---------- The iPhone widget «Читаю зараз» (Max 2026-12-15, variant Б of canvas 1V4Vpo5z6panz1YYtiRoNZ) ----------
  // The app (iOS 1.5.0 on: «/widget» in its user agent) keeps the book being read for its Home and Lock Screen widget
  // (app/targets/widget): the page sends the book, its place and a small cover, App.js `saveWidget` stores them. The
  // book open on screen wins, else the one «Читаю зараз» shows first. Sent only when it changes: the home drawn, a page
  // turned (a minute apart at most) and when the app leaves the screen.
  const WIDGET = !!window.ReactNativeWebView && /ChytaiApp\/\S*widget/.test(navigator.userAgent);
  // path -> {pct, page, pages} of the book on screen (web-bridge.js `chytai:position`); the last one is kept on the
  // device, so the next start still says «стор. 112 з 340» (the library knows only the percentage).
  const widgetLive = new Map((() => { try { return JSON.parse(localStorage.getItem("chytai:widget") || "[]"); } catch { return []; } })());
  let widgetSent = null;
  let widgetSrc = null;
  let widgetAt = 0;
  let widgetTimer = 0;
  function widgetBook() {
    if (!lib || settings.guest) return null;
    const open = current?.path && lib.books.find((b) => b.path === current.path);
    const b = open && !open.finished ? open : nowBook(myBooks());
    if (!b) return null;
    const kept = widgetLive.get(b.path);
    const live = kept && (kept.pct === b.pct || current?.path === b.path) ? kept : {};
    return { path: b.path, title: b.title || "", author: (b.authors || [])[0] || "", pct: live.pct ?? b.pct ?? 0,
      page: (b.paper ? b.page : live.page) || null, pages: (!b.paper && live.pages) || null, paper: !!b.paper };
  }
  // The cover as a JPEG 300 px wide, in base64 (the widget reads no network); "" = the title's stand-in.
  async function widgetCover(src) {
    try {
      const img = await createImageBitmap(await (await fetch(src)).blob());
      const w = Math.min(300, img.width);
      const c = Object.assign(document.createElement("canvas"), { width: w, height: Math.round((img.height * w) / img.width) });
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.82).split(",")[1] || "";
    } catch {
      return "";
    }
  }
  async function widgetSync(force = false) {
    if (!WIDGET || !lib) return;
    const b = widgetBook();
    const key = JSON.stringify(b);
    if (key === widgetSent) return;
    const wait = 60000 - (Date.now() - widgetAt);
    clearTimeout(widgetTimer);
    if (!force && widgetSent !== null && wait > 0) return void (widgetTimer = setTimeout(() => widgetSync(true).catch(() => {}), wait));
    widgetSent = key;
    widgetAt = Date.now();
    const lb = b && lib.books.find((x) => x.path === b.path);
    const src = (lb && window.reader.coverUrl?.(lb)) || "";
    const msg = { type: "widget", book: b };
    if (src !== widgetSrc) {
      widgetSrc = src;
      msg.cover = src ? await widgetCover(src) : "";
      if (widgetSrc !== src) return; // another book came meanwhile, with its own cover
      msg.book = JSON.parse(widgetSent);
    }
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify(msg));
    } catch {}
  }
  if (WIDGET) {
    window.addEventListener("chytai:position", (e) => {
      const { path, pct, page, pages } = e.detail || {};
      if (!path || pct == null) return;
      widgetLive.clear();
      widgetLive.set(path, { pct, page, pages });
      try { localStorage.setItem("chytai:widget", JSON.stringify([...widgetLive])); } catch {}
      widgetSync().catch(() => {});
    });
    document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && widgetSync(true).catch(() => {}));
  }

  // ---------- Design v2 (Claude Design turns 7 and 8, Max 2026-11-02): a panel and two pages ----------
  // The panel: search in your books, Мої книжки / Додати книжку / Нещодавно видалені, the books opened lately,
  // feedback and your settings. Always open on a computer; on a phone the header's button (or, in the app, a
  // swipe from the left edge) slides the page aside to show it. Safari keeps that edge for «back».
  let page = "home"; // home | mine | folder (folders.js) | add | journey | news | want | lib | shelves | scratch | mentions | admin | how | paper
  let backTo = "home"; // where «назад» goes: «Як це працює» opened from «Додати книжку» goes back there (Max 2026-11-22, №36)
  let paperPath = null; // the paper book on «paper» (paper.js)
  let freeAll = false; // «Вільна полиця» opened under «Де ще шукаємо»
  let shopOpen = null; // "yakaboo" | "bookua": the store whose «як додати» is open
  const found = new Map(); // the catalog: query -> { books } | { error } | "…" while asked
  let panelHtml = "";
  const phone = () => matchMedia("(max-width: 760px)").matches;

  function setPage(next, { push = true } = {}) {
    if ((next === "mine" || next === "notes" || next === "add" || next === "journey" || next === "news" || next === "comm" || next === "want" || next === "lib" || next === "scratch" || next === "mentions" || next === "shelves" || next === "folder") && settings.guest) return;
    // «Домашня бібліотека» only for Max for now (Max 2026-12-02).
    if ((next === "admin" || next === "lib") && !settings.owner) return;
    if (next === "journey") window.Diary.enter();
    if (next === "folder") foldSort = "";
    if (next === "news") loadNews(), newsDone();
    if (next === "notes") (notesBook = ""), (notesLimit = 60), (expN = EXP_STEP), (expAsked = ""), expKept.clear(), expOpen.clear(), loadNotes(), (exp = null); // asked again: new ones since
    if (page === "home" && next !== "home") newsLeft();
    if (next === "scratch" || next === "mentions") window.Scratch.enter(next);
    if (next === "want" && page !== "want") window.Want?.enter?.();
    if (next === "lib") window.Shelves?.ensure?.();
    if (next === "shelves") window.Shelves.enter();
    if (next === "admin") loadAdmin();
    if (next === "home" && page !== "home") homeFresh(), newsNow();
    const was = page;
    if (was !== next && !(was === "folder" && next === "mine")) delete pageQ[next]; // a page opened anew starts with no search
    page = next;
    $("#shell").dataset.page = page;
    panel(false);
    menu(false);
    if (was !== page) {
      // A folder opened from «Мої книжки»' own page goes back there.
      backTo = page === "how" && was === "add" ? "add" : page === "folder" && was === "mine" ? "mine" : "home";
      // A browser's «back» (and Esc) on «Додати книжку» comes back to your books. Not in the iPhone app: its web
      // view turns a swipe from the screen's edge into back/forward, and a swipe closing the panel near the right
      // edge went «forward» to this entry, so the panel jumped back open (Max, 2026-11-02).
      if (push && page !== "home" && history.state?.rp !== page && !document.documentElement.classList.contains("in-app")) history[history.state?.rp && backTo === "home" ? "replaceState" : "pushState"]({ rp: page }, "");
      $("#home").scrollTop = 0;
      homeHtml = "";
    }
    if (!isOpen()) show();
    else renderHome();
  }
  addEventListener("popstate", () => page !== "home" && history.state?.rp !== page && setPage(history.state?.rp || "home", { push: false }));
  function backHome() {
    if (history.state?.rp === page) history.back();
    else setPage(backTo);
  }

  // In an e-book (phone app) a swipe from the left edge opens the panel too, as on a paper book (Max 2026-11-05):
  // your books show behind it, as on a paper book. Putting the panel away leaves you on your books: going back to
  // the book there made a tap on another cover behind the panel reopen the same book (Max 2026-11-05).
  function panelFromBook() {
    if (!phone() || isOpen() || settings.guest) return;
    if (page !== "home") setPage("home", { push: false });
    show("home");
    if (!solo()) panel(true);
  }
  // «Лише головна» (Max 2026-12-13 as a trial, for every signed-in reader since 2026-12-20): on a phone only the home, no panel,
  // no «+» and no swipes. The avatar «М» in the header, where «+» was, opens a sheet (the «Я» sheet of 2026-11-29 – 12-02)
  // with Пошук, Нотатки, Додати книжку, Моя полиця ↗, Що нового, Налаштування, Видалені книжки (only when any) and Адмінка.
  // «Пошук» is the panel over the whole screen with only its field (style.css `#shell.solo`).
  const solo = () => phone() && !settings.guest;
  const MS_ICON = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
    notes: '<path d="M7 4h10v16l-5-3.5L7 20z"/>',
    add: '<path d="M12 5v14M5 12h14"/>',
    shelf: '<path d="M5 4v16M9.5 4v16M14 4.5l4.5 15M3 20h18"/>',
    news: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17v4M17 19h4"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
    trash: '<path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    admin: '<path d="M4 20h16M6 16l4-5 3 3 5-7"/>',
  };
  // Fixed rows only (Max 2026-12-13): a home block he switched off doesn't come back here.
  function meSheet() {
    const row = (k, t, sub = "") => `<button type="button" id="me-${k}" data-ms="${k}"><span><svg viewBox="0 0 24 24" aria-hidden="true">${MS_ICON[k]}</svg></span><b>${t}${sub ? `<small>${sub}</small>` : ""}</b><i>›</i></button>`;
    $("#ms-name").textContent = settings.user || "";
    $("#ms-rows").innerHTML = [
      settings.site ? `<a href="${esc(shelfUrl())}" target="_blank" rel="noopener" data-act="my-shelf"><span><svg viewBox="0 0 24 24" aria-hidden="true">${MS_ICON.shelf}</svg></span><b>Моя полиця</b><i>↗</i></a>` : "",
      row("search", "Пошук"),
      row("notes", "Нотатки"),
      row("add", "Додати книжку"),
      row("news", "Що нового"),
      row("settings", "Налаштування"),
      trashCount ? row("trash", "Видалені книжки", `${trashCount} ${plural(trashCount, "книжка", "книжки", "книжок")}`) : "",
      settings.owner ? row("admin", "Адмінка") : "",
    ].join("");
    $("#me-sheet").showModal();
  }
  // «Моя полиця» is the site's page (Max 2027-01-01): the link signs in there by itself (web-bridge.js «Links to the site»).
  const shelfUrl = () => `${settings.site}/me`;
  $("#ms-rows").addEventListener("click", (e) => {
    if (e.target.closest("a")) return void setTimeout(() => $("#me-sheet").close());
    const k = e.target.closest("[data-ms]")?.dataset.ms;
    if (!k) return;
    if (k === "search") {
      // Shut at once, not after the sheet's animation: the dialog gives the focus back to the avatar as it shuts, and
      // the field must take it within the tap, or a phone shows no keyboard.
      HTMLDialogElement.prototype.close.call($("#me-sheet"));
      if (page !== "home") setPage("home");
      panel(true);
      loadNotes();
      renderPanel();
      return $("#r-pq").focus();
    }
    $("#me-sheet").close();
    if (k === "settings") return openSettings();
    if (k === "trash") return openTrash();
    setPage(k);
  });
  // The avatar's menu on a computer: the panel's rows under the bar; any tap elsewhere or a page puts it away.
  function menu(open = !$("#shell").classList.contains("menu-open")) {
    $("#shell").classList.toggle("menu-open", open && !phone());
  }
  document.addEventListener("pointerdown", (e) => $("#shell").classList.contains("menu-open") && !e.target.closest(".r-pnav, .r-pme") && menu(false), true);
  addEventListener("keydown", (e) => e.key === "Escape" && $("#shell").classList.contains("menu-open") && menu(false));
  function panel(open = !$("#shell").classList.contains("panel-open")) {
    if (open && !phone()) open = false;
    $("#shell").classList.toggle("panel-open", open);
    if (!open) foundShow(false);
    if (!open && document.activeElement?.id === "r-pq" && phone()) document.activeElement.blur();
  }

  // A computer's results lie over the page. What was picked opened under them, and a paper book's note looked dead
  // (Max 2026-12-30): a pick, or a click past them, puts them away. The words stay; the field brings them back.
  let foundAway = false;
  function foundShow(on) {
    foundAway = !on;
    $("#r-pfound").classList.toggle("away", foundAway);
  }
  document.addEventListener("pointerdown", (e) => !phone() && !foundAway && isOpen() && !e.target.closest("#r-pfound, .r-psearch, dialog") && foundShow(false), true);

  function renderPanel() {
    if (!lib) return; // a tap on the avatar or the search before the library came
    const books = myBooks();
    const q = norm($("#r-pq").value);
    $("#r-panel").classList.toggle("searching", !!q);
    // A computer: the results drop under the bar's field.
    if (q && !phone()) {
      const r = $(".r-psearch").getBoundingClientRect();
      Object.assign($("#r-pfound").style, { left: `${Math.round(r.left)}px`, width: `${Math.round(Math.max(r.width, 420))}px` });
    }
    let html = "";
    if (q) {
      const hits = books.filter((b) => matches(b, q)).slice(0, 30);
      html = foundHtml(q, hits, deepHtml(q, books), deep.q === q || deep.offline || q.length < 2 || !window.reader.searchMine);
    }
    const wall = !q && solo() ? wallHtml(books) : "";
    // «Нещодавно відкриті» is gone (variant А, Max 2026-11-28): the same books as «Читаю зараз».
    const all = `${html || wall}\u0000${books.length}|${trashCount}|${page}|${settings.user}|${window.Shelves?.lib?.()?.books?.length}`;
    if (all === panelHtml) return;
    panelHtml = all;
    redrawn($("#r-pfound"), html || wall);
    $("#r-pfound").classList.toggle("hidden", !q && !wall);
    $("#r-pfound").classList.toggle("r-pwall", !q && !!wall);
    $("#r-n-books").textContent = books.length || "";
    $("#r-pnav-trash").hidden = !trashCount;
    $("#r-n-trash").textContent = trashCount || "";
    // A friend's library is lit as the part it was opened from.
    const part = page === "shelves" ? window.Shelves?.from?.() || "want" : page === "folder" || page === "mine" ? "home" : page;
    for (const b of document.querySelectorAll(".r-pnav [data-page]")) b.classList.toggle("on", b.dataset.page === part);
    const shelf = settings.owner ? window.Shelves?.lib?.() : null;
    $("#r-n-lib").textContent = shelf?.books?.length || "";
    const letter = (settings.user || "Ч").trim()[0].toUpperCase();
    $("#r-avatar").textContent = letter;
    for (const a of document.querySelectorAll(".r-hava")) a.textContent = letter;
    try { localStorage.setItem("chytai-ava", settings.guest ? "" : letter); } catch {} // the header before the settings come (index.html)
    $("#r-me-name").textContent = settings.user || "";
    $("#r-pnav-shelf").hidden = !settings.site || !!settings.guest;
    $("#r-pnav-shelf").href = shelfUrl();
  }
  // «Пошук» looks only in one's own (Max 2026-12-17, variant А «Лише моє» of canvas RPuJpUGoRRRUYSpmuyHbL5: it «всюди
  // шукає»): titles, then notes, explanations and mentioned books. The catalog (the free shelf's books one hasn't
  // taken, then Chytai's catalog: five and «Ще N», a book one has left out; bot №7 of 2026-12-09 put it here) comes
  // only by the row «Шукати «…» в каталозі Chytai» at the foot, and stays on while the field has words. A catalog row
  // opens the same card «Додати книжку»'s rows did (`catalogFind`, the site's /api/reader-find).
  let catAll = ""; // the query whose whole catalog list is open
  let catOn = false; // the catalog asked for since the field was last empty
  let catTimer = 0;
  function askCat(now) {
    clearTimeout(catTimer);
    const q = norm($("#r-pq").value);
    if (!q) catOn = false;
    if (!catOn || q.length < 2 || found.has(q) || !window.reader.catalogFind) return;
    catTimer = setTimeout(() => {
      if (norm($("#r-pq").value) !== q) return;
      found.set(q, "…");
      window.reader.catalogFind($("#r-pq").value.trim())
        .then((d) => found.set(q, { books: d.books || [] }))
        .catch(() => found.delete(q) || found.set(q, { error: true }))
        .finally(() => {
          if (found.get(q)?.error) setTimeout(() => found.get(q)?.error && found.delete(q), 30000);
          if (norm($("#r-pq").value) === q) renderPanel();
        });
    }, now ? 0 : 250);
  }
  // Catalog rows without the books one has (the same title before «.», «:», «(» or «,»).
  function catRows(q, hits) {
    const cat = found.get(q);
    if (!cat || cat === "…" || cat.error) return null;
    const head = (t) => String(t || "").toLowerCase().split(/[.:(,]/)[0].replace(/[^\p{L}\p{N}]+/gu, "");
    const have = new Set(hits.map((b) => head(b.title)));
    const paperOf = new Set((lib?.books || []).filter((b) => b.paper && !b.aside && b.href).map((b) => b.href));
    return cat.books.map((b, i) => [b, i]).filter(([b]) => !have.has(head(b.title))).map(([b, i]) => {
      const st = wantLabel(b.href) || (paperOf.has(b.href) ? "Паперова в моїх" : "");
      return `<button type="button" class="r-pcat" data-cat-card="${i}" data-act="psearch-cat">${rcover({ title: b.title, authors: [b.author] }, b.cover || null)}<span class="r-pcat-x"><span class="r-pcat-t">${esc(b.title)}</span><span class="r-pcat-a">${esc([b.author, b.year].filter(Boolean).join(" · "))}</span>${st ? `<span class="r-pcat-a r-pcat-st">${esc(st)}</span>` : ""}</span></button>`;
    });
  }
  const SPARK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/></svg>`;
  const GO = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>`;
  function foundHtml(q, hits, more, ownDone) {
    const mine = new Set((lib?.books || []).map((b) => b.path));
    const mean = meaningHtml(q);
    const none = !hits.length && !more && ownDone;
    let own = (hits.length ? `<h3 class="r-phead">Книжки</h3>${hits.map(prow).join("")}` : "") + more;
    if (none) own = `<p class="r-pnone">У ваших книжках і нотатках нічого.</p>`
      + (canMean(q) && !meant.has(q) ? `<button type="button" class="r-pgo" data-act="mean-go"><span>${SPARK}Шукати за змістом</span>${GO}</button>` : "");
    own += mean;
    if (q.length < 2 || !window.reader.catalogFind) return own;
    if (!catOn) return own + `<button type="button" class="r-pgo" data-act="pcat-open"><span>${none ? "Шукати в каталозі Chytai" : `Шукати «${esc($("#r-pq").value.trim())}» в каталозі Chytai`}</span>${GO}</button>`;
    const free = freeOf().filter((b, i, a) => a.findIndex((x) => x.path === b.path) === i && !mine.has(b.path) && matches(b, q));
    const rows = catRows(q, hits);
    const cat = found.get(q);
    const limit = catAll === q ? 99 : 5;
    const catBody = rows ? (rows.length ? rows.slice(0, limit).join("") + (rows.length > limit ? `<button type="button" class="r-link r-pmore" data-act="pcat-all">Ще ${rows.length - limit}</button>` : "") : `<p class="r-pnone">Нічого.</p><p class="r-pnone r-ppaper">Читаєте на папері? <button class="r-link" data-act="cover-photo">Сфотографуйте обкладинку</button></p>`)
      : cat?.error ? `<p class="r-pnone">${navigator.onLine ? "Каталог зараз не відповідає." : "Немає з'єднання."}</p>` : `<p class="r-pnone">Шукаю в каталозі…</p>`;
    return own
      + (free.length ? `<h3 class="r-phead">Вільна полиця · ${free.length}</h3>` + free.map((b) => `<button type="button" class="r-pcat" data-open="${esc(b.path)}" data-free-card>${rcover(b)}<span class="r-pcat-x"><span class="r-pcat-t">${esc(b.title)}</span><span class="r-pcat-a">${esc(author(b))}</span></span></button>`).join("") : "")
      + `<h3 class="r-phead">Каталог Chytai${rows?.length ? ` · ${rows.length}` : ""}</h3>${catBody}`;
  }

  // Past the titles (Max, 2026-11-03): the query is also looked for in your notes, their thoughts and your talks
  // with Claude (GET /api/search, server/search.js). A hit shows its book, a piece of text and opens at its place.
  let deep = { q: "", hits: [], offline: false };
  let deepTimer = 0;
  let pqCounted = false;
  // The panel's field, or «Пошук»'s (`get`, then `after` draws it).
  function askDeep(get = () => $("#r-pq").value, after = renderPanel) {
    clearTimeout(deepTimer);
    const q = norm(get());
    if (!q || q.length < 2 || !window.reader.searchMine) return;
    deepTimer = setTimeout(async () => {
      if (after === renderPanel && !pqCounted) pqCounted = true, window.ReadingTime?.count("psearch"); // once a time the field is used
      try {
        const hits = await window.reader.searchMine(get().trim());
        if (norm(get()) !== q) return;
        deep = { q, hits: hits || [], offline: !hits };
      } catch {
        deep = { q, hits: [], offline: true };
      }
      after();
    }, 250);
  }
  const KINDS = { note: "Нотатки", chat: "Пояснення", paperChat: "Пояснення", mention: "Згадані книжки" };
  // Marks the query's words where the server found them: at a word's start, a word of 1–3 letters whole (search.js).
  function markWords(text, q) {
    const ws = [...new Set(q.split(" ").filter((w) => w.length >= 2))];
    let out = esc(text);
    for (const w of ws.sort((x, y) => y.length - x.length)) {
      const e = esc(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}'’ʼ\u0001])${e}${w.length <= 3 ? "(?![\\p{L}\\p{N}'’ʼ])" : ""}`, "giu"), (m) => `\u0001${m}\u0002`);
    }
    return out.replace(/\u0001/g, "<mark>").replace(/\u0002/g, "</mark>");
  }
  function deepHtml(q, books) {
    if (deep.q !== q || !deep.hits.length) return "";
    const byPath = new Map(books.map((b) => [b.path, b]));
    let html = "";
    for (const label of [...new Set(Object.values(KINDS))]) {
      const rows = deep.hits.filter((h) => KINDS[h.kind] === label && byPath.has(h.book));
      if (!rows.length) continue;
      html += `<h3 class="r-phead">${label}</h3>` + rows.map((h) => hitRow(h, byPath.get(h.book), q, `data-hit="${deep.hits.indexOf(h)}"`)).join("");
    }
    return html;
  }
  function hitRow(h, b, q, attr) {
    const said = h.kind !== "note" && (h.field === "a" || h.field === "q") && h.quote ? `<span class="r-phit-q">${esc(h.quote)}</span>` : "";
    return `<button type="button" class="r-phit" ${attr}><span class="r-phit-b">${esc(b.title)}${h.where ? ` · ${esc(h.where)}` : ""}</span>${said}<span class="r-phit-t${h.field === "text" || h.field === "sel" ? " quote" : ""}">${markWords(h.text, q)}</span></button>`;
  }

  // «За змістом» (Max 2026-12-14, variant Б of canvas PRPjxwt4tVgjLV1aHubkyS): the words are in none of the notes (a
  // quote half remembered, or kept in English), so the server asks Haiku which notes and explanations mean it
  // (POST /api/search/meaning). Since 2026-12-17 (variant А «Лише моє») only by «Шукати за змістом», which shows when
  // nothing of one's own has the words; before, it asked by itself and its list jumped in over the results. Once a
  // query; the answer is kept for the session.
  const meant = new Map(); // query -> "…" | { hits } | { none: true }
  const canMean = (q) => !settings.guest && q.length >= 3 && deep.q === q && !deep.offline && !!window.reader.searchMeaning;
  function askMeaning() {
    const q = norm($("#r-pq").value);
    if (!canMean(q) || meant.has(q)) return;
    meant.set(q, "…");
    window.ReadingTime?.count("search-meaning");
    const books = myBooks().map((b) => ({ p: b.path, t: b.title }));
    window.reader.searchMeaning($("#r-pq").value.trim(), books)
      .then((d) => meant.set(q, d?.capped ? { none: true, capped: true } : { hits: d?.hits || [] }))
      .catch(() => meant.delete(q))
      .finally(() => norm($("#r-pq").value) === q && renderPanel());
  }
  function meaningHtml(q) {
    const m = meant.get(q);
    if (!m) return "";
    const head = `<h3 class="r-phead r-pmean">${SPARK}За змістом</h3>`;
    if (m === "…") return `${head}<p class="r-pnone">Шукаю за змістом…</p>`;
    if (m.none) return "";
    const byPath = new Map(myBooks().map((b) => [b.path, b]));
    const rows = m.hits.map((h, i) => [h, i]).filter(([h]) => byPath.has(h.book));
    return head + (rows.length ? rows.map(([h, i]) => hitRow(h, byPath.get(h.book), q, `data-act="mean-hit" data-i="${i}"`)).join("") : `<p class="r-pnone">Нічого.</p>`);
  }

  // The search page with nothing typed (Max 2026-12-14, variant Б): every note of one's books, the newest first; the
  // covers above narrow it to one book. GET /api/search/notes, a part kept on the device (web-bridge.js CORE).
  let notesAll = null;
  let notesAt = 0;
  let notesBook = "";
  let notesLimit = 60;
  let notesAsking = false;
  let notesFailed = false; // asked, nothing came
  function loadNotes() {
    if (settings.guest || notesAsking || !window.reader.searchNotes || Date.now() - notesAt < 60000) return;
    notesAsking = true;
    const fill = (d) => {
      if (!Array.isArray(d?.notes)) return;
      notesAll = d.notes;
      renderPanel();
      if (isOpen() && (page === "notes" || page === "home")) soon();
    };
    window.reader.searchNotes()
      .then((d) => (fill(d), (notesAt = Date.now())))
      .catch(() => {})
      .finally(() => ((notesAsking = false), !notesAll && !notesFailed && ((notesFailed = true), page === "home" && isOpen() && soon())));
  }
  function wallHtml(books, q = false) {
    if (!notesAll) return loadNotes(), "";
    const byPath = new Map(books.map((b) => [b.path, b]));
    const list = notesAll.filter((n) => byPath.has(n.book) && (!q || qFits("notes", `${n.text} ${n.comment} ${byPath.get(n.book).title} ${author(byPath.get(n.book))}`)));
    if (!list.length) return "";
    const order = [...new Set(list.map((n) => n.book))];
    const only = order.includes(notesBook) ? notesBook : ""; // a book picked among the explanations may have no note
    const shown = only ? list.filter((n) => n.book === only) : list;
    const tile = (p) => {
      const b = byPath.get(p);
      return `<button type="button" class="r-pnb${only === p ? " on" : ""}" data-act="wall-book" data-p="${esc(p)}">${rcover(b)}<span>${esc(b.title)}</span></button>`;
    };
    const rows = shown.slice(0, notesLimit).map((n) => {
      const b = byPath.get(n.book);
      const i = notesAll.indexOf(n);
      return `<div class="r-pnote-w"><button type="button" class="r-pnote" data-act="wall-note" data-i="${i}"><span class="r-pnote-t">${esc(n.text)}</span>${n.comment ? `<span class="r-pnote-c">${esc(n.comment)}</span>` : ""}<span class="r-pnote-b">${rcover(b)}${esc(b.title)}${n.where && n.where !== b.title ? ` · ${esc(n.where)}` : ""}</span></button><button type="button" class="r-pnote-copy" data-act="wall-copy" data-i="${i}" title="Копіювати" aria-label="Копіювати">${window.Shelves.COPY}</button></div>`;
    }).join("");
    return `<div class="r-pnbs"><button type="button" class="r-pnb r-pnb-all${only ? "" : " on"}" data-act="wall-book" data-p=""><b>${list.length}</b><span>Усі</span></button>${order.map(tile).join("")}</div>`
      + `<h3 class="r-phead">Нотатки · ${shown.length}</h3>${rows}`
      + (shown.length > notesLimit ? `<button type="button" class="r-link r-pmore" data-act="wall-more">Ще ${shown.length - notesLimit}</button>` : "");
  }
  function copyWallNote(btn) {
    const n = notesAll?.[Number(btn.dataset.i)];
    const b = n && lib.books.find((x) => x.path === n.book);
    if (b) copyNote(btn, { text: n.text, comment: n.comment, author: author(b), title: b.title, page: b.paper ? n.where : "", short: b.protected });
  }
  // «Нотатки» (Max 2026-12-21, «не вистачає сторінки зі своїми нотатками»): the search page's wall as a page of its
  // own, from the «М» sheet, the computer's menu and the home's block; the field from 13 notes (qField).
  function notesPageHtml() {
    const books = myBooks();
    if (!notesAll) return loadNotes(), `<section class="r-notesp"><h1 class="r-jh">Нотатки</h1><p class="r-empty"><span class="spinner"></span></p></section>`;
    const mine = new Set(books.map((b) => b.path));
    const n = notesAll.filter((x) => mine.has(x.book)).length;
    if (!exp) loadExp();
    const total = Object.entries(expBooks).reduce((s, [p, k]) => s + (mine.has(p) ? k : 0), 0);
    const on = total && (notesTab === "exp" || (!notesTab && !n)) ? "exp" : "notes";
    const tab = (k, label, m) => `<button type="button" data-act="notes-tab" data-k="${k}"${on === k ? ' class="on"' : ""}>${label} <span>${m}</span></button>`;
    const tabs = total ? `<div class="nx-tabs">${tab("notes", "Нотатки", n)}${tab("exp", "Пояснення", total)}</div>` : "";
    if (on === "exp") return `<section class="r-notesp"><h1 class="r-jh">Нотатки</h1>${tabs}${qField("notes", total, "Шукати в поясненнях")}<div class="r-pgq-body">${expHtml(books)}</div></section>`;
    const body = n ? wallHtml(books, true) || `<p class="r-empty">Нічого.</p>` : `<p class="r-empty">Виділіть речення в книжці й натисніть «В нотатки». Усі нотатки будуть тут.</p>`;
    return `<section class="r-notesp"><h1 class="r-jh">Нотатки</h1>${tabs}${qField("notes", n, "Шукати в нотатках")}<div class="r-pgq-body">${body}</div></section>`;
  }
  // Its tab «Пояснення» (Max 2027-01-02: «Зараз єдиний спосіб подивитися пояснення… це відкрити саме інтерфейс читалки»,
  // he takes screenshots of them): every kept explanation and question, e-books and paper ones, the newest first
  // (GET /api/search/explanations, 30 at a time; the server searches and narrows to a book). A tap unfolds one whole.
  const EXP_STEP = 30;
  let notesTab = ""; // "notes" | "exp"; "" = notes, or explanations when there is no note
  let exp = null; // what came last: { books, items, ask }
  let expBooks = {}; // book → how many, with no search
  let expN = EXP_STEP;
  let expAsked = "";
  let expTimer = 0;
  const expKept = new Map(); // the answers of this visit to the page, by ask: a book picked again is there at once
  const expOpen = new Set(); // unfolded ones' ids
  const expAsk = () => JSON.stringify([norm(pageQ.notes), notesBook, expN]);
  function loadExp(wait = 0) {
    const ask = expAsk();
    if (settings.guest || !window.reader.explanations || expAsked === ask) return;
    expAsked = ask;
    clearTimeout(expTimer);
    if (expKept.has(ask)) return (exp = expKept.get(ask));
    const [q, book, n] = JSON.parse(ask);
    expTimer = setTimeout(() => {
      window.reader.explanations({ q, book, n })
        .then((d) => {
          if (!Array.isArray(d?.items)) throw new TypeError("no list");
          if (!q) expBooks = d.books;
          if (expKept.size >= 40) expKept.delete(expKept.keys().next().value);
          expKept.set(ask, { ...d, ask, book });
          if (expAsked === ask) exp = expKept.get(ask);
        })
        .catch(() => expAsked === ask && ((exp = { books: {}, items: [], ask, failed: true }), (expAsked = "")))
        .finally(() => page === "notes" && isOpen() && renderHome());
    }, wait);
  }
  function expCard(x, b) {
    const open = expOpen.has(x.id);
    const first = x.turns[0] || {};
    const head = x.sel || first.q;
    const short = (a) => (window.Mentions?.plain(shortQuotes(a)) ?? a).replace(/[*_#>`]/g, "").slice(0, 400);
    const turns = open
      ? x.turns.map((t, i) => `${t.q && (i || x.sel) ? `<div class="r-exp-q">${esc(t.q)}</div>` : ""}<div class="r-exp-a answer">${md(shortQuotes(t.a), x.id)}</div>`).join("")
      : `${first.q && x.sel ? `<div class="r-exp-q">${esc(first.q)}</div>` : ""}<div class="r-exp-a short">${esc(short(first.a))}</div>`;
    return `<article class="r-exp${open ? " open" : ""}" data-exp="${esc(x.id)}" data-exp-book="${esc(x.book)}" data-exp-title="${esc(b.title)}">
      ${x.img ? `<img class="r-exp-img" src="${esc(x.img)}" alt="" loading="lazy" />` : ""}${head ? `<div class="r-exp-t">${esc(head)}</div>` : ""}${turns}
      <div class="r-pnote-b">${rcover(b).replace('loading="lazy"', 'decoding="sync"')}<span>${esc([b.title, author(b), x.where !== b.title && x.where].filter(Boolean).join(" · "))}</span></div>
      <div class="r-exp-acts"><button type="button" class="r-link" data-act="exp-open" aria-expanded="${open}">${open ? "Згорнути" : "Розгорнути"}</button><button type="button" class="r-link" data-act="exp-go">Перейти</button><span>${when(x.at)}</span><button type="button" class="r-pnote-copy" data-act="exp-copy" title="Копіювати" aria-label="Копіювати">${window.Shelves.COPY}</button></div></article>`;
  }
  function expHtml(books) {
    // Until the new answer comes the last one stays, whole; only the ring on the covers moves (Max 2027-01-02: «Flickering»).
    // Typing waits a moment; a book or «Ще» is asked for at once.
    if (!exp || exp.ask !== expAsk()) loadExp(exp && JSON.parse(exp.ask)[0] !== norm(pageQ.notes) ? 300 : 0);
    if (!exp) return `<p class="r-empty"><span class="spinner"></span></p>`;
    if (exp.failed) return `<p class="r-empty">Немає з'єднання.</p>`;
    const byPath = new Map(books.map((b) => [b.path, b]));
    const order = Object.entries(exp.books).filter(([p]) => byPath.has(p)); // the newest explained first, as the server met them
    const all = order.reduce((s, [, n]) => s + n, 0);
    if (!all) return `<p class="r-empty">Нічого.</p>`;
    const n = exp.book ? exp.books[exp.book] || 0 : all;
    const tile = ([p]) => `<button type="button" class="r-pnb${notesBook === p ? " on" : ""}" data-act="wall-book" data-p="${esc(p)}">${rcover(byPath.get(p))}<span>${esc(byPath.get(p).title)}</span></button>`;
    const list = exp.items.filter((x) => byPath.has(x.book));
    return `<div class="r-pnbs"><button type="button" class="r-pnb r-pnb-all${notesBook ? "" : " on"}" data-act="wall-book" data-p=""><b>${all}</b><span>Усі</span></button>${order.map(tile).join("")}</div>`
      + `<h3 class="r-phead">Пояснення · ${n}</h3>${list.map((x) => expCard(x, byPath.get(x.book))).join("")}`
      + (n > list.length && expN < 600 ? `<button type="button" class="r-link r-pmore" data-act="exp-more">Ще ${n - list.length}</button>` : "");
  }
  // Only the one card is drawn anew: the covers and the place on the page stay.
  function expToggle(card) {
    const x = exp.items.find((i) => i.id === card.dataset.exp);
    const b = x && lib.books.find((i) => i.path === x.book);
    if (!b) return;
    if (!expOpen.delete(x.id)) expOpen.add(x.id);
    const f = nodesOf(expCard(x, b));
    keepPics([card], [...f.childNodes]);
    card.replaceWith(f);
    homeHtml = pageHtml();
    drawn = { page, html: homeHtml };
    if (!expOpen.has(x.id)) document.querySelector(`[data-exp="${CSS.escape(x.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }
  function expTap(el) {
    const card = el.closest("[data-exp]");
    const x = exp.items.find((i) => i.id === card.dataset.exp);
    const b = x && lib.books.find((i) => i.path === x.book);
    if (!b) return;
    if (el.dataset.act === "exp-go") return go(x);
    const said = x.turns.map((t, i) => [(i || x.sel) && t.q, (window.Mentions?.plain(t.a) ?? t.a).replace(/\*\*/g, "")].filter(Boolean).join("\n\n")).join("\n\n");
    copyNote(el, { text: x.sel || x.turns[0]?.q, comment: said, author: author(b), title: b.title, page: b.paper ? x.where : "", short: b.protected });
  }
  // «/» and ⌘F off a book: the panel's «Пошук».
  function find() {
    panel(true);
    $("#r-pq").focus();
    $("#r-pq").select();
    foundShow(true);
  }
  function openHit(i) {
    go(deep.hits[i]);
  }
  // A note or a talk opens at its place in its book (the panel's search; «Нотатки», scratch.js).
  function go(h) {
    if (!h) return;
    panel(false);
    // A mentioned book: its card, as «Згадані книжки» opens it (bot №30).
    if (h.kind === "mention") return foundShow(true), window.Mentions?.open({ ...h.mention, src: h.book }, `Згадано в «${lib.books.find((b) => b.path === h.book)?.title || ""}»`);
    // A paper book's question or note: its page, unfolded and lit there once the book's notes are here.
    if (h.kind === "paperChat" || (h.kind === "note" && lib.books.find((b) => b.path === h.book)?.paper)) {
      openBook(h.book, { at: true });
      let tries = 0;
      const reveal = () => (window.Paper?.current()?.path === h.book && window.Paper.reveal(h.id)) || (++tries < 60 && setTimeout(reveal, 100));
      return setTimeout(reveal, 0);
    }
    if (h.kind === "chat" && typeof window.openChatInBook === "function") return window.openChatInBook(h.book, h.id);
    if (h.cfi) return openNoteInBook(h.book, { id: h.id, cfi: h.cfi, posKey: h.posKey });
    openBook(h.book);
  }

  const prow = (b) => `<button type="button" class="r-prow${b.unavailable ? " unavailable" : ""}" data-open="${esc(b.path)}">${rcover(b)}<span class="r-prow-t">${esc(b.title)}</span><span class="r-prow-p">${b.finished ? "✓" : b.paper ? (b.page ? `стор. ${b.page}` : "") : b.pct != null ? `${b.pct}%` : ""}</span></button>`;

  const pageHtml = () => (page === "add" ? addPageHtml() : page === "want" ? wantHtml() : page === "lib" ? libPageHtml() : page === "journey" ? window.Diary.html() : page === "news" ? newsHtml() : page === "comm" ? commHtml() : page === "notes" ? notesPageHtml() : page === "scratch" || page === "mentions" ? window.Scratch.html() : page === "shelves" ? window.Shelves.html() : page === "admin" ? adminHtml() : page === "how" ? howHtml() : page === "folder" ? window.Folders.pageHtml() : page === "mine" ? minePageHtml() : homePageHtml());
  let firstAsked = null;
  function renderHome() {
    if (!lib) return; // the skeleton stays until the library arrives
    widgetSync().catch(() => {});
    $("#shell").dataset.page = page;
    $("#shell").classList.toggle("solo", !settings.guest); // «лише головна», phone only (style.css)
    $("#r-pq").placeholder = solo() ? "Цитата, книжка чи автор" : "Пошук"; // the search page (variant Б) says what it finds
    renderPanel();
    // Typing the page or a note on a paper book's page: the library arriving again must not redraw it under the finger.
    if (page === "paper" && document.activeElement?.closest?.(".pp") && homeHtml) return;
    if (page === "scratch" && window.Scratch.typing() && homeHtml) return;
    const pb = page === "paper" && lib.books.find((b) => b.path === paperPath);
    if (page === "paper" && !pb) page = "home";
    const html = pb ? window.Paper.pageHtml(pb) : pageHtml();
    // The library comes twice (the saved copy, then the server's) and again when the app comes back to the
    // front: drawing the same covers anew made them flicker, so an unchanged screen is left alone.
    if (html === homeHtml) return page === "home" && (nowSync(true), nowOutOfMine()), tourLater();
    // Typing in the page's search (`qField`): only what is under the field changes.
    if (drawn.page === page && (page === "notes" || document.activeElement?.matches?.(".r-pgq-in")) && patchQ(html)) return;
    if (page === "home" && !drawn.page && !aheadDone) return void (firstAsked ||= firstCovers(html));
    homeHtml = html;
    // Going to «Додати книжку» and back drew every cover anew: each one showed its typographic stand-in for a
    // moment before the picture came (Max 2026-11-05, «подьоргування»). The page left is kept as it was and put
    // back when it comes back unchanged.
    const body = $("#home-body");
    const same = page === "home" && drawn.page === "home"; // only the blocks that changed
    if (!same && drawn.html && drawn.page !== "paper" && body.firstChild) {
      const f = document.createDocumentFragment();
      f.append(...body.childNodes);
      kept.set(drawn.page, { html: drawn.html, f });
    }
    const k = kept.get(page);
    // replaceChildren, not append: coming back from a paper book its page is still in the body (Max 2026-11-06).
    if (k && (k.html === html || page === "home")) body.replaceChildren(k.f);
    if (page === "home") (!k || k.html !== html) && put(body, html);
    else if (k?.html !== html) redrawn(body, html, k?.f || body);
    kept.delete(page);
    drawn = { page, html };
    if (page === "home") nowSync(true), nowOutOfMine();
    tourLater();
  }

  // «Підсвітка» (tour.js): once, on «Мої книжки» with a book on it, for an account marked at the start screen;
  // `?tour` shows it anyway. Not over a dialog or a book.
  const PREVIEW_TOUR = new URLSearchParams(location.search).has("tour");
  let tourTimer = 0;
  function tourLater() {
    clearTimeout(tourTimer);
    if (settings.guest || page !== "home" || !(settings.tour === "due" || PREVIEW_TOUR) || window.Tour?.open()) return;
    if (!myBooks().length) return;
    tourTimer = setTimeout(() => {
      if (page !== "home" || !isOpen() || document.querySelector("dialog[open]") || document.hidden) return;
      window.Tour?.start((seen) => {
        if (!seen || PREVIEW_TOUR) return;
        settings.tour = "done";
        window.reader.setSettings({ tour: "done" }).catch(() => {});
      });
    }, 700);
  }

  // An empty shelf (Max 2026-11-18, «Level up your reading», variant 1A of the canvas; texts
  // Max's variant B of 2026-11-19): what the reader is for, the button for one's own book, a paper one, and one classic
  // to start with (Max 2026-12-02: «Чорна рада», offered, not put in «Мої книжки» by itself; opening it takes it).
  const START_BOOK = "kulish-chorna-rada.epub";
  // Someone with a shelf on the site and no book here yet is told where that shelf is (2026-12-27: a reader took the
  // shelf for lost). `/me` = one's own shelf, signed in on the way (web-bridge.js «Links to the site»).
  let siteShelf = null; // null = not asked yet
  function siteShelfHtml() {
    if (settings.guest || !settings.site) return "";
    if (siteShelf === null) {
      siteShelf = 0;
      window.reader.siteShelf?.().then((r) => {
        siteShelf = r?.n || 0;
        if (siteShelf && page === "home") (homeHtml = ""), renderHome();
      });
    }
    return siteShelf ? `<a class="r-link r-start-site" href="${esc(settings.site)}/me" target="_blank" rel="noopener" data-act="start-site">Ваша полиця на сайті: ${siteShelf} ${plural(siteShelf, "книжка", "книжки", "книжок")} →</a>` : "";
  }
  function startHtml() {
    const b = (lib.free || []).find((x) => x.path === START_BOOK);
    return `<section class="r-start">
      <h1 class="r-start-t">Вітаємо в Chytai!</h1>
      <p class="r-start-p">Читайте книжки разом з нашим <span class="r-nowrap">AI-помічником</span>. Він пояснює складні або застарілі слова, дає зручний переклад та пояснення в контексті.</p>
      ${siteShelfHtml()}
      <button class="r-pill r-start-add" data-act="add"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V5M7 10l5-5 5 5M5 20h14"/></svg>Додати книжку</button>
      <p class="r-start-f">Формати EPUB, PDF, MOBI</p>
      <button class="r-pill-line r-start-paper" data-act="cover-photo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>Додати паперову книжку</button>
      <button class="r-link r-start-how" data-page="how">Як це працює</button></section>
      ${b ? `<section class="r-start-free">${head("Або почніть з класики", "", false)}
        <div class="r-now-row r-start-book"><button class="r-now-cover" data-open="${esc(b.path)}" data-act="welcome-open">${rcover(b)}</button>
          <div class="r-now-text"><h3 class="r-now-t">${esc(b.title)}</h3><p class="r-now-meta">${esc(author(b))}</p>
            <button class="r-pill-line" data-open="${esc(b.path)}" data-act="welcome-open">Почати читати</button></div></div>
        <button class="r-link r-start-all" data-act="free-shelf">Уся вільна полиця →</button></section>` : ""}`;
  }

  // app.chytai.org.ua/?new shows the empty shelf's start over one's own books (Max 2026-11-18: to look at it without a
  // new account); nothing else changes, and the next load without it is the usual home.
  const PREVIEW_START = new URLSearchParams(location.search).has("new");
  // «Мої книжки», the page the reader opens on (Max 2026-12-02, back to the panel: «сторінка моєї книжки, вона дефолтна
  // і вона головна»): «Читаю зараз», then every book with the tabs and statuses. «Хочу прочитати», «Домашня бібліотека»
  // and «Нотатки» are the panel's; «Ще читаю» is gone (Max 2026-12-02: «він мені не зайшов»).
  function homePageHtml() {
    const books = myBooks();
    // «Домашня бібліотека» only for Max for now (Max 2026-12-02: «поки виключемо для всіх, крім мене»).
    const shelf = settings.guest || !settings.owner ? null : window.Shelves?.lib?.();
    if (!settings.guest && ((!books.length && !shelf?.books?.length) || PREVIEW_START)) {
      // A new reader (Max 2026-11-30, «Підсвітка»): the start screen's big button goes once the first book is in, so
      // the account is marked to be shown the «+» then (tour.js), on whichever device comes first.
      if (!books.length && !settings.tour) (settings.tour = "due"), window.reader.setSettings({ tour: "due" }).catch(() => {});
      return startHtml();
    }
    if (!settings.guest) setTimeout(() => fetchAboutAhead(books), 3000);
    const cur = nowBook(books);
    if (settings.guest) return nowHtml(cur) + mineHtml(books, cur);
    if (!newsAsked) (newsAsked = true), setTimeout(loadNews, 4000);
    // «Папки» (folders.js): the third look, tiles of folders in place of the grid.
    const mine = books.length ? (look(books) === "fold" ? window.Folders.html(books, cur, () => mineHtml(books, cur), mineLook(books)) : mineHtml(books, cur)) : "";
    if (!phone()) return deskHtml(books, cur, mine);
    const now = nowHtml(cur, nowList(books, cur).slice(0, 8));
    return newsCardHtml() + now + phoneBlocksHtml(books) + homeSetHtml;
  }
  // «Мої книжки»' own page (Max 2026-12-12, 1А of canvas 8fje34izivLreAThYFzwSw): the phone's home shows them as one row
  // and «Усі» opens this, every book as the home showed them before: the sliders' sheet, covers, list or folders.
  // A search over its books (Max 2026-12-14): the words show every book of one's that has them, as covers or the list,
  // whatever the two switches hide; no folders while searching.
  function minePageHtml() {
    const books = myBooks();
    const hits = qWords("mine").length ? books.filter((b) => qFits("mine", `${b.title} ${(b.authors || []).join(" ")}`)) : null;
    const mine = !books.length ? `<p class="r-empty">Тут поки порожньо.</p>` : hits ? (hits.length ? mineHtml(hits, null, true) : `<p class="r-empty">Нічого не знайшлося.</p>`) : look(books) === "fold" ? window.Folders.html(books, null, () => mineHtml(books, null), mineLook(books)) : mineHtml(books, null);
    return `<section class="r-minep"><h1 class="r-jh">Мої книжки</h1>${qField("mine", books.length, "Шукати в моїх книжках")}<div class="r-pgq-body">${mine}</div></section>`;
  }
  // The search on a page a home block's «Усі» opens (Max 2026-12-14, «на згаданих майже 300 книжок»): «Мої книжки»,
  // «Хочу прочитати», «Згадані книжки». The library's field under the title, from 13 books; the words (title or
  // author) show only the books that have them, as one list. Typing redraws only what is under the field
  // (`.r-pgq-body`), so the field keeps the finger and the keyboard; so does the page drawn anew meanwhile.
  const qWords = (p) => norm(pageQ[p]).split(" ").filter(Boolean);
  const qFits = (p, text) => ((t) => qWords(p).every((w) => t.includes(w)))(norm(text));
  const qField = (p, n, hint) => (n > 12 || pageQ[p] ? `<label class="r-search sh-search r-pgq">${LOUPE}<input class="r-pgq-in" type="search" placeholder="${hint}" autocomplete="off" enterkeyhint="search" value="${esc(pageQ[p] || "")}" /><button type="button" class="r-qx" aria-label="Стерти">×</button></label>` : "");
  // «Нотатки» drawn again on the same tab: the covers' row stays (only its ring moves), and so does every card that is
  // still there, so nothing blinks. False when more than that changed.
  function patchNotes(t) {
    const live = $("#home-body .r-notesp");
    const fresh = t.content.querySelector(".r-notesp");
    const body = live?.querySelector(".r-pgq-body");
    const next = fresh?.querySelector(".r-pgq-body");
    const hint = (el) => el.querySelector(".r-pgq-in")?.placeholder;
    if (!body || !next || hint(live) !== hint(fresh) || live.querySelector(".nx-tabs")?.outerHTML !== fresh.querySelector(".nx-tabs")?.outerHTML) return false;
    document.adoptNode(next);
    const [row, row2] = [body, next].map((el) => el.querySelector(".r-pnbs"));
    const paths = (el) => [...el.children].map((x) => x.dataset.p).join("\n");
    if (row && row2 && paths(row) === paths(row2)) {
      [...row2.children].forEach((x, i) => row.children[i].classList.toggle("on", x.classList.contains("on")));
      row.querySelector("b").textContent = row2.querySelector("b").textContent;
      row2.remove();
    } else if (row) row2 ? (keepPics([row], [row2]), row.replaceWith(row2)) : row.remove();
    const had = new Map([...body.querySelectorAll(".r-exp")].map((x) => [x.dataset.exp, x]));
    const nodes = [...next.childNodes].map((x) => {
      const old = x.dataset?.exp && had.get(x.dataset.exp);
      return old && old.className === x.className ? old : x;
    });
    const top = body.querySelector(".r-pnbs");
    const gone = [...body.childNodes].filter((x) => x !== top && !nodes.includes(x));
    keepPics(gone, nodes.filter((x) => x !== top && !x.isConnected));
    for (const x of gone) x.remove();
    body.append(...nodes.filter((x) => x !== top));
    return true;
  }
  function patchQ(html) {
    const live = $("#home-body .r-pgq-body");
    const t = document.createElement("template");
    t.innerHTML = html;
    if (page === "notes") return patchNotes(t) && ((homeHtml = html), (drawn = { page, html }), true);
    const fresh = t.content.querySelector(".r-pgq-body");
    if (!live || !fresh) return false;
    document.adoptNode(fresh);
    keepPics([live], [fresh]);
    live.replaceWith(fresh);
    homeHtml = html;
    drawn = { page, html };
    return true;
  }
  // The home's blocks (Max 2026-12-12: «можеш міняти порядок цих блоків, можеш включати, вимикати»): the reader's
  // order and switches, settings `home` {order, off}; a key the saved order lacks takes its default place and state.
  // «Читаю зараз» is always on top. «Домашня бібліотека» only for Max, as its page.
  // «Щоденник», then «Спільнота», before «Хочу прочитати» (Max 2027-01-01).
  const BLOCKS = [["mine", "Мої книжки"], ["diary", "Щоденник"], ["comm", "Спільнота"], ["want", "Хочу прочитати"], ["ment", "Згадані книжки"], ["notes", "Нотатки"], ["topics", "Книжкові теми"], ["lib", "Домашня бібліотека"], ["free", "Вільна полиця"]];
  const BLOCKS_OFF = ["lib", "free"];
  function homeBlocks() {
    const keys = BLOCKS.map(([k]) => k).filter((k) => k !== "lib" || settings.owner);
    const h = settings.home || {};
    // «Статистика» became «Щоденник» (Max 2026-12-13): its place and switch go to the diary.
    const was = (l) => (l || []).map((k) => (k === "stat" ? "diary" : k));
    const saved = was(h.order).filter((k) => keys.includes(k));
    const off = (k) => (saved.includes(k) ? was(h.off).includes(k) : BLOCKS_OFF.includes(k));
    // A block new since the order was saved goes in after the block it follows by default, not at the very end.
    const order = [...saved];
    for (const k of keys.filter((k) => !saved.includes(k))) {
      const before = keys.slice(0, keys.indexOf(k)).reverse().find((x) => order.includes(x));
      order.splice(before ? order.indexOf(before) + 1 : 0, 0, k);
    }
    return order.map((k) => [k, !off(k)]);
  }
  const homeOn = () => homeBlocks().filter(([, on]) => on).map(([k]) => k);
  const homeSetHtml = `<p class="r-src-set hb-set"><button type="button" class="r-link" data-act="home-set">Налаштувати головну</button></p>`;
  // The sheet «Головна»: «Читаю зараз» fixed on top, then each block with ≡ to drag and a switch.
  function homeSheet() {
    const name = Object.fromEntries(BLOCKS);
    const rows = homeBlocks().map(([k, on]) => `<div class="hs-row" data-k="${k}">${GRIP}<b>${name[k]}</b>
      <button type="button" class="hs-sw" role="switch" aria-checked="${on}" aria-label="${name[k]}" data-act="home-blk"><i></i></button></div>`).join("");
    sheet("Головна", `<p class="r-want-p rs-hint">Потягніть за ≡, щоб змінити порядок.</p><div class="hs-row hs-fixed"><span></span><b>Читаю зараз<small>Завжди зверху</small></b></div>
      <div class="hs-list hs-home">${rows}</div>`);
  }
  function homeSave() {
    const rows = [...document.querySelectorAll("#rs-body .hs-home .hs-row[data-k]")];
    settings.home = { order: rows.map((r) => r.dataset.k), off: rows.filter((r) => r.querySelector(".hs-sw").getAttribute("aria-checked") === "false").map((r) => r.dataset.k) };
    window.reader.setSettings({ home: settings.home }).catch(() => {});
    renderHome();
  }
  // The computer's home (Max 2026-12-07, variant Б «Робочий стіл» of canvas GNFn54ZGYofXaGmzaE6yyK; «десктоп це інша
  // платформа»): no panel (a bar on top, style.css), «Читаю зараз» as a row of every book being read and «Мої книжки» on
  // the left; on the right a card each for «Хочу прочитати», «Згадані нещодавно», «Книжкові теми» and the month, each
  // with «Усі» to its page. The cards ask for their data once (want.js, scratch.js `warm`, /api/journey); a phone keeps
  // its own home.
  // The cards follow the home's blocks (Max 2026-12-12, Д1): their order and switches; «Мої книжки» stays on the left.
  function deskHtml(books, cur, mine) {
    const on = homeOn();
    if (!deskAsked) (deskAsked = true), window.Scratch?.warm?.(), window.Want?.warm?.();
    const cards = { want: wantCardHtml, ment: mentCardHtml, notes: notesCardHtml, comm: commCardHtml, topics: topicsCardHtml, diary: () => window.Diary?.card() || (window.Diary?.waiting() ? waitCard("Щоденник") : ""), lib: libCardHtml, free: freeCardHtml };
    return `<div class="dk"><div class="dk-main">${newsCardHtml()}${nowRowHtml(books, cur)}${on.includes("mine") ? mine : ""}</div>
      <aside class="dk-side">${on.map((k) => cards[k]?.() || "").join("")}${homeSetHtml}</aside></div>`;
  }
  let deskAsked = false;
  const dkCard = (title, all, inner, cls = "") => `<section class="dk-card${cls}"><div class="dk-ch"><h2>${title}</h2>${all}</div>${inner}</section>`;
  const waitCard = (title) => dkCard(title, "", `<p class="dk-none"><span class="spinner"></span></p>`);
  const dkAll = (to, label = "Усі") => `<button type="button" class="r-link r-want-fold" data-page="${to}" data-act="dk-all-${to}">${label}</button>`;
  const dkRow = (cover, t, sub, attrs) => `<button type="button" class="dk-row" ${attrs}>${cover}<span><b>${esc(t)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span></button>`;
  // Every book being read, the last opened first (only the first has «Продовжити», Max 2026-12-10: no hover buttons).
  // Every book being read: opened in the last month (a book started long ago and left is in «Мої книжки», not here),
  // the one «Читаю зараз» shows first, then the last opened. The computer's row and the phone's swipe.
  function nowList(books, cur) {
    const list = books.filter((b) => inNow(b) && Date.now() - (b.openedAt || 0) < 30 * DAY).sort((x, y) => (y.openedAt || 0) - (x.openedAt || 0));
    const first = cur || list[0];
    return first ? [first, ...list.filter((b) => b !== first)] : [];
  }
  function nowRowHtml(books, cur) {
    // One row, as many as fit (Max 2026-12-07: «щоб був один рядок»): drawn up to 8, `fitNow` hides the rest.
    const shown = nowList(books, cur).slice(0, 8);
    if (!shown.length) return (nowPaths = new Set()), "";
    nowPaths = new Set(shown.map((b) => b.path));
    requestAnimationFrame(fitNow);
    const sub = (b) => (b.paper ? `Паперова${b.page ? ` · стор. ${b.page}` : ""}` : `${b.pct || 0}%`);
    const cards = shown.map((b, i) => `<div class="dk-now-b">
      <button type="button" class="r-card" data-open="${esc(b.path)}">${rcover(b)}${b.paper ? "" : mark(b)}${more(b)}</button>
      <span class="dk-now-t">${esc(b.title)}</span><span class="dk-now-s">${esc(sub(b))}</span>
      ${i ? "" : `<button type="button" class="r-pill dk-go" data-open="${esc(b.path)}">Продовжити</button>`}</div>`).join("");
    return `<section class="r-now dk-now">${head("Читаю зараз", "", true)}<div class="dk-now-row">${cards}</div></section>`;
  }
  // The row's grid fills its columns by the width (auto-fill): books past its count are hidden, and «Прибрати з «Читаю
  // зараз»» goes only to those that show.
  function fitNow() {
    const row = document.querySelector(".dk-now-row");
    if (!row) return;
    const cols = getComputedStyle(row).gridTemplateColumns.split(" ").filter(Boolean).length || 1;
    const kept = [];
    [...row.children].forEach((c, i) => {
      c.hidden = i >= cols;
      if (!c.hidden) kept.push(c.querySelector("[data-open]")?.dataset.open);
    });
    nowPaths = new Set(kept.filter(Boolean));
    nowOutOfMine();
  }
  window.addEventListener("resize", () => requestAnimationFrame(fitNow));
  function wantCardHtml() {
    const W = window.Want;
    const bs = W?.books() || [];
    const n = W?.count() || 0;
    const rows = bs.slice(0, 4).map((b, i) => dkRow(rcover({ title: b.title, authors: [b.author] }, b.cover || null), b.title, b.author, `data-want="${i}"`)).join("");
    return dkCard(`Хочу прочитати${n ? ` · ${n}` : ""}`, dkAll("want"), rows ? `<div class="r-home-want">${rows}</div>` : `<p class="dk-none">${W?.loaded?.() ? "Додайте книжку з каталогу чи з картки згаданої книжки." : `<span class="spinner"></span>`}</p>`);
  }
  function mentCardHtml() {
    const m = window.Scratch?.recentMentions?.(4);
    if (m && !m.length) return "";
    const rows = (m || []).map(({ p, e }) => dkRow(rcover({ title: e.title, authors: [e.author || e.cat?.author || ""] }, e.cat?.cover || e.original?.cover || null), e.title, `з «${lib.books.find((b) => b.path === p)?.title || ""}»`, `data-dk-ment="${esc(p)}" data-dk-mid="${esc(e.id)}"`)).join("");
    return dkCard("Згадані нещодавно", dkAll("mentions"), rows || `<p class="dk-none"><span class="spinner"></span></p>`);
  }
  // One's notes in one's books, the newest first (Max 2026-12-21).
  const notesNew = () => {
    if (!notesAll) return loadNotes(), null;
    const mine = new Map(myBooks().map((b) => [b.path, b]));
    const list = notesAll.filter((x) => mine.has(x.book));
    return { n: list.length, all: list.map((x) => ({ x, b: mine.get(x.book) })) };
  };
  // The books with notes, the latest noted first, and how many each has (Max 2026-12-21, variant В of canvas
  // 18UFgwz1hAjDrVbqJC5Aen: «по стилю вписується до інших блоків»); a tap opens «Нотатки» on that book's notes.
  const notesBooks = (d) => {
    const m = new Map();
    for (const { b } of d.all) m.set(b.path, { b, n: (m.get(b.path)?.n || 0) + 1 });
    return [...m.values()];
  };
  const notesN = (n) => `${n} ${plural(n, "нотатка", "нотатки", "нотаток")}`;
  function notesCardHtml() {
    const d = notesNew(0);
    if (!d && !notesFailed) return waitCard("Нотатки");
    if (!d?.n) return "";
    return dkCard(`Нотатки · ${d.n}`, dkAll("notes"), `<div class="nv-covs">${notesBooks(d).slice(0, 8).map(({ b, n }) => `<button type="button" class="nv-cov" data-act="notes-book" data-p="${esc(b.path)}" aria-label="${esc(b.title)}, ${notesN(n)}">${rcover(b)}<em>${n}</em></button>`).join("")}</div>`);
  }
  // «Спільнота» (Max 2026-12-13; others' reviews in place of their «Читаю» since 2027-01-01): the newest reviews of the
  // site's readers (GET /api/community → { reviews, home, follows }): three on the home, one a reader, «Усі» = the page
  // `comm`; a tap = the book's card with that review on top. Asked when a home with the block on is drawn: the device's
  // kept answer at once, then the server's; again on the page.
  let comm = null;
  let commAsked = 0;
  let commTab = "all"; // all | f (those one follows)
  async function commAsk() {
    if (Date.now() - commAsked < 5 * 60 * 1000 || settings.guest || !window.reader?.community) return;
    commAsked = Date.now();
    const redraw = () => (page === "home" || page === "comm") && isOpen() && soon();
    const d = await window.reader.community();
    if (!d?.reviews) return void ((commAsked = 0), !comm && ((comm = { off: true }), redraw()));
    if (JSON.stringify(d) !== JSON.stringify(comm)) (comm = d), redraw();
  }
  const commHome = () => (homeOn().includes("comm") ? (commAsk(), (comm?.home || []).slice(0, 3)) : []);
  const commRow = (i, act) => {
    const r = comm.reviews[i];
    return `<button type="button" class="rv-row" data-comm="${i}" data-act="${act}">${rcover({ title: r.title, authors: [r.author] }, r.cover || null)}<span class="rv-x"><span class="rv-m"><b>${esc(r.who)}</b>${window.Mentions?.reviewMeta?.(r) || ""}</span><span class="rv-b">${esc(r.title)}</span><span class="rv-a">${esc(r.author)}</span><span class="rv-q">${esc(r.text)}</span></span></button>`;
  };
  function commCardHtml() {
    const is = commHome();
    if (!comm) return waitCard("Спільнота");
    return is.length ? dkCard("Спільнота", dkAll("comm"), `<div class="rv-list">${is.map((i) => commRow(i, "dk-comm")).join("")}</div>`, " dk-comm") : "";
  }
  function commHtml() {
    commAsk();
    const f = commTab === "f" && !!comm?.follows;
    const is = (comm?.reviews || []).map((r, i) => i).filter((i) => (f ? comm.reviews[i].f : !comm.reviews[i].old));
    const body = comm?.off
      ? `<p class="r-empty">Без мережі цього не показати.</p>`
      : !comm
        ? `<p class="r-empty"><span class="spinner"></span>Збираємо…</p>`
        : is.length
          ? `<div class="rv-list">${is.map((i) => commRow(i, "comm-open")).join("")}</div>`
          : `<p class="r-empty">Поки нічого.</p>`;
    return `<section class="r-comm"><h1 class="r-jh">Спільнота</h1>${comm?.follows ? tabs([["all", "Усі відгуки"], ["f", "За ким стежу"]], f ? "f" : "all", "data-comm-tab") : ""}${body}</section>`;
  }
  function commCard(i) {
    const r = comm?.reviews?.[i];
    if (r) catalogCard(null, r, r, "Зі «Спільноти»");
  }
  function topicsCardHtml() {
    const t = window.Scratch?.topicsBrief?.();
    const rows = (t || []).slice(0, 3).map((x) => `<button type="button" class="dk-row dk-trow" data-dk-topic="${esc(x.id)}"><span><b>${esc(x.title)}</b>${x.sub ? `<small>${x.sub}</small>` : ""}</span></button>`).join("");
    return dkCard(`Книжкові теми${t?.length ? ` · ${t.length}` : ""}`, dkAll("scratch"), t ? rows || `<p class="dk-none">Тема, автор, книжка чи думка, щоб розібратися глибше.</p>` : `<p class="dk-none"><span class="spinner"></span></p>`);
  }
  const libBooks = () => (settings.owner ? (window.Shelves?.ensure?.(), window.Shelves?.lib?.()?.books || null) : null);
  function libCardHtml() {
    const bs = libBooks();
    if (!bs?.length) return "";
    const rows = bs.slice(0, 4).map((b, i) => dkRow(rcover({ title: b.t, authors: [b.a] }, b.c || null), b.t, b.a, `data-sh-lib="${i}" data-act="dk-lib"`)).join("");
    return dkCard(`Домашня бібліотека · ${bs.length}`, dkAll("lib"), `<div class="r-home-want">${rows}</div>`);
  }
  // «Вільна полиця»: the newest books one hasn't taken; «Усі» opens the shelf under «Додати книжку».
  const freeNew = () => {
    const mine = new Set((lib?.books || []).map((b) => b.path));
    return [...(lib?.free || [])].filter((b) => !mine.has(b.path)).sort((x, y) => y.order - x.order);
  };
  const freeAllBtn = () => `<button type="button" class="r-link r-want-fold" data-act="free-shelf">Усі</button>`;
  function freeCardHtml() {
    const bs = freeNew();
    if (!bs.length) return "";
    const rows = bs.slice(0, 4).map((b) => dkRow(rcover(b), b.title, author(b), `data-open="${esc(b.path)}" data-free-card data-act="dk-free"`)).join("");
    return dkCard(`Вільна полиця · ${bs.length}`, freeAllBtn(), `<div class="r-home-want">${rows}</div>`);
  }
  // The phone's blocks (Max 2026-12-09, variant А of canvas EViGamZi21EQvsc3LBCo7F, «давай А спробуємо»): between
  // «Читаю зараз» and «Мої книжки», «Хочу прочитати» and «Згадані книжки» as a row of covers that scrolls sideways and
  // «Книжкові теми» as the topics page's rows, each with «Усі» to its page (the site's section head). The data is the
  // computer's cards' (want.js, scratch.js `warm`), which draw the home again when it comes; a block with nothing in it,
  // or not asked yet, is not drawn.
  // Since 2026-12-12 (Max, 1А + new blocks of canvas 8fje34izivLreAThYFzwSw) every block is the reader's to order and
  // switch (`homeBlocks`): «Мої книжки» is a row too, its «Усі» opens page `mine`; «Статистика» (the computer's month),
  // «Домашня бібліотека» (Max only) and «Вільна полиця» are off until switched on («Розмови» gone 2026-12-13).
  let phoneAsked = false;
  function phoneBlocksHtml(books) {
    const on = homeOn();
    if (!phoneAsked) (phoneAsked = true), window.Scratch?.warm?.(), window.Want?.warm?.();
    const all = (to) => `<button type="button" class="r-link r-want-fold" data-page="${to}" data-act="hb-all-${to}">Усі</button>`;
    const sec = (cls, title, aside, inner) => `<section class="hb${cls}">${head(title, aside)}${inner}</section>`;
    const tile = (cover, t, sub, attrs, cls = "") => `<button type="button" class="hb-b${cls}" ${attrs}>${cover}<span class="hb-t">${esc(t)}</span>${sub ? `<span class="hb-s">${esc(sub)}</span>` : ""}</button>`;
    const row = (tiles) => `<div class="hb-row">${tiles.join("")}</div>`;
    // A block whose answer never came to this device yet (the first start here): its title and shape.
    const waitRow = (title) => `<section class="hb hb-wait r-skel" aria-hidden="true">${head(title)}<div class="hb-row">${`<span class="hb-b"><i class="sk-c"></i><i class="sk-l"></i><i class="sk-l"></i></span>`.repeat(4)}</div></section>`;
    const blocks = {
      // The books «Читаю зараз» shows are left out (as from the grid before), unless nothing else would show.
      mine() {
        const keep = books.filter(keepBook);
        if (!books.length) return "";
        const rest = keep.filter((b) => !nowPaths.has(b.path));
        const shown = (rest.length ? rest : keep).slice(0, 12);
        // Max 2026-12-13 (variant А2 of canvas S4K3vHs734htYaBYzxXizy): no line under the title; the state is a label on
        // the cover, like «Паперова», and «⋯» a small circle in its corner (a long press opens the menu too).
        const tag = (b) => (b.finished ? doneMark() : b.abandoned ? `<span class="pp-ctag hb-tag-off">Покинута</span>` : b.paper ? `<span class="pp-ctag">Паперова</span>` : b.pct > 0 ? `<span class="pp-ctag hb-tag-pct">${b.pct}%</span>` : "");
        return sec(" hb-mine", `Мої книжки · ${keep.length}`, all("mine"), shown.length ? row(shown.map((b) => tile(rcover(b) + tag(b) + more(b), b.title, "", `data-open="${esc(b.path)}" data-act="hb-mine"`, b.unavailable ? " unavailable" : ""))) : `<p class="r-empty">Тут поки порожньо.</p>`);
      },
      want() {
        const W = window.Want;
        const want = W?.books() || [];
        if (W && !W.loaded()) return waitRow("Хочу прочитати");
        return want.length ? sec(" r-home-want", `Хочу прочитати · ${W.count()}`, all("want"), row(want.slice(0, 12).map((b, i) => tile(rcover({ title: b.title, authors: [b.author] }, b.cover || null), b.title, "", `data-want="${i}" data-act="hb-want"`)))) : "";
      },
      ment() {
        if (window.Scratch?.waiting?.("ment")) return waitRow("Згадані книжки");
        const ment = window.Scratch?.recentMentions?.(12) || [];
        const n = window.Scratch?.mentionsCount?.() || 0;
        return ment.length ? sec("", `Згадані книжки${n ? ` · ${n}` : ""}`, all("mentions"), row(ment.map(({ p, e }) => tile(rcover({ title: e.title, authors: [e.author || e.cat?.author || ""] }, e.cat?.cover || e.original?.cover || null), e.title, "", `data-dk-ment="${esc(p)}" data-dk-mid="${esc(e.id)}"`)))) : "";
      },
      notes() {
        const d = notesNew();
        if (!d && !notesFailed) return waitRow("Нотатки");
        if (!d?.n) return "";
        return sec(" hb-notes", `Нотатки · ${d.n}`, all("notes"), row(notesBooks(d).slice(0, 12).map(({ b, n }) => tile(rcover(b), b.title, notesN(n), `data-act="notes-book" data-p="${esc(b.path)}"`))));
      },
      comm() {
        const is = commHome();
        if (!comm) return waitRow("Спільнота");
        return is.length ? sec(" hb-comm", "Спільнота", all("comm"), `<div class="rv-list">${is.map((i) => commRow(i, "hb-comm")).join("")}</div>`) : "";
      },
      topics() {
        if (window.Scratch?.waiting?.("topics")) return waitRow("Книжкові теми");
        const topics = window.Scratch?.topicsBrief?.() || [];
        const rows = topics.slice(0, 3).map((x) => `<button type="button" class="r-scr-item" data-dk-topic="${esc(x.id)}"><span class="r-scr-x"><b>${esc(x.title)}</b>${x.sub ? `<span class="r-scr-m">${x.sub}</span>` : ""}</span>${x.fan || ""}</button>`).join("");
        return topics.length ? sec(" hb-topics", `Книжкові теми · ${topics.length}`, all("scratch"), rows) : "";
      },
      diary: () => window.Diary?.block() || (window.Diary?.waiting() ? waitRow("Щоденник") : ""),
      lib() {
        const bs = libBooks();
        return bs?.length ? sec("", `Домашня бібліотека · ${bs.length}`, all("lib"), row(bs.slice(0, 12).map((b, i) => tile(rcover({ title: b.t, authors: [b.a] }, b.c || null), b.t, "", `data-sh-lib="${i}" data-act="hb-lib"`)))) : "";
      },
      free() {
        const bs = freeNew();
        return bs.length ? sec("", `Вільна полиця · ${bs.length}`, freeAllBtn(), row(bs.slice(0, 12).map((b) => tile(rcover(b), b.title, author(b), `data-open="${esc(b.path)}" data-free-card data-act="hb-free"`)))) : "";
      },
    };
    return on.map((k) => blocks[k]()).join("");
  }
  // Crossing 760 px (a window made narrow) draws the other home.
  matchMedia("(max-width: 760px)").addEventListener("change", () => page === "home" && isOpen() && ((homeHtml = ""), renderHome()));
  $("#home-body").addEventListener("click", (e) => {
    const folded = e.target.closest(".r-exp:not(.open)"); // «Нотатки» → «Пояснення»: a tap anywhere on it unfolds it
    if (folded && !e.target.closest("button, a")) return window.ReadingTime?.count("act-exp-open"), expToggle(folded);
    const ct = e.target.closest("[data-comm-tab]");
    if (ct) return (commTab = ct.dataset.commTab), renderHome();
    const c = e.target.closest("[data-comm]");
    if (c) return commCard(Number(c.dataset.comm));
    const m = e.target.closest("[data-dk-ment]");
    if (m) return window.ReadingTime?.count(m.closest(".hb") ? "hb-ment" : "dk-ment"), window.Scratch?.openMention?.(m.dataset.dkMent, m.dataset.dkMid);
    const t = e.target.closest("[data-dk-topic]");
    if (t) return window.ReadingTime?.count(t.closest(".hb") ? "hb-topic" : "dk-topic"), setPage("scratch"), window.Scratch?.showTopic?.(t.dataset.dkTopic);
  });
  // «Домашня бібліотека» (Max 2026-11-30): one unnamed library a reader, no shelves, only the books added to it (a photo
  // of the shelves or a list), no statuses; it is not «Мої книжки» (a paper book one reads may be a library's or a
  // friend's) and taking a book out of it changes nothing there. Under the books (Max 2026-11-30): «+ Додати книжки»,
  // the link for friends with «Копіювати», and «Налаштування» (words for friends, who follows, a new link).
  // A page of the panel since 2026-12-02 (Max), every book on it, a search over them from 13.
  function libPageHtml() {
    return `<section class="r-libp"><h1 class="r-jh">Домашня бібліотека</h1>${libHtml(window.Shelves?.lib?.()) || `<p class="r-want-p"><span class="spinner"></span></p>`}</section>`;
  }
  function libHtml(shelf) {
    const ready = window.Shelves?.ready?.();
    const add = `<p class="sh-tools"><button type="button" class="r-pill-line sh-add" data-sh="more" data-act="shelf-more">+ Додати книжки</button></p>`;
    const lbooks = shelf?.books || [];
    const n = lbooks.length;
    if (!n) {
      if (!ready) return ""; // asked; drawn when it comes
      return `<section class="r-lib"><p class="r-want-p">Сфотографуйте полицю чи вставте список, і ваші паперові книжки будуть тут.</p>${add}</section>`;
    }
    const words = norm(libQ).split(" ").filter(Boolean);
    const out = (text) => (words.length && !words.every((w) => norm(text).includes(w)) ? " r-qout" : "");
    const cards = lbooks.map((b, i) => `<button type="button" class="r-card${out(`${b.t} ${b.a}`)}" data-sh-lib="${i}" data-act="shelf-book">${rcover({ title: b.t, authors: [b.a] }, b.c || null)}<span class="r-t">${esc(b.t)}</span><span class="r-a">${esc(b.a || "")}</span></button>`);
    const search = n > 12 ? `<label class="r-search sh-search">${LOUPE}<input class="r-lib-q" type="search" placeholder="Шукати в бібліотеці" autocomplete="off" enterkeyhint="search" value="${esc(libQ)}" /><button type="button" class="r-qx" aria-label="Стерти">×</button></label>` : "";
    const link = window.Shelves?.link?.() || "";
    const share = `<div class="sh-link"><input class="lb-q" readonly value="${esc(link)}" aria-label="Посилання на бібліотеку" /><button type="button" class="sh-copy" data-sh="copy" data-act="shelf-copy" title="Копіювати" aria-label="Копіювати"${link ? "" : " disabled"}>${window.Shelves?.COPY || ""}</button></div>
      <p class="r-want-p sh-who-p">Хто має посилання, бачить ваші паперові книжки й може стежити. <button type="button" class="r-link" data-sh="share" data-act="shelf-settings">Налаштування</button></p>`;
    return `<section class="r-lib"><p class="r-want-p sh-sub">${n} ${plural(n, "книжка", "книжки", "книжок")}</p>${search}
      <div class="r-grid">${cards.join("")}</div><div class="sh-foot">${add}${share}</div></section>`;
  }
  const LOUPE = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>`;
  $("#home-body").addEventListener("input", (e) => {
    if (!e.target.matches(".r-pgq-in")) return;
    if (!pageQ[page]) window.ReadingTime?.count(`pgq-${page}`); // once a search: the first letter
    pageQ[page] = e.target.value;
    if (!patchQ(pageHtml())) renderHome();
  });
  // The library's search: only the cards' visibility changes, the page's HTML is remembered as drawn (like a filter).
  $("#home-body").addEventListener("input", (e) => {
    if (!e.target.matches(".r-lib-q")) return;
    libQ = e.target.value;
    const words = norm(libQ).split(" ").filter(Boolean);
    for (const c of document.querySelectorAll("#home-body .r-lib .r-card")) {
      const text = norm(`${c.querySelector(".r-t")?.textContent || ""} ${c.querySelector(".r-a")?.textContent || ""}`);
      c.classList.toggle("r-qout", !!words.length && !words.every((w) => text.includes(w)));
    }
    homeHtml = pageHtml();
    drawn.html = homeHtml;
  });
  // «Домашня бібліотека» from elsewhere (one's own link, a review saved): its page.
  function showLib() {
    if (page !== "lib") setPage("lib");
    else renderHome();
  }

  // A sheet for a short list (#r-sheet): «Додати книжку», «Де шукати».
  function sheet(title, body) {
    $("#rs-title").textContent = title;
    $("#rs-body").innerHTML = body;
    if (!$("#r-sheet").open) $("#r-sheet").showModal();
  }
  // «Налаштувати пошук» (Max 2026-12-01, «як було на головній»): «Пошук»'s blocks in the reader's order, each with ≡ to
  // drag and a switch (a friend's library too); then the reader's shops and libraries (the picker they always
  // had); «Мої кабінети» (Kobo, Yakaboo: more catalogs to search) later. Settings `sources` {order, off}, the account's.
  const srcOff = () => settings.sources?.off || [];
  const srcOrder = () => settings.sources?.order || [];
  const GRIP = `<span class="hs-grip" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 8h14M5 12h14M5 16h14"/></svg></span>`;
  function sourcesHtml() {
    const W = window.Want;
    const all = W.blockList();
    const keys = all.map(([k]) => k);
    const order = [...srcOrder().filter((k) => keys.includes(k)), ...keys.filter((k) => !srcOrder().includes(k))];
    const isOff = (k) => srcOff().includes(k) || (k.startsWith("f:") && srcOff().includes("friends"));
    const rows = order.map((k) => all.find((x) => x[0] === k)).map(([k, t, sub]) => `<div class="hs-row" data-k="${esc(k)}">${GRIP}<b>${esc(t)}${sub ? `<small>${esc(sub)}</small>` : ""}</b>
      <button type="button" class="hs-sw" role="switch" aria-checked="${!isOff(k)}" aria-label="${esc(t)}" data-act="src-sw"><i></i></button></div>`).join("");
    const go = (act, t, sub) => `<button type="button" class="rs-row" data-act="${act}"><span><b>${t}</b><small>${esc(sub)}</small></span><i>›</i></button>`;
    return `<p class="r-want-p rs-hint">Потягніть за ≡, щоб змінити порядок.</p><div class="hs-list">${rows}</div>
      ${keys.some((k) => k.startsWith("f:")) ? "" : `<p class="r-want-p rs-hint">Друг надсилає посилання на свою бібліотеку. Відкрийте його, і вона буде тут.</p>`}
      <p class="rs-cap">Мої книгарні й бібліотеки</p>
      ${go("src-pick-shops", "Книгарні", W.shops().join(", ") || "Усі") + go("src-pick-libs", "Бібліотеки", W.libNames().join(", ") || "Не обрано")}
      <p class="rs-cap">Згодом</p><div class="rs-row rs-soon"><span><b>Мої кабінети</b><small>Kobo, Yakaboo, Amazon</small></span></div>`;
  }
  function srcSave() {
    const rows = [...document.querySelectorAll("#rs-body .hs-row")];
    settings.sources = { order: rows.map((r) => r.dataset.k), off: rows.filter((r) => r.querySelector(".hs-sw").getAttribute("aria-checked") === "false").map((r) => r.dataset.k) };
    window.reader.setSettings({ sources: settings.sources }).catch(() => {});
    renderHome();
  }
  $("#rs-body").addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    if (el.closest(".fd-sheet")) return window.Folders.sheetTap(el); // «Папки», «Нова папка», «Перенести в папку»
    if (el.closest(".dy-rec")) return; // «Записати читання»: diary.js
    if (el.dataset.act === "src-sw") {
      el.setAttribute("aria-checked", el.getAttribute("aria-checked") === "false");
      return srcSave();
    }
    if (el.dataset.act === "home-blk") {
      el.setAttribute("aria-checked", el.getAttribute("aria-checked") === "false");
      return homeSave();
    }
    // «Мої книжки»' sheet: a view closes it (Max 2026-12-07), a switch and the folders under them keep it open.
    if (el.dataset.act === "hv-view") return $("#r-sheet").close(), setLook(el.dataset.v);
    if (el.dataset.act === "hv-sw") return setSw(el);
    $("#r-sheet").close();
    if (el.dataset.act === "src-pick-shops") return window.Want.pickShops("shop");
    if (el.dataset.act === "src-pick-libs") return window.Want.pickLibs();
    tap(el);
  });
  // ≡ drags a row: it follows the finger, and the rows it passes make way.
  $("#rs-body").addEventListener("pointerdown", (e) => {
    const grip = e.target.closest(".hs-grip");
    if (!grip) return;
    e.preventDefault();
    const row = grip.closest(".hs-row"), list = row.parentNode;
    const start = [...list.children].indexOf(row);
    let y0 = e.clientY;
    row.classList.add("drag");
    grip.setPointerCapture(e.pointerId);
    const move = (ev) => {
      row.style.transform = `translateY(${ev.clientY - y0}px)`;
      const prev = row.previousElementSibling, next = row.nextElementSibling;
      const mid = (el) => ((r) => r.top + r.height / 2)(el.getBoundingClientRect());
      const top = row.getBoundingClientRect();
      // The neighbour moves, never the row: moving the row would drop the grip's pointer capture.
      if (prev && top.top < mid(prev)) (y0 -= prev.offsetHeight), list.insertBefore(prev, row.nextSibling);
      else if (next && top.bottom > mid(next)) (y0 += next.offsetHeight), list.insertBefore(next, row);
      else return;
      row.style.transform = `translateY(${ev.clientY - y0}px)`;
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      row.classList.remove("drag");
      row.style.transform = "";
      if ([...list.children].indexOf(row) === start) return;
      if (list.classList.contains("fd-list")) window.ReadingTime?.count("fd-move"), window.Folders.reorder();
      else if (list.classList.contains("hs-home")) window.ReadingTime?.count("home-move"), homeSave();
      else window.ReadingTime?.count("src-move"), srcSave();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  });
  // The book being read, on top of «Мої книжки».
  const DOTS = `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="4.5" cy="10" r="1.5"/><circle cx="10" cy="10" r="1.5"/><circle cx="15.5" cy="10" r="1.5"/></svg>`;
  // The block's «⋯» opens the book's menu, whose first row is «Прибрати з «Читаю зараз»».
  const nowMenu = (b) => (settings.guest ? "" : `<button type="button" class="r-look-btn r-now-more" data-menu="${esc(b.path)}" data-act="now-more" title="Ще" aria-label="Ще">${DOTS}</button>`);
  // «Сьогодні 42 стор. · ≈ 1 год 7 хв» under the place (Max 2026-12-12, variant В), once the day has pages.
  // One book of «Читаю зараз»: the cover, title and place, «Продовжити читання».
  function nowSlide(cur) {
    if (cur.paper) {
      const meta = [esc(author(cur)), cur.page ? `стор. ${cur.page}` : ""].filter(Boolean).join(" · ");
      return `<div class="r-now-row"><button class="r-now-cover" data-open="${esc(cur.path)}">${rcover(cur)}</button>
          <div class="r-now-text"><span class="pp-tag">Паперова</span><h3 class="r-now-t">${esc(cur.title)}</h3>
            <p class="r-now-meta">${meta}</p>
            <button class="r-pill r-wide" data-open="${esc(cur.path)}">Продовжити читання</button></div></div>
        <button class="r-pill r-narrow" data-open="${esc(cur.path)}">Продовжити читання</button>`;
    }
    const where = [cur.chapter || (cur.parts ? `розділ ${cur.part} з ${cur.parts}` : "")].filter(Boolean).map(esc).join("");
    return `<div class="r-now-row"><button class="r-now-cover" data-open="${esc(cur.path)}">${rcover(cur)}</button>
          <div class="r-now-text"><h3 class="r-now-t">${esc(cur.title)}</h3>${cur.authors?.length ? `
            <p class="r-now-a">${esc(author(cur))}</p>` : ""}
            <div class="r-progress"><span style="width:${cur.pct}%"></span></div>
            <p class="r-now-meta"><b>${cur.pct}%</b>${where ? ` · ${where}` : ""}</p>
            <button class="r-pill r-wide" data-open="${esc(cur.path)}">Продовжити читання</button></div></div>
        <button class="r-pill r-narrow" data-open="${esc(cur.path)}">Продовжити читання</button>`;
  }
  // The phone (Max 2026-12-08, variant Р2 of canvas EMY9vPRnQ1xgSKsB143XQU, «не показуємо край наступної книжки»): with
  // several books being read the block swipes sideways, one whole book at a time, dots under it; the head's «⋯» is the
  // book on screen's (`nowSync`). The page's html doesn't depend on which book shows, so a swipe redraws nothing.
  let nowAt = { path: null, i: 0 };
  function nowHtml(cur, list = cur ? [cur] : []) {
    if (!cur) return (nowPaths = new Set()), "";
    if (list.length < 2) return (nowPaths = new Set([cur.path])), `<section class="r-now">${head("Читаю зараз", nowMenu(cur), true)}${nowSlide(cur)}</section>`;
    nowPaths = new Set(list.map((b) => b.path));
    return `<section class="r-now r-now-swipe">${head("Читаю зараз", nowMenu(list[0]), true)}
      <div class="r-now-car">${list.map((b) => `<div class="r-now-slide" data-path="${esc(b.path)}">${nowSlide(b)}</div>`).join("")}</div>
      <div class="r-now-pips" aria-hidden="true">${list.map((_, i) => `<i${i ? "" : ` class="on"`}></i>`).join("")}</div></section>`;
  }
  // The book on screen: its dot, the head's «⋯»; `put` scrolls back to the one shown before a redraw.
  function nowSync(put) {
    const car = document.querySelector("#home-body .r-now-car");
    if (!car || !car.clientWidth) return;
    const slides = [...car.children];
    if (put) {
      let i = slides.findIndex((s) => s.dataset.path === nowAt.path);
      if (i < 0) i = Math.min(nowAt.i, slides.length - 1);
      if (Math.round(car.scrollLeft / slideStep(car)) !== i) car.scrollTo({ left: i * slideStep(car), behavior: "instant" });
    }
    const i = Math.max(0, Math.min(slides.length - 1, Math.round(car.scrollLeft / slideStep(car))));
    const path = slides[i]?.dataset.path;
    if (!put && path !== nowAt.path && nowAt.path) window.ReadingTime?.count("now-swipe");
    nowAt = { path, i };
    car.parentElement.querySelectorAll(".r-now-pips i").forEach((d, k) => d.classList.toggle("on", k === i));
    const dots = car.parentElement.querySelector(".r-now-more");
    if (dots && path) dots.dataset.menu = path;
  }
  const slideStep = (car) => car.children[1] ? car.children[1].offsetLeft - car.children[0].offsetLeft : car.clientWidth;
  let nowFrame = 0;
  document.addEventListener("scroll", (e) => {
    if (!e.target?.classList?.contains("r-now-car") || nowFrame) return;
    nowFrame = requestAnimationFrame(() => ((nowFrame = 0), nowSync(false)));
  }, true);
  const SLIDERS = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h9M15.5 6H17M3 14h3M9.5 14H17"/><circle cx="13.75" cy="6" r="1.75"/><circle cx="7.75" cy="14" r="1.75"/></svg>`;
  const lookBtn = `<button type="button" class="r-look-btn" data-act="mine-look" title="Мої книжки" aria-label="Як показувати мої книжки">${SLIDERS}</button>`;
  // The header's title, aside and which books show: shared with the folders' tiles (folders.js).
  // «Сховати прочитані» hides the books left as well (Max 2026-12-09: the switch keeps its short name).
  const keepBook = (b) => !(hideRead && (b.finished || b.abandoned)) && !(onlyHere && !onHere(b));
  function mineLook(books) {
    const n = books.filter(keepBook).length;
    // Its own page has «Мої книжки» in the header: the count only, grey (`.r-minep`).
    return { keep: keepBook, title: page === "mine" ? `${n} ${plural(n, "книжка", "книжки", "книжок")}` : `Мої книжки · ${n}`, aside: lookBtn };
  }
  const look = (books) => (homeView === "fold" && !(window.Folders?.can(books)) ? "grid" : homeView);
  // The sheet behind the one button: the three views, the two switches, and in «Папки» the folders (folders.js
  // `inline`: rows, «+ Нова папка», «Розкласти заново», «Скільки папок»). A view closes it, the rest keeps it open.
  function lookSheet() {
    const books = myBooks();
    const cur = look(books);
    const views = [["grid", "Обкладинки"], ["list", "Список"], ...(window.Folders?.can(books) ? [["fold", "Папки"]] : [])];
    const sw = (k, t, sub, on) => `<div class="hv-sw"><span><b>${t}</b>${sub ? `<small>${sub}</small>` : ""}</span><button type="button" class="hs-sw" role="switch" aria-checked="${on}" aria-label="${t}" data-act="hv-sw" data-k="${k}"><i></i></button></div>`;
    sheet("Мої книжки", `<div class="hv-sheet"><div class="hv-seg">${views.map(([v, t]) => `<button type="button" class="${v === cur ? "on" : ""}" data-act="hv-view" data-v="${v}">${viewIcon[v]}<span>${t}</span></button>`).join("")}</div>
      ${sw("read", "Сховати прочитані", "", hideRead)}${sw("here", "Лише завантажені", "Відкриються без інтернету", onlyHere)}${cur === "fold" ? window.Folders.inline() : ""}</div>`);
  }
  function setLook(v) {
    window.ReadingTime?.count(`look-home-${v}`);
    homeView = v;
    try { localStorage.setItem("chytai-home-view", v); } catch {}
    homeHtml = "";
    renderHome();
  }
  function setSw(el) {
    const k = el.dataset.k;
    const v = el.getAttribute("aria-checked") !== "true";
    el.setAttribute("aria-checked", v);
    window.ReadingTime?.count(`look-home-${k}-${v ? "on" : "off"}`);
    if (k === "read") hideRead = v;
    else onlyHere = v;
    try { localStorage.setItem(k === "read" ? "chytai-home-hide-read" : "chytai-home-only-here", v ? "1" : ""); } catch {}
    // Covers and list: only the cards' visibility and the title change, so the covers don't load again (flicker on a
    // slow connection, Max). The folders' tiles are drawn anew.
    const sec = document.querySelector("#home .r-mine:not(.fd-mine)");
    if (!sec || (page !== "home" && page !== "mine")) return (homeHtml = ""), renderHome();
    const books = myBooks();
    const f = sec.querySelector(".r-filtered");
    f.classList.toggle("hide-read", hideRead);
    f.classList.toggle("only-here", onlyHere);
    const h = sec.querySelector(".r-sec-head h2");
    if (h) h.textContent = mineLook(books).title;
    const none = sec.querySelector(".r-mine-none");
    if (none) none.style.display = books.some(keepBook) ? "none" : "";
    nowOutOfMine();
    homeHtml = pageHtml();
    drawn.html = homeHtml;
  }
  // A book «Читаю зараз» shows is not repeated in «Мої книжки» under it (Max 2026-12-10; from 2026-11-22 it was, while
  // its «⋯» was only there): its card gets `g-now` and hides, unless nothing else would show. Set after each draw and
  // when the computer's row fits fewer books (`fitNow`), so a book the row hides stays here. The header's count and
  // the folders are the whole library.
  function nowOutOfMine() {
    const f = document.querySelector("#home-body .r-mine:not(.fd-mine) .r-filtered");
    if (!f || page !== "home") return;
    f.querySelectorAll(".r-card[data-open]").forEach((c) => c.classList.toggle("g-now", nowPaths.has(c.dataset.open)));
    f.classList.toggle("no-now", myBooks().some((b) => keepBook(b) && !nowPaths.has(b.path)));
  }
  function mineHtml(books, cur, all = false) {
    // The cover on top only opens the book (no long press).
    // Every book is drawn once and the two switches only hide cards: drawing the grid anew on each switch reloaded
    // all the covers, which flickered on a slow connection (Max).
    // `all`: a search's books, every one shown (minePageHtml).
    const m = all ? { title: `${books.length} ${plural(books.length, "книжка", "книжки", "книжок")}`, aside: lookBtn } : mineLook(books);
    const lst = homeView === "list";
    const gcls = (b) => (b.finished ? " g-done" : b.abandoned ? " g-left" : "") + (onHere(b) ? "" : " g-away");
    return `<section class="r-mine">${head(m.title, books.length ? m.aside : "", !cur)}
      <div class="r-filtered${hideRead && !all ? " hide-read" : ""}${onlyHere && !all ? " only-here" : ""}"><div class="r-grid${lst ? " r-list" : ""}">${lst && books.length ? listHead() : ""}${(lst ? [...books].sort(sorters[homeSort] || sorters.opened) : books).map((b) => card(b, lst ? rowCols(b) + rowStatus(b) : mark(b), true, gcls(b))).join("")}</div></div>
      <p class="r-empty r-mine-none"${all || books.some(keepBook) ? ' style="display:none"' : ""}>Тут поки порожньо.</p></section>`;
  }

  // «Адмінка» (Max 2026-11-20): the owner's stats of the whole reader, drawn by admin-view.js from GET /api/admin.
  // Asked anew each time the page opens; app.chytai.org.ua/admin (and /?admin) opens it.
  let admin = null; // the last answer, or "…" while asked
  function loadAdmin() {
    if (admin === "…") return;
    const was = admin;
    admin = was || "…";
    window.reader.admin?.().then((s) => {
      admin = s || (was && was !== "…" ? was : null);
      if (page === "admin") (homeHtml = ""), renderHome();
    });
  }
  function adminHtml() {
    if (!admin || admin === "…") return `<section class="r-jour">${admin === "…" ? `<p class="r-empty"><span class="spinner"></span>Збираємо…</p>` : `<p class="r-empty">Читалка не віддала числа. Спробуйте ще раз.</p>`}</section>`;
    return window.AdminView.html(admin);
  }
  async function adminOff(el) {
    el.disabled = true;
    const r = await window.reader.adminOff?.(el.dataset.id, !!el.dataset.off);
    const u = r?.ok && admin?.users?.find((x) => x.id === el.dataset.id);
    if (u) u.off = r.off;
    homeHtml = "";
    renderHome();
  }
  const num = (n) => Number(n || 0).toLocaleString("uk-UA");
  // «Як це працює» (Max 2026-11-19, variant C of the canvas): paper books in the reader weren't obvious, so one screen
  // shows how: a page photographed and circled, the answer, and what else works. Opened from the empty shelf.
  function howHtml() {
    const row = (icon, b, rest) => `<li><span class="r-how-i"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></span><span><b>${b}</b> ${rest}</span></li>`;
    return `<section class="r-how">
      <h1 class="r-jh">Як це працює</h1>
      <h2 class="r-how-t">Читаєте на папері?</h2>
      <p class="r-start-p">Сфотографуйте сторінку й обведіть, що незрозуміло.</p>
      <img class="r-how-img" src="how-paper.jpg" width="780" height="258" alt="Фото сторінки, абзац обведено червоним" />
      <div class="r-how-ans"><span>Пояснення</span>Це повінь після підриву Каховської ГЕС у червні 2023-го. Рятувальники поїхали, коли вода спала, а місцеві ще тижнями розбирали завали.</div>
      <ul class="r-how-list">
        ${row('<path d="M6 3h9l4 4v14H6z"/><path d="M10 13h5M10 17h3"/>', "Сторінку", "бачимо з фото, тож без спойлерів.")}
        ${row('<path d="M7 7h4v4c0 3-2 5-4 6M15 7h4v4c0 3-2 5-4 6"/>', "Цитату", "з фото збережемо в нотатки.")}
        ${row('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6M12 17h.01"/>', "Питайте", "про книжку текстом чи голосом.")}
        ${row('<path d="M6 4h12v16l-6-4-6 4z"/>', "Усе лишається", "при книжці у вашому акаунті.")}
      </ul>
      <button class="r-pill r-how-add" data-act="cover-photo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>Додати паперову книжку</button>
    </section>`;
  }

  // «Що нового» (Max 2026-11-30, bot №102, variant В of canvas 3dt5ftpNE4BTG5pe5vWFPg): a page from the «Я» sheet with
  // the reader's lines of the site's «Що нового» (GET /api/news), and a card on top of «Мої книжки» when a line came
  // that this device hasn't seen, only its new parts (newsFresh): × , «Усе, що нового» or leaving the page puts it away
  // (localStorage chytai-news-seen = the newest line seen). A first visit only notes the newest line.
  let news = null; // { rows: [{ day, t }] } newest first, "…" while asked
  let newsCard = null; // the line the card shows
  let newsDrawn = false; // the card was on screen
  let newsAsked = false;
  const newsKey = (r) => `${r.day} ${r.t}`;
  function loadNews() {
    if (news === "…") return;
    const was = news;
    news = was || "…";
    window.reader.news?.().then((n) => {
      // The home already on screen isn't pushed down by a card: it comes the next time the home is opened.
      if (page === "home" && isOpen() && n?.rows && !newsCard) return void ((newsLate = n), (news = was === "…" ? null : was));
      newsTake(n?.rows ? n : was && was !== "…" ? was : null);
      if (page === "news" || (page === "home" && newsCard)) renderHome();
    });
  }
  let newsLate = null;
  const newsNow = () => newsLate && (newsTake(newsLate), (newsLate = null));
  function newsTake(n) {
    news = n;
    const top = news?.rows?.[0];
    let seen = null;
    try { seen = localStorage.getItem("chytai-news-seen"); } catch {}
    if (top && (!seen || page === "news")) newsDone(), (seen = newsKey(top));
    const t = top && seen !== newsKey(top) ? newsFresh(news.rows, seen) : "";
    if (top && seen !== newsKey(top) && !t) newsDone(), (seen = newsKey(top));
    newsCard = t ? { t } : null;
  }
  // Only what this device hasn't seen (Max 2026-12-03: the day's line grows by commas, so the card kept showing the
  // whole day after each deploy): the days after the one seen, and of that day's line the parts that weren't in it.
  // A part = text between «, » outside «…». Newest first, at most 4 parts; the page has the rest.
  const newsParts = (t) => {
    const out = [];
    let depth = 0, cur = "";
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c === "«") depth++;
      else if (c === "»") depth = Math.max(0, depth - 1);
      if (c === "," && !depth && t[i + 1] === " ") (out.push(cur.trim()), (cur = ""), i++);
      else cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  const partKey = (p) => p.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  function newsFresh(rows, seen) {
    const seenDay = seen?.slice(0, 10) || "";
    const old = new Set(newsParts(seen?.slice(11) || "").map(partKey));
    const fresh = [];
    for (const r of rows) {
      if (r.day < seenDay) break;
      newsParts(r.t).forEach((p, j) => {
        if (r.day > seenDay || !old.has(partKey(p))) fresh.push({ p, lead: !j });
      });
    }
    // Only a part that opens its day's line is written capitalised for that reason; put in the middle of the card
    // it goes small. Parts from the middle of a line keep the file's case: names (Підмогильний, Куліш) stay capital.
    const t = fresh.slice(0, 4).map(({ p, lead }, i) => (i && lead && /^\p{Lu}\p{Ll}/u.test(p) ? p[0].toLowerCase() + p.slice(1) : p)).join(", ");
    return t && t[0].toUpperCase() + t.slice(1);
  }
  function newsDone() {
    const top = news?.rows?.[0];
    if (top) try { localStorage.setItem("chytai-news-seen", newsKey(top)); } catch {}
    if (newsCard) (newsCard = null), (newsDrawn = false), (homeHtml = "");
  }
  // Leaving «Мої книжки» (another page, a book) after the card was seen.
  function newsLeft() {
    if (newsCard && newsDrawn) newsDone();
  }
  function newsCardHtml() {
    if (!newsCard) return "";
    if (!newsDrawn) (newsDrawn = true), window.ReadingTime?.count?.("news-card");
    return `<div class="r-news-card"><span class="r-news-k">Нове в Читалці</span><p>${esc(newsCard.t)}</p>
      <button type="button" class="r-news-all" data-page="news" id="news-all">Усе, що нового ›</button>
      <button type="button" class="r-news-x" data-act="news-x" aria-label="Сховати">×</button></div>`;
  }
  const NEWS_MONTHS = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
  function newsHtml() {
    if (!news || news === "…") return `<section class="r-news">${news === "…" ? `<p class="r-empty"><span class="spinner"></span>Збираємо…</p>` : `<p class="r-empty">Без мережі цього не показати.</p>`}</section>`;
    let html = `<section class="r-news"><h1 class="r-jh">Що нового</h1><p class="r-jsince">Найновіше зверху.</p>`;
    let month = "";
    for (const r of news.rows) {
      const [y, m, d] = r.day.split("-");
      if (`${y}-${m}` !== month) {
        html += `${month ? "</ul>" : ""}<div class="r-sec-head"><h2>${NEWS_MONTHS[+m - 1]} ${y}</h2></div><ul class="r-news-list">`;
        month = `${y}-${m}`;
      }
      html += `<li><span>${d}.${m}</span><span>${esc(r.t)}</span></li>`;
    }
    if (month) html += "</ul>";
    if (!news.rows.length) html += `<p class="r-empty">Поки нічого.</p>`;
    return html + `<p class="r-news-more"><a href="https://chytai.org.ua/updates" target="_blank" rel="noopener">Раніше — на chytai.org.ua ↗</a></p></section>`;
  }

  // «Додати книжку» (the right side on a phone, the «+»; Max 2026-12-02, back as it was before 2026-11-28): a file of
  // your own, a paper book, the stores and the free shelf. No search field since 2026-12-09: the catalog is in «Пошук».
  const addPageHtml = () => addStartHtml();
  // The empty shelf's two buttons (Max 2026-11-22, variant C of the canvas, bot idea №25): what the helper does in one
  // line, a file, a paper book and «Як це працює»; then the stores. A file dropped anywhere on the page is added.
  function addStartHtml() {
    const free = lib?.free || [];
    const freeRow = free.length ? `<button class="r-where-row" data-act="free-all" aria-expanded="${freeAll}"><span>Вільна полиця · ${free.length}</span><small>${freeAll ? "згорнути" : "читати безкоштовно"}</small></button>` : "";
    return `<div class="r-add-c">
      <section class="r-start r-add-two">
        <p class="r-start-p">Додайте книжку з файлу й читайте її тут.</p>
        <button class="r-pill r-start-add" data-act="add"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V5M7 10l5-5 5 5M5 20h14"/></svg>Вибрати файл</button>
        <p class="r-start-f">EPUB, PDF, MOBI<span class="r-dt"> · або перетягніть файл сюди</span></p>
        <button class="r-pill-line r-start-paper" data-act="cover-photo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>Додати паперову книжку</button>
        <button class="r-link r-start-how" data-page="how">Як це працює</button></section>
      <section class="r-where">${head("Де ще шукаємо", "", true)}
        ${shopRow("yakaboo", "Yakaboo", yakabooHtml)}
        ${shopRow("bookua", "Book.ua", bookuaHtml)}
        ${freeRow}</section>
      ${freeAll ? freeSection() : ""}
    </div>`;
  }
  // «Хочу прочитати» (a page of the panel again, Max 2026-12-02; no search on it): the books by place and the friends'
  // libraries (want.js `blocks`), «Налаштувати пошук» at the foot (which places, in what order; one's shops and libraries).
  function wantHtml() {
    // A grey line under the title, as «Домашня бібліотека» has (Max 2026-12-02: «84 книжки»).
    const n = window.Want?.count?.() || 0;
    const sub = n ? `<p class="r-want-p sh-sub">${n} ${plural(n, "книжка", "книжки", "книжок")}</p>` : "";
    // A search over them (Max 2026-12-14): the books with the words, the original's title too, in one grid.
    const body = qWords("want").length
      ? window.Want?.found?.((b) => qFits("want", [b.title, b.author, ...(b.other || []).flatMap((v) => [v.title, v.author])].join(" "))) || ""
      : `<div class="r-src">${window.Want?.blocks?.(srcOrder(), srcOff()) || ""}</div>
      <p class="r-src-set"><button type="button" class="r-link" data-act="src-set">Налаштування</button></p>`;
    return `<section class="r-want r-srch"><h1 class="r-jh">Хочу прочитати</h1>${sub}${qField("want", n, "Шукати в «Хочу прочитати»")}<div class="r-pgq-body">${body}</div></section>`;
  }

  // «Вільна полиця» is one row in «Де ще шукаємо»; it opens the whole shelf under the list (Max 2026-11-17:
  // the app is about one's own books, the cover strip took a screen).
  function freeSection() {
    const free = lib?.free || [];
    if (!free.length) return "";
    const newest = [...free].sort((x, y) => y.order - x.order);
    const fcls = (b) => (newest.indexOf(b) < 16 ? " g-new" : "") + (b.group === "Для дітей" ? " g-kids" : "") + (/класика/i.test(b.group) ? " g-classics" : "");
    return `<section class="r-free" id="r-free">${head(`Вільна полиця · ${free.length} <span class="r-sub">Можна читати безкоштовно</span>`, tabs([["new", "Нові"], ["kids", "Для дітей"], ["classics", "Класика"], ["all", "Усі"]], freeTab, "data-free-tab"))}
        <p class="r-sub-phone">Можна читати безкоштовно</p>
        <div class="r-filtered" data-show="${freeTab}"><div class="r-grid r-free-grid">${newest.map((b) => card(b, "", false, fcls(b), " data-free-card")).join("")}</div></div></section>`;
  }

  // A store's row in «Де ще шукаємо»: its name, and «як додати» opens the steps under it.
  function shopRow(key, name, steps) {
    const open = shopOpen === key;
    return `<button class="r-where-row r-yak-row" data-act="${key}" aria-expanded="${open}"><span>${name}</span><small>${open ? "згорнути" : "як додати"}</small></button>${open ? steps() : ""}`;
  }

  // Books bought on Yakaboo (Max 2026-11-08): no API, but «Мої книги» there gives each e-book as a file.
  // Books the publisher keeps to Yakaboo's own app have no buttons and can't be brought here.
  function yakabooHtml() {
    return `<ol class="r-yak">
      <li>Відкрийте <a href="https://www.yakaboo.ua/ua/my-account/library" target="_blank" rel="noopener">«Мої книги» на Yakaboo ↗</a></li>
      <li>Наведіть на книжку і натисніть <b>epub</b>.<span class="r-yak-card" aria-hidden="true"><span class="r-yak-t">Тигролови</span><span class="r-yak-a">Іван Багряний</span><span class="r-yak-f"><b>epub</b><i>fb2</i><i>mobi</i><i>pdf</i></span></span></li>
      <li><button class="r-link" data-act="add">Додайте файл сюди</button>. Можна кілька одразу.</li></ol>
      <p class="r-drop-note">Книжки «лише в застосунку Yakaboo» скачати не можна.</p>`;
  }

  // Books bought on Book.ua (Max 2026-11-16): «Моя електронна бібліотека» gives each one as a file without DRM
  // («Файл» → EPUB → «Завантажити»); a few illustrated ones are PDF only, the reader takes those too.
  function bookuaHtml() {
    return `<ol class="r-yak">
      <li>Відкрийте <a href="https://book.ua/cabinet/library" target="_blank" rel="noopener">«Моя електронна бібліотека» на Book.ua ↗</a></li>
      <li>Під книжкою натисніть <b>Файл</b>, виберіть <b>EPUB</b> і «Завантажити».<span class="r-yak-card" aria-hidden="true"><span class="r-yak-t">Тигролови</span><span class="r-yak-a">Іван Багряний</span><span class="r-yak-f"><b>Файл</b><i>Kindle</i></span></span></li>
      <li><button class="r-link" data-act="add">Додайте файл сюди</button>. Можна кілька одразу.</li></ol>`;
  }

  const freeOf = () => (lib?.free || []).concat((lib?.books || []).filter((b) => b.free));

  // «Хочу прочитати» on a catalog row (Max 2026-11-29: adding to the list is here now): the site's shelf, as in
  // «Хочу прочитати»'s own search; a book read or being read keeps its status and the row says which.
  const wantSaid = new Map(); // book page -> what the row says now
  const WANT_WAS = { read: "Уже прочитано", reading: "Читаєте", abandoned: "Кинули читати" };
  const wantLabel = (href) => wantSaid.get(href) || ((window.Want?.books?.() || []).some((w) => w.href === href) ? "✓ У вашому «Хочу прочитати»" : "");
  // A catalog book's card (Max 2026-12-01): «Хочу прочитати» (or where it is on one's shelf), «Читати» for a book one
  // has (want.js `where`, from the same /api/mentions/card answer), «Читаю паперову» as text under it,
  // the book's page. The buttons are the other cards' own: mentions.js takes `data-mn-want`, paper.js `data-pf-add`.
  // A catalog book's card: a row of the panel's search, or a book given (`given`, «Спільнота», with the review tapped on top).
  function catalogCard(i, given = null, review = null, why = "") {
    const b = given || found.get(norm($("#r-pq").value))?.books?.[i];
    if (!b) return;
    const book = { title: b.title, author: b.author, cover: b.cover || "", href: b.href, year: b.year || null, pages: b.pages || null };
    const act = given ? "comm" : "search";
    // Another reader's book («Спільнота») goes into a topic, as a mentioned book does, not onto one's paper shelf
    // (Max 2026-12-14, bot №4: «до чого тут читаю паперову»); the panel search's card keeps «Читаю паперову».
    const comm = !!given && !settings.guest && !!window.Mentions?.topicsFor;
    // «Додати в тему» on the search's card too (Max 2026-12-20: one card everywhere, docs/reader-design.md «Картка книжки»).
    const topics = !settings.guest && !!window.Mentions?.topicsFor;
    const paperRow = settings.guest || comm ? "" : `<p class="mn-dropp"><button type="button" class="r-link" data-pf-add data-act="${act}-paper">Читаю паперову</button></p>`;
    const d = $("#paper-found");
    // The text rows first, the main button under them (Max 2026-12-20: «кнопка, якщо вона є головна, то вона десь внизу
    // панелі, а не посередині»), as on a mentioned book's card.
    const draw = (acts, where = "", wb = null) => window.Paper.card(book, { top: (window.Mentions?.reviewsHtml?.(wb, review) || "") + where, site: b.href, noAdd: true, foot: (topics ? window.Mentions.topicsHtml() : "") + acts });
    const first = () => {
      if (topics) window.Mentions.topicsFor(book, why);
      draw(settings.guest ? "" : `<p class="pf-wait"><span class="spinner"></span></p>${paperRow}`);
    };
    const full = (data) => {
      const st = data?.book?.status || "";
      const wb = data?.book ? { ...data.book, href: b.href, title: b.title, author: b.author } : null;
      const main = (wb && window.Want?.where?.(wb)) || "";
      // One filled button a card (docs/reader-design.md §3; Max 2027-01-01, two of them stuck together): beside «Читати» /
      // «Додати в мої книжки», «Хочу прочитати» is text.
      const wantBtn = (cls) => `<button type="button" class="${cls}" data-mn-want="${esc(b.href)}" data-act="${act}-want">Хочу прочитати</button>`;
      const want = st === "want" ? `<p class="mn-on">✓ У вашому «Хочу прочитати»</p>` : st ? `<p class="mn-on">✓ На вашій полиці</p>` : main ? `<div class="mn-dropp">${wantBtn("r-link")}</div>` : wantBtn("r-pill pf-add");
      // The second action under the main one is text (docs/reader-design.md §3). No «Де взяти» (Max 2026-12-07): the book's
      // page on the site has it; `Want.where` gives only «Читати» for a book one has.
      // «Де взяти» folded under the lead line (Max 2026-12-20, bot №21; the search's card too, «щоб однаково»); not for a
      // book one has. «Читати» for a book one has is the main button, so it goes first.
      draw(main + want + paperRow, wb && !wb.mine && window.Want?.buyFold ? window.Want.buyFold(wb) : "", wb);
      window.Mentions?.rated?.(wb);
    };
    window.Paper.whole(window.Mentions?.answer({ title: b.title, author: b.author, href: b.href }), first, full, b.cover);
  }
  // A book of «Вільна полиця» (the home's block, the shelf, the panel's search) opens its card, not its text (Max
  // 2027-01-01): «Додати в мої книжки», and once it is there the same button is «Читати».
  function freeCard(path) {
    const mine = () => lib?.books.some((x) => x.path === path && !x.aside);
    const b = lib?.free?.find((x) => x.path === path) || lib?.books.find((x) => x.path === path);
    if (!b) return;
    const d = $("#paper-found");
    const book = { title: b.title, author: author(b), cover: window.reader.coverUrl?.(b) || "", path };
    const M = window.Mentions;
    const draw = () => window.Paper.card(book, {
      site: `https://chytai.org.ua/free-book/${encodeURIComponent(path)}`, noAdd: true,
      foot: `${M?.topicsFor ? M.topicsHtml() : ""}<button type="button" class="r-pill pf-go" ${mine() ? `data-want-open="${esc(path)}" data-act="free-read">Читати` : `data-free-take="${esc(path)}" data-act="free-take">Додати в мої книжки`}</button>`,
    });
    const first = () => {
      M?.topicsFor?.(book);
      draw();
    };
    const full = (data) => {
      if (!data?.book) return;
      if (d.mentionCat == null && d.mention) d.mentionCat = { title: b.title, author: author(b), href: data.cat.href, cover: data.cat.cover || "", year: null };
      const html = M?.reviewsHtml?.({ ...data.book, href: data.cat.href });
      if (html) d.querySelector(".pf-card").insertAdjacentHTML("afterend", html);
      M?.rated?.(data.book);
    };
    window.Paper.whole(M?.answer({ title: b.title, author: author(b), free: path }), first, full, book.cover);
  }
  // A book of the card's «Читають разом» opens its own card in the same sheet.
  $("#paper-found").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-near]");
    const b = btn && window.Mentions?.nearBook?.(Number(btn.dataset.near));
    if (b) catalogCard(null, b);
  });
  $("#paper-found").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-free-take]");
    if (!btn) return;
    const path = btn.dataset.freeTake;
    btn.disabled = true;
    $("#paper-found .mn-err")?.remove();
    try {
      await window.reader.libraryTake(path);
    } catch (err) {
      btn.disabled = false;
      return btn.insertAdjacentHTML("beforebegin", `<p class="r-want-none mn-err">${esc(err instanceof TypeError ? "Немає з'єднання." : err.message || "Не вийшло.")}</p>`);
    }
    delete btn.dataset.freeTake;
    Object.assign(btn.dataset, { wantOpen: path, act: "free-read" });
    btn.textContent = "Читати";
    btn.disabled = false;
    const own = lib.books.find((x) => x.path === path);
    const b = lib.free?.find((x) => x.path === path);
    if (own) Object.assign(own, { aside: false, addedAt: Date.now() });
    else if (b) lib.books.push({ ...b, addedAt: Date.now(), aside: false });
    render();
    window.Library.data(true).then((x) => ((lib = x), render())).catch(() => {});
  });
  // «Хочу прочитати» pressed on a card (mentions.js): the catalog row and «Хочу прочитати»'s blocks follow.
  document.addEventListener("want-added", (e) => {
    wantSaid.set(e.detail, "✓ У вашому «Хочу прочитати»");
    window.Want?.refresh();
    if (page === "want") renderHome();
    panelHtml = "";
    renderPanel();
  });

  // A search field's × (Max 2026-11-29: every search field has one): empties it as typing would, focus stays.
  document.addEventListener("click", (e) => {
    const x = e.target.closest(".r-qx");
    if (!x) return;
    e.preventDefault();
    const input = x.parentElement.querySelector("input");
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    (document.getElementById(input.id) || input).focus();
  });
  $("#r-pq").addEventListener("input", () => (foundShow(true), renderPanel(), askDeep(), askCat()));
  $("#r-pq").addEventListener("focus", () => ((pqCounted = false), foundShow(true)));
  $("#r-pq").addEventListener("click", () => foundShow(true)); // still focused after a pick with the keyboard
  $("#r-pq-clear").onclick = () => (($("#r-pq").value = ""), renderPanel(), askDeep(), askCat(), $("#r-pq").focus());
  $("#r-pq").addEventListener("keydown", (e) => {
    if (e.key === "Escape") e.preventDefault(), ($("#r-pq").value = ""), renderPanel(), $("#r-pq").blur(), panel(false);
    if (e.key === "Enter") $("#r-pfound [data-open], #r-pfound [data-hit], #r-pfound [data-cat-card]")?.click();
  });
  $("#home").addEventListener("click", (e) => {
    const so = e.target.closest("[data-sort]");
    if (so && so.closest(".r-fold")) {
      foldSort = foldSort === so.dataset.sort ? "" : so.dataset.sort;
      return renderHome();
    }
    if (so) {
      homeSort = so.dataset.sort;
      try { localStorage.setItem("chytai-home-sort", homeSort); } catch {}
      return renderHome();
    }
    const v = e.target.closest("[data-fview]");
    if (v) {
      fdView = v.dataset.fview;
      try { localStorage.setItem("chytai-folder-view", fdView); } catch {}
      return renderHome();
    }
    const t = e.target.closest("[data-free-tab]");
    if (!t) return;
    freeTab = t.dataset.freeTab;
    // Only the cards' visibility changes; the page's HTML is remembered as if drawn anew, so the next
    // render with the same books leaves the covers alone.
    for (const b of t.parentElement.children) b.classList.toggle("on", b === t);
    t.closest("section").querySelector(".r-filtered").dataset.show = freeTab;
    homeHtml = pageHtml();
    drawn.html = homeHtml;
  });

  // The phone's panel: a tap on the page beside it closes it; in the app a swipe from the left edge opens it
  // and one to the left closes it.
  $("#shell-main").addEventListener("click", (e) => {
    if (!$("#shell").classList.contains("panel-open")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    panel(false);
  }, true);
  // The page follows the finger (Max 2026-11-02: a swipe only bounced the page down and then the panel jumped
  // open): a sideways drag moves it, and on release it settles open or closed.
  // 318 px, narrower on a narrow screen (Android's bigger system font zooms the page, bug №24): a strip of the page stays.
  const panelW = () => Math.min(318, innerWidth - 56);
  let drag = null;
  // Going between «Мої книжки» and «Додати книжку» on a phone (Max 2026-11-05: the page jerked): the other page
  // is laid beside this one and both move together, under the finger or on a tap of «+» / «‹», so the new page
  // is already there when the old one leaves. It is the page as it was left (kept), or drawn fresh the first time.
  function underPage(target) {
    const k = kept.get(target);
    const html = k?.html || (target === "add" ? addPageHtml() : homePageHtml());
    const under = document.createElement("div");
    under.id = "shell-under";
    under.dataset.page = target;
    under.setAttribute("aria-hidden", "true");
    under.inert = true;
    // Only «Мої книжки» / «Додати книжку» is copied, not every other view with its pictures (memory on iPhone).
    const views = $("#shell-views").cloneNode(false);
    views.append($("#home").cloneNode(true));
    const body = views.querySelector("#home-body");
    body.textContent = "";
    for (const el of views.querySelectorAll("[id]")) if (el !== body && el.id !== "home") el.removeAttribute("id");
    if (k?.html === html) body.append(k.f);
    else body.innerHTML = html;
    kept.delete(target);
    under.append(views);
    $("#shell-main").after(under);
    $("#shell").classList.add("page-drag");
    return { under, body, html, target };
  }
  function movePages(pos, kind) {
    const w = innerWidth;
    $("#shell-main").style.transform = pos ? `translateX(${pos}px)` : "";
    $("#shell-under").style.transform = `translateX(${kind === "add" ? w + pos : pos - w}px)`;
  }
  function settlePages(kind, pos, go, u) {
    const main = $("#shell-main");
    const under = u.under;
    const w = innerWidth;
    const end = go ? (kind === "add" ? -w : w) : 0;
    const left = Math.abs(end - pos) / w;
    const ms = Math.round(140 + 160 * left);
    for (const el of [main, under]) el.style.transition = `transform ${ms}ms cubic-bezier(.2, .8, .2, 1)`;
    void main.offsetWidth;
    movePages(end, kind);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      // The page beside goes back to being kept; on «go» it is put in place at once, the same nodes.
      const f = document.createDocumentFragment();
      f.append(...u.body.childNodes);
      kept.set(u.target, { html: u.html, f });
      if (go) {
        const back = u.target === "home" && history.state?.rp === page;
        setPage(u.target, { push: u.target !== "home" });
        if (back) history.back();
      }
      for (const el of [main, under]) el.style.transition = "";
      main.style.transform = "";
      under.remove();
      // The page takes its place now, while page-drag still holds the transition off: else the style flush that comes
      // with the class's removal animates it from beside the screen back in (Max 2026-11-18, Android: «стрибає»).
      void main.offsetWidth;
      requestAnimationFrame(() => $("#shell").classList.remove("page-drag"));
    };
    main.addEventListener("transitionend", (e) => e.target === main && finish(), { once: false });
    setTimeout(finish, ms + 80);
  }
  function slidePage(target) {
    if (!phone() || matchMedia("(prefers-reduced-motion: reduce)").matches || $("#shell").classList.contains("panel-open")) return false;
    const u = underPage(target);
    const kind = target === "add" ? "add" : "back";
    movePages(0, kind);
    settlePages(kind, 0, true, u);
    return true;
  }

  // In the app a swipe from the right edge opens «Додати книжку», and on it one from the left edge comes back
  // (Max 2026-11-03).
  const EDGE = 24;
  $("#shell").addEventListener("touchstart", (e) => {
    if (!e.touches?.[0]) return (drag = null);
    const x = e.touches[0].clientX;
    const open = $("#shell").classList.contains("panel-open");
    const app = document.documentElement.classList.contains("in-app");
    const ok = phone() && isOpen() && !document.querySelector("dialog[open]") && !solo();
    const kind = !ok ? null
      : open ? "panel"
      : app && page === "add" && x < EDGE ? "back"
      : app && x < EDGE ? "panel"
      : app && page === "home" && !settings.guest && x > innerWidth - EDGE ? "add"
      : null;
    drag = kind ? { kind, x, y: e.touches[0].clientY, open, dir: null, pos: open ? panelW() : 0, t: Date.now() } : null;
  }, { passive: true });
  $("#shell").addEventListener("touchmove", (e) => {
    if (!drag) return;
    const dx = e.touches[0].clientX - drag.x;
    const dy = e.touches[0].clientY - drag.y;
    if (!drag.dir) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      drag.dir = Math.abs(dx) > Math.abs(dy) ? "h" : "v";
      if (drag.dir === "v") return (drag = null);
      $("#shell").classList.add(drag.kind === "panel" ? "panel-drag" : "page-drag");
    }
    e.preventDefault();
    if (drag.kind !== "panel") {
      drag.pos = drag.kind === "add" ? Math.min(0, dx) : Math.max(0, dx);
      if (!drag.under) drag.under = underPage(drag.kind === "add" ? "add" : "home");
      movePages(drag.pos, drag.kind);
      return;
    }
    drag.pos = Math.max(0, Math.min(panelW(), (drag.open ? panelW() : 0) + dx));
    $("#shell-main").style.transform = `translateX(${drag.pos}px)`;
  }, { passive: false });
  // A cancelled touch goes back to where it was: on Android the system's back gesture from either edge starts as our
  // swipe and is then taken away (touchcancel), and going on with it opened «Додати книжку» before back closed it
  // again (bug report №25, 2026-11-21).
  const endDrag = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.dir !== "h") return;
    const cancel = e?.type === "touchcancel";
    const fast = Date.now() - d.t < 250;
    if (d.kind !== "panel") {
      const go = !cancel && Math.abs(d.pos) > (fast ? 30 : innerWidth / 3);
      if (d.under) settlePages(d.kind, d.pos, go, d.under);
      else $("#shell").classList.remove("page-drag"), ($("#shell-main").style.transform = "");
      return;
    }
    const open = cancel ? d.open : fast ? (d.open ? d.pos > panelW() - 40 : d.pos > 40) : d.pos > panelW() / 2;
    $("#shell").classList.remove("panel-drag");
    $("#shell-main").style.transform = "";
    panel(open);
  };
  $("#shell").addEventListener("touchend", endDrag, { passive: true });
  $("#shell").addEventListener("touchcancel", endDrag, { passive: true });

  // A file dropped anywhere on the page is added to your books; while one is dragged over, the page says so.
  let dragDepth = 0;
  const dragging = (e) => !settings.guest && e.dataTransfer?.types?.includes("Files");
  $("#shell").addEventListener("dragenter", (e) => dragging(e) && (dragDepth++, $("#shell").classList.add("r-drag")));
  $("#shell").addEventListener("dragleave", (e) => dragging(e) && --dragDepth <= 0 && ((dragDepth = 0), $("#shell").classList.remove("r-drag")));
  $("#shell").addEventListener("dragover", (e) => dragging(e) && e.preventDefault());
  $("#shell").addEventListener("drop", async (e) => {
    dragDepth = 0;
    $("#shell").classList.remove("r-drag");
    if (settings.guest || !e.dataTransfer?.files?.length) return;
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    // One book or a batch, it stays here, with its progress in the notice and «Відкрити» (Max 2026-11-10; one book
    // too since 2026-12-17).
    if (await window.reader.uploadFiles?.(files)) (homeHtml = ""), window.Library.data(true).then((d) => ((lib = d), render()));
  });

  // ---------- Clicks ----------

  // Back from a book is your books, not «Додати книжку» it was added on (Max 2026-12-08: a book added there opens at
  // once, by «Відкрити» in the notice or a file shared to the app, past openBook; back from it came to «Додати книжку»).
  function leaveAdd() {
    if (page !== "add" && page !== "how") return;
    page = "home";
    $("#shell").dataset.page = page;
    homeHtml = "";
    if (history.state?.rp === "add" || history.state?.rp === "how") history.replaceState(null, "");
    setTimeout(renderHome, 400);
  }

  function openBook(path, { at = false } = {}) {
    if (page === "home") newsLeft();
    const b = lib?.books.find((x) => x.path === path) || lib?.free?.find((x) => x.path === path);
    if (b) b.seen = true;
    leaveAdd();
    if (b?.paper) return openPaper(path, at);
    // The book already on screen just comes back; any other one opens.
    if (current?.path === path) return hide();
    if (b?.unavailable) return window.ReadingTime?.offlineOpen("missing"), showNotice("Немає з'єднання, а ця книжка ще не збережена на пристрої.", false);
    window.reader.openPath(path);
  }

  $("#shell").addEventListener("click", (e) => {
    const el = e.target.closest("[data-menu], [data-hit], [data-open], [data-cat-card], [data-act], [data-page]");
    // #shell itself carries data-page (the page shown): a tap on anything else, the search field in the phone's
    // panel too, came here as «Мої книжки» and closed the panel, so search did nothing on a phone (Max, 2026-11-03).
    if (!el || el.id === "shell") return;
    tap(el);
  });
  function tap(el) {
    if (el.dataset.menu) return bookMenu(el.dataset.menu, el);
    if (el.dataset.catCard != null) return catalogCard(Number(el.dataset.catCard));
    if (el.dataset.act === "pcat-all") return (catAll = norm($("#r-pq").value)), (panelHtml = ""), renderPanel();
    if (el.dataset.act === "pcat-open") return (catOn = true), askCat(true), renderPanel();
    if (el.dataset.act === "mean-go") return askMeaning(), renderPanel();
    if (el.dataset.act === "wall-book") return (notesBook = el.dataset.p === notesBook ? "" : el.dataset.p), (notesLimit = 60), (expN = EXP_STEP), renderPanel(), page === "notes" && renderHome(), $("#r-pfound").scrollTo?.(0, 0);
    if (el.dataset.act === "notes-book") return (pageQ.notes = ""), (notesTab = "notes"), setPage("notes"), (notesBook = el.dataset.p), renderHome();
    if (el.dataset.act === "notes-tab") return (notesTab = el.dataset.k), (pageQ.notes = ""), (notesBook = ""), (notesLimit = 60), (expN = EXP_STEP), renderHome();
    if (el.dataset.act === "exp-more") return (expN += EXP_STEP * 2), renderHome();
    if (el.dataset.act === "exp-open") return expToggle(el.closest("[data-exp]"));
    if (el.dataset.act === "exp-go" || el.dataset.act === "exp-copy") return expTap(el);
    if (el.dataset.act === "wall-more") return (notesLimit += 120), renderPanel(), page === "notes" && renderHome();
    if (el.dataset.act === "wall-note") return go(notesAll?.[Number(el.dataset.i)]);
    if (el.dataset.act === "wall-copy") return copyWallNote(el);
    if (el.dataset.act === "mean-hit") return go(meant.get(norm($("#r-pq").value))?.hits?.[Number(el.dataset.i)]);
    if (el.dataset.page) {
      const to = el.dataset.page;
      // «+» and «‹» between «Мої книжки» and «Додати книжку» slide the other page in from its side (phone).
      if (el.closest(".r-head") && to !== page && (to === "add" || (to === "home" && page === "add")) && !(to === "add" && settings.guest) && slidePage(to)) return;
      if (to === "home" && page === "how" && el.closest(".r-pnav")) return setPage("home"); // the panel's «Мої книжки» = one's books
      return to === "home" && page !== "home" ? backHome() : setPage(to);
    }
    if (el.dataset.hit != null) return openHit(Number(el.dataset.hit));
    if (el.dataset.freeCard != null) return freeCard(el.dataset.open);
    if (el.dataset.open != null) {
      if (el.dataset.act === "welcome-open") {
        try {
          if (localStorage.getItem("chytai:welcome-hint") !== "shown") localStorage.setItem("chytai:welcome-hint", el.dataset.open); // renderer.js welcomeCheck
        } catch {}
      }
      return panel(false), openBook(el.dataset.open);
    }
    if (el.dataset.act === "my-shelf") return menu(false), panel(false);
    if (el.dataset.act === "add") return window.Library.add();
    if (el.dataset.act === "fd-open") return window.Folders.open(el.dataset.fd);
    if (el.dataset.act === "mine-look") return window.Folders?.fresh(), lookSheet();
    if (el.dataset.act === "trash") return panel(false), openTrash();
    if (el.dataset.act === "panel") return panel();
    if (el.dataset.act === "me") return meSheet();
    if (el.dataset.act === "news-x") return newsDone(), renderHome();
    if (el.dataset.act === "src-set") return sheet("Налаштування", sourcesHtml());
    if (el.dataset.act === "home-set") return homeSheet();
    // A computer: the avatar in the bar opens the menu of the other pages (Max 2026-12-07, variant Б).
    if (el.dataset.act === "settings" && el.classList.contains("r-pme") && !phone()) return menu();
    if (el.dataset.act === "settings") return menu(false), panel(false), openSettings();
    if (el.dataset.act === "admin-off") return adminOff(el);
    if (el.dataset.act === "cover-photo") return window.Paper.coverPhoto();
    if (el.dataset.act === "free-all") return (freeAll = !freeAll), renderHome();
    // «Уся вільна полиця →» (the start screen, «Хочу прочитати»): «Додати книжку» with the shelf open.
    if (el.dataset.act === "free-shelf") {
      freeAll = true;
      if (page !== "add") setPage("add");
      else renderHome();
      return setTimeout(() => $("#r-free")?.scrollIntoView({ block: "start" }), 50);
    }
    if (el.dataset.act === "yakaboo" || el.dataset.act === "bookua") return (shopOpen = shopOpen === el.dataset.act ? null : el.dataset.act), renderHome();
  }

  // A paper book opens as a page of Мої книжки (paper.js).
  // `at`: opened at a note or a question (go), so the question field must not take the focus and scroll back up.
  function openPaper(path, at = false) {
    const b = lib?.books.find((x) => x.path === path);
    if (!b) return;
    if (b.aside) Object.assign(b, { aside: false });
    b.openedAt = Date.now();
    paperPath = path;
    window.reader.paperUpdate(path, {}).catch(() => {});
    if (page === "paper") page = "home"; // another paper book: draw anew
    setPage("paper");
    // Straight to the question on a computer; a phone's keyboard would cover the page at once.
    if (!at && !matchMedia("(pointer: coarse)").matches) setTimeout(() => $("#pp-q")?.focus(), 50);
  }
  // «Читаю паперову» on a catalog book.

  // The book stops counting as one you read (for you only; notes and the place in it stay) until you open it again.
  async function setAside(path) {
    try {
      await window.reader.librarySetAside(path);
    } catch (err) {
      return showNotice(err instanceof TypeError ? "Немає з'єднання: прибрати з читання можна лише онлайн." : err.message, false);
    }
    const b = lib?.books.find((x) => x.path === path);
    if (b) Object.assign(b, { aside: true, started: false, pct: null, chapter: "", openedAt: 0 });
    if (lib?.lastBook === path) lib.lastBook = null;
    if (page === "paper" && paperPath === path) backHome();
    render();
  }

  // ---------- A book's menu: lend it, fix its title, put it away, delete it ----------

  let menuBook = null;
  // On a phone a sheet from the bottom; with a mouse a small menu by the ⋯ or where the right click was.
  // A phone (or a tablet) or a computer, for «на телефоні» under the book's title in its menu.
  const deviceWord = () => (matchMedia("(pointer: coarse)").matches ? "на телефоні" : "на комп'ютері");
  // In a book (its «⋯» at the top: a paper book's page, an e-book's bar; Max 2026-12-02) the menu also has «Пошук у
  // книжці» (an e-book on a phone) and the marks: «Позначити прочитаною» / «Оцінити» and «Позначити покинутою» /
  // «Повернути в «Читаю»». The home screen's menu has neither (Max 2026-12-02).
  let menuIn = null; // {} while the menu is a book's own
  function bookMenu(path, at = null, opts = null) {
    const b = lib?.books.find((x) => x.path === path);
    if (!b || settings.guest) return;
    menuBook = b;
    menuIn = opts?.inBook || (page === "paper" && at instanceof Element && !!at.closest(".pp")) ? opts || {} : null;
    for (const x of document.querySelectorAll("#book-menu .bm-list button")) x.hidden = false;
    const own = !b.free && !b.protected && !b.paper;
    const d = $("#book-menu");
    $("#bm-title").textContent = b.title;
    // «На телефоні»: the book opens without a network. A tap on the cover opens it and keeps it here (web-bridge.js
    // openServerBook, keepOnDevice); «Зберегти на телефон» went from this menu (Max 2026-12-02).
    const kept = b.onDevice && !b.paper && !b.protected && /^(epub|pdf)$/.test(b.ext || "");
    $("#bm-author").textContent = [author(b), statusText(b), kept ? deviceWord() : ""].filter(Boolean).join(" · ");
    $("#bm-cover").innerHTML = rcover(b);
    const pop = !!at && matchMedia("(min-width: 761px)").matches;
    d.classList.toggle("pop", pop);
    if (pop) {
      const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, right: at.x, bottom: at.y, top: at.y };
      d.style.left = `${Math.max(12, Math.min(innerWidth - 232, r.left))}px`;
      d.style.top = `${Math.min(innerHeight - 240, r.bottom + 6)}px`;
    } else d.style.left = d.style.top = "";
    // A paper book's name, author and cover can be put right too (bot №23, 2026-12-25).
    const fixable = own || (b.paper && !!window.reader.paperUpdate);
    $("#bm-edit").hidden = !(fixable && window.reader.libraryUpdateBook);
    // «Знайти обкладинку» only for a book without one (Max 2026-11-22, bug report №30): shown once its picture fails.
    const findOk = fixable && !!window.reader.coverPick;
    const img = $("#bm-cover img");
    const findRow = () => ($("#bm-cover-find").hidden = !findOk || !!(img?.isConnected && img.naturalWidth));
    $("#bm-cover-find").hidden = !findOk || !!img;
    if (img && findOk && !menuIn) img.complete ? findRow() : (img.addEventListener("load", findRow), img.addEventListener("error", findRow));
    // A PDF added before uploads became EPUB (2026-11-01): it opens slowly, so it can become one now.
    $("#bm-epub").hidden = !(own && /\.pdf$/i.test(b.path) && window.reader.libraryPdfToEpub);
    // Your own file is deleted; a book from the free shelf or a publisher just leaves the home screen.
    $("#bm-folder").hidden = !window.Folders?.on();
    $("#bm-aside").hidden = own;
    $("#bm-delete").hidden = !(own && window.reader.libraryDeleteBook);
    // Inside a book the menu is for reading only (Max 2026-12-02, variant В of canvas XEz5admGp3bUz4uCj473qf): the
    // book's name, cover, folder and «Видалити» stay in «Мої книжки»'s menu.
    if (menuIn) for (const id of ["bm-edit", "bm-cover-find", "bm-epub", "bm-folder", "bm-aside", "bm-delete"]) $("#" + id).hidden = true;
    const marks = !!menuIn && !!window.reader.libraryFinished;
    $("#bm-finished").hidden = !marks;
    // One row for both marks (Max 2026-12-03, bot №20: nine in ten want stars, one in ten to leave the book): «Оцінити
    // книжку» opens the end-of-book screen, and «Позначити покинутою» is a small link on it. «Повернути в «Читаю»»
    // stays a row for a book left already.
    $("#bm-finished").textContent = "Оцінити книжку";
    // «Мої книжки»'s menu (and a folder's) marks a book left too (Max 2026-12-09); the home page's and the
    // book's own «⋯» keep only the way back (Max 2026-12-23, bot №10).
    const leave = !menuIn && !b.finished && !b.abandoned;
    $("#bm-abandon").hidden = !window.reader.libraryAbandoned || (menuIn ? !marks || !b.abandoned : b.finished || (page === "home" && !b.abandoned));
    $("#bm-abandon").textContent = leave ? "Позначити покинутою" : "Повернути в «Читаю»";
    // «Зробити непрочитаною» (Max 2026-12-06): a read book, in the book's «⋯» and in «Мої книжки» and a folder's menu.
    $("#bm-unread").hidden = !b.finished || !window.reader.libraryFinished;
    $("#bm-nowoff").hidden = !!menuIn || page !== "home" || !nowPaths.has(b.path);
    // «Імена й поняття» (readers.js), only in the book's own menu and only when the book has it (Max 2026-12-02: in
    // «⋯», not in «Про книжку»). «Ще почитати» was a row here until Max took it out (2026-12-15: «давай викинемо»).
    const parts = () => {
      // An e-book's «Імена й поняття» is a tab of its «Зміст» (Max 2026-12-05, «Поруч зі змістом»); a paper book's is
      // here.
      const k = (menuIn && window.Readers?.kinds(b)) || {};
      $("#bm-index").hidden = !k.index || !b.paper;
      // A paper book's «Підготувати» (Max 2026-12-04, variant В), as «Словничок · Підготувати».
      $("#bm-index").classList.toggle("bm-go", !!(k.prep || k.building));
      $("#bm-index").innerHTML = k.prep ? "Імена й поняття<small>Підготувати</small>" : k.building ? "Імена й поняття<small>готуємо…</small>" : "Імена й поняття";
    };
    parts();
    if (menuIn && window.Readers) window.Readers.loadAbout(b, () => menuBook === b && d.open && parts());
    d.returnValue = "";
    d.showModal();
  }
  // «Знайти обкладинку» (Max 2026-11-22, variant A of the canvas): covers for the book's title and author from our
  // catalog, book.ua, Open Library and Google Books (server /api/cover/find); a tap keeps one at once, «Свій файл або
  // фото» takes a picture, «Як у файлі» goes back to the file's own. The field searches other words.
  let coverBook = null;
  let coverList = [];
  let coverPicked = -1;
  function coverGrid(b) {
    const tiles = coverList.map((c, i) => `<button type="button" class="cf-tile${i === coverPicked ? " on" : ""}" data-cf="${i}"><img src="${esc(c.thumb)}" alt="" loading="lazy" onerror="this.closest('.cf-tile').remove()"><small>${i === coverPicked ? "✓ Поставлено" : esc(c.from)}</small></button>`);
    tiles.push(`<button type="button" class="cf-tile" data-cf="file"><span class="cf-box">Свій файл або фото</span><small>&nbsp;</small></button>`);
    if (b.coverAt && (!b.paper || b.coverSrc)) tiles.push(`<button type="button" class="cf-tile" data-cf="reset"><span class="cf-box">${b.paper ? "Як на Chytai" : "Як у файлі книжки"}</span><small>&nbsp;</small></button>`);
    $("#cf-grid").innerHTML = `${coverList.length ? "" : `<p class="cf-note">Обкладинок не знайшли. Спробуйте інші слова або візьміть свій файл.</p>`}<div class="cf-tiles">${tiles.join("")}</div>`;
  }
  async function showCovers(b, q = "") {
    coverBook = b;
    coverPicked = -1;
    const d = $("#cover-dialog");
    $("#cf-sub").textContent = [b.title, author(b)].filter(Boolean).join(" · ");
    if (!q) $("#cf-q").value = "";
    $("#cf-grid").innerHTML = `<p class="cf-note"><span class="spinner"></span>Шукаю обкладинки…</p>`;
    if (!d.open) d.showModal();
    let list = [];
    try {
      list = (await window.reader.coverFind(q || b.title, q ? "" : author(b))).covers || [];
    } catch (err) {
      if (coverBook !== b) return;
      $("#cf-grid").innerHTML = `<p class="cf-note">${err instanceof TypeError ? "Немає з'єднання." : "Не вдалося пошукати."} Можна взяти свій файл.</p>`;
    }
    if (coverBook !== b) return;
    coverList = list;
    coverGrid(b);
  }
  // The covers on the home screen and the reader's own copies of the list take the new one.
  const coverSet = (b, at) => {
    b.coverAt = at;
    homeHtml = "";
    render();
  };
  $("#cf-grid").addEventListener("click", async (e) => {
    const t = e.target.closest("[data-cf]");
    const b = coverBook;
    if (!t || !b || t.classList.contains("busy")) return;
    const what = t.dataset.cf;
    if (what === "file") return $("#cf-file").click();
    t.classList.add("busy");
    window.ReadingTime?.count?.(what === "reset" ? "cover-reset" : "cover-pick");
    try {
      if (what === "reset") coverSet(b, (await window.reader.librarySetCover(b.path, null)).coverAt);
      else {
        coverSet(b, (await window.reader.coverPick(b.path, coverList[+what].full)).coverAt);
        coverPicked = +what;
      }
      if (coverBook === b) coverGrid(b);
    } catch (err) {
      t.classList.remove("busy");
      showNotice(err instanceof TypeError ? "Немає з'єднання: обкладинку можна змінити лише онлайн." : err.message || "Не вдалося поставити обкладинку.", false);
    }
  });
  $("#cf-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    const b = coverBook;
    e.target.value = "";
    if (!file || !b) return;
    try {
      const blob = await window.Library.smallCover(file);
      coverSet(b, (await window.reader.librarySetCover(b.path, blob)).coverAt);
      window.ReadingTime?.count?.("cover-file");
      $("#cover-dialog").close();
    } catch (err) {
      showNotice(err instanceof TypeError ? "Немає з'єднання: обкладинку можна змінити лише онлайн." : "Цей файл не схожий на зображення.", false);
    }
  });
  $("#cf-q").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const q = $("#cf-q").value.trim();
    if (coverBook && q.length >= 2) showCovers(coverBook, q);
  });
  $("#cover-dialog").addEventListener("close", () => {
    coverBook = null;
    coverList = [];
  });

  // «Про книжку»: for an EPUB the guide (below) in place of the site's description (Max 2026-11-20: no site text, no
  // link to the site); the description shows only for a book with no guide (a PDF) or when the guide can't be made.
  let aboutPath = "";
  let aboutTopics = null;
  async function showAbout(b) {
    const d = $("#about-dialog");
    $("#ab-cover").innerHTML = rcover(b);
    $("#ab-title").textContent = b.title;
    $("#ab-author").textContent = author(b);
    const body = $("#ab-body");
    body.hidden = guided(b);
    const link = $("#ab-link");
    const fill = (a) => {
      if (!a) {
        body.innerHTML = `<p class="muted">${navigator.onLine ? "Завантажую…" : "Немає з'єднання, а опис цієї книжки ще не збережено."}</p>`;
        link.hidden = true;
        return;
      }
      // The book's page on the site (back by Max's wish, 2026-11-22), under the guide too.
      link.hidden = false;
      link.href = a.found ? a.href : a.add;
      link.textContent = siteLinkText(a);
      $("#ab-author").textContent = [author(b), a.year].filter(Boolean).join(" · ");
      body.innerHTML = a.found
        ? a.blurb ? a.blurb.split(/\n\n+/).map((p) => `<p>${esc(p)}</p>`).join("") : `<p class="muted">Опису поки немає.</p>`
        : `<p class="muted">Цієї книжки ще немає в каталозі Chytai.</p>`;
    };
    $("#ab-before").innerHTML = guided(b) ? abSec("Про книжку", abWait(navigator.onLine ? "Завантажую…" : "Немає з'єднання.")) : "";
    // «Додати в тему» as on a mentioned book's card (Max 2026-12-05): one's own book into a «Нотатки» topic.
    aboutPath = b.path;
    aboutTopics ||= window.Mentions?.ownTopics($("#about-dialog"), () => aboutPath);
    $("#ab-topic").innerHTML = aboutTopics ? aboutTopics.html() : "";
    aboutTopics?.load(b.path);
    const opened = (aboutSeq = (aboutSeq || 0) + 1);
    fill(await window.reader.bookAbout?.(b, true));
    if (!d.open) d.showModal();
    d.scrollTop = 0;
    showGuide(b, d, opened);
    const fresh = await window.reader.bookAbout?.(b);
    if (opened !== aboutSeq) return;
    if (fresh && d.open) fill(fresh);
    else if (!fresh && d.open && body.textContent === "Завантажую…") body.innerHTML = `<p class="muted">Не вдалося завантажити опис.</p>`;
  }
  // «Оцінити книжку» opens the screen of the book's end (stars, a few words, «Опублікувати», renderer.js showDone) when
  // the site's catalog has it. Opening it marks nothing (Max 2026-12-05: «Тільки коли заповнюєш форму»): «Опублікувати»
  // marks the book read here and on the site (/library/review, then `bookFinished`). A book the catalog lacks has no
  // form, so the row marks it read at once.
  async function markRead(b) {
    b = lib.books.find((x) => x.path === b.path) || b;
    $("#notice").classList.add("hidden");
    let r = null;
    try {
      r = await window.reader.librarySite(b.path);
    } catch {
      return showNotice("Немає з'єднання.", false);
    }
    if (r?.site) return window.showDone?.(b.path, r.site, { left: !b.finished && !!window.reader.libraryAbandoned, unread: !b.finished });
    if (b.finished) return showNotice("Цієї книжки ще немає в каталозі Chytai.", false);
    const redraw = () => ((homeHtml = ""), render());
    b.finished = true;
    b.abandoned = false;
    redraw();
    try {
      await window.reader.libraryFinished(b.path, true);
    } catch {
      b.finished = false;
      redraw();
      return showNotice("Немає з'єднання: позначити книжку можна лише онлайн.", false);
    }
    // A stray tap goes back (bot №22, 2026-12-25), as after the other marks.
    showNotice("Позначено прочитаною", false);
    const undo = document.createElement("button");
    undo.className = "link notice-link";
    undo.textContent = "Повернути";
    undo.dataset.act = "read-undo";
    undo.onclick = async () => {
      $("#notice").classList.add("hidden");
      b.finished = false;
      redraw();
      try {
        await window.reader.libraryFinished(b.path, false);
      } catch {
        b.finished = true;
        redraw();
        showNotice("Немає з'єднання: позначити книжку можна лише онлайн.", false);
      }
    };
    $("#notice").append(undo);
  }
  // «Опублікувати» on the end-of-book screen marked the book read on the server (/library/review): the shelf follows.
  window.bookFinished = (path) => {
    const b = lib?.books.find((x) => x.path === path);
    if (!b || b.finished) return;
    b.finished = true;
    b.abandoned = false;
    homeHtml = "";
    render();
  };
  // «Зробити непрочитаною» (Max 2026-12-06): the reader's mark only, the place is kept and the book is «Читаю» again; the
  // site's shelf stays as it is (it changes only by «Опублікувати»). The notice gives a way back.
  // «Прибрати з «Читаю зараз»»: kept in the account (settings `nowOff`, both devices), «Повернути» in the notice.
  function nowOff(b, on) {
    const off = { ...(settings.nowOff || {}) };
    if (on) off[b.path] = Math.max(Date.now(), b.openedAt || 0);
    else delete off[b.path];
    settings.nowOff = off;
    homeHtml = "";
    render();
    window.reader.setSettings({ nowOff: off }).catch(() => {});
    if (!on) return;
    showNotice("Прибрано з «Читаю зараз»", false);
    const undo = document.createElement("button");
    undo.className = "link notice-link";
    undo.textContent = "Повернути";
    undo.dataset.act = "nowoff-undo";
    undo.onclick = () => {
      $("#notice").classList.add("hidden");
      nowOff(b, false);
    };
    $("#notice").append(undo);
  }
  async function unread(b, on) {
    b = lib.books.find((x) => x.path === b.path) || b;
    const redraw = () => ((homeHtml = ""), render());
    b.finished = !on;
    if (on) b.again = true;
    redraw();
    try {
      await window.reader.libraryFinished(b.path, !on);
    } catch {
      b.finished = on;
      redraw();
      return showNotice("Немає з'єднання: позначити книжку можна лише онлайн.", false);
    }
    if (!on) return;
    showNotice("Знято «Прочитано»", false);
    const undo = document.createElement("button");
    undo.className = "link notice-link";
    undo.textContent = "Повернути";
    undo.dataset.act = "unread-undo";
    undo.onclick = () => {
      $("#notice").classList.add("hidden");
      unread(b, false);
    };
    $("#notice").append(undo);
  }
  // «Позначити покинутою» under the stars (bot №20): a book marked read before goes back to unread first.
  window.abandonBook = async (path) => {
    const b = lib?.books.find((x) => x.path === path);
    if (!b) return;
    if (b.finished) {
      try {
        await window.reader.libraryFinished(b.path, false);
      } catch {
        return showNotice("Немає з'єднання: позначити книжку можна лише онлайн.", false);
      }
      b.finished = false;
    }
    abandon(b, true);
  };
  // «Позначити покинутою» (Max 2026-11-30, variant A; in the book's own «⋯» since 2026-12-02): one tap; the notice gives a way back.
  // The site's shelf follows (server /api/library/abandoned).
  async function abandon(b, on) {
    b = lib.books.find((x) => x.path === b.path) || b;
    const redraw = () => ((homeHtml = ""), render());
    b.abandoned = on;
    redraw();
    try {
      await window.reader.libraryAbandoned(b.path, on);
    } catch {
      b.abandoned = !on;
      redraw();
      return showNotice("Немає з'єднання: позначити книжку можна лише онлайн.", false);
    }
    if (!on) return;
    showNotice("Книжку покинуто", false);
    const undo = document.createElement("button");
    undo.className = "link notice-link";
    undo.textContent = "Повернути";
    undo.dataset.act = "abandon-undo";
    undo.onclick = () => {
      $("#notice").classList.add("hidden");
      abandon(b, false);
    };
    $("#notice").append(undo);
  }
  // EPUBs from their text, paper books from their title and author (Max 2026-11-20).
  const guided = (b) => !!window.reader.bookGuide && (b.paper || /\.epub$/i.test(b.path || ""));
  // The guide (Max 2026-11-18, server/bookguide.js): what the book is and why it is worth reading, in place of the
  // site's description. Made the first time someone asks (a few seconds), then kept for every reader
  // of the same file. The recap of a started book («де ви зупинилися, що було досі, хто тут хто») went on 2026-11-19 (Max: it only
  // retold what he read the day before).
  let aboutSeq = 0;
  async function showGuide(b, d, opened) {
    if (!guided(b)) return;
    const draw = (g) => {
      if (opened !== aboutSeq || !d.open || !g) return;
      const html = beforeHtml(g);
      // Nothing to show (no text, over the day's cap, a failed call): the site's description after all.
      $("#ab-body").hidden = !!g.before?.about || !!g.before?.why || !!g.building;
      $("#ab-before").innerHTML = html;
    };
    draw((await window.reader.bookGuide(b, true)) || { building: { what: "before" } });
    for (let i = 0; i < 60; i++) {
      const g = await window.reader.bookGuide(b);
      draw(g || { none: true });
      if (!g?.building || opened !== aboutSeq || !d.open) return;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  const siteLinkText = (a) => (a.found ? "Сторінка книжки на Chytai ↗" : "Додати на Chytai ↗");
  const siteLink = (a) => (a && !a.failed && (a.href || a.add) ? `<a class="ab-site" href="${esc(a.found ? a.href : a.add)}" target="_blank" rel="noopener">${siteLinkText(a)}</a>` : "");
  const abSec = (title, body) => `<section class="ab-sec"><h3>${title}</h3>${body}</section>`;
  const abWait = (text) => `<p class="ab-wait">${text}</p>`;
  // Max 2026-11-20: «Про книжку» and «Чому варто читати»; no «Як читати» (condescending), no level or pages. A guide made before
  // (`why`, `how`) shows its `why` until the new one comes.
  // `inline`: under the panel's own «Про книжку» row, so the first part goes without its heading.
  function beforeHtml(g, inline = false) {
    const f = g.before;
    let html = "";
    const about = f?.about || f?.why;
    if (about) {
      html += inline ? `<p>${esc(about)}</p>` : abSec("Про книжку", `<p>${esc(about)}</p>`);
      if (f.worth) html += abSec("Чому варто читати", `<p>${esc(f.worth)}</p>`);
    } else if (g.building?.what === "before") html += inline ? abWait("Готуємо кілька слів про книжку…") : abSec("Про книжку", abWait("Готуємо кілька слів про книжку…"));
    return html;
  }
  // «Про книжку» as a block at the end of a book's panel that unfolds in place, like the questions and
  // notes above it (Max 2026-11-05: no separate dialog). Same block for paper and e-books.
  const aboutKept = new Map(); // path → the summary, once loaded
  const guideKept = new Map(); // path → the guide (paper books), once loaded
  function aboutBlock(b, open) {
    const a = b && aboutKept.get(b.path);
    const g = b && guideKept.get(b.path);
    let body = "";
    if (open) {
      // The book's guide, as in the dialog (Max 2026-11-20); the site's description when there is none.
      if (g?.before?.about || g?.before?.why || g?.building) body = beforeHtml(g, true);
      else if (a?.failed) body = `<p class="muted">Не вдалося завантажити опис.</p>`;
      else if (!a) body = `<p class="muted">${navigator.onLine ? "Завантажую…" : "Немає з'єднання, а опис цієї книжки ще не збережено."}</p>`;
      else body = (([author(b), a.year].filter(Boolean).join(" · ")) ? `<p class="ab-meta">${esc([author(b), a.year].filter(Boolean).join(" · "))}</p>` : "") + (a.found
        ? a.blurb ? a.blurb.split(/\n\n+/).map((p) => `<p>${esc(p)}</p>`).join("") : `<p class="muted">Опису поки немає.</p>`
        : `<p class="muted">Цієї книжки ще немає в каталозі Chytai.</p>`);
      body += siteLink(a);
    }
    return `<section class="ab-block${open ? " open" : ""}"><button type="button" class="pp-row" data-about-toggle><span>Про книжку</span><span class="ab-chev">›</span></button>${open ? `<div class="ab-inline">${body}</div>` : ""}</section>`;
  }
  // Loads the summary (the kept copy first, then a fresh one) and calls done after each that arrives; a paper book's
  // guide too, asked again while it is being made.
  async function loadAbout(b, done) {
    if (!b || !window.reader.bookAbout) return;
    if (guided(b)) loadGuide(b, done);
    const kept = aboutKept.get(b.path) || (await window.reader.bookAbout(b, true));
    if (kept) aboutKept.set(b.path, kept), done();
    const fresh = await window.reader.bookAbout(b);
    if (fresh) aboutKept.set(b.path, fresh);
    else if (!kept) aboutKept.set(b.path, { found: false, failed: true });
    done();
  }
  async function loadGuide(b, done) {
    const kept = guideKept.get(b.path) || (await window.reader.bookGuide(b, true));
    if (kept) guideKept.set(b.path, kept), done();
    for (let i = 0; i < 60; i++) {
      const g = await window.reader.bookGuide(b);
      if (g) guideKept.set(b.path, g.before || g.building ? g : kept || g), done();
      if (!g?.building) return;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  // The books being read get their summaries ahead, so «Про книжку» works offline for them.
  let aboutAhead = false;
  function fetchAboutAhead(books) {
    if (aboutAhead || !window.reader.bookAbout || !navigator.onLine) return;
    aboutAhead = true;
    const list = books.filter((b) => b.pct > 0 && !b.finished).slice(0, 12);
    (async () => {
      for (const b of list) if (!(await window.reader.bookAbout(b, true))) await window.reader.bookAbout(b);
    })();
  }
  $("#book-menu").addEventListener("close", async () => {
    const b = menuBook;
    menuBook = null;
    const act = $("#book-menu").returnValue;
    if (!b) return;
    menuIn = null;
    if (act === "about") return showAbout(b);
    if (act === "index") return window.Readers?.part(b, "index");
    if (act === "abandon") return abandon(b, !b.abandoned);
    if (act === "finished") return markRead(b);
    if (act === "unread") return unread(b, true);
    if (act === "nowoff") return nowOff(b, true);
    if (act === "edit") return window.Library.editBook(b.path);
    if (act === "cover") return showCovers(b);
    if (act === "aside") return setAside(b.path);
    if (act === "epub") return pdfToEpub(b);
    if (act === "folder") return window.Folders.move(b);
    if (act !== "delete") return;
    try {
      await window.reader.libraryDeleteBook(b.path);
    } catch (err) {
      return showNotice(err instanceof TypeError ? "Немає з'єднання: видалити книжку можна лише онлайн." : `Не вдалося видалити: ${err.message}`, false);
    }
    if (current?.path === b.path) closeBook?.();
    lib.books = lib.books.filter((x) => x.path !== b.path);
    if (lib.lastBook === b.path) lib.lastBook = null;
    trashCount++;
    homeHtml = "";
    render();
    // No question before deleting (Max, 2026-11-01); the notice gives a way back instead.
    showNotice(`«${b.title}» видалено`, false);
    const undo = document.createElement("button");
    undo.className = "link notice-link";
    undo.textContent = "Скасувати";
    undo.onclick = () => restoreBook(b.path).then(() => $("#notice").classList.add("hidden"));
    $("#notice").append(undo);
  });

  async function pdfToEpub(b) {
    showNotice(`Перетворюю «${b.title}» на EPUB…`, true);
    try {
      if (current?.path === b.path) closeBook?.();
      await window.reader.libraryPdfToEpub(b.path, (n, total) => showNotice(`Перетворюю «${b.title}» на EPUB… ${n} / ${total}`, true));
    } catch (err) {
      const text = err.message === "NO_TEXT" ? "Це скан без тексту, тож він лишається PDF." : err instanceof TypeError ? "Немає з'єднання: перетворити книжку можна лише онлайн." : `Не вдалося перетворити: ${err.message}`;
      return showNotice(text, false);
    }
    showNotice(`«${b.title}» тепер EPUB. PDF у «Видалених книжках».`, false);
    trashCount++;
    homeHtml = "";
    refresh();
  }

  // ---------- Нещодавно видалені ----------

  let trashCount = 0;
  async function loadTrashCount() {
    if (!window.reader.libraryTrash || settings.guest) return;
    try {
      const n = (await window.reader.libraryTrash()).books.length;
      if (n !== trashCount) (trashCount = n), (homeHtml = ""), render();
    } catch {
      /* offline: the link waits */
    }
  }
  async function restoreBook(path) {
    try {
      await window.reader.libraryRestoreBook(path);
    } catch (err) {
      return showNotice(err instanceof TypeError ? "Немає з'єднання: повернути книжку можна лише онлайн." : `Не вдалося повернути: ${err.message}`, false);
    }
    trashCount = Math.max(0, trashCount - 1);
    lib = await window.Library.data(true);
    homeHtml = "";
    render();
    toast("Книжку повернуто");
  }
  async function openTrash() {
    const box = $("#trash-list");
    box.innerHTML = `<li class="m">Завантажую…</li>`;
    $("#trash-dialog").showModal();
    let books = [];
    try {
      books = (await window.reader.libraryTrash()).books;
    } catch (err) {
      box.innerHTML = `<li class="m">${esc(err.message)}</li>`;
      return;
    }
    trashCount = books.length;
    const left = (until) => Math.max(1, Math.ceil((until - Date.now()) / DAY));
    box.innerHTML = books.length
      ? books.map((b) => `<li>${rcover(b)}<span class="row-text"><span class="t">${esc(b.title)}</span><span class="m">${esc(b.authors[0] || "")}${b.authors[0] ? " · " : ""}ще ${left(b.until)} ${plural(left(b.until), "день", "дні", "днів")}</span>
          <span class="tr-acts"><button type="button" class="tr-restore" data-restore="${esc(b.path)}">Відновити</button><button type="button" class="r-forget" data-forget="${esc(b.path)}">Видалити назавжди</button></span></span></li>`).join("")
      : `<li class="m">Порожньо.</li>`;
  }
  $("#trash-list").addEventListener("click", async (e) => {
    const el = e.target.closest("[data-restore], [data-forget]");
    if (!el) return;
    el.disabled = true;
    try {
      if (el.dataset.restore) await restoreBook(el.dataset.restore);
      else await window.reader.libraryForgetBook(el.dataset.forget);
    } catch (err) {
      el.disabled = false;
      return showNotice(err.message, false);
    }
    el.closest("li").remove();
    trashCount = [...$("#trash-list").children].filter((li) => !li.classList.contains("m")).length;
    homeHtml = "";
    render();
    if (!$("#trash-list li")) $("#trash-list").innerHTML = `<li class="m">Порожньо.</li>`;
  });

  // A long press on a cover opens its menu; with a mouse, a right click does.
  let tilePress = null;
  let tilePressed = false;
  $("#shell").addEventListener("touchstart", (e) => {
    const t = e.target.closest(".tile, .home-hero, .r-card[data-open], .r-row, .hb-mine .hb-b[data-open]");
    if (!t || settings.guest) return;
    tilePressed = false;
    tilePress = setTimeout(() => {
      tilePressed = true;
      navigator.vibrate?.(10);
      bookMenu(t.dataset.open);
    }, 500);
  }, { passive: true });
  for (const type of ["touchend", "touchmove", "touchcancel"]) $("#shell").addEventListener(type, () => clearTimeout(tilePress), { passive: true });
  $("#shell").addEventListener("click", (e) => {
    if (!tilePressed || !e.target.closest(".tile, .home-hero, .r-card[data-open], .r-row, .hb-mine .hb-b[data-open]")) return;
    tilePressed = false;
    e.stopImmediatePropagation();
  }, true);
  $("#shell").addEventListener("contextmenu", (e) => {
    const t = e.target.closest(".tile, .home-hero, .r-card[data-open], .r-row, .hb-mine .hb-b[data-open]");
    if (!t || settings.guest || !lib?.books.some((b) => b.path === t.dataset.open)) return;
    e.preventDefault();
    bookMenu(t.dataset.open, { x: e.clientX, y: e.clientY });
  });

  $("#btn-library").onclick = () => (isOpen() && current ? hide() : show("home"));

  // Single keys on a keyboard: Esc back to the book, / to search, T for the contents, − + for the
  // font, ? for the list. Never while typing or with a dialog open; guests have no home screen.
  // Matched by the physical key, so they work the same with the Ukrainian layout on.
  function key(e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return; // desk-read.js took it
    if (e.target?.closest?.("input, textarea, select, [contenteditable]")) return;
    if (document.querySelector("dialog[open]")) return;
    const reading = !isOpen() && current;
    let act = null;
    const code = e.code;
    if (e.key === "Escape" && isOpen() && $("#shell").classList.contains("panel-open")) act = () => panel(false);
    else if (e.key === "Escape" && isOpen() && page === "shelves" && window.Shelves.back()) act = () => {};
    else if (e.key === "Escape" && isOpen() && page !== "home") act = backHome;
    else if (e.key === "Escape" && current && isOpen()) act = hide;
    else if (code === "Slash" && !e.shiftKey) {
      act = reading
        ? () => window.BookSearch?.open()
        : find;
    } else if (code === "Slash" && e.shiftKey) act = () => $("#keys").showModal();
    else if (reading && code === "KeyT" && !$("#btn-toc").disabled) act = () => $("#btn-toc").click();
    else if (reading && (code === "Minus" || code === "NumpadSubtract")) act = () => $("#btn-font-down").click();
    else if (reading && (code === "Equal" || code === "NumpadAdd")) act = () => $("#btn-font-up").click();
    if (!act) return;
    e.preventDefault();
    act();
  }
  document.addEventListener("keydown", key);
  $("#btn-keys").onclick = () => {
    $("#settings").close();
    $("#keys").showModal();
  };
  window.reader.onShowLibrary(() => $("#btn-library").click()); // ⌘L: Мої книжки, as «←» in the book
  window.reader.onBookOpen(() => (leaveAdd(), hide()));
  // A note saved or removed in the book shows up here next time.
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && isOpen() && load());
  // The server answered late, after the home screen was drawn from the device's copy (web-bridge.js inTime).
  window.addEventListener("chytai:fresh", () => isOpen() && load());

  // The library list changed (a rescan, an edit, a deletion): draw again from it.
  async function refresh() {
    if (!isOpen()) return;
    lib = await window.Library.data(false);
    render();
  }

  // Android's back (the app, app/App.js), which a swipe from the screen's edge also is (bug report №20, 2026-11-20:
  // the swipe that opens the panel left the app): close what is open, and from a book do what that swipe does here.
  // false = nothing to close, the app goes to the background.
  // On Android a swipe from either edge is the system's back (bug report №20): on «Мої книжки», where back had nothing
  // to close and the app went to the background, it does what that swipe does in the app (Max 2026-12-02): from the
  // left edge the panel opens, from the right «Додати книжку». The page still sees the touch start before the system
  // takes it (№25), so the side is the one touched just before; Android's gesture strip is wider than our own EDGE.
  let edgeTouch = null;
  document.addEventListener("touchstart", (e) => {
    const x = e.touches?.[0]?.clientX ?? -1; // epub.js passes on touch events from a book's frame that have no `touches`
    edgeTouch = x >= 0 && x < 48 ? { side: "left", t: Date.now() } : x > innerWidth - 48 ? { side: "right", t: Date.now() } : null;
  }, { capture: true, passive: true });
  window.__chytaiBack = () => {
    const swiped = edgeTouch && Date.now() - edgeTouch.t < 2000 ? edgeTouch.side : null;
    edgeTouch = null;
    if (window.Tour?.open()) return window.Tour.close(), true;
    if (window.Pics?.isOpen()) return window.Pics.close(), true;
    const dlg = document.querySelector("dialog[open]");
    if (dlg) return dlg.close(), true;
    if (!$("#done").classList.contains("hidden")) return $("#done").classList.add("hidden"), true;
    if (window.PhoneRead?.sheetOpen()) return window.PhoneRead.closeSheet(), true;
    if (isOpen() && $("#shell").classList.contains("panel-open")) return panel(false), true;
    if (isOpen() && (page === "scratch" || page === "mentions") && window.Scratch.back()) return true;
    if (isOpen() && page === "shelves" && window.Shelves.back()) return true;
    if (isOpen() && page !== "home") return backHome(), true;
    if (!isOpen() && current && !settings.guest) return panelFromBook(), true;
    if (isOpen() && page === "home" && solo()) return false;
    if (isOpen() && page === "home" && swiped === "left") return panel(true), true;
    if (isOpen() && page === "home" && swiped === "right" && !settings.guest) return slidePage("add") || setPage("add"), true;
    return false;
  };

  window.Shell = {
    show, hide, panelFromBook: () => !solo() && panelFromBook(), lookSheet, qField, qWords, qFits, refresh, key, when, setAside, rcover, card, mark, head, sheet, bookGrid, viewSwitch, view: () => homeView, showAbout, bookMenu, openPaper, aboutBlock, loadAbout,
    open: (path) => (panel(false), openBook(path)),
    book: (path) => lib?.books.find((b) => b.path === path) || null,
    books: () => lib?.books || [],
    free: () => lib?.free || [],
    touched: (b) => lastTouched(b),
    rerender: () => ((homeHtml = ""), soon()),
    // «Читаю зараз»: every book being read (diary.js: the covers to write for).
    nowBooks: () => (lib ? nowList(myBooks(), nowBook(myBooks())) : []),
    render: () => soon(), // only when the page's HTML changed (no flicker)
    setPage: (p) => setPage(p),
    showLib,
    go,
    find,
    reload: async () => ((lib = await window.Library.data(true)), (homeHtml = "")),
  };

  // «Адмінка» from the settings (owner only, body.not-owner hides the button there).

  // The family starts here; a guest has one book, which the bridge opens straight away. /?admin opens «Адмінка».
  settingsReady
    .then(() => {
      if (settings.guest) return hide();
      if (settings.owner && new URLSearchParams(location.search).has("admin")) history.replaceState(history.state, "", "/"), setPage("admin", { push: false });
      // The book on screen before a reload opens again by itself (web-bridge.js `reopen`): no home in between.
      // Drawn already from the last visit (`early`): only its parts are asked; a book opened from it meanwhile stays.
      return window.reader.reopened().then(async (ok) => {
        if (ok) return;
        if (drawn.page) return isOpen() && (load(), page === "home" && homeFresh());
        await hydrate();
        await early;
        if (isOpen()) show("home");
      });
    })
    .catch(() => (window.reader.unveil(), show("home")));
})();

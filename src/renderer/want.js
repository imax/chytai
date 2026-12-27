// «Хочу прочитати» (Max 2026-11-24, in place of Scratchpad): the books on the reader's «Хочу прочитати» shelf on
// chytai.org.ua as a shelf of covers (Max chose design B of canvas C4zbe7sBdsPD1z41gChjEj): «У ваших книжках» (one's
// own file) and «Вільна полиця» (was «Можна читати зараз», Max 2026-11-28, bot №95), «Купити або напрокат» (the shops, BookFlow, free texts online) and «Поки немає»
// (was «Поки ніде», folded; Max 2026-11-25: shown open, after «Бібліотеки»). Under a cover «Читати» or the lowest price («90 ₴»); a tap on the cover = the book's card
// (paper.js `Paper.card`): «Читати», «Де взяти» (one line a format, as the book page's; one's libraries; then the
// same work in its other language; gone 2026-12-07, back 2026-12-16), «Про книжку» and the book's page. GET /api/want (server/index.js → the site's /api/reader-want). The parts are blocks (`blocks`,
// Max 2026-12-01: «як були на головній»), with each friend's library the reader follows, on the panel's page «Хочу
// прочитати» (Max 2026-12-02); order and switches in home.js «Налаштувати пошук». Taps count by data-act (reading-time.js): act-want-*, act-src-*.
// «Бібліотеки» (Max 2026-11-25), the last part: empty until the reader picks one or more library branches
// (#libs-dialog, settings `libraries`, 5 at most); then the books those branches hold, from the site's cache of the
// libraries' catalogs (`lib` per book). Books the site hasn't asked them about yet are asked in the background
// (`libs.unchecked`), so the page asks again every half minute while it is open.
// «Мої книгарні» (Max 2026-11-26, variant A of canvas Ubw9pea9pkEN36tsnPXwRi), above «Купити»: empty until the reader
// picks up to 3 shops (the same dialog, tabs «Книгарні» / «Видавництва», settings `shops` by name); then the books in
// stock there now (the site's `stock` per book and per version: name -> [price, url, format]), the price under the
// cover, with the shop's name when several are picked.
(() => {
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ESC[c]);
  const KIND = { "e-book": "E-book", папір: "Папір", аудіо: "Аудіо" };
  const SPIN = `<span class="spinner"></span>`;

  let books = null; // the last answer
  let asking = false;
  let failed = false;
  let picks = []; // the reader's library branches, [{ lib, branch }]
  let libs = null; // { unchecked } for the picks
  let myShops = []; // the reader's shops by name, SHOPS_MAX at most
  const SHOPS_MAX = 5; // Max 2026-11-27, bot №85 (was 3)
  let shopKinds = {}; // name -> { kind: "shop" | "publisher", formats }
  // «Формати» (Max 2026-11-28, variant Б of canvas SqmWq3J5cbW2yAgofvw5g7): the third tab of the shops' dialog; the
  // «Мої книгарні» block keeps only the rows in them (a stock row's codes), formats alone = any shop. Settings `formats`,
  // the site's choice too (web/places.js).
  let myFormats = [];
  const FORMATS = [["paper", "Папір"], ["epub", "EPUB"], ["pdf", "PDF"], ["kindle", "Kindle"], ["audio", "Аудіо"], ["app", "У застосунку"]];
  const fits = (codes) => !myFormats.length || (codes || []).some((c) => myFormats.includes(c));
  const onlyWords = () => ((n) => (n.length ? "лише " + (n.length === 1 ? n[0] : `${n.slice(0, -1).join(", ")} і ${n[n.length - 1]}`) : ""))(FORMATS.filter(([c]) => myFormats.includes(c)).map(([c, t]) => (c === "app" ? "у застосунку" : t)));
  // The iPhone app may not lead to e-books sold elsewhere (App Store 3.1.1; Max 2026-12-27: «Сховати ціни»): there the
  // shops keep only their paper rows, and «Формати» and the shops abroad (Kobo, Kindle) are gone. The browser, Android
  // and the Mac app show everything. The account's chosen formats stay as they are.
  const PAPER = "папір";
  const paperOnly = document.documentElement.classList.contains("ios-app");
  const forApp = (b) => !paperOnly || !b ? b : {
    ...b,
    abroad: [],
    ...(b.get && { get: b.get.filter((g) => g.kind === PAPER) }),
    ...(b.stock && { stock: Object.fromEntries(Object.entries(b.stock).filter(([, s]) => s[2] === PAPER)) }),
    ...(b.other && { other: b.other.map(forApp) }),
  };
  const shopsFor = (shops) => (!paperOnly ? shops : Object.fromEntries(Object.entries(shops).filter(([, s]) => !s.formats?.length || s.formats.includes(PAPER)).map(([n, s]) => [n, { ...s, formats: [] }])));
  let libBusy = false; // the picks changed, the answer for them not here yet
  let again = null; // the timer that asks again while the libraries are being checked
  let tries = 0;

  // A page of the panel again since 2026-12-02 (Max), its blocks drawn by home.js `wantHtml`.
  const shown = () => document.querySelector("#shell")?.dataset.page === "want";

  const take = (r) => ((books = r.books.map(forApp)), (libs = r.libs || null), (picks = r.picks || picks), (myShops = r.myShops || myShops), (myFormats = paperOnly ? [] : r.myFormats || myFormats), (shopKinds = shopsFor(r.shops || {})), (failed = false), (libBusy = false));
  function drawn() {
    // The count beside «Хочу прочитати» in the panel, as «Мої книжки» (Max 2026-11-26).
    const n = document.querySelector("#r-n-want");
    if (n && books) n.textContent = books.length || "";
    if (shown()) redraw();
    else if (document.querySelector("#shell")?.dataset.page === "home") window.Shell?.render(); // the home's block / card
  }
  async function load(fresh) {
    if (asking) return;
    asking = true;
    const r = await window.reader.want?.(fresh);
    asking = false;
    if (r?.books) take(r);
    else failed = !books;
    drawn();
    // The site is still asking the libraries: look again in half a minute, for about half an hour at most.
    clearTimeout(again);
    if (libs?.unchecked && tries < 60) again = setTimeout(() => shown() && (tries++, load(true)), 30000);
  }
  // Offline (web-bridge.js `viewed`): the server's answer came late, or a change made here was sent.
  document.addEventListener("chytai:synced", () => shown() && load());
  document.addEventListener("chytai:view", (e) => e.detail === "/api/want" && shown() && load());
  const enter = () => ((tries = 0), window.Shelves?.ensure(), load());

  // Where one's own file or the free shelf's is, by its file name.
  const inLib = (name) => name && window.Shell.books().find((b) => b.path === name);
  const mineOf = (b) => inLib(b.mine) || (b.mine ? { path: b.mine } : null);
  const readNow = (b) => (b.mine ? b.mine : b.free || "");
  const link = (url, text, cls = "") => `<a${cls ? ` class="${cls}"` : ""} href="${esc(url)}" target="_blank" rel="noopener" data-act="want-out">${text}</a>`;
  const shop = (s) => link(s.url, esc(s.shop)) + ((t) => (t ? ` <span class="r-want-m">${esc(t)}</span>` : ""))([s.price, s.note].filter(Boolean).join(", "));
  const uah = (p) => Number(String(p || "").replace(/[^\d]/g, "")) || 0;

  // Under the cover only a price (Max 2026-11-25, bot №49, variant B: «каша з підписами»): the lowest in a Ukrainian
  // shop, the book's own or its other language's (original, translation), no «від», «укр.», shop names; none = nothing.
  // The card has no «Де взяти» (Max 2026-12-07: the book's page on the site has it); «В магазинах» shows only books a Ukrainian shop sells (Max
  // 2026-11-29: not one that is only on Amazon or Kobo).
  function how(b) {
    const ps = [b, ...(b.other || [])].flatMap((v) => (v.get || []).flatMap((g) => g.shops)).map((s) => uah(s.price)).filter(Boolean);
    return ps.length ? `${Math.min(...ps)} ₴` : "";
  }
  const group = (b) => (readNow(b) ? "now" : b.get?.length || b.rent || b.online?.length || b.abroad?.length || b.other?.length ? "buy" : "none");
  const LANG = { uk: "Українською", en: "Англійською", "": "В оригіналі" };

  // `fmt`: the format line under a «Мої книгарні» price («EPUB», «лише Kindle»: then in the warning colour).
  function tile(b, i, cap, act = "want-lib-card", fmt = "") {
    const path = readNow(b);
    const fline = fmt ? `<span class="r-want-f${/^(лише|у застосунку)/.test(fmt) ? " warn" : ""}">${esc(fmt)}</span>` : "";
    const foot = cap != null ? `<span class="r-want-h r-want-lib">${esc(cap)}</span>${fline}` : path
      ? `<span class="r-want-h"><button type="button" class="r-want-go" data-open="${esc(path)}" data-act="${b.mine ? "want-mine" : "want-free"}">Читати</button></span>`
      : how(b) ? `<span class="r-want-h">${esc(how(b))}</span>` : "";
    return `<div class="r-want-b">
      <button type="button" class="r-want-c" data-act="${cap != null ? act : "want-card"}" data-want="${i}">${window.Shell.rcover({ title: b.title, authors: [b.author] }, b.cover || null)}<span class="r-want-t">${esc(b.title)}</span></button>
      ${foot}</div>`;
  }

  // A whole redraw: «Мої книжки» drawn anew.
  const redraw = () => window.Shell.render();
  // Every book of a part shows (Max 2026-11-29: no «Усі» any more, «якщо не цікаво вимкнеш або переставиш»).
  const fold = (key, tiles) => `<div class="r-want-g">${tiles}</div>`;

  // The places to get the books, each with its books: [b, i] lists by key.
  const rentOf = (b) => b.rent || b.other?.find((v) => v.rent)?.rent;
  function lists() {
    const all = books.map((b, i) => [b, i]);
    const buy = all.filter(([b]) => group(b) === "buy");
    return {
      // One's own files are in «Мої книжки» already (Max 2026-11-29: «У ваших книжках» out, «тю»); the free shelf's stay.
      free: all.filter(([b]) => readNow(b) && !b.mine),
      buy: buy.filter(([b]) => b.get?.length || b.other?.some((v) => v.get?.length)),
      rent: buy.filter(([b]) => rentOf(b)),
      libs: picks.length ? all.filter(([b]) => b.lib?.length) : [],
      friends: all.filter(([b]) => !readNow(b) && b.shelves?.length),
      // «Українською немає» (Max 2026-12-02, variant Б of canvas RbrSYKq2KAEpawHYPtWU9c): a book with no Ukrainian
      // version that no other place shows (an English edition, one asked for on a mention's card and not found yet).
      none: all.filter(([b]) => !readNow(b) && b.lang !== "uk" && !(b.other || []).some((v) => v.lang === "uk") && !(b.get?.length || b.other?.some((v) => v.get?.length)) && !rentOf(b) && !(picks.length && b.lib?.length)),
    };
  }
  const head = (t, n, aside = "") => `<div class="r-sec-head"><h2>${t}${n != null ? ` · ${n}` : ""}</h2>${aside}</div>`;
  const grid = (list) => fold("", list.map(([b, i]) => tile(b, i)).join(""));
  const sec = (key, inner) => (inner ? `<section class="r-home-sec r-home-want" data-blk="${key}">${inner}</section>` : "");
  // One place's books, as its block was on «Мої книжки» (Max 2026-11-29), every book.
  function part(key) {
    if (!books) return "";
    const L = lists();
    if (key === "free") return sec(key, head("Безкоштовно на Chytai", L.free.length) + grid(L.free));
    if (key === "buy") return sec(key, buyPart(L.buy, head));
    if (key === "rent") return sec(key, rentPart(L.rent, head));
    if (key === "libs") return sec(key, libsPart(head, grid));
    if (key === "none") return sec(key, head("Українською немає", L.none.length) + grid(L.none));
    return "";
  }
  // «Пошук»'s blocks (Max 2026-12-01, «як були на головній»): «Хочу прочитати» by place, then each friend's library
  // the reader follows, in the reader's order; `order` and `off` are home.js's (settings `sources`). A block with no
  // books is left out, but «Бібліотеки» (it asks for a pick) and a friend's library (it opens).
  const BLOCKS = [["free", "Безкоштовно на Chytai"], ["buy", "В магазинах"], ["rent", "BookFlow"], ["libs", "Бібліотеки"], ["none", "Українською немає"]];
  const fkey = (s) => `f:${s.o}:${s.id}`;
  // Every block there is: [key, name, sub] (the sheet's rows; friends' libraries after the places).
  function blockList() {
    window.Shelves?.ensure?.();
    const fr = window.Shelves?.follows?.() || [];
    return [...BLOCKS.map(([k, t]) => [k, t, k === "buy" ? myShops.join(", ") : k === "libs" ? picks.map((p) => short(p.branch)).join(", ") : ""]),
      ...fr.map((s) => [fkey(s), `Домашня бібліотека · ${window.Shelves.label(s)}`, ""])];
  }
  function friendBlock(s, L) {
    const mine = L.friends.filter(([b]) => (b.shelves || []).some((x) => x.o === s.o && x.id === s.id));
    const all = `<button type="button" class="r-link r-want-fold" data-sh-open="of:${esc(s.o)}:${esc(s.id)}" data-act="shelf-open">Усі</button>`;
    const fan = `<span class="sh-fan">${(s.covers || []).slice(0, 3).map((c) => window.Shell.rcover({ title: "", authors: [""] }, c)).join("")}</span>`;
    const body = mine.length
      ? fold("", mine.map(([b, i]) => tile(b, i, "", "want-shelf-card")).join(""))
      : `<button type="button" class="sh-row" data-sh-open="of:${esc(s.o)}:${esc(s.id)}" data-act="shelf-open">${fan}<span class="sh-x"><span class="r-frow-t">${esc(window.Shelves.label(s))}</span><span class="r-frow-a">${s.n} ${plural(s.n, "книжка", "книжки", "книжок")}</span></span><span class="sh-chev">›</span></button>`;
    return sec(fkey(s), head(`Домашня бібліотека · ${esc(window.Shelves.label(s))}`, null, all) + body);
  }
  function blocks(order = [], off = []) {
    ask();
    window.Shelves?.ensure?.();
    const fr = window.Shelves?.follows?.() || [];
    const keys = blockList().map(([k]) => k);
    const list = [...order.filter((k) => keys.includes(k)), ...keys.filter((k) => !order.includes(k))].filter((k) => !off.includes(k) && !(k.startsWith("f:") && off.includes("friends")));
    if (!books) return `<p class="r-want-p">${failed ? "Без мережі список не показати." : `${SPIN}Збираємо «Хочу прочитати»…`}</p>`;
    const L = lists();
    const none = !books.length ? `<p class="r-want-p">Знайдіть книжку і натисніть «Хочу прочитати».</p>` : "";
    const out = list.map((k) => {
      if (k.startsWith("f:")) return ((s) => (s ? friendBlock(s, L) : ""))(fr.find((s) => fkey(s) === k));
      // «Безкоштовно на Chytai» with none of one's wanted books still shows, with the way to the free shelf (Max
      // 2026-12-02: with only it on, the page was blank).
      if (k === "free" && !L.free.length) return sec(k, head("Безкоштовно на Chytai", null) + `<p class="r-want-p">Серед «Хочу прочитати» безкоштовних немає. <button type="button" class="r-link" data-act="free-shelf">Вільна полиця →</button></p>`);
      if (!books.length || (k !== "libs" && !L[k].length)) return "";
      return part(k);
    }).join("");
    // Every place on is empty: say so, never a blank page.
    return none + (out || (books.length ? `<p class="r-want-p">У вибраних місцях книжок з «Хочу прочитати» немає.</p>` : ""));
  }

  // The page's search (home.js `qField`, Max 2026-12-14): every wanted book with the words, once, in one grid.
  function found(fits) {
    if (!books) return blocks();
    const hits = books.map((b, i) => [b, i]).filter(([b]) => fits(b));
    return hits.length ? sec("found", grid(hits)) : `<p class="r-want-p">Нічого не знайшлося.</p>`;
  }

  // «Мої книгарні»: a book counts when it or its other version (original, translation) is in stock in a picked shop;
  // under the cover the lowest such price, and the shop's name when the reader picked several.
  // With «Формати» only the rows in them; formats without shops = every shop.
  const inMine = (b) =>
    [b, ...(b.other || [])]
      .flatMap((v) => Object.keys(v.stock || {}).filter((n) => (myShops.length ? myShops.includes(n) : myFormats.length) && fits(v.stock[n][3])).map((n) => [n, v.stock[n][0] || Infinity, v.stock[n][4] || ""]))
      .sort((x, y) => x[1] - y[1]);
  // «BookFlow» (Max 2026-11-29, «винести в окремий блок»): the books one can rent there, the book's own or its other
  // language's; under the cover whether a copy is free now.
  function rentPart(list, head) {
    const rent = (b) => b.rent || b.other?.find((v) => v.rent)?.rent;
    const have = list.filter(([b]) => rent(b));
    have.sort((x, y) => !!rent(y[0]).free - !!rent(x[0]).free || x[1] - y[1]);
    if (!have.length) return "";
    return `${head("BookFlow", have.length)}<p class="r-want-p">Напрокат, ${rent(have[0][0]).price ? `${rent(have[0][0]).price} ₴ за книжку` : "за книжку"}</p>
      ${fold("rent", have.map(([b, i]) => tile(b, i, rent(b).free ? "є вільна" : "усі в читачів", "want-rent-card")).join(""))}`;
  }

  // «В магазинах» (was «Купити або напрокат»), with «Мої книгарні» in it (Max 2026-11-29, «обєднати з Купити»): the books in the reader's
  // shops (or formats) first, the price there and the shop's name under the cover; then the rest at their lowest price.
  // The heading's «Мої книгарні» opens the picker (`#libs-dialog`).
  function buyPart(list, head) {
    const pick = `<button type="button" class="r-link r-want-fold" data-act="want-shops">Мої книгарні</button>`;
    const mine = myShops.length || myFormats.length;
    const cap = (b) => ((t) => (Number.isFinite(t[1]) ? `${t[1]} ₴` : "є") + (myShops.length !== 1 ? ` · ${t[0]}` : ""))(inMine(b)[0]);
    const inShop = mine ? list.filter(([b]) => inMine(b).length) : [];
    const rest = list.filter((x) => !inShop.includes(x));
    if (!list.length) return "";
    const names = mine ? `Спершу ${[myShops.length ? myShops.join(", ") : "усі книгарні", onlyWords()].filter(Boolean).join(" · ")}` : "";
    return `${head("В магазинах", list.length, pick)}${names ? `<p class="r-want-p">${esc(names)}</p>` : ""}
      ${fold("buy", inShop.map(([b, i]) => tile(b, i, cap(b), "want-shop-card", inMine(b)[0][2])).join("") + rest.map(([b, i]) => tile(b, i)).join(""))}`;
  }

  // «Бібліотеки»: a branch's short name («Бібліотека ім. А. Головка» → «ім. А. Головка», no address); how it holds
  // the book: on the shelf now, there (Kyiv's branches don't say whether it is lent), every copy lent (till when, Kyiv's
  // central library), readers waiting for it (Max 2026-11-30: a book with a queue is not one to go for).
  const short = (n) => n.replace(/\s*\(.*\)\s*$/, "").replace(/^Бібліотека(-філія)?\s+/, "").trim() || n;
  // Max 2026-11-30: «видана до 28.11 і черга з 3 людей».
  const said = (l) => {
    if (l.state === "on") return "на полиці";
    if (l.state === "held") return "є";
    const lent = l.due ? `видана до ${l.due.slice(6)}.${l.due.slice(4, 6)}` : "";
    const q = l.queue ? `черга з ${l.queue} ${l.queue % 10 === 1 && l.queue % 100 !== 11 ? "людини" : "людей"}` : "";
    return [lent, q].filter(Boolean).join(" і ") || "усі видані";
  };
  const RANK = { on: 0, held: 1, out: 2, queue: 3 };
  const best = (b) => [...b.lib].sort((x, y) => RANK[x.state] - RANK[y.state])[0];
  function libsPart(head, grid) {
    const change = `<button type="button" class="r-link r-want-fold" data-act="want-libs">Змінити</button>`;
    if (!picks.length)
      return `<div class="r-want-libs"><div class="r-sec-head"><h2>Бібліотеки</h2></div>
        <p class="r-want-p">Оберіть свою бібліотеку, і тут будуть книжки, які в ній є. Поки Київ, Черкаси й Ужгород.</p>
        <p class="r-want-p"><button type="button" class="r-pill-line" data-act="want-libs">Обрати бібліотеку</button></p></div>`;
    const have = books.map((b, i) => [b, i]).filter(([b]) => b.lib?.length);
    have.sort((x, y) => RANK[best(x[0]).state] - RANK[best(y[0]).state] || x[1] - y[1]);
    const cap = (b) => {
      const t = best(b);
      // A tile has room for one short line; the card says it whole.
      // Max 2026-11-30: «видана до 28.11» says it plainer than the queue; the card says the rest.
      if (t.state === "queue" || t.state === "out") return t.due ? `видана до ${t.due.slice(6)}.${t.due.slice(4, 6)}` : t.queue ? `черга з ${t.queue}` : "усі видані";
      return picks.length > 1 ? short(t.branch) + (b.lib.length > 1 ? ` +${b.lib.length - 1}` : "") : said(t);
    };
    const names = picks.map((p) => short(p.branch)).join(", ");
    const wait = libBusy ? `${SPIN}Дивимося в бібліотеках…` : libs?.unchecked ? `Ще перевіряємо ${libs.unchecked} ${plural(libs.unchecked, "книжку", "книжки", "книжок")}, список доповниться.` : "";
    const empty = !have.length && !libBusy && !libs?.unchecked ? "Цих книжок у ваших бібліотеках немає." : "";
    return `<div class="r-want-libs">${head("Бібліотеки", libBusy ? "…" : have.length, change)}
      <p class="r-want-p">${esc(names)}${wait ? `<br>${wait}` : ""}${empty ? `<br>${empty}` : ""}</p>
      ${have.length && !libBusy ? fold("libs", have.map(([b, i]) => tile(b, i, cap(b))).join("")) : ""}</div>`;
  }

  // The picker: city tabs, a search when the city has many, one checkbox a branch, the picked ones first.
  let all = null; // [{ id, city, name, branches: [{ name }] }]
  let chosen = [];
  let city = "";
  let q = "";
  const dlg = () => document.querySelector("#libs-dialog");
  const isOn = (lib, name) => chosen.some((p) => p.lib === lib && p.branch === name);
  let mode = "libs"; // the dialog picks library branches or shops
  async function pick() {
    mode = "libs";
    dlg().querySelector("h2").textContent = "Мої бібліотеки";
    chosen = picks.map((p) => ({ ...p }));
    q = "";
    const d = dlg();
    d.querySelector("#lb-sub").textContent = "До п'яти бібліотек. Покажемо, які книжки з вашого списку там є.";
    d.querySelector("#lb-body").innerHTML = `<p class="lb-note">${SPIN}</p>`;
    d.showModal();
    if (!all) all = (await window.reader.wantLibraries?.())?.libs?.filter((l) => l.branches.length).sort((x, y) => y.branches.length - x.branches.length) || null;
    if (!all) return (d.querySelector("#lb-body").innerHTML = `<p class="lb-note">Без мережі список не показати.</p>`);
    city = all.find((l) => chosen.some((p) => p.lib === l.id))?.id || all[0].id;
    pickerHtml();
  }
  function pickerHtml() {
    const lib = all.find((l) => l.id === city);
    const search = lib.branches.length > 12 ? `<label class="lb-qw"><input class="lb-q" type="search" placeholder="Назва бібліотеки" autocomplete="off" enterkeyhint="search" value="${esc(q)}" /><button type="button" class="r-qx" aria-label="Стерти">×</button></label>` : "";
    dlg().querySelector("#lb-body").innerHTML = `<div class="r-tabs"></div>${search}<ul class="lb-list"></ul><p class="lb-note lb-n"></p>`;
    listHtml(true);
  }
  function tabsHtml() {
    dlg().querySelector(".r-tabs").innerHTML = all.map((l) => {
      const n = chosen.filter((p) => p.lib === l.id).length;
      return `<button type="button" class="${l.id === city ? "on" : ""}" data-act="want-lib-city" data-city="${esc(l.id)}">${esc(l.city)}${n ? ` <i>${n}</i>` : ""}</button>`;
    }).join("");
  }
  // The picked ones first when the list opens; a tick doesn't move a row from under the finger.
  let order = [];
  function listHtml(sort) {
    const lib = all.find((l) => l.id === city);
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = lib.branches.filter((b) => words.every((w) => b.name.toLowerCase().includes(w)));
    if (sort) order = [...lib.branches].sort((x, y) => isOn(lib.id, y.name) - isOn(lib.id, x.name)).map((b) => b.name);
    list.sort((x, y) => order.indexOf(x.name) - order.indexOf(y.name));
    const full = chosen.length >= 5;
    const d = dlg();
    d.querySelector(".lb-list").innerHTML = list.length
      ? list.map((b) => {
        const on = isOn(lib.id, b.name);
        return `<li><label class="${full && !on ? "off" : ""}" data-act="want-lib-pick"><input type="checkbox" data-branch="${esc(b.name)}"${on ? " checked" : ""}${full && !on ? " disabled" : ""} />${esc(b.name)}</label></li>`;
      }).join("")
      : `<li class="lb-note">Такої немає.</li>`;
    tabsHtml();
    d.querySelector(".lb-n").textContent = chosen.length ? `Обрано ${chosen.length} з 5.` : "";
  }
  // The shops' picker in the same dialog: tabs «Книгарні» / «Видавництва» (a publisher's own shop), every shop that has
  // a book of the list in stock now with how many, the picked ones first; 3 at most.
  let shopsChosen = [];
  let shopTab = "shop";
  const FMT = { "e-book": "електронні", аудіо: "аудіо", папір: "папір" };
  let fmtChosen = [];
  // A book of the list in a format now: any shop's row in stock or among the two cheapest.
  const inFormat = (b, c) => [b, ...(b.other || [])].some((v) => Object.values(v.stock || {}).some((s) => s[3]?.includes(c)) || (v.get || []).some((g) => g.shops.some((s) => s.codes?.includes(c))));
  function pickShops(tab) {
    mode = "shops";
    shopsChosen = [...myShops];
    fmtChosen = [...myFormats];
    shopTab = tab || (myShops.length && Object.keys(shopKinds).length && myShops.every((n) => shopKinds[n]?.kind === "publisher") ? "publisher" : "shop");
    const d = dlg();
    d.querySelector("h2").textContent = "Мої книгарні";
    d.querySelector("#lb-sub").textContent = "До п'яти. Покажемо, які книжки з вашого списку там є зараз.";
    shopsHtml(true);
    d.showModal();
  }
  let shopOrder = [];
  function shopsHtml(sort) {
    const n = (name) => (books || []).filter((b) => [b, ...(b.other || [])].some((v) => v.stock?.[name])).length;
    const names = [...new Set([...Object.keys(shopKinds), ...shopsChosen])];
    const kind = (name) => shopKinds[name]?.kind || "shop";
    const tabs = ["shop", "publisher", "format"].filter((t) => (t === "format" ? !paperOnly : t !== "publisher" || names.some((x) => kind(x) === t)));
    if (!tabs.includes(shopTab)) shopTab = "shop";
    const TAB = { shop: "Книгарні", publisher: "Видавництва", format: "Формати" };
    const tabsHtml = `<div class="r-tabs">${tabs.map((t) => {
      const c = t === "format" ? fmtChosen.length : shopsChosen.filter((x) => kind(x) === t).length;
      return `<button type="button" class="${t === shopTab ? "on" : ""}" data-act="want-shop-tab" data-stab="${t}">${TAB[t]}${c ? ` <i>${c}</i>` : ""}</button>`;
    }).join("")}</div>`;
    if (shopTab === "format") {
      const rows = FORMATS.map(([c, t]) => {
        const k = (books || []).filter((b) => inFormat(b, c)).length;
        return `<li><label data-act="want-format-pick"><input type="checkbox" data-fmt="${c}"${fmtChosen.includes(c) ? " checked" : ""} />${esc(t)}<small>${k ? `${k} з вашого списку` : "зараз нічого"}</small></label></li>`;
      }).join("");
      const note = "Блок покаже лише книжки в цих форматах. Kindle: ті, що Book.ua надсилає на Kindle.";
      return (dlg().querySelector("#lb-body").innerHTML = `${tabsHtml}<ul class="lb-list">${rows}</ul><p class="lb-note lb-n">${note}</p>`);
    }
    const list = names.filter((x) => kind(x) === shopTab);
    if (sort) shopOrder = [...list].sort((x, y) => shopsChosen.includes(y) - shopsChosen.includes(x) || n(y) - n(x) || x.localeCompare(y, "uk"));
    list.sort((x, y) => shopOrder.indexOf(x) - shopOrder.indexOf(y));
    const full = shopsChosen.length >= SHOPS_MAX;
    const fmt = (name) => ((f) => (f.length === 1 ? ` <span class="lb-kind">${FMT[f[0]]}</span>` : ""))(shopKinds[name]?.formats || []);
    const rows = list.length
      ? list.map((x) => {
        const on = shopsChosen.includes(x);
        const k = n(x);
        return `<li><label class="${full && !on ? "off" : ""}" data-act="want-shop-pick"><input type="checkbox" data-shop="${esc(x)}"${on ? " checked" : ""}${full && !on ? " disabled" : ""} />${esc(x)}${fmt(x)}<small>${k ? `${k} з вашого списку` : "зараз нічого"}</small></label></li>`;
      }).join("")
      : `<li class="lb-note">Поки жодна з цих книгарень не має книжок з вашого списку.</li>`;
    const note = shopsChosen.length ? `Обрано ${shopsChosen.length} з ${SHOPS_MAX}.` : "Yakaboo, «Є» й Readeat поки не кажуть, що в них є.";
    dlg().querySelector("#lb-body").innerHTML = `${tabsHtml}<ul class="lb-list">${rows}</ul><p class="lb-note lb-n">${note}</p>`;
  }

  function plural(n, one, few, many) {
    const t = n % 100;
    const u = n % 10;
    return t > 10 && t < 20 ? many : u === 1 ? one : u >= 2 && u <= 4 ? few : many;
  }

  // Where to get one version of the book: one line a format, then BookFlow and the shops abroad.
  function lines(v, abroadLabel) {
    const out = [];
    for (const g of v.get || []) {
      // The reader's own shops first in their format, even when they are not among the two cheapest.
      const mine = myShops.filter((n) => v.stock?.[n]?.[2] === g.kind && fits(v.stock[n][3])).map((n) => ({ shop: n, price: v.stock[n][0] ? `${v.stock[n][0]} ₴` : "", url: v.stock[n][1], mine: true }));
      const list = mine.length ? [...mine, ...g.shops.filter((x) => !mine.some((m) => m.shop === x.shop))].slice(0, Math.max(2, mine.length + 1)) : g.shops;
      out.push([KIND[g.kind] || g.kind, list.map((x) => (x.mine ? `<b class="r-want-mine">${shop(x)}</b>` : shop(x))).join(` <span class="r-want-m">·</span> `)]);
    }
    // A picked shop with the book in a format the list doesn't show yet (rare: the book's get is cut to in-stock rows).
    for (const n of myShops) if (v.stock?.[n] && fits(v.stock[n][3]) && !(v.get || []).some((g) => g.kind === v.stock[n][2])) out.unshift([KIND[v.stock[n][2]] || v.stock[n][2], `<b class="r-want-mine">${shop({ shop: n, price: v.stock[n][0] ? `${v.stock[n][0]} ₴` : "", url: v.stock[n][1] })}</b>`]);
    // Yakaboo and «Є» give no feed: a search there, before BookFlow as on the book page (web/pages.js shopSearch, Max 2026-12-02).
    if (v.search?.length) out.push(["Шукати", v.search.map((l) => link(l.url, `${esc(l.label)} ↗`)).join(` <span class="r-want-m">·</span> `)]);
    if (v.rent) out.push(["Напрокат", `${link(v.rent.url, "BookFlow")}<span class="r-want-m">, ${v.rent.free ? "є вільна" : "зараз усі в читачів"}${v.rent.price ? `, ${v.rent.price} ₴` : ""}</span>`]);
    if (v.abroad?.length) out.push([abroadLabel, v.abroad.map((l) => link(l.url, `${esc(l.label)} ↗`)).join(` <span class="r-want-m">·</span> `)]);
    return out.map(([k, x]) => `<div><span class="r-want-k">${esc(k)}</span><span>${x}</span></div>`).join("");
  }

  // «Читати» for a book one can open here (one's own file or the free shelf), for a card. The catalog card in the
  // panel's «Пошук» (home.js) takes only this (Max 2026-12-07).
  function where(b) {
    const mine = mineOf(b);
    const path = readNow(b);
    return path ? `<button type="button" class="r-pill pf-go" data-want-open="${esc(mine?.path || path)}" data-act="${b.mine ? "want-mine" : "want-free"}">${b.mine ? "Читати" : "Почати читати"}</button>` : "";
  }
  // «Де взяти» on a book's card (gone 2026-12-07, back 2026-12-16, Max: «насправді це зручно»: one tap on a book
  // shows its shops, one's libraries, the free shelf, without going through the blocks; then «викладай на всіх»: every
  // card that knows the book's places, `Want.buy`: the catalog card, «Спільнота», a mentioned book's, a topic's).
  // As before: friends' libraries, online texts, one line a format (one's own shops first, bold), «Шукати», BookFlow,
  // abroad, then one's libraries (Max 2026-11-30: «Останні бібліотеки»), then the other language's version. "" = none.
  function buy(b) {
    if (!b) return "";
    b = forApp(b);
    // Only one's branches that hold it: a library without a copy is never named (Max 2026-12-13 on the site's «Де
    // взяти», bot №24: «подробно мені пояснює, де немає»), so `libNone` stays unshown.
    const libName = (n) => n.replace(/\s*\(.*\)\s*$/, "");
    const libRows = [...(b.lib || [])].sort((x, y) => RANK[x.state] - RANK[y.state]).map((l) => `${link(l.url, esc(libName(l.branch)))}<span class="r-want-m">, ${said(l)}</span>`);
    const lib = libRows.length ? `<div><span class="r-want-k">Бібліотека</span><span>${libRows.join("<br>")}</span></div>` : "";
    const own = (window.Shelves?.cardRow?.(b) || "") + (b.online?.length ? `<div><span class="r-want-k">Онлайн</span><span>${b.online.map((l) => link(l.url, `${esc(l.label)} ↗`)).join(` <span class="r-want-m">·</span> `)}</span></div>` : "") + lines(b, b.lang === "en" ? "Англійською" : "Інше") + lib;
    // Max 2026-11-24: «показувати де версію англ можна взяти… навіть якщо є, іноді я свідомо хочу читати в оригіналі».
    // Only the language over the other version's shops, not its title (Max: «тільки конфьюзить»); links alone = one row.
    const others = (b.other || []).map((v) => (v.get?.length || v.rent ? `<div class="r-want-v"><span>${LANG[v.lang] ?? LANG[""]}</span></div>${lines(v, "Де знайти")}` : lines(v, LANG[v.lang] ?? LANG[""]))).join("");
    return own || others ? `<h3 class="pf-wh">Де взяти</h3><div class="r-want-where">${own}${others}</div>` : "";
  }
  // The wanted book's card: «Читати», «Де взяти», or that the shops have none.
  // A book already in «Мої книжки»: only «Читати», no «Де взяти» (Max 2026-12-16: «нашо показувати де її взяти»).
  // «Де взяти» folded into one row like «Про книжку», «· від N ₴» the lowest price (Max 2026-12-20, bot №21, variant Б):
  // every book card (its own, «Спільнота», search, a mentioned book's, a topic's); a tap unfolds the same block in place.
  // "" = nowhere to get it.
  const foldOpen = new Set(); // hrefs unfolded, so a card drawn again stays as it was
  function buyFold(b) {
    b = forApp(b);
    const body = buy(b).replace(/^<h3 class="pf-wh">Де взяти<\/h3>/, "");
    if (!body) return "";
    const prices = (b.get || []).flatMap((g) => g.shops.map((x) => uah(x.price))).filter(Boolean);
    const from = prices.length ? ` <span class="r-want-m">· від ${Math.min(...prices)} ₴</span>` : "";
    const open = foldOpen.has(b.href);
    return `<section class="ab-block pf-fold${open ? " open" : ""}"><button type="button" class="pp-row" data-want-fold="${esc(b.href || "")}" data-act="where-fold"><span>Де взяти${from}</span><span class="ab-chev">›</span></button><div class="ab-inline"${open ? "" : " hidden"}>${body}</div></section>`;
  }
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-want-fold]");
    if (!btn) return;
    const sec = btn.closest("section");
    const open = !sec.classList.contains("open");
    sec.classList.toggle("open", open);
    sec.querySelector(".ab-inline").hidden = !open;
    const k = btn.dataset.wantFold;
    if (k) open ? foldOpen.add(k) : foldOpen.delete(k);
  });
  // Folded on «Хочу прочитати»'s own card too (Max 2026-12-20: «хочу прочитати блок, де взяти теж згортати по дефолту»).
  const whereTop = (b) => (b.mine ? "" : buyFold(b) || (where(b) ? "" : `<p class="r-want-none">${paperOnly ? "Паперової в магазинах зараз немає." : "У магазинах зараз немає."}</p>`));
  // The card: «Читати», «Де взяти», then the card's «Про книжку».
  function card(b) {
    // «Додати в тему» as on a mentioned book's card (Max 2026-12-15, bot №5).
    const M = window.Mentions;
    const topics = M?.topicsFor ? (M.topicsFor({ title: b.title, author: b.author || "", href: b.local ? "" : b.href || "", cover: b.cover || "", year: b.year || null }), M.topicsHtml()) : "";
    // A book asked for on a mention's card that the catalog doesn't have yet: only the reader's own list knows it.
    if (b.local) return window.Paper.card({ title: b.title, author: b.author, cover: "", href: "" }, { top: `<p class="r-want-none">Цієї книжки немає на Chytai.</p>`, noAdd: true, foot: `${topics}<p class="mn-dropp"><button type="button" class="r-link mn-drop" data-want-drop="" data-want-local="${esc(b.title)}" data-want-by="${esc(b.author)}" data-act="want-drop">Прибрати з «Хочу прочитати»</button></p>` });
    // No «Додати в мої книжки» here (Max 2026-11-24, bot №52): the book is on one's list already.
    window.Paper.card(
      { title: b.title, author: b.author, cover: b.cover || "", href: b.href, year: b.year, translator: b.translator || "" },
      // «Де взяти» folded on top; «Читати» goes under the rows (Max 2026-12-20: the main button at the bottom), else the
      // grey «✓ У вашому «Хочу прочитати»» as on a mentioned book's card, so the same book reads the same from anywhere.
      { top: `${b.memo ? `<p class="r-want-memo"><b>Для себе:</b> ${esc(b.memo)}</p>` : ""}${whereTop(b)}`, noAdd: true, foot: `${topics}${where(b) || `<p class="mn-on">✓ У вашому «Хочу прочитати»</p>`}<p class="pf-page">${link(b.href, "Сторінка книжки на Chytai ↗")}</p><p class="mn-dropp"><button type="button" class="r-link mn-drop" data-want-drop="${esc(b.href)}" data-act="want-drop">Прибрати з «Хочу прочитати»</button></p>` },
    );
  }
  // «Прибрати з «Хочу прочитати»» (Max 2026-11-26, bot №63): off the site's shelf, then the list again.
  document.querySelector("#paper-found").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-want-drop]");
    if (!btn) return;
    btn.disabled = true;
    const local = btn.dataset.wantLocal;
    btn.parentElement.querySelector(".mn-err")?.remove();
    try {
      if (local) await window.reader.mentionWantNewOff(local, btn.dataset.wantBy || "");
      else await window.reader.mentionWant(btn.dataset.wantDrop, true);
    } catch (err) {
      btn.disabled = false;
      // In the card: a notice would sit under it.
      return btn.insertAdjacentHTML("beforebegin", `<span class="r-want-none mn-err">${esc(err instanceof TypeError ? "Немає з'єднання." : err.message || "Не вийшло.")}</span><br>`);
    }
    const href = btn.dataset.wantDrop;
    document.querySelector("#paper-found").close();
    if (books) books = books.filter((x) => (local ? !(x.local && x.title === local) : x.href !== href));
    const n = document.querySelector("#r-n-want");
    if (n && books) n.textContent = books.length || "";
    if (shown()) redraw();
  });

  const d = dlg();
  d.addEventListener("click", (e) => {
    const s = e.target.closest("[data-stab]");
    if (s) return (shopTab = s.dataset.stab), shopsHtml(true);
    const t = e.target.closest("[data-city]");
    if (t) return (city = t.dataset.city), (q = ""), pickerHtml();
  });
  d.addEventListener("change", (e) => {
    const sb = e.target.closest("[data-shop]");
    if (sb) {
      const name = sb.dataset.shop;
      shopsChosen = shopsChosen.includes(name) ? shopsChosen.filter((x) => x !== name) : [...shopsChosen, name].slice(0, SHOPS_MAX);
      return shopsHtml(false);
    }
    const fb = e.target.closest("[data-fmt]");
    if (fb) {
      const c = fb.dataset.fmt;
      fmtChosen = FORMATS.map(([x]) => x).filter((x) => (x === c ? !fmtChosen.includes(c) : fmtChosen.includes(x)));
      return shopsHtml(false);
    }
    const box = e.target.closest("[data-branch]");
    if (!box) return;
    const name = box.dataset.branch;
    chosen = isOn(city, name) ? chosen.filter((p) => !(p.lib === city && p.branch === name)) : [...chosen, { lib: city, branch: name }].slice(0, 5);
    listHtml(false);
  });
  d.addEventListener("input", (e) => {
    if (!e.target.matches(".lb-q")) return;
    q = e.target.value;
    listHtml(true);
  });
  // Closing keeps the choice (Готово, Esc, a tap outside alike): to the account, then the list asks the site again.
  d.addEventListener("close", async () => {
    if (mode === "shops") {
      const fmtSame = JSON.stringify(fmtChosen) === JSON.stringify(myFormats);
      if (JSON.stringify(shopsChosen) === JSON.stringify(myShops) && fmtSame) return;
      myShops = shopsChosen;
      myFormats = fmtChosen;
      if (shown()) redraw();
      try {
        await window.reader.setSettings(paperOnly ? { shops: myShops } : { shops: myShops, formats: myFormats });
      } catch {}
      // Another format may pick another row of a shop (the site's `stock` prefers one in them): ask again.
      if (!fmtSame) load(true);
      return;
    }
    if (JSON.stringify(chosen) === JSON.stringify(picks)) return;
    picks = chosen;
    libBusy = picks.length > 0;
    libs = null;
    tries = 0;
    if (shown()) redraw();
    try {
      await window.reader.setSettings({ libraries: picks });
    } catch {}
    load(true);
  });
  // A tap on the backdrop closes it, as «Про книжку».
  d.addEventListener("click", (e) => {
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  });

  document.querySelector("#shell").addEventListener("click", (e) => {
    if (!e.target.closest(".r-home-want")) return;
    if (e.target.closest("[data-act='want-libs']")) return pick();
    if (e.target.closest("[data-act='want-shops']")) return pickShops();
    const el = e.target.closest("[data-want]");
    const b = el && books?.[Number(el.dataset.want)];
    if (b) card(b);
  });
  document.querySelector("#paper-found").addEventListener("click", (e) => {
    const el = e.target.closest("[data-want-open]");
    if (!el) return;
    e.currentTarget.close();
    window.Shell.open(el.dataset.wantOpen);
  });

  // The home's block (home.js, phone and computer) asks it as soon as the home is drawn (Max 2026-12-13: it came only
  // seconds later): the device's kept answer at once, then the server's.
  let warmed = false;
  async function warm() {
    if (warmed || document.body.classList.contains("guest") || !window.reader?.want) return;
    warmed = true;
    if (!books) {
      const k = await window.reader.kept?.("/api/want");
      if (k?.books && !books) take(k), drawn();
    }
    load();
  }

  // Asked once a few seconds after the page loads, for the panel's count (and so the page opens at once); the reader's
  // server keeps the answer a minute, the site builds it from memory.
  setTimeout(() => !document.body.classList.contains("guest") && !books && window.reader?.want && load(), 4000);

  // Asked when «Мої книжки» first draws its parts; nothing until the list is here.
  const ask = () => !books && !asking && !failed && window.reader?.want && setTimeout(() => load(), 0);

  window.Want = { paperOnly, blocks, found, blockList, pickLibs: () => pick(), pickShops: (tab) => pickShops(tab), shops: () => myShops, libNames: () => picks.map((p) => short(p.branch)), formats: () => FORMATS.filter(([c]) => myFormats.includes(c)).map(([, t]) => t), count: () => books?.length || 0, loaded: () => !!books || failed, enter, where, buy, buyFold, books: () => books || [], refresh: () => load(), warm };
})();

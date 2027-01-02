// «Щоденник» (Max 2026-12-13, Г + З3 + С1 of canvas 6RFGyKLcKpBNQDbT8QMRas; in place of «Статистика»: «вираховані
// хвилини … фігня»): what the reader read and how long, written by hand, a book of the reader's or any other (a paper
// book read elsewhere, «Dungeon Crawler Carl»). No part of the day, no pages (Max: «мене атакує ADHD»).
// - The home's block (key `diary`): the week's time in its title («Щоденник · 7 год 10 хв») and a row of covers: the week's books
//   with their time, then «Читаю зараз» with «+ записати», last «Інша книжка». A cover opens «Записати читання».
// - «Записати читання» (#r-sheet): the book (already picked), one row «− 25 хв +» (5 min a step to 90, 15 to 2 h, then 30, «2 год 30 хв»; the number can be
//   typed) and the day («Сьогодні ▾», the last two weeks), «Записати». «Змінити» / «Інша книжка» = a search: one's
//   books, the catalog, or the words as a title.
// - The page (`journey`, panel row «Щоденник»): the month, «Цей тиждень» bars, the days with their books, and at the
//   foot what the reader counts itself this month (explanations, notes, finished, pages; GET /api/journey). No minutes
//   guessed anywhere.
// Server: GET /api/diary, PUT / DELETE /api/diary/:id (server/index.js); offline through web-bridge.js `diaryPut`.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const S = () => window.Shell;
  const MONTHS = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
  const WD = ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
  const DAY = 864e5;
  const PLUS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
  const LOUPE = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg>`;
  const DOWN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>`;
  const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? few : many);
  const num = (n) => Number(n || 0).toLocaleString("uk-UA");
  const hm = (m) => (m >= 60 ? `${Math.floor(m / 60)} год${m % 60 ? ` ${m % 60} хв` : ""}` : `${m} хв`);
  const books = (n) => `${n} ${plural(n, "книжка", "книжки", "книжок")}`;
  // Days are the device's own: YYYY-MM-DD.
  const pad = (n) => String(n).padStart(2, "0");
  const dayOf = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const daysAgo = (n) => dayOf(new Date(Date.now() - n * DAY));
  const asDate = (day) => new Date(`${day}T12:00:00`);
  const weekStart = () => daysAgo((new Date().getDay() + 6) % 7);
  function dayName(day) {
    if (day === dayOf()) return "Сьогодні";
    if (day === daysAgo(1)) return "Вчора";
    if (day === daysAgo(2)) return "Позавчора";
    const d = asDate(day);
    const s = d.toLocaleDateString("uk-UA", { weekday: "short", day: "numeric", month: "long", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  let data = null; // the entries, null until asked, "fail" when none came
  let asked = false;
  let shownDays = 14; // the page's days with entries; «Раніше» adds more
  let journey = null; // this month's counts at the page's foot
  const where = () => $("#shell")?.dataset.page;
  const redraw = () => (where() === "home" || where() === "journey") && S()?.rerender();
  let lastAt = 0; // when the entries were last asked: another device may have written since (Max 2026-12-13, iPhone after Android)
  async function load() {
    asked = true;
    lastAt = Date.now();
    try {
      const r = await window.reader.diary();
      data = Array.isArray(r?.entries) ? r.entries : [];
    } catch {
      if (!Array.isArray(data)) data = "fail";
    }
    redraw();
  }
  // The device's copy, read before the home's first draw (home.js `hydrate`).
  async function kept() {
    const k = await window.reader?.kept?.("/api/diary");
    if (Array.isArray(k?.entries) && data === null) data = k.entries;
  }
  document.addEventListener("chytai:view", (e) => e.detail === "/api/diary" && load());
  document.addEventListener("chytai:synced", () => asked && load());
  // Asked again when drawn a minute after the last ask, and when the app comes back to the screen.
  const ensure = () => (!asked || Date.now() - lastAt > 60000) && load();
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && asked && Date.now() - lastAt > 5000 && load());
  const list = () => (Array.isArray(data) ? data : []);

  // A book of an entry: the library's when it has the path, else what the entry keeps.
  const keyOf = (e) => (e.path ? `p:${e.path}` : e.href ? `h:${e.href}` : `t:${String(e.title || "").toLowerCase()}|${String(e.author || "").toLowerCase()}`);
  function bookOf(e) {
    const b = e.path ? S()?.book(e.path) : null;
    if (b) return { path: b.path, title: b.title, author: (b.authors || [])[0] || "", cover: S().rcover(b) };
    return { path: e.path || "", title: e.title, author: e.author || "", href: e.href || "", cover: S().rcover({ title: e.title || "", authors: [e.author || ""] }, e.cover || null), url: e.cover || "" };
  }
  // What an entry keeps of a book: the path for one's own (with its title, if it goes), the catalog's page and cover.
  const pickOf = (b) => (b.path ? { path: b.path, title: b.title, author: b.author || "" } : { title: b.title, author: b.author || "", ...(b.href ? { href: b.href } : {}), ...(b.url ? { cover: b.url } : {}) });
  // Reading only: what was heard («Слухати», `audio`) stands beside it, never in it (Max 2027-01-02).
  const mins = (es) => es.reduce((a, e) => a + (e.min || 0), 0);
  const sum = (es) => mins(es.filter((e) => !e.audio));
  const both = (es, bold = (x) => x) => {
    const heard = mins(es.filter((e) => e.audio));
    return [sum(es) || !heard ? bold(hm(sum(es))) : "", heard ? `аудіо ${hm(heard)}` : ""].filter(Boolean).join(" · ");
  };
  // When a hand entry was written, under its minutes, only on its own day (Max 2026-12-13, bot №26: «легко загубитися
  // чи я вже додав останню сесію»). The reader's own entries (`auto`) have no such time.
  const added = (e) => {
    if (e.auto || !e.at) return "";
    const d = new Date(e.at);
    return dayOf(d) === e.day ? `<small>${pad(d.getHours())}:${pad(d.getMinutes())}</small>` : "";
  };
  const newest = (x, y) => (y.day === x.day ? (y.at || 0) - (x.at || 0) : y.day < x.day ? -1 : 1);

  // The week's books with their time (the last read first), then «Читаю зараз» with nothing written this week.
  let tiles = [];
  function weekBooks() {
    const from = weekStart();
    const groups = new Map();
    for (const e of [...list()].filter((x) => x.day >= from && !x.audio).sort(newest)) {
      const k = keyOf(e);
      const g = groups.get(k) || groups.set(k, { k, e, min: 0 }).get(k);
      g.min += e.min || 0;
    }
    const out = [...groups.values()].map((g) => ({ ...bookOf(g.e), k: g.k, min: g.min }));
    for (const b of S()?.nowBooks?.() || []) {
      const k = `p:${b.path}`;
      if (!groups.has(k)) out.push({ path: b.path, title: b.title, author: (b.authors || [])[0] || "", cover: S().rcover(b), k, min: 0 });
    }
    return out.slice(0, 12);
  }
  // The block's line and row (the phone's block, the computer's card).
  // The week's time stands in the block's title, as the other blocks' counts do (Max 2026-12-13): «Щоденник · 3 год 25 хв».
  const weekMin = () => sum(list().filter((e) => e.day >= weekStart()));
  const title = () => (weekMin() ? `Щоденник · ${hm(weekMin())}` : "Щоденник");
  function inner() {
    tiles = weekBooks();
    const line = data === "fail" || weekMin() ? "" : `<p class="dy-line">${tiles.length ? "Цього тижня ще не записано" : "Записуйте, скільки читали: у Читалці чи ні."}</p>`;
    const tile = (b, i) => `<button type="button" class="hb-b dy-q" data-dy-tile="${i}" data-act="dy-tile">${b.cover}<span class="hb-t">${esc(b.title)}</span>${b.min ? `<span class="hb-s">${hm(b.min)}</span>` : `<span class="dy-qs">+ записати</span>`}</button>`;
    const other = `<button type="button" class="hb-b dy-q dy-other" data-act="dy-other"><span class="r-cover dy-plus">${PLUS}</span><span class="hb-t">${tiles.length ? "Інша книжка" : "Записати читання"}</span></button>`;
    return `${line}<div class="hb-row dy-row">${tiles.map(tile).join("")}${other}</div>`;
  }
  const allBtn = (cls) => `<button type="button" class="r-link r-want-fold" data-page="journey" data-act="${cls}-all-journey">Усі</button>`;
  function block() {
    ensure();
    if (data === null) return "";
    return `<section class="hb dy-block"><div class="r-sec-head"><h2>${title()}</h2>${allBtn("hb")}</div>${inner()}</section>`;
  }
  function card() {
    ensure();
    if (data === null) return "";
    return `<section class="dk-card dy-card"><div class="dk-ch"><h2>${title()}</h2>${allBtn("dk")}</div>${inner()}</section>`;
  }

  // ---------- «Записати читання» ----------
  // rec: { id (an entry changed), book, min, day, pick (covers to choose from on top), find (the search), q }
  let rec = null;
  let found = null; // the catalog's answer for rec.q: { q, books } | { q, wait } | { q, error }
  let findTimer = 0;
  const lastMin = (b) => {
    const k = b ? keyOf(b) : "";
    const es = [...list()].filter((e) => !e.auto && !e.audio).sort(newest); // the reader's own times, not what the reader counted
    return (k && es.find((e) => keyOf(e) === k)?.min) || es[0]?.min || 30;
  };
  function open(book, opts = {}) {
    if (!book && !opts.pick) opts.find = true;
    rec = { id: "", book, min: lastMin(book), day: dayOf(), pick: false, find: false, q: "", ...opts };
    draw();
  }
  function edit(e) {
    rec = { id: e.id, book: bookOf(e), min: e.min, day: e.day, at: e.at, pick: false, find: false, q: "" };
    draw();
  }
  // The covers to choose from: the week's and «Читаю зараз», as the home's row.
  const choices = () => weekBooks();
  function dayOptions() {
    const days = Array.from({ length: 14 }, (_, i) => daysAgo(i));
    if (rec.day && !days.includes(rec.day)) days.push(rec.day);
    return days.map((d) => `<option value="${d}"${d === rec.day ? " selected" : ""}>${esc(dayName(d))}</option>`).join("");
  }
  function recHtml() {
    const b = rec.book;
    let top;
    if (rec.pick) {
      tiles = choices();
      const k = b ? keyOf(b) : "";
      top = `<div class="hb-row dy-pick">${tiles.map((x, i) => `<button type="button" class="hb-b dy-pb${x.k === k ? " on" : ""}" data-dy-pick="${i}">${x.cover}<span class="hb-t">${esc(x.title)}</span></button>`).join("")}
        <button type="button" class="hb-b dy-pb dy-other" data-act="dy-find"><span class="r-cover dy-plus">${LOUPE}</span><span class="hb-t">Інша книжка</span></button></div>`;
    } else top = `<div class="dy-book">${b.cover}<span class="dy-rt"><b>${esc(b.title)}</b><small>${esc(b.author)}</small></span><button type="button" class="r-link" data-act="dy-find">Змінити</button></div>`;
    return `<div class="dy-rec">${top}${b && !rec.pick ? doneHtml(b) : ""}
      <div class="dy-one"><div class="dy-st"><button type="button" data-dy-step="-1" aria-label="Менше"><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 9h12"/></svg></button><label class="dy-stv">${minInput(rec.min)}</label><button type="button" data-dy-step="1" aria-label="Більше"><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 9h12M9 3v12"/></svg></button></div>
        <label class="dy-chip dy-dd"><span id="dy-dayt">${esc(dayName(rec.day))}</span>${DOWN}<select id="dy-day" aria-label="Коли">${dayOptions()}</select></label></div>
      <div class="dy-go">${rec.id ? `<button type="button" class="r-link dy-del" data-act="dy-delete">Видалити</button>` : ""}<button type="button" class="r-pill" data-act="dy-save"${b ? "" : " disabled"}>${rec.id ? "Зберегти" : "Записати"}</button></div></div>`;
  }
  // What is written for the book (Max 2026-12-13: the tile says ~4 h, the sheet should too): the week's time in one
  // line, its days as small bars beside it (Max: «ін лайн»), no labels, from its first entry of the last 4 weeks (at least a week) to today.
  function doneHtml(b) {
    const k = keyOf(b);
    const mine = list().filter((e) => keyOf(e) === k && e.id !== rec.id && e.day >= daysAgo(27));
    const week = mine.filter((e) => e.day >= weekStart());
    if (!week.length) return "";
    const first = mine.reduce((a, e) => (e.day < a ? e.day : a), dayOf());
    const n = Math.max(7, Math.round((asDate(dayOf()) - asDate(first)) / DAY) + 1);
    const per = Array.from({ length: n }, (_, i) => sum(mine.filter((e) => e.day === daysAgo(n - 1 - i))));
    const top = Math.max(30, ...per);
    const bars = per.map((v, i) => `<i class="${i === n - 1 ? "now" : ""}" style="height:${v ? Math.round((v / top) * 16) + 2 : 1}px"></i>`).join("");
    return `<p class="dy-done"><span>Цього тижня: ${hm(sum(week))}</span><span class="dy-spark" aria-hidden="true">${bars}</span></p>`;
  }
  // The search: one's books by title or author, the catalog's, and the words themselves as a title.
  function findHtml() {
    const q = rec.q.trim();
    const n = (s) => String(s || "").toLowerCase().replace(/ʼ|’|'/g, "");
    const words = n(q).split(/\s+/).filter(Boolean);
    const own = q ? (S()?.books() || []).filter((b) => !b.aside && words.every((w) => n(`${b.title} ${(b.authors || []).join(" ")}`).includes(w))).slice(0, 5) : [];
    const ownKeys = new Set(own.map((b) => n(b.title).split(/[.:(]/)[0].trim()));
    const cat = found?.q === q && found.books ? found.books.filter((b) => !ownKeys.has(n(b.title).split(/[.:(]/)[0].trim())).slice(0, 6) : [];
    found_rows = [...own.map((b) => ({ path: b.path, title: b.title, author: (b.authors || [])[0] || "", cover: S().rcover(b) })), ...cat.map((b) => ({ title: b.title, author: b.author || "", href: b.href || "", url: b.cover || "", cover: S().rcover({ title: b.title, authors: [b.author || ""] }, b.cover || null) }))];
    const row = (x, i, cap) => `<button type="button" class="dy-frow" data-dy-found="${i}">${x.cover}<span class="dy-rt"><b>${esc(x.title)}</b><small>${esc(cap || x.author)}</small></span></button>`;
    const ownRows = found_rows.slice(0, own.length).map((x, i) => row(x, i)).join("");
    const catRows = found_rows.slice(own.length).map((x, i) => row(x, own.length + i)).join("");
    const wait = q.length >= 2 && found?.q === q && found.wait;
    let body = "";
    if (!q) {
      tiles = choices();
      body = tiles.length ? `<p class="rs-cap">Нещодавні</p><div class="hb-row dy-pick">${tiles.map((x, i) => `<button type="button" class="hb-b dy-pb" data-dy-pick="${i}">${x.cover}<span class="hb-t">${esc(x.title)}</span></button>`).join("")}</div>` : "";
    } else {
      body = `${ownRows ? `<p class="rs-cap">Мої книжки</p>${ownRows}` : ""}${catRows ? `<p class="rs-cap">Каталог Chytai</p>${catRows}` : wait ? `<p class="dy-none"><span class="spinner"></span></p>` : ""}
        <button type="button" class="dy-frow dy-free" data-act="dy-title"><span class="r-cover dy-plus">${PLUS}</span><span class="dy-rt"><b>«${esc(q)}»</b><small>Записати як назву</small></span></button>`;
    }
    return `<div class="dy-rec"><label class="dy-search">${LOUPE}<input id="dy-q" type="search" placeholder="Назва чи автор" autocomplete="off" enterkeyhint="search" value="${esc(rec.q)}" /></label>${body}</div>`;
  }
  let found_rows = [];
  function askCatalog() {
    clearTimeout(findTimer);
    const q = rec.q.trim();
    if (q.length < 2 || found?.q === q || !window.reader.catalogFind) return;
    findTimer = setTimeout(() => {
      if (!rec || rec.q.trim() !== q) return;
      found = { q, wait: true };
      window.reader.catalogFind(q)
        .then((d) => (found = { q, books: d.books || [] }))
        .catch(() => (found = { q, error: true }))
        .finally(() => rec?.find && rec.q.trim() === q && drawBody());
    }, 250);
  }
  function drawBody() {
    const f = document.activeElement?.id === "dy-q";
    $("#rs-body").innerHTML = rec.find ? findHtml() : recHtml();
    if (rec.find) {
      const i = $("#dy-q");
      if (f || !rec.q) i.focus({ preventScroll: true }), i.setSelectionRange(i.value.length, i.value.length);
    }
  }
  function draw() {
    const d = $("#r-sheet");
    d.classList.add("dy-sheet");
    $("#rs-title").textContent = rec.find ? "Що читали?" : rec.id ? "Змінити запис" : "Записати читання";
    drawBody();
    if (!d.open) d.showModal();
  }
  $("#r-sheet").addEventListener("close", () => {
    $("#r-sheet").classList.remove("dy-sheet");
    rec = null;
  });
  // «− 25 хв +» (Max 2026-12-14): a step of 5 min up to 90, then 15 up to 2 hours, then 30; from 2 hours the
  // number reads «2 год 30 хв» (plain minutes while one types in it).
  const STEPS = [...Array.from({ length: 18 }, (_, i) => (i + 1) * 5), 105, ...Array.from({ length: 45 }, (_, i) => 120 + i * 30)];
  const stepMin = (m, up) => (up ? STEPS.find((s) => s > m) ?? 1440 : [...STEPS].reverse().find((s) => s < m) ?? 5);
  const minParts = (m) => (m < 120 ? [String(m), "хв"] : m % 60 ? [`${Math.floor(m / 60)} год ${m % 60}`, "хв"] : [String(m / 60), "год"]);
  const minWidth = (v) => `${Math.max(3.2, v.length + 0.4)}ch`;
  const minInput = (m) => { const [v, u] = minParts(m); return `<input id="dy-min" inputmode="numeric" enterkeyhint="done" value="${v}" style="width:${minWidth(v)}" aria-label="Скільки читали" /><span class="dy-u">${u}</span>`; };
  function minShow(m, plain) {
    const i = $("#dy-min");
    if (!i) return;
    const [v, u] = plain ? [String(m), "хв"] : minParts(m);
    i.value = v;
    i.style.width = minWidth(v);
    const s = i.parentNode.querySelector(".dy-u");
    if (s) s.textContent = u;
  }
  const parseMin = (s, unit) => {
    const h = String(s).match(/(\d+)\s*год\D*(\d+)?/);
    if (h) return +h[1] * 60 + (+h[2] || 0);
    const v = parseInt(String(s).replace(/\D/g, ""), 10);
    return Number.isFinite(v) ? (unit === "год" ? v * 60 : v) : NaN;
  };
  const minNow = () => {
    const i = $("#dy-min");
    const v = i ? parseMin(i.value, document.activeElement === i ? "хв" : i.parentNode.querySelector(".dy-u")?.textContent) : NaN;
    return Number.isFinite(v) && v > 0 ? Math.min(1440, Math.max(1, v)) : rec.min;
  };
  $("#rs-body").addEventListener("focusin", (e) => rec && e.target.id === "dy-min" && minShow(minNow(), true));
  $("#rs-body").addEventListener("focusout", (e) => rec && e.target.id === "dy-min" && minShow((rec.min = minNow())));
  function choose(b) {
    rec.book = b;
    rec.find = false;
    rec.pick = false;
    rec.q = "";
    if (!rec.id) rec.min = lastMin(b);
    draw();
  }
  $("#rs-body").addEventListener("input", (e) => {
    if (!rec || e.target.id !== "dy-q") return;
    rec.q = e.target.value;
    askCatalog();
    drawBody();
  });
  $("#rs-body").addEventListener("change", (e) => {
    if (!rec) return;
    if (e.target.id === "dy-day") (rec.day = e.target.value), ($("#dy-dayt").textContent = dayName(rec.day));
    if (e.target.id === "dy-min") (rec.min = minNow()), minShow(rec.min, document.activeElement === e.target);
  });
  $("#rs-body").addEventListener("keydown", (e) => {
    if (!rec || e.key !== "Enter") return;
    if (e.target.id === "dy-min") e.preventDefault(), e.target.blur();
    if (e.target.id === "dy-q" && rec.q.trim()) e.preventDefault(), choose({ title: rec.q.trim(), author: "", cover: S().rcover({ title: rec.q.trim(), authors: [""] }, null) });
  });
  $("#rs-body").addEventListener("click", (e) => {
    if (!rec || !e.target.closest(".dy-rec")) return;
    const step = e.target.closest("[data-dy-step]");
    if (step) {
      const m = minNow();
      const up = step.dataset.dyStep === "1";
      rec.min = stepMin(m, up);
      minShow(rec.min);
      return;
    }
    const pick = e.target.closest("[data-dy-pick]");
    if (pick) {
      const x = tiles[+pick.dataset.dyPick];
      if (!x) return;
      if (rec.find) return choose(x);
      rec.book = x;
      if (!rec.id) rec.min = lastMin(x);
      rec.day = $("#dy-day")?.value || rec.day;
      return drawBody();
    }
    const f = e.target.closest("[data-dy-found]");
    if (f) return found_rows[+f.dataset.dyFound] && choose(found_rows[+f.dataset.dyFound]);
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "dy-find") {
      rec.day = $("#dy-day")?.value || rec.day;
      rec.min = minNow();
      rec.find = true;
      rec.q = "";
      return draw();
    }
    if (act === "dy-title") return choose({ title: rec.q.trim(), author: "", cover: S().rcover({ title: rec.q.trim(), authors: [""] }, null) });
    if (act === "dy-save") return save();
    if (act === "dy-delete") return drop(rec.id, true);
  });

  async function save() {
    if (!rec?.book) return;
    rec.min = minNow();
    rec.day = $("#dy-day")?.value || rec.day;
    const was = rec.id ? list().find((x) => x.id === rec.id) : null;
    const entry = { id: rec.id || newId(), day: rec.day, min: rec.min, ...pickOf(rec.book), at: was?.at || Date.now(), ...(was?.audio ? { audio: true } : {}) };
    // The notice is one short line (bot №10, 2026-12-16: a long title wrapped it into a blob): the title before its subtitle.
    const title = String(rec.book.title || "").match(/^(.{8,}?)[.:]\s/)?.[1] || rec.book.title;
    if (!Array.isArray(data)) data = [];
    data = [...data.filter((x) => x.id !== entry.id), entry];
    $("#r-sheet").close();
    redraw();
    if (was) window.showNotice?.("Запис змінено.", false);
    else {
      window.showNotice?.(`Записано: ${hm(entry.min)}, «${title}».`, false);
      const undo = document.createElement("button");
      undo.className = "link notice-link";
      undo.textContent = "Скасувати";
      undo.dataset.act = "dy-undo";
      undo.onclick = () => ($("#notice").classList.add("hidden"), drop(entry.id));
      $("#notice").append(undo);
    }
    try {
      await window.reader.diaryPut(entry);
    } catch (err) {
      data = was ? data.map((x) => (x.id === entry.id ? was : x)) : data.filter((x) => x.id !== entry.id);
      redraw();
      window.showNotice?.(err?.message && !(err instanceof TypeError) ? err.message : "Не вийшло записати.", false);
    }
  }
  async function drop(id, fromSheet = false) {
    const was = list().find((x) => x.id === id);
    if (!was) return;
    data = list().filter((x) => x.id !== id);
    if (fromSheet) $("#r-sheet").close(), window.showNotice?.("Запис видалено.", false);
    redraw();
    try {
      await window.reader.diaryDelete(id);
    } catch {
      data = [...list(), was];
      redraw();
      window.showNotice?.("Не вийшло видалити.", false);
    }
  }

  // Entries of one book in a row on a day are one row with their time in all (Max 2026-12-23, bot №11); a tap shows
  // each of them under it, and there each opens as before.
  const openRuns = new Set();
  const runKey = (r) => `${r[0].day}|${keyOf(r[0])}|${r[r.length - 1].id}`;
  function runs(es) {
    const out = [];
    for (const e of es) {
      const last = out[out.length - 1];
      if (last && keyOf(last[0]) === keyOf(e) && !last[0].audio === !e.audio) last.push(e);
      else out.push([e]);
    }
    return out;
  }
  function runRow(r) {
    const b = bookOf(r[0]);
    const k = runKey(r);
    return `<button type="button" class="dy-erow" data-dy-run="${esc(k)}" data-act="dy-run" aria-expanded="${openRuns.has(k)}">${b.cover}<span class="dy-rt"><b>${esc(b.title)}</b>${b.author ? `<small>${esc(b.author)}</small>` : ""}</span><span class="dy-mt">${hm(mins(r))}<small>${r[0].audio ? "аудіо · " : ""}${num(r.length)} ${plural(r.length, "запис", "записи", "записів")}</small></span></button>`;
  }

  // An entry under its folded row: the book is named above, so only when it was written and its minutes (Max 2026-12-25).
  function wrote(e) {
    if (e.audio) return "аудіо";
    if (e.auto) return "у Читалці";
    if (!e.at) return "запис";
    const d = new Date(e.at);
    return dayOf(d) === e.day ? `записано о ${pad(d.getHours())}:${pad(d.getMinutes())}` : `записано ${d.toLocaleDateString("uk-UA", { day: "numeric", month: "long" })}`;
  }
  const innerRow = (e) => `<button type="button" class="dy-erow dy-in" data-dy-entry="${esc(e.id)}" data-act="dy-entry"><span class="dy-rt"><small>${wrote(e)}</small></span><span class="dy-mt">${hm(e.min)}</span></button>`;
  // Only the rows under the tapped one change: redrawing the page blinked every cover (Max 2026-12-25).
  function toggleRun(btn) {
    const k = btn.dataset.dyRun;
    const open = !openRuns.has(k);
    btn.setAttribute("aria-expanded", open);
    if (!open) {
      openRuns.delete(k);
      while (btn.nextElementSibling?.classList.contains("dy-in")) btn.nextElementSibling.remove();
      return;
    }
    openRuns.add(k);
    const r = runs(list().filter((e) => e.day === k.slice(0, 10)).sort(newest)).find((x) => runKey(x) === k);
    if (r) btn.insertAdjacentHTML("afterend", r.map(innerRow).join(""));
  }

  // ---------- The page ----------
  function enter() {
    wk = 0;
    load();
    window.reader.journey?.().then((j) => ((journey = j || journey), where() === "journey" && S()?.render()));
  }
  function html() {
    ensure();
    if (data === null) return `<section class="dy-page"><p class="r-empty"><span class="spinner"></span></p></section>`;
    const es = list();
    const now = new Date();
    const mKey = dayOf(now).slice(0, 7);
    const month = es.filter((e) => e.day.startsWith(mKey));
    const nBooks = (xs) => new Set(xs.map(keyOf)).size;
    const add = `<button type="button" class="r-pill-line dy-dadd" data-act="dy-add">+ Записати</button>`;
    let h = `<section class="dy-page"><div class="dy-ph"><h1 class="r-jh">Щоденник</h1>${add}</div>`;
    if (month.length) h += `<p class="r-jsince">${MONTHS[now.getMonth()]} · ${both(month)} · ${books(nBooks(month))}</p>`;
    if (!es.length) {
      h += data === "fail" ? `<p class="r-empty">Без мережі щоденника не показати.</p>` : `<p class="r-empty dy-empty">Записуйте, скільки читали: у Читалці чи ні.</p><p><button type="button" class="r-pill" data-act="dy-add">Записати читання</button></p>`;
    } else {
      // A week, Monday to Sunday, the days ahead blank: this one, or an earlier one by ‹ › or a swipe (Max 2026-12-14:
      // on a Monday «Цей тиждень» is empty, «свайпнути на попередній тиждень»). A day's bar scrolls to its entries.
      const weeks = weeksBack(es);
      wk = Math.min(wk, weeks);
      const from = weekFrom(wk);
      const days = Array.from({ length: 7 }, (_, i) => dayOf(new Date(asDate(from).getTime() + i * DAY)));
      const week = es.filter((e) => e.day >= from && e.day <= days[6]);
      const per = days.map((d) => sum(es.filter((e) => e.day === d)));
      // One scale for every week (Max 2026-12-14: the bars jumped in height between weeks): the longest day of all.
      const top = Math.max(60, ...per, ...[...es.reduce((m, e) => m.set(e.day, (m.get(e.day) || 0) + sum([e])), new Map()).values()]);
      const today = dayOf();
      const bars = days.map((d, i) => {
        const v = per[i];
        const lab = v ? (v >= 60 ? `${Math.floor(v / 60)}:${pad(v % 60)}` : `${v}`) : "";
        return `<span class="dy-bar${d === today ? " now" : ""}${d > today ? " ahead" : ""}"${v ? ` data-dy-day="${d}" role="button"` : ""}><em>${lab}</em><i style="height:${Math.round((v / top) * 70) + 2}px"></i><small>${WD[asDate(d).getDay()]} ${asDate(d).getDate()}</small></span>`;
      }).join("");
      const ARROW = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
      const nav = weeks ? `<span class="dy-wnav"><button type="button" data-act="dy-wprev" aria-label="Попередній тиждень"${wk >= weeks ? " disabled" : ""}>${ARROW("m14 6-6 6 6 6")}</button><button type="button" data-act="dy-wnext" aria-label="Наступний тиждень"${wk ? "" : " disabled"}>${ARROW("m10 6 6 6-6 6")}</button></span>` : "";
      const none = wk ? "Нічого не записано." : "Поки нічого.";
      h += `<section class="dy-week${slide ? ` dy-in-${slide}` : ""}"><div class="r-sec-head plain"><h2>${esc(weekName(wk, from, days[6]))}</h2>${nav}</div>${week.length ? `<p class="r-jw-line">${both(week, (x) => `<b>${x}</b>`)} · ${books(nBooks(week))}</p>` : `<p class="r-jw-line">${none}</p>`}<div class="dy-bars">${bars}</div></section>`;
      slide = "";
      // The days, the newest first; a row opens its entry.
      const byDay = new Map();
      for (const e of [...es].sort(newest)) (byDay.get(e.day) || byDay.set(e.day, []).get(e.day)).push(e);
      const dayList = [...byDay.keys()];
      h += dayList.slice(0, shownDays).map((d) => `<div class="dy-g" data-dy-g="${d}"><div class="dy-gh"><b>${esc(dayName(d))}</b><span>${both(byDay.get(d))}</span></div>${runs(byDay.get(d)).map((r) => (r.length > 1 ? runRow(r) : "") + (r.length > 1 ? (openRuns.has(runKey(r)) ? r.map(innerRow).join("") : "") : r.map((e) => {
        const b = bookOf(e);
        return `<button type="button" class="dy-erow" data-dy-entry="${esc(e.id)}" data-act="dy-entry">${b.cover}<span class="dy-rt"><b>${esc(b.title)}</b>${b.author || e.auto || e.audio ? `<small>${esc([b.author, e.audio ? "аудіо" : e.auto ? "у Читалці" : ""].filter(Boolean).join(" · "))}</small>` : ""}</span><span class="dy-mt">${hm(e.min)}${added(e)}</span></button>`;
      }).join(""))).join("")}</div>`).join("");
      if (dayList.length > shownDays) h += `<p class="dy-more"><button type="button" class="r-link" data-act="dy-earlier">Раніше</button></p>`;
    }
    // What the reader counts itself, this month (Max 2026-12-13: «лишити числа внизу щоденника», no minutes).
    const m = journey?.months?.find((x) => x.month === mKey);
    if (m && (m.explains || m.notes || m.finished?.length || m.pages)) {
      const tile = (v, t) => `<span class="dk-num"><b>${num(v)}</b><small>${t}</small></span>`;
      h += `<section class="dy-auto"><div class="r-sec-head plain"><h2>Читалка рахує сама</h2></div><div class="dk-nums">${tile(m.explains, plural(m.explains, "пояснення", "пояснення", "пояснень"))}${tile(m.notes, plural(m.notes, "нотатка", "нотатки", "нотаток"))}${tile(m.finished?.length || 0, "прочитано")}${tile(m.pages, plural(m.pages, "сторінка", "сторінки", "сторінок"))}</div><p class="dy-hint">За ${MONTHS[now.getMonth()].toLowerCase()}.</p></section>`;
    }
    return h + pastHtml() + `</section>`;
  }
  // The weeks: 0 = this one; as far back as the first entry's week.
  let wk = 0;
  let slide = ""; // the week drawn next slides in from: "l" (an earlier one) or "r"
  const weekFrom = (n) => dayOf(new Date(asDate(weekStart()).getTime() - n * 7 * DAY));
  const weeksBack = (es) => {
    const first = es.reduce((a, e) => (e.day < a ? e.day : a), dayOf());
    return Math.max(0, Math.ceil(Math.round((asDate(weekStart()) - asDate(first)) / DAY) / 7));
  };
  function weekName(n, from, to) {
    if (n === 0) return "Цей тиждень";
    if (n === 1) return "Минулий тиждень";
    const a = asDate(from);
    const b = asDate(to);
    const m = (d) => d.toLocaleDateString("uk-UA", { day: "numeric", month: "long" });
    return a.getMonth() === b.getMonth() ? `${a.getDate()}–${m(b)}` : `${m(a)} – ${m(b)}`;
  }
  function toWeek(d) {
    const n = Math.max(0, Math.min(weeksBack(list()), wk + d));
    if (n === wk) return;
    slide = d > 0 ? "l" : "r";
    wk = n;
    S()?.render();
  }
  // A swipe across the week: to the right = the week before, as a calendar's.
  let touch = null;
  document.addEventListener("touchstart", (e) => {
    const w = e.target.closest?.(".dy-week");
    touch = w && where() === "journey" && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (!touch) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.x;
    const dy = t.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) toWeek(dx > 0 ? 1 : -1), window.ReadingTime?.count("dy-week-swipe");
  }, { passive: true });
  // ← → on a computer, when no field or dialog has them.
  document.addEventListener("keydown", (e) => {
    if (where() !== "journey" || !["ArrowLeft", "ArrowRight"].includes(e.key) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector("dialog[open]") || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
    if (!$("#home-body .dy-week") || document.body.classList.contains("reading")) return;
    toWeek(e.key === "ArrowLeft" ? 1 : -1);
  });

  // «По місяцях» and «Книжки» of the old «Статистика» (Max 2026-11-19; back under the diary, Max 2026-12-13): the
  // books read each month as covers, and every book read or asked about with its explanations. No minutes.
  function pastHtml() {
    const j = journey;
    const Sh = S();
    if (!j?.months || !Sh) return "";
    const all = [...Sh.books(), ...(Sh.free?.() || [])];
    const byPath = new Map(all.map((b) => [b.path, b]));
    const touched = (b) => Sh.touched?.(b) || 0;
    const by = (b) => (b.authors || []).slice(0, 2).join(", ") + ((b.authors || []).length > 2 ? "…" : "");
    const stat = (name) => j.books?.[name] || { explains: 0, translations: 0, notes: 0, finishedAt: 0 };
    const asked = (x) => (x.explains || 0) + (x.translations || 0);
    const count = (n, one, few, many) => (n ? `${num(n)} ${plural(n, one, few, many)}` : "");
    let h = "";
    const months = j.months.filter((m) => m.explains || m.notes || [...(m.finished || []), ...(m.read || [])].some((p) => byPath.has(p)));
    if (months.length) {
      h += `<section class="r-jmonths">${Sh.head("По місяцях", "", false)}${months.map((m) => {
        const [y, mm] = m.month.split("-").map(Number);
        const done = new Set(m.finished || []);
        const fin = [...new Set([...(m.finished || []), ...(m.read || [])])].map((p) => byPath.get(p)).filter(Boolean).sort((x, z) => touched(z) - touched(x));
        const finished = fin.filter((b) => done.has(b.path)).length;
        const bits = [count(fin.length, "книжка", "книжки", "книжок"), finished ? `${finished} прочитано` : "", count(m.explains, "пояснення", "пояснення", "пояснень"), count(m.notes, "нотатка", "нотатки", "нотаток")].filter(Boolean);
        return `<div class="r-jm"><h3>${MONTHS[mm - 1]}${y !== new Date().getFullYear() ? ` ${y}` : ""}</h3><p>${bits.join(" · ")}</p>
          ${fin.length ? `<div class="r-jm-covers">${fin.map((b) => `<button class="r-jm-c" data-open="${esc(b.path)}" title="${esc(b.title)}">${Sh.rcover(b)}</button>`).join("")}</div>` : ""}</div>`;
      }).join("")}</section>`;
    }
    const rows = all.filter((b, i, a) => a.findIndex((x) => x.path === b.path) === i && (b.finished || asked(stat(b.path)) || stat(b.path).notes || (b.paper ? b.openedAt : b.pct >= 1)))
      .sort((x, z) => asked(stat(z.path)) - asked(stat(x.path)) || stat(z.path).notes - stat(x.path).notes || (stat(z.path).finishedAt || touched(z)) - (stat(x.path).finishedAt || touched(x)));
    const top = Math.max(1, ...rows.map((b) => asked(stat(b.path))));
    if (rows.length) {
      h += `<section class="r-jbooks">${Sh.head(`Книжки · ${rows.length}`, "", false)}${rows.map((b) => {
        const s = stat(b.path);
        const at = b.finished ? `прочитано${s.finishedAt ? ` ${Sh.when(s.finishedAt)}` : ""}` : b.paper ? (b.page ? `стор. ${b.page}` : "паперова") : b.pct > 0 ? `${b.pct}%` : "";
        const counts = [count(s.explains, "пояснення", "пояснення", "пояснень"), count(s.translations, "переклад", "переклади", "перекладів"), count(s.notes, "нотатка", "нотатки", "нотаток")].filter(Boolean).join(" · ");
        return `<button class="r-jb" data-open="${esc(b.path)}">${Sh.rcover(b)}<span class="r-jb-t"><b>${esc(b.title)}</b><span class="r-jb-a">${esc([by(b), at].filter(Boolean).join(" · "))}</span>
          ${asked(s) ? `<span class="r-jb-bar"><i style="width:${Math.max(2, Math.round((100 * asked(s)) / top))}%"></i></span>` : ""}${counts ? `<span class="r-jb-n">${counts}</span>` : ""}</span></button>`;
      }).join("")}</section>`;
    }
    return h;
  }
  // Taps anywhere in the shell: the home's covers, «Інша книжка», the page's «+» and rows.
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-act^='dy-'], [data-dy-tile], [data-dy-entry]");
    if (!t || t.closest("#rs-body") || !t.closest("#shell")) return;
    const act = t.dataset.act;
    if (t.dataset.dyTile != null) {
      const b = tiles[+t.dataset.dyTile];
      return b && open(b);
    }
    if (t.dataset.dyEntry != null) {
      const x = list().find((y) => y.id === t.dataset.dyEntry);
      return x && edit(x);
    }
    if (t.dataset.dyRun != null) return toggleRun(t);
    if (act === "dy-other") return open(null);
    if (act === "dy-add") {
      const c = choices();
      return c.length ? open(c[0], { pick: true }) : open(null);
    }
    if (act === "dy-earlier") return (shownDays += 30), S()?.render();
    if (act === "dy-wprev") return toWeek(1);
    if (act === "dy-wnext") return toWeek(-1);
  });
  // A day's bar: its entries in the list under the week (more days drawn when it is further down).
  document.addEventListener("click", (e) => {
    const bar = e.target.closest?.("#home-body [data-dy-day]");
    if (!bar) return;
    const d = bar.dataset.dyDay;
    const go = () => $(`#home-body [data-dy-g="${d}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    if ($(`#home-body [data-dy-g="${d}"]`)) return go();
    const n = new Set(list().filter((x) => x.day >= d).map((x) => x.day)).size;
    shownDays = Math.max(shownDays, n + 1);
    S()?.render();
    requestAnimationFrame(go);
  });

  window.Diary = { kept, waiting: () => data === null, block, card, html, enter, open };
})();

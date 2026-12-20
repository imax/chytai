// What earlier readers of a book had explained (Max 2026-12-02, server/readers.js): «Імена й поняття» (the index; was «Покажчик» until Max renamed it 2026-12-02) and «Ще почитати» as rows
// of the book's «Нотатки» panel (each a sheet, `part`; in the e-book's «⋯» until 2026-12-05, a paper book's «⋯» still). The passages others asked about, tinted in the text with a card
// «Читачі вже питали тут», were taken out the same day (Max: «Не зайшло мені»): don't bring them back.
// Only what comes before the reader's place: the server cuts the index and the books there.
window.Readers = (() => {
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ESC[c]);
  const flat = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f\u00ad]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();

  let book = null; // the e-book open in the reader, by path
  const kept = new Map(); // book path -> the server's answer for «Про книжку»
  const ui = new Map(); // book path -> { q, all }

  // ---------- «Про книжку» ----------
  const placeLabel = (p) => {
    if (p.p) return String(p.p);
    let c = p.c || "";
    if (!c && p.h && book) {
      try {
        c = chapterTitle(p.h) || "";
      } catch {}
    }
    const m = /^(?:розділ|глава|частина|chapter|part)\s+(\S+)$/i.exec(c);
    if (m) c = m[1];
    return c.length > 14 ? `${c.slice(0, 13)}…` : c;
  };
  // A part's number for a place in another part than its entry's heading («ч. 2, V»).
  const ORD = ["перш", "друг", "трет", "четверт", "п[’'ʼ]?ят", "шост", "сьом", "восьм", "дев[’'ʼ]?ят", "десят"];
  const partNo = (pt) => {
    const w = String(pt || "").toLowerCase().split(/\s+/).pop() || "";
    const i = ORD.findIndex((o) => new RegExp(`^${o}`).test(w));
    return i >= 0 ? String(i + 1) : /^[\divxlc]+\.?$/.test(w) ? w.replace(".", "").toUpperCase() : "";
  };
  const heading = (p) => [p?.pt, p?.c].filter(Boolean).join(" · ");
  // An entry's first place to the letter (Max 2026-12-05: pages only where the exact place is known): the server's
  // words there (`q`) found in the chapter itself (PhoneRead.spot) → a CFI and the page it is on. A guess by the
  // share of the book (`pct`) landed pages off. null = not found: no page.
  const spots = new Map(); // `${path}|${h}|${q}` -> { cfi, page } | null
  const spotKey = (path, p) => `${path}|${p.h}|${p.q}`;
  let spotting = false;
  async function spotAll(path, places) {
    if (spotting) return;
    spotting = true;
    try {
      for (const p of places) {
        const k = spotKey(path, p);
        if (spots.has(k)) continue;
        if (path !== book) return;
        spots.set(k, (await window.PhoneRead?.spot?.(p.h, p.q).catch(() => null)) || null);
      }
    } finally {
      spotting = false;
    }
    if (path === book) window.PhoneRead?.tocFollow?.(true);
  }
  function rowsHtml(path, index, inBook, order = "", find = null) {
    const u = ui.get(path) || {};
    const q = flat(find ?? u.q);
    // Its own sheet now (Max 2026-12-02: «немає сенсу їх ужимати»): the whole index, no «Усі N».
    // Words that start with what was typed, the name's first (Max 2026-12-05: «Ант» found «Смолич» by «фантаст»).
    const starts = (s) => q.split(" ").every((w) => ` ${flat(s)}`.includes(` ${w}`));
    let list = q ? [...index.filter((e) => starts(e.name)), ...index.filter((e) => !starts(e.name) && starts(e.line))] : index;
    // The book's search in «Зміст» shows a few names above the text's matches.
    if (find != null) list = list.slice(0, 6);
    // In the book's order (Max 2026-12-05, the text's build): under the chapter where each first comes up; else А–Я.
    const text = order === "text";
    const want = [];
    let letter = "";
    let html = "";
    for (const e of list) {
      const i = index.indexOf(e);
      const l = text ? heading(e.at[0]) : (e.name.replace(/^[«"„(]/, "")[0] || "").toUpperCase();
      if (l && l !== letter && !q) (html += `<p class="rd-l">${esc(l)}</p>`), (letter = l);
      const head = e.at[0]?.pt || "";
      const label = (p) => {
        // Pages, as an index at the back of a book (Max 2026-12-05: «номер сторінок замість розділу»), once the
        // book's pages are counted; till then the chapter.
        // Only the page where it first comes up (Max 2026-12-05: «Там де вперше зʼявилася»), never the chapter: the
        // group's heading names that. Blank till the pages are counted; the panel is drawn again then.
        // The text's places carry `pct` (forReader dropped it until 2026-12-05: no pages on a phone); the explanations' a CFI.
        // Only an exact place (`x`, the name found in the text) gets a page (Max 2026-12-05: a piece's start gave
        // «1» and «2» for half a book; «краще без них чим так»).
        if (text) {
          if (p.cfi) return String(window.PhoneRead?.pageOf?.(p.cfi)?.page || "");
          if (!p.x || !p.q || !inBook) return "";
          const k = spotKey(path, p);
          if (!spots.has(k)) want.push(p);
          return String(spots.get(k)?.page || "");
        }
        // A part's own opening (its title, an epigraph) has no chapter: «ч. 1».
        if (text && !p.c && p.pt) return partNo(p.pt) ? `ч. ${partNo(p.pt)}` : "";
        const t = placeLabel(p);
        const n = text && t && p.pt && p.pt !== head ? partNo(p.pt) : "";
        return n ? `ч. ${n}, ${t}` : t;
      };
      const at = (text ? e.at.slice(0, 1) : e.at).map((p, j) => ({ p, j, t: label(p) })).filter((x, k, all) => x.t && all.findIndex((y) => y.t === x.t) === k);
      const places = at.slice(0, 4).map((x) => (inBook && (x.p.cfi || x.p.h) ? `<button type="button" class="rd-go" data-rd-go="${i}:${x.j}" data-act="rd-go">${esc(x.t)}</button>` : `<span>${esc(x.t)}</span>`)).join(", ") + (at.length > 4 ? "…" : "");
      html += `<div class="rd-ix"><span><b>${esc(e.name)}</b> <span class="rd-w">${esc(e.line)}</span></span><span class="rd-at">${places}</span></div>`;
    }
    if (q && !list.length) html = find != null ? "" : `<p class="rd-none">Нічого не знайшлося.</p>`;
    if (want.length && window.PhoneRead?.pageAt?.(0)) setTimeout(() => spotAll(path, want), 0);
    return html;
  }
  // What lies past the reader's place (Max, bot №19: «показувати все але заховати за блуром з попередженням»).
  // A trial of three ways (localStorage rd-variant): A = the whole list under one blur, B = what is read as now and
  // the rest under a blur, C = the rest chapter by chapter, each opened on its own.
  const OPEN = "chytai-rd-open";
  const opened = () => {
    try {
      return JSON.parse(localStorage.getItem(OPEN) || "{}");
    } catch {
      return {};
    }
  };
  const isOpen = (path, part = "*") => !!opened()[path]?.[part];
  function setOpen(path, part = "*") {
    const o = opened();
    (o[path] ??= {})[part] = 1;
    localStorage.setItem(OPEN, JSON.stringify(o));
  }
  const variant = () => localStorage.getItem("rd-variant") || "";
  const veil = (title, line, label = "Показати") => `<div class="rd-veil" role="group"><b>${esc(title)}</b><span>${esc(line)}</span><button type="button" class="r-pill" data-act="rd-show" data-rd-show="*">${esc(label)}</button></div>`;
  function laterHtml(b, d, inBook) {
    const v = variant();
    const later = d.later || [];
    const read = rowsHtml(b.path, d.index, inBook, d.order);
    if (!v || !later.length) return read;
    d.full = [...d.index, ...later];
    if (v === "A") {
      if (isOpen(b.path)) return read + `<p class="rd-here"><span>ви тут</span></p><div data-rd-src="later">${rowsHtml(b.path, later, inBook, d.order)}</div>`;
      return `<div class="rd-hide rd-hide-all">${veil("Тут уся книжка", "Можуть бути спойлери, не лише до місця, де ви зараз.", "Показати все")}<div class="rd-blur" aria-hidden="true" inert>${rowsHtml(b.path, d.full, false, d.order)}</div></div>`;
    }
    const here = `<p class="rd-here"><span>ви тут</span></p>`;
    if (v === "B") {
      if (isOpen(b.path)) return read + here + `<div data-rd-src="later">${rowsHtml(b.path, later, inBook, d.order)}</div>`;
      return read + here + `<div class="rd-hide">${veil("Далі в книжці", "Тут можуть бути спойлери.")}<div class="rd-blur" aria-hidden="true" inert>${rowsHtml(b.path, later, false, d.order)}</div></div>`;
    }
    // C: chapter by chapter, its heading in sight (the contents name them anyway), the names under a blur till tapped.
    const groups = [];
    for (const e of later) {
      const h = heading(e.at[0]) || "Далі";
      (groups.at(-1)?.h === h ? groups.at(-1).list : groups[groups.push({ h, list: [] }) - 1].list).push(e);
    }
    let html = read + here + `<p class="rd-warn">Далі можуть бути спойлери.</p>`;
    for (const g of groups) {
      const on = isOpen(b.path, g.h);
      const rows = rowsHtml(b.path, g.list, on && inBook, d.order).replace(/^<p class="rd-l">[\s\S]*?<\/p>/, "");
      html += `<p class="rd-l rd-lh">${esc(g.h)}${on ? "" : `<button type="button" class="rd-open" data-act="rd-show" data-rd-show="${esc(g.h)}">показати · ${g.list.length}</button>`}</p>`;
      html += on ? `<div data-rd-src="g${groups.indexOf(g)}">${rows}</div>` : `<div class="rd-blur rd-blur-c" aria-hidden="true" inert>${rows}</div>`;
      d[`g${groups.indexOf(g)}`] = g.list;
    }
    return html;
  }
  // The sections for a book (b: { path, paper }); "" when it has none or isn't loaded yet. kind: "index" / "more" = one.
  function about(b, { inBook = false, kind = "" } = {}) {
    const d = b && kept.get(b.path);
    if (!d || d.none) return "";
    inBook = inBook && b.path === book;
    let html = "";
    // A paper book's index being made, or one Opus doesn't know and no questions yet (Max 2026-12-04, variant В).
    // An e-book's index with nothing before the reader's place yet (Max 2026-12-05: «Слово» at 5%, in its introduction).
    if (kind === "index" && !d.index?.length && !(variant() && d.later?.length)) {
      const say = d.kind !== "paper" ? (d.total ? "Тут з’являться імена, коли дочитаєте до них." : "") : d.known === "building" ? "Готуємо… це хвилина-дві." : d.known === "none" ? "Цієї книжки ми не знаємо. Тут з’являться імена з ваших питань." : d.known === "failed" ? "Не вдалося. Спробуйте за годину." : d.total ? "Тут з’являться імена, коли дочитаєте до них." : "";
      return say ? `<section class="ab-sec rd-sec" data-rd-book="${esc(b.path)}"><h3>Імена й поняття</h3><p class="rd-none">${esc(say)}</p></section>` : "";
    }
    if ((d.index?.length || (variant() && d.later?.length)) && kind !== "more") {
      // A paper book: pages from one's questions, parts from what is known of the book.
      // No count line (Max, bot №26: «182 імена… праворуч…» went); the search behind a magnifier, so the sheet
      // opening puts no keyboard up (the field was its first focusable control: Android raised the keyboard).
      const u = ui.get(b.path) || {};
      const find = d.index.length > 8;
      html += `<section class="ab-sec rd-sec" data-rd-book="${esc(b.path)}"><h3 class="rd-h">Імена й поняття${find ? `<button type="button" class="rd-find" data-act="rd-find" aria-label="Пошук"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg></button>` : ""}</h3>
        ${find ? `<label class="rd-search"${u.q || u.find ? "" : " hidden"}><span aria-hidden="true">⌕</span><input type="search" class="rd-q" placeholder="Знайти ім’я, місце, слово" value="${esc(u.q || "")}"></label>` : ""}
        ${d.known === "building" ? `<p class="rd-line">Готуємо імена й поняття всієї книжки…</p>` : ""}
        <div class="rd-list">${laterHtml(b, d, inBook)}</div></section>`;
    }
    if (d.books?.length && kind !== "index") {
      // One book a row with why it is here (Max 2026-12-03: «одну книжку на рядок і пояснення чому вона тут»), as a
      // topic's «Можуть підійти» in «Нотатки» (scratch.js `aiBookHtml`); a drawn cover when the catalog has none.
      const title = (x) => x.title.replace(/:.*/, "");
      const row = (x, i) => `<div class="r-scr-book rd-row">
          <button type="button" class="r-scr-bc" data-rd-bk="${i}" data-act="rd-book" aria-label="${esc(title(x))}">${window.Shell.rcover({ title: title(x), authors: [x.cat?.author || x.author] }, x.cat?.cover || null)}</button>
          <span class="r-scr-bw"><button type="button" class="r-scr-bx" data-rd-bk="${i}" data-act="rd-book"><b>${esc(title(x))}</b>${x.cat?.author || x.author ? `<span class="r-scr-bm">${esc(x.cat?.author || x.author)}</span>` : ""}${x.why ? `<span class="r-scr-why">${esc(x.why)}</span>` : ""}</button></span></div>`;
      html += `<section class="ab-sec rd-sec" data-rd-book="${esc(b.path)}"><h3>Ще почитати</h3>
        <div class="rd-rows">${d.books.map(row).join("")}</div>
      </section>`;
    }
    return html;
  }
  // Asks the server (the place now when the book is open) and calls done when the answer changes what is shown.
  async function loadAbout(b, done) {
    if (!b?.path || !window.reader.readers) return;
    let at = "";
    if (b.path === book) {
      try {
        at = rendition?.currentLocation()?.start?.cfi || "";
      } catch {}
    }
    const d = await window.reader.readers(b.path, { at, page: b.paper ? b.page || 0 : 0 }).catch(() => null);
    if (!d) return;
    const was = JSON.stringify(kept.get(b.path) || null);
    kept.set(b.path, d);
    if (JSON.stringify(d) !== was) done?.();
    if (d.index?.length) window.ReadingTime?.count("readers-index");
  }

  document.addEventListener("input", (e) => {
    const input = e.target.closest?.(".rd-q");
    if (!input) return;
    const sec = input.closest("[data-rd-book]");
    const path = sec?.dataset.rdBook;
    const d = path && kept.get(path);
    if (!d) return;
    ui.set(path, { ...(ui.get(path) || {}), q: input.value });
    sec.querySelector(".rd-list").innerHTML = rowsHtml(path, d.index, path === book && !!sec.closest("#msheet, .pp, #rd-dialog"), d.order);
  });
  document.addEventListener("click", (e) => {
    const sec = e.target.closest?.("[data-rd-book]");
    if (!sec) return;
    const path = sec.dataset.rdBook;
    const d = kept.get(path);
    if (!d) return;
    const find = e.target.closest(".rd-find");
    if (find) {
      const box = sec.querySelector(".rd-search");
      if (!box) return;
      ui.set(path, { ...(ui.get(path) || {}), find: true });
      box.hidden = false;
      box.querySelector("input")?.focus();
      return;
    }
    const show = e.target.closest("[data-rd-show]");
    if (show) {
      setOpen(path, show.dataset.rdShow);
      window.Analytics?.event?.("readers-later", show.dataset.rdShow === "*" ? "all" : "part");
      sec.querySelector(".rd-list").innerHTML = laterHtml({ path }, d, path === book && !!sec.closest("#msheet, .pp, #rd-dialog"));
      return;
    }
    const go = e.target.closest("[data-rd-go]");
    if (go && path === book) {
      const [i, j] = go.dataset.rdGo.split(":").map(Number);
      const p = (d[go.closest("[data-rd-src]")?.dataset.rdSrc] || d.index)[i]?.at[j];
      if (!p) return;
      // «Назад» to where the reader was (Max 2026-12-05: «після навігації немає Назад»), as the contents do.
      if (typeof rememberReturn === "function" && document.querySelector("#btn-back")?.classList.contains("hidden")) rememberReturn();
      rendition?.display(p.cfi || spots.get(spotKey(path, p))?.cfi || (p.pct != null && window.PhoneRead?.cfiAt?.(p.pct)) || p.h);
      if (sec.closest("#rd-dialog")) dlg().close();
      if (sec.closest("#msheet") && PHONE.matches) window.PhoneRead?.closeSheet?.();
      if (PHONE.matches) showPanel(false);
      return;
    }
    const bk = e.target.closest("[data-rd-bk]");
    if (bk) {
      const x = d.books[Number(bk.dataset.rdBk)];
      const from = window.Shell.book?.(path)?.title || current?.title || "";
      if (x && window.Mentions) window.Mentions.open({ title: x.title, author: x.author, orig: x.orig, cat: x.cat }, from ? `Ще почитати · «${from}»` : "Ще почитати");
    }
  });

  // The book open in the reader: its index and books, ready for the panel's rows (done: they changed).
  async function load(name, done) {
    book = name;
    if (!name || !/\.epub$/i.test(name)) return;
    const d = await window.reader.readers(name).catch(() => null);
    if (book !== name || !d || d.none) return;
    kept.set(name, d);
    done?.();
  }
  const dlg = () => document.querySelector("#rd-dialog");
  // Which of «Покажчик» / «Ще почитати» the book has (from what was loaded).
  // A paper book's index row is there whenever the reader may make it: `prep` = not asked yet, `building`.
  function kinds(b) {
    const d = b && kept.get(b.path);
    const paper = d?.kind === "paper" && !!d.prep;
    return { index: !!d?.index?.length || !!d?.total || (paper && !!d.known), more: !!d?.books?.length, prep: paper && (!d.known || d.known === "failed"), building: d?.known === "building" };
  }
  // One of them as a sheet (the «⋯» menu's rows).
  let polling = null;
  async function part(b, kind) {
    const k = kinds(b);
    // «Підготувати»: the tap itself asks for it; the sheet shows what there is and fills in when it is made.
    if (kind === "index" && k.prep) {
      const r = await window.reader.readersPrepare(b.path).catch(() => null);
      const d0 = kept.get(b.path);
      if (d0) d0.known = r?.known || (r?.capped ? "capped" : "failed");
      if (r?.capped) return window.showNotice?.("Сьогодні вже забагато, спробуйте завтра.", false);
    }
    if (kind === "index" && kept.get(b.path)?.known === "building" && !polling) {
      polling = setInterval(() => {
        if (!dlg()?.open) return clearInterval(polling), (polling = null);
        loadAbout(b, () => {
          if (kept.get(b.path)?.known !== "building") clearInterval(polling), (polling = null);
          if (dlg()?.open) show(b, kind);
        });
      }, 6000);
    }
    show(b, kind);
  }
  // From the book's «Нотатки» panel (Max 2026-12-05, in place of the e-book's «⋯» rows): the sheet at once with what
  // was loaded when the book opened, then again with the place now (the reader may have read on since).
  function open(b, kind) {
    part(b, kind);
    loadAbout(b, () => dlg()?.open && show(b, kind));
  }
  // An e-book's index as the contents' second tab (Max 2026-12-05, «Поруч зі змістом»): no heading (the tab is it),
  // and no field of its own: the sheet's «Пошук у книжці» above the tabs finds names too (Max 2026-12-06, variant А).
  function tab(b) {
    if (ui.get(b?.path)?.q) ui.set(b.path, { ...ui.get(b.path), q: "" });
    return about(b, { inBook: true, kind: "index" }).replace(/<h3[^>]*>[\s\S]*?<\/h3>/, "").replace(/<label class="rd-search"[\s\S]*?<\/label>/, "");
  }
  // The names the words start (the name's first, then its line), at most six, for the book's search in «Зміст»:
  // rows as the index draws them ("" = none).
  function find(b, q) {
    const d = b && kept.get(b.path);
    if (!d?.index?.length || !q) return "";
    return rowsHtml(b.path, d.index, b.path === book, d.order, q);
  }
  function show(b, kind) {
    const d = dlg();
    const html = about(b, { inBook: true, kind });
    if (!d || !html) return;
    // The index keeps its height while its search narrows the list (Max 2026-12-02, bug video: on an iPhone the
    // sheet shrank to one row and dropped under the keyboard, its field out of sight).
    d.classList.toggle("rd-full", kind === "index" && (kept.get(b.path)?.index?.length || 0) > 8);
    document.querySelector("#rd-body").innerHTML = `<div class="rd-part">${html}</div><div class="rd-foot"><button type="button" class="r-link" data-rd-close>Закрити</button></div>`;
    if (!d.open) d.showModal();
    d.scrollTop = 0;
  }
  document.querySelector("#rd-dialog")?.addEventListener("click", (e) => {
    const d = dlg();
    // The backdrop is motion.js's: the click after the tap that opened the sheet lands there (paper.js, Android).
    if (e.target === d) return;
    if (e.target.closest("[data-rd-close]")) return d.close();
  });

  // A selected name the book's index knows (Max 2026-12-05: «Якщо ми знаємо хто це то зразу показуй»): every word of
  // the selection is a word of the entry's name, any case ending («Антоніни Куліш» → «Куліш, Антоніна»).
  function lookup(text) {
    const d = book && kept.get(book);
    const sel = flat(text).split(" ").filter(Boolean);
    if (!d?.index?.length || !sel.length || sel.length > 5 || !/^\p{Lu}/u.test(String(text).trim())) return null;
    const stem = (w) => w.slice(0, Math.max(3, w.length - 2));
    const fits = (e) => {
      const words = flat(e.name).split(" ");
      return sel.every((w) => words.some((x) => x === w || (w.length > 3 && x.length > 3 && (x.startsWith(stem(w)) || w.startsWith(stem(x))))));
    };
    const hits = d.index.filter(fits);
    // One word that names several («Куліш»: the father, the son, the wife) says nothing.
    if (hits.length !== 1) return null;
    return { text: String(text).trim(), gloss: hits[0].line, full: hits[0].name, name: true };
  }
  return { about, kinds, part, open, tab, find, loadAbout, load, lookup };
})();

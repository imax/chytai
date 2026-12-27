/* global $, ePub, book, rendition, pdfView, current, settings, notes, conversations, PHONE, BASE_SCALE,
   chapterTitle, toggleChrome, showPanel, addNote, openConvCard, startExplanation, noteContext, goToNote, noteReachable,
   notesStore, isMine, noteTarget, unmarkNote, redrawNote, renderNotes, showNotice, fitComment, scrolled, reopenBook, applyTheme, resizeView,
   applyTypography, setFont, bookFontSize, closeSheets, rememberReturn */
// The reading screen, turn 9 (phone) and turn 10 (computer) from Claude Design (2026-11-02).
// Phone: two bars around the text (tap in the middle shows them), one sheet look for the explanation, notes,
// contents and «Вигляд», the selection bar at the bottom, search over the whole screen.
// Computer: the same bars, contents and notes; the sheet becomes a panel on the right, the contents a panel on
// the left, «Вигляд» a small window under «Аа». What only a computer does (the mouse, keys, the panels' places)
// is in desk-read.js.
(function () {
  const on = () => PHONE.matches;
  const body = document.body;
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

  // ---------- Pages ----------
  // A page is a ~1600-character chunk of the locations index, as on the contents (the same on every screen).
  // A place given as a share of the book (the text index's `pct`): its page, and where to go.
  function pageAt(pct) {
    const n = book?.locationsReady && book.locations.length();
    if (!n || current?.preview || !Number.isFinite(pct)) return 0;
    return Math.min(n, Math.floor((pct / 100) * n) + 1);
  }
  function cfiAt(pct) {
    try {
      return book?.locationsReady && Number.isFinite(pct) ? book.locations.cfiFromPercentage(pct / 100) : "";
    } catch {
      return "";
    }
  }
  // Where words of a chapter (an index entry's `q`) are: its CFI and page, or null. The chapter is loaded for it
  // and let go again when it wasn't loaded before (epub.js keeps every loaded chapter till the book closes).
  const spotNorm = (s) => String(s || "").replace(/[\u0301\u00ad]/g, "").replace(/[’ʼ]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
  async function spot(href, q) {
    if (!book?.locationsReady || current?.preview || !href || !q) return null;
    const section = book.spine.get(href);
    if (!section) return null;
    const had = !!section.document;
    try {
      await section.load(book.load.bind(book));
      const doc = section.document;
      const walk = doc.createTreeWalker(doc.body || doc.documentElement, NodeFilter.SHOW_TEXT);
      let flat = "";
      const map = [];
      let space = true;
      for (let n; (n = walk.nextNode()); ) {
        const t = n.nodeValue;
        for (let i = 0; i < t.length; i++) {
          let c = t[i];
          if (c === "\u0301" || c === "\u00ad") continue;
          if (/\s/.test(c)) {
            if (space) continue;
            c = " ";
            space = true;
          } else space = false;
          flat += (c === "’" || c === "ʼ" ? "'" : c).toLowerCase();
          map.push([n, i]);
        }
      }
      const needle = spotNorm(q);
      let at = flat.indexOf(needle);
      if (at < 0 && needle.length > 14) at = flat.indexOf(needle.slice(0, 14));
      if (at < 0) return null;
      const range = doc.createRange();
      range.setStart(map[at][0], map[at][1]);
      range.collapse(true);
      const cfi = section.cfiFromRange(range);
      return { cfi, page: book.locations.locationFromCfi(cfi) + 1 };
    } catch {
      return null;
    } finally {
      if (!had) section.unload();
    }
  }
  function pageOf(cfi) {
    const n = book?.locationsReady && book.locations.length();
    if (!n || !cfi || current?.preview) return null;
    try {
      return { page: book.locations.locationFromCfi(cfi) + 1, total: n, pct: Math.round(book.locations.percentageFromCfi(cfi) * 100) };
    } catch {
      return null;
    }
  }

  let dragging = false;
  function progress(location) {
    const cfi = location.start.cfi;
    $("#m-chapter").textContent = chapterTitle(location.start.href, cfi);
    const p = pageOf(cfi);
    $("#m-pages").textContent = p ? `стор. ${p.page} з ${p.total} · ${p.pct}%` : "";
    if (p && !dragging) setSlider(p.pct / 100);
    // Until the page index is built the place is unknown: no slider at 0 % in the middle of a book.
    $("#m-bottom").classList.toggle("no-pos", !p);
    if (p) introBars();
    // Pages mode: the caption says the page rather than the percentage (9k).
    if (on() && p && !scrolled()) queueMicrotask(() => ($("#progress-label").textContent = `стор. ${p.page} з ${p.total}`));
    // After renderer.js has filled the caption for this page.
    if (!on()) queueMicrotask(() => (tocFollow(), window.DeskRead?.relocated(location, p)));
  }
  function pdfPage(page, total) {
    $("#m-bottom").classList.remove("no-pos");
    $("#m-pages").textContent = `стор. ${page} з ${total}`;
    if (!dragging) setSlider((page - 1) / Math.max(1, total - 1));
  }
  function setSlider(f) {
    $("#m-range").value = Math.round(f * 1000);
    $("#m-fill").style.width = `${f * 100}%`;
  }

  // Chapter starts as ticks on the slider, from the contents' page numbers.
  function ticks() {
    const n = book?.locations?.length?.();
    const box = $("#m-ticks");
    box.innerHTML = "";
    if (!n) return;
    for (const span of document.querySelectorAll("#toc-list a .toc-page")) {
      if (parseInt(span.parentElement.style.paddingLeft) > 12) continue; // top-level entries only
      const f = (Number(span.textContent) - 1) / n;
      if (f > 0.005 && f < 0.995) box.insertAdjacentHTML("beforeend", `<i style="left:${(f * 100).toFixed(2)}%"></i>`);
    }
  }

  const range = $("#m-range");
  range.addEventListener("input", () => {
    dragging = true;
    const f = range.value / 1000;
    $("#m-fill").style.width = `${f * 100}%`;
    const bubble = $("#m-bubble");
    if (pdfView) {
      bubble.textContent = `стор. ${Math.round(f * (pdfView.viewer.pagesCount - 1)) + 1}`;
    } else if (book?.locationsReady) {
      // A long chapter needs more than its name: the page and the percentage too (Max, 2026-11-02).
      const n = book.locations.length();
      const cfi = book.locations.cfiFromPercentage(f);
      const section = book.spine.get(new ePub.CFI(cfi).spinePos);
      const name = section && chapterTitle(section.href);
      bubble.innerHTML = `${name ? `<b>${esc(name)}</b>` : ""}<span>стор. ${Math.round(f * (n - 1)) + 1} · ${Math.round(f * 100)}%</span>`;
    } else return;
    bubble.classList.remove("hidden");
    const W = range.offsetWidth;
    const w = bubble.offsetWidth;
    bubble.style.left = `${Math.min(W - w / 2, Math.max(w / 2, f * W))}px`;
  });
  range.addEventListener("change", () => {
    const f = range.value / 1000;
    $("#m-bubble").classList.add("hidden");
    dragging = false;
    if (pdfView) pdfView.viewer.currentPageNumber = Math.round(f * (pdfView.viewer.pagesCount - 1)) + 1;
    else if (rendition && book?.locationsReady) {
      // A jump with the slider is easy to make by accident: «← Назад» returns, as after a footnote.
      // Several jumps in a row keep the way back to where the reader was before the first one.
      if ($("#btn-back").classList.contains("hidden")) rememberReturn();
      rendition.display(book.locations.cfiFromPercentage(f)).then(() => toggleChrome(true));
    }
  });

  // ---------- Bars ----------
  function bookOpened() {
    $("#m-title").textContent = current?.title || "";
    $("#m-author").textContent = current?.author || "";
    $("#m-ticks").innerHTML = "";
    $("#m-pages").textContent = "";
    setSlider(0);
    $("#m-bottom").classList.add("no-pos");
    closeSheet();
    body.classList.toggle("m-paged", !scrolled());
  }
  // The very first book read on this device shows the bars for a moment, so the reader knows they exist;
  // only once the place in the book is known (Max, 2026-11-02: the slider showed 0 % for a second).
  function introBars() {
    try {
      if (!on() || localStorage.getItem("barsShown")) return;
      localStorage.setItem("barsShown", "1");
    } catch {
      return;
    }
    toggleChrome(true);
    setTimeout(() => body.classList.contains("chrome-shown") && !sheetOpen() && toggleChrome(false), 2500);
  }
  function chrome(show) {
    if (show) $("#m-findbar").classList.add("hidden");
    else if (findActive) $("#m-findbar").classList.remove("hidden");
  }
  $("#m-back").onclick = () => $("#btn-library").click();
  // «⋯» in place of the magnifier (Max 2026-12-02): the book's menu. «Пошук у книжці» left it for «Зміст» (Max 2026-12-06).
  $("#m-more").onclick = () => {
    const path = window.readerNow?.()?.path;
    if (!path || !window.Shell?.bookMenu) return;
    toggleChrome(false);
    window.Shell.bookMenu(path, null, { inBook: true });
  };
  // A tap on the caption at the bottom shows the bars too (open question 5).
  $("#status").addEventListener("click", () => on() && toggleChrome(true));
  for (const b of document.querySelectorAll(".m-nav button")) {
    b.onclick = () => {
      toggleChrome(false);
      // «Нотатки» opens the panel with both tabs, «Запитання» and «Нотатки», on the one last used (Max 2026-11-03).
      if (b.dataset.m === "notes") return showPanel(true, panelTab());
      openSheet(b.dataset.m);
    };
  }
  function notesCount() {
    syncPanelHead();
    // The «Нотатки» button counts everything in its panel: notes and questions (Max 2026-11-03).
    const n = notes.length + document.querySelectorAll("#cards .card").length;
    $("#m-ncount").textContent = n || "";
    $("#m-dncount").textContent = n || "";
  }

  // ---------- The sheet: contents and «Вигляд» ----------
  const sheet = $("#msheet");
  let sheetKind = null;
  const sheetOpen = () => !!sheetKind;
  function openSheet(kind) {
    if (!on()) return kind === "look" ? window.DeskRead?.look(true) : openToc();
    if (!body.classList.contains("panel-hidden")) showPanel(false);
    sheetKind = kind;
    sheet.dataset.kind = kind;
    $("#ms-find").hidden = kind !== "toc";
    if (kind === "toc") {
      tocTab = "toc";
      $("#ms-title").textContent = "Зміст";
      $("#ms-sub").textContent = [current?.title, current?.author].filter(Boolean).join(" · ");
      sheet.style.setProperty("--ms-top", "52px");
      renderToc();
    } else {
      $("#ms-title").textContent = "Вигляд";
      $("#ms-sub").textContent = "";
      sheet.style.setProperty("--ms-top", "44%");
      renderLook();
    }
    sheet.classList.remove("hidden");
    if (kind === "toc") requestAnimationFrame(() => $("#ms-body .cur")?.scrollIntoView({ block: "center" }));
  }
  // Put away by hand (×, a swipe, Esc, another panel), it ends a search too; a jump to a match keeps it (`keepFind`:
  // the bar «3 з 12 · Список» at the bottom).
  function closeSheet(keepFind = false) {
    const was = sheetKind;
    sheetKind = null;
    $("#ms-q").blur();
    sheet.classList.add("hidden");
    if (!keepFind && findQ) window.BookSearch?.close();
    else if (!keepFind) clearTimeout(findT), ($("#ms-q").value = "");
    if (was && !on()) window.DeskRead?.tocShown(false);
  }
  // Computer: the contents stay open on the left while the reader goes from chapter to chapter (10g).
  function openToc() {
    sheetKind = "toc";
    sheet.dataset.kind = "toc";
    $("#ms-find").hidden = false;
    tocTab = "toc";
    $("#ms-title").textContent = "Зміст";
    $("#ms-sub").textContent = [current?.title, current?.author].filter(Boolean).join(" · ");
    renderToc();
    sheet.classList.remove("hidden");
    window.DeskRead?.tocShown(true);
    requestAnimationFrame(() => $("#ms-body .cur")?.scrollIntoView({ block: "center" }));
  }
  $("#ms-close").onclick = () => closeSheet();

  // Pull a sheet down by its head to put it away (both sheets: this one and the explanations panel).
  function dragToClose(head, el, close) {
    let d = null;
    head.addEventListener("pointerdown", (e) => {
      if (!on() || e.target.closest("button") || el.id === "panel") return;
      d = { y: e.clientY, id: e.pointerId, t: e.timeStamp };
      head.setPointerCapture(e.pointerId);
      el.classList.add("dragging");
    });
    head.addEventListener("pointermove", (e) => {
      if (!d || e.pointerId !== d.id) return;
      el.style.transform = `translateY(${Math.max(0, e.clientY - d.y)}px)`;
    });
    const end = (e) => {
      if (!d) return;
      const dy = e.clientY - d.y;
      const fast = dy / Math.max(1, e.timeStamp - d.t) > 0.6;
      d = null;
      el.classList.remove("dragging");
      el.style.transform = "";
      if (e.type === "pointerup" && (dy > 90 || (fast && dy > 20))) close();
    };
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);
  }
  dragToClose($("#msheet .ms-head"), sheet, closeSheet);

  // «Імена й поняття» beside the contents (Max 2026-12-05, «Поруч зі змістом»): two tabs when the book has an index.
  let tocTab = "toc";
  const tocBook = () => (current && !current.preview && /\.epub$/i.test(current.path || "") ? window.Shell?.book?.(current.path) || { path: current.path } : null);
  function renderToc() {
    park();
    if (findQ) return renderFind();
    const b = tocBook();
    const has = !!(b && window.Readers?.kinds(b)?.index);
    if (!has) tocTab = "toc";
    const tabs = has ? `<div class="ms-tabbar"><div class="m-seg ms-tabs">${[["toc", "Зміст"], ["index", "Імена й поняття"]].map(([v, t]) => `<button type="button" data-mt="${v}" data-act="mt-${v}"${v === tocTab ? ' class="on"' : ""}>${t}</button>`).join("")}</div></div>` : "";
    $("#ms-title").textContent = tocTab === "index" ? "Імена й поняття" : "Зміст";
    if (tocTab === "index") {
      $("#ms-body").innerHTML = tabs + window.Readers.tab(b);
      bindTabs();
      return;
    }
    const here = $("#chapter-label").textContent.trim() || $("#m-chapter").textContent.trim();
    const links = [...document.querySelectorAll("#toc-list a")];
    let cur = links.findIndex((a) => a.firstChild?.textContent.trim() === here);
    const pct = (() => {
      const loc = rendition?.currentLocation?.();
      return loc?.start ? pageOf(loc.start.cfi)?.pct : null;
    })();
    $("#ms-body").innerHTML = links.length
      ? `<ol class="mt">${links
          .map((a, i) => {
            const depth = Math.max(0, Math.round((parseInt(a.style.paddingLeft) - 12) / 14));
            const page = a.querySelector(".toc-page")?.textContent || "";
            return `<li class="mt-row${i === cur ? " cur" : ""}" data-i="${i}" style="padding-left:${depth * 16}px"><span class="mt-t">${esc(a.firstChild?.textContent.trim())}${i === cur ? `<small>ви тут${pct != null ? ` · ${pct}%` : ""}</small>` : ""}</span><span class="mt-p">${esc(page)}</span></li>`;
          })
          .join("")}</ol>`
      : `<p class="m-empty">У цієї книжки немає змісту.</p>`;
    if (tabs) $("#ms-body").insertAdjacentHTML("afterbegin", tabs);
    bindTabs();
    for (const li of $("#ms-body").querySelectorAll(".mt-row")) {
      li.onclick = () => {
        if (on()) closeSheet();
        links[li.dataset.i].click();
      };
    }
  }
  function bindTabs() {
    for (const t of $("#ms-body").querySelectorAll("[data-mt]")) {
      t.onclick = () => {
        if (tocTab === t.dataset.mt) return;
        tocTab = t.dataset.mt;
        renderToc();
        $("#ms-body").scrollTop = 0;
        if (tocTab === "index") requestAnimationFrame(() => $("#ms-body .cur")?.scrollIntoView({ block: "center" }));
        // The index with the place now: the reader may have read on since the book opened.
        const b = tocBook();
        if (tocTab === "index" && b) window.Readers.loadAbout(b, () => tocFollow(true));
      };
    }
  }
  // The open contents follow the reader: «ви тут» moves with the page. `index`: the book's index or pages arrived, so
  // its tab is drawn again too (not while its search has the focus). Not while the sheet shows a search.
  function tocFollow(index) {
    if (sheetKind !== "toc" || findQ) return;
    if (index) {
      const b = tocBook();
      const has = !!(b && window.Readers?.kinds(b)?.index);
      if (tocTab !== "index" && has === !!$("#ms-body .ms-tabbar")) return;
      if (document.activeElement?.closest?.("#ms-body input")) return;
    } else if (on() || tocTab === "index") return;
    const box = $("#ms-body");
    const top = box.scrollTop;
    renderToc();
    box.scrollTop = top;
  }

  // ---------- «Пошук у книжці» in «Зміст» ----------
  // Max 2026-12-06 (variant А of canvas HjzKtZYiVT6FrYWBno8k7k; it was a row of «⋯» and a screen of its own): one field
  // above the tabs. Words in it put the tabs away: the names «Імена й поняття» has for them, then the text's matches
  // by chapter. search.js finds them and keeps their list (#search-row, #search-results), shown here while searching.
  let findQ = "";
  let findT = null;
  const hitsEls = () => [$("#search-row"), $("#search-results")];
  // The list goes back to its hidden home before the sheet's body is drawn again, so it is never thrown away.
  function park() {
    if ($("#search-results").closest("#msheet")) $("#search").append(...hitsEls());
  }
  function renderFind() {
    $("#ms-title").textContent = "Пошук у книжці";
    const b = tocBook();
    const names = (b && window.Readers?.find?.(b, findQ)) || "";
    $("#ms-body").innerHTML = (names ? `<section class="ab-sec rd-sec ms-names" data-rd-book="${esc(b.path)}"><p class="ms-sec">Імена й поняття</p><div class="rd-list">${names}</div></section><p class="ms-sec">У тексті</p>` : "") + `<div class="ms-hits"></div>`;
    $("#ms-body .ms-hits").append(...hitsEls());
  }
  function setFind(q) {
    q = q.length >= 2 ? q : "";
    if (q === findQ) return null;
    findQ = q;
    if (sheetKind === "toc") renderToc();
    $("#ms-body").scrollTop = 0;
    return window.BookSearch?.query(q);
  }
  const findInput = $("#ms-q");
  findInput.addEventListener("input", () => {
    clearTimeout(findT);
    findT = setTimeout(() => setFind(findInput.value.trim()), 200);
  });
  findInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (findInput.value) return window.BookSearch?.close(), findInput.focus();
      findInput.blur();
      if (!on()) closeSheet();
    } else if (e.key === "Enter") {
      e.preventDefault();
      // A phone's «Пошук» key only puts the keyboard away: the matches are already in the sheet.
      if (on()) return findInput.blur();
      clearTimeout(findT);
      Promise.resolve(setFind(findInput.value.trim())).then(() => window.BookSearch?.step(e.shiftKey ? -1 : 1));
    }
  });
  $("#ms-qx").onclick = () => {
    window.BookSearch?.close();
    findInput.focus();
  };
  // The sheet with the field (BookSearch.open: ⌘F, «/», the computer's magnifier; «Список» after a jump: focus false).
  function openFind(focus = true) {
    if (sheetKind !== "toc") openSheet("toc");
    else renderToc();
    if (focus) {
      findInput.focus();
      findInput.select();
    }
  }
  function findReset() {
    clearTimeout(findT);
    findInput.value = "";
    if (!findQ) return;
    findQ = "";
    if (sheetKind === "toc") renderToc();
  }

  // «Вигляд»: every change applies to the text at once, no «Зберегти» (turn 9).
  const MARGIN_ICONS = {
    narrow: '<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>',
    normal: '<path d="M4 4v16M20 4v16M8 7h8M8 11h8M8 15h8"/>',
    wide: '<path d="M4 4v16M20 4v16M10 8h4M10 12h4M10 16h4"/>',
  };
  // The column on a computer (10i): three lines, short to long.
  const COLUMN_ICONS = { narrow: '<path d="M8 7h8M8 12h8M8 17h8"/>', normal: '<path d="M5 7h14M5 12h14M5 17h14"/>', wide: '<path d="M2 7h20M2 12h20M2 17h20"/>' };
  // Line spacing (Max 2026-12-08): «− 1,6 +» like the font size, 1,2–2,2 by 0,1; the old words count as their number.
  const SPACING_MIN = 1.2, SPACING_MAX = 2.2;
  const SPACING_OLD = { tight: 1.4, normal: 1.6, loose: 1.9 };
  const spacingNow = () => (typeof settings.spacing === "number" ? settings.spacing : SPACING_OLD[settings.spacing] || 1.6);
  const SPACING_ICONS = { tight: '<path d="M4 8h16M4 12h16M4 16h16"/>', loose: '<path d="M4 4h16M4 12h16M4 20h16"/>' };
  function lookBox() {
    return on() ? $("#ms-body") : $("#ml-body");
  }
  function renderLook() {
    const desk = !on();
    const theme = settings.theme || "auto";
    const font = settings.font || "literata";
    const margins = settings.margins || "normal";
    const px = Math.round((16 * BASE_SCALE * bookFontSize()) / 100);
    const seg = (key, items, value) =>
      `<div class="m-seg" data-key="${key}">${items.map(([v, label, style]) => `<button type="button" data-v="${v}"${v === value ? ' class="on"' : ""}${style ? ` style="${style}"` : ""}>${label}</button>`).join("")}</div>`;
    lookBox().innerHTML = `
      <div class="ml">
        <div class="m-seg m-size"><button type="button" data-size="-10" aria-label="Менший шрифт">А</button><span>${px}</span><button type="button" data-size="10" aria-label="Більший шрифт">А</button></div>
        <div class="m-themes">${[
          ["auto", "Як у системі"],
          ["light", "Світла"],
          ["sepia", "Сепія"],
          ["dark", "Темна"],
        ]
          .map(([v, l]) => `<button type="button" data-theme="${v}"${v === theme ? ' class="on"' : ""}><i>Аа</i><span>${l}</span></button>`)
          .join("")}</div>
        <div class="m-grp">Шрифт</div>
        ${seg("font", [["literata", "Literata", "font-family:'Literata Variable',Literata,Georgia,serif"], ["georgia", "Georgia", "font-family:Georgia,serif"], ["publisher", "Видавця"]], font)}
        <div class="m-grp">Інтервал</div>
        <div class="m-seg m-size m-spacing"><button type="button" data-sp="-1" aria-label="Щільніше"${spacingNow() <= SPACING_MIN ? " disabled" : ""}><svg viewBox="0 0 24 24">${SPACING_ICONS.tight}</svg></button><span>${spacingNow().toFixed(1).replace(".", ",")}</span><button type="button" data-sp="1" aria-label="Вільніше"${spacingNow() >= SPACING_MAX ? " disabled" : ""}><svg viewBox="0 0 24 24">${SPACING_ICONS.loose}</svg></button></div>
        <div class="m-two">${
          desk
            ? `<div><div class="m-grp">Колонка</div>${seg("column", Object.entries(COLUMN_ICONS).map(([v, d]) => [v, `<svg viewBox="0 0 24 24" aria-label="${{ narrow: "Вузька", normal: "Звичайна", wide: "Широка" }[v]}">${d}</svg>`]), settings.column || "normal")}</div>
          <div><div class="m-grp">Гортання</div>${seg("mode", [["scroll", "Прокрутка"], ["pages", "Розворот"]], settings.deskScroll ? "scroll" : "pages")}</div>`
            : `<div><div class="m-grp">Поля</div>${seg("margins", Object.entries(MARGIN_ICONS).map(([v, d]) => [v, `<svg viewBox="0 0 24 24" aria-label="${{ narrow: "Вузькі", normal: "Звичайні", wide: "Широкі" }[v]}">${d}</svg>`]), margins)}</div>
          <div><div class="m-grp">Гортання</div>${seg("mode", [["scroll", "Прокрутка"], ["pages", "Сторінки"]], settings.pageTaps ? "pages" : "scroll")}</div>`
        }
        </div>
      </div>`;
    const box = lookBox();
    for (const b of box.querySelectorAll("[data-size]")) b.onclick = async () => (window.ReadingTime?.count("look-size"), await setFont(Number(b.dataset.size)), renderLook());
    for (const b of box.querySelectorAll("[data-sp]"))
      b.onclick = () => {
        const n = Math.round((spacingNow() + Number(b.dataset.sp) / 10) * 10) / 10;
        if (n >= SPACING_MIN && n <= SPACING_MAX) applyLook({ spacing: n });
      };
    for (const b of box.querySelectorAll(".m-themes button")) b.onclick = () => applyLook({ theme: b.dataset.theme });
    for (const b of box.querySelectorAll(".m-seg[data-key] button")) {
      b.onclick = () => {
        const key = b.parentElement.dataset.key;
        applyLook(key === "mode" ? (desk ? { deskScroll: b.dataset.v === "scroll" } : { pageTaps: b.dataset.v === "pages" }) : { [key]: b.dataset.v });
      };
    }
  }
  async function applyLook(patch) {
    // «Аа» on /admin/reader «Функції»: which setting, and for «Словничок» which level (look-gloss-off…).
    for (const [k, v] of Object.entries(patch)) window.ReadingTime?.count(k === "gloss" ? `look-gloss-${v}` : `look-${k}`);
    const fontChanged = patch.font && patch.font !== settings.font;
    const marginsChanged = patch.margins && patch.margins !== (settings.margins || "normal");
    const columnChanged = patch.column && patch.column !== (settings.column || "normal");
    const spacingChanged = "spacing" in patch && patch.spacing !== settings.spacing;
    const wasScrolled = scrolled();
    settings = await window.reader.setSettings(patch);
    if (wasScrolled !== scrolled()) {
      if (on()) closeSheet();
      else renderLook();
      body.classList.toggle("m-paged", !scrolled());
      return reopenBook();
    }
    body.dataset.margins = settings.margins || "normal";
    applyTheme();
    if ("mentions" in patch) window.Mentions?.remark();
    if (marginsChanged) resizeView();
    if (columnChanged) window.DeskRead?.columnChanged();
    if (fontChanged || spacingChanged) applyTypography(true);
    if (sheetKind === "look" || !on()) renderLook();
  }

  // ---------- Explanations and notes: #panel as the same sheet ----------
  const panel = $("#panel");
  let shownConv = null;
  function panelShown(show) {
    if (show && on()) closeSheet();
    const notesTab = panelTab() === "notes";
    if (show && notesTab && on()) setPanelTop(true);
    syncPanelHead();
    window.DeskRead?.panelShown(show);
  }
  function setPanelTop(full) {
    panel.classList.toggle("full", full);
    body.style.setProperty("--panel-top", full ? "52px" : "47%");
  }
  function syncPanelHead() {
    $("#ps-title").textContent = "Пояснення і нотатки"; // back (Max 2026-12-05; «Нотатки» like its button 2026-11-28–12-05)
    $("#notes-head").textContent = `Нотатки${notes.length ? ` · ${notes.length}` : ""}`;
    $("#ps-action").classList.add("hidden");
  }
  $("#ps-action").onclick = () => {
    const conv = shownConv;
    if (!conv) return;
    addNote({ cfiRange: conv.cfiRange, text: conv.context.selection, context: conv.context }).then(syncPanelHead);
  };
  for (const b of document.querySelectorAll("#panel .tab")) b.addEventListener("click", () => panelShown(true));

  // One explanation at a time in the sheet; the others wait behind their marks in the text.
  // «Запитання» (2026-11-03): the open question in full, the others folded under it (renderer.js listCards).
  function showConv(conv) {
    shownConv = conv;
    for (const c of conversations.values()) c.card.classList.toggle("m-off", c !== conv);
    // The open one goes to the top of the list, under the field.
    if (conv && conv.card.previousElementSibling !== $("#q-head")) $("#q-head").after(conv.card);
    listCards();
    syncPanelHead();
  }
  function convStarted(conv) {
    showConv(conv);
    conv.when = "щойно";
    convWhere(conv); // renderer.js
    // A question about a passage: the list scrolls to it, past the field. One about the book stays at the top.
    const box = $("#panel-body");
    if (conv.context.selection) requestAnimationFrame(() => (box.scrollTop += conv.card.getBoundingClientRect().top - box.getBoundingClientRect().top));
    else box.scrollTop = 0;
    if (!on()) return window.DeskRead?.convStarted(conv);
    if (!conv.context.selection) return setPanelTop(true);
    setPanelTop(false);
    revealAbove(conv.cfiRange);
  }
  function sheetFull() {
    if (on()) setPanelTop(true);
  }
  // The passage being explained stays in sight above the half-height sheet (scroll mode).
  function revealAbove(cfi) {
    if (!rendition || !scrolled()) return;
    setTimeout(() => {
      try {
        const r = rendition.getRange(cfi);
        const frame = r.startContainer.ownerDocument.defaultView.frameElement.getBoundingClientRect();
        const box = r.getBoundingClientRect();
        const top = frame.top + box.top;
        const bottom = frame.top + box.bottom;
        const limit = panel.getBoundingClientRect().top - 24;
        if (bottom <= limit) return;
        const by = Math.min(bottom - limit, top - 70);
        if (by > 0) rendition.manager.container.scrollBy({ top: by, behavior: "smooth" });
      } catch {
        /* the passage is not laid out */
      }
    }, 320);
  }

  // «Копіювати» under a note: the passage, the reader's thought, then the author and the title. A printed page only for
  // a paper book: an e-book's page depends on this reader's own count.
  const quoteText = (n, b) => {
    const src = [(b.authors || []).join(", ") || b.author, b.title && `«${b.title}»`, b.paper && n.chapter].filter(Boolean).join(", ");
    return [n.text.trim(), (n.comment || "").trim(), src && `— ${src}`].filter(Boolean).join("\n\n");
  };
  const copyIcon = () => window.Shelves.COPY;
  async function copyText(btn, text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return showNotice("Не вдалося скопіювати.", false);
    }
    const was = btn.innerHTML;
    btn.innerHTML = window.Shelves.DONE;
    btn.classList.add("on");
    btn.title = btn.ariaLabel = "Скопійовано";
    setTimeout(() => ((btn.innerHTML = was), btn.classList.remove("on"), (btn.title = btn.ariaLabel = "Копіювати")), 1600);
  }

  // Notes (9f): tabs for the whole book and this chapter, newest first under chapter headings, no cards.
  let notesFilter = "all";
  function renderNotesPhone(box) {
    const here = $("#chapter-label").textContent.trim();
    // Newest first (Max); a chapter heading repeats when notes from two chapters alternate.
    const all = [...notes].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const inChapter = all.filter((n) => here && n.chapter === here);
    const explained = (n) => [...conversations.values()].some((c) => c.cfiRange === n.cfi);
    const withConv = on() ? [] : all.filter(explained);
    if (notesFilter === "chapter" && !here) notesFilter = "all";
    if (notesFilter === "conv" && (on() || !withConv.length)) notesFilter = "all";
    const list = notesFilter === "chapter" ? inChapter : notesFilter === "conv" ? withConv : all;
    // A computer has room for a third tab: notes with an explanation (10f).
    const tab = (f, label, n) => `<button type="button" data-f="${f}"${notesFilter === f ? ' class="on"' : ""}>${label} <span>${n}</span></button>`;
    box.innerHTML = `<div class="mn-tabs">${tab("all", "Уся книжка", all.length)}${tab("chapter", "Цей розділ", inChapter.length)}${withConv.length ? tab("conv", "З поясненням", withConv.length) : ""}</div>`;
    for (const b of box.querySelectorAll(".mn-tabs button")) b.onclick = () => ((notesFilter = b.dataset.f), renderNotesPhone(box));
    if (!list.length) {
      box.insertAdjacentHTML("beforeend", `<p class="m-empty">${notes.length ? "У цьому розділі нотаток немає." : "Нотаток ще немає. Виділіть текст і натисніть «В нотатки»."}</p>`);
      return;
    }
    let group = null;
    for (const note of list) {
      if (!group || group.dataset.chapter !== (note.chapter || "")) {
        group = document.createElement("section");
        group.className = "mn-group";
        group.dataset.chapter = note.chapter || "";
        group.innerHTML = `<h3 class="m-grp">${esc(note.chapter || "Без розділу")}</h3>`;
        box.appendChild(group);
      }
      const conv = [...conversations.values()].find((c) => c.cfiRange === note.cfi);
      const mine = isMine(note);
      const p = String(noteTarget(note)).startsWith("epubcfi") ? pageOf(noteTarget(note)) : null;
      const el = document.createElement("article");
      el.className = mine ? "mn note mine" : "mn note";
      el.dataset.id = note.id;
      el.innerHTML = `
        <div class="mn-q"><span></span></div>
        <textarea class="note-comment" rows="1" placeholder="Додати думку…"></textarea>
        <div class="mn-acts"><span class="mn-p">${p ? `стор. ${p.page}` : ""}<span class="mn-here"> · на екрані</span></span>
          <button type="button" class="explain${conv ? " has" : ""}">${conv ? "Пояснення" : "Пояснити"}</button>
          <button type="button" class="go">Перейти</button>
          <button type="button" class="delete">Видалити</button>
          <button type="button" class="n-copy" title="Копіювати" aria-label="Копіювати">${copyIcon()}</button></div>`;
      el.querySelector(".n-copy").onclick = (e) => copyText(e.currentTarget, quoteText(note, current));
      el.querySelector(".mn-q span").textContent = note.text;
      el.querySelector(".explain").onclick = async () => {
        if (conv) return openConvCard(conv);
        if (settings.free) return showNotice("Пояснення працюють після входу. Це безкоштовно, потрібна лише пошта.", false);
        startExplanation({ cfiRange: note.cfi, text: note.text, context: await noteContext(note) });
      };
      const go = el.querySelector(".go");
      if (noteReachable(note)) go.onclick = () => goToNote(note);
      else go.disabled = true;
      el.querySelector(".delete").onclick = async () => {
        try {
          await notesStore.notesDelete(current.path, note.id);
        } catch (err) {
          if (err.message !== "login") showNotice(`Не вдалося видалити нотатку: ${err.message}`, false);
          return;
        }
        notes = notes.filter((n) => n.id !== note.id);
        unmarkNote(note);
        renderNotes();
      };
      const comment = el.querySelector(".note-comment");
      comment.value = mine ? note.text : note.comment || "";
      comment.oninput = () => fitComment(comment);
      // No «Редагувати» (Max 2026-12-05: «може зря»; added 2026-12-01): the field under the note is edited in place.
      // A note in the reader's own words: the field is the note itself.
      if (mine) comment.onchange = async () => {
        const text = comment.value.trim();
        if (!text) return (comment.value = note.text), fitComment(comment);
        note.text = text;
        try {
          await notesStore.notesUpdate(current.path, note.id, { text });
        } catch (err) {
          if (err.message !== "login") showNotice(`Не вдалося зберегти нотатку: ${err.message}`, false);
        }
      };
      else comment.onchange = async () => {
        note.comment = comment.value.trim();
        redrawNote(note);
        try {
          await notesStore.notesUpdate(current.path, note.id, { comment: note.comment });
        } catch (err) {
          if (err.message !== "login") showNotice(`Не вдалося зберегти думку: ${err.message}`, false);
        }
      };
      group.appendChild(el);
    }
    syncPanelHead();
    requestAnimationFrame(() => box.querySelectorAll(".note-comment").forEach(fitComment));
  }

  // ---------- Search: after a jump, a bar with the match number instead of the caption ----------
  let findActive = false;
  function findShown(i, n) {
    if (on()) closeSheet(true);
    findActive = n > 0;
    $("#m-find-n").textContent = `${i + 1} з ${n}`;
    $("#m-findbar").classList.toggle("hidden", !findActive || body.classList.contains("chrome-shown"));
  }
  function findClosed() {
    findActive = false;
    $("#m-findbar").classList.add("hidden");
  }
  $("#m-find-prev").onclick = () => window.BookSearch?.step(-1);
  $("#m-find-next").onclick = () => window.BookSearch?.step(1);
  $("#m-find-list").onclick = () => window.BookSearch?.list();
  $("#m-find-x").onclick = () => window.BookSearch?.close();

  // Leaving the book (home screen) puts the sheets away.
  new MutationObserver(() => body.classList.contains("library-open") && closeSheet()).observe(body, { attributes: true, attributeFilter: ["class"] });
  PHONE.addEventListener("change", () => (closeSheet(), $("#mlook").classList.add("hidden")));

  window.PhoneRead = {
    progress, pdfPage, ticks, pageOf, pageAt, cfiAt, spot, bookOpened, chrome, notesCount, sheetOpen, closeSheet, panelShown, showConv, convStarted, sheetFull,
    copyText, quoteText, renderNotes: renderNotesPhone, findShown, findClosed, openFind, findReset, renderLook, openSheet, pageOf, tocFollow,
    sheetKind: () => sheetKind, shownConv: () => shownConv, syncPanelHead,
  };
})();

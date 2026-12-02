// What earlier readers of a book had explained (Max 2026-12-02, server/readers.js): «Покажчик» and «Ще почитати» as rows
// of the book's «⋯» menu (each a sheet, `part`), and the passages others asked about, tinted in the text like Kindle's popular highlights; a tap shows
// the kept answer and «Пояснити по-своєму». «Аа» → «Пояснення читачів» Показувати / Ні (`readers`, per device).
// Only what comes before the reader's place: the server cuts the index and the books there.
window.Readers = (() => {
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ESC[c]);
  const SHOWN = 14; // index entries before «Усі N»
  const enabled = () => settings.readers !== "off";
  const flat = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ­]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
  const pl = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);

  let book = null; // the e-book open in the reader, by path
  let contentsOf = () => [];
  let marks = []; // [{ id, cfi, sel, step }]
  const marked = new WeakMap(); // a chapter's document -> [{ range, ids }]
  const kept = new Map(); // book path -> the server's answer for «Про книжку»
  const ui = new Map(); // book path -> { q, all }
  let lit = null;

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
  function rowsHtml(path, index, inBook) {
    const u = ui.get(path) || {};
    const q = flat(u.q);
    const list = q ? index.filter((e) => flat(`${e.name} ${e.line}`).includes(q)) : u.all ? index : index.slice(0, SHOWN);
    let letter = "";
    let html = "";
    for (const e of list) {
      const i = index.indexOf(e);
      const l = (e.name.replace(/^[«"„(]/, "")[0] || "").toUpperCase();
      if (l !== letter && !q) (html += `<p class="rd-l">${esc(l)}</p>`), (letter = l);
      const at = e.at.map((p, j) => ({ p, j, t: placeLabel(p) })).filter((x) => x.t);
      const places = at.slice(0, 4).map((x) => (inBook && (x.p.cfi || x.p.h) ? `<button type="button" class="rd-go" data-rd-go="${i}:${x.j}" data-act="rd-go">${esc(x.t)}</button>` : `<span>${esc(x.t)}</span>`)).join(", ") + (at.length > 4 ? "…" : "");
      html += `<div class="rd-ix"><span><b>${esc(e.name)}</b> <span class="rd-w">${esc(e.line)}</span></span><span class="rd-at">${places}</span></div>`;
    }
    if (q && !list.length) html = `<p class="rd-none">Нічого не знайшлося.</p>`;
    if (!q && !u.all && index.length > SHOWN) html += `<button type="button" class="rd-all" data-rd-all data-act="rd-all">Усі ${index.length} ›</button>`;
    return html;
  }
  // The sections for a book (b: { path, paper }); "" when it has none or isn't loaded yet. kind: "index" / "more" = one.
  function about(b, { inBook = false, kind = "" } = {}) {
    const d = b && kept.get(b.path);
    if (!d || d.none) return "";
    inBook = inBook && b.path === book;
    let html = "";
    if (d.index?.length && kind !== "more") {
      const unit = d.kind === "paper" ? "сторінки" : "глави";
      const upTo = d.total > d.index.length ? " · до місця, де ви" : "";
      const u = ui.get(b.path) || {};
      html += `<section class="ab-sec rd-sec" data-rd-book="${esc(b.path)}"><h3>Покажчик</h3>
        <p class="rd-line">${d.index.length} ${pl(d.index.length, "ім’я, місце чи поняття", "імена, місця й поняття", "імен, місць і понять")}${upTo} · праворуч ${unit}</p>
        ${d.index.length > 8 ? `<label class="rd-search"><span aria-hidden="true">⌕</span><input type="search" class="rd-q" placeholder="Знайти ім’я, місце, слово" value="${esc(u.q || "")}"></label>` : ""}
        <div class="rd-list">${rowsHtml(b.path, d.index, inBook)}</div></section>`;
    }
    if (d.books?.length && kind !== "index") {
      const withCover = d.books.filter((x) => x.cat?.cover);
      const rest = d.books.filter((x) => !x.cat?.cover);
      // The model's title (the catalog keeps some lowercased: «Планета полин»), its head before «:».
      const title = (x) => x.title.replace(/:.*/, "");
      const at = (x) => d.books.indexOf(x);
      html += `<section class="ab-sec rd-sec" data-rd-book="${esc(b.path)}"><h3>Ще почитати</h3>
        ${withCover.length ? `<div class="rd-grid">${withCover.map((x) => `<button type="button" class="rd-bk" data-rd-bk="${at(x)}" data-act="rd-book">${window.Shell.rcover({ title: title(x), authors: [x.cat.author || x.author] }, x.cat.cover)}<b>${esc(title(x))}</b><span>${esc(x.cat.author || x.author)}</span></button>`).join("")}</div>` : ""}
        ${rest.length ? `<p class="rd-more">${withCover.length ? "Ще: " : ""}${rest.map((x) => `<button type="button" class="rd-bt" data-rd-bk="${at(x)}" data-act="rd-book">${esc(title(x).replace(/^(.{40}).+$/, "$1…"))}</button>${x.author ? ` · ${esc(x.author)}` : ""}`).join("; ")}</p>` : ""}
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
    if (b.path === book && Array.isArray(d.marks)) setMarks(d.marks);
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
    sec.querySelector(".rd-list").innerHTML = rowsHtml(path, d.index, path === book && !!sec.closest("#about-book, .pp, #rd-dialog"));
  });
  document.addEventListener("click", (e) => {
    const sec = e.target.closest?.("[data-rd-book]");
    if (!sec) return;
    const path = sec.dataset.rdBook;
    const d = kept.get(path);
    if (!d) return;
    if (e.target.closest("[data-rd-all]")) {
      ui.set(path, { ...(ui.get(path) || {}), all: true });
      sec.querySelector(".rd-list").innerHTML = rowsHtml(path, d.index, path === book && !!sec.closest("#about-book, .pp, #rd-dialog"));
      return;
    }
    const go = e.target.closest("[data-rd-go]");
    if (go && path === book) {
      const [i, j] = go.dataset.rdGo.split(":").map(Number);
      const p = d.index[i]?.at[j];
      if (!p) return;
      rendition?.display(p.cfi || p.h);
      if (sec.closest("#rd-dialog")) dlg().close();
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

  // ---------- in the text ----------
  async function load(name, list) {
    book = name;
    marks = [];
    contentsOf = list || (() => []);
    if (!name || !/\.epub$/i.test(name)) return;
    const d = await window.reader.readers(name).catch(() => null);
    if (book !== name || !d || d.none) return;
    kept.set(name, d);
    setMarks(d.marks || []);
  }
  function setMarks(list) {
    const was = marks.map((m) => m.id).join();
    marks = list.map((m) => ({ ...m, step: Number(/^epubcfi\(\/\d+\/(\d+)/.exec(m.cfi)?.[1]) || 0 }));
    if (marks.map((m) => m.id).join() !== was) remark();
  }
  function style(contents) {
    const doc = contents.document;
    let el = doc.getElementById("chytai-readers");
    if (!el) {
      el = doc.createElement("style");
      el.id = "chytai-readers";
      doc.head.appendChild(el);
    }
    const dark = document.body.dataset.theme === "dark";
    el.textContent = `::highlight(rd){background-color:${dark ? "rgba(217,163,90,.16)" : "rgba(181,128,58,.15)"}}::highlight(rd-on){background-color:${dark ? "rgba(217,163,90,.32)" : "rgba(181,128,58,.30)"}}`;
  }
  // Every chapter drawn (renderer.js content hook): its passages, each checked against the words it was asked about
  // (another edition's CFI may point elsewhere); passages that overlap are one place.
  function mark(contents) {
    const doc = contents.document;
    const win = contents.window;
    if (!doc?.body) return;
    win.CSS?.highlights?.delete("rd");
    marked.delete(doc);
    if (!enabled() || !marks.length || !win.CSS?.highlights || !win.Highlight) return;
    const step = (contents.sectionIndex + 1) * 2;
    const found = [];
    for (const m of marks) {
      if (m.step !== step) continue;
      let range = null;
      try {
        range = contents.range(m.cfi);
      } catch {}
      if (!range || range.collapsed) continue;
      const head = flat(m.sel).slice(0, 12);
      if (head && !flat(range.toString()).startsWith(head)) continue;
      const same = found.find((f) => f.range.compareBoundaryPoints(Range.START_TO_END, range) > 0 && f.range.compareBoundaryPoints(Range.END_TO_START, range) < 0);
      if (same) {
        same.ids.push(m.id);
        if (same.range.compareBoundaryPoints(Range.START_TO_START, range) > 0) same.range.setStart(range.startContainer, range.startOffset);
        if (same.range.compareBoundaryPoints(Range.END_TO_END, range) < 0) same.range.setEnd(range.endContainer, range.endOffset);
        continue;
      }
      found.push({ range, ids: [m.id] });
    }
    if (!found.length) return;
    style(contents);
    marked.set(doc, found);
    win.CSS.highlights.set("rd", new win.Highlight(...found.map((f) => f.range)));
  }
  function remark() {
    for (const c of contentsOf() || []) mark(c);
  }
  // A tap or a click at (x, y) in a chapter's frame: the card when it is on a tinted passage.
  function tap(x, y, doc) {
    const list = doc && marked.get(doc);
    if (!list?.length || !enabled()) return false;
    const inside = (r) => [...r.getClientRects()].some((b) => x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2);
    const hit = list.find((f) => inside(f.range));
    if (!hit) return false;
    const win = doc.defaultView;
    win.CSS.highlights.set("rd-on", new win.Highlight(hit.range));
    lit = { doc };
    window.ReadingTime?.count("readers-mark");
    open(hit, doc);
    return true;
  }
  function unlit() {
    lit?.doc?.defaultView?.CSS?.highlights?.delete("rd-on");
    lit = null;
  }
  const dlg = () => document.querySelector("#rd-dialog");
  async function open(hit, doc) {
    const d = dlg();
    const name = book;
    const sel = hit.range.toString().replace(/­/g, "").replace(/\s+/g, " ").trim();
    const c = (contentsOf() || []).find((x) => x.document === doc);
    let href = "";
    try {
      href = rendition?.book?.spine?.get?.(c.sectionIndex)?.href || "";
    } catch {}
    d.hit = { cfi: c ? c.cfiFromRange(hit.range) : "", href, sel };
    const n = hit.ids.length;
    const head = `<p class="rd-head">Читачі вже питали тут${n > 1 ? ` · ${n}` : ""}</p><blockquote class="rd-quote">${esc(sel.length > 280 ? `${sel.slice(0, 280)}…` : sel)}</blockquote>`;
    const foot = `<div class="rd-foot"><button type="button" class="r-pill" data-rd-own data-act="rd-own">Пояснити по-своєму</button><button type="button" class="r-link" data-rd-close>Закрити</button></div>`;
    document.querySelector("#rd-body").innerHTML = `${head}<p class="rd-wait"><span class="spinner"></span></p>${foot}`;
    if (!d.open) d.showModal();
    let got = [];
    try {
      got = (await window.reader.readerMarks(name, hit.ids)).marks || [];
    } catch {}
    if (dlg().hit?.sel !== sel || !d.open) return;
    const answers = got.length
      ? got.map((m) => `<div class="rd-one">${m.q ? `<p class="rd-asked">${esc(m.q)}</p>` : ""}<div class="answer">${md(m.a)}</div></div>`).join("")
      : `<p class="rd-wait">${navigator.onLine ? "Не вдалося завантажити." : "Немає з'єднання."}</p>`;
    document.querySelector("#rd-body").innerHTML = `${head}${answers}${foot}`;
    d.scrollTop = 0;
  }
  // Which of «Покажчик» / «Ще почитати» the book has (from what was loaded).
  function kinds(b) {
    const d = b && kept.get(b.path);
    return { index: !!d?.index?.length, more: !!d?.books?.length };
  }
  // One of them as a sheet (the «⋯» menu's rows).
  function part(b, kind) {
    const d = dlg();
    const html = about(b, { inBook: true, kind });
    if (!d || !html) return;
    d.hit = null;
    document.querySelector("#rd-body").innerHTML = `<div class="rd-part">${html}</div><div class="rd-foot"><button type="button" class="r-link" data-rd-close>Закрити</button></div>`;
    if (!d.open) d.showModal();
    d.scrollTop = 0;
  }
  document.querySelector("#rd-dialog")?.addEventListener("click", async (e) => {
    const d = dlg();
    // The backdrop is motion.js's: the click after the tap that opened the card lands there (paper.js, Android).
    if (e.target === d) return;
    if (e.target.closest("[data-rd-close]")) return d.close();
    if (e.target.closest("[data-rd-own]") && d.hit?.cfi) {
      const { cfi, href, sel } = d.hit;
      d.close();
      const context = await noteContext({ text: sel, cfi, chapter: chapterTitle(href, cfi) });
      startExplanation({ cfiRange: cfi, context }, { mode: "explain" });
    }
  });
  document.querySelector("#rd-dialog")?.addEventListener("close", () => {
    dlg().hit = null;
    unlit();
  });

  return { about, kinds, part, loadAbout, load, mark, remark, tap, style: (c) => enabled() && marked.has(c.document) && style(c), has: () => marks.length > 0 };
})();

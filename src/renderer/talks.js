// «Розмови» (Max 2026-12-07, variant Ч1 of canvas GNFn54ZGYofXaGmzaE6yyK, «Розмови ок назва»): every kept explanation
// and question in one place, a row a book (newest first), and questions with no book. A book's row opens its talks as
// one thread, oldest first, each with «Перейти» to its place; the field under it asks about that book (or, on «Без
// книжки», about anything). A question asked here is kept as the book's own (its «Пояснення і нотатки» show it too):
// an e-book's at the reader's place (PUT /api/chats with `talks`), a paper book's with its page. On a computer the
// list and the thread side by side; on a phone the list, and a row opens the thread (‹ back to the list).
// Server: GET /api/talks, /api/talks/book, PUT / DELETE /api/talks/:id (server/index.js). Taps: act-tk-*.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const phone = () => matchMedia("(max-width: 760px)").matches;
  const S = () => window.Shell;

  let list = null; // { books: [{ book, paper, n, at, q, sel }], free: [{ id, at, n, q }] }, "fail"
  let sel; // the thread shown: a book's path, "" = «Без книжки», undefined = none (a phone's list)
  const threads = new Map(); // key -> { talks, earlier } | "…" | "fail"
  let draft = "";
  let cont = null; // { key, talk }: the talk this visit's questions go on
  let live = null; // { key, talk, q, text, busy, error, reqId }
  let fresh = false; // «+ Нова»: the next question with no book starts a talk of its own

  const key = (k) => (k ? k : "\u0000free");
  const shown = () => document.querySelector("#shell")?.dataset.page === "talks";
  const typing = () => document.activeElement?.id === "tk-q";
  const redraw = () => shown() && rer();
  // Drawn anew with the field's focus and caret kept (a computer's keyboard stays in it between questions), the list
  // where it was scrolled, and the thread too: at its end when it was there.
  function rer() {
    const f = typing();
    const a = f ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    const flow = $(".tk-flow"), lst = $(".tk-list");
    const atEnd = flow && flow.scrollHeight - flow.scrollTop - flow.clientHeight < 40;
    const [ft, lt, key0] = [flow?.scrollTop || 0, lst?.scrollTop || 0, flow?.dataset.k];
    S().rerender();
    const q = f && $("#tk-q");
    if (q) q.focus({ preventScroll: true }), q.setSelectionRange(...a);
    if ($(".tk-list")) $(".tk-list").scrollTop = lt;
    const fl = $(".tk-flow");
    if (fl && fl.dataset.k === key0) fl.scrollTop = atEnd ? fl.scrollHeight : ft;
  }
  const nb = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "питання" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "питання" : "питань"}`;
  const short = (s, n = 140) => (s.length > n ? `${s.slice(0, n).trim()}…` : s);
  // A paper book's photo has a label for its passage («Обведене на фото»), not words from the book.
  const PHOTO = /^(Обведене на фото|Сторінка з фото)$/;
  const lastWords = (r) => r.q || (PHOTO.test(r.sel) ? r.sel : r.sel ? `«${short(r.sel, 120)}»` : "");

  async function load() {
    try {
      list = await window.reader.talks();
    } catch {
      if (!list) list = "fail";
    }
    // A computer opens on the newest talk; a phone on the list.
    if (sel === undefined && !phone() && list && list !== "fail") sel = list.books[0]?.book ?? (list.free.length ? "" : undefined);
    if (sel !== undefined) loadThread(sel);
    redraw();
    // Back on the page with a thread kept from before: its end, not its top (Max 2026-12-07).
    if (sel !== undefined && shown()) setTimeout(toEnd, 0);
  }
  async function loadThread(k, all = false) {
    const t = threads.get(key(k));
    if (t === "…" || (t && t !== "fail" && !all && !t.stale)) return;
    if (!t || t === "fail") threads.set(key(k), "…");
    try {
      const r = await window.reader.talksOf(k, all);
      const was = threads.get(key(k));
      // Talks asked here this visit stay (the server's copy may lag behind a save).
      const mine = was && was !== "…" && was !== "fail" ? was.talks.filter((x) => x.here && !r.talks.some((y) => y.id === x.id)) : [];
      threads.set(key(k), { talks: [...r.talks, ...mine], earlier: r.earlier || 0 });
    } catch {
      if (threads.get(key(k)) === "…") threads.set(key(k), "fail");
    }
    redraw();
    if (k === sel && !all) setTimeout(() => toEnd(), 0);
  }
  // `pick` (the home's «Розмови» block, Max 2026-12-12): the next visit opens that book's thread.
  let picked;
  function enter() {
    if (picked !== undefined) sel = picked;
    else if (phone()) sel = undefined;
    if (cont && cont.key !== sel) cont = null;
    picked = undefined;
    load();
  }
  const pick = (k) => (picked = k);
  // The home's block: the first rows (null until the list came; asked once), drawn again when it comes.
  let asked = false;
  function brief(n = 3) {
    if (!list && !asked) (asked = true), load().then(() => !shown() && S().render());
    if (!list || list === "fail") return null;
    const rows = rowList("hb-talk", false);
    return { n: rows.length, html: rows.slice(0, n).join("") };
  }
  // Android's back and ‹ on a phone: from a thread to the list.
  function back() {
    if (!phone() || sel === undefined) return false;
    sel = undefined;
    S().rerender();
    return true;
  }
  // A thread opens at its last talk (Max 2026-12-07: «гортай вниз»). Photos and covers that load later push the end
  // down, so it follows them until the reader scrolls.
  const toEnd = () => {
    const fl = $(".tk-flow");
    if (!fl) return;
    const go = () => (phone() ? $("#tk-end")?.scrollIntoView({ block: "end" }) : (fl.scrollTop = fl.scrollHeight));
    const at = () => (phone() ? (document.scrollingElement?.scrollTop || 0) + ($("#shell-main")?.scrollTop || 0) : fl.scrollTop);
    go();
    let mark = at();
    fl.querySelectorAll("img").forEach((im) => {
      if (im.complete) return;
      const after = () => { if (fl.isConnected && at() === mark) go(), (mark = at()); };
      im.addEventListener("load", after, { once: true });
      im.addEventListener("error", after, { once: true });
    });
  };

  // ---------- The page ----------
  function html() {
    if (!list) return `<section class="tk"><h1 class="r-jh">Розмови</h1><p class="r-empty"><span class="spinner"></span></p></section>`;
    if (list === "fail") return `<section class="tk"><h1 class="r-jh">Розмови</h1><p class="r-empty">Розмови не завантажились. Спробуйте ще раз.</p></section>`;
    const open = sel !== undefined;
    return `<section class="tk${open ? " tk-open" : ""}">${listHtml()}${open ? threadHtml() : `<div class="tk-thread tk-none"></div>`}</section>`;
  }
  function rowList(act = "tk-row", lit = true) {
    const on = (k) => (lit && sel === k ? " on" : "");
    const rows = list.books.map((r) => {
      const b = S().book(r.book);
      const title = b?.title || r.book.replace(/\.[a-z0-9]+$/i, "");
      return `<button type="button" class="tk-row${on(r.book)}" data-tk="${esc(r.book)}" data-act="${act}">${S().rcover(b || { title, authors: [] })}
        <span class="tk-rt"><b>${esc(title)}</b><small>${esc(lastWords(r))}</small></span><span class="tk-rd">${esc(S().when(r.at))}</span></button>`;
    });
    const f = list.free;
    // «Без книжки» goes where its newest question falls among the books.
    if (f.length) {
      const row = `<button type="button" class="tk-row tk-free${on("")}" data-tk="" data-act="${act}"><span class="tk-fi">${QMARK}</span>
        <span class="tk-rt"><b>Без книжки</b><small>${esc(f[0].q)}</small></span><span class="tk-rd">${esc(S().when(f[0].at))}</span></button>`;
      const i = list.books.findIndex((r) => r.at < f[0].at);
      rows.splice(i < 0 ? rows.length : i, 0, row);
    }
    return rows;
  }
  function listHtml() {
    const rows = rowList();
    return `<div class="tk-list"><div class="tk-lhead"><h1 class="r-jh">Розмови</h1><button type="button" class="r-pill-line tk-new" data-act="tk-new">+ Нова</button></div>
      <p class="tk-sub">Усі питання з книжок і без них</p>
      ${rows.length ? `<div class="tk-rows">${rows.join("")}</div>` : `<p class="r-empty">Тут з'являться ваші питання й пояснення з книжок.</p>`}</div>`;
  }
  function headHtml() {
    if (sel === "") return `<div class="tk-head"><span class="tk-fi tk-fi-big">${QMARK}</span><div class="tk-ht"><h2>Без книжки</h2><p>Питання не про якусь книжку</p></div></div>`;
    const b = S().book(sel);
    const r = list.books.find((x) => x.book === sel);
    const title = b?.title || sel;
    const where = b ? (b.paper ? ["паперова", b.page ? `стор. ${b.page}` : ""] : [b.finished ? "прочитана" : b.pct > 0 ? `${b.pct}%` : ""]) : [];
    const sub = [b ? (b.authors || [])[0] : "", ...where].filter(Boolean).join(" · ");
    return `<div class="tk-head">${S().rcover(b || { title, authors: [] })}<div class="tk-ht"><h2>${esc(title)}</h2><p>${esc(sub)}${r ? ` · ${nb(r.n)}` : ""}</p></div>
      ${b ? `<button type="button" class="r-pill-line tk-openbook" data-open="${esc(sel)}">Відкрити книжку</button>` : ""}</div>`;
  }
  function threadHtml() {
    const t = threads.get(key(sel));
    const back = `<button type="button" class="tk-back" data-act="tk-back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>Усі розмови</button>`;
    let body;
    if (!t || t === "…") body = `<p class="r-empty"><span class="spinner"></span></p>`;
    else if (t === "fail") body = `<p class="r-empty">Не завантажилось. Спробуйте ще раз.</p>`;
    else {
      body = (t.earlier ? `<button type="button" class="r-link tk-earlier" data-act="tk-earlier">Ще ${t.earlier} ${t.earlier === 1 ? "раніша" : "раніших"}</button>` : "")
        + t.talks.map(talkHtml).join("")
        + (!t.talks.length && !live ? `<p class="r-empty">${sel === "" ? "Запитайте про що завгодно: слово, людину, епоху, що почитати далі." : "Тут поки немає питань."}</p>` : "");
    }
    return `<div class="tk-thread">${back}${headHtml()}<div class="tk-flow" data-k="${esc(key(sel))}">${body}<i id="tk-end"></i></div>${formHtml()}</div>`;
  }
  function talkHtml(c) {
    const lv = live && live.talk === c ? live : null;
    const where = c.kind === "paperChats" ? (c.page ? `стор. ${c.page}` : "") : c.chapter || "";
    const quote = c.sel || c.img ? `<div class="tk-sel">${c.img ? `<img src="${esc(c.img)}" alt="" loading="lazy" />` : ""}${c.sel && !c.img && !PHOTO.test(c.sel) ? `<span>«${esc(short(c.sel, 400))}»</span>` : c.sel ? `<span>${esc(c.sel)}</span>` : ""}</div>` : "";
    const turns = c.turns.map((t) => `${t.q ? `<div class="tk-q"><p>${esc(t.q)}</p></div>` : ""}<div class="tk-a answer">${md(shortQuotes(t.a), c.id)}</div>`).join("");
    const now = lv ? `<div class="tk-q"><p>${esc(lv.q)}</p></div><div class="tk-a answer tk-live">${lv.error ? `<div class="error">${esc(lv.error)}</div>` : lv.text ? md(shortQuotes(lv.text)) : `<span class="dots"><i></i><i></i><i></i></span>`}</div>` : "";
    const go = c.kind !== "talks" && c.turns.length ? `<button type="button" class="r-link" data-act="tk-go" data-tk-go="${esc(c.id)}">Перейти</button>` : "";
    return `<article class="tk-talk" data-talk="${esc(c.id)}">${quote}${turns}${now}
      <p class="tk-meta">${[esc(S().when(c.at)), esc(where)].filter(Boolean).join(" · ")}${go ? ` · ${go}` : ""}</p></article>`;
  }
  function formHtml() {
    const b = sel ? S().book(sel) : null;
    if (sel && !b) return ""; // a book gone from «Мої книжки»: its talks only
    const chip = sel === "" ? "Без книжки" : `Про «${esc(b.title)}»`;
    const busy = !!live?.busy;
    return `<form class="tk-form" id="tk-form"><div class="tk-fw"><span class="tk-chip">${chip}</span>
      <div class="tk-field"><textarea id="tk-q" rows="1" placeholder="Запитати…" enterkeyhint="send" aria-label="Питання">${esc(draft)}</textarea>
      <button type="submit" class="tk-send" aria-label="Запитати"${busy ? " disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></div></div></form>`;
  }
  const QMARK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v10H10l-5 4z"/></svg>`;

  // ---------- Asking ----------
  const newId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  function ask(q) {
    q = q.trim();
    if (!q || live?.busy) return;
    const k = sel;
    const b = k ? S().book(k) : null;
    if (k && !b) return;
    let t = threads.get(key(k));
    if (!t || typeof t === "string") threads.set(key(k), (t = { talks: [], earlier: 0 }));
    let talk = cont && cont.key === k && !(k === "" && fresh) ? cont.talk : null;
    if (!talk) {
      talk = { id: newId(), kind: k === "" ? "talks" : b.paper ? "paperChats" : "chats", at: Date.now(), turns: [], messages: null, sel: "", page: b?.paper ? b.page || 0 : 0, chapter: "", here: true };
      t.talks.push(talk);
      cont = { key: k, talk };
      fresh = false;
    }
    const context = k === "" ? { free: true, question: q }
      : b.paper ? { paper: true, book: b.path, bookTitle: b.title, author: (b.authors || []).join(", "), page: b.page || 0, chapter: "", question: q }
      : { selection: "", bookTitle: b.title, author: (b.authors || []).join(", "), pct: b.pct || 0, question: q };
    const request = talk.messages ? { messages: [...talk.messages, { role: "user", content: q }] } : { context, mode: "explain" };
    live = { key: k, talk, q, text: "", busy: true, error: null, reqId: `${talk.id}-${Date.now()}` };
    draft = "";
    window.ReadingTime?.count(k === "" ? "tk-ask-free" : "tk-ask");
    rer();
    setTimeout(toEnd, 0);
    window.reader.explain(live.reqId, request);
  }
  window.reader?.onAiEvent?.((reqId, ev) => {
    if (!live || live.reqId !== reqId) return;
    if (ev.type === "text") {
      live.text += ev.text;
      const el = document.querySelector(`[data-talk="${live.talk.id}"] .tk-live`);
      const fl = $(".tk-flow");
      const atEnd = fl && fl.scrollHeight - fl.scrollTop - fl.clientHeight < 40;
      if (el) el.innerHTML = md(shortQuotes(live.text));
      if (atEnd && !phone()) fl.scrollTop = fl.scrollHeight; // the answer grows in view
      return;
    }
    live.busy = false;
    const { talk, key: k } = live;
    if (ev.type === "done" && live.text) {
      talk.messages = ev.messages;
      talk.turns = [...talk.turns, { q: live.q, a: live.text }];
      talk.go = true;
      live = null;
      save(k, talk, ev.model);
    } else {
      live.error = ev.type === "aborted" ? "Зупинено." : ev.type === "done" ? "Порожня відповідь." : ev.message || "Не вдалося отримати відповідь.";
      if (!talk.turns.length) setTimeout(() => {
        // A first question that failed goes, its words back in the field.
        const t = threads.get(key(k));
        if (t && typeof t !== "string") t.talks = t.talks.filter((x) => x !== talk);
        if (cont?.talk === talk) cont = null;
        if (!draft) draft = live?.q || "";
        live = null;
        if (shown()) rer();
      }, 2500);
    }
    if (shown()) rer();
  });
  async function save(k, talk, model) {
    const body = { turns: talk.turns, messages: talk.messages, at: talk.at };
    try {
      if (talk.kind === "talks") await window.reader.talkSave(talk.id, body);
      else if (talk.kind === "paperChats") await window.reader.paperChatSave(k, { id: talk.id, ...body, sel: "", page: talk.page });
      else await window.reader.chatSave(k, { id: talk.id, ...body, talks: true, mode: "explain", sel: "", chapter: "", model: model || "" });
    } catch {}
    // The row goes to the top with the new question.
    if (list && list !== "fail") {
      const n = 1;
      if (k === "") list.free = [{ id: talk.id, at: Date.now(), n, q: talk.turns.at(-1).q }, ...list.free.filter((x) => x.id !== talk.id)];
      else {
        const r = list.books.find((x) => x.book === k) || { book: k, paper: talk.kind === "paperChats", n: 0 };
        Object.assign(r, { at: Date.now(), q: talk.turns.at(-1).q, sel: "", n: r.n + 1 });
        list.books = [r, ...list.books.filter((x) => x.book !== k)];
      }
    }
    if (shown()) rer();
  }

  // ---------- Taps ----------
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act^='tk-']");
    if (!el || !shown()) return;
    const act = el.dataset.act;
    if (act === "tk-row") {
      sel = el.dataset.tk;
      if (cont && cont.key !== sel) cont = null;
      loadThread(sel);
      rer();
      setTimeout(toEnd, 0);
      return;
    }
    if (act === "tk-new") {
      sel = "";
      fresh = true;
      cont = null;
      if (!threads.has(key(""))) loadThread("");
      rer();
      setTimeout(() => ($("#tk-q")?.focus(), toEnd()), 0);
      return;
    }
    if (act === "tk-back") return back();
    if (act === "tk-earlier") return loadThread(sel, true);
    if (act === "tk-go") {
      const t = threads.get(key(sel));
      const c = t && typeof t !== "string" && t.talks.find((x) => x.id === el.dataset.tkGo);
      if (c) S().go({ kind: c.kind === "paperChats" ? "paperChat" : "chat", book: sel, id: c.id, cfi: c.cfi, posKey: c.posKey });
    }
  });
  document.addEventListener("input", (e) => {
    if (e.target.id !== "tk-q") return;
    draft = e.target.value;
    e.target.style.height = "auto";
    e.target.style.height = `${Math.min(e.target.scrollHeight, 200)}px`;
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.id !== "tk-q" || e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    ask(e.target.value);
  });
  document.addEventListener("submit", (e) => {
    if (e.target.id !== "tk-form") return;
    e.preventDefault();
    ask($("#tk-q").value);
  });

  window.Talks = { html, enter, back, typing, load, brief, pick };
})();

// «Домашня бібліотека» (Max 2026-11-30, variant А of canvas RdT5nANrUni7WkrJKKBoZv; was «Полиці» of 2026-11-27, canvas
// H7RtPE5ytNgCN2uEt22xD7): one's paper books at home, one unnamed library, a page of the panel (Max 2026-12-02; home.js
// `libHtml` draws it from `lib()`). Books come from photos of the spines (Sonnet reads them) or a pasted list (Haiku),
// each found in the catalog; the reader takes off what is wrong and saves. «Поділитися» gives a link (/p/<key> →
// /?shelf=<key>); a friend who opens it presses «Стежити», and «Хочу прочитати» → «Є в друзів» shows which wanted books stand
// there (want.js; the card's «У друзів»). A friend's library is a page of its own (page «shelves»). They talk outside
// the app: no messages, no contacts here.
// Server: server/shelves.js and /api/shelves* in server/index.js. Taps count by data-act (reading-time.js): act-shelf-*.
(() => {
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ESC[c]);
  const $ = (s) => document.querySelector(s);
  const SPIN = `<span class="spinner"></span>`;
  const CAM = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>`;
  const SHARE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M6 12v7h12v-7"/></svg>`;
  const LOUPE = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>`;
  const LIST = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>`;
  const plural = (n, a, b, c) => ((t, u) => (t > 10 && t < 20 ? c : u === 1 ? a : u >= 2 && u <= 4 ? b : c))(n % 100, n % 10);
  const nb = (n) => `${n} ${plural(n, "книжка", "книжки", "книжок")}`;
  const low = (s) => (s && !/^.\p{Lu}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s || "");
  const first = (who) => String(who || "").split(" ")[0];
  const fail = (err) => window.showNotice?.(err instanceof TypeError ? "Немає з'єднання." : err.message || "Не вийшло.", false);
  const cover = (b, url = b.c) => window.Shell.rcover({ title: b.t || "", authors: [b.a || ""] }, url || null);
  const shown = () => $("#shell")?.dataset.page === "shelves";

  let data = null; // { lib: { id, about, books, link, seen } | null, mine: [{ id, n, … }], follows: [{ o, id, name, who, n, covers }] }
  let failed = false;
  let at = "list"; // list (= back where it was opened) | of:<o>:<id> | link:<key> | review
  let from = "home"; // the page a friend's library or a review was opened from: «Мої книжки», «Хочу прочитати» or «Домашня бібліотека»
  let cur = null; // the library on screen or in a sheet: { kind, id, o, who, books, link, seen, own, on, key } | { error }
  let q = ""; // the search on a shelf
  let rev = null; // books for the library: { target, books, wait, done, total, errors }

  // The device's copy, read before the home's first draw (home.js `hydrate`).
  async function kept() {
    const k = await window.reader?.kept?.("/api/shelves");
    if (k && !data) data = k;
  }
  async function load(fresh = false) {
    try {
      data = await window.reader.shelves();
      failed = false;
    } catch {
      failed = !data;
    }
    if (shown()) redraw();
    else if (["home", "want", "lib"].includes($("#shell")?.dataset.page)) window.Shell.render();
    // «Хочу прочитати» names the friends' shelves; drawn again once they are here.
  }
  // Offline (web-bridge.js `viewed`): the server's answer came late, or what was changed here was sent. The shelf on
  // screen takes its books again in place (go() would scroll to the top).
  async function fresh(url) {
    if (!shown()) return;
    if (!url || url === "/api/shelves") load();
    if (url === "/api/shelves") return;
    const [kind, a, b] = at.split(":");
    if (kind !== "of") return;
    const was = at;
    try {
      const r = await window.reader.shelfOf(a, b);
      if (at !== was || !cur || cur.error) return;
      const { id, o } = cur;
      Object.assign(cur, r.shelf || r, { id, o });
      redraw();
    } catch {}
  }
  document.addEventListener("chytai:synced", () => fresh());
  document.addEventListener("chytai:view", (e) => /^\/api\/shelves/.test(e.detail) && fresh(e.detail));
  // Asked by «Хочу прочитати» when it opens, once.
  let ensured = false;
  const ensure = () => !ensured && !settings.guest && window.reader?.shelves && ((ensured = true), load(true));
  const redraw = () => {
    const el = document.activeElement?.matches?.(".sh-q") ? document.activeElement : null;
    const caret = el ? [el.selectionStart, el.selectionEnd] : null;
    window.Shell.rerender();
    const n = caret && $(".sh-q");
    if (n) n.focus({ preventScroll: true }), n.setSelectionRange(...caret);
  };
  // Whose library: «Макс» (a shelf named before 2026-11-30 that its owner's app hasn't merged yet: «Макс, офіс»).
  const label = (s) => (s.name ? `${first(s.who)}, ${low(s.name)}` : first(s.who));
  // The own library as «Мої книжки» draws it and the sheets act on it.
  const own = () => (data?.lib ? { kind: "mine", ...data.lib } : null);

  // ——— the page ———
  const fan = (covers) => `<span class="sh-fan">${(covers || []).slice(0, 3).map((c) => cover({}, c)).join("") || cover({ t: "" })}</span>`;
  const row = (s, open, sub) => `<button type="button" class="sh-row" data-sh-open="${esc(open)}" data-act="shelf-open">${fan(s.covers)}<span class="sh-x"><span class="r-frow-t">${esc(s.title)}</span><span class="r-frow-a">${esc(sub)}</span></span><span class="sh-chev">›</span></button>`;
  const head = (t, n, aside = "") => `<div class="r-sec-head"><h2>${t}${n != null ? ` · ${n}` : ""}</h2>${aside}</div>`;
  const FROM = { want: "Хочу прочитати", lib: "Домашня бібліотека", home: "Мої книжки" };
  const upTo = () => `<p class="sh-up"><button type="button" class="r-link" data-sh="list">← ${FROM[from] || FROM.home}</button></p>`;
  const libTitle = (who) => `Домашня бібліотека · ${esc(first(who))}`;

  // Friends' shelves for «Хочу прочитати» → «Є в друзів» (want.js).
  const friendRows = () => (data?.follows || []).map((s) => row({ ...s, title: label(s) }, `of:${s.o}:${s.id}`, nb(s.n))).join("");
  function grid(list) {
    return `<div class="r-want-g">${list.map(([b, i]) => `<div class="r-want-b"><button type="button" class="r-want-c" data-sh-book="${i}" data-act="shelf-book">${cover(b)}<span class="r-want-t">${esc(b.t)}</span></button></div>`).join("")}</div>`;
  }
  // A friend's library (followed, or opened by its link before «Стежити»).
  function shelfHtml() {
    if (!cur) return `<section class="r-want sh">${upTo()}<p class="r-empty">${SPIN}Відкриваю…</p></section>`;
    if (cur.error) return `<section class="r-want sh">${upTo()}<p class="r-empty">${esc(cur.error)}</p></section>`;
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const all = cur.books.map((b, i) => [b, i]);
    const list = all.filter(([b]) => words.every((w) => `${b.t} ${b.a}`.toLowerCase().includes(w)));
    // The books one wants come first.
    const want = window.Want?.books?.() || [];
    const wanted = want.length ? all.filter(([b]) => b.h && want.some((w) => w.href === b.h || (w.other || []).some((v) => v.href === b.h))) : [];
    const acts =
      cur.kind === "link" && !cur.on
        ? `<p class="sh-acts"><button type="button" class="r-pill" data-sh="follow" data-act="shelf-follow">Стежити</button></p><p class="r-want-p">Бібліотека і її книжки будуть у «Хочу прочитати».</p>`
        : `<p class="sh-acts"><button type="button" class="r-pill-line" data-sh="unfollow" data-act="shelf-unfollow" title="Більше не стежити">✓ Стежу</button></p>`;
    const search = cur.books.length > 12 ? `<label class="r-search sh-search">${LOUPE}<input class="sh-q" type="search" placeholder="Шукати в бібліотеці" autocomplete="off" enterkeyhint="search" value="${esc(q)}" /><button type="button" class="r-qx" aria-label="Стерти">×</button></label>` : "";
    const empty = !cur.books.length ? `<p class="r-want-p">Поки порожньо.</p>` : "";
    return `<section class="r-want sh">${upTo()}<h1 class="r-jh sh-h">${libTitle(cur.who)}</h1>
      <p class="r-want-p sh-sub">${nb(cur.books.length)}</p>${cur.about ? `<p class="sh-about">${esc(cur.about)}</p>` : ""}${acts}${search}${empty}
      ${wanted.length && !q ? head("Є у вашому «Хочу прочитати»", wanted.length) + grid(wanted) : ""}
      ${cur.books.length ? head(q ? "Знайшлося" : "Усі", list.length) + grid(list) : ""}</section>`;
  }

  // After photos or a pasted list: what was found, ticks to take off; the ones the catalog lacks apart.
  function reviewHtml() {
    const r = rev;
    const rowR = (b, i) => `<label class="sh-rrow${b.miss ? " sh-miss" : ""}">${b.miss ? `<span class="sh-blank"></span>` : cover(b)}<span class="r-frow-x"><span class="r-frow-t">${esc(b.t)}</span><span class="r-frow-a">${esc(b.a || "Без автора")}</span></span><input type="checkbox" data-sh-tick="${i}"${b.off ? "" : " checked"} /></label>`;
    const found = r.books.map((b, i) => [b, i]).filter(([b]) => !b.miss);
    const miss = r.books.map((b, i) => [b, i]).filter(([b]) => b.miss);
    const on = r.books.filter((b) => !b.off).length;
    const wait = r.wait ? `<p class="sh-wait">${SPIN}${esc(r.wait)}</p>` : "";
    const errs = r.errors.length ? `<p class="r-want-p sh-err">${esc(r.errors[r.errors.length - 1])}</p>` : "";
    const none = !r.wait && !r.books.length ? `<p class="r-want-p">Книжок не знайшли. Спробуйте фото ближче, щоб корінці було видно, або вставте список.</p>` : "";
    const lead = r.books.length ? `<p class="r-want-p">${r.total > 1 ? `З ${r.total} фото знайшли` : "Знайшли"} ${nb(r.books.length)}. Зніміть позначку із зайвих.</p>` : "";
    return `<section class="r-want sh">${upTo()}<h1 class="r-jh sh-h">Домашня бібліотека</h1>${lead}${wait}${errs}${none}
      ${found.length ? head("Знайшли", found.length) + `<div class="sh-rev">${found.map(([b, i]) => rowR(b, i)).join("")}</div>` : ""}
      ${miss.length ? head("Немає в каталозі", miss.length) + `<div class="sh-rev">${miss.map(([b, i]) => rowR(b, i)).join("")}</div>` : ""}
      <p class="sh-acts"><button type="button" class="r-pill-line" data-sh="photo" data-act="shelf-photo">+ Ще фото</button><button type="button" class="r-pill-line" data-sh="paste" data-act="shelf-paste">Вставити список</button></p>
      <div class="sh-save"><button type="button" class="r-pill" data-sh="save" data-act="shelf-save"${on && !r.wait ? "" : " disabled"}>Додати в бібліотеку</button><span>${on ? nb(on) : ""}</span></div></section>`;
  }

  // The phone's header names what is on screen.
  function title() {
    if (at === "review" || !cur || cur.error) return "Домашня бібліотека";
    return `Домашня бібліотека · ${first(cur.who)}`;
  }
  function html() {
    $("#shell").classList.add("sh-deep"); // «‹» in the phone's header
    const h = $(".r-head-p h1");
    if (h) h.textContent = title();
    if (at === "review" && rev) return reviewHtml();
    return shelfHtml();
  }

  // ——— moving between them ———
  async function go(next) {
    // Back to the page it was opened from, with the library asked again; one's own library has its page.
    if (next === "list") return (at = "list"), (cur = null), (q = ""), window.Shell.setPage(from), load();
    if (next.startsWith("mine:")) return (at = "list"), (cur = null), window.Shell.showLib?.(), load();
    if (!shown()) from = ((p) => (FROM[p] ? p : "home"))($("#shell")?.dataset.page);
    at = next;
    q = "";
    cur = null;
    if (!shown()) (going = true), window.Shell.setPage("shelves"), (going = false);
    $("#home").scrollTop = 0;
    redraw();
    if (next === "review") return;
    const [kind, a, b] = next.split(":");
    try {
      const r = kind === "of" ? await window.reader.shelfOf(a, b) : await window.reader.shelfByKey(a);
      if (at !== next) return;
      const s = r.shelf || r;
      cur = { kind, key: kind === "link" ? a : "", ...s, id: s.id ?? a, o: s.o ?? (kind === "of" ? a : "") };
      if (kind === "of") cur.id = b;
      // One's own link, or one already added: the library as it is.
      if (kind === "link" && r.own) return go(`mine:${r.id}`);
      if (kind === "link" && r.on) return go(`of:${r.o}:${r.id}`);
      // A friend's library puts one's wanted books first: the list, if «Хочу прочитати» hasn't been asked yet.
      if (!window.Want?.books?.().length) window.Want?.refresh?.().then(() => at === next && shown() && redraw());
    } catch (err) {
      if (at !== next) return;
      cur = { error: err instanceof TypeError ? "Немає з'єднання." : err.message || "Не вийшло." };
    }
    if (shown()) redraw();
  }
  // Android's back and Esc: from a shelf to the list first.
  function back() {
    if (!shown() || at === "list") return false;
    go("list");
    return true;
  }
  // The page «shelves» from elsewhere: back to the list (a review in progress stays).
  let going = false;
  function enter() {
    if (going) return;
    if (!(at === "review" && rev)) (at = "list"), (cur = null), (q = "");
    load();
  }

  // ——— sheets (#shelf-dialog, like «Мої бібліотеки») ———
  const dlg = () => $("#shelf-dialog");
  let onDone = null; // what «Готово» / the main button does
  function sheet(h, sub, body, done = "Готово", then = null) {
    const d = dlg();
    d.querySelector("h2").textContent = h;
    d.querySelector("#sd-sub").textContent = sub;
    d.querySelector("#sd-sub").hidden = !sub;
    d.querySelector("#sd-body").innerHTML = body;
    d.querySelector(".ab-foot .r-pill").textContent = done;
    onDone = then;
    if (!d.open) d.showModal();
    document.activeElement?.blur?.();
  }
  // «+ Додати книжки»: a photo of the shelves or a pasted list.
  function newSheet() {
    sheet("Додати книжки", "У домашню бібліотеку.", `
      <div class="sh-ways">
        <button type="button" class="sh-way" data-sh="photo" data-act="shelf-photo">${CAM}<span><b>Сфотографувати полицю</b><small>Щоб корінці було видно. Можна кілька фото</small></span></button>
        <button type="button" class="sh-way" data-sh="paste" data-act="shelf-paste">${LIST}<span><b>Вставити список</b><small>Назва й автор, кожна з нового рядка</small></span></button>
      </div>`, "Скасувати");
  }
  function startReview() {
    if (at === "review" && rev) return; // more photos for the same review
    rev = { target: data?.lib?.id || null, books: [], wait: "", done: 0, total: 0, errors: [] };
    go("review");
  }
  const keyOf = (b) => b.h || `${String(b.t).toLowerCase()}|${String(b.a).toLowerCase()}`;
  function addFound(list) {
    const have = new Set(rev.books.map(keyOf));
    for (const b of list || []) if (!have.has(keyOf(b))) have.add(keyOf(b)), rev.books.push(b);
  }
  function pickPhotos() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.multiple = true;
      input.onchange = () => resolve([...(input.files || [])].slice(0, 20));
      input.click();
    });
  }
  async function photos() {
    const files = await pickPhotos();
    if (!files.length) return;
    if (dlg().open) dlg().close();
    startReview();
    rev.total += files.length;
    for (const f of files) {
      rev.wait = `Читаю корінці: ${rev.done + 1} з ${rev.total} фото${rev.books.length ? `, ${nb(rev.books.length)}` : ""}`;
      if (shown() && at === "review") redraw();
      try {
        const blob = await window.Paper.shrink(f, 1600);
        const r = await window.reader.shelfRead(blob);
        addFound(r.books);
      } catch (err) {
        rev.errors.push(err instanceof TypeError ? "Немає з'єднання." : err.message || "Фото не прочиталося.");
      }
      rev.done++;
    }
    rev.wait = "";
    if (shown() && at === "review") redraw();
  }
  function pasteSheet() {
    sheet("Вставити список", "Назва й автор, кожна з нового рядка. Підійде й список з ChatGPT.", `<textarea class="sh-paste" rows="10" placeholder="Кобзар — Тарас Шевченко"></textarea>`, "Знайти книжки", async () => {
      const text = dlg().querySelector(".sh-paste").value.trim();
      if (text.length < 3) return;
      dlg().close();
      startReview();
      rev.wait = "Шукаю книжки…";
      redraw();
      try {
        const r = await window.reader.shelfRead(text);
        addFound(r.books);
      } catch (err) {
        rev.errors.push(err instanceof TypeError ? "Немає з'єднання." : err.message || "Список не прочитався.");
      }
      rev.wait = "";
      if (shown() && at === "review") redraw();
    });
    setTimeout(() => dlg().querySelector(".sh-paste")?.focus(), 50);
  }
  async function save(btn) {
    const add = rev.books.filter((b) => !b.off).map(({ t, a, h, c }) => ({ t, a, h, c }));
    if (!add.length) return;
    btn.disabled = true;
    try {
      const id = rev.target || (await window.reader.shelfNew()).shelf.id;
      rev.target = id;
      await window.reader.shelfChange(id, { add });
      rev = null;
      go("mine:");
    } catch (err) {
      btn.disabled = false;
      fail(err);
    }
  }

  // The link and «Копіювати» (an icon, a tick once copied) sit under the library's books (Max 2026-11-30); its
  // «Налаштування» sheet keeps the rest: the owner's words for friends (Max 2026-11-28, «чи даю я книжки»; shown on top
  // of the library to whoever opens it), who follows, a new link.
  const COPY = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>`;
  const BIN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>`;
  const PEN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>`;
  const DONE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`;
  async function shareSheet(fresh = false) {
    const s = (cur = own());
    if (!s) return;
    const was = dlg().open ? dlg().querySelector(".sh-about-in")?.value : null;
    sheet("Налаштування бібліотеки", "", `<p class="lb-note">${SPIN}</p>`, "Готово", saveAbout);
    if (fresh) {
      try {
        const link = (await window.reader.shelfShare(s.id, true)).link;
        if (data?.lib) data.lib.link = link;
        window.Shell.render();
      } catch (err) {
        return (dlg().querySelector("#sd-body").innerHTML = `<p class="lb-note">${esc(err instanceof TypeError ? "Немає з'єднання." : err.message)}</p>`);
      }
    }
    const who = s.seen?.length
      ? `<p class="lb-note sh-sh">Стежать:</p><ul class="lb-list sh-who">${s.seen.map((p) => `<li><label>${esc(p.name)}${p.username ? ` <small>@${esc(p.username)}</small>` : ""}<button type="button" class="r-link" data-sh-kick="${esc(p.id)}" data-act="shelf-kick">Прибрати</button></label></li>`).join("")}</ul>`
      : `<p class="lb-note sh-sh">Поки ніхто не стежить.</p>`;
    dlg().querySelector("#sd-body").innerHTML = `<textarea class="sh-about-in" rows="3" maxlength="1000" placeholder="Кілька слів для друзів: чи даєте книжки почитати…">${esc(was ?? s.about ?? "")}</textarea>
      ${who}<p class="lb-note"><button type="button" class="r-link" data-sh="fresh" data-act="shelf-fresh">Нове посилання</button> · старе перестане працювати</p>`;
  }
  async function saveAbout() {
    const box = dlg().querySelector(".sh-about-in");
    dlg().close();
    const s = own();
    if (!box || !s) return;
    const about = box.value.trim().slice(0, 1000);
    if (about === (s.about || "")) return;
    try {
      await window.reader.shelfChange(s.id, { about });
      data.lib.about = about;
      load();
    } catch (err) {
      fail(err);
    }
  }
  async function copy(btn) {
    const input = btn.closest(".sh-link").querySelector("input");
    try {
      await navigator.clipboard.writeText(input.value);
      btn.innerHTML = DONE;
      btn.title = btn.ariaLabel = "Скопійовано";
      btn.classList.add("on");
    } catch {
      input.select();
    }
  }
  async function kick(btn) {
    btn.disabled = true;
    try {
      await window.reader.shelfKick(cur.id, btn.dataset.shKick);
      cur.seen = cur.seen.filter((p) => p.id !== btn.dataset.shKick);
      if (data?.lib) data.lib.seen = cur.seen;
      btn.closest("li").remove();
    } catch (err) {
      btn.disabled = false;
      fail(err);
    }
  }
  async function follow(btn) {
    btn.disabled = true;
    try {
      const r = await window.reader.shelfFollow(cur.key);
      go(`of:${r.o}:${r.id}`);
      load();
      window.Want?.refresh?.();
    } catch (err) {
      btn.disabled = false;
      fail(err);
    }
  }
  async function unfollow(btn) {
    btn.disabled = true;
    try {
      await window.reader.shelfUnfollow(cur.o, cur.id);
      go("list");
      window.Want?.refresh?.();
    } catch (err) {
      btn.disabled = false;
      fail(err);
    }
  }

  // A book's card. In one's own library (Max 2026-11-30, «у бібліотеці немає статусів»): no buttons, only «Про книжку»,
  // the book's page and «Прибрати з бібліотеки». On a friend's, whose it is, to ask them for it, and «Хочу прочитати».
  function bookCard(i, mine = false) {
    if (mine) cur = own();
    const b = cur?.books?.[i];
    if (!b) return;
    const top = mine ? "" : `<div class="r-want-where"><div><span class="r-want-k">Бібліотека</span><span>${esc(label(cur))}<span class="r-want-m"><br>Напишіть, щоб позичити</span></span></div></div>`;
    const drop = mine ? `<p class="mn-dropp"><button type="button" class="r-link mn-drop" data-sh-drop="${i}" data-act="shelf-drop">Прибрати з бібліотеки</button></p>` : "";
    const book = { title: b.t, author: b.a, cover: b.c || "", href: b.h || "" };
    const draw = () => window.Paper.card(book, { top: top + (mine ? "" : `<div id="mn-fold"></div>`), site: b.h, noAdd: true, foot: `${mine ? "" : `<div id="mn-want"></div>`}${drop}` });
    mine ? draw() : window.Mentions?.want(book, draw);
  }
  async function drop(btn) {
    const i = Number(btn.dataset.shDrop);
    btn.disabled = true;
    try {
      const b = cur.books[i];
      await window.reader.shelfChange(cur.id, { drop: [i], dropBooks: [{ t: b.t, a: b.a, h: b.h || "" }] });
      if (data?.lib === cur || data?.lib?.id === cur.id) data.lib.books = data.lib.books.filter((x) => x !== b);
      $("#paper-found").close();
      window.Shell.render();
      load();
    } catch (err) {
      btn.disabled = false;
      fail(err);
    }
  }

  // ——— in «Хочу прочитати» (want.js) ———
  // Max 2026-12-02: «Домашня бібліотека» only for him for now (home.js), friends' libraries in «Хочу прочитати» too.
  const follows = () => (settings.owner ? data?.follows || [] : []);
  // Under a cover: whose library, «Макс» or «Макс +1».
  const cap = (b) => ((l) => (l.length ? (l.length > 1 ? `${first(l[0].who)} +${l.length - 1}` : label(l[0])) : ""))(b.shelves || []);
  // The card's first row in «Де взяти»: each friend's library that has it, a tap opens it.
  const cardRow = (b) =>
    b.shelves?.length && follows().length
      ? `<div><span class="r-want-k">У друзів</span><span>${b.shelves.map((s) => `<button type="button" class="r-link sh-to" data-sh-open="of:${esc(s.o)}:${esc(s.id)}" data-act="want-shelf-open">${esc(label(s))}</button>`).join("<br>")}<span class="r-want-m sh-ask"><br>Напишіть, щоб позичити</span></span></div>`
      : "";

  // ——— taps ———
  function click(e) {
    const o = e.target.closest("[data-sh-open]");
    if (o) {
      if ($("#paper-found").open) $("#paper-found").close();
      if (dlg().open) dlg().close();
      return go(o.dataset.shOpen);
    }
    const t = e.target.closest("[data-sh-book]");
    if (t && shown()) return bookCard(Number(t.dataset.shBook));
    const l = e.target.closest("[data-sh-lib]");
    if (l) return bookCard(Number(l.dataset.shLib), true);
    const a = e.target.closest("[data-sh]");
    if (!a) return;
    const k = a.dataset.sh;
    if (k === "list") return dlg().open && dlg().close(), go("list");
    if (k === "more") return newSheet();
    if (k === "photo") return photos();
    if (k === "paste") return pasteSheet();
    if (k === "save") return save(a);
    if (k === "share") return shareSheet();
    if (k === "fresh") return shareSheet(true);
    if (k === "copy") return copy(a);
    if (k === "follow") return follow(a);
    if (k === "unfollow") return unfollow(a);
  }
  document.addEventListener("click", click);
  // The phone header's ‹ goes back where the library was opened from.
  $(".r-head-p .r-back")?.addEventListener("click", (e) => back() && (e.stopPropagation(), e.preventDefault()), true);
  $("#paper-found").addEventListener("click", (e) => {
    const d = e.target.closest("[data-sh-drop]");
    if (d) drop(d);
  });
  const d = dlg();
  d.addEventListener("click", (e) => {
    const k = e.target.closest("[data-sh-kick]");
    if (k) return kick(k);
    // «Готово» / the sheet's main button: its own step, if it has one.
    const main = e.target.closest(".ab-foot .r-pill");
    if (main && onDone) e.preventDefault(), onDone();
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  });
  d.addEventListener("close", () => (onDone = null));
  $("#shell").addEventListener("change", (e) => {
    const box = e.target.closest("[data-sh-tick]");
    if (!box || !rev) return;
    rev.books[Number(box.dataset.shTick)].off = !box.checked;
    const on = rev.books.filter((b) => !b.off).length;
    const s = $(".sh-save");
    if (s) (s.querySelector("span").textContent = on ? nb(on) : ""), (s.querySelector("button").disabled = !on || !!rev.wait);
  });
  $("#shell").addEventListener("input", (e) => {
    if (!e.target.matches(".sh-q")) return;
    q = e.target.value;
    redraw();
  });

  // A library's link (/p/<key> → /?shelf=<key>): its page, with «Стежити».
  const key = new URLSearchParams(location.search).get("shelf");
  if (key) {
    history.replaceState(history.state, "", "/");
    // After home.js has shown the home screen (its own settingsReady step runs first).
    settingsReady.then(() => !settings.guest && go(`link:${key.replace(/[^A-Za-z0-9]/g, "")}`)).catch(() => {});
  }
  // The library for its page and the panel's count, a few seconds after the page loads (home.js asks at once when it draws).
  setTimeout(() => !document.body.classList.contains("guest") && !data && window.reader?.shelves && load(), 5000);

  // «Домашня бібліотека» (home.js `libHtml`): the own library, or null; asked when first wanted.
  let asked = false;
  function lib() {
    if (!data && !failed && !asked && window.reader?.shelves && !settings.guest) (asked = true), setTimeout(() => !data && load(), 0);
    return data?.lib || null;
  }
  const ready = () => !!data;
  // The library's link under its books: made once when it has none yet (the server keeps one key a library).
  let linking = false;
  function link() {
    const l = data?.lib;
    if (l && !l.link && !linking) {
      linking = true;
      window.reader.shelfShare(l.id, false).then((r) => r?.link && ((l.link = r.link), window.Shell.render())).catch(() => {}).finally(() => setTimeout(() => (linking = false), 30000));
    }
    return l?.link || "";
  }

  window.Shelves = { kept, waiting: () => !data && !failed, html, enter, back, go, cap, cardRow, follows, friendRows, ensure, label, lib, ready, link, COPY, DONE, BIN, PEN, from: () => from };
})();

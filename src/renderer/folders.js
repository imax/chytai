// «Папки» in «Мої книжки» (Max 2026-12-02, variant Б of canvas 8x6c9DMNExYh492FC9Ys3H: «Smart Folders, які групують
// книжки по темах чи по жанрах… щоб мені легше було знайти, що я хочу прочитати»); for everyone since the home
// clean-up of 2026-12-03 (variant Б of canvas EDWYboo6oWcNKDLfK9QpiK), only once the reader agrees (Max: «не робити
// зміни без нього»). From 6 books the grid has a card «Розкласти книжки по папках?» («Розкласти» / «Не треба», then
// never again) and the covers / list switch a third button «Папки»: folders on or off any time, kept while off
// (settings `folders.on`, `offer`). In place of the grid: «Читаю зараз», then a tile a folder (three covers fanned
// and the name, no cover twice) and «Покинуті», «Прочитані» last. Claude puts the shelf into folders once (POST /api/folders `sort`, Sonnet); a book that comes later goes into
// the folder that fits it (`place`, Haiku). «Змінити» = the sheet «Папки»: ≡ drags, the pencil renames (an empty name
// takes the folder away too), the bin deletes it (its books go into the others), «+ Нова папка» with a few words picks the books that fit
// (`pick`), «Налаштування»: how it works, a slider for how many folders (3–8, `n`), «Розкласти заново». A folder's page marks «Читаю» on the covers and has the
// covers / list switch of «Мої книжки». A book's menu has «Перенести в папку». Kept as the account's settings `folders`
// { list: [{ id, name, books: [paths] }], at }; a finished book shows only in «Прочитані». Taps: act-fd-*.
(() => {
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ESC[c]);
  const $ = (s) => document.querySelector(s);
  const plural = (n, a, b, c) => ((t, u) => (t > 10 && t < 20 ? c : u === 1 ? a : u >= 2 && u <= 4 ? b : c))(n % 100, n % 10);
  const nb = (n) => `${n} ${plural(n, "книжка", "книжки", "книжок")}`;
  const fail = (err) => window.showNotice?.(err instanceof TypeError ? "Немає з'єднання." : err.message || "Не вийшло.", false);
  const S = () => window.Shell;
  const OFFER = 6; // from this many books: the card and the switch's «Папки»
  const DONE = "done"; // «Прочитані», not a folder of its own
  const LEFT = "left"; // «Покинуті», the same
  // Folders that fill themselves (Max 2026-12-03, «авто фолдери»): first in the grid, a book here stays in its own
  // folder too; an empty one isn't drawn. «Читаю» (was «Недавно відкриті», the clean-up of 2026-12-03): every book
  // being read, the last opened first, not the one in «Читаю зараз»; «Нові»: every book added in 30 days and not read.
  const DAYS30 = 30 * 864e5;
  const AUTO = {
    "a-recent": { name: "Читаю", pick: (bs, cur) => bs.filter((b) => b !== cur && reading(b)).sort((x, y) => (y.openedAt || 0) - (x.openedAt || 0)) },
    "a-new": { name: "Нові", pick: (bs) => bs.filter((b) => !b.finished && b.addedAt > Date.now() - DAYS30).sort((x, y) => y.addedAt - x.addedAt) }, // all but read ones (Max 2026-12-03)
  };
  // Where they stand and which are hidden (Max 2026-12-03: «змінювати порядок для авто фолдерів теж… поставити їх внизу
  // або видалити»): `autoAt` {id: place among the sheet's rows}, `autoOff` [ids]. None kept = first, in AUTO's order.
  const autoAt = () => settings.folders?.autoAt || {};
  const autoOff = () => settings.folders?.autoOff || [];
  const extra = () => ((f) => ({ ...(f?.n ? { n: f.n } : {}), ...(f?.autoAt ? { autoAt: f.autoAt } : {}), ...(f?.autoOff?.length ? { autoOff: f.autoOff } : {}),
    ...(typeof f?.on === "boolean" ? { on: f.on } : {}), ...(f?.offer ? { offer: f.offer } : {}) }))(settings.folders);
  // The folders and the shown auto folders in the order the reader set.
  function arranged(out) {
    const rows = [...out];
    const pos = autoAt();
    Object.keys(AUTO).map((id, i) => [id, pos[id] ?? i]).sort((x, y) => x[1] - y[1])
      .forEach(([id, p]) => autoOff().includes(id) || rows.splice(Math.min(p, rows.length), 0, { id, name: AUTO[id].name, auto: true }));
    return rows;
  }
  const GRIP = `<span class="hs-grip" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 8h14M5 12h14M5 16h14"/></svg></span>`;
  const BIN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>`;
  const PEN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>`;

  let at = null; // the folder on page «folder»
  let busy = ""; // "sort" | "place" | "again": a question to Claude under way
  const tried = new Set(); // what failed since the page loaded: not asked again by itself
  let draft = null; // «+ Нова папка»: { name, books: [paths] | null, on: Set, wait }

  const list = () => (typeof settings !== "undefined" && settings.folders?.list) || [];
  // Folders shown: the reader said so (a shelf sorted before `on` existed counts as yes).
  const on = () => !!(typeof settings !== "undefined" && !settings.guest && (settings.folders?.on ?? list().length > 0));
  const touched = (b) => Math.max(b.openedAt || 0, b.addedAt || 0);
  const reading = (b) => !b.finished && !b.abandoned && (b.paper ? !!b.openedAt : b.pct >= 1 && b.pct < 99);
  const shelf = () => S().books().filter((b) => !(b.aside && (b.free || b.protected || b.paper)));
  const sendable = (books) => books.map((b) => ({ p: b.path, t: b.title, a: (b.authors || []).slice(0, 2).join(", ") }));
  // Reading first, then the last opened or added; a left book last.
  const order = (bs) => [...bs].sort((x, y) => !!x.abandoned - !!y.abandoned || reading(y) - reading(x) || touched(y) - touched(x));

  // Each folder's books as they stand: a book in no folder yet shows in the first until Claude places it.
  function groups(books) {
    const byPath = new Map(books.map((b) => [b.path, b]));
    const seen = new Set();
    const out = list().map((f) => ({ id: f.id, name: f.name, books: f.books.map((p) => byPath.get(p)).filter((b) => b && !seen.has(b.path) && seen.add(b.path)) }));
    const loose = books.filter((b) => !seen.has(b.path));
    if (out.length) out[0].books.push(...loose);
    return { out, loose };
  }
  function save() {
    settings.folders = { list: list().map((f) => ({ id: f.id, name: f.name, books: f.books })), at: Date.now(), ...extra() };
    window.reader.setSettings({ folders: settings.folders }).catch(() => {});
  }
  async function ask(mode, body = {}) {
    busy = mode;
    try {
      const r = await window.reader.folders({ mode: mode === "again" ? "sort" : mode, books: sendable(shelf()), ...body });
      if (r.folders !== undefined) settings.folders = r.folders;
      return r;
    } finally {
      busy = "";
    }
  }
  // The first time (or after «Розкласти заново» failed): the whole shelf.
  function sortLater() {
    if (busy || tried.has("sort")) return;
    tried.add("sort");
    ask("sort").then(() => S().rerender()).catch(() => S().rerender());
  }
  // Books that came after the folders were made.
  function placeLater(loose) {
    const key = loose.map((b) => b.path).sort().join("\n");
    if (busy || tried.has(`place:${key}`)) return;
    tried.add(`place:${key}`);
    setTimeout(() => ask("place").then(() => S().rerender()).catch(() => {}), 1500);
  }

  // «Мої книжки» under «Читаю зараз»: the tiles; else `plain({ fold, offer })`, the grid, with «Папки» on its switch from
  // 6 books and, until the reader answers it, the card that offers them. While Claude sorts the shelf the first time:
  // the grid under a line that says so.
  let cur = null; // the book in «Читаю зараз», out of «Читаю» and the fans
  const offered = () => settings.folders?.offer === "no" || list().length > 0;
  let offerSeen = false;
  function html(books, now, plain) {
    cur = now;
    const can = !settings.guest && (books.length >= OFFER || on());
    if (!can || !on()) {
      const offer = can && !offered() ? offerHtml(books) : "";
      if (offer && !offerSeen) (offerSeen = true), window.ReadingTime?.count?.("fd-offer");
      return plain({ fold: can, offer });
    }
    if (!list().length) {
      sortLater();
      return busy === "sort" ? plain({ fold: true, offer: `<p class="r-want-p fd-wait"><span class="spinner"></span>Claude розкладає книжки по папках…</p>` }) : plain({ fold: true });
    }
    const { out, loose } = groups(books);
    if (loose.some((b) => !b.finished)) placeLater(loose);
    // A cover shows in one fan only (the clean-up of 2026-12-03); a folder whose books are all in fans before it shows its own.
    const used = new Set(cur ? [cur.path] : []);
    const tile = (id, name, bs, quiet) => {
      const fresh = bs.filter((b) => !used.has(b.path)).slice(0, 3);
      const fan = fresh.length ? fresh : bs.slice(0, 1);
      fan.forEach((b) => used.add(b.path));
      return `<button type="button" class="fd-tile${quiet ? " quiet" : ""}" data-act="fd-open" data-fd="${esc(id)}"><span class="fd-fan">${fan.map((b, i) => `<span class="fd-c c${i}">${S().rcover(b)}</span>`).join("")}</span>
        <span class="fd-n">${esc(name)}</span></button>`;
    };
    const tiles = arranged(out).map((f) => ((bs) => (bs.length ? tile(f.id, f.name, bs) : ""))(f.auto ? AUTO[f.id].pick(books, cur) : order(f.books.filter((b) => !b.finished && !b.abandoned))));
    const left = byTouch(books.filter((b) => b.abandoned && !b.finished));
    if (left.length) tiles.push(tile(LEFT, "Покинуті", left, true));
    const done = byTouch(books.filter((b) => b.finished));
    if (done.length) tiles.push(tile(DONE, "Прочитані", done, true));
    return `<section class="r-mine fd-mine">${S().head(`Мої книжки · ${books.length}`, `<button type="button" class="r-link fd-edit" data-act="fd-edit">Змінити</button>${S().viewSwitch(true)}`, !cur)}
      ${busy === "again" ? `<p class="r-want-p fd-wait"><span class="spinner"></span>Claude розкладає книжки по папках…</p>` : ""}<div class="fd-tiles">${tiles.join("")}</div></section>`;
  }
  const byTouch = (bs) => bs.sort((x, y) => touched(y) - touched(x));
  // The card over the grid: three covers, the question, «Розкласти» / «Не треба».
  function offerHtml(books) {
    const fan = books.filter((b) => b !== cur).slice(0, 3);
    return `<div class="fd-offer"><span class="fd-fan">${fan.map((b, i) => `<span class="fd-c c${i}">${S().rcover(b)}</span>`).join("")}</span>
      <h3>Розкласти книжки по папках?</h3><p>Claude складе папки за темами. Повернути сітку можна будь-коли.</p>
      <p class="fd-offer-acts"><button type="button" class="r-pill" data-act="fd-yes">Розкласти</button><button type="button" class="r-link" data-act="fd-no">Не треба</button></p></div>`;
  }
  // «Розкласти», or «Папки» on the switch: on (Claude sorts the shelf the first time); the grid or the list: off.
  function turn(yes) {
    if (on() === yes) return;
    window.ReadingTime?.count?.(yes ? "fd-on" : "fd-off");
    settings.folders = { list: list(), at: settings.folders?.at || Date.now(), ...extra(), on: yes };
    window.reader.setSettings({ folders: settings.folders }).catch(() => {});
    if (yes) tried.delete("sort");
    S().rerender();
  }
  function decline() {
    settings.folders = { list: list(), at: settings.folders?.at || Date.now(), ...extra(), offer: "no" };
    window.reader.setSettings({ folders: settings.folders }).catch(() => {});
    S().rerender();
  }

  // Page «folder»: the folder's books as «Мої книжки» drew them, each with its «⋯».
  function name() {
    return at === DONE ? "Прочитані" : at === LEFT ? "Покинуті" : AUTO[at]?.name || list().find((f) => f.id === at)?.name || "";
  }
  function pageHtml() {
    const books = shelf();
    let bs;
    if (at === DONE) bs = byTouch(books.filter((b) => b.finished));
    else if (at === LEFT) bs = byTouch(books.filter((b) => b.abandoned && !b.finished));
    else if (AUTO[at]) bs = AUTO[at].pick(books, cur);
    else bs = order((groups(books).out.find((f) => f.id === at)?.books || []).filter((b) => !b.finished && !b.abandoned));
    const now = at === DONE || at === LEFT || at === "a-recent" ? [] : bs.filter(reading); // «Читаю» says it in its name
    const sub = `<div class="fd-sub"><p class="r-want-p sh-sub">${nb(bs.length)}${now.length ? ` · ${now.length} читаю` : ""}</p>${bs.length ? S().viewSwitch() : ""}</div>`;
    // A book being read carries its «N%» on its cover, like «Прочитана» (Max: «просто 2% без «читаю»»; a paper book has none) (Max 2026-12-02: «як зрозуміти, яка з цих книжок
    // в статусі «Я читаю»?»; two blocks «Читаю» / «Решта» he didn't want). The list says it in its own column.
    // «Прочитані» says it in its name: no «Прочитана» on every cover there (Max 2026-12-02).
    const foot = (b) => (at === DONE ? "" : (reading(b) && !b.paper ? `<span class="r-done-tag fd-now">${b.pct}%</span>` : "") + S().mark(b));
    const body = bs.length ? S().bookGrid(bs, foot, at !== DONE) : `<p class="r-empty">Тут поки порожньо.</p>`;
    return `<section class="r-fold"><h1 class="r-jh">${esc(name())}</h1>${sub}${body}</section>`;
  }
  function open(id) {
    at = id;
    const t = $("#r-fold-t");
    if (t) t.textContent = name();
    S().setPage("folder");
  }

  // ---------- «Змінити»: the sheet «Папки» ----------
  function sheetHtml() {
    const books = shelf();
    const { out } = groups(books);
    const del = `<button type="button" class="fd-pen" data-act="fd-drop" aria-label="Видалити" title="Видалити">${BIN}</button>`;
    // An auto folder has no pencil (its name says how it fills) and can always go; a folder of one's own only while there are two.
    const rows = arranged(out).map((f) => {
      const n = f.auto ? AUTO[f.id].pick(books, cur).length : f.books.filter((b) => !b.finished && !b.abandoned).length;
      return `<div class="hs-row fd-row" data-k="${esc(f.id)}">${GRIP}<b>${esc(f.name)}<small>${nb(n)}</small></b>
        <span class="fd-ics">${f.auto ? del : `<button type="button" class="fd-pen" data-act="fd-rename" aria-label="Перейменувати" title="Перейменувати">${PEN}</button>${out.length > 1 ? del : ""}`}</span></div>`;
    }).join("");
    const gone = dropped ? `<p class="r-want-p fd-gone">Папку «${esc(dropped.name)}» видалено. <button type="button" class="r-link" data-act="fd-undo">Скасувати</button></p>` : "";
    // A hidden auto folder can come back here any time, not only right after it went.
    const off = autoOff().filter((id) => AUTO[id] && dropped?.id !== id);
    const back = off.map((id) => `<p class="r-want-p fd-gone">«${esc(AUTO[id].name)}» сховано. <button type="button" class="r-link" data-act="fd-show" data-fd="${esc(id)}">Повернути</button></p>`).join("");
    return `<div class="fd-sheet"><div class="hs-list fd-list">${rows}</div>${gone}${back}
      <p class="fd-tools"><button type="button" class="r-link fd-add" data-act="fd-new">+ Нова папка</button>
        <button type="button" class="r-link fd-again" data-act="fd-set">Налаштування</button></p></div>`;
  }
  function edit() {
    draft = null;
    dropped = null;
    S().sheet("Папки", sheetHtml());
  }
  function reorder() {
    const ids = [...document.querySelectorAll("#rs-body .fd-row")].map((r) => r.dataset.k);
    settings.folders.list = ids.map((id) => list().find((f) => f.id === id)).filter(Boolean);
    settings.folders.autoAt = { ...autoAt(), ...Object.fromEntries(ids.map((id, i) => [id, i]).filter(([id]) => AUTO[id])) };
    save();
    S().rerender();
  }
  function rename(row) {
    const f = list().find((x) => x.id === row.dataset.k);
    if (!f || row.querySelector("input")) return;
    const b = row.querySelector("b");
    b.innerHTML = `<input class="lb-q fd-name" maxlength="40" value="${esc(f.name)}" aria-label="Назва папки" />`;
    const input = b.querySelector("input");
    input.focus();
    input.select();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const v = input.value.replace(/\s+/g, " ").trim().slice(0, 40);
      if (v) f.name = v;
      // An empty name takes the folder away; its books go into the others (Claude places them).
      else if (list().length > 1) settings.folders.list = list().filter((x) => x !== f);
      save();
      S().sheet("Папки", sheetHtml());
      S().rerender();
    };
    input.addEventListener("blur", finish);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") e.preventDefault(), finish();
      if (e.key === "Escape") e.preventDefault(), (input.value = f.name), finish();
    });
  }
  // The bin beside the pencil (Max 2026-12-02: «стерти всю назву… максимально складно», a swipe was too much): the
  // folder goes, its books go into the others (Claude places them). The notice sits under an open dialog, so the way
  // back is a line under the list.
  let dropped = null; // { name, was }
  function drop(id) {
    if (AUTO[id]) {
      dropped = { id, name: AUTO[id].name, was: settings.folders };
      settings.folders = { ...settings.folders, autoOff: [...new Set([...autoOff(), id])] };
      save();
      S().sheet("Папки", sheetHtml());
      return S().rerender();
    }
    const f = list().find((x) => x.id === id);
    if (!f || list().length < 2) return;
    dropped = { name: f.name, was: settings.folders };
    settings.folders = { ...settings.folders, list: list().filter((x) => x !== f) };
    save();
    S().sheet("Папки", sheetHtml());
    S().rerender();
  }
  function show(id) {
    settings.folders = { ...settings.folders, autoOff: autoOff().filter((x) => x !== id) };
    save();
    S().sheet("Папки", sheetHtml());
    S().rerender();
  }
  function undrop() {
    if (!dropped) return;
    settings.folders = dropped.was;
    dropped = null;
    window.reader.setSettings({ folders: settings.folders }).catch(() => {});
    S().sheet("Папки", sheetHtml());
    S().rerender();
  }

  // «Налаштування» (Max 2026-12-02: in place of «Розкласти заново», «панель, яка пояснює, як це працює… слайдер для
  // кількості папок»; other ways to sort may come later): the words, the slider, «Розкласти заново».
  const np = (n) => `${n} ${plural(n, "папка", "папки", "папок")}`;
  const nNow = () => settings.folders?.n || Math.min(8, Math.max(3, list().length || 5));
  function setHtml() {
    const n = nNow();
    return `<div class="fd-sheet fd-set"><ul class="fd-how">
        <li>Нові книжки самі йдуть у папку, яка пасує.</li>
        <li>Дочитані лежать у «Прочитаних».</li>
        <li>Книжки, які ви читаєте, стоять у папці першими.</li>
        <li>Видалите папку, і її книжки розійдуться по інших.</li>
        <li>«Розкласти заново» складає всі папки з нуля: ваші назви, порядок і перенесені книжки зникнуть. «Скасувати» внизу поверне старі.</li></ul>
      <h3 class="fd-h">Скільки папок</h3>
      <div class="fd-range"><span>Менше</span><input type="range" min="3" max="8" step="1" value="${n}" aria-label="Скільки папок" /><span>Більше</span></div>
      <p class="r-want-p fd-n-now">${np(n)}</p>
      <p class="fd-btns"><button type="button" class="r-pill-line" data-act="fd-cancel">Назад</button><button type="button" class="r-pill" data-act="fd-again-go">Розкласти заново</button></p></div>`;
  }
  document.addEventListener("input", (e) => {
    if (!e.target.matches?.("#rs-body .fd-range input")) return;
    const t = $("#rs-body .fd-n-now");
    if (t) t.textContent = np(Number(e.target.value));
  });
  async function again() {
    const n = Number($("#rs-body .fd-range input")?.value) || nNow();
    const was = settings.folders;
    $("#r-sheet").close();
    S().rerender();
    try {
      const p = ask("again", { n });
      S().rerender();
      await p;
    } catch (err) {
      S().rerender();
      return fail(err);
    }
    S().rerender();
    window.showNotice?.("Книжки розкладено заново.", false);
    const undo = document.createElement("button");
    undo.className = "link notice-link";
    undo.textContent = "Скасувати";
    undo.onclick = () => {
      settings.folders = was;
      window.reader.setSettings({ folders: was }).catch(() => {});
      S().rerender();
      $("#notice").classList.add("hidden");
    };
    $("#notice .notice-text")?.append(" ", undo);
  }

  // «+ Нова папка»: a few words, Claude ticks the books that fit, «Створити» keeps the ticked ones there.
  function draftHtml() {
    const d = draft;
    const byPath = new Map(shelf().map((b) => [b.path, b]));
    let found = "";
    if (d.wait) found = `<p class="r-want-p"><span class="spinner"></span>Шукаємо у ваших книжках…</p>`;
    else if (d.books) {
      const bs = d.books.map((p) => byPath.get(p)).filter(Boolean);
      found = bs.length
        ? `<p class="r-want-p fd-found">Знайшли ${bs.length} з ваших книжок. Нові книжки про це теж підуть сюди.</p><ul class="fd-pick">${bs.map((b) => `<li><label>${S().rcover(b)}<span><b>${esc(b.title)}</b><small>${esc((b.authors || []).join(", "))}</small></span>
            <input type="checkbox" data-p="${esc(b.path)}"${d.on.has(b.path) ? " checked" : ""} /></label></li>`).join("")}</ul>`
        : `<p class="r-want-p fd-found">Не знайшли таких книжок. Спробуйте інші слова.</p>`;
    }
    return `<div class="fd-sheet fd-draft"><input class="lb-q fd-new-name" maxlength="40" placeholder="Кілька слів, наприклад «Давня Греція»" value="${esc(d.name)}" aria-label="Назва папки" />
      ${found}<p class="fd-btns"><button type="button" class="r-pill-line" data-act="fd-cancel">Скасувати</button><button type="button" class="r-pill" data-act="fd-create"${d.wait ? " disabled" : ""}>Створити</button></p></div>`;
  }
  function drawDraft() {
    S().sheet("Нова папка", draftHtml());
    const input = $("#rs-body .fd-new-name");
    if (input && !draft.books && !draft.wait) input.focus();
  }
  async function create() {
    const name = ($("#rs-body .fd-new-name")?.value || "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (!name) return $("#rs-body .fd-new-name")?.focus();
    // The words changed (or none asked yet): Claude looks first; the second «Створити» keeps the folder.
    if (!draft.books || draft.asked !== name) {
      Object.assign(draft, { name, wait: true, books: null });
      drawDraft();
      try {
        const r = await window.reader.folders({ mode: "pick", name, books: sendable(shelf()) });
        Object.assign(draft, { books: r.books || [], on: new Set(r.books || []), asked: name, wait: false });
      } catch (err) {
        draft.wait = false;
        drawDraft();
        return fail(err);
      }
      return drawDraft();
    }
    const books = [...draft.on];
    for (const f of list()) f.books = f.books.filter((p) => !draft.on.has(p));
    // A folder the new one emptied goes.
    settings.folders.list = [{ id: Math.random().toString(16).slice(2, 10), name, books }, ...list().filter((f) => f.books.length)].slice(0, 12);
    save();
    draft = null;
    $("#r-sheet").close();
    S().rerender();
  }

  // «Перенести в папку» from a book's «⋯».
  let moving = null;
  function move(b) {
    moving = b.path;
    const here = list().find((f) => f.books.includes(b.path))?.id;
    S().sheet("Перенести в папку", `<div class="fd-sheet fd-move">${list().map((f) => `<button type="button" class="rs-row" data-act="fd-to" data-fd="${esc(f.id)}"><span><b>${esc(f.name)}</b></span><i>${f.id === here ? "✓" : ""}</i></button>`).join("")}</div>`);
  }
  function moveTo(id) {
    for (const f of list()) f.books = f.books.filter((p) => p !== moving);
    list().find((f) => f.id === id)?.books.unshift(moving);
    moving = null;
    save();
    $("#r-sheet").close();
    S().rerender();
  }

  // A tap in the sheet while it holds the folders (home.js passes it before its own).
  function sheetTap(el) {
    const act = el.dataset.act;
    if (act === "fd-rename") return rename(el.closest(".fd-row"));
    if (act === "fd-drop") return drop(el.closest(".fd-row").dataset.k);
    if (act === "fd-undo") return undrop();
    if (act === "fd-show") return show(el.dataset.fd);
    if (act === "fd-new") return (draft = { name: "", books: null, on: new Set() }), drawDraft();
    if (act === "fd-set") return S().sheet("Налаштування папок", setHtml());
    if (act === "fd-again-go") return again();
    if (act === "fd-cancel") return edit();
    if (act === "fd-create") return create();
    if (act === "fd-to") return moveTo(el.dataset.fd);
  }
  document.addEventListener("change", (e) => {
    const box = e.target.closest?.("#rs-body .fd-pick input[type=checkbox]");
    if (!box || !draft) return;
    if (box.checked) draft.on.add(box.dataset.p);
    else draft.on.delete(box.dataset.p);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches?.("#rs-body .fd-new-name")) e.preventDefault(), create();
  });

  window.Folders = { on: () => on() && list().length > 0, shown: on, turn, decline, html, pageHtml, name, open, edit, move, reorder, sheetTap };
})();

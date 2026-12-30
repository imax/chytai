// Smileys on notes (Max 2026-12-30, «щоб їх відрізняти»): the notice «Додано в нотатки» offers the reader's own set for
// a few seconds; a note's smiley stands among its icons in the book's list (a tap changes it) and on its card in
// «Нотатки», and a row of them over each list filters it. The note keeps the smiley itself (`mark`), so changing the
// set (settings `noteMarks`, the sheet behind «+») leaves the old notes as they were. docs/reader/home.md.
window.NoteMarks = (() => {
  const DEFAULT = ["😂", "❤️", "🤔"];
  const MAX = 6;
  const IDEAS = ["😂", "❤️", "🤔", "🔥", "😍", "😢", "😮", "😡", "👍", "👎", "⭐", "💡", "❓", "❗", "📌", "✍️", "💬", "🧠", "🙏", "😈", "💀", "🌿", "🎯", "👀"];
  const FACE = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8.6 14.2c.8 1.2 2 1.9 3.4 1.9s2.6-.7 3.4-1.9M9 9.7v.6M15 9.7v.6"/></svg>`;
  const SHOWN_MS = 6000;
  const html = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

  // The smileys in what was typed, each whole (a family, a flag, a skin tone), «❤» as «❤️».
  function smileys(text) {
    const parts = window.Intl?.Segmenter ? [...new Intl.Segmenter("uk", { granularity: "grapheme" }).segment(text)].map((x) => x.segment) : [...text];
    return parts
      .filter((s) => s.length <= 32 && /\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|\u20e3/u.test(s))
      .map((s) => (/^\p{Extended_Pictographic}$/u.test(s) && !/\p{Emoji_Presentation}/u.test(s) ? `${s}\ufe0f` : s));
  }
  const set = () => (Array.isArray(settings?.noteMarks) ? settings.noteMarks : DEFAULT);
  function saveSet(list) {
    settings.noteMarks = [...new Set(list)].slice(0, MAX);
    window.reader.setSettings({ noteMarks: settings.noteMarks }).catch(() => {});
  }

  // The lists on screen follow the event; the server (or the offline queue) gets it with the note.
  function put(path, id, mark) {
    document.dispatchEvent(new CustomEvent("chytai:note-mark", { detail: { path, id, mark } }));
    return notesStore.notesUpdate(path, id, { mark }).catch((err) => err.message !== "login" && showNotice(`Не вдалося зберегти смайлик: ${err.message}`, false));
  }

  // ---------- The row of smileys: in the notice after saving and over a note's icon ----------
  const row = (now) => {
    const list = now && !set().includes(now) ? [now, ...set()] : set();
    return `<span class="nk-row">${list.map((m) => `<button type="button" class="nk-b${m === now ? " on" : ""}" data-mark="${html(m)}" data-act="note-mark-set" aria-pressed="${m === now}" aria-label="Смайлик ${html(m)}">${html(m)}</button>`).join("")}<button type="button" class="nk-b nk-plus" data-act="note-mark-own" title="Свої смайлики" aria-label="Свої смайлики">+</button></span>`;
  };
  function wire(box, note, done) {
    box.querySelector(".nk-row").onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      e.stopPropagation();
      if (b.classList.contains("nk-plus")) return done(0), sheet(note);
      const mark = b.dataset.mark === note.mark ? "" : b.dataset.mark;
      note.mark = mark;
      for (const x of box.querySelectorAll("[data-mark]")) x.classList.toggle("on", x.dataset.mark === mark), x.setAttribute("aria-pressed", x.dataset.mark === mark);
      put(note.path, note.id, mark);
      done(mark ? 700 : 0);
    };
  }
  // «Додано в нотатки» with the smileys; nothing pressed = a plain note.
  function saved(path, n, text = "Додано в нотатки") {
    toast(text);
    const el = $("#toast");
    clearTimeout(toastTimer);
    const hide = (ms) => (clearTimeout(toastTimer), (toastTimer = setTimeout(() => el.classList.remove("shown"), ms)));
    el.innerHTML = `<span>${html(text)}</span>${row(n.mark)}`;
    el.classList.add("nk");
    el.classList.toggle("nk-two", set().length > 3);
    wire(el, { path, id: n.id, mark: n.mark || "" }, hide);
    hide(SHOWN_MS);
  }

  let pop = null;
  function close() {
    pop?.remove();
    pop = null;
  }
  function pick(btn, path, n) {
    const again = pop?.btn === btn;
    close();
    if (again) return;
    pop = document.createElement("div");
    pop.id = "nk-pop";
    pop.btn = btn;
    pop.innerHTML = row(n.mark);
    document.body.append(pop);
    const r = btn.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - pop.offsetWidth / 2, innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = `${r.top - pop.offsetHeight - 6 < 8 ? r.bottom + 6 : r.top - pop.offsetHeight - 6}px`;
    wire(pop, { path, id: n.id, mark: n.mark || "" }, close);
  }
  document.addEventListener("pointerdown", (e) => pop && !pop.contains(e.target) && !pop.btn.contains(e.target) && close(), true);
  document.addEventListener("scroll", () => pop && close(), true);
  document.addEventListener("keydown", (e) => pop && e.key === "Escape" && (e.stopPropagation(), close()), true);

  // A note's icon among «Копіювати» and «Видалити».
  const icon = (n, attrs = "") => `<button type="button" class="n-ic nk-ic${n.mark ? " has" : ""}" data-act="note-mark" ${attrs} title="Смайлик" aria-label="${n.mark ? `Смайлик ${html(n.mark)}` : "Додати смайлик"}">${n.mark ? html(n.mark) : FACE}</button>`;

  // The filter over a list: the smileys its notes have, the reader's set first; "" when none has any.
  function chips(list, on, attr) {
    const n = new Map();
    for (const x of list) if (x.mark) n.set(x.mark, (n.get(x.mark) || 0) + 1);
    if (!n.size) return "";
    const order = [...set().filter((m) => n.has(m)), ...[...n.keys()].filter((m) => !set().includes(m))];
    const chip = (m, inner) => `<button type="button" class="nk-chip${m === on ? " on" : ""}" data-act="note-mark-filter" ${attr}="${html(m)}" aria-pressed="${m === on}">${inner}</button>`;
    return `<div class="nk-chips">${chip("", "Усі")}${order.map((m) => chip(m, `${html(m)} ${n.get(m)}`)).join("")}</div>`;
  }

  // ---------- «Смайлики для нотаток»: the reader's set (Max 2026-12-30, «щоб користувач обирав свої») ----------
  let forNote = null; // the note «+» was pressed for: a new smiley goes on it at once
  function sheetHtml() {
    const mine = set();
    const full = mine.length >= MAX;
    return `<div class="nk-sheet">
      <div class="nk-mine">${mine.map((m) => `<button type="button" class="nk-m" data-act="note-mark-drop" data-drop="${html(m)}" aria-label="Прибрати ${html(m)}">${html(m)}<i aria-hidden="true">×</i></button>`).join("") || `<p class="r-want-p">Смайликів немає.</p>`}</div>
      ${full ? `<p class="r-want-p">Щоб додати інший, приберіть один із шести.</p>` : `<input class="lb-q nk-own" type="text" autocomplete="off" placeholder="Свій смайлик з клавіатури" aria-label="Свій смайлик з клавіатури">
      <div class="nk-ideas">${IDEAS.filter((m) => !mine.includes(m)).map((m) => `<button type="button" class="nk-b" data-act="note-mark-add" data-add="${html(m)}" aria-label="Додати ${html(m)}">${html(m)}</button>`).join("")}</div>`}
    </div>`;
  }
  const redraw = () => window.Shell.sheet("Смайлики для нотаток", sheetHtml());
  function sheet(note) {
    forNote = note;
    redraw();
    document.activeElement?.blur?.(); // no keyboard over the ready ones
  }
  function add(list) {
    const fresh = list.filter((m) => !set().includes(m)).slice(0, MAX - set().length);
    if (fresh.length) saveSet([...set(), ...fresh]);
    const m = fresh[0] || list[0];
    if (m && forNote) (forNote.mark = m), put(forNote.path, forNote.id, m), (forNote = null);
    redraw();
  }
  $("#rs-body").addEventListener("click", (e) => {
    const drop = e.target.closest("[data-drop]");
    if (drop) return saveSet(set().filter((m) => m !== drop.dataset.drop)), redraw();
    const one = e.target.closest("[data-add]");
    if (one) add([one.dataset.add]);
  });
  $("#rs-body").addEventListener("input", (e) => {
    if (!e.target.matches(".nk-own")) return;
    const found = smileys(e.target.value);
    if (found.length) add(found);
  });

  return { saved, pick, icon, chips };
})();

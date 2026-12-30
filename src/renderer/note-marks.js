// Notes told apart (Max 2026-12-30) by a colour or a smiley: the notice «Додано в нотатки» offers them for a few seconds;
// a note's own stands among its icons in the book's list (a tap changes it) and on its card in «Нотатки», and a row of
// them over each list filters it. Max tries the colours, he alone; everyone else has neither, and the smileys are off
// till he says which stays (`kind`). A smiley is kept on the note itself (`mark`), so changing the reader's set
// (settings `noteMarks`, the sheet behind «+») leaves the old notes as they were; a colour is `color`, the usual ochre
// = none. docs/reader/home.md.
window.NoteMarks = (() => {
  const kind = () => (settings?.owner ? "color" : ""); // "color", "smiley" or "" (off)
  const COLORS = { ochre: "Звичайний колір", green: "Зелений", pink: "Рожевий" };
  const colors = () => kind() === "color";
  // What a note has: its colour (ochre when none was picked) or its smiley; "" when this is off.
  const of = (n) => (colors() ? n.color || "ochre" : kind() ? n.mark || "" : "");
  const face = (m) => (colors() ? `<i class="nk-dot" data-nc="${html(m)}"></i>` : html(m));
  const name = (m) => (colors() ? COLORS[m] : `Смайлик ${html(m)}`);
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
  const set = () => (colors() ? Object.keys(COLORS) : Array.isArray(settings?.noteMarks) ? settings.noteMarks : DEFAULT);
  function saveSet(list) {
    settings.noteMarks = [...new Set(list)].slice(0, MAX);
    window.reader.setSettings({ noteMarks: settings.noteMarks }).catch(() => {});
  }

  // The lists on screen follow the event; the server (or the offline queue) gets it with the note.
  function put(path, id, m) {
    const patch = colors() ? { color: m === "ochre" ? "" : m } : { mark: m };
    document.dispatchEvent(new CustomEvent("chytai:note-mark", { detail: { path, id, patch } }));
    return notesStore.notesUpdate(path, id, patch).catch((err) => err.message !== "login" && showNotice(`Не вдалося змінити нотатку: ${err.message}`, false));
  }

  // ---------- The row of smileys: in the notice after saving and over a note's icon ----------
  const row = (now) => {
    const list = now && !set().includes(now) ? [now, ...set()] : set();
    return `<span class="nk-row">${list.map((m) => `<button type="button" class="nk-b${m === now ? " on" : ""}" data-mark="${html(m)}" data-act="note-mark-set" aria-pressed="${m === now}" aria-label="${name(m)}">${face(m)}</button>`).join("")}${colors() ? "" : `<button type="button" class="nk-b nk-plus" data-act="note-mark-own" title="Свої смайлики" aria-label="Свої смайлики">+</button>`}</span>`;
  };
  function wire(box, note, done) {
    box.querySelector(".nk-row").onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      e.stopPropagation();
      if (b.classList.contains("nk-plus")) return done(0), sheet(note);
      const mark = b.dataset.mark === note.mark && !colors() ? "" : b.dataset.mark;
      note.mark = mark;
      for (const x of box.querySelectorAll("[data-mark]")) x.classList.toggle("on", x.dataset.mark === mark), x.setAttribute("aria-pressed", x.dataset.mark === mark);
      put(note.path, note.id, mark);
      done(mark ? 700 : 0);
    };
  }
  // «Додано в нотатки» with the smileys; nothing pressed = a plain note.
  function saved(path, n, text = "Додано в нотатки") {
    toast(text);
    if (!kind()) return;
    const el = $("#toast");
    clearTimeout(toastTimer);
    const hide = (ms) => (clearTimeout(toastTimer), (toastTimer = setTimeout(() => el.classList.remove("shown"), ms)));
    el.innerHTML = `<span>${html(text)}</span>${row(of(n))}`;
    el.classList.add("nk");
    el.classList.toggle("nk-two", set().length > 3);
    wire(el, { path, id: n.id, mark: of(n) }, hide);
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
    pop.innerHTML = row(of(n));
    document.body.append(pop);
    const r = btn.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - pop.offsetWidth / 2, innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = `${r.top - pop.offsetHeight - 6 < 8 ? r.bottom + 6 : r.top - pop.offsetHeight - 6}px`;
    wire(pop, { path, id: n.id, mark: of(n) }, close);
  }
  document.addEventListener("pointerdown", (e) => pop && !pop.contains(e.target) && !pop.btn.contains(e.target) && close(), true);
  document.addEventListener("scroll", () => pop && close(), true);
  document.addEventListener("keydown", (e) => pop && e.key === "Escape" && (e.stopPropagation(), close()), true);

  // A note's icon among «Копіювати» and «Видалити».
  const icon = (n, attrs = "") => !kind() ? "" : `<button type="button" class="n-ic nk-ic${of(n) ? " has" : ""}" data-act="note-mark" ${attrs} title="${colors() ? "Колір" : "Смайлик"}" aria-label="${of(n) ? name(of(n)) : "Додати смайлик"}">${of(n) ? face(of(n)) : FACE}</button>`;
  // On a card of «Нотатки»: only shown, the usual colour not.
  const badge = (n) => (of(n) && of(n) !== "ochre" ? face(of(n)) : "");

  // The filter over a list: the smileys its notes have, the reader's set first; "" when none has any.
  function chips(list, on, attr) {
    const n = new Map();
    for (const x of list) if (of(x)) n.set(of(x), (n.get(of(x)) || 0) + 1);
    if (!n.size || (n.size === 1 && n.has("ochre"))) return "";
    const order = [...set().filter((m) => n.has(m)), ...[...n.keys()].filter((m) => !set().includes(m))];
    const chip = (m, inner) => `<button type="button" class="nk-chip${m === on ? " on" : ""}" data-act="note-mark-filter" ${attr}="${html(m)}" aria-pressed="${m === on}"${m ? ` aria-label="${name(m)}, ${n.get(m)}"` : ""}>${inner}</button>`;
    return `<div class="nk-chips">${chip("", "Усі")}${order.map((m) => chip(m, `${face(m)} ${n.get(m)}`)).join("")}</div>`;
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

  return { on: () => !!kind(), of, saved, pick, icon, badge, chips };
})();

// «Підсвітка» for new readers (Max 2026-11-30, variant Б of canvas 3aJGKt32e9saut7cLoWUSe): once an account's first
// book is in, «Мої книжки» dims and the real «Пошук» gets an ochre ring with a card by it, then «Нотатки» and the avatar.
// Only new readers: an account that saw the empty shelf's start screen gets `settings.tour = "due"` (home.js), and
// the walk through sets "done", so the phone and the computer don't repeat it. A tap on the ringed control ends the
// walk and does what the control does. `?tour` shows it anyway (to look at it).
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const ICONS = {
    file: '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>',
    cam: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    book: '<path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/>',
    bag: '<path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2"/>',
  };
  const icon = (k, t) => `<span><i><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg></i>${t}</span>`;
  const desk = () => innerWidth > 760;
  const shown = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden" ? el : null;
  };
  // Max 2026-12-01: no «+» at the top any more (adding books is in «Пошук» for now), «Нотатки» a tab again, the
  // avatar back in the header: settings and statistics.
  const STEPS = [
    {
      el: () => (desk() ? shown($("#r-dnav-search")) : shown($("#r-tab-search"))),
      t: "Пошук",
      p: "Тут додаєте свої книжки й шукаєте в каталозі Chytai.",
      top: `<div class="tour-ic">${icon("file", "Файл")}${icon("cam", "Паперова")}${icon("book", "Вільна полиця")}${icon("bag", "Куплені")}</div>`,
    },
    { el: () => (desk() ? shown($("#r-dnav-scratch")) : shown($("#r-tab-scratch"))), t: "Нотатки", p: "Ваші нотатки й теми." },
    { el: () => shown($("#shell .r-head-home .r-hava")), t: "Налаштування", p: "Статистика й налаштування тут." },
  ];

  let root = null;
  let step = 0;
  let onEnd = null;

  // The ring: round on a header button, a rounded box on a bottom tab (its icon and word, not the whole third).
  function ringBox(el) {
    const r = el.getBoundingClientRect();
    if (el.closest("#r-tabs")) {
      const ic = el.querySelector("svg").getBoundingClientRect();
      const cx = ic.left + ic.width / 2;
      return { left: cx - 42, top: ic.top - 8, width: 84, height: Math.min(r.bottom, ic.bottom + 30) - ic.top + 8, round: 24 };
    }
    if (el.closest(".r-dnav")) {
      // the computer's menu item is as tall as the header: a pill round its word
      const cy = r.top + r.height / 2;
      return { left: r.left - 6, top: cy - 21, width: r.width + 12, height: 42, round: 21 };
    }
    const b = el.getBoundingClientRect();
    const pad = 4;
    return { left: b.left - pad, top: b.top - pad, width: b.width + pad * 2, height: b.height + pad * 2, round: Math.max(b.width, b.height) };
  }

  function draw() {
    const s = STEPS[step];
    const el = s.el();
    if (!el) return end(false); // the control isn't on screen (a new version's button took its place): later
    const b = ringBox(el);
    const hole = $(".tour-hole", root);
    Object.assign(hole.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px`, borderRadius: `${b.round}px` });
    hole.setAttribute("aria-label", el.getAttribute("aria-label") || el.textContent.trim() || s.t);
    const card = $(".tour-card", root);
    const last = step === STEPS.length - 1;
    card.innerHTML = `${s.top || ""}<h2 class="tour-t" id="tour-t">${s.t}</h2><p class="tour-p">${s.p}</p>
      <div class="tour-f"><span class="tour-dots" aria-label="Крок ${step + 1} з ${STEPS.length}">${STEPS.map((_, i) => `<b${i === step ? ' class="on"' : ""}></b>`).join("")}</span>
        ${last ? "" : '<button type="button" class="r-link tour-skip" data-act="tour-skip">Пропустити</button>'}
        <button type="button" class="r-pill tour-go" data-act="${last ? "tour-done" : "tour-next"}">${last ? "Зрозуміло" : "Далі"}</button></div>`;
    // Under the control when it is in the top half, over it when it is at the bottom; its little corner points at it.
    const W = Math.min(340, innerWidth - 32);
    const cx = b.left + b.width / 2;
    let left = desk() ? b.left + b.width + 10 - W : cx - W / 2;
    left = Math.max(16, Math.min(innerWidth - W - 16, left));
    const below = b.top < innerHeight / 2;
    card.classList.toggle("up", !below);
    Object.assign(card.style, { width: `${W}px`, left: `${left}px`, top: below ? `${b.top + b.height + 16}px` : "", bottom: below ? "" : `${innerHeight - b.top + 16}px` });
    card.style.setProperty("--tip", `${Math.max(18, Math.min(W - 18, cx - left))}px`);
    root.classList.remove("in");
    void root.offsetWidth;
    root.classList.add("in");
    $(".tour-go", card).focus({ preventScroll: true, focusVisible: false });
  }

  function start(done) {
    if (root) return;
    onEnd = done;
    step = 0;
    root = document.createElement("div");
    root.className = "tour fresh";
    root.innerHTML = `<div class="tour-dim"></div><button type="button" class="tour-hole" data-act="tour-hit"></button>
      <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-t"></div>`;
    ($("#shell") || document.body).appendChild(root);
    root.addEventListener("click", (e) => {
      const a = e.target.closest("[data-act]")?.dataset.act;
      if (a === "tour-next") return root.classList.remove("fresh"), (step++), draw();
      if (a === "tour-skip" || a === "tour-done") return end(true);
      if (a === "tour-hit") {
        // The ringed control itself: the walk ends and the control does its job.
        const el = STEPS[step].el();
        end(true);
        el?.click();
      }
    });
    addEventListener("resize", draw);
    addEventListener("keydown", key, true);
    window.ReadingTime?.count("tour-shown");
    draw();
  }
  function key(e) {
    if (e.key === "Escape") e.preventDefault(), e.stopPropagation(), end(true);
  }
  // seen = the reader went through it or put it away (kept on the account); false = try again on the next visit.
  function end(seen) {
    if (!root) return;
    removeEventListener("resize", draw);
    removeEventListener("keydown", key, true);
    root.remove();
    root = null;
    const f = onEnd;
    onEnd = null;
    f?.(seen);
  }

  window.Tour = { start, open: () => !!root, close: () => end(true) };
})();

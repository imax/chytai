// «Щоденник читання» on the site (Max 2026-12-14, variant А of canvas 7A1WpkN9Xq6RrFmNf7WojW; pages.diaryPage).
// The same diary as the reader's (src/renderer/diary.js): what one read and how long, by hand, a day a row.
// - A guest's entries live only in this browser (localStorage `chytai-diary`, {acct: "", entries}); nothing is sent.
// - Signed in, the account's diary comes from /api/diary (the reader keeps it, server/index.js /api/site-admin/diary)
//   and the browser keeps a copy of it to draw at once ({acct: <id>, entries, ops}); changes go out in order
//   (`ops`), and a change that failed waits for the next visit.
// - The first signed-in visit after a guest's entries sends them into the account (`merge`), once.
// Days are this device's own calendar, as in the reader.
(() => {
  const $ = (s) => document.querySelector(s);
  const boot = JSON.parse($("#dy-data")?.textContent || "{}");
  const ACCT = boot.acct || "";
  const KEY = "chytai-diary";
  const DAY = 86400000;
  const WD = ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
  const MONTHS = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const pad = (n) => String(n).padStart(2, "0");
  const dayOf = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const asDate = (s) => new Date(`${s}T12:00:00`);
  const daysAgo = (n) => dayOf(new Date(Date.now() - n * DAY));
  const hm = (m) => (m >= 60 ? `${Math.floor(m / 60)} год${m % 60 ? ` ${m % 60} хв` : ""}` : `${m} хв`);
  const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);
  const books = (n) => `${n} ${plural(n, "книжка", "книжки", "книжок")}`;
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  // Reading only: what was heard in the reader (`audio`) stands beside it, never in it (Max 2027-01-02).
  const mins = (es) => es.reduce((a, e) => a + (e.min || 0), 0);
  const sum = (es) => mins(es.filter((e) => !e.audio));
  const both = (es, bold = (x) => x) => {
    const heard = mins(es.filter((e) => e.audio));
    return [sum(es) || !heard ? bold(hm(sum(es))) : "", heard ? `аудіо ${hm(heard)}` : ""].filter(Boolean).join(" · ");
  };
  const newest = (a, b) => b.day.localeCompare(a.day) || (b.at || 0) - (a.at || 0);
  const keyOf = (e) => (e.href ? `h:${e.href}` : e.path ? `p:${e.path}` : `t:${String(e.title || "").toLowerCase()}|${String(e.author || "").toLowerCase()}`);
  // Our own covers come as the site's full address (the reader shows them too); here the path is enough.
  const local = (u) => (u && boot.site && u.startsWith(`${boot.site}/`) ? u.slice(boot.site.length) : u || "");
  function cover(b, cls = "sm") {
    const t = String(b.title || "");
    const hue = [...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
    const src = local(b.cover);
    return `<span class="cover ${cls}" style="--h:${hue}"><span class="ph"><span>${esc(t)}</span></span>${src ? `<img src="${esc(src)}" alt="" loading="lazy" onerror="this.remove()">` : ""}</span>`;
  }

  // ---------- the copy in this browser ----------
  let box;
  try {
    box = JSON.parse(localStorage.getItem(KEY) || "null");
  } catch {}
  if (!box || !Array.isArray(box.entries)) box = { acct: "", entries: [], ops: [] };
  box.ops ||= [];
  let merging = null; // a guest's entries to send into the account
  if (ACCT && !box.acct && box.entries.length) merging = box.entries.slice();
  if (box.acct !== ACCT) box = { acct: ACCT, entries: merging || [], ops: [] }; // another account's copy, or signed out
  const keep = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(box));
    } catch {}
  };
  keep();
  const list = () => box.entries;

  // ---------- the account's diary ----------
  let sending = false;
  async function call(body) {
    const r = await fetch("/api/diary", body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  // The changes made here go out one by one; then the server's list is the copy.
  async function flush() {
    if (!ACCT || sending) return;
    sending = true;
    try {
      if (merging) {
        const r = await call({ put: merging, merge: true });
        merging = null;
        box.entries = r.entries;
        keep();
        notice("Записи з цього браузера додано.");
      }
      while (box.ops.length) {
        const op = box.ops[0];
        const r = await call(op);
        box.ops.shift();
        if (!box.ops.length) box.entries = r.entries;
        keep();
      }
      if (!box.ops.length) {
        const r = await call();
        if (!box.ops.length) box.entries = r.entries, keep();
      }
    } catch {
      // The reader didn't answer: the copy stays, the changes wait for the next visit.
    }
    sending = false;
    draw();
  }

  // ---------- «Записати читання» ----------
  // rec: { id (an entry being changed), book, min, day } | null (the search)
  let rec = null;
  let q = "";
  let found = null; // { q, books } for the words typed
  let findTimer = 0;
  const lastMin = (b) => {
    const k = b ? keyOf(b) : "";
    const es = list().filter((e) => !e.auto && !e.audio).sort(newest);
    return (k && es.find((e) => keyOf(e) === k)?.min) || es[0]?.min || 25;
  };
  const bookOf = (x) => ({ title: x.title, author: x.author || "", cover: x.cover || "", href: x.href || "", ...(x.path ? { path: x.path } : {}) });
  // Books to pick from at once: the last ones written, then those on «Читаю» (signed in).
  function picks() {
    const out = [];
    const seen = new Set();
    for (const e of [...list()].sort(newest)) {
      const k = keyOf(e);
      if (!seen.has(k)) seen.add(k), out.push(bookOf(e));
    }
    for (const b of boot.reading || []) if (!seen.has(keyOf(b))) seen.add(keyOf(b)), out.push(bookOf(b));
    return out.slice(0, 10);
  }
  let pickList = [];
  const dayChoices = () => Array.from({ length: 14 }, (_, i) => daysAgo(i));
  function recHtml() {
    if (!rec) {
      return `<h2 class="dy-cap">Записати читання</h2><label class="dy-find"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg><input type="search" id="dy-q" placeholder="Що читали? Назва або автор" autocomplete="off" aria-label="Що читали?" value="${esc(q)}"></label><div id="dy-out">${outHtml()}</div>`;
    }
    const b = rec.book;
    const days = dayChoices();
    if (!days.includes(rec.day)) days.push(rec.day);
    const opts = days.map((d) => `<option value="${d}"${d === rec.day ? " selected" : ""}>${esc(dayShort(d))}</option>`).join("");
    const MINUS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>`;
    const PLUS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
    const DOWN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
    return `<h2 class="dy-cap">${rec.id ? "Змінити запис" : "Записати читання"}</h2>
<div class="dy-book">${cover(b)}<span><b>${esc(b.title)}</b><small>${esc(b.author)}</small></span>${rec.id ? "" : `<button type="button" class="dy-link" data-dy="change">Змінити</button>`}</div>
<div class="dy-one"><span class="dy-st"><button type="button" data-dy="less" aria-label="Менше">${MINUS}</button><span class="dy-stv">${minInput(rec.min)}</span><button type="button" data-dy="more" aria-label="Більше">${PLUS}</button></span>
<label class="dy-dd"><span id="dy-dayname">${esc(dayShort(rec.day))}</span>${DOWN}<select id="dy-day" aria-label="День">${opts}</select></label></div>
<div class="dy-go"><button type="button" class="btn primary" data-dy="save" data-ev="${rec.id ? "dy-edit" : ACCT ? "dy-put" : "dy-put-guest"}">${rec.id ? "Зберегти" : "Записати"}</button></div>
${rec.id ? `<p class="dy-acts"><button type="button" class="dy-link dy-del" data-dy="del" data-ev="dy-del">Видалити</button><button type="button" class="dy-link" data-dy="cancel">Скасувати</button></p>` : ""}`;
  }
  let foundRows = [];
  // Under the field: what the words found, or the books to pick from at once.
  function outHtml() {
    pickList = picks();
    const words = q.trim();
    if (!words) return pickList.length ? `<div class="dy-picks">${pickList.map((b, i) => `<button type="button" class="dy-pk" data-dy-pick="${i}" data-ev="dy-pick">${cover(b, "")}<em>${esc(b.title)}</em></button>`).join("")}</div>` : "";
    const low = words.toLowerCase();
    const own = pickList.filter((b) => `${b.title} ${b.author}`.toLowerCase().includes(low)).slice(0, 3);
    const cat = (found && found.q === words ? found.books : []).filter((b) => !own.some((o) => keyOf(o) === keyOf(b))).slice(0, 5);
    foundRows = [...own, ...cat];
    return `<div class="dy-res">${foundRows.map((b, i) => `<button type="button" class="dy-rrow" data-dy-found="${i}" data-ev="dy-find">${cover(b, "xs")}<span><b>${esc(b.title)}</b><small>${esc(b.author)}</small></span></button>`).join("")}<button type="button" class="dy-rrow as" data-dy-title data-ev="dy-title"><span></span><span><b>Записати «${esc(words)}» як назву</b></span></button></div>`;
  }
  function drawRec(focus) {
    const el = $("#dy-rec");
    if (!rec && $("#dy-q") && el.contains($("#dy-q"))) $("#dy-out").innerHTML = outHtml();
    else el.innerHTML = recHtml();
    if (focus) {
      const i = $("#dy-q");
      if (i && document.activeElement !== i) i.focus(), i.setSelectionRange(i.value.length, i.value.length);
    }
  }
  function choose(b, opts = {}) {
    rec = { id: "", book: bookOf(b), min: lastMin(b), day: dayOf(), ...opts };
    q = "";
    drawRec();
    if (matchMedia("(max-width: 760px)").matches) $("#dy-rec").scrollIntoView({ block: "start", behavior: "smooth" });
  }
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
  function minNow() {
    const i = $("#dy-min");
    const v = i ? parseMin(i.value, document.activeElement === i ? "хв" : i.parentNode.querySelector(".dy-u")?.textContent) : NaN;
    return Math.max(1, Math.min(1440, (Number.isFinite(v) && v) || rec.min || 25));
  }
  document.addEventListener("focusin", (e) => rec && e.target.id === "dy-min" && minShow(minNow(), true));
  document.addEventListener("focusout", (e) => rec && e.target.id === "dy-min" && minShow((rec.min = minNow())));
  function save() {
    const min = minNow();
    const was = rec.id && list().find((e) => e.id === rec.id);
    const entry = { ...(was || {}), ...rec.book, id: rec.id || newId(), day: rec.day, min, at: was?.at || Date.now() };
    delete entry.auto;
    box.entries = [entry, ...list().filter((e) => e.id !== entry.id)];
    if (ACCT) box.ops.push({ put: [entry] });
    keep();
    const undo = was ? null : () => remove(entry.id, true);
    rec = null;
    draw();
    notice(was ? "Запис змінено." : `Записано: ${hm(min)}, «${entry.title}».`, undo);
    flush();
  }
  function remove(id, quiet) {
    box.entries = list().filter((e) => e.id !== id);
    if (ACCT) box.ops.push({ del: id });
    keep();
    rec = null;
    draw();
    if (!quiet) notice("Запис видалено.");
    flush();
  }
  function dayShort(d) {
    if (d === dayOf()) return "Сьогодні";
    if (d === daysAgo(1)) return "Вчора";
    const x = asDate(d);
    return `${WD[x.getDay()]}, ${x.getDate()} ${MONTHS[x.getMonth()]}`;
  }

  // ---------- the week and the days ----------
  let wk = 0;
  let shownDays = 14;
  const weekStart = (n = 0) => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setTime(d.getTime() - ((d.getDay() + 6) % 7) * DAY - n * 7 * DAY);
    return dayOf(d);
  };
  const weeksBack = (es) => {
    const first = es.reduce((a, e) => (e.day < a ? e.day : a), dayOf());
    return Math.max(0, Math.ceil(Math.round((asDate(weekStart()) - asDate(first)) / DAY) / 7));
  };
  function weekName(n, from, to) {
    if (n === 0) return "Цей тиждень";
    if (n === 1) return "Минулий тиждень";
    const a = asDate(from);
    const b = asDate(to);
    return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${MONTHS[b.getMonth()]}` : `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]}`;
  }
  function dayName(d) {
    if (d === dayOf()) return "Сьогодні";
    if (d === daysAgo(1)) return "Вчора";
    if (d === daysAgo(2)) return "Позавчора";
    const x = asDate(d);
    return `${WD[x.getDay()]}, ${x.getDate()} ${MONTHS[x.getMonth()]}${x.getFullYear() === new Date().getFullYear() ? "" : ` ${x.getFullYear()}`}`;
  }
  const nBooks = (es) => new Set(es.map(keyOf)).size;
  // Entries of one book in a row on a day are one row with their time in all, as in the reader (Max 2026-12-25); a tap
  // shows each of them under it, and there each opens as before.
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
  const entryRow = (e) => `<button type="button" class="dy-row" data-dy-entry="${esc(e.id)}" data-ev="dy-row">${cover(e)}<span><b>${esc(e.title)}</b>${e.author || e.auto || e.audio ? `<small>${esc([e.author, e.audio ? "аудіо" : e.auto ? "у Читалці" : ""].filter(Boolean).join(" · "))}</small>` : ""}</span><span class="dy-t">${hm(e.min)}</span></button>`;
  // An entry under its folded row: the book is named above, so only when it was written and its minutes (Max 2026-12-25).
  function wrote(e) {
    if (e.audio) return "аудіо";
    if (e.auto) return "у Читалці";
    if (!e.at) return "запис";
    const d = new Date(e.at);
    return dayOf(d) === e.day ? `записано о ${pad(d.getHours())}:${pad(d.getMinutes())}` : `записано ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  }
  const innerRow = (e) => `<button type="button" class="dy-row dy-in" data-dy-entry="${esc(e.id)}" data-ev="dy-row"><small>${wrote(e)}</small><span class="dy-t">${hm(e.min)}</span></button>`;
  // A tap on a folded row changes only the rows under it: redrawing the page blinked every cover (Max 2026-12-25).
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
  // The page drawn again keeps the covers it has: a new <img> shows its coloured block for a moment.
  function setMain(html) {
    const el = $("#dy-main");
    const had = new Map();
    for (const i of el.querySelectorAll(".cover img")) if (i.complete && i.naturalWidth) had.set(i.getAttribute("src"), [...(had.get(i.getAttribute("src")) || []), i]);
    const t = document.createElement("template");
    t.innerHTML = html;
    for (const i of t.content.querySelectorAll(".cover img")) {
      const old = had.get(i.getAttribute("src"))?.shift();
      if (old) i.replaceWith(old);
    }
    el.replaceChildren(t.content);
  }
  function runHtml(r) {
    if (r.length === 1) return entryRow(r[0]);
    const b = r[0];
    const k = runKey(r);
    const open = openRuns.has(k);
    return `<button type="button" class="dy-row" data-dy-run="${esc(k)}" data-ev="dy-run" aria-expanded="${open}">${cover(r.find((e) => e.cover) || b)}<span><b>${esc(b.title)}</b>${b.author ? `<small>${esc(b.author)}</small>` : ""}</span><span class="dy-t">${hm(mins(r))}<small>${r[0].audio ? "аудіо · " : ""}${r.length} ${plural(r.length, "запис", "записи", "записів")}</small></span></button>${open ? r.map(innerRow).join("") : ""}`;
  }
  function mainHtml() {
    const es = list();
    const lock = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
    // No entries yet: the empty week, so a computer's left column isn't a hole; no lock note (the card says it).
    let h = ACCT || !es.length ? "" : `<p class="dy-note">${lock}<span>Записи лише в цьому браузері. <a href="/login?next=%2Fdiary" data-ev="dy-login">Увійти</a>, щоб бачити їх всюди.</span></p>`;
    const weeks = weeksBack(es);
    wk = Math.min(wk, weeks);
    const from = weekStart(wk);
    const days = Array.from({ length: 7 }, (_, i) => dayOf(new Date(asDate(from).getTime() + i * DAY)));
    const week = es.filter((e) => e.day >= from && e.day <= days[6]);
    const per = days.map((d) => sum(es.filter((e) => e.day === d)));
    const byDayAll = es.reduce((m, e) => m.set(e.day, (m.get(e.day) || 0) + sum([e])), new Map());
    const top = Math.max(60, ...byDayAll.values());
    const today = dayOf();
    const bars = days.map((d, i) => {
      const v = per[i];
      const lab = v ? (v >= 60 ? `${Math.floor(v / 60)}:${pad(v % 60)}` : `${v}`) : "";
      const x = asDate(d);
      return `<span class="dy-bar${d === today ? " cur" : ""}${d > today ? " ahead" : ""}"><em>${lab}</em><i style="height:${Math.round((v / top) * 80) + 2}px"></i><small>${d === today ? "сьогодні" : `${WD[x.getDay()]} ${x.getDate()}`}</small></span>`;
    }).join("");
    const ARROW = (p) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg>`;
    const nav = weeks ? `<span class="dy-wnav"><button type="button" data-dy="wprev" aria-label="Попередній тиждень"${wk >= weeks ? " disabled" : ""}>${ARROW("m14 6-6 6 6 6")}</button><button type="button" data-dy="wnext" aria-label="Наступний тиждень"${wk ? "" : " disabled"}>${ARROW("m10 6 6 6-6 6")}</button></span>` : "";
    h += `<section class="dy-week"><div class="label"><h2>${esc(weekName(wk, from, days[6]))}</h2></div><div class="dy-wh"><p>${week.length ? `${both(week, (x) => `<b>${x}</b>`)} · ${books(nBooks(week))}` : wk ? "Нічого не записано." : "Поки нічого."}</p>${nav}</div><div class="dy-bars">${bars}</div></section>`;
    const byDay = new Map();
    for (const e of [...es].sort(newest)) (byDay.get(e.day) || byDay.set(e.day, []).get(e.day)).push(e);
    const dayList = [...byDay.keys()];
    h += dayList.slice(0, shownDays).map((d) => `<div class="dy-g"><div class="dy-gh"><b>${esc(dayName(d))}</b><span>${both(byDay.get(d))}</span></div>${runs(byDay.get(d)).map(runHtml).join("")}</div>`).join("");
    if (dayList.length > shownDays) h += `<p class="dy-earlier"><button type="button" class="btn small" data-dy="earlier">Раніше</button></p>`;
    return h;
  }
  function draw() {
    const has = list().length > 0;
    $(".dy-lead")?.classList.toggle("hidden", !!ACCT || has);
    $("#dy-more")?.classList.toggle("hidden", has);
    setMain(mainHtml());
    const typing = document.activeElement?.id === "dy-q";
    drawRec(typing);
  }

  // ---------- a line at the foot ----------
  let noticeTimer = 0;
  function notice(text, undo) {
    let n = $("#dy-notice");
    if (!n) (n = document.createElement("div")), (n.id = "dy-notice"), (n.className = "dy-notice"), n.setAttribute("role", "status"), document.body.appendChild(n);
    n.innerHTML = `<span>${esc(text)}</span>${undo ? `<button type="button" data-ev="dy-undo">Скасувати</button>` : ""}`;
    n.querySelector("button")?.addEventListener("click", () => {
      undo();
      n.classList.remove("on");
    });
    n.classList.add("on");
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => n.classList.remove("on"), 6000);
  }

  // ---------- taps and typing ----------
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-dy], [data-dy-pick], [data-dy-found], [data-dy-title], [data-dy-entry], [data-dy-run]");
    if (!t || !t.closest(".dy")) return;
    const act = t.dataset.dy;
    if (t.dataset.dyPick != null) return choose(pickList[+t.dataset.dyPick]);
    if (t.dataset.dyFound != null) return choose(foundRows[+t.dataset.dyFound]);
    if (t.dataset.dyTitle != null) return choose({ title: q.trim() });
    if (t.dataset.dyRun != null) return toggleRun(t);
    if (t.dataset.dyEntry != null) {
      const x = list().find((y) => y.id === t.dataset.dyEntry);
      if (!x) return;
      rec = { id: x.id, book: bookOf(x), min: x.min, day: x.day };
      drawRec();
      $("#dy-rec").scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
    }
    if (act === "change" || act === "cancel") (rec = null), ($("#dy-rec").innerHTML = ""), drawRec(act === "change");
    else if (act === "less" || act === "more") {
      rec.min = stepMin(minNow(), act === "more");
      minShow(rec.min);
    } else if (act === "save") save();
    else if (act === "del") remove(rec.id);
    else if (act === "wprev") wk++, draw();
    else if (act === "wnext") wk = Math.max(0, wk - 1), draw();
    else if (act === "earlier") (shownDays += 30), draw();
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "dy-min") rec.min = minNow();
    if (e.target.id !== "dy-q") return;
    q = e.target.value;
    const words = q.trim();
    clearTimeout(findTimer);
    drawRec();
    if (words.length < 2) return;
    findTimer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/diary/find?q=${encodeURIComponent(words)}`);
        found = { q: words, books: (await r.json()).books || [] };
        if (q.trim() === words && !rec) drawRec();
      } catch {}
    }, 250);
  });
  document.addEventListener("change", (e) => {
    if (e.target.id !== "dy-day") return;
    rec.day = e.target.value;
    $("#dy-dayname").textContent = dayShort(rec.day);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.id === "dy-min") save();
    if (e.key === "Enter" && e.target.id === "dy-q" && q.trim()) (foundRows[0] ? choose(foundRows[0]) : choose({ title: q.trim() }));
  });
  // Another device may have written meanwhile: ask again when the page comes back.
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && flush());

  draw();
  flush();
})();

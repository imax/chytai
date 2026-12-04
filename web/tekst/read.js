// A text with explanations (/tekst/<slug>, web/tekst.js): the notes' words underlined, a card for each, cards that
// lead to other cards, every step an address (#n3/card-id). DATA comes inline in the page.
(() => {
const DATA = window.TEKST.data, SLUG = window.TEKST.slug, TEXT = DATA.text;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const params = new URLSearchParams(location.search);
if (params.get("theme")) document.documentElement.dataset.theme = params.get("theme");

// First-party counts as app.js sends them (/api/seen, /api/tap): the page opened, how long, how far; and what was tapped.
const beacon = (url, data) => { try { navigator.sendBeacon?.(url, new URLSearchParams({ path: location.pathname, ...data })); } catch {} };
const tap = (target) => beacon("/api/tap", { block: "tekst", target });
(() => {
  const phone = matchMedia("(pointer: coarse)").matches && innerWidth < 900;
  const pid = Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  let shown = document.hidden ? 0 : Date.now(), sec = 0, depth = 0;
  let tz = "";
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch {}
  beacon("/api/seen", { pid, phone: phone ? "1" : "0", wd: navigator.webdriver ? "1" : "0", tz, lang: navigator.language || "", scr: `${screen.width}x${screen.height}` });
  const measure = () => { const h = document.documentElement.scrollHeight; depth = Math.max(depth, h ? Math.min(100, Math.round((100 * (scrollY + innerHeight)) / h)) : 100); };
  const report = () => { if (shown) (sec += (Date.now() - shown) / 1000), (shown = 0); beacon("/api/seen", { pid, sec: String(Math.round(sec)), depth: String(depth) }); };
  measure();
  addEventListener("scroll", measure, { passive: true });
  document.addEventListener("visibilitychange", () => (document.hidden ? report() : (shown = shown || Date.now())));
  addEventListener("pagehide", () => document.hidden || report());
  document.addEventListener("click", (e) => { const a = e.target.closest?.("a[href]"); if (a && !a.getAttribute("href").startsWith("#")) report(); });
})();

// The text with the notes' words underlined: find each quote in order (apostrophes and spaces loose).
const canon = (s) => s.replace(/[’ʼ`]/g, "'").replace(/\s+/g, " ");
const flat = canon(TEXT);
const marks = [];
let from = 0;
for (const n of DATA.notes) {
  const q = canon(n.quote).trim();
  let i = flat.indexOf(q, from);
  if (i < 0) i = flat.indexOf(q);
  if (i < 0) continue;
  if (marks.some((m) => i < m.end && i + q.length > m.start)) continue;
  marks.push({ start: i, end: i + q.length, id: n.id });
  from = i + q.length;
}
marks.sort((a, b) => a.start - b.start);
(function render() {
  let html = "", fi = 0, open = null, mi = 0;
  const src = TEXT.replace(/[’ʼ`]/g, "'");
  const stanzas = [];
  let line = "", lines = [];
  for (let k = 0; k < src.length; k++) {
    const ch = src[k];
    const ws = /\s/.test(ch);
    const prevWs = k > 0 && /\s/.test(src[k - 1]);
    if (!(ws && prevWs)) {
      if (open && fi === open.end) { line += "</a>"; open = null; }
      if (!open && mi < marks.length && fi === marks[mi].start) { open = marks[mi++]; line += `<a class="nt" data-n="${open.id}" tabindex="0" role="button">`; }
      fi++;
    }
    if (ch === "\n") {
      if (open) line += "</a>";
      lines.push(line);
      line = open ? `<a class="nt" data-n="${open.id}" tabindex="0" role="button">` : "";
      if (src[k + 1] === "\n") { stanzas.push(lines); lines = []; }
      continue;
    }
    line += esc(ch);
  }
  if (open) line += "</a>";
  lines.push(line);
  stanzas.push(lines);
  for (const [si, st] of stanzas.entries()) {
    const ls = st.filter((l) => l.replace(/<[^>]+>/g, "").trim());
    if (!ls.length) continue;
    const ep = !DATA.meta.prose && si < 2 && DATA.meta.epigraph !== false ? " ep" : "";
    const plain = ls.map((l) => l.replace(/<[^>]+>/g, "")).join(" ").trim();
    const hd = DATA.meta.prose && ls.length <= 2 && plain.length < 70 && (!/[.!?…:,;—-]$/.test(plain) || /^[IVXL]+\.$/.test(plain)) ? " hd" : "";
    html += `<div class="st${ep}${hd}">` + ls.map((l) => {
      const t = l.replace(/<[^>]+>/g, "").trim();
      if (DATA.meta.prose && /^[.\s·…*]{6,}$/.test(t)) return `<span class="ln sep">· · ·</span>`;
      if (DATA.meta.prose && /^[IVXL]+\.?$/.test(t)) return `<span class="ln num">${l}</span>`;
      return `<span class="ln">${l}</span>`;
    }).join("") + "</div>";
  }
  $("text").innerHTML = html;
  if (DATA.meta.prose) $("text").classList.add("prose");
})();

// Cards: a note (n…) or a topic card; links [words](t:id) and [«T»](book:A|T).
const notes = Object.fromEntries(DATA.notes.map((n) => [n.id, n]));
const seen = new Set();
let trail = [];
const lives = {}; // answers asked for here, by the selection's «Пояснити»
let walk = null; // a walk from «Далі від тексту», one card at a time
function md(s) {
  const parts = String(s || "").trim().split(/\n\s*\n/);
  return parts.map((p) => "<p>" + esc(p)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\(t:([\w-]+)\)/g, (m, w, id) => DATA.cards[id] ? `<a class="go${seen.has(id) ? " seen" : ""}" data-go="${id}" tabindex="0" role="button">${w}</a>` : w)
    .replace(/\[([^\]]+)\]\(book:([^|)]*)\|([^)]*)\)/g, (m, w, a, t) => `<a class="bk" href="/search?q=${encodeURIComponent(t + " " + a)}">${w}</a>`)
    .replace(/\n/g, "<br>") + "</p>").join("");
}
$("hook").innerHTML = md(DATA.hook).replace(/^<p>|<\/p>$/g, "");
function linksOf(s) {
  const ids = [];
  String(s || "").replace(/\]\(t:([\w-]+)\)/g, (m, id) => { if (DATA.cards[id] && !ids.includes(id)) ids.push(id); });
  return ids;
}
function item(id) {
  if (lives[id]) return { title: lives[id].title, text: lives[id].text, live: true };
  if (notes[id]) return { title: notes[id].title, text: notes[id].text, quote: notes[id].quote, note: true };
  const c = DATA.cards[id];
  return { title: c.title, text: c.text, echo: c.echo };
}
const cut = (s, n) => (s.length > n ? s.slice(0, n) + "…" : s);
function draw() {
  const side = $("side");
  if (!trail.length) {
    side.classList.remove("open"); $("bg").classList.remove("open");
    document.querySelectorAll(".nt.on").forEach((e) => e.classList.remove("on"));
    side.innerHTML = `<div class="empty">Почніть з будь-якого <b>підкресленого</b> місця. Кожне пояснення веде далі.</div>`;
    return;
  }
  const id = trail[trail.length - 1];
  seen.add(id);
  const it = item(id);
  const crumbs = trail.length < 2 ? "" : trail.map((t, i) => `${i ? '<span class="sep">›</span>' : ""}<button data-crumb="${i}" class="${i === trail.length - 1 ? "cur" : ""}">${esc(item(t).title)}</button>`).join("");
  const onWalk = walk && trail.length < walk.length && trail.every((t, i) => walk[i] === t);
  if (walk && !onWalk && !(trail.length === walk.length && trail.every((t, i) => walk[i] === t))) walk = null;
  const walkEnd = walk && trail.length === walk.length && trail.length > 1;
  const back = walkEnd ? notes[walk[0]].quote : "";
  const nextHtml = onWalk ? `<button class="next" data-next="${walk[trail.length]}"><span>Далі</span>${esc(item(walk[trail.length]).title)}</button>`
    : walkEnd ? `<button class="next" data-echo="${esc(back)}"><span>Кінець шляху</span>Назад до тексту: «${esc(cut(back, 50))}»</button>` : "";
  const echo = !walkEnd && it.echo && trail.length > 1 ? `<button class="echo" data-echo="${esc(it.echo)}">↑ У тексті: «${esc(cut(it.echo, 60))}»</button>` : "";
  const kind = walk ? `Крок ${trail.length} з ${walk.length}` : it.live ? "Пояснення на запит" : trail.length === 1 ? "Пояснення" : `Крок ${trail.length}`;
  side.innerHTML = `<div class="trail">${crumbs}</div>
    <div class="card" role="dialog" aria-label="${esc(it.title)}"><div class="kind"><span>${kind}</span><button class="x" data-close aria-label="Закрити">×</button></div>
    <h2>${esc(it.title)}</h2>${it.note ? `<div class="q">${esc(it.quote)}</div>` : ""}<div class="body">${it.live && !it.text ? `<p class="wait">${esc(lives[id].error || "Пишу пояснення…")}</p>` : md(it.text)}</div>${nextHtml}${echo}</div>`;
  side.querySelector(".card").scrollTop = 0;
  side.classList.add("open"); $("bg").classList.add("open");
  document.querySelectorAll(".nt").forEach((e) => {
    e.classList.toggle("on", e.dataset.n === trail[0]);
    if (seen.has(e.dataset.n)) e.classList.add("seen");
  });
}
// «Далі від тексту»: walks made ahead (a note, then the cards it leads to), under the text.
(function drawPaths() {
  const ok = (ids) => ids.length > 1 && notes[ids[0]] && ids.slice(1).every((id) => DATA.cards[id]);
  const given = (DATA.paths || []).filter((p) => ok(p.ids));
  if (!given.length) return;
  $("paths").innerHTML = `<h3>Далі від тексту</h3><p class="lbl">Кілька пояснень поспіль: від рядка в тексті до несподіваного.</p>` +
    given.map((p) => `<button data-path="${p.ids.join(",")}"><span>${esc(p.line)}</span><span class="n">${p.ids.length} ${p.ids.length > 4 ? "кроків" : "кроки"}</span></button>`).join("");
  $("paths").hidden = false;
})();
// Every step is an address: the browser's back goes one step back, and a step can be sent to someone.
function valid(ids) { return ids.length && (notes[ids[0]] || lives[ids[0]]) && ids.slice(1).every((id) => DATA.cards[id]); }
function open(ids, how) {
  trail = ids;
  const target = ids.length ? "#" + ids.join("/") : "";
  if (how !== "pop" && location.hash !== target) history[how === "replace" ? "replaceState" : "pushState"]({ walk }, "", target || location.pathname + location.search);
  draw();
}
function fromHash(how) {
  const ids = decodeURIComponent(location.hash.slice(1)).split("/").filter(Boolean);
  if (valid(ids)) open(ids, how);
  else { trail = []; draw(); }
}
addEventListener("popstate", (e) => { walk = (e.state && e.state.walk) || null; fromHash("pop"); });
function act(t) {
  if (t.dataset.n) { walk = null; open([t.dataset.n]); tap("note"); return; }
  if (t.dataset.next) { open([...trail, t.dataset.next]); tap("walk-next"); return; }
  if (t.dataset.go) { open([...trail, t.dataset.go]); tap("card"); return; }
  if (t.dataset.crumb) { open(trail.slice(0, +t.dataset.crumb + 1)); return; }
  if (t.dataset.path) { walk = t.dataset.path.split(","); open(walk.slice(0, 1)); tap("walk"); return; }
  if (t.dataset.echo) {
    const q = canon(t.dataset.echo);
    const hit = [...document.querySelectorAll(".ln")].find((l) => canon(l.textContent).includes(q.slice(0, 30)));
    if (hit) { walk = null; open([]); hit.scrollIntoView({ block: "center", behavior: "smooth" }); hit.classList.add("lit"); setTimeout(() => hit.classList.remove("lit"), 1700); }
    return;
  }
  if (t.dataset.close !== undefined || t.id === "bg") { walk = null; open([]); }
}
document.addEventListener("click", (e) => {
  if (e.target.closest("a.pill")) tap("reader-app");
  const t = e.target.closest("[data-n],[data-next],[data-go],[data-crumb],[data-close],[data-echo],[data-path],#bg");
  if (t) act(t);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { walk = null; open([]); }
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("[data-n],[data-go]")) { e.preventDefault(); act(e.target); }
});

// «Пояснити» for a selected passage: our server asks Claude, and keeps the answer for every reader of the same passage
// (web/tekst.js). A few a day for a visitor.
const live = window.TEKST.live;
const day = new Date().toLocaleDateString("sv");
const usedKey = "tekst-live-" + day;
const used = () => { try { return +localStorage.getItem(usedKey) || 0; } catch { return 0; } };
let picked = "";
function askState() {
  const sel = getSelection();
  const txt = sel && sel.rangeCount ? sel.toString().replace(/\s+/g, " ").trim() : "";
  const inside = txt && $("text").contains(sel.getRangeAt(0).commonAncestorContainer);
  const btn = $("ask");
  if (!live || !inside || txt.length < 2 || txt.length > 600) { btn.hidden = true; return; }
  picked = txt;
  const left = live - used();
  btn.hidden = false;
  btn.disabled = left <= 0;
  btn.querySelector("b").textContent = left > 0 ? "Пояснити" : "На сьогодні пояснення закінчились";
  $("ask-n").textContent = left > 0 ? `ще ${left} сьогодні` : "";
}
document.addEventListener("selectionchange", () => setTimeout(askState, 60));
$("ask").addEventListener("click", async () => {
  if (!picked || used() >= live) return;
  const quote = picked;
  getSelection().removeAllRanges();
  $("ask").hidden = true;
  tap("live");
  const id = "live" + Object.keys(lives).length;
  lives[id] = { title: "«" + cut(quote, 58) + "»", text: "" };
  walk = null;
  open([id]);
  const show = (all, done) => {
    const nl = all.indexOf("\n");
    if (nl > 0) { lives[id].title = all.slice(0, nl).replace(/^[#*«"\s]+|[*»"\s]+$/g, ""); lives[id].text = all.slice(nl + 1).trim(); }
    else if (done) lives[id].text = all.trim();
    if (trail[trail.length - 1] === id) {
      const side = $("side");
      side.querySelector("h2").textContent = lives[id].title;
      side.querySelector(".body").innerHTML = lives[id].text ? md(lives[id].text) : `<p class="wait">Пишу пояснення…</p>`;
    }
  };
  try {
    const r = await fetch(`/tekst/${SLUG}/explain`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ quote }) });
    if (!r.ok) {
      const why = r.status === 429 ? (await r.json().catch(() => ({}))).error : "";
      throw new Error(why || "Не вдалося пояснити. Спробуйте ще раз згодом.");
    }
    if (r.headers.get("x-kept") !== "1") try { localStorage.setItem(usedKey, used() + 1); } catch {}
    const reader = r.body.getReader(), dec = new TextDecoder();
    let all = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      all += dec.decode(value, { stream: true });
      show(all);
    }
    show(all, true);
    if (!lives[id].text) throw new Error("Не вдалося пояснити. Спробуйте ще раз згодом.");
  } catch (e) {
    if (!lives[id].text) { lives[id].error = e.message; draw(); }
  }
});
if (location.hash.length > 1) fromHash("replace"); else draw();
})();

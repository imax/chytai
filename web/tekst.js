// «Читання з поясненнями», /tekst (Max 2026-12-04, «rabbit hole» like an annotated Bible or Shakespeare): texts free of
// copyright with explanations made ahead (Opus on Max's Mac, facts checked with a web search; project files
// chytai-annotated/), on pages of their own look, no site menu, no account. A text = web/tekst/<slug>.json, its place
// on the list = web/tekst/shelf.json. A visitor may select a passage and press «Пояснити» (LIVE_VISITOR a day, LIVE_DAY
// for all; the answer is kept for every reader of the same passage). «Запропонувати текст» tells Max.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { THEME_BOOT } = require("./theme"); // the theme chosen in the site's footer

const DIR = path.join(__dirname, "tekst");
const MODEL = "claude-opus-5-5";
const LIVE_VISITOR = 3; // explanations a visitor's address may ask for a day (kept ones are free)
const LIVE_DAY = 100; // and all visitors together (~$0.03 each)
const KEPT_MAX = 3000; // kept answers, the oldest go
const SUGGEST_VISITOR = 5; // suggestions an address may send a day
const SUGGEST_MAX = 500; // suggestions kept on the volume, the oldest go

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const canon = (s) => String(s).replace(/[’ʼ`]/g, "'").replace(/\s+/g, " ").trim();
const plainMd = (s) => String(s || "").replace(/\[([^\]]+)\]\((?:t|book):[^)]*\)/g, "$1").replace(/\*\*(.+?)\*\*/g, "$1");
const kyivDay = () => new Date().toLocaleDateString("sv", { timeZone: "Europe/Kyiv" });
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

// Covers on the list (Max 2026-12-04, variant А2 of canvas 6HjHoVP4LLwS3u9tqSspe9): a public-domain picture from
// Wikimedia Commons in black and white on a colour, and one short line; web/tekst/covers.json, files in
// web/public/tekst-img/<slug>-<n>.jpg (cached a year: a new picture = a new n).
let coverMap = null;
const covers = () => coverMap || (coverMap = JSON.parse(fs.readFileSync(path.join(DIR, "covers.json"), "utf8")));

// The texts, read once a process (a deploy starts a fresh one).
let texts = null;
function load() {
  if (texts) return texts;
  const order = JSON.parse(fs.readFileSync(path.join(DIR, "shelf.json"), "utf8"));
  texts = [];
  for (const slug of order) {
    const file = path.join(DIR, `${slug}.json`);
    if (!fs.existsSync(file)) continue;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    texts.push({ slug, data, flat: canon(data.text), json: JSON.stringify({ data, slug }).replace(/</g, "\\u003c") });
  }
  return texts;
}
const one = (slug) => load().find((t) => t.slug === slug);
const LOOK = () => fs.readFileSync(path.join(DIR, "look.css"), "utf8");
const READ = () => fs.readFileSync(path.join(DIR, "read.js"), "utf8");
let look = null, read = null;

function shell({ title, desc, url, body, script = "" }) {
  look = look || LOOK();
  return `<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
${THEME_BOOT}
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${esc(url)}">
<link rel="canonical" href="${esc(url)}">
<link rel="icon" href="/favicon.ico">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400&display=swap" rel="stylesheet">
<style>${look}</style>
</head>
<body>
${body}
${script}
</body>
</html>`;
}
const top = (all) => `<header class="top"><div class="bar"><a class="brand" href="/tekst">Chytai</a><span class="motto">Читання з поясненнями</span>${all ? `<a class="all" href="/tekst">Усі тексти</a>` : ""}</div></header>`;

function listPage(site, user) {
  const items = load().map((t) => {
    const m = t.data.meta;
    const c = covers()[t.slug];
    const pic = c ? `<div class="cover" style="background:${esc(c.bg)}"><img src="${esc(c.img)}" alt="${esc(c.alt)}" loading="lazy"></div>` : `<div class="cover"></div>`;
    return `<li><a href="/tekst/${t.slug}">${pic}<div class="who">${esc(m.author)} · ${esc(m.year)}</div><h2>${esc(m.title)}</h2><p>${esc(c?.line || plainMd(t.data.hook))}</p></a></li>`;
  }).join("");
  const body = `${top(false)}
<main class="shelfpage">
  <h1>Читання з поясненнями</h1>
  <p class="lead">Класика з поясненнями. Торкніться підкресленого, щоб дізнатися більше.</p>
  <ul class="works">${items}</ul>
  ${suggestForm(user)}
  <p class="src"><a href="/">chytai.org.ua</a>, проєкт для тих, хто любить книжки</p>
</main>`;
  return shell({ title: "Читання з поясненнями · Chytai", desc: "Класика з поясненнями. Торкніться підкресленого, щоб дізнатися більше.", url: `${site}/tekst`, body, script: `<script>${suggestScript}</script>` });
}
function suggestForm(user) {
  return `<section class="sugg" id="suggest">
    <h3>Запропонувати текст</h3>
    <form id="sugg-form">
      <textarea name="text" required maxlength="1000" placeholder="Назва й автор, посилання якщо є.&#10;Беремо тексти у вільному доступі" aria-label="Який текст додати"></textarea>
      ${user ? "" : `<input name="contact" type="email" maxlength="200" placeholder="Ваша пошта, якщо хочете відповідь" aria-label="Пошта">`}
      <label class="hp" aria-hidden="true">Сайт <input name="site" tabindex="-1" autocomplete="off"></label>
      <div class="row"><button class="pill" type="submit">Надіслати</button><span class="err" id="sugg-err" role="alert"></span></div>
    </form>
    <p class="said" id="sugg-said" hidden>Дякуємо! Ми прочитаємо.</p>
  </section>`;
}
const suggestScript = `(() => {
  const f = document.getElementById("sugg-form");
  if (!f) return;
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const b = f.querySelector("button"), err = document.getElementById("sugg-err");
    b.disabled = true; err.textContent = "";
    try {
      const r = await fetch("/tekst/suggest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(f))) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Не вдалося надіслати. Спробуйте ще раз.");
      f.hidden = true; document.getElementById("sugg-said").hidden = false;
      try { navigator.sendBeacon("/api/tap", new URLSearchParams({ path: location.pathname, block: "tekst", target: "suggest" })); } catch {}
    } catch (x) { err.textContent = x.message; b.disabled = false; }
  });
})();`;

function textPage(t, site, live) {
  read = read || READ();
  const m = t.data.meta;
  const body = `${top(true)}
<div class="wrap">
  <article class="doc">
    <div class="kicker">З поясненнями</div>
    <h1>${esc(m.title)}</h1>
    <div class="by">${esc(m.author)}, ${esc(m.year)}</div>
    <p class="hook" id="hook">${esc(plainMd(t.data.hook))}</p>
    <div class="text" id="text"></div>
    <section class="paths" id="paths" hidden></section>
    <section class="end">
      <h3>Так можна читати будь-яку книжку</h3>
      <p>У Читалці Chytai пояснення з'являються для будь-якого місця, яке ви виділите: у своїй книжці, у паперовій на фото.</p>
      <a class="pill" href="https://app.chytai.org.ua">Відкрити Читалку</a>
      <div class="src">${esc(m.source || "")} <a href="/tekst#suggest">Запропонувати текст</a></div>
    </section>
    <a class="back" href="/tekst">← Усі тексти</a>
  </article>
  <aside class="side" id="side" aria-live="polite"></aside>
</div>
<div class="sheet-bg" id="bg"></div>
<button class="ask" id="ask" hidden><b>Пояснити</b><span id="ask-n"></span></button>`;
  const script = `<script>window.TEKST = ${t.json.slice(0, -1)}, "live": ${live}};</script>\n<script>${read}</script>`;
  return shell({ title: `${m.title} з поясненнями · ${m.author}`, desc: plainMd(t.data.hook), url: `${site}/tekst/${t.slug}`, body, script });
}

// Kept live answers and today's counts, one small file on the volume (a fresh process reads it back).
function keeper(dataDir) {
  const file = path.join(dataDir, "tekst-live.json");
  let s = null;
  const get = () => {
    if (s) return s;
    try { s = JSON.parse(fs.readFileSync(file, "utf8")); } catch { s = {}; }
    s.kept = s.kept || {};
    if (s.day !== kyivDay()) Object.assign(s, { day: kyivDay(), n: 0, by: {} });
    return s;
  };
  const save = () => {
    const keys = Object.keys(s.kept);
    if (keys.length > KEPT_MAX) for (const k of keys.sort((a, b) => s.kept[a].at - s.kept[b].at).slice(0, keys.length - KEPT_MAX)) delete s.kept[k];
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + ".tmp", JSON.stringify(s));
      fs.renameSync(file + ".tmp", file);
    } catch (e) { console.error("tekst: keep failed:", e.message); }
  };
  return { get, save };
}

const PROMPT = (m, cards) => `You write one explanation for an annotated web edition of «${m.title}» (${m.author}, ${m.year}). A reader selected a passage and asked to explain it.
Language: Ukrainian, plain words, short sentences, no pathos. Talk about the text, never to the reader (no «ви», «зверніть увагу», «цікаво, що»). No school words (тема, ідея, художній засіб, ліричний герой). Never a moral, never praise.
Facts: only what you are sure of; dates and names exact; never invent a quote. When you are unsure, say less.
Format: the first line is a title of at most 5 words (no quotation marks), then an empty line, then 60–150 words in one or two short paragraphs: what the passage says or refers to here, then the most surprising true thing about it. No headings, no lists, no Markdown except links. Where it truly fits, link one or two cards that already exist as [words of your sentence](t:id), ids only from this list:
<cards>
${cards}
</cards>`;

function mount(app, { dataDir, apiKey, client, notifyOwner, site: SITE }) {
  const keep = keeper(dataDir);
  const ai = client || (apiKey ? new (require("@anthropic-ai/sdk"))({ apiKey }) : null);
  const who = (req) => crypto.createHash("sha1").update(`tekst:${req.ip || ""}`).digest("hex").slice(0, 12);
  const liveLeft = () => (ai && keep.get().n < LIVE_DAY ? LIVE_VISITOR : 0);

  app.get("/tekst", (req, res) => res.set("Cache-Control", "no-cache").send(listPage(SITE, req.user)));
  app.get("/tekst/:slug", (req, res, next) => {
    const t = one(req.params.slug);
    if (!t) return next();
    res.set("Cache-Control", "no-cache").send(textPage(t, SITE, liveLeft()));
  });

  // «Пояснити»: only a passage of this very text; the same passage again = the kept answer, at once and free.
  app.post("/tekst/:slug/explain", async (req, res) => {
    const t = one(req.params.slug);
    const quote = canon(String(req.body?.quote || ""));
    if (!t || quote.length < 2 || quote.length > 600 || !t.flat.includes(quote)) return res.status(400).json({ error: "Виділіть місце в тексті." });
    const s = keep.get();
    const key = `${t.slug}:${crypto.createHash("sha1").update(quote).digest("hex").slice(0, 16)}`;
    res.set({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    if (s.kept[key]) {
      s.kept[key].at = Date.now();
      return res.set("X-Kept", "1").send(s.kept[key].text);
    }
    const me = who(req);
    if (!ai) return res.status(503).json({ error: "Пояснення зараз недоступні." });
    if (s.n >= LIVE_DAY || (s.by[me] || 0) >= LIVE_VISITOR) return res.status(429).json({ error: "На сьогодні пояснення закінчились." });
    s.n++;
    s.by[me] = (s.by[me] || 0) + 1;
    keep.save();
    const at = t.flat.indexOf(quote);
    const around = t.flat.slice(Math.max(0, at - 1500), at + quote.length + 1500);
    const cards = Object.values(t.data.cards).map((c) => `${c.id}: ${c.title}`).join("\n");
    let all = "";
    try {
      const stream = ai.messages.stream({
        model: MODEL,
        max_tokens: 1200,
        output_config: { effort: "low" },
        system: PROMPT(t.data.meta, cards),
        messages: [{ role: "user", content: `<context>\n${around}\n</context>\n\n<passage>${quote}</passage>` }],
      });
      stream.on("text", (d) => {
        all += d;
        res.write(d);
        res.flush?.();
      });
      await stream.finalMessage();
      res.end();
      if (all.trim()) {
        keep.get().kept[key] = { q: quote.slice(0, 200), text: all, at: Date.now() };
        keep.save();
      }
    } catch (e) {
      console.error("tekst: explain failed:", e.message);
      if (!res.headersSent) res.status(502).json({ error: "Не вдалося пояснити. Спробуйте ще раз згодом." });
      else res.end();
    }
  });

  // «Запропонувати текст»: kept on the volume, and Max hears of each (a new kind of thing visitors write).
  const sent = new Map(); // address -> [day, n]
  app.post("/tekst/suggest", (req, res) => {
    const b = req.body || {};
    if (b.site) return res.json({ ok: true });
    const text = String(b.text || "").trim().slice(0, 1000);
    if (text.length < 3) return res.status(400).json({ error: "Напишіть назву й автора." });
    const me = who(req);
    const [d, n] = sent.get(me) || [kyivDay(), 0];
    if (d === kyivDay() && n >= SUGGEST_VISITOR) return res.status(429).json({ error: "На сьогодні досить, дякуємо!" });
    sent.set(me, [kyivDay(), d === kyivDay() ? n + 1 : 1]);
    const contact = req.user ? "" : String(b.contact || "").trim().slice(0, 200);
    const from = req.user ? `${req.user.name} (${SITE}/@${req.user.username})` : `Гість${contact ? `, пошта ${contact}` : " без пошти"}`;
    const file = path.join(dataDir, "tekst-suggest.json");
    try {
      let list = [];
      try { list = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
      list.push({ at: new Date().toISOString(), text, from: req.user ? `@${req.user.username}` : `guest:${me}`, contact });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(list.slice(-SUGGEST_MAX)));
    } catch (e) { console.error("tekst: suggestion not kept:", e.message); }
    notifyOwner("Текст для «Читання з поясненнями»", `${from} пропонує:\n\n${text}\n\n${SITE}/tekst`);
    res.json({ ok: true });
  });
}

module.exports = { mount, load, plainMd, LIVE_VISITOR, LIVE_DAY };

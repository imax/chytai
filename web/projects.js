// «Українські книжкові проєкти» (/map, Max 2026-12-16): a count of Ukrainian book and reading projects made once by
// hand (thread «Порахувати українські книжкові проєкти»), kept in projects.json: n name, u address, k kind (Продукт /
// Медіа й спільноти / Блогери), c category, w what it is, l launched (YYYY-MM or YYYY), y/mo year and month, new = since
// 2025, s status word (закрито / затих / завершено / бета), m numbers as found, a audience number, al its unit.
// A new count = a new projects.json, `UPDATED` and the screenshots in public/projects-img/. The same evening a wider
// search (Google Play by the developer's address in Ukraine, the «Уява» catalog, a list Max brought) added 75.
const LIST = require("./projects.json");

const UPDATED = "16 грудня 2026";
const KINDS = ["Продукт", "Медіа й спільноти", "Блогери"];
const KIND_NAMES = { Продукт: "Застосунки й сервіси", "Медіа й спільноти": "Медіа й спільноти", Блогери: "Блогери" };
const gone = (p) => p.s === "закрито" || p.s === "затих" || p.s === "завершено";

// The catalog of apps and services with a picture (Max 2026-12-16: «подивитися, що люди запускають і як воно виглядає»;
// `img` = public/projects-img/<img>.jpg, 640×400: the site's first screen, or the app's icon and App Store
// screenshots), by category, the biggest first. `fresh` = the new ones, newest first inside; else the older ones still
// working (Max 2026-12-17: «розділ зі старими проєктами … для повноти, типу Абук»), the biggest audience first
// (categories by their summed `a` too).
function catalog(fresh = true) {
  const items = LIST.filter((p) => p.k === "Продукт" && !!p.new === fresh && p.img && !gone(p));
  const groups = {};
  for (const p of items) (groups[p.c] ||= []).push(p);
  const order = fresh ? (a, b) => (b.l || "").localeCompare(a.l || "") : (a, b) => (b.a || 0) - (a.a || 0) || (a.l || "9").localeCompare(b.l || "9");
  return Object.entries(groups)
    .map(([name, rows]) => ({ name, rows: rows.sort(order) }))
    .sort((a, b) => (a.name === "Інше") - (b.name === "Інше") || (fresh ? b.rows.length - a.rows.length : sum(b.rows) - sum(a.rows)));
}
const sum = (rows) => rows.reduce((n, p) => n + (p.a || 0), 0);

function stats() {
  const by = (k) => LIST.filter((p) => p.k === k);
  const products = by("Продукт");
  // Products launched each month of 2025–2026, with their names (a bar's tooltip).
  const months = [];
  for (const y of [2025, 2026]) for (let m = 1; m <= 12; m++) months.push({ y, m, names: products.filter((p) => p.y === y && p.mo === m).map((p) => p.n) });
  // Categories: all and new, biggest first.
  const cats = {};
  for (const p of LIST) {
    const label = p.k === "Блогери" ? { "Telegram-канали": "Блоги в Telegram", "YouTube і TikTok": "Блоги на YouTube і в TikTok" }[p.c] : "";
    const c = (cats[`${p.k}|${p.c}`] ||= { name: p.c, label: label || p.c, kind: p.k, n: 0, fresh: 0 });
    c.n++;
    if (p.new) c.fresh++;
  }
  const top = (unit, n) => LIST.filter((p) => p.al === unit && p.a).sort((a, b) => b.a - a.a).slice(0, n);
  const trackers = products.filter((p) => p.c === "Трекери й читацькі щоденники");
  // Google Play installs: the lower bound «10K+» in `m` (Google Play counts the whole world, not only Ukraine).
  const gp = LIST.map((p) => {
    const g = /Google Play: ([\d.]+)([KM])?\+/.exec(p.m || "");
    return g && { ...p, a: +g[1] * (g[2] === "M" ? 1e6 : g[2] === "K" ? 1e3 : 1) };
  }).filter(Boolean).sort((a, b) => b.a - a.a).slice(0, 10);
  return {
    total: LIST.length,
    kinds: KINDS.map((k) => ({ k, name: KIND_NAMES[k], n: by(k).length, fresh: by(k).filter((p) => p.new).length })),
    fresh: LIST.filter((p) => p.new).length,
    y25: products.filter((p) => p.y === 2025).length,
    y26: products.filter((p) => p.y === 2026).length,
    gone: LIST.filter(gone).length,
    months,
    cats: Object.values(cats).sort((a, b) => b.n - a.n || b.fresh - a.fresh),
    apps: top("оцінок в App Store UA", 10),
    gp,
    tg: top("підписників у Telegram", 8),
    yt: LIST.filter((p) => /YouTube|TikTok/.test(p.al) && p.a).sort((a, b) => b.a - a.a).slice(0, 8),
    trackers: { n: trackers.length, fresh: trackers.filter((p) => p.new).length },
  };
}

module.exports = { LIST, UPDATED, KINDS, KIND_NAMES, gone, stats, catalog };

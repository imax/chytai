// «Українські книжкові проєкти» (/projects, Max 2026-12-16): a count of Ukrainian book and reading projects made once by
// hand (thread «Порахувати українські книжкові проєкти»), kept in projects.json: n name, u address, k kind (Продукт /
// Медіа й спільноти / Блогери), c category, w what it is, l launched (YYYY-MM or YYYY), y/mo year and month, new = since
// 2025, s status word (закрито / затих / завершено / бета), m numbers as found, a audience number, al its unit.
// A new count = a new projects.json, `UPDATED` and the screenshots in public/projects-img/.
const LIST = require("./projects.json");

const UPDATED = "16 грудня 2026";
const KINDS = ["Продукт", "Медіа й спільноти", "Блогери"];
const KIND_NAMES = { Продукт: "Застосунки й сервіси", "Медіа й спільноти": "Медіа й спільноти", Блогери: "Блогери" };
const gone = (p) => p.s === "закрито" || p.s === "затих" || p.s === "завершено";

// Screenshots of new sites (public/projects-img/<file>.jpg, 800×500), name, a short line.
const SHOTS = [
  ["kebuk", "Kebuk", "2025 · ціни й щоденник"],
  ["megogo", "MEGOGO BOOKS", "застосунок 11.2026"],
  ["bibliotech", "BiblioTech", "11.2026 · книгарня з ШІ"],
  ["guild", "Guild of Pages", "тест 11.2026 · трекер"],
  ["monthread", "Month Read", "2025 · щоденник"],
  ["bunt", "BUNT", "11.2026 · трекер"],
  ["shelfroom", "Shelfroom", "09.2026 · трекер"],
  ["booktail", "Booktail", "01.2026 · трекер"],
  ["pagio", "Pagio", "03.2026 · трекер"],
  ["kriz", "KRIZ", "08.2026 · щоденник"],
  ["bukvyk", "Буквик", "10.2026 · діти вчаться читати"],
  ["panels", "Панельки", "07.2026 · комікси"],
  ["readingua", "Reading Ukraine", "10.2026 · переклади"],
  ["bookflow", "BookFlow", "оренда книжок"],
  ["bookflea", "BookFlea", "2024 · вживані книжки"],
  ["rork", "Rork", "2022 · трекер"],
];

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
    tg: top("підписників у Telegram", 8),
    yt: LIST.filter((p) => /YouTube|TikTok/.test(p.al) && p.a).sort((a, b) => b.a - a.a).slice(0, 8),
    trackers: { n: trackers.length, fresh: trackers.filter((p) => p.new).length },
  };
}

module.exports = { LIST, UPDATED, KINDS, KIND_NAMES, SHOTS, gone, stats };

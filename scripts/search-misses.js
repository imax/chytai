// What readers searched for on the site and didn't find (Max 2026-12-29), for the morning review:
//   node scripts/search-misses.js [days=1]      needs FLY_API_TOKEN
// Reads search_log (indexed by day), drops scanners' strings and words cut off half-typed, asks the live site's search
// again and book.ua, and prints each query with a verdict. At most 40 queries, a few requests at a time.
const SITE = "https://chytai.org.ua";
const days = Math.min(Math.max(Number(process.argv[2]) || 1, 1), 30);
const MAX = 40;
const since = new Date(Date.now() - days * 86400e3).toISOString().slice(0, 10);
const JUNK = /[<>{}$|\\]|\.\.\/|https?:|etc\/|\.ini|scanner|sleep\(|waitfor|^test|probe|baseline|' (and|or) /i;
const words = (s) => String(s || "").toLowerCase().replace(/є/g, "е").replace(/ґ/g, "г").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);

async function bookua(q) {
  const r = await fetch("https://api.book.ua/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: `{ products(search: ${JSON.stringify(q)}, pageSize: 5) { items { name } } }` }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const names = ((await r.json()).data?.products?.items || []).map((p) => p.name);
  return names.find((n) => words(q).every((t) => words(n).some((w) => w.startsWith(t)))) || "";
}

async function look({ q }) {
  const get = async (path) => {
    const r = await fetch(`${SITE}${path}${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  };
  try {
    const html = await get("/api/search?q=");
    // «N збігів» stands only over real results, not over «Може, ви шукали».
    if (/\d+\s+збіг/.test(html)) return "тепер знаходиться";
    if ((await get("/api/search/outside?q=")).includes("outside-row")) return "немає в каталозі, але пропонуємо додати";
    const shop = await bookua(q);
    return shop ? `НЕ ЗНАЙШЛИ, а на book.ua є: ${shop}` : "ніде немає";
  } catch (e) {
    return `не перевірили: ${e.message}`;
  }
}

(async () => {
  if (!process.env.FLY_API_TOKEN) throw new Error("FLY_API_TOKEN is not set");
  const r = await fetch(`${SITE}/agent/sql`, {
    method: "POST",
    headers: { authorization: process.env.FLY_API_TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ q: `select q, sum(n) n, max(hits) hits, sum(clicks) clicks from search_log where day >= '${since}' group by q order by n desc` }),
  });
  const { rows, error } = await r.json();
  if (!rows) throw new Error(error || `HTTP ${r.status}`);
  const real = rows.filter((x) => !JUNK.test(x.q) && x.q.length >= 3);
  // «гекат» is «геката» on the way: the longer one tells more.
  const half = (x) => real.some((y) => y !== x && y.q.startsWith(x.q));
  const missed = real.filter((x) => !x.hits && !half(x));
  const list = missed.slice(0, MAX);
  console.log(`З ${since}: запитів ${real.length}, без результату ${missed.length}${missed.length > MAX ? ` (перші ${MAX})` : ""}`);
  for (let i = 0; i < list.length; i += 4) {
    const part = list.slice(i, i + 4);
    const said = await Promise.all(part.map(look));
    part.forEach((x, j) => console.log(`${x.n}× ${x.q}${x.clicks ? " (щось відкрили)" : ""}: ${said[j]}`));
  }
  const idle = real.filter((x) => x.hits && !x.clicks && x.q.length >= 5 && !half(x)).slice(0, 20);
  if (idle.length) console.log(`\nЗнайшлося, але нічого не відкрили: ${idle.map((x) => `${x.q} (${x.hits})`).join(", ")}`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

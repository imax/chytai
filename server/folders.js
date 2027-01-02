// «Папки» in «Мої книжки» (Max 2026-12-02, variant Б of canvas 8x6c9DMNExYh492FC9Ys3H: «Smart Folders, які групують
// книжки по темах чи по жанрах… щоб мені легше було знайти, що я хочу прочитати»). Claude puts a reader's books into a
// few folders once (Sonnet, the whole shelf: titles and authors only); a book added later goes into the folder that fits
// it (Haiku); «+ Нова папка» with a few words picks the books that fit them (Haiku). The reader renames, reorders and
// moves books by hand (settings `folders`). Nothing here keeps anything: index.js keeps the answer in the account.
const Anthropic = require("@anthropic-ai/sdk");
const { measure } = require("./aimeter");

const SORT_MODEL = "claude-sonnet-5-5";
const PLACE_MODEL = "claude-haiku-5-5";
const BOOKS_MAX = 600; // books sent at once
const FOLDERS_MAX = 12;

const SORT = `You sort a reader's own books into folders, so that on a given evening they can find what they feel like reading.
Make exactly as many folders as the reader asks (fewer only when the shelf has too few books), each with at least 3 books where possible. Group by what reading the book is like: its era and place, its kind. A folder named for a country's or a people's writing («Українське») holds only books its writers wrote; a translation goes by its author (Twain, Churchill, Pettegree in Ukrainian are not Ukrainian), and a book's language, given in brackets, is a hint, not the rule. With 3–4 folders make them broad (all world fiction together, everything Ukrainian together, all non-fiction together); with 7–8 finer (Ancient Greece and Rome, Ukrainian classics, contemporary Ukrainian writing, science fiction, adventure and light reading, world classics, war and history, non-fiction about ideas and people). Prefer groups a reader would name themselves; never one folder for «other».
Name each folder in Ukrainian, 1 to 3 plain words, sentence case, no quotes or emoji: «Давні греки й римляни», «Фантастика», «Нонфікшн», «Українське», «Світова проза».
Every book goes into exactly one folder. Refer to books by their numbers.
Answer with JSON only: {"folders": [{"name": "...", "books": [1, 5, 9]}]}, the folder you would read from first on top.`;

const PLACE = `A reader keeps their books in folders. Put each new book into the folder it fits best; a book that fits none goes into the closest one. A folder named for a country's or a people's writing («Українське») takes only books its writers wrote: a translation goes by its author, never by the language of the edition, and a book by a foreign author in English or any other language never goes there.
Answer with JSON only: {"place": [[book number, folder number], …]}, every new book once.`;

const PICK = `A reader makes a new folder for their books and names it with a few words. Pick every book of theirs that belongs in it: what it is about, its era and place, its kind. Leave out books that only touch it.
Answer with JSON only: {"books": [numbers]}, best fits first. None fits: {"books": []}.`;

const clean = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const line = (b, i) => `${i + 1}. ${clean(b.t, 200)}${b.a ? ` — ${clean(b.a, 120)}` : ""}${b.l ? ` [${clean(b.l, 8)}]` : ""}`;

// `text`: the user's words, or the whole conversation as messages.
// Haiku 5.5 thinks by default and its thinking counts toward max_tokens: with 1,500 a batch of new books came back cut,
// no JSON, and every book fell into the first folder («Українське» took Churchill and Twain, Max 2027-01-02).
async function ask(apiKey, model, system, text, maxTokens) {
  const client = new Anthropic({ apiKey });
  const messages = Array.isArray(text) ? text : [{ role: "user", content: text }];
  const msg = await client.messages.create({ model, max_tokens: maxTokens, ...(model === PLACE_MODEL ? { thinking: { type: "disabled" } } : {}), system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], messages });
  const raw = msg.content.map((c) => c.text || "").join("");
  let j = {};
  try {
    j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  } catch {}
  return { j, raw, cost: measure(msg.model || model, msg.usage || {}).cost };
}

// The whole shelf into folders: [{ name, books: [keys] }]. A book Claude left out goes into the folder of its author's
// other books, else the biggest folder.
// `n`: how many folders, 3–8, the reader's slider in «Налаштування» (Max 2026-12-02: «8 занадто дрібно, хочу 3–5»).
const count = (n) => Math.min(8, Math.max(3, Math.round(Number(n)) || 5));
async function sort(apiKey, books, n) {
  const list = books.slice(0, BOOKS_MAX);
  const k = count(n);
  // The count goes with the books, after the cached prompt. Sonnet kept 8 folders when asked «about 5» (Max 2026-12-02):
  // more than asked = once more, «merge them».
  const first = `The reader's books:\n${list.map(line).join("\n")}\n\nMake exactly ${k} folders.`;
  let { j, raw, cost } = await ask(apiKey, SORT_MODEL, SORT, first, 4000);
  const many = (x) => (Array.isArray(x.folders) ? x.folders.filter((f) => f?.books?.length).length : 0);
  if (many(j) > k && list.length >= k * 3) {
    const again = await ask(apiKey, SORT_MODEL, SORT, [{ role: "user", content: first }, { role: "assistant", content: raw }, { role: "user", content: `That is ${many(j)} folders. Merge them into exactly ${k}, every book kept.` }], 4000);
    cost += again.cost;
    if (many(again.j)) j = again.j;
  }
  const seen = new Set();
  const folders = [];
  for (const f of Array.isArray(j.folders) ? j.folders : []) {
    const name = clean(f?.name, 40);
    const keys = (Array.isArray(f?.books) ? f.books : []).map((n) => list[Number(n) - 1]?.p).filter((p) => p && !seen.has(p) && seen.add(p));
    if (!name || !keys.length) continue;
    const same = folders.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (same) same.books.push(...keys);
    else folders.push({ name, books: keys });
  }
  if (!folders.length) throw new Error("no folders");
  const left = list.filter((b) => !seen.has(b.p));
  for (const b of left) {
    const surname = clean(b.a, 120).split(/[ ,]+/).filter(Boolean).pop()?.toLowerCase();
    const byAuthor = surname && folders.find((f) => f.books.some((p) => list.find((x) => x.p === p)?.a?.toLowerCase().includes(surname)));
    (byAuthor || folders.reduce((x, y) => (y.books.length > x.books.length ? y : x))).books.push(b.p);
  }
  return { folders: folders.slice(0, FOLDERS_MAX), n: k, cost };
}

// New books into the folders there are: { key: folder index }.
// A book Haiku didn't answer goes to its author's folder, else stays out (the page asks again later), never simply the
// first folder.
async function place(apiKey, folders, books, titleOf, authorOf = () => "") {
  const list = books.slice(0, 100);
  const text = `Folders, with a few of their books:\n${folders.map((f, i) => `${i + 1}. ${f.name}: ${f.books.slice(0, 6).map(titleOf).filter(Boolean).join("; ")}`).join("\n")}\n\nNew books:\n${list.map(line).join("\n")}`;
  const { j, cost } = await ask(apiKey, PLACE_MODEL, PLACE, text, 4000);
  const out = {};
  for (const pair of Array.isArray(j.place) ? j.place : []) {
    const b = list[Number(pair?.[0]) - 1];
    const f = Number(pair?.[1]) - 1;
    if (b && f >= 0 && f < folders.length) out[b.p] = f;
  }
  for (const b of list) {
    if (b.p in out) continue;
    const surname = clean(b.a, 120).split(/[ ,]+/).filter(Boolean).pop()?.toLowerCase();
    const i = surname ? folders.findIndex((f) => f.books.some((p) => authorOf(p).toLowerCase().includes(surname))) : -1;
    if (i >= 0) out[b.p] = i;
  }
  return { place: out, cost };
}

// A new folder's books from its name: [keys].
async function pick(apiKey, name, books) {
  const list = books.slice(0, BOOKS_MAX);
  const { j, cost } = await ask(apiKey, PLACE_MODEL, PICK, `The folder: «${clean(name, 60)}»\n\nThe reader's books:\n${list.map(line).join("\n")}`, 4000);
  const keys = [...new Set((Array.isArray(j.books) ? j.books : []).map((n) => list[Number(n) - 1]?.p).filter(Boolean))];
  return { books: keys, cost };
}

// What the page may keep in settings `folders`: { list: [{ id, name, books: [keys] }], at }; a book in one folder only.
function tidy(v) {
  const seen = new Set();
  const list = (Array.isArray(v?.list) ? v.list : []).slice(0, FOLDERS_MAX).map((f, i) => ({
    id: clean(f?.id, 20).replace(/[^\w-]/g, "") || `f${i}`,
    name: clean(f?.name, 40),
    books: (Array.isArray(f?.books) ? f.books : []).map((p) => String(p || "").slice(0, 500)).filter((p) => p && !seen.has(p) && seen.add(p)).slice(0, 2000),
  })).filter((f) => f.name);
  // Auto folders' places and the hidden ones (ids «a-…», the page's AUTO).
  const auto = (k) => /^a-[a-z]{1,12}$/.test(k);
  const autoAt = Object.fromEntries(Object.entries(v?.autoAt && typeof v.autoAt === "object" ? v.autoAt : {})
    .filter(([k, n]) => auto(k) && Number.isInteger(n) && n >= 0 && n <= 40).slice(0, 8));
  const autoOff = [...new Set((Array.isArray(v?.autoOff) ? v.autoOff : []).filter((k) => typeof k === "string" && auto(k)))].slice(0, 8);
  return { list, at: Number(v?.at) || Date.now(), ...(v?.n ? { n: count(v.n) } : {}),
    ...(Object.keys(autoAt).length ? { autoAt } : {}), ...(autoOff.length ? { autoOff } : {}) };
}

module.exports = { sort, place, pick, tidy, count, BOOKS_MAX, FOLDERS_MAX };

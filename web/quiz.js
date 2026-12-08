// Квізи (Max 2026-12-08, variant А of canvas NfALgj7KcLBd6zMXyDc9bj): a few questions about a topic, a book or a
// list, and at the end books for this reader. The quiz is the way in, the books are the point: not a test, no score.
// Nonfiction first (history, science, biographies, economics, philosophy).
//
// A quiz is made once and kept (/quiz/<id>), in three calls:
//   1. the pool: Opus names books on the topic, Ask.match() keeps the catalog's (Ukrainian edition, never Russian);
//      a book's quiz starts with the book, a list's with its books. Fewer than POOL_MIN: no quiz.
//   2. the questions: Opus writes them for that pool, each with an «angle» (people, money, war, ideas…); one or two
//      ask what interests the reader and have no right answer.
//   3. the check: Sonnet with web search checks every right answer; a doubtful question goes.
// Every run (one reader going through it) gets its own books in one Sonnet call that picks them BY NUMBER from the
// pool: a book that is not in the catalog can't come out (Max's brief: «вигадані книжки в рекомендаціях»).
// Nothing of a protected book's text goes to the model: titles, authors, the shop's blurb.
const crypto = require("crypto");
const { isRussian, sameAuthor } = require("./store");

const MAKER = "claude-opus-5-5";
const CHECKER = "claude-sonnet-5-5";
const PICKER = "claude-sonnet-5-5";
const PRICE = { "claude-opus-5-5": [4, 20], "claude-sonnet-5-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5] };
const SEARCH_USD = 0.01; // one web search
const QUESTIONS = 8; // shown in one go; then «Ще питання» while there are more
const LEVEL_EACH = 5; // fact questions made per level (Max 2026-12-08, variant А: the quiz follows the reader's level)
const POOL_MIN = 3;
const POOL_MAX = 50; // as many books as the topic has worth reading, 3 to 50 (Max 2026-12-08: «по деяких темах може бути три вичерпних книги, по інших і 30 мало»; «книжок значно більше ніж питань»)
const FACTS_MIN = 5; // a topic quiz with fewer fact questions (one per book) is not made
const TEXT_MIN = 4;
const TEXT_MAX = 300;
const MAKE_READER_DAY = 2; // new quizzes a day from one reader (the owner: no limit)
const MAKE_ALL_DAY = 6; // new quizzes a day, everyone together but the owner
const RUNS_ALL_DAY = 200; // runs with books a day, everyone together
const RUNS_ONE_DAY = 30; // runs a day from one reader or one guest address
const KEEP_DAYS = 180; // runs, and readers' quizzes nobody opened, go after this

const SCHEMA = `CREATE TABLE IF NOT EXISTS quizzes (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', key TEXT NOT NULL DEFAULT '',
  reader TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'wait', title TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '',
  angles TEXT NOT NULL DEFAULT '[]', questions TEXT NOT NULL DEFAULT '[]', pool TEXT NOT NULL DEFAULT '[]', dropped TEXT NOT NULL DEFAULT '[]',
  cost REAL NOT NULL DEFAULT 0, ms INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL, seen TEXT NOT NULL DEFAULT '', plays INTEGER NOT NULL DEFAULT 0, finishes INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS quizzes_key ON quizzes (kind, key);
CREATE TABLE IF NOT EXISTS quiz_runs (
  id TEXT PRIMARY KEY, quiz TEXT NOT NULL, reader TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', created TEXT NOT NULL,
  answers TEXT NOT NULL DEFAULT '[]', text TEXT NOT NULL DEFAULT '', books TEXT NOT NULL DEFAULT '[]', wants TEXT NOT NULL DEFAULT '[]',
  cost REAL NOT NULL DEFAULT 0, ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS quiz_runs_quiz ON quiz_runs (quiz);
CREATE INDEX IF NOT EXISTS quiz_runs_created ON quiz_runs (created);`;

// 1. Books on the topic, in the shape Ask.match() reads.
const POOL = `You help Chytai, a Ukrainian site about books, make a short quiz that leads curious adults to books. Someone names a topic (or a book, or a list of books). Name the books a curious reader of this topic would love next: mostly nonfiction (history, biographies, science, economics, politics, philosophy, culture, mythology), the best and most readable, from different angles of the topic.

Answer with one JSON object:
{"off": false, "books": [{"title_uk": "...", "author_uk": "...", "title": "...", "author": "...", "lang": "en", "series": "", "why": "..."}]}

- books: as many real, published books as this topic truly has worth reading, from 3 to 50, the best first: a narrow topic may have 3 that say it all, a wide one (a country's history, an era, a regime) needs 30 to 50. Besides the best-known ones, name excellent books fewer people know, so that someone who has read the classics of the topic still finds something new. Never pad the list. Name the Ukrainian edition when there is one: title_uk and author_uk exactly as the Ukrainian edition prints them; empty strings when you are not sure one exists. title and author: the original title and author's name in the original language; lang: the original language, two letters.
- Books that a Ukrainian reader can read in Ukrainian come first (Max 2026-12-08: «пріоритет книгам які є в перекладі або укр автори, якщо є достойні варіанти»): a Ukrainian translation or a Ukrainian author wins over an untranslated book of about the same worth, and such books go first in the list among equals. Never take a weak book only because it is in Ukrainian. Never a Russian author, never a book that exists only in Russian, never a book that tells history from the Russian imperial point of view.
- At most one book by any one author. Different angles: people and their choices, money and trade, war, ideas and belief, everyday life, science.
- why: what this book adds to the topic, in Ukrainian, at most 14 words.
- If the text is not a topic one can learn about (a greeting, nonsense, a request for something harmful), answer "off": true and no books.`;

const POOL_SCHEMA = {
  type: "object",
  properties: {
    off: { type: "boolean" },
    books: { type: "array", items: { type: "object", properties: { title_uk: { type: "string" }, author_uk: { type: "string" }, title: { type: "string" }, author: { type: "string" }, lang: { type: "string" }, series: { type: "string" }, why: { type: "string" } }, required: ["title_uk", "author_uk", "title", "author", "lang", "series", "why"], additionalProperties: false } },
  },
  required: ["off", "books"],
  additionalProperties: false,
};

// 2. The questions.
const MAKE = `You write a short quiz for Chytai, a Ukrainian site about books. The quiz is a way for a curious adult to discover a topic and find the next book to read. It is not school and not an exam: nobody is graded, and a wrong answer is as good a start as a right one. Every question should leave the person knowing something they find worth retelling.

You get the topic and a numbered list of books from our catalog on it. Write ${LEVEL_EACH * 3} questions in Ukrainian: ${LEVEL_EACH} at each of three levels. The page starts at level 2, goes up a level after a right answer and down after a wrong one or «не знаю», so a beginner and someone who has read a shelf on the topic both get questions that fit.

Answer with one JSON object:
{"title": "...", "about": "...", "angles": ["..."], "questions": [{"q": "...", "options": ["...", "...", "...", "..."], "right": 0, "explain": "...", "angle": "...", "book": 0}]}

- title: the topic's plain name, at most 5 words, never a question and no hook («Розстріляне відродження», «Козацька доба», «Друга світова», «Міфи Давньої Греції»). For a book: its title and the author's surname («Колгосп тварин» Орвелла). No «Квіз», no «Тест».
- about: one sentence, at most 16 words, what the quiz is about. No praise words.
- angles: 3 to 5 sides of the topic, each 1 to 3 plain words, as a reader would choose them («Люди при владі», «Гроші й торгівля», «Війни», «Ідеї й віра», «Повсякдення»).
- questions: about facts, ideas, causes or people. No question about the reader's interests (Max 2026-12-08: «воно збиває ритм»).
- level: 1 = someone who never read on the topic can reason it out (the best-known people, events and ideas, asked from a fresh side); 2 = a curious reader who knows the outline; 3 = someone who has read a few books on it (specific people, causes, turns and numbers a general overview leaves out), still fair and not trivia. Spread each level over the angles; no two questions ask the same thing.
- Never ask what an author thinks, argues, calls or explains: no «за Арендт», «на думку Корнаї», «як пише автор», «чому, за…» (Max 2026-12-08: «якщо не читав то немає шансів», «я навіть хз хто такий цей Корнаї»). Ask about the world the book shows: a person, an event, a decision, a place, a number, an everyday detail. Someone who never read the book and never heard of its author can reason towards the answer or make a fun guess, and the answer makes them want the book. A theory or academic book (economics, philosophy) gives a question only through a concrete story or fact it tells, else none; prefer books that tell stories.
- A good question: about something surprising, a cause, a consequence, a person's choice, a number that changes how one sees things, a link between two things. Not trivia for its own sake, not a bare date, not what a school textbook drills, not «which of these is NOT…». A curious adult can reason towards the answer.
- options: 4 short options (at most 8 words each), all plausible, one clearly right. Vary which one is right. right: its index, 0 to 3.
- explain: 1 to 3 sentences, at most 45 words, in plain Ukrainian: the answer and one more thing the book tells around it, so even a wrong guess teaches something and makes one want the book. Do not start with «Правильно» or «Правильна відповідь».
- Only well-established facts that historians or scientists agree on. No disputed numbers, no legends told as facts. If unsure of a detail, leave it out.
- Every fact question comes from one listed book (Max 2026-12-08: a question that leads to no book is useless): something that book tells, shows or argues, such as a person, an event, a scene, a turn, an idea or a number it gives. The page shows the book above the question and, after the answer, «Про це в книжці» with «Хочу прочитати»: the question is a way into that book. Take questions only from books whose contents you know well; a book you are not sure about gives none. Each fact question comes from a different book: no book gives two questions (Max 2026-12-08: «книжок значно більше ніж питань і вони не повторюються»). Among books you know equally well, take those marked «українською» first (a Ukrainian edition or a Ukrainian author; Max 2026-12-08). Choose the books you know best and spread them over the levels: well-known, readable books at level 1, deeper ones at level 3. Most books of a long list get no question: the reader finds them under the quiz. If fewer listed books are ones you know well, write fewer questions, still one per book.
- The question does not name the book or its author (the page shows them); it may name a person or a character in it. A novel may give a question about what happens in it when that shows the topic (in «1984» Winston rewrites old newspapers at the Ministry of Truth). No quotes, no chapter numbers, nothing a reader of the book would not remember.
- A single book: every question is from that book, see its line above; there the one-book rule does not apply.
- Ukrainian names and a Ukrainian point of view: Київ, not Kiev; the Russian Empire and the USSR are empires, not «our» state. No Russian sources.
- angle: the angle (from angles) the question belongs to.
- book: the number of the listed book the question comes from. Never 0. A quiz about one book: always 1.`;

const MAKE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    about: { type: "string" },
    angles: { type: "array", items: { type: "string" } },
    questions: { type: "array", items: { type: "object", properties: { q: { type: "string" }, options: { type: "array", items: { type: "string" } }, right: { type: "integer" }, explain: { type: "string" }, angle: { type: "string" }, book: { type: "integer" }, level: { type: "integer" } }, required: ["q", "options", "right", "explain", "angle", "book", "level"], additionalProperties: false } },
  },
  required: ["title", "about", "angles", "questions"],
  additionalProperties: false,
};

// 3. The check, with web search.
const CHECK = `You fact-check a quiz in Ukrainian before it is published. For every numbered question: is the marked answer right and the only right one, are the other options clearly wrong, is every fact in the explanation true, and does the named book really hold it (the book tells this fact, person or scene)? Use web search for anything you are not certain of. Be strict: a question with a disputed or wrong fact fails.

End your answer with one JSON object and nothing after it:
{"checks": [{"n": 1, "ok": true, "fix": "", "why": ""}]}
- ok: false when the marked answer is wrong or doubtful, another option is also right, or the named book is not about it or you cannot tell that it is.
- fix: when the answer is right but the explanation has a wrong or doubtful detail, the explanation rewritten in the same style without it (Ukrainian, at most 45 words); else "".
- why: a few words on what is wrong, else "".`;

// The run's books.
const PICK = `A reader on Chytai, a Ukrainian site about books, just went through a short quiz. From their answers, tell them in two sentences what drew them, and pick books for them from the numbered list (our catalog's; no other books exist for you).

How to read the answers:
- «хоче знати більше» and their choice in the question about interests say most about what they like. «не цікаво» says the angle is not for them.
- A wrong answer or «не знає» alone says nothing about interest: someone who knows nothing of war economics may not care about it. Never pick a book only because they got something wrong.
- Right answers show what they already know: a book there should take them further, not repeat basics.
- Each question has a level (1 basics, 3 for someone who has read on the topic). Right answers at level 3: pick deeper, more specialised books. Mostly misses or «не знає» at levels 1–2: clear books to start with. Never mention levels in the text.
- One «не цікаво» is a weak signal: say what is not for them only when several answers agree.

Answer with one JSON object:
{"text": "...", "books": [{"n": 1, "why": "..."}]}
- text: in Ukrainian, addressing the reader as «ви», two sentences, at most 40 words: what they are drawn to (and, if clear, what not). Warm and plain, no score, no praise words, no «чудово», no exclamation marks. If the answers show no clear interest, say so simply.
- books: 3 to 5 numbers from the list, the best fit first, never a number that is not listed. why: at most 16 words in Ukrainian, what in this book meets the interest they showed. About the book and the interest, never about their answers being right, wrong or unknown.`;

const PICK_SCHEMA = {
  type: "object",
  properties: { text: { type: "string" }, books: { type: "array", items: { type: "object", properties: { n: { type: "integer" }, why: { type: "string" } }, required: ["n", "why"], additionalProperties: false } } },
  required: ["text", "books"],
  additionalProperties: false,
};

const now = () => new Date().toISOString();
const clean = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const keyOf = (s) => String(s || "").toLowerCase().replace(/[’'`ʼ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const hash = (s) => crypto.createHash("sha256").update(`quiz:${s}`).digest("hex").slice(0, 24);
const json = (s, d) => {
  try {
    return JSON.parse(s);
  } catch {
    return d;
  }
};
// The last {...} of a text answer (the check ends with its JSON after the searches).
function lastJson(text) {
  for (let end = text.lastIndexOf("}"); end > 0; end = text.lastIndexOf("}", end - 1)) {
    for (let start = text.lastIndexOf("{", end); start >= 0; start = text.lastIndexOf("{", start - 1)) {
      const j = json(text.slice(start, end + 1), null);
      if (j && Array.isArray(j.checks)) return j;
    }
  }
  return null;
}
// The signal of one answer, in the words the picker reads.
const SAY = { right: "відповів правильно", wrong: "відповів неправильно", dunno: "не знає", skip: "не цікаво" };

// Books of nonfiction kinds get the book page's quiz line (the brief: fiction later, if at all).
const QUIZ_TAGS = new Set(["історія", "війна", "біографії", "наука", "філософія", "суспільство", "гроші", "мистецтво", "психологія", "подорожі", "бізнес"]);
const FICTION_TAGS = new Set(["фантастика", "фентезі", "жахи", "детективи", "трилери", "любовні романи", "комікси", "дитячі", "підліткові", "класика", "поезія", "художня"]);
const forBook = (book) => !!book && !isRussian(book) && (book.tags || []).some((t) => QUIZ_TAGS.has(t)) && !(book.tags || []).some((t) => FICTION_TAGS.has(t));

class Quiz {
  // store; asker: Ask (its match() keeps the catalog's books); lists: Lists; notify(row): a reader's new quiz to the
  // owner; owner: the owner's reader id.
  constructor(store, { apiKey = "", client = null, asker = null, lists = null, notify = () => {}, made = () => {}, log = console.log, owner = "" } = {}) {
    Object.assign(this, { store, asker, lists, notify, made, log, owner });
    this.db = store.db;
    this.db.exec(SCHEMA);
    this.client = client || (apiKey ? new (require("@anthropic-ai/sdk"))({ apiKey }) : null);
    this.running = new Set();
  }

  get(id) {
    const r = /^[a-f0-9]{8}$/.test(id || "") ? this.db.prepare("SELECT * FROM quizzes WHERE id = ?").get(id) : null;
    return r && { ...r, angles: json(r.angles, []), questions: json(r.questions, []), pool: json(r.pool, []), dropped: json(r.dropped, []) };
  }
  // The kept quiz for a book or a list (made once for everyone), or null.
  of(kind, ref) {
    const r = this.db.prepare("SELECT id FROM quizzes WHERE kind = ? AND key = ? AND status IN ('done', 'wait') ORDER BY created DESC LIMIT 1").get(kind, kind === "topic" ? keyOf(ref) : String(ref));
    return r ? this.get(r.id) : null;
  }
  // The list on /quiz: the owner's (Chytai's) first, then readers', newest first.
  list(n = 40) {
    return this.db
      .prepare("SELECT id, kind, ref, text, title, about, reader, plays FROM quizzes WHERE status = 'done' ORDER BY (reader = ?) DESC, created DESC LIMIT ?")
      .all(this.owner, n);
  }
  // A book's page shows a topic or list quiz whose books hold it (Max 2026-12-08: «якщо у нас є тематичний квіз давай
  // показувати»). Map canonical book id -> quiz id over all done quizzes, the owner's first; a minute's cache.
  withBook(bookId, canon = (x) => x) {
    if (!this.poolMap || Date.now() - this.poolMap.at > 60 * 1000) {
      const map = new Map();
      const rows = this.db.prepare("SELECT id, pool FROM quizzes WHERE status = 'done' AND kind != 'book' ORDER BY (reader = ?) DESC, plays DESC, created DESC").all(this.owner);
      for (const r of rows) for (const p of json(r.pool, [])) if (p?.id) { const k = canon(p.id); if (!map.has(k)) map.set(k, r.id); }
      this.poolMap = { at: Date.now(), map };
    }
    const id = this.poolMap.map.get(canon(bookId));
    return id ? this.get(id) : null;
  }
  // The homepage's quiz (Max 2026-12-08): one of the last n quizzes someone answered, by their newest run.
  played(n = 5) {
    return this.db
      .prepare("SELECT q.id, q.kind, q.text, q.title, q.about FROM quizzes q JOIN (SELECT quiz, MAX(created) AS at FROM quiz_runs GROUP BY quiz) r ON r.quiz = q.id WHERE q.status = 'done' ORDER BY r.at DESC LIMIT ?")
      .all(n);
  }
  remove(id) {
    this.db.prepare("DELETE FROM quiz_runs WHERE quiz = ?").run(String(id));
    return this.db.prepare("DELETE FROM quizzes WHERE id = ?").run(String(id)).changes;
  }
  opened(id) {
    this.db.prepare("UPDATE quizzes SET seen = ?, plays = plays + 1 WHERE id = ?").run(now(), id);
  }

  // make({ kind: topic|book|list, ref: the topic's words, a book id or a list id, reader, owner }) -> { id } | { error }.
  make({ kind = "topic", ref = "", reader = "", owner = false }) {
    ref = kind === "topic" ? clean(ref, TEXT_MAX + 1) : kind === "book" ? this.store.canonical(String(ref || "")) : String(ref || "");
    if (kind === "topic" && ref.length < TEXT_MIN) return { error: "Напишіть тему: кілька слів." };
    if (kind === "topic" && ref.length > TEXT_MAX) return { error: `Задовго: до ${TEXT_MAX} знаків.` };
    // Readers make quizzes for nonfiction only; Chytai's own (owner) may take any book, a novel too (Max 2026-12-08:
    // «Колгосп тварин» Орвелла).
    const book = kind === "book" ? this.store.book(ref) : null;
    if (kind === "book" && !(owner ? book && !isRussian(book) : forBook(book))) return { error: "Для цієї книжки квізу не буде." };
    if (kind === "list" && !this.lists?.get(ref)) return { error: "Немає такої добірки." };
    if (!["topic", "book", "list"].includes(kind)) return { error: "Не той квіз." };
    const kept = this.of(kind, ref);
    if (kept) return { id: kept.id };
    if (!this.client) return { error: "Квізи зараз не працюють. Спробуйте пізніше." };
    if (!owner) {
      const day = now().slice(0, 10);
      const count = (where, ...a) => this.db.prepare(`SELECT COUNT(*) AS n FROM quizzes WHERE created >= ? AND reader != ? AND ${where}`).get(day, this.owner, ...a).n;
      if (count("1 = 1") >= MAKE_ALL_DAY || (reader && count("reader = ?", reader) >= MAKE_READER_DAY) || !reader) return { error: "На сьогодні нових квізів досить. Завтра можна знову." };
    }
    const id = crypto.randomBytes(4).toString("hex");
    const text = kind === "topic" ? ref : kind === "book" ? this.store.book(ref).title : this.lists.get(ref).title;
    this.db.prepare("INSERT INTO quizzes (id, kind, ref, text, key, reader, created, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, kind, ref, text, kind === "topic" ? keyOf(ref) : ref, reader, now(), now());
    this.build(id).catch((e) => this.log(`quiz ${id}: ${e.message}`));
    return { id };
  }

  // What the model reads about the topic.
  subject(q) {
    if (q.kind === "book") {
      const b = this.store.book(q.ref);
      return `A quiz about this book itself (Max 2026-12-08: «якщо квіз про книжку то він має бути про книжку»). Every question is about what is inside the book: its people or characters, events, ideas, arguments, scenes, symbols, what it shows and how. Never about the author's life, how the book was written, published, received, banned or translated. Only what the book really holds; if unsure of a detail, leave it out:\n«${b.title}»${b.author ? `, ${b.author}` : ""}${b.published ? `, ${b.published}` : ""}\n${clean(b.blurb, 1200)}`;
    }
    if (q.kind === "list") {
      const l = this.lists.get(q.ref);
      return `A quiz on the topic of this reading list (ask about the subject, not the books' texts):\n«${l.title}»\n${clean(l.note, 1200)}`;
    }
    return `Topic: ${q.text}`;
  }

  async build(id) {
    if (this.running.has(id)) return;
    this.running.add(id);
    const t = Date.now();
    let cost = 0;
    const q = this.get(id);
    try {
      // 1. The pool: the book itself or the list's books first, then Opus's books on the topic that we have.
      const seed = q.kind === "book" ? [q.ref] : q.kind === "list" ? this.lists.items(q.ref).map((x) => x.id) : [];
      const named = await this.json(MAKER, POOL, this.subject(q), POOL_SCHEMA, "medium", 12000);
      cost += named.cost;
      if (named.j.off && !seed.length) return this.fail(id, "off", "", cost, t);
      const books = named.j.books || [];
      // Ask.match keeps at most 10 and one per author: pieces of 10 give the pool more room.
      const found = [];
      const missed = [];
      for (let k = 0; k < Math.min(books.length, POOL_MAX); k += 10) {
        const m = await this.asker.match(books.slice(k, k + 10), { model: MAKER });
        cost += m.extra.cost;
        found.push(...m.items.map((x) => ({ ...x, at: k + x.rank })));
        missed.push(...m.missed.map((x) => ({ ...x, at: k + x.rank })));
      }
      // The books the topic needs, not only the ones we have (Max 2026-12-08: «треба брати релевантні а не каталог …
      // і потім додавати якщо немає»): a missing one becomes a catalog book when book.ua, Google Books or Open Library
      // know it (Ask.lookup: a Ukrainian edition, else an English original); one nobody knows stays out.
      const had = found.length;
      if (missed.length && this.asker.addMissed) {
        const add = await this.asker.addMissed(missed).catch((e) => (this.log(`quiz ${id}: add books: ${e.message}`), { found: [], made: [] }));
        found.push(...add.found.map((x) => ({ id: x.id, why: x.m.why || "", at: x.m.at })));
        if (add.made.length) this.log(`quiz ${id}: ${add.made.length} new books: ${add.made.map((b) => b.id).join(", ")}`), this.made(q, add.made);
      }
      found.sort((a, b) => a.at - b.at);
      const ids = [];
      const why = {};
      // One book an author across the pieces and the added books (dc3d58bb had Applebaum three times); the book or the
      // list's own books may share one.
      const authors = [];
      for (const x of [...seed.map((id) => ({ id, why: "", seed: true })), ...found]) {
        const b = this.store.book(x.id);
        if (!b || isRussian(b) || ids.includes(x.id)) continue;
        if (!x.seed && b.author && authors.some((a) => sameAuthor(a, b.author))) continue;
        if (b.author) authors.push(b.author);
        ids.push(x.id);
        why[x.id] = x.why;
        if (ids.length >= POOL_MAX) break;
      }
      this.log(`quiz ${id}: named ${books.length}, in the catalog ${had}, missed ${missed.length}, pool ${ids.length}`);
      if (ids.length < POOL_MIN) return this.fail(id, "none", `pool ${ids.length}`, cost, t);
      const list = ids.map((bid, i) => {
        const b = this.store.book(bid);
        return `${i + 1}. «${b.title}»${b.author ? ` — ${b.author}` : ""}${b.published ? ` (${b.published})` : ""}${/[а-яіїєґ]/i.test(b.title) ? " · українською" : ""}${why[bid] ? `: ${why[bid]}` : ""}`;
      });
      // 2. The questions.
      const made = await this.json(MAKER, MAKE, `${this.subject(q)}\n\nBooks in our catalog:\n${list.join("\n")}`, MAKE_SCHEMA, "medium", 16000);
      cost += made.cost;
      let questions = (made.j.questions || [])
        .map((x) => ({ q: clean(x.q, 300), options: (x.options || []).map((o) => clean(o, 120)).filter(Boolean).slice(0, 4), right: Number.isInteger(x.right) ? x.right : 0, explain: clean(x.explain, 500), angle: clean(x.angle, 40), level: x.right === -1 ? 0 : Math.min(3, Math.max(1, Number(x.level) || 2)), book: x.book > 0 && x.book <= ids.length ? ids[x.book - 1] : "" }))
        .filter((x) => x.q && x.options.length >= 2 && (x.right === -1 || (x.right >= 0 && x.right < x.options.length)));
      // 3. The check: a doubtful fact takes its question out.
      // A fact question with no book of the pool leads nowhere (Max 2026-12-08): it goes before the check.
      const dropped = [];
      // One question a book (Max 2026-12-08: books «не повторюються»), except a book's own quiz.
      const asked = new Set();
      for (const x of questions) {
        if (x.right < 0) continue;
        if (!x.book) dropped.push({ ...x, why: "без книжки" }), (x.drop = true);
        else if (q.kind !== "book" && asked.has(x.book)) dropped.push({ ...x, why: "та сама книжка" }), (x.drop = true);
        else asked.add(x.book);
      }
      questions = questions.filter((x) => !x.drop);
      const facts = questions.map((x, i) => ({ x, i })).filter(({ x }) => x.right >= 0);
      const bookLine = (bid) => {
        const b = this.store.book(bid);
        return b ? `\n   Книжка: «${b.title}»${b.author ? ` — ${b.author}` : ""}` : "";
      };
      try {
        const checked = await this.check(facts.map(({ x }, k) => `${k + 1}. ${x.q}\n${x.options.map((o, j) => `   ${j === x.right ? "✓" : "–"} ${o}`).join("\n")}\n   Пояснення: ${x.explain}${bookLine(x.book)}`).join("\n\n"));
        cost += checked.cost;
        for (const c of checked.checks || []) {
          const f = facts[c.n - 1];
          if (!f) continue;
          if (c.ok === false) dropped.push({ ...f.x, why: clean(c.why, 300) }), (f.x.drop = true);
          else if (c.fix) f.x.explain = clean(c.fix, 500);
        }
        if (!checked.checks) throw new Error("no checks in the answer");
      } catch (e) {
        // No check, no quiz: an unchecked fact is the brief's second risk.
        return this.fail(id, "fail", `check: ${e.message}`, cost, t);
      }
      questions = questions.filter((x) => !x.drop);
      if (questions.filter((x) => x.right >= 0).length < (q.kind === "book" ? QUESTIONS - 1 : FACTS_MIN)) return this.fail(id, "fail", `only ${questions.length} questions passed`, cost, t, dropped);
      this.db
        .prepare("UPDATE quizzes SET status = 'done', title = ?, about = ?, angles = ?, questions = ?, pool = ?, dropped = ?, cost = ?, ms = ? WHERE id = ?")
        .run(clean(made.j.title, 80).replace(/[.]+$/, ""), clean(made.j.about, 200), JSON.stringify((made.j.angles || []).map((a) => clean(a, 40)).filter(Boolean).slice(0, 5)), JSON.stringify(questions), JSON.stringify(ids.map((bid) => ({ id: bid, why: why[bid] || "" }))), JSON.stringify(dropped), cost, Date.now() - t, id);
      this.log(`quiz ${id}: ${questions.length} questions (${dropped.length} dropped), pool ${ids.length}, ${Date.now() - t} ms, $${cost.toFixed(3)}`);
      const row = this.get(id);
      if (row.reader && row.reader !== this.owner) this.notify(row);
    } catch (e) {
      this.fail(id, "fail", e.message, cost, t);
      throw e;
    } finally {
      this.running.delete(id);
    }
  }
  fail(id, status, error, cost, t, dropped = []) {
    this.db.prepare("UPDATE quizzes SET status = ?, error = ?, cost = ?, ms = ?, dropped = ? WHERE id = ?").run(status, clean(error, 500), cost, Date.now() - t, JSON.stringify(dropped), id);
    this.log(`quiz ${id}: ${status} ${error}`);
  }

  // One structured call: { j, cost }. The fixed prompt first, cached (CLAUDE.md «Prompt caching»).
  async json(model, system, user, schema, effort = "low", max_tokens = 8000) {
    const res = await this.client.messages.create({
      model,
      max_tokens,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: user }],
      output_config: { effort, format: { type: "json_schema", schema } },
    });
    if (res.stop_reason === "refusal") throw new Error(`refusal ${res.stop_details?.category || ""}`);
    const raw = res.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    return { j: JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)), cost: costOf(model, res.usage) };
  }
  // The fact check with web search: a text answer that ends with JSON; a long search may pause the turn.
  async check(text) {
    const messages = [{ role: "user", content: text }];
    let cost = 0;
    let out = "";
    for (let turn = 0; turn < 4; turn++) {
      const res = await this.client.messages.create({
        model: CHECKER,
        max_tokens: 16000,
        system: [{ type: "text", text: CHECK, cache_control: { type: "ephemeral" } }],
        messages,
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 10 }],
        output_config: { effort: "medium" },
      });
      cost += costOf(CHECKER, res.usage);
      if (res.stop_reason === "refusal") throw new Error("refusal");
      out += res.content.map((c) => (c.type === "text" ? c.text : "")).join("");
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content });
    }
    const j = lastJson(out);
    return { checks: j?.checks, cost };
  }

  // A run: answers [{ pick, sig: right|wrong|dunno|skip|pick, more }] in the order of the questions -> { id, text,
  // books: [{ id, why }] } | { error }.
  async run(quizId, { answers, reader = "", ip = "", owner = false }) {
    const q = this.get(quizId);
    if (!q || q.status !== "done") return { error: "Немає такого квізу." };
    if (!this.client) return { error: "Книжки зараз не добираються. Спробуйте пізніше." };
    const day = now().slice(0, 10);
    const ipKey = ip ? hash(ip) : "";
    if (!owner) {
      const all = this.db.prepare("SELECT COUNT(*) AS n FROM quiz_runs WHERE created >= ?").get(day).n;
      const one = this.db.prepare(`SELECT COUNT(*) AS n FROM quiz_runs WHERE created >= ? AND ${reader ? "reader = ?" : "ip = ? AND reader = ''"}`).get(day, reader || ipKey).n;
      if (all >= RUNS_ALL_DAY || one >= RUNS_ONE_DAY) return { error: "На сьогодні досить. Завтра можна знову." };
    }
    const t = Date.now();
    // Books this reader read, is reading or left: not offered again. A wanted one may come, marked as theirs.
    const gone = (bid) => ["read", "reading", "abandoned"].includes(reader ? this.store.entry(reader, bid)?.status : "");
    const pool = q.pool.map((p) => p.id).filter((bid) => this.store.book(bid) && !gone(bid));
    const given = (answers || []).map((a, k) => ({ ...(a || {}), i: Number.isInteger(a?.i) ? a.i : k })).filter((a) => q.questions[a.i]);
    const lines = given.map((a, k) => {
      const x = q.questions[a.i];
      if (x.right === -1) return `${k + 1}. (питання про інтереси) ${x.q} → вибрав: «${x.options[a.pick] || "нічого"}»`;
      const sig = SAY[a.sig] || "пропустив";
      return `${k + 1}. [${x.angle}${x.level ? `, рівень ${x.level}` : ""}] ${x.q} → ${sig}${a.want ? "; хоче прочитати книжку цього питання" : a.more ? "; хоче знати більше" : ""}`;
    });
    const list = pool.map((bid, i) => {
      const b = this.store.book(bid);
      const p = q.pool.find((x) => x.id === bid);
      const want = reader && this.store.entry(reader, bid)?.status === "want";
      return `${i + 1}. «${b.title}»${b.author ? ` — ${b.author}` : ""}${p?.why ? `: ${p.why}` : ""}${want ? " (уже в його «Хочу прочитати»)" : ""}`;
    });
    if (!pool.length) return { error: "Усі книжки цього квізу ви вже читали." };
    const user = `Квіз: «${q.title}»\nСторони теми: ${q.angles.join(", ")}\n\nВідповіді:\n${lines.join("\n")}\n\nКнижки:\n${list.join("\n")}`;
    const out = await this.json(PICKER, PICK, user, PICK_SCHEMA, "low", 4000);
    // «Хочу прочитати» pressed under a question (Max 2026-12-08, variant А of the second canvas page): those books first.
    const asked = [...new Set(given.filter((a) => a.want && q.questions[a.i].book).map((a) => q.questions[a.i].book))].filter((bid) => this.store.book(bid));
    const books = asked.map((bid) => ({ id: bid, why: q.pool.find((x) => x.id === bid)?.why || "" }));
    for (const b of out.j.books || []) {
      const bid = pool[b.n - 1];
      if (bid && !books.some((x) => x.id === bid)) books.push({ id: bid, why: clean(b.why, 200) });
    }
    const id = crypto.randomBytes(5).toString("hex");
    const kept = given.slice(0, q.questions.length).map((a) => ({ i: a.i, pick: Number.isInteger(a?.pick) ? a.pick : -1, sig: (SAY[a?.sig] || a?.sig === "pick") ? a.sig : "", more: !!a?.more, ...(a?.want ? { want: true } : {}) }));
    const top = books.slice(0, Math.min(8, Math.max(5, asked.length)));
    // A signed-in reader's press put the book on the shelf already (the page posts /api/entry): the run counts it.
    const wants = reader ? asked.filter((bid) => this.store.entry(reader, bid)?.status === "want") : [];
    this.db
      .prepare("INSERT INTO quiz_runs (id, quiz, reader, ip, created, answers, text, books, wants, cost, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, q.id, reader, reader ? "" : ipKey, now(), JSON.stringify(kept), clean(out.j.text, 400), JSON.stringify(top), JSON.stringify(wants), out.cost, Date.now() - t);
    this.db.prepare("UPDATE quizzes SET finishes = finishes + 1 WHERE id = ?").run(q.id);
    this.log(`quiz ${q.id} run ${id}: ${books.length} books, ${Date.now() - t} ms, $${out.cost.toFixed(4)}`);
    return { id, text: clean(out.j.text, 400), books: top };
  }
  runOf(id) {
    const r = /^[a-f0-9]{10}$/.test(id || "") ? this.db.prepare("SELECT * FROM quiz_runs WHERE id = ?").get(id) : null;
    return r && { ...r, answers: json(r.answers, []), books: json(r.books, []), wants: json(r.wants, []) };
  }
  // «Хочу прочитати» pressed on a run's book: the metric the brief names first.
  wanted(runId, bookId) {
    const r = /^[a-f0-9]{10}$/.test(runId || "") && this.db.prepare("SELECT wants FROM quiz_runs WHERE id = ?").get(runId);
    if (!r) return;
    const w = json(r.wants, []);
    if (!w.includes(bookId)) this.db.prepare("UPDATE quiz_runs SET wants = ? WHERE id = ?").run(JSON.stringify([...w, bookId]), runId);
  }

  // After a restart (a deploy stops a build midway): the last 15 minutes' 'wait' rows are built again.
  resume() {
    if (!this.client) return 0;
    const since = new Date(Date.now() - 15 * 60000).toISOString();
    const rows = this.db.prepare("SELECT id FROM quizzes WHERE status = 'wait' AND created >= ?").all(since);
    for (const r of rows) this.build(r.id).catch((e) => this.log(`quiz ${r.id} again: ${e.message}`));
    return rows.length;
  }
  // Runs after half a year; readers' quizzes nobody opened for half a year (the owner's stay).
  cleanup() {
    const before = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString();
    const runs = this.db.prepare("DELETE FROM quiz_runs WHERE created < ?").run(before).changes;
    const old = this.db.prepare("SELECT id FROM quizzes WHERE reader != ? AND (seen < ? OR (status != 'done' AND created < ?))").all(this.owner, before, before);
    for (const r of old) this.remove(r.id);
    return { runs, quizzes: old.length };
  }
  // For the owner, under a quiz and on /quiz: runs, finished, books wanted from it, dollars.
  stats(id) {
    const r = this.db.prepare("SELECT COUNT(*) AS runs, SUM(wants != '[]') AS wanted, ROUND(SUM(cost), 3) AS cost FROM quiz_runs WHERE quiz = ?").get(id);
    return { runs: r.runs || 0, wanted: r.wanted || 0, cost: r.cost || 0 };
  }
}
function costOf(model, u = {}) {
  const [pi, po] = PRICE[model] || PRICE[MAKER];
  const input = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1;
  return (input * pi + (u.output_tokens || 0) * po) / 1e6 + (u.server_tool_use?.web_search_requests || 0) * SEARCH_USD;
}

module.exports = { Quiz, forBook, QUESTIONS };

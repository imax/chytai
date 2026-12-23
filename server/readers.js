// What earlier readers of a book had explained, for the next one (Max 2026-12-02, «Сліди читачів», canvas
// J5QupeJmS1Kn2JE9xj3KmP: variant Г, then iterations 2–3): no commentary, no questions.
// - «Покажчик»: an alphabetical index of people, places, events, terms and phrases the explanations touch, each with a
//   few words and where in the book (a chapter or a page; a tap in the book goes there). A free-shelf book adds its
//   «Словничок» names, found in the chapters by their forms.
// - «Ще почитати»: the books the explanations talk about, one list (named, hinted or brought in alike), the catalog's
//   with covers, one a row with a why (Max 2026-12-03); on the site's book page too (web: reader_more).
// - In the text: the passages others asked about, tinted like Kindle's popular highlights; a tap shows the kept
//   answer (the first turn only, never who asked; a typed question only when Haiku finds it worth sharing, rewritten
//   neutral). «Аа» → «Пояснення читачів» turns it off.
// One Opus call a book once it has MIN explanations (first turns, all readers of the same text: the «Про книжку» key),
// again when they grew by a fifth. Kept in DATA_DIR/readers/<key>.json, unused UNUSED_DAYS → gone. Never what happens
// later: the page gets only the places up to where the reader is.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const JSZip = require("jszip");
const Anthropic = require("@anthropic-ai/sdk");
const { measure } = require("./aimeter");

const MODEL = "claude-opus-5-5";
const FILTER_MODEL = "claude-haiku-5-5";
const SPELL_V = 1; // the names as a book not in Ukrainian prints them (`orig`), Max's bot №3, 2026-12-22
const V = 2; // a book built with an older prompt is built again (2: a why for each book, Max 2026-12-03)
const MIN = 15; // explanations a book needs
const MIN_PAPER = 5; // a paper book's (Max 2026-12-04, variant В): its own questions give pages early on
const KNOWN_V = 2; // 2: Ukrainian spellings of foreign names as today's editions print them (Ваймар, Ґеббельс)
const GROW = 1.2; // built again when there are a fifth more
const AGAIN_DAYS = 3;
const UNUSED_DAYS = 180;
const ANSWER_MAX = 1500; // characters of an answer Opus reads
const KEPT_MAX = 4000; // characters of an answer kept for the card

const SYSTEM = `You get the explanations readers of one book asked an AI for while reading it, numbered: where (chapter or page), the passage they marked, the reader's own question if they typed one, and the AI's answer.
Build the index for the next reader, like the back matter of a good edition. Use only what the answers say; add no facts of your own. Ukrainian, plain words, no Russian.
Answer JSON only:
{"index": [{"name": "an entry as the index at the back of a book lists it: a person (Surname, Name), a place, an event, a term, or a memorable phrase of the book", "line": "≤ 8 words that help to recognise it: who or what it is", "n": [numbers of the explanations where it comes up, at most 6, the earliest first]}]}
- index: every person, place, event, term and phrase a reader could later want to find again, up to 150; one entry per thing (no duplicates under two names). Never an ordinary word only explained for its meaning. A light read whose answers only explain words gets an empty index.
- A line says who or what, never what happens later in the book being read or how anything ends.`;

const FILTER = `Each line is a question a reader typed while reading a book, with the passage and the start of the AI's answer.
Decide for each whether another reader of the same book would want to see this question with its answer, without the asker's name.
Answer JSON only: {"r": [{"i": n, "share": true|false, "q": "if share: the question rewritten neutral and short (≤ 10 words), Ukrainian, keeping its sense; else \\"\\""}]}
- Not shared: an emotion or joke with no question («Жесть», «nice»); about the asker's own life, work, people they know, or their opinions of politicians today; a question that makes no sense without the passage when the answer can't stand on its own.
- Shared: a question about facts, words, history, references, meaning.`;

// A paper book has no text (Max 2026-12-04, bot №23, variant В of canvas Y7aRdNJMxPkZUKCFd9eeZG): «Підготувати»
// has Opus write the whole book's index from what it knows of that very book, by parts; the reader's own explanations
// (above) then give the entries they touch exact pages. A book it doesn't know: { known: false }, and the index comes
// from the explanations alone.
const KNOWN = `You know many printed books. You get one book's title, author and the publisher's description.
Build the index of names and notions at the back of a good annotated edition of this very book, for a reader who reads it on paper and wants to recall who or what someone or something is. Only from what you know about this book itself; never make up an entry. Ukrainian, plain words, no Russian. Foreign names as today's Ukrainian editions spell them: Ґ for G (Ґеббельс, Ґерінґ), «ай» for German ei (Ваймар, Райх), as the book's own title does.
If you don't know this book well enough to be sure of its people, places and contents (a little-known title, or one you know only by name), answer {"known": false} and nothing else.
Answer JSON only:
{"known": true, "fiction": true|false, "index": [{"name": "an entry as the index at the back of a book lists it: a person (Surname, Name), a place, an event, an organisation, a term, a work", "line": "≤ 8 words that help to recognise it: who or what it is", "where": "the part of the book where it first matters, as short as the book names its parts: «Кн. 2», «Розд. 5», «Ч. 3»; \"\" when unsure", "pct": how far into the book it first comes up, 0–100}]}
- index: the 80–150 entries a reader of this book is most likely to meet and want to recall, one entry per thing (no duplicates under two names). Never an ordinary word, never the book's author.
- line: who or what, never what happens later in the book or how anything ends; a historical person by their role at the time the book first shows them, not their fate.
- fiction: a novel, stories, a play or poems. Then a line names only what a reader knows when the person or thing first appears.`;

// An e-book's index and books from its own text (Max 2026-12-03, «Одна дія, з тексту»: one «Підготувати» for
// «Словничок», «Імена й поняття» and «Ще почитати»). Opus reads the whole book once for all its readers.
const TEXT_V = 2; // 2: only what matters to the book (Max 2026-12-05: «не загалом всіх, а тільки важливі для книги»)
const TEXT_MAX = 1400000; // characters Opus reads; a longer book is cut
const PART = /^(частина|книга|книжка|том|part|book)(?!\p{L})/iu;
const TEXT = `You read a whole book below, cut into numbered pieces in order ([1], [2], …). Build its index for the reader, like the back matter of a good annotated edition. Ukrainian, plain words, no Russian, whatever the book's language. Foreign names as today's Ukrainian editions spell them.
Answer JSON only:
{"index": [{"name": "an entry as the index at the back of a book lists it: a person (Surname, Name, or the name the book uses), a place, an event, an organisation, a term, a work, or a memorable phrase of the book", "line": "≤ 8 words that help to recognise it: who or what it is", "n": [numbers of the pieces where it matters, at most 6, the first piece where it comes up first]}]}
- index: only what matters to this book, 30–80 entries: its main people, places, events, works and ideas, the ones that come back or that a reader needs to follow it, in the order the book brings them in, one entry per thing (no duplicates under two names). Leave out whoever or whatever is only named in passing or in a list, an ordinary word only explained for its meaning, the book's author.
- line: who or what it is when it first comes up, never what happens later or how anything ends (no deaths, betrayals, marriages, outcomes); a historical person by their role at that time.
- Leave out only a publisher's or translator's short notes. An introduction or essay that opens the book, the author's own or another's (a scholar's foreword about the book's people and times), is read as part of it: index it from the first piece (Max 2026-12-05: «Слово про будинок «Слово»» started only at its quarter, after a foreword full of real people).`;

// The index is Ukrainian whatever the book's language, so in an English book a selected «Sawyer» never met «Том Соєр»
// and the card guessed from the sentence (Max 2026-12-22, bot №3–4). Haiku matches the entries to the names the text
// itself prints (`capNames`, the most frequent first), kept as `orig`.
const SPELL = `You get a book's index in Ukrainian (numbered entries: name — who or what it is) and the capitalised names that the book's own text, in another language, prints, each with how often.
For every entry that is a person, place, organisation, ship, work or another proper name, give the name as the book's text prints it, the fullest form it uses («Том Соєр» → "Tom Sawyer"; «Ліндберг, Чарлз» → "Charles Lindbergh"). Use the spelling of the listed names; when only a part of the name is listed, give that part. Leave out an entry that is not a proper name, or whose name you can't find or aren't sure of.
Answer JSON only: {"r": [[entry number, "name in the text"]]}`;
const SPELL_NAMES = 500; // names of the text Haiku gets

const json = (text) => {
  const s = String(text || "");
  return JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1));
};
const textOf = (m) => m.content.filter((c) => c.type === "text").map((c) => c.text).join("");
const line = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
const norm = (s) => String(s || "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// A CFI as numbers to compare: epubcfi(/6/14!/4/2,/1:0,/1:9) → [6, 14, 4, 2, 1, 0]; the step after 6 is the spine's.
function cfiKey(cfi) {
  const m = /^epubcfi\((.*)\)$/.exec(String(cfi || ""));
  if (!m) return null;
  const parts = m[1].replace(/\[[^\]]*\]/g, "").split(",");
  const at = parts[0] + (parts.length > 2 ? parts[1] : "");
  const nums = at.split(/[/!:~@]/).filter((s) => /^\d+$/.test(s)).map(Number);
  return nums.length >= 2 ? nums : null;
}
function cfiCmp(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

// The EPUB's spine (file names in order) and its table of contents' labels by file, for the «Словничок» names'
// chapters and the labels of places.
async function tocOf(file) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const container = await zip.file("META-INF/container.xml")?.async("string");
  const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
  const opf = (opfPath && (await zip.file(opfPath)?.async("string"))) || "";
  const base = opfPath?.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const items = [...opf.matchAll(/<(?:opf:)?item\b[^>]*>/g)].map((m) => {
    const attr = (name) => m[0].match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] || "";
    return { id: attr("id"), href: decodeURIComponent(attr("href")), type: attr("media-type"), props: attr("properties") };
  });
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const spine = [...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map((m) => byId[m[1]]?.href || "");
  const labels = {};
  const all = {}; // file -> every label pointing at it (a part's entry and its first chapter often share one file)
  const clean = (s) => line(String(s).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&"), 80);
  const put = (href, label) => {
    const f = path.posix.basename(decodeURIComponent(String(href).split("#")[0]));
    if (!f || !label) return;
    if (!labels[f]) labels[f] = label;
    (all[f] ||= []).includes(label) || all[f].push(label);
  };
  const nav = items.find((i) => i.props.split(/\s+/).includes("nav"));
  const ncx = items.find((i) => i.type === "application/x-dtbncx+xml");
  if (nav) {
    const html = (await zip.file(base + nav.href)?.async("string")) || "";
    for (const m of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) put(m[1], clean(m[2]));
  } else if (ncx) {
    const x = (await zip.file(base + ncx.href)?.async("string")) || "";
    for (const m of x.matchAll(/<navLabel>\s*<text>([\s\S]*?)<\/text>[\s\S]*?<content[^>]*src="([^"]+)"/g)) put(m[2], clean(m[1]));
  }
  const base1 = (href) => path.posix.basename(String(href || ""));
  return { spine, labels, label: (href) => labels[base1(href)] || "", all: (href) => all[base1(href)] || [] };
}

// href -> { c: its chapter's label, pt: its part's } walking the spine in order: a chapter named only by a number
// («V») sits in a part («Частина друга»), and the same number comes in every part. A file with no label of its own
// keeps the last chapter's.
// Where in a piece's text an index entry first comes up (Max 2026-12-05: pages only where the exact place is known,
// «краще без них чим так»): its offset, or -1. Words of the name (before a comma: «Хвильовий, Микола» → Хвильовий),
// the longest first, by their stem (cases: Хвильового, Сомка, Харкові, Києві); a capitalised word only where the
// text has it capitalised too, so «Леся» isn't «лестощі».
const VOWEL = /[аеєиіїоуюяaeiouy]$/i;
const IMPRINT = /isbn|удк|ббк|тираж|наклад\s*\d|підписано до друку|друкарн|формат\s*\d+\s*[×x]|обл\.?-вид|ум\.\s*друк|©|усі права захищен|всі права захищен/;
// A few words from where an entry comes up, as the page finds them again (whitespace and apostrophes plain).
const snipOf = (text, i) => String(text).slice(i, i + 40).replace(/[\u0301\u00ad]/g, "").replace(/[’ʼ]/g, "'").replace(/\s+/g, " ").trim().slice(0, 32);
function stems(w) {
  const l = w.toLowerCase();
  const out = new Set([l.length >= 8 ? l.slice(0, -2) : l.length >= 5 || VOWEL.test(l) ? l.slice(0, -1) : l]);
  if (/ів$/.test(l) && l.length >= 5) out.add(l.slice(0, -2)); // Харків → Харкова, Харкові (not «Великін» → «великого»)
  if (/ї[^аеєиіїоуюяй]$/.test(l)) out.add(`${l.slice(0, -2)}є`); // Київ → Києва
  if (/ок$/.test(l) && l.length >= 6) out.add(`${l.slice(0, -2)}к`); // Будинок → будинку
  return [...out].filter((x) => x.length >= 3);
}
// strict: the surname is another entry's too («Куліш, Ольга» beside «Куліш, Микола»): only with the given name.
// proper: the book capitalises the word mid-sentence somewhere, so it is a name and never matched written small.
function firstIn(text, name, { strict = false, proper = false } = {}) {
  const clean = String(name || "").replace(/\([^)]*\)/g, " ");
  const [main, rest = ""] = clean.split(",");
  const wordsOf = (s) => [...new Set(s.split(/[^\p{L}'’ʼ]+/u).map((w) => w.replace(/^'+|'+$/g, "").replace(/[’ʼ]/g, "'")).filter((w) => w.length >= 3))];
  const words = wordsOf(main);
  const given = wordsOf(rest)[0] || "";
  if (!words.length) return -1;
  // Stress marks and soft hyphens out (the free shelf's classics: «Ні́жин»), each kept letter's offset noted.
  const src = String(text).normalize("NFC");
  const keep = [];
  let flatText = "";
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "\u0301" || src[i] === "\u00ad") continue;
    flatText += src[i] === "’" || src[i] === "ʼ" ? "'" : src[i];
    keep.push(i);
  }
  const low = flatText.toLowerCase();
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The imprint (ISBN, УДК, тираж, the printer's lines and the blurb beside them) is no mention (Max 2026-12-05:
  // «перша згадка може бути там де тираж і опис від типографії»).
  const imprint = (i) => IMPRINT.test(low.slice(Math.max(0, i - 300), i + 300));
  // A word = its stem and an ending of at most 5 letters («Голов» is not «Голованівським»).
  const wordRe = (w) => `(?:${(stems(w).length ? stems(w) : [w.toLowerCase()]).map(esc).join("|")})\\p{L}{0,5}(?![\\p{L}])`;
  const find = (src, ok = () => true) => {
    const re = new RegExp(`(?<![\\p{L}'])${src}`, "gu");
    let m;
    while ((m = re.exec(low))) {
      if (!m[0]) return -1; // never an empty match (it would not move on)
      if (ok(m.index, m[0].length) && !imprint(m.index)) return keep[m.index];
    }
    return -1;
  };
  const phrase = (ws) => find(ws.map(wordRe).join(`[\\s«»"„“”'-]+`));
  // At a sentence's start every word is capitalised: there only the name as written counts («Велике вікно» is not
  // «Великін»).
  const opens = (i) => i === 0 || /[.!?…»"”]\s*$|^\s*$/.test(flatText.slice(Math.max(0, i - 4), i));
  const capOk = (w) => (i, n) => {
    const ch = flatText.slice(i, i + n);
    if (/^\p{Lu}/u.test(w) && opens(i) && ch.toLowerCase() !== w.toLowerCase()) return false;
    if (/^\p{Lu}{2,}$/u.test(w)) return ch.slice(0, w.length) === ch.slice(0, w.length).toUpperCase();
    return !/^\p{Lu}/u.test(w) || /^\p{Lu}/u.test(ch);
  };
  const word = (w, ok = capOk(w)) => find(wordRe(w), ok);
  const first = (...tries) => {
    for (const t of tries) {
      const i = t();
      if (i >= 0) return i;
    }
    return -1;
  };
  if (given) {
    // «Хвильовий, Микола»: «Микола Хвильовий», «Хвильовий Микола», then the surname alone, the longest word first
    // (strict: the given name alone instead).
    return first(
      () => phrase([given, ...words]),
      () => phrase([...words, given]),
      () => (strict ? word(given) : words.length > 1 ? phrase(words) : -1),
      () => {
        if (strict) return -1;
        for (const w of [...words].sort((a, b) => b.length - a.length)) {
          const i = word(w);
          if (i >= 0) return i;
        }
        return -1;
      },
    );
  }
  if (words.length === 1) return first(() => word(words[0]), () => (proper ? -1 : word(words[0], () => true))); // «Карцер» written small
  // A name of several words («Будинок «Слово»», «Самогубство Хвильового», «Голод 1933 року»): the whole, then, when a
  // name or a number follows the head word, the head in any case (capitalised only as the index's head; never for
  // «Чорна рада», «Божий чоловік»: «чорні брови»), then its other capitalised words.
  const named = /^[^\s,]+\s+(?:.*\p{Lu}|.*\d)/u.test(main.trim());
  return first(
    () => phrase(words),
    () => (named ? word(words[0], () => true) : -1),
    () => {
      for (const w of words.slice(1).filter((x) => /^\p{Lu}/u.test(x)).sort((a, b) => b.length - a.length)) {
        const i = word(w);
        if (i >= 0) return i;
      }
      return -1;
    },
  );
}
// The first place of each entry made exact: the first of its places whose piece has the name outside the imprint
// (earlier places go), `pct` at the name itself, `x` set and `q` the words there for the page to find; `p0` keeps the
// piece's start. pieces: [{ h, pct, start, text }], total: the book's characters. Returns { n, seen: [name, words] }.
function exactFirst(index, pieces, total) {
  let n = 0;
  // A one-word entry the book capitalises after a small word somewhere («товариш Великін») is a name.
  const all = pieces.map((p) => p.text).join(" ");
  const proper = (name) => {
    const w = String(name).trim();
    if (/[\s,]/.test(w) || !/^\p{Lu}\p{Ll}/u.test(w)) return false;
    const st = stems(w).map((x) => x[0].toUpperCase() + x.slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return st.length > 0 && new RegExp(`[\\p{Ll},;:] +(?:${st.join("|")})`, "u").test(all);
  };
  const sur = new Map();
  for (const e of index) if (e.name.includes(",")) sur.set(e.name.split(",")[0].trim().toLowerCase(), (sur.get(e.name.split(",")[0].trim().toLowerCase()) || 0) + 1);
  const seen = [];
  for (const e of index) {
    let hit = null;
    for (let k = 0; k < e.at.length && !hit; k++) {
      const p = e.at[k];
      const p0 = p.p0 ?? p.pct;
      const pc = pieces.find((x) => x.h === p.h && Math.abs(x.pct - p0) < 0.05) || pieces.find((x) => Math.abs(x.pct - p0) < 0.05);
      const i = pc ? firstIn(pc.text, e.name, { strict: e.name.includes(",") && sur.get(e.name.split(",")[0].trim().toLowerCase()) > 1, proper: proper(e.name) }) : -1;
      if (i >= 0) hit = { k, p, p0, pc, i };
    }
    for (const p of e.at) (p.p0 = p.p0 ?? p.pct), (p.pct = p.p0), delete p.x, delete p.q;
    if (!hit) continue;
    e.at = e.at.slice(hit.k);
    Object.assign(hit.p, { pct: Math.floor(((hit.pc.start + hit.i) / total) * 10000) / 100, x: 1, q: snipOf(hit.pc.text, hit.i) });
    seen.push([e.name, `${hit.k ? `(місце ${hit.k + 1}) ` : ""}…${hit.pc.text.slice(Math.max(0, hit.i - 40), hit.i + 60).replace(/\s+/g, " ")}…`]);
    n++;
  }
  return { n, seen };
}
function chapters(toc) {
  const at = new Map();
  let pt = "";
  let c = "";
  for (const h of toc?.spine || []) {
    for (const l of toc.all(h)) {
      // «ЧАСТИНА ДРУГА» → «Частина друга».
      if (PART.test(l)) (pt = line(l === l.toUpperCase() ? l[0] + l.slice(1).toLowerCase() : l, 40)), (c = "");
      else c = line(l, 60);
    }
    at.set(path.posix.basename(h), { c, pt });
  }
  return (href) => at.get(path.posix.basename(String(href || ""))) || { c: (toc && line(toc.label(href), 60)) || "", pt: "" };
}

class Readers {
  constructor({ dir, apiKey, match }) {
    this.dir = dir;
    this.apiKey = apiKey;
    this.match = match; // (title, author, orig) → the catalog's book or null
    this.running = null; // key being built
    this.failed = new Map(); // key -> time: not again for a day
    this.knowing = new Map(); // paper key -> start time of its «Підготувати» build
    this.texting = new Map(); // e-book key -> start time of its build from the text
    fs.mkdirSync(path.join(dir, "known"), { recursive: true });
    fs.mkdirSync(path.join(dir, "text"), { recursive: true });
  }
  file(key) {
    return path.join(this.dir, `${key}.json`);
  }
  read(key, touch = true) {
    try {
      const f = this.file(key);
      const r = JSON.parse(fs.readFileSync(f, "utf8"));
      if (touch && Date.now() - fs.statSync(f).mtimeMs > 86400000) fs.utimesSync(f, new Date(), new Date());
      return r;
    } catch {
      return null;
    }
  }
  write(r) {
    const f = this.file(r.key);
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(r));
    fs.renameSync(`${f}.tmp`, f);
  }
  cleanup() {
    let gone = 0;
    for (const d of [this.dir, path.join(this.dir, "known"), path.join(this.dir, "text")]) {
      for (const n of fs.readdirSync(d)) {
        try {
          const f = path.join(d, n);
          if (fs.statSync(f).isFile() && Date.now() - fs.statSync(f).mtimeMs > UNUSED_DAYS * 86400000) fs.unlinkSync(f), gone++;
        } catch {}
      }
    }
    return gone;
  }
  // A paper book's index from what Opus knows of it: { key, v, at, cost, none } or { …, fiction, index }.
  readKnown(key, touch = true) {
    try {
      const f = path.join(this.dir, "known", `${key}.json`);
      const r = JSON.parse(fs.readFileSync(f, "utf8"));
      if (touch && Date.now() - fs.statSync(f).mtimeMs > 86400000) fs.utimesSync(f, new Date(), new Date());
      return r;
    } catch {
      return null;
    }
  }
  // "" (never asked), "building", "ready", "none" (a book Opus doesn't know), "failed" (asked again after an hour).
  knownState(key) {
    if (this.knowing.has(key)) return "building";
    const k = this.readKnown(key, false);
    if (k?.v === KNOWN_V) return k.none ? "none" : "ready";
    const t = this.failed.get(`known:${key}`);
    return t && Date.now() - t < 3600000 ? "failed" : "";
  }
  // Starts the build in the background; false when one runs for that book already.
  buildKnown({ key, title, author, blurb }, { spend = () => {} } = {}) {
    if (this.knowing.has(key)) return false;
    this.knowing.set(key, Date.now());
    this.makeKnown({ key, title, author, blurb }, spend)
      .catch((err) => {
        this.failed.set(`known:${key}`, Date.now());
        console.error(`readers known «${title}»: ${err.message}`);
      })
      .finally(() => this.knowing.delete(key));
    return true;
  }
  async makeKnown({ key, title, author, blurb }, spend) {
    const t = Date.now();
    const user = `Книжка: «${title}»${author ? `, ${author}` : ""}${blurb ? `\n\nОпис видавця:\n${line(blurb, 2500)}` : ""}`;
    const m = await this.client().messages.stream({ model: MODEL, max_tokens: 20000, system: KNOWN, messages: [{ role: "user", content: user }] }).finalMessage();
    const cost = measure(m.model, m.usage).cost;
    spend(cost);
    const a = json(textOf(m));
    const base = { key, v: KNOWN_V, title, author, at: Date.now(), cost: Math.round(cost * 10000) / 10000 };
    const index = a.known
      ? (a.index || [])
          .map((e) => ({ name: line(e.name, 80), line: line(e.line, 90), where: line(e.where, 14), pct: Math.max(0, Math.min(100, Math.round(Number(e.pct) || 0))) }))
          .filter((e) => e.name)
      : [];
    const r = index.length ? { ...base, fiction: !!a.fiction, index } : { ...base, none: true };
    const f = path.join(this.dir, "known", `${key}.json`);
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(r));
    fs.renameSync(`${f}.tmp`, f);
    console.log(`readers known «${title}»: ${r.none ? "not known" : `${index.length} entries`}, $${base.cost}, ${((Date.now() - t) / 1000).toFixed(0)} s`);
    return r;
  }
  // ---- an e-book's index and books from its own text (TEXT) ----
  readText(key, touch = true) {
    try {
      const f = path.join(this.dir, "text", `${key}.json`);
      const r = JSON.parse(fs.readFileSync(f, "utf8"));
      if (touch && Date.now() - fs.statSync(f).mtimeMs > 86400000) fs.utimesSync(f, new Date(), new Date());
      return r;
    } catch {
      return null;
    }
  }
  // "" (never asked), "building", "ready", "failed" (asked again after an hour).
  textState(key) {
    if (this.texting.has(key)) return "building";
    if (this.readText(key, false)?.v === TEXT_V) return "ready";
    const t = this.failed.get(`text:${key}`);
    return t && Date.now() - t < 3600000 ? "failed" : "";
  }
  // Starts the build in the background; false when one runs for that book already. g: { key, file, title, author,
  // units ([{ href, text }] in order, bookguide's), names (a free-shelf book's «Словничок» names or null) }.
  buildText(g, { spend = () => {} } = {}) {
    if (this.texting.has(g.key)) return false;
    this.texting.set(g.key, Date.now());
    this.makeText(g, spend)
      .catch((err) => {
        this.failed.set(`text:${g.key}`, Date.now());
        console.error(`readers text «${g.title}»: ${err.message}`);
      })
      .finally(() => this.texting.delete(g.key));
    return true;
  }
  async makeText(g, spend) {
    const t = Date.now();
    const toc = await tocOf(g.file).catch(() => null);
    const spineStep = (href) => {
      const i = toc ? toc.spine.findIndex((h) => h && (h === href || h.endsWith(`/${href}`) || href.endsWith(`/${h}`))) : -1;
      return i < 0 ? null : (i + 1) * 2;
    };
    // The pieces, each with its file's step in the spine, the nearest label so far and how far into the book it starts.
    const total = g.units.reduce((n, u) => n + u.text.length, 0) || 1;
    const where = chapters(toc);
    let at = 0;
    let cut = false;
    const pieces = [];
    for (const u of g.units) {
      if (at >= TEXT_MAX) {
        cut = true;
        break;
      }
      const w = where(u.href);
      pieces.push({ s: spineStep(u.href), h: u.href, c: w.c, pt: w.pt, pct: Math.floor((at / total) * 1000) / 10, start: at, text: u.text });
      at += u.text.length;
    }
    const body = pieces.map((p, i) => `[${i + 1}]${p.c || p.pt ? ` ${[p.pt, p.c].filter(Boolean).join(" · ")}` : ""}\n${p.text}`).join("\n\n");
    const m = await this.client()
      .messages.stream({ model: MODEL, max_tokens: 32000, system: [{ type: "text", text: TEXT }], messages: [{ role: "user", content: `Книжка: «${g.title}»${g.author ? `, ${g.author}` : ""}\n\n${body}` }] })
      .finalMessage();
    const cost = measure(m.model, m.usage).cost;
    spend(cost);
    const a = json(textOf(m));
    const placesOf = (ns) => {
      const out = [];
      for (const n of (Array.isArray(ns) ? ns : []).map(Number)) {
        const p = pieces[n - 1];
        if (!p || out.some((o) => o.pct === p.pct)) continue;
        out.push({ s: p.s, h: p.h, c: p.c, pt: p.pt, pct: p.pct });
      }
      return out.sort((x, y) => x.pct - y.pct);
    };
    // No «Словничок» names merged in (withNames): Opus names the same people, and the two spellings came in twice
    // («Галя» and «Чумаківна, Галя», the trial of 2026-12-05).
    // In the order the book brings them in (Max 2026-12-05: «не за алфавітом, а за порядком появи»).
    const index = (a.index || []).map((e) => ({ name: line(e.name, 80), line: line(e.line, 90), at: placesOf(e.n) })).filter((e) => e.name && e.at.length);
    const exact = exactFirst(index, pieces, total).n;
    index.sort((x, y) => x.at[0].pct - y.at[0].pct);
    const sp = await this.spellings(index, g, g.units, spend).catch((err) => (console.error(`readers names «${g.title}»: ${err.message}`), null));
    // No «Ще почитати» from the text (Max 2026-12-05: it depends on what a reader asks and notes; after the book, later).
    const r = { key: g.key, v: TEXT_V, kind: "epub", from: "text", title: g.title, author: g.author, at: Date.now(), chars: at, cut, pieces: pieces.length, cost: Math.round(cost * 10000) / 10000, exact, ...(sp == null ? {} : { sp }), index, books: [] };
    const f = path.join(this.dir, "text", `${g.key}.json`);
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(r));
    fs.renameSync(`${f}.tmp`, f);
    console.log(`readers text «${g.title}»: ${index.length} entries (${exact} with a page), $${r.cost}, ${((Date.now() - t) / 1000).toFixed(0)} s`);
    return r;
  }
  // `orig` on the index's entries: the name as the book prints it. Returns the mark to keep (SPELL_V): a Ukrainian book
  // needs none. A name that isn't in the text word for word is dropped.
  async spellings(index, { title, author = "" }, units, spend = () => {}) {
    const text = units.map((u) => u.text).join("\n");
    if (!latinText(text)) return SPELL_V;
    const names = capNames(text);
    const m = await this.client().messages.create({
      model: FILTER_MODEL,
      max_tokens: 6000,
      thinking: { type: "disabled" },
      system: [{ type: "text", text: SPELL, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: `Книжка: «${title}»${author ? `, ${author}` : ""}\n\nПокажчик:\n${index.map((e, i) => `${i + 1}. ${e.name} — ${e.line}`).join("\n")}\n\nІмена в тексті:\n${names.map(([w, n]) => `${w} (${n})`).join("; ")}` }],
    });
    spend(measure(m.model, m.usage).cost);
    const inText = new Set(flatWords(text));
    for (const [i, name] of json(textOf(m)).r || []) {
      const e = index[Number(i) - 1];
      const orig = line(name, 80);
      if (e && /^\p{Lu}/u.test(orig) && flatWords(orig).every((w) => inText.has(w))) e.orig = orig;
    }
    return SPELL_V;
  }
  // The same for an index built before (`sp` missing), once, in the background when a reader opens the book.
  needsSpellings(key) {
    const r = this.readText(key, false);
    const t = this.failed.get(`names:${key}`);
    return !!r && r.v === TEXT_V && r.sp !== SPELL_V && !this.texting.has(key) && !(t && Date.now() - t < 3600000);
  }
  async addSpellings(key, units, spend) {
    const r = this.readText(key, false);
    if (!r || this.texting.has(key)) return;
    this.texting.set(key, Date.now());
    try {
      r.sp = await this.spellings(r.index, r, units, spend);
      const f = path.join(this.dir, "text", `${key}.json`);
      fs.writeFileSync(`${f}.tmp`, JSON.stringify(r));
      fs.renameSync(`${f}.tmp`, f);
      console.log(`readers names «${r.title}»: ${r.index.filter((e) => e.orig).length} of ${r.index.length} as the book prints them`);
    } catch (err) {
      this.failed.set(`names:${key}`, Date.now());
      console.error(`readers names «${r.title}»: ${err.message}`);
    } finally {
      this.texting.delete(key);
    }
  }
  // A kept build's places labelled again from the file's contents (part + chapter), no model; places with no `pct`
  // (the «Словничок» names the trial of 2026-12-05 merged in) go. dry: only says what it would do.
  // With units (bookguide's, as the build had them) the first places are made exact again (`exactFirst`).
  async relabelText(key, file, { dry = false, units = null } = {}) {
    const r = this.readText(key, false);
    if (!r) return { error: "none" };
    const where = chapters(await tocOf(file));
    const seen = new Map();
    for (const e of r.index) {
      e.at = e.at.filter((p) => p.pct != null);
      for (const p of e.at) {
        const w = where(p.h);
        p.c = w.c;
        p.pt = w.pt;
        seen.set(p.h, [w.pt, w.c].filter(Boolean).join(" · "));
      }
    }
    r.index = r.index.filter((e) => e.at.length);
    if (units?.length) {
      const total = units.reduce((n, u) => n + u.text.length, 0) || 1;
      let at = 0;
      const pieces = units.map((u) => {
        const p = { h: u.href, pct: Math.floor((at / total) * 1000) / 10, start: at, text: u.text };
        at += u.text.length;
        return p;
      });
      const ex = exactFirst(r.index, pieces, total);
      r.exact = ex.n;
      r.seenAt = ex.seen;
    }
    r.index.sort((x, y) => x.at[0].pct - y.at[0].pct);
    r.books = [];
    const seenAt = r.seenAt || [];
    delete r.seenAt;
    if (!dry) {
      const f = path.join(this.dir, "text", `${key}.json`);
      fs.writeFileSync(`${f}.tmp`, JSON.stringify(r));
      fs.renameSync(`${f}.tmp`, f);
    }
    return { key, entries: r.index.length, exact: r.exact, seen: seenAt, missed: r.index.filter((e) => !e.at[0]?.x).map((e) => e.name).slice(0, 80), labels: [...seen.entries()].slice(0, 80), first: r.index.slice(0, 12).map((e) => `${e.name} · ${e.at[0].pt || ""} ${e.at[0].c} · ${e.at[0].pct}${e.at[0].x ? "" : "?"}`) };
  }

  // Whether a book's explanations (a group: { key, items }) need a build now.
  due(g, min = MIN) {
    if (g.items.length < min) return false;
    if (this.failed.get(g.key) > Date.now() - 86400000) return false;
    const r = this.read(g.key, false);
    if (!r || r.v !== V) return true;
    return g.items.length >= r.n * GROW && g.items.length - r.n >= 5 && Date.now() - r.at > AGAIN_DAYS * 86400000;
  }
  client() {
    return new Anthropic({ apiKey: this.apiKey });
  }

  // g: { key, kind: "epub" | "paper", title, author, file (an EPUB of that text), names ({ form: [about, full] } of
  // a free-shelf book, or null), items: [{ id, cfi, chapter, page, sel, q, a }] }. `spend(usd)` after each call.
  async build(g, { spend = () => {} } = {}) {
    if (this.running) return false;
    this.running = g.key;
    try {
      await this.make(g, spend);
      return true;
    } catch (err) {
      this.failed.set(g.key, Date.now());
      throw err;
    } finally {
      this.running = null;
    }
  }
  async make(g, spend) {
    const toc = g.file ? await tocOf(g.file).catch(() => null) : null;
    const items = [...g.items].sort((a, b) => (g.kind === "paper" ? (a.page || 0) - (b.page || 0) : cfiCmp(cfiKey(a.cfi) || [0], cfiKey(b.cfi) || [0])));
    const whereOf = (x) => (g.kind === "paper" ? (x.page ? `стор. ${x.page}` : "") : x.chapter || toc?.label(toc.spine[(cfiKey(x.cfi)?.[1] || 0) / 2 - 1]) || "");
    const body = items
      .map((x, i) => [`[${i + 1}] ${whereOf(x)}`, x.sel && `Уривок: ${line(x.sel, 400)}`, x.q && `Питання читача: ${line(x.q, 300)}`, `Відповідь: ${line(x.a, ANSWER_MAX)}`].filter(Boolean).join("\n"))
      .join("\n\n---\n\n");
    const m = await this.client()
      .messages.stream({ model: MODEL, max_tokens: 32000, system: SYSTEM, messages: [{ role: "user", content: `Книжка: «${g.title}»${g.author ? `, ${g.author}` : ""}\n\n${body}` }] })
      .finalMessage();
    let cost = measure(m.model, m.usage).cost;
    spend(cost);
    const a = json(textOf(m));

    // A typed question goes with its answer only when Haiku finds it worth sharing, rewritten neutral.
    const asked = items.map((x, i) => ({ x, i })).filter(({ x }) => x.q);
    const shared = new Map(); // item index -> neutral question
    for (let s = 0; s < asked.length; s += 45) {
      const part = asked.slice(s, s + 45);
      const user = part.map(({ x, i }) => `${i}. Питання: ${line(x.q, 300)} | Уривок: ${line(x.sel, 160)} | Відповідь: ${line(x.a, 200)}`).join("\n");
      const f = await this.client().messages.create({ model: FILTER_MODEL, max_tokens: 6000, system: FILTER, messages: [{ role: "user", content: user }] });
      const c = measure(f.model, f.usage).cost;
      spend(c);
      cost += c;
      for (const r of json(textOf(f)).r || []) if (r.share && line(r.q, 120)) shared.set(Number(r.i), line(r.q, 120));
    }

    // Places: a chapter (its first explanation's CFI) of an EPUB, a page of a paper book.
    const placeOf = (x) => {
      if (g.kind === "paper") return x.page ? { p: x.page } : null;
      const k = cfiKey(x.cfi);
      return k ? { cfi: x.cfi, s: k[1], c: line(whereOf(x), 60) } : null;
    };
    const placesOf = (ns) => {
      const out = [];
      for (const n of (Array.isArray(ns) ? ns : []).map(Number)) {
        const x = items[n - 1];
        const p = x && placeOf(x);
        if (!p) continue;
        const same = out.find((o) => (g.kind === "paper" ? o.p === p.p : o.c && o.c === p.c));
        if (same) {
          if (p.cfi && cfiCmp(cfiKey(p.cfi), cfiKey(same.cfi)) < 0) same.cfi = p.cfi;
          continue;
        }
        out.push(p);
      }
      return out;
    };
    let index = (a.index || []).map((e) => ({ name: line(e.name, 80), line: line(e.line, 90), at: placesOf(e.n) })).filter((e) => e.name && e.at.length);
    // A free-shelf book's «Словничок» names: every chapter where one of their forms is, added to the same entry.
    if (g.names && toc && g.chapters) index = withNames(index, g.names, g.chapters, toc);
    const sortKey = (p) => (g.kind === "paper" ? [p.p] : cfiKey(p.cfi) || [6, p.s]);
    for (const e of index) e.at.sort((x, y) => cfiCmp(sortKey(x), sortKey(y)));
    index.sort((x, y) => x.name.replace(/^[«"„]/, "").localeCompare(y.name.replace(/^[«"„]/, ""), "uk"));

    // «Ще почитати» is no longer asked for (Max 2026-12-17: «Вимкни … Ще почитати»): the prompt asks only the index, so
    // a build keeps the books it had (none from now on; a rebuild empties them).
    const books = [];
    for (const b of a.books || []) {
      const title = line(b.title, 160);
      if (!title || books.some((o) => norm(o.title) === norm(title))) continue;
      let cat = null;
      try {
        cat = (await this.match(title, line(b.author, 100), line(b.orig, 160))) || null;
      } catch {}
      // With no author, only the very title («Апокаліпсис» is not «Апокаліпсиса не буде»).
      if (cat && !line(b.author, 100) && norm(cat.title) !== norm(title)) cat = null;
      books.push({ title, author: line(b.author, 100), orig: line(b.orig, 160), why: line(b.why, 140), at: placesOf(b.n), cat });
    }

    // The passages, for the text: an EPUB's only (a paper book has no text to tint).
    const marks =
      g.kind === "epub"
        ? items
            .map((x, i) => ({ x, i }))
            .filter(({ x, i }) => x.cfi && x.a && (!x.q || shared.has(i)))
            .map(({ x, i }) => ({ id: x.id, acct: x.acct, cfi: x.cfi, sel: line(x.sel, 300), q: shared.get(i) || "", a: String(x.a).slice(0, KEPT_MAX), c: line(whereOf(x), 60) }))
        : [];
    this.write({ key: g.key, v: V, kind: g.kind, title: g.title, author: g.author, n: g.items.length, at: Date.now(), cost: Math.round(cost * 10000) / 10000, index, books, marks });
    return true;
  }
}

// The «Словничок» names ({ form: [about, full name] }) as index entries, each with the chapters its forms are in;
// a name the index has already (same first word) gets those chapters added. chapters: [{ href, text }].
function withNames(index, names, chapters, toc) {
  const people = new Map(); // full name -> { about, forms }
  for (const [form, v] of Object.entries(names || {})) {
    const [about, full] = Array.isArray(v) ? v : [v, form];
    const k = line(full || form, 80);
    const p = people.get(k) || { about: line(about, 90), forms: new Set() };
    p.forms.add(form);
    people.set(k, p);
  }
  const spineStep = (href) => {
    const i = toc.spine.findIndex((h) => h && (h === href || h.endsWith(`/${href}`) || href.endsWith(`/${h}`)));
    return i < 0 ? null : (i + 1) * 2;
  };
  const out = index.map((e) => ({ ...e, at: [...e.at] }));
  const PLACE = /місто|містечк|село|річк|гора|поле|урочищ|монастир|церкв|острів|край|земл|степ|озеро|майдан|вулиц/;
  for (const [full, p] of people) {
    // The forms come lowercased; a match counts only with a capital in it («шрам» on a face is not Шрам).
    const re = new RegExp(`(?<![\\p{L}\\p{M}])(?:${[...p.forms].map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{M}])`, "giu");
    const at = [];
    for (const ch of chapters) {
      if (![...ch.text.matchAll(re)].some((m) => /\p{Lu}/u.test(m[0]))) continue;
      const s = spineStep(ch.href);
      if (s) at.push({ s, h: ch.href, c: toc.label(ch.href) || "" });
    }
    if (!at.length) continue;
    // A person as an index lists one: «Шрам, Іван».
    const w = full.split(" ");
    const name = w.length === 2 && w.every((x) => /^\p{Lu}/u.test(x)) && !PLACE.test(p.about.split(" ").slice(0, 2).join(" ")) ? `${w[1]}, ${w[0]}` : full;
    const head = norm(name.split(",")[0]);
    const same = out.find((e) => norm(e.name) === norm(name) || norm(e.name) === norm(full) || norm(e.name.split(",")[0]) === head || (!head.includes(" ") && norm(e.name).split(" ")[0] === head));
    if (same) {
      for (const a of at) if (!same.at.some((o) => o.s === a.s)) same.at.push(a);
      continue;
    }
    out.push({ name, line: p.about, at });
  }
  return out;
}

// A paper book's index for the page: the entries Opus knows of the book (`k`, by part) and those of the explanations
// (`r`, by page) as one list; an entry in both gets its pages first, then its part. Up to the reader's place: pages
// as before; a part of a novel only once the reader is past where it first comes up (`pct` against page / pages; with
// no page count only the first 5%), of other books all.
function paperIndex(r, k, { page = null, pages = 0, all = false } = {}) {
  const at = page && pages ? (page / pages) * 100 : 5;
  const out = (r?.index || []).map((e) => ({ name: e.name, line: e.line, at: e.at.filter((p) => all || (page != null && p.p != null && p.p <= page)).map(({ p }) => ({ p })) }));
  // Spellings differ (Веймар / Ваймар, Геббельс / Ґеббельс): names are compared by their consonants.
  const sk = (s) => norm(s).replace(/ґ/g, "г").replace(/[аеєиіїоуюяьʼ'’ ]/g, "");
  const head = (s) => sk(String(s).split(",")[0]);
  let total = out.length;
  for (const e of k?.index || []) {
    const shown = all || !k.fiction || e.pct <= at;
    const same = out.find((o) => sk(o.name) === sk(e.name) || (o.name.includes(",") && e.name.includes(",") && head(o.name).length > 2 && head(o.name) === head(e.name)));
    if (same) {
      if (shown && e.where && !same.at.some((p) => p.c === e.where)) same.at.push({ c: e.where });
      if (shown && !same.at.length) same.at.push({ c: "" });
      continue;
    }
    total++;
    if (shown) out.push({ name: e.name, line: e.line, at: [{ c: e.where }] });
  }
  const index = out.filter((e) => e.at.length);
  index.sort((x, y) => x.name.replace(/^[«"„]/, "").localeCompare(y.name.replace(/^[«"„]/, ""), "uk"));
  const books = (r?.books || []).filter((b) => all || !b.at.length || b.at.some((p) => page != null && p.p != null && p.p <= page)).map(({ title, author, orig, why, cat }) => ({ title, author, orig, why: why || "", cat }));
  return { kind: "paper", total, index, books };
}

// An e-book's two builds as one: from the explanations (`r`) and from the text (`t`); an entry in both keeps the
// explanations' line and gets the text's places too. With the text the index goes in the book's order (`order`) and
// the books are only the explanations' (Max 2026-12-05: no «Ще почитати» from the text).
function withText(r, t) {
  if (!t) return r;
  // The trial of 2026-12-05 had «Словничок» names merged in (never placed in the text, twice under two spellings).
  t = { ...t, order: "text", books: [], index: t.index.map((e) => ({ ...e, at: e.at.filter((p) => p.pct != null) })).filter((e) => e.at.length) };
  if (!r) return t;
  const sk = (s) => norm(s).replace(/ґ/g, "г").replace(/[аеєиіїоуюяьʼ'’ ]/g, "");
  const index = r.index.map((e) => ({ ...e, at: [...e.at] }));
  for (const e of t.index) {
    const same = index.find((o) => sk(o.name) === sk(e.name) || (o.name.includes(",") && e.name.includes(",") && sk(o.name.split(",")[0]) === sk(e.name.split(",")[0])));
    if (same) {
      if (e.orig) same.orig ||= e.orig;
      for (const p of e.at) same.at.some((o) => o.s === p.s && o.pct === p.pct) || same.at.push(p);
    }
    else index.push(e);
  }
  return { ...r, order: "text", index };
}
// Where a place is in the book, to sort by: its file's step in the spine, then how far into the book.
const placeAt = (p) => [p.s ?? cfiKey(p.cfi)?.[1] ?? 1e9, p.pct ?? -1];
const placeCmp = (a, b) => {
  const x = placeAt(a);
  const y = placeAt(b);
  return x[0] - y[0] || x[1] - y[1];
};

// What the page gets: the index and books up to where the reader is (pos: a CFI's key, a page, or `all`; pct: how far
// into the book, for the text's places inside one long file).
function forReader(r, { pos = null, page = null, pct = null, all = false } = {}) {
  const reached = (p) => {
    if (all) return true;
    if (r.kind === "paper") return page != null && p.p != null && p.p <= page;
    if (!pos) return false;
    if (p.cfi) return cfiCmp(cfiKey(p.cfi) || [0], pos) <= 0;
    if (p.s == null) return false;
    if (p.s !== pos[1] || p.pct == null || pct == null) return p.s <= pos[1];
    return p.pct <= pct;
  };
  // A chapter once (the text's pieces of one chapter share its file and label).
  const once = (ps) => ps.filter((p, i) => !p.h || ps.findIndex((o) => o.h === p.h && o.c === p.c) === i);
  // In the book's order (`order` "text"): each entry under where it first comes up; what lies past the reader's
  // place is left out, so the list grows as one reads, no spoilers (Max 2026-12-05).
  const text = r.order === "text";
  const placed = (ps) => (text ? [...ps].sort(placeCmp) : ps);
  let index = r.index.map((e) => ({ name: e.name, ...(e.orig ? { orig: e.orig } : {}), line: e.line, at: once(placed(e.at.filter(reached)).map(({ cfi, h, c, pt, p, pct, x, q }) => ({ cfi, h, c, pt, p, pct, x, q }))) })).filter((e) => e.at.length);
  if (text) {
    const first = new Map(r.index.map((e) => [e.name, placed(e.at)[0]]));
    index = index.sort((x, y) => placeCmp(first.get(x.name), first.get(y.name)));
  }
  const books = r.books.filter((b) => !b.at.length || b.at.some(reached)).map(({ title, author, orig, why, cat }) => ({ title, author, orig, why: why || "", cat }));
  // What lies past the reader's place (Max, bot №19: the whole book under a blur with a warning), each at its first place.
  const have = new Set(index.map((e) => e.name));
  let later = r.index.filter((e) => !have.has(e.name) && e.at.length).map((e) => ({ name: e.name, ...(e.orig ? { orig: e.orig } : {}), line: e.line, at: placed(e.at).slice(0, 1).map(({ cfi, h, c, pt, p, pct, x, q }) => ({ cfi, h, c, pt, p, pct, x, q })) }));
  if (text) later = later.sort((x, y) => placeCmp(x.at[0], y.at[0]));
  return { kind: r.kind, ...(text ? { order: "text" } : {}), total: r.index.length, index, later, books };
}

// The index as a source for explanations (Max 2026-12-20, «Дивись спочатку імена і поняття коли даєш пояснення»: one
// word «Форестьє» got a guess, «чоловік із дружиною, що прийшли в гості», while the index knew Шарль and Мадлена).
// Words as the page's lookup (src/renderer/readers.js) compares them: no accents, no English «'s», any case ending
// (a Latin word only as it is: «Jack» is not «Jackson»).
const flatWords = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f\u00ad]/g, "").replace(/(\p{L})['’]s(?!\p{L})/gu, "$1").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase().split(" ").filter(Boolean);
const stemOf = (w) => w.slice(0, Math.max(4, w.length - 2));
const sameWord = (w, x) => x === w || (!/[a-z]/.test(w + x) && w.length > 3 && x.length > 3 && (x.startsWith(stemOf(w)) || w.startsWith(stemOf(x))));
// Is the text mostly in Latin letters (an English book)?
const latinText = (text) => {
  const s = String(text).slice(0, 400000);
  return (s.match(/[a-z]/gi) || []).length > (s.match(/[\u0400-\u04ff]/g) || []).length;
};
// The names a text prints: runs of up to four capitalised words after a small word or a comma (not a sentence's start),
// the most frequent first → [[name, times]].
function capNames(text, max = SPELL_NAMES) {
  const n = new Map();
  for (const m of String(text).matchAll(/(?<=[\p{Ll}\d,;] )\p{Lu}[\p{L}'’-]+(?:(?: |\. )\p{Lu}[\p{L}'’-]+){0,3}/gu)) {
    const w = m[0].replace(/['’]s$/, "");
    n.set(w, (n.get(w) || 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, max);
}
// The entries a selected name may be: every word of the selection a word of the entry's name («Форестьє» → Шарль and
// Мадлена; «Антоніни Куліш» → «Куліш, Антоніна»). A capitalised selection of up to five words only.
function namesFor(index, text) {
  const sel = flatWords(text);
  if (!index?.length || !sel.length || sel.length > 5 || !/^\p{Lu}/u.test(String(text).trim())) return [];
  const spelt = (e) => [e.name, e.orig].filter(Boolean).map(flatWords);
  const hits = index.filter((e) => spelt(e).some((words) => sel.every((w) => words.some((x) => sameWord(w, x)))));
  // A full name that is one entry's whole name is that entry («Tom Sawyer», not also «Tom Sawyer's Gang»).
  const whole = sel.length > 1 && hits.length > 1 ? hits.filter((e) => spelt(e).some((words) => words.length === sel.length)) : [];
  return whole.length ? whole : hits;
}
// The entries a passage mentions, those in `first` (the selection) ahead, `max` at most. A person or a place by its
// capitalised words met capitalised in the text: all the words before a comma, or of a name in brackets («Васюта
// Ніженський (Золотаренко)»), or one word no other entry has («Мадлена», «Леся»; «Петро» is two people's, so not alone).
// A term («палата депутатів») by all its words.
function namesIn(index, first, rest = "", max = 10) {
  if (!index?.length) return [];
  const capsOf = (s) => (String(s || "").match(/\p{Lu}[\p{L}\p{M}'’ʼ-]*/gu) || []).flatMap(flatWords);
  const keyWords = (e) => capsOf(`${e.name} ${e.orig || ""}`).filter((w) => w.length >= 3);
  const all = index.map(keyWords);
  const own = (w, i) => !all.some((ws, j) => j !== i && ws.some((x) => sameWord(w, x)));
  const parts = (name) => [name.replace(/\([^)]*\)/g, "").split(",")[0], ...(name.match(/\(([^)]*)\)/g) || [])];
  const texts = [first, rest].map((s) => ({ caps: capsOf(s), all: flatWords(s) }));
  const has = (t, e, i) => {
    const seen = (w) => t.caps.some((x) => sameWord(w, x));
    if (/^\p{Lu}/u.test(e.name)) {
      if (all[i].some((w) => own(w, i) && seen(w))) return true;
      return [...parts(e.name), e.orig || ""].some((part) => {
        const words = capsOf(part).filter((w) => w.length >= 3);
        return words.length && words.every(seen);
      });
    }
    const words = flatWords(e.name.split(",")[0]).filter((w) => w.length >= 3);
    return words.length && words.every((w) => t.all.some((x) => sameWord(w, x)));
  };
  const out = [];
  for (const t of texts) index.forEach((e, i) => out.length < max && !out.includes(e) && has(t, e, i) && out.push(e));
  return out;
}

module.exports = { Readers, forReader, withText, paperIndex, cfiKey, cfiCmp, tocOf, withNames, firstIn, exactFirst, capNames, latinText, namesFor, namesIn, MIN, MIN_PAPER };

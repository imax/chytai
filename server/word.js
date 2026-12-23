// One word, fast (Max, 2026-11-17: «ти натискаєш на слово і зразу тобі щось показується»): a reader
// selects a single word and the selection's card shows its meaning in this sentence in a second, instead of the
// panel's long explanation. Sonnet at low effort, a few words back.
// One word has one meaning in a book (Max 2026-11-17: «кармазини» got two different ones half a page apart, «слово ж
// те саме»): the first answer is kept by book and word, for every reader, and given again in any sentence. Kept in
// memory and in `file` (setFile, DATA_DIR/word-kept.json), WORD_KEEP at most, the oldest go first.
const fs = require("fs");
const Anthropic = require("@anthropic-ai/sdk");

const MODEL = "claude-sonnet-5-5";
const WORD_KEEP = 5000;
let kept = new Map(); // `${title}|${author}|${word}` -> text
let file = null;
let saving = null;
function setFile(f) {
  file = f;
  try {
    kept = new Map(Object.entries(JSON.parse(fs.readFileSync(f, "utf8"))));
  } catch {}
}
function save() {
  if (!file || saving) return;
  saving = setTimeout(() => {
    saving = null;
    try {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(kept)));
      fs.renameSync(`${file}.tmp`, file);
    } catch (err) {
      console.error("word kept:", err.message);
    }
  }, 30000);
  saving.unref?.();
}
// The word as kept: no stress marks; small letters, but a name mid-sentence keeps its capital («Шрам» ≠ «шрам»).
const keyOf = (word, sentence) => {
  const w = String(word).normalize("NFD").replace(/[\u0300\u0301]/g, "").normalize("NFC").replace(/['’`ʼ]/g, "ʼ");
  return midName(word, sentence) ? w : w.toLowerCase();
};

const PROMPT = `A reader of a book selected one word and wants to know at once what it means here. Answer in Ukrainian with only the meaning as used in this sentence: a plain synonym, or at most ten words. Use only everyday words a 12-year-old knows, never another rare or bookish word (паливода is «безтурботний веселун», not «гульвіса, шибайголова»). For a word that is not Ukrainian, give its Ukrainian translation as used here, with a few words more only when one word is not enough. For a name of a person, place or thing, say in a few words who or what it is; for a character of this book say only what you are sure of, and if you are not sure, only «персонаж книжки». One line only: no notes, no doubts, no reasoning, no preamble, no quotes, no repeating the word, no full stop.`;

// A capitalised word may be a character's name, and Sonnet at low effort makes up who they are (Max 2026-11-17:
// «Кирило» came back as «брат Петра Шрама» and then English second thoughts). For one, it says only what the sentence
// shows, or what a well-known place or person is.
const NAME = `A reader of a book selected one capitalised word and wants to know at once what it means here. If it is the name of a character of this book, answer in Ukrainian with only what this sentence itself shows about them, in a few words, or just «персонаж книжки»; never guess family ties, ranks or roles. If it is a well-known real place, person or thing, say in a few words what it is. If it is not a name, give its meaning as used in this sentence: a plain synonym, or at most ten words. One line only: no notes, no doubts, no reasoning, no preamble, no quotes, no repeating the word, no full stop.`;

// A name the book's index has more than once («Форестьє»: Шарль and Мадлена; Max 2026-12-20, «Дивись спочатку імена і
// поняття»): the sentence picks from the index's lines, nothing guessed. Never kept: the next sentence may mean the other.
const INDEX = `A reader of a book selected a name and wants to know at once who or what it is here. The book's index lists the entries below that this name may be. Using only those lines and the sentence, answer in Ukrainian who is meant here, in a few words: one entry's line, or two in one short phrase when the sentence means both (a couple, a family). If the sentence doesn't show which, name each briefly. Never add what the lines don't say. One line only: no notes, no doubts, no reasoning, no preamble, no quotes, no repeating the word, no full stop.`;

// One clean meaning: its first line, without what a model sometimes adds after it (Max's «Кирило», 2026-11-17: a
// Ukrainian answer, then «Actually I need to be careful: in "Чорна рада"…»). Ukrainian answer, so four Latin words
// in a row are notes, not meaning.
function tidy(text, max = 160) {
  let t = String(text || "").split("\n").map((x) => x.trim()).find(Boolean) || "";
  if (/[\u0400-\u04FF]/.test(t)) {
    const note = t.search(/\s(?=(?:Actually|Wait|Hmm|Note|However|But|Let me|Okay|I need|I think|In ["«])\b)/);
    if (note > 0) t = t.slice(0, note);
    const latin = t.search(/(?:\b[A-Za-z][A-Za-z'’-]*[\s,.:;"»«()]+){4,}/);
    if (latin > 0) t = t.slice(0, latin);
  }
  return t.replace(/\*\*|__|`/g, "").replace(/^[\s*_/\\#>—-]+/, "").replace(/[\s.,;:—*_/\\#-]+$/, "").slice(0, max);
}

// A capital in the middle of a sentence is a name; at its start (after a dash or a quote too) it is any word, and
// NAME made «Кармазини!» (rich lords in red coats) into «червоне сукно» while the same word small got it right (Max
// 2026-11-17).
function midName(word, sentence) {
  if (!/^\p{Lu}/u.test(word)) return false;
  const at = String(sentence || "").indexOf(word);
  return at > 0 && /[\p{L}\d,;]\s+$/u.test(sentence.slice(0, at));
}

// The whole name a capitalised word is part of in its sentence: «Barnes» in «Little Tommy Barnes was asleep» → name
// «Tommy Barnes» (its sentence's first word may be any word), full «Little Tommy Barnes». Both halves of a name then get
// one answer (Max 2026-12-22, bot №4: «Tommy» and «Barnes» got two). A title («Captain») stays itself.
const TITLE = /^(mr|mrs|ms|miss|sir|lord|lady|dr|doctor|captain|colonel|major|general|king|queen|duke|prince|princess|count|aunt|uncle|judge|father|mother|пан|пані|панна|граф|князь|король|королева|герцог|капітан|полковник|генерал|отець|доктор|тітка|дядько|суддя)$/i;
function nameSpan(word, sentence) {
  const none = { name: word, full: word };
  const s = String(sentence || "");
  if (!/^\p{Lu}[\p{L}\p{M}'’ʼ-]*$/u.test(word) || TITLE.test(word)) return none;
  const at = s.search(new RegExp(`(?<![\\p{L}\\p{M}])${word}(?![\\p{L}\\p{M}])`, "u"));
  if (at < 0) return none;
  const before = s.slice(0, at).match(/(?:\p{Lu}[\p{L}\p{M}'’ʼ-]+\s+){1,3}$/u)?.[0] || "";
  const after = s.slice(at + word.length).match(/^(?:\s+\p{Lu}[\p{L}\p{M}'’ʼ-]+){1,3}/u)?.[0] || "";
  const tidyName = (x) => x.trim().replace(/\s+/g, " ").replace(/['’]s$/, "");
  const full = tidyName(before + word + after);
  const start = at - before.length;
  const opens = before && !/[\p{L}\d,;]\s+$/u.test(s.slice(0, start));
  return { name: tidyName((opens ? before.replace(/^\S+\s+/, "") : before) + word + after), full };
}

// An answer that thinks aloud in Ukrainian (bot №20 2026-12-19, «тронували»: «…у значенні «рушати»? Але в контексті
// Фолі-Бержер: … тобто «царювали»»): a question or a «але в контексті» in one meaning. It is asked once more and never
// kept, and one kept before is dropped, so the next tap asks again.
const unsure = (t) => /\?|\bАле\s+(?:в|у)\s+контексті|\bчи то\b/i.test(t);

// The card already shows the word: an answer that repeats it («Tommy Barnes — маленький хлопчик») loses the name.
const bare = (text, word) => {
  const t = text.toLowerCase().startsWith(word.toLowerCase()) ? text.slice(word.length).replace(/^\s*[—–-]\s+/, "\0") : "";
  return (t.startsWith("\0") ? t.slice(1) : text).replace(/^Персонаж(?=\s)/, "персонаж");
};

async function meaning(apiKey, { word, sentence, title, author, names = [] }) {
  // The book's index first: one entry is the answer, several go to the model with the sentence.
  // A name in the book's own letters gets the Ukrainian one too («Sawyer — Том Соєр, Геків друг»).
  if (names.length === 1) return { text: names[0].orig && /[a-z]/i.test(word) ? `${names[0].name}, ${names[0].line}` : names[0].line, index: true };
  if (names.length > 1) return fromIndex(apiKey, { word, sentence, title, author, names });
  const mid = midName(word, sentence);
  if (mid) word = nameSpan(word, sentence).name;
  const k = `${title}|${author || ""}|${keyOf(word, sentence)}`;
  if (kept.has(k) && !unsure(kept.get(k))) return { text: kept.get(k), kept: true };
  kept.delete(k);
  const client = new Anthropic({ apiKey });
  const ask = () => client.messages.create({
    model: MODEL,
    max_tokens: 1024,
    system: mid ? NAME : PROMPT,
    messages: [{ role: "user", content: `Книжка: «${title}»${author ? `, ${author}` : ""}\nРечення: ${sentence}\nСлово: ${word}` }],
    output_config: { effort: "low" },
  });
  let m = await ask();
  let text = bare(tidy(m.content.filter((b) => b.type === "text").map((b) => b.text).join(""), 200), word);
  if (unsure(text)) {
    const first = m;
    m = await ask();
    text = bare(tidy(m.content.filter((b) => b.type === "text").map((b) => b.text).join(""), 200), word);
    m.usage = sumUsage(first.usage, m.usage);
  }
  if (text && !unsure(text)) {
    kept.set(k, text);
    if (kept.size > WORD_KEEP) kept.delete(kept.keys().next().value);
    save();
  }
  return { text, model: m.model, usage: m.usage };
}

async function fromIndex(apiKey, { word, sentence, title, author, names }) {
  const client = new Anthropic({ apiKey });
  const list = names.slice(0, 6).map((e) => `${e.name}${e.orig ? ` (${e.orig})` : ""} — ${e.line}`).join("\n");
  const m = await client.messages.create({
    model: MODEL,
    max_tokens: 1024,
    system: [{ type: "text", text: INDEX, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: `Книжка: «${title}»${author ? `, ${author}` : ""}\nПокажчик:\n${list}\nРечення: ${sentence}\nСлово: ${word}` }],
    output_config: { effort: "low" },
  });
  const text = tidy(m.content.filter((b) => b.type === "text").map((b) => b.text).join(""), 200);
  return { text: text && !unsure(text) ? text : names.slice(0, 3).map((e) => `${e.name}: ${e.line}`).join("; "), model: m.model, usage: m.usage, index: true };
}

// Both calls' tokens, for the spend log.
function sumUsage(a = {}, b = {}) {
  const out = { ...b };
  for (const [key, v] of Object.entries(a)) if (typeof v === "number") out[key] = v + (typeof b[key] === "number" ? b[key] : 0);
  return out;
}

module.exports = { meaning, tidy, midName, nameSpan, bare, setFile, keyOf, unsure, PROMPT, INDEX, MODEL };

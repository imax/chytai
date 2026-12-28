// Paper books (Max, 2026-11-02): a book read on paper sits among the reader's books without a file, so its
// explanations, questions and notes are in one place and the AI knows the book and the page. Two photo helpers:
// a cover becomes a title and author to find in the catalog; a page becomes text to select and explain.
const Anthropic = require("@anthropic-ai/sdk");

const { tidy: tidyWord, bare } = require("./word");

const NAME = /^paper-[a-f0-9]{10}\.paper$/;
// Models and effort: 2026-12-25 comparison, docs/reader/paper-books.md. Sonnet 5.6 always thinks a little, so its
// max_tokens leaves room for that; Sonnet 5.5's thinking is turned off with "between_tools" ("disabled" is a 400).
const COVER_MODEL = "claude-sonnet-5-5";
const COVER_OPTS = { thinking: { type: "between_tools" } };
const PAGE_MODEL = "claude-sonnet-5-6";
const PAGE_OPTS = { output_config: { effort: "low" } };
const PAGENUM_RETRY = { model: "claude-opus-5-6", opts: { output_config: { effort: "medium" } } };
const STORY_MODEL = "claude-sonnet-5-5";
const TEXT_MODEL = "claude-haiku-5-5"; // title pages, a suggested question, dictation

const COVER_PROMPT = `This is a photo of a book cover (or a spine or title page). Read the book's title and author as printed.
Answer with JSON only, no other text: {"title": "...", "author": "..."}. Keep the language and spelling of the cover, but not its capitals: a title or name printed in capitals is written as in a sentence («ТЕМНИЙ ШЛЯХ» → «Темний шлях»). Leave out series names, slogans and publisher blurbs. If there is no book in the photo, answer {"title": "", "author": ""}.`;

const PAGE_PROMPT = `This is a photo of a page (or two facing pages) of a printed book. Transcribe the book's text exactly as printed, in reading order, keeping its language and spelling.
- Join words hyphenated across line breaks; keep paragraphs, separated by a blank line.
- Leave out running heads, footers and anything outside the page (fingers, the table).
- If a page number is printed, put it on the first line as "PAGE: <number>" (the first page's, for two pages; when only the second page shows its number, that number minus one); otherwise leave that line out.
Answer with the text only, no comments.`;

// The text the reader marked on the photo (Max, 2026-11-04: circle it and it becomes a note).
const MARKED_PROMPT = `This is a photo of a page of a printed book. The reader marked part of it with red strokes: circled, underlined, bracketed or crossed along the margin.
Transcribe exactly as printed only the text the marks point to, in reading order, keeping its language and spelling. A circle takes what is inside it; an underline the underlined words (the whole sentence if most of it is underlined); a mark in the margin the lines beside it.
- Start at the beginning of a sentence: when the first marked line starts with the end of a sentence begun before the marks, leave that piece out and start with the next sentence.
- Join words hyphenated across line breaks; keep paragraphs, separated by a blank line.
- If a page number is printed, put it on the first line inside the tags as "PAGE: <number>"; otherwise leave that line out.
Put the transcription, and nothing else, between <text> and </text>. No comments, no description of the marks. If nothing readable is marked, answer <text></text>.`;

// One marked word or a phrase of up to four, explained over the photo at once, as a selected word is in an e-book (Max 2026-12-28). The model
// itself tells a word or a name from a passage: a bench of six pages told every mark of six words and more apart; 1–2 s.
const WORD_PROMPT = `This is a piece of a photo of a printed book's page. With a red stroke the reader marked something on it: circled or underlined it. First decide what is marked: the words inside the circle or right above the underline; a word the stroke cuts is marked when most of it is inside.
- If it is one word, a name, or a short phrase of two to four words, answer <word>it exactly as printed (a word hyphenated across lines joined)</word><meaning>its meaning</meaning>. The meaning is the one in this sentence, in Ukrainian: a plain synonym, or at most ten words, in everyday words a 12-year-old knows. For a word that is not Ukrainian, its Ukrainian translation as used here. For a name, who or what it is in a few words: a well-known real person or place as it is known; for a character of the book only what this text itself shows, or just «персонаж книжки»; never guess family ties, ranks or roles.
- For a phrase, its meaning as a whole here, at most fifteen words.
- If it is anything more (five words or more, a sentence, several lines), or you can't tell what is marked, answer only NONE.
Your answer starts with <word> or is NONE: never describe the stroke. No notes, no doubts, no quotes, no full stop.`;

// Only the page number (2026-11-04: transcribing the whole page for it was slow and its number got lost).
const PAGENUM_PROMPT = `This is a photo of a printed book, one page or two facing pages, maybe at an angle. Find the printed page number (in a corner, at the top or bottom of the page, in the outer margin or beside the running head; for two pages, the right-hand page's; when only the left-hand page shows its number, as on a page that ends a chapter, that number plus one). Answer with the number only, digits, nothing else. If no page number is visible, answer "none".`;

// `opts`: more request fields (effort, thinking); `onText(all)`: the answer so far, each time more of it comes.
async function ask(apiKey, model, prompt, image, mediaType, { maxTokens = 4000, opts = {}, onText = null } = {}) {
  const client = new Anthropic({ apiKey });
  const content = image ? [{ type: "image", source: { type: "base64", media_type: mediaType, data: image.toString("base64") } }, { type: "text", text: prompt }] : prompt;
  const params = { model, max_tokens: maxTokens, ...opts, messages: [{ role: "user", content }] };
  const msg = onText ? await client.messages.stream(params).on("text", (_, all) => onText(all)).finalMessage() : await client.messages.create(params);
  return { text: msg.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim(), usage: msg.usage, model: msg.model };
}

async function readCover(apiKey, image, mediaType) {
  const r = await ask(apiKey, COVER_MODEL, COVER_PROMPT, image, mediaType, { opts: COVER_OPTS });
  const json = r.text.match(/\{[\s\S]*\}/);
  let out = { title: "", author: "" };
  try {
    const j = JSON.parse(json?.[0] || "{}");
    out = { title: String(j.title || "").trim().slice(0, 300), author: String(j.author || "").trim().slice(0, 300) };
  } catch {}
  return { ...out, usage: r.usage, model: r.model };
}

// The part of a page's answer that can be shown while the rest is still coming: without the PAGE line, the tags or a
// piece of either.
function partText(raw, marked) {
  let text = raw;
  if (marked) {
    const at = raw.indexOf("<text>");
    if (at < 0) return "";
    text = raw.slice(at + 6).replace(/<\/text>[\s\S]*$/, "").replace(/<[a-z/]*$/, "");
  }
  text = text.trimStart();
  if (!text.includes("\n") && "PAGE:".startsWith(text.slice(0, 5))) return "";
  return text.replace(/^PAGE:[^\n]*\n/, "").trim();
}

// `onPart(text)`: the page's text so far, for a note that fills in while the photo is read.
async function readPage(apiKey, image, mediaType, marked = false, onPart = null) {
  const onText = onPart && ((all) => onPart(partText(all, marked)));
  const r = await ask(apiKey, PAGE_MODEL, marked ? MARKED_PROMPT : PAGE_PROMPT, image, mediaType, { maxTokens: 8000, opts: PAGE_OPTS, onText });
  // The marked text comes between tags: the model sometimes wrote first how it read the marks, in English, and that
  // went into the reader's note (Max 2026-11-29, bot report 98). No tags = the old way, the whole answer.
  const tagged = marked && r.text.match(/<text>([\s\S]*?)(?:<\/text>|$)/);
  let text = tagged ? tagged[1].trim() : r.text;
  let page = null;
  const m = text.match(/^\s*PAGE:\s*(\d{1,5})[^\n]*\n?/);
  if (m) {
    page = Number(m[1]);
    text = text.slice(m[0].length);
  } else if (tagged) page = Number(r.text.match(/^\s*PAGE:\s*(\d{1,5})/m)?.[1] || 0) || null; // the line before the tags
  return { text: text.trim().slice(0, 20000), page, usage: r.usage, model: r.model };
}

// { word, text } of the one word marked on this piece of a photo, or neither when it is more than a word.
async function readWord(apiKey, image, mediaType, { title = "", author = "" } = {}) {
  const book = title ? `\nThe book: «${title}»${author ? `, ${author}` : ""}` : "";
  const r = await ask(apiKey, COVER_MODEL, WORD_PROMPT + book, image, mediaType, { maxTokens: 400, opts: COVER_OPTS });
  // Only what is in the tags, and only a word or a short name with a Ukrainian meaning: on a ragged circle the model
  // first described the stroke in English, and that was on the card (Max 2026-12-28).
  const tag = (t) => r.text.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1].replace(/\s+/g, " ").trim() || "";
  const word = tag("word").replace(/^[«"“„(]+|[»"”).,;:!?]+$/g, "");
  const ok = word && word.length <= 80 && word.split(" ").length <= 6 && !/\bNONE\b/.test(r.text);
  const text = ok ? bare(tidyWord(tag("meaning"), 200), word) : "";
  return { ...(/[а-яіїєґ]/i.test(text) ? { word, text } : {}), usage: r.usage, model: r.model };
}

// Sonnet first; when it sees no number, Opus looks again (bot №18, 2026-12-02: three photos of one book in a row
// gave no page, «Не побачив номер сторінки 214»). `calls` = each call's { usage, model }, for the costs.
async function readPageNumber(apiKey, image, mediaType) {
  const calls = [];
  for (const { model, opts } of [{ model: PAGE_MODEL, opts: PAGE_OPTS }, PAGENUM_RETRY]) {
    const r = await ask(apiKey, model, PAGENUM_PROMPT, image, mediaType, { maxTokens: 2000, opts });
    calls.push({ usage: r.usage, model: r.model });
    const n = Number(r.text.match(/\d{1,5}/)?.[0] || 0);
    if (n > 0) return { page: n, calls };
  }
  return { page: null, calls };
}

// An uploaded book whose metadata says nothing useful (no author, or a title that is only the file's name, Max
// 2026-11-15): its title and author as its first pages print them.
// The file's own metadata goes along as a hint (`meta`: {title, authors}): a shop's file may say «Власна кімната |
// Вірджинія Вулф» by «Komubook | MF» (Max 2026-12-15), and a title page that is only a picture prints nothing.
// No thinking: Haiku 5.5 thinks by default and its thinking counts toward max_tokens (CLAUDE.md, 2026-12-13).
async function readTitlePage(apiKey, text, meta) {
  const hint = meta ? `\nThe file's metadata says: title «${meta.title || ""}», author «${(meta.authors || []).join(", ")}». It may be wrong (a shop's or publisher's name as the author, title and author joined by «|»): trust the printed text first, and use the metadata only for what the text does not print.\n` : "";
  const prompt = `This is the beginning of an e-book's text: cover, title page, copyright page and the first lines.
What is the book's title and who is its author, as printed here? Keep the book's language and spelling; leave out series names, publisher and edition notes.
Answer with JSON only: {"title": "...", "author": "..."}. Leave a field empty when you can't tell.
${hint}
${text}`;
  const client = new Anthropic({ apiKey });
  const msg = await client.messages.create({ model: TEXT_MODEL, max_tokens: 300, thinking: { type: "disabled" }, messages: [{ role: "user", content: prompt }] });
  const raw = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let out = { title: "", author: "" };
  try {
    const j = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] || "{}");
    out = { title: String(j.title || "").replace(/\s+/g, " ").trim().slice(0, 300), author: String(j.author || "").replace(/\s+/g, " ").trim().slice(0, 300) };
  } catch {}
  return { ...out, usage: msg.usage, model: msg.model };
}

// Questions to ask (v3, Max: «можна придумувати питання, знаючи назву книжки… або follow-up до попереднього»):
// three short ones in Ukrainian, about where the reader is, or following on from the last question.
async function suggest(apiKey, { title, author, page, last }) {
  const prompt = `A reader is reading a printed copy of «${title}»${author ? ` by ${author}` : ""}${page ? `, now around page ${page}` : ""}.
${last ? `Their last question about it was: «${last.q}»\nThe answer began: «${last.a.slice(0, 600)}»\nSuggest one short follow-up question they might want to ask next.` : "Suggest one short question they might want to ask about the book at this point: context, characters, ideas, words or history a reader often wonders about."}
The question in Ukrainian, at most 9 words, natural and specific to this book, no spoilers beyond where they are. Answer with JSON only: ["…"]. If you don't know the book, make it general but useful.`;
  const r = await ask(apiKey, TEXT_MODEL, prompt);
  let list = [];
  try {
    list = JSON.parse(r.text.match(/\[[\s\S]*\]/)?.[0] || "[]");
  } catch {}
  return { questions: list.filter((q) => typeof q === "string" && q.trim()).slice(0, 1).map((q) => q.trim().slice(0, 120)), usage: r.usage, model: r.model };
}

// Dictated text, tidied (Max 2026-11-03: «Згадую Роман зачарована гора Томаса» should read «Згадую роман
// «Зачарована гора» Томаса…»): punctuation, capitals, book titles in «», misheard words, nothing added.
async function tidy(apiKey, { title, author, text, ebook = false }) {
  const prompt = `A reader dictated this by voice while reading ${ebook ? "" : "a printed copy of "}«${title}»${author ? ` by ${author}` : ""}. Speech recognition gave raw words without punctuation, sometimes with misheard words:
<dictation>${text}</dictation>
Rewrite it as the reader meant it: add punctuation and sentence capitals, put titles of books and works in «» with capitals as usual in Ukrainian (a word like «роман» before a title is not a name), fix obviously misheard words and names. Keep the reader's words, order and language; don't add, explain or shorten anything. Answer with the text only.`;
  const r = await ask(apiKey, TEXT_MODEL, prompt);
  let out = r.text.replace(/^<dictation>|<\/dictation>$/g, "").trim();
  if (!out || out.length > text.length * 1.6 + 20) out = text;
  return { text: out, usage: r.usage, model: r.model };
}

// What the reader has read so far (Max 2026-11-12, after Opus didn't know Чех's «Пісня відкритого шляху»): each
// page they photograph is transcribed and folded into short notes on the book: where and when, who is who, what
// happened, by page. Only from the printed pages, so no spoilers and no guesses from what a model thinks it knows.
const STORY_MAX = 3000;
async function updateStory(apiKey, { title, author, story, pages, page, text }) {
  const prompt = `You keep notes on a printed book a reader is reading: «${title}»${author ? ` by ${author}` : ""}. The notes are used later to answer their questions about it, so they hold only what the pages they have read say.

${story ? `The notes so far (from pages ${pages.join(", ") || "unknown"}):\n<notes>\n${story}\n</notes>` : "There are no notes yet."}

A page they have just read${page ? ` (page ${page})` : ""}, transcribed from a photo, so it may have small recognition errors:
<page>
${text}
</page>

Rewrite the notes so they include what this page adds. Write in Ukrainian, short plain lines under three headings:
Де і коли: the place and time of the story so far, as the text gives them.
Хто є хто: each named person (and what others call them), one line each: who they are, their relation to the narrator or others.
Що сталося: the events so far in story order, one line each, with the page in brackets; merge and shorten older lines first.
Only what the pages say: nothing from what you may know about this book, no guesses (if the text only suggests something, say «схоже»). Under ${STORY_MAX - 500} characters in all. Answer with the notes only.`;
  const r = await ask(apiKey, STORY_MODEL, prompt, null, null, { maxTokens: 2500 });
  return { text: r.text.replace(/^<notes>|<\/notes>$/g, "").trim().slice(0, STORY_MAX), usage: r.usage, model: r.model };
}

// A paper book's kept talk without the photo in it: the picture is several hundred KB and is not kept.
function stripImages(messages) {
  if (!Array.isArray(messages)) return null;
  return messages.map((m) => (Array.isArray(m?.content) ? { ...m, content: m.content.map((b) => (b?.type === "image" ? { type: "text", text: "[Фото сторінки з позначками читача]" } : b)) } : m));
}

// What the library shows for a paper book of this reader.
function listEntry(name, p, u, coverAt = 0) {
  const aside = !!u.setAside?.[name];
  const pct = p.pages && p.page ? Math.max(0, Math.min(100, Math.round((p.page / p.pages) * 100))) : null;
  return {
    path: name, title: p.title, authors: p.author ? [p.author] : [], ext: "paper", paper: true, cloud: false,
    coverSrc: p.cover || "", href: p.href || "", pages: p.pages || 0, page: p.page || 0, chapter: aside ? "" : p.chapter || "",
    openedAt: aside ? 0 : u.opened?.[name] || 0, aside, finished: !!u.finished?.[name], again: !!u.unfinished?.[name], abandoned: !!u.abandoned?.[name],
    started: !aside && !!p.page, pct: aside ? null : pct, part: 0, parts: 0,
    addedAt: p.addedAt || 0, addedBy: "", coverAt, seen: true, mtime: 0, language: p.language || "uk",
  };
}

module.exports = { NAME, readCover, readTitlePage, readPage, readPageNumber, readWord, updateStory, suggest, tidy, stripImages, listEntry };

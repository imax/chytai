// Tells whether an uploaded book is in Russian, from its text (and, failing that, its metadata).
// Chytai does not take Russian-language books, so the upload is refused before the file is kept.
const JSZip = require("jszip");

const SAMPLE_CHARS = 40000; // enough text to decide, little enough to stay quick
const MIN_LETTERS = 300; // below this the text says too little; the metadata decides
const PART_CHARS = 8000; // from each file of the book (each page of a PDF), for a book in two languages
const MAX_PARTS = 400;
const PDF_PAGES = 24;

// Letters that exist in one alphabet only. Old Ukrainian orthographies used ё and ъ too, so the
// Ukrainian side wins unless the Russian-only letters clearly dominate.
const RU_ONLY = /[ыэъё]/gi;
const UK_ONLY = /[іїєґ]/gi;
const CYRILLIC = /[а-яёіїєґ]/gi;

function verdictFromText(text, metaLang) {
  const letters = (text.match(CYRILLIC) || []).length;
  if (letters < MIN_LETTERS) return (metaLang || "").toLowerCase().startsWith("ru");
  const ru = (text.match(RU_ONLY) || []).length;
  const uk = (text.match(UK_ONLY) || []).length;
  return ru > 10 && ru > uk * 3;
}

// Cyrillic text says which language it is better than a book's metadata, which is sometimes plain
// wrong (a Ukrainian book tagged "ar"). Returns "uk" or "ru" for clearly Cyrillic text, else "".
const LATIN = /[a-z]/gi;
const OTHER_CYRILLIC = ["be", "bg", "sr", "mk", "kk", "ky", "tg", "mn", "ba", "tt", "cv", "os"];
function langFromText(text, metaLang = "") {
  const cyr = (text.match(CYRILLIC) || []).length;
  if (cyr < MIN_LETTERS || cyr < (text.match(LATIN) || []).length * 2) return "";
  if (OTHER_CYRILLIC.includes(metaLang)) return metaLang;
  return verdictFromText(text, metaLang) ? "ru" : "uk";
}

const stripTags = (html) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");

async function epubSample(buffer) {
  const zip = buffer instanceof JSZip ? buffer : await JSZip.loadAsync(buffer);
  const container = await zip.file("META-INF/container.xml")?.async("string");
  const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
  const opf = opfPath ? await zip.file(opfPath)?.async("string") : "";
  const metaLang = opf?.match(/<(?:dc:)?language[^>]*>([^<]*)</i)?.[1]?.trim() || "";
  const base = opfPath?.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const items = {};
  for (const m of (opf || "").matchAll(/<item\b[^>]*>/g)) {
    const id = m[0].match(/\bid="([^"]+)"/)?.[1];
    const href = m[0].match(/\bhref="([^"]+)"/)?.[1];
    if (id && href) items[id] = decodeURIComponent(href);
  }
  const spine = [...(opf || "").matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map((m) => items[m[1]]).filter(Boolean);
  // `text` = the book's start; `parts` = a piece of every spine file, so a book whose start is in another
  // language than the rest (a bilingual edition: the French original, then the Ukrainian translation) is judged
  // by all of it (`bookLanguage`).
  let text = "";
  const parts = [];
  for (const href of spine.slice(0, MAX_PARTS)) {
    const file = zip.file(base + href) || zip.file(href);
    if (!file) continue;
    const t = stripTags(await file.async("string"));
    if (text.length < SAMPLE_CHARS) text += t + " ";
    parts.push(t.slice(0, PART_CHARS));
  }
  return { text: text.slice(0, SAMPLE_CHARS * 2), metaLang, parts };
}

async function pdfSample(buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), disableFontFace: true, verbosity: 0 }).promise;
  let text = "";
  for (let p = 1; p <= Math.min(doc.numPages, 8) && text.length < SAMPLE_CHARS; p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    text += content.items.map((i) => i.str || "").join(" ") + " ";
  }
  // Pages spread over the whole file, for a book in two languages.
  const parts = [];
  const step = Math.max(1, doc.numPages / PDF_PAGES);
  for (let i = 0; i < PDF_PAGES && Math.floor(i * step) < doc.numPages; i++) {
    const content = await (await doc.getPage(Math.floor(i * step) + 1)).getTextContent();
    parts.push(content.items.map((x) => x.str || "").join(" ").slice(0, PART_CHARS));
  }
  doc.cleanup?.();
  return { text, metaLang: "", parts };
}

// Chytai reads books in Ukrainian and English only (Max 2026-11-08: explanations cost tokens). The language of a
// book: "uk", "ru", "en", "other", or "" when its text says too little (a scan) and it is let in.
const EN_WORDS = new Set("the and of to a in is that it was he i you his her with for as had not but be on at they she".split(" "));
const OTHER_SCRIPT = /[\u0370-\u03ff\u0590-\u05ff\u0600-\u06ff\u0900-\u0dff\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g;
function languageOf(text, metaLang = "") {
  const meta = (metaLang || "").toLowerCase().slice(0, 2);
  const cyr = (text.match(CYRILLIC) || []).length;
  const latin = (text.match(LATIN) || []).length;
  const other = (text.match(OTHER_SCRIPT) || []).length;
  if (other >= MIN_LETTERS && other > cyr + latin) return "other";
  if (cyr >= MIN_LETTERS && cyr >= latin) {
    if (OTHER_CYRILLIC.includes(meta)) return "other";
    return verdictFromText(text, metaLang) ? "ru" : "uk";
  }
  if (latin >= MIN_LETTERS) {
    const words = text.toLowerCase().match(/[a-z\u00c0-\u024f']+/g) || [];
    const en = words.filter((w) => EN_WORDS.has(w)).length;
    return words.length && en / words.length >= 0.08 ? "en" : "other";
  }
  if (meta === "ru") return "ru";
  return "";
}
// A whole book: each part (a file, a PDF page) on its own, weighed by its letters. A book that is a quarter
// Russian or more is Russian; else one with a third or more in Ukrainian or English is that, so a bilingual
// edition (Фоліо's «Пампушка / Boule de Suif»: French, then Ukrainian; Max 2026-12-18) comes in, while a French
// novel with a Ukrainian foreword does not. A book whose parts say too little goes by its start, as before.
const letters = (t) => (t.match(CYRILLIC) || []).length + (t.match(LATIN) || []).length + (t.match(OTHER_SCRIPT) || []).length;
function languageOfParts(parts, text, metaLang = "") {
  const by = {};
  let all = 0;
  for (const p of parts || []) {
    const n = letters(p);
    const lang = n >= MIN_LETTERS && languageOf(p, metaLang);
    if (!lang) continue;
    by[lang] = (by[lang] || 0) + n;
    all += n;
  }
  if (!all) return languageOf(text, metaLang);
  if ((by.ru || 0) >= all / 4) return "ru";
  const best = ["uk", "en"].sort((a, b) => (by[b] || 0) - (by[a] || 0))[0];
  if ((by[best] || 0) >= all / 3) return best;
  return Object.entries(by).sort((a, b) => b[1] - a[1])[0][0];
}
async function bookLanguage(name, buffer) {
  try {
    const { text, metaLang, parts } = /\.pdf$/i.test(name) ? await pdfSample(buffer) : await epubSample(buffer);
    return languageOfParts(parts, text, metaLang);
  } catch {
    return "";
  }
}

// true when the book reads as Russian; false when it does not or cannot be read at all.
async function isRussian(name, buffer) {
  try {
    const { text, metaLang } = /\.pdf$/i.test(name) ? await pdfSample(buffer) : await epubSample(buffer);
    return verdictFromText(text, metaLang);
  } catch {
    return false;
  }
}

module.exports = { isRussian, bookLanguage, languageOf, languageOfParts, verdictFromText, langFromText, epubSample, stripTags };

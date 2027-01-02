// Data for the Chytai web platform: the library (every reader's entries, by reader id), the public shelves and the
// book registry, kept in SQLite (db.js, DATA_DIR/web/chytai.db) and cached in memory, where editions,
// series and addresses are derived. The library was seeded once from web/seed/max.json (Books.md
// import) and web/seed/office.json (the paper books in Max's office); Books.md is not read again
// after that (Max, 2026-10-18). A library.json or shelves.json from before the database is imported
// on the first start and renamed to *.migrated.
const fs = require("fs");
const path = require("path");
const { open } = require("./db");
const { umbrella } = require("./wikidata");

const SEED = path.join(__dirname, "seed");
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

// Office books that match a library book under a different spelling (title-matching misses them).
const OFFICE_MATCHES = { 6: "bastiat-essays", 7: "гемінгвей-нічого-не-знає", 35: "deep-work", 44: "subtle-art-of-not-giving-a-fuck", 46: "andy-grove-one-on-ones" };
// Russian-only letters; «ье» (Ukrainian writes «ьє»: «12 стульев») and the initial «И.» (Ukrainian «І.»: «И. Ильф») too.
const RU = /[ыэъёЫЭЪЁ]|[ьЬ][еЕ]|(?<![\p{L}])И\./u; // these office books stay out of the profile until Max says otherwise
const FMT = (f) => (f === "аудіо" ? 2 : f === "e-book" ? 1 : 0); // print first, then e-book, then audio
const PICK = { "": 0, "є": 1, передзамовлення: 2, анонс: 3, немає: 4 }; // which edition stands for the work on a shelf

// Ukrainian national transliteration (КМУ 2010), so an address stays readable when copied: Cyrillic
// in a link turns into %D1%8F… (Max, 2026-10-19). Є, Ї, Й, Ю, Я start a word as ye, yi, y, yu, ya.
const LAT = { а: "a", б: "b", в: "v", г: "h", ґ: "g", д: "d", е: "e", є: "ie", ж: "zh", з: "z", и: "y", і: "i", ї: "i", й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ь: "", ю: "iu", я: "ia", ы: "y", э: "e", ъ: "", ё: "io" };
const FIRST = { є: "ye", ї: "yi", й: "y", ю: "yu", я: "ya" };
function translit(s) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const start = !/[\p{L}’'ʼ]/u.test(s[i - 1] || "");
    if (c === "з" && s[i + 1] === "г") (out += "zgh"), i++;
    else out += (start && FIRST[c]) || (LAT[c] ?? c);
  }
  return out;
}
const slugify = (s) =>
  translit(String(s).toLowerCase())
    .replace(/[łđøß]/g, (c) => ({ ł: "l", đ: "d", ø: "o", ß: "ss" })[c])
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[’'"«»“”ʼ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "book";
const OWNER = "owner"; // the reader id of the owner (Max): the only reader before accounts, so old rows are his
const SHELF_IMPORT = 10; // an import of this many books or more is one «shelf» line in the /community feed
// Books in Russian stay on the shelf of the reader who added them and nowhere else: not in search,
// author pages, feeds, picks or recommendations (Max, 2026-10-20: «не показувати книжки рос в пошуку.
// Навіть якщо хтось її додав. Тільки на сторінці цього читача»). The catalog's language word wins,
// otherwise the Russian-only letters ы э ъ ё in the title or the author, or, with no Ukrainian-only
// letter, a Russian ending: «Ненасильственное общение» has neither ы nor э.
const RU_ENDING = /(ое|ая|ые|ие)(?![\p{L}])|(?<![\p{L}])(и|что|как|это|лет|или)(?![\p{L}])/iu;
// Writers whose books here are in Russian whatever the letters say («Черновик», Sergei Lukyanenko: Max,
// 2026-10-23 «не хочу бачити цю русняву г в рекомендаціях»), in Cyrillic and Latin spellings.
const RU_AUTHOR = /лук[ья'’ʼ]{0,2}[яа]ненко|lukyanenko|lukianenko|пелев[иі]н|pelevin|акун[иі]н|akunin|донцова|dontsova|прилеп[иі]н|prilepin|лимонов|limonov|маринина|marinina|устинова|ustinova|перумов|perumov|головач[её]в|golovachev|дугин|dugin|стругацк|strugatsk|булыч[её]в|bulychev|bulychov|ефремов|yefremov|efremov|беляев|belyaev|beliaev|гончаров|goncharov|солженицын|solzhenitsyn|шукшин|shukshin|улицкая|ulitskaya|глуховск|glukhovsk|пикуль|pikul|роберт штильмарк/iu;
// A Cyrillic title with the author written the Russian way in Latin («Sergei», not «Serhii»).
const RU_LATIN_NAME = /^(arkady|arkadi|boris|sergei|sergey|aleksei|alexei|alexey|aleksey|dmitry|dmitri|nikolai|yevgeny|evgeny|vasily|vasiliy|mikhail|pyotr|fyodor|yuri|yury|grigory|alexandr)\b/i;
// Russian and Ukrainian word forms, for a Cyrillic title with none of і ї є ґ (Max, 2026-10-23: «прогнати
// через простий фільтр слів, типу кава або кофе»): langGuess() says "ru", "uk" or "" when it can't tell.
const WB = "(?<![\\p{L}])", WE = "(?![\\p{L}])";
const RU_WORDS = new RegExp(`${WB}(и|из|из-под|от|о|об|как|что|чтобы|это|кто|они|она|оно|его|её|ее|под|после|между|уже|ещё|еще|только|нет|жизнь|жизни|ведь|кофе|человек|человека|сквозь|вокруг|себя|себе|тебя|меня|трех|двух|две|сердца|где|когда|почему|зачем|путь|ночь|ночью|мечты|мечта|война)${WE}`, "iu");
const RU_FORMS = new RegExp(`(ость|ости|ние|ния|нию|ниями|ниях|ия|ии|ию|ией|иям|иях|ие|ью|ный|ная|ное|ные|ной|ных)${WE}|russian edition|\\p{L}сс\\p{L}|\\p{L}мм\\p{L}`, "iu");
const UK_WORDS = new RegExp(`${WB}(та|що|це|як|із|зі|від|під|або|чи|й|вже|ще|мій|моя|наш|людина|дитини|пригоди|казки)${WE}`, "iu");
const UK_FORMS = new RegExp(`[’'ʼ][яюєї]|ння|ття|сся|лля|ддя|жжя|ччя|шшя|ць|ця${WE}|цю${WE}`, "iu");
const langGuess = (title) => {
  const t = String(title || "");
  if (/[іїєґ]/i.test(t)) return "uk";
  const uk = UK_WORDS.test(t) || UK_FORMS.test(t);
  const ru = RU.test(t) || RU_WORDS.test(t) || RU_FORMS.test(t);
  return ru && !uk ? "ru" : uk && !ru ? "uk" : "";
};
// A shop's own language word is «українська» for everything it sells, so a publisher's book in English (Фоліо's
// «Homage to Catalonia», an English edition with an English description; Max 2026-10-30 took it for the Ukrainian
// translation) was shown as «Українською». A title with no Cyrillic whose description opens in Latin letters is
// in that language. A Latin title with a Ukrainian description («Aurora Borealis») stays Ukrainian.
const FOREIGN = [
  ["польська", /[ąęłńśźż]|\b(się|jest|który|oraz|polski\w*)\b/i],
  ["німецька", /\b(und|der|die|das|ist|nicht|ein|eine)\b/],
  ["італійська", /\b(della|degli|nel|che|sono|gli)\b/],
  ["іспанська", /[ñ¿¡]|\b(el|los|las|del|una|está)\b/],
  ["французька", /\b(le|les|est|des|une|dans|qui)\b/],
  ["турецька", /[şğı]/],
];
function shopLanguage(it) {
  const lang = it.language;
  if (!/^укр/i.test(lang || "") || /[а-яіїєґ]/i.test(it.title || "") || !/[a-z]/i.test(it.title || "")) return lang;
  const { ent } = require("./catalogs");
  const first = ent(String(it.blurb || "").replace(/<\/(p|div)>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")).split(/\n/).find((l) => l.trim()) || "";
  const latin = (first.match(/[a-zà-ÿąęłńśźżşğı]/gi) || []).length;
  if (latin < 20 || latin <= (first.match(/[а-яіїєґ]/gi) || []).length) return lang;
  return (FOREIGN.find(([, re]) => re.test(first)) || ["англійська"])[0];
}
// A title spelled alike in both languages («Шоша», «Жуй»): the ISBN tells. Russia prints with 978-5, Ukraine with
// 978-966 and 978-617; Soviet Ukrainian publishers had numbers of their own inside 5 (Наукова думка 5-12 …).
const SOVIET_UK = /^5(11|12|301|308|319|325|330|333|335)/;
const ruIsbn = (b) => {
  const all = [...(b?.isbns || []), b?.isbn || ""].map((i) => String(i).replace(/[^0-9X]/gi, "").replace(/^978(?=\d{9}[\dX]$)/i, "")).filter((i) => i.length === 10);
  return all.some((i) => i[0] === "5" && !SOVIET_UK.test(i)) && !all.some((i) => /^(966|617)/.test(i));
};
const isRussian = (b) => {
  const lang = String(b?.language || "").toLowerCase();
  // A Ukrainian translation of such a writer is a Ukrainian book; anything else of theirs is not.
  if (RU_AUTHOR.test(b?.author || "") && !/^(uk|укр)/.test(lang) && !/[іїєґ]/i.test(b?.title || "")) return true;
  // Google calls some Russian editions English («Impact Mapping: Как повысить …»): the title decides then.
  if (/^(en|англ)/.test(lang) && /[а-яё]/i.test(b?.title || "") && langGuess(b.title) === "ru") return true;
  if (lang) return /^(ru|рос)/.test(lang);
  if (/[а-яё]/i.test(b?.title || "") && !langGuess(b.title) && ruIsbn(b)) return true;
  const text = `${b?.title || ""} ${b?.author || ""}`;
  if (/[а-яё]/i.test(b?.title || "") && langGuess(b.title) === "ru") return true;
  if (/[а-яё]/i.test(b?.title || "") && !/[іїєґ]/i.test(b?.title || "") && RU_LATIN_NAME.test(String(b?.author || "").trim())) return true;
  return RU.test(text) || (!/[іїєґ]/i.test(text) && RU_ENDING.test(b?.title || ""));
};
// A reader's note as others see it, without what is written in Russian (Max 2026-11-23, after an import of 1,460
// books brought 2013–2019 reviews in Russian to the top of book pages: «не хочу показувати відгуки рос, навіть там де
// вони є»). The writer still sees the whole note on their own shelf. A note that is Russian as a whole keeps only
// its paragraphs in Ukrainian or in English (no hashtags, links or «review in Russian below»); another note loses only
// its paragraphs that are clearly Russian. Scores: Russian-only letters, words and endings against Ukrainian ones.
const NOTE_RU_WORDS = /(?<![\p{L}'’ʼ])(что|чтобы|это|этот|эта|эти|этого|этой|как|очень|когда|который|которая|которое|которые|только|если|его|её|ее|ещё|еще|был|была|было|были|всё|почему|потому|сейчас|тоже|хорошо|отлично|интересно|скучно|нравится|понравилась|понравился|понравилось|читать|прочитал|прочла|него|нее|неё|спасибо|вот|и|но|же)(?![\p{L}'’ʼ])/giu;
const NOTE_RU_ENDS = /\p{L}{2,}(ость|ости|остью|ие|ия|ии|ию|ием|ая|яя|ое|ые)(?![\p{L}'’ʼ])/giu;
const NOTE_UK_WORDS = /(?<![\p{L}'’ʼ])(що|це|як|дуже|коли|який|яка|яке|які|тільки|лише|якщо|ще|був|чому|тому|зараз|теж|добре|цікаво|книжку|себе|і|й|але|та)(?![\p{L}'’ʼ])/giu;
const hits = (s, re) => (s.match(re) || []).length;
const noteScore = (p) => {
  const t = p.toLowerCase();
  return { cyr: hits(t, /[а-яёіїєґ]/g), latin: hits(t.replace(/#\S+|https?:\/\/\S+/g, ""), /\p{Script=Latin}/gu), ru: hits(t, /[ыэъё]/g) + hits(t, NOTE_RU_WORDS) + hits(t, NOTE_RU_ENDS), uk: hits(t, /[іїєґ'’ʼ]/g) + hits(t, NOTE_UK_WORDS) };
};
const ruText = ({ cyr, latin, ru, uk }, loose) => cyr >= 4 && cyr >= latin && ((ru >= 2 && ru > uk * 2) || (loose && ru >= 1 && uk === 0));
const ABOUT_LANG = /\b(review|translation)\b[^\n]*\b(russian|english)\b|\b(russian|english)\b[^\n]*\b(below|follow)/i;
const ruNoteMemo = new Map();
// A label a chat put where the reader's words go («Recommended by AI», «Порада від ШІ»; @cooluck's 15 wished
// books, 2026-11-29, Max 2026-11-30): not a note. The MCP tools don't save it, others never see it, and the ones
// saved before were cleared once on 2026-11-30 (meta `fix:ai-notes`). Only a short note that is nothing but such a label.
const AI_WHO = String.raw`(?:an?\s+)?(?:ai|a\.i\.|ші|ii|штучн\p{L}*\s+інтелект\p{L}*|chat\s?gpt|gpt[\w.-]*|claude|клод\p{L}*|gemini|copilot|perplexity|llm|mcp|(?:ai\s+)?assistant|асистент\p{L}*|чат\p{L}*|notebooklm)`;
const AI_NOTE = new RegExp(String.raw`^(?:(?:recommended|suggested|recommendation|picked|chosen|added|selected|found)\s+(?:by|from|via|with|through)\s+${AI_WHO}|${AI_WHO}\s+(?:recommendation|recommended|suggestion|suggested|pick)|(?:рекомендовано|рекомендує|рекомендація|рекомендував\p{L}*|порада|порадив\p{L}*|радить|запропонував\p{L}*|запропоновано|додано|додав\p{L}*|знайдено|обрано)\s+(?:від\s+|через\s+|з\s+|у\s+|в\s+)?${AI_WHO}|(?:рекомендація|порада)\s+${AI_WHO})(?:\s*[\p{P}\p{S}].*)?$`, "iu");
const aiNote = (note) => {
  const t = String(note || "").trim().replace(/[\s.!:;,)]+$/u, "").replace(/^[\s(«"“]+|[»"”]+$/gu, "");
  return !!t && t.length <= 60 && AI_NOTE.test(t);
};
// Paragraphs indented with invisible characters (the Braille blank ⠀ and Hangul fillers, a habit from Goodreads and
// Instagram; Max 2026-12-29): Markdown keeps them as holes in the middle of a line. Such an indent starts a paragraph.
const BLANKS = "\\u2800\\u3164\\u115f\\u1160\\uffa0";
const HAS_BLANK = new RegExp(`[${BLANKS}]`);
const BLANK_INDENT = new RegExp(`\\s*\\n[^\\S\\n]*[${BLANKS}][${BLANKS}\\s]*`, "g");
const BLANK_RUN = new RegExp(`[^\\S\\n]*[${BLANKS}]+[^\\S\\n]*`, "g");
const tidyNote = (note) => (typeof note === "string" && HAS_BLANK.test(note) ? note.replace(BLANK_INDENT, "\n\n").replace(BLANK_RUN, " ").trim() : note);
const publicNote = (note) => {
  if (aiNote(note)) return "";
  if (!note || !/[ыэъё]|[а-я]{3}/i.test(note)) return note || "";
  if (ruNoteMemo.has(note)) return ruNoteMemo.get(note);
  const all = ruText(noteScore(note), true);
  const parts = String(note).split(/(\n\s*\n|\r?\n)/);
  const kept = [];
  for (let i = 0; i < parts.length; i += 2) {
    const p = parts[i];
    const sc = noteScore(p);
    const keep = all ? (sc.latin >= 20 && sc.cyr * 5 < sc.latin && !ABOUT_LANG.test(p)) || (sc.uk >= 2 && sc.uk > sc.ru) : !ruText(sc);
    if (keep) kept.push(p, parts[i + 1] || "");
  }
  const out = kept.join("").trim();
  if (ruNoteMemo.size > 20000) ruNoteMemo.clear();
  ruNoteMemo.set(note, out);
  return out;
};
// The entry with its note as others see it (the same object when nothing is left out).
// The private note («Для себе», `memo`) is the reader's alone and never goes out.
const publicEntry = (e) => {
  if (!e?.note && !e?.memo) return e;
  const { memo, ...rest } = e;
  const note = publicNote(e.note || "");
  return note === e.note && !memo ? e : { ...rest, note };
};
// Which original Haiku named is worth naming: not a Russian one (Max 2026-10-23: «не додаємо оригінал якщо він
// рос»), and not one in an ancient language or a script a reader here can't read or search («Πολιτεία», Max:
// «сумніваюсь щодо таких»). Only a title in Latin letters, in a living language.
const origShown = (r) => {
  const ok = r.kind === "translation" && !/^(ru|rus|russian|рос)/i.test(r.lang || "") && !/ancient|classical|old|medieval|middle|latin|^la$|^grc$/i.test(r.lang || "") && /\p{Script=Latin}/u.test(r.title || "") && !/[^\p{Script=Latin}\p{N}\p{P}\p{Zs}\p{S}\p{M}]/u.test(r.title || "");
  return { ...r, title: ok ? r.title : "", author: ok ? r.author : "" };
};
// Two titles in Cyrillic with no word in common are two books. Google Books gives some ISBNs another book's record
// (Marrs's «Пассажиры» got the cover, text and pages of «Блейд. Наследие», 2026-12-25). A title in another alphabet
// (a transliteration, a translation) says nothing. Words are compared by their first four letters.
const otherTitle = (a, b) => {
  const words = (t) => norm(t).split(" ").filter((w) => w.length >= 3 && /^[а-яіїєґыэъё]+$/.test(w)).map((w) => w.slice(0, 4));
  const [x, y] = [words(a), words(b)];
  if (!x.length || !y.length || y.some((w) => x.includes(w))) return false;
  const flat = (t) => norm(t).replace(/ /g, "");
  return !flat(a).includes(flat(b)) && !flat(b).includes(flat(a));
};
// The Google Books link on a reader's book names the record its details came from (…/about/<title>.html?…&id=…).
const wrongMemo = new Map();
const wrongGoogle = (b) => {
  const url = (b.links || []).find((l) => l.label === "Google Books")?.url || "";
  const m = /\/books\/about\/([^?]+?)\.html/.exec(url);
  if (!m) return "";
  const key = `${b.title}|${url}`;
  if (!wrongMemo.has(key)) {
    let name = "";
    try {
      name = decodeURIComponent(m[1]).replace(/_/g, " ");
    } catch {}
    if (wrongMemo.size > 20000) wrongMemo.clear();
    wrongMemo.set(key, otherTitle(b.title, name) ? /[?&]id=([\w-]+)/.exec(url)?.[1] || "?" : "");
  }
  return wrongMemo.get(key);
};
// A cover from Open Library, at its address or kept here (server.js keeps them: theirs take seconds to load).
// Such a cover is a guess the lookups may replace (enrich.js, readeat.js); `coverKept` tells a kept copy
// from a cover set since.
const OPEN_LIBRARY = /^https?:\/\/covers\.openlibrary\.org\//;
const fromOpenLibrary = (b) => !!b && (OPEN_LIBRARY.test(b.cover || "") || (OPEN_LIBRARY.test(b.coverFrom || "") && !!b.cover && b.cover === b.coverKept));
// The same cover at Open Library's address and kept here count as one.
const sameCover = (b, url) => url === b.cover || (!!url && url === b.coverFrom && b.cover === b.coverKept);
// A shop's text -> its cleaned description (fromShelfItem); emptied when it grows past the catalog's size.
const blurbs = new Map();
const blurbOf = (h) => {
  if (!h) return "";
  let b = blurbs.get(h);
  if (b === undefined) {
    if (blurbs.size > 50000) blurbs.clear();
    blurbs.set(h, (b = require("./catalogs").about(h)));
  }
  return b;
};
// КСД opens a description with bullets on the printing («• Подарункове видання, збільшений формат», «• Карта
// світу Дюни»): they go when a description is left after them (catalogs.ksdAbout does it for new records).
const ksdBlurb = (b) => {
  const rest = b.split(/\n+/).filter((l) => !/^\s*•/.test(l));
  return rest.join(" ").length > 80 ? rest.join("\n\n") : b;
};
// Letters search takes as one (Max 2026-10-30: «Проект Аве Марія» found nothing, the book is «Проєкт…»): the index
// keeps a folded copy of each title, and the query is folded before it is looked up.
const fold = (s) => String(s || "").replace(/є/g, "е").replace(/Є/g, "Е").replace(/ґ/g, "г").replace(/Ґ/g, "Г");
// A word as the search index keeps it: no accents, й is и, ї is і (unicode61, remove_diacritics 2).
const strip = (s) => String(s || "").normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFC");
// Ukrainian noun and adjective endings, longest first, for the other forms of a typed word (Store.forms).
const ENDINGS = ["ами", "ями", "ого", "ому", "ими", "ою", "ею", "ам", "ям", "ах", "ях", "ів", "ом", "ем", "ий", "ій", "ої", "их", "им", "ую", "юю", "а", "я", "о", "е", "и", "і", "ї", "у", "ю", "й", "ь", ""].map(strip);
const ENDING_SET = new Set(ENDINGS);
// A title's words without their endings, for linkTitles' other cases: «На схід від Едема» = «На схід від Едему».
// Capitals stay (a title is matched case by case), apostrophes are one; a stem keeps 3 letters at least.
const STEM_ENDS = ["ами", "ями", "ого", "ому", "ими", "ові", "еві", "ою", "ею", "єю", "ам", "ям", "ах", "ях", "ів", "ей", "ом", "ем", "ий", "ій", "ої", "их", "им", "ую", "юю", "а", "я", "о", "е", "є", "и", "і", "ї", "у", "ю", "й", "ь"];
const stemOf = (w) => {
  w = w.replace(/[’ʼ]/g, "'");
  const low = w.toLowerCase();
  const end = STEM_ENDS.find((e) => low.endsWith(e) && w.length - e.length >= 3);
  return end ? w.slice(0, -end.length) : w;
};
const stemKey = (words) => words.map(stemOf).join(" ");
// Whether text[at] starts a sentence: nothing before it but spaces, or a sentence's end.
// A title without its author before a colon: А-БА-БА-ГА-ЛА-МА-ГА's «Жадан: Динамо Харків» on MEGOGO Books is the
// «Динамо Харків» other shops sell (a reader, 2026-12-29: two pages of one book). Only that publisher's shelf:
// elsewhere such a start is the title itself («Джефф Безос: винайди і віднайди»).
const noAuthor = (it) => {
  const m = /^([^:]{3,40}):\s+(\S.*)$/.exec(it.title || "");
  if (!m) return it.title;
  const names = new Set(norm(it.author).split(" "));
  return norm(m[1]) && norm(m[1]).split(" ").every((w) => names.has(w)) ? m[2] : it.title;
};
// Every stem a word may have: «Цирцею» is «Цирц(ею)» or «Цирце(ю)».
const stemsOf = (w) => {
  w = w.replace(/[’ʼ]/g, "'");
  const low = w.toLowerCase();
  return [w, ...STEM_ENDS.filter((e) => low.endsWith(e) && w.length - e.length >= 3).map((e) => w.slice(0, -e.length))];
};
const sentenceStart = (text, at, first) => (first ? /(^|[.!?…]["»”)]?)\s*$/ : /[.!?…]["»”)]?\s*$/).test(text.slice(0, at));
// Latin look-alikes inside a Cyrillic word are Cyrillic: a reader's «Iлiада» (Latin I and i) is «Іліада» (Max, 2026-10-30).
const LOOK = { a: "а", c: "с", e: "е", i: "і", o: "о", p: "р", x: "х", y: "у" };
const cyrWord = (t) => (/[a-z]/.test(t) && /[а-яіїєґ]/.test(t) ? t.replace(/\S+/g, (w) => (/[а-яіїєґ]/.test(w) ? w.replace(/[aceiopxy]/g, (c) => LOOK[c]) : w)) : t);
// ґ is г and є is е when titles are compared: «Діти капітана Ґранта» (КСД) is a reader's «…Гранта» (Max, 2026-10-30).
const norm = (s) => fold(cyrWord(String(s || "").toLowerCase())).replace(/^(the|a)\s+/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// Ukrainian number words as digits, for comparing titles: «Дванадцять обручів» is «12 обручів», «Двадцять сім» 27
// (Max 2026-10-29). Applied to a norm()ed title, where «п'ять» is «п ять».
const NUMS = { нуль: 0, один: 1, одна: 1, одне: 1, два: 2, дві: 2, три: 3, чотири: 4, "п ять": 5, шість: 6, сім: 7, вісім: 8, "дев ять": 9, десять: 10, одинадцять: 11, дванадцять: 12, тринадцять: 13, чотирнадцять: 14, "п ятнадцять": 15, шістнадцять: 16, сімнадцять: 17, вісімнадцять: 18, "дев ятнадцять": 19, двадцять: 20, тридцять: 30, сорок: 40, "п ятдесят": 50, шістдесят: 60, сімдесят: 70, вісімдесят: 80, "дев яносто": 90, сто: 100 };
const NUM_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${Object.keys(NUMS).sort((a, b) => b.length - a.length).join("|")})(?: (${Object.keys(NUMS).filter((k) => NUMS[k] < 10 && NUMS[k] > 0).sort((a, b) => b.length - a.length).join("|")}))?(?![\\p{L}\\p{N}])`, "gu");
const digits = (t) => t.replace(NUM_RE, (_, a, b) => String(NUMS[a] + (b && NUMS[a] >= 20 && NUMS[a] % 10 === 0 && NUMS[a] < 100 ? NUMS[b] : 0)) + (b && !(NUMS[a] >= 20 && NUMS[a] % 10 === 0 && NUMS[a] < 100) ? ` ${NUMS[b]}` : ""));
const ntitle = (s) => digits(norm(s));
// Separators left at the end of a title: «Diary of Samuel Pepys -», «Назва:».
const DANGLING = /[\s\-‐‑–—:;,/|]+$/u;
// indexSearch(): rows per transaction, and the jobs' pause between them (ms) so the site's writes get the lock.
const SEARCH_BATCH = 500;
const SEARCH_PAUSE = 150;
const SEARCH_FULL_ABOVE = 3000; // more changed rows than this in one pass: the whole index is made anew instead
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const COLLECTED = /^(вибране|вибрані (твори|вірші|поезії|оповідання|новели|п.єси|листи|есе)|твори|зібрання творів|повне зібрання( творів)?)(?![а-яіїєґ'’])/i;
const EDITABLE = ["title", "author", "blurb", "cover", "language", "aliases", "genre", "published", "pages", "ebook"]; // pages: Max 2026-11-01; ebook: the book.ua item «Де взяти» shows
// A short name as typed in search: «DCC», «Л.О.Т.Р.» and «lotr» are one key.
const aliasKey = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
// The first letters of a name of three or more words, as readers shorten it: «Dungeon Crawler Carl» → dcc,
// «A Song of Ice and Fire» → asoiaf and soiaf, «The Lord of the Rings» → lotr and tlotr. The main title
// only («Dungeon Crawler Carl: …»).
function acronyms(name) {
  const words = String(name || "").split(/[.:(]\s/)[0].toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter((w) => /^\p{L}/u.test(w));
  const out = new Set();
  for (const ws of [words, /^(the|a)$/.test(words[0]) ? words.slice(1) : []]) if (ws.length >= 3 && ws.length <= 7) out.add(ws.map((w) => w[0]).join(""));
  return [...out];
}
// Our genres (pages.js GENRES) in a shop's shelf names («Фентезі», «Художня література», «Науково-популярна»)
// and in Open Library's English subjects; the specific ones first, «художня» last.
const SHOP_GENRES = [
  ["дитячі", /дитяч|для дітей|казк|children|juvenile/i],
  ["підліткові", /підлітк|young adult|teen/i],
  ["комікси", /комікс|манґ|манга|графічн|comic|graphic novel/i],
  ["фентезі", /фентез|фэнтез|fantasy/i],
  ["фантастика", /фантаст|антиутоп|science[ -]fiction|sci-fi|dystopia/i],
  ["жахи", /жах|horror/i],
  ["детективи", /детектив|detective|mystery/i],
  ["трилери", /трилер|thriller/i],
  ["любовні романи", /любовн|романтичн|romance/i],
  ["поезія", /поезі|вірш|poetry/i],
  ["гумор", /гумор|сатир|humou?r|satir/i],
  ["класика", /класик|classic/i],
  ["біографії", /біограф|мемуар|спогад|biograph|memoir/i],
  ["історія", /історі|історичн|\bhistory\b|historical/i],
  ["війна", /війн|військ|\bwar\b|military/i],
  ["психологія", /психолог|psycholog/i],
  ["філософія", /філософ|philosoph/i],
  ["мистецтво", /мистецтв|живопис|архітектур|фотограф|дизайн|\bart\b|painting|photograph|architecture/i],
  ["наука", /наука|науков|science(?!.*fiction)/i],
  ["здоров'я", /здоров|медицин|харчуван|\bhealth\b/i],
  ["подорожі", /подорож|травел|travel/i],
  ["саморозвиток", /саморозвит|мотивац|особистісн|self-help/i],
  ["бізнес", /бізнес|підприємни|стартап|business/i],
  ["менеджмент", /менеджмент|лідерств|management|leadership/i],
  ["гроші", /фінанс|гроші|інвест|finance|investing/i],
  ["розробка", /програмуван|programming|software/i],
  ["суспільство", /соціолог|політик|політолог|економік|суспільств|sociology|politics|economics/i],
  ["художня", /художн|проза|(?<!non-?)fiction|novels?\b/i],
];
const OUR_GENRES = new Set(SHOP_GENRES.map(([g]) => g).concat(["компанії", "продукт"]));
const genreMemo = new Map();
// Comic words for store.comicLike: in a title, series or shop category, and in a description.
const COMIC_WORDS = /комікс|манґ|манга|манхв|маньхуа|графічн(ий|а|ої) (роман|новел|версі|адаптаці)|comic|graphic novel/i;
const COMIC_BLURB = /комікс|манґ|манга|графічн\S* (роман|новел|адаптаці|версі)|мальован\S* версі/i;
const ourGenres = (names) => {
  const out = new Set();
  for (const n of names || []) {
    const k = String(n || "").toLowerCase().trim();
    if (!genreMemo.has(k)) genreMemo.set(k, OUR_GENRES.has(k) ? [k] : /нон-?фікшн|non-?fiction|документальн/i.test(k) ? SHOP_GENRES.filter(([g, re]) => g !== "художня" && re.test(k)).map(([g]) => g) : SHOP_GENRES.filter(([, re]) => re.test(k)).map(([g]) => g));
    for (const g of genreMemo.get(k)) out.add(g);
  }
  return [...out];
};
// The genres a book is shown under (Max, 2026-10-23: «може просто показувати два»): its first two of ours,
// «художня» only when nothing more specific; the owner's main genre («Редагувати») comes first.
const mainGenres = (tags) => {
  const ours = (tags || []).filter((t) => OUR_GENRES.has(t));
  const specific = ours.filter((t) => t !== "художня");
  return (specific.length ? specific : ours).slice(0, 2);
};
const isbnKey = (s) => String(s || "").replace(/[^0-9X]/gi, "");
const GENRE = /\s*[:.]\s*(казка|казки|роман|повість|повісті|оповідання|новели|п[’']єса|есеї|есей|поезії|вірші|збірка|нариси|спогади|мемуари|(осіннє|зимове|весняне|літнє|подарункове|ювілейне|ілюстроване|нове|повне|доповнене|колекційне)\s+видання)\s*$/iu;
// A note on the edition at the end of a title, which names a printing, not a book: «Дракула (2-ге видання)»,
// «Подолати минуле: глобальна історія України Подарункове видання», «Кобзар. Ювілейне видання».
const EDITION = /[\s:.,]*(?:[(\[]\s*)?(\d+-?[а-яі]{1,3}\s+(видання|вид\.?)|(осіннє|зимове|весняне|літнє|подарункове|ювілейне|ілюстроване|нове|повне|доповнене|виправлене|оновлене|колекційне|святкове|лімітоване|спеціальне|ексклюзивне|перше|друге|третє)(\s+(та|і|й)\s+(доповнене|виправлене|оновлене|перероблене))?\s+видання)\s*[)\]]?\s*$/iu;
// The name of the work a shop's title stands for: without a bracketed note («(м'яка обкладинка)»), a genre
// word or an edition note at its end. A bracket with a number or a volume word stays («(том 2)», «(1984)»),
// unless it is an edition («(2-ге видання)»); volumes never fold into one book.
// A shop's promo prefix is not part of the name either: «Акція (−10%): Пісня Ахілла» (Max, 2026-10-22).
// КСД sells a new jacket as a title: «Дюна + нова суперобкладинка», «Керрі + суперобкладинка» (Max, 2026-11-04).
const JACKET = /\s*\+\s*(нова\s+)?(супер|кіно)?обкладинк[аи]\s*$/iu;
const PROMO = /^\s*(акція|знижка|розпродаж|суперціна|спецціна)(?=[\s(:])[^:]{0,20}:\s*/iu;
const workName = (t) =>
  String(t || "")
    .replace(PROMO, "")
    .replace(JACKET, "")
    .replace(/\s*\(([^()]*)\)/g, (m, inner) => (/\d|том|книга|частина|част\./i.test(inner) && !/видання|вид\./i.test(inner) ? m : ""))
    .replace(GENRE, "")
    .replace(EDITION, "")
    .replace(GENRE, "")
    .trim();
// A volume of one work, as a shop names it: the volume word and number end the title, with no name of its
// own after them («Злет і падіння Третього Райху. Том 1», «… Том 1-2», «Війна і мир (у 4 томах)»). Such
// volumes fold into one book (Max, 2026-10-25: «ти її або прочитав або ні»); «Хроніки Амбера. Кн. 1:
// Дев’ять принців Амбера» has a name of its own, so it stays a book of a series. Returns the work's name or "".
const VOL_ORD = "перший|перша|другий|друга|третій|третя|четвертий|четверта|п[’']ятий|п[’']ята|шостий|шоста|сьомий|сьома|восьмий|восьма|дев[’']ятий|десятий";
const VOL_N = `(?:\\d+|[IVX]+\\b|${VOL_ORD})`;
const VOL_TAIL = new RegExp(`[\\s,.:;–—-]*[(\\[]?\\s*(?:(?:том|томи|т\\.|частина|vol\\.?|volume)\\s*${VOL_N}(?:\\s*(?:[-–—,]|і|та|й)\\s*${VOL_N})*|(?:у|в)\\s+\\d+(?:-?(?:х|ти|ох|ми))?\\s+(?:томах|т\\.|частинах))\\s*[)\\]]?\\s*$`, "iu");
// «Атлант розправив плечі. Частина друга. Або — Або» is a part of «Атлант розправив плечі»: the rest of the title
// starts with a volume word and number, a name of its own may follow.
const VOL_HEAD = new RegExp(`^[\\s,.:;–—-]*[(\\[]?\\s*(?:том|томи|т\\.|частина|ч\\.|книга|кн\\.|vol\\.?|volume|part)\\s*${VOL_N}(?![\\p{L}\\d])`, "iu");
const volTitle = (title, whole) => VOL_HEAD.test(String(title).slice(String(whole).length));
const volumeWork = (t) => {
  const s = String(t || "").replace(PROMO, "");
  if (!VOL_TAIL.test(s)) return "";
  const base = workName(s.replace(VOL_TAIL, "")).replace(/[\s,.:;–—-]+$/, "");
  return norm(base).length >= 4 ? base : "";
};
// More shapes of a volume (Max 2026-12-01, Плутарх's «Порівняльні життєписи. Перший том» stood apart from «Том 1»):
// the number before the word («Перший том», «1 том», «2-й том»), a number in words («Том три»), a dot after it
// («Потоп : роман : у 3 т. Т. 3.»), a range of books («Місто карликів. Кн. 1-2», «Волинь. Книга 1, 2»), «Part 1».
// A single «Книга N» is a series book, not a volume (see numberedDup). Workbooks («3 клас. 1 частина») stay apart.
// Behind meta `volumes:more` until the owner says yes on /admin/volumes.
const VOL_WORDS = "один|одна|два|дві|три|чотири|п[’']ять|шість|сім|вісім|дев[’']ять|десять";
const VOL_N2 = `(?:\\d+|[IVXІ]+(?![\\p{L}])|${VOL_ORD}|${VOL_WORDS})`;
const VOL_MORE = new RegExp(
  `[\\s,.:;–—-]*[(\\[]?\\s*(?:(?:\\d+(?:-?(?:й|ий|а|ша|га))?|${VOL_ORD})\\s+(?:том|частина)|(?:том|томи|т\\.|частина|vol\\.?|volume|part)\\s*${VOL_N2}(?:\\s*(?:[-–—,/]|і|та|й)\\s*${VOL_N2})*|(?:книга|книги|кн\\.)\\s*\\d+(?:\\s*[-–—]\\s*|,\\s+|\\s+(?:і|та|й)\\s+)\\d+)\\s*[)\\]]?\\s*\\.?\\s*$`,
  "iu"
);
const VOL_COUNT = /[\s,.:;–—-]*(?:у|в)\s+\d+(?:-?(?:х|ти|ох|ми))?\s+(?:томах|т\.?|кн\.?|книгах|частинах)\s*$/iu;
const WORKBOOK = /зошит|підручник|\bклас\b|буквар|прописи/iu;
const volumeWorkMore = (t) => {
  const s = String(t || "").replace(PROMO, "");
  if (WORKBOOK.test(s) || !VOL_MORE.test(s)) return "";
  const base = workName(s.replace(VOL_MORE, "").replace(VOL_COUNT, "").replace(/[\s,.:;–—-]+$/, "")).replace(/[\s,.:;–—-]+$/, "");
  return norm(base).length >= 4 ? base : "";
};
// «Трон зі скла. Книга 1» is a shop's name for «Трон зі скла» with its place in the series (Book.ua mostly): the same
// book, not a volume. Also «Повість про Ґендзі. Книга III» = «… Книга 3», «Через перевал. Том 21» = «… Книга 21».
// Returns { base, n } or null.
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
const NUM_TAIL = /[\s,.:;–—-]*[(\[]?\s*(?:книга|кн\.|том|т\.)\s*(\d+(?:[.,]5)?|[IVXІ]+(?![\p{L}]))\s*[)\]]?\s*\.?\s*$/iu;
const numberedDup = (t) => {
  const m = NUM_TAIL.exec(String(t || ""));
  if (!m) return null;
  const raw = m[1].toLowerCase().replace(/і/g, "i").replace(",", ".");
  const n = /^\d/.test(raw) ? raw : String(ROMAN[raw] || "");
  const base = String(t).slice(0, m.index).replace(/[\s,.:;–—-]+$/, "");
  return n && norm(base).length >= 4 ? { base, n } : null;
};
// The ISBNs a library book is known by: its own field, plus the Amazon /dp/<ISBN-10> links from Books.md.
const isbnsOf = (b) => [...(b.isbns || []), b.isbn || "", ...(b.links || []).map((l) => /amazon\.[a-z.]+\/(?:[^/]+\/)?dp\/([0-9X]{10})/i.exec(l.url || "")?.[1] || "")].map(isbnKey).filter((i) => i.length >= 10);

// Levenshtein distance, giving up once it is past max.
// A rough sound of a word, the same for «міллер» and «miller», «оруелл» and «orwell», «гемінгвей» and «hemingway»:
// Cyrillic is spelled out in Latin letters, Latin spellings that Ukrainian writes one way are folded (c/k,
// ph/f, w/v, y/i, g/h, au/o…), double letters become one. Only for search, never shown.
const SOUND = { а: "a", б: "b", в: "v", г: "h", ґ: "h", д: "d", е: "e", є: "ie", ж: "zh", з: "z", и: "i", і: "i", ї: "i", й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ь: "", ю: "iu", я: "ia", ы: "i", э: "e", ё: "io", ъ: "", "’": "", "'": "", ʼ: "" };
function soundOf(word) {
  const w = String(word).toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
  const latin = /[a-z]/.test(w) && !/[а-яіїєґ]/.test(w);
  let s = latin
    ? w
        .replace(/sch/g, "sh")
        .replace(/ph/g, "f")
        .replace(/ck/g, "k")
        .replace(/kh/g, "h")
        .replace(/th/g, "t")
        .replace(/ay|ai|ey/g, "ei")
        .replace(/au/g, "o")
        .replace(/oo/g, "u")
        .replace(/ee|ea|ie/g, "i")
        .replace(/([^aeiouy])e$/, "$1")
        .replace(/c(?=[eiy])/g, "s")
        .replace(/[cq]/g, "k")
        .replace(/x/g, "ks")
        .replace(/w/g, "v")
        .replace(/j/g, "dzh")
        .replace(/y/g, "i")
        .replace(/g/g, "h")
    : [...w].map((c) => SOUND[c] ?? c).join("");
  return s.replace(/[^a-z0-9]/g, "").replace(/(.)\1+/g, "$1");
}

function editDistance(a, b, max) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

// Do two author strings name the same person? Names are compared transliterated, so «Метт Рідлі» is
// Matt Ridley, and a typo or a different spelling («Khvylovy»/«Хвильовий») is allowed two letters.
// A side without a name cannot disagree.
const authorNames = (a) =>
  norm(a)
    .split(" ")
    .filter((w) => w.length >= 3)
    .map((w) => (/[а-яіїєґ]/.test(w) ? translit(w).replace(/[^a-z]/g, "") : w.normalize("NFKD").replace(/\p{M}/gu, "")));
function sameAuthor(a, b) {
  const mine = authorNames(a);
  const theirs = authorNames(b);
  if (!mine.length || !theirs.length) return true;
  return mine.some((m) => theirs.some((t) => m === t || (m.length >= 4 && t.length >= 4 && editDistance(m, t, 2) <= 2)));
}

// Whether a change of an entry is news with a date of its own in the feed: a new status, the first rating, the first
// review. Any other edit (paper copy, year, another rating, a reworded note) keeps the date (Max 2026-12-28).
function isNews(was, e) {
  if (e.status && e.status !== was.status) return true;
  if (e.rating != null && was.rating == null) return true;
  return !!publicNote(e.note || "").trim() && !publicNote(was.note || "").trim();
}

// Two entries for one work (one saved under an edition id): keep the fuller of each field.
const RANK = { read: 3, abandoned: 2.5, reading: 2, want: 1, "": 0 };
function mergeEntries(a, b) {
  const pick = (x, y) => (x !== "" && x != null ? x : y);
  return { ...b, ...a, status: (RANK[a.status] ?? 0) >= (RANK[b.status] ?? 0) ? a.status : b.status, rating: Math.max(a.rating ?? -1, b.rating ?? -1) < 0 ? null : Math.max(a.rating ?? 0, b.rating ?? 0), year: pick(a.year, b.year), note: (a.note || "").length >= (b.note || "").length ? a.note || "" : b.note, memo: [...new Set([a.memo, b.memo].filter(Boolean))].join("\n"), copy: pick(a.copy, b.copy), order: Math.min(a.order ?? 1e9, b.order ?? 1e9), ...(a.kids || b.kids ? { kids: true } : {}) };
}

// One series inside another of the same name (Wikidata's «Foundation Trilogy» inside «Foundation», a
// saga inside «The Witcher»): wikidata.seriesOf gives each work its smallest series, so the trilogy's books
// and the later volumes landed in two series and a reader's shelf showed Foundation as two rows (a reader,
// 2026-10-24). Such a series goes into the bigger one, each volume at its place there: qid -> { to, n: Map }.
// Only when every volume of the small one is in the big one and the names agree once «trilogy», «saga»,
// «series» are dropped, so Mistborn stays apart from the Cosmere.
function nestedSeries(series) {
  const core = (s) => norm(String(s || "").replace(/\b(the|series|saga|trilogy|cycle|sequence|universe|novels|books)\b|(серія|цикл|сага|трилогія|всесвіт)/giu, " "));
  const key = (m) => [m.en && norm(m.en), m.uk && norm(m.uk)].filter(Boolean);
  const out = new Map();
  const list = Object.entries(series);
  for (const [a, sa] of list) {
    let best = null;
    for (const [b, sb] of list) {
      if (a === b || sb.members.length <= sa.members.length) continue;
      const names = [sa.name, sa.uk].map(core).filter(Boolean);
      const bigNames = [sb.name, sb.uk].map(core).filter(Boolean);
      if (!names.some((x) => bigNames.some((y) => x === y || x.startsWith(`${y} `) || x.endsWith(` ${y}`)))) continue;
      const n = new Map();
      for (const m of sa.members) {
        const hit = sb.members.find((x) => key(x).some((k) => key(m).includes(k)));
        if (!hit) break;
        n.set(m.n, hit.n);
      }
      if (n.size === sa.members.length && (!best || sb.members.length > best.size)) best = { to: b, n, size: sb.members.length };
    }
    if (best) out.set(a, best);
  }
  return out;
}

const DROPPED = new Set(["balamutka-tom-1", "obman-nochi-nevirnist-knyha-2", "ty-ponad-use-knyha-2"]);
class Store {
  constructor(dataDir) {
    this.dir = dataDir;
    this.file = path.join(dataDir, "chytai.db");
    this.db = open(dataDir);
    this.seedBooks = readJson(path.join(SEED, "books.json"));
    this.readerV = new Map(); // importOld() on an empty database already writes entries (load() starts it again)
    this.importOld();
    this.load();
    this.loadShelves();
  }

  // ---- first start on the database: bring over the JSON files ----
  importOld() {
    const db = this.db;
    if (!db.get("library_imported")) {
      const file = path.join(this.dir, "library.json");
      let lib;
      try {
        lib = readJson(file);
      } catch {
        lib = this.seed();
      }
      db.tx(() => {
        for (const b of Object.values(lib.books || {})) db.prepare("INSERT OR REPLACE INTO books (id, data) VALUES (?, ?)").run(b.id, JSON.stringify(b));
        for (const [id, e] of Object.entries(lib.entries || {})) this.writeEntry(OWNER, id, e);
        for (const s of lib.subscriptions || []) db.prepare("INSERT OR IGNORE INTO subscriptions (reader, shelf) VALUES (?, ?)").run(OWNER, s);
        db.set("library_imported", new Date().toISOString());
      });
      if (fs.existsSync(file)) fs.renameSync(file, `${file}.migrated`);
    }
    // The shelves: the seed, or the newer copy a refresh wrote under dataDir before the database.
    const seedShelves = readJson(path.join(SEED, "shelves.json"));
    if (!db.get("baseline")) db.set("baseline", seedShelves.baseline || seedShelves.fetched);
    if (!db.get("shelves_imported")) {
      const file = path.join(this.dir, "shelves.json");
      let shelvesFile = seedShelves;
      try {
        const live = readJson(file);
        if (live.fetched >= seedShelves.fetched) shelvesFile = live;
      } catch {
        /* no refresh yet */
      }
      let seen = {};
      try {
        seen = readJson(path.join(this.dir, "catalog-seen.json"));
      } catch {
        /* every item counts as seen on the shelves' date */
      }
      this.saveShelves(shelvesFile.shelves, { fetched: shelvesFile.fetched, refreshedAt: shelvesFile.refreshedAt || "", seen });
      db.set("shelves_imported", new Date().toISOString());
      for (const f of ["shelves.json", "catalog-seen.json"]) if (fs.existsSync(path.join(this.dir, f))) fs.renameSync(path.join(this.dir, f), path.join(this.dir, `${f}.migrated`));
    }
  }

  get baseline() {
    return this.db.get("baseline");
  }

  // When each catalog item was first seen (for «нове»).
  seen() {
    return Object.fromEntries(this.db.prepare("SELECT id, first_seen FROM items").all().map((r) => [r.id, r.first_seen]));
  }

  // Write fresh shelves (the whole catalog of each source given; other shelves stay as they are).
  saveShelves(shelves, { fetched, refreshedAt = "", seen = {} }) {
    const db = this.db;
    const today = fetched || new Date().toISOString().slice(0, 10);
    db.tx(() => {
      for (const s of shelves) {
        const { items, ...meta } = s;
        db.prepare("INSERT INTO shelves (id, data, refreshed_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, refreshed_at = excluded.refreshed_at").run(s.id, JSON.stringify(meta), refreshedAt);
        db.prepare("CREATE TEMP TABLE IF NOT EXISTS keep (id TEXT PRIMARY KEY)").run();
        db.prepare("DELETE FROM keep").run();
        const up = db.prepare("INSERT INTO items (id, shelf, data, first_seen, last_seen, ord) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET shelf = excluded.shelf, data = excluded.data, last_seen = excluded.last_seen, ord = excluded.ord");
        items.forEach((it, i) => {
          const { href, editions, volumes, seen: _seen, ...data } = it; // derived on load
          up.run(it.id, s.id, JSON.stringify(data), seen[it.id] || today, today, i);
          db.prepare("INSERT OR IGNORE INTO keep (id) VALUES (?)").run(it.id);
        });
        db.prepare("DELETE FROM items WHERE shelf = ? AND id NOT IN (SELECT id FROM keep)").run(s.id);
      }
      db.set("fetched", today);
      if (refreshedAt) db.set("refreshed_at", refreshedAt);
    });
  }

  // Read the shelves back (at start and after every refresh) and rebuild everything derived.
  loadShelves() {
    const { SOURCES } = require("./catalogs");
    const order = SOURCES.map((s) => s.id);
    // A draft shelf is draft while its source says so (catalogs.js).
    const draft = new Set(SOURCES.filter((s) => s.draft).map((s) => s.id));
    // A shop that only adds to «Де взяти» (book.ua's e-books): no shelf of its own, no book pages of its own.
    const joinOnly = new Set(SOURCES.filter((s) => s.joinOnly).map((s) => s.id));
    const shelves = this.db
      .prepare("SELECT id, data FROM shelves")
      .all()
      .map((r) => ({ ...JSON.parse(r.data), draft: draft.has(r.id), joinOnly: joinOnly.has(r.id), items: [] }))
      .filter((s) => order.includes(s.id)) // a source that was removed (Standard Ebooks) leaves its rows behind, unseen
      .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const byId = new Map(shelves.map((s) => [s.id, s]));
    // Names saved before a catalog's entities were decoded («Neurosurgeon&#x27;s Journey») are decoded here.
    const { ent, isPromo, isLangAid, isBoardGame, isAdult, isBundle, publisherName } = require("./catalogs");
    // A shelf's name is its source's (a rename in catalogs.js shows at once, not at the shelf's next refresh).
    for (const s of shelves) s.name = SOURCES.find((x) => x.id === s.id)?.name || s.name;
    for (const r of this.db.prepare("SELECT shelf, data, first_seen FROM items ORDER BY shelf, ord").all()) {
      const it = JSON.parse(r.data);
      it.seen = r.first_seen; // newest first in a shelf's «Нове»
      if (isPromo(it.title) || isLangAid(it.title) || isBoardGame(it.title) || isAdult(it) || isBundle(it)) continue;
      for (const k of ["title", "altTitle", "author", "series", "translator", "publisher"]) if (typeof it[k] === "string" && it[k].includes("&")) it[k] = ent(it[k]);
      for (const k of ["edition", "publisher"]) if (it[k]) it[k] = publisherName(it[k]);
      if (r.shelf === "ababahalamaha") it.title = noAuthor(it);
      byId.get(r.shelf)?.items.push(it);
    }
    this.shelves = shelves;
    this.shelvesFetched = this.db.get("fetched") || "";
    this.shelvesRefreshedAt = this.db.get("refreshed_at") || "";
    this.shelfItems = new Map(); // item id -> { shelf, item }
    for (const s of this.shelves) for (const it of s.items) this.shelfItems.set(it.id, { shelf: s, item: it });
    this.linkEditions();
    this.migrateEntries();
    this.indexSlugs();
    this.pickCovers();
    this.linkTranslations();
    this.indexSearch();
    this.seedMerges();
    this.noteCatalogSize();
  }

  // How big the catalog is, for /admin (Max, 2026-10-25: «розмір нашого каталогу і темпи поповнення»):
  // books (works) and editions on the public shelves, the draft shelves apart, per shelf, and one snapshot
  // a day in meta `catalog:daily` (Kyiv date -> { works, items, draft }), the day's last load wins.
  catalogStats() {
    const pub = new Set();
    const draft = new Set();
    let items = 0;
    const shelves = this.shelves.map((s) => {
      const works = new Set(s.items.filter((it) => !this.hidden.has(it.id)).map((it) => this.canonical(it.id)));
      for (const w of works) (s.draft ? draft : pub).add(w);
      if (!s.draft) items += s.items.length;
      return { id: s.id, name: s.name, kind: s.kind, draft: !!s.draft, items: s.items.length, works: works.size };
    });
    for (const w of pub) draft.delete(w);
    let daily = {};
    try {
      daily = JSON.parse(this.db.get("catalog:daily") || "{}");
    } catch {
      /* start again */
    }
    return { works: pub.size, items, draft: draft.size, shelves, daily };
  }
  noteCatalogSize() {
    try {
      const { works, items, draft, daily } = this.catalogStats();
      const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
      const last = daily[day];
      if (last && last.works === works && last.items === items && last.draft === draft) return;
      daily[day] = { works, items, draft };
      const keep = Object.keys(daily).sort().slice(-400);
      this.db.set("catalog:daily", JSON.stringify(Object.fromEntries(keep.map((d) => [d, daily[d]]))));
    } catch (e) {
      console.error("catalog size:", e.message);
    }
  }

  // Merges written into matches.json «merges» ([keep, dup], ids or /book/ slugs) when the owner asks in
  // chat (Max, 2026-10-23: «залишимо одного Графа»): each pair goes into the owner's decisions once, as if
  // «Лишити цю» was pressed on /admin/dupes, so it can be undone there and an undo sticks.
  seedMerges() {
    let pairs = [];
    try {
      pairs = readJson(path.join(SEED, "matches.json")).merges || [];
    } catch {
      /* none */
    }
    let done;
    try {
      done = new Set(JSON.parse(this.db.get("merges:seeded") || "[]"));
    } catch {
      done = new Set();
    }
    const d = this.decisions();
    let changed = false;
    for (const [keep, dup] of pairs) {
      const key = `${keep}|${dup}`;
      if (done.has(key)) continue;
      const k = this.workId(keep);
      const x = this.workId(dup);
      if (!this.isWork(k) || !this.isWork(x)) continue; // not in the catalogs yet: tried again on the next load
      done.add(key);
      if (k === x || d.same.some(([a, b]) => a === k && b === x)) continue;
      d.same.push([k, x]);
      changed = true;
    }
    if (changed) {
      this.saveDecisions(d);
      this.indexSlugs();
      this.pickCovers();
    }
    // Hand edits asked in chat («Пригоди Шерлока Холмса» without «Том I», «Артур Конан Дойль»), matches.json
    // «edits» {slug: {title, author, …}}: put once into the owner's edits, as if made on /admin/book/:id.
    let edits = {};
    try {
      edits = readJson(path.join(SEED, "matches.json")).edits || {};
    } catch {
      /* none */
    }
    for (const [slug, fix] of Object.entries(edits)) {
      const key = `edit:${slug}:${JSON.stringify(fix)}`;
      if (done.has(key)) continue;
      const id = this.workId(slug);
      if (!this.isWork(id)) continue;
      done.add(key);
      this.editBook(id, { ...(this.edits()[id] || {}), ...fix });
    }
    this.db.set("merges:seeded", JSON.stringify([...done]));
  }

  // A book and its translation are two works, linked: each page points at the other, and having read
  // one counts for the other (Max, 2026-10-19: «якщо читав одну то автоматично і другу теж»). Linked
  // when one's original title is the other's title, or by hand in matches.json «translations».
  linkTranslations() {
    this._isRu = null;
    this._titles = null; // titleIndex() and workIndex() are rebuilt with the new shelves
    this._works = null;
    this.translations = new Map(); // work id -> Set of work ids
    // Every way of linking proposes a pair with its strength; the strongest are applied first, and an original
    // takes one Ukrainian book only (Max, 2026-10-25: «якщо вже є пара то інша книжка не може теж до неї парою
    // бути»), so a weaker guess (Haiku naming «The Adventures of Sherlock Holmes» for «Спілка рудих») drops out.
    // The owner's own pairs and the hand pairs in matches.json always stand.
    const proposed = [];
    let tier = 0;
    const link = (a, b) => proposed.push([a, b, tier]);
    const works = [...this.seedBooks, ...Object.values(this.lib.books), ...[...this.shelfItems.values()].filter(({ item }) => this.canonical(item.id) === item.id && !this.hidden.has(item.id)).map(({ item }) => item)];
    const byTitle = new Map();
    for (const w of works) if (norm(w.title).length >= 4) (byTitle.get(norm(w.title)) || byTitle.set(norm(w.title), []).get(norm(w.title))).push(w);
    tier = 3;
    // A book's original title is another book's title, by the same author: «Свобода» by Юнґер named «Freedom»
    // and took Franzen's, Несбьо's «Ніж» Hayward's «Knife» (Max, 2026-11-10). Names are compared across scripts,
    // and through Wikidata for a pen name or a name in another alphabet («Стівен Кінг» ~ Richard Bachman, 川口俊和).
    const { sameName } = require("./authors");
    const wd = JSON.parse(this.db.get("authors:wd") || "{}");
    const each = (a) => String(a || "").split(/\s*,\s*/).filter(Boolean);
    const byOne = (x, y) => sameName(x, { uk: y, en: y }) || (wd[x] && (wd[x].qid === wd[y]?.qid || sameName(y, wd[x]))) || (wd[y] && sameName(x, wd[y]));
    const sameHand = (a, b) => !a || !b || sameAuthor(a, b) || each(a).some((x) => each(b).some((y) => byOne(x, y)));
    for (const w of works) for (const o of byTitle.get(norm(w.altTitle)) || []) if (sameHand(w.authorOrig || w.author, o.author) || sameHand(w.author, o.author)) link(w.id, o.id); // the same work already shares one id
    // A title with no letters, the same on both sides, by one author in two alphabets: Orwell's «1984» and Орвелл's.
    for (const [t, list] of byTitle) if (!/\p{L}/u.test(t)) for (const w of list) for (const o of list) if (w.id < o.id && sameAuthor(w.author || "", o.author || "") && /[а-яіїєґ]/i.test(w.author || "") !== /[а-яіїєґ]/i.test(o.author || "")) link(w.id, o.id);
    // A foreign book's Ukrainian title from Wikidata (wikidata.js): a book of that title by the same author. The exact
    // title outranks a shop's original title («Шерлок. 1 сезон» says «The Adventures of Sherlock Holmes»).
    this.ukTitles = JSON.parse(this.db.get("wikidata:uk") || "{}");
    const names = (a) => norm(a).split(" ").filter((w) => w.length >= 3);
    // A catalog title with a subtitle («Розумний інвестор. Стратегія вартісного інвестування») counts by its main part.
    const byMain = new Map();
    for (const w of works) {
      const m = norm(String(w.title || "").split(/[.:]\s/)[0]);
      if (m.length >= 4 && m !== norm(w.title)) (byMain.get(m) || byMain.set(m, []).get(m)).push(w);
    }
    for (const [id, { uk, ukAuthor }] of Object.entries(this.ukTitles))
      for (const [t, list] of [[3.5, byTitle], [1.5, byMain]]) for (const o of list.get(norm(uk)) || []) if (names(o.author).some((n) => names(ukAuthor).includes(n))) (tier = t), link(id, o.id);
    // The original Haiku named for a reader's Ukrainian book: a work of that title by the same author.
    for (const [id, o] of this.aiOrigs())
      if (o.title) for (const [t, list] of [[2, byTitle], [1, byMain]]) for (const w of list.get(norm(o.title)) || []) if (names(w.author).some((n) => names(o.author).includes(n))) (tier = t), link(id, w.id);
    let pairs = [];
    let apart = [];
    try {
      ({ translations: pairs = [], different: apart = [] } = readJson(path.join(SEED, "matches.json")));
    } catch {
      /* none */
    }
    // Pairs said to be different books, by hand or by the owner, are never linked: «П’ять ночей із Фредді. Покручі»
    // took the place of Kingfisher's «The Twisted Ones» by the same English title (2026-11-10).
    const sid = (x) => this.canonical(this.slugs.get(x) || x);
    const no = new Set([...apart, ...this.decisions().different].flatMap(([a, b]) => [`${sid(a)}|${sid(b)}`, `${sid(b)}|${sid(a)}`]));
    tier = 4;
    for (const [a, b] of pairs) link(this.slugs.get(a) || a, this.slugs.get(b) || b);
    tier = 5;
    for (const [a, b] of this.decisions().translations) link(a, b); // the owner's pairs from /admin/dupes
    tier = 3;
    for (const [a, b] of this.crossPairs || []) link(a, b); // same ISBN, link or words across scripts (linkEditions)
    const titles = new Map(works.map((w) => [this.canonical(w.id), w.title]));
    const title = (id) => titles.get(id) || this.lib.books[id]?.title || "";
    const authorOf = new Map(works.filter((w) => this.canonical(w.id) === w.id).map((w) => [w.id, w.author])); // the work's own, not a merged English edition's
    // A title with no letters («1984») is on the side of its author's name: Орвелл's «1984» is a Ukrainian book,
    // not the original of «1984. Колгосп тварин» (Max, 2026-10-29; docs/decisions.md).
    const cyr = (id) => /[а-яіїєґ]/i.test(title(id)) || (!/\p{L}/u.test(title(id)) && /[а-яіїєґ]/i.test(authorOf.get(id) || this.lib.books[id]?.author || ""));
    // A Russian edition never takes the place (it showed «Бог мелочей» instead of «Бог дрібниць»).
    const russian = (id) => cyr(id) && isRussian(this.book(id, { edited: false, borrow: false }) || { title: title(id) });
    // Two books that look like one work may share an original: volumes («Атлант розправив плечі. Частина 1» and
    // «… Частина друга»), editions spelled apart («Пригоди Тома Сойєра» / «Соєра»), a box set. More than half of
    // the shorter main title's words (first four letters) must be in the other.
    const stems = (t) => new Set(norm(String(t).replace(/ґ/gi, "г").split(/[.:(]\s*/)[0]).split(" ").filter((w) => w.length >= 3).map((w) => w.slice(0, 4)));
    const alike = (x, y) => {
      const [a, b] = [stems(title(x)), stems(title(y))].sort((p, q) => p.size - q.size);
      // Titles of two words or more start alike too: «Нотатки про Шерлока Голмса» and «Справи Шерлока Голмса»
      // are other books than «Пригоди Шерлока Голмса» (Max, 2026-10-28: three «Українською» on one original).
      const first = (t) => [...stems(t)][0];
      if (a.size > 1 && first(title(x)) !== first(title(y))) return false;
      return a.size > 0 && (a.size > 1 || b.size === 1) && [...a].filter((w) => b.has(w)).length * 2 > a.size; // one word only against one word («Шерлок» is not «Пригоди Шерлока Холмса»)
    };
    const ADAPTED = /графічн|комікс|манґа|манга|адаптац|переказ|за мотивами/i;
    const adapted = new Set();
    for (const [id, a] of this.aiAnswers("notbooks")) if (ADAPTED.test(a.what || "")) adapted.add(this.canonical(id));
    for (const w of works) if (/графічн|комікс/i.test(w.title || "")) adapted.add(this.canonical(w.id));
    const folded = this.adaptLinks(); // a comic folded into its book is not that book
    for (const [id, a] of this.aiAnswers("adapt")) if (a.kind === "adaptation" && !folded[id]) adapted.add(this.canonical(id));
    const partners = new Map(); // id -> ids across the script line it is paired with
    const fits = (id, other) => [...(partners.get(id) || [])].every((p) => alike(p, other));
    this.pairLog = { kept: [], dropped: [] }; // for the owner's check, /admin/translations/check
    for (const [x, y, t] of proposed.sort((p, q) => q[2] - p[2])) {
      const a = x && this.canonical(x);
      const b = y && this.canonical(y);
      if (!a || !b || a === b || this.translations.get(a)?.has(b)) continue;
      if (t < 5 && no.has(`${a}|${b}`)) {
        this.pairLog.dropped.push([a, b, t]);
        continue;
      }
      const across = cyr(a) !== cyr(b) && !russian(a) && !russian(b);
      // Two Ukrainian books are not each other's translation («1984» and «1984. Колгосп тварин», Max 2026-10-29),
      // and a graphic novel or a retelling is not one either (Ларсене's «Дорога» after Маккарті, Max the same day).
      if (t < 4 && ((cyr(a) && cyr(b) && !russian(a) && !russian(b)) || adapted.has(a) || adapted.has(b))) {
        this.pairLog.dropped.push([a, b, t]);
        continue;
      }
      // Hand pairs (matches.json, tier 4, and the owner's, tier 5) stand: a second Ukrainian translation under its
      // own title, «Вовна» next to «Бункер. Ілюзія» for «Wool» (Max 2026-11-10: «це ж переклад»).
      if (across && t < 4 && !(fits(a, b) && fits(b, a))) {
        this.pairLog.dropped.push([a, b, t]);
        continue;
      }
      if (across) for (const [p, q] of [[a, b], [b, a]]) (partners.get(p) || partners.set(p, new Set()).get(p)).add(q);
      this.pairLog.kept.push([a, b, t]);
      for (const [p, q] of [[a, b], [b, a]]) (this.translations.get(p) || this.translations.set(p, new Set()).get(p)).add(q);
    }
    // An original with several Ukrainian pages that look like one book is most likely the same edition twice
    // («Пітер Пен» from two shops): dupes() offers them on /admin/dupes (Max, 2026-10-25: «залиш перевірку на майбутнє»).
    this.ukTwins = [...partners].filter(([id, ps]) => !cyr(id) && ps.size > 1).map(([, ps]) => [...ps].filter((p) => !russian(p))).filter((ps) => ps.length > 1);
    this.linkCycles();
    this.authors = require("./authors").build(this);
  }

  // A book's place in a series, for recommendations and the book page (Max, 2026-10-23: «ніхто не почне
  // рандомно читати шосту книгу з 8»). From Wikidata (wikidata.seriesOf, meta `wikidata:series`), a Goodreads
  // title «(Dungeon Crawler Carl, #4)» kept at import (`cycle` on the book), and the numbered volumes of a
  // shop's shelf (linkSeries). A translation is in its original's series at the same place.
  linkCycles() {
    const wd = JSON.parse(this.db.get("wikidata:series") || "{}");
    // Answers stored before wikidata.umbrella existed may still hold one; dropped here, not a week later.
    for (const [qid, s] of Object.entries(wd.series || {})) if (umbrella(qid, s.members.length)) delete wd.series[qid];
    for (const [id, b] of Object.entries(wd.books || {})) if (!wd.series[b.qid]) delete wd.books[id];
    this.cycles = new Map(); // work id -> { key, n }
    this.cycleInfo = new Map(); // key -> { name, uk, members: [{ n, en, uk }] } (members from Wikidata only)
    this.cycleIds = new Map(); // key -> [{ n, id }] by n
    this.aliasIdx = null;
    const set = (id, key, n) => {
      id = this.canonical(id);
      if (n > 0 && !this.cycles.has(id)) this.cycles.set(id, { key, n });
    };
    // Series set by hand, matches.json «series»: [{ name, uk, books: [ids or /book/ slugs, in order] }] (Max,
    // 2026-11-11: Hugh Howey's Wool, Shift, Dust; Goodreads called book 1 «Wool» and book 2 «Silo»). They win.
    let hand = [];
    try {
      hand = readJson(path.join(SEED, "matches.json")).series || [];
    } catch {
      /* none */
    }
    for (const h of hand) {
      const key = `hand:${norm(h.name)}`;
      this.cycleInfo.set(key, { name: h.name, uk: h.uk || "", members: [] });
      h.books.forEach((b, i) => {
        const id = this.workId(b);
        if (id) set(id, key, i + 1);
      });
    }
    const byName = new Map();
    for (const [qid, s] of Object.entries(wd.series || {})) {
      this.cycleInfo.set(qid, s);
      for (const name of [s.name, s.uk]) if (name) byName.set(norm(name), qid);
    }
    const into = nestedSeries(wd.series || {});
    for (const [id, { qid, n }] of Object.entries(wd.books || {})) {
      const m = into.get(qid);
      set(id, m ? m.to : qid, m ? m.n.get(n) || n : n);
    }
    for (const b of Object.values(this.lib.books)) {
      if (!b.cycle?.n) continue;
      // Goodreads names some series in Russian («Ринсвинд, Коэн и волшебники» on «Колір магії»): not on other books.
      if (/[ыэъё]/i.test(b.cycle.name) && !isRussian(b)) continue;
      const key = byName.get(norm(b.cycle.name)) || `goodreads:${norm(b.cycle.name)}`;
      if (!this.cycleInfo.has(key)) this.cycleInfo.set(key, { name: b.cycle.name, members: [] });
      set(b.id, key, b.cycle.n);
    }
    // A shop's numbered series that Wikidata knows by that name is that series when a volume's title has the
    // Wikidata title at its place («Експансія. Кн. 1. І прокинеться Левіафан»; Max 2026-11-10, The Expanse read
    // in English): one key, so book 9 read in English counts for the Ukrainian set too.
    const titled = (item, qid) => {
      const m = wd.series?.[qid]?.members.find((x) => x.n === item.volume);
      return !!m && [m.uk, m.en].some((t) => norm(t).length >= 4 && norm(item.title).includes(norm(t)));
    };
    for (const ser of new Set(this.series?.values() || [])) {
      const qid = byName.get(norm(ser.name));
      const nest = qid && ser.items.some(({ item }) => titled(item, qid)) && (into.get(qid) || { to: qid, n: new Map() });
      const key = nest ? nest.to : `shelf:${ser.head}`;
      for (const { item } of ser.items) if (!item.bundle) set(item.id, key, (nest && nest.n.get(item.volume)) || item.volume);
      if (!this.cycleInfo.has(key)) this.cycleInfo.set(key, { name: ser.name, members: [] });
    }
    for (const [id, c] of [...this.cycles]) if (!/[ыэъё]/i.test(this.cycleInfo.get(c.key)?.name || "")) for (const t of this.translations.get(id) || []) set(t, c.key, c.n);
    for (const [id, c] of this.cycles) (this.cycleIds.get(c.key) || this.cycleIds.set(c.key, []).get(c.key)).push({ n: c.n, id });
    // Of two books at one place (an original and its translation) the Ukrainian one comes first.
    const uk = (id) => (/[а-яіїєґ]/i.test(this.lib.books[id]?.title || this.shelfItems.get(id)?.item.title || "") ? 0 : 1);
    for (const list of this.cycleIds.values()) list.sort((a, b) => a.n - b.n || uk(a.id) - uk(b.id));
  }

  // The series key of a book, or "".
  cycleKey(id) {
    return this.cycles?.get(this.canonical(id))?.key || "";
  }

  // The book to recommend in place of this one: itself unless it is a later volume of a series, then the
  // series' first book, or null when we don't have the first one (nobody starts a series at book six).
  // For a reader who has some of it (`own`, canonical ids), the first volume they don't have yet, after the
  // last one they have read: who read book 9 has read 1 to 8 (Max, 2026-11-10, offered «Leviathan Wakes»
  // after the whole of The Expanse).
  seriesStart(id, own = null) {
    id = this.canonical(id);
    const c = this.cycles?.get(id);
    if (!c || (c.n === 1 && !own)) return id;
    const list = this.cycleIds.get(c.key);
    if (list[0].n !== 1) return null;
    if (!own) return list[0].id;
    const mine = list.filter((x) => own.has(x.id));
    const had = new Set(mine.map((x) => x.n));
    const read = Math.max(0, ...mine.filter((x) => own.get?.(x.id)?.status === "read").map((x) => x.n));
    return list.find((x) => x.n > read && !had.has(x.n))?.id || null;
  }

  // Has the reader read a later volume of this book's series (`mine` from inLibrary)? Then they have read this
  // one too (Max, 2026-11-10: the whole Expanse read, «Leviathan Wakes» in a list counted as unread).
  readLater(mine, id) {
    const c = this.cycles?.get(this.canonical(id));
    return !!c && this.cycleIds.get(c.key).some((x) => x.n > c.n && mine.get(x.id)?.status === "read");
  }

  // A book's series in short, for a reader's shelf (pages.libraryPage folds the volumes a reader has into
  // one row): { key, name, n, total } or null. `total` counts the volumes we know of, ours or Wikidata's.
  seriesOf(id) {
    const c = this.cycles?.get(this.canonical(id));
    if (!c) return null;
    const info = this.cycleInfo.get(c.key) || { name: "", members: [] };
    const ns = new Set([...info.members.map((m) => m.n), ...this.cycleIds.get(c.key).map((x) => x.n)]);
    const cyr = !!info.uk && /[а-яіїєґ]/i.test(this.book(id)?.title || "");
    return { key: c.key, name: (cyr && info.uk) || info.name, n: c.n, total: ns.size };
  }

  // «Уся серія» on the edit page (Max, 2026-10-23: the eight volumes of Dungeon Crawler Carl read in one
  // summer are one row on the shelf, not eight): the status, rating, year and copy go on every volume of
  // the series of `id`; the note stays on the book being edited. A volume we know only from Wikidata is
  // added as the reader's own book, in the series at its place, so the shelf shows the whole set.
  // Returns the ids of the books added, for the details pass.
  markSeries(reader, id, patch) {
    const c = this.cycleOf(id);
    if (!c) return [];
    const author = this.book(id)?.author || "";
    const added = [];
    const { note, memo, ...rest } = patch;
    const entries = this.entriesOf(reader);
    for (const v of c.items) {
      // The reader may have the volume as the original where we'd show the translation: their entry wins.
      let vid = (v.id && this.cycleIds.get(c.key).find((x) => x.n === v.n && entries[x.id])?.id) || v.id;
      if (!vid) {
        vid = this.addBook({ title: v.title, author, cover: "", links: [], cycle: { name: c.name, n: v.n } }).id;
        added.push(vid);
      }
      this.setEntry(reader, vid, this.canonical(vid) === this.canonical(id) ? patch : rest);
    }
    if (added.length) this.linkCycles();
    return added;
  }

  removeSeries(reader, id) {
    const c = this.cycleOf(id);
    for (const v of c?.items || []) if (v.id && this.entry(reader, v.id)) this.removeEntry(reader, v.id);
  }

  // For the book page: the series and every volume of it we know of, in order, with our page when we have one.
  cycleOf(id) {
    const c = this.cycles?.get(this.canonical(id));
    if (!c) return null;
    const info = this.cycleInfo.get(c.key) || { name: "", members: [] };
    // A volume we don't have is named in the language of the book the page is about; of two we have at one
    // place (a Ukrainian shop's set and the English books, one series since 2026-11-10), the one in that language.
    const cyr = /[а-яіїєґ]/i.test(this.book(id)?.title || "");
    const ours = new Map();
    // A Russian edition is no volume to go to, but on its own page (2026-12-25).
    for (const x of this.cycleIds.get(c.key).filter((x) => x.id === this.canonical(id) || !this.isRu(x.id))) if (!ours.has(x.n) || (/[а-яіїєґ]/i.test(this.book(ours.get(x.n))?.title || "") !== cyr && /[а-яіїєґ]/i.test(this.book(x.id)?.title || "") === cyr)) ours.set(x.n, x.id);
    const ns = [...new Set([...info.members.map((m) => m.n), ...ours.keys()])].sort((a, b) => a - b);
    const items = ns.map((n) => {
      const id = ours.get(n);
      const b = id && this.book(id);
      const m = info.members.find((x) => x.n === n);
      return { n, title: b?.title || (cyr ? m?.uk || m?.en : m?.en || m?.uk) || "", href: b?.href || "", id: b?.id || "" };
    });
    return { key: c.key, name: (cyr && info.uk) || info.name, n: c.n, items: items.filter((x) => x.title) };
  }

  // Titles of known books mentioned in a note become links (Max, 2026-10-19: «Див також Circe» ->
  // /book/tsyrtseia, whose original title is Circe). Library books by title or original title; catalog
  // books by original title, or by a title of two words or more and 12+ letters, so a common word
  // («Дім», «Free») never links. Case-sensitive, whole words; the book's own title and text already
  // inside a link are left alone. A one-word title at a sentence's start links only in quotes: its capital says
  // nothing there (Max 2026-12-15, «Звичайна історія …» linked the book «Звичайна»). A Cyrillic title of 2–8 words
  // also links in another case («На схід від Едема» → «На схід від Едему», Max 2026-12-15): each word's ending off
  // (`stemKey`), the same capitals; a title of two words only in quotes («Абрикосової книгарні»).
  titleIndex() {
    if (this._titles) return this._titles;
    const map = new Map(); // title -> id, the library first
    const ok = (t, strict) => {
      t = String(t || "").trim();
      if (t.length < 4 || /^[\d\s.]+$/.test(t)) return false;
      const words = t.split(/\s+/).length;
      return strict ? words >= 2 && t.length >= 12 : words >= 2 || t.length >= 5;
    };
    const put = (t, id) => !map.has(t) && map.set(t, this.canonical(id));
    for (const b of [...this.seedBooks, ...Object.values(this.lib.books)]) for (const t of [b.title, b.altTitle]) if (ok(t)) put(t.trim(), b.id);
    for (const { shelf, item } of this.shelfItems.values()) {
      if (shelf.draft || this.hidden.has(item.id)) continue;
      if (ok(item.altTitle)) put(item.altTitle.trim(), item.id);
      if (ok(item.title, true)) put(item.title.trim(), item.id);
    }
    const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const titles = [...map.keys()].sort((a, b) => b.length - a.length);
    const re = titles.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${titles.map(esc).join("|")})(?![\\p{L}\\p{N}])`, "gu") : null;
    const stems = new Map(); // stemKey of a Cyrillic title of 2–8 words -> id
    for (const [t, id] of map) {
      const words = t.split(/\s+/);
      if (words.length < 2 || words.length > 8 || !/[а-яіїєґ]/i.test(t) || !words.every((w) => /^[\p{L}'’ʼ-]+$/u.test(w))) continue;
      const k = stemKey(words);
      if (!stems.has(k)) stems.set(k, id);
    }
    const firsts = new Set([...stems.keys()].map((k) => k.split(" ")[0]));
    const singles = new Map(); // a stem of a one-word Cyrillic title -> [{ id, names: the surname's stems }]
    const single = (b) => {
      const t = String(b.title || "").trim();
      const surname = String(b.author || "").split(",")[0].trim().split(/\s+/).pop();
      if (!/^\p{Lu}[\p{L}'’ʼ-]{3,}$/u.test(t) || !/[а-яіїєґ]/i.test(t) || !/^[\p{L}'’ʼ-]{3,}$/u.test(surname)) return;
      const x = { id: this.canonical(b.id), names: new Set(stemsOf(surname)) };
      for (const k of stemsOf(t)) {
        const l = singles.get(k) || singles.set(k, []).get(k);
        const had = l.find((y) => y.id === x.id); // its editions spell the author in their own ways (Miller, Міллер)
        if (had) for (const n of x.names) had.names.add(n);
        else l.push(x);
      }
    };
    for (const b of [...this.seedBooks, ...Object.values(this.lib.books)]) single(b);
    for (const { shelf, item } of this.shelfItems.values()) if (!shelf.draft && !this.hidden.has(item.id)) single(item);
    return (this._titles = { map, re, stems, firsts, singles });
  }

  // Markdown with the titles it mentions linked to their pages.
  linkTitles(md, selfId) {
    const { map, re } = this.titleIndex();
    if (!md || !re) return md || "";
    const self = selfId && this.canonical(selfId);
    // Leave existing links and bare URLs as they are.
    return md
      .split(/(\[[^\]]*\]\([^)]*\)|https?:\/\/\S+)/)
      .map((part, i) => (i % 2 ? part : part.replace(re, (t, _, at) => (map.get(t) === self || this.isRu(map.get(t)) || (!/\s/.test(t) && sentenceStart(part, at, i === 0)) ? t : `[${t}](${this.href(map.get(t))})`))))
      .join("")
      .split(/(\[[^\]]*\]\([^)]*\)|https?:\/\/\S+)/)
      .map((part, i) => (i % 2 ? part : this.linkForms(part, self)))
      .join("");
  }

  // linkTitles' second pass: titles in another case, by runs of words that only spaces part.
  linkForms(text, self) {
    const { stems, firsts, singles } = this.titleIndex();
    if (!(stems.size || singles.size) || !/[а-яіїєґ]/i.test(text)) return text;
    const words = [...text.matchAll(/[\p{L}'’ʼ-]+/gu)];
    const st = words.map((w) => stemOf(w[0]));
    // joined[j]: only spaces between word j and the next
    const joined = words.map((w, j) => j + 1 < words.length && /^\s+$/.test(text.slice(w.index + w[0].length, words[j + 1].index)));
    // A one-word title only with its author's surname in the next three words («Цирцею Мадлен Міллер», Max 2026-12-29).
    const alone = (i) => {
      if (!/^\p{Lu}/u.test(words[i][0])) return null;
      const found = stemsOf(words[i][0]).flatMap((k) => singles.get(k) || []);
      if (!found.length) return null;
      for (let j = i + 1; j <= i + 3 && j < words.length; j++) {
        const gap = text.slice(words[j - 1].index + words[j - 1][0].length, words[j].index);
        if (!(j === i + 1 ? /^["»”“]?\s+$/ : /^\s+$/).test(gap)) return null;
        if (!/^\p{Lu}/u.test(words[j][0])) return null; // «про Гамлета чи Шекспіра» is not the book
        const hit = found.find((x) => stemsOf(words[j][0]).some((k) => x.names.has(k)));
        if (hit) return hit.id;
      }
      return null;
    };
    let out = "", last = 0;
    for (let i = 0; i < words.length; i++) {
      const one = alone(i);
      if (one && one !== self && !this.isRu(one)) {
        const end = words[i].index + words[i][0].length;
        out += text.slice(last, words[i].index) + `[${words[i][0]}](${this.href(one)})`;
        last = end;
        continue;
      }
      if (!firsts.has(st[i])) continue;
      let max = 1;
      while (max < 8 && i + max < words.length && joined[i + max - 1]) max++;
      for (let n = max; n >= 2; n--) {
        const id = stems.get(st.slice(i, i + n).join(" "));
        const end = words[i + n - 1].index + words[i + n - 1][0].length;
        // Two words only in quotes: «Прості слова …» is not «Простими словами», «Тріумфальну арку» is the arch.
        if (!id || id === self || this.isRu(id) || (n === 2 && !(/["«“„]/.test(text[words[i].index - 1] || "") && /["»”“]/.test(text[end] || "")))) continue;
        out += text.slice(last, words[i].index) + `[${text.slice(words[i].index, end)}](${this.href(id)})`;
        last = end;
        i += n - 1;
        break;
      }
    }
    return out + text.slice(last);
  }

  // isRussian() by id, kept for a minute: book() builds the whole record, and a page asks about the same ids many times.
  isRu(id) {
    if (!this._isRu || Date.now() - this._isRu.at > 60 * 1000) this._isRu = { at: Date.now(), ids: new Map() };
    const c = this.canonical(id);
    if (!this._isRu.ids.has(c)) this._isRu.ids.set(c, isRussian(this.book(c, { borrow: false })));
    return this._isRu.ids.get(c);
  }

  // The other-language versions of a work: [{ id, title, href }]. A Russian edition is named only on another one's page.
  translationsOf(id) {
    const ids = [...(this.translations?.get(this.canonical(id)) || [])];
    return (ids.some((t) => this.isRu(t)) && !this.isRu(id) ? ids.filter((t) => !this.isRu(t)) : ids).map((t) => this.book(t)).filter(Boolean).map((b) => ({ id: b.id, title: b.title, author: b.author, href: this.href(b.id), cover: b.cover || "" }));
  }

  // The Ukrainian book a Russian edition is a page of («Цветы для Элджернона» -> «Квіти для Елджернона»): others see it
  // instead (2026-12-25). Pairs by hand: matches.json «translations» [uk, ru]. null when we know none.
  ukTwin(id) {
    for (const t of this.translations?.get(this.canonical(id)) || []) {
      const b = this.book(t);
      if (b && /[а-яіїєґ]/i.test(b.title || "") && !isRussian(b)) return b;
    }
    return null;
  }

  // Works a reader said something about (an entry readersOf() would show, on the work or a translation): the
  // book pages worth Google's index (Max 2026-12-01: Google dropped the whole /book/ section on 2026-11-09, when
  // 80% of its pages were a shop's blurb and nothing of ours). A minute's cache: the sitemap and every book page ask.
  withReaders() {
    if (this._withReaders && Date.now() - this._withReaders.at < 60 * 1000) return this._withReaders.ids;
    const ids = new Set();
    for (const entries of this.entries.values())
      for (const [id, e] of Object.entries(entries)) {
        if (e.status === "abandoned" && e.rating == null && !e.note) continue;
        const c = this.canonical(id);
        ids.add(c);
        for (const t of this.translations?.get(c) || []) ids.add(this.canonical(t));
      }
    this._withReaders = { at: Date.now(), ids };
    return ids;
  }

  // The reader's entry for a work, or, failing that, for one of its translations ({ ...entry, via }).
  sharedEntry(reader, id) {
    const own = this.entry(reader, id);
    if (own) return own;
    for (const t of this.translations?.get(this.canonical(id)) || []) {
      const e = this.entriesOf(reader)[t];
      if (e) return { ...e, via: { id: t, title: this.book(t)?.title || t, href: this.href(t) } };
    }
    return null;
  }

  // Book id -> the readers with an entry for it ([reader, their place]), kept until an entry changes: readersOf() asked
  // every reader for every card, and a publisher's page of 1500 books took 0.8 s with 300 readers (2026-12-27).
  havers() {
    const had = this._havers;
    if (had && had.entries === this.entries && had.v === this.entriesV && Date.now() - had.at < 5 * 60 * 1000) return had.by;
    const by = new Map();
    let place = 0;
    for (const [reader, entries] of this.entries) {
      const row = [reader, place++];
      for (const id of Object.keys(entries)) by.has(id) ? by.get(id).push(row) : by.set(id, [row]);
    }
    this._havers = { entries: this.entries, v: this.entriesV, at: Date.now(), by };
    return by;
  }

  // Every reader who has the work (or a translation of it): [{ reader, entry }], fullest first.
  // «Покинуто» is left out: it is the reader's own, not a word about the book to others; unless the reader
  // rated it or wrote a note (Max, 2026-10-26: then it is a word about the book). With `all`, every one.
  readersOf(id, { all = false } = {}) {
    const out = [];
    const having = this.havers();
    const c = this.canonical(id);
    const ids = [c, ...(this.translations?.get(c) || [])].filter((x) => having.has(x));
    if (!ids.length) return out;
    // Several ids: the readers in their usual order, each once.
    const who = ids.length === 1 ? having.get(ids[0]) : [...new Set(ids.flatMap((x) => having.get(x)))].sort((a, b) => a[1] - b[1]);
    for (const [reader] of who) {
      const e = publicEntry(this.sharedEntry(reader, id));
      if (e && (all || e.status !== "abandoned" || e.rating != null || e.note)) out.push({ reader, entry: e });
    }
    return out.sort((a, b) => (b.entry.note?.length || 0) - (a.entry.note?.length || 0) || (b.entry.rating ?? -1) - (a.entry.rating ?? -1));
  }

  // Works that look like one book twice (Max, 2026-10-21: «давай ще шукати дублі»): the same author's
  // surname and the same main title (before a colon, a dot or a bracket), yet two pages. For the owner
  // to look over on /admin/dupes; pairs listed in matches.json as different are left out.
  dupes() {
    let different = [];
    try {
      different = readJson(path.join(SEED, "matches.json")).different || [];
    } catch {}
    const no = new Set([...different, ...this.decisions().different].map((p) => p.join("|")));
    // The main title is what stands before a colon or a sentence dot; a tail with a number (a volume,
    // a part, «Vol. 2») is left alone, since volumes are different books.
    const main = (t) => {
      const [head, ...tail] = String(t || "").replace(GENRE, "").replace(/\s*\([^()]*\)/g, "").split(/:|\.\s/);
      return /\d/.test(tail.join(" ")) ? "" : norm(head);
    };
    // The first author's surname: «Erik Brynjolfsson, Andrew McAfee» and «Erik Brynjolfsson» are one.
    const surname = (a) => {
      const ws = norm(String(a || "").split(/\s+and\s+|\s*[,&;]\s*/)[0]).split(" ").filter((w) => w.length >= 3);
      return ws.length ? ws[ws.length - 1] : "";
    };
    const works = [...this.seedBooks, ...Object.values(this.lib.books).filter((b) => !this.seedBooks.some((s) => s.id === b.id)), ...[...this.shelfItems.values()].filter(({ item }) => this.canonical(item.id) === item.id && !this.hidden.has(item.id)).map(({ item }) => item)];
    const groups = new Map();
    for (const w of works) {
      const t = main(w.title);
      const a = surname(w.author);
      if (!a || t.length < 4 || w.bundle || this.canonical(w.id) !== w.id) continue;
      const key = `${a}|${t}`;
      (groups.get(key) || groups.set(key, new Map()).get(key)).set(this.canonical(w.id), w);
    }
    const out = [];
    for (const g of groups.values()) {
      const ids = [...g.keys()];
      if (ids.length < 2) continue;
      // A translation pair (linked already) is one work in two languages, not a duplicate.
      if (ids.length === 2 && this.translations?.get(ids[0])?.has(ids[1])) continue;
      if (ids.length === 2 && (no.has(`${ids[0]}|${ids[1]}`) || no.has(`${ids[1]}|${ids[0]}`))) continue;
      out.push(
        ids.map((id) => {
          const b = this.book(id);
          const si = this.shelfItems.get(id);
          return { id, title: b?.title || g.get(id).title, author: b?.author || "", href: this.href(id), source: this.lib.books[id]?.source || (si ? si.shelf.name : "books.md"), readers: this.readersOf(id).length, editions: (this.editions.get(id) || []).length };
        })
      );
    }
    // Several Ukrainian pages under one original (linkTranslations): unless the owner said they differ.
    const listed = new Set(out.flat().map((x) => x.id));
    for (const ids of this.ukTwins || []) {
      if (ids.every((id) => listed.has(id))) continue;
      if (ids.some((a) => ids.some((b) => a !== b && no.has(`${a}|${b}`)))) continue;
      if (ids.some((id) => this.shelfItems.get(id)?.item.bundle)) continue;
      out.push(
        ids.map((id) => {
          const b = this.book(id);
          const si = this.shelfItems.get(id);
          return { id, title: b?.title || id, author: b?.author || "", href: this.href(id), source: this.lib.books[id]?.source || (si ? si.shelf.name : "books.md"), readers: this.readersOf(id).length, editions: (this.editions.get(id) || []).length };
        })
      );
    }
    return out.sort((a, b) => b.reduce((n, x) => n + x.readers, 0) - a.reduce((n, x) => n + x.readers, 0));
  }

  // ---- canonical URLs ----
  // Every work has one address, /book/<slug>, built from its title (the Books.md ids already are
  // such slugs); an edition id or an old address redirects there. A slug, once given, is kept in the
  // database and stays with its work, so a new shelf never moves an existing book's address.
  indexSlugs() {
    this.slugs = new Map(); // slug -> id
    this.slugOf = new Map(); // id -> slug
    // Cyrillic slugs given before 2026-10-19 stay as old addresses that redirect to the Latin one.
    const latin = (slug) => /^[\x00-\x7f]*$/.test(slug);
    for (const r of this.db.prepare("SELECT slug, id FROM slugs").all()) {
      this.slugs.set(r.slug, r.id);
      if (!this.slugOf.has(r.id) || latin(r.slug)) this.slugOf.set(r.id, r.slug); // the newest Latin slug is the address
    }
    const add = this.db.prepare("INSERT OR IGNORE INTO slugs (slug, id) VALUES (?, ?)");
    const move = this.db.prepare("INSERT OR REPLACE INTO slugs (slug, id) VALUES (?, ?)");
    this.db.exec("BEGIN");
    const take = (id, title, author, raw = title) => {
      const had = this.slugOf.get(id);
      // An address given from a title with an edition note («drakula-2-he-vydannia») moves to the work's
      // name when that address is free; the old one stays in the table and redirects.
      // An edition already in this work may hold that address («1984. Колгосп тварин» by Stone while КСД's
      // «Ексклюзивне видання» leads, Max 2026-11-01): it is the work's own, see ours below.
      const ours = (s) => !this.slugs.has(s) || this.slugs.get(s) === id || (this.canonical(this.slugs.get(s)) === id && !own.has(this.slugs.get(s)));
      const stale = had && latin(had) && raw !== title && had.startsWith(slugify(raw)) && ours(slugify(title));
      // An address held by an edition that is now part of this work is the work's own («1984-orvell», not
      // «1984-orvell-2», Max 2026-10-29); the «-2» one it had stays and redirects.
      // A reader's book keeps the address of its own id even while it is merged into another work: it may part again
      // (Orwell's «1984» had lent «1984» to Орвелл's, 2026-10-29).
      let slug = slugify(title);
      const surname = (author || "").split(/[,\s]+/).filter(Boolean).pop();
      const last = surname ? slugify(surname) : ""; // slugify("") is "book": «tyhrolovy-book»
      if (!ours(slug) && last) slug = `${slug}-${last}`;
      while (!ours(slug)) slug += "-2";
      if (had && latin(had) && !stale && !(had !== slug && /-2$/.test(had) && had.startsWith(slug))) return;
      this.slugs.set(slug, id);
      this.slugOf.set(id, slug);
      move.run(slug, id);
    };
    const own = new Set([...this.seedBooks.map((b) => b.id), ...Object.keys(this.lib.books)]);
    // Give back a Books.md book its own address that another work took over (see ours above); they take theirs first.
    for (const { id } of this.seedBooks) {
      const s = slugify(id);
      const holder = this.slugs.get(s);
      if (!holder || holder === id || own.has(holder) || this.canonical(id) !== id) continue;
      if (this.slugOf.get(holder) === s) this.slugOf.delete(holder);
      this.slugs.set(s, id);
      this.slugOf.set(id, s);
      move.run(s, id);
    }
    for (const b of this.seedBooks) take(b.id, b.id, "");
    for (const b of Object.values(this.lib.books)) take(b.id, b.id, "");
    for (const { item } of this.shelfItems.values()) if (this.canonical(item.id) === item.id) take(item.id, this.volWork.get(item.id) || workName(item.title) || item.title, item.author, item.title);
    // Every edition's full title keeps an address that redirects to its work: it had that address while
    // it was a work of its own, or before the work's name dropped its edition note («…-podarunkove-vydann»).
    // Until 2026-10-21 the table allowed one slug per id, so such addresses lived only in memory.
    for (const { item } of this.shelfItems.values()) {
      const own = slugify(item.title);
      if (!this.slugs.has(own)) {
        this.slugs.set(own, item.id);
        add.run(own, item.id);
      }
    }
    this.db.exec("COMMIT");
    for (const { item } of this.shelfItems.values()) item.href = this.href(item.id);
  }

  // Covers picked by hand in matches.json «covers» (Max chose Основи's «Тигролови», 2026-10-20).
  pickCovers() {
    let covers = {};
    try {
      covers = readJson(path.join(SEED, "matches.json")).covers || {};
    } catch {
      /* none */
    }
    this.covers = new Map(Object.entries(covers).map(([k, url]) => [this.canonical(this.slugs.get(k) || k), url]));
  }

  href(id) {
    id = this.canonical(id);
    return `/book/${encodeURIComponent(this.slugOf.get(id) || id)}`;
  }

  // The id behind an address: a slug, an id, or an edition id.
  resolve(param) {
    const id = this.slugs.has(param) ? this.slugs.get(param) : param;
    return this.book(id) ? this.canonical(id) : null;
  }

  // ---- search ----
  // One index over everything: the library and every shelf, works only (editions and volumes fold
  // in as extra text). FTS5 with prefix matching ranks title over author over series; when that finds
  // nothing, a trigram index catches a word typed from its middle («кирпат» in «Кирпатого»).
  // Every work once: the library and every shelf, editions folded in.
  workIds() {
    return new Set([...this.seedBooks.map((b) => b.id), ...Object.keys(this.lib.books), ...[...this.shelfItems.keys()].filter((id) => this.canonical(id) === id && !this.hidden.has(id))].filter((id) => this.canonical(id) === id));
  }

  // Haiku's genres for a work (genretrial.js, table ai_genre; Max 2026-10-23 «вогонь. на все»): they come
  // first and replace the genres guessed from shop shelves and subjects; the owner's «Основний жанр» still wins.
  aiGenres() {
    return (this.aiG ??= new Map(this.db.prepare("SELECT id, genres FROM ai_genre").all().map((r) => [r.id, JSON.parse(r.genres)])));
  }

  // Haiku's language for an edition with a Cyrillic title that settles nothing and no language from its shop
  // (langtrial.js, table ai_lang; Max 2026-10-23): book() takes it as the language, so isRussian() follows it.
  aiLangs() {
    return (this.aiL ??= new Map(this.db.prepare("SELECT id, lang FROM ai_lang").all().map((r) => [r.id, r.lang])));
  }

  setAiLang(id, lang, prompt) {
    this.db.prepare("INSERT OR REPLACE INTO ai_lang (id, lang, prompt, at) VALUES (?, ?, ?, ?)").run(id, lang, prompt, new Date().toISOString());
    this.aiLangs().set(id, lang);
  }

  // Haiku's answer to «what was this Ukrainian book translated from» (origtrial.js, table ai_orig; Max 2026-10-23):
  // { kind: translation | ukrainian | unknown, title, author, lang }. The original title pairs the book with the
  // original in linkTranslations when a catalog has it, and is named on the book page while none does.
  aiOrigs() {
    return (this.aiO ??= new Map(this.db.prepare("SELECT id, kind, title, author, lang FROM ai_orig").all().map((r) => [r.id, origShown(r)])));
  }

  setAiOrig(id, { kind, title = "", author = "", lang = "" }, prompt) {
    const r = origShown({ id, kind, title, author, lang });
    this.db.prepare("INSERT OR REPLACE INTO ai_orig (id, kind, title, author, lang, prompt, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, r.kind, r.title, r.author, r.lang, prompt, new Date().toISOString());
    this.aiOrigs().set(id, r);
  }

  // Answers of a catalog pass (aipass.js, table ai_answer) by id, cached until the pass applies again.
  aiAnswers(pass) {
    this._aiAnswers ??= {};
    return (this._aiAnswers[pass] ??= new Map(this.db.prepare("SELECT id, answer FROM ai_answer WHERE pass = ?").all(pass).map((r) => [r.id, JSON.parse(r.answer)])));
  }

  aiAnswersChanged(pass) {
    if (this._aiAnswers) delete this._aiAnswers[pass];
  }

  hiddenCovers() {
    return (this._hiddenCovers ??= JSON.parse(this.db.get("covers:hidden") || "{}"));
  }

  hideCovers(map) {
    this._hiddenCovers = null; // read again: the other process may have hidden some since
    this._hiddenCovers = { ...this.hiddenCovers(), ...map };
    this.db.set("covers:hidden", JSON.stringify(this._hiddenCovers));
  }

  // MEGOGO BOOKS' description and categories by work id (meta `megogo:info`, written by the jobs process's feed
  // run); the web process reads it again every ten minutes.
  megogo() {
    if (!this._megogo || Date.now() - this._megogo.at > 10 * 60 * 1000) this._megogo = { at: Date.now(), info: JSON.parse(this.db.get("megogo:info") || "{}") };
    return this._megogo.info;
  }

  megogoChanged() {
    this._megogo = null;
  }

  setAiGenres(id, genres, prompt) {
    this.db.prepare("INSERT OR REPLACE INTO ai_genre (id, genres, prompt, at) VALUES (?, ?, ?, ?)").run(id, JSON.stringify(genres), prompt, new Date().toISOString());
    this.aiGenres().set(id, genres);
  }

  // The search index after books changed: only the rows that differ are written (Max, 2026-11-07: «як часто нам
  // потрібно перебудовувати індекс?»). Every job that changed books used to drop and make the whole index again,
  // ~19k works, several times an hour and dozens of times after a big import; now each pass works the rows out
  // (book() for every work, no lock), compares them with what the index holds, and writes the few that changed.
  // The full rebuild (full: true) runs once a night from the jobs and when the index is missing.
  //
  // The full rebuild: dropped and made again, not emptied (a damaged FTS index kept rows a DELETE could
  // not clear, so search pointed words at other books, 2026-10-28). The site and the jobs are two processes on one
  // database, and the site writes on every page (visits, sessions): one long transaction here kept it waiting.
  // 2026-11-07: after a 685-book import the jobs rebuilt the index again and again, each time 5–7 s under the
  // write lock, and the site stood still 89 s that day. So the rows are worked out first, outside any lock, go
  // into new tables in short transactions (the jobs pause between them, so the site's writes slip in), and the
  // new tables take the old ones' names in one short last transaction. Search answers from the old index meanwhile.
  indexSearch({ full = false } = {}) {
    const genres = new Map(); // our genre -> the works with it, for /genre/<slug>
    const rows = [];
    for (const id of this.workIds()) {
      const r = this.searchRow(id);
      if (!r) continue;
      for (const g of r.genres) (genres.get(g) || genres.set(g, []).get(g)).push(id);
      rows.push(r);
    }
    this.genreIdx = genres;
    this.vocab = null; // the typo search reloads the word list
    this.sounds = null;
    this.formCache = null;
    this.vocabSet = null;
    this.aliasIdx = null;
    if (!full && this.updateSearch(rows)) return;
    const db = this.db;
    const next = `_next_${process.env.CHYTAI_ROLE || "one"}`; // one build at a time per process (it is synchronous)
    const tables = (sfx) => `DROP TABLE IF EXISTS search_vocab${sfx}; DROP TABLE IF EXISTS search${sfx}; DROP TABLE IF EXISTS search_tri${sfx};`;
    db.tx(() => db.exec(`${tables(next)}
      CREATE VIRTUAL TABLE search${next} USING fts5 (id UNINDEXED, title, alt, author, series, extra, tokenize = 'unicode61 remove_diacritics 2');
      CREATE VIRTUAL TABLE search_tri${next} USING fts5 (id UNINDEXED, text, tokenize = 'trigram');`));
    const add = db.prepare(`INSERT INTO search${next} (id, title, alt, author, series, extra) VALUES (?, ?, ?, ?, ?, ?)`);
    const tri = db.prepare(`INSERT INTO search_tri${next} (id, text) VALUES (?, ?)`);
    const jobs = process.env.CHYTAI_ROLE === "jobs";
    for (let i = 0; i < rows.length; i += SEARCH_BATCH) {
      db.tx(() => {
        for (const r of rows.slice(i, i + SEARCH_BATCH)) add.run(...r.search), tri.run(...r.tri);
      });
      if (jobs) pause(SEARCH_PAUSE);
    }
    db.tx(() => db.exec(`${tables("")}
      ALTER TABLE search${next} RENAME TO search; ALTER TABLE search_tri${next} RENAME TO search_tri;
      CREATE VIRTUAL TABLE search_vocab USING fts5vocab (search, 'row');`));
    this.genreIdx = genres;
    this.vocab = null; // the typo search reloads the word list
    this.sounds = null;
    this.formCache = null;
    this.vocabSet = null;
    this.aliasIdx = null;
  }

  // What the index holds against what it should: rows of works that are gone are dropped, changed or new ones
  // written, in short transactions like the full build. False when there is no index to compare (a full build then).
  updateSearch(rows) {
    const db = this.db;
    let have, haveTri;
    try {
      have = db.prepare("SELECT rowid, id, title, alt, author, series, extra FROM search").all();
      haveTri = db.prepare("SELECT rowid, id, text FROM search_tri").all();
    } catch {
      return false;
    }
    if (!have.length && rows.length) return false;
    // id -> { key: the row as text (null when the id has several rows: it is written anew), rowids }
    const index = (list) => {
      const m = new Map();
      for (const { rowid, ...r } of list) {
        const x = m.get(r.id);
        if (x) (x.key = null), x.rowids.push(rowid);
        else m.set(r.id, { key: JSON.stringify(Object.values(r)), rowids: [rowid] });
      }
      return m;
    };
    const old = index(have);
    const oldTri = index(haveTri);
    const want = new Set();
    const ops = []; // [id, row or null]
    for (const r of rows) {
      const id = r.search[0];
      want.add(id);
      if (old.get(id)?.key !== JSON.stringify(r.search) || oldTri.get(id)?.key !== JSON.stringify(r.tri)) ops.push([id, r]);
    }
    for (const id of new Set([...old.keys(), ...oldTri.keys()])) if (!want.has(id)) ops.push([id, null]);
    if (!ops.length) return true;
    if (ops.length > SEARCH_FULL_ABOVE) return false;
    const del = db.prepare("DELETE FROM search WHERE rowid = ?");
    const delTri = db.prepare("DELETE FROM search_tri WHERE rowid = ?");
    const add = db.prepare("INSERT INTO search (id, title, alt, author, series, extra) VALUES (?, ?, ?, ?, ?, ?)");
    const tri = db.prepare("INSERT INTO search_tri (id, text) VALUES (?, ?)");
    const jobs = process.env.CHYTAI_ROLE === "jobs";
    for (let i = 0; i < ops.length; i += SEARCH_BATCH) {
      db.tx(() => {
        for (const [id, r] of ops.slice(i, i + SEARCH_BATCH)) {
          for (const rowid of old.get(id)?.rowids || []) del.run(rowid);
          for (const rowid of oldTri.get(id)?.rowids || []) delTri.run(rowid);
          if (r) add.run(...r.search), tri.run(...r.tri);
        }
      });
      if (jobs && i + SEARCH_BATCH < ops.length) pause(SEARCH_PAUSE);
    }
    return true;
  }

  // A few books' rows only (an edit, a book added by hand, an import): a whole rebuild held the site 1.5–5 s for each
  // edit in /admin (2026-11-07). ids may be editions or gone: their work's row is made again, theirs dropped.
  indexBooks(ids) {
    const works = this.workIds();
    const db = this.db;
    // `id` is UNINDEXED in the FTS tables, so a delete by id reads the whole table: one delete for all the ids, not
    // one each (a Goodreads import of 911 new books held the site 8 s, 2026-11-16).
    const del = db.prepare("DELETE FROM search WHERE id IN (SELECT value FROM json_each(?))");
    const delTri = db.prepare("DELETE FROM search_tri WHERE id IN (SELECT value FROM json_each(?))");
    const add = db.prepare("INSERT INTO search (id, title, alt, author, series, extra) VALUES (?, ?, ?, ?, ?, ?)");
    const tri = db.prepare("INSERT INTO search_tri (id, text) VALUES (?, ?)");
    const all = new Set(ids.flatMap((id) => [id, this.canonical(id)]));
    const rows = [...all].map((id) => [id, works.has(id) && this.searchRow(id)]);
    db.tx(() => {
      del.run(JSON.stringify([...all])), delTri.run(JSON.stringify([...all]));
      for (const [, r] of rows) if (r) add.run(...r.search), tri.run(...r.tri);
    });
    if (this.genreIdx) {
      for (const list of this.genreIdx.values()) for (let k = list.length - 1; k >= 0; k--) if (all.has(list[k])) list.splice(k, 1);
      for (const [id, r] of rows) if (r) for (const g of r.genres) (this.genreIdx.get(g) || this.genreIdx.set(g, []).get(g)).push(id);
    }
    this.vocab = null;
    this.sounds = null;
    this.formCache = null;
    this.vocabSet = null;
    this.aliasIdx = null;
  }

  // One work's search rows and genres, or null.
  searchRow(id) {
    const b = this.book(id);
    if (!b) return null;
    const uk = this.ukTitles?.[id];
    const extra = [...(b.editions || []).map((e) => [e.title, e.altTitle, e.author, e.isbn].filter(Boolean).join(" ")), uk ? `${uk.uk} ${uk.ukAuthor}` : "", ...isbnsOf(b)].join(" ");
    // The series' own name too («Dungeon Crawler Carl» finds every volume), and the owner's other names.
    const c = this.cycles?.get(id) && this.cycleInfo.get(this.cycles.get(id).key);
    const series = [...new Set([b.series?.name, c?.name, c?.uk].filter(Boolean))].join(" ");
    const all = [b.title, b.altTitle, b.author, b.authorOrig, series, extra, b.aliases].filter(Boolean).join(" ");
    const folded = fold(all) !== all ? fold(all) : "";
    const text = [b.title, b.altTitle, b.author, b.authorOrig, series, uk?.uk].filter(Boolean).join(" · ");
    return {
      genres: isRussian(b) ? [] : mainGenres(b.tags),
      search: [id, b.title || "", b.altTitle || "", [b.author, b.authorOrig].filter(Boolean).join(" "), series, [extra, b.aliases, folded].filter(Boolean).join(" ")],
      tri: [id, fold(text) !== text ? `${text} · ${fold(text)}` : text],
    };
  }

  // A typo («лялки», «легйон»): each word the index does not know is replaced by the indexed words
  // one or two letters away from it, and the search runs again.
  fuzzy(terms, limit) {
    this.vocab ??= this.db.prepare("SELECT term FROM search_vocab").all().map((r) => r.term);
    const alts = terms.map((t) => {
      if (this.vocab.some((w) => w.startsWith(t))) return [t];
      const max = t.length >= 7 ? 2 : t.length >= 4 ? 1 : 0;
      return this.vocab.filter((w) => Math.abs(w.length - t.length) <= max && editDistance(t, w, max) <= max).slice(0, 8);
    });
    if (alts.some((a) => !a.length)) return [];
    const match = alts.map((a) => `(${a.map((w) => `"${w}"*`).join(" OR ")})`).join(" AND ");
    return this.db.prepare("SELECT id FROM search WHERE search MATCH ? ORDER BY bm25(search, 0, 10, 10, 5, 4, 1) LIMIT ?").all(match, limit * 2);
  }

  // Latin words of the index that sound like a Cyrillic word: «міллер» → miller, «оруелл» → orwell.
  // Typing the start of a name finds it too («мураk…» once it is 4 letters or more). A Latin word, or one
  // shorter than 3 letters, has none. A short word finds only what sounds the same: a letter away from «кава» or
  // «кінг» is «cave», «ava», «kind», «dying» (Max, 2026-11-16: «кава» gave «Клан Печерного Ведмедя»).
  latinAlts(term) {
    return this.latinMatch(term).all;
  }
  // Those of them that count as the very word, not just as found: the same sound, or a long name a letter off
  // («сапієнс» is Sapiens, not «happens»). The rest (the start of a name, a near one) find a book but don't lift it (search()).
  latinSame(term) {
    return this.latinMatch(term).same;
  }
  latinMatch(term) {
    if (!/[а-яіїєґ]/.test(term) || term.length < 3) return { all: [], same: [], start: [] };
    if (this.altCache?.has(term)) return this.altCache.get(term);
    if (!this.sounds) {
      this.altCache = new Map(); // term -> words: the author and reader lists ask once per name
      this.vocab ??= this.db.prepare("SELECT term FROM search_vocab").all().map((r) => r.term);
      this.sounds = new Map(); // sound -> [latin words]
      for (const w of this.vocab) if (/^[a-z]{3,}$/.test(w)) (this.sounds.get(soundOf(w)) || this.sounds.set(soundOf(w), []).get(soundOf(w))).push(w);
    }
    const k = soundOf(term);
    const max = k.length >= 7 ? 2 : k.length >= 5 ? 1 : 0;
    const exact = [], near = [], start = [];
    for (const [s, words] of this.sounds) {
      if (s === k) exact.push(...words);
      else if (k.length >= 4 && s.startsWith(k)) start.push(...words);
      else if (max && Math.abs(s.length - k.length) <= max && editDistance(k, s, max) <= max) near.push(...words);
    }
    const all = [...exact, ...near, ...start].slice(0, 12);
    const out = { all, start, same: all.filter((w) => exact.includes(w) || (k.length >= 7 && near.includes(w) && editDistance(k, soundOf(w), 1) <= 1)) };
    if (this.altCache.size > 1000) this.altCache.clear();
    this.altCache.set(term, out);
    return out;
  }

  // Other forms of a Ukrainian word that the index has: «кава» → кави, каву, кавою; «війна» → війни, війною;
  // «кінг» → кінга. Only one ending for another, so «кава» is not «кавалер» (that one is only the word's start), and
  // never the bare stem: «франко» is not «Франк».
  // In the index's own letters (й is и, ї is і there). A word under 4 letters has none.
  forms(term) {
    const t = strip(fold(term));
    if (!/^[а-яіє]{4,}$/.test(t)) return [];
    this.formCache ??= new Map();
    if (this.formCache.has(t)) return this.formCache.get(t);
    this.vocab ??= this.db.prepare("SELECT term FROM search_vocab").all().map((r) => r.term);
    this.vocabSet ??= new Set(this.vocab);
    // Only for a word the index has: «чисти» or «цере» is a word being typed, «Чистий код» and «Церебро», not «чиста»
    // or «Цері» (2026-11-16, over the logged searches).
    if (!this.vocabSet.has(t)) return this.formCache.set(t, []).get(t);
    const end = ENDINGS.find((e) => e && t.endsWith(e) && t.length - e.length >= 3) || "";
    const stem = t.slice(0, t.length - end.length);
    const out = this.vocab.filter((w) => w !== t && (w !== stem || !end) && w.startsWith(stem) && w.length <= stem.length + 3 && ENDING_SET.has(w.slice(stem.length))).slice(0, 12);
    if (this.formCache.size > 1000) this.formCache.clear();
    this.formCache.set(t, out);
    return out;
  }

  // Short names readers type for a series, a book or an author (Max, 2026-10-23: «DCC» found nothing).
  // seed/aliases.json maps a short name to what to search instead («гп» → «Гаррі Поттер»); the owner's
  // «Інші назви» on /admin/book/:id point at one book; and the first letters of a series' name or of the title
  // of a book on readers' shelves point at those books, when no more than three names share them.
  searchAliases() {
    // Rebuilt after a reindex, and every ten minutes for the titles readers have just shelved.
    if (this.aliasIdx && Date.now() - this.aliasIdx.at < 600e3) return this.aliasIdx;
    let seed = {};
    try {
      seed = readJson(path.join(SEED, "aliases.json")).aliases || {};
    } catch {
      /* none */
    }
    const query = new Map(Object.entries(seed).map(([k, v]) => [aliasKey(k), v]));
    const own = new Map(); // key -> [ids]
    for (const [id, fix] of Object.entries(this.edits())) for (const a of String(fix.aliases || "").split(/[,;]/)) if (aliasKey(a)) (own.get(aliasKey(a)) || own.set(aliasKey(a), []).get(aliasKey(a))).push(this.canonical(id));
    const auto = new Map(); // key -> Map(name -> [ids])
    const put = (name, ids) => {
      for (const k of acronyms(name)) {
        const m = auto.get(k) || auto.set(k, new Map()).get(k);
        m.set(norm(name), [...(m.get(norm(name)) || []), ...ids]);
      }
    };
    for (const [key, list] of this.cycleIds || []) {
      const info = this.cycleInfo.get(key) || {};
      for (const name of new Set([info.name, info.uk].filter(Boolean))) put(name, list.map((x) => x.id));
    }
    const shelved = new Set([...this.entries.values()].flatMap((e) => Object.keys(e)).map((i) => this.canonical(i)));
    // The title without building the whole book: a few thousand of them every ten minutes.
    const seedTitle = new Map(this.seedBooks.map((b) => [b.id, b.title]));
    for (const id of shelved) put(this.edits()[id]?.title || this.lib.books[id]?.title || this.shelfItems.get(id)?.item.title || seedTitle.get(id), [id]);
    const acr = new Map();
    for (const [k, names] of auto) if (names.size <= 3) acr.set(k, [...new Set([...names.values()].flat())]);
    return (this.aliasIdx = { query, own, acr, at: Date.now() });
  }
  aliasQuery(q) {
    return this.searchAliases().query.get(aliasKey(q)) || "";
  }

  // How many books have a word in any form (up to 200): «мистецтва» is rarer than «історія» (server.js searchAll `near`).
  docCount(term) {
    const t = fold(norm(term));
    if (!t || t.includes(" ")) return 0;
    const match = `("${t}"*${this.forms(t).map((w) => ` OR "${w}"`).join("")})`;
    return this.db.prepare("SELECT count(*) AS n FROM (SELECT 1 FROM search WHERE search MATCH ? LIMIT 200)").get(match).n;
  }

  search(q, { reader = null, limit = 40, alias = true } = {}) {
    const terms = fold(norm(q)).split(" ").filter(Boolean);
    if (!terms.length) return [];
    if (alias) {
      // A short name: its books go first (after a book of that very title), then what the words find.
      const { own, acr } = this.searchAliases();
      const key = aliasKey(q);
      const to = this.aliasQuery(q);
      const mine = own.get(key) || [];
      const guessed = key.length >= 3 ? acr.get(key) || [] : [];
      if (to || mine.length || guessed.length) {
        const out = this.search(q, { reader, limit, alias: false });
        const byId = new Map(out.map((h) => [h.book.id, h]));
        // Named by hand: above the books whose words match. Guessed from first letters: just below them.
        let n = 0;
        const add = (b, top) => {
          if (!b || isRussian(b)) return;
          const score = (top ? 900 : 450) - n++;
          const h = byId.get(b.id);
          if (h) h.score = Math.max(h.score, score);
          else byId.set(b.id, { book: b, entry: reader ? this.sharedEntry(reader, b.id) : null, score });
        };
        for (const h of to ? this.search(to, { reader, limit, alias: false }) : []) add(h.book, true);
        for (const id of mine) add(this.book(id), true);
        for (const id of guessed) add(this.book(id), false);
        return [...byId.values()].sort((a, b) => b.score - a.score).slice(0, limit);
      }
    }
    // Each word as typed (its start: search as you type), or another form of it («кава» finds «Смак кави»).
    const forms = terms.map((t) => this.forms(t));
    let rows = this.db
      .prepare("SELECT id FROM search WHERE search MATCH ? ORDER BY bm25(search, 0, 10, 10, 5, 4, 1) LIMIT ?")
      .all(terms.map((t, i) => `("${t.replace(/"/g, "")}"${/^\d{1,9}$/.test(t) ? "" : "*"}${forms[i].map((w) => ` OR "${w}"`).join("")})`).join(" AND "), limit * 2); // «1984» is a whole word, not the start of an ISBN
    // A Latin name typed in Cyrillic («міллер», «мураками»): the same search with the words that sound like
    // it, after what the Cyrillic itself found (Max, 2026-10-22).
    const alts = terms.map((t) => this.latinAlts(t));
    if (alts.some((a) => a.length)) {
      const seen = new Set(rows.map((r) => r.id));
      const match = terms.map((t, i) => `("${t.replace(/"/g, "")}"*${alts[i].map((w) => ` OR "${w}"`).join("")})`).join(" AND ");
      rows = [...rows, ...this.db.prepare("SELECT id FROM search WHERE search MATCH ? ORDER BY bm25(search, 0, 10, 10, 5, 4, 1) LIMIT ?").all(match, limit * 2).filter((r) => !seen.has(r.id))];
    }
    if (!rows.length && terms.every((t) => t.length >= 3)) rows = this.db.prepare("SELECT id FROM search_tri WHERE search_tri MATCH ? ORDER BY rank LIMIT ?").all(terms.map((t) => `"${t}"`).join(" AND "), limit * 2);
    if (!rows.length) rows = this.fuzzy(terms, limit);
    const exact = fold(norm(q));
    const hits = [];
    for (const [i, { id }] of rows.entries()) {
      const b = this.book(id);
      if (!b || isRussian(b)) continue;
      // An exact title (or original title) goes first, then books where every typed word is a whole
      // word of the title or the author («Лем» is Станіслав Лем, not «Моцарт із Лемберга»; «міллер» is
      // Madeline Miller); otherwise the index's own order.
      // A word counts as whole in another form of it («кави»), or as a Latin name that sounds the same («кінг» is King);
      // a Latin word a letter off («кава» → cave, «кінг» → kind) or only the start of a word does not.
      const wordsOf = (...xs) => new Set(strip(fold(norm(xs.join(" ")))).split(" "));
      const words = wordsOf(b.title, b.altTitle, b.author);
      const same = (set) => terms.every((t) => set.has(strip(t)) || this.latinSame(t).some((w) => set.has(w)));
      const titleWords = wordsOf(b.title, b.altTitle); // another form counts in a title only: «море» is not Ден Мора
      const whole = same(words) || terms.every((t, j) => words.has(strip(t)) || forms[j].some((w) => titleWords.has(w)) || this.latinSame(t).some((w) => words.has(w)));
      // Within that, what readers have goes up and the index's order counts less (2026-10-28 usability review:
      // «гаррі поттер» gave «Міні-Поттери» first and «Філософський камінь» ninth, «кінг» two «Комплекти»):
      // readers, a Ukrainian title, and a bundle at the bottom of its group. A title whose first part is the
      // query («Sapiens. Людина Розумна…») counts as exact once a reader has it.
      // A book found only through a Latin word a letter off («франко» → Frank Herbert) gets no lift; the start of a
      // Latin name does («мурак» → Murakami).
      const typed = terms.every((t, j) => [...words].some((w) => w.startsWith(strip(t))) || forms[j].some((w) => words.has(w)) || this.latinMatch(t).start.some((w) => words.has(w)) || this.latinSame(t).some((w) => words.has(w)));
      const readers = typed ? this.readersOf(id).length : 0;
      const main = fold(norm(String(b.title || "").split(/[.:]\s/)[0])) === exact && readers > 0;
      const bundle = b.bundle || /^комплект/i.test(b.title || "");
      const score =
        (fold(norm(b.title)) === exact || fold(norm(b.altTitle)) === exact ? 1000 : main ? 800 : 0) + // «Маленький принц» over «Маленький принц. Листи…»
        (whole ? 500 : 0) +
        (same(words) ? 60 : 0) + // the word as typed over its other forms («важливо» over «Міряй важливе»), unless many more read that
        // A title that starts with the words («Кава з кардамоном»), or an author named by them: «франко» is Франко's
        // own books before the books about him.
        (strip(fold(norm(b.title))).startsWith(strip(exact)) || same(wordsOf(b.author, b.authorOrig)) ? 15 : 0) +
        Math.round(30 * Math.log2(1 + readers)) +
        (/[а-яіїєґ]/i.test(b.title || "") ? 20 : 0) -
        (bundle ? 300 : 0) -
        i / 2;
      hits.push({ book: b, entry: reader ? this.sharedEntry(reader, id) : null, score, whole });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  // ---- works and editions ----
  // One book can sit on a shelf several times (paper and limited edition, three languages) and in the
  // library under its own id. Those are editions of one work: every edition id is aliased to one
  // canonical id (the library book when there is one, else one shelf item), the library keys its
  // entries by the canonical id, and book pages list all editions with their buy links.
  linkEditions() {
    this.aliases = new Map(); // edition id -> canonical id
    this.editions = new Map(); // canonical id -> [{ shelf, item }]
    this.hidden = new Set(); // shelf items that are a second edition of another item on the same shelf
    for (const si of this.shelfItems.values()) delete si.item.adapted;
    // and shop items that are not books (catalogpasses.js notbooks: sticker books, colouring books, postcards)
    for (const [id, a] of this.aiAnswers("notbooks")) if (a.kind === "not_book") this.hidden.add(id);
    let matches = { same: {}, different: [] };
    try {
      matches = readJson(path.join(SEED, "matches.json"));
    } catch {
      /* no hand-confirmed matches */
    }
    const main = new Set(matches.main || []);
    const decided = this.decisions();
    const no = new Set([...matches.different, ...decided.different].map((p) => p.join("|")));

    // 1. Shelf items that share an ISBN or an author+title are one work.
    const groups = new Map(); // key -> group (array of {shelf,item})
    const groupOf = new Map(); // item id -> group
    // A group that joined another leaves its keys behind: they lead to the group it went into. An item already in
    // the key's group stays there. Without either, an item went to a group of its own that took the work's page and
    // left its other editions out of it (Клаузевіц «Про війну» without Лабораторія's, 2026-12-28).
    const movedTo = new Map(); // emptied group -> the group it joined
    const groupAt = (key) => {
      let g = groups.get(key);
      while (movedTo.has(g)) g = movedTo.get(g);
      return g;
    };
    const join = (key, si) => {
      const g = groupOf.get(si.item.id);
      const other = groupAt(key);
      if (other && other === g) return;
      if (other && g) {
        movedTo.set(g, other);
        for (const m of g) (other.includes(m) || other.push(m), groupOf.set(m.item.id, other));
      } else if (other && !g) (other.push(si), groupOf.set(si.item.id, other));
      else if (!other && g) groups.set(key, g);
      else {
        const ng = [si];
        groups.set(key, ng);
        groupOf.set(si.item.id, ng);
      }
    };
    // A shared ISBN counts only with the same title: publishers' sites reuse ISBNs by mistake.
    // (Основи gives a bundle the ISBN of one of its books, so a bundle never joins a single book this way.)
    const alike = (a, b) => !a.bundle === !b.bundle && (norm(a.title).startsWith(norm(b.title)) || norm(b.title).startsWith(norm(a.title)));
    // The title for that compares as the work's name (workName): Старий Лев sells «Тигролови (м'яка
    // обкладинка)» and «Тигролови (в-во Віхола)» next to «Тигролови», and «Колгосп тварин: Казка» is «Колгосп тварин».
    const workTitle = (t) => ntitle(workName(t));
    const titled = new Map(); // work title -> Set of authors, for the items that have none
    for (const si of this.shelfItems.values()) {
      const it = si.item;
      const ik = `isbn:${isbnKey(it.isbn)}`;
      if (isbnKey(it.isbn).length >= 10 && (!groups.has(ik) || alike(groupAt(ik)[0].item, it))) join(ik, si);
      if (workTitle(it.title) && norm(it.author)) {
        join(`at:${norm(it.author)}|${workTitle(it.title)}`, si);
        (titled.get(workTitle(it.title)) || titled.set(workTitle(it.title), new Set()).get(workTitle(it.title))).add(norm(it.author));
      }
      if (!groupOf.has(it.id)) groupOf.set(it.id, [si]);
    }
    // A shop that gives no author (MEGOGO Books' Stone «Тигролови») joins the work of that title when
    // only one author has a book called so. Short titles («Дім») are too common to trust.
    for (const si of this.shelfItems.values()) {
      const it = si.item;
      const t = workTitle(it.title);
      if (norm(it.author) || t.length < 6 || titled.get(t)?.size !== 1) continue;
      join(`at:${[...titled.get(t)][0]}|${t}`, si);
    }
    // An audiobook's title often keeps the subtitle the print edition drops, or the other way round
    // («Атомні звички. Легкий і перевірений спосіб…»): with the same author, one title starting with the
    // other joins them, when the shorter one has at least two words (one word, «Дюна», is too little).
    const byAuthor = new Map(); // author -> print and e-book items
    for (const si of this.shelfItems.values()) {
      const a = norm(si.item.author);
      if (a && si.item.format !== "аудіо" && !si.item.bundle) (byAuthor.get(a) || byAuthor.set(a, []).get(a)).push(si);
    }
    for (const si of this.shelfItems.values()) {
      const it = si.item;
      if (it.format !== "аудіо" || groupOf.get(it.id).length > 1) continue;
      const short = (o) => (norm(o.title).length < norm(it.title).length ? norm(o.title) : norm(it.title));
      const other = (byAuthor.get(norm(it.author)) || []).find((o) => (o.item.volume || 0) === (it.volume || 0) && alike(o.item, it) && short(o.item).includes(" "));
      if (other) join(`at:${norm(other.item.author)}|${workTitle(other.item.title)}`, si);
    }
    // The same work under another spelling of its author (Max 2026-10-25, with the 26 MEGOGO Books shelves):
    // «Ґюстав Флобер» and «Гюстав Флобер», «Луцій Сенека» and «Луцій Анней Сенека», «Єн Бенкс» and «Ієн
    // Бенкс». The same work title (6+ letters) and the first author's surname (a letter apart at most) join;
    // with no author on either side, a title of three words or more on two shelves joins, unless their ISBNs differ. Not bundles with
    // single books, not different volumes, not pairs the owner called «Різні книжки».
    const lastName = (a) => authorNames(String(a || "").split(/[,;]/)[0]).pop() || "";
    const near = (a, b) => (a === b && a.length >= 3) || (Math.min(a.length, b.length) >= 5 && editDistance(a, b, 1) <= 1);
    const byWork = new Map(); // work title -> items
    for (const si of this.shelfItems.values()) {
      const t = workTitle(si.item.title);
      if (t.length >= 6) (byWork.get(t) || byWork.set(t, []).get(t)).push(si);
    }
    for (const [t, sis] of byWork) {
      for (let i = 0; i < sis.length; i++)
        for (let j = i + 1; j < sis.length; j++) {
          const [x, y] = [sis[i], sis[j]];
          const [a, b] = [x.item, y.item];
          if (groupOf.get(a.id) === groupOf.get(b.id) || !a.bundle !== !b.bundle || (a.volume || 0) !== (b.volume || 0)) continue;
          if (no.has(`${a.id}|${b.id}`) || no.has(`${b.id}|${a.id}`)) continue;
          const [la, lb] = [lastName(a.author), lastName(b.author)];
          const isbns = isbnKey(a.isbn).length >= 10 && isbnKey(b.isbn).length >= 10 && isbnKey(a.isbn) !== isbnKey(b.isbn);
          if (la && lb ? !near(la, lb) : la || lb || isbns || x.shelf === y.shelf || t.split(" ").length < 3) continue;
          join(`same:${a.id}`, x);
          join(`same:${a.id}`, y);
        }
    }
    // A series name one shop puts in the middle of the title (Max 2026-10-26): «Кав'ярня «Пряний гарбузик».
    // Книга 1» and «Кав'ярня «Пряний гарбузик». Гавань Мрій. Книга 1». The same author, the same volume, and
    // the longer title is the shorter one with one more part between its first and last (parts split at «. »);
    // the first part has 6+ letters. Not bundles with single books, not pairs the owner called «Різні книжки».
    const parts = (t) => String(t || "").split(/\.\s+/).map(norm).filter(Boolean);
    const byName = new Map(); // author -> items
    for (const si of this.shelfItems.values()) {
      const a = norm(si.item.author);
      if (a) (byName.get(a) || byName.set(a, []).get(a)).push({ si, p: parts(si.item.title) });
    }
    const midExtra = (s, l) => s.length >= 2 && l.length === s.length + 1 && s[0].length >= 6 && s[0] === l[0] && s[s.length - 1] === l[l.length - 1] && s.slice(1, -1).every((x, i) => x === l[i + 1] || x === l[i + 2]);
    for (const list of byName.values()) {
      if (list.length < 2) continue;
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          const [x, y] = [list[i], list[j]];
          const [a, b] = [x.si.item, y.si.item];
          if (groupOf.get(a.id) === groupOf.get(b.id) || !a.bundle !== !b.bundle || (a.volume || 0) !== (b.volume || 0)) continue;
          if (no.has(`${a.id}|${b.id}`) || no.has(`${b.id}|${a.id}`)) continue;
          if (!midExtra(x.p, y.p) && !midExtra(y.p, x.p)) continue;
          join(`mid:${a.id}`, x.si);
          join(`mid:${a.id}`, y.si);
        }
    }
    // Volumes of one work by one author («… Том 1» and «… Том 1-2», or the work without a volume) are one
    // book, when there are two of them at least. Kept apart: comics and manga (each volume is read on its
    // own), volumes with different original titles (novels of a series), and pairs the owner called
    // «Різні книжки». Until the owner turns it on (/admin/volumes, meta `volumes:on`), only listed there.
    this.volumeGroups = [];
    this.volWork = new Map(); // canonical id -> the work's name, set after the groups are built
    const volOn = this.db.get("volumes:on") === "1";
    const moreOn = this.db.get("volumes:more") === "1"; // the shapes of volumeWorkMore and the numbered duplicates
    const vols = new Map(); // at:author|work -> items
    for (const si of this.shelfItems.values()) {
      delete si.item.volWork;
      if (!norm(si.item.author) || si.item.bundle) continue;
      const old = volumeWork(si.item.title);
      const base = old || volumeWorkMore(si.item.title);
      if (!base) continue;
      const key = `at:${norm(si.item.author)}|${norm(base)}`;
      (vols.get(key) || vols.set(key, []).get(key)).push({ si, base, more: !old });
    }
    // Readers' own books count too (a reader's «… Том 1-2» next to a shop's «… Том 1», Ширер): one with a
    // volume, or the work's bare name next to a shop's volumes. The author may be spelled another way.
    const keysByWork = new Map(); // work name -> keys
    for (const key of vols.keys()) {
      const w = key.slice(key.indexOf("|") + 1);
      (keysByWork.get(w) || keysByWork.set(w, []).get(w)).push(key);
    }
    const libVols = new Map(); // key -> library books folded into its work
    const libSeen = new Set();
    for (const b of [...Object.values(this.lib.books), ...this.seedBooks]) {
      if (libSeen.has(b.id) || !norm(b.author)) continue;
      libSeen.add(b.id);
      const oldBase = volumeWork(b.title);
      const base = oldBase || volumeWorkMore(b.title);
      const w = norm(base || workName(b.title));
      const key = (keysByWork.get(w) || []).find((k) => k === `at:${norm(b.author)}|${w}`) || (keysByWork.get(w) || []).find((k) => sameAuthor(vols.get(k)[0].si.item.author, b.author)) || (base && `at:${norm(b.author)}|${w}`);
      if (!key) continue;
      // A reader's book in the other alphabet is a translation, not a volume: Orwell's «1984» next to book.ua's
      // «1984. Том 1» (Max, 2026-10-29: «А оригінал?»). A title with no letters goes by the author's name.
      const abc = (t, a) => /[а-яіїєґ]/i.test(/\p{L}/u.test(t || "") ? t : a || "");
      const shop = vols.get(key)?.[0]?.si.item;
      if (shop && abc(b.title, b.author) !== abc(shop.title, shop.author)) continue;
      const si = { shelf: { name: "полиця читача" }, item: { id: b.id, title: b.title, altTitle: b.altTitle || "", author: b.author, genres: b.tags || [] }, lib: true };
      if (!vols.has(key)) vols.set(key, []);
      if (base) vols.get(key).push({ si, base, more: !oldBase });
      (libVols.get(key) || libVols.set(key, []).get(key)).push(si);
    }
    const origOf = (it) => norm(volumeWork(it.altTitle) || workName(it.altTitle || ""));
    const libFolds = []; // [the work's shelf item or first book, library books], folded after step 3
    const genres = (it) => [...(this.aiGenres().get(it.id) || []), ...ourGenres(it.genres)];
    for (const [key, vs0] of vols) {
      const libs0 = libVols.get(key) || [];
      // The group with the given volumes: a reader's book that is a volume only in the new shapes stays out with them.
      const build = (vs) => {
        const out = new Set(vs0.filter((v) => !vs.includes(v)).map((v) => v.si));
        const libs = libs0.filter((si) => !out.has(si));
        const whole = [...(groupAt(key) || []).filter((si) => !vs.some((v) => v.si === si) && !out.has(si)), ...libs.filter((si) => !vs.some((v) => v.si === si))];
        const all = [...vs.map((v) => v.si), ...whole];
        if (!vs.length || new Set(all.map((si) => norm(si.item.title))).size < 2) return null;
        if (all.some((si) => genres(si.item).includes("комікси"))) return null;
        if (new Set(all.map((si) => origOf(si.item)).filter(Boolean)).size > 1) return null;
        if (all.some((a) => all.some((b) => no.has(`${a.item.id}|${b.item.id}`)))) return null;
        return { vs, libs, all };
      };
      const full = build(vs0);
      if (!full) continue;
      const fresh = vs0.filter((v) => v.more).map((v) => v.si.item.id);
      // Until the owner says yes to the new shapes, a group folds as it did before them.
      const cur = fresh.length && !moreOn ? build(vs0.filter((v) => !v.more)) : full;
      const name = (vs0.find((v) => !v.si.lib && !v.more) || vs0.find((v) => !v.si.lib) || vs0[0]).base;
      this.volumeGroups.push({ name, author: full.all[0].item.author, items: full.all, fresh });
      if (!volOn || !cur) continue;
      const { vs, libs, all } = cur;
      for (const v of vs) {
        if (v.si.lib) continue;
        join(key, v.si);
        v.si.item.volWork = name;
      }
      const shop = all.find((si) => !si.lib);
      if (libs.length) libFolds.push([shop ? shop.item.id : libs[0].item.id, libs.map((si) => si.item.id), name]);
    }

    // A series book a shop names with its number («Трон зі скла. Книга 1», Book.ua) is the book of that name by the
    // same author («Трон зі скла»), when the name has one number only (Курков's «Щоденник агресії. Книга 1» and
    // «… Книга 2» are two books). One number written two ways is one book too: «… Книга III» and «… Книга 3»,
    // Іваничук's «… Том 21» and «… Книга 21». Not comics, not pairs the owner called «Різні книжки». Listed on
    // /admin/volumes; joined once the owner says yes (meta `volumes:more`, Max 2026-12-01).
    this.numDups = [];
    const numbered = new Map(); // surname|work -> [{ si, n }]
    const bareOf = new Map(); // surname|work -> items with no number
    const surname = new Map(); // author as given -> lastName, authors repeat
    const sur = (a) => (surname.has(a) ? surname.get(a) : surname.set(a, lastName(a)).get(a));
    const rest = []; // the items with no number: only those by an author of a numbered one are looked at
    for (const si of this.shelfItems.values()) {
      const it = si.item;
      delete it.numDup;
      if (it.bundle || it.volWork) continue;
      const d = numberedDup(it.title);
      if (!d) {
        rest.push(si);
        continue;
      }
      if (!sur(it.author)) continue;
      const key = `${sur(it.author)}|${workTitle(d.base)}`;
      (numbered.get(key) || numbered.set(key, []).get(key)).push({ si, n: d.n });
    }
    const surnames = new Set([...numbered.keys()].map((k) => k.slice(0, k.indexOf("|"))));
    for (const si of rest) {
      const s = sur(si.item.author);
      if (!s || !surnames.has(s)) continue;
      const key = `${s}|${workTitle(si.item.title)}`;
      if (numbered.has(key)) (bareOf.get(key) || bareOf.set(key, []).get(key)).push(si);
    }
    const comic = (si) => this.comicLike(si) || genres(si.item).includes("комікси");
    const apart = (list) => list.some((a) => list.some((b) => no.has(`${a.item.id}|${b.item.id}`)));
    for (const [key, list] of numbered) {
      const ns = new Set(list.map((x) => x.n));
      const sets = [];
      const bare = bareOf.get(key) || [];
      if (ns.size === 1 && bare.length && list.every((x) => /книг|кн\./iu.test(x.si.item.title.slice(-14)))) sets.push({ items: [...bare, ...list.map((x) => x.si)], dup: list.map((x) => x.si) });
      else
        for (const n of ns) {
          const same = list.filter((x) => x.n === n).map((x) => x.si);
          if (new Set(same.map((si) => norm(si.item.title))).size >= 2) sets.push({ items: same, dup: [] });
        }
      for (const { items, dup } of sets) {
        if (items.some(comic) || apart(items)) continue;
        if (new Set(items.map((si) => groupOf.get(si.item.id))).size < 2) continue; // one page already
        this.numDups.push({ name: (bare[0] || items[0]).item.title, author: items[0].item.author, items });
        if (!moreOn) continue;
        for (const si of dup) si.item.numDup = true; // the page keeps the name without the number
        for (const si of items) join(`num:${items[0].item.id}`, si);
      }
    }

    // 2. A shelf item whose title (or original title) is exactly a library book's title is that book.
    // Failing that, the library book links to the item's own page, or has the same words in its main
    // title, in any order, by the same author («Я кров твою змішаю з вугіллям» is Старий Лев's
    // «Я змішаю твою кров із вугіллям: зрозуміти український Схід»).
    const byTitle = new Map(); // normalized title -> [{ id, author }], exact titles first, then titles without the author's name
    const byUrl = new Map();
    const byWords = new Map();
    const byPair = new Map(); // title|original title -> library books, for titles too short to trust alone («Дюна» / Dune)
    const byIsbn = new Map(); // a library book's ISBN (a Goodreads import keeps it; Books.md links to Amazon by ISBN-10)
    const pageKey = (u) => String(u || "").replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
    const words = (t) => norm(String(t || "").split(/[:.(]/)[0]).split(" ").filter((w) => w.length >= 3).sort().join(" ");
    const names = (a) => norm(a).split(" ").filter((w) => w.length >= 3);
    // Books.md often adds the author to the title («Моя війна Залужний», «Genome, Matt Ridley», «Жадан
    // Арабески»): the title without the author's names at either end counts too.
    const bare = (t, author) => {
      const ws = norm(t).split(" ");
      const a = new Set(norm(author).split(" ").filter((w) => w.length >= 3));
      while (ws.length > 1 && a.has(ws[ws.length - 1])) ws.pop();
      while (ws.length > 1 && a.has(ws[0])) ws.shift();
      return ws.join(" ");
    };
    for (const b of [...this.seedBooks, ...Object.values(this.lib.books).filter((b) => !this.seedBooks.some((s) => s.id === b.id))]) {
      const own = this.lib.books[b.id] || b; // an edited copy keeps its old title
      const addTitle = (t, exact) => {
        const l = byTitle.get(t) || byTitle.set(t, []).get(t);
        if (!l.some((x) => x.id === b.id)) l.push({ id: b.id, author: b.author || "", title: b.title, exact });
      };
      for (const t of [b.title, b.altTitle]) if (norm(t).length >= 6) addTitle(norm(t), true);
      if (norm(b.title) && norm(b.altTitle)) {
        const k = `${norm(b.title)}|${norm(b.altTitle)}`;
        (byPair.get(k) || byPair.set(k, []).get(k)).push(b);
      }
      for (const t of [own.title, b.title]) if (norm(bare(t, b.author)).length >= 6) addTitle(bare(t, b.author), false);
      for (const l of b.links || []) if (pageKey(l.url).includes("/")) byUrl.set(pageKey(l.url), b.id);
      for (const i of isbnsOf(own)) byIsbn.set(i, b.id);
      for (const t of [b.title, b.altTitle]) if (words(t).includes(" ")) (byWords.get(words(t)) || byWords.set(words(t), []).get(words(t))).push(b);
    }
    // A title with no letters («1984») is in the script of its author's name: Орвелл's «1984» is a translation of
    // Orwell's, not an edition of it (Max, 2026-10-29).
    const script = (t, author = "") => (/[а-яіїєґ]/i.test(/\p{L}/u.test(t) ? t : author) ? "cyr" : "lat");
    const libOf = (id) => this.lib.books[id] || this.seedBooks.find((b) => b.id === id);
    this.crossPairs = [];
    const bookOf = (it) => {
      if (matches.same[it.id]) return matches.same[it.id];
      const ok = (id) => id && !no.has(`${it.id}|${id}`);
      // A book titled in the other script is a translation, whatever else matches (an ISBN, a link, the
      // words): Старий Лев's «Під скляним ковпаком» is not an edition of a reader's «The Bell Jar» (Max, 2026-10-23).
      // Such a pair is linked as a translation instead (linkTranslations).
      const same = (id) => {
        if (!ok(id)) return false;
        if (script(libOf(id)?.title || "", libOf(id)?.author) === script(it.title, it.author)) return true;
        // A collection is not a translation of one of its books: a bundle, or «1984. Колгосп тварин» that a reader's «1984» links to.
        const lt = libOf(id)?.title || "";
        if (it.bundle || /^комплект/i.test(it.title || "") || (!/\p{L}/u.test(lt) && norm(it.title) !== norm(lt))) return false;
        this.crossPairs.push([id, it.id]);
        return false;
      };
      if (isbnKey(it.isbn).length >= 10 && same(byIsbn.get(isbnKey(it.isbn)))) return byIsbn.get(isbnKey(it.isbn));
      // The same title by a different author is a different book: Жадан's «Арабески» is not Хвильовий's
      // (2026-10-22). An exact title wins over one with the author's name trimmed off («Жадан Арабески»).
      // A match through an original title («Марсіанин» / The Martian, «Чотири тисячі тижнів» / Four
      // Thousand Weeks) is a translation, not an edition: the two stay separate pages with shared readers
      // (Max, 2026-10-21/22), and linkTranslations pairs them. So two books merge only when their own
      // titles are written in the same script.
      for (const t of [it.title, it.altTitle]) {
        const found = (byTitle.get(norm(t)) || []).filter((x) => ok(x.id) && sameAuthor(x.author, it.author) && script(x.title, x.author) === script(it.title, it.author));
        const b = found.find((x) => x.exact) || found[0];
        if (b) return b.id;
      }
      // A short title («Дюна», under 6 letters) is the book when the original title and the author agree too:
      // КСД's «Дюна» (Dune, Френк Герберт) is a reader's «Дюна» (Dune, Frank Herbert) (Max, 2026-11-04).
      if (norm(it.altTitle)) {
        const b = (byPair.get(`${norm(workName(it.title))}|${norm(it.altTitle)}`) || []).find((x) => ok(x.id) && norm(x.author) && sameAuthor(x.author, it.author));
        if (b) return b.id;
      }
      // A shop that puts the series first («Нові Темні Віки. Колонія», Абук) sells the reader's «Колонія»:
      // the part after the series, as an exact title by the same author (Max, 2026-10-23: no covers on Кідрук).
      const tail = /^[^.:]{3,}[.:]\s+(.{3,})$/.exec(String(it.title || ""))?.[1];
      if (tail) {
        const b = (byTitle.get(norm(tail)) || []).find((x) => x.exact && ok(x.id) && sameAuthor(x.author, it.author) && script(x.title, x.author) === script(tail, it.author));
        if (b) return b.id;
      }
      // …and one that puts it after («Присяжник. Хроніки Буресвітла. Книга 3» is a reader's «Присяжник», Max 2026-10-30).
      // The whole title's script counts, not the head's: «Sapiens. Основи цивілізації. Том 2» is not Max's «Sapiens» (2026-10-30).
      const head = /^([^.:]{3,}?)[.:]\s+\S/.exec(String(it.title || ""))?.[1];
      if (head && it.series) {
        const b = (byTitle.get(norm(head)) || []).find((x) => x.exact && ok(x.id) && sameAuthor(x.author, it.author) && script(x.title, x.author) === script(it.title, it.author));
        if (b) return b.id;
      }
      if (same(byUrl.get(pageKey(it.url)))) return byUrl.get(pageKey(it.url));
      for (const t of [it.title, it.altTitle]) {
        const b = (byWords.get(words(t)) || []).find((b) => names(b.author).some((n) => names(it.author).includes(n)));
        if (b && same(b.id)) return b.id;
      }
      return null;
    };

    // Among a work's paper editions equally on sale, one printed since 2022 leads (Max 2026-12-28). Most shops give no
    // year: then it is the year another shop gives the same ISBN, or the ISBN itself (978-617-8… is given out since
    // 2022). A page Max settled by hand (an edit, a cover, «Лишити цю», «main») keeps its edition.
    const isbnYear = new Map();
    for (const { item: it } of this.shelfItems.values()) {
      const [k, y] = [isbnKey(it.isbn), Number(it.year) || 0];
      if (k.length >= 10 && y > 1900) isbnYear.set(k, Math.min(isbnYear.get(k) || y, y));
    }
    const recent = (si) => {
      const it = si.item;
      if (it.format !== "папір" || !it.cover || it.bundle || it.volWork || /(том|випуск)\s*\d/iu.test(it.title) || this.comicLike(si)) return false; // not volumes, not comics
      const y = Number(it.year) || isbnYear.get(isbnKey(it.isbn)) || 0;
      return y ? y >= 2022 : String(it.isbn || "").replace(/\D/g, "").startsWith("9786178");
    };
    const picked = Object.keys(matches.covers || {}).map((k) => this.db.prepare("SELECT id FROM slugs WHERE slug = ?").get(k)?.id || k);
    const byHand = new Set([...Object.keys(this.edits()), ...picked, ...decided.same.map(([keep]) => keep)]);

    const seen = new Set();
    for (const g of new Set(groupOf.values())) {
      // A group can list an item twice after merges (a stale group joined again); counted twice, the work's
      // own item was hidden as its shelf's second edition and the work left search («Тигролови», 2026-10-28).
      // A new jacket («Керрі + суперобкладинка») is never the work's own page while the plain edition is there.
      const jacket = (it) => (JACKET.test(it.title || "") ? 1 : 0);
      const fresh = new Set(g.length > 1 && !g.some((si) => byHand.has(si.item.id)) ? g.filter(recent) : []);
      // The edition Max picked (matches.json «main») leads: its cover, text and publisher are the page's.
      const sorted = [...new Set(g)].sort((a, b) => (main.has(b.item.id) ? 1 : 0) - (main.has(a.item.id) ? 1 : 0) || (a.item.numDup ? 1 : 0) - (b.item.numDup ? 1 : 0) || (a.item.edition ? 1 : 0) - (b.item.edition ? 1 : 0) || jacket(a.item) - jacket(b.item) || FMT(a.item.format) - FMT(b.item.format) || (PICK[a.item.status] ?? 9) - (PICK[b.item.status] ?? 9) || (fresh.has(b) ? 1 : 0) - (fresh.has(a) ? 1 : 0) || a.item.id.localeCompare(b.item.id, "en", { numeric: true }));
      const canonical = g.map((si) => bookOf(si.item)).find(Boolean) || sorted[0].item.id;
      this.editions.set(canonical, sorted);
      const perShelf = new Set();
      for (const si of sorted) {
        if (si.item.id !== canonical) this.aliases.set(si.item.id, canonical);
        if (perShelf.has(si.shelf.id) && si.item.id !== canonical) this.hidden.add(si.item.id);
        perShelf.add(si.shelf.id);
        si.item.editions = g.length; // for the cards
      }
      const vw = g.find((si) => si.item.volWork);
      if (vw) this.volWork.set(canonical, vw.item.volWork);
      seen.add(canonical);
      // An item of a join-only shop that matched nothing else (no other shop's edition, no reader's book) stays out.
      if (g.every((si) => si.shelf.joinOnly) && canonical === sorted[0].item.id) for (const si of g) this.hidden.add(si.item.id);
    }
    // 3. What the owner decided on /admin/dupes: [keep, dup] pairs; dup and everything folded into it
    // become editions of keep, whichever kind of work each is (a shelf item or a library book).
    const fold = (keep, dup) => {
      const k = this.canonical(keep);
      const d = this.canonical(dup);
      if (k === d || !this.isWork(k) || !this.isWork(d)) return;
      for (const [alias, c] of this.aliases) if (c === d) this.aliases.set(alias, k);
      this.aliases.set(d, k);
      const eds = [...(this.editions.get(k) || []), ...(this.editions.get(d) || [])];
      const dsi = this.shelfItems.get(d);
      if (dsi && !eds.includes(dsi)) eds.push(dsi);
      const ksi = this.shelfItems.get(k);
      if (ksi && !eds.includes(ksi)) eds.unshift(ksi);
      if (eds.length) this.editions.set(k, eds);
      this.editions.delete(d);
    };
    // A pair in matches.json «different» wins over an old decision: «Лазарус» and its second book «Лазарус. Змій» were
    // joined by one (2026-12-27).
    const never = new Set(matches.different.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));
    for (const [keep, dup] of decided.same) if (!never.has(`${keep}|${dup}`)) fold(keep, dup);
    // A comic or graphic novel after a book we have is that book in one more format, a «Комікс» row in its «Де
    // взяти» (Max, 2026-10-30, «Діти капітана Ґранта» after Verne); catalogpasses.js adapt finds them.
    for (const [id, orig] of Object.entries(this.adaptLinks())) {
      const si = this.shelfItems.get(id);
      if (!si || !this.isWork(orig)) continue;
      si.item.adapted = true;
      fold(orig, id);
    }
    // Readers' own volumes of one work (see above) join the work's page.
    for (const [keep, ids, name] of libFolds) {
      for (const id of ids) fold(keep, id);
      this.volWork.set(this.canonical(keep), name);
    }
    this.linkSeries(matches.volumes || {});
  }

  // ---- comic adaptations (catalogpasses.js adapt) ----
  // A shop item that may be a comic: our genre «комікси» (the shop's or Haiku's), comic words in its title or
  // series, or a description that calls it a comic or a graphic version.
  comicLike(si) {
    const it = si.item;
    if (COMIC_WORDS.test([it.title, it.series || "", ...(it.genres || [])].join(" "))) return true;
    if ((this.aiGenres().get(it.id) || []).includes("комікси")) return true;
    return COMIC_BLURB.test(it.blurb || "");
  }
  // The book Haiku says this item adapts, if the catalog has it: the Ukrainian title first, then the original's.
  // Not the item's own page, and not another comic.
  adaptOrigin(id, a) {
    const self = this.adaptLinks()[id] ? id : this.canonical(id); // once folded, its canonical is the original
    const si0 = this.shelfItems.get(id);
    const comic = (w) => {
      const c = this.canonical(w);
      const si = this.shelfItems.get(c);
      return c === self || (!!si && (this.aiAnswers("adapt").get(c)?.kind === "adaptation" || COMIC_WORDS.test(si.item.title)));
    };
    // A Ukrainian comic goes to the Ukrainian book, not to its original: «Про тиранію. Графічна версія» found
    // «On Tyranny» (trial, 2026-10-30).
    const cyr = (t) => /[а-яіїєґ]/i.test(t || "");
    const local = (c) => {
      if (!cyr(si0?.item.title) || cyr(this.book(c, { edited: false, borrow: false })?.title)) return c;
      const uk = [...(this.translations?.get(c) || [])].find((t) => !comic(t) && cyr(this.book(t, { edited: false, borrow: false })?.title) && !isRussian(this.book(t, { edited: false, borrow: false })));
      return uk ? this.canonical(uk) : c;
    };
    // A title Haiku gives a little otherwise («Гобіт, або Туди і звідти назад» for «Гобіт, або Туди і звідти»):
    // a work by that author whose title starts with the part before the first comma, period or colon.
    const { byTitle } = this.workIndex();
    for (const title of [a.ukrainian_title, a.title].filter(Boolean)) {
      const w = this.findWork({ title, author: a.author, not: comic });
      if (w) return local(this.canonical(w));
      const head = ntitle(String(title).split(/[,.:(]/)[0]);
      if (head.length < 4) continue;
      for (const [k, ws] of byTitle) {
        if (k !== head && !k.startsWith(`${head} `)) continue;
        const w = ws.find((x) => !comic(x.id) && sameAuthor(a.author, x.author));
        if (w) return local(this.canonical(w.id));
      }
    }
    // Already on the book's page as one of its editions (the volumes rule joined the graphic «Sapiens» to the
    // book): it only needs its «Комікс» row. Not when the item is that page itself.
    if (self !== id && si0 && this.comicLike(si0) && !COMIC_WORDS.test(this.shelfItems.get(self)?.item.title || "")) return self;
    return null;
  }
  adaptLinks() {
    return JSON.parse(this.db.get("adapt:links") || "{}");
  }
  // links: item -> original for the items just answered, null for one that is no longer an adaptation.
  setAdaptLinks(links) {
    this.aiAnswersChanged("adapt");
    const all = this.adaptLinks();
    for (const [id, orig] of Object.entries(links)) if (orig) all[id] = orig;
    else delete all[id];
    this.db.set("adapt:links", JSON.stringify(all));
    this.saveDecisions(this.decisions());
    this.indexSlugs();
  }


  // Is this id a work we know: a library book or a shelf item?
  isWork(id) {
    return !!(this.lib.books[id] || this.seedBooks.some((b) => b.id === id) || this.shelfItems.has(id));
  }

  // ---- the owner's decisions on look-alikes (/admin/dupes), kept in meta `merges` ----
  decisions() {
    try {
      const d = JSON.parse(this.db.get("merges") || "{}");
      return { same: Array.isArray(d.same) ? d.same : [], different: Array.isArray(d.different) ? d.different : [], translations: Array.isArray(d.translations) ? d.translations : [] };
    } catch {
      return { same: [], different: [], translations: [] };
    }
  }
  // A translation and its original (Max, 2026-10-21: «як доєднати укр переклад до оригіналу»): reading
  // one counts for the other, as with the pairs in matches.json.
  decideTranslation(a, b) {
    const d = this.decisions();
    a = this.workId(a);
    b = this.workId(b);
    if (!a || !b || a === b || !this.isWork(a) || !this.isWork(b)) return false;
    if (!d.translations.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) d.translations.push([a, b]);
    this.saveDecisions(d);
    return true;
  }
  // Authors with both foreign-titled and Cyrillic-titled books not yet linked as translations: the owner
  // picks the original for each translation on /admin/dupes.
  translationCandidates() {
    const latin = (t) => /[a-z]/i.test(t) && !/[а-яіїєґ]/i.test(t);
    const cyr = (t) => /[а-яіїєґ]/i.test(t);
    const out = [];
    for (const a of this.authors?.list || []) {
      const books = a.ids.map((id) => this.book(id)).filter(Boolean);
      const linked = (b, side) => side.some((o) => this.translations.get(b.id)?.has(o.id));
      const foreign = books.filter((b) => latin(b.title));
      const uk = books.filter((b) => cyr(b.title));
      if (!foreign.length || !uk.length) continue;
      const open = uk.filter((b) => !linked(b, foreign));
      if (!open.length) continue;
      const row = (b) => ({ id: b.id, title: b.title, href: b.href, readers: this.readersOf(b.id).length });
      out.push({ author: { name: a.name, href: a.href }, foreign: foreign.map(row), uk: open.map(row) });
    }
    return out.sort((x, y) => y.uk.reduce((n, b) => n + b.readers, 0) + y.foreign.reduce((n, b) => n + b.readers, 0) - x.uk.reduce((n, b) => n + b.readers, 0) - x.foreign.reduce((n, b) => n + b.readers, 0));
  }
  // For the owner on an author's page (Max, 2026-10-21: «кнопка "Позначити як переклад"»): the author's
  // foreign-titled books to pick an original from, and for each work the original it is linked to,
  // with the index of that decision when the owner made it (so it can be undone).
  translationPairing(author) {
    const latin = (t) => /[a-z]/i.test(t) && !/[а-яіїєґ]/i.test(t);
    const books = author.ids.map((id) => this.book(id)).filter(Boolean);
    const foreign = books.filter((b) => latin(b.title)).map((b) => ({ id: b.id, title: b.title }));
    const decided = this.decisions().translations;
    const linked = {};
    for (const b of books) {
      const o = foreign.find((f) => f.id !== b.id && this.translations.get(b.id)?.has(f.id));
      if (!o) continue;
      const i = decided.findIndex(([x, y]) => (x === b.id && y === o.id) || (x === o.id && y === b.id));
      linked[b.id] = { ...o, index: i >= 0 ? i : null };
    }
    // An original that already has its Ukrainian edition is not offered again (Max, 2026-10-25: «пропонує книги у
    // яких вже є пара»); the original Haiku named for the book, when one of ours looks like it, comes first.
    const free = foreign.filter((f) => ![...(this.translations.get(f.id) || [])].some((t) => /[а-яіїєґ]/i.test(this.book(t)?.title || "")));
    const main = (t) => norm(String(t).split(/[:.(]/)[0]);
    const options = {};
    for (const b of books) {
      if (linked[b.id] || !/[а-яіїєґ]/i.test(b.title)) continue;
      const o = this.aiOrigs().get(b.id)?.title;
      // The exact title first: Haiku's «Animal Farm» picked «Animal Farm / 1984» over «Animal Farm» (Max, 2026-11-01).
      const g = o && (free.find((f) => main(f.title) === main(o)) || free.find((f) => main(f.title) && (main(f.title).startsWith(main(o)) || main(o).startsWith(main(f.title)))));
      options[b.id] = g ? [g, ...free.filter((f) => f !== g)] : free;
    }
    return { foreign, linked, options };
  }
  // decide(ids, keep): every id in ids becomes an edition of keep; decide(ids, null): they are different books.
  // An id or a /book/<slug> address, as the owner may paste either.
  workId(x) {
    x = String(x || "").trim().replace(/^.*\/book\//, "").replace(/[?#].*$/, "");
    return this.canonical(this.slugs?.get(x) || x);
  }
  decide(ids, keep) {
    const d = this.decisions();
    ids = [...new Set(ids.map((id) => this.workId(id)))];
    if (keep) {
      keep = this.workId(keep);
      for (const id of ids) if (id !== keep && !d.same.some(([k, x]) => k === keep && x === id)) d.same.push([keep, id]);
    } else {
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (!d.different.some(([a, b]) => (a === ids[i] && b === ids[j]) || (a === ids[j] && b === ids[i]))) d.different.push([ids[i], ids[j]]);
    }
    this.saveDecisions(d);
  }
  // Many «same» decisions at once ([[ids, keep]]), with one rebuild at the end (catalogpasses.js dupes).
  decideMany(groups) {
    const d = this.decisions();
    for (const [ids, keep] of groups) {
      const k = this.workId(keep);
      for (const id of new Set(ids.map((i) => this.workId(i)))) if (id !== k && !d.same.some(([a, x]) => a === k && x === id)) d.same.push([k, id]);
    }
    this.saveDecisions(d);
  }
  // /admin/volumes: fold the volumes of one work into one book, or stop (linkEditions).
  setVolumesMore(on) {
    this.db.set("volumes:more", on ? "1" : "0");
    this.saveDecisions(this.decisions());
    this.indexSlugs();
  }
  setVolumesOn(on) {
    this.db.set("volumes:on", on ? "1" : "0");
    this.saveDecisions(this.decisions());
    this.indexSlugs();
  }
  // «Окремі книжки» there: the shelf items themselves, since folded volumes share one canonical id.
  keepApart(ids) {
    const d = this.decisions();
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (!d.different.some(([a, b]) => (a === ids[i] && b === ids[j]) || (a === ids[j] && b === ids[i]))) d.different.push([ids[i], ids[j]]);
    this.saveDecisions(d);
    this.indexSlugs();
  }
  undecide(kind, index) {
    const d = this.decisions();
    if (d[kind]) d[kind].splice(index, 1);
    this.saveDecisions(d);
  }
  saveDecisions(d) {
    this.db.set("merges", JSON.stringify(d));
    this.linkEditions();
    this.migrateEntries();
    this.linkTranslations();
    this._works = null;
    this.indexSearch();
  }

  // ---- series ----
  // Numbered volumes of one series on a shelf («Коли завмирає серце, том перший» … шостий, plus the
  // bundle) fold into one card: the bundle when the shelf sells one, else volume one. Each volume keeps
  // its own page; every page of the series lists all volumes. Volume numbers come from the titles,
  // or from matches.json when the titles carry none (Lobster's «Бобів усесвіт»).
  linkSeries(volumes = {}) {
    this.series = new Map(); // item id -> { name, items: [{ shelf, item }] }
    const groups = new Map();
    const { volumeOf } = require("./catalogs");
    for (const si of this.shelfItems.values()) {
      const it = si.item;
      // An item read before the title pattern knew a numbering (Богдан's «Експансія. Кн. 3») gets it here.
      const v = !it.series && !it.bundle && volumeOf(it.title);
      if (v) (it.series = v.series), (it.volume = v.volume);
      if (!it.series || it.volWork || it.numDup) continue; // the volumes of one work are one book, not a series; «Назва. Книга 1» is «Назва»
      if (volumes[it.id]) it.volume = volumes[it.id];
      const key = `${si.shelf.id}|${norm(it.series)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(si);
    }
    // «Хроніки Амбера. П’ятикнижжя Корвіна. Том 1» and «…Мерліна. Том 2» are one series on the shelf, «Хроніки Амбера».
    const kin = new Map(); // shelf|parent name -> keys of single-item groups whose series is «parent. …»
    for (const [key, g] of groups) {
      const series = g[0].item.series;
      if (g.length > 1 || !series.includes(". ")) continue;
      const parent = `${key.slice(0, key.indexOf("|"))}|${norm(series.slice(0, series.lastIndexOf(". ")))}`;
      if (!kin.has(parent)) kin.set(parent, []);
      kin.get(parent).push(key);
    }
    for (const [parent, keys] of kin) {
      const all = [...(groups.get(parent) || []), ...keys.flatMap((k) => groups.get(k))];
      if (all.length < 2) continue;
      const name = groups.get(parent)?.[0].item.series || all.at(-1).item.series.slice(0, all.at(-1).item.series.lastIndexOf(". "));
      for (const k of keys) groups.delete(k);
      for (const si of all) si.item.series = name;
      groups.set(parent, all);
    }
    for (const g of groups.values()) {
      if (g.length < 2 || !g.some((si) => si.item.volume || si.item.bundle)) continue; // a label like «Шеклі» is not a series
      const sorted = [...g].sort((a, b) => (a.item.bundle ? 1 : 0) - (b.item.bundle ? 1 : 0) || (a.item.volume || 99) - (b.item.volume || 99) || a.item.id.localeCompare(b.item.id, "en", { numeric: true }));
      // Богдан sells each of «Хроніки Амбера : у 10 кн.» in three printings: the list shows one of each, in stock first.
      const one = new Map();
      for (const si of sorted) {
        const k = norm(si.item.title);
        if (!one.has(k) || (PICK[si.item.status] ?? 9) < (PICK[one.get(k).item.status] ?? 9)) one.set(k, si);
      }
      const items = sorted.filter((si) => one.get(norm(si.item.title)) === si);
      const head = g.find((si) => si.item.bundle) || items[0];
      const singles = items.filter((si) => !si.item.bundle);
      const numbered = new Set(singles.map((si) => si.item.volume).filter(Boolean));
      const ser = { name: head.item.series, head: head.item.id, items, volumes: numbered.size === singles.length || !numbered.size ? singles.length : Math.max(numbered.size, ...numbered) };
      for (const si of sorted) {
        this.series.set(si.item.id, ser);
        si.item.volumes = ser.volumes;
        if (si !== head) this.hidden.add(si.item.id);
      }
    }
  }

  // The works of one of our genres (built with the search index), and the genre a /genre/<slug> names.
  genreBooks(g) {
    return this.genreIdx?.get(g) || [];
  }
  genreBySlug(slug) {
    return [...OUR_GENRES].find((g) => slugify(g) === slug) || "";
  }

  canonical(id) {
    return this.aliases.get(id) || id;
  }

  // A shop feed's row for a work, from a map by the id that led the page when the feed was read: another edition may
  // lead it now (matches.json «main», a new edition), and an unchanged feed (304) is not matched again.
  rowOf(links, id) {
    const c = this.canonical(id);
    return links[c] || links[id] || (this.editions.get(c) || []).map((e) => links[e.item.id]).find(Boolean);
  }

  // Shelf items worth a card: one per work per shelf.
  visible(shelf) {
    return shelf.items.filter((it) => !this.hidden.has(it.id));
  }

  load() {
    const db = this.db;
    this.lib = { books: {} };
    this.entries = new Map(); // reader id -> { book id -> entry }
    this.readerV = new Map(); // reader id -> how many times their entries changed (social.js)
    this.loadV = (this.loadV || 0) + 1; // everything read again: social.js counts everyone again
    this.subs = new Map(); // reader id -> [shelf id]
    for (const r of db.prepare("SELECT id, data FROM books").all()) {
      // Books the event collector added that Max took out (romance, 2026-11-17: «Прибери»): gone from the database.
      if (DROPPED.has(r.id) && JSON.parse(r.data).source === "calendar") {
        db.prepare("DELETE FROM books WHERE id = ?").run(r.id);
        continue;
      }
      this.lib.books[r.id] = JSON.parse(r.data);
    }
    for (const r of db.prepare("SELECT * FROM entries").all()) this.entriesOf(r.reader)[r.book] = { status: r.status, year: r.year, rating: r.rating, note: tidyNote(r.note), ...(r.memo ? { memo: r.memo } : {}), copy: r.copy, order: r.ord, ...(r.added ? { added: r.added } : {}), ...(r.updated ? { updated: r.updated } : {}), ...(r.bumped ? { bumped: r.bumped } : {}), ...(r.read_on ? { readOn: r.read_on } : {}), ...(r.kids ? { kids: true } : {}) };
    for (const r of db.prepare("SELECT reader, shelf FROM subscriptions").all()) this.subscriptions(r.reader).push(r.shelf);
  }

  // A reader's entries (made on first touch) and subscriptions.
  entriesOf(reader) {
    if (!this.entries.has(reader)) this.entries.set(reader, {});
    return this.entries.get(reader);
  }
  subscriptions(reader) {
    if (!this.subs.has(reader)) this.subs.set(reader, []);
    return this.subs.get(reader);
  }
  // A reader who is gone (deleted account): their rows are already deleted by auth.js.
  forgetReader(reader) {
    this.entriesV = (this.entriesV || 0) + 1;
    this.readerV.set(reader, (this.readerV.get(reader) || 0) + 1);
    this.entries.delete(reader);
    this.subs.delete(reader);
    this.db.prepare("DELETE FROM rated WHERE reader = ?").run(reader);
    this.db.prepare("DELETE FROM reviewed WHERE reader = ?").run(reader);
  }

  writeEntry(reader, id, e) {
    this.entriesV = (this.entriesV || 0) + 1; // social.js keeps what it counts from the entries until this changes
    this.readerV.set(reader, (this.readerV.get(reader) || 0) + 1); // and counts again only this reader's
    for (const f of this.entryHooks || []) f(reader); // lists.js: «Мої фаворити»
    if (!e) return this.db.prepare("DELETE FROM entries WHERE reader = ? AND book = ?").run(reader, id);
    // The day it was read holds only while the book is read in that year (a year changed by hand drops it).
    if (e.readOn && !(e.status === "read" && e.year && e.readOn.startsWith(`${e.year}-`))) delete e.readOn;
    this.db
      .prepare("INSERT INTO entries (reader, book, status, rating, year, note, copy, ord, added, updated, kids, read_on, memo, bumped) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (reader, book) DO UPDATE SET status = excluded.status, rating = excluded.rating, year = excluded.year, note = excluded.note, memo = excluded.memo, copy = excluded.copy, ord = excluded.ord, added = excluded.added, updated = excluded.updated, kids = excluded.kids, read_on = excluded.read_on, bumped = excluded.bumped")
      .run(reader, id, e.status || "", e.rating ?? null, e.year ?? null, e.note || "", e.copy || "", e.order ?? null, e.added || null, e.updated || null, e.kids ? 1 : 0, e.readOn || null, e.memo || "", e.bumped || null);
  }

  // A book another process made (the site, while this is the jobs process): read its row.
  readBook(id) {
    const row = this.db.prepare("SELECT data FROM books WHERE id = ?").get(id);
    if (row) this.lib.books[id] = JSON.parse(row.data);
    return !!row;
  }

  writeBook(id) {
    const b = this.lib.books[id];
    if (b) this.db.prepare("INSERT OR REPLACE INTO books (id, data) VALUES (?, ?)").run(id, JSON.stringify(b));
    else this.db.prepare("DELETE FROM books WHERE id = ?").run(id);
  }

  // Entries saved under an edition id (before editions were linked, or by a shelf that changed) move to the work.
  migrateEntries() {
    for (const [reader, entries] of this.entries) {
      for (const [id, e] of Object.entries(entries)) {
        const c = this.canonical(id);
        if (c === id) continue;
        const cur = entries[c];
        entries[c] = cur ? mergeEntries(cur, e) : e;
        delete entries[id];
        this.db.tx(() => (this.writeEntry(reader, c, entries[c]), this.writeEntry(reader, id, null)));
      }
    }
  }

  // Re-home readers' entries from one work to another (after a mis-merge split two books apart, the
  // entries that migrated onto the wrong one stay there). readers: user ids, or every reader when empty.
  moveEntries(from, to, readers = []) {
    const a = this.canonical(from);
    const b = this.canonical(to);
    if (a === b || !this.isWork(a) || !this.isWork(b)) return 0;
    let n = 0;
    for (const [reader, entries] of this.entries) {
      if (readers.length && !readers.includes(reader)) continue;
      const e = entries[a];
      if (!e) continue;
      entries[b] = entries[b] ? mergeEntries(entries[b], e) : e;
      delete entries[a];
      this.db.tx(() => (this.writeEntry(reader, b, entries[b]), this.writeEntry(reader, a, null)));
      n++;
    }
    return n;
  }

  seed() {
    const max = readJson(path.join(SEED, "max.json"));
    const lib = { name: max.name, books: {}, entries: {}, subscriptions: [], seeded: new Date().toISOString() };
    for (const e of max.entries) lib.entries[e.book] = { status: "read", year: e.year, rating: e.rating, note: e.noteMd || e.note, copy: "", order: e.order };
    // Paper books in the office: known ones get "paper", the rest are added as books without a status.
    let office = [];
    try {
      office = readJson(path.join(SEED, "office.json"));
    } catch {
      /* no office list */
    }
    const idx = new Map();
    for (const b of this.seedBooks) {
      idx.set(norm(b.title), b.id);
      if (b.altTitle) idx.set(norm(b.altTitle), b.id);
    }
    let order = max.entries.length;
    for (const o of office) {
      if (RU.test(o.title) || RU.test(o.author)) continue;
      const n = norm(o.title);
      let id = OFFICE_MATCHES[o.n] || idx.get(n);
      if (!id) for (const [k, v] of idx) if (k.length > 6 && (n.startsWith(k) || k.startsWith(n))) { id = v; break; }
      if (id) {
        lib.entries[id] ??= { status: "", year: null, rating: null, note: "", copy: "", order: order++ };
        lib.entries[id].copy = "paper";
      } else {
        id = slugify(o.title);
        while (lib.books[id] || this.seedBooks.some((b) => b.id === id)) id += "-2";
        lib.books[id] = { id, title: o.title, author: o.author, cover: "", tags: [], links: [], source: "office" };
        lib.entries[id] = { status: "", year: null, rating: null, note: "", copy: "paper", order: order++ };
      }
    }
    return lib;
  }

  // ---- books ----

  book(id, { edited = true, borrow = true } = {}) {
    id = this.canonical(id);
    const own = this.lib.books[id];
    const seed = own || this.seedBooks.find((b) => b.id === id);
    const si = seed ? null : this.shelfItems.get(id);
    const b = seed || (si && this.fromShelfItem(si.shelf, si.item));
    if (!b) return null;
    const eds = this.editions.get(id);
    const ser = [id, ...(eds || []).map((e) => e.item.id)].map((i) => this.series.get(i)).find(Boolean);
    const out = eds ? { ...b, editions: eds.map(({ shelf, item }) => ({ ...this.fromShelfItem(shelf, item), shelf })) } : { ...b };
    // A shop's edition note is not the book's name (Max, 2026-10-21: «як мені прибрати "Подарункове видання"»);
    // the «Де взяти» rows keep it, so the reader can tell the editions apart.
    if (si && workName(b.title)) out.title = workName(b.title);
    // Details Google Books gave from another book's record are not shown (wrongGoogle).
    const wrong = own && wrongGoogle(b);
    if (wrong) {
      out.links = b.links.filter((l) => l.label !== "Google Books");
      if ([b.cover, b.coverFrom].some((c) => String(c || "").includes(`id=${wrong}&`))) out.cover = "";
      if (b.blurbSource === "Google Books") delete out.blurb;
      if (!b.ol) delete out.published, delete out.pages;
    }
    if (this.volWork.has(id)) {
      out.title = this.volWork.get(id); // «Злет і падіння Третього Райху», not «… Том 1»
      if (out.altTitle) out.altTitle = volumeWork(out.altTitle) || volumeWorkMore(out.altTitle) || out.altTitle; // «Plutarch's Lives», not «… Vol. III»
    }
    // A Books.md title that carries the author's name («Жадан Арабески», «Genome, Matt Ridley») takes the
    // name a shop gives the same book, once an edition with that name is linked.
    if (seed && eds) {
      const a = new Set(norm(b.author).split(" ").filter((w) => w.length >= 3));
      const ws = norm(b.title).split(" ").filter((w) => !a.has(w));
      if (ws.length && ws.length < norm(b.title).split(" ").length) {
        const e = eds.find(({ item }) => norm(item.title) === ws.join(" "));
        if (e) out.title = e.item.title;
      }
    }
    // A Russian row (a reader's import, «Гарри Поттер и Орден Феникса») that Ukrainian shop editions joined is shown
    // as the Ukrainian book: its name and language come from the first Ukrainian edition (2026-11-15).
    if (eds && edited && isRussian(out)) {
      // Ukrainian letters in the edition's own name: a shop's «Рейс (мовою оригіналу)» marked «українська» is not one.
      // A name with none of those letters («Цитадель», «Ребекка») goes by the author's: «Антуан де Сент-Екзюпері», marked
      // Ukrainian by the shop (2026-12-24: one reader's Russian import hid the Ukrainian «Цитадель» from its author's page).
      const ukrainian = (e) => /[іїєґ]/i.test(e.title || "") || (/^(uk|укр)/i.test(e.language || "") && /[а-я]/i.test(e.title || "") && !/[ыэъё]/i.test(e.title || "") && /[іїєґ]/i.test(e.author || ""));
      const uks = out.editions.filter((e) => !isRussian(e) && ukrainian(e) && !/мовою оригіналу/i.test(e.title || ""));
      const uk = uks.find((e) => !/(?:^|[\s.,(])том\s*\d/i.test(e.title)) || uks[0]; // «Цитадель», not «Цитадель. Том 2»
      if (uk) {
        out.title = workName(uk.title) || uk.title;
        out.language = uk.language || "українська";
        if (uk.author && /[іїєґ]/i.test(uk.author)) out.author = uk.author;
        out.ruRow = true;
      }
    }
    if (ser) out.series = { name: ser.name, head: ser.head, volumes: ser.volumes, items: ser.items.map(({ shelf, item }) => ({ ...this.fromShelfItem(shelf, item), shelf, work: this.canonical(item.id), href: this.href(item.id) })) };
    out.tags = this.genresOf(id, b, eds);
    const lang = !out.language && this.aiLangs().get(id);
    // Only to hide: a «uk» answer leaves the word guesses as they are, since Haiku called a few Russian
    // titles Ukrainian («День бульдозериста», trial v2), and a Russian book shown is worse than one hidden.
    if (lang === "ru") out.language = lang;
    // A book picked in search from Wikidata has Wikidata's Ukrainian name of the work for its title, which says nothing
    // of a Ukrainian edition (Max 2026-11-05: «Кривавий меридіан» shown as «Українською», no shop has it). A work
    // written in another language (its Wikidata title, or Haiku's «translation» answer) is not called Ukrainian.
    if (own && b.source === "search" && !out.language && !(b.links || []).some((l) => l.label === "Google Books")) {
      const qid = (b.links || []).map((l) => /wikidata\.org\/wiki\/(Q\d+)$/.exec(l.url || "")?.[1]).find(Boolean);
      const orig = qid ? require("./authors").workOrig(this, qid) : "";
      if (qid && ((orig && !/[а-яіїєґ]/i.test(orig)) || this.aiOrigs().get(id)?.kind === "translation")) out.ukLabel = true;
    }
    const ai = edited && this.aiGenres().get(id);
    if (ai?.length) out.tags = [...ai, ...out.tags.filter((t) => !OUR_GENRES.has(t))];
    // A year before 1800 on a reader's book is Open Library's or an import's noise far more often than a real
    // date («Lolita» 1777, Max 2026-10-23); the owner can still set one in «Редагувати».
    if (Number(out.published) < 1800) delete out.published;
    // The year Haiku gives for the work's first publication, where we have none (catalogpasses.js year).
    if (!out.published && edited) {
      const y = this.aiAnswers("year").get(id);
      if (y?.known === "yes" && y.year > 0) out.published = y.year;
    }
    // A year an import brought may be an edition's (Google Books) or a stray record's: Haiku's check of it wins
    // (catalogpasses.js firstyear; Max 2027-01-02). «Вибрані твори» are no one work: their year is only an edition's.
    if (out.published && edited) {
      const y = this.aiAnswers("firstyear").get(id);
      if (y?.kind === "collection" || COLLECTED.test(out.title || "")) delete out.published;
      else if (y?.kind === "work" && y.year > 0 && Math.abs(y.year - out.published) > 1) out.published = y.year;
    }
    if (this.covers?.has(id)) out.cover = this.covers.get(id);
    // A book a reader added by hand or imported has no cover; its catalog editions do («Сила інтровертів»).
    else if (!out.cover) out.cover = (out.editions || []).find((e) => e.cover && !e.adapted)?.cover || "";
    // A cover Haiku judged a bad scan, a blank binding or another book (catalogpasses.js covers) is not shown,
    // as long as it is still that picture; a placeholder looks better.
    if (out.cover && this.hiddenCovers()[id] === out.cover) out.cover = (out.editions || []).find((e) => e.cover && e.cover !== out.cover && !e.adapted)?.cover || "";
    // No description of its own (a reader's import, an Amazon link; Max 2026-10-25: «The Five Dysfunctions of a
    // Team» showed an empty «Про книжку»): a catalog edition's, else the Ukrainian translation's, named as such;
    // else the short one Haiku wrote (catalogpasses.js blurb; its answers are stored only by a whole-catalog run).
    // An English description on a Ukrainian edition (Open Library's Kindle blurb on a reader's «Солярис», Max
    // 2026-10-25) is not shown; the book then borrows one or gets Haiku's.
    if (out.blurb && /[а-яіїєґ]/i.test(out.title || "") && !/[а-яіїєґ]/i.test(out.blurb.slice(0, 300))) delete out.blurb;
    // Readeat's text comes with its SEO questions and a buy-and-delivery paragraph (Max 2026-10-26): cleaned like a shop's.
    if (out.blurb && out.blurbSource === "Readeat") out.blurb = require("./catalogs").about(out.blurb, 3000);
    if (!out.blurb && borrow) {
      const e = (out.editions || []).find((x) => x.blurb && !x.adapted);
      if (e) (out.blurb = e.blurb), (out.blurbSource = e.shelf?.name || "");
      else {
        const t = [...(this.translations?.get(id) || [])].map((x) => this.book(x, { edited: false, borrow: false })).find((x) => x?.blurb && /[а-яіїєґ]/i.test(x.title) && !isRussian(x));
        if (t) (out.blurb = t.blurb), (out.blurbSource = [t.blurbSource || this.shelfItems.get(t.id)?.shelf.name, `українське видання «${t.title}»`].filter(Boolean).join(", "));
        // The publisher's description from MEGOGO BOOKS' feed (megogo.js info), before Haiku's short one.
        else if (this.megogo()[id]?.[0]) (out.blurb = this.megogo()[id][0]), (out.blurbSource = "MEGOGO BOOKS");
        else if (edited) {
          const a = this.aiAnswers("blurb").get(id);
          // A word with Latin and Cyrillic letters mixed («adresоване», trial v2) marks a broken answer.
          if (a?.known === "yes" && a.text && !/[a-z][а-яіїєґ]|[а-яіїєґ][a-z]/i.test(a.text)) (out.blurb = a.text), (out.blurbSource = "Claude, коротко про книжку");
        }
      }
    }
    // A title cut short by an import keeps a dangling separator («Diary of Samuel Pepys -», Max 2026-10-23).
    out.title = String(out.title || "").replace(DANGLING, "") || out.title;
    // The owner's hand edits (/admin/book/:id) win over the catalogs and outlive their refreshes.
    const fix = edited && this.edits()[id];
    if (fix) {
      for (const k of EDITABLE) if (fix[k]) out[k] = k === "pages" ? Number(fix[k]) : fix[k];
      // The owner's «Основний жанр» is the book's only genre (Max 2026-10-26: «Кав'ярня «Пряний гарбузик»» kept «любовні романи» next to it).
      if (fix.genre) out.tags = [fix.genre, ...(out.tags || []).filter((t) => t !== fix.genre && !OUR_GENRES.has(t))];
      if (fix.blurb) out.blurbSource = "";
      out.edited = fix;
    }
    // A Ukrainian edition names its author in Ukrainian too («Еріх Марія Ремарк», not «Erich Maria
    // Remarque»; Max 2026-10-23), when the author pages know the Ukrainian name. Search keeps both.
    // A Ukrainian author's name is Ukrainian on any book («Макс Кідрук»).
    if (!fix?.author && out.author && !/[а-яіїєґ]/i.test(out.author)) {
      const uk = this.authors?.ukName(out.author, /[а-яіїєґ]/i.test(out.title || ""));
      if (uk) (out.authorOrig = out.author), (out.author = uk);
    }
    out.href = this.slugs ? this.href(id) : `/book/${encodeURIComponent(id)}`;
    return out;
  }

  // The book's tags with our genres first: from its own tags and its editions' shop shelves, and when those
  // name no genre but «художня», from its translation's or original's (Max 2026-10-23: the Ukrainian
  // «Володар перснів» showed no «Фентезі»). The shop's own names stay after ours.
  genresOf(id, b, eds) {
    const own = b.tags || [];
    const names = [...own, ...(eds || []).filter(({ item }) => !item.adapted).flatMap(({ item }) => item.genres || [])]; // a comic after it is not a comic
    let ours = ourGenres(names);
    if (!ours.some((g) => g !== "художня")) {
      for (const t of this.translations?.get(id) || []) {
        const tb = this.lib.books[t] || this.shelfItems.get(t)?.item || this.seedBooks.find((x) => x.id === t);
        // Haiku's genres of the translation before its guessed ones (an original made by addOriginals showed the
        // Open Library guess «Підліткові · Історія» of «Кривавий меридіан» until its own turn in the queue).
        ours = [...new Set([...ours, ...ourGenres([...(this.aiGenres().get(t) || tb?.tags || tb?.genres || []), ...(this.editions.get(t) || []).flatMap(({ item }) => item.genres || [])])])];
      }
    }
    // Still none: MEGOGO BOOKS' categories for it (megogo.js info; Max 2026-11-26).
    if (!ours.some((g) => g !== "художня")) {
      const cats = this.megogo()[id]?.[1];
      if (cats?.length) ours = [...new Set([...ourGenres(cats), ...ours])];
    }
    // A classic is not genre romance, whatever its subjects say (Max 2026-10-23: «Лоліта» was «Любовні романи»).
    if (ours.includes("класика")) ours = ours.filter((g) => g !== "любовні романи");
    // A specific genre first, then «художня».
    ours.sort((x, y) => (x === "художня") - (y === "художня"));
    return [...new Set([...ours.slice(0, 3), ...own])];
  }

  // ---- the owner's hand edits of a book's title, author, description and cover, kept in meta `edits` ----
  edits() {
    if (this._edits) return this._edits;
    try {
      this._edits = JSON.parse(this.db.get("edits") || "{}") || {};
    } catch {
      this._edits = {};
    }
    return this._edits;
  }
  // One field of the owner's fix, the rest kept (the «російська / не російська» buttons on /admin/russian).
  editField(id, k, v) {
    id = this.canonical(id);
    return this.editBook(id, { ...(this.edits()[id] || {}), [k]: v });
  }
  // Books on readers' shelves that may be Russian yet pass isRussian(): a Cyrillic title without і ї є ґ,
  // or an author written the Russian way, with no language the owner or a catalog set (/admin/russian).
  russianSuspects() {
    const out = [];
    const ids = new Set([...this.entries.values()].flatMap((e) => Object.keys(e)).map((i) => this.canonical(i)));
    for (const id of ids) {
      const b = this.book(id);
      if (!b || b.edited?.language || isRussian(b) || /^(uk|укр)/i.test(b.language || "")) continue;
      const cyr = /[а-я]/i.test(b.title) && !/[іїєґ]/i.test(`${b.title} ${b.author}`);
      if (!cyr || langGuess(b.title) === "uk") continue;
      out.push({ ...b, readers: this.readersOf(id).length });
    }
    return out.sort((a, b) => b.readers - a.readers || a.title.localeCompare(b.title, "uk"));
  }

  // An empty field goes back to what the catalog says.
  editBook(id, patch) {
    id = this.canonical(id);
    if (patch.cover && this.isBlankCover(patch.cover)) patch = { ...patch, cover: "" };
    this._isRu = null;
    this._edits = null; // the other process (the site or the jobs) may have changed them since
    const all = { ...this.edits() };
    const fix = {};
    for (const k of EDITABLE) {
      const v = k === "blurb" ? String(patch[k] ?? "").replace(/\r\n?/g, "\n").trim() : String(patch[k] ?? "").replace(/\s+/g, " ").trim();
      if (v && !(k === "genre" && !OUR_GENRES.has(v)) && !(k === "published" && !/^-?\d{1,4}$/.test(v)) && !(k === "pages" && !/^[1-9]\d{0,4}$/.test(v))) fix[k] = v;
    }
    if (Object.keys(fix).length) all[id] = fix;
    else delete all[id];
    this.db.set("edits", JSON.stringify(all));
    this._edits = all;
    this._works = null;
    this.indexBooks([id]);
    return this.book(id);
  }

  overviewUk() {
    if (!this._overviewUk || this._overviewUk.raw !== this.db.get("overview:uk")) {
      const raw = this.db.get("overview:uk");
      this._overviewUk = { raw, map: JSON.parse(raw || "{}") };
    }
    return this._overviewUk.map;
  }

  // book() plus its translations, for the book page (kept out of book() so the two don't recurse).
  bookPage(id) {
    const b = this.book(id);
    const translations = b && this.translationsOf(b.id);
    // The Ukrainian title from Wikidata is named only while no catalog has it: not as a translation, and
    // not as an edition either (MEGOGO Books gives «Марсіанин» the original title, so it joins The Martian).
    // Wikidata's, else the one an overview names («Українською роман вийшов … як «Бункер. Ілюзія»», server.js).
    const uk = (b && (this.ukTitles?.[b.id]?.uk || this.overviewUk()[b.id])) || "";
    const inCatalog = translations?.length || (b?.editions || []).some((e) => norm(e.title) === norm(uk) || /[а-яіїєґ]/i.test(e.title));
    // The original Haiku named, while no catalog has it (aiOrigs).
    const o = b && !translations.length && /[а-яіїєґ]/i.test(b.title || "") && this.aiOrigs().get(b.id);
    // The page lists one book per language (Max, 2026-11-01, Atlas Shrugged: three «Українською» too many): a part of
    // a book already listed («Атлант розправив плечі. Частина друга. Або — Або» under «Атлант розправив плечі») is in
    // the series block, and a Russian edition is not shown on a page in another language. The links stay for the rest.
    const ru = (t) => isRussian(this.book(t.id, { edited: false, borrow: false }) || t);
    const partOf = (t, o) => o !== t && norm(t.title).startsWith(norm(o.title) + " ") && volTitle(t.title, o.title);
    const twins = (translations || []).filter((t) => (isRussian(b) || !ru(t)) && !translations.some((o) => partOf(t, o)));
    return b && { ...b, translations, twins, ukTitle: inCatalog ? "" : uk, origTitle: o?.title || "", origAuthor: o?.title ? o.author : "", cycle: this.cycleOf(b.id) };
  }

  // A shop's description is cleaned (catalogs.about) once, not on every page that shows the book: a book page
  // builds every edition of itself and every book in its blocks, and on 2026-10-25 that cleaning was a third of
  // what a crawler's book page cost.
  fromShelfItem(shelf, it) {
    return { id: it.id, title: it.title, author: it.author, altTitle: it.altTitle || "", cover: it.cover, tags: it.genres || [], links: [{ label: shelf.name, url: it.url }], source: shelf.id, shelf: shelf.id, blurb: shelf.id === "ksd" ? ksdBlurb(blurbOf(it.blurb)) : blurbOf(it.blurb), price: it.price, status: it.status, expected: it.expected || "", language: shopLanguage(it), edition: it.edition || "", isbn: it.isbn || "", volume: it.volume || 0, bundle: !!it.bundle, format: it.format || (shelf.kind === "free" ? "e-book" : shelf.kind === "audio" ? "аудіо" : "папір"), narrator: it.narrator || "", duration: it.duration || "", subscription: !!it.subscription, adapted: !!it.adapted, ...(it.files?.length ? { files: it.files } : {}), ...(it.kindle ? { kindle: true } : {}), ...(it.app ? { app: true } : {}), issued: /^\d{4}$/.test(it.year || "") ? it.year : "" };
  }

  addBook({ title, author, cover, links, source = "manual", ...more }, { index = true } = {}) {
    const base = slugify(title);
    let id = base;
    for (let n = 2; this.book(id); n++) id = `${base}-${n}`;
    this.lib.books[id] = { id, title: title.trim(), author: (author || "").trim(), cover: cover || "", tags: [], links: links || [], source, ...more };
    this.writeBook(id);
    this._works = null;
    if (index) this.indexSlugs(), this.indexBooks([id]);
    this.queueBooks([id], source);
    return this.lib.books[id];
  }

  // The original of a reader's translated book, a book of its own when no catalog has it (Max 2026-11-05: «чи в нас
  // з'явиться автоматична оригінальна версія» of «Кривавий меридіан»). Its title and author come from Haiku's
  // answer (ai_orig, Latin titles only, never Russian) or, for a foreign work picked in search from Wikidata, from
  // its original title and the author's English name on Wikidata. It is paired as the translation's original
  // (linkTranslations), and its own checks (Open Library details, cover, genres) come through the queue.
  addOriginals(ids) {
    const wd = JSON.parse(this.db.get("authors:wd") || "{}");
    const enOf = new Map(Object.values(wd).filter((a) => a.uk && a.en && !/[а-яіїєґ]/i.test(a.en)).map((a) => [norm(a.uk), a.en]));
    const made = [];
    for (const x of new Set(ids)) {
      const id = this.canonical(x);
      const own = this.lib.books[id];
      if (!own || own.source === "original" || this.translations?.get(id)?.size) continue;
      const b = this.book(id);
      if (!b || isRussian(b) || !/[а-яіїєґ]/i.test(b.title || "")) continue;
      const ai = this.aiOrigs().get(id);
      let title = ai?.kind === "translation" ? ai.title : "";
      let author = title ? ai.author : "";
      if (!title && b.ukLabel && b.altTitle && !/[а-яіїєґ]/i.test(b.altTitle)) {
        title = b.altTitle;
        author = String(b.author || "").split(/\s*,\s*/).map((n) => enOf.get(norm(n)) || "").filter(Boolean).join(", ");
      }
      if (!title || !author || /[а-яіїєґ]/i.test(`${title} ${author}`)) continue;
      // A catalog has it after all: pairing is linkTranslations' work. The translation itself, found by its
      // original title (altTitle), is no such book.
      const had = this.findWork({ title, author });
      if (had && this.canonical(had) !== id) continue;
      made.push(this.addBook({ title, author, cover: "", links: [], source: "original", of: id, ...(b.published ? { published: b.published } : {}) }, { index: false }).id);
    }
    if (made.length) this.indexSlugs(), this.indexBooks(made), this.linkTranslations();
    return made;
  }

  // The original of a shop's translation, asked for in chat (Max 2026-11-11: «/book/dovira зʼєднай з оригіналом»):
  // addOriginals makes them only for readers' books. matches.json «originals» [{title, author, of, published}]:
  // each made once as a book of its own (meta `originals:seeded`), then its checks come through the queue, and it is
  // paired with the translation as the owner's pair, so it can be undone on /admin/dupes. The other way round,
  // «editions» [{title, author, of, cover, yakaboo, isbns, pages, published}]: a Ukrainian edition on sale that no
  // catalog of ours has, `of` its original (Max 2026-12-23, «Червоний голод»: «невже досі немає перекладу?»).
  seedOriginals() {
    let list = [];
    try {
      const { originals = [], editions = [] } = readJson(path.join(SEED, "matches.json"));
      list = [...originals, ...editions.map((e) => ({ ...e, uk: true }))];
    } catch {
      /* none */
    }
    let done;
    try {
      done = new Set(JSON.parse(this.db.get("originals:seeded") || "[]"));
    } catch {
      done = new Set();
    }
    const made = [];
    const pairs = [];
    for (const { title, author, of, published, uk, cover = "", yakaboo, isbns, pages } of list) {
      const key = `${of}|${title}`;
      const other = this.workId(of);
      if (done.has(key) || !title || !author || !this.isWork(other)) continue; // not in the catalogs yet: next start
      done.add(key);
      // The original is found by its Ukrainian title too (workIndex): that is no edition yet.
      const had = this.findWork({ title, author, isbns });
      if (had && this.canonical(had) !== other) {
        pairs.push(uk ? [other, had] : [had, other]);
        continue;
      }
      const more = { ...(published ? { published } : {}), ...(isbns ? { isbns } : {}), ...(pages ? { pages } : {}) };
      const id = this.addBook({ title, author, cover, links: [], ...(uk ? { source: "tip" } : { source: "original", of: other }), ...more }, { index: false }).id;
      made.push(id);
      pairs.push(uk ? [other, id] : [id, other]);
      // Its Yakaboo page goes where directlinks.js keeps them: the next run reads the price and the stock.
      if (yakaboo) this.db.set("direct:links", JSON.stringify({ ...JSON.parse(this.db.get("direct:links") || "{}"), [id]: { y: [yakaboo, "папір"] } }));
    }
    this.db.set("originals:seeded", JSON.stringify([...done]));
    if (made.length) this.indexSlugs(), this.indexBooks(made);
    for (const [a, b] of pairs) this.decideTranslation(a, b);
    if (pairs.length) this.linkTranslations();
    return { made, paired: pairs.length };
  }

  // New books wait in `book_queue` for their checks in the jobs process (newbooks.js): every way a book comes
  // in, a reader's or a catalog's (Max, 2026-10-27: «можливо нам треба саме черга, а не просто розклад»).
  queueBooks(ids, source) {
    const put = this.db.prepare("INSERT OR IGNORE INTO book_queue (id, source, added) VALUES (?, ?, ?)");
    const at = new Date().toISOString();
    for (const id of ids) put.run(id, source || "", at); // no tx: a caller may hold one
  }

  // Everything read again from the database, as at a start: the jobs process, before it checks books the site added.
  fresh() {
    this.load();
    this.loadShelves();
    this.entriesV = (this.entriesV || 0) + 1;
  }

  // A shop's «no picture» stand-in taken for a cover (Google Books' «image not available», Amazon's 60×40 «No
  // image»; @daryna's import 2026-11-07): thumbs.js spots it, and it is never set as a cover again.
  isBlankCover(src) {
    return !!src && !!this.db.get(`blankcover:${src}`);
  }
  dropBlankCover(src) {
    if (!src) return 0;
    this.db.set(`blankcover:${src}`, String(Date.now()));
    let n = 0;
    for (const row of this.db.prepare("SELECT id, data FROM books").all()) {
      const b = JSON.parse(row.data);
      if (b.cover === src || b.coverFrom === src) this.updateBook(row.id, { cover: "", coverFrom: "", coverKept: "" }), n++;
    }
    this._edits = null;
    for (const [id, e] of Object.entries(this.edits())) if (e.cover === src) this.editBook(id, { ...e, cover: "" }), n++;
    return n;
  }

  // Books got details from outside (enrich.js, readeat.js): new ISBNs, titles, covers. Pairing them with the shops'
  // editions goes over the whole catalog (~5 s on production), and the site stood still that long after every import
  // and hand-added book (2026-12-29, an ad's morning: 80 s by 11:00). So the web process writes only these books'
  // search rows (~30 ms); the pairing comes with the new books' queue: the jobs run it and the site reloads.
  detailsFound(ids) {
    this._works = null; // new ISBNs: imports and catalog items can find these books now
    if (process.env.CHYTAI_ROLE === "web") return this.indexBooks(ids);
    this.linkEditions();
    this.indexSearch();
  }

  updateBook(id, patch) {
    if ((patch.cover && this.isBlankCover(patch.cover)) || (patch.coverFrom && this.isBlankCover(patch.coverFrom))) patch = { ...patch, cover: "", coverFrom: "", coverKept: "" };
    // The row as it is now: the site and the jobs (jobs.js) are two processes, each with its own copy.
    const row = this.db.prepare("SELECT data FROM books WHERE id = ?").get(id);
    if (row) this.lib.books[id] = JSON.parse(row.data);
    const b = this.lib.books[id] || this.book(id);
    if (!b) return null;
    const copy = { ...b, ...patch, id };
    this.lib.books[id] = copy; // seed and shelf books become own copies once edited
    this.writeBook(id);
    return copy;
  }

  // ---- finding a work from the outside (the Goodreads import) ----
  // Every work by ISBN and by title: the library and the shelves, with original titles and the
  // Ukrainian titles Wikidata knows for foreign books.
  workIndex() {
    if (this._works) return this._works;
    const byIsbn = new Map();
    const byTitle = new Map(); // norm(title) -> [{ id, author }]
    const put = (t, id, author) => {
      const k = ntitle(t);
      if (k.length < 2) return;
      const list = byTitle.get(k) || byTitle.set(k, []).get(k);
      if (!list.some((w) => w.id === id)) list.push({ id, author: author || "" });
    };
    for (const b of [...this.seedBooks, ...Object.values(this.lib.books)]) {
      const id = this.canonical(b.id);
      const own = this.lib.books[b.id] || b;
      for (const i of isbnsOf(own)) byIsbn.set(i, id);
      for (const t of [own.title, own.altTitle, b.title, b.altTitle]) put(t, id, own.author || b.author);
    }
    for (const { item } of this.shelfItems.values()) {
      const id = this.canonical(item.id);
      if (isbnKey(item.isbn).length >= 10 && !byIsbn.has(isbnKey(item.isbn))) byIsbn.set(isbnKey(item.isbn), id);
      for (const t of [item.title, item.altTitle]) put(t, id, item.author);
    }
    for (const [id, { uk, ukAuthor }] of Object.entries(this.ukTitles || {})) if (this.book(id)) put(uk, this.canonical(id), ukAuthor);
    return (this._works = { byIsbn, byTitle });
  }

  // Every work with exactly this title (or original title): a pasted list often has titles only.
  worksTitled(title) {
    return [...new Set((this.workIndex().byTitle.get(norm(title)) || []).map((w) => w.id))];
  }

  // The work a bare title from a pasted list names, or null (Max's Apple Books list, 2026-10-28: «The Blade
  // Itself», «Шьоґун» came out «Не знайшли»). Several works under the title, all by one author (the English
  // edition a reader brought and the Ukrainian one with it as its original title): the one titled so itself.
  // No work of that very title: the one whose title is it before a dot, a colon or a bracket («Шьоґун. Книга 1»),
  // when every such book is by one author.
  workForTitle(title) {
    const key = norm(title);
    if (key.length < 4) return null;
    // A reader's own book under the title by someone else (a Goodreads «1984» credited to its reteller, Michael
    // Dean) does not make the title ambiguous when the catalog's books under it are all by one author (Max,
    // 2026-11-04: a bare «1984» in Roman's list became a new book four times over). For a title without Latin
    // letters («1984») the Ukrainian edition goes first: the list is a Ukrainian reader's.
    const latin = /[a-z]/i.test(title);
    const one = (ids) => {
      let books = ids.map((id) => this.book(id)).filter(Boolean);
      const solid = books.filter((b) => this.shelfItems.has(b.id) || this.lib.books[b.id]?.source === "books.md");
      if (solid.length && solid.every((b) => sameAuthor(b.author || "", solid[0].author || ""))) books = books.filter((b) => solid.includes(b) || sameAuthor(b.author || "", solid[0].author || ""));
      if (!books.length || !books.every((b) => sameAuthor(b.author || "", books[0].author || ""))) return null;
      const rank = (b) => (norm(b.title) === key ? 0 : 2) + (b.author ? 0 : 1) + (!latin && !/\p{Script=Cyrillic}/u.test(b.author || "") ? 0.5 : 0);
      return this.canonical(books.reduce((best, b) => (rank(b) < rank(best) ? b : best)).id);
    };
    const titled = this.worksTitled(title);
    if (titled.length) return one(titled);
    const head = (t) => norm(String(t || "").split(/\s*[.:(]\s|,\s+(?:or|або|чи)\s/i)[0].split(/[:(]/)[0]);
    const hits = this.search(title, { limit: 10, alias: false }).filter((h) => !isRussian(h.book) && [h.book.title, h.book.altTitle].some((t) => head(t) === key));
    return hits.length ? one(hits.map((h) => h.book.id)) : null;
  }

  // The work for a book named from outside ({ title, author, isbns }), or null. An ISBN is enough on
  // its own; a title needs the same author (a surname in common, in either alphabet, a typo allowed),
  // unless only one work has that title and the title is not a single short word.
  findWork({ title, author = "", isbns = [], not = null }) {
    const index = this.workIndex();
    const byIsbn = index.byIsbn;
    // `not`: works to pass over (a comic's own page when its original is looked for, adaptOrigin).
    const byTitle = not ? { get: (t) => (index.byTitle.get(t) || []).filter((w) => !not(w.id)) } : index.byTitle;
    for (const i of isbns) if (byIsbn.has(isbnKey(i))) return byIsbn.get(isbnKey(i));
    const names = authorNames;
    const mine = names(author);
    const alike = (a) => mine.length > 0 && names(a).length > 0 && sameAuthor(author, a);
    // The title as given, then without a subtitle after a colon («Sapiens: A Brief History of Humankind»).
    const variants = [...new Set([ntitle(title), ntitle(String(title).split(/[:(]/)[0]), ntitle(String(title).split(/\.\s/)[0])].filter((t) => t.length >= 2))];
    for (const t of variants) {
      const found = byTitle.get(t) || [];
      const byAuthor = found.filter((w) => alike(w.author));
      // The edition in the alphabet the author was named in: «1984 — Джордж Орвелл» is the Ukrainian book.
      const cyr = (a) => /\p{Script=Cyrillic}/u.test(a || "");
      if (byAuthor.length) return (byAuthor.find((w) => cyr(w.author) === cyr(author)) || byAuthor[0]).id;
      if (found.length === 1 && t === ntitle(title) && (t.includes(" ") || t.length >= 8) && (!norm(author) || !names(found[0].author).length)) return found[0].id;
    }
    return null;
  }

  // Put rows of an import on a reader's shelf: each row is an entry with either the id of a work it
  // matched or the book to make ({ title, author, isbns, goodreadsId }). A book the reader already has
  // keeps what it had and takes only what was missing. Rows come in the order they should sit in.
  importEntries(reader, rows, { source = "goodreads" } = {}) {
    const entries = this.entriesOf(reader);
    let order = Object.values(entries).reduce((m, e) => Math.max(m, e.order ?? -1), -1) + 1;
    const now = new Date().toISOString();
    const result = { added: 0, updated: 0, created: [] };
    this.db.tx(() => {
      for (const r of rows) {
        let id = r.id && this.book(r.id) ? this.canonical(r.id) : null;
        if (id && r.cycle && this.lib.books[id] && !this.lib.books[id].cycle) (this.lib.books[id].cycle = r.cycle), this.writeBook(id);
        if (!id) {
          const base = slugify(r.title);
          id = base;
          for (let n = 2; this.book(id); n++) id = `${base}-${n}`; // «1984-3», not «1984-2-2»
          this.lib.books[id] = { id, title: r.title.trim(), author: (r.author || "").trim(), cover: "", tags: [], links: [], source, ...(r.isbns?.length ? { isbns: r.isbns } : {}), ...(r.cover ? { cover: r.cover } : {}), ...(r.ol ? { ol: r.ol } : {}), ...(r.published ? { published: r.published } : {}), ...(r.blurb ? { blurb: r.blurb, blurbSource: r.blurbSource || "" } : {}), ...(r.pages ? { pages: r.pages } : {}), ...(r.links?.length ? { links: r.links } : {}), ...(r.goodreadsId ? { goodreads: r.goodreadsId } : {}), ...(r.cycle ? { cycle: r.cycle } : {}), ...(r.appleId ? { apple: r.appleId } : {}) };
          this.writeBook(id);
          result.created.push(this.lib.books[id]);
        }
        // An import is history, not news: the entry is dated when the book was read (or added) on Goodreads,
        // so a hundred old books don't fill the feed as «сьогодні» (Max, 2026-10-20). An entry the reader
        // already had keeps its own date.
        const imported = { status: r.status || "", year: r.year && !this.publishedYear(id, r.year) ? r.year : null, rating: r.rating ?? null, note: tidyNote(r.note) || "", ...(r.memo ? { memo: r.memo } : {}), copy: r.copy || "", order: order++, added: r.added || now.slice(0, 10), updated: r.read || r.touched || r.added || now, ...(/^\d{4}-\d\d-\d\d/.test(r.read || "") ? { readOn: r.read.slice(0, 10) } : {}), ...(r.kids ? { kids: true } : {}) };
        const cur = entries[id];
        entries[id] = cur ? { ...mergeEntries(cur, imported), updated: cur.updated || cur.added || imported.updated } : imported;
        this.writeEntry(reader, id, entries[id]);
        if (entries[id].rating != null && entries[id].rating !== (cur?.rating ?? null)) this.logRating(reader, id, entries[id].rating, now, source);
        this.logReview(reader, id, cur?.note, entries[id].note, now, source);
        cur ? result.updated++ : result.added++;
      }
    });
    if (result.added >= SHELF_IMPORT) this.db.prepare("INSERT INTO shelf_imports (reader, at, n, source) VALUES (?, ?, ?, ?)").run(reader, now, result.added, source);
    if (rows.some((r) => r.cycle)) this.linkCycles();
    if (result.created.length) {
      this._works = null;
      this.indexSlugs();
      this.indexBooks(result.created.map((b) => b.id));
      this.queueBooks(result.created.map((b) => b.id), source);
    }
    return result;
  }

  // ---- library entries ----

  entry(reader, id) {
    return (reader && this.entriesOf(reader)[this.canonical(id)]) || null;
  }

  // The reader's library membership by any id, edition ids included (for the shelf cards).
  inLibrary(reader) {
    if (!reader) return new Map();
    const entries = this.entriesOf(reader);
    const m = new Map(Object.entries(entries));
    for (const [w, ts] of this.translations || []) if (!m.has(w)) for (const t of ts) if (entries[t]) m.set(w, entries[t]);
    for (const [alias, c] of this.aliases) if (m.has(c)) m.set(alias, m.get(c));
    return m;
  }

  // A «read in» year that is the book's publication year (± 1) of an old book: a chat assistant over /mcp or a
  // pasted «Фундація (1951)» gave when the book came out, not when the reader read it (Vova, 2026-10-24:
  // «прочитано у 1952», and the edit form then refused it, «значення має бути більше 1990»).
  publishedYear(id, year) {
    if (!(year < 2000)) return false;
    const ids = [this.canonical(id), ...(this.translations?.get(this.canonical(id)) || [])];
    return ids.some((x) => Math.abs((Number(this.book(x)?.published) || 0) - year) <= 1);
  }

  // Imports of 10 books or more, newest first: [{ reader, at, n, source }] (social.feed's «shelf» lines).
  shelfImports(limit = 50) {
    return this.db.prepare("SELECT * FROM shelf_imports ORDER BY at DESC LIMIT ?").all(limit);
  }

  setEntry(reader, id, patch) {
    id = this.canonical(id);
    if (!this.book(id)) return null;
    if (patch.note) patch = { ...patch, note: tidyNote(patch.note) };
    if (patch.year && this.publishedYear(id, patch.year)) patch = { ...patch, year: null };
    const entries = this.entriesOf(reader);
    // A new book goes after every other (not at the count of books: after a removal that gave two books one place,
    // and a book added after an import could land under older ones; a reader 2026-12-02, «рандомний порядок за день»).
    const last = Object.values(entries).reduce((m, e) => Math.max(m, e.order ?? -1), -1);
    const cur = entries[id] || { status: "", year: null, rating: null, note: "", copy: "", order: last + 1, added: new Date().toISOString().slice(0, 10) };
    const now = new Date().toISOString();
    const next = { ...cur, ...patch, updated: now };
    const thisYear = Number(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" }).slice(0, 4));
    // A book on the shelf («Читаю», «Хочу прочитати») that becomes «Прочитано» was read now, unless a year came with it:
    // one tap on the book page sends only the status (Max 2026-12-25, «куди рік пропав»). A book new to the shelf gets
    // its year from the caller (server.js /api/entry): from a chat it may have been read long ago.
    if (next.status === "read" && next.year == null && !("year" in patch) && entries[id] && !cur.kids && cur.status !== "read") next.year = thisYear;
    if (next.rating === "" || next.rating === undefined) next.rating = cur.rating ?? null;
    // Just marked «Прочитано» this year: today is the day it was read («Статистика» by months).
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
    if (next.status === "read" && cur.status !== "read" && !patch.readOn && String(next.year) === today.slice(0, 4)) next.readOn = today;
    // Back on «Хочу прочитати» from another status: on top of the list, as a book just added (see bumpWant).
    if (entries[id] && next.status === "want" && cur.status !== "want") Object.assign(next, { bumped: now.slice(0, 10), order: last + 1 });
    if (!next.kids) delete next.kids;
    if (!next.memo) delete next.memo;
    if (entries[id] && !isNews(cur, next)) next.updated = cur.updated; // may be empty in rows from before 2026-10-20
    entries[id] = next;
    this.writeEntry(reader, id, next);
    if (next.rating != null && next.rating !== (cur.rating ?? null)) this.logRating(reader, id, next.rating, now, "site");
    this.logReview(reader, id, cur.note, next.note, now, "site");
    return next;
  }

  // A wanted book put on «Хочу прочитати» once more goes back to the top of the list (Max 2026-12-28). Only its place
  // changes: `added` and `updated` stay, so it is no news in the feed.
  bumpWant(reader, id) {
    id = this.canonical(id);
    const entries = this.entriesOf(reader);
    const e = entries[id];
    if (e?.status !== "want" || e.kids) return false;
    const last = Object.values(entries).reduce((m, x) => Math.max(m, x.order ?? -1), -1);
    entries[id] = { ...e, bumped: new Date().toISOString().slice(0, 10), order: last + 1 };
    this.writeEntry(reader, id, entries[id]);
    return true;
  }

  // The weekly draw counts ratings set that week (draw.js); imports count too, they are the reader's own history.
  logRating(reader, id, rating, at, how) {
    this.db.prepare("INSERT INTO rated (reader, book, rating, at, how) VALUES (?, ?, ?, ?, ?)").run(reader, id, rating, at, how);
  }
  // A review where there was none, as others would see it (giveaway.js, Max 2026-12-28).
  logReview(reader, id, before, note, at, how) {
    if (!note || note === before || !publicNote(note).trim() || publicNote(before || "").trim()) return;
    this.db.prepare("INSERT INTO reviewed (reader, book, at, how) VALUES (?, ?, ?, ?)").run(reader, id, at, how);
  }

  removeEntry(reader, id) {
    id = this.canonical(id);
    delete this.entriesOf(reader)[id];
    this.writeEntry(reader, id, null);
    // A book someone typed in by hand goes with the last entry that had it.
    if (this.lib.books[id]?.source === "manual" && ![...this.entries.values()].some((e) => e[id])) {
      delete this.lib.books[id];
      this.writeBook(id);
    }
  }

  // Every library row of the reader with its book: newest year first, books without a year last, and
  // within a year the reader's order (Books.md order for Max). The year comes first so that a shelf built
  // in several steps (an import after books added by hand, two imports) never shows a year twice
  // (Max, 2026-10-20: «каша з роками» on an imported shelf).
  // Within a year (and under «Без дати»), books added here come first, the last added on top (Max,
  // 2026-10-22): by the order they came in, then the time of the last change (two books that shared a place
  // before 2026-12-02); Books.md rows have no `added` and keep their own order below them. Under «Без дати»
  // (wanted books) the day added goes first: before 2026-12-02 a book added by hand could get a lower place than
  // an import's books (a reader: «бачити, яка книга остання»); within a year the order is the import's, by date read.
  // Within a year the books with a day read (`readOn`) come first, the last read on top (Max 2026-12-19: a book
  // added in October and finished in December sat under books finished before it), a book being read by the day it was marked; the rest keep the order above.
  // A wanted book added again (`bumped`) counts as added that day.
  library(reader) {
    const since = (e) => (e.status === "want" && e.bumped) || e.added || "";
    // Started today = on top beside today's finished ones, not below by the old import order (Max 2026-12-26).
    const day = (e) => e.readOn || (e.status === "reading" && e.year != null && (e.updated || "").slice(0, 10)) || "";
    const rank = (a, b) =>
      day(b).localeCompare(day(a)) ||
      (!since(a) || !since(b)
        ? (since(a) ? 0 : 1) - (since(b) ? 0 : 1) || (a.order ?? 0) - (b.order ?? 0)
        : (a.year == null ? since(b).localeCompare(since(a)) : 0) || (b.order ?? 0) - (a.order ?? 0) || (b.updated || "").localeCompare(a.updated || ""));
    return Object.entries(reader ? this.entriesOf(reader) : {})
      .map(([id, e]) => ({ id, ...e, book: this.book(id) }))
      .filter((r) => r.book)
      .sort((a, b) => (b.year ?? -1) - (a.year ?? -1) || rank(a, b));
  }

  // ---- shelves and subscriptions ----

  shelf(id) {
    return this.shelves.find((s) => s.id === id) || null;
  }

  // The publisher a book page names over its title. The book's own shelf may be a shop of a format (Абук's
  // audio, Book.ua's e-books): those sell what others publish, so a real publisher among its editions wins
  // (Max 2026-12-06, «Слово про будинок «Слово»» showed «Абук», it is Віхола's). A publisher's own shelf
  // first, else an edition's publisher name that is one of our shelves, else that name as plain text; only a
  // shop's exclusive keeps the shop.
  publisherOf(book) {
    if (!book) return null;
    const own = book.shelf && this.shelf(book.shelf);
    if (!own) return null;
    // «Видавництво Старого Лева»'s shop sells other publishers' books too, its items name them (bot №20, 2026-12-25:
    // «Темний шлях» is «Стилет і стилос»'s).
    if (own.kind === "publisher" && !(own.id === "starylev" && String(book.edition || "").trim())) return { shelf: own };
    if (own.kind === "publisher") {
      const other = String(book.edition).trim();
      const s = this.publisherShelf(other);
      return s ? { shelf: s } : String(book.author || "").includes(other) ? { shelf: own } : { name: other };
    }
    const eds = [...(book.editions || [])].sort((a, b) => (b.format === "папір") - (a.format === "папір"));
    for (const e of eds) {
      const s = e.shelf && this.shelf(e.shelf);
      if (s?.kind === "publisher") return { shelf: s };
    }
    const names = [...eds.map((e) => e.edition), book.edition].map((n) => String(n || "").trim()).filter(Boolean);
    for (const n of names) {
      const s = this.publisherShelf(n);
      if (s) return { shelf: s };
    }
    const name = names.find((n) => !String(book.author || "").includes(n)); // a shop put the author there once
    return name ? { name } : { shelf: own };
  }

  // Our shelf of a publisher named in a shop's item; «Видавництво Старого Лева» is our «Старий Лев».
  publisherShelf(name) {
    const key = (n) => norm(String(n).toLowerCase().replace(/видавництв\p{L}*|видавнича група|в-во/gu, " ").replace(/старого лева/, "старий лев"));
    return this.shelves.find((x) => x.kind === "publisher" && key(x.name) === key(name)) || null;
  }

  subscribed(reader, id) {
    return !!reader && this.subscriptions(reader).includes(id);
  }

  toggleSubscription(reader, id) {
    if (!this.shelf(id)) return null;
    const on = !this.subscribed(reader, id);
    this.subs.set(reader, on ? [...this.subscriptions(reader), id] : this.subscriptions(reader).filter((s) => s !== id));
    this.db.prepare(on ? "INSERT OR IGNORE INTO subscriptions (reader, shelf) VALUES (?, ?)" : "DELETE FROM subscriptions WHERE reader = ? AND shelf = ?").run(reader, id);
    return on;
  }
}

module.exports = { otherTitle, wrongGoogle, aiNote, publicNote, publicEntry, DROPPED, fromOpenLibrary, sameCover, sameAuthor, editDistance, OPEN_LIBRARY, mainGenres, ntitle, isRussian, shopLanguage, langGuess, Store, slugify, soundOf, norm, workName, OWNER };

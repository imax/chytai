// The catalog passes on aipass.js (Max, 2026-10-24: «Ідеї клас, беремо всі», and covers: «ми вчора пододавали
// багато "старих" обкладинок від перших редакцій, які зараз виглядають не дуже»). Each is a trial for now:
// Haiku's answer next to what the site has, on /admin/ai/<key>; applying comes after Max has looked.

const { AiPass } = require("./aipass");
const { isRussian, langGuess, norm, ntitle, sameAuthor, mainGenres } = require("./store");

const CYR = /[а-яіїєґ]/i;
const clip = (s, n) => String(s || "").replace(/\s+/g, " ").slice(0, n);
const publishers = (b) => [...new Set([...(b.links || []), ...(b.editions || []).flatMap((e) => e.links || [])].map((l) => l.label).filter(Boolean))].slice(0, 4).join(", ");
const about = (b, n = 400) =>
  [
    `Title: ${b.title}`,
    b.altTitle ? `Original title: ${b.altTitle}` : "",
    b.author ? `Author: ${b.author}` : "",
    b.published ? `Year on the site: ${b.published}` : "",
    publishers(b) ? `Publisher or shop: ${publishers(b)}` : "",
    b.blurb ? `Description: ${clip(b.blurb, n)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

// Two author pages are one person only if their surnames start with the same two letters once transliterated («Совелл» and
// «Соуелл», «Haidt» and «Гайдт»): Haiku once named Lewis Carroll for Jane Carruth, a reteller of his book.
const { slugify } = require("./store");
const head = (name) => slugify(String(name || "").trim().split(/\s+/).pop()).replace(/^the-/, "").replace(/h/g, "g").replace(/k/g, "c").slice(0, 2);
const kin = (a, b) => a.names.some((x) => b.names.some((y) => head(x).length === 2 && head(x) === head(y)));

// The genres that get «Читати паралельно», by the book's first one (Max 2026-12-28, after the trial over all non-fiction:
// «Лише історія, війна, суспільство»). «війна» holds novels too: the model tells them apart.
const PARALLEL_GENRES = new Set(["історія", "війна", "суспільство"]);

function passes({ store, social, db, apiKey, log, thumbs = null }) {
  // Readers' works first: they are what people look at.
  const shelved = () => new Set(social.all().map((x) => store.canonical(x.id)));
  const works = () => {
    const mine = shelved();
    const ids = [...new Set([...mine, ...store.workIds()])];
    return ids.map((id) => store.book(id)).filter((b) => b && !isRussian(b));
  };
  const book = (b) => ({ id: b.id, title: b.title, author: b.author || "" });
  // An author's works as the author page sees them: an original and its translations are one, Ukrainian title
  // first; box sets and workbooks left out. Most read first, at most 60.
  const authorBooks = (a) => {
    const seen = new Set();
    const out = [];
    for (const id of a.ids) {
      const c = store.canonical(id);
      if (seen.has(c)) continue;
      const b = store.book(c);
      if (!b || isRussian(b) || b.bundle || /комплект|workbook|робочий зошит/i.test(`${b.title} ${b.altTitle || ""}`)) continue;
      const all = [b, ...store.translationsOf(c).map((t) => store.book(t.id)).filter(Boolean)];
      for (const x of all) seen.add(store.canonical(x.id));
      const uk = all.find((x) => CYR.test(x.title));
      const orig = all.find((x) => !CYR.test(x.title));
      const st = all.map((x) => social.stats(x.id)).find((x) => x.avg != null);
      out.push({ id: (uk || b).id, uk: uk?.title || "", orig: orig?.title || all.map((x) => x.altTitle).find((t) => t && !CYR.test(t)) || "", year: b.published || "", series: all.map((x) => store.seriesOf(x.id)).find(Boolean) || null, readers: all.reduce((n, x) => n + store.readersOf(x.id).length, 0), avg: st ? Math.round(st.avg * 10) / 10 : null });
    }
    return out.sort((x, y) => y.readers - x.readers).slice(0, 60);
  };

  // «ru» counts only when the copied words are Russian themselves (ы э ъ ё and no і ї є ґ, or Russian words): over the whole
  // catalog (2026-12-25) Haiku called 195 covers Russian and one was; this leaves 12 of them and still catches 81 of the trial's 94.
  const ruText = (t) => !/[іїєґ]/i.test(t) && (/[ыэъё]/i.test(t.replace(/«[ыэъё]»/gi, "")) || langGuess(t) === "ru");
  const ruCover = (a) => a?.language === "ru" && ruText(String(a.text || ""));
  const coverLang = {
    thinking: { type: "disabled" },
    maxTokens: 256,
    system: `You read book covers for Chytai, a Ukrainian book site. Say which language the text printed on this cover is in: «uk» Ukrainian, «ru» Russian, «other» any other language, «none» when there is no readable text or it can't be told. Ukrainian and Russian look alike: Ukrainian uses і, ї, є, ґ, Russian uses ы, э, ъ, ё. When the title is spelled the same in both, look at the author's name («Хуліо» is Ukrainian, «Хулио» Russian; «Чарльз Діккенс», «Чарльз Диккенс»), the subtitle, the series and the publisher. Bulgarian is «other». When nothing on the cover tells Ukrainian from Russian, answer «none», do not guess. In «text», copy the words that decided it, up to 8.`,
    schema: { type: "object", properties: { text: { type: "string" }, language: { type: "string", enum: ["uk", "ru", "other", "none"] } }, required: ["text", "language"], additionalProperties: false },
    facts: async (s) => {
      const file = await thumbs?.file(s.b.cover, 480);
      if (!file) throw new Error("обкладинка не відкрилась");
      return [{ type: "image", source: { type: "base64", media_type: "image/webp", data: require("fs").readFileSync(file).toString("base64") } }];
    },
    item: (s, a) => {
      const names = { uk: "українська", ru: "російська", other: "інша", none: "не видно" };
      return { ...book(s.b), thumb: s.b.cover, before: s.b.language || "без мови", after: a ? `${names[a.language]}: ${a.text}` : "", diff: ruCover(a) };
    },
  };

  // A work of this author whose title goes on after the given one: «Людство» → «Людство. Оптимістична історія», «Outlive» →
  // «Outlive: The Science & Art…» (the trial of `parallel` missed ~70 such). By the title's first word, 35 thousand titles.
  let firsts = { of: null, map: null };
  const longer = (title, author) => {
    const t = ntitle(title);
    if (!author || t.length < 4) return null;
    const { byTitle } = store.workIndex();
    if (firsts.of !== byTitle) {
      firsts = { of: byTitle, map: new Map() };
      for (const k of byTitle.keys()) {
        const w = k.split(" ")[0];
        (firsts.map.get(w) || firsts.map.set(w, []).get(w)).push(k);
      }
    }
    for (const k of firsts.map.get(t.split(" ")[0]) || []) {
      // Not a lone later volume («Дон Кіхот. Книга 2»).
      const w = k.startsWith(`${t} `) && !/^ (том|книга|частина|vol|volume|book|part) /.test(k.slice(t.length)) && byTitle.get(k).find((x) => x.author && sameAuthor(author, x.author) && !store.book(x.id)?.bundle);
      if (w) return w.id;
    }
    return null;
  };

  const defs = [
    {
      key: "dupes",
      name: "Дублікати",
      what: "Групи з /admin/dupes: та сама книжка (тоді яку сторінку лишити) чи різні.",
      system: `You help Chytai, a Ukrainian book site, clean duplicates. You get two or more catalog entries with the same author and a similar title. Say «same» when they are one work (editions, formats, a reissue, a title with or without a subtitle), «different» when they are different books (different volumes or parts, a companion book, a different work with a similar name), «unsure» when you can't tell. For «same», pick the entry to keep: the one with the fullest, most standard title and data.`,
      schema: { type: "object", properties: { verdict: { type: "string", enum: ["same", "different", "unsure"] }, keep: { type: "integer" } }, required: ["verdict", "keep"], additionalProperties: false },
      candidates: () => store.dupes().map((g) => ({ id: g.map((x) => x.id).join("|"), group: g })),
      facts: (s) => s.group.map((x, i) => `Entry ${i}:\n${about(store.book(x.id) || x, 200)}\nEditions in catalogs: ${x.editions}`).join("\n\n"),
      item: (s, a) => ({
        id: s.id,
        title: s.group.map((x) => x.title).join(" / "),
        author: s.group[0].author,
        before: `${s.group.length} окремі сторінки`,
        after: a ? (a.verdict === "same" ? `та сама, лишити «${s.group[a.keep]?.title || "?"}»` : a.verdict === "different" ? "різні книжки" : "не знає") : "",
        diff: a?.verdict === "same",
        links: s.group.map((x) => x.id),
      }),
      // «Same» merges into the page Haiku keeps, like «Лишити цю» on /admin/dupes (undo there); «different»
      // and «unsure» stay on that list for a human.
      apply: (items) => {
        const groups = items.filter((x) => x.answer.verdict === "same" && x.s.group[x.answer.keep]).map((x) => [x.s.group.map((g) => g.id), x.s.group[x.answer.keep].id]);
        if (groups.length) store.decideMany(groups);
        return groups.length;
      },
    },
    {
      key: "notbooks",
      name: "Не книжки",
      what: "Листівки, календарі, блокноти, набори, ігри та інше, що магазини тримають серед книжок.",
      system: `You help Chytai, a Ukrainian book site, keep its catalog to books. Given one item from a bookshop's catalog, say whether it is a book a person reads (any genre, including picture books, comics, poetry, audiobooks and box sets of books) or not a book: postcards, calendars, planners, notebooks, diaries to fill in, colouring or sticker books, puzzles, games, posters, bookmarks, gift certificates, merchandise. Answer «unsure» when you can't tell, and name what the item is in a few Ukrainian words.`,
      schema: { type: "object", properties: { kind: { type: "string", enum: ["book", "not_book", "unsure"] }, what: { type: "string" } }, required: ["kind", "what"], additionalProperties: false },
      candidates: () => {
        const mine = shelved();
        const all = works().filter((b) => !mine.has(b.id) && !store.lib.books[b.id]);
        const odd = /листів|календар|планер|блокнот|щоденник|розмальов|наліпк|пазл|гра\b|ігр|постер|плакат|закладк|сертифікат|набір|комплект|скетчбук|зошит|шопер|чашк|значк/i;
        return [...all.filter((b) => odd.test(b.title)), ...all.filter((b) => !odd.test(b.title))];
      },
      facts: (s) => about(s.b, 300),
      item: (s, a) => ({ ...book(s.b), before: "книжка", after: a ? (a.kind === "book" ? "книжка" : a.kind === "not_book" ? `не книжка: ${a.what}` : `не знає: ${a.what}`) : "", diff: a?.kind === "not_book" }),
      // Not-books leave the works (search, genres, recommendations) in linkEditions; the shop's shelf keeps them.
      apply: (items) => {
        store.aiAnswersChanged("notbooks");
        store.linkEditions();
        store.linkTranslations();
        store.indexSearch();
        return items.filter((x) => x.answer.kind === "not_book").length;
      },
    },
    {
      // Max 2026-10-30: «Діти капітана Ґранта. Том 1» Алексіса Нема за Верном «це якби ще один формат тієї самої
      // книжки… треба прив'язувати до оригіналу… не виводити в пошук і в рекомендації». Only comic-like shop items
      // are asked (store.comicLike, ~400 of 28 thousand); most comics are works of their own (manga, Marvel).
      key: "adapt",
      name: "Комікс-адаптації",
      what: "Комікси й графічні романи, зроблені за іншою книжкою: стають рядком «Комікс» у «Де взяти» оригіналу.",
      system: `You help Chytai, a Ukrainian book site. You get one comic-like item from a bookshop's catalog. Say «adaptation» when it is a comic, graphic novel or manga version of one specific earlier book (a novel, a story, a play, a non-fiction book), retelling that book's own text or story: «Дракула» drawn after Bram Stoker, a graphic version of «Sapiens», «1984. Графічний роман». Say «own» when it is a work of its own: an original comic or manga, a new story with characters of a book, film, game or TV series (spin-offs, «Відьмак» comics with new plots), an adaptation of a film, game or TV series, a comic biography or a non-fiction comic. Say «unsure» when you can't tell. For «adaptation», give the adapted book's title as published in Ukrainian if it is (else empty), its title in the original language, and its author.`,
      schema: { type: "object", properties: { kind: { type: "string", enum: ["adaptation", "own", "unsure"] }, ukrainian_title: { type: "string" }, title: { type: "string" }, author: { type: "string" } }, required: ["kind", "ukrainian_title", "title", "author"], additionalProperties: false },
      candidates: () => [...store.shelfItems.values()].filter((si) => !store.hidden.has(si.item.id) && store.comicLike(si)).map((si) => ({ id: si.item.id, si })),
      // The words that tell («Перший том графічної адаптації класичного роману Жуля Верна») are often at the end.
      facts: (s) => {
        const it = s.si.item;
        const blurb = String(it.blurb || "").replace(/\s+/g, " ");
        return [`Title: ${it.title}`, it.author ? `Author: ${it.author}` : "", `Publisher or shop: ${s.si.shelf.name}`, (it.genres || []).length ? `Shop's categories: ${it.genres.slice(0, 4).join(", ")}` : "", blurb ? `Description: ${blurb.length > 700 ? `${blurb.slice(0, 350)} … ${blurb.slice(-350)}` : blurb}` : ""].filter(Boolean).join("\n");
      },
      item: (s, a) => {
        const orig = a?.kind === "adaptation" ? store.adaptOrigin(s.id, a) : null;
        const named = a ? [a.ukrainian_title, a.title].filter(Boolean).join(" / ") : "";
        const after = !a ? "" : a.kind === "own" ? "окремий твір" : a.kind === "unsure" ? "не знає" : `адаптація «${named}» — ${a.author}: ${orig ? `→ «${store.book(orig)?.title}»` : "оригіналу в каталозі немає"}`;
        return { id: s.id, title: s.si.item.title, author: s.si.item.author || "", before: "окрема книжка", after, diff: !!orig, links: orig ? [s.id, orig] : [s.id] };
      },
      // An adaptation whose book we have becomes that book's edition (store.linkEditions, meta `adapt:links`).
      apply: (items) => {
        const links = {};
        for (const { s: sub, answer: a } of items) {
          links[sub.id] = (a.kind === "adaptation" && store.adaptOrigin(sub.id, a)) || null;
        }
        store.setAdaptLinks(links);
        return Object.values(links).filter(Boolean).length;
      },
    },
    {
      key: "series",
      name: "Серії",
      what: "Назва серії й номер книжки в ній там, де сайт серії не знає.",
      system: `You help Chytai, a Ukrainian book site, find book series. Given one book, say whether it belongs to a numbered or named series of separate books by its author (a novel cycle, a trilogy, a saga), and if so give the series name as it is commonly known in the language of this edition, and the book's number in it. Not a series: a publisher's imprint or collection, a standalone book, an anthology. Answer «unknown» when you are not sure which book this is.`,
      schema: { type: "object", properties: { series: { type: "string", enum: ["yes", "no", "unknown"] }, name: { type: "string" }, number: { type: "string" } }, required: ["series", "name", "number"], additionalProperties: false },
      candidates: () => {
        const mine = shelved();
        return works().filter((b) => mine.has(b.id) && !b.series && !store.cycleOf(b.id));
      },
      facts: (s) => about(s.b),
      item: (s, a) => ({ ...book(s.b), before: "—", after: a ? (a.series === "yes" ? `${a.name}${a.number ? `, №${a.number}` : ""}` : a.series === "no" ? "не серія" : "не знає") : "", diff: a?.series === "yes" }),
    },
    {
      key: "year",
      name: "Рік першої публікації",
      what: "Рік першого видання твору (не цього перекладу) там, де його немає або він дивний.",
      system: `You help Chytai, a Ukrainian book site, date books. Given one book, give the year the work was first published, in its original language (not the year of this translation or edition). For ancient works give a negative year or 0 if unknown. Answer «unknown» when you are not sure which book this is.`,
      schema: { type: "object", properties: { known: { type: "string", enum: ["yes", "unknown"] }, year: { type: "integer" } }, required: ["known", "year"], additionalProperties: false },
      candidates: () => {
        const mine = shelved();
        // Readers' books without a year: the whole catalog (7 thousand more) cost about $5 for little.
        return works().filter((b) => !b.published && mine.has(b.id));
      },
      facts: (s) => about(s.b, 300),
      item: (s, a) => {
        const was = Number(s.b.published) || 0;
        const now = a?.known === "yes" ? a.year : 0;
        return { ...book(s.b), before: was ? String(was) : "—", after: a ? (now ? String(now) : "не знає") : "", diff: !!now && (!was || Math.abs(was - now) > 1) };
      },
      // Fills only a missing year (store.book reads the answers); a year we have stays.
      apply: (items) => {
        store.aiAnswersChanged("year");
        return items.filter((x) => x.answer.known === "yes" && x.answer.year > 0 && !x.s.b.published).length;
      },
    },
    {
      // Max 2027-01-02: «Crime and Punishment» 1956, «Вибрані твори» 2023. The model is not told the year we have.
      key: "firstyear",
      name: "Перевірка року твору",
      what: "Рік книжок із полиць, який дав імпорт: часто це рік видання. Збірки вибраного лишаються без року.",
      system: `You help Chytai, a Ukrainian book site, date books. Given one book, say what it is. «work»: one specific book as its author made it (a novel, a play, a non-fiction book, a comic volume, an author's own book of stories, poems or essays, like «The Adventures of Sherlock Holmes» 1892), then give the year it was first published, in its original language: not the year of this translation, edition or reprint, nor the year it was written or announced. For a volume of a series, that volume's own year. For ancient works give a negative year. «collection»: collected or selected works a publisher put together from books first published at different times («Вибрані твори», «Selected Works»), or an omnibus of several books, year 0. «unknown»: you do not clearly remember this very book and its first publication year, year 0. A recent or little-known book you can't date for sure is «unknown»: a wrong year is worse than none. Never estimate.`,
      prompt: 2,
      model: "claude-sonnet-5-6", // Haiku's trial (2027-01-02) spoiled right years of recent books: «The Will of the Many» 2023 → 2017
      schema: { type: "object", properties: { kind: { type: "string", enum: ["work", "collection", "unknown"] }, year: { type: "integer" } }, required: ["kind", "year"], additionalProperties: false },
      maxTokens: 2048, // Sonnet 5.6 refuses `thinking: disabled`: effort low (aipass.js) keeps it short
      candidates: () => {
        const mine = shelved();
        const [filled, edits] = [store.aiAnswers("year"), store.edits()];
        return works().filter((b) => b.published && mine.has(b.id) && !filled.has(b.id) && !edits[b.id]?.published);
      },
      facts: (s) => about({ ...s.b, published: null }, 300),
      item: (s, a) => {
        const was = Number(s.b.published) || 0;
        const now = a?.kind === "work" ? a.year : 0;
        return { ...book(s.b), before: was ? String(was) : "—", after: a ? (a.kind === "collection" ? "збірка, без року" : now ? String(now) : "не знає") : "", diff: a?.kind === "collection" || (now > 0 && Math.abs(was - now) > 1) };
      },
      apply: (items) => {
        store.aiAnswersChanged("firstyear");
        return items.filter((x) => x.item.diff).length;
      },
    },
    {
      key: "authors",
      name: "Автори",
      what: "Різні написання одного автора на різних сторінках, без Вікіданих.",
      system: `You help Chytai, a Ukrainian book site, merge author spellings. Given the names a catalog uses for one author and some of their book titles, give the author's name as written in the original language (Latin script for most foreign authors) and the standard Ukrainian spelling. Answer «unknown» when you can't tell who this is, for example a common name with no telling books.`,
      schema: { type: "object", properties: { known: { type: "string", enum: ["yes", "unknown"] }, original: { type: "string" }, ukrainian: { type: "string" } }, required: ["known", "original", "ukrainian"], additionalProperties: false },
      candidates: () => {
        const mine = shelved();
        const list = store.authors.list.filter((a) => !a.qid);
        return [...list.filter((a) => a.ids.some((id) => mine.has(id))), ...list.filter((a) => !a.ids.some((id) => mine.has(id)))].map((a) => ({ id: a.key, a }));
      },
      facts: (s) => `Names used: ${s.a.names.join("; ")}\nBooks: ${s.a.ids.slice(0, 5).map((id) => store.book(id)?.title).filter(Boolean).join("; ")}`,
      item: (s, a) => {
        // Another author page that the same person already has: the merge Haiku suggests.
        const other = a?.known === "yes" && [a.original, a.ukrainian].map((n) => store.authors.byName(n)).find((x) => x && x.key !== s.a.key && kin(s.a, x));
        return { id: s.id, title: s.a.name, author: "", before: s.a.names.join("; "), after: a ? (a.known === "yes" ? `${a.original} / ${a.ukrainian}${other ? ` → злити з «${other.name}»` : ""}` : "не знає") : "", diff: !!other, merge: other ? other.slug : "" };
      },
      // A merge into another page goes in the owner's joins (meta `authors:join`, read by authors.js).
      apply: (items) => {
        const j = require("./authors").ownerJoins(store);
        let n = 0;
        for (const { item, s: sub } of items) {
          const other = item.merge && store.authors.bySlug.get(item.merge);
          if (!other || other.key === sub.a.key || j.some(([x, y]) => x === sub.a.names[0] && y === other.names[0])) continue;
          j.push([sub.a.names[0], other.names[0]]);
          n++;
        }
        if (n) {
          store.db.set("authors:join", JSON.stringify(j));
          store.linkTranslations(); // rebuilds the author index
        }
        return n;
      },
      // Two pages in this sample that Haiku names as one person.
      finish: (st) => {
        const byName = new Map();
        for (const x of st.items) if (x.answer?.known === "yes") (byName.get(norm(x.answer.original)) || byName.set(norm(x.answer.original), []).get(norm(x.answer.original))).push(x);
        for (const g of byName.values()) if (g.length > 1) for (const x of g) if (!x.diff) Object.assign(x, { diff: true, after: `${x.after} → та сама людина, що «${g.find((y) => y !== x).title}»` });
      },
    },
    {
      key: "covers",
      name: "Обкладинки",
      what: "Обкладинки з Open Library: старі перші видання, погані скани, обкладинка іншомовного видання на українській книжці.",
      maxTokens: 512,
      system: `You help Chytai, a Ukrainian book site, judge book covers. You see the cover the site shows for one book. Say whether it is «good» (a clean, readable modern cover of this book), «dated» (an old first-edition or vintage cover that looks out of place next to today's books), «bad» (a poor scan, a blank or library binding, a placeholder, a wrong book) or «broken» (no image). Also say the language printed on the cover.`,
      schema: { type: "object", properties: { quality: { type: "string", enum: ["good", "dated", "bad", "broken"] }, language: { type: "string" } }, required: ["quality", "language"], additionalProperties: false },
      candidates: () => {
        const mine = shelved();
        const all = works().filter((b) => require("./store").fromOpenLibrary(b));
        const rank = (b) => (mine.has(b.id) ? 0 : 2) + (CYR.test(b.title) ? 0 : 1);
        return all.sort((x, y) => rank(x) - rank(y));
      },
      facts: (s) => [
        { type: "image", source: { type: "url", url: require("./store").OPEN_LIBRARY.test(s.b.cover || "") ? s.b.cover : s.b.coverFrom } }, // a kept copy is at its Open Library address too
        { type: "text", text: `The book: «${s.b.title}»${s.b.author ? ` by ${s.b.author}` : ""}, an edition in ${CYR.test(s.b.title) ? "Ukrainian" : "its original language"}.` },
      ],
      item: (s, a) => {
        const foreign = a && CYR.test(s.b.title) && !/ukrain|українськ|^uk$/i.test(a.language);
        const q = { good: "добра", dated: "застаріла", bad: "погана", broken: "немає" }[a?.quality] || "";
        return { ...book(s.b), thumb: s.b.cover, before: "Open Library", after: a ? `${q}${foreign ? `, мовою: ${a.language}` : ""}` : "", diff: !!a && (a.quality !== "good" || foreign) };
      },
      // A bad or missing picture is hidden (a placeholder looks better), and so is a foreign cover on a Ukrainian
      // book, which is asked on Readeat again for its own; a dated one stays until we look for a newer edition.
      apply: (items) => {
        const hide = {};
        const ask = [];
        for (const { s: sub, answer: a } of items) {
          if (a.quality === "bad" || a.quality === "broken") hide[sub.b.id] = sub.b.cover;
          else if (CYR.test(sub.b.title) && !/ukrain|українськ|^uk$/i.test(a.language)) {
            // The original's cover on a Ukrainian book goes («Фундація», Max: «виглядають не дуже»); Readeat may
            // bring the Ukrainian one, which shows since it is another picture.
            hide[sub.b.id] = sub.b.cover;
            if (store.lib.books[sub.b.id]) ask.push(sub.b.id);
          }
        }
        if (Object.keys(hide).length) store.hideCovers(hide);
        if (ask.length) require("./readeat").enrich(store, { ids: ask, force: true, max: ask.length, log }).then(() => store.indexSearch()).catch((e) => log(`covers readeat: ${e.message}`));
        return Object.keys(hide).length + ask.length;
      },
    },
    {
      // Max 2026-12-25, after a blogger saw Russian books on a shelf: a book called Ukrainian that is Russian, or a
      // Russian cover on a Ukrainian book. Haiku reads the cover without being told the title or our language, so the two
      // can be compared. The trial on 200 that day: every Russian cover caught, one mistake on 90 Ukrainian ones. Max
      // turned it on for the new books readers bring; the older ones were read with tesseract and by eye.
      key: "coverlang",
      name: "Мова обкладинки",
      what: "Якою мовою напис на обкладинці книжок, які принесли читачі, і чи збігається вона з мовою книжки на сайті.",
      ...coverLang,
      // Books that came in since it was turned on (book_queue keeps a month). The id holds the cover, so another picture
      // on the same book is asked about too.
      candidates: () =>
        db
          .prepare("SELECT id FROM book_queue WHERE added >= ? AND source != 'megogo'")
          .all("2026-12-25T11:28")
          .filter((r) => store.lib.books[r.id] && store.isWork(r.id))
          .map((r) => store.book(r.id))
          .filter((b) => b?.cover && CYR.test(b.title) && !isRussian(b))
          .map((b) => ({ id: `${b.id}|${b.cover}`, b })),
      // A title that can only be Ukrainian loses the cover; one spelled alike in both languages («Шоша») is a Russian
      // book, unless the owner said its language. Once each (meta `coverlang:done`), so what the owner undoes stays undone.
      apply: (items) => {
        const done = new Set(JSON.parse(db.get("coverlang:done") || "[]"));
        const hide = {};
        let n = 0;
        for (const { s: sub, answer: a } of items) {
          if (!ruCover(a) || done.has(sub.id)) continue;
          done.add(sub.id);
          n++;
          const own = store.edits()[sub.b.id] || {};
          if (langGuess(sub.b.title) === "uk" || own.language) hide[sub.b.id] = sub.b.cover;
          else store.editBook(sub.b.id, { ...own, language: "російська" });
        }
        if (Object.keys(hide).length) store.hideCovers(hide);
        if (n) db.set("coverlang:done", JSON.stringify([...done].slice(-2000)));
        return n;
      },
    },
    {
      // Max 2026-12-25: «варто перевірити обкладинки, які вже є на сайті … там, де кирилиця». Once over the whole catalog;
      // the answers wait in ai_answer for a person's look, nothing is hidden by them, and the six-hour rerun finds nothing.
      key: "coverlangall",
      name: "Мова обкладинки: весь каталог",
      what: "Одноразово: мова напису на всіх обкладинках книжок із назвою кирилицею. На сайті сама нічого не змінює.",
      ...coverLang,
      parallel: 6,
      candidates: () => (JSON.parse(db.get("aipass:coverlangall:all") || "null")?.finished ? [] : works().filter((b) => b.cover && CYR.test(b.title)).map((b) => ({ id: `${b.id}|${b.cover}`, b }))),
      // The shop's own address, so that our machine doesn't make 19 thousand small copies; our kept covers and the ones
      // the API can't open go as a small copy.
      facts: async (s) => {
        if (/^https:/.test(s.b.cover) && !s.tried) {
          s.tried = true;
          return [{ type: "image", source: { type: "url", url: encodeURI(decodeURI(s.b.cover)) } }];
        }
        return coverLang.facts(s);
      },
      async ask(s) {
        try {
          return await AiPass.prototype.ask.call(this, s);
        } catch (e) {
          if (!s.tried) throw e;
          return AiPass.prototype.ask.call(this, s);
        }
      },
      apply: (items) => items.filter((x) => ruCover(x.answer)).length,
    },
    {
      // Max 2026-10-24: «інші книжки, які згадуються в книжці, або посилаються на неї». Haiku names both from
      // what it knows; only works our catalog has count, so a made-up title just finds nothing.
      key: "mentions",
      name: "Згадки",
      what: "Книжки, які згадуються в цій книжці, і книжки, які згадують її, з тих, що є в каталозі.",
      system: `You help Chytai, a Ukrainian book site, show which books a book talks about. Given one book, list other books that are explicitly named in its text: a book a character reads, quotes or discusses, a work the author cites or discusses, an epigraph's source, a book retold or answered. Then list well-known books that explicitly name or discuss this book in their text. Only books, not films, songs, the Bible's single verses or authors in general; not mere influence you infer, and not the author's other books unless the text itself refers to them. Give each title as usually published, the Ukrainian title if the book is known in Ukrainian, the author, and in «how» a few Ukrainian words on how it is mentioned (up to 8 words). At most 8 in each list, the most notable first. Answer «unknown» with empty lists when you are not sure which book this is or know nothing reliable: a wrong mention is worse than none.`,
      maxTokens: 1500,
      schema: (() => {
        const ref = { type: "object", properties: { title: { type: "string" }, ukrainian_title: { type: "string" }, author: { type: "string" }, how: { type: "string" } }, required: ["title", "ukrainian_title", "author", "how"], additionalProperties: false };
        return { type: "object", properties: { known: { type: "string", enum: ["yes", "unknown"] }, mentions: { type: "array", items: ref }, mentioned_in: { type: "array", items: ref } }, required: ["known", "mentions", "mentioned_in"], additionalProperties: false };
      })(),
      // Readers' books: the ones Haiku is likely to know, and the pages people open.
      candidates: () => {
        const mine = shelved();
        return works().filter((b) => mine.has(b.id));
      },
      facts: (s) => about(s.b, 300),
      item: (s, a) => {
        const self = new Set([s.b.id, ...(store.translations?.get(s.b.id) || [])]);
        const find = (r) => {
          for (const title of [r.ukrainian_title, r.title].filter(Boolean)) {
            const id = store.findWork({ title, author: r.author });
            if (id && !self.has(store.canonical(id))) return store.canonical(id);
          }
          return "";
        };
        const list = (rs) => (rs || []).map((r) => ({ ...r, id: find(r) }));
        const out = list(a?.mentions);
        const into = list(a?.mentioned_in);
        const show = (rs) => [...rs.filter((r) => r.id).map((r) => `✓ «${store.book(r.id)?.title || r.title}» (${r.how})`), ...(rs.some((r) => !r.id) ? [`поза каталогом: ${rs.filter((r) => !r.id).map((r) => r.ukrainian_title || r.title).join("; ")}`] : [])].join(" · ");
        const after = !a ? "" : a.known !== "yes" ? "не знає" : [out.length ? `Згадує: ${show(out)}` : "", into.length ? `Згадують: ${show(into)}` : ""].filter(Boolean).join(" | ") || "нічого";
        return { ...book(s.b), before: "—", after, diff: [...out, ...into].some((r) => r.id), mentions: out.filter((r) => r.id).map((r) => r.id), mentionedIn: into.filter((r) => r.id).map((r) => r.id) };
      },
    },
    {
      // Max 2026-10-25: «У деяких книжок немає опису в Про Книжку … ще одна задача для Haiku?». Only books with
      // no description anywhere: not their own, not a catalog edition's, not their Ukrainian translation's.
      key: "blurb",
      name: "Описи",
      // v2 (25.10): trial v1 had invented details (Deathworld's planet and hero, «130 сторінок») and answers cut
      // at 1024 tokens.
      // v3: «Авторка» for Adam Kay, «Ciri» in Latin letters.
      prompt: 3,
      maxTokens: 2048,
      what: "Короткий опис для «Про книжку» там, де його немає ні в книжки, ні в її видань чи перекладу.",
      system: `You write the short description for the «Про книжку» block of Chytai, a Ukrainian book site, for a book that has none. If you know this specific book well, write 2–3 sentences in Ukrainian, 35–60 words, on what it is: its kind (novel, memoir, business book…), its subject, setting or main idea. Neutral and factual like a library catalogue note: no praise or evaluative adjectives («захоплива», «блискуча»), no calls to read, no ending or twists, nothing about sales, awards, adaptations or reviews. Keep to the level of a back-cover summary you are certain of: no names of characters, planets or places from inside the story, no numbers (pages, a volume's place in a series, years, counts) unless they are in the book's title; a wrong detail is worse than a general sentence. Only Ukrainian, no English words in brackets, names in Ukrainian letters. Say «автор» unless you know the author is a woman. Natural modern Ukrainian, Ukrainian spellings of names, no Russianisms. Answer «unknown» with an empty text when you are not sure which book this is or don't know what is in it: no description is far better than a wrong one.`,
      schema: { type: "object", properties: { known: { type: "string", enum: ["yes", "unknown"] }, text: { type: "string" } }, required: ["known", "text"], additionalProperties: false },
      // Readers' books first: those are the pages people open.
      candidates: () => {
        const mine = shelved();
        const all = works().filter((b) => !b.blurb);
        return [...all.filter((b) => mine.has(b.id)), ...all.filter((b) => !mine.has(b.id))];
      },
      facts: (s) => [about(s.b), (s.b.tags || []).length ? `Genres: ${s.b.tags.slice(0, 4).join(", ")}` : ""].filter(Boolean).join("\n"),
      item: (s, a) => ({ ...book(s.b), before: "—", after: a ? (a.known === "yes" ? a.text : "не знає") : "", diff: a?.known === "yes" && !!a.text }),
      // How many of the books without a description are on readers' shelves, for the trial's header.
      finish: (st) => {
        const mine = shelved();
        st.mine = works().filter((b) => !b.blurb && mine.has(b.id)).length;
      },
      // store.book shows a stored answer where a book still has no description of its own.
      apply: (items) => {
        store.aiAnswersChanged("blurb");
        return items.filter((x) => x.answer.known === "yes" && x.answer.text).length;
      },
    },
    {
      // Max 2026-11-11 on Hugh Howey's page: «З чого почати» should be editorial, «запитувати у AI про що це автор
      // ... його найбільш відомі твори і їх підсвічувати в першу чергу. Може навіть текстом». Sonnet writes a
      // line on what the author is known for and picks up to three of OUR books to start with, a series from
      // its first volume. Authors with three books or more and a reader.
      key: "author-start",
      name: "З чого почати (автори)",
      model: "claude-sonnet-5-5",
      prompt: 3,
      maxTokens: 2048,
      what: "Рядок про автора і 2–3 книжки, з яких почати, з поясненням чому, на сторінці автора.",
      system: `You write the «З чого почати» (where to start) block on an author's page on Chytai, a Ukrainian book site. You get the author, a short bio when we have one, and the numbered list of this author's books in our catalog: the Ukrainian title and/or the original title, the series and the volume number when known, and how many of our readers have the book with their average rating.
Write «about»: one or two plain sentences in Ukrainian, up to 30 words, on what this author is known for: the kind of books and the best-known works or series. Name only works that are on the list, under the list's title: a title from memory is too often slightly wrong. Facts only, the level of an encyclopedia's first line: no praise, no adjectives like «геніальний», «культовий», «блискучий», no calls to read, no awards, sales or adaptations unless they are what the author is known for.
Then «picks»: one to three books FROM THE LIST, by their number, in the order a newcomer should take them: the author's best-known and most acclaimed works first (by your knowledge of the author, not only by our readers' counts). A series is entered at its first volume: never pick a later volume when volume 1 is on the list, and pick at most one book per series. Skip box sets, omnibus editions of books also on the list, companions, workbooks and anthologies with other authors. The list may hold one book twice under different titles (a translation and its original): pick it once, never both. The original title on the list is what the book is: never take a Ukrainian title for another book it sounds like. Pick only books you know beyond their titles: a «why» that only retells the title («роман про доньку винахідника» for «Дочка винахідника») is worse than no pick; when you know none of the books, answer «unknown». For each pick, «why»: a few Ukrainian words, up to 8, saying what the book is or why to start with it («перший роман трилогії про людей у підземному місті»), plain, no praise, no spoilers.
Natural modern Ukrainian, Ukrainian spellings of names and titles (use the Ukrainian title when the list has one), no Russianisms, no English in brackets. Say «автор» unless you know the author is a woman («авторка»). Many Ukrainian authors here are recent and you may know little about them: then write «about» from the bio and from what the list itself shows (the genre, the series), adding nothing you can't see there. Answer «unknown» with empty «about» and no picks only when neither you nor the bio and list can say what this author writes: no block is far better than a wrong one.`,
      schema: {
        type: "object",
        properties: {
          known: { type: "string", enum: ["yes", "unknown"] },
          about: { type: "string" },
          picks: { type: "array", items: { type: "object", properties: { n: { type: "integer" }, why: { type: "string" } }, required: ["n", "why"], additionalProperties: false } },
        },
        required: ["known", "about", "picks"],
        additionalProperties: false,
      },
      // Most read authors first: those pages are opened.
      candidates: () =>
        store.authors.list
          .filter((a) => a.ids.length >= 3) // the books below are fewer than ids: a cheap cut first (2 s → less)
          .map((a) => ({ id: a.key, a, books: authorBooks(a) }))
          .filter((s) => s.books.length >= 3 && s.books.some((b) => b.readers))
          .sort((x, y) => y.books.reduce((n, b) => n + b.readers, 0) - x.books.reduce((n, b) => n + b.readers, 0)),
      facts: async (s) => {
        const about = s.a.qid ? await require("./authors").about(store, s.a.qid, { log }).catch(() => null) : null;
        const bio = about?.person?.bio || about?.person?.desc || "";
        const line = (b, i) => `${i + 1}. ${[b.uk && `«${b.uk}»`, b.orig && `original «${b.orig}»`].filter(Boolean).join(", ")}${b.series ? `; series «${b.series.name}», volume ${b.series.n}` : ""}${b.year ? `; ${b.year}` : ""}; readers here: ${b.readers}${b.avg != null ? `, average ${b.avg}` : ""}`;
        return [`Author: ${s.a.name}${s.a.other ? ` (${s.a.other})` : ""}`, bio ? `Bio: ${clip(bio, 600)}` : "", "Our books:", ...s.books.map(line)].filter(Boolean).join("\n");
      },
      item: (s, a) => {
        const title = (b) => b.uk || b.orig;
        const now = [...s.books].filter((b) => b.readers).slice(0, 3).map(title);
        // The numbers are this list's: the book's id goes into the answer, for the author page.
        for (const p of a?.picks || []) p.id = s.books[p.n - 1]?.id || "";
        const picks = (a?.picks || []).map((p) => s.books[p.n - 1] && `«${title(s.books[p.n - 1])}» — ${p.why}`).filter(Boolean);
        return { id: s.id, title: s.a.name, author: "", before: `найбільше читають: ${now.join(", ")}`, after: !a ? "" : a.known === "yes" ? `${a.about} | ${picks.join("; ")}` : "не знає", diff: a?.known === "yes" && picks.length > 0, href: s.a.href };
      },
      // The author page reads ai_answer itself (server.js authorStart), so applying only counts the blocks.
      apply: (all) => all.filter((x) => x.answer?.known === "yes" && x.answer.picks?.some((p) => p.id)).length,
    },
    {
      // Max 2026-12-28, after a Threads comment (the memoirs of several sides of one war read at once): «місце для discovery
      // книжок … теми або що читати паралельно», «це ж для нонфік». The books come from the model's memory, only those the
      // catalog has stay (findWork, title and author); the page shows them from two up (parallel.js).
      key: "parallel",
      name: "Читати паралельно",
      model: "claude-sonnet-5-6",
      maxTokens: 4096,
      what: "Книжки про ту саму подію чи тему з іншого боку, до історії, війни й суспільства на полицях читачів, з тих, що є в каталозі.",
      system: `You choose books for the «Читати паралельно» (read alongside) block on a non-fiction book's page on Chytai, a Ukrainian book site. A reader has this book open. Name the books worth reading next to it because they show THE SAME event, period, person or question from another side: the memoirs of people who were there, on different sides; a diary, letters or reportage of the time; a novel by a witness or about the same event; a history that argues with this one; the original text this book discusses; a book that defends the opposite answer.
For «The Guns of August» (how the First World War began): Rommel's «Infantry Attacks», Jünger's «Storm of Steel», Mannerheim's memoirs, Remarque, Osyp Turiansky's «Поза межами болю».
Rules.
- The link must be concrete: a reader who sees both titles understands at once why they stand together. «The same genre», «also about war», «also about habits», «also a business book» is not a link. Not this author's other books, not another edition or a retelling of this book.
- For a practical book (business, psychology, health, programming) the same holds: the study or the story it rests on, the book that disputes it, the same case told by someone inside it. When there is only «more advice on the same subject», leave the list empty.
- We show only the books our catalog has: mostly books published in Ukrainian, Ukrainian classics and memoirs, and well-known books in English. So name up to 14, the best first, and include Ukrainian books and books translated into Ukrainian wherever they truly fit. No books by Russian authors. Do not reach for the same famous title every time («Thinking, Fast and Slow», «Atomic Habits»): only when it is truly this book's other side. Only real books you are sure of, with the right author.
- «kind»: «nonfiction» for any non-fiction, memoirs included; «fiction» when the open book is a novel, stories, poetry, a play or a comic: then an empty list; «unknown» when you are not sure which book this is: then an empty list.
Each book: «ukrainian_title» as published in Ukrainian (empty when you don't know of a translation), «title» in the original language, «author» as on the Ukrainian edition when there is one, else in the original, and «why».
«why»: one Ukrainian sentence, up to 14 words, on what other side this book shows, so that it makes sense next to the open book: whose eyes, which place, which answer («Східний фронт очима генерала російської кавалерії.», «Той самий голод очима однієї родини.»). Facts you are certain of only. No praise («блискуча», «класика», «must-read»), no «доповнює», «розширює контекст», «допоможе зрозуміти», no retelling of the title, no spoilers. Natural modern Ukrainian, no Russianisms, no English, no long dash.`,
      schema: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["nonfiction", "fiction", "unknown"] },
          books: { type: "array", items: { type: "object", properties: { ukrainian_title: { type: "string" }, title: { type: "string" }, author: { type: "string" }, why: { type: "string" } }, required: ["ukrainian_title", "title", "author", "why"], additionalProperties: false } },
        },
        required: ["kind", "books"],
        additionalProperties: false,
      },
      // Readers' books of these genres, the most read first; a translation and its original are one subject.
      candidates: () => {
        const seen = new Set();
        const out = [];
        for (const id of shelved()) {
          const b = store.book(id);
          if (!b || seen.has(b.id) || isRussian(b) || !PARALLEL_GENRES.has(mainGenres(b.tags)[0])) continue;
          for (const x of [b, ...store.translationsOf(b.id)]) seen.add(store.canonical(x.id));
          out.push({ id: b.id, b, n: store.readersOf(b.id).length });
        }
        return out.sort((x, y) => y.n - x.n);
      },
      facts: (s) => about(s.b, 500),
      item: (s, a) => {
        // Our book's id goes into the answer, for the page (parallel.js). One edition of a work, never the book itself.
        const taken = new Set([s.b.id, ...store.translationsOf(s.b.id).map((t) => t.id)].map((id) => store.canonical(id)));
        for (const r of a?.books || []) {
          r.id = "";
          for (const title of [r.ukrainian_title, r.title].filter(Boolean)) {
            const id = store.findWork({ title, author: r.author }) || longer(title, r.author);
            let c = id && store.canonical(id);
            if (c) c = store.canonical(store.ukTwin(c)?.id || c); // the Ukrainian edition when there is one
            if (!c || taken.has(c) || isRussian(store.book(c))) continue;
            r.id = c;
            for (const x of [c, ...store.translationsOf(c).map((t) => store.canonical(t.id))]) taken.add(x);
            break;
          }
        }
        const have = (a?.books || []).filter((r) => r.id);
        const none = (a?.books || []).filter((r) => !r.id);
        const after = !a ? "" : a.kind !== "nonfiction" ? (a.kind === "fiction" ? "не нонфік" : "не знає") : [...have.map((r) => `✓ «${store.book(r.id)?.title || r.title}», ${r.author}: ${r.why}`), none.length ? `поза каталогом: ${none.map((r) => `${r.ukrainian_title || r.title} (${r.author})`).join("; ")}` : ""].filter(Boolean).join(" · ") || "нічого";
        return { ...book(s.b), before: "—", after, diff: a?.kind === "nonfiction" && have.length >= 2 };
      },
      // The page reads the answers itself. runAll has just looked every named book up again, so one the catalog got since
      // is kept here too; counts only the changed answers (a count makes the site reload).
      apply: (all) => {
        const get = db.prepare("SELECT answer FROM ai_answer WHERE pass = 'parallel' AND id = ?");
        const put = db.prepare("UPDATE ai_answer SET answer = ? WHERE pass = 'parallel' AND id = ?");
        let n = 0;
        for (const { s: sub, answer } of all) {
          const now = JSON.stringify(answer);
          if (get.get(sub.id)?.answer !== now) put.run(now, sub.id), n++;
        }
        return n;
      },
    },
    {
      // «Читають разом» (Max 2027-01-01: «питати Haiku», «дивитися на полицю читача», chose «Полиці + Haiku»): of the books that
      // stand on our readers' shelves with this one, one shared reader being enough, Haiku keeps those that truly go with it.
      // Only real shelves, nothing from its memory: a third of what it named itself was not in the catalog, some not real at all.
      // social.together reads the answers from ai_answer by itself, so a run needs no reload of the site (`quiet`).
      key: "together",
      name: "Читають разом",
      size: 48,
      parallel: 12,
      maxTokens: 4096,
      quiet: true,
      what: "З книжок, що стоять на полицях читачів поруч із цією, Haiku лишає ті, що справді до неї пасують.",
      system: `You choose books for the «Читають разом» (read together) row on a book's page on Chytai, a Ukrainian book site: books that people who enjoy this one usually read and enjoy as well. A reader has this book open and wonders what to read next to it or after it.
You get the book and a numbered list «From readers' shelves»: books that stand on the shelves of our readers together with this one. Many of them are there by chance.
«picks»: the numbers of the listed books that truly go well with this one, the best first, at most 12. Leave out the chance neighbours: a famous book that everybody has read is not a match by itself, and neither is a book that only shares a broad genre. The same book in another edition or language counts once: pick the Ukrainian one. An empty list is a fine answer.
What goes together: the same kind of pleasure or the same interest, such as close subject, mood, setting, kind of story, the same literary circle or the same question. For a children's book, books for the same age; for a practical or professional book, books the same professional reads. For Kerouac's «On the Road»: «Fear and Loathing in Las Vegas», «Steppenwolf», «The Catcher in the Rye», «Howl». For a book on the R language: books on statistics, data analysis and charts, not any business bestseller that programmers happen to own. For a medieval romance: other knightly tales, epics and historical adventures, not the school classics next to it on the shelf.
When you are not sure which book this is, go by its description; when that doesn't tell you either, leave «picks» empty.`,
      schema: { type: "object", properties: { picks: { type: "array", items: { type: "integer" } } }, required: ["picks"], additionalProperties: false },
      // A work is asked about again when its readers have doubled: the number after «|».
      candidates() {
        const m = social.recs.get();
        this.alike = social.alike();
        const out = [];
        for (const [k, rs] of m.byWish) {
          const b = store.book(k);
          if (b && !isRussian(b)) out.push({ id: `${k}|${Math.ceil(Math.log2(rs.length))}`, k, b, n: rs.length });
        }
        return out.sort((x, y) => y.n - x.n);
      },
      facts(s) {
        const near = social.recs.together(s.k, { alike: this.alike, wants: true, least: 1 }).slice(0, 60).map((x) => x.id);
        s.near = social.bySeries(near, [s.k]).map((id) => store.book(id)).filter((b) => b && !isRussian(b)).slice(0, 30);
        return `${about(s.b, 500)}\n\nFrom readers' shelves:\n${s.near.map((b, i) => `${i + 1}. ${b.title}${b.author ? `, ${b.author}` : ""}`).join("\n") || "none"}`;
      },
      // The numbers become ids while the list they point into is at hand; a stored answer has them already.
      item: (s, a) => {
        if (a && s.near) a.ids = [...new Set(a.picks.map((i) => s.near[i - 1]?.id).filter(Boolean))].slice(0, 12);
        const names = (ids) => ids.map((id) => store.book(id)?.title || id).join("; ") || "нічого";
        return s.near ? { ...book(s.b), before: names(social.together(s.k).map((b) => b.id)), after: a ? `з ${s.near.length}: ${names(a.ids)}` : "", diff: a?.ids.length >= 3 } : book(s.b);
      },
      // Only the last answer of a work stays.
      apply: () => {
        db.prepare("DELETE FROM ai_answer WHERE pass = 'together' AND EXISTS (SELECT 1 FROM ai_answer n WHERE n.pass = 'together' AND n.at > ai_answer.at AND n.id > substr(ai_answer.id, 1, instr(ai_answer.id, '|')) AND n.id < substr(ai_answer.id, 1, instr(ai_answer.id, '|') - 1) || '}')").run();
        return 0;
      },
    },
  ];
  // Book subjects carry the book itself.
  for (const d of defs) {
    const c = d.candidates;
    if (["notbooks", "series", "year", "firstyear", "covers", "mentions", "blurb"].includes(d.key)) d.candidates = () => c().map((b) => ({ id: b.id, b }));
  }
  return defs.map((d) => new AiPass(d, { db, apiKey, log }));
}

module.exports = { passes };

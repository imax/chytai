// «Згадані книжки» (Max 2026-11-26, variants А + 1 of canvas Tr7MtCsSnwRHxpKUgyDuTS): books named in explanations and
// in the book's text, so they don't get lost.
// - Explanations: Opus writes a title as [«Уліссі»](book:Джеймс Джойс|Улісс) (src/ai.js); `prep` / `post` (renderer.js
//   md) make it a tappable title (a.bk). Explanations kept before the links get theirs from the list the server keeps
//   (`q` = the words in the answer that name the book; server/mentions.js `fromChats`).
// - The text: a chapter's titles from the server (Haiku, once a file for every reader), the first place of each in the
//   chapter underlined with a solid line (a CSS Custom Highlight, as «Словничок»: the book's DOM is not touched).
//   «Аа» → «Згадані книжки» → «Ні» takes the lines away (`mentions`, per device); the titles are still kept.
// - A tap on either: the book's card (paper.js Paper.card): where it was met, «Про книжку», «Додати в тему» (a «Нотатки»
//   topic, below), «Хочу прочитати» (the site's shelf), the page on Chytai, «Прибрати зі згаданих».
// The list itself is in «Нотатки» (scratch.js): «Згадані книжки» and a book's «Книжки» tab.
window.Mentions = (() => {
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ESC[c]);
  const SPIN = `<span class="spinner"></span>`;
  const LINK = /\[([^\]\n]{1,200})\]\(book:([^)\n]{0,300})\)/g;
  const unquote = (s) => String(s || "").replace(/^[\s«“"„*_]+|[\s»”"*_.,;:!?]+$/g, "").trim();
  // The text as the server read it: no-break spaces as spaces, soft hyphens (renderer.js shyStressed) out.
  const flatChar = (c) => (c === " " || c === " " ? " " : c);

  let book = null; // the e-book open in the reader, by path
  let byChat = new Map(); // explanation id -> [{ q, e }]: the old ones' titles
  let contentsOf = () => [];
  const chapters = new Map(); // spine href -> [{ q, title, author, orig }]
  const asking = new Set();
  const marked = new WeakMap(); // a chapter's document -> [{ range, m }]
  let lit = null; // { doc }: the title whose card is open
  // Titles the reader took out of a book (Max 2026-12-20), by the server's key (mentions.js keyOf, without its hash):
  // no link in its explanations, no line in its text. book path -> Set.
  const gone = new Map();
  const norm = (x) => String(x || "").normalize("NFC").toLowerCase().replace(/ё/g, "е").replace(/ґ/g, "г").replace(/['’ʼ`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const keyOf = (title, author) => `${norm(title)}|${norm(author).split(" ").filter((w) => w.length > 1).pop() || ""}`;
  const isGone = (src, title, author) => !!gone.get(src)?.has(keyOf(title, author));

  const enabled = () => settings.mentions !== "off";
  const guest = () => document.body.classList.contains("guest");
  const textOk = (name) => !!name && /\.epub$/i.test(name) && !(settings.protectedBooks || []).includes(name);

  // ---------- the book on screen ----------
  // Its explanations' titles found before the links (by explanation id; ids are unique, so a paper book's page adds
  // its own without touching the e-book's).
  async function titlesOf(name) {
    const r = await window.reader.mentions(name);
    let n = 0;
    const out = r.gone?.[name] || [];
    if (out.length) gone.set(name, new Set(out.map((e) => keyOf(e.title, e.author)))), n++;
    for (const e of r.books?.[name] || []) {
      for (const c of e.chats || []) {
        if (!c.q) continue;
        if (!byChat.has(c.id)) byChat.set(c.id, []);
        if (!byChat.get(c.id).some((x) => x.e.id === e.id)) byChat.get(c.id).push({ q: c.q, e }), n++;
      }
    }
    return n;
  }
  async function load(name, contentsList) {
    book = name;
    chapters.clear();
    asking.clear();
    contentsOf = contentsList || (() => []);
    if (!name || guest()) return;
    try {
      await titlesOf(name);
    } catch {
      return;
    }
    if (book === name && (byChat.size || gone.has(name))) window.relinkAnswers?.();
  }
  // A paper book's page (paper.js): only its explanations' titles; `done` draws the page again.
  async function loadPaper(name, done) {
    if (!name || guest()) return;
    try {
      if (await titlesOf(name)) done?.();
    } catch {}
  }

  // ---------- explanations ----------
  // Markdown with the book links as links the page can tap: `#bk=<author|title>`; an old explanation (by its id) gets
  // links on the words the server found.
  function prep(text, chatId) {
    let s = String(text || "");
    const old = chatId && byChat.get(chatId);
    if (old && s.search(LINK) < 0) {
      for (const { q, e } of [...old].sort((a, b) => b.q.length - a.q.length)) {
        const spans = [...s.matchAll(LINK)].map((m) => [m.index, m.index + m[0].length]);
        let i = s.indexOf(q);
        while (i >= 0 && spans.some(([a, b]) => i >= a && i < b)) i = s.indexOf(q, i + 1);
        if (i < 0) continue;
        s = `${s.slice(0, i)}[${q}](book:${e.author}|${e.title})${s.slice(i + q.length)}`;
      }
    }
    LINK.lastIndex = 0;
    const src = here();
    return s.replace(LINK, (m, label, target) => {
      const [author, title] = target.split("|");
      return isGone(src, unquote(title || label), (author || "").trim()) ? label : `[${label}](#bk=${encodeURIComponent(target)})`;
    });
  }
  const post = (html) => html.replace(/<a href="#bk=/g, '<a class="bk" href="#bk=');
  // The words the page shows (a plain excerpt): the link's words only.
  const plain = (text) => String(text || "").replace(LINK, "$1");

  // A tap on a title in an explanation (the panel, the phone's sheet, a paper book's page).
  document.addEventListener(
    "click",
    (e) => {
      const a = e.target.closest?.("a.bk");
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      let target = "";
      try {
        target = decodeURIComponent(a.getAttribute("href").slice(4));
      } catch {}
      const [author, title] = target.split("|");
      window.ReadingTime?.count("mention-link");
      open({ title: unquote(title || a.textContent), author: (author || "").trim(), src: here(), here: true }, `Згадано в ${source()} · пояснення`);
    },
    true,
  );
  // The book the reader is in (its path): a paper book's page, else the e-book open.
  function here() {
    const pb = document.querySelector(".pp") && window.Paper?.current?.();
    return pb?.path || book || "";
  }
  // The book the reader is in, by its title: a paper book's page, else the e-book open.
  function source() {
    const pb = document.querySelector(".pp") && window.Paper?.current?.();
    const t = pb?.title || (typeof current !== "undefined" && current?.title) || "";
    return t ? `«${t}»` : "книжці";
  }

  // ---------- «Додати в тему» ----------
  // Max 2026-11-28, variant A of canvas 4NY9k5VDz5rgvscFk2sGwV (bot №87): a row under «Про книжку», as «Тема:» on a
  // book's page in «Нотатки». A tap unfolds the reader's topics in the card (the last five, a search, «+ Нова тема» with
  // the words typed); then «Тема: … × + ще». A mentioned book goes into the topic as one added by hand (server/scratch.js
  // `mention`), so the topic lists it with the book it was met in, and Opus hears of it. The same row in a book's own
  // «Про книжку» (Max 2026-12-05) puts one's own book in (`mine`, as «Нотатки»' book page): `picker` with its own ways.
  const LENS = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>`;
  const fold = (x) => String(x || "").toLowerCase().replace(/ґ/g, "г").replace(/[ʼ’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);
  const oops = (err) => window.showNotice?.(err instanceof TypeError ? "Немає з'єднання." : err.message || "Не вийшло.", false);
  const changed = () => document.dispatchEvent(new CustomEvent("mentions-changed")); // «Нотатки» on screen asks again
  // One's topics: the last list is shown at once, a fresh one comes in its place; asked once for the same card.
  let topicsKept = null;
  let topicsAsk = null;
  async function topicsNow() {
    if (guest()) return [];
    topicsAsk ||= window.reader.scratchTopics().then((r) => r.topics || []).catch(() => topicsKept || []).finally(() => setTimeout(() => (topicsAsk = null), 2000));
    return (topicsKept = await topicsAsk);
  }
  document.addEventListener("mentions-changed", () => (topicsAsk = null));
  // A topic row in a dialog. o: { root (the dialog), has(t), on(id, t), off(id, t), create(text) → the new topic }.
  // The box is root's `.mn-topic`; `key` names what it is for, so a late answer for another book draws nothing.
  function picker(o) {
    let tp = { list: null, pick: false, q: "", busy: false, key: null };
    const box = () => o.root.querySelector(".mn-topic");
    function html() {
      if (guest()) return "";
      const ins = (tp.list || []).filter(o.has);
      let h = ins.length
        ? `<div class="mn-tchips"><span class="mn-tl">${ins.length > 1 ? "Теми" : "Тема"}:</span>${ins.map((t) => `<span class="nx-tchip"><span class="mn-tname">${esc(t.title)}</span><button type="button" class="nx-tx" data-mn-tout="${esc(t.id)}" data-act="mention-topic-out" aria-label="Прибрати з теми">×</button></span>`).join("")}${tp.pick ? "" : `<button type="button" class="r-link mn-tmore" data-mn-tpick data-act="mention-topic">+ ще</button>`}</div>`
        : `<section class="ab-block mn-tp"><button type="button" class="pp-row" data-mn-tpick data-act="mention-topic"><span>Додати в тему</span><span class="mn-plus" aria-hidden="true">+</span></button></section>`;
      if (tp.pick) h += `<div class="mn-pick"><label class="nx-search">${LENS}<input class="mn-pickq" type="search" placeholder="Знайти тему або назвати нову" value="${esc(tp.q)}" autocomplete="off" enterkeyhint="done"><button type="button" class="r-qx" aria-label="Стерти">×</button></label><div class="mn-picks">${picksHtml()}</div></div>`;
      return h;
    }
    function picks() {
      const q = fold(tp.q);
      const free = (tp.list || []).filter((t) => !o.has(t));
      return q ? free.filter((t) => fold(t.title).includes(q)).slice(0, 8) : free.slice(0, 5);
    }
    function picksHtml() {
      if (!tp.list) return `<p class="pf-wait">${SPIN}Завантажую теми…</p>`;
      const n = (t) => (t.n ? `${t.n} ${plural(t.n, "книжка", "книжки", "книжок")}` : "ще без книжок");
      const q = tp.q.trim();
      return picks().map((t) => `<button type="button" class="mn-trow" data-mn-tin="${esc(t.id)}" data-act="mention-topic-in"><span>${esc(t.title)}</span><small>${n(t)}</small></button>`).join("") +
        `<button type="button" class="mn-trow mn-tnew" data-mn-tnew data-act="mention-topic-new">${tp.busy ? SPIN : ""}+ Нова тема${q ? ` «${esc(q)}»` : ""}</button>`;
    }
    function draw(focus = false) {
      const b = box();
      if (!b) return;
      b.innerHTML = html();
      // A computer gets the field ready; a phone only once tapped (the keyboard would hide the card).
      if (focus && matchMedia("(hover: hover)").matches) o.root.querySelector(".mn-pickq")?.focus();
    }
    async function load(key) {
      tp = { list: topicsKept, pick: false, q: "", busy: false, key };
      if (guest()) return;
      const list = await topicsNow();
      if (tp.key === key) (tp.list = list), draw();
    }
    async function into(id) {
      const t = tp.list?.find((x) => x.id === id);
      if (!t || tp.busy) return;
      tp.busy = true;
      try {
        await o.on(id, t);
        t.n++;
        tp.pick = false;
        tp.q = "";
        changed();
      } catch (err) {
        oops(err);
      }
      tp.busy = false;
      draw();
    }
    async function out(id) {
      const t = tp.list?.find((x) => x.id === id);
      if (!t) return;
      try {
        await o.off(id, t);
        t.n = Math.max(0, t.n - 1);
        changed();
      } catch (err) {
        oops(err);
      }
      draw();
    }
    // A new topic named by the words typed, with this book in it; Opus answers it in «Нотатки» as any new topic.
    async function fresh() {
      const text = tp.q.trim();
      if (!text) return o.root.querySelector(".mn-pickq")?.focus();
      if (tp.busy) return;
      tp.busy = true;
      draw();
      try {
        tp.list = topicsKept = [await o.create(text), ...(tp.list || [])];
        tp.pick = false;
        tp.q = "";
        changed();
      } catch (err) {
        oops(err);
      }
      tp.busy = false;
      draw();
    }
    o.root.addEventListener("click", (e) => {
      if (!box()?.contains(e.target)) return;
      if (e.target.closest("[data-mn-tpick]")) return (tp.pick = !tp.pick), draw(tp.pick);
      const tin = e.target.closest("[data-mn-tin]");
      if (tin) return into(tin.dataset.mnTin);
      const tout = e.target.closest("[data-mn-tout]");
      if (tout) return out(tout.dataset.mnTout);
      if (e.target.closest("[data-mn-tnew]")) return fresh();
    });
    // The field and the topics under it stay in sight above a phone's keyboard (Max 2026-12-15, bot №7: the card stayed
    // where it was and the keyboard covered the list): scrolled up once the keyboard is out, and as the list changes.
    const inSight = (smooth) => o.root.querySelector(".mn-pick")?.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
    o.root.addEventListener("focusin", (e) => {
      if (!e.target.classList?.contains("mn-pickq") || matchMedia("(hover: hover)").matches) return;
      setTimeout(() => inSight(true), 350);
    });
    o.root.addEventListener("input", (e) => {
      if (!e.target.classList?.contains("mn-pickq")) return;
      tp.q = e.target.value;
      const b = o.root.querySelector(".mn-picks");
      if (b) b.innerHTML = picksHtml();
      if (!matchMedia("(hover: hover)").matches) inSight(false);
    });
    // Enter: the one topic found, else a new topic of the words typed.
    o.root.addEventListener("keydown", (e) => {
      if (!e.target.classList?.contains("mn-pickq") || e.key !== "Enter") return;
      e.preventDefault();
      const p = tp.q.trim() ? picks() : [];
      if (p.length === 1) into(p[0].id);
      else if (tp.q.trim()) fresh();
    });
    return { html: () => `<div class="mn-topic">${html()}</div>`, load, draw };
  }
  const lib300 = () => (window.Shell.books?.() || []).slice(0, 300).map((x) => ({ p: x.path, t: x.title, a: (x.authors || [x.author])[0] || "" }));

  // A mentioned book's card: the catalog's book when known, and the book it was met in.
  const card = () => document.querySelector("#paper-found");
  function topicBook() {
    const d = card();
    const m = d.mention || {};
    const cat = d.mentionCat;
    return { title: cat?.title || m.title, author: cat?.author || m.author || "", href: cat?.href || "", cover: cat?.cover || "", year: cat?.year || null, from: (String(d.mentionFrom || "").match(/«([^»]+)»/) || [])[1] || "", why: d.mentionWhy || "" };
  }
  const sameBook = (x, b) => (b.href && x.href === b.href) || fold(x.t) === fold(b.title);
  const mentionTopics = picker({
    root: card(),
    has: (t) => t.books.some((x) => sameBook(x, topicBook())),
    on: async (id, t) => {
      const b = topicBook();
      await window.reader.scratchPatch(id, { mention: b, on: true });
      t.books.push({ t: b.title, a: b.author, href: b.href });
    },
    off: async (id, t) => {
      const b = topicBook();
      await window.reader.scratchPatch(id, { mention: b, on: false });
      t.books = t.books.filter((x) => !sameBook(x, b));
    },
    create: async (text) => {
      const b = topicBook();
      const { item } = await window.reader.scratchAdd({ text, mention: b, lib: lib300() });
      return { id: item.id, title: text, n: 1, books: [{ t: b.title, a: b.author, href: b.href }], mine: [] };
    },
  });
  // A catalog book's card from «Спільнота» (home.js catalogCard, Max 2026-12-14, bot №4: «як в згаданих книжках»):
  // the same «Додати в тему» row; `why` («Читає …») is the line the topic shows under it.
  function topicsFor(b, why = "") {
    const d = card();
    d.mention = { title: b.title, author: b.author || "" };
    d.mentionCat = b.href ? { title: b.title, author: b.author || "", href: b.href, cover: b.cover || "", year: b.year || null } : null;
    d.mentionFrom = "";
    d.mentionWhy = why;
    mentionTopics.load(d.mention);
  }
  // One's own book (path) in «Про книжку»: into a topic as «Нотатки»' book page does (`mine`).
  function ownTopics(root, path) {
    return picker({
      root,
      has: (t) => (t.mine || []).includes(path()),
      on: async (id, t) => {
        await window.reader.scratchPatch(id, { book: path(), on: true });
        (t.mine ||= []).push(path());
      },
      off: async (id, t) => {
        await window.reader.scratchPatch(id, { book: path(), on: false });
        t.mine = (t.mine || []).filter((p) => p !== path());
      },
      create: async (text) => {
        const { item } = await window.reader.scratchAdd({ text, book: path(), lib: lib300() });
        return { id: item.id, title: text, n: 1, books: [], mine: [path()] };
      },
    });
  }

  // ---------- «Відгуки» on a book's card (Max 2027-01-01) ----------
  // What other readers of the site wrote about the book (/api/mentions/card → book.reviews, the newest first), folded
  // like «Де взяти», always folded at first (Max 2027-01-01); no reviews = no row. `first`: the review the card was
  // opened from («Спільнота»): on top.
  const rvOpen = new Set(); // book pages whose reviews are unfolded
  const RV = 3;
  const rvDay = (at) => {
    const ms = Date.parse(at || "");
    return ms ? ` · ${window.Shell.when(ms)}` : "";
  };
  const rvStar = (n) => (n == null ? "" : ` · <span class="rv-st">★</span> ${String(n).replace(".", ",")}`);
  const rvMeta = (r) => `${rvStar(r.rating)}${rvDay(r.at)}`;
  function reviewsHtml(b, first = null) {
    const list = [...(first ? [first] : []), ...(b?.reviews || []).filter((r) => r.whoHref !== first?.whoHref)];
    if (!list.length) return "";
    const key = b?.href || first?.href || "";
    const open = rvOpen.has(key);
    const one = (r, i) => `<div class="rv-one"${i >= RV ? " hidden" : ""}><p class="rv-t">${esc(r.text)}</p><p class="rv-m"><a href="${esc(r.whoHref)}" target="_blank" rel="noopener" data-act="comm-who">${esc(r.who)}</a>${rvMeta(r)}</p></div>`;
    return `<section class="ab-block pf-fold rv${open ? " open" : ""}"><button type="button" class="pp-row" data-rv-fold="${esc(key)}" data-act="reviews-fold"><span>Відгуки</span><span class="ab-chev">›</span></button><div class="ab-inline"${open ? "" : " hidden"}>${list.map(one).join("")}${list.length > RV ? `<button type="button" class="r-link" data-rv-more data-act="reviews-more">Ще ${list.length - RV}</button>` : ""}</div></section>`;
  }
  // «★ 4,6 · 17 оцінок» under the title, into the card already drawn.
  // «Читають разом» (`near` of the same answer; web/recs.js together): a row of covers at the card's very bottom, always
  // seen (Max 2027-01-01: out of «Про книжку», «вниз поставити»). The card's only block of books.
  let nearNow = [];
  function near(b) {
    const d = card();
    const n = b?.near;
    d?.querySelector(".pf-near")?.remove();
    if (!n?.length) return;
    nearNow = n;
    const tiles = n.map((x, i) => `<button type="button" class="r-want-c" data-near="${i}" data-act="near-book">${window.Paper.atOnce(window.Shell.rcover({ title: x.title, authors: [x.author] }, x.cover || null))}<span class="r-want-t">${esc(x.title)}</span></button>`).join("");
    d.querySelector("#pf-body")?.insertAdjacentHTML("beforeend", `<section class="pf-near"><h3>Читають разом</h3><div class="hb-row">${tiles}</div></section>`);
  }
  function rated(b) {
    near(b);
    const x = card()?.querySelector(".pf-x");
    if (!x || !b?.rated || x.querySelector(".rv-avg")) return;
    x.insertAdjacentHTML("beforeend", `<span class="rv-avg"><span class="rv-st">★</span> <b>${String(b.rated.avg).replace(".", ",")}</b> · ${b.rated.n} ${plural(b.rated.n, "оцінка", "оцінки", "оцінок")}</span>`);
  }
  // The site's answer about a card's book, with one's topics at hand, so that the card is drawn whole (paper.js `whole`).
  const answer = (q) => guest() ? null : Promise.all([window.reader.mentionCard(q), topicsNow()]).then(([data]) => data);
  document.addEventListener("click", (e) => {
    const more = e.target.closest("[data-rv-more]");
    if (more) {
      for (const el of more.parentElement.querySelectorAll(".rv-one[hidden]")) el.hidden = false;
      return more.remove();
    }
    const btn = e.target.closest("[data-rv-fold]");
    if (!btn) return;
    const sec = btn.closest("section");
    const open = sec.classList.toggle("open");
    sec.querySelector(".ab-inline").hidden = !open;
    open ? rvOpen.add(btn.dataset.rvFold) : rvOpen.delete(btn.dataset.rvFold);
  });

  // ---------- the card ----------
  // «Хочу прочитати»: the site's want shelf; a book the catalog lacks is looked for first (`data-mn-new`).
  function wantHtml(cat, b, pending) {
    const st = b?.status || "";
    return !cat?.href
      ? pending
        ? `<p class="mn-on">✓ У вашому «Хочу прочитати»</p>`
        : `<button type="button" class="r-pill pf-add" data-mn-new data-act="mention-want-new">Хочу прочитати</button>`
      : st === "want"
        ? `<p class="mn-on">✓ У вашому «Хочу прочитати»</p>`
        : st
          ? `<p class="mn-on">✓ На вашій полиці</p>`
          : `<button type="button" class="r-pill pf-add" data-mn-want="${esc(cat.href)}" data-act="mention-want">Хочу прочитати</button>`;
  }
  // The same button on another Paper.card (a topic's book in «Нотатки», Max 2026-11-28; `draw` = that card): drawn into
  // its `#mn-want` once the site says where the book is.
  function want(book, draw) {
    const d = card();
    const m = { title: book.title, author: book.author || "", orig: book.orig || "", href: book.href || "" };
    const first = () => {
      draw();
      d.mention = m; // `data-mn-new` reads it
    };
    window.Paper.whole(guest() ? null : window.reader.mentionCard(m), first, (data) => data && d.querySelector("#mn-want") && wantDrawn(d, d.querySelector("#mn-want"), data), book.cover);
  }
  function wantDrawn(d, slot, data) {
    slot.innerHTML = wantHtml(data.cat, data.book, data.pending);
    // «Де взяти» folded in the card's `#mn-fold` (a topic's book, a friend's library), as on every book card.
    const fold = d.querySelector("#mn-fold");
    if (fold && data.book && data.cat?.href) fold.outerHTML = reviewsHtml(data.book) + (!data.book.mine && window.Want?.buyFold ? window.Want.buyFold({ ...data.book, href: data.cat.href }) : "");
    rated(data.book);
  }
  // Where the title was met (Max 2026-12-02: «як подивитися це пояснення»): the words «пояснення» / «у тексті» in
  // the card's «Згадано в …» line are links (Max 2026-12-16: «клікабельне пояснення краще», no rows «Розділ · Перейти»):
  // the newest explanation that names it (its card opens), the first chapter of the text. GET /api/mentions/where.
  let where = null; // { chats, text } of the card's entry
  function fromHtml(from, src) {
    const [head, ...how] = String(from || "").split(" · ");
    const c = where?.chats?.[0];
    const t = where?.text?.[0];
    if (!how.length && where) how.push(...(c ? ["пояснення"] : []), ...(t ? ["у тексті"] : []));
    const link = (w, attrs) => `<button type="button" class="r-link mn-fromgo" data-act="mention-go" ${attrs} data-mn-src="${esc(src)}">${esc(w)}</button>`;
    const part = (w) => (w === "пояснення" && c ? link(w, `data-mn-go="${esc(c.id)}" data-mn-kind="${esc(c.kind)}"`) : w === "у тексті" && t ? link(w, `data-mn-href="${esc(t.h)}"`) : esc(w));
    return [esc(head), ...how.map(part)].join(" · ");
  }
  // m: { title, author, orig, cat? (the catalog's book, when known), id + src (the list's entry and its book), or src +
  // here (a title tapped in the book open: «Прибрати» by its title) }.
  function open(m, from) {
    const d = document.querySelector("#paper-found");
    const placed = !guest() && m.id && m.src;
    const droppable = !guest() && m.src && (m.id || m.here);
    const draw = (data) => {
      const cat = data ? data.cat : m.cat;
      const b = data?.book || null;
      // Not in the catalog, its original known (Max 2026-12-13, bot №17/№21, variant Б of canvas KmfRwDUWg3EKMP2MX6brrZ):
      // the card is the original's (title, author, year, cover), with the Ukrainian title (as the explanation gives
      // it) and, for an original not in English, the English edition's title under it, so the book can be found.
      const og = !cat?.href ? data?.original || m.original || null : null;
      const same = (x, y) => String(x || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") === String(y || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
      const sub = og
        ? (og.lang !== "uk" && !same(og.title, m.title) ? `<span class="pf-sub">Українською: «${esc(m.title)}»</span>` : "") +
          (og.en && og.lang !== "en" ? `<span class="pf-sub">Англійською: «${esc(og.en.title)}»</span>` : "")
        : "";
      // «Де взяти» folded under where it was met (Max 2026-12-20, bot №21); not for a book one has.
      const fold = !guest() && b && cat?.href && !b.mine && window.Want?.buyFold ? window.Want.buyFold({ ...b, href: cat.href }) : "";
      // Met in the book being read: no line about where (Max 2026-12-22, bot №1), the reader is there.
      let top = `${m.here ? "" : `<p class="mn-from">${placed ? fromHtml(from, m.src) : esc(from)}</p>`}${reviewsHtml(b)}${fold}`;
      // «Немає на Chytai» under «Про книжку», not above it (Max 2026-11-26, bot №66).
      const none = data && !cat && !b && !data.pending ? `<p class="r-want-none mn-none">${og && og.lang !== "uk" ? "Українського видання не знайшли." : "Цієї книжки немає на Chytai."}</p>` : "";
      const want = guest() || !data ? "" : wantHtml(cat, b, data.pending);
      const page = cat?.href ? `<p class="pf-page"><a href="${esc(cat.href)}" target="_blank" rel="noopener">Сторінка книжки на Chytai ↗</a></p>` : "";
      const drop = droppable ? `<p class="mn-dropp"><button type="button" class="r-link mn-drop" data-mn-drop data-act="mention-drop">Прибрати зі згаданих</button></p>` : "";
      d.mention = m;
      d.mentionCat = cat || null;
      const topic = guest() ? "" : mentionTopics.html();
      const shown = og ? { title: og.title, author: og.author || m.author, cover: og.cover || "", href: "", year: og.year || null } : { title: cat?.title || m.title, author: cat?.author || m.author, cover: cat?.cover || "", href: cat?.href || "", year: cat?.year || null, pages: cat?.pages || null };
      window.Paper.card(shown, { top, sub, noAdd: true, foot: topic + none + want + page + drop });
      rated(b);
    };
    let met = null;
    const first = () => {
      where = null;
      d.mentionFrom = from;
      d.mentionWhy = "";
      d.mention = m;
      d.mentionCat = m.cat || null;
      mentionTopics.load(m);
      draw(null);
      window.ReadingTime?.count("mention-card");
    };
    const full = (data) => {
      if (met) where = { chats: met.chats || [], text: met.text || [] };
      draw(data || { cat: m.cat ?? null, book: null });
    };
    const ask = guest() ? window.reader.mentionCard(m) : answer(m);
    const spot = placed ? window.reader.mentionWhere(m.src, m.id).then((r) => (met = r)).catch(() => {}) : null;
    window.Paper.whole(Promise.allSettled([ask, spot]).then(([a]) => a.value || null), first, full, m.cat?.cover);
  }
  document.querySelector("#paper-found").addEventListener("click", async (e) => {
    const d = e.currentTarget;
    if (e.target.closest(".mn-topic")) return; // the topic row's own (picker)
    const go = e.target.closest("[data-mn-src]");
    if (go) {
      const { mnGo: id, mnKind: kind, mnHref: href, mnSrc: book } = go.dataset;
      d.close();
      return window.Shell.go(id ? { kind, book, id } : { kind: "text", book, cfi: href });
    }
    // A failure is said in the card itself: a notice would sit under the open card (bot report id 116).
    const failed = (btn, err) => {
      btn.disabled = false;
      btn.insertAdjacentHTML("beforebegin", `<p class="r-want-none mn-err">${esc(err instanceof TypeError ? "Немає з'єднання." : err.message || "Не вийшло.")}</p>`);
    };
    const w = e.target.closest("[data-mn-want]");
    if (w) {
      w.disabled = true;
      d.querySelector(".mn-err")?.remove();
      try {
        await window.reader.mentionWant(w.dataset.mnWant);
        w.outerHTML = `<p class="mn-on">✓ У вашому «Хочу прочитати»</p>`;
        document.dispatchEvent(new CustomEvent("want-added", { detail: w.dataset.mnWant }));
      } catch (err) {
        failed(w, err);
      }
      return;
    }
    // A book the catalog lacks: in the list at once (Max 2026-12-02: «просто додасть»); the reader's server looks for
    // its Ukrainian edition, else the English one, in the background.
    const nw = e.target.closest("[data-mn-new]");
    if (nw && d.mention) {
      const m = d.mention;
      nw.disabled = true;
      d.querySelector(".mn-err")?.remove();
      try {
        await window.reader.mentionWantNew(m.title, m.author || "", m.orig || "");
        d.querySelector(".mn-none")?.remove();
        nw.outerHTML = `<p class="mn-on">✓ У вашому «Хочу прочитати»</p>`;
        window.Want?.refresh?.();
      } catch (err) {
        failed(nw, err);
      }
      return;
    }
    if (e.target.closest("[data-mn-drop]") && d.mention?.src) {
      const m = d.mention;
      try {
        await window.reader.mentionDrop(m.src, m.id || "", m.title, m.author || "");
      } catch {}
      d.close();
      dropped(m);
      document.dispatchEvent(new CustomEvent("mentions-changed"));
    }
  });
  // Taken out (Max 2026-12-20): its line in the text and its links in the book's explanations go at once.
  function dropped(m) {
    if (!gone.has(m.src)) gone.set(m.src, new Set());
    gone.get(m.src).add(keyOf(m.title, m.author));
    if (m.src !== book && m.src !== here()) return;
    for (const [h, list] of chapters) chapters.set(h, list.filter((x) => !isGone(m.src, x.title, x.author)));
    for (const [id, list] of byChat) byChat.set(id, list.filter((x) => !isGone(m.src, x.e.title, x.e.author)));
    remark();
    window.relinkAnswers?.();
    if (document.querySelector(".pp") && window.Paper?.current?.()?.path === m.src) window.Shell?.rerender?.();
  }
  document.querySelector("#paper-found").addEventListener("close", (e) => {
    e.currentTarget.mention = null; // a late answer for a closed card draws nothing over the next one
    unlit();
  });

  // ---------- the book's text ----------
  const hrefOf = (contents) => {
    try {
      return rendition?.book?.spine?.get?.(contents.sectionIndex)?.href || "";
    } catch {
      return "";
    }
  };
  function style(contents) {
    const doc = contents.document;
    let el = doc.getElementById("chytai-mentions");
    if (!el) {
      el = doc.createElement("style");
      el.id = "chytai-mentions";
      doc.head.appendChild(el);
    }
    const css = getComputedStyle(document.body);
    const line = css.getPropertyValue("--m-bar").trim() || "#b5803a";
    const hit = css.getPropertyValue("--m-hit").trim() || "#f0dca9";
    // A solid line (the «Словничок» has dots).
    el.textContent = `::highlight(bk){text-decoration:underline solid ${line};text-decoration-thickness:1.5px;text-underline-offset:0.2em}::highlight(bk-on){background-color:${hit}}`;
  }
  // Called for every chapter drawn (renderer.js content hook) and when its titles come.
  function mark(contents) {
    const doc = contents.document;
    const win = contents.window;
    if (!doc?.body) return;
    win.CSS?.highlights?.delete("bk");
    marked.delete(doc);
    if (!textOk(book)) return;
    const href = hrefOf(contents);
    if (!href) return;
    const books = chapters.get(href);
    if (!books) return ask(href);
    if (!enabled() || !win.CSS?.highlights || !win.Highlight || !books.length) return;
    style(contents);
    // The chapter's text as one string, with where each character is in its text node.
    const nodes = [];
    let text = "";
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const map = [];
      let s = "";
      for (let i = 0; i < n.data.length; i++) {
        if (n.data[i] === "­") continue;
        s += flatChar(n.data[i]);
        map.push(i);
      }
      if (!s) continue;
      nodes.push({ n, at: text.length, map });
      text += s;
    }
    const where = (pos) => {
      let lo = 0;
      let hi = nodes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (nodes[mid].at <= pos) lo = mid;
        else hi = mid - 1;
      }
      return nodes[lo];
    };
    const found = [];
    const taken = [];
    for (const m of [...books].sort((a, b) => b.q.length - a.q.length)) {
      const q = [...m.q].map(flatChar).join("");
      let i = text.indexOf(q);
      while (i >= 0 && taken.some(([a, b]) => i < b && i + q.length > a)) i = text.indexOf(q, i + 1);
      if (i < 0) continue;
      taken.push([i, i + q.length]);
      const a = where(i);
      const b = where(i + q.length - 1);
      const range = doc.createRange();
      range.setStart(a.n, a.map[i - a.at]);
      range.setEnd(b.n, b.map[i + q.length - 1 - b.at] + 1);
      found.push({ range, m });
    }
    marked.set(doc, found);
    if (found.length) win.CSS.highlights.set("bk", new win.Highlight(...found.map((f) => f.range)));
  }
  // The chapter's titles: asked once a chapter while the book is open; Haiku reads a new one in some seconds.
  async function ask(href) {
    if (asking.has(href)) return;
    asking.add(href);
    const name = book;
    let c = "";
    try {
      c = chapterTitle(href);
    } catch {}
    for (let i = 0; i < 12; i++) {
      let r;
      try {
        r = await window.reader.mentionsText(name, href, c);
      } catch {
        return asking.delete(href);
      }
      if (book !== name) return;
      if (r?.books) {
        chapters.set(href, r.books);
        for (const x of contentsOf() || []) if (hrefOf(x) === href) mark(x);
        return;
      }
      if (!r?.building) return;
      await new Promise((ok) => setTimeout(ok, i ? 12000 : 6000));
    }
  }
  function remark() {
    for (const c of contentsOf() || []) mark(c);
  }

  // A tap or a click at (x, y) inside a chapter's frame: the card when it is on an underlined title.
  function tap(x, y, doc) {
    const list = doc && marked.get(doc);
    if (!list?.length) return false;
    const inside = (r) => [...r.getClientRects()].some((b) => x >= b.left - 3 && x <= b.right + 3 && y >= b.top - 4 && y <= b.bottom + 4);
    const hit = list.find((f) => inside(f.range));
    if (!hit) return false;
    const win = doc.defaultView;
    win.CSS.highlights.set("bk-on", new win.Highlight(hit.range));
    lit = { doc };
    window.ReadingTime?.count("mention-text");
    open({ title: hit.m.title, author: hit.m.author, orig: hit.m.orig, src: book, here: true }, `Згадано в ${source()} · у тексті`);
    return true;
  }
  function unlit() {
    lit?.doc?.defaultView?.CSS?.highlights?.delete("bk-on");
    lit = null;
  }

  return { ownTopics, topicsFor, topicsHtml: () => (guest() ? "" : mentionTopics.html()), load, loadPaper, prep, post, plain, mark, remark, style: (c) => enabled() && marked.has(c.document) && style(c), tap, open, want, reviewsHtml, answer, reviewMeta: rvMeta, nearBook: (i) => nearNow[i], rated, has: () => textOk(book) };
})();

// Paper books (Max, 2026-11-02): a book read on paper sits among your books without a file. Its page here is,
// from the top (v2, Max: «мінімальний фрікшн, щоб запитати щось нове»): a field for a question about the book with
// a photo or a screenshot of the page, the questions asked so far with their answers (kept), and notes. The page
// you are on comes from the photos (or from what you write); the AI doesn't spoil what's after it.
// home.js draws the page into Мої книжки (page "paper"); this file does the page, the questions and the photos.
/* global md, copyNote, dropNote, keepNote, droppedNotes */
(() => {
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ESC[c]);
  const $ = (s) => document.querySelector(s);
  const offline = (err, what) => (err instanceof TypeError ? `Немає з'єднання: ${what} можна лише онлайн.` : err.message);

  let book = null; // the paper book on screen
  // The same book still on screen? By its path: the library arriving again (the app back from the camera, a reload)
  // gives the page a new object for it, and a photo's page number that came after that was dropped (bot №107).
  const same = (b) => !!b && book?.path === b.path;
  let notes = []; // its notes
  let chats = []; // its questions with answers: { id, turns: [{ q, a }], messages, sel, page, at }
  let scan = null; // { text, page, thumb } from the photo attached to the next question, or { busy, thumb }
  let showText = false; // the attached photo's text is open to select from
  let adding = false; // the «+ Нотатка» form is open
  let editing = null; // the note being edited
  let pageEditing = null; // the note whose page is being changed (a tap on «стор. N», Max 2026-11-15)
  let photo = null; // { data, small, marked, thumb, page }: the photo attached to the question field, sent with «Пояснити»/«Запитати»
  let noteQuote = false; // the note being written is a quote from the book, not the reader's own thought (Max 2026-11-04)
  let noteDraft = ""; // its text, kept across redraws (an answer streaming in redraws the page)
  let notePage = 0; // the page the text from a photo came from
  let noteBusy = false; // the text of a photo for the note is being read (into the field as it comes, so no typing or saving then)
  let openChat = null; // the question unfolded in the list
  let lit = ""; // a note or a question opened from the panel's search, lit for a moment (reveal)
  let litTimer = 0;
  let allChats = false; // «Запитання» shows only the last few until «Показати всі» (Max 2026-11-03: long to scroll to notes)
  const CHATS_SHOWN = 3;
  let idea = ""; // the question the AI suggests asking next, shown as the field's placeholder (v3)
  let ideasKey = "";
  let aboutOpen = false; // «Про книжку» at the end is unfolded (Max 2026-11-05: in place, no dialog)

  // A paper book's notes go by page, the highest first (Max 2026-12-01, bot №8 of the week: where one is now on top; a
  // photo taken later or a corrected number moves the note to its place); the same page and notes with no page (last)
  // newest first.
  const pageOfNote = (n) => Number(n.page) || Number((n.chapter || "").match(/стор\.\s*(\d+)/)?.[1]) || 0;
  const byPage = (list) => [...list].sort((x, y) => (pageOfNote(y) || -1) - (pageOfNote(x) || -1) || (y.createdAt || 0) - (x.createdAt || 0));
  window.PaperSort = byPage;
  const where = (b, p = b.page) => [p ? `стор. ${p}` : "", b.chapter].filter(Boolean).join(" · ");

  // ---------- Photos ----------

  // A phone offers the camera, the photo library (screenshots) or files; a computer a file chooser. `camera`
  // goes straight to the camera (the cover).
  // An iPhone app built before 2026-11-02 has no camera permission, and iOS closes it on the camera.
  const OLD_APP = /ChytaiApp/.test(navigator.userAgent) && !/ChytaiApp\/camera/.test(navigator.userAgent);
  // The Android app's WebView (react-native-webview) gives a `capture` input the camera only once Android's camera
  // permission is granted; before that it never answers the page, and Chromium then ignores every later file input
  // of the page, «Вибрати файл» too, until the app restarts (2026-12-18, a tester: both «Додати книжку» buttons did
  // nothing). There no input ever asks for the camera: our own camera sheet (getUserMedia asks the permission).
  const ANDROID_APP = /ChytaiApp/.test(navigator.userAgent) && /Android/i.test(navigator.userAgent);
  function pickPhoto(camera = false) {
    if (OLD_APP) {
      showNotice("Фото в цій версії аппки поки не працює. Відкрийте app.chytai.org.ua у Safari або дочекайтеся оновлення.", false);
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      if (camera && !ANDROID_APP) input.setAttribute("capture", "environment");
      input.onchange = () => resolve(input.files[0] || null);
      input.click();
    });
  }
  // iOS keeps a canvas's pixels until it is collected; a zero size lets them go now.
  const free = (...cs) => cs.forEach((c) => c && (c.width = c.height = 0));
  // A canvas as a JPEG blob. Not `toBlob`: Chromium encodes there only while the page is idle, and with the camera on it
  // seldom is, so on Android the shot froze on screen for up to 10 s (Roman and Max 2026-12-28). `toDataURL` encodes at once.
  const jpeg = async (c) => (await fetch(c.toDataURL("image/jpeg", 0.85))).blob();
  // A phone's photo is several megabytes; 1600 pixels on the long side is plenty to read a page.
  async function shrink(file, max = SMALL) {
    try {
      const img = await createImageBitmap(file, { imageOrientation: "from-image" });
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      // A 12-megapixel photo is ~48 MB decoded; an iPhone's page is killed for memory if a few of them wait for
      // the garbage collector (Max 2026-11-04, «сторінку вивантажено»). Freed at once, and the canvas with it.
      img.close();
      const blob = await jpeg(c);
      free(c);
      return blob;
    } catch {
      return file;
    }
  }

  // ---------- Adding a paper book ----------

  async function add(info) {
    try {
      const { path } = await window.reader.paperAdd(info);
      await window.Shell.reload();
      window.Shell.openPaper(path);
    } catch (err) {
      showNotice(offline(err, "додати книжку"), false);
    }
  }

  // «Сфотографувати обкладинку»: the photo gives a title and author, the catalog the book. Then the book's card: one
  // button «Почати читати» and the small «Не та книжка» (Max 2026-12-18, bot №16: no «Про книжку», no «Хочу прочитати»;
  // the guide is still made once it is added). «Не та книжка» lists the catalog's other matches («Це вона?»).
  async function coverPhoto() {
    const file = ANDROID_APP && CAM_OK ? await camera("Сфотографуйте обкладинку") : await pickPhoto(true);
    const m = $("#paper-mark");
    if (m.open) (m.onclose = null), m.close();
    if (!file) return;
    const d = $("#paper-found");
    d.found = d.card = null;
    $("#pf-body").innerHTML = `<p class="pf-wait"><span class="spinner"></span>Читаю обкладинку…</p>`;
    d.showModal();
    let seen;
    try {
      seen = await window.reader.paperScan("cover", await shrink(file, 1200));
    } catch (err) {
      $("#pf-body").innerHTML = `<p class="pf-wait">${esc(offline(err, "розпізнати фото"))}</p>`;
      return;
    }
    if (!seen.title) {
      $("#pf-body").innerHTML = `<p class="pf-wait">Не вдалося прочитати назву. Спробуйте ще раз ближче або знайдіть книжку пошуком.</p>`;
      return;
    }
    $("#pf-body").innerHTML = `<p class="pf-wait"><span class="spinner"></span>Шукаю «${esc(seen.title)}»…</p>`;
    let books = [];
    try {
      books = (await window.reader.catalogFind(`${seen.title} ${seen.author}`.trim())).books || [];
      if (!books.length && seen.author) books = (await window.reader.catalogFind(seen.title)).books || [];
      // The cover's subtitle may differ from the catalog's («і» / «та», bot №17): the name before «:» and the surname.
      const main = seen.title.match(/^([^.:]{3,})[.:]\s/)?.[1];
      const surname = seen.author.trim().split(/\s+/).pop();
      if (!books.length && main && surname) books = (await window.reader.catalogFind(`${main} ${surname}`)).books || [];
    } catch {}
    if (!d.open) return;
    d.found = { seen, top: books.slice(0, 3) };
    showCard(d.found.top[0] || null);
  }
  // The card of one book: a catalog match, or (null) the cover as read.
  function showCard(b) {
    const d = $("#paper-found");
    const { seen, top } = d.found;
    const c = b ? { title: b.title, author: b.author, cover: b.cover || "", href: b.href, year: b.year, pages: b.pages, translator: b.translator || "" } : { title: seen.title, author: seen.author };
    d.card = c;
    // A card from elsewhere (`card`) keeps its own parts also for a book the catalog lacks (Згадані книжки).
    const more = ((b || d.found.fixed) && d.found.more) || {};
    // A card from elsewhere («Хочу прочитати», «Нотатки», «Згадані книжки») keeps «Про книжку» folded, asked only once
    // unfolded (Max 2026-11-26, bot №64/№65/№67); the card of a new paper book has none (bot №16).
    const fold = !!d.found.fixed;
    const unfolded = fold && d.aboutFor === `${c.title}|${c.author}`; // drawn again while open: stays open
    $("#pf-body").innerHTML = `<div class="pf-card"><span class="pf-card-c">${window.Shell.rcover({ title: c.title, authors: [c.author] }, c.cover || null)}</span>
        <span class="pf-x"><span class="pf-t${String(c.title || "").length > 48 ? " long" : ""}">${esc(c.title)}</span><span class="pf-a">${esc([c.author, c.translator && `пер. ${c.translator}`, c.year, c.pages && `${c.pages} стор.`].filter(Boolean).join(" · "))}</span>${more.sub || ""}</span></div>
      ${more.top || ""}
      ${fold ? `<section class="ab-block pf-fold${unfolded ? " open" : ""}"><button type="button" class="pp-row" data-pf-about><span>Про книжку</span><span class="ab-chev">›</span></button><div class="ab-inline pf-about" id="pf-about"${unfolded ? ` data-asked="1"` : " hidden"}></div></section>` : ""}
      ${more.noAdd ? "" : `<button type="button" class="r-pill pf-add" data-pf-add>${fold ? "Додати в мої книжки" : "Почати читати"}</button>`}${more.foot || ""}
      ${!d.found.fixed && (top.length || b) ? `<button type="button" class="r-link pf-asis" data-pf-list>Не та книжка</button>` : ""}`;
    window.ReadingTime?.count("cover-card");
    if (unfolded) cardGuide(c, true);
    else if (fold) peekGuide(c);
  }
  // A folded «Про книжку» whose words are made already opens by itself (Max 2026-12-07: «якщо Про книжку вже є, то
  // показуй його розгорнутим»); the peek makes nothing, so a card never starts a guide unasked.
  async function peekGuide(c) {
    const d = $("#paper-found");
    let g;
    try {
      g = await window.reader.paperGuide?.(c.title, c.author, true);
    } catch {
      return;
    }
    const f = g?.before;
    const box = $("#pf-about");
    if (!(f?.about || f?.why) || !d.open || d.card !== c || !box || box.dataset.asked) return;
    box.closest(".pf-fold")?.classList.add("open");
    box.hidden = false;
    box.dataset.asked = "1";
    d.aboutFor = `${c.title}|${c.author}`;
    box.innerHTML = `<p>${esc(f.about || f.why)}</p>` + (f.worth ? `<section class="ab-sec"><h3>Чому варто читати</h3><p>${esc(f.worth)}</p></section>` : "");
  }
  // «Про книжку» on the card, asked again while it is being made (the kept answer comes at once).
  async function cardGuide(c, folded = false) {
    const d = $("#paper-found");
    const box = () => (d.open && d.card === c ? $("#pf-about") : null);
    const sec = (h, t) => `<section class="ab-sec"><h3>${h}</h3><p>${esc(t)}</p></section>`;
    if (!window.reader.paperGuide) return;
    for (let i = 0; i < 40 && box(); i++) {
      let g;
      try {
        g = await window.reader.paperGuide(c.title, c.author);
      } catch {
        g = null;
      }
      const el = box();
      if (!el) return;
      const f = g?.before;
      // Folded under its own «Про книжку» row: no second heading of that name.
      if (f?.about || f?.why) return (el.innerHTML = (folded ? `<p>${esc(f.about || f.why)}</p>` : sec("Про книжку", f.about || f.why)) + (f.worth ? sec("Чому варто читати", f.worth) : ""));
      if (!g?.building) return (el.innerHTML = folded ? `<p class="muted">Опису поки немає.</p>` : "");
      el.innerHTML = `<p class="pf-wait"><span class="spinner"></span>Готую кілька слів про книжку…</p>`;
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
  $("#paper-found").addEventListener("click", (e) => {
    const d = $("#paper-found");
    // A tap on the backdrop closes it in motion.js, which wants the touch to start there: Android's click after a
    // tap on an underlined title in the book landed on the backdrop of the card that tap opened, and shut it at
    // once (Max 2026-11-27, bot №78).
    if (e.target === d) return;
    if (!d.found) return;
    const { seen, top } = d.found;
    const fold = e.target.closest("[data-pf-about]");
    if (fold && d.card) {
      const block = fold.parentElement;
      const box = $("#pf-about");
      const open = !block.classList.contains("open");
      block.classList.toggle("open", open);
      box.hidden = !open;
      d.aboutFor = open ? `${d.card.title}|${d.card.author}` : "";
      if (open && !box.dataset.asked) {
        box.dataset.asked = "1";
        box.innerHTML = `<p class="pf-wait"><span class="spinner"></span>Завантажую…</p>`;
        window.ReadingTime?.count("card-about");
        cardGuide(d.card, true);
      }
      return;
    }
    if (e.target.closest("[data-pf-add]") && d.card) {
      const c = d.card;
      d.close();
      window.ReadingTime?.count("cover-card-add");
      return add(c.href ? { title: c.title, author: c.author, cover: c.cover, href: c.href } : { title: c.title, author: c.author });
    }
    if (e.target.closest("[data-pf-list]")) {
      d.card = null;
      $("#pf-body").innerHTML = `<h2 class="pf-h">${top.length ? "Це вона?" : "У каталозі не знайшлося"}</h2>
        ${top.map((b, i) => `<div class="pf-row">${window.Shell.rcover({ title: b.title, authors: [b.author] }, b.cover || null)}
          <span class="pf-x"><span class="pf-t">${esc(b.title)}</span><span class="pf-a">${esc([b.author, b.year].filter(Boolean).join(" · "))}</span></span>
          <button type="button" class="r-pill" data-pf="${i}">Вона</button></div>`).join("")}
        <button type="button" class="r-link pf-asis" data-pf="seen">${top.length ? "Немає в списку:" : "Додати"} «${esc(seen.title)}»${seen.author ? `, ${esc(seen.author)}` : ""}</button>`;
      return;
    }
    const el = e.target.closest("[data-pf]");
    if (el) showCard(el.dataset.pf === "seen" ? null : top[Number(el.dataset.pf)]);
  });

  // ---------- The page ----------

  function open(b) {
    if (book?.path !== b.path) {
      scan = photo = null;
      showText = adding = false;
      editing = null;
      openChat = null;
      allChats = false;
      notes = [];
      chats = [];
      idea = "";
      ideasKey = "";
      aboutOpen = false;
      load(b);
      // «Про книжку» is made when a book opens (Max 2026-11-20), so it is there when asked.
      window.reader.bookGuide?.(b);
    }
    book = b;
  }
  // On a slow connection the page looked empty for seconds while the notes and answers came (Max 2026-11-06):
  // the busy notice the books show while opening, until they are here.
  const LOADING = "Завантажую пояснення і нотатки…";
  let loading = false;
  async function load(b) {
    loading = true;
    const slow = setTimeout(() => loading && book?.path === b.path && showNotice(LOADING, true), 300);
    let n, c;
    let keptN = [];
    let keptC = [];
    try {
      const asked = Promise.all([window.reader.notesList(b.path).catch(() => null), window.reader.paperChats(b.path).catch(() => null)]);
      // The device's copies at once (2026-12-28), the server's lists when they come.
      const kept = await Promise.all([window.reader.notesKept(b.path).catch(() => null), window.reader.paperChatsKept(b.path).catch(() => null)]);
      if (book?.path === b.path && kept[0] && kept[1]) {
        [keptN, keptC] = kept;
        notes = withNewer(keptN.filter((x) => !droppedNotes.has(x.id)), notes, []);
        chats = withNewer(keptC, chats, []);
        loading = false;
        window.Shell.rerender();
      }
      [n, c] = await asked;
    } finally {
      clearTimeout(slow);
      const box = document.getElementById("notice");
      if (book?.path === b.path || !book) loading = false;
      if (box?.querySelector(".notice-text")?.textContent === LOADING) box.classList.add("hidden");
    }
    if (book?.path !== b.path) return;
    const was = JSON.stringify([notes, chats]);
    if (n) notes = withNewer(n.filter((x) => !droppedNotes.has(x.id)), notes, keptN);
    // A question being answered right now stays the page's own.
    if (c) chats = withNewer(c.map((x) => (lives.has(x.id) && chats.find((y) => y.id === x.id)) || x), chats, keptC);
    if (!keptC.length && !keptN.length || JSON.stringify([notes, chats]) !== was) window.Shell.rerender();
    loadIdeas(b);
    // «Згадані книжки»: titles in explanations kept before the links (mentions.js).
    if (c?.length) window.Mentions?.loadPaper(b.path, () => book?.path === b.path && window.Shell.rerender());
  }
  // Suggested questions: from the book and the page, or following on from the last question asked.
  async function loadIdeas(b) {
    const last = [...chats].sort((x, y) => (y.at || 0) - (x.at || 0))[0];
    const key = `${b.path}|${b.page || 0}|${last?.id || ""}|${last?.turns.length || 0}`;
    if (key === ideasKey) return;
    ideasKey = key;
    try {
      const q = await window.reader.paperSuggest(b.path);
      if (book?.path !== b.path || ideasKey !== key || !q) return;
      idea = q;
      const f = $("#pp-q");
      if (f) f.placeholder = idea;
    } catch {}
  }
  const PLACEHOLDER = "Що хочете спитати про книжку?";

  const svgMic = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>`;
  const svgCam = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>`;
  function pageHtml(b) {
    open(b);
    const draft = $("#pp-q")?.value || "";
    let att = "";
    if (photo) {
      att = `<div class="pp-att"><img src="${photo.thumb}" alt="" /><span class="pp-att-t"><b>${photo.marked ? "Обведене на фото" : "Фото сторінки"}</b>${photo.page ? ` · стор. ${photo.page}` : ""}</span>
        <button type="button" class="pp-x" data-pp="unphoto" aria-label="Прибрати фото">×</button></div>`;
    } else if (scan) {
      att = `<div class="pp-att">${scan.thumb ? `<img src="${scan.thumb}" alt="" />` : ""}
        <span class="pp-att-t">${scan.busy ? `<span class="spinner"></span>Розпізнаю текст…` : `${scan.page ? `Стор. ${scan.page}` : "Сторінка"} з фото · <button type="button" class="r-link" data-pp="text">${showText ? "Сховати текст" : "Показати текст"}</button>`}</span>
        <button type="button" class="pp-x" data-pp="unattach" aria-label="Прибрати фото">×</button></div>`;
      if (showText && scan.text)
        att += `<div class="pp-scan"><div class="pp-scan-text" id="pp-scan-text">${scan.text.split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join("")}</div>
          <p class="pp-scan-hint">Виділіть, що незрозуміло.</p>
          <div class="pp-scan-acts"><button type="button" class="r-pill" data-pp="explain">Пояснити</button><button type="button" class="r-pill-line" data-pp="quote">В нотатки</button></div></div>`;
    }
    const sortedNotes = byPage(notes);
    const allSorted = [...chats].sort((x, y) => (y.at || 0) - (x.at || 0));
    const sortedChats = allChats ? allSorted : allSorted.filter((c, i) => i < CHATS_SHOWN || c.id === openChat || lives.has(c.id));
    const moreChats = allSorted.length > CHATS_SHOWN
      ? `<button type="button" class="pp-allq" data-pp="allq">${allChats ? "Згорнути" : `Показати всі ${allSorted.length}`}</button>` : "";
    return `<div class="pp">
      <div class="pp-bar"><button class="r-back" type="button" data-page="home" aria-label="Назад"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button>
        <button type="button" class="pp-mini" data-pp="about" data-act="title-about"><span class="pp-mini-c">${window.Shell.rcover(b)}</span><span class="pp-mini-x"><b>${esc(b.title)}</b><small>${b.authors.length ? `${esc(b.authors.join(", "))} · ` : ""}<span class="pp-pgtap" data-pp="page">${b.page ? `стор. ${b.page}` : "+ стор."}</span></small></span></button>
        <span class="r-more pp-more" role="button" tabindex="0" data-menu="${esc(b.path)}" title="Ще" aria-label="Ще"><i></i><i></i><i></i></span></div>
      <form class="pp-ask" data-pp-ask>
        <textarea id="pp-q" rows="4" placeholder="${esc(idea || PLACEHOLDER)}" enterkeyhint="send">${esc(draft)}</textarea>
        ${att}
        <div class="pp-ask-row"><button type="button" class="pp-tool" data-pp="img" title="Фото чи скріншот" aria-label="Фото чи скріншот">${svgCam}</button>
          <button type="button" class="pp-tool${window.Dictation.field() === "pp-q" ? " on" : ""}" data-pp="mic" title="Надиктувати" aria-label="Надиктувати">${svgMic}</button>
          <span class="pp-ask-sp"></span>
          <button type="button" class="r-pill" data-pp="ask">${photo && !draft.trim() ? "Пояснити" : "Запитати"}</button></div>
      </form>
      ${sortedChats.length ? `<section class="pp-chats"><div class="r-sec-head"><h2>Запитання · ${chats.length}</h2></div>
        ${sortedChats.map((c) => {
          const last = c.turns[c.turns.length - 1] || {};
          const live = lives.get(c.id) || null;
          const on = openChat === c.id || !!live;
          const fq = (q) => `<div class="pp-chat-fq">${esc(q)}</div>`;
          const pending = live && (live.busy || live.error)
            ? `${live.q && (c.turns.length || c.sel) ? fq(live.q) : ""}<div class="pp-chat-a answer pp-live">${live.error ? `<div class="error">${esc(live.error)} <button type="button" class="r-link pp-retry" data-pp-retry="${esc(c.id)}">Спробувати ще раз</button></div>` : live.text ? md(shortQuotes(live.text)) : `<span class="dots"><i></i><i></i><i></i></span>`}</div>`
            : "";
          return `<div class="pp-chat${on ? " open" : ""}${lit === c.id ? " lit" : ""}" data-chat="${esc(c.id)}">
            <div class="pp-chat-q">${c.img ? `<img class="pp-chat-img" src="${c.img}" alt="" />` : ""}${esc((c.sel ? (c.img ? c.sel : `«${c.sel}»`) : c.turns[0]?.q || live?.q || ""))}</div>
            ${on ? c.turns.map((t, i) => `${(i || c.sel) && t.q ? fq(t.q) : ""}<div class="pp-chat-a answer">${md(shortQuotes(t.a), c.id)}</div>`).join("") + pending
              : `<div class="pp-chat-a short">${esc((window.Mentions?.plain(shortQuotes(last.a)) ?? shortQuotes(last.a)).replace(/[*_#>`]/g, "").slice(0, 400))}</div>`}
            <div class="pp-note-m">${esc([c.page ? `стор. ${c.page}` : "", when(c.at)].filter(Boolean).join(" · "))}${on && c.turns.length ? `<button type="button" class="r-link pp-more-q" data-pp-savechat="${esc(c.id)}">В нотатки</button>` : ""}<button type="button" class="r-link" data-pp-delchat="${esc(c.id)}">Видалити</button>${on && c.turns.length ? aiReportButton("r-link") : ""}</div>
            ${on && c.turns.length && !live?.busy ? `<form class="pp-fq" data-pp-fq="${esc(c.id)}"><input class="pp-fq-in" type="text" autocomplete="off" enterkeyhint="send" placeholder="Уточнити…" /><button type="submit" aria-label="Надіслати"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></form>` : ""}</div>`;
        }).join("")}${moreChats}</section>` : ""}
      <section class="pp-notes"><div class="r-sec-head"><h2>Нотатки${notes.length ? ` · ${notes.length}` : ""}</h2><button type="button" class="pp-addnote" data-pp="note">+ Нотатка</button></div>
        ${adding ? `<form class="pp-ask pp-noteform" data-pp-form><textarea id="pp-note" rows="3" placeholder="Думка, цитата або що перечитати"${noteBusy ? " readonly" : ""}>${esc(noteDraft)}</textarea>
          ${noteBusy ? `<div class="pp-note-busy"><span class="spinner"></span>Розпізнаю текст…</div>` : ""}
          <div class="pp-ask-row"><button type="button" class="pp-tool" data-pp="img-note" title="Текст з фото чи скріншота" aria-label="Текст з фото чи скріншота">${svgCam}</button>
            <button type="button" class="pp-tool${window.Dictation.field() === "pp-note" ? " on" : ""}" data-pp="mic-note" title="Надиктувати" aria-label="Надиктувати">${svgMic}</button><span class="pp-ask-sp"></span><button type="submit" class="r-pill"${noteBusy ? " disabled" : ""}>Зберегти</button></div></form>` : ""}
        ${sortedNotes.length ? sortedNotes.map((n) => editing === n.id
          ? `<form class="pp-ask pp-noteform" data-pp-edit="${esc(n.id)}"><textarea id="pp-note-edit" rows="3">${esc(n.text)}</textarea>
            <div class="pp-ask-row"><span class="pp-ask-sp"></span><button type="button" class="r-link" data-pp="cancel-edit">Скасувати</button><button type="submit" class="r-pill">Зберегти</button></div></form>`
          : `<div class="pp-note${n.quote ? " q" : ""}${lit === n.id ? " lit" : ""}" data-note="${esc(n.id)}"><div class="pp-note-t">${esc(n.text)}</div>
          ${n.comment ? `<div class="pp-note-c">${md(n.comment)}</div>` : ""}
          <div class="pp-note-m">${pageEditing === n.id
            ? `<form class="pp-pagef" data-pp-page="${esc(n.id)}"><label class="pp-page-in">стор. <input id="pp-page-edit" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="5" enterkeyhint="done" value="${esc((n.chapter || "").match(/\d+/)?.[0] || "")}" /></label></form>`
            : `<button type="button" class="r-link pp-pg" data-pp-pg="${esc(n.id)}">${esc(n.chapter || "+ стор.")}</button>`}<button type="button" class="r-link" data-pp-quote="${esc(n.id)}">${n.quote ? "Не цитата" : "Цитата"}</button><button type="button" class="r-link" data-pp-edit-note="${esc(n.id)}">Редагувати</button><span class="n-ics"><button type="button" class="n-ic n-copy" data-pp-copy="${esc(n.id)}" data-act="note-copy" title="Копіювати" aria-label="Копіювати">${window.Shelves.COPY}</button><button type="button" class="n-ic" data-pp-del="${esc(n.id)}" data-act="note-del" title="Видалити" aria-label="Видалити">${window.Shelves.BIN}</button></span></div></div>`).join("")
          : adding || loading ? "" : `<p class="r-empty">Тут будуть ваші думки й цитати.</p>`}</section>
      ${window.Shell.aboutBlock(b, aboutOpen)}
    </div>`;
  }
  // A note or a question found by the panel's search or picked in «Нотатки» (home.js go): the page opened at its
  // top, on the question field, and the note was far below it (Max 2026-12-03: «тап нічого не робить»). Now it is
  // unfolded, scrolled to and lit for a moment. False while the book's notes and questions are not here yet.
  function reveal(id) {
    if (!book || loading) return false;
    const chat = chats.find((c) => c.id === id);
    if (!chat && !notes.some((n) => n.id === id)) return false;
    if (chat) openChat = id;
    lit = id;
    clearTimeout(litTimer);
    litTimer = setTimeout(() => (lit = ""), 2500);
    window.Shell.rerender();
    const el = document.querySelector(chat ? `.pp-chat[data-chat="${CSS.escape(id)}"]` : `.pp-note[data-note="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ block: chat ? "start" : "center", behavior: "smooth" });
    return true;
  }
  const when = (t) => (t ? new Date(t).toLocaleDateString("uk-UA", { day: "numeric", month: "long" }) : "");

  // «На якій ви сторінці?» (Max 2026-11-22, №14 variant C): a tap on «стор. N» under the title. The number typed
  // here is the page, also a lower one (a typo, a book read again); or a photo of the page, without a question: its
  // number, and the page goes into what the reader has read (server: /api/paper/scan with `learn`).
  function pageSheet() {
    const d = $("#paper-page");
    $("#pg-body").innerHTML = `<h2 class="pf-h">На якій ви сторінці?</h2>
      <form class="pg-form" data-pg-form><label class="pp-page-in pg-in">стор. <input id="pg-num" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="5" enterkeyhint="done" autocomplete="off" value="${book.page || ""}" /></label><span class="pp-ask-sp"></span><button type="submit" class="r-pill">Зберегти</button></form>
      <button type="button" class="pp-row pg-photo" data-pg-photo>${svgCam}Сфотографувати сторінку</button>
      <p class="pg-hint">З фото пояснення знатимуть, що ви вже прочитали.</p>`;
    d.showModal();
    // The number is selected, so a new one replaces it at once (Max 2026-12-03, bot №21: on a phone the caret stood
    // before it).
    const i = $("#pg-num");
    i.focus();
    i.setSelectionRange(0, i.value.length);
  }
  function setPage(b, page) {
    b.page = page;
    b.openedAt = Date.now();
    if (same(b)) window.Shell.rerender();
    window.reader.paperUpdate(b.path, { page }).catch((err) => showNotice(offline(err, "зберегти сторінку"), false));
  }
  $("#paper-page").addEventListener("click", (e) => {
    const d = $("#paper-page");
    if (e.target === d) return; // backdrop: motion.js
    if (e.target.closest("[data-pg-photo]")) return d.close(), pagePhoto();
  });
  document.addEventListener("submit", (e) => {
    if (!e.target.matches("[data-pg-form]")) return;
    e.preventDefault();
    $("#paper-page").close();
    const page = Number($("#pg-num").value.replace(/\D/g, "") || 0);
    if (!book || !page || page === book.page) return;
    window.ReadingTime?.count("paper-page-num");
    setPage(book, page);
  });
  async function pagePhoto() {
    const cam = CAM_OK && matchMedia("(pointer: coarse)").matches;
    const file = cam ? await camera() : await pickPhoto();
    const m = $("#paper-mark");
    if (m.open) (m.onclose = null), m.close();
    if (!file || !book) return;
    const b = book;
    window.ReadingTime?.count("paper-page-photo");
    showNotice("Читаю номер сторінки…", true);
    try {
      const r = await window.reader.paperScan("pagenum", await shrink(file), b.path);
      if (!r.page) {
        showNotice("Не вдалося прочитати номер. Впишіть його.", false);
        return same(b) && pageSheet();
      }
      setPage(b, r.page);
      showNotice(`Ви на стор. ${r.page}. Пояснення знатимуть, що ви вже прочитали.`, false);
    } catch (err) {
      showNotice(offline(err, "розпізнати фото"), false);
    }
  }

  // The page you are on, as far as the reader knows: the last photo's page number.
  function seenPage(page) {
    if (!page || page <= (book.page || 0)) return;
    book.page = page;
    book.openedAt = Date.now();
    const b = book;
    window.reader.paperUpdate(b.path, { page }).catch(() => {});
  }

  // The page typed in place of «стор. N»: Enter or leaving the field keeps it, Esc leaves it as it was.
  function savePage(keep = true) {
    const id = pageEditing;
    const input = $("#pp-page-edit");
    if (!id || !input) return;
    pageEditing = null;
    const note = notes.find((n) => n.id === id);
    const page = Number(input.value.replace(/\D/g, "") || 0);
    const chapter = page > 0 ? `стор. ${page}` : "";
    if (keep && note && chapter !== (note.chapter || "")) {
      note.chapter = chapter;
      window.reader.notesUpdate(book.path, id, { page, chapter }).catch((err) => showNotice(`Не вдалося зберегти: ${err.message}`, false));
    }
    window.Shell.rerender();
  }
  document.addEventListener("focusout", (e) => e.target.id === "pp-page-edit" && setTimeout(() => savePage(), 0));
  document.addEventListener("keydown", (e) => e.target.id === "pp-page-edit" && e.key === "Escape" && (e.preventDefault(), savePage(false)));

  document.addEventListener("submit", async (e) => {
    if (e.target.matches("[data-pp-ask]")) {
      e.preventDefault();
      return askFromField();
    }
    if (e.target.matches("[data-pp-fq]")) {
      e.preventDefault();
      const q = e.target.querySelector("input").value.trim();
      const c = chats.find((x) => x.id === e.target.dataset.ppFq);
      if (!q || !c || lives.get(c.id)?.busy) return;
      if (!lives.has(c.id)) lives.set(c.id, { chat: c, book, text: "", busy: false, reqId: null });
      return turn(lives.get(c.id), q);
    }
    if (e.target.matches("[data-pp-edit]")) {
      e.preventDefault();
      const id = e.target.dataset.ppEdit;
      const text = $("#pp-note-edit").value.trim();
      const note = notes.find((n) => n.id === id);
      editing = null;
      if (!text || !note || text === note.text) return window.Shell.rerender();
      note.text = text;
      window.Shell.rerender();
      return window.reader.notesUpdate(book.path, id, { text }).catch((err) => showNotice(`Не вдалося зберегти: ${err.message}`, false));
    }
    if (e.target.matches("[data-pp-page]")) {
      e.preventDefault();
      return savePage();
    }
    if (!e.target.matches("[data-pp-form]")) return;
    e.preventDefault();
    window.Dictation.stop();
    let text = $("#pp-note").value.trim();
    // A quote is drawn with its own «», so the reader's own ones go.
    if (noteQuote) text = text.replace(/^[«"“„]\s*([\s\S]*?)\s*[»"”“]$/, "$1").trim();
    if (!text) return;
    await addNote({ text, page: notePage || book.page, quote: noteQuote });
    adding = false;
    noteQuote = false;
    noteDraft = "";
    notePage = 0;
    window.Shell.rerender();
  });
  document.addEventListener("input", (e) => e.target.id === "pp-note" && (noteDraft = e.target.value));
  // With a photo in the field: «Пояснити» while the field is empty, «Запитати» once there is a question.
  document.addEventListener("input", (e) => {
    if (e.target.id !== "pp-q" || !photo) return;
    const btn = $('[data-pp="ask"]');
    if (btn) btn.textContent = e.target.value.trim() ? "Запитати" : "Пояснити";
  });
  // Enter sends the question on a computer; on a phone Enter is a new line and «Запитати» sends.
  document.addEventListener("keydown", (e) => {
    if (e.target.id !== "pp-q" || e.key !== "Enter" || e.shiftKey || matchMedia("(pointer: coarse)").matches) return;
    e.preventDefault();
    askFromField();
  });

  function askFromField() {
    window.Dictation.stop();
    const q = $("#pp-q").value.trim();
    if (scan?.busy) return showNotice("Зачекайте, текст з фото ще розпізнається.", false);
    if (photo) {
      const p = photo;
      photo = null;
      $("#pp-q").value = "";
      ask({ image: p.data, img: p.small, marked: p.marked, question: q, page: p.page || book.page, pageP: p.page ? null : p.pageP });
      return URL.revokeObjectURL(p.thumb);
    }
    // An empty field asks the suggested question from the placeholder.
    if (!q && !scan?.text && !idea) return $("#pp-q").focus();
    const page = scan?.page || book.page || 0;
    ask({ question: q || (scan?.text ? "" : idea) || "Поясни, що відбувається на цій сторінці.", pageText: scan?.text || "", page });
    $("#pp-q").value = "";
    scan = null;
    showText = false;
  }

  async function addNote({ text, comment = "", quote = false, page = book.page }) {
    const b = book;
    try {
      const n = await window.reader.notesAdd(b.path, { cfi: quote ? `paper:${page || 0}:${[...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36)}` : `paper:${Date.now().toString(36)}`, text, chapter: page ? `стор. ${page}` : "", quote });
      keepNote(n.id);
      if (comment) {
        n.comment = comment.slice(0, 4000);
        await window.reader.notesUpdate(b.path, n.id, { comment: n.comment });
      }
      if (quote) n.quote = true;
      if (same(b)) notes = [...notes.filter((x) => x.id !== n.id), n];
      return n;
    } catch (err) {
      showNotice(offline(err, "зберегти нотатку"), false);
    }
  }

  // «Фото чи скріншот»: the page's text goes with the next question; it can also be opened to select from.
  // A photo and the reader's marks on it: { small, thumb, marked } (marked as mark() gives it), or null.
  async function shoot(words) {
    // On a phone our own camera (Max: iOS's «Use Photo / Retake» and then the marks were two screens for one
    // thing): shoot, and the marks come right after on the same screen, with «Перезняти» there.
    const cam = CAM_OK && matchMedia("(pointer: coarse)").matches;
    let file, small, thumb, marked;
    for (;;) {
      file = cam ? await camera() : await pickPhoto();
      if (!file) return null;
      // The screen gets a sharp photo for the zoom, the model its usual size, made while the reader marks.
      const big = ownShots.has(file) ? file : await shrink(file, BIG);
      small = shrink(big);
      thumb = URL.createObjectURL(big);
      const pic = small;
      let pageP = null; // the photo's page number, asked once however many marks are explained on it
      marked = await mark(thumb, cam, words, () => (pageP ??= photoPage(pic)));
      if (marked !== "retake") break;
      URL.revokeObjectURL(thumb);
    }
    if (marked === null) return URL.revokeObjectURL(thumb), null;
    return { small: await small, thumb, marked };
  }

  // The page number on a photo, read quietly while the question is on its way; 0 when there is none.
  async function photoPage(pic) {
    const b = book;
    const r = await window.reader.paperScan("pagenum", await pic).catch(() => ({}));
    if (!r.page || !same(b)) return 0;
    seenPage(r.page);
    return r.page;
  }

  async function attach() {
    // First the marks: whatever is circled or underlined gets explained at once.
    const shot = await shoot();
    if (!shot) return;
    const { small, thumb, marked } = shot;
    const b = book;
    if (marked) {
      // Into the field, like a file in a chat (Max): a question or a comment can go with it, or none.
      if (photo) URL.revokeObjectURL(photo.thumb);
      photo = { data: marked.data, small: marked.small, marked: marked.marked, thumb };
      redraw();
      $("#pp-q")?.focus({ preventScroll: true });
      // The page number still comes from the photo, quietly.
      const ph = photo;
      // Kept as a promise too: «Пояснити» pressed before the number is in gets it later (ask).
      ph.pageP = photoPage(small).then((page) => {
        if (page && same(b)) {
          ph.page = page;
          if (photo === ph) redraw();
        }
        return page;
      });
      return;
    }
    scan = { busy: true, thumb };
    window.Shell.rerender();
    // The page number first, quickly, while the whole page is read (Max 2026-11-29, bot report 103: «стор.» under the
    // title moves on at once, as it did).
    let quick = 0;
    window.reader.paperScan("pagenum", small).then((r) => {
      if (!r.page || !same(b)) return;
      quick = r.page;
      seenPage(r.page);
      if (scan?.thumb === thumb && !scan.busy && !scan.page) scan.page = r.page;
      redraw();
    }).catch(() => {});
    try {
      const r = await window.reader.paperScan("page", small);
      if (!same(b) || scan?.thumb !== thumb) return;
      if (!r.text) {
        scan = null;
        showNotice("На фото не знайшлося тексту.", false);
      } else {
        scan = { ...r, page: r.page || quick || null, thumb };
        seenPage(r.page);
      }
    } catch (err) {
      if (scan?.thumb === thumb) scan = null;
      showNotice(offline(err, "розпізнати фото"), false);
    }
    window.Shell.rerender();
  }

  // The note's text from a photo (Max, 2026-11-04): what is circled, or the whole page, goes into the «+ Нотатка» form.
  async function noteFromPhoto() {
    window.Dictation.stop();
    const shot = await shoot({ hint: "Обведіть, що зберегти", go: ["Взяти весь текст", "Взяти обведене"] });
    if (!shot) return;
    URL.revokeObjectURL(shot.thumb);
    const b = book;
    const before = noteDraft.trim();
    const joined = (text) => (before ? `${before}\n\n` : "") + text;
    noteBusy = adding = true;
    redraw();
    try {
      const marked = shot.marked?.marked;
      const pic = marked ? await (await fetch(`data:image/jpeg;base64,${shot.marked.data}`)).blob() : shot.small;
      const r = await window.reader.paperScanLive(marked ? "marked" : "page", pic, (part) => {
        // «×» or another book meanwhile: the text has nowhere to go.
        if (!same(b) || !adding) return;
        noteDraft = joined(part);
        const el = $("#pp-note");
        if (el) (el.value = noteDraft), (el.scrollTop = el.scrollHeight);
      });
      if (!same(b)) return void (noteDraft = before);
      seenPage(r.page);
      if (!adding) return; // the form was closed meanwhile
      if (!r.text) showNotice(marked ? "Не вдалося прочитати обведене." : "На фото не знайшлося тексту.", false);
      else {
        // Text off a photo into an empty note is the book's words: a quote.
        if (!before) noteQuote = true;
        noteDraft = joined(r.text);
        if (r.page) notePage = r.page;
      }
    } catch (err) {
      if (adding) noteDraft = before; // half a passage is no quote
      showNotice(offline(err, "розпізнати фото"), false);
    } finally {
      noteBusy = false;
      if (same(b)) redraw();
    }
  }

  // ---------- Marking the photo (v3, Max: «обвести кружечком… і щоб він зразу пояснював обведене») ----------

  // The camera, on the same full-screen sheet as the marks. Resolves to the picture (a Blob or, from «Галерея»,
  // a File), or null. Where the camera can't be had, the system's photo picker instead.
  const CAM_OK = !!navigator.mediaDevices?.getUserMedia && !OLD_APP;
  const SMALL = 1600; // shrink()'s size
  // What the marks' screen shows: zoomed in, 1600 px was a blur (Max 2026-12-28, an iPhone). The iPhone's camera gives
  // 12-megapixel frames when asked; on Android the frame stays as it was, a bigger one takes long to encode there.
  const BIG = 2800;
  const IOS = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const FRAME = IOS ? { width: { ideal: 4032 }, height: { ideal: 3024 } } : { width: { ideal: 1920 }, height: { ideal: 1440 } };
  const ownShots = new WeakSet(); // pictures our camera made, no bigger than BIG already
  let stream = null;
  function stopCam() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    $("#pm-video").srcObject = null;
  }
  function camera(hint = "Сфотографуйте сторінку") {
    return new Promise((resolve) => {
      const d = $("#paper-mark");
      const v = $("#pm-video");
      let over = false;
      const done = (f, close) => {
        if (over) return;
        over = true;
        stopCam();
        d.onclose = null;
        if (close && d.open) d.close();
        resolve(f);
      };
      d.dataset.mode = "cam";
      $("#pm-shot").hidden = false;
      $("#pm-hint").textContent = hint;
      $("#pm-cancel").textContent = "Скасувати";
      $("#pm-cancel").onclick = () => done(null, true);
      d.onclose = () => done(null);
      $("#pm-lib").onclick = async () => {
        const f = await pickPhoto();
        if (f) done(f);
      };
      // At the size the marks' screen shows, once: a full frame encoded, decoded and encoded again kept the screen black
      // for 5–7 s on an Android phone (bug report №11, 2026-11-20). The frame stays on screen meanwhile.
      let shooting = false;
      $("#pm-shot").onclick = async () => {
        if (over || shooting) return;
        shooting = true;
        // Pressed before the camera has a picture: the first one is taken, the press isn't lost.
        if (!v.videoWidth) await new Promise((r) => v.addEventListener("loadeddata", r, { once: true }));
        if (over) return;
        const t0 = performance.now();
        v.pause();
        const k = Math.min(1, BIG / Math.max(v.videoWidth, v.videoHeight));
        const c = document.createElement("canvas");
        c.width = Math.round(v.videoWidth * k);
        c.height = Math.round(v.videoHeight * k);
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        const blob = await jpeg(c).catch(() => null);
        free(c);
        shooting = false;
        if (!blob?.size) return void v.play().catch(() => {});
        // Still slow on some phone: into the error list, so it is known without a reader writing about it.
        if (performance.now() - t0 > 3000) window.reportError?.(new Error("Slow camera shot: over 3 s"));
        ownShots.add(blob);
        window.ReadingTime?.count(`paper-shot-${Math.max(v.videoWidth, v.videoHeight)}`); // which frames phones really give
        done(blob);
      };
      if (!d.open) d.showModal();
      navigator.mediaDevices
        .getUserMedia({ video: { facingMode: { ideal: "environment" }, ...FRAME }, audio: false })
        .then((s) => {
          if (over) return s.getTracks().forEach((t) => t.stop());
          stream = s;
          v.srcObject = s;
          v.play().catch(() => {});
        })
        .catch(() => {
          // No camera here, or no permission: «Галерея» (the system's picker) still works.
          $("#pm-hint").textContent = "Камера недоступна";
          $("#pm-shot").hidden = true;
        });
    });
  }

  // Resolves to { data, small } with the marks drawn in, false for «Без позначок», null for «Скасувати»,
  // "retake" for «Перезняти» (after our camera; the sheet stays open for it).
  function mark(url, retake = false, words = { hint: "Обведіть, що пояснити", go: ["Далі", "Далі"], word: true }, pageOf = null) {
    return new Promise((resolve) => {
      const d = $("#paper-mark");
      d.dataset.mode = "mark";
      $("#pm-hint").textContent = words.hint;
      $("#pm-cancel").textContent = retake ? "Перезняти" : "Скасувати";
      const img = $("#pm-img");
      const cv = $("#pm-canvas");
      const pic = img.parentElement;
      const stage = pic.parentElement;
      const strokes = [];
      let cur = null;
      // Zoom (Max 2026-12-28: a passage was hard to circle, the lines are ~14 px on a phone): two fingers or the wheel,
      // as on a book's pictures (pictures.js); one finger always draws.
      const z = { s: 1, x: 0, y: 0 };
      const ptrs = new Map();
      let pinch = null;
      let lift = 0; // how far up the photo is moved, so that the explanation doesn't cover the marks
      const place = () => {
        const mx = Math.max(0, (pic.offsetWidth * z.s - stage.clientWidth) / 2), my = Math.max(0, (pic.offsetHeight * z.s - stage.clientHeight) / 2);
        z.x = Math.min(mx, Math.max(-mx, z.x));
        z.y = Math.min(my, Math.max(-my, z.y));
        pic.style.transform = z.s > 1 || lift ? `translate(${z.x}px, ${z.y + lift}px) scale(${z.s})` : "";
        tipAt();
      };
      // One circled word is explained over the photo at once, as a word selected in an e-book is (Max 2026-12-28);
      // a longer passage waits for the button. Only a small stroke is asked about, and the model says whether it is a word.
      const tip = $("#pm-word");
      let tipBox = null; // the word's stroke, in shares of the photo
      let asked = 0;
      const noTip = () => (asked++, (tipBox = null), (tip.hidden = true));
      noTip();
      // Under the word, or above it when there is no room.
      const tipAt = () => {
        if (!tipBox) return;
        const r = pic.getBoundingClientRect(), s = stage.getBoundingClientRect();
        const x = r.left - s.left + ((tipBox.x0 + tipBox.x1) / 2) * r.width - tip.offsetWidth / 2;
        const top = r.top - s.top + tipBox.y0 * r.height, bottom = r.top - s.top + tipBox.y1 * r.height;
        const y = bottom + 10 + tip.offsetHeight < s.height ? bottom + 10 : top - 10 - tip.offsetHeight;
        tip.style.left = `${Math.max(12, Math.min(s.width - tip.offsetWidth - 12, x))}px`;
        tip.style.top = `${Math.max(4, Math.min(s.height - tip.offsetHeight - 4, y))}px`;
      };
      const explainWord = async (stroke) => {
        const xs = stroke.map((p) => p[0]), ys = stroke.map((p) => p[1]);
        const b = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
        const W = img.naturalWidth, H = img.naturalHeight, name = book?.path;
        if (!words.word || !name || !W || b.x1 - b.x0 > 0.4 || b.y1 - b.y0 > 0.08) return "long";
        const n = asked;
        // The lines around the word with only this stroke on them: small, so the answer comes in about a second.
        const w = Math.min(W, Math.max(0.75 * W, 1.6 * (b.x1 - b.x0) * W)), h = Math.min(H, (0.2 + b.y1 - b.y0) * H);
        const x = Math.min(W - w, Math.max(0, ((b.x0 + b.x1) / 2) * W - w / 2)), y = Math.min(H - h, Math.max(0, ((b.y0 + b.y1) / 2) * H - h / 2));
        const k = Math.min(1, 1200 / w);
        const c = document.createElement("canvas");
        c.width = Math.round(w * k);
        c.height = Math.round(h * k);
        const ctx = c.getContext("2d");
        ctx.scale(k, k);
        ctx.translate(-x, -y);
        ctx.drawImage(img, 0, 0);
        line(ctx, stroke, W, H);
        const jpeg = Uint8Array.from(atob(c.toDataURL("image/jpeg", 0.85).split(",")[1]), (ch) => ch.charCodeAt(0));
        free(c);
        // The dots of an answer on its way (Max 2026-12-28). No word, no network: they go, the button is there anyway.
        tip.innerHTML = `<span class="dots"><i></i><i></i><i></i></span>`;
        tip.hidden = false;
        tipBox = b;
        tipAt();
        const r = await window.reader.paperWord(name, new Blob([jpeg], { type: "image/jpeg" })).catch(() => null);
        if (n !== asked) return;
        if (!r?.text) return noTip(), r ? "none" : "";
        const word = document.createElement("b");
        word.textContent = r.word;
        tip.replaceChildren(word, ` — ${r.text}`);
        tipAt();
        buttons();
        window.ReadingTime?.count("paper-word");
      };
      // Anything longer is explained right here too, over the lower part of the photo, without «Далі» and «Пояснити»
      // (Max 2026-12-28; flag photo-explain). It is an ordinary question of the book (ask), so it is in «Запитання»
      // whenever this screen is closed.
      const inPlace = !!pageOf && !!words.word && !!settings.flags?.includes("photo-explain");
      const sheet = $("#pm-ans"), sheetBody = $("#pm-ans-body");
      let conv = null;
      let timer = 0;
      const buttons = () => {
        $("#pm-go").textContent = inPlace && strokes.length ? (tipBox ? "Пояснити докладніше" : "Пояснити") : words.go[strokes.length ? 1 : 0];
        $("#pm-clear").textContent = conv ? "Готово" : "Очистити";
        $("#pm-clear").hidden = !strokes.length && !conv;
        $("#pm-cancel").style.visibility = conv && !retake ? "hidden" : "";
        d.classList.toggle("answering", !!conv);
      };
      const hideSheet = () => {
        clearTimeout(timer);
        conv = here = null;
        sheet.hidden = true;
        lift = 0;
        place();
        buttons();
      };
      const marksBox = () => {
        const p = strokes.flat();
        return { y0: Math.min(...p.map((q) => q[1])), y1: Math.max(...p.map((q) => q[1])) };
      };
      const liftUp = () => {
        lift = 0;
        place();
        if (!conv || !strokes.length) return;
        const r = pic.getBoundingClientRect(), s = stage.getBoundingClientRect(), b = marksBox();
        const top = r.top + b.y0 * r.height, bottom = r.top + b.y1 * r.height;
        lift = Math.min(0, Math.max(innerHeight * 0.44 - 16 - bottom, s.top + 8 - top));
        place();
      };
      const drawSheet = (textOnly = false) => {
        const live = sheetBody.querySelector(".pp-live");
        if (textOnly && live) return void (live.innerHTML = md(shortQuotes(conv.text)));
        const { id, turns } = conv.chat;
        const fq = (q) => `<div class="pp-chat-fq">${esc(q)}</div>`;
        sheetBody.innerHTML = turns.map((t, i) => `${i ? fq(t.q) : ""}<div class="pp-chat-a answer">${md(shortQuotes(t.a))}</div>`).join("")
          + (conv.busy || conv.error ? `${turns.length ? fq(conv.q) : ""}<div class="pp-chat-a answer pp-live">${conv.error ? `<div class="error">${esc(conv.error)} <button type="button" class="r-link pp-retry">Спробувати ще раз</button></div>` : conv.text ? md(shortQuotes(conv.text)) : `<span class="dots"><i></i><i></i><i></i></span>`}</div>`
            : `<form class="pp-fq" data-pp-fq="${esc(id)}"><input type="text" autocomplete="off" enterkeyhint="send" placeholder="Уточнити…" /><button type="submit" aria-label="Надіслати"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></form>`);
        // A follow-up starts at its question; the first answer is read from its top while it comes.
        if (conv.busy && turns.length) sheetBody.scrollTop = [...sheetBody.querySelectorAll(".pp-chat-fq")].pop().offsetTop - 12;
      };
      const explainHere = () => {
        clearTimeout(timer);
        // Still drawing or pinching: the next mark may belong to this one.
        if (cur || ptrs.size) return void (timer = setTimeout(explainHere, 500));
        if (conv || !strokes.length || !d.open) return;
        noTip();
        const p = picture();
        conv = ask({ image: p.data, img: p.small, marked: true, page: book.page, pageP: pageOf() });
        here = { conv, draw: drawSheet };
        window.ReadingTime?.count("paper-here");
        drawSheet();
        sheet.hidden = false;
        sheetBody.scrollTop = 0;
        liftUp();
        buttons();
      };
      const stroked = async (s) => {
        noTip();
        clearTimeout(timer);
        if (conv) {
          // Another mark before the first word of the answer: both are asked about together. Later it is a new question.
          if (conv.busy && !conv.text && !conv.chat.turns.length) drop(conv);
          else strokes.splice(0, strokes.length, s);
          hideSheet();
          draw();
        }
        const r = await explainWord(s);
        if (!inPlace || !strokes.includes(s) || conv) return;
        if (r === "none") explainHere();
        // A moment for a second mark.
        else if (r === "long" && strokes[strokes.length - 1] === s) timer = setTimeout(explainHere, 900);
      };
      $("#pm-ans-x").onclick = () => ((strokes.length = 0), hideSheet(), draw());
      sheetBody.onclick = (e) => e.target.closest(".pp-retry") && conv && !conv.busy && turn(conv, conv.q || null);
      // To scale `s` from `from`, with the point that was at `m` now at `to` (all from the stage's middle).
      const zoom = (s, from, m, to) => {
        z.s = Math.min(5, Math.max(1, s));
        z.x = to[0] - ((m[0] - from.x) * z.s) / from.s;
        z.y = to[1] - ((m[1] - from.y) * z.s) / from.s;
        place();
      };
      const centre = (e) => {
        const r = stage.getBoundingClientRect();
        return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2 - lift];
      };
      const two = () => {
        const [a, b] = [...ptrs.values()].map(centre);
        return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      };
      const fit = () => {
        Object.assign(z, { s: 1, x: 0, y: 0 });
        place();
        const r = img.getBoundingClientRect();
        cv.width = Math.round(r.width * devicePixelRatio);
        cv.height = Math.round(r.height * devicePixelRatio);
        cv.style.width = `${r.width}px`;
        cv.style.height = `${r.height}px`;
        draw();
        if (conv) liftUp();
      };
      const line = (ctx, s, w, h) => {
        ctx.strokeStyle = "rgba(214, 40, 30, .85)";
        ctx.lineCap = ctx.lineJoin = "round";
        ctx.lineWidth = Math.max(3, w / 160) / s.thin;
        ctx.beginPath();
        s.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)));
        ctx.stroke();
      };
      const draw = (ctx = cv.getContext("2d"), w = cv.width, h = cv.height, onPhoto = false) => {
        if (!onPhoto) ctx.clearRect(0, 0, w, h);
        for (const s of strokes) line(ctx, s, w, h);
        // One button: the photo, with or without marks, goes into the question field.
        if (!onPhoto) buttons();
      };
      const at = (e) => {
        const r = cv.getBoundingClientRect();
        return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
      };
      // On the whole stage: a pinch's second finger may land beside a small photo.
      stage.onpointerdown = (e) => {
        if (d.dataset.mode !== "mark") return;
        e.preventDefault();
        if (e.button > 0 || ptrs.size > 1) return;
        stage.setPointerCapture(e.pointerId);
        ptrs.set(e.pointerId, e);
        if (ptrs.size === 2) {
          // The second finger: what the first one drew on its way to the pinch goes, a real stroke stays.
          if (cur?.length > 1) {
            if (cur.far < 24) strokes.splice(strokes.indexOf(cur), 1), (tip.hidden = !tipBox), draw();
            else stroked(cur);
          }
          cur = null;
          pinch = { ...two(), from: { ...z } };
          return;
        }
        if (e.target !== cv) return;
        cur = [at(e)];
        // Zoomed in, a thinner line, so that it doesn't cover the words.
        cur.thin = Math.min(2, z.s);
        cur.from = [e.clientX, e.clientY];
        cur.far = 0;
      };
      stage.onpointermove = (e) => {
        if (!ptrs.has(e.pointerId)) return;
        ptrs.set(e.pointerId, e);
        if (pinch) {
          if (ptrs.size < 2) return; // one finger of the pinch is up: nothing till the other is too
          const t = two();
          return zoom((pinch.from.s * t.d) / pinch.d, pinch.from, pinch.m, t.m);
        }
        if (!cur) return;
        cur.far = Math.max(cur.far, Math.hypot(e.clientX - cur.from[0], e.clientY - cur.from[1]));
        // A finger never stands quite still: under 6 px it is a tap, which marks nothing (Max 2026-12-28).
        if (cur.length === 1) {
          if (cur.far < 6) return;
          strokes.push(cur);
          tip.hidden = true;
        }
        cur.push(at(e));
        draw();
      };
      stage.onpointerup = stage.onpointercancel = (e) => {
        if (!ptrs.delete(e.pointerId)) return;
        const s = cur;
        cur = null;
        if (s?.length > 1) stroked(s);
        if (pinch && !ptrs.size) {
          pinch = null;
          window.ReadingTime?.count("paper-zoom");
        }
      };
      stage.onwheel = (e) => {
        if (d.dataset.mode !== "mark") return;
        e.preventDefault();
        if (cur) return;
        const m = centre(e);
        zoom(z.s * Math.exp(-e.deltaY / (e.ctrlKey ? 100 : 400)), { ...z }, m, m);
      };
      // Safari's own pinch would zoom the whole page.
      d.ongesturestart = d.ongesturechange = (e) => e.preventDefault();
      $("#pm-clear").onclick = () => (conv ? done(null) : (clearTimeout(timer), (strokes.length = 0), noTip(), draw()));
      const over = () => {
        noTip();
        if (conv) $(".pp-chats")?.scrollIntoView({ block: "start" });
        hideSheet();
        removeEventListener("resize", fit);
        d.onclose = null;
      };
      const done = (v) => {
        over();
        d.close();
        img.removeAttribute("src"); // the decoded photo goes too
        resolve(v);
      };
      $("#pm-cancel").onclick = () => {
        if (!retake) return done(null);
        over();
        resolve("retake");
      };
      d.onclose = () => (over(), resolve(null));
      // The photo with the marks on it, as the model sees it, and a small copy for the list.
      const picture = () => {
        const c = document.createElement("canvas");
        const fitK = Math.min(1, SMALL / Math.max(img.naturalWidth, img.naturalHeight));
        c.width = Math.round(img.naturalWidth * fitK);
        c.height = Math.round(img.naturalHeight * fitK);
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0, c.width, c.height);
        draw(ctx, c.width, c.height, true);
        const data = c.toDataURL("image/jpeg", 0.85).split(",")[1];
        const k = 240 / Math.max(c.width, c.height);
        const t = document.createElement("canvas");
        t.width = Math.round(c.width * k);
        t.height = Math.round(c.height * k);
        t.getContext("2d").drawImage(c, 0, 0, t.width, t.height);
        const small = t.toDataURL("image/jpeg", 0.7);
        free(c, t);
        return { data, small };
      };
      let busy = false;
      $("#pm-go").onclick = async () => {
        if (busy) return;
        if (inPlace && strokes.length) return explainHere();
        busy = true;
        // The photo may not be decoded yet (a tap right after «Перезняти»): drawn now it was a 0×0 canvas and
        // «drawImage … width or height of 0» (bot №12, 2026-12-02). Wait for it; a photo that never comes = say so.
        if (!img.naturalWidth) await img.decode().catch(() => {});
        if (!img.naturalWidth || !img.naturalHeight) {
          busy = false;
          $("#pm-hint").textContent = "Фото не відкрилося"; // a notice would sit under this dialog
          return;
        }
        const { data, small } = picture();
        free(cv);
        done({ data, small, marked: strokes.length > 0 });
      };
      img.onload = () => fit();
      img.src = url;
      addEventListener("resize", fit);
      hideSheet();
      if (!d.open) d.showModal();
      if (img.complete && img.naturalWidth) fit();
    });
  }

  // ---------- Dictation (v3): dictation.js, tidied with the paper book's title ----------

  // Into the question field, or into the «+ Нотатка» form (a voice note, Max: «додати голосову заметку»).
  function mic(id = "pp-q") {
    const name = book?.path;
    window.Dictation.toggle(id, `[data-pp="${id === "pp-q" ? "mic" : "mic-note"}"]`, (said) => (name && book?.path === name ? window.reader.paperTidy(name, said) : said));
  }

  // The selection in the photo's text, with a little of what is around it for context.
  function selected() {
    const sel = getSelection();
    const box = $("#pp-scan-text");
    if (!sel || sel.isCollapsed || !box || !box.contains(sel.anchorNode)) return null;
    const text = sel.toString().trim();
    if (!text) return null;
    const all = box.innerText;
    const at = all.indexOf(text);
    return { selection: text, before: at > 0 ? all.slice(Math.max(0, at - 1500), at) : "", after: at >= 0 ? all.slice(at + text.length, at + text.length + 800) : "" };
  }

  // «Про книжку» folds in place; the title at the top no longer opens it (Max 2026-11-30, bot №106).
  function openAbout(scroll) {
    aboutOpen = scroll ? true : !aboutOpen;
    window.Shell.rerender();
    if (aboutOpen) window.Shell.loadAbout(book, () => aboutOpen && window.Shell.rerender());
    if (scroll) document.querySelector(".pp .ab-block")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  document.addEventListener("click", async (e) => {
    if (!book || !e.target.closest(".pp")) return;
    if (e.target.closest("[data-about-toggle]")) return openAbout(false);
    const del = e.target.closest("[data-pp-del]");
    if (del) {
      const note = notes.find((n) => n.id === del.dataset.ppDel);
      if (!note) return;
      const path = book.path;
      const at = notes.indexOf(note);
      notes = notes.filter((n) => n !== note);
      window.Shell.rerender();
      return dropNote(path, note, () => {
        if (book?.path !== path || notes.some((n) => n.id === note.id)) return;
        notes = [...notes.slice(0, at), note, ...notes.slice(at)];
        window.Shell.rerender();
      });
    }
    // «Копіювати» (Max 2026-12-27).
    const cp = e.target.closest("[data-pp-copy]");
    if (cp) {
      const n = notes.find((x) => x.id === cp.dataset.ppCopy);
      return n && copyNote(cp, { text: n.text, comment: n.comment, author: (book.authors || []).join(", "), title: book.title, page: n.chapter });
    }
    // «Цитата» / «Не цитата» among a note's actions (Max 2026-11-04: not a switch in the new note's form).
    const q = e.target.closest("[data-pp-quote]");
    if (q) {
      const n = notes.find((x) => x.id === q.dataset.ppQuote);
      if (!n) return;
      const quote = !n.quote;
      // A quote is drawn with its own «», so the reader's own ones go.
      const text = quote ? n.text.replace(/^[«"“„]\s*([\s\S]*?)\s*[»"”“]$/, "$1").trim() || n.text : n.text;
      notes = notes.map((x) => (x.id === n.id ? { ...x, quote, text } : x));
      window.Shell.rerender();
      return window.reader.notesUpdate(book.path, n.id, { quote, ...(text !== n.text ? { text } : {}) }).catch((err) => showNotice(offline(err, "зберегти нотатку"), false));
    }
    const pg = e.target.closest("[data-pp-pg]");
    if (pg) {
      pageEditing = pg.dataset.ppPg;
      window.Shell.rerender();
      const f = $("#pp-page-edit");
      f?.focus();
      f?.select();
      return;
    }
    const edit = e.target.closest("[data-pp-edit-note]");
    if (edit) {
      editing = edit.dataset.ppEditNote;
      window.Shell.rerender();
      const f = $("#pp-note-edit");
      f?.focus();
      f?.setSelectionRange(f.value.length, f.value.length);
      return;
    }
    const delChat = e.target.closest("[data-pp-delchat]");
    if (delChat) {
      const id = delChat.dataset.ppDelchat;
      chats = chats.filter((c) => c.id !== id);
      if (lives.get(id)?.busy) window.reader.abort(lives.get(id).reqId);
      lives.delete(id);
      if (openChat === id) openChat = null;
      window.Shell.rerender();
      return window.reader.paperChatDelete(book.path, id).catch(() => {});
    }
    const save = e.target.closest("[data-pp-savechat]");
    if (save) {
      const c = chats.find((x) => x.id === save.dataset.ppSavechat);
      const last = c?.turns[c.turns.length - 1];
      if (!last) return;
      // Only the book's words, without the explanation: it stays in «Запитання» anyway (Max, 2026-11-04).
      // A selection is its own quote; for marks on a photo the answer starts each passage with its words in bold.
      const quotes = c.sel && !c.img ? [c.sel] : marksQuoted(c.turns[0]?.a || "");
      if (!quotes.length && !c.sel) quotes.push(...askedQuote(c.turns[0]?.q || "", c.turns[0]?.a || ""));
      let n;
      if (quotes.length) for (const q of quotes) n = (await addNote({ text: q, quote: true, page: c.page })) || n;
      else n = await addNote({ text: c.turns[0]?.q || c.sel || "Питання", comment: window.Mentions?.plain(last.a) ?? last.a, page: c.page });
      if (n) redraw(), showNotice(quotes.length > 1 ? `Збережено ${quotes.length} цитати` : "Збережено в нотатки", false);
      return;
    }
    const retry = e.target.closest("[data-pp-retry]");
    if (retry) {
      const l = lives.get(retry.dataset.ppRetry);
      return l && !l.busy && turn(l, l.q || null);
    }
    const chat = e.target.closest("[data-chat]");
    if (chat && !e.target.closest("a, button") && !getSelection().toString() && (!chat.classList.contains("open") || e.target.closest(".pp-chat-q"))) {
      openChat = openChat === chat.dataset.chat ? null : chat.dataset.chat;
      // Folding an answered question lets it go from the live ones; one still being answered stays open.
      for (const [id, l] of lives) if (!l.busy && id !== openChat) lives.delete(id);
      return window.Shell.rerender();
    }
    const act = e.target.closest("[data-pp]")?.dataset.pp;
    if (!act) return;
    if (act === "ask") return askFromField();
    if (act === "img") return attach();
    if (act === "mic") return mic();
    if (act === "mic-note") return mic("pp-note");
    if (act === "img-note") return noteFromPhoto();
    if (act === "unphoto") return photo && URL.revokeObjectURL(photo.thumb), (photo = null), redraw();
    if (act === "unattach") return (scan = null), (showText = false), window.Shell.rerender();
    if (act === "text") return (showText = !showText), window.Shell.rerender();
    if (act === "page") return pageSheet();
    // The title opens «Про книжку», as an e-book's does (Max 2026-12-02).
    if (act === "about") return window.Shell.showAbout(book);
    if (act === "cancel-edit") {
      editing = null;
      return window.Shell.rerender();
    }
    if (act === "allq") {
      allChats = !allChats;
      return window.Shell.rerender();
    }
    if (act === "note") {
      if (adding) return window.Dictation.stop(), (adding = false), (noteDraft = ""), (notePage = 0), (noteQuote = false), window.Shell.rerender();
      return (adding = true), window.Shell.rerender(), setTimeout(() => $("#pp-note")?.focus(), 30);
    }
    if (act === "note-cancel") return window.Dictation.stop(), (adding = false), window.Shell.rerender();
    if (act === "explain" || act === "quote") {
      const s = selected();
      if (!s) return showNotice("Спершу виділіть шматок тексту.", false);
      const page = scan?.page || book.page;
      if (act === "explain") return ask({ ...s, page });
      await addNote({ text: s.selection, quote: true, page });
      getSelection().removeAllRanges();
      window.Shell.rerender();
      showNotice("Збережено в нотатки", false);
    }
  });

  // The passages a marked photo's answer quotes, each at the start of its own paragraph as **«…»** (not the
  // bold words inside the explanation's bullets).
  function marksQuoted(text) {
    return [...text.matchAll(/^\*\*[«"“„]([^\n]+?)[»"”“]\*\*/gm)].map((m) => m[1].trim()).filter((q) => q.split(/\s+/).length >= 3);
  }

  // A quote typed or dictated as the question (bot №17 2026-12-19, «A scholar is a candle…»): the answer gives the
  // book's words in bold «…», set right where the question misheard them; that passage is the note, not the talk.
  function askedQuote(q, a) {
    const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) || [];
    const qw = new Set(words(q));
    if (qw.size < 4) return [];
    for (const m of a.matchAll(/\*\*[«"“„]([^\n]+?)[»"”“]\*\*/g)) {
      const t = m[1].replace(/\*/g, "").trim();
      const tw = words(t);
      if (tw.length >= 4 && tw.filter((w) => qw.has(w)).length >= tw.length * 0.6) return [t];
    }
    return [];
  }

  // ---------- Запитати / Пояснити: the answer right on the page (v3, Max: no card, there's no text it'd cover) ----------
  // The question goes to the top of «Запитання», open, and the answer streams into it; every one is kept.

  // Redraws the page and puts the cursor back where it was (a phone would otherwise drop the keyboard).
  function redraw() {
    const a = document.activeElement;
    // The question field keeps its text by itself (pageHtml); the follow-up fields by their chat.
    const drafts = new Map([...document.querySelectorAll(".pp-fq")].map((f) => [f.dataset.ppFq, f.querySelector("input").value]));
    const sel = a?.id === "pp-q" ? "#pp-q" : a?.classList?.contains("pp-fq-in") ? `[data-pp-fq="${a.closest(".pp-fq").dataset.ppFq}"] input` : null;
    const [s0, s1] = sel ? [a.selectionStart, a.selectionEnd] : [];
    window.Shell.rerender();
    for (const f of document.querySelectorAll(".pp-fq")) if (drafts.get(f.dataset.ppFq)) f.querySelector("input").value = drafts.get(f.dataset.ppFq);
    const el = sel && document.querySelector(sel);
    if (el) {
      el.focus({ preventScroll: true });
      try {
        el.setSelectionRange(s0, s1);
      } catch {}
    }
  }

  // Questions being answered, or just answered and still unfolded, by chat id: { chat, book, q, text, busy,
  // error, reqId, context }. Several can be answered at once (Max: a new question used to drop the one before).
  const lives = new Map();
  function ask({ selection = "", before = "", after = "", question = "", pageText = "", page = book.page, image = "", img = "", marked = true, pageP = null }) {
    const b = book;
    chats = chats.filter((c) => c.turns.length || lives.get(c.id)?.busy); // a question that failed is let go
    for (const [id, l] of lives) if (!l.busy) lives.delete(id);
    const sel = selection || (image ? (marked ? "Обведене на фото" : question ? "" : "Сторінка з фото") : "");
    const chat = { id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, turns: [], messages: null, sel, img, page: page || 0, at: Date.now() };
    chats = [...chats, chat];
    openChat = chat.id;
    const conv = { chat, book: b, text: "", busy: false, reqId: null };
    lives.set(chat.id, conv);
    conv.context = { paper: true, book: b.path, bookTitle: b.title, author: b.authors.join(", "), page: page || 0, chapter: b.chapter || "", selection, before, after, pageText, ...(image ? { image, marked } : {}) };
    if (pageP) {
      // The photo's page number is still being read (a few s): the question goes at once, the photo itself shows the
      // number (Max 2026-12-25: the wait was noticeable). The card gets its page when it is in, never the page of the
      // photo before (Max 2026-11-06); `pageOld` tells the server the page it gets is that one.
      chat.page = 0;
      conv.context.pageOld = true;
      pageP.then((n) => {
        chat.page = n || page || 0;
        if (n) Object.assign(conv.context, { page: n, pageOld: false }); // «Спробувати ще раз»
        if (same(b) && !chats.some((c) => c.id === chat.id)) return; // deleted meanwhile
        if (chat.turns.length) window.reader.paperChatSave(b.path, chat).catch(() => {}); // answered before the number
        if (same(b)) redraw();
      });
    }
    turn(conv, question || null);
    $(".pp-chats")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return conv;
  }
  let here = null; // the answer shown over a photo (mark): { conv, draw }
  // A question let go before its answer began.
  function drop(c) {
    lives.delete(c.chat.id);
    chats = chats.filter((x) => x !== c.chat);
    window.reader.abort(c.reqId);
    redraw();
  }

  function turn(c, question) {
    c.q = question || "";
    c.text = "";
    c.error = null;
    c.busy = true;
    const request = c.chat.messages ? { messages: [...c.chat.messages, { role: "user", content: question }] } : { context: { ...c.context, question: question || undefined } };
    c.reqId = `${c.chat.id}-${Date.now()}`;
    redraw();
    if (here?.conv === c) here.draw();
    window.reader.explain(c.reqId, request);
  }

  window.reader.onAiEvent((reqId, ev) => {
    const c = [...lives.values()].find((l) => l.reqId === reqId);
    if (!c) return;
    // The book by its path (same): the library arriving again while Claude answers (the app back from the camera)
    // gave the page a new object for it, and the answer stopped there until the app was left and opened again
    // (bot №31, Android).
    if (ev.type === "text") {
      c.text += ev.text;
      const el = same(c.book) && document.querySelector(`[data-chat="${c.chat.id}"] .pp-live`);
      if (el) el.innerHTML = md(shortQuotes(c.text));
      if (here?.conv === c) here.draw(true);
      return;
    }
    c.busy = false;
    if (ev.type === "done") {
      if (!c.text) c.error = "Порожня відповідь.";
      else {
        // Kept at once: the question, the answer, and the talk so far for «Уточнити».
        const ch = c.chat;
        ch.messages = ev.messages;
        ch.turns = [...ch.turns, { q: c.q, a: c.text }];
        // ch.at stays the time it was asked: the list doesn't reshuffle while answers come in.
        window.reader.paperChatSave(c.book.path, ch).then(() => {
          if (!same(c.book)) return;
          loadIdeas(book);
        }).catch(() => {});
      }
    } else if (ev.type === "aborted") {
      if (!c.text) c.error = "Зупинено.";
    } else if (ev.type === "error") {
      c.error = ev.message || "Не вдалося отримати відповідь.";
    }
    if (same(c.book)) redraw();
    if (here?.conv === c) here.draw();
  });

  // «Читаю зараз» on the site: while the page is open and in use, a ping a minute; the server counts the minutes.
  let busyAt = 0;
  for (const ev of ["pointerdown", "keydown", "scroll", "input"]) addEventListener(ev, () => (busyAt = Date.now()), { passive: true, capture: true });
  setInterval(() => {
    if (book && $(".pp") && document.visibilityState === "visible" && Date.now() - busyAt < 5 * 60 * 1000) window.reader.paperSeen(book.path);
  }, 60 * 1000);

  // A book's card from elsewhere (Scratchpad, scratch.js; «Хочу прочитати», want.js): «Про книжку», «Чому варто
  // читати» and «Додати». `more`: `top` (HTML under the title: «Читати», where to get it), `foot` (HTML at the end),
  // `noAdd` (no «Додати в мої книжки»), `sub` (HTML lines under the author: a mentioned book's Ukrainian title).
  function card(b, more = null) {
    const d = $("#paper-found");
    if (!d.open) d.aboutFor = "";
    d.found = { seen: { title: b.title, author: b.author }, top: [], fixed: true, more };
    // Open first: «Про книжку» (cardGuide) is asked only while the dialog is open. Drawn again while open: the same
    // dialog, its new parts (mentions.js fills «Де взяти» when the site answers).
    if (!d.open) d.showModal();
    showCard(b.href || b.cover ? b : null); // a cover with no page: a mentioned book shown by its original (mentions.js)
  }
  window.Paper = { pageHtml, reveal, add, coverPhoto, current: () => book, pickPhoto, shrink, card };
})();

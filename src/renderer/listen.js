/* global $, IN_APP, ePub, book, rendition, current, settings, PHONE, readerMoved, resizeView, toggleChrome, onPage, locNow, topCfi, chapterTitle, chapterNumber, closeSheets, hideSelToolbar */
// «Слухати» (Max 2027-01-01): the book read aloud from the page on screen, on with the screen off,
// and open at the sentence heard last. server/listen.js makes the sound and holds the limits.
// A chapter's text goes in pieces of about a minute. Their borders don't depend on where one starts, so a piece heard
// once comes from the server's copy. One piece ahead is asked for, and only while the sound plays.
(() => {
  const MAX = 900; // characters in a piece
  const FIRST = 350; // the first piece: the voice takes ~20 s to make a whole one, ~12 s this much
  const AHEAD = 40; // seconds left when the next piece is asked for
  const QUIET = 30 * 60000; // no touch this long: stops at the end of a piece (the server refuses a little later)
  const SPEEDS = [0.8, 1, 1.2, 1.5, 2];
  const STORE = "chytai-listen"; // { speed: { path: n }, ok } (ok: the phone app's question was answered)
  const SILENCE = "data:audio/wav;base64,UklGRiUAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQEAAACA";

  let run = null; // { path, book, list, at, ready, voice, lang, touched, sent }
  let touched = 0;
  const audio = new Audio();
  audio.preload = "auto";
  let box = null;

  const kept = () => {
    try {
      return JSON.parse(localStorage.getItem(STORE)) || {};
    } catch {
      return {};
    }
  };
  function keep(fn) {
    const k = kept();
    fn(k);
    try {
      localStorage.setItem(STORE, JSON.stringify(k));
    } catch {
      /* only for this time */
    }
  }
  // The book's language; one without it is taken by its letters.
  const langNow = () => {
    const said = /^([a-z]{2})\b/i.exec(book?.packaging?.metadata?.language || "")?.[1]?.toLowerCase();
    return said || (/[а-яіїєґ]/i.test(current?.title || "") ? "uk" : "en");
  };
  const speedOf = (path) => (SPEEDS.includes(kept().speed?.[path]) ? kept().speed[path] : 1);
  const can = () => !!(settings.listen?.voice && settings.listen.voice !== "off" && rendition && book && current?.path && !current.protected && !current.preview && !current.pdf);

  // ---------- Text ----------
  // What is read: a block with no block inside it, without notes' numbers, page marks ({103}), soft hyphens and stress
  // marks. `map[i]` is where the text's i-th character stands in the page.
  const BLOCK = "p, h1, h2, h3, h4, h5, h6, li, blockquote, dd, dt, div, figcaption, td, pre";
  function blockText(el) {
    const doc = el.ownerDocument;
    const walk = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let raw = "";
    const from = [];
    for (let n; (n = walk.nextNode()); ) {
      if (n.parentElement.closest("sup, rt, script, style")) continue;
      for (let i = 0; i < n.nodeValue.length; i++) (raw += n.nodeValue[i]), from.push([n, i]);
    }
    const skip = new Set();
    for (const m of raw.matchAll(/\{\d+\}|\[[^\]]{0,40}\]/g)) for (let i = 0; i < m[0].length; i++) skip.add(m.index + i);
    let text = "";
    const map = [];
    for (let i = 0; i < raw.length; i++) {
      let c = raw[i];
      if (skip.has(i) || c === "\u00ad" || c === "\u0301") continue;
      if (/\s/.test(c)) {
        if (!text || text.endsWith(" ")) continue;
        c = " ";
      }
      text += c;
      map.push(from[i]);
    }
    return { text: text.trimEnd(), map };
  }
  // A block as sentences, none over MAX: [start, end] in its text.
  function sentences(text) {
    const out = [];
    let start = 0;
    const push = (end) => {
      while (end - start > MAX) {
        const space = text.lastIndexOf(" ", start + MAX);
        const cut = space > start ? space : start + MAX;
        out.push([start, cut]);
        start = cut;
      }
      if (text.slice(start, end).trim()) out.push([start, end]);
      start = end;
    };
    for (const m of text.matchAll(/[.!?…]+[»”"')]*\s+(?=[«“"'(—–-]?\s*[\p{Lu}\p{N}])/gu)) {
      // «М. Коцюбинський», «т. Київ»: an initial or a short word with a dot ends no sentence.
      if (m[0][0] === "." && /(^|[\s(«])\p{L}{1,2}$/u.test(text.slice(start, m.index))) continue;
      push(m.index + m[0].length);
    }
    push(text.length);
    return out;
  }
  // One chapter: its sentences [{ text, cfi, block, end }] (end: the block's last), or [] when nothing is there to read.
  async function chapter(forBook, index) {
    const section = forBook.spine.get(index);
    if (!section) return null;
    const had = !!section.document;
    try {
      if (!had) await section.load(forBook.load.bind(forBook));
      const doc = section.document;
      const out = [];
      let n = -1;
      for (const el of doc.body?.querySelectorAll(BLOCK) || []) {
        if (el.querySelector(BLOCK)) continue;
        const { text, map } = blockText(el);
        if (!/\p{L}/u.test(text)) continue;
        n++;
        for (const [a, b] of sentences(text)) {
          const range = doc.createRange();
          range.setStart(...map[a]);
          range.collapse(true);
          out.push({ text: text.slice(a, b).trim(), cfi: section.cfiFromRange(range), block: n });
        }
      }
      return out;
    } finally {
      if (!had) section.unload();
    }
  }
  // Pieces of a chapter, the same ones wherever the listening starts. `from`: the sentence it starts at, which only
  // shortens the first piece; `start`: that one is cut at FIRST, so the sound comes sooner.
  function pieces(list, index, from = 0, start = false) {
    const out = [];
    let size = 0;
    list.forEach((s, i) => {
      if (!out.length || size + s.text.length + 1 > MAX) out.push([]), (size = 0);
      out.at(-1).push(i);
      size += s.text.length + 1;
    });
    const todo = out.map((ids) => ids.filter((i) => i >= from)).filter((ids) => ids.length);
    if (start && todo.length) {
      let n = 1;
      for (let sum = list[todo[0][0]].text.length; n < todo[0].length && (sum += list[todo[0][n]].text.length + 1) <= FIRST; ) n++;
      if (n < todo[0].length) todo.unshift(todo[0].splice(0, n));
    }
    return todo.map((ids) => {
      const parts = ids.map((i) => list[i]);
      return { index, parts, text: parts.map((s, i) => (i && s.block !== parts[i - 1].block ? "\n" : i ? " " : "") + s.text).join("") };
    });
  }

  // ---------- Sound ----------
  const now = () => run && run.list[run.at];
  function touch() {
    touched = Date.now();
    if (run) run.sent = false;
  }
  async function sound(r, piece) {
    if (piece.url) return piece.url;
    return (piece.wait ??= (async () => {
      const i = r.list.indexOf(piece);
      const before = i > 0 ? r.list[i - 1].text.slice(-100) : "";
      const first = !r.sent;
      r.sent = true;
      const res = await fetch("/api/listen", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: r.path, text: piece.text, before, voice: r.voice, lang: r.lang, touch: first }) });
      if (!res.ok) {
        if (first) r.sent = false;
        const j = await res.json().catch(() => null);
        throw Object.assign(new Error(j?.error || "Не вдалося озвучити. Спробуйте ще раз."), { said: true });
      }
      const blob = await res.blob();
      if (run !== r) throw new Error("stopped");
      piece.url = URL.createObjectURL(blob);
      return piece.url;
    })().finally(() => (piece.wait = null)));
  }
  // The next piece, with the next chapter's pieces once this one's are over; null at the book's end.
  async function nextPiece(r) {
    while (r.at + 1 >= r.list.length) {
      if (r.last >= r.book.spine.length - 1) return null;
      const index = ++r.last;
      const list = await chapter(r.book, index).catch(() => []);
      if (run !== r) return null;
      r.list.push(...pieces(list || [], index));
    }
    return r.list[r.at + 1];
  }
  function free(r, all) {
    r.list.forEach((p, i) => {
      if (p.url && (all || i < r.at - 1 || i > r.at + 1)) URL.revokeObjectURL(p.url), (p.url = null);
    });
  }
  async function play(r, at, sec = 0) {
    r.at = at;
    const piece = r.list[at];
    say(piece.url ? "" : "Готую голос…");
    draw();
    try {
      const url = await sound(r, piece);
      if (run !== r || r.at !== at) return;
      audio.src = url;
      audio.defaultPlaybackRate = audio.playbackRate = speedOf(r.path);
      if (sec) audio.addEventListener("loadedmetadata", () => (audio.currentTime = sec < 0 ? Math.max(0, audio.duration + sec) : sec), { once: true });
      say("");
      await audio.play();
      free(r);
      follow(true);
    } catch (err) {
      if (run !== r || err.name === "AbortError") return;
      fail(err);
    }
  }
  function fail(err) {
    audio.pause();
    say(err?.said ? err.message : navigator.onLine === false ? "Немає мережі." : err?.name === "NotAllowedError" ? "Натисніть «Грати»." : "Не вдалося озвучити. Спробуйте ще раз.");
    draw();
  }
  // Asked for while the sound plays and its end is near; a failure shows only when its turn comes.
  function ahead() {
    const r = run;
    if (!r || audio.paused || r.asking || !audio.duration) return;
    if ((audio.duration - audio.currentTime) / audio.playbackRate > AHEAD || Date.now() - touched > QUIET) return;
    if (r.tried === r.at) return;
    r.tried = r.at;
    r.asking = true;
    nextPiece(r).then((p) => p && sound(r, p)).catch(() => {}).finally(() => (r.asking = false));
  }
  async function ended() {
    const r = run;
    if (!r) return;
    const p = await nextPiece(r).catch(() => null);
    if (run !== r) return;
    if (!p) return stop();
    if (Date.now() - touched > QUIET) {
      r.at++;
      r.idle = true;
      say("Пауза: 30 хвилин без дотику.");
      place();
      return draw();
    }
    play(r, r.at + 1);
  }
  audio.addEventListener("timeupdate", () => run && audio.src !== SILENCE && (ahead(), follow()));
  audio.addEventListener("ended", () => audio.src !== SILENCE && ended());
  for (const ev of ["play", "pause"]) audio.addEventListener(ev, () => draw());

  function toggle() {
    const r = run;
    if (!r) return;
    touch();
    if (!audio.paused && audio.src !== SILENCE) return audio.pause();
    // After a stop by the limit, or a piece that failed: the piece itself again.
    if (r.idle || !now()?.url || audio.ended) return (r.idle = false), (r.tried = null), unlock(), void play(r, r.at);
    say("");
    audio.play().catch(fail);
  }
  function skip(sec) {
    const r = run;
    if (!r || !now()?.url || audio.src === SILENCE) return;
    touch();
    const t = audio.currentTime + sec;
    if (t < 0 && r.at > 0) return void play(r, r.at - 1, t);
    if (t >= audio.duration) return void ended();
    audio.currentTime = Math.max(0, t);
  }
  // A phone plays only what a tap started, and the first piece takes seconds to make: the tap starts silence here.
  function unlock() {
    audio.src = SILENCE;
    audio.play().catch(() => {});
  }

  // ---------- The place ----------
  function partNow() {
    const p = now();
    if (!p) return null;
    const f = p.url && audio.duration && audio.src !== SILENCE ? audio.currentTime / audio.duration : 0;
    let n = f * p.parts.reduce((m, s) => m + s.text.length, 0);
    return p.parts.find((s) => (n -= s.text.length) < 0) || p.parts.at(-1);
  }
  let shown = null;
  function follow(force) {
    const s = partNow();
    if (!s || (s === shown && !force)) return;
    shown = s;
    place();
  }
  // The page turns to the sentence being read (not right after the reader turned it by hand), and the place is kept as
  // if read up to there. With the screen off epub.js reports nothing, so the place is saved straight.
  function place() {
    const r = run;
    const s = partNow();
    if (!r || !s || book !== r.book) return;
    if (document.hidden) return save(r, s);
    mark(s);
    if (Date.now() - readerMoved.input < 6000 && Date.now() - touched > 6000) return;
    if (onPage(s.cfi)) return;
    readerMoved.at = Date.now();
    readerMoved.cfi = null;
    rendition.display(s.cfi).then(() => run === r && mark(s));
  }
  function save(r, s) {
    let more;
    if (r.book.locationsReady) {
      const pct = r.book.locations.percentageFromCfi(s.cfi);
      const index = now().index;
      more = { pct: Math.round(pct * 100), chapter: chapterTitle(r.book.spine.get(index)?.href, s.cfi), ...chapterNumber(index), page: r.book.locations.locationFromCfi(s.cfi) + 1, pages: r.book.locations.length() };
    }
    window.reader.savePosition(r.posKey, s.cfi, more, Date.now());
  }
  document.addEventListener("visibilitychange", () => !document.hidden && run && setTimeout(() => place(), 300));

  // The paragraph being read has a soft fill: an attribute, never a node (places in the book are counted by nodes).
  function unmark() {
    for (const c of rendition?.getContents?.() || []) for (const el of c.document.querySelectorAll("[data-listen]")) el.removeAttribute("data-listen");
  }
  function mark(s) {
    try {
      const at = rendition.getRange(s.cfi)?.startContainer;
      const el = (at?.nodeType === 1 ? at : at?.parentElement)?.closest(BLOCK);
      if (el?.hasAttribute("data-listen")) return;
      unmark();
      if (!el) return;
      const doc = el.ownerDocument;
      let css = doc.getElementById("chytai-listen");
      if (!css) doc.head.append((css = Object.assign(doc.createElement("style"), { id: "chytai-listen" })));
      css.textContent = `[data-listen] { background: ${getComputedStyle(document.body).getPropertyValue("--m-note")} !important; border-radius: 4px; }`;
      el.setAttribute("data-listen", "");
    } catch {
      /* the chapter is not on screen */
    }
  }

  // ---------- The player ----------
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const PLAY = svg('<path class="fill" d="M8 5.2v13.6L19 12z"/>');
  const PAUSE = svg('<rect class="fill" x="6.5" y="5" width="4" height="14" rx="1"/><rect class="fill" x="13.5" y="5" width="4" height="14" rx="1"/>');
  const jump = (fwd) => svg(`<path d="${fwd ? "M18.5 8.5A8 8 0 1 0 20 13M19 4v5h-5" : "M5.5 8.5A8 8 0 1 1 4 13M5 4v5h5"}"/><text x="12" y="16">15</text>`);
  function build() {
    if (box) return;
    box = document.createElement("section");
    box.id = "listen";
    box.setAttribute("aria-label", "Слухати");
    box.innerHTML = `<div class="li-top"><span id="li-say" role="status"></span><button type="button" class="m-x" data-act="listen-close" aria-label="Закрити">${svg('<path d="M6 6l12 12M18 6 6 18"/>')}</button></div>
      <div class="li-keys"><i></i><button type="button" data-act="listen-back" aria-label="Назад на 15 секунд">${jump(false)}</button><button type="button" id="li-play" data-act="listen-play"></button><button type="button" data-act="listen-fwd" aria-label="Вперед на 15 секунд">${jump(true)}</button><button type="button" id="li-speed" data-act="listen-speed"></button></div>`;
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      const act = b?.dataset.act;
      if (act === "listen-close") stop();
      else if (act === "listen-play") toggle();
      else if (act === "listen-back") skip(-15);
      else if (act === "listen-fwd") skip(15);
      else if (act === "listen-speed") speed();
    });
    $("#reader").append(box);
  }
  let message = "";
  function say(text) {
    message = text;
  }
  function draw() {
    if (!run || !box) return;
    const on = !audio.paused && audio.src !== SILENCE;
    $("#li-say").textContent = message || chapterTitle(run.book.spine.get(now()?.index)?.href, partNow()?.cfi) || current?.title || "";
    $("#li-play").innerHTML = on ? PAUSE : PLAY;
    $("#li-play").setAttribute("aria-label", on ? "Пауза" : "Грати");
    box.classList.toggle("wait", message === "Готую голос…");
    const x = speedOf(run.path);
    $("#li-speed").textContent = `${String(x).replace(".", ",")}×`;
    $("#li-speed").setAttribute("aria-label", `Швидкість ${String(x).replace(".", ",")}`);
    session(on);
  }
  function speed() {
    touch();
    const x = SPEEDS[(SPEEDS.indexOf(speedOf(run.path)) + 1) % SPEEDS.length];
    keep((k) => {
      const all = Object.entries(k.speed || {}).filter(([p]) => p !== run.path).slice(-49);
      k.speed = Object.fromEntries([...all, [run.path, x]]);
    });
    audio.defaultPlaybackRate = audio.playbackRate = x;
    draw();
  }
  // The lock screen, headphones and the car's buttons.
  function session(on) {
    const ms = navigator.mediaSession;
    if (!ms) return;
    try {
      ms.playbackState = on ? "playing" : "paused";
      if (session.path === run.path) return;
      session.path = run.path;
      ms.metadata = new MediaMetadata({ title: current?.title || "", artist: current?.author || "", album: "Chytai" });
      const set = (k, f) => {
        try {
          ms.setActionHandler(k, f);
        } catch {
          /* not on this device */
        }
      };
      set("play", () => audio.paused && toggle());
      set("pause", () => (touch(), audio.pause()));
      set("seekbackward", () => skip(-15));
      set("seekforward", () => skip(15));
      set("previoustrack", () => skip(-15));
      set("nexttrack", () => skip(15));
    } catch {
      /* no lock-screen buttons, the sound plays */
    }
  }

  async function begin(cfi) {
    if (!can()) return;
    if (run) free(run, true);
    const lang = langNow();
    const index = new ePub.CFI(cfi).spinePos;
    const r = (run = { path: current.path, posKey: current.posKey, book, list: [], at: 0, last: index, lang, voice: settings.listen.voice, sent: false, tried: null });
    shown = null;
    touch();
    unlock();
    build();
    const opening = !document.body.classList.contains("listening");
    document.body.classList.add("listening");
    say("Готую голос…");
    draw();
    // The page is shorter now: the same place on it first, then the sound.
    if (opening) document.body.style.setProperty("--li-h", `${box.offsetHeight}px`), resizeView();
    try {
      const list = (await chapter(r.book, index)) || [];
      if (run !== r) return;
      const c = new ePub.CFI();
      // The sentence at the top of the page; on pages cut by the turn, the one that runs onto this page.
      let from = list.findIndex((s) => c.compare(s.cfi, cfi) > 0);
      from = from < 0 ? list.length - 1 : Math.max(0, from - 1);
      r.list = pieces(list, index, Math.max(0, from), true);
      if (!r.list.length) {
        r.at = -1;
        if (!(await nextPiece(r))) return stop();
        if (run !== r) return;
        r.at = 0;
      }
      play(r, r.at);
    } catch (err) {
      if (run === r) fail(err);
    }
  }
  // The phone app asks once before the text goes out (App Store 5.1.2(i)); the answer's tap starts the sound.
  function ask() {
    const d = $("#listen-consent");
    $("#lic-name").textContent = settings.listen.voice.includes("|") ? settings.listen.key : "ElevenLabs";
    $("#lic-no").onclick = () => d.close();
    $("#lic-yes").onclick = () => (d.close(), keep((k) => (k.ok = 1)), start());
    d.showModal();
  }
  function start() {
    if (!can()) return;
    if (run) return toggle();
    if (IN_APP && !kept().ok) return ask();
    const loc = locNow();
    if (!loc?.start) return;
    toggleChrome(false);
    closeSheets();
    hideSelToolbar(true);
    window.ReadingTime?.count("listen-start");
    begin(topCfi(loc));
  }
  // `quiet`: the book itself is closing, nothing to lay out again.
  function stop(quiet) {
    const r = run;
    if (!r) return;
    const s = partNow();
    audio.pause();
    if (!quiet) unmark();
    else if (s) save(r, s);
    run = null;
    shown = null;
    free(r, true);
    audio.removeAttribute("src");
    session.path = null;
    if (navigator.mediaSession) (navigator.mediaSession.playbackState = "none"), (navigator.mediaSession.metadata = null);
    document.body.classList.remove("listening");
    if (!quiet) resizeView();
  }

  // The phone app falls silent when the screen goes off unless its build may play in the background (app.json
  // UIBackgroundModes, builds after 1.4.0). Until the sound was heard going on behind a locked screen on this phone
  // (`bg`), the screen doesn't go off by itself while the book is read aloud.
  let awake = null;
  async function stayOn() {
    const want = IN_APP && !!playing() && !document.hidden && !kept().bg;
    if (want === !!awake) return;
    if (!want) return awake.release?.()?.catch?.(() => {}), void (awake = null);
    awake = {};
    try {
      const lock = await navigator.wakeLock.request("screen");
      lock.addEventListener("release", () => awake === lock && (awake = null));
      if (!awake) return void lock.release().catch(() => {});
      awake = lock;
    } catch {
      awake = null; // this phone can't: as before
    }
  }
  for (const ev of ["play", "pause"]) audio.addEventListener(ev, () => void stayOn());
  let off = null; // when the screen went off and how much was heard by then
  const heard = () => (run ? run.at * 1000 + audio.currentTime : 0);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) off = playing() ? { t: Date.now(), at: heard() } : null;
    else {
      if (off && run && Date.now() - off.t > 10000 && heard() - off.at > 8) keep((k) => (k.bg = 1));
      off = null;
      stayOn();
    }
  });

  // The book being heard now, by its path: reading-time.js counts those seconds apart from reading.
  function playing() {
    return run && !audio.paused && audio.src !== SILENCE ? run.path : null;
  }

  // The button, once a book it can read is open.
  function offer() {
    document.body.classList.toggle("can-listen", can());
  }
  $("#m-listen").onclick = start;
  window.Listen = { playing, start, stop: () => stop(), offer, closing: () => stop(true) };
})();

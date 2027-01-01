// In the browser (phone, web) there is no Electron preload, so this file provides the same
// window.reader bridge over HTTP to server/index.js. In Electron window.reader already exists.
(() => {
  // (window.reader is also the <section id="reader"> element until a bridge is assigned.)
  if (typeof window.reader?.getSettings === "function") return;
  document.body.classList.add("web");

  // Script errors a reader runs into (Max, 2026-11-09: the reader's page is most of our code, and its errors went
  // nowhere): a few per page go to the server, which drops browser-extension noise and passes the rest to the
  // site's error list (server/index.js /api/client-error). Message, file:line and a short stack.
  {
    let sent = 0;
    const post = (message, stack) => {
      if (!message || sent++ >= 5) return;
      const body = JSON.stringify({ message: String(message).slice(0, 300), stack: String(stack || "").slice(0, 1200), page: location.pathname.slice(0, 100), phone: matchMedia("(max-width: 700px)").matches });
      try {
        if (!navigator.sendBeacon?.("/api/client-error", new Blob([body], { type: "application/json" }))) fetch("/api/client-error", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
      } catch {}
    };
    addEventListener("error", (e) => {
      if (!e.message) return; // a picture or a script that did not load: not a script error
      // The column too: epub.min.js is one line, and WebKit's DOM errors may come without a stack.
      post(`${e.message} (${String(e.filename || "").split("/").pop().split("?")[0]}:${e.lineno || 0}:${e.colno || 0})`, e.error?.stack);
    });
    addEventListener("unhandledrejection", (e) => {
      const r = e.reason;
      post(r instanceof Error ? `${r.name}: ${r.message}` : `Unhandled rejection: ${String(r)}`, r?.stack);
    });
  }

  // A page the phone unloaded (Max, 2026-11-11: «сторінку вивантажено (пам'ять)», not the first time). iOS kills the
  // page's process for memory, mostly while the app waits in the background; the app (app/App.js) or Safari then
  // loads it again from scratch, on the home screen. The page keeps a note of itself in localStorage (what is on
  // screen, how much it holds); a load that finds the last note not closed by «pagehide» and is a reload (or came
  // within a minute of a visible page, or the app says the page's process died) means the page before it died. Then
  // the note goes to the server (/api/page-gone, admin «Вивантаження»).
  // The book on screen has a note of its own (Max, 2026-11-17: the phone locked for 20 s, and back on the home
  // screen): it stays until the reader leaves the book for the home screen, so any new page within RETURN_MS opens
  // it again at its saved place, whatever came in between (a reload, the app started again, a page that died
  // again before the book was open: three such on 17.11, each lost the book).
  const life = (() => {
    const KEY = "chytai:life";
    const SCREEN = "chytai:onscreen";
    const RETURN_MS = 12 * 3600000;
    const read = (k) => {
      try {
        return JSON.parse(localStorage.getItem(k) || "null");
      } catch {
        return null;
      }
    };
    const write = (k, v) => {
      try {
        if (v) localStorage.setItem(k, JSON.stringify(v));
        else localStorage.removeItem(k);
      } catch {}
    };
    const prev = read(KEY);
    const navType = performance.getEntriesByType?.("navigation")?.[0]?.type || "";
    const born = Date.now();
    let hiddenAt = document.visibilityState === "visible" ? 0 : born;
    let books = 0;
    // In the app (one page, never a second tab) a note left hidden and not closed means the page died in the
    // background too: the iPhone shell 1.3.0 (TestFlight of 2026-11-02, Max's still on 16.12) reloads it after iOS
    // killed it, says nothing to the page, and shows its red «сторінку вивантажено (пам'ять)» on return. A user who
    // swipes the app away while it waits in the background counts here as well. Not in a browser: another tab of
    // the reader leaves the same note.
    const inApp = /ChytaiApp/.test(navigator.userAgent);
    const died = () => !!prev && !prev.closed && (navType === "reload" || (prev.vis && born - prev.at < 60000) || !!window.__chytaiGone || (inApp && !prev.vis));
    // { book, at, tries, triedAt }; a note of the old kind (before 17.11) counts too.
    let screen = read(SCREEN) || (prev?.book && prev.shown ? { book: prev.book, at: prev.at } : null);
    if (screen && !(born - (screen.at || 0) < RETURN_MS)) screen = null;
    // A book the page died with three times in a row, within minutes, is not opened a fourth time.
    const tooMany = screen && (screen.tries || 0) >= 3 && born - (screen.triedAt || 0) < 5 * 60000;
    const restoring = screen && !tooMany ? screen.book : null;
    if (restoring) screen = { ...screen, tries: (born - (screen.triedAt || 0) < 5 * 60000 ? screen.tries || 0 : 0) + 1, triedAt: born };
    else screen = null;
    write(SCREEN, screen);
    // Until it is on screen, the book stays in the note, even on the home screen the page starts with.
    let pending = restoring;
    if (pending) setTimeout(() => (pending = null), 60000);
    let shownBook = null;
    let shownAt = 0;
    // What is on screen and roughly how much memory it takes: decoded pictures (4 bytes a pixel), canvases (PDF
    // pages), elements, chapter frames.
    function snap() {
      const s = { at: Date.now(), up: Math.round(performance.now() / 1000), vis: document.visibilityState === "visible", hid: hiddenAt ? Math.round((Date.now() - hiddenAt) / 1000) : 0, books };
      try {
        const b = window.readerNow?.();
        const body = document.body.classList;
        s.view = body.contains("library-open") ? "home:home" : b ? (b.pdf ? "pdf" : "book") : "other";
        if (b) (s.book = b.path), (s.shown = !body.contains("library-open"));
        let px = 0;
        let imgs = 0;
        let nodes = document.getElementsByTagName("*").length;
        const count = (doc) => {
          for (const i of doc.images) if (i.complete && i.naturalWidth) (imgs++, (px += i.naturalWidth * i.naturalHeight));
        };
        count(document);
        const frames = document.querySelectorAll("iframe");
        for (const f of frames) {
          try {
            if (f.contentDocument) (count(f.contentDocument), (nodes += f.contentDocument.getElementsByTagName("*").length));
          } catch {}
        }
        let canvas = 0;
        for (const c of document.querySelectorAll("canvas")) canvas += c.width * c.height;
        Object.assign(s, { imgs, imgMB: Math.round((px * 4) / 1048576), canvasMB: Math.round((canvas * 4) / 1048576), nodes, frames: frames.length });
        if (performance.memory) s.heapMB = Math.round(performance.memory.usedJSHeapSize / 1048576);
      } catch {}
      return s;
    }
    // The book's own note: on screen now, or left for the home screen by the reader.
    function keepScreen(s) {
      const now = s.at;
      if (s.book && s.shown) {
        if (shownBook !== s.book) (shownBook = s.book), (shownAt = now);
        pending = null;
        // Read for a while: it did not kill the page, the count of tries starts again.
        const tries = screen?.book === s.book && now - shownAt < 20000 ? screen.tries || 0 : 0;
        write(SCREEN, (screen = { book: s.book, at: now, tries, triedAt: tries ? screen.triedAt : 0 }));
      } else if (s.view?.startsWith("home") && !pending && screen) {
        shownBook = null;
        write(SCREEN, (screen = null));
      }
    }
    // Closed once «pagehide» came: the «hidden» that follows it in Safari must not open the note again.
    let closed = false;
    const save = () => {
      const s = snap();
      keepScreen(s);
      write(KEY, { ...s, closed, restored: restoring ? born : 0 });
    };
    addEventListener("pagehide", () => ((closed = true), save()));
    addEventListener("pageshow", (e) => e.persisted && ((closed = false), save()));
    document.addEventListener("visibilitychange", () => {
      hiddenAt = document.visibilityState === "visible" ? 0 : Date.now();
      save();
    });
    setInterval(() => document.visibilityState === "visible" && save(), 15000);
    // A book opened or left for the home screen is written down at once, not at the next quarter minute.
    let soon = 0;
    new MutationObserver(() => {
      clearTimeout(soon);
      soon = setTimeout(save, 500);
    }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("load", () => {
      save();
      // The app says it itself (app/App.js, injected once the reloaded page has loaded): asked a moment later.
      setTimeout(() => {
        if (!died()) return;
        const body = JSON.stringify({ prev, nav: navType, app: window.__chytaiGone || null, restored: !!restoring, screen: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, mem: navigator.deviceMemory || 0 } });
        try {
          if (!navigator.sendBeacon?.("/api/page-gone", new Blob([body], { type: "application/json" }))) fetch("/api/page-gone", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
        } catch {}
      }, 3000);
    }, { once: true });
    return {
      setBooks: (n) => (books = n),
      // The book to open again, once.
      restore: () => restoring,
    };
  })();

  // pdf.js 6 uses the new Map "upsert" methods; older mobile browsers don't have them yet.
  for (const proto of [Map.prototype, WeakMap.prototype]) {
    proto.getOrInsert ??= function (key, value) {
      if (!this.has(key)) this.set(key, value);
      return this.get(key);
    };
    proto.getOrInsertComputed ??= function (key, compute) {
      if (!this.has(key)) this.set(key, compute(key));
      return this.get(key);
    };
  }
  // pdf.js reads page text with `for await (… of readableStream)`; the iPhone app's WebView can't iterate streams.
  if (window.ReadableStream && !ReadableStream.prototype[Symbol.asyncIterator]) {
    ReadableStream.prototype[Symbol.asyncIterator] = async function* () {
      const reader = this.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          yield value;
        }
      } finally {
        reader.releaseLock();
      }
    };
  }

  const listeners = {};
  const on = (name) => (cb) => (listeners[name] ??= []).push(cb);
  const emit = (name, ...args) => (listeners[name] || []).forEach((cb) => cb(...args));
  const streams = new Map(); // request id -> AbortController
  let firstLoadDone = false;

  // ---------- Offline: what the device keeps, and the changes waiting for the network ----------
  //
  // The service worker (sw.js) keeps the reader itself. Here IndexedDB keeps the books opened on this
  // device, the settings (with reading positions), the library list and the notes of each book, so all of
  // it opens without a network. Changes made offline (a note, a comment, a position, a setting) are
  // written locally at once and queued; the queue is sent as soon as a request succeeds again.
  // Explanations and translations need Claude, so they only work online.

  const isNetworkError = (err) => err instanceof TypeError; // fetch() itself failed; HTTP errors are plain Errors

  // A weak network answers late or never (the metro, a Wi-Fi that wants a sign-in), and a fetch() waits a minute
  // or more before it fails (Max, 2026-11-11: grey placeholders, a book on the phone that would not open). Where
  // the device already has a copy, the page waits SLOW for the server and then goes on with the copy, as offline;
  // the request carries on in the background and the copy is refreshed when it answers.
  // Once one request has not answered (the page is offline), the next ones wait only a moment.
  const SLOW = 3000;
  const SLOW_BOOK = 1200; // a book kept here opens sooner: its newer place from another device still comes (laterPlace)
  function inTime(promise, ms = offline ? 500 : SLOW) {
    let timer;
    const late = new Promise((_, reject) => (timer = setTimeout(() => (setOffline(true, true), reject(new TypeError("slow"))), ms)));
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  }

  const dbReady = new Promise((resolve) => {
    let open;
    try {
      open = indexedDB.open("chytai", 1);
    } catch {
      return resolve(null);
    }
    open.onupgradeneeded = () => {
      const db = open.result;
      db.createObjectStore("books"); // book path -> { data, savedAt }; also "<path>#reflow@<version>" for converted PDFs
      db.createObjectStore("kv"); // settings, library, notes:<path>, positions, noteIds
      db.createObjectStore("queue", { autoIncrement: true }); // changes waiting for the network, oldest first
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => resolve(null);
    open.onblocked = () => resolve(null);
  });
  async function idb(store, mode, fn) {
    const db = await dbReady;
    if (!db) return undefined;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  const kvGet = (key) => idb("kv", "readonly", (s) => s.get(key)).catch(() => undefined);
  const kvSet = (key, value) => idb("kv", "readwrite", (s) => s.put(value, key)).catch(() => {});

  let offline = false;
  let offlineHard = false; // a request failed, not only answered late
  let offlineSayTimer = 0;
  let offlineSaid = false;
  // slow = a request only answered late (inTime): the page goes on with its copies, but says nothing and greys
  // nothing. One slow part («Хочу прочитати» asks the site, 5–10 s) showed «Немає з'єднання» and «З'єднання
  // відновлено» a few seconds apart on a good network (Max 2026-11-29, bot report 100).
  function setOffline(value, slow = false) {
    if (value && !slow && !offlineHard) (offlineHard = true), offline && document.body.classList.add("offline");
    if (offline === value) return;
    offline = value;
    if (!value) offlineHard = false;
    document.body.classList.toggle("offline", value && offlineHard);
    // A weak connection drops one request and passes the next: the notices flickered over the text. Say
    // «no connection» only when it lasts a few seconds, and «restored» only after that was said.
    clearTimeout(offlineSayTimer);
    const say = () => {
      if (!offline) return;
      if (!offlineHard && navigator.onLine !== false) return (offlineSayTimer = setTimeout(say, 5000));
      document.body.classList.add("offline");
      offlineSaid = true;
      if (typeof toast === "function") toast("Немає з'єднання: читаємо з пристрою");
    };
    if (value) offlineSayTimer = setTimeout(say, 5000);
    else if (offlineSaid) (offlineSaid = false), typeof toast === "function" && toast("З'єднання відновлено");
    if (!value) sync();
  }
  // Settings as last seen, with the changes made here; the server's copy catches up through the queue.
  let cachedSettings = null;
  async function localSettings() {
    return (cachedSettings ??= (await kvGet("settings")) || null);
  }
  async function patchLocalSettings(patch) {
    cachedSettings = { ...((await localSettings()) || {}), ...patch };
    await kvSet("settings", cachedSettings);
    return cachedSettings;
  }
  // How the text looks is kept on each device apart (Max, 2026-11-10: a bigger font on the Android phone
  // made the iPhone's bigger too). The account's copy only starts a device that has none of its own yet,
  // and still takes every change, so a new device opens with the latest choice. The rest stays shared.
  const LOOK_KEYS = ["theme", "font", "fontSizes", "fontLast", "margins", "spacing", "column", "pageTaps", "deskScroll", "gloss", "mentions"];
  // The server's defaults for them (USER_DEFAULTS in server/index.js).
  const LOOK_DEFAULTS = { theme: "auto", font: "literata", fontSizes: {}, fontLast: 100, margins: "normal", spacing: "normal", column: "normal", pageTaps: false, deskScroll: false, gloss: "on", mentions: "on" };
  const LOOK = "chytai-look";
  const pickLook = (from) => Object.fromEntries(LOOK_KEYS.filter((k) => from?.[k] !== undefined).map((k) => [k, from[k]]));
  function deviceLook() {
    try {
      return JSON.parse(localStorage.getItem(LOOK)) || null;
    } catch {
      return null;
    }
  }
  function saveLook(look) {
    // One font size per book whose size was changed; the oldest go once there are many.
    const sizes = Object.entries(look.fontSizes || {});
    if (sizes.length > 300) look = { ...look, fontSizes: Object.fromEntries(sizes.slice(-300)) };
    try {
      localStorage.setItem(LOOK, JSON.stringify(look));
    } catch {}
    return look;
  }
  // The settings as this device shows them: the account's, with this device's look on top.
  function withLook(settings) {
    if (!settings) return settings;
    let look = deviceLook();
    // A device that had its look and lost it takes the account's, the other device's latest (Max, bot №35,
    // 2026-12-05: Android's size went back to 100% after a change on the iPhone). Counted to see whether it happens:
    // `look-new` in «Що натискають» (a new device counts once too).
    if (!look) (look = saveLook(pickLook(settings))), setTimeout(() => window.ReadingTime?.count("look-new"), 5000);
    // A setting this device never changed stays at its default, not the account's: Android had never touched the
    // spacing or a book's size, so the iPhone's came through (Max 2026-12-14, bot №2).
    const out = { ...settings };
    for (const k of LOOK_KEYS) if (!(k in look)) out[k] = LOOK_DEFAULTS[k];
    return { ...out, ...look };
  }
  function changeLook(patch) {
    const part = pickLook(patch);
    if (Object.keys(part).length) saveLook({ ...(deviceLook() || {}), ...part });
  }

  async function rememberPosition(path, cfi, at = Date.now()) {
    const s = (await localSettings()) || {};
    await patchLocalSettings({ positions: { ...(s.positions || {}), [path]: cfi } });
    // Also apart from the settings, which the server's copy replaces on every load.
    await kvSet("here", { ...((await kvGet("here")) || {}), [path]: cfi });
    if (at) await kvSet("hereAt", { ...((await kvGet("hereAt")) || {}), [path]: at });
  }

  // ---------- The place read on another device (Max 2026-12-07, bot №37, variant А) ----------
  // Read on the iPhone, opened on Android: the book opened at Android's old place. The server now knows each place's
  // time and device (PUT /api/position `at`, `dev`; X-Book-Position-From, GET /api/position), and a book goes to the
  // newest place by itself, with «Продовжуєте з iPhone» and the usual «← Назад» to this device's place (renderer.js
  // `placeFromOther`). Two cases opened at the old place before: a book opened from the device's copy when the
  // server answered too slowly (SLOW_BOOK), and a book left open while the app
  // was away. Both ask the place afterwards (`laterPlace`); while it is asked, the place opened at is not sent
  // (`holding`), else it would overwrite the newer one before the answer came.
  const DEV = (() => {
    try {
      let d = localStorage.getItem("chytai-dev");
      if (!d) localStorage.setItem("chytai-dev", (d = Math.random().toString(36).slice(2, 12)));
      return d;
    } catch {
      return "";
    }
  })();
  const holding = new Set();
  // Another device's place, newer than this one's own: { from, back } (back = this device's place, or null).
  async function otherPlace(name, dev, from, at, cfi) {
    if (!dev || !DEV || dev === DEV || !cfi || cfi.startsWith("pdf:")) return null;
    const here = (await kvGet("here").catch(() => null))?.[name] || null;
    const hereAt = (await kvGet("hereAt").catch(() => null))?.[name] || 0;
    if (here === cfi || hereAt >= at) return null;
    await kvSet("hereAt", { ...((await kvGet("hereAt").catch(() => null)) || {}), [name]: at }); // told once, not at every opening
    return { from, back: here };
  }
  // back: the place on screen when it was asked; the page moves only if the reader is still there.
  async function laterPlace(name, back, hold) {
    if (hold) holding.add(name);
    let found = null;
    try {
      const ask = api("GET", `/api/position?path=${encodeURIComponent(name)}`).then((r) => r.json());
      const p = await Promise.race([ask, new Promise((_, no) => setTimeout(() => no(new TypeError("late")), 30000))]);
      found = await otherPlace(name, p.dev, p.from, p.at, p.cfi);
      if (found) {
        // The place opened at goes nowhere: the jump's own place follows.
        pendingPositions.delete(name);
        editQueued((positions) => (positions[name] ? delete positions[name] : false));
        emit("book:place", { path: name, cfi: p.cfi, from: found.from, back, here: found.back });
      }
    } catch {
    } finally {
      if (hold) holding.delete(name), found || flushPositions(false);
    }
  }
  // Back to a book left open: another device may have read on meanwhile.
  let hiddenSince = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") return void (hiddenSince = Date.now());
    const away = hiddenSince && Date.now() - hiddenSince > 15000;
    hiddenSince = 0;
    const b = away && !document.body.classList.contains("library-open") && window.readerNow?.();
    if (b && !b.pdf && !holding.has(b.path)) laterPlace(b.path, window.readerPlace?.() || null, false);
  });

  // Positions waiting for the server (see flushPositions), edited one at a time.
  let queueChain = Promise.resolve();
  const editQueued = (fn) => (queueChain = queueChain.then(async () => {
    const positions = (await kvGet("positions")) || {};
    if (fn(positions) !== false) await kvSet("positions", positions);
  }).catch(() => {}));
  const samePos = (a, b) => (typeof a === "string" ? a : a?.cfi) === (typeof b === "string" ? b : b?.cfi);
  const unqueuePosition = (path, pos) => editQueued((positions) => (samePos(positions[path], pos) ? delete positions[path] : false));
  const enqueue = (item) => idb("queue", "readwrite", (s) => s.add(item)).catch(() => {});
  const noteIds = new Map(); // id given here while offline -> id the server gave it once synced
  const serverNoteId = (id) => noteIds.get(id) || id;

  // The queued changes, oldest first; stops at the first network failure and drops what the server refused.
  let syncing = null;
  function sync() {
    return (syncing ??= (async () => {
      let sent = 0;
      try {
        const positions = (await kvGet("positions")) || {};
        for (const [path, pos] of Object.entries(positions)) {
          if (holding.has(path)) continue;
          await api("PUT", "/api/position", typeof pos === "string" ? { path, cfi: pos, dev: DEV } : { path, ...pos, dev: DEV });
          await unqueuePosition(path, pos);
        }
        for (;;) {
          const [keys, items] = await Promise.all([idb("queue", "readonly", (s) => s.getAllKeys()), idb("queue", "readonly", (s) => s.getAll())]);
          if (!keys?.length) break;
          try {
            await perform(items[0]);
            if (items[0].type === "call") sent++;
          } catch (err) {
            if (isNetworkError(err) || err.message === "login") return;
            console.warn("sync: dropped", items[0], err);
          }
          await idb("queue", "readwrite", (s) => s.delete(keys[0]));
        }
      } catch (err) {
        if (!isNetworkError(err)) console.warn("sync failed", err);
      } finally {
        syncing = null;
        // The parts on screen ask the server again: what this device did offline is there now.
        if (sent) setTimeout(() => document.dispatchEvent(new Event("chytai:synced")), 0);
      }
    })());
  }
  async function perform(item) {
    if (item.type === "settings") await api("PATCH", "/api/settings", item.patch);
    else if (item.type === "noteAdd") {
      const { note } = await (await api("POST", "/api/notes", { ...item.note, id: undefined, path: item.path })).json();
      noteIds.set(item.note.id, note.id);
      // Later changes to that note, queued or still to come from the page, must name the server's id.
      const [keys, items] = await Promise.all([idb("queue", "readonly", (s) => s.getAllKeys()), idb("queue", "readonly", (s) => s.getAll())]);
      for (const [i, other] of items.entries()) {
        if (other.id === item.note.id) await idb("queue", "readwrite", (s) => s.put({ ...other, id: note.id }, keys[i]));
      }
      await cacheNotes(item.path, (list) => list.map((n) => (n.id === item.note.id ? { ...n, id: note.id } : n)));
      if (item.note.comment) await api("PATCH", `/api/notes/${encodeURIComponent(note.id)}?path=${encodeURIComponent(item.path)}`, { comment: item.note.comment });
    } else if (item.type === "noteUpdate") await api("PATCH", `/api/notes/${encodeURIComponent(item.id)}?path=${encodeURIComponent(item.path)}`, item.patch);
    else if (item.type === "noteDelete") await api("DELETE", `/api/notes/${encodeURIComponent(item.id)}?path=${encodeURIComponent(item.path)}`);
    else if (item.type === "call") {
      // Made under another account that was signed in here: never sent under this one.
      if (item.me && me && item.me !== me) return;
      const r = await ok(api(item.method, item.url, item.body));
      if (item.local && r?.item?.id) await renamed(item.local, r.item.id);
    }
  }
  async function cacheNotes(bookPath, update) {
    const list = update((await kvGet(`notes:${bookPath}`)) || []);
    await kvSet(`notes:${bookPath}`, list);
    return list;
  }
  // Drops a note that only ever existed on this device, together with the changes queued for it.
  async function unqueueNote(id) {
    const [keys, items] = await Promise.all([idb("queue", "readonly", (s) => s.getAllKeys()), idb("queue", "readonly", (s) => s.getAll())]);
    for (const [i, item] of (items || []).entries()) {
      if (item.id === id || item.note?.id === id) await idb("queue", "readwrite", (s) => s.delete(keys[i]));
    }
  }

  // ---------- The top parts offline: «Хочу прочитати», «Полиці», «Нотатки», «Згадані книжки», «Щоденник» ----------
  //
  // Max 2026-11-28: «всі нові топ розділи читалки працювали максимально офлайн». Each part's last answer from the
  // server is kept here (kv `view:<url>`) and shown when the server doesn't answer in time (`viewed`), as the library
  // is. A change made without a connection (`write`) goes into the same queue as notes (type `call`) and is applied
  // at once to the kept answers, so the page shows it and shows it again after a restart offline. The queue sends the
  // changes one by one as they were made, so two devices merge (a thought here, a book there; a suggested book or a
  // shelf's book goes by its title, not only its place); one the server refuses (a topic deleted on the other device)
  // is dropped. What needs Claude, the catalog or the site at that moment (a new answer, a photo of a shelf, a search)
  // stays online only. Kept: the parts' own answers for 60 days, other ones (a book's notes, a chapter's titles, a
  // card) the last VIEW_MAX.
  const VIEW_MAX = 150;
  const VIEW_DAYS = 60;
  const CORE = /^\/api\/(want|want\/shelf|want\/libraries|shelves|scratch|scratch\/topics|mentions|journey|diary|community|search\/notes)$/;
  let me = "";
  kvGet("me").then((v) => (me = me || v || ""));
  let views = null; // url -> when kept
  const viewIndex = async () => (views ??= (await kvGet("views")) || {});
  async function keepView(url, data) {
    const idx = await viewIndex();
    idx[url] = Date.now();
    const old = Date.now() - VIEW_DAYS * 864e5;
    const gone = Object.keys(idx).filter((u) => idx[u] < old);
    gone.push(...Object.keys(idx).filter((u) => idx[u] >= old && !CORE.test(u)).sort((a, b) => idx[b] - idx[a]).slice(VIEW_MAX));
    for (const u of gone) delete idx[u], idb("kv", "readwrite", (st) => st.delete(`view:${u}`)).catch(() => {});
    await kvSet(`view:${url}`, data);
    await kvSet("views", idx);
  }
  // Another account signed in on this device: the last one's copies and changes go.
  async function forget() {
    views = {};
    const keys = (await idb("kv", "readonly", (st) => st.getAllKeys()).catch(() => [])) || [];
    for (const k of keys) if (/^(view|notes):/.test(String(k))) await idb("kv", "readwrite", (st) => st.delete(k)).catch(() => {});
    await kvSet("views", {});
    const [qk, qi] = await Promise.all([idb("queue", "readonly", (st) => st.getAllKeys()), idb("queue", "readonly", (st) => st.getAll())]).catch(() => [[], []]);
    for (const [i, it] of (qi || []).entries()) if (it.type === "call") await idb("queue", "readwrite", (st) => st.delete(qk[i])).catch(() => {});
  }
  async function setMe(value) {
    if (!value || value === me) return;
    const was = me || (await kvGet("me")) || "";
    me = value;
    if (was && was !== value) await forget();
    kvSet("me", value);
  }
  const waiting = async () => ((await idb("queue", "readonly", (st) => st.count()).catch(() => 0)) || 0) > 0;

  // A part's answer: the server's, or the device's copy when the server is slow or away (the server's still comes
  // into the copy, and «chytai:view» tells the page). While changes made here wait in the queue, the copy (which has
  // them) is shown, not an answer without them.
  // An answer that came after the page went on with the copy: the page's next ask (on «chytai:view») takes it
  // without asking the server again.
  const lateData = new Map();
  function viewed(url, ask = url) {
    return (async () => {
      if (lateData.has(url)) {
        const data = lateData.get(url);
        lateData.delete(url);
        return data;
      }
      const copy = await kvGet(`view:${url}`);
      let late = false;
      const asked = (async () => {
        await sync();
        if (copy !== undefined && (await waiting())) throw new TypeError("queued");
        const data = await ok(api("GET", ask));
        await keepView(url, data);
        if (late) lateData.set(url, data), document.dispatchEvent(new CustomEvent("chytai:view", { detail: url }));
        return data;
      })();
      asked.catch(() => {});
      if (copy === undefined) return asked;
      try {
        return await inTime(asked);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        late = true;
        return copy;
      }
    })();
  }
  // A kept answer changed in place: fn(data) changes it (false = nothing to keep) and gives back what it returns.
  let viewChain = Promise.resolve();
  function editView(url, fn) {
    const step = viewChain.then(async () => {
      const data = await kvGet(`view:${url}`);
      if (data === undefined) return undefined;
      const r = fn(data);
      if (r !== false) await kvSet(`view:${url}`, data);
      return r;
    });
    viewChain = step.catch(() => {});
    return step.catch(() => undefined);
  }
  const paperChatsUrl = (name) => `/api/paper/${encodeURIComponent(name)}/chats`;
  let queuedSaid = false;
  window.addEventListener("online", () => (queuedSaid = false));
  // A change: sent now, or (no connection, or older changes still waiting) kept in the queue. apply(answer) puts it
  // into the kept answers: with the server's answer when it was sent, with null when it waits, and then gives the
  // page the answer it would have had. No apply = online only (the page says «лише онлайн»).
  async function write(method, url, body, apply, extra = {}) {
    try {
      await sync();
      if (await waiting()) throw new TypeError("queued");
      const r = await ok(api(method, url, body));
      if (apply) await apply(r);
      return r;
    } catch (err) {
      if (!isNetworkError(err) || !apply) throw err;
      const answer = await apply(null);
      await enqueue({ type: "call", method, url, body, me, ...extra });
      if (!queuedSaid && typeof toast === "function") (queuedSaid = true), toast("Надішлемо, коли з'явиться мережа");
      return answer;
    }
  }
  const localId = () => `local-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // A topic made offline got its id from the server: the changes queued after it, and the kept list, name that one.
  async function renamed(from, to) {
    const [keys, items] = await Promise.all([idb("queue", "readonly", (st) => st.getAllKeys()), idb("queue", "readonly", (st) => st.getAll())]);
    for (const [i, it] of (items || []).entries()) {
      if (it.type === "call" && it.url.includes(from)) await idb("queue", "readwrite", (st) => st.put({ ...it, url: it.url.split(from).join(to) }, keys[i]));
    }
    await editView(SCR, (d) => {
      const it = d.items?.find((x) => x.id === from);
      if (!it) return false;
      it.id = to;
    });
    document.dispatchEvent(new CustomEvent("chytai:renamed", { detail: { from, to } }));
  }
  // Changes queued for something made here and dropped before it was sent: never sent.
  async function unqueueCalls(match) {
    const [keys, items] = await Promise.all([idb("queue", "readonly", (st) => st.getAllKeys()), idb("queue", "readonly", (st) => st.getAll())]);
    for (const [i, it] of (items || []).entries()) if (it.type === "call" && match(it)) await idb("queue", "readwrite", (st) => st.delete(keys[i]));
  }

  // «Нотатки» kept offline: the same changes as server/scratch.js makes, on the kept list.
  const SCR = "/api/scratch";
  const scrFold = (x) => String(x || "").toLowerCase().replace(/ґ/g, "г").replace(/[ʼ’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const scrTitle = (b) => (b ? b.title_uk || b.title || "" : "");
  const scrPut = (item) => item && editView(SCR, (d) => {
    d.items ??= [];
    const i = d.items.findIndex((x) => x.id === item.id);
    if (i < 0) d.items.unshift(item);
    else d.items[i] = item;
  });
  const scrEdit = (id, fn) => editView(SCR, (d) => {
    const it = d.items?.find((x) => x.id === id);
    if (!it) return false;
    fn(it);
    it.touched = Date.now();
    return JSON.parse(JSON.stringify(it));
  });
  // The book a change by its place in the list means, found again by its title (server/scratch.js indexOf).
  function scrAt(it, i, title) {
    const books = it.ai?.books || [];
    const t = scrFold(title);
    const is = (b) => b && [b.title, b.title_uk].some((x) => x && scrFold(x) === t);
    return !title || is(books[i]) ? i : books.findIndex(is);
  }
  function scrPatch(it, b) {
    if (b.mention && typeof b.mention === "object") {
      const m = b.mention;
      const t = scrFold(m.title);
      it.ai ??= { books: [] };
      it.ai.books ??= [];
      const i = it.ai.books.findIndex((x) => (m.href && x.href === m.href) || scrFold(scrTitle(x)) === t);
      if (b.on === false) {
        if (i >= 0 && it.ai.books[i].mention) it.ai.books.splice(i, 1);
        else if (i >= 0) delete it.ai.books[i].wanted;
      } else if (i >= 0) (it.ai.books[i].wanted = Date.now()), delete it.ai.books[i].later, delete it.ai.books[i].onShelf;
      else it.ai.books.push({ title: m.title, author: m.author || "", title_uk: m.title, author_uk: m.author || "", lang: "", why: m.why || "", ...(m.href ? { href: m.href, cover: m.cover || "", ctitle: m.title, cauthor: m.author || "", year: m.year || null } : {}), wanted: Date.now(), mention: m.from || true });
      if (b.on !== false) it.no = (it.no || []).filter((x) => scrFold(x) !== t);
    } else if (typeof b.book === "string") {
      it.mine = (it.mine || []).filter((x) => x !== b.book);
      it.notMine = (it.notMine || []).filter((x) => x !== b.book);
      (b.on ? it.mine : it.notMine).unshift(b.book);
      it.added = { ...(it.added || {}), [b.book]: Date.now() };
    } else if (Number.isInteger(b.wanted)) {
      const i = scrAt(it, b.wanted, b.title);
      const x = it.ai?.books?.[i];
      if (!x) return;
      if (b.on !== false) x.wanted = Date.now();
      else if (x.mention) it.ai.books.splice(i, 1);
      else delete x.wanted;
    } else if (Number.isInteger(b.no)) {
      const i = scrAt(it, b.no, b.title);
      const x = it.ai?.books?.[i];
      if (!x) return;
      it.no = [...new Set([...(it.no || []), scrTitle(x)])];
      it.ai.books.splice(i, 1);
    } else if (b.state) it.state = b.state;
  }
  // The topics for a book's card (mentions.js) from the kept list, as server/scratch.js topics() makes them.
  function scrTopics(items) {
    const t = (x) => (x.status === "ok" && x.ai?.title && x.ai.kind !== "unclear" ? x.ai.title : x.text || "Фото");
    const at = (x) => Math.max(x.touched || 0, x.at || 0, ...(x.thoughts || []).map((y) => y.at || 0), ...Object.values(x.added || {}).map(Number).filter(Boolean), ...(x.ai?.books || []).map((b) => b.wanted || 0));
    return (items || [])
      .filter((x) => !(x.status === "ok" && x.ai?.kind === "unclear") && x.status !== "fail")
      .sort((a, b) => at(b) - at(a))
      .map((x) => {
        const added = (x.ai?.books || []).filter((b) => b.wanted);
        return { id: x.id, title: t(x), n: new Set([...(x.mine || []), ...(x.ai?.have || [])]).size + added.length + (x.ai?.shelf || []).length, books: added.map((b) => ({ t: scrTitle(b), a: b.author_uk || b.author, href: b.href || "" })), mine: x.mine || [] };
      });
  }
  // «Полиці»: a shelf's book by its catalog page, else its title and the author's surname (server/shelves.js bookKey).
  const shNorm = (x) => String(x || "").toLowerCase().replace(/ё/g, "е").replace(/[’ʼ'`"«»“”„.,:;!?()\[\]–—-]/g, " ").replace(/\s+/g, " ").trim();
  const shKey = (b) => (b.h ? String(b.h).replace(/^https?:\/\/[^/]+/, "") : `${shNorm(String(b.t || "").split(/[:(]|\.\s/)[0])}|${shNorm(b.a).split(" ").filter(Boolean).pop() || ""}`);
  // A whole day's sections ready before the connection goes (8 s after a load, at most every 6 h): the parts' lists,
  // each shelf, and the covers they show.
  async function warmViews() {
    try {
      if (!navigator.onLine || navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType || "")) return;
      const s = await localSettings();
      if (!s || s.guest) return;
      if (Date.now() - ((await kvGet("views:warm")) || 0) < 6 * 3600000) return;
      kvSet("views:warm", Date.now());
      const covers = [];
      const scr = await viewed(SCR).catch(() => null);
      for (const it of scr?.items || []) for (const b of it.ai?.books || []) b.cover && covers.push(b.cover);
      const sh = await viewed("/api/shelves").catch(() => null);
      const each = [...(sh?.mine || []).map((x) => `/api/shelves/${encodeURIComponent(x.id)}`), ...(sh?.follows || []).map((x) => `/api/shelves/of/${encodeURIComponent(x.o)}/${encodeURIComponent(x.id)}`)].slice(0, 30);
      for (const u of each) {
        const r = await viewed(u).catch(() => null);
        for (const b of (r?.shelf || r)?.books || []) b.c && covers.push(b.c);
      }
      const want = await viewed("/api/want").catch(() => null);
      for (const b of want?.books || []) b.cover && covers.push(b.cover);
      await viewed("/api/mentions").catch(() => null);
      await viewed("/api/journey").catch(() => null);
      await viewed("/api/diary").catch(() => null);
      await viewed("/api/search/notes").catch(() => null);
      // Through the service worker, which keeps the site's covers (sw.js THUMBS); four at a time.
      const list = [...new Set(covers)].filter((c) => /\/t\/\d+\//.test(c)).slice(0, 600);
      const cache = await caches.open("chytai-thumbs").catch(() => null);
      const todo = [];
      for (const c of list) if (!(await cache?.match(c))) todo.push(c);
      await Promise.all([0, 1, 2, 3].map(async () => {
        while (todo.length) await fetch(todo.shift(), { mode: "cors", credentials: "omit" }).catch(() => {});
      }));
    } catch (err) {
      console.warn("warm views", err);
    }
  }
  if (navigator.serviceWorker?.controller) afterLoad(() => setTimeout(warmViews, 8000));

  window.addEventListener("online", () => sync());
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && sync());

  // Words typed and not sent or saved, a file or photo being picked (the camera hides the page), dictation, an answer
  // or an upload on its way: no reload for a new version then, not even while the page is hidden (2027-01-01).
  const unsaved = (() => {
    const typed = new Map(); // a field's id (a redraw makes a new element), or the field itself → its text before typing
    const SKIP = /^(search|range|checkbox|radio|file|hidden|button|submit)$/;
    const field = (t) => t?.matches?.("textarea, input") && !SKIP.test(t.type) && t.id !== "done-note"; // «Прочитано» keeps its own draft
    const key = (t) => t.id || t;
    const before = (e) => field(e.target) && !typed.has(key(e.target)) && typed.set(key(e.target), e.target.value);
    addEventListener("focusin", before, true);
    addEventListener("beforeinput", before, true);
    // Dictation writes into a field without focus.
    addEventListener("input", (e) => field(e.target) && !typed.has(key(e.target)) && typed.set(key(e.target), ""), true);
    // A note's own field is saved as it is left.
    addEventListener("change", (e) => e.target?.matches?.(".note-comment") && typed.delete(e.target), true);
    let picking = 0;
    const click = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
      if (this.type === "file") {
        picking = Date.now();
        for (const ev of ["change", "cancel"]) this.addEventListener(ev, () => setTimeout(() => (picking = 0), 5000), { once: true });
      }
      return click.call(this);
    };
    return () => {
      for (const [k, was] of typed) {
        const f = typeof k === "string" ? document.getElementById(k) : k;
        if (!f?.isConnected) typed.delete(k);
        else if (f.value.trim() && f.value !== was && !f.closest("dialog:not([open]), #sel-toolbar.hidden")) return true;
      }
      // «Уточнити» of a paper book's answers: redrawn without an id.
      if ([...document.querySelectorAll(".pp-fq-in")].some((f) => f.value.trim())) return true;
      return !!(streams.size || sending || Date.now() - picking < 10 * 60000 || window.Dictation?.field() || window.Scratch?.unsent() || window.Paper?.unsent());
    };
  })();

  // The reader's own files stay on the device through the service worker. A new version installed by a
  // deploy waits (sw.js) until the page is hidden or no book is open, then takes over with a reload, so
  // the book being read never mixes two versions of the scripts.
  if ("serviceWorker" in navigator) {
    let reg = null;
    // A new version comes by itself (Max 2027-01-01: «чи можна просто оновлювати»; a button «Є нова версія» before):
    // while the page is hidden, or on «Мої книжки» once nothing was touched for CALM ms (`calm`), never over a book on
    // screen and never over `unsaved` words.
    // `stale`: a new version took over while this page was on screen (another tab or window swapped it in), so the
    // page runs yesterday's scripts until it reloads. A desktop window that never hides waited for that for a day
    // with no button (Max 2026-11-26: a topic's counts from the day before), so it takes it on «Мої книжки» like a waiting version.
    // `newer`: the server has another version than the one this page runs, and the browser hasn't brought it in.
    // Max 2026-11-28: on the iPhone «Оновити» did nothing, only a restart of the app found the new version. WebKit
    // left the service worker's own calls hanging or answering before the new worker showed (register(), update()
    // and unregister() never settled in Playwright's WebKit), so the page asks the server's sw.js itself.
    let stale = false;
    let newer = false;
    const ready = () => stale || newer || !!(reg?.waiting && navigator.serviceWorker.controller);
    const CALM = 5000;
    let touched = Date.now();
    for (const ev of ["pointerdown", "pointermove", "touchmove", "keydown", "wheel", "scroll", "input", "focus"]) addEventListener(ev, () => (touched = Date.now()), { capture: true, passive: true });
    const calm = () =>
      document.visibilityState === "visible" &&
      Date.now() - touched > CALM &&
      document.body.classList.contains("library-open") &&
      document.querySelector("#shell:not(.panel-open)")?.dataset.page === "home" &&
      (document.getElementById("home")?.scrollTop || 0) < 50 &&
      !document.getElementById("r-pq")?.value &&
      !document.documentElement.classList.contains("reopening") &&
      !document.querySelector("dialog[open], .tour, #notice.busy:not(.hidden)") &&
      !document.activeElement?.matches?.("input, textarea, select") &&
      !unsaved();
    // `newer` with no worker of it waiting 10 s later (WebKit, above), or one that doesn't take over: the page brings
    // the files itself, whatever is on screen (`bringFiles`), and once it is hidden or `calm` puts them in place of the
    // old worker's (`putFiles`), which then serves the new version, offline too. All are here before the first is
    // replaced, so a network lost halfway changes nothing. `chytai:fresh` says which version they are (`runs`).
    // Brought ahead because someone going between the app and others is never calm for long (Max's iPhone stayed 25
    // minutes behind, 2027-01-01), and a hidden iPhone page has only a few seconds.
    let newerAt = 0;
    let bringing = false;
    let brought = null; // { own, version, built, files } ready to be put
    let swapAt = 0; // a waiting worker was asked to take over: Chromium holds it back while the old one has a request hanging
    const bringFiles = async () => {
      const own = await versionOf(navigator.serviceWorker.controller);
      const text = await fetch("/sw.js", { cache: "no-store" }).then((r) => (r.ok ? r.text() : ""));
      const version = text.match(/const VERSION = "(\w+)"/)?.[1];
      const list = JSON.parse(text.match(/const ASSETS = (\[.*\]);/)?.[1] || "[]");
      if (!own?.version || !version || !list.includes("/")) return;
      const files = await Promise.all(
        list.map(async (url) => {
          const res = await fetch(`/api/reader-file?path=${encodeURIComponent(url)}`, { cache: "no-cache" });
          const right = res.ok && new URL(res.url).pathname === url && !res.headers.get("X-Chytai-Landing") && (url !== "/" || res.headers.get("X-Reader-Version") === version);
          if (!right) throw new Error(`${url} ${res.status}`);
          return [url, new Response(await res.blob(), { headers: res.headers })];
        }),
      );
      if ((await serverVersion())?.version !== version) return; // deployed again meanwhile
      brought = { own: own.version, version, built: text.match(/const BUILT = "([^"]*)"/)?.[1] || "", files };
    };
    const putFiles = async () => {
      const { own, version, built, files } = brought;
      brought = null;
      localStorage.setItem("chytai:fresh", localStorage.getItem("chytai:fresh") || "null"); // no storage: it throws here, or the page would reload for ever
      const cache = await caches.open(`chytai-${own}`);
      // The page goes first and comes last: cut short in between, the worker asks the server for it and, as it is of
      // another version, drops the mixed files (sw.js, X-Reader-Version).
      await cache.delete("/");
      await Promise.all(files.map(([url, res]) => url !== "/" && cache.put(url, res)));
      await cache.put("/", files.find(([url]) => url === "/")[1]);
      localStorage.setItem("chytai:fresh", JSON.stringify({ sw: own, version, built }));
      // Came back to the screen meanwhile: the page waits like one another tab swapped.
      (stale = true), (reloadWhenHidden = true);
      if (document.hidden) reloadNow();
    };
    const putNow = () => brought && putFiles().catch((err) => console.warn("new version", err.message));
    document.addEventListener("visibilitychange", () => (touched = Date.now()));
    let ticking = null;
    const tick = () => {
      const late = (newer || reg?.waiting) && Date.now() - newerAt > 10000 && (!reg?.waiting || (swapAt && Date.now() - swapAt > 20000));
      if (late && !brought && !bringing && !stale && navigator.onLine && document.visibilityState === "visible") {
        bringing = true;
        bringFiles()
          .catch((err) => console.warn("new version", err.message))
          .finally(() => ((bringing = false), (newerAt = Date.now() + 50000))); // not now: again in a minute
      }
      if (!calm()) return;
      if (stale) return location.reload();
      if (brought) return putNow();
      if (reg?.waiting && (!swapAt || Date.now() - swapAt < 20000)) swap(); // then `stale`: the next tick reloads
    };
    const tell = () => ready() && (ticking ??= setInterval(tick, 1000));
    const watch = (w) => w?.addEventListener("statechange", () => w.state === "installed" && (tell(), whenIdle(), swapNow && swap()));
    const swap = () => reg?.waiting && ((swapAt ||= Date.now()), reg.waiting.postMessage("skipWaiting"));
    // Only while the page is hidden. «No book open» was not enough: the check runs when the app comes
    // back to the front, and a new version found a few seconds later took over while a book was still
    // loading, so its text showed for a second and the page reloaded to white (Max, 2026-11-02).
    const whenIdle = () => document.hidden && !unsaved() && (brought ? putNow() : swap());
    const within = (p, ms) => Promise.race([Promise.resolve(p).catch(() => null), new Promise((r) => setTimeout(r, ms))]);
    // The version the server serves now, straight from its sw.js (never cached: /sw.js is the server's, sw.js lets it
    // through). null = no answer.
    const serverVersion = async () => {
      try {
        const r = await fetch("/sw.js", { cache: "no-store" });
        const text = r.ok ? await r.text() : "";
        const version = text.match(/const VERSION = "(\w+)"/)?.[1];
        return version ? { version, built: text.match(/const BUILT = "([^"]*)"/)?.[1] || "" } : null;
      } catch {
        return null;
      }
    };
    // The files this page runs. After bringIn emptied an old worker's files (below), that worker serves the newer
    // version's, fetched from the server: `chytai:fresh` = {sw, version, built} says which.
    const runs = (mine) => {
      try {
        const f = JSON.parse(localStorage.getItem("chytai:fresh") || "null");
        if (f && mine?.version === f.sw) return { version: f.version, built: f.built };
      } catch {
        /* no storage: the worker's own */
      }
      return mine;
    };
    // Is the server's version another than this page's? Sets `newer` (its version) when it is.
    let looked = 0;
    const compare = async () => {
      looked = Date.now();
      const [there, mine] = await Promise.all([serverVersion(), versionOf(navigator.serviceWorker.controller).then(runs)]);
      if (!there) return "offline";
      if (!mine?.version || there.version === mine.version) return "none";
      if (!newer) (newer = there.version), (newerAt = Date.now()), tell();
      return "newer";
    };
    // A reload after the server's version was seen: the page takes the new worker as soon as it is installed.
    let swapNow = (() => {
      try {
        const at = Number(sessionStorage.getItem("chytai:update-now") || 0);
        sessionStorage.removeItem("chytai:update-now");
        return Date.now() - at < 60000;
      } catch {
        return false;
      }
    })();
    if (swapNow) setTimeout(() => (swapNow = false), 15000); // later the reader may be in a book already: the calm way
    const use = (r) => {
      if (!r || reg) return;
      reg = r;
      reg.addEventListener("updatefound", () => watch(reg.installing));
      watch(reg.installing);
      // A version found earlier and still waiting takes over as the page opens, before anything is read: a
      // browser tab or the Mac app is seldom hidden, so a reload kept the old reader for days (Max, 2026-11-04:
      // no phone search and the old «Залишити фідбек» on app.chytai.org.ua).
      if (reg.waiting && navigator.serviceWorker.controller) (swapNow = true), swap();
      whenIdle();
    };
    navigator.serviceWorker
      .register("/sw.js")
      .then(use)
      .catch((err) => console.warn("service worker", err));
    // register() may never settle (WebKit, above): the registration the page already has is enough for the rest.
    navigator.serviceWorker.getRegistration().then(use, () => {});
    // The browser looks for a new sw.js only on a navigation, and the app never navigates: the
    // page lives for days. So the check is made whenever the app goes to the background or comes
    // back, and when the network returns; a version found in the background takes over there.
    // The server is asked too (at most every 2 minutes), so a version the browser misses is seen too.
    const check = () => {
      reg?.update().catch(() => {});
      if (navigator.serviceWorker.controller && !ready() && Date.now() - looked > 120000) compare();
    };
    document.addEventListener("visibilitychange", () => (check(), whenIdle()));
    window.addEventListener("online", check);
    // A computer's window may never hide, a phone's reader may stay on screen: looked for on focus and every 5 minutes too.
    window.addEventListener("focus", check);
    setInterval(() => document.visibilityState === "visible" && check(), 5 * 60 * 1000);
    // Which version this device runs and what waits, once a load, 20 s in (server log «sw: …»; 2026-11-20: Max's
    // iPhone showed the old reader after many restarts, and nothing told why).
    setTimeout(async () => {
      const [own, next, there] = await Promise.all([versionOf(navigator.serviceWorker.controller), versionOf(reg?.waiting), serverVersion()]);
      const mine = runs(own);
      const body = JSON.stringify({ v: own?.version || "old", files: mine !== own ? mine?.version : "", waiting: next?.version || (reg?.waiting ? "old" : ""), installing: reg?.installing?.state || "", server: there?.version || "", reg: reg ? "" : "none" });
      fetch("/api/sw-state", { method: "POST", body, keepalive: true }).catch(() => {});
      looked = Date.now();
      if (there && mine?.version && there.version !== mine.version && !newer) (newer = there.version), (newerAt = Date.now()), tell();
    }, 20000);
    let hadController = !!navigator.serviceWorker.controller;
    let reloadWhenHidden = false;
    const reloadNow = () => (unsaved() ? (reloadWhenHidden = true) : location.reload());
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // The new version takes over with a reload, never in front of the reader's eyes, unless they asked for it.
      if (hadController && swapNow) return location.reload();
      if (hadController) (reloadWhenHidden = true), (stale = true), tell();
      if (hadController && document.hidden) reloadNow();
      hadController = true;
    });
    document.addEventListener("visibilitychange", () => document.hidden && reloadWhenHidden && reloadNow());
    // What a worker says about its version (sw.js answers «version»; one from before 2026-11-20 doesn't).
    const versionOf = (w) =>
      new Promise((resolve) => {
        if (!w) return resolve(null);
        const ch = new MessageChannel();
        ch.port1.onmessage = (e) => resolve(e.data);
        setTimeout(() => resolve(null), 1500);
        w.postMessage("version", [ch.port2]);
      });
    // The server's version is newer and no worker of it waits here: ask the browser for it and wait a while. If it
    // doesn't come, the old worker's files go and the page reloads: that worker finds nothing kept and serves the
    // server's files, the new version, and keeps them for offline. The new worker still comes when the browser gets
    // to it (an app restart did, Max 2026-11-28) and takes over at once (`chytai:update-now`).
    const bringIn = async () => {
      swapNow = true;
      if (reg?.waiting) return swap();
      within(reg?.update(), 1);
      for (let i = 0; i < 16 && !reg?.waiting; i++) await new Promise((r) => setTimeout(r, 500));
      if (reg?.waiting) return swap();
      const [own, there] = await Promise.all([versionOf(navigator.serviceWorker.controller), serverVersion()]);
      try {
        if (own?.version && there) {
          await within(caches.delete(`chytai-${own.version}`), 3000);
          localStorage.setItem("chytai:fresh", JSON.stringify({ sw: own.version, ...there }));
        }
        sessionStorage.setItem("chytai:update-now", String(Date.now()));
      } catch {
        /* no storage: the reload still asks for the new version */
      }
      location.reload();
    };
    // «Оновити» in the settings (renderer.js).
    window.chytaiUpdate = {
      ready,
      version: () => versionOf(navigator.serviceWorker.controller).then(runs),
      // Takes the waiting version now: the page reloads (a book on screen opens again at its place, chytai:onscreen).
      apply: () => {
        if (!ready()) return false;
        if (stale && !reg?.waiting) return location.reload(), true;
        if (reg?.waiting) return (swapNow = true), swap(), true;
        bringIn();
        return true;
      },
      // Asks the server for a new version: "ready", "none" or "offline".
      async check() {
        if (ready()) return "ready";
        if (!navigator.serviceWorker.controller) return "none";
        within(reg?.update(), 1);
        const got = await compare();
        return got === "newer" ? "ready" : got;
      },
    };
  }

  // The answer's JSON, or an Error with the server's words when it said no.
  async function ok(req) {
    const r = await req;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Не вийшло.");
    return j;
  }

  // Changes on their way to the server (`unsaved`).
  let sending = 0;
  async function api(method, url, body, opts = {}) {
    if (method === "GET") return request(method, url, body, opts);
    sending++;
    try {
      return await request(method, url, body, opts);
    } finally {
      sending--;
    }
  }
  async function request(method, url, body, opts) {
    const given = body;
    const headers = {};
    if (body !== undefined && !(body instanceof Blob || body instanceof ArrayBuffer)) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url, { method, headers, body, credentials: "same-origin", ...opts });
    } catch (err) {
      if (isNetworkError(err)) setOffline(true);
      throw err;
    }
    // The server itself is down or restarting (Fly answers 502/503/504 then, not our JSON): the same as no network,
    // so the copies on the device are used instead of «Bad Gateway».
    if ([502, 503, 504].includes(res.status) && !/json/.test(res.headers.get("Content-Type") || "")) {
      setOffline(true);
      throw new TypeError(`server ${res.status}`);
    }
    setOffline(false);
    if (res.status === 304) return res; // the copy on the device is current (openServerBook)
    // The Android app on a cold start: its first requests can go out without the sign-in cookie (Max,
    // 2026-11-05: the sign-in page, gone after a restart). One more try a moment later before signing in.
    if (res.status === 401 && !opts.retried && /ChytaiApp/.test(navigator.userAgent) && /Android/.test(navigator.userAgent)) {
      await new Promise((r) => setTimeout(r, 1000));
      return api(method, url, given, { ...opts, retried: true });
    }
    if (res.status === 401) {
      location.href = "/login";
      throw new Error("login");
    }
    if (!res.ok) {
      let message = res.statusText;
      try {
        message = (await res.json()).error || message;
      } catch {
        /* not json */
      }
      const e = new Error(message);
      e.status = res.status;
      throw e;
    }
    return res;
  }

  // Reading positions change on every page turn; batch them a little.
  // Every position also waits in IndexedDB («positions», one per book, the latest wins) until the server has
  // it, and opening a book sends what waits first. Without this, the last page turns before closing the app
  // were lost: iOS suspends the app before the request sent on «hidden» is through, and the book opened a
  // page or two back (Max 2026-11-03).
  const pendingPositions = new Map();
  let positionTimer = null;
  function flushPositions(keepalive) {
    clearTimeout(positionTimer);
    for (const [path, pos] of pendingPositions) {
      if (holding.has(path)) continue;
      pendingPositions.delete(path);
      rememberPosition(path, pos.cfi, pos.still ? 0 : pos.at);
      fetch("/api/position", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, ...pos, dev: DEV }),
        credentials: "same-origin",
        keepalive,
      })
        .then((res) => {
          setOffline(false);
          if (res.ok) unqueuePosition(path, pos);
        })
        // No network: the position waits for the next sync.
        .catch(() => setOffline(true));
    }
  }
  window.addEventListener("pagehide", () => flushPositions(true));
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flushPositions(true));

  function afterLoad(fn) {
    const go = () => requestAnimationFrame(() => setTimeout(fn, 0));
    if (document.readyState === "complete") go();
    else window.addEventListener("load", go, { once: true });
  }

  // On a slow connection a tapped book gave no sign for seconds (Max, 2026-11-02): a busy notice after a
  // moment, gone once the book opens or fails.
  const OPENING = "Відкриваю книжку…";
  // The book that was on screen, opened again after a reload (life above): until it is there, the page shows only its
  // background (html.reopening, index.html), never «Мої книжки» between the book and the book (Max 2026-12-20).
  // `reopen` answers whether it opened; home.js shows itself only when it didn't. renderer.js unveils once it is drawn.
  let reopen = null;
  let lastOpened = null;
  on("book:open")((p) => (lastOpened = p.path));
  const unveil = () => document.documentElement.classList.remove("reopening");
  async function openServerBook(name) {
    const slow = setTimeout(() => typeof showNotice === "function" && showNotice(OPENING, true), 400);
    try {
      return await openServerBookNow(name);
    } finally {
      clearTimeout(slow);
      const box = document.getElementById("notice");
      if (box?.querySelector(".notice-text")?.textContent === OPENING) box.classList.add("hidden");
    }
  }
  async function openServerBookNow(name) {
    let payload;
    // The copy kept on the device is used when the server's file is the same (its ETag): opening a book
    // downloaded the whole file every time, seconds on a slow connection (Max, 2026-11-01).
    const saved = await idb("books", "readonly", (s) => s.get(name)).catch(() => null);
    // With a copy here, a server that does not answer in time is not waited for (SLOW); the request is dropped.
    const abort = new AbortController();
    const asked = (async () => {
      await sync(); // positions saved here first, so the server's answer is the latest one
      return api("GET", `/api/book?path=${encodeURIComponent(name)}`, undefined, { headers: saved?.etag ? { "If-None-Match": saved.etag } : {}, signal: abort.signal });
    })();
    asked.catch(() => {});
    try {
      // Without a copy the server gets longer to start answering (the download itself is not timed).
      const res = await inTime(asked, saved ? (offline ? 500 : SLOW_BOOK) : 15000).catch((err) => (err.message === "slow" && abort.abort(), Promise.reject(err)));
      const position = decodeURIComponent(res.headers.get("X-Book-Position") || "") || null;
      const reflowPosition = decodeURIComponent(res.headers.get("X-Book-Reflow-Position") || "") || null;
      // A publisher's book: read chapter by chapter from the server, never kept on the device.
      if (/json/.test(res.headers.get("Content-Type") || "")) {
        const info = await res.json();
        patchLocalSettings({ lastBook: name });
        return emit("book:open", { path: name, name, url: new URL(info.base, location.href).href, preview: info.preview, position, reflowPosition });
      }
      const fresh = res.status !== 304;
      const data = fresh ? await res.arrayBuffer() : saved.data;
      // A guest's place lives in the server's memory only; after a restart (or once they sign in) the one
      // kept on this device carries on.
      const kept = position || reflowPosition ? null : (await kvGet("here").catch(() => null)) || {};
      payload = { path: name, name, data, position: position || kept?.[name] || null, reflowPosition: reflowPosition || kept?.[`${name}#reflow`] || null };
      const [dev, from, at] = (res.headers.get("X-Book-Position-From") || "").split(" ");
      payload.from = position && (await otherPlace(name, dev, from, +at || 0, position));
      // A copy taken now: the PDF viewer takes the buffer itself, and the database is written a moment later.
      if (fresh) {
        const copy = { data: data.slice(0), savedAt: Date.now(), etag: res.headers.get("ETag") || "" };
        idb("books", "readwrite", (s) => s.put(copy, name)).catch(() => {});
      }
    } catch (err) {
      if (err.message === "login") return;
      if (!isNetworkError(err)) return emit("book:error", `Не вдалося відкрити книжку: ${err.message}`);
      // No network: the copy kept on this device, at the position last saved here.
      const saved = await idb("books", "readonly", (s) => s.get(name)).catch(() => null);
      window.ReadingTime?.offlineOpen(saved ? "opened" : "missing");
      if (!saved) return emit("book:error", "Немає з'єднання, а цієї книжки ще немає на пристрої. Книжка зберігається на пристрій, коли її відкривають онлайн.");
      const positions = (await localSettings())?.positions || {};
      payload = { path: name, name, data: saved.data, position: positions[name] || null, reflowPosition: positions[`${name}#reflow`] || null };
      // The server did not answer in time or at all: its place may still be newer, ask on.
      holding.add(name);
      patchLocalSettings({ lastBook: name });
      emit("book:open", payload);
      return laterPlace(name, payload.position, true);
    }
    patchLocalSettings({ lastBook: name });
    emit("book:open", payload);
  }

  const BOOK_FILE = /\.(epub|pdf|mobi|azw3?|prc)$/i;
  const KINDLE_FILE = /\.(mobi|azw3?|prc)$/i;
  const ACCEPT = ".epub,.pdf,.mobi,.azw3,.azw,.prc,application/epub+zip,application/pdf,application/x-mobipocket-ebook";
  const bareName = (name) => name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  // The title inside an EPUB, for the notice after adding it.
  async function epubTitle(blob) {
    try {
      const zip = await JSZip.loadAsync(blob);
      const container = await zip.file("META-INF/container.xml")?.async("string");
      const opf = container && /full-path="([^"]+)"/.exec(container)?.[1];
      const xml = opf && (await zip.file(opf)?.async("string"));
      const t = xml && /<dc:title[^>]*>([^<]+)</.exec(xml)?.[1];
      return t ? new DOMParser().parseFromString(`<x>${t}</x>`, "text/xml").documentElement.textContent.trim() : "";
    } catch {
      return "";
    }
  }
  // Every book is an EPUB on the server (Max, 2026-11-01): Kindle files (MOBI, AZW3) and text PDFs become EPUB
  // here, before upload. Only a scanned PDF without text goes up as it is and opens as pages.
  async function asUpload(file, progress) {
    const epubName = file.name.replace(/\.[^.]+$/, ".epub");
    if (KINDLE_FILE.test(file.name)) {
      progress?.(`Перетворюю «${file.name}» на EPUB…`);
      const { mobiToEpub } = await import("./mobi-epub.js");
      const { data, title } = await mobiToEpub(file);
      return { name: epubName, body: data, title };
    }
    if (/\.pdf$/i.test(file.name)) {
      while (!window.PdfView) await new Promise((r) => setTimeout(r, 50));
      progress?.(`Готую текст «${file.name}»…`);
      try {
        const epub = await window.PdfView.reflow(await file.arrayBuffer(), (n, total) => progress?.(`Готую текст «${file.name}»… ${n} / ${total}`), bareName(file.name));
        const body = new Blob([epub], { type: "application/epub+zip" });
        return { name: epubName, body, title: await epubTitle(body) };
      } catch (err) {
        if (err.message !== "NO_TEXT") console.warn("PDF to EPUB failed, uploading the PDF", err);
        return { name: file.name, body: file, title: bareName(file.name) };
      }
    }
    return { name: file.name, body: file, title: (await epubTitle(file)) || bareName(file.name) };
  }

  // ⌘O and the old «Відкрити книжку» buttons: the same picker as «Додати книжку», so one book doesn't open by itself
  // either (Max 2026-12-17).
  function pickFile() {
    window.Library?.add();
  }

  // The library's "Додати книжку…": several files at once, uploaded one after another, no opening (one book neither:
  // the notice's «Відкрити» opens it).
  function pickFiles() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.accept = ACCEPT;
      input.onchange = () => resolve([...input.files]);
      input.oncancel = () => resolve([]);
      input.click();
    });
  }

  async function uploadAll(files) {
    sending++; // a PDF is made into an EPUB before it is sent
    try {
      return await uploadEach(files);
    } finally {
      sending--;
    }
  }
  async function uploadEach(files) {
    const notice = (text, busy) => typeof showNotice === "function" && showNotice(text, busy);
    const skipped = files.filter((f) => !BOOK_FILE.test(f.name)).map((f) => f.name);
    const books = files.filter((f) => BOOK_FILE.test(f.name));
    const failed = [];
    const done = []; // { path, title }
    for (const [i, file] of books.entries()) {
      const of = books.length > 1 ? ` (${i + 1} з ${books.length})` : "";
      notice(`Завантажую «${file.name}»${of}…`, true);
      try {
        const { name, body, title } = await asUpload(file, (t) => notice(`${t}${of}`, true));
        const res = await api("PUT", `/api/books/${encodeURIComponent(name)}`, body);
        done.push({ path: (await res.json()).path, title });
      } catch (err) {
        if (err.message === "login") return false;
        failed.push(`${file.name}: ${err.message}`);
      }
    }
    const added = done.length;
    // The book just added by its title, with a button to open it (Max, 2026-11-01).
    const parts = [
      added === 1 ? `Додано «${done[0].title}».` : added ? `Додано книжок: ${added}.` : "",
      failed.length ? `Не вдалося: ${failed.join("; ")}.` : "",
      skipped.length ? `Пропущено (підтримуються EPUB, PDF і MOBI): ${skipped.join(", ")}.` : "",
    ].filter(Boolean);
    if (parts.length) notice(parts.join(" "), false);
    const text = document.querySelector("#notice .notice-text");
    if (added && text) {
      const open = document.createElement("button");
      open.className = "link notice-link";
      open.textContent = "Відкрити";
      open.onclick = () => {
        document.getElementById("notice").classList.add("hidden");
        openServerBook(done[done.length - 1].path);
      };
      document.getElementById("notice").append(open);
    }
    return added > 0;
  }

  // Books for the road (Max, 2026-11-08: «офлайн режим»). With the library just loaded online, the books being
  // read now are fetched onto the device too, so they open without a network even when the last pages were read
  // on another device. And the copies kept here stay bounded: books gone from the library are dropped, and of
  // the rest only the most recently opened stay, within KEEP_BOOKS and KEEP_BYTES (storage hygiene, 2026-11-06).
  const PREFETCH = 3; // books in progress fetched ahead
  const PREFETCH_MAX_BYTES = 40 * 1024 * 1024; // a bigger file is kept only once it is opened
  const KEEP_BOOKS = 20;
  const KEEP_BYTES = 300 * 1024 * 1024;
  // Books saved by hand («Зберегти на телефон» in a book's menu until 2026-12-02; now a tap on the cover opens the
  // book and keeps it, openServerBook): kept ahead of the recent ones and within the same limits, until the book is
  // finished, set aside or gone from the library.
  const pinnedList = async () => (await kvGet("pinned")) || [];
  let keeping = false;
  async function keepOnDevice(lib, onDevice) {
    if (keeping || !(await dbReady)) return;
    keeping = true;
    try {
      // A free book taken from the shelf is in both lists.
      const all = [...new Map([...(lib.free || []), ...(lib.books || [])].map((b) => [b.path, b])).values()];
      const recent = all.filter((b) => b.openedAt).sort((a, b) => b.openedAt - a.openedAt);
      const byPath = new Map(all.map((b) => [b.path, b]));
      const pinned = (await pinnedList()).filter((p) => byPath.has(p) && !byPath.get(p).finished && !byPath.get(p).abandoned && !byPath.get(p).aside);
      await kvSet("pinned", pinned);
      // What stays: the last book always, then the ones saved by hand, then the most recently opened while within the limits.
      const keep = new Set();
      let bytes = 0;
      for (const b of [...pinned.map((p) => byPath.get(p)), ...recent]) {
        if (keep.has(b.path)) continue;
        if (keep.size >= KEEP_BOOKS || (keep.size && bytes + (b.size || 0) > KEEP_BYTES)) break;
        keep.add(b.path);
        bytes += b.size || 0;
      }
      const lastBook = (await localSettings())?.lastBook || lib.lastBook;
      if (all.some((b) => b.path === lastBook)) keep.add(lastBook);
      for (const key of onDevice) {
        const path = String(key).replace(/#reflow@.*$/, "");
        if (!keep.has(path)) await idb("books", "readwrite", (s) => s.delete(key)).catch(() => {});
      }
      // Books in progress not yet here, newest first. Not on a connection that asks to save data.
      const conn = navigator.connection;
      if (conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType || "")) return;
      const wanted = recent
        .filter((b) => b.started && !b.finished && !b.abandoned && !b.aside && /^(epub|pdf)$/.test(b.ext) && keep.has(b.path) && (b.size || 0) <= PREFETCH_MAX_BYTES)
        .slice(0, PREFETCH)
        .filter((b) => !onDevice.has(b.path));
      for (const b of wanted) {
        // keep=1: only the file, without marking the book as opened (server/index.js /api/book).
        const res = await fetch(`/api/book?path=${encodeURIComponent(b.path)}&keep=1`, { credentials: "same-origin" });
        if (!res.ok || !/epub|pdf|octet/.test(res.headers.get("Content-Type") || "")) continue;
        const data = await res.arrayBuffer();
        await idb("books", "readwrite", (s) => s.put({ data, savedAt: Date.now(), etag: res.headers.get("ETag") || "" }, b.path)).catch(() => {});
      }
      // Asked once the device holds books: browsers may otherwise clear them when space runs low. Chrome and Safari
      // decide silently; Firefox would ask with a prompt, so not there.
      if (!/Firefox/.test(navigator.userAgent)) navigator.storage?.persist?.().catch(() => {});
    } catch (err) {
      if (!isNetworkError(err)) console.warn("keep books", err);
    } finally {
      keeping = false;
    }
  }

  window.reader = {
    chooseBook: () => pickFile(),
    // Drag & drop and the file picker hand over a File; library entries hand over a name.
    pathForFile: (file) => file,
    openPath: (target) => (target instanceof File ? uploadAll([target]) : openServerBook(target)),
    // progress: { pct, chapter } when the reader knows them, for the home screen.
    // movedAt: when the reader last moved by hand; 0 = not since the book opened, so the place is not news and never
    // goes over another device's newer one (`still`). A PDF gives none.
    savePosition: (bookPath, cfi, progress, movedAt) => {
      const still = movedAt === 0;
      if (movedAt === undefined || Date.now() - movedAt < 2000) window.ReadingTime?.poke(); // a page turned
      const at = movedAt || Date.now();
      // A place read and still waiting for the server keeps its time: a resize after it only corrects the line.
      const stamped = (was) => ({ cfi, ...progress, ...(still && was?.at && !was.still ? { at: was.at } : { at, ...(still ? { still } : {}) }) });
      pendingPositions.set(bookPath, stamped(pendingPositions.get(bookPath)));
      // The iPhone widget's place (home.js `widgetSync`); a re-flowed PDF keeps its place under «<path>#reflow».
      if (progress) window.dispatchEvent(new CustomEvent("chytai:position", { detail: { ...progress, path: bookPath.replace(/#reflow$/, "") } }));
      editQueued((positions) => void (positions[bookPath] = stamped(positions[bookPath])));
      clearTimeout(positionTimer);
      positionTimer = setTimeout(() => flushPositions(false), 600);
    },
    reflowGet: async (bookPath, version) => {
      const key = `${bookPath}#reflow@${version}`;
      try {
        const res = await api("GET", `/api/reflow?path=${encodeURIComponent(bookPath)}&version=${encodeURIComponent(version)}`);
        if (res.status === 204) return null;
        const data = await res.arrayBuffer();
        idb("books", "readwrite", (s) => s.put({ data, savedAt: Date.now() }, key)).catch(() => {});
        return data;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        return (await idb("books", "readonly", (s) => s.get(key)).catch(() => null))?.data || null;
      }
    },
    reflowPut: (bookPath, version, data) => {
      idb("books", "readwrite", (s) => s.put({ data, savedAt: Date.now() }, `${bookPath}#reflow@${version}`)).catch(() => {});
      return api("PUT", `/api/reflow?path=${encodeURIComponent(bookPath)}&version=${encodeURIComponent(version)}`, new Blob([data])).catch(() => {});
    },
    libraryList: async () => {
      const onDevice = new Set((await idb("books", "readonly", (s) => s.getAllKeys()).catch(() => [])) || []);
      let late = false;
      const asked = (async () => {
        await sync();
        const lib = await (await api("GET", "/api/library")).json();
        kvSet("library", lib);
        life.setBooks((lib.books || []).length);
        afterLoad(() => setTimeout(() => keepOnDevice(lib, onDevice), 4000));
        // Answered after the page went on with the device's copy: the home screen asks again (home.js).
        if (late) window.dispatchEvent(new Event("chytai:fresh"));
        return lib;
      })();
      asked.catch(() => {});
      try {
        const lib = (await kvGet("library")) ? await inTime(asked).catch((err) => ((late = err.message === "slow"), Promise.reject(err))) : await asked;
        return { ...lib, books: lib.books.map((b) => ({ ...b, onDevice: onDevice.has(b.path) })), free: (lib.free || []).map((b) => ({ ...b, onDevice: onDevice.has(b.path) })) };
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        const lib = await kvGet("library");
        if (!lib) throw new Error("Немає з'єднання, а бібліотека ще не збережена на пристрої.");
        // Offline the books kept here open; the others are shown, but greyed out.
        const s = (await localSettings()) || {};
        return {
          ...lib,
          lastBook: s.lastBook || lib.lastBook,
          books: lib.books.map((b) => ({ ...b, onDevice: onDevice.has(b.path), unavailable: !b.paper && !onDevice.has(b.path), started: b.started || (!b.aside && (!!s.positions?.[b.path] || !!s.positions?.[`${b.path}#reflow`])) })),
          free: (lib.free || []).map((b) => ({ ...b, onDevice: onDevice.has(b.path), unavailable: !onDevice.has(b.path) })),
        };
      }
    },
    libraryAddFolder: async () => {
      const files = await pickFiles();
      return files.length ? uploadAll(files) : false;
    },
    // Managing the shared library (family only; the server refuses guests).
    // «Хочу прочитати» (GET /api/want): the site's want shelf with where to get each book; null offline.
    // The top parts keep their last answers on the device and their changes in the queue (`viewed`, `write` above).
    // «Хочу прочитати» (GET /api/want): the site's want shelf with where to get each book; null when there is none.
    // «Спільнота» (GET /api/community): other readers' «Читаю» on the site, without one's own books; null offline.
    // How many books are on one's shelf on the site (the empty start screen, home.js startHtml); null offline.
    siteShelf: () => viewed("/api/site-shelf").catch(() => null),
    community: () => viewed("/api/community").catch(() => null),
    want: (again) => viewed("/api/want", `/api/want${again ? "?again=1" : ""}`).catch(() => null),
    // The kept answer of a top part at once, no server (the home's blocks draw it while the server is asked; Max
    // 2026-12-13: «Хочу прочитати» came only seconds after the home). undefined = none kept here.
    kept: (url) => (CORE.test(url) ? kvGet(`view:${url}`).catch(() => undefined) : Promise.resolve(undefined)),
    // «Домашня бібліотека» (shelves.js, server/shelves.js): one's own library and friends' ones added by their links.
    shelves: () => viewed("/api/shelves"),
    shelfNew: () => ok(api("POST", "/api/shelves", {})),
    // about, add, drop (places; `dropBooks` the same books, which the server goes by).
    shelfChange: (id, change) => {
      const one = `/api/shelves/${encodeURIComponent(id)}`;
      const shelf = (d) => d.shelf || d;
      const apply = (s) => {
        const dropped = new Set((change.dropBooks || []).map(shKey));
        if (change.about != null) s.about = change.about;
        if (dropped.size) s.books = (s.books || []).filter((b) => !dropped.has(shKey(b)));
        if (Array.isArray(change.add)) {
          const have = new Set((s.books || []).map(shKey));
          const fresh = [];
          for (const b of change.add) if (b?.t && !have.has(shKey(b))) have.add(shKey(b)), fresh.push({ t: b.t, a: b.a || "", h: b.h || "", c: b.c || "" });
          s.books = [...fresh, ...(s.books || [])];
        }
        return (s.books || []).length;
      };
      return write("PATCH", one, change, async (r) => {
        const n = await editView(one, (d) => apply(shelf(d)));
        // «Домашня бібліотека» (2026-11-30): «Мої книжки» draws the library from the list's `lib`.
        await editView("/api/shelves", (d) => {
          if (d.lib?.id === id) apply(d.lib);
          const x = d.mine?.find((y) => y.id === id);
          if (x) x.n = r?.n ?? n ?? d.lib?.books?.length ?? x.n;
          if (!x && d.lib?.id !== id) return false;
        });
        return r || { ok: true, n, added: change.add?.length || 0, queued: true };
      });
    },
    shelfShare: (id, fresh = false) => ok(api("POST", `/api/shelves/${encodeURIComponent(id)}/share`, { fresh })),
    shelfKick: (id, who) => ok(api("DELETE", `/api/shelves/${encodeURIComponent(id)}/seen/${encodeURIComponent(who)}`)),
    shelfRead: (photoOrText) => ok(api("POST", "/api/shelves-read", photoOrText instanceof Blob ? photoOrText : { text: photoOrText })),
    // «Папки» in «Мої книжки» (folders.js): the answer's folders are the account's settings now, so the kept copy takes them.
    folders: async (body) => {
      const r = await ok(api("POST", "/api/folders", body));
      if (r.folders !== undefined && cachedSettings) (cachedSettings = { ...cachedSettings, folders: r.folders }), kvSet("settings", cachedSettings);
      return r;
    },
    shelfByKey: (key) => ok(api("GET", `/api/shelf/${encodeURIComponent(key)}`)),
    shelfFollow: (key) => ok(api("POST", `/api/shelf/${encodeURIComponent(key)}/follow`)),
    shelfOf: (o, id) => viewed(`/api/shelves/of/${encodeURIComponent(o)}/${encodeURIComponent(id)}`),
    shelfUnfollow: (o, id) => ok(api("DELETE", `/api/shelves/of/${encodeURIComponent(o)}/${encodeURIComponent(id)}`)),
    // The library branches one may pick for «Бібліотеки» in «Хочу прочитати»; null when there is none.
    wantLibraries: () => viewed("/api/want/libraries").catch(() => null),
    // «Статистика» (GET /api/journey): explanations, notes and finished books by book and by month; null when there is none.
    journey: () => viewed("/api/journey").catch(() => null),
    // «Щоденник» (diary.js): every entry; a new or changed one and a deleted one work offline (the page makes the id).
    diary: () => viewed("/api/diary"),
    diaryPut: (e) =>
      write("PUT", `/api/diary/${encodeURIComponent(e.id)}`, e, async (r) => {
        const kept = r?.entry || e;
        await editView("/api/diary", (d) => {
          d.entries ??= [];
          const i = d.entries.findIndex((x) => x.id === kept.id);
          if (i < 0) d.entries.push(kept);
          else d.entries[i] = kept;
        });
        return r || { ok: true, entry: kept, queued: true };
      }),
    diaryDelete: (id) =>
      write("DELETE", `/api/diary/${encodeURIComponent(id)}`, undefined, async (r) => {
        await editView("/api/diary", (d) => void (d.entries = (d.entries || []).filter((x) => x.id !== id)));
        return r || { ok: true, queued: true };
      }),
    // «Що нового» (GET /api/news): the reader's lines of the site's «Що нового», newest first; null when there is none.
    news: () => viewed("/api/news").catch(() => null),
    // «Нотатки» (scratch.js, server/scratch.js): topics with thoughts and books; an error's words come as the Error's.
    scratchList: () => viewed(SCR),
    scratchTopics: async () => {
      try {
        return await viewed("/api/scratch/topics");
      } catch (err) {
        const list = isNetworkError(err) && (await kvGet(`view:${SCR}`));
        if (!list) throw err;
        return { topics: scrTopics(list.items) };
      }
    },
    // A new topic offline waits as «Розберемо, коли буде мережа» (`queued`); the server asks Opus once it comes.
    scratchAdd: (entry) => {
      const id = localId();
      return write("POST", SCR, entry, async (r) => {
        if (r) return scrPut(r.item);
        const now = Date.now();
        const m = entry.mention;
        const item = {
          id, text: String(entry.text || "").trim().slice(0, 1000), photo: false, voice: !!entry.voice, at: now, state: "new", status: "wait", queued: true, ask: [], thoughts: [],
          ...(entry.book ? { mine: [entry.book], added: { [entry.book]: now } } : {}),
          ...(m ? { ai: { books: [{ title: m.title, author: m.author || "", title_uk: m.title, author_uk: m.author || "", href: m.href || "", cover: m.cover || "", wanted: now, mention: m.from || true }] } } : {}),
        };
        await scrPut(item);
        return { item };
      }, { local: id });
    },
    scratchAsk: (id, body) => write("POST", `/api/scratch/${encodeURIComponent(id)}/ask`, body, null).then((r) => (scrPut(r.item), r)),
    // A thought offline waits for its answer; the topic is asked again once it is sent.
    scratchThink: (id, body) => {
      const tid = localId();
      return write("POST", `/api/scratch/${encodeURIComponent(id)}/thought`, body, async (r) => {
        if (r) return scrPut(r.item);
        const item = await scrEdit(id, (it) => (it.thoughts = [...(it.thoughts || []), { id: tid, text: String(body.text || "").trim().slice(0, 1000), at: Date.now(), voice: !!body.voice, queued: true }]));
        return { item };
      }, { thought: tid });
    },
    scratchUnthink: async (id, tid) => {
      if (String(tid).startsWith("local-")) {
        await unqueueCalls((c) => c.thought === tid);
        return { item: await scrEdit(id, (it) => (it.thoughts = (it.thoughts || []).filter((t) => t.id !== tid))) };
      }
      return write("DELETE", `/api/scratch/${encodeURIComponent(id)}/thought/${encodeURIComponent(tid)}`, undefined, async (r) => {
        if (r) return scrPut(r.item);
        return { item: await scrEdit(id, (it) => (it.thoughts = (it.thoughts || []).filter((t) => t.id !== tid))) };
      });
    },
    // body: { mention, on } | { book, on } | { wanted: i, on, title } | { no: i, title } | { state }.
    scratchPatch: (id, body) =>
      write("PATCH", `/api/scratch/${encodeURIComponent(id)}`, body, async (r) => {
        if (r) return scrPut(r.item);
        return { item: await scrEdit(id, (it) => scrPatch(it, body)) };
      }),
    scratchDelete: async (id) => {
      const drop = () => editView(SCR, (d) => void (d.items = (d.items || []).filter((x) => x.id !== id)));
      if (String(id).startsWith("local-")) return await unqueueCalls((c) => c.local === id || c.url.includes(id)), await drop(), { ok: true };
      return write("DELETE", `/api/scratch/${encodeURIComponent(id)}`, undefined, async (r) => (await drop(), r || { ok: true, queued: true }));
    },
    // «Згадані книжки» (mentions.js, server/mentions.js): a book's or every book's list, a chapter's titles, a title's
    // card (the catalog's book, where to get it), «Хочу прочитати» on the site, «Прибрати зі згаданих».
    mentions: (book) => viewed(`/api/mentions${book ? `?book=${encodeURIComponent(book)}` : ""}`),
    mentionsText: (book, href, c) => viewed(`/api/mentions/text?${new URLSearchParams({ book, href, c: c || "" })}`),
    mentionWhere: (book, id) => viewed(`/api/mentions/where?${new URLSearchParams({ book, id })}`),
    mentionCard: (m) => viewed(`/api/mentions/card?${new URLSearchParams({ title: m.title, author: m.author || "", orig: m.orig || "", ...(m.href ? { href: m.href } : {}), ...(m.free ? { free: m.free } : {}) })}`),
    // «Хочу прочитати» on the site, or off it (`off`); offline it waits in the queue ({ queued }).
    mentionWant: (href, off = false) =>
      write("POST", "/api/mentions/want", { href, off }, async (r) => {
        if (off) await editView("/api/want", (d) => void (d.books = (d.books || []).filter((x) => x.href !== href)));
        return r || { ok: true, queued: true };
      }),
    mentionWantNew: (title, author, orig) => ok(api("POST", "/api/mentions/wantnew", { title, author, orig })),
    mentionWantNewOff: (title, author) => ok(api("DELETE", `/api/mentions/wantnew?${new URLSearchParams({ title, author })}`)),
    // By the list's id, or by title and author (a title tapped in the book: kept as gone when not kept yet).
    mentionDrop: (book, id, title = "", author = "") =>
      write("DELETE", `/api/mentions?${new URLSearchParams(id ? { book, id } : { book, title, author })}`, undefined, async (r) => {
        const off = (d) => {
          const list = d.books?.[book];
          if (!list) return false;
          d.books[book] = list.filter((e) => (id ? e.id !== id : !(e.title === title && (e.author || "") === author)));
          if (!id && title) ((d.gone ||= {})[book] ||= []).push({ title, author });
        };
        await editView("/api/mentions", off);
        await editView(`/api/mentions?book=${encodeURIComponent(book)}`, off);
        return r || { ok: true, queued: true };
      }),
    // One book's notes and explanations, in short (GET /api/notes/book).
    bookNotes: (name) => viewed(`/api/notes/book?path=${encodeURIComponent(name)}`),
    // «Адмінка» (owner only): the whole reader's stats (GET /api/admin), null when it fails; switching one account off.
    admin: () => api("GET", "/api/admin").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    adminOff: (id, off) => api("POST", "/api/admin/off", { id, off }).then((r) => r.json()).catch(() => null),
    libraryDeleteBook: async (name) => {
      await api("DELETE", `/api/books/${encodeURIComponent(name)}`);
      idb("books", "readwrite", (s) => s.delete(name)).catch(() => {});
      const s = (await localSettings()) || {};
      if (s.lastBook === name) patchLocalSettings({ lastBook: null });
    },
    // An old PDF of your own becomes an EPUB: the text version already made for reading it «як книжку», or made now.
    libraryPdfToEpub: async (name, progress) => {
      await sync();
      while (!window.PdfView) await new Promise((r) => setTimeout(r, 50));
      const version = window.PdfView.REFLOW_VERSION;
      let epub = await window.reader.reflowGet(name, version);
      if (!epub) {
        const pdf = await (await api("GET", `/api/book?path=${encodeURIComponent(name)}`)).arrayBuffer();
        epub = await window.PdfView.reflow(pdf, progress, bareName(name));
      }
      const { path } = await (await api("POST", `/api/books/${encodeURIComponent(name)}/epub`, new Blob([epub]))).json();
      idb("books", "readwrite", (s) => s.delete(name)).catch(() => {});
      const s = (await localSettings()) || {};
      if (s.lastBook === name) patchLocalSettings({ lastBook: path });
      const look = deviceLook(); // the server moves the book's font size to the EPUB; so does the device
      if (look?.fontSizes?.[name] !== undefined) saveLook({ ...look, fontSizes: { ...look.fontSizes, [path]: look.fontSizes[name] } });
      return path;
    },
    libraryTrash: () => api("GET", "/api/trash").then((r) => r.json()),
    libraryForgetBook: (name) => api("POST", "/api/trash/forget", { path: name }),
    libraryRestoreBook: (name) => api("POST", "/api/trash/restore", { path: name }).then((r) => r.json()),
    libraryUpdateBook: (name, patch) => api("PATCH", `/api/books/${encodeURIComponent(name)}`, patch).then((r) => r.json()),
    // A book's own cover (a JPEG the page made) or, with null, the file's cover again.
    coverFind: async (title, author) => (await api("GET", `/api/cover/find?${new URLSearchParams({ title, author })}`)).json(),
    coverPick: async (name, url) => (await api("POST", "/api/cover/pick", { path: name, url })).json(),
    librarySetCover: (name, blob) => api(blob ? "PUT" : "DELETE", `/api/cover?path=${encodeURIComponent(name)}`, blob || undefined).then((r) => r.json()),
    getSettings: async () => {
      let settings;
      const asked = (async () => {
        await sync();
        const fresh = await (await api("GET", "/api/settings")).json();
        await setMe(fresh.me);
        // Places read here since the request went out (it may have answered late) are newer than the server's.
        const waiting = (await kvGet("positions")) || {};
        for (const [p, pos] of Object.entries(waiting)) (fresh.positions ??= {})[p] = typeof pos === "string" ? pos : pos.cfi;
        cachedSettings = fresh;
        kvSet("settings", fresh);
        return fresh;
      })();
      asked.catch(() => {});
      try {
        settings = (await localSettings()) ? await inTime(asked) : await asked;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        settings = await localSettings();
        if (!settings) throw new Error("Немає з'єднання з сервером, а на цьому пристрої ще нічого не збережено.");
      }
      settings = withLook(settings);
      // Electron reopens the last book after the window loads; here the bridge does it.
      if (!firstLoadDone) {
        firstLoadDone = true;
        if (settings.guest) enterGuestMode(settings);
        // Model, language, the demo book and the stats are the owner's (Max); other accounts read with his choice.
        document.body.classList.toggle("not-owner", !settings.guest && !settings.owner);
        // Only once the page is fully laid out: opened during the initial load, epub.js measured
        // the reading area before it had a size and rendered a 0x0 chapter (white screen in the
        // iPhone app, where the first load is slower than in Safari).
        // The family starts on the home screen (home.js); a guest has one book and goes straight to it.
        if (settings.guest && settings.lastBook) afterLoad(() => openServerBook(settings.lastBook));
        // «Читати» on a book's page at chytai.org.ua opens /?open=<file name> here.
        const open = !settings.guest && new URLSearchParams(location.search).get("open");
        if (open) {
          history.replaceState(null, "", "/");
          afterLoad(() => openServerBook(open));
        } else if (!settings.guest && life.restore()) {
          // The phone unloaded the page while this book was open: back to it, at its saved place (life above).
          const again = life.restore();
          reopen = new Promise((resolve) => {
            // A book that takes long (no copy here, a slow network) gives the home screen back meanwhile.
            setTimeout(() => resolve(false), 10000);
            afterLoad(() => openServerBook(again).then(() => resolve(lastOpened === again), () => resolve(false)));
          });
          reopen.then((ok) => !ok && unveil());
        }
        if (!reopen) unveil();
      }
      return settings;
    },
    setSettings: async (patch) => {
      changeLook(patch);
      try {
        await sync();
        const settings = await (await api("PATCH", "/api/settings", patch)).json();
        cachedSettings = settings;
        kvSet("settings", settings);
        return withLook(settings);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        const { apiKey, ...rest } = patch; // a key is never kept on the device
        await enqueue({ type: "settings", patch: rest });
        return withLook(await patchLocalSettings(rest));
      }
    },
    // Kept explanations of a book (server only: without a connection they simply aren't kept this time).
    placeJump: (j) => void fetch("/api/place-jump", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(j), credentials: "same-origin", keepalive: true }).catch(() => {}),
    chatsList: async (bookPath) => (await (await api("GET", `/api/chats?path=${encodeURIComponent(bookPath)}`)).json()).chats || [],
    chatSave: (bookPath, chat) => api("PUT", `/api/chats/${encodeURIComponent(chat.id)}`, { ...chat, path: bookPath }),
    chatDelete: (bookPath, id) => api("DELETE", `/api/chats/${encodeURIComponent(id)}?path=${encodeURIComponent(bookPath)}`),
    chatsClear: (bookPath) => api("DELETE", `/api/chats?path=${encodeURIComponent(bookPath)}`),
    // The device's copies, to draw at once while the server's list is on its way (2026-12-28: a book's notes waited
    // for the server each time); null = none here.
    notesKept: async (bookPath) => (cachedSettings?.guest ? null : (await kvGet(`notes:${bookPath}`)) || null),
    paperChatsKept: async (name) => (cachedSettings?.guest ? null : (await kvGet(`view:${paperChatsUrl(name)}`))?.chats || null),
    notesList: async (bookPath) => {
      try {
        await sync();
        const { notes } = await (await api("GET", `/api/notes?path=${encodeURIComponent(bookPath)}`)).json();
        kvSet(`notes:${bookPath}`, notes);
        return notes;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        return (await kvGet(`notes:${bookPath}`)) || [];
      }
    },
    notesAdd: async (bookPath, note) => {
      try {
        await sync();
        const { note: saved } = await (await api("POST", "/api/notes", { ...note, path: bookPath })).json();
        await cacheNotes(bookPath, (list) => (list.some((n) => n.id === saved.id) ? list : [...list, saved]));
        return saved;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        const list = (await kvGet(`notes:${bookPath}`)) || [];
        const existing = list.find((n) => n.cfi === note.cfi);
        if (existing) return existing;
        const local = { ...note, id: `local-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, posKey: note.posKey || bookPath, comment: "", createdAt: Date.now() };
        await kvSet(`notes:${bookPath}`, [...list, local]);
        await enqueue({ type: "noteAdd", path: bookPath, note: local });
        return local;
      }
    },
    notesUpdate: async (bookPath, id, patch) => {
      id = serverNoteId(id);
      await cacheNotes(bookPath, (list) => list.map((n) => (n.id === id ? { ...n, ...patch } : n)));
      try {
        await sync();
        return await api("PATCH", `/api/notes/${encodeURIComponent(id)}?path=${encodeURIComponent(bookPath)}`, patch);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        if (id.startsWith("local-")) {
          // Not on the server yet: the comment travels with the note itself.
          const [keys, items] = await Promise.all([idb("queue", "readonly", (s) => s.getAllKeys()), idb("queue", "readonly", (s) => s.getAll())]);
          const i = (items || []).findIndex((it) => it.note?.id === id);
          if (i >= 0) return idb("queue", "readwrite", (s) => s.put({ ...items[i], note: { ...items[i].note, ...patch } }, keys[i]));
        }
        return enqueue({ type: "noteUpdate", path: bookPath, id, patch });
      }
    },
    notesDelete: async (bookPath, id) => {
      id = serverNoteId(id);
      await cacheNotes(bookPath, (list) => list.filter((n) => n.id !== id));
      if (id.startsWith("local-")) return unqueueNote(id);
      try {
        await sync();
        return await api("DELETE", `/api/notes/${encodeURIComponent(id)}?path=${encodeURIComponent(bookPath)}`);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        return enqueue({ type: "noteDelete", path: bookPath, id });
      }
    },
    // ---------- Home screen ----------
    coverUrl: (b) => (b.paper && !b.coverAt ? b.coverSrc || null : b.ext === "epub" || b.coverAt ? `/api/cover?path=${encodeURIComponent(b.path)}&v=${b.mtime || 0}-${b.coverAt || 0}-s` : null),
    librarySetAside: async (name) => {
      await api("POST", "/api/library/aside", { path: name });
      const s = (await localSettings()) || {};
      if (s.lastBook === name) patchLocalSettings({ lastBook: null });
    },
    // «Про книжку»: the site's short summary, kept on the device. `cachedOnly` reads the device copy alone;
    // without it the network is asked first and the device copy is the fallback (null when there is none).
    bookAbout: async (b, cachedOnly = false) => {
      const key = `about:${b.path}`;
      const kept = await kvGet(key);
      if (cachedOnly) return kept || null;
      try {
        const q = new URLSearchParams({ title: b.title, author: (b.authors || []).join(", ") });
        const data = await (await api("GET", `/api/about?${q}`)).json();
        kvSet(key, { ...data, at: Date.now() });
        return data;
      } catch {
        return kept || null;
      }
    },
    // The guide of «Про книжку» (server/bookguide.js), kept on the device.
    bookGuide: async (b, cachedOnly = false) => {
      const key = `guide:${b.path}`;
      const kept = await kvGet(key);
      if (cachedOnly) return kept || null;
      try {
        const q = new URLSearchParams({ book: b.path, title: b.title || "", author: (b.authors || []).join(", ") });
        const data = await (await api("GET", `/api/guide?${q}`)).json();
        if (data.before) kvSet(key, { before: data.before, pages: data.pages });
        return data;
      } catch {
        return kept || null;
      }
    },
    // «Покажчик», «Ще почитати» and the passages others asked about (readers.js): up to the reader's place (`at`, the
    // page's CFI; a paper book's page). The last answer is kept for offline.
    readers: async (name, { at = "", page = 0 } = {}) => {
      const key = `readers:${name}`;
      try {
        const q = new URLSearchParams({ book: name, ...(at ? { at } : {}), ...(page ? { page } : {}) });
        const data = await (await api("GET", `/api/readers?${q}`)).json();
        kvSet(key, data);
        return data;
      } catch {
        return (await kvGet(key)) || null;
      }
    },
    // «Імена й поняття · Підготувати» of a paper book: { known } or { capped }.
    readersPrepare: async (name) => (await api("POST", "/api/readers/prepare", { book: name })).json(),
    uploadFiles: (files) => uploadAll(files),
    libraryTake: (name) => api("POST", "/api/library/take", { path: name }),
    // Paper books (paper.js, server/paper.js).
    paperAdd: async (info) => (await api("POST", "/api/paper", info)).json(),
    paperUpdate: async (name, patch) => (await api("PATCH", `/api/paper/${encodeURIComponent(name)}`, patch)).json(),
    // The panel's search in notes and talks with Claude; null offline (only the titles are searched then).
    searchMine: async (q) => {
      try {
        return (await (await api("GET", `/api/search?q=${encodeURIComponent(q)}`)).json()).hits;
      } catch (err) {
        if (isNetworkError(err)) return null;
        throw err;
      }
    },
    paperChats: async (name) => {
      const data = await ok(api("GET", paperChatsUrl(name)));
      keepView(paperChatsUrl(name), data).catch(() => {});
      return data.chats;
    },
    paperChatSave: (name, chat) => api("PUT", `/api/paper/${encodeURIComponent(name)}/chats/${encodeURIComponent(chat.id)}`, chat),
    paperChatDelete: (name, id) => {
      editView(paperChatsUrl(name), (d) => void (d.chats = d.chats.filter((c) => c.id !== id)));
      return api("DELETE", `${paperChatsUrl(name)}/${encodeURIComponent(id)}`);
    },
    paperTidy: async (name, text) => (await (await api("POST", `/api/paper/${encodeURIComponent(name)}/tidy`, { text })).json()).text || text,
    tidy: async (title, author, text) => (await (await api("POST", "/api/tidy", { title, author, text })).json()).text || text,
    // One selected word's meaning in a second (server/word.js): { text } or { error }.
    word: async (body) => (await api("POST", "/api/word", body)).json(),
    paperSuggest: async (name) => (await (await api("POST", `/api/paper/${encodeURIComponent(name)}/suggest`, {})).json()).questions?.[0] || "",
    paperSeen: (name) => api("POST", `/api/paper/${encodeURIComponent(name)}/seen`, {}).catch(() => {}),
    // `learn`: a paper book's name; its page then goes into what the reader has read (a page photo without a question).
    paperScan: async (kind, blob, learn = "") => (await api("POST", `/api/paper/scan?${new URLSearchParams({ kind, ...(learn ? { learn } : {}) })}`, blob)).json(),
    // One word marked on a photo, a piece of it: { word, text }, or {} when more than a word is marked.
    paperWord: async (name, blob) => (await api("POST", `/api/paper/scan?${new URLSearchParams({ kind: "word", book: name })}`, blob)).json(),
    // The same for a note: `onPart(text so far)` while the photo is read, then the whole answer.
    paperScanLive: async (kind, blob, onPart) => {
      const res = await api("POST", `/api/paper/scan?${new URLSearchParams({ kind, stream: "1" })}`, blob);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let out = null;
      const take = (line) => {
        const m = line.trim() && JSON.parse(line);
        if (!m) return;
        if (m.error) throw new Error(m.error);
        if (m.part !== undefined) onPart(m.part);
        else out = m;
      };
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (buf + decoder.decode(value, { stream: true })).split("\n");
        buf = lines.pop();
        lines.forEach(take);
      }
      take(buf);
      if (!out) throw new TypeError("network: the answer was cut off");
      return out;
    },
    // «Про книжку» of a paper book before it is added (the cover's card): { before } / { building } / { none }.
    // `book`: a free-shelf file, whose own guide it is (the one its «Про книжку» shows once it is open).
    paperGuide: async (title, author, book = "") => (await api("GET", `/api/guide?${new URLSearchParams({ ...(book ? { book } : { paper: "1" }), title, author: author || "" })}`)).json(),
    // The search page with nothing typed: every note, the newest first (a part kept on the device).
    searchNotes: () => viewed("/api/search/notes"),
    // «За змістом»: { hits } or { capped }.
    searchMeaning: async (q, books) => (await api("POST", "/api/search/meaning", { q, books })).json(),
    catalogFind: async (q) => (await api("GET", `/api/find?${new URLSearchParams({ q })}`)).json(),
    libraryAbandoned: (name, on) => api("POST", "/api/library/abandoned", { path: name, on }),
    libraryFinished: (name, done, auto) => api("POST", "/api/library/finished", { path: name, done, ...(auto ? { auto: true } : {}) }),
    // The card «Прочитано» (renderer.js done): stars or a few words onto the site's shelf; { site } or { error }.
    librarySite: async (name) => (await api("GET", `/api/library/site?path=${encodeURIComponent(name)}`)).json(),
    libraryReview: async (name, body) => (await api("POST", "/api/library/review", { path: name, ...body })).json(),
    explain: async (id, request) => {
      const controller = new AbortController();
      streams.set(id, controller);
      const send = (payload) => emit("ai:event", id, payload);
      if (window.AiConsent && !(await window.AiConsent.ensure())) return streams.delete(id), send({ type: "error", message: "Пояснення від Claude вимкнені. Увімкнути можна в налаштуваннях." });
      const started = Date.now();
      let got = false;
      try {
        for (let attempt = 0; ; attempt++) {
          try {
            const res = await api("POST", "/api/explain", { request }, { signal: controller.signal });
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buf = "";
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += decoder.decode(value, { stream: true });
              let nl;
              while ((nl = buf.indexOf("\n")) >= 0) {
                const line = buf.slice(0, nl).trim();
                buf = buf.slice(nl + 1);
                if (line) (got = true), send(JSON.parse(line));
              }
            }
            if (buf.trim()) send(JSON.parse(buf));
            return;
          } catch (err) {
            if (controller.signal.aborted) return send({ type: "aborted" });
            if (err.message === "login") return;
            // A deploy restarts the server for about a minute and cuts what is under way (Max, 2026-11-04: a photo
            // question failed with «no internet» on a good connection). Ask again while nothing has come yet.
            const passing = isNetworkError(err) || [502, 503, 504].includes(err.status);
            if (passing && !got && navigator.onLine !== false && Date.now() - started < 100000) {
              await new Promise((r) => setTimeout(r, Math.min(2000 * 2 ** attempt, 15000)));
              if (controller.signal.aborted) return send({ type: "aborted" });
              continue;
            }
            const message = !passing ? err.message
              : navigator.onLine === false ? "Немає з'єднання з інтернетом. Книжку можна читати далі, а пояснення з'являться, коли мережа повернеться."
              : "Сервер не відповів. Спробуйте ще раз.";
            return send({ type: "error", message, retry: passing });
          }
        }
      } finally {
        streams.delete(id);
      }
    },
    abort: (id) => streams.get(id)?.abort(),
    onBookOpen: on("book:open"),
    reopened: () => reopen || Promise.resolve(false),
    unveil,
    onBookPlace: on("book:place"),
    onBookConverting: on("book:converting"),
    onBookError: on("book:error"),
    onAiEvent: on("ai:event"),
    onShowSettings: on("ui:settings"),
    onShowLibrary: on("ui:library"),
    onTogglePanel: on("ui:toggle-panel"),
    onFind: on("ui:find"),
    // «Видалити акаунт»: the site and the reader both forget the account, then this device does; the page goes to /login.
    deleteAccount: async () => {
      const res = await fetch("/api/account/delete", { method: "POST", credentials: "same-origin" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Не вдалося видалити акаунт. Спробуйте ще раз.");
      try {
        window.ReactNativeWebView?.postMessage(JSON.stringify({ type: "widget", book: null, cover: "" }));
        localStorage.clear();
        const dbs = (await indexedDB.databases?.()) || [];
        dbs.forEach((x) => x.name && indexedDB.deleteDatabase(x.name));
      } catch {}
    },
    logout: async () => {
      await Promise.race([forget(), new Promise((r) => setTimeout(r, 1500))]);
      const f = document.createElement("form");
      f.method = "post";
      f.action = "/logout";
      document.body.appendChild(f);
      f.submit();
    },
  };

  // Keyboard shortcuts the Electron menu used to provide.
  document.addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    const k = e.key.toLowerCase();
    if (k === "o") (e.preventDefault(), pickFile());
    // ⌘L stays the browser's address bar; only the Mac app uses it for Мої книжки (Max, 2026-11-02).
    else if (k === "l" && document.documentElement.classList.contains("mac-app")) (e.preventDefault(), emit("ui:library"));
    else if (k === "e") (e.preventDefault(), emit("ui:toggle-panel"));
    else if (k === ",") (e.preventDefault(), emit("ui:settings"));
    else if (k === "f") (e.preventDefault(), emit("ui:find", "open"));
    else if (k === "g") (e.preventDefault(), emit("ui:find", e.shiftKey ? "prev" : "next"));
  });

  // Demo: one book, no uploads, a daily cap on explanations; "Вийти" leads back to the login page.
  function enterGuestMode(settings) {
    document.body.classList.add("guest");
    const logout = document.getElementById("btn-logout");
    if (logout) (logout.textContent = "Вийти"), (logout.title = "Повернутися на сторінку входу");
    const { limit = 0, used = 0 } = settings.guestLimit || {};
    const left = Math.max(0, limit - used);
    setTimeout(() => {
      if (typeof showNotice !== "function") return;
      // A free book from the site, without an account.
      if (settings.free) {
        // The file is downloaded from the site's catalog; here, what an account adds (Max, 2026-10-26).
        showNotice("З акаунтом є пояснення від Claude і нотатки.", false);
        noticeLink(settings.free.signIn, "Створити акаунт");
        return;
      }
      showNotice(
        left
          ? `Демо-режим: одна книжка і до ${limit} пояснень на день (залишилось ${left}). Виділіть слово чи речення, щоб побачити, як це працює.`
          : "Демо-режим: пояснення на сьогодні закінчились. Книжку можна читати далі.",
        false,
      );
    }, 1200);
  }

  // The Mac app's «Відкрити» opens a file from the disk; on the web books come in through «Додати книжку».
  document.getElementById("btn-open")?.classList.add("hidden");

  // Links to the site sign in there too (Max 2026-12-10, variant А): a click on a chytai.org.ua link goes through a
  // one-time sign-in (the site's /from-reader/<ticket>, a minute, once; server/index.js siteLink). A browser follows
  // the reader's own /site?to=… (a redirect: a window opened after a fetch would meet the popup blocker). The phone
  // apps and the Mac app (2.1+, which sends /from-reader/ to the browser) ask for the link and leave by location;
  // the shell opens it in Safari / Chrome. A link a handler took already, a guest or an old Mac app: as before.
  const mac = navigator.userAgent.match(/ChytaiMac\/(\d+)\.(\d+)/);
  const OUT_APP = /ChytaiApp/.test(navigator.userAgent) || (mac && (+mac[1] > 2 || (+mac[1] === 2 && +mac[2] >= 1)));
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]");
    const site = cachedSettings?.site;
    if (!a || !site || cachedSettings.guest || e.defaultPrevented || e.button !== 0 || a.hasAttribute("download")) return;
    let url;
    try {
      url = new URL(a.href);
    } catch {
      return;
    }
    if (url.origin !== new URL(site).origin || /^\/(login|logout|reader-login|from-reader)/.test(url.pathname)) return;
    if (mac && !OUT_APP) return;
    if (!OUT_APP) {
      const was = a.getAttribute("href");
      a.setAttribute("href", `/site?to=${encodeURIComponent(url.href)}`);
      setTimeout(() => a.setAttribute("href", was));
      return;
    }
    e.preventDefault();
    fetch(`/api/site-link?to=${encodeURIComponent(url.href)}`, { credentials: "same-origin", signal: AbortSignal.timeout?.(4000) })
      .then((r) => r.json())
      .then((j) => j.url || url.href, () => url.href)
      .then((go) => (location.href = go));
  });
})();

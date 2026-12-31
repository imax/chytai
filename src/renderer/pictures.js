// Photos and pictures in a book (Max 2026-12-06, variants А + Б of canvas U9S8HcbgTR4MAZm8Z3wRPP, «Слово про будинок
// «Слово»»: an album of 72 photos at 50–80% of the page, captions typeset as headings, no zoom).
// А: a picture (an <img> of 200×150 px or more that is not inside a line of text) is as wide as the column and never
// taller than the screen; its caption (figcaption, a caption class, or «Фото. …» next to it) reads as a caption: the
// reader's sans, smaller, grey. Only attributes go on the book's own elements (data-pic, data-pic-box, data-pic-cap,
// a style variable): never a node, so places, notes and explanations keep their CFIs.
// A file that is only pictures (the cover, a title page, a full-page illustration; Max 2026-12-16, variant А of canvas
// WftM4sYu8ChSf6M5cxPBgk): each picture on a screen of its own, in the middle, as big as fits. No ⤢ on pictures
// (Max: «Без цих кнопок»); a tap opens one all the same.
// Б: a tap on a picture opens it over the book (#pv): dark, fitted to the screen, pinch or double tap to zoom, a swipe
// to the book's next or previous picture, down to close; «12 з 72», the caption in three lines with «Ще».
(() => {
  const $ = (s) => document.querySelector(s);
  const MIN_W = 200;
  const MIN_H = 150;
  const CAP_CLASS = /caption|capt\b|pidpys|podpys|pidpis|signature|legend|fig-?(text|title)|illustr/i;
  const CAP_WORDS = /^\s*(фото|фотокопія|світлина|рис\.|рисунок|мал\.|малюнок|іл\.|ілюстрація|документ|fig\.|figure|photo|plate)[\s.:]/i;
  const SANS = new URL("../../node_modules/@fontsource-variable/onest/wght.css", location.href).href;
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const cls = (el) => el?.getAttribute?.("class") || "";
  const imgs = (el) => el.getElementsByTagName("img");

  // An image that sits in a line of text (an icon, a letter) is not a picture. Text the book puts on another line with
  // a <br> is not its line: «<p><img/><br/>LORD RANDOLPH</p>» (Max's bot, 2026-12-30: Churchill's photos didn't open).
  const sideText = (img, way) => {
    for (let n = img[way]; n && n.localName !== "br"; n = n[way]) if (n.nodeType === 3 && n.textContent.trim()) return true;
    return false;
  };
  const inline = (img) => !img.parentElement || sideText(img, "previousSibling") || sideText(img, "nextSibling");
  // The caption in the picture's own paragraph, after that <br>: words for the viewer only, nothing to mark.
  function ownCaption(img) {
    let text = "";
    for (let n = img.nextSibling; n; n = n.nextSibling) text += n.localName === "br" ? " " : n.nodeType === 8 || n.localName === "img" ? "" : n.textContent;
    text = clean(text);
    return /^(p|div|figure|center)$/.test(img.parentElement?.localName) && imgs(img.parentElement).length === 1 && text.length <= 300 ? text : "";
  }
  // The block that holds only this picture (the book's <p> or <div> round it), if there is one.
  function boxOf(img) {
    let box = null;
    for (let p = img.parentElement; p && p.localName !== "body"; p = p.parentElement) {
      if (imgs(p).length !== 1 || p.getElementsByTagName("svg").length || clean(p.textContent)) break;
      box = p;
    }
    return box;
  }
  function isCap(el) {
    if (!el || el.getElementsByTagName("img").length) return false;
    const text = clean(el.textContent);
    if (!text || text.length > 600) return false;
    return el.localName === "figcaption" || CAP_CLASS.test(cls(el)) || CAP_WORDS.test(text);
  }
  // Its caption: the figure's, else the element right after or right before it.
  function captionOf(img, box) {
    const fig = img.closest("figure");
    const fc = fig && [...fig.children].find((c) => c.localName === "figcaption");
    if (fc) return [fc, fig.firstElementChild === fc ? "before" : "after"];
    const el = box || img;
    if (isCap(el.nextElementSibling)) return [el.nextElementSibling, "after"];
    if (isCap(el.previousElementSibling)) return [el.previousElementSibling, "before"];
    return [null];
  }
  const big = (w, h) => w >= MIN_W && h >= MIN_H;

  // ---------- А: in the text ----------

  function mark(contents) {
    const doc = contents.document;
    [...imgs(doc)].forEach((img, n) => {
      if (inline(img)) return;
      const check = () => {
        const w = img.naturalWidth, h = img.naturalHeight;
        if (!big(w, h) || img.hasAttribute("data-pic")) return;
        const box = boxOf(img);
        const [cap, where] = captionOf(img, box);
        // A figure with one picture and its caption under it is the picture's box.
        const fig = !box && where === "after" && img.closest("figure");
        const holder = box || (fig && imgs(fig).length === 1 ? fig : null);
        img.setAttribute("data-pic", n);
        img.style.setProperty("--pic-r", (w / h).toFixed(4));
        img.style.setProperty("--pic-nw", `${w}px`);
        holder?.setAttribute("data-pic-box", "");
        if (cap && !cap.hasAttribute("data-pic-cap")) cap.setAttribute("data-pic-cap", where);
        if (cap) sans(doc);
        if (!clean(doc.body.textContent)) doc.documentElement.setAttribute("data-pic-page", "");
        size(contents);
      };
      if (img.complete && img.naturalWidth) check();
      else img.addEventListener("load", check, { once: true });
    });
  }
  function sans(doc) {
    if (doc.querySelector(`link[href="${SANS}"]`)) return;
    const link = doc.createElement("link");
    link.rel = "stylesheet";
    link.href = SANS;
    doc.head.appendChild(link);
  }
  // The column's width and the most a picture may be tall, for the CSS below: a page less room for a caption, or
  // most of the screen when the book scrolls.
  function size(contents) {
    const doc = contents.document;
    if (!doc?.querySelector("[data-pic]")) return;
    const cs = contents.window.getComputedStyle(doc.body);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const paged = !scrolled();
    // On pages the body's padding is round the whole spread, not each column: a column is the layout's width.
    const colW = paged && rendition?.manager?.layout?.columnWidth ? rendition.manager.layout.columnWidth : doc.body.clientWidth - padX;
    const pageH = paged ? contents.content.offsetHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) : ($("#viewer")?.clientHeight || innerHeight);
    const root = doc.documentElement.style;
    root.setProperty("--pic-w", `${Math.max(100, Math.floor(colW))}px`);
    root.setProperty("--pic-h", `${Math.max(120, Math.floor(pageH * (paged ? 0.82 : 0.8)))}px`);
    // A file of pictures alone: a screen (or a page) for each.
    root.setProperty("--pic-screen", `${Math.max(200, Math.floor(paged ? pageH : ($("#viewer")?.clientHeight || innerHeight)))}px`);
    root.setProperty("--pic-cap", `${(parseFloat(cs.fontSize) * 0.78).toFixed(1)}px`);
  }
  function css(theme) {
    const ink = { dark: "#a39d91", sepia: "#76664f" }[theme] || "#6b675f";
    return `img[data-pic]{display:block!important;box-sizing:border-box!important;width:min(var(--pic-w,100%),calc(var(--pic-h,80vh) * var(--pic-r,1)),calc(var(--pic-nw,9999px) * 3))!important;height:auto!important;max-width:100%!important;max-height:none!important;margin:0 auto!important;padding:0!important;border:0!important;float:none!important;cursor:zoom-in;-webkit-user-select:none;user-select:none}
[data-pic-box]{position:relative!important;width:fit-content!important;max-width:100%!important;margin-left:auto!important;margin-right:auto!important;text-indent:0!important;text-align:center!important;float:none!important;break-inside:avoid}
html[data-pic-page] body{margin-top:0!important;margin-bottom:0!important;padding-top:0!important;padding-bottom:0!important}
html[data-pic-page] body>*{margin-top:0!important;margin-bottom:0!important}
html[data-pic-page] img[data-pic]{--pic-fit:min(var(--pic-w,100%),calc((var(--pic-screen,100vh) - 48px) * var(--pic-r,1)),calc(var(--pic-nw,9999px) * 3));width:var(--pic-fit)!important}
html[data-pic-page] [data-pic-box]{min-height:var(--pic-screen,100vh)!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;justify-content:center!important;align-items:center!important;margin:0 auto!important;padding:0!important}
html[data-pic-page] img[data-pic]:not([data-pic-box] img){box-sizing:content-box!important;padding:max(0px,calc((var(--pic-screen,100vh) - var(--pic-fit) / var(--pic-r,1)) / 2)) 0!important}
[data-pic-cap]{font-family:"Onest Variable",Onest,-apple-system,BlinkMacSystemFont,sans-serif!important;font-size:var(--pic-cap,15px)!important;line-height:1.45!important;font-weight:400!important;font-style:normal!important;color:${ink}!important;text-align:left!important;text-indent:0!important;text-transform:none!important;letter-spacing:0!important;hyphens:manual!important;-webkit-hyphens:manual!important;break-after:avoid;page-break-after:avoid}
[data-pic-cap] *{font:inherit!important;color:inherit!important}
[data-pic-box]>[data-pic-cap]{width:0!important;min-width:100%!important;box-sizing:border-box!important}
[data-pic-cap=before]{margin:1.6em 0 .6em!important}
[data-pic-cap=after]{margin:.6em 0 1.6em!important}`;
  }
  // Called from styleContents (a change of theme, font or size).
  function style(contents) {
    const doc = contents.document;
    let el = doc.getElementById("chytai-pics");
    if (!el) {
      el = doc.createElement("style");
      el.id = "chytai-pics";
      doc.head.appendChild(el);
    }
    el.textContent = css(resolvedTheme());
    size(contents);
  }

  // ---------- Б: the viewer ----------

  // Every picture of the book, in order, once a book (spine files read from the archive, nothing kept but URLs).
  let all = null; // { book, list: [{ s, n, url, cap }], ready: Promise }
  function scan() {
    const b = book;
    if (all?.book === b) return all.ready;
    all = { book: b, list: [] };
    all.ready = (async () => {
      const out = [];
      for (const s of b.spine.spineItems) {
        let doc;
        try {
          doc = await b.load(s.url);
          if (typeof doc === "string") doc = new DOMParser().parseFromString(doc, "application/xhtml+xml");
        } catch {
          continue;
        }
        let prev = null;
        [...imgs(doc)].forEach((img, n) => {
          if (inline(img)) return;
          const box = boxOf(img);
          const [cap] = captionOf(img, box);
          // A picture with no caption of its own right after one that has: one caption for the group («Всесвіт»).
          const el = box || img;
          const after = prev && prev.el === el.previousElementSibling;
          const src = img.getAttribute("src") || img.getAttribute("xlink:href") || "";
          let href = "";
          try {
            href = decodeURIComponent(new URL(src, `http://b/${s.href}`).pathname.slice(1));
          } catch {}
          const item = { s: s.index, n, href, cap: cap ? clean(cap.textContent) : ownCaption(img) || (after ? prev.cap : ""), el };
          out.push(item);
          prev = item;
        });
      }
      await Promise.all(
        out.map(async (p) => {
          try {
            p.url = (await b.resources.get(p.href)) || (await b.archive?.createUrl(b.resolve(p.href)));
          } catch {}
          if (!p.url) return;
          await new Promise((ok) => {
            const im = new Image();
            im.onload = () => ((p.w = im.naturalWidth), (p.h = im.naturalHeight), ok());
            im.onerror = ok;
            im.src = p.url;
          });
        })
      );
      if (all?.book !== b) return [];
      const cover = b.cover;
      all.list = out.filter((p) => p.url && big(p.w, p.h) && !(cover && b.resolve?.(p.href) === cover)).map(({ el, ...p }) => p);
      return all.list;
    })();
    return all.ready;
  }

  const pv = $("#pv");
  const stage = $("#pv-stage");
  const pic = $("#pv-img");
  let list = [];
  let at = -1;
  let open = false;
  let z = { s: 1, x: 0, y: 0 };
  let nat = { w: 1, h: 1 };
  let fit = { w: 0, h: 0 };

  function tap(x, y, doc) {
    const el = doc?.elementFromPoint(x, y);
    const img = el?.closest?.("img[data-pic]") || el?.closest?.("[data-pic-box]")?.querySelector("img[data-pic]");
    if (!img) return false;
    const contents = rendition?.getContents().find((c) => c.document === doc);
    const [cap] = captionOf(img, boxOf(img));
    show({ s: contents?.sectionIndex ?? -1, n: +img.getAttribute("data-pic"), url: img.currentSrc || img.src, cap: cap ? clean(cap.textContent) : ownCaption(img), w: img.naturalWidth, h: img.naturalHeight });
    window.ReadingTime?.count("pic-open");
    return true;
  }

  function show(first) {
    list = [first];
    at = 0;
    open = true;
    pv.classList.remove("hidden", "bare");
    document.body.classList.add("pv-open");
    draw(true);
    pv.focus({ preventScroll: true });
    scan().then((found) => {
      if (!open || list[0] !== first) return;
      const i = found.findIndex((p) => p.s === first.s && p.n === first.n);
      if (i < 0) return;
      list = found;
      at = i;
      if (!first.cap && found[i].cap) setCap(found[i].cap);
      nav();
      preload();
    });
  }
  function close() {
    if (!open) return;
    open = false;
    pv.classList.add("hidden");
    document.body.classList.remove("pv-open");
    pic.removeAttribute("src");
    stage.style.transform = "";
    pv.style.background = "";
  }
  function nav() {
    const many = list.length > 1;
    $("#pv-n").textContent = many ? `${at + 1} з ${list.length}` : "";
    $("#pv-prev").disabled = !many || at === 0;
    $("#pv-next").disabled = !many || at === list.length - 1;
    pv.classList.toggle("one", !many);
  }
  function setCap(text) {
    const cap = $("#pv-cap");
    cap.classList.remove("open", "long");
    cap.hidden = !text;
    $("#pv-text").textContent = text || "";
    requestAnimationFrame(() => {
      const t = $("#pv-text");
      cap.classList.toggle("long", t.scrollHeight > t.clientHeight + 2);
    });
  }
  function draw(first) {
    const p = list[at];
    z = { s: 1, x: 0, y: 0 };
    nat = { w: p.w || 1, h: p.h || 1 };
    pic.src = p.url;
    if (!p.w) pic.onload = () => ((nat = { w: pic.naturalWidth, h: pic.naturalHeight }), layout());
    setCap(p.cap);
    if (!first) nav();
    else $("#pv-n").textContent = "", ($("#pv-prev").disabled = $("#pv-next").disabled = true);
    layout();
  }
  function preload() {
    for (const d of [1, -1, 2]) if (list[at + d]) new Image().src = list[at + d].url;
  }
  // The picture fills the stage (a small scan is drawn larger: Max asked for it «по ширині»).
  function layout() {
    const W = stage.clientWidth, H = stage.clientHeight;
    const k = Math.min(W / nat.w, H / nat.h);
    fit = { w: Math.round(nat.w * k), h: Math.round(nat.h * k) };
    pic.style.width = `${fit.w}px`;
    pic.style.height = `${fit.h}px`;
    apply();
  }
  function clamp() {
    const W = stage.clientWidth, H = stage.clientHeight;
    const mx = Math.max(0, (fit.w * z.s - W) / 2), my = Math.max(0, (fit.h * z.s - H) / 2);
    z.x = Math.min(mx, Math.max(-mx, z.x));
    z.y = Math.min(my, Math.max(-my, z.y));
  }
  function apply(anim) {
    pic.style.transition = anim ? "transform .22s ease" : "none";
    pic.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.s})`;
    pv.classList.toggle("zoomed", z.s > 1.01);
  }
  // Zoom to s around a point of the stage (px from its centre), the point under it staying put.
  function zoomAt(s, px, py, anim) {
    s = Math.min(5, Math.max(1, s));
    z.x = px - ((px - z.x) * s) / z.s;
    z.y = py - ((py - z.y) * s) / z.s;
    z.s = s;
    if (s === 1) z.x = z.y = 0;
    clamp();
    apply(anim);
  }
  // The picture on screen slides on out of the screen in the swipe's direction (from where the finger left it), the
  // next comes in from the other edge once it is decoded: no jump back, no picture drawn at the wrong size.
  let busy = false;
  function go(d) {
    const to = at + d;
    if (to < 0 || to >= list.length) return bounce();
    if (busy) return;
    busy = true;
    const W = stage.clientWidth;
    const out = d > 0 ? -1 : 1;
    const im = new Image();
    im.src = list[to].url;
    const ready = (im.decode ? im.decode() : new Promise((ok) => (im.onload = im.onerror = ok))).catch(() => {});
    stage.style.transition = "transform .16s ease-in";
    stage.style.transform = `translateX(${out * W}px)`;
    Promise.all([ready, new Promise((ok) => setTimeout(ok, 180))]).then(() => {
      busy = false;
      if (!open) return;
      at = to;
      stage.style.transition = "none";
      stage.style.transform = `translateX(${-out * W}px)`;
      draw();
      preload();
      void stage.offsetWidth;
      stage.style.transition = "transform .22s ease-out";
      stage.style.transform = "";
    });
    window.ReadingTime?.count("pic-next");
  }
  function bounce() {
    stage.style.transition = "transform .25s ease";
    stage.style.transform = "";
  }

  // Touch and mouse: one finger pans a zoomed picture, else slides it sideways (next) or down (close); two pinch;
  // a double tap zooms in or out; a single tap hides the bars.
  const ptrs = new Map();
  let g = null; // the gesture under way
  let lastTap = null;
  let tapTimer = 0;
  const centre = (e) => {
    const r = stage.getBoundingClientRect();
    return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
  };
  stage.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    stage.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, e);
    const pts = [...ptrs.values()];
    if (pts.length === 2) {
      const [a, b] = pts.map(centre);
      g = { kind: "pinch", d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, s: z.s, x: z.x, y: z.y, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    } else if (pts.length === 1) {
      g = { kind: "one", x0: e.clientX, y0: e.clientY, zx: z.x, zy: z.y, t: e.timeStamp, moved: false, dir: null };
    }
  });
  stage.addEventListener("pointermove", (e) => {
    if (!ptrs.has(e.pointerId) || !g) return;
    ptrs.set(e.pointerId, e);
    if (g.kind === "pinch" && ptrs.size === 2) {
      const [a, b] = [...ptrs.values()].map(centre);
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const s = Math.min(5, Math.max(1, (g.s * d) / g.d));
      // The point that was under the fingers' middle stays under it, and follows it.
      z.x = m[0] - ((g.m[0] - g.x) * s) / g.s;
      z.y = m[1] - ((g.m[1] - g.y) * s) / g.s;
      z.s = s;
      clamp();
      apply();
      g.pinched = true;
      return;
    }
    if (g.kind !== "one") return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.moved && Math.hypot(dx, dy) < 8) return;
    g.moved = true;
    if (z.s > 1.01) {
      z.x = g.zx + dx;
      z.y = g.zy + dy;
      clamp();
      return apply();
    }
    g.dir ||= Math.abs(dx) > Math.abs(dy) ? "x" : dy > 0 ? "down" : "up";
    stage.style.transition = "none";
    if (g.dir === "x" && list.length > 1) stage.style.transform = `translateX(${dx}px)`;
    if (g.dir === "down") {
      stage.style.transform = `translateY(${Math.max(0, dy)}px)`;
      pv.style.background = `rgba(15,14,12,${Math.max(0.35, 1 - dy / 500)})`;
    }
  });
  const up = (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (!g) return;
    if (g.kind === "pinch") {
      if (ptrs.size === 0) {
        if (g.pinched) window.ReadingTime?.count("pic-zoom");
        g = null;
      }
      return;
    }
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0, ms = e.timeStamp - g.t;
    const one = g;
    g = null;
    if (e.type === "pointercancel") return bounce(), (pv.style.background = "");
    if (one.moved && z.s <= 1.01) {
      const fast = ms < 300;
      pv.style.background = "";
      if (one.dir === "x" && list.length > 1 && (Math.abs(dx) > stage.clientWidth / 4 || (fast && Math.abs(dx) > 40))) return go(dx < 0 ? 1 : -1);
      if (one.dir === "down" && (dy > 120 || (fast && dy > 50))) return close();
      return bounce();
    }
    if (one.moved) return;
    // A tap: a second one soon after zooms; one alone shows or hides the bars.
    const [px, py] = centre(e);
    if (lastTap && e.timeStamp - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      clearTimeout(tapTimer);
      lastTap = null;
      if (z.s > 1.01) zoomAt(1, 0, 0, true);
      else zoomAt(2.5, px, py, true), window.ReadingTime?.count("pic-zoom");
      return;
    }
    lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => {
      lastTap = null;
      pv.classList.toggle("bare");
    }, 320);
  };
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    const [px, py] = centre(e);
    zoomAt(z.s * Math.exp(-e.deltaY / (e.ctrlKey ? 100 : 400)), px, py);
  }, { passive: false });
  pic.addEventListener("dragstart", (e) => e.preventDefault());
  // Safari's own pinch would zoom the whole page.
  for (const ev of ["gesturestart", "gesturechange"]) pv.addEventListener(ev, (e) => e.preventDefault());

  $("#pv-x").onclick = close;
  $("#pv-prev").onclick = () => go(-1);
  $("#pv-next").onclick = () => go(1);
  $("#pv-more").onclick = () => $("#pv-cap").classList.add("open");
  addEventListener("keydown", (e) => {
    if (!open) return;
    const k = e.key;
    if (k === "Escape") close();
    else if (k === "ArrowRight") go(1);
    else if (k === "ArrowLeft") go(-1);
    else if (k === "+" || k === "=") zoomAt(z.s * 1.5, 0, 0, true);
    else if (k === "-") zoomAt(z.s / 1.5, 0, 0, true);
    else if (k === "Tab") return;
    // Any other key stays here too: under the picture it would turn the book's page.
    else return e.stopPropagation();
    e.preventDefault();
    e.stopPropagation();
  }, true);
  addEventListener("resize", () => open && layout());

  window.Pics = { mark, style, tap, close, isOpen: () => open };
})();

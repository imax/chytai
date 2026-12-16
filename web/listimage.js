// A list's picture for social networks (Max, 2026-10-27: «не забудь про превʼю для соц мереж»): when the
// author has not put a picture of their own, one 1200×630 JPEG of its first covers fanned out on the site's
// green, the same look as the top of the list's page. Made once per set of covers (the file name is a hash of
// them) with libvips: the covers' small copies (thumbs.js) go into an SVG, and vips draws it.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const W = 1200;
const H = 630;
const BUDGET = 200 * 1024 * 1024; // every picture here together (~70 KB each)
const DAY_CARDS = 400; // new cards (cardFile) a day; beyond, the page's old picture until tomorrow
const run = (cmd, args, env) => new Promise((ok, fail) => execFile("nice", ["-n", "10", cmd, ...args], { timeout: 30000, ...(env ? { env } : {}) }, (e, _o, err) => (e ? fail(new Error(String(err || e.message).trim().split("\n")[0])) : ok())));

class ListImage {
  constructor({ dir, thumbs, log = console.log }) {
    this.dir = path.join(dir, "og");
    this.thumbs = thumbs;
    this.log = log;
    this.made = new Map();
    this.seen = new Map(); // file -> the day its time was last renewed
    fs.mkdirSync(this.dir, { recursive: true });
  }

  // The file's name for these covers: the same covers, the same picture.
  name(covers) {
    return `${crypto.createHash("sha1").update(covers.join("\n")).digest("hex").slice(0, 20)}.jpg`;
  }

  // The picture's file for these cover addresses (up to five are used), made now if need be; null without covers.
  async file(covers) {
    covers = covers.filter(Boolean).slice(0, 5);
    if (!covers.length) return null;
    const out = path.join(this.dir, this.name(covers));
    if (fs.existsSync(out)) return this.used(out), out;
    this.prune();
    if (!this.made.has(out)) this.made.set(out, this.make(covers, out).catch((e) => (this.log(`listimage: ${e.message}`), null)).finally(() => this.made.delete(out)));
    return this.made.get(out);
  }

  // A picture not asked for in 30 days goes (a list's covers change and leave the old one behind); a picture in
  // use has its time renewed once a day.
  used(file) {
    const day = new Date().toISOString().slice(0, 10);
    if (this.seen.get(file) === day) return;
    this.seen.set(file, day);
    const now = new Date();
    fs.utimes(file, now, now, () => {});
  }
  // All of them together stay under BUDGET too, the least used going first (robots that fetch every page's picture).
  prune() {
    if (Date.now() - (this.pruned || 0) < 86400000) return;
    this.pruned = Date.now();
    const all = [];
    for (const f of fs.readdirSync(this.dir)) {
      const p = path.join(this.dir, f);
      try {
        const st = fs.statSync(p);
        if (Date.now() - st.mtimeMs > 30 * 86400000) fs.unlinkSync(p);
        else all.push({ p, size: st.size, at: st.mtimeMs });
      } catch {
        /* gone already */
      }
    }
    let total = all.reduce((s, x) => s + x.size, 0);
    for (const x of all.sort((a, b) => a.at - b.at)) {
      if (total <= BUDGET) break;
      fs.rmSync(x.p, { force: true });
      total -= x.size;
    }
  }

  // A reader's statistics page (Max 2026-11-24, «візьми краще оцей блок. і підпис що це / кого це»): the page's
  // «За всі роки» numbers under «Статистика читання» and the reader's name, on the site's paper, in the site's own
  // fonts as TTF in og-fonts/ (public/fonts woff2 → fontTools; Pango's HarfBuzz reads no woff2); DejaVu if missing.
  statsName(card) {
    return `s${crypto.createHash("sha1").update(JSON.stringify(card)).digest("hex").slice(0, 19)}.jpg`;
  }
  async statsFile(card) {
    const out = path.join(this.dir, this.statsName(card));
    if (fs.existsSync(out)) return this.used(out), out;
    this.prune();
    if (!this.made.has(out)) this.made.set(out, this.makeStats(card, out).catch((e) => (this.log(`listimage: ${e.message}`), null)).finally(() => this.made.delete(out)));
    return this.made.get(out);
  }
  fontEnv() {
    if (this.fc) return this.fc;
    const dir = path.join(path.dirname(this.dir), "og-fonts");
    fs.mkdirSync(dir, { recursive: true });
    const conf = path.join(dir, "fonts.conf");
    fs.writeFileSync(conf, `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><dir>${path.join(__dirname, "og-fonts")}</dir><cachedir>${path.join(dir, "cache")}</cachedir></fontconfig>\n`);
    return (this.fc = { ...process.env, FONTCONFIG_FILE: conf });
  }
  async makeStats({ name, nick, numbers }, out) {
    const tmp = [];
    try {
      const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const serif = "'Source Serif 4', 'DejaVu Serif', serif";
      const sans = "Onest, 'DejaVu Sans', sans-serif";
      // As on the page: the name on the left, «За всі роки» two by two on the right.
      const words = String(name).split(/\s+/);
      const lines = words.length > 1 && name.length > 14 ? [words.slice(0, Math.ceil(words.length / 2)).join(" "), words.slice(Math.ceil(words.length / 2)).join(" ")] : [name];
      const size = Math.max(...lines.map((l) => l.length)) > 13 ? 58 : 72;
      const title = lines.map((l, i) => `<text x="78" y="${226 + i * (size + 8)}" font-family="${serif}" font-size="${size}" fill="#1b1a17">${esc(l)}</text>`).join("");
      const cells = numbers.map(([v, l], i) => {
        const x = 640 + (i % 2) * 270;
        const y = 236 + Math.floor(i / 2) * 200;
        return `<text x="${x}" y="${y}" font-family="${serif}" font-size="96" fill="#1b1a17">${esc(v)}</text><text x="${x + 2}" y="${y + 50}" font-family="${sans}" font-size="28" fill="#6b675f">${esc(l)}</text>`;
      }).join("");
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="${W}" height="${H}" fill="#f7f4ee"/>
<rect x="80" y="70" width="${W - 160}" height="2" fill="#1b1a17"/>
<text x="80" y="124" font-family="${sans}" font-size="24" font-weight="600" letter-spacing="3.4" fill="#266741">СТАТИСТИКА ЧИТАННЯ</text>
${title}${cells}
<text x="80" y="560" font-family="${sans}" font-size="26" fill="#6b675f">chytai.org.ua/@${esc(nick)}</text></svg>`;
      return await this.render(svg, out, tmp, this.fontEnv());
    } finally {
      for (const f of tmp) fs.rmSync(f, { force: true });
    }
  }
  // The link's picture of other pages (Max 2026-12-02, canvas QEW2EPy5j66JnzJmPNiU27): /calendar (variant В, the
  // clubs' books on the lists' green), an event (its head and the book's cover, or the day as a big tile), the
  // homepage, /market and a book with readers' ratings or notes. A card = what the picture shows; its file is named
  // by a hash of it, so a page's address for it changes when the picture would (`?v=` unneeded) and an old one goes
  // after 30 days unused (prune).
  cardName(kind, card) {
    return `${CARD_KINDS[kind]}${crypto.createHash("sha1").update(CARD_LOOK + kind + JSON.stringify(card)).digest("hex").slice(0, 19)}.jpg`;
  }
  // The file if it was made already (a crawler asking long after the page), else null.
  cardKept(name) {
    if (!/^[ghklmpqr][0-9a-f]{19}\.jpg$/.test(name)) return null;
    const out = path.join(this.dir, name);
    return fs.existsSync(out) ? (this.used(out), out) : null;
  }
  async cardFile(kind, card) {
    const out = path.join(this.dir, this.cardName(kind, card));
    if (fs.existsSync(out)) return this.used(out), out;
    this.prune();
    const day = new Date().toISOString().slice(0, 10);
    if (this.cardDay?.day !== day) this.cardDay = { day, n: 0 };
    if (!this.made.has(out) && this.cardDay.n++ >= DAY_CARDS) return null;
    if (!this.made.has(out)) this.made.set(out, this.makeCard(kind, card, out).catch((e) => (this.log(`listimage: ${kind}: ${e.message}`), null)).finally(() => this.made.delete(out)));
    return this.made.get(out);
  }
  // A cover's small copy as base64 JPEG for the SVG (librsvg reads no WebP); null when it can't be had.
  async jpeg(src, out, tmp, w) {
    const webp = await this.thumbs.file(src, w);
    if (!webp) return null;
    const jpg = `${out}.${process.pid}.${tmp.length}.jpg`;
    tmp.push(jpg);
    await run("vips", ["copy", webp, `${jpg}[Q=90]`]);
    return fs.readFileSync(jpg).toString("base64");
  }
  async makeCard(kind, card, out) {
    const tmp = [];
    try {
      const covers = [];
      for (const src of card.covers || []) {
        const b = await this.jpeg(src, out, tmp);
        if (b) covers.push(b);
      }
      const cover = card.cover ? await this.jpeg(card.cover, out, tmp, 480) : null;
      if ((card.covers && !covers.length) || (kind === "book" && !cover)) return null;
      const body = CARDS[kind]({ ...card, covers, cover });
      return await this.render(cardSvg(body, kind === "calendar" || kind === "giveaway" ? "green" : PAPER), out, tmp, this.fontEnv());
    } finally {
      for (const f of tmp) fs.rmSync(f, { force: true });
    }
  }
  async render(svg, out, tmp, env) {
    const svgFile = `${out}.${process.pid}.svg`;
    tmp.push(svgFile);
    fs.writeFileSync(svgFile, svg);
    const part = `${out}.${process.pid}.part.jpg`;
    tmp.push(part);
    await run("vips", ["copy", svgFile, `${part}[Q=86,strip]`], env);
    fs.renameSync(part, out);
    return out;
  }

  async make(covers, out) {
    const tmp = [];
    try {
      // librsvg reads JPEG and PNG in an SVG, not WebP: each small copy becomes a JPEG first.
      const jpgs = [];
      for (const src of covers) {
        const webp = await this.thumbs.file(src);
        if (!webp) continue;
        const jpg = `${out}.${process.pid}.${jpgs.length}.jpg`;
        tmp.push(jpg);
        await run("vips", ["copy", webp, `${jpg}[Q=90]`]);
        jpgs.push(fs.readFileSync(jpg).toString("base64"));
      }
      if (!jpgs.length) return null;
      // The middle cover in front and highest, the others turned out to the sides (pages.js listHero).
      const n = jpgs.length;
      const order = [...Array(n).keys()].sort((a, b) => Math.abs(b - (n - 1) / 2) - Math.abs(a - (n - 1) / 2));
      const cw = 270;
      const ch = 405;
      const step = 195;
      const books = order
        .map((i) => {
          const off = i - (n - 1) / 2;
          const x = W / 2 + off * step - cw / 2;
          const y = (H - ch) / 2 + 40 + Math.abs(off) * 30;
          return `<g transform="rotate(${off * 5} ${x + cw / 2} ${y + ch})"><rect x="${x - 5}" y="${y - 5}" width="${cw + 10}" height="${ch + 10}" rx="5" fill="#f7f4ee" filter="url(#s)"/><image x="${x}" y="${y}" width="${cw}" height="${ch}" preserveAspectRatio="xMidYMid slice" href="data:image/jpeg;base64,${jpgs[i]}"/></g>`;
        })
        .join("");
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><radialGradient id="g" cx="15%" cy="10%" r="130%"><stop offset="0" stop-color="#2f5d48"/><stop offset=".55" stop-color="#1d3a2e"/><stop offset="1" stop-color="#14271f"/></radialGradient>
<pattern id="d" width="38" height="38" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.4" fill="#fff" fill-opacity=".35"/><circle cx="21" cy="21" r="1.1" fill="#fff" fill-opacity=".22"/></pattern>
<filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity=".5"/></filter></defs>
<rect width="${W}" height="${H}" fill="url(#g)"/><rect width="${W}" height="${H}" fill="url(#d)"/>${books}</svg>`;
      const svgFile = `${out}.${process.pid}.svg`;
      tmp.push(svgFile);
      fs.writeFileSync(svgFile, svg);
      const part = `${out}.${process.pid}.part.jpg`;
      tmp.push(part);
      await run("vips", ["copy", svgFile, `${part}[Q=82,strip]`]);
      fs.renameSync(part, out);
      return out;
    } finally {
      for (const f of tmp) fs.rmSync(f, { force: true });
    }
  }
}

// ---- The cards' drawings (cardFile): SVG on 1200×630, the site's paper and fonts, as the stats card ----
const CARD_KINDS = { calendar: "k", event: "g", home: "h", market: "m", book: "p", libraries: "l", quiz: "q", giveaway: "r", projects: "j" };
const CARD_LOOK = "2"; // a change to a drawing below takes a new number: every card gets a new name and is drawn again
const PAPER = "#f7f4ee";
const INK = "#1b1a17";
const MUTED = "#6b675f";
const GREEN = "#266741";
const RULE = "#e4dfd5";
const SERIF = "'Source Serif 4', 'DejaVu Serif', serif";
const SANS = "Onest, 'DejaVu Sans', sans-serif";
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Words into lines of at most n letters (a one- or two-letter word goes to the next line with the word after it),
// at most `max` lines, the last cut with «…».
function wrap(text, n, max = 9) {
  const out = [];
  let line = "";
  for (const w of String(text).split(/\s+/).filter(Boolean)) {
    if (line && (line + " " + w).length > n) {
      const m = line.match(/^(.*) (\S{1,2})$/);
      if (m) (out.push(m[1]), (line = `${m[2]} ${w}`));
      else (out.push(line), (line = w));
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  if (out.length > max) {
    out.length = max;
    out[max - 1] = `${out[max - 1].replace(/[\s,.:;–—-]*\S*$/, "")}…`;
  }
  return out.map((l) => (l.length > n + 2 ? `${l.slice(0, n)}…` : l));
}
const cut = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1).replace(/[\s,.:;–—-]+$/, "")}…` : String(t));
const texts = (arr, x, y, step, attrs) => arr.map((l, i) => `<text x="${x}" y="${y + i * step}" ${attrs}>${esc(l)}</text>`).join("");
const rule = (x1 = 80, x2 = 1120) => `<rect x="${x1}" y="70" width="${x2 - x1}" height="2" fill="${INK}"/>`;
const kicker = (t, x = 80, fill = GREEN) => (t ? `<text x="${x}" y="124" font-family="${SANS}" font-size="24" font-weight="600" letter-spacing="3.4" fill="${fill}">${esc(String(t).toUpperCase())}</text>` : "");
const foot = (t, x = 80, fill = MUTED) => `<text x="${x}" y="560" font-family="${SANS}" font-size="26" fill="${fill}">${esc(t)}</text>`;
const img = (b64, x, y, w, h) => `<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" href="data:image/jpeg;base64,${b64}"/>`;
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
// The list picture's fan: the middle cover in front and highest, the others turned out to the sides.
function fan(covers, { cx, cw, ch, step, top, shadow = "s" }) {
  const n = covers.length;
  const order = [...Array(n).keys()].sort((a, b) => Math.abs(b - (n - 1) / 2) - Math.abs(a - (n - 1) / 2));
  return order
    .map((i) => {
      const off = i - (n - 1) / 2;
      const x = cx + off * step - cw / 2;
      const y = top + Math.abs(off) * 26;
      return `<g transform="rotate(${off * 5} ${x + cw / 2} ${y + ch})"><rect x="${x - 5}" y="${y - 5}" width="${cw + 10}" height="${ch + 10}" rx="5" fill="${PAPER}" filter="url(#${shadow})"/>${img(covers[i], x, y, cw, ch)}</g>`;
    })
    .join("");
}
function cardSvg(body, bg) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><radialGradient id="g" cx="15%" cy="10%" r="130%"><stop offset="0" stop-color="#2f5d48"/><stop offset=".55" stop-color="#1d3a2e"/><stop offset="1" stop-color="#14271f"/></radialGradient>
<pattern id="d" width="38" height="38" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.4" fill="#fff" fill-opacity=".35"/><circle cx="21" cy="21" r="1.1" fill="#fff" fill-opacity=".22"/></pattern>
<filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity=".5"/></filter>
<filter id="p" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#1b1a17" flood-opacity=".22"/></filter></defs>
${bg === "green" ? `<rect width="${W}" height="${H}" fill="url(#g)"/><rect width="${W}" height="${H}" fill="url(#d)"/>` : `<rect width="${W}" height="${H}" fill="${bg}"/>`}${body}</svg>`;
}
const CARDS = {
  // /calendar: { total, cities, covers } (the clubs' books).
  calendar: ({ total, cities, covers }) =>
    kicker("Chytai", 80, "#9fd3b0") +
    `<text x="78" y="232" font-family="${SERIF}" font-size="72" fill="#fff">Книжкові події</text>` +
    texts([`${total} ${plural(total, "подія", "події", "подій")}${cities > 1 ? ` у ${cities} ${plural(cities, "місті", "містах", "містах")}` : ""}:`, "клуби, зустрічі з авторами,", "лекції й фестивалі"], 80, 300, 42, `font-family="${SANS}" font-size="30" fill="#cfe3d6"`) +
    fan(covers, { cx: 905, cw: 190, ch: 285, step: 92, top: 165 }) +
    foot("chytai.org.ua/calendar", 80, "#cfe3d6"),
  // An event: { kicker, day, time, title, meta, cover, dd, mon }: the page's head; the book's cover or the day's tile.
  event: ({ kicker: k, day, time, title, meta, cover, dd, mon }) => {
    // A long title gets a smaller size and a fourth line before it is cut.
    const big = wrap(title, 25);
    const [size, step, lines] = big.length <= 3 ? [48, 56, big] : [40, 48, wrap(title, 30, 4)];
    const y0 = time ? 318 : 280;
    const right = cover
      ? `<g transform="rotate(3 935 560)"><rect x="787" y="85" width="306" height="455" rx="4" fill="${PAPER}" filter="url(#p)"/>${img(cover, 790, 88, 300, 449)}</g>`
      : `<rect x="841" y="101" width="258" height="386" fill="none" stroke="${RULE}" stroke-width="3"/>
<text x="970" y="318" text-anchor="middle" font-family="${SERIF}" font-size="190" font-weight="600" fill="${INK}">${esc(dd)}</text>
<text x="970" y="390" text-anchor="middle" font-family="${SANS}" font-size="30" font-weight="600" letter-spacing="4" fill="${MUTED}">${esc(String(mon).toUpperCase())}</text>`;
    return (
      rule(80, 700) +
      kicker(k) +
      `<text x="80" y="196" font-family="${SERIF}" font-size="40" font-weight="600" fill="${INK}">${esc(cut(day, 30))}</text>` +
      (time ? `<text x="80" y="238" font-family="${SANS}" font-size="28" fill="${GREEN}">${esc(time)}</text>` : "") +
      texts(lines, 80, y0, step, `font-family="${SERIF}" font-size="${size}" fill="${INK}"`) +
      (meta ? `<text x="80" y="${y0 + (lines.length - 1) * step + 58}" font-family="${SANS}" font-size="26" fill="${MUTED}">${esc(cut(meta, 42))}</text>` : "") +
      right +
      foot("chytai.org.ua/calendar")
    );
  },
  // The homepage: { title, line, covers } (ABOUT's words and the first screen's books).
  home: ({ title, line, covers }) =>
    rule() +
    `<text x="76" y="214" font-family="${SERIF}" font-size="104" font-weight="600" fill="${INK}">Chytai</text>` +
    texts(wrap(title, 20, 2), 80, 300, 50, `font-family="${SERIF}" font-size="42" fill="${INK}"`) +
    texts(wrap(line, 27, 2), 80, 418, 40, `font-family="${SANS}" font-size="28" fill="${MUTED}"`) +
    fan(covers, { cx: 850, cw: 180, ch: 270, step: 100, top: 170, shadow: "p" }) +
    foot("chytai.org.ua"),
  // /market: { years: [[year, titles]] } (the page's first chart).
  market: ({ years }) => {
    const max = Math.max(...years.map(([, v]) => v));
    const num = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return (
      rule() +
      kicker("Відкриті дані") +
      texts(["Книжковий ринок", "України"], 78, 226, 70, `font-family="${SERIF}" font-size="64" fill="${INK}"`) +
      texts(wrap("Скільки книжок видають, що купують і як часто читають.", 30), 80, 360, 40, `font-family="${SANS}" font-size="28" fill="${MUTED}"`) +
      `<text x="640" y="160" font-family="${SANS}" font-size="22" fill="${MUTED}">Назв книжок і брошур</text>` +
      years
        .slice(-5)
        .map(([y, v], i, all) => {
          const h = Math.round((v / max) * 270);
          const x = 640 + i * 96;
          return `<rect x="${x}" y="${470 - h}" width="72" height="${h}" fill="${i === all.length - 1 ? GREEN : "#d9d2c4"}"/><text x="${x + 36}" y="${460 - h}" text-anchor="middle" font-family="${SANS}" font-size="20" fill="${INK}">${num(v)}</text><text x="${x + 36}" y="502" text-anchor="middle" font-family="${SANS}" font-size="20" fill="${MUTED}">${y}</text>`;
        })
        .join("") +
      foot("chytai.org.ua/market")
    );
  },
  // /libraries «Не обов'язково купувати»: { total, covers } (the page's first books).
  libraries: ({ total, covers }) =>
    rule() +
    kicker("Бібліотеки Києва") +
    texts(["Не обов'язково", "купувати"], 78, 226, 76, `font-family="${SERIF}" font-size="72" fill="${INK}"`) +
    texts([`${total} ${plural(total, "сучасна книжка", "сучасні книжки", "сучасних книжок")}`, "зараз на полиці в бібліотеці"], 80, 374, 42, `font-family="${SANS}" font-size="30" fill="${MUTED}"`) +
    fan(covers, { cx: 850, cw: 170, ch: 255, step: 78, top: 175, shadow: "p" }) +
    foot("chytai.org.ua/libraries"),
  // /projects «Українські книжкові проєкти» (Max 2026-12-16): { total, fresh, months } (products a month, 2025–2026).
  projects: ({ total, fresh, months }) => {
    const max = Math.max(1, ...months);
    return (
      rule() +
      kicker("Огляд") +
      texts(["Українські", "книжкові проєкти"], 78, 226, 70, `font-family="${SERIF}" font-size="64" fill="${INK}"`) +
      texts([`${total} ${plural(total, "проєкт", "проєкти", "проєктів")},`, `${fresh} ${plural(fresh, "новий", "нові", "нових")} з 2025 року`], 80, 362, 40, `font-family="${SANS}" font-size="30" fill="${MUTED}"`) +
      `<text x="640" y="160" font-family="${SANS}" font-size="22" fill="${MUTED}">Нові застосунки й сервіси</text>` +
      months
        .map((v, i) => {
          const h = Math.max(v ? 4 : 0, Math.round((v / max) * 270));
          return `<rect x="${640 + i * 20}" y="${470 - h}" width="15" height="${h}" fill="${i >= 12 ? GREEN : "#d9d2c4"}"/>`;
        })
        .join("") +
      `<rect x="640" y="470" width="475" height="2" fill="${INK}"/>` +
      [2025, 2026].map((y, i) => `<text x="${640 + i * 240 + 117}" y="502" text-anchor="middle" font-family="${SANS}" font-size="20" fill="${MUTED}">${y}</text>`).join("") +
      foot("chytai.org.ua/projects")
    );
  },
  // The New Year giveaway (/readcember, Max 2026-12-14): { covers } (books readers know), on the calendar's green.
  giveaway: ({ covers }) =>
    kicker("Новорічний розіграш", 80, "#9fd3b0") +
    texts(["5 сертифікатів", "Yakaboo", "по 1000 ₴"], 78, 222, 74, `font-family="${SERIF}" font-size="68" fill="#fff"`) +
    texts(["Оцініть 5 книжок і ведіть", "щоденник читання в грудні"], 80, 430, 40, `font-family="${SANS}" font-size="28" fill="#cfe3d6"`) +
    fan(covers, { cx: 920, cw: 180, ch: 270, step: 84, top: 160 }) +
    foot("chytai.org.ua/readcember", 80, "#cfe3d6"),
  // /quiz and a quiz (Max 2026-12-08: «для маркетинг сторінок це маст хев»): { kicker, title, line, covers } (the quiz's
  // books; /quiz: the quizzes' first books).
  quiz: ({ kicker: k, title, line, covers }) => {
    // Left of the fan (from x 760): 12 letters a line at 72, else 17 at 54.
    const big = wrap(title, 12, 3);
    const [size, step, lines] = big.length <= 2 ? [72, 78, big] : [54, 60, wrap(title, 17, 3)];
    const y0 = 226;
    return (
      rule() +
      kicker(k) +
      texts(lines, 78, y0, step, `font-family="${SERIF}" font-size="${size}" fill="${INK}"`) +
      (line ? texts(wrap(line, 28, 3), 80, y0 + (lines.length - 1) * step + 76, 40, `font-family="${SANS}" font-size="28" fill="${MUTED}"`) : "") +
      (covers.length === 1 ? fan(covers, { cx: 980, cw: 220, ch: 330, step: 0, top: 140, shadow: "p" }) : fan(covers, { cx: 960, cw: 150, ch: 225, step: 60, top: 190, shadow: "p" })) +
      foot("chytai.org.ua/quiz")
    );
  },
  // A book: { cover, kicker, title, author, year, avg ("4,7"), rated, notes }: cover, title, author, readers' stars.
  book: ({ cover, kicker: k, title, author, year, avg, rated, notes }) => {
    // The biggest size the title fits in (letters a line at ~0.5 em over 680 px).
    // A title too long for two lines loses its subtitle (after the first «.» or «:»), as search reads titles.
    const sizes = (t) => [[96, 1], [72, 2], [60, 2], [50, 3]].map(([s, max]) => ({ s, lines: wrap(t, Math.floor(680 / (0.5 * s)), 9), max }));
    const head = String(title).split(/(?<=\S)[.:] /)[0];
    const pick = (t) => sizes(t).find((f) => f.lines.length <= f.max && (f.s >= 60 || t === head));
    const fit = pick(title) || pick(head) || { s: 50, lines: wrap(head, 27, 3) };
    const s = fit.s;
    const ys = fit.lines.map((_, i) => Math.round(160 + s * 0.9 + i * s * 1.08));
    const by = ys[ys.length - 1] + 60;
    const score = by + 114;
    const n = rated ? 0 : notes;
    return (
      rule(440, 1120) +
      kicker(k, 440) +
      `<rect x="77" y="77" width="306" height="460" rx="4" fill="${PAPER}" filter="url(#p)"/>${img(cover, 80, 80, 300, 454)}` +
      fit.lines.map((l, i) => `<text x="436" y="${ys[i]}" font-family="${SERIF}" font-size="${s}" fill="${INK}">${esc(l)}</text>`).join("") +
      `<text x="440" y="${by}" font-family="${SANS}" font-size="34" fill="${MUTED}">${esc(cut([author, year].filter(Boolean).join(" · "), 36))}</text>` +
      (rated
        ? `<text x="440" y="${score}" font-family="${SERIF}" font-size="64" fill="${INK}">★ ${esc(avg)}</text><text x="610" y="${score - 2}" font-family="${SANS}" font-size="28" fill="${MUTED}">від ${rated} ${plural(rated, "читача", "читачів", "читачів")}</text>`
        : n
          ? `<text x="440" y="${score}" font-family="${SERIF}" font-size="64" fill="${INK}">${n}</text><text x="${450 + String(n).length * 36}" y="${score - 2}" font-family="${SANS}" font-size="28" fill="${MUTED}">${plural(n, "відгук читача", "відгуки читачів", "відгуків читачів")}</text>`
          : "") +
      foot("chytai.org.ua", 440)
    );
  },
};

module.exports = { ListImage, CARDS, cardSvg };

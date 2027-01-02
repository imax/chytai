// The car (CarPlay, Android Auto; docs/reader/car.md): a book cut into pieces to be read aloud here, on the server,
// because the car plays with the phone locked and no page open. The cut is the page's own (src/renderer/listen-cut.js)
// and so are the places: a sentence's CFI is the one epub.js gives for it, so the phone opens where the voice stopped.
const fs = require("fs");
const path = require("path");
const JSZip = require("jszip");
const { parseDocument } = require("htmlparser2");
const parse5 = require("parse5");
const cut = require("../src/renderer/listen-cut");
const { cfiKey } = require("./readers");

const KEEP_BOOKS = 3; // opened books kept in memory
const KEEP_CHAPTERS = 12;
const READ = /\.x?html?$/i;
const DROP = new Set(["script", "iframe", "frame", "frameset", "object", "embed", "applet", "portal"]); // renderer.js stripScripts
const SILENT = new Set(["sup", "rt", "script", "style"]);
const BLOCKS = new Set(cut.BLOCK.split(", "));

// ---------- A chapter's tree, as the browser sees it ----------
// { tag, id, kids } and { text }. An .xhtml file is XML there, .html and .htm are HTML: parsed the same way here.
function plain(node) {
  const kids = [];
  for (const k of node.childNodes || node.children || []) {
    const name = k.nodeName || (k.type === "text" ? "#text" : "");
    if (name === "#text") kids.push({ text: k.value ?? k.data });
    else if (k.type === "cdata") for (const t of k.children) kids.push({ text: t.data });
    else if (k.tagName || k.name) {
      const tag = String(k.tagName || k.name).replace(/^.*:/, "");
      if (k.type === "directive" || DROP.has(tag.toLowerCase())) continue;
      const id = k.attrs ? k.attrs.find((a) => a.name === "id")?.value : k.attribs?.id;
      kids.push({ tag, id: id || "", ...plain(k) });
    }
  }
  return { kids };
}
function tree(source, href) {
  source = source.replace(/^\uFEFF/, "");
  const html = /\.html?$/i.test(href);
  return plain(html ? parse5.parse(source) : parseDocument(source, { xmlMode: true, decodeEntities: false })).kids.find((k) => k.tag);
}
// XML mode leaves entities alone, so that named ones (&nbsp;) are read as well.
const decode = (s) => (s.includes("&") ? parse5.parseFragment(s.replace(/</g, "&lt;")).childNodes.map((n) => n.value || "").join("") : s);

// [{ text, cfi, block }] and the first heading. `base`: the chapter's part of the CFI.
function sentencesOf(root, base, xml) {
  const body = root?.kids.find((k) => k.tag?.toLowerCase() === "body");
  const out = [];
  let n = -1;
  let heading = "";
  if (!body) return { list: out, heading };
  const has = (el) => el.kids.some((k) => k.tag && (BLOCKS.has(k.tag.toLowerCase()) || has(k)));
  const walk = (el, steps) => {
    let els = 0;
    let texts = 0;
    const isBlock = BLOCKS.has(el.tag.toLowerCase()) && !has(el);
    if (isBlock) return block(el, steps);
    for (const k of el.kids) {
      if (k.tag) walk(k, `${steps}/${++els * 2}${k.id ? `[${k.id}]` : ""}`);
      else texts++;
    }
    return texts;
  };
  const block = (el, steps) => {
    let raw = "";
    const from = [];
    const collect = (e, at) => {
      let els = 0;
      let texts = 0;
      for (const k of e.kids) {
        if (k.tag) {
          els++;
          if (!SILENT.has(k.tag.toLowerCase())) collect(k, `${at}/${els * 2}${k.id ? `[${k.id}]` : ""}`);
        } else {
          const step = `${at}/${texts++ * 2 + 1}`;
          const t = xml ? decode(k.text) : k.text;
          for (let i = 0; i < t.length; i++) (raw += t[i]), from.push([step, i]);
        }
      }
    };
    collect(el, steps);
    const { text, at } = cut.clean(raw);
    if (!/\p{L}/u.test(text)) return;
    n++;
    if (!heading && /^h[1-4]$/i.test(el.tag)) heading = text.slice(0, 120);
    for (const [a, b] of cut.sentences(text)) {
      const [step, i] = from[at[a]];
      out.push({ text: text.slice(a, b).trim(), cfi: `epubcfi(${base}!${step}:${i})`, block: n });
    }
  };
  const at = root.kids.filter((k) => k.tag).indexOf(body);
  walk(body, `/${(at + 1) * 2}${body.id ? `[${body.id}]` : ""}`);
  return { list: out, heading };
}

// ---------- A book ----------
const books = new Map(); // file|mtime -> promise of a book
const last = (map, key, max, make) => {
  const had = map.get(key);
  map.delete(key);
  const v = had || make();
  map.set(key, v);
  for (const k of map.keys()) if (map.size > max) map.delete(k);
  if (!had) v.catch(() => map.delete(key));
  return v;
};
function open(file) {
  return last(books, `${file}|${fs.statSync(file).mtimeMs}`, KEEP_BOOKS, async () => {
    const zip = await JSZip.loadAsync(await fs.promises.readFile(file));
    const container = await zip.file("META-INF/container.xml")?.async("string");
    const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
    const opf = (opfPath && (await zip.file(opfPath)?.async("string"))) || "";
    const pack = parseDocument(opf.replace(/^\uFEFF/, ""), { xmlMode: true }).children.find((c) => c.type === "tag");
    const tags = (el) => (el?.children || []).filter((c) => c.type === "tag");
    const local = (el) => el.name.replace(/^.*:/, "");
    const top = tags(pack);
    const spineAt = top.findIndex((e) => local(e) === "spine");
    const manifest = new Map(tags(top.find((e) => local(e) === "manifest")).map((e) => [e.attribs.id, e.attribs.href]));
    const spine = tags(top[spineAt]).filter((e) => local(e) === "itemref").map((e, i) => {
      const href = manifest.get(e.attribs.idref) || "";
      const name = path.posix.normalize(path.posix.join(path.posix.dirname(opfPath), href));
      const f = href && (zip.file(name) || zip.file(safeDecode(name)));
      return { f, href, size: f?._data?.uncompressedSize || 0, base: `/${(spineAt + 1) * 2}/${(i + 1) * 2}${e.attribs.id ? `[${e.attribs.id}]` : ""}` };
    });
    // The chapters' text only: the whole file, with its pictures, can be tens of megabytes on a small machine.
    for (const s of spine) s.source = s.f && READ.test(s.f.name) ? await s.f.async("string") : null;
    for (const s of spine) (s.name = s.f?.name || ""), delete s.f;
    const said = tags(top.find((e) => local(e) === "metadata")).find((e) => local(e) === "language")?.children?.[0]?.data;
    return { spine, lang: /^\s*([a-z]{2})\b/i.exec(said || "")?.[1]?.toLowerCase() || "", chapters: new Map() };
  });
}
function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
// -> { list, heading, pieces }: the chapter's sentences and its whole pieces.
function chapter(book, index) {
  const it = book.spine[index];
  return last(book.chapters, index, KEEP_CHAPTERS, async () => {
    if (!it?.source) return { list: [], heading: "" };
    return sentencesOf(tree(it.source, it.name), it.base, !/\.html?$/i.test(it.name));
  });
}

// ---------- Pieces ----------
// A piece's id is «chapter.first sentence.last sentence»: the app asks for its sound by it.
const ID = /^(\d{1,5})\.(\d{1,6})\.(\d{1,6})$/;
function described(ch, index, piece, share) {
  const a = ch.list.indexOf(piece.parts[0]);
  return { id: `${index}.${a}.${a + piece.parts.length - 1}`, chapter: ch.heading, chars: piece.text.length, parts: piece.parts.map((s) => s.text.length), text: piece.text, share };
}
// The pieces from a place on, `many` at most. `place`: a CFI («» = the book's start), or { after: id }.
async function from(book, place, many = 4) {
  let index = 0;
  let at = 0;
  const key = typeof place === "string" ? cfiKey(place) : null;
  const after = ID.exec(place?.after || "");
  if (after) (index = +after[1]), (at = +after[3] + 1);
  else if (key) index = Math.max(0, Math.min(book.spine.length - 1, key[1] / 2 - 1));
  const out = [];
  for (let first = true; index < book.spine.length && out.length < many; index++, at = 0, first = false) {
    const ch = await chapter(book, index).catch(() => null);
    if (!ch?.list.length) continue;
    // The sentence at the place, as listen.js `begin` has it: the one before the first that starts later.
    if (first && key) {
      const n = ch.list.findIndex((s) => later(cfiKey(s.cfi), key));
      at = n < 0 ? ch.list.length - 1 : Math.max(0, n - 1);
    }
    if (at >= ch.list.length) continue;
    for (const p of cut.pieces(ch.list, index, at, first && !after)) out.push(described(ch, index, p));
  }
  return out.slice(0, many);
}
const later = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] > b[i];
  return a.length > b.length;
};
// The whole piece a sentence is in and how far in it stands: when its sound is already made, the book goes on at once.
async function whole(book, id) {
  const m = ID.exec(id);
  const ch = m && (await chapter(book, +m[1]));
  if (!ch?.list.length) return null;
  const s = ch.list[+m[2]];
  const p = cut.pieces(ch.list, +m[1]).find((x) => x.parts.includes(s));
  if (!p) return null;
  const d = described(ch, +m[1], p);
  const before = p.parts.slice(0, p.parts.indexOf(s)).reduce((n, x) => n + x.text.length, 0);
  return { ...d, skip: before / d.parts.reduce((n, x) => n + x, 0) };
}
// A piece by its id -> { text, before, sentences }; null when the book has no such sentences.
async function piece(book, id) {
  const m = ID.exec(String(id));
  if (!m) return null;
  const ch = await chapter(book, +m[1]);
  const parts = ch.list.slice(+m[2], +m[3] + 1);
  if (!parts.length || parts.length !== +m[3] - +m[2] + 1) return null;
  const text = parts.map((s, i) => (i && s.block !== parts[i - 1].block ? "\n" : i ? " " : "") + s.text).join("");
  // What the page gives the voice before a piece: the end of the piece it follows.
  return { text, before: +m[2] ? ch.list[+m[2] - 1].text.slice(-100) : "", parts };
}
// How far into the book a sentence is, 0..1, by the files' sizes: only for the difference from where one started.
async function share(book, id, part = 0) {
  const [, c, a] = ID.exec(String(id)) || [];
  if (c === undefined) return 0;
  const all = book.spine.reduce((n, s) => n + s.size, 0) || 1;
  const ch = await chapter(book, +c);
  const done = book.spine.slice(0, +c).reduce((n, s) => n + s.size, 0);
  return (done + book.spine[+c].size * ((+a + part) / Math.max(1, ch.list.length))) / all;
}

module.exports = { open, chapter, from, whole, piece, share };

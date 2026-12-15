// Reads an uploaded EPUB's metadata, chapters and cover (for «Про книжку» and the glossary's names).
// It once also kept pornography out of uploads with a Haiku check; Max dropped that on 2026-12-15
// («Хай пропускає. Головне щоб не російською»): only the language check stays (server/language.js).
const JSZip = require("jszip");
const { stripTags } = require("./language");
const COVER_MAX = 3_500_000; // bigger covers are left out rather than resized
const IMAGE_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };

async function epubParts(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const container = await zip.file("META-INF/container.xml")?.async("string");
  const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
  const opf = (opfPath && (await zip.file(opfPath)?.async("string"))) || "";
  const base = opfPath?.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const tag = (name) => [...opf.matchAll(new RegExp(`<dc:${name}[^>]*>([\\s\\S]*?)</dc:${name}>`, "gi"))].map((m) => stripTags(m[1]).trim()).filter(Boolean);
  const meta = { title: tag("title")[0], authors: tag("creator"), subjects: tag("subject"), description: tag("description")[0]?.slice(0, 1500) };

  const items = [...opf.matchAll(/<(?:opf:)?item\b[^>]*>/g)].map((m) => {
    const attr = (name) => m[0].match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] || "";
    return { id: attr("id"), href: decodeURIComponent(attr("href")), type: attr("media-type"), props: attr("properties") };
  });
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const spine = [...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map((m) => byId[m[1]]?.href).filter(Boolean);
  const chapters = [];
  const hrefs = []; // each chapter's file in the spine, as the OPF names it («Про книжку» finds the reader's chapter by it)
  for (const href of spine) {
    const file = zip.file(base + href) || zip.file(href);
    const text = file ? stripTags(await file.async("string")).replace(/\s+/g, " ").trim() : "";
    if (text.length > 200) chapters.push(text), hrefs.push(href);
  }

  const coverId = opf.match(/<meta\b[^>]*name="cover"[^>]*content="([^"]+)"/)?.[1] || opf.match(/<meta\b[^>]*content="([^"]+)"[^>]*name="cover"/)?.[1];
  const coverItem =
    items.find((i) => i.props.split(/\s+/).includes("cover-image")) ||
    items.find((i) => i.id === coverId && i.type.startsWith("image/")) ||
    items.find((i) => /cover/i.test(i.id + i.href) && i.type.startsWith("image/"));
  let cover = null;
  if (coverItem) {
    const data = await (zip.file(base + coverItem.href) || zip.file(coverItem.href))?.async("nodebuffer");
    const type = IMAGE_TYPES[coverItem.href.split(".").pop().toLowerCase()];
    if (data && type && data.length <= COVER_MAX) cover = { type, data };
  }
  return { meta, chapters, hrefs, cover };
}

module.exports = { epubParts };

// A book's kept «Словничок» list and its names, for the card of a selected word (renderer.js `wordCard`).
// «Словничок» itself is gone (Max 2026-12-05: «Імена й поняття» in its place): nothing is underlined any more and no
// list is made; the lists made before (server/glossary.js) and the book's people and places still give a selected
// word or name its meaning at once, before a model is asked.
window.Gloss = (() => {
  // Only the stress marks go: й and ї carry marks of their own in NFD. A soft hyphen (renderer.js shyStressed) too.
  const key = (s) => String(s || "").normalize("NFD").replace(/[̀́­]/g, "").normalize("NFC").toLowerCase().replace(/['’`ʼ]/g, "ʼ");
  let forms = null; // key -> meaning, for the book on screen
  // The book's people and places: key -> [who or what, the full name] (server/glossary.js buildNames). The card of a
  // selected capitalised word reads them, so it doesn't make up who «Васюта» is.
  let names = null;
  let book = null;

  // Called when a book opens (null when it closes).
  async function load(name) {
    forms = null;
    names = null;
    book = name;
    if (!name || !/\.epub$/i.test(name) || (settings.protectedBooks || []).includes(name)) return;
    try {
      const res = await fetch(`/api/glossary?book=${encodeURIComponent(name)}`, { credentials: "same-origin" });
      if (!res.ok || book !== name) return;
      const data = await res.json();
      if (book !== name) return;
      forms = data.forms || {};
      names = data.names || null;
    } catch {}
  }

  // The book's meaning of a selected word or expression (renderer.js shows it at once on the card).
  // A capitalised word that is one of the book's names reads the names first («Тур» is Кирило Тур, «тур» a wild ox);
  // a full name of two words or more comes before what it says («Васюті — Васюта Ніженський, ніжинський полковник»).
  const lookup = (text) => {
    const k = key(text).replace(/\s+/g, " ").trim();
    const n = /^\p{Lu}/u.test(text.trim()) && names?.[k];
    if (n) return { text: text.trim(), gloss: n[1].includes(" ") && key(n[1]) !== k ? `${n[1]}, ${n[0]}` : n[0], name: true };
    return forms?.[k] ? { text: text.trim(), gloss: forms[k] } : null;
  };

  return { load, lookup };
})();

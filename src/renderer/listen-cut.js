// How a book is cut into pieces to be read aloud: the same for the page (listen.js) and for the car
// (server/car.js), so a piece made for one is the other's too, and a place means the same to both.
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.ListenCut = make();
})(typeof self === "undefined" ? this : self, () => {
  const MAX = 900; // characters in a piece
  const FIRST = 350; // the first piece: the voice takes ~20 s to make a whole one, ~12 s this much
  const BLOCK = "p, h1, h2, h3, h4, h5, h6, li, blockquote, dd, dt, div, figcaption, td, pre";

  // A block's raw text without page marks ({103}), notes' numbers in brackets, soft hyphens and stress marks.
  // `at[i]`: where the text's i-th character stands in `raw`.
  function clean(raw) {
    const skip = new Set();
    for (const m of raw.matchAll(/\{\d+\}|\[[^\]]{0,40}\]/g)) for (let i = 0; i < m[0].length; i++) skip.add(m.index + i);
    let text = "";
    const at = [];
    for (let i = 0; i < raw.length; i++) {
      let c = raw[i];
      if (skip.has(i) || c === "\u00ad" || c === "\u0301") continue;
      if (/\s/.test(c)) {
        if (!text || text.endsWith(" ")) continue;
        c = " ";
      }
      text += c;
      at.push(i);
    }
    return { text: text.trimEnd(), at };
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
  return { MAX, FIRST, BLOCK, clean, sentences, pieces };
});

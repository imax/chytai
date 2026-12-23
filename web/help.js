// «Довідка» (/help, Max 2026-12-23): plain text, a heading and a paragraph or two a topic. The words live in help.md.
const fs = require("fs");
const path = require("path");
const { marked } = require("marked");

const text = fs.readFileSync(path.join(__dirname, "help.md"), "utf8").replace(/<!--[\s\S]*?-->/g, "");
const html = marked.parse(text).replace(/<a href="http/g, '<a target="_blank" rel="noopener" href="http');

const helpPage = ({ user, layout }) =>
  layout({
    title: "Довідка",
    description: "Як користуватися Chytai і Читалкою: англійські книжки в Libby, паперові книжки, полиця в Claude і ChatGPT.",
    user,
    path: "/help",
    canonical: "/help",
    body: `<section class="auth prose help"><h1>Довідка</h1>\n${html}</section>`,
  });

module.exports = { helpPage };

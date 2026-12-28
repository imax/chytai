// «Довідка» (/help, Max 2026-12-23): plain text, a heading and a paragraph or two a topic. The words live in help.md.
// On top the last changes from updates.md, at the end the form «Написати нам» (Max 2026-12-27; POST /help in server.js).
const fs = require("fs");
const path = require("path");
const { marked } = require("marked");

const NEWS = 3;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const text = fs.readFileSync(path.join(__dirname, "help.md"), "utf8").replace(/<!--[\s\S]*?-->/g, "");
const html = marked.parse(text).replace(/<a href="http/g, '<a target="_blank" rel="noopener" href="http');

// The newest lines of updates.md («- 26.12 · …»), read again when the file changes, as on /updates.
let news = { mtime: 0, html: "" };
function newsBlock() {
  const file = path.join(__dirname, "updates.md");
  const mtime = fs.statSync(file).mtimeMs;
  if (mtime !== news.mtime) {
    const rows = [...fs.readFileSync(file, "utf8").replace(/<!--[\s\S]*?-->/g, "").matchAll(/^- (\d{2}\.\d{2}) · (.+)$/gm)].slice(0, NEWS);
    news = {
      mtime,
      html: rows.length ? `<div class="help-news" data-block="help-news"><h2><a href="/updates">Що нового</a></h2><ul>${rows.map((r) => `<li><time>${r[1]}</time><span>${marked.parseInline(r[2])}</span></li>`).join("")}</ul></div>` : "",
    };
  }
  return news.html;
}

// write: { stamp, sent, error, form: { text, email } }. A guest may leave an address; a reader's own is known.
function writeBlock(user, { stamp = "", sent = false, error = "", form = {} } = {}) {
  const head = `<section id="write" data-block="help-write"><h2>Написати нам</h2>`;
  if (sent) return `${head}<p role="status">Дякуємо, отримали.</p></section>`;
  return `${head}
<form method="post" action="/help#write" class="form">
  <input type="hidden" name="t" value="${esc(stamp)}">${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
  <input type="text" name="website" value="" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
  <label>Помилка, ідея чи питання<textarea name="text" rows="5" required maxlength="4000">${esc(form.text)}</textarea></label>
  ${user ? "" : `<label>Ваша пошта, якщо чекаєте на відповідь<input type="email" name="email" value="${esc(form.email)}" maxlength="120" autocomplete="email"></label>`}
  <div class="actions"><button class="btn primary">Надіслати</button></div>
</form></section>`;
}

const helpPage = ({ user, layout, write }) =>
  layout({
    title: "Довідка",
    description: "Як користуватися Chytai і Читалкою: паперові книжки, полиця в Claude і ChatGPT, англійські книжки в Libby, правила сайту.",
    user,
    path: "/help",
    canonical: "/help",
    body: `<section class="auth prose help"><h1>Довідка</h1>\n${newsBlock()}\n${html}\n${writeBlock(user, write)}</section>`,
  });

module.exports = { helpPage };

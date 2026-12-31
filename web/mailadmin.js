// /admin/mail and /admin/mail/<key>: the site's letters and the page where Max changes their words (letters.js has the
// words, server.js the routes). The letter on the right redraws as he types; nothing goes to readers before «Опублікувати».
const { layout, esc } = require("./pages");
const when = (iso) => new Date(iso).toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv", day: "numeric", month: "long" });

function listPage({ user, list, sent }) {
  const row = (l) => `<tr><th><a href="/admin/mail/${l.key}">${esc(l.name)}</a><small>${esc(l.when)}</small></th><td>${sent[l.key] || `<span class="na">·</span>`}</td><td class="muted">${l.on === false ? "вимкнено" : l.edited ? `змінено ${when(l.edited)}` : ""}</td></tr>`;
  const table = (title, rows) => `<h2>${title}</h2><div class="tbl"><table class="mails"><thead><tr><th>Лист</th><th>Надіслано за 30 днів</th><th></th></tr></thead><tbody>${rows.map(row).join("")}</tbody></table></div>`;
  const body = `<section class="page-head"><div><h1>Листи</h1><p class="sub">Тексти всіх листів, які сайт шле сам. П’ятничний лист і окремий лист усім — на сторінці <a class="text-link" href="/admin/digest">Дайджест</a>.</p></div></section>
${table("Новачкам", list.filter((l) => l.group === "new"))}
${table("Коли щось сталося", list.filter((l) => l.group === "auto"))}`;
  return layout({ title: "Листи · Адмінка", user, path: "/admin", body, noindex: true });
}

function letterPage({ user, letter: l, fields, words, saved, sw, done }) {
  const long = (k) => k === "text" || k === "after";
  const input = ([k, label]) => `<label>${esc(label)}${long(k) ? `<textarea name="${k}" rows="${l.file ? 20 : 3}">${esc(words[k])}</textarea>` : `<input type="text" name="${k}" value="${esc(words[k])}">`}</label>`;
  const vars = Object.entries(l.vars).map(([k, v]) => `<code>{${k}}</code> ${esc(v)}`).join(", ");
  const body = `<section class="page-head"><div><p class="crumbs"><a href="/admin/mail">Листи</a></p><h1>${esc(l.name)}</h1><p class="sub">${esc(l.when)}.${sw && !sw.on ? " Зараз вимкнено." : ""}</p></div></section>
<div class="mailed" data-url="/admin/mail/${l.key}">
  <form class="form" id="words" autocomplete="off">
    ${done === "reset" ? `<p class="saved">Повернуто початковий текст.</p>` : ""}
    ${fields.map(input).join("\n    ")}
    <p class="hint">Вставки: ${vars}.${l.file ? " Абзаци через порожній рядок. Посилання: [текст](https://…). Кнопка окремим абзацом: Кнопка: [текст](https://…)." : ""}${l.note ? ` ${esc(l.note)}` : ""}</p>
    <p id="said" class="saved" role="status" hidden></p>
    <div class="actions"><button class="btn primary">Опублікувати</button><button class="btn" type="button" id="test">Надіслати собі</button></div>
    <p class="muted small" id="state">${saved ? `Опубліковано ${when(saved.at)}.` : "Початковий текст."}</p>
  </form>
  <div class="mailed-look"><p class="small"><span class="muted">Тема:</span> <b id="subj"></b></p><iframe id="look" sandbox title="Як виглядає лист"></iframe></div>
</div>
<div class="mailed-more">
  ${saved ? `<form method="post" action="/admin/mail/${l.key}/reset" data-ask="Повернути початковий текст? Твій зникне."><button class="text-link">Повернути початковий текст</button></form>` : ""}
  ${sw ? `<form method="post" action="/admin/mail/${l.key}/switch"${sw.on ? "" : ` data-ask="${esc(sw.ask)}"`}><input type="hidden" name="on" value="${sw.on ? 0 : 1}"><span class="muted">${esc(sw.what)}: ${sw.on ? "увімкнено" : "вимкнено"}.</span> <button class="text-link">${sw.on ? "Вимкнути" : "Увімкнути"}</button></form>` : ""}
</div>
<script>(() => {
  const box = document.querySelector(".mailed"), form = document.getElementById("words"), said = document.getElementById("said"), $ = (id) => document.getElementById(id);
  const now = () => new URLSearchParams(new FormData(form)).toString();
  let kept = now(), asked = 0, timer;
  const say = (r) => { said.hidden = !(r.ok || r.error); said.className = r.error ? "error" : "saved"; said.textContent = r.error || r.ok || ""; };
  const post = async (what) => {
    try {
      const res = await fetch(box.dataset.url + "/" + what, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: now() });
      return await res.json();
    } catch { return { error: "Немає звʼязку, спробуйте ще раз." }; }
  };
  const look = async () => {
    const n = ++asked, r = await post("preview");
    if (n !== asked) return;
    if (r.error) return say(r);
    $("subj").textContent = r.subject;
    $("look").srcdoc = r.html;
  };
  form.addEventListener("input", () => { say({}); $("state").textContent = now() === kept ? "" : "Є неопубліковані зміни."; clearTimeout(timer); timer = setTimeout(look, 400); });
  $("test").addEventListener("click", async (e) => { e.target.disabled = true; say(await post("test")); e.target.disabled = false; });
  form.addEventListener("submit", async (e) => { e.preventDefault(); const sent = now(), r = await post("publish"); say(r); if (r.ok) { kept = sent; $("state").textContent = now() === kept ? "" : "Є неопубліковані зміни."; } });
  for (const f of document.querySelectorAll("form[data-ask]")) f.addEventListener("submit", (e) => { if (!confirm(f.dataset.ask)) e.preventDefault(); else kept = now(); });
  addEventListener("beforeunload", (e) => { if (now() !== kept) e.preventDefault(); });
  look();
})();</script>`;
  return layout({ title: `${l.name} · Листи`, user, path: "/admin", body, noindex: true });
}

module.exports = { listPage, letterPage };

// The words of every letter the site sends by itself, in one place (Max, 2026-12-31: «адмінка з імейлами», «я б міг сам
// міняти їх через сайт»). He edits them on /admin/mail; what he publishes is kept in meta `letter:<key>` and used from
// the next letter on, in the page's process and in the jobs' (read from the database each time). Nothing kept = the words
// written here or in the letter's .md file. Two sorts:
// - `file`: the whole letter is text, Markdown as in welcome-mail.md (fields subject and text);
// - `fields`: a letter with someone's words, a book or an event inside; only the words around them are edited.
// The Friday letter and the one-off one have their own page, /admin/digest.
const fs = require("fs");
const path = require("path");
const M = require("./mailhtml");
const SITE = "https://chytai.org.ua";

const READER = { name: "імʼя читача", username: "його нікнейм", site: "адреса сайту" };
const LETTERS = [
  { key: "welcome", group: "new", name: "Вітальний", when: "Одразу після реєстрації", file: "welcome-mail.md", vars: READER },
  { key: "tip-shelf", group: "new", name: "Перенести полицю", when: "2-й день: менше 5 книжок і нічого не імпортовано", file: "tip-shelf.md", vars: READER },
  { key: "tip-chats", group: "new", name: "Полиця в Claude і ChatGPT", when: "5-й день: 5 книжок і більше, чат не підключено", file: "tip-chats.md", vars: READER },
  { key: "tip-places", group: "new", name: "Де взяти книжку", when: "7-й день: свої книгарні й бібліотеки не вибрано", file: "tip-places.md", vars: READER },
  { key: "applink", group: "new", name: "Читалка на телефон", when: "Хтось попросив посилання на застосунок на сторінці Читалки", file: "applink-mail.md", vars: { site: "адреса сайту" } },
  {
    key: "code", group: "auto", name: "Код входу", when: "Читач входить чи реєструється", vars: { code: "код" },
    fields: [["subject", "Тема", "{code} — код для входу в Chytai"], ["heading", "Заголовок", "Код для входу"], ["text", "Текст під кодом", "Він діє 10 хвилин. Якщо ви не просили код, просто не зважайте на цей лист."]],
  },
  {
    key: "follow", group: "auto", name: "Хтось стежить", when: "Хтось уперше почав стежити за полицею читача", vars: { name: "хто стежить" },
    fields: [["subject", "Тема й заголовок", "{name} тепер стежить за вашою полицею"], ["text", "Текст", "Ваші оцінки й нотатки будуть у них першими в стрічці."], ["button", "Кнопка", "Що читає {name}"]],
  },
  {
    key: "helpful", group: "auto", name: "Відгук найкорисніший", when: "Відгук став першим на сторінці книжки", vars: { book: "назва книжки", readers: "«Три читачі позначили»" },
    fields: [["subject", "Тема й заголовок", "Ваш відгук на «{book}» тепер найкорисніший"], ["text", "Перед відгуком", "{readers} його корисним, тож тепер він перший на сторінці книжки."], ["after", "Після відгуку", "Дякуємо, що допомагаєте Chytai ставати кращим!"], ["button", "Кнопка", "Подивитися відгук"]],
  },
  {
    key: "want", group: "auto", name: "«Хочу» зʼявилась", when: "Книжка з «Хочу прочитати» вийшла, є в продажу чи безкоштовно", vars: { book: "назва книжки", books: "«3 книжки»" },
    fields: [["sale", "Тема: вже в продажу", "«{book}» вже в продажу"], ["uk", "Тема: вийшла українською", "«{book}» вийшла українською"], ["soon", "Тема: анонс українською", "«{book}» виходить українською"], ["audio", "Тема: аудіокнига", "«{book}» вийшла аудіокнигою"], ["free", "Тема: Вільна полиця", "«{book}» є на Вільній полиці"], ["many", "Тема: кілька книжок", "Новини з вашого «Хочу прочитати»: {books}"], ["button", "Кнопка, коли книжка є в Читалці", "Читати в Читалці"]],
  },
  {
    key: "calremind", group: "auto", name: "Подія завтра", when: "За день до події, на яку читач хотів піти", vars: { event: "назва події", n: "скільки подій" },
    fields: [["subject", "Тема", "Завтра: {event}"], ["heading", "Заголовок", "Завтра подія"], ["subjects", "Тема, коли подій кілька", "Завтра {n} події, на які ви хотіли піти"], ["headings", "Заголовок, коли подій кілька", "Завтра події"], ["button", "Кнопка", "Сторінка події"]],
  },
  {
    key: "calwatch", group: "auto", name: "Подія автора чи книжки", when: "Зʼявилась подія того, за ким читач стежить", vars: { event: "назва події", n: "скільки подій" },
    fields: [["subject", "Тема", "Подія: {event}"], ["heading", "Заголовок", "Зʼявилась подія"], ["subjects", "Тема, коли подій кілька", "Нові події: {n}"], ["headings", "Заголовок, коли подій кілька", "Зʼявились події"], ["button", "Кнопка", "Сторінка події"]],
  },
  {
    key: "club-topic", group: "auto", name: "Нова тема в Клубі", when: "На нову тему вже хтось відповів", vars: { name: "хто почав тему", topic: "назва теми" },
    fields: [["subject", "Тема", "Клуб Chytai: {topic}"], ["lead", "Рядок над темою", "Нова тема в Клубі Chytai від {name}"], ["spoiler", "Замість тексту зі спойлерами", "У темі можуть бути спойлери, тож текст тут не показуємо."], ["button", "Кнопка", "Долучитися до обговорення"]],
  },
  {
    key: "club", group: "auto", name: "Відповідь у темі Клубу", when: "Відповідь у темі, яку читач почав або де відповідав", vars: { name: "хто відповів", topic: "назва теми" },
    fields: [["subject", "Тема", "Клуб Chytai: {topic}"], ["lead", "Рядок над темою", "Нова відповідь від {name} у темі"], ["button", "Кнопка", "Відповісти"]],
  },
  {
    key: "mention", group: "auto", name: "Згадка в Клубі", when: "Хтось написав @нікнейм читача", vars: { name: "хто згадав", mentioned: "«згадала», «згадав» чи «згадав(ла)»", where: "де саме, «у темі «…»»" },
    fields: [["subject", "Тема", "{name} {mentioned} вас у Клубі Chytai"], ["lead", "Рядок над текстом", "{name} {mentioned} вас {where}"], ["button", "Кнопка", "Відповісти"]],
  },
  {
    key: "summary", group: "auto", name: "Решта новин за день", when: "Листів про своє назбиралося понад 4 за день", vars: { news: "«3 новини»" },
    fields: [["subject", "Тема й заголовок", "Ще {news} для вас на Chytai"], ["text", "Текст", "Щоб не слати багато листів за день, решту зібрали в один."]],
  },
  { key: "giveaway", group: "auto", name: "Переможцю розіграшу", when: "Надсилаєш його сам після розіграшу", file: "giveaway-mail.md", vars: { certificate: "код сертифіката", site: "адреса сайту" }, must: "certificate" },
  { key: "giveaway-week", group: "auto", name: "Розіграш триває", when: "Після розіграшу, усім. Надсилаєш його сам зі сторінки «Читачі»", file: "giveaway-week.md", vars: { winners: "переможці з посиланнями", draw: "«неділю, 10 січня, о 19:00»", ...READER } },
];
const get = (key) => LETTERS.find((l) => l.key === key) || null;
const fieldsOf = (l) => l.fields || [["subject", "Тема"], ["text", "Текст"]];

let db = null;
const init = (d) => (db = d);

// The words written in the code: { field: words }.
function defaults(l) {
  if (l.fields) return Object.fromEntries(l.fields.map(([k, , v]) => [k, v]));
  const [first, ...rest] = fs.readFileSync(path.join(__dirname, l.file), "utf8").trim().split("\n");
  return { subject: first.replace(/^Тема:\s*/, ""), text: rest.join("\n").trim() };
}
const saved = (key) => JSON.parse(db?.get(`letter:${key}`) || "null"); // { words, at } or null
const words = (key) => ({ ...defaults(get(key)), ...saved(key)?.words });

// What came from the form: { words } tidied, or { error }.
function read(l, body) {
  const out = {};
  for (const [k, label] of fieldsOf(l)) {
    const long = l.file && k === "text";
    let v = String(body?.[k] ?? "").replace(/\r\n?/g, "\n").trim();
    if (k !== "text" && k !== "after") v = v.replace(/\s+/g, " ");
    if (!v) return { error: `Порожнє поле «${label}».` };
    if (v.length > (long ? 20000 : 1000)) return { error: `Задовгий текст у полі «${label}».` };
    const odd = [...v.matchAll(/\{(\w*)\}/g)].find((m) => !(m[1] in l.vars));
    if (odd) return { error: `У полі «${label}» невідома вставка ${odd[0]}. Можна: ${Object.keys(l.vars).map((x) => `{${x}}`).join(", ")}.` };
    out[k] = v;
  }
  if (l.must && !out.text.includes(`{${l.must}}`)) return { error: `У тексті немає {${l.must}}, без нього лист не має сенсу.` };
  return { words: out };
}
// Published: the same words as in the code are not kept, so a later change there is seen again.
function publish(l, w) {
  const same = Object.entries(defaults(l)).every(([k, v]) => v === w[k]);
  if (same) reset(l.key);
  else db.set(`letter:${l.key}`, JSON.stringify({ words: w, at: new Date().toISOString() }));
}
const reset = (key) => db.prepare("DELETE FROM meta WHERE key = ?").run(`letter:${key}`);

// A Markdown letter's source for renderLetter (welcome-mail.js).
const source = (key, w = words(key)) => `Тема: ${w.subject}\n\n${w.text}`;

// The words with the values in: t(field) plain, h(field) HTML (`bold`: those values stand out).
function say(w, vars, bold = []) {
  const put = (s, f) => s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? f(k) : m));
  return {
    t: (k) => put(w[k], (v) => String(vars[v])),
    h: (k) => put(M.esc(w[k]), (v) => (bold.includes(v) ? `<b style="color:#1b1a17;font-weight:500">${M.esc(vars[v])}</b>` : M.esc(vars[v]))),
  };
}

// ---- the letters server.js and auth.js send ----
const unsub = (off) => ({ "List-Unsubscribe": `<${off}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
// Ready for auth.send: links marked for the click counts.
function done(kind, site, subject, text, html, off) {
  const { mailLinks } = require("./admin");
  return { subject, text: mailLinks(text, site, kind), html: mailLinks(html, site, kind, true), ...(off && { headers: unsub(off) }) };
}

function code({ code: c }, w = words("code")) {
  const s = say(w, { code: c });
  const subject = s.t("subject");
  // The first line stays as it is: phones find the code by it.
  const text = `Ваш код для входу на chytai.org.ua: ${c}\n\n${s.t("text")}`;
  const html = M.letter({ site: SITE, title: subject, heading: s.h("heading"), body: `<div style="font-family:${M.SERIF};font-size:40px;letter-spacing:.12em;margin:20px 0 0;color:#1b1a17">${M.esc(c)}</div>${M.paras(s.t("text"), { serif: false })}`, footer: "" });
  return { subject, text, html };
}

function follow({ follower, off, site }, w = words("follow")) {
  const s = say(w, { name: follower.name });
  const subject = s.t("subject");
  const href = `${site}${follower.href}`;
  const text = [`${subject}.`, "", s.t("text"), "", `${s.t("button")}: ${href}`, "", `Це єдиний лист про цього читача. Не хочете таких листів: ${off}`, `Інші налаштування: ${site}/settings`].join("\n");
  const html = M.letter({ site, title: subject, heading: s.h("subject"), body: M.paras(s.t("text"), { serif: false }), button: { text: s.t("button"), href }, off: { href: off, text: "Не надсилати таких листів" } });
  return done("follow", site, subject, text, html, off);
}

function mention({ by, mentioned, where, said, href, off, site }, w = words("mention")) {
  const s = say(w, { name: by.name, mentioned, where }, ["name"]);
  const subject = s.t("subject");
  const quote = String(said).trim().slice(0, 600);
  const text = [`${s.t("lead")}:`, "", quote, "", `${s.t("button")}: ${site}${href}`, "", `Не хочете таких листів: ${off}`].join("\n");
  const html = M.letter({ site, title: subject, section: "Клуб", kicker: s.h("lead"), body: M.quote(quote), button: { text: s.t("button"), href: `${site}${href}` }, off: { href: off, text: "Не надсилати листів про згадки" } });
  return done("mention", site, subject, text, html, off);
}

function club({ by, topic, said, href, off, site }, w = words("club")) {
  const s = say(w, { name: by.name, topic: topic.title }, ["name"]);
  const subject = s.t("subject");
  const quote = String(said).trim().slice(0, 1500);
  const text = [`${s.t("lead")} «${topic.title}»:`, "", quote, "", `${s.t("button")}: ${site}${href}`, "", `Не стежити за цією темою: ${off}`, `Усі листи Клубу: ${site}/settings/mail`].join("\n");
  const html = M.letter({ site, title: topic.title, section: "Клуб", kicker: s.h("lead"), heading: `<a href="${M.esc(site + topic.href)}" style="color:#1b1a17;text-decoration:none">${M.esc(topic.title)}</a>`, body: M.quote(quote), button: { text: s.t("button"), href: `${site}${href}` }, off: { href: off, text: "Не стежити за цією темою" } });
  return done("club", site, subject, text, html, off);
}

// events: [{ title, when, href }]
function calremind({ events, off, site }, w = words("calremind")) {
  const one = events.length === 1;
  const s = say(w, { event: events[0].title, n: events.length });
  const subject = s.t(one ? "subject" : "subjects");
  const text = [`${s.t(one ? "heading" : "headings")}:`, "", events.map((e) => `${e.title}\n${e.when}\n${site}${e.href}`).join("\n\n"), "", `Не нагадувати: ${off}`].join("\n");
  const body = events.map((e) => `<p style="margin:0 0 14px"><a href="${M.esc(`${site}${e.href}`)}"><b>${M.esc(e.title)}</b></a><br>${M.esc(e.when)}</p>`).join("");
  const html = M.letter({ site, title: subject, heading: s.h(one ? "heading" : "headings"), body, button: one ? { text: s.t("button"), href: `${site}${events[0].href}` } : null, off: { href: off, text: "Не нагадувати про події" } });
  return done("calremind", site, subject, text, html, off);
}

// events: [{ title, when, why, href }]
function calwatch({ events, off, site }, w = words("calwatch")) {
  const one = events.length === 1;
  const s = say(w, { event: events[0].title, n: events.length });
  const subject = s.t(one ? "subject" : "subjects");
  const text = [`${s.t(one ? "heading" : "headings")}:`, "", events.map((e) => `${e.title}\n${e.when}\n${e.why}\n${site}${e.href}`).join("\n\n"), "", `Не стежити: ${off}`].join("\n");
  const body = events.map((e) => `<p style="margin:14px 0 0;font-size:15px;line-height:1.45"><a href="${M.esc(site + e.href)}" style="font-family:${M.SERIF};font-size:18px;color:#1b1a17;text-decoration:none">${M.esc(e.title)}</a><br><span style="color:#266741;font-weight:500">${M.esc(e.when)}</span><br><span style="color:#6b675f">${M.esc(e.why)}</span></p>`).join("");
  const html = M.letter({ site, title: subject, heading: s.h(one ? "heading" : "headings"), body, button: one ? { text: s.t("button"), href: `${site}${events[0].href}` } : null, off: { href: off, text: "Не стежити за подіями" } });
  return done("calwatch", site, subject, text, html, off);
}

module.exports = { LETTERS, get, fieldsOf, init, defaults, saved, words, read, publish, reset, source, say, code, follow, mention, club, calremind, calwatch };

// «Адмінка» (Max 2026-11-20: «адмінстатистику читалки прямо в читалці, в моєму аккаунті, щоб воно не відправляло на
// сайт»): the owner's page in the panel, the same sections as the site's /admin/reader (web/admin.js readerAppPage),
// drawn from GET /api/admin (server/index.js collectStats). Names and titles stay plain text: nothing leads to the site.
// home.js shows it as page «admin»; «Вимкнути» / «Увімкнути» go through data-act="admin-off".
(() => {
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ESC[c]);
  const fmtN = (v) => Number(v || 0).toLocaleString("uk-UA");
  const n = (v) => (v ? fmtN(v) : `<span class="m">·</span>`);
  const usd = (v) => (v == null ? "—" : v > 0 && v < 0.01 ? "<$0,01" : `$${v.toFixed(2).replace(".", ",")}`);
  const mins = (m) => (m < 120 ? `${fmtN(m)} хв` : `${fmtN(Math.round(m / 60))} год`);
  const short = (day) => `${Number(day.slice(8, 10))}.${day.slice(5, 7)}`;
  const fileTitle = (name) => String(name || "").split("/").pop().replace(/\.(epub|pdf|fb2|mobi|azw3?|paper)$/i, "");
  const ago = (ts) => {
    if (!ts) return "—";
    const min = Math.round((Date.now() - ts) / 60000);
    if (min < 2) return "щойно";
    if (min < 60) return `${min} хв тому`;
    const h = Math.round(min / 60);
    return h < 36 ? `${h} год тому` : `${Math.round(h / 24)} дн тому`;
  };
  const head = (title) => `<div class="r-sec-head"><h2>${title}</h2></div>`;
  // A column name starting with «~» is a text column (left, wraps).
  const tbl = (cols, rows, cls = "") => `<div class="r-adm-tbl"><table class="r-adm${cls ? ` ${cls}` : ""}"><thead><tr>${cols.map((c) => (c.startsWith("~") ? `<th class="tx">${c.slice(1)}</th>` : `<th>${c}</th>`)).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const note = (t) => `<p class="r-adm-note">${t}</p>`;
  const who = (r, id = r.id) => `${esc(r.name || r.username || id)}${r.username ? ` <span class="m u">@${esc(r.username)}</span>` : ""}`;
  const tile = (v, label, sub = "") => `<div class="r-jt"><b>${v}</b><span>${label}</span>${sub ? `<small>${sub}</small>` : ""}</div>`;

  const DEV = { "iphone-app": "iPhone, застосунок", "android-app": "Android, застосунок", "mac-app": "Mac, застосунок", app: "Застосунок", "iphone-browser": "iPhone, браузер", "android-browser": "Android, браузер", "desktop-browser": "Компʼютер, браузер" };
  const VIEW = { "home:home": "Головна", "home:discover": "Відкрити", "home:notes": "Нотатки", "home:wish": "Хочу прочитати", "home:club": "Клуб", pdf: "PDF", book: "книжка", other: "інше" };

  // «Адмінка» about people (Max 2026-12-20: «хочу бачити людей, хто користується читалкою: скільки часу, що роблять,
  // скільки книжок, що читають»; variant Б of the canvas): a line about the week, a row per person who read in 30 days
  // (30 squares, one a day, the book now and its place, hours), the row opens a card with the rest. Max is a row there too since 2026-12-25 (bot №21), not in the line.
  const plural = (v, one, few, many) => {
    const n = Math.abs(v) % 100, d = n % 10;
    return `${fmtN(v)} ${n > 10 && n < 20 ? many : d === 1 ? one : d >= 2 && d <= 4 ? few : many}`;
  };
  const hours = (m) => (m < 60 ? `${fmtN(m)} хв` : `${(m / 60).toFixed(1).replace(".", ",").replace(",0", "")} год`);
  const MONTHS = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
  const longDay = (day) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
  const dayOf = (ts) => new Date(ts).toLocaleDateString("sv-SE");
  const daysAgo = (day) => Math.round((Date.parse(new Date().toLocaleDateString("sv-SE")) - Date.parse(day)) / 86400000);
  const level = (m) => (m <= 0 ? 0 : m < 10 ? 1 : m < 30 ? 2 : m < 60 ? 3 : 4);
  const PDEV = { "iphone-app": "iPhone, застосунок", "android-app": "Android, застосунок", "mac-app": "Mac, застосунок", app: "застосунок", "iphone-browser": "iPhone, браузер", "android-browser": "Android, браузер", "desktop-browser": "компʼютер" };
  const bookName = (b) => esc(b.title || fileTitle(b.book));
  const bookState = (b) => (b.finished ? `дочитано ${short(dayOf(b.finished))}` : b.abandoned ? `покинуто${b.pct != null ? ` на ${fmtN(b.pct)}%` : ""}` : b.pct != null ? `${fmtN(b.pct)}%` : "");

  function personRow(p, days) {
    const monthAgo = days[0];
    const b = p.books[0];
    const quiet = daysAgo(p.lastDay);
    const bits = [b ? bookState(b) : "", quiet >= 7 ? `${plural(quiet, "день", "дні", "днів")} без читання` : "", p.since && dayOf(p.since) >= monthAgo ? `уперше ${short(dayOf(p.since))}` : ""].filter(Boolean);
    const pct = b ? (b.finished ? 100 : b.pct || 0) : 0;
    return `<summary class="r-pp-row">
      <span class="r-pp-who"><b>${esc(p.name || p.username)}</b><small>${esc(PDEV[p.dev] || "")}${p.off ? " · вимкнено" : ""}</small></span>
      <span class="r-pp-cal" aria-hidden="true">${p.day30.map((m, i) => `<i class="l${level(m)}" title="${short(days[i])}: ${fmtN(m)} хв"></i>`).join("")}</span>
      <span class="r-pp-book">${b ? `<span class="t">${bookName(b)}</span>` : ""}<span class="r-pp-line"><span class="r-pp-bar"><i style="width:${pct}%"></i></span><small>${bits.join(" · ")}</small></span></span>
      <span class="r-pp-h">${hours(p.min30)}</span>
    </summary>`;
  }

  function personCard(p) {
    const avg = p.daysAll ? Math.round(p.minAll / p.daysAll) : 0;
    const facts = [
      p.username ? `@${esc(p.username)}` : "",
      p.since ? `з ${longDay(dayOf(p.since))}` : "",
      esc(PDEV[p.dev] || ""),
      `у бібліотеці ${plural(p.library, "книжка", "книжки", "книжок")}`,
    ].filter(Boolean).join(" · ");
    const reading = `Читання ${plural(p.daysAll, "день", "дні", "днів")}, ${hours(p.minAll)}${p.daysAll > 1 ? `, у середньому ${fmtN(avg)} хв на день` : ""}${p.best.min > avg && p.daysAll > 2 ? `, найбільше ${fmtN(p.best.min)} хв (${short(p.best.day)})` : ""}.`;
    const books = p.books.map((b) => `<li><span class="t">${bookName(b)}${b.authors?.length ? ` <small>${esc(b.authors.join(", "))}</small>` : ""}${b.paper ? ` <small>паперова</small>` : ""}</span><span class="s">${bookState(b) || "—"}</span><span class="s">${hours(b.min)}, ${plural(b.days, "день", "дні", "днів")}</span><span class="s">${b.first === b.last ? short(b.first) : `${short(b.first)}–${short(b.last)}`}</span></li>`).join("");
    const uses = `Пояснень ${fmtN(p.explains)}${p.explains30 && p.explains30 !== p.explains ? ` (за 30 днів ${fmtN(p.explains30)})` : ""} · нотаток ${fmtN(p.notes)}${p.cost30 ? ` · Claude за 30 днів ${usd(p.cost30)}` : ""}`;
    return `<div class="r-pp-card"><p>${facts}</p><p>${reading}</p>${books ? `<ul class="r-pp-books">${books}</ul>` : ""}<p class="r-pp-uses"><span>${uses}</span>${p.owner ? "" : `<button class="r-adm-btn${p.off ? "" : " danger"}" data-act="admin-off" data-id="${esc(p.id)}" data-off="${p.off ? "" : "1"}">${p.off ? "Увімкнути" : "Вимкнути"}</button>`}</p></div>`;
  }

  function peopleHtml(s) {
    const pp = s.people;
    if (!pp) return `<section class="r-adm-page"><h1 class="r-jh">Адмінка</h1></section>`;
    const monthAgo = pp.days[0];
    // A row for whoever read 5 minutes or more in 30 days; the rest is one line of names.
    const rows = pp.recent.filter((p) => p.min30 >= 5 || p.week >= 2);
    const glimpse = pp.recent.filter((p) => !rows.includes(p));
    const fresh = pp.fresh || [];
    const freshRead = fresh.filter((f) => f.min > 0);
    const lead = [
      pp.week.readers ? `За 7 днів читали ${plural(pp.week.readers, "людина", "людини", "людей")}, разом ${hours(pp.week.min)}.` : "За 7 днів ніхто не читав.",
      pp.week.regular.length ? `Майже щодня: ${pp.week.regular.map(esc).join(", ")}.` : "",
      `За 30 днів ${plural(fresh.length, "новий акаунт", "нові акаунти", "нових акаунтів")}, читали ${fmtN(freshRead.length)}${pp.finished30 ? `; дочитано ${plural(pp.finished30, "книжку", "книжки", "книжок")}` : ""}.`,
    ].filter(Boolean).join(" ");
    let out = `<section class="r-adm-page"><h1 class="r-jh">Адмінка</h1><p class="r-pp-lead">${lead}</p></section>`;
    out += `<section class="r-adm-sec">${head(`Хто читав за 30 днів · ${fmtN(rows.length)}`)}${rows.length
      ? `<div class="r-pp-head"><span></span><span class="r-pp-cal"><span>${short(pp.days[0])}</span><span>сьогодні</span></span><span>Зараз читає</span><span class="r-pp-h">За 30 днів</span></div>
        ${rows.map((p) => `<details class="r-pp">${personRow(p, pp.days)}${personCard(p)}</details>`).join("")}
        <p class="r-pp-legend">Хвилин на день: <i class="l0"></i>0 <i class="l1"></i>до 10 <i class="l2"></i>до 30 <i class="l3"></i>до години <i class="l4"></i>більше. Рядок відкривається.</p>${glimpse.length ? note(`На кілька хвилин заглядали: ${glimpse.map((p) => `${esc(p.name || p.username)} <span class="m">${fmtN(p.min30)} хв</span>`).join(", ")}.`) : ""}`
      : note("За 30 днів ніхто не читав.")}</section>`;
    if (fresh.length) {
      const idle = fresh.length - freshRead.length;
      out += `<section class="r-adm-sec">${head(`Нові за 30 днів · ${fmtN(fresh.length)}`)}<p class="r-pp-chips">${freshRead.map((f) => `<span>${esc(f.name || f.username)} <small>${hours(f.min)}</small></span>`).join("")}</p>${idle ? note(`Ще ${fmtN(idle)} увійшли й не читали.`) : ""}</section>`;
    }
    if (pp.earlier.length) {
      out += `<section class="r-adm-sec"><details class="r-adm-more"><summary>Ще ${fmtN(pp.earlier.length)} читали раніше</summary>${tbl(["Хто", "~Остання книжка", "Усього", "Днів", "Востаннє"], pp.earlier.map((p) => `<tr><th>${who(p)}</th><td class="tx">${p.lastBook ? `${bookName(p.lastBook)}${bookState(p.lastBook) ? ` <span class="m">${bookState(p.lastBook)}</span>` : ""}` : "—"}</td><td>${hours(p.minAll)}</td><td>${fmtN(p.daysAll)}</td><td>${short(p.lastDay)}</td></tr>`))}</details></section>`;
    }
    return out;
  }

  // Everything that is not about people (Max 2026-12-20): the old page, folded under «Технічне».
  function technical(s) {
    const sum = (xs, f) => xs.reduce((a, x) => (a == null || f(x) == null ? null : a + f(x)), 0);
    const week = s.users.filter((u) => u.activeWeek);
    let out = `<section class="r-adm-sec">
      <div class="r-jtiles">${tile(fmtN(week.length), "читачів за 7 днів")}${tile(fmtN(s.totals.week), "пояснень за 7 днів", `${fmtN(s.totals.today)} сьогодні`)}${s.notes ? tile(fmtN(s.notes.week), "нотаток за 7 днів", `${fmtN(s.notes.today)} сьогодні`) : ""}${tile(usd(sum(s.days.slice(0, 30), (d) => d.cost)), "Claude за 30 днів")}</div></section>`;

    // Readers: those who opened something; the last 7 days first, the rest folded.
    const users = s.users.filter((u) => u.lastBook || u.read30 || u.total || u.notesTotal);
    const idle = s.users.length - users.length;
    const off = (u) => (u.owner ? "" : `<button class="r-adm-btn${u.off ? "" : " danger"}" data-act="admin-off" data-id="${esc(u.id)}" data-off="${u.off ? "" : "1"}">${u.off ? "Увімкнути" : "Вимкнути"}</button>`);
    const last = (u) => (u.lastBook ? `${esc(u.lastTitle || fileTitle(u.lastBook))}${u.lastOpened ? ` <span class="m">${ago(u.lastOpened)}</span>` : ""}` : `<span class="m">—</span>`);
    // The device last used (server/index.js deviceOf): the app on iOS / Android / Mac, or the web.
    const DEV = { "iphone-app": "iOS", "android-app": "Android", "mac-app": "Mac", app: "застосунок", "iphone-browser": "веб, iPhone", "android-browser": "веб, Android", "desktop-browser": "веб" };
    const dev = (u) => (u.dev ? esc(DEV[u.dev] || u.dev) : `<span class="m">—</span>`);
    const readersTbl = (list) => tbl(["Читач", "Пристрій", "~Читає", "Хв сьогодні", "7 днів", "30", "Пояснень, 7 дн.", "Нотаток, 7 дн.", "Claude, 30 дн.", ""],
      list.map((u) => `<tr${u.owner ? ' class="me"' : ""}><th>${who(u)}${u.off ? ` <span class="m">вимкнено</span>` : ""}</th><td class="tx">${dev(u)}</td><td class="tx">${last(u)}</td><td>${n(u.readToday)}</td><td>${n(u.readWeek)}</td><td>${n(u.read30)}</td><td>${n(u.week)}</td><td>${n(u.notesWeek)}</td><td>${u.cost30 ? usd(u.cost30) : n(0)}</td><td>${off(u)}</td></tr>`));
    const recent = users.filter((u) => u.activeWeek);
    const older = users.filter((u) => !u.activeWeek);
    out += `<section class="r-adm-sec">${head("Усі акаунти")}
      ${note(`За 7 днів читали ${fmtN(week.length)} з ${fmtN(s.users.length)}, разом ${mins(s.users.reduce((a, u) => a + (u.readWeek || 0), 0))}, ${fmtN(s.users.filter((u) => u.readWeek >= 15).length)} по 15+ хв.`)}
      ${recent.length ? readersTbl(recent) : note("За 7 днів ніхто не заходив.")}
      ${older.length ? `<details class="r-adm-more"><summary>Ще ${fmtN(older.length)}, давніше 7 днів</summary>${readersTbl(older)}</details>` : ""}
      ${note(`${idle ? `Ще ${fmtN(idle)} входили, але нічого не відкрили. ` : ""}Хвилини: книжка на екрані й читач щось робив за 3 хв. Запобіжник ${fmtN(s.accountCap)} пояснень на день. «Вимкнути» закриває лише Читалку.`)}</section>`;

    const fd = s.firstDays;
    if (fd?.signed) {
      const step = (v) => `${fmtN(v)} <span class="m">${fmtN(Math.round((100 * v) / fd.signed))}%</span>`;
      out += `<section class="r-adm-sec">${head("Перші дні")}${tbl(["", ""], [["Зареєструвались за 60 днів", fmtN(fd.signed)], ["Відкрили книжку", step(fd.opened)], ["Прочитали 10 хв за перший тиждень", step(fd.ten)], ["Читали у два різні дні", step(fd.twoDays)]].map(([a, b]) => `<tr><th>${a}</th><td>${b}</td></tr>`), "kv")}</section>`;
    }

    const st = s.stops;
    const left = st ? st.left[3] + st.left[10] + st.left[50] + st.left[95] : 0;
    if (st && st.finished + st.reading + left) {
      out += `<section class="r-adm-sec">${head("Де кидають книжки")}
        ${note(`За 90 днів відкрили ${fmtN(st.finished + st.reading + left)} книжок: дочитали ${fmtN(st.finished)}, читають ${fmtN(st.reading)}, покинули ${fmtN(left)}: до 3% ${fmtN(st.left[3])}, до 10% ${fmtN(st.left[10])}, до половини ${fmtN(st.left[50])}, після половини ${fmtN(st.left[95])}.`)}
        ${st.books.length ? `<details class="r-adm-more"><summary>Покинуті книжки, новіші зверху</summary>${tbl(["Книжка", "Хто", "Де", "Востаннє"], st.books.map((r) => `<tr><th class="tx">${esc(r.title || fileTitle(r.book))}</th><td>${who(r)}</td><td>${fmtN(r.pct)}%</td><td>${ago(r.at)}</td></tr>`))}</details>` : ""}
        ${note("Покинута: 14 днів не відкривали й не дочитали до 95%.")}</section>`;
    }

    // Every feature: who saw it, who used it in 7 and 30 days, taps, mine.
    const g = (x) => (x.guests ? ` <span class="m">+ гості</span>` : "");
    const readMonth = s.users.filter((u) => u.read30 > 0).length;
    if (s.features?.length) {
      out += `<section class="r-adm-sec">${head("Функції")}${tbl(["Функція", "Бачили", "Читачів, 7 дн.", "30 дн.", "Разів", "Ви"],
        s.features.map((f) => `<tr${f.use.readers || f.use.max || f.seen?.readers ? "" : ' class="dim"'}><th>${esc(f.label)}</th><td>${f.seen ? `${fmtN(f.seen.readers)}${g(f.seen)}` : ""}</td><td>${n(f.use.readers7)}</td><td>${n(f.use.readers)}${g(f.use)}</td><td>${n(f.use.n)}</td><td>${f.use.max ? fmtN(f.use.max) : ""}</td></tr>`))}
        ${note(`Читачі, які скористались, без вас; гості окремо. «Бачили», «Разів» і «Ви» за 30 днів; «Бачили» там, де Читалка показує функцію сама. Читали за 7 днів ${fmtN(week.length)}, за 30 днів ${fmtN(readMonth)}.`)}</section>`;
    }

    const words = s.words || [];
    if (words.length) {
      const pct = (a, b) => (b ? ` <span class="m">${Math.round((100 * a) / b)}%</span>` : "");
      out += `<section class="r-adm-sec">${head("Одне слово")}${tbl(["День", "Виділили", "Одразу", "Чекали", "Коштувало"], words.map((r) => {
        const at = r.list + r.ahead;
        return `<tr><th>${short(r.day)}</th><td>${fmtN(r.all)}${r.max ? ` <span class="m">ваших ${fmtN(r.max)}</span>` : ""}</td><td>${fmtN(at)}${pct(at, r.all)}</td><td>${fmtN(Math.max(0, r.all - at))}</td><td>${usd(s.wordCost?.[r.day] || 0)}</td></tr>`;
      }))}${note("«Одразу»: значення було в словничку книжки, без запиту.")}</section>`;
    }

    const names = s.uiNames || {};
    const ui = (s.ui || []).slice(0, 40);
    out += `<section class="r-adm-sec">${head("Що натискають")}${ui.length
      ? `<details class="r-adm-more"><summary>${fmtN(ui.length)} кнопок за 30 днів</summary>${tbl(["Що", "Читачів", "Натискань"], ui.map((r) => `<tr><th>${esc(names[r.name] || r.name)}${names[r.name] ? ` <span class="m">${esc(r.name)}</span>` : ""}</th><td>${n(r.readers)}${r.guests ? ` <span class="m">+ гості</span>` : ""}</td><td>${n(r.n)}</td></tr>`))}</details>${note(`За 30 днів читали ${fmtN(readMonth)}. Гортання не рахуємо.`)}`
      : note("Ще нічого.")}</section>`;

    const devs = s.offline?.devices || [];
    const offWho = s.offline?.readers || [];
    out += `<section class="r-adm-sec">${head("Без мережі")}${devs.length
      ? tbl(["Пристрій", "Читали, хв", "Без мережі", "Відкрили", "Не було"], devs.map((r) => `<tr><th>${esc(DEV[r.dev] || r.dev)}</th><td>${n(r.read)}</td><td>${n(r.off)}</td><td>${n(r.opened)}</td><td>${n(r.missing)}</td></tr>`)) + note(`За 30 днів. ${offWho.length ? `Без мережі читали: ${offWho.map((r) => `${esc(r.name || r.username || r.id)} <span class="m">${fmtN(r.off)} хв</span>`).join(", ")}.` : "Без мережі ще ніхто не читав."}`)
      : note("Ще нічого.")}</section>`;

    const gone = s.gone?.rows || [];
    const dur = (sec) => (sec < 90 ? `${fmtN(sec)} с` : sec < 5400 ? `${fmtN(Math.round(sec / 60))} хв` : `${fmtN(Math.round(sec / 3600))} год`);
    const where = (r) => (!r.view.startsWith("home") && r.book ? `${esc(VIEW[r.view] || r.view)}: ${esc(r.title || fileTitle(r.book))}` : esc(VIEW[r.view] || r.view || "—"));
    const held = (r) => [`картинки ${fmtN(r.imgMB)} МБ`, r.canvasMB ? `PDF ${fmtN(r.canvasMB)} МБ` : "", `${fmtN(r.nodes)} елементів`, `${fmtN(r.books)} книжок`, `жила ${dur(r.up)}`].filter(Boolean).join(", ");
    out += `<section class="r-adm-sec">${head("Вивантаження")}${gone.length
      ? `${note(`За 30 днів: ${(s.gone.byDay || []).map((d) => `${short(d.day)} ${fmtN(d.n)}${d.bg ? ` (у фоні ${fmtN(d.bg)})` : ""}`).join(", ")}.`)}<details class="r-adm-more"><summary>Останні ${fmtN(gone.length)}</summary>${tbl(["Коли", "Хто", "Пристрій", "~Що на екрані", "Де", "~Що тримала"], gone.map((r) => `<tr><th>${ago(r.at)}</th><td>${r.acct ? who(r, r.acct) : `<span class="m">гість</span>`}</td><td>${esc(DEV[r.dev] || r.dev)}</td><td class="tx">${where(r)}${r.restored ? ` <span class="m">відкрили знову</span>` : ""}</td><td>${r.bg ? `у фоні${r.hid ? ` ${dur(r.hid)}` : ""}` : "<b>на екрані</b>"}</td><td class="tx">${held(r)}</td></tr>`))}</details>${note("Телефон вбиває сторінку, коли бракує пам'яті, найчастіше у фоні. «На екрані»: забагато тримала сама сторінка.")}`
      : note("Ще жодного.")}</section>`;

    const days = s.days.slice(0, 30);
    out += `<section class="r-adm-sec">${head("Вартість")}<details class="r-adm-more"><summary>По днях і моделях</summary>
      ${tbl(["День", "Пояснень", "Токенів на вході", "На виході", "Claude"], days.map((d) => `<tr><th>${short(d.day)}</th><td>${n(d.explains)}</td><td>${fmtN(d.input + d.cacheRead + d.cacheWrite)}</td><td>${fmtN(d.output)}</td><td>${usd(d.cost)}</td></tr>`))}
      ${s.models.length ? tbl(["Модель", "Запитів", "Токенів на вході", "На виході", "Claude"], s.models.map((m) => `<tr><th>${esc(m.model.replace(/^claude-/, ""))}</th><td>${fmtN(m.requests)}</td><td>${fmtN(m.input + m.cacheRead + m.cacheWrite)}</td><td>${fmtN(m.output)}</td><td>${usd(m.cost)}</td></tr>`)) : ""}
      ${note("Приблизно, за тарифами API; вхідні токени разом з кешем.")}</details></section>`;
    return out;
  }

  window.AdminView = { html: (s) => peopleHtml(s) + `<details class="r-adm-more r-adm-tech"><summary>Технічне: Claude, функції, вивантаження, усі акаунти</summary>${technical(s)}</details>` };
})();

// The reader's landing. Since 2026-12-07 (Max, board «А2 · з правками Макса» of canvas NRQirkJBsv8PqpfhEchabG): a page
// for people who read to understand (biographies, a topic, a stack of history books), one feature a row, each with a
// screenshot from a different book of Max's (never one book twice). Signing in or up is in the first screen's field
// (e-mail, code, a name for a new address: the same steps as the phone apps, through the site's /api/reader-login/*),
// Google under it. At the bottom an e-mail field asks for the phone app (`/api/reader-applink` on the site: a letter
// with the Android link and how to get into TestFlight). Pictures are build/landing-*.jpg, shot in a local reader with
// Max's books; the Odyssey one is the old landing's (landing-desk-poster.jpg). Copy is Max's: change only what he asks.

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// Google's «G», as their sign-in button guidelines ask.
const G = `<svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;
// The pictures the page shows; server/index.js serves exactly these from build/.
const PICTURES = ["landing-hero.jpg", "landing-desk-poster.jpg", "landing-index.jpg", "landing-name.jpg", "landing-paper.jpg", "landing-mentions.jpg", "landing-topics.jpg", "landing-search.jpg", "landing-og.jpg"];

const win = (src, alt, w, h) => `<div class="win"><i><b></b><b></b><b></b></i><img src="/${src}" alt="${esc(alt)}" width="${w}" height="${h}" loading="lazy"></div>`;
const phone = (src, alt) => `<div class="phone"><img src="/${src}" alt="${esc(alt)}" width="560" height="1212" loading="lazy"></div>`;
const cap = (s) => `<p class="cap">${s}</p>`;
const row = (label, title, text, pics, flip) =>
  `<section class="sec${flip ? " flip" : ""}"><div class="txt"><p class="lab">${label}</p><h2>${title}</h2><p>${text}</p></div><div class="pics">${pics}</div></section>`;

// opts: { webUrl, origin (the reader's own public address, for the link's picture), google }
function landingPage({ webUrl, origin = "https://app.chytai.org.ua", google = false }) {
  const font = (f) => `<link rel="stylesheet" href="/node_modules/@fontsource-variable/${f}">`;
  const title = "Отримуй більше від кожної книжки";
  const lead = "Пояснення складних сцен, історичний контекст, імена і назви – завжди поруч.";
  return `<!doctype html>
<html lang="uk"><head><meta charset="utf-8"><title>Читалка з AI-поясненнями · Chytai</title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="description" content="${esc(lead)}">
<meta name="theme-color" content="#f7f4ee">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Chytai">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(lead)}">
<meta property="og:url" content="${esc(origin)}/">
<meta property="og:image" content="${esc(origin)}/landing-og.jpg?v=2">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png">
<link rel="preload" as="image" href="/landing-hero.jpg">
${font("source-serif-4/opsz.css")}${font("onest/wght.css")}
<style>
  :root { color-scheme: light; --paper: #f7f4ee; --card: #fbf9f5; --ink: #1b1a17; --ink2: #3a3732; --muted: #6b675f; --hint: #8a857b; --rule: #e4dfd5; --line: #d9d2c4; --ochre: #9a6418; --ochre-h: #7f5212; --red: #b3261e;
    --serif: "Source Serif 4 Variable", "Source Serif 4", Georgia, serif; --ui: "Onest Variable", Onest, -apple-system, BlinkMacSystemFont, sans-serif; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: var(--paper); color: var(--ink); font: 16px/1.5 var(--ui); -webkit-text-size-adjust: 100%; -webkit-font-smoothing: antialiased; }
  a { color: var(--ochre); } a:hover { color: var(--ochre-h); }
  h1, h2, h3, p { margin: 0; }
  h1, h2, h3 { font-family: var(--serif); font-weight: 400; letter-spacing: -.01em; }
  input, button { font: inherit; color: inherit; }
  input::placeholder { color: var(--muted); }
  img { display: block; max-width: 100%; height: auto; }
  .wrap { max-width: 1160px; margin: 0 auto; padding: 0 40px; }

  header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-top: calc(28px + env(safe-area-inset-top)); padding-bottom: 28px; }
  .logo { display: flex; align-items: baseline; gap: 10px; }
  .logo b { font: 400 26px var(--serif); }
  .logo span { font-size: 12px; letter-spacing: .12em; color: var(--ochre); font-weight: 500; }
  .btn-line { font-size: 15px; color: var(--ink); text-decoration: none; border: 1px solid var(--rule); border-radius: 999px; padding: 8px 18px; background: var(--card); }
  .btn-line:hover { color: var(--ink); border-color: var(--line); }

  .hero { display: flex; flex-wrap: wrap; gap: 56px; align-items: center; padding-top: 40px; padding-bottom: 88px; }
  .hero .txt { flex: 1 1 380px; min-width: 0; max-width: 500px; }
  .hero h1 { font-size: 56px; line-height: 1.08; margin-bottom: 22px; text-wrap: balance; }
  .hero .lead { font-size: 20px; line-height: 1.55; color: var(--ink2); margin-bottom: 32px; text-wrap: pretty; }
  .hero .shot { flex: 1 1 520px; min-width: 0; }

  /* The e-mail field: one pill with a round ochre button inside */
  form[hidden], [hidden] { display: none !important; }
  .pill { display: flex; align-items: center; max-width: 460px; border: 1px solid var(--line); background: #fff; border-radius: 999px; padding: 6px 6px 6px 24px; }
  .pill:focus-within { border-color: var(--ochre); box-shadow: 0 0 0 3px rgba(154,100,24,.18); }
  .pill input { flex: 1 1 auto; min-width: 0; border: 0; background: none; outline: none; font-size: 17px; padding: 10px 0; }
  .pill input.code { letter-spacing: .3em; font-variant-numeric: tabular-nums; }
  .go { flex: 0 0 auto; width: 46px; height: 46px; border: 0; border-radius: 50%; background: var(--ochre); color: #fff; display: flex; align-items: center; justify-content: center; font-size: 22px; line-height: 1; cursor: pointer; }
  .go:hover { background: var(--ochre-h); } .go:disabled { opacity: .55; cursor: default; }
  .step-lab { font-size: 15px; color: var(--muted); margin-bottom: 10px; } .step-lab b { font-weight: 500; color: var(--ink); }
  .err { font-size: 14px; color: var(--red); margin-top: 10px; } .err:empty { display: none; }
  .note { font-size: 14px; color: var(--muted); margin-top: 12px; } .note a { color: var(--ochre); }
  .or { display: flex; align-items: center; gap: 12px; margin-top: 20px; font-size: 14px; color: var(--muted); }
  .g { display: inline-flex; align-items: center; gap: 8px; color: var(--ink); text-decoration: none; border: 1px solid var(--rule); background: #fff; border-radius: 999px; padding: 9px 18px 9px 14px; font-size: 15px; }
  .g:hover { color: var(--ink); border-color: var(--line); }
  .done { font-size: 16px; color: var(--ochre); }

  .win { border-radius: 12px; border: 1px solid var(--rule); overflow: hidden; box-shadow: 0 18px 40px rgba(27,26,23,.12); background: var(--card); }
  .win i { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; background: #ece7dd; }
  .win i b { width: 9px; height: 9px; border-radius: 50%; background: #d6cfc2; }
  .win img { width: 100%; }
  .phone { width: 250px; border-radius: 30px; border: 8px solid var(--ink); overflow: hidden; background: var(--ink); box-shadow: 0 18px 40px rgba(27,26,23,.18); }
  .phone img { width: 100%; border-radius: 22px; }
  .cap { font-size: 14px; line-height: 1.45; color: var(--muted); margin-top: 14px; }

  .sec { display: flex; flex-wrap: wrap; align-items: center; gap: 56px; padding-top: 72px; padding-bottom: 72px; border-top: 1px solid var(--rule); }
  .sec.flip { flex-direction: row-reverse; }
  .sec .txt { flex: 1 1 340px; min-width: 0; max-width: 440px; }
  .lab { font-size: 12px; letter-spacing: .12em; color: var(--ochre); font-weight: 500; margin-bottom: 14px; text-transform: uppercase; }
  .sec h2 { font-size: 36px; line-height: 1.15; margin-bottom: 16px; text-wrap: balance; }
  .sec .txt > p:not(.lab), .stack .txt > p:not(.lab) { font-size: 18px; line-height: 1.55; color: var(--ink2); text-wrap: pretty; }
  .pics { flex: 1 1 480px; min-width: 0; display: flex; gap: 28px; flex-wrap: wrap; justify-content: center; align-items: flex-start; }
  .pics > figure { margin: 0; }
  .pics .cap { max-width: 250px; }
  .wide { width: 100%; } .wide .cap { max-width: none; }
  .narrow { width: 100%; max-width: 300px; } .narrow .cap { max-width: none; }

  /* «Згадані книжки»: the words on top, the phone and the topics side by side under them */
  .stack { padding-top: 72px; padding-bottom: 72px; border-top: 1px solid var(--rule); }
  .stack .txt { max-width: 720px; margin-bottom: 48px; }
  .stack h2 { font-size: 36px; line-height: 1.15; margin-bottom: 16px; }
  .stack .pics { gap: 48px; align-items: center; }
  .stack .phone { width: 260px; } .stack .pics .cap { max-width: 260px; }
  .stack .topics { flex: 1 1 480px; max-width: 700px; min-width: 0; } .stack .topics .cap { max-width: none; }
  .stack .topics .win { background: var(--paper); }

  .more { display: flex; flex-wrap: wrap; gap: 40px; padding-top: 56px; padding-bottom: 72px; border-top: 1px solid var(--rule); }
  .more > div { flex: 1 1 260px; min-width: 0; border-top: 2px solid var(--ink); padding-top: 18px; }
  .more h3 { font-size: 22px; margin-bottom: 8px; }
  .more p { font-size: 16px; line-height: 1.55; color: var(--ink2); }

  .app { background: var(--ink); color: var(--paper); margin-top: 24px; }
  .app .wrap { padding-top: 72px; padding-bottom: 72px; display: flex; flex-wrap: wrap; gap: 40px; align-items: center; justify-content: space-between; }
  .app .txt { flex: 1 1 360px; min-width: 0; max-width: 480px; }
  .app h2 { font-size: 36px; line-height: 1.15; margin-bottom: 14px; }
  .app .txt p { font-size: 18px; line-height: 1.55; color: #cfc9bd; }
  .app form, .app .sent { flex: 1 1 420px; min-width: 0; max-width: 520px; }
  .app .fields { display: flex; gap: 10px; flex-wrap: wrap; }
  .app input { flex: 1 1 220px; min-width: 0; border: 1px solid #4a4740; background: #26241f; border-radius: 999px; padding: 15px 22px; font-size: 16px; color: var(--paper); outline: none; }
  .app input::placeholder { color: #9a958a; }
  .app input:focus { border-color: #b5803a; }
  .app button { flex: 0 0 auto; border: 0; background: var(--ochre); color: #fff; border-radius: 999px; padding: 15px 26px; font-size: 16px; font-weight: 500; cursor: pointer; }
  .app button:hover { background: var(--ochre-h); } .app button:disabled { opacity: .6; cursor: default; }
  .app .err { color: #f0a597; }
  .app .sent { border: 1px solid #4a4740; background: #26241f; border-radius: 16px; padding: 16px 20px; font-size: 16px; line-height: 1.5; color: var(--paper); }

  footer { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px 24px; padding-top: 28px; padding-bottom: calc(40px + env(safe-area-inset-bottom)); font-size: 14px; color: var(--muted); }
  footer nav { display: flex; gap: 20px; } footer a { color: var(--muted); }

  @media (max-width: 1100px) { .hero h1 { font-size: 48px; } }
  /* Phone: one column, words before pictures */
  @media (max-width: 760px) {
    .wrap { padding: 0 20px; }
    header { padding-top: calc(16px + env(safe-area-inset-top)); padding-bottom: 8px; }
    .logo b { font-size: 22px; }
    .hero { gap: 36px; padding-top: 20px; padding-bottom: 56px; }
    .hero h1 { font-size: 38px; margin-bottom: 14px; }
    .hero .lead { font-size: 17px; margin-bottom: 24px; }
    .hero .txt, .hero .shot { flex-basis: 100%; }
    .sec, .sec.flip { flex-direction: column; align-items: stretch; gap: 32px; padding-top: 48px; padding-bottom: 48px; }
    .sec .txt { flex: none; max-width: none; }
    .sec h2, .stack h2, .app h2 { font-size: 28px; }
    .sec .txt > p:not(.lab), .stack .txt > p:not(.lab), .app .txt p { font-size: 17px; }
    .pics { flex: none; gap: 16px; flex-wrap: nowrap; }
    .pics > figure { flex: 0 1 250px; min-width: 0; }
    .pics > figure.wide { flex: 1 1 100%; } .pics > figure.narrow { flex: 0 1 300px; }
    .phone, .stack .phone { width: 100%; border-width: 6px; border-radius: 26px; } .phone img { border-radius: 20px; }
    .stack { padding-top: 48px; padding-bottom: 48px; } .stack .txt { margin-bottom: 32px; }
    .stack .pics { flex-direction: column; gap: 32px; }
    .stack .pics > figure { flex: none; width: min(260px, 80%); }
    .stack .topics { flex: none; width: 100%; }
    .more { gap: 28px; padding-top: 40px; padding-bottom: 48px; }
    .app .wrap { padding-top: 48px; padding-bottom: 48px; gap: 24px; }
    .app button { flex: 1 1 100%; }
  }
</style></head>
<body>
<header class="wrap">
  <div class="logo"><b>Chytai</b><span>читай більше</span></div>
  <a class="btn-line" href="#signin" id="top-in">Увійти</a>
</header>
<main>
<div class="wrap hero">
  <div class="txt">
    <h1>${esc(title)}.</h1>
    <p class="lead">${esc(lead)}</p>
    <div id="signin" data-web="${esc(webUrl)}">
      <form id="f-email" novalidate>
        <div class="pill"><input type="email" name="email" enterkeyhint="send" required autocomplete="email" inputmode="email" autocapitalize="off" placeholder="Ваша пошта" aria-label="Пошта"><button class="go" type="submit" aria-label="Отримати код">→</button></div>
        <p class="err" role="alert"></p>${google ? `
        <div class="or"><span>або</span><a class="g" id="g-in" href="${esc(webUrl)}/login/google">${G}Увійти через Google</a></div>` : ""}
      </form>
      <form id="f-code" hidden>
        <p class="step-lab">Код надіслали на <b class="shown"></b></p>
        <div class="pill"><input class="code" name="code" enterkeyhint="go" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" placeholder="······" aria-label="Код"><button class="go" type="submit" aria-label="Увійти">→</button></div>
        <p class="err" role="alert"></p>
        <p class="note">Лист іде до хвилини, перевірте й «Спам». <a href="#" data-back>Інша пошта</a></p>
      </form>
      <form id="f-name" hidden>
        <p class="step-lab">Ви тут уперше. Як вас звати?</p>
        <div class="pill"><input name="name" enterkeyhint="done" required maxlength="60" autocomplete="name" placeholder="Ім'я" aria-label="Ім'я"><button class="go" type="submit" aria-label="Готово">→</button></div>
        <p class="err" role="alert"></p>
      </form>
      <p class="done" id="f-done" hidden>Відкриваю ваші книжки…</p>
    </div>
  </div>
  <figure class="shot" style="margin:0">${win("landing-hero.jpg", "Читалка на комп'ютері: виділене речення і пояснення до нього", 1400, 875).replace(' loading="lazy"', ' fetchpriority="high"')}${cap("Володимир Куліш, «Слово про будинок «Слово»")}</figure>
</div>
<div class="wrap">
${row("Пояснити", "Читайте книжки англійською або українською", "Читалка допоможе з перекладом, поясненням ідіом або незрозумілих місць, імен, подій.", `<figure class="wide">${win("landing-desk-poster.jpg", "Пояснення до рядка «Одіссеї» англійською", 1600, 1000)}${cap("Гомер, «Одіссея» в перекладі Емілі Вілсон.")}</figure>`, true)}
${row("Імена й поняття", "Не блукайте в іменах", "Люди, місця й події книжки, зі сторінкою, де вони з’являються вперше. Без спойлерів. :) Працює в тексті так само.", `<figure>${phone("landing-index.jpg", "Імена й поняття книжки зі сторінками")}</figure><figure>${phone("landing-name.jpg", "Картка імені, виділеного в тексті")}${cap("Іван Багряний, «Сад Гетсиманський».")}</figure>`)}
${row("Паперові книжки", "Нотатки і пояснення для паперових книжок", "Сфотографуйте сторінку, обведіть місце ручкою і спитайте. Питання й нотатки лишаються при книжці, зі сторінкою.", `<figure>${phone("landing-paper.jpg", "Питання до сторінки паперової книжки")}${cap("Вільям Ширер, «Берлінський щоденник».")}</figure>`, true)}
<section class="stack">
  <div class="txt"><p class="lab">Згадані книжки</p><h2>Збираєте книжки по темах</h2><p>Читалка автоматично зберігає всі книжки, на які посилається автор книги або згадуються в поясненнях. Класний спосіб знайти книжку, щоб взяти наступною.</p></div>
  <div class="pics"><figure>${phone("landing-mentions.jpg", "Книжки, згадані в книжці та поясненнях")}${cap("Вільям Ширер, «Злет і падіння Третього Райху».")}</figure><figure class="topics"><div class="win"><img src="/landing-topics.jpg" alt="Книжкові теми" width="1200" height="899" loading="lazy"></div>${cap("Книжкові теми, щоб знайти додаткові матеріали по темі.")}</figure></div>
</section>
${row("Пошук", "Пошук по книжках, нотатках і поясненнях", "Ім’я чи подія в усіх поясненнях і нотатках, з усіх ваших книжок, електронних і паперових.", `<figure class="narrow">${win("landing-search.jpg", "Пошук по поясненнях і нотатках", 520, 840)}${cap("Мирослав Влеклий, «Ґарет Джонс»: усі питання про Голодомор.")}</figure>`, true)}
<div class="more">
  <div><h3>Ваші книжки</h3><p>EPUB, PDF, MOBI і паперові. Класика з «Вільної полиці».</p></div>
  <div><h3>Телефон і комп’ютер</h3><p>Те саме місце в книжці, ті самі пояснення й нотатки.</p></div>
</div>
</div>
<section class="app" id="app">
  <div class="wrap">
    <div class="txt"><h2>Застосунок для телефона</h2><p>Поки в бета: версія для Android та iPhone.</p></div>
    <form id="f-app" novalidate>
      <div class="fields"><input type="email" name="email" required autocomplete="email" inputmode="email" autocapitalize="off" placeholder="Ваша пошта" aria-label="Пошта"><button type="submit">Надіслати посилання</button></div>
      <p class="err" role="alert"></p>
    </form>
    <p class="sent" id="app-sent" hidden></p>
  </div>
</section>
</main>
<footer class="wrap">
  <span>Chytai · проєкт для тих, хто любить книжки</span>
  <nav><a href="${esc(webUrl)}/privacy">Приватність</a><a href="${esc(webUrl)}">chytai.org.ua</a></nav>
</footer>
<script>
(function () {
  var web = document.getElementById("signin").dataset.web;
  // Where this person first came from (kept 30 days from the first visit), sent with the sign-up so the site
  // knows it was dev.ua and not «Напряму» (Max, 2026-11-04).
  var came = { ref: document.referrer, url: location.href };
  if (came.ref.indexOf(location.origin + "/") === 0) came.ref = "";
  try {
    var kept = JSON.parse(localStorage.getItem("chytai_came") || "null");
    if (kept && kept.day && Date.now() - Date.parse(kept.day) < 30 * 864e5) came = kept;
    else if (came.ref || /[?&]utm_source=/.test(location.search)) { came.day = new Date().toISOString().slice(0, 10); localStorage.setItem("chytai_came", JSON.stringify(came)); }
  } catch (e) {}
  // «Увійти через Google»: the site's Google sign-in, which ends at its /reader-login and comes back with a ticket;
  // came rides along so the sign-up still knows the source.
  var g = document.getElementById("g-in");
  if (g) g.href = web + "/login/google?next=" + encodeURIComponent("/reader-login?back=" + location.origin) + "&came=" + encodeURIComponent(JSON.stringify(came));
  var forms = { email: document.getElementById("f-email"), code: document.getElementById("f-code"), name: document.getElementById("f-name") };
  var done = document.getElementById("f-done");
  var email = "", signup = "";
  // «Увійти» in the header: to the field, ready to type.
  document.getElementById("top-in").addEventListener("click", function (e) {
    e.preventDefault();
    var f = [forms.email, forms.code, forms.name].filter(function (x) { return !x.hidden; })[0] || forms.email;
    window.scrollTo({ top: 0, behavior: "smooth" });
    f.querySelector("input").focus({ preventScroll: true });
  });
  var DOWN = "Сайт chytai.org.ua зараз не відповідає. Спробуйте ще раз за хвилину.";
  function show(step) {
    Object.keys(forms).forEach(function (k) { forms[k].hidden = k !== step; forms[k].querySelector(".err").textContent = ""; });
    done.hidden = step !== "in";
    if (forms[step]) setTimeout(function () { forms[step].querySelector("input").focus(); }, 0);
  }
  function post(what, body) {
    return fetch(web + what, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (d) { if (!res.ok || d.error) throw new Error(d.error || DOWN); return d; }); });
  }
  // While a step is on its way its button is off (and Enter waits too).
  function call(form, what, body) {
    var err = form.querySelector(".err"), btn = form.querySelector("button");
    err.textContent = ""; btn.disabled = true;
    return post("/api/reader-login/" + what, body)
      .catch(function (e) { err.textContent = e instanceof TypeError ? DOWN : e.message; return null; })
      .then(function (d) { btn.disabled = false; return d; });
  }
  function enter(ticket) { show("in"); location.href = "/auth?ticket=" + encodeURIComponent(ticket); }
  forms.email.addEventListener("submit", function (e) {
    e.preventDefault();
    var input = forms.email.elements.email;
    if (!input.value.trim() || !input.checkValidity()) { forms.email.querySelector(".err").textContent = "Вкажіть пошту, наприклад olena@ukr.net."; return; }
    call(forms.email, "email", { email: input.value }).then(function (r) {
      if (!r) return;
      email = r.email || input.value.trim();
      forms.code.querySelector(".shown").textContent = email;
      forms.code.elements.code.value = "";
      show("code");
    });
  });
  forms.code.addEventListener("submit", function (e) {
    e.preventDefault();
    call(forms.code, "code", { email: email, code: forms.code.elements.code.value }).then(function (r) {
      if (!r) return;
      if (r.ticket) return enter(r.ticket);
      signup = r.signup; show("name");
    });
  });
  forms.name.addEventListener("submit", function (e) {
    e.preventDefault();
    call(forms.name, "signup", { signup: signup, name: forms.name.elements.name.value, came: came }).then(function (r) {
      // A new reader sees the site's welcome first, then comes back here by its «Пізніше» (Max, 2026-11-09).
      if (r && r.welcome) { show("in"); location.href = r.welcome; } else if (r && r.ticket) enter(r.ticket);
    });
  });
  // The sixth digit sends the code, no button press needed (Max 2026-11-16): typing, paste and autofill alike.
  (function (i) {
    var sent = "";
    i.addEventListener("input", function () {
      var d = i.value.replace(/[^0-9]/g, "");
      if (d.length !== 6 || d === sent || forms.code.querySelector("button").disabled) return;
      sent = d;
      forms.code.requestSubmit ? forms.code.requestSubmit() : forms.code.dispatchEvent(new Event("submit", { cancelable: true }));
    });
  })(forms.code.elements.code);
  forms.code.querySelector("[data-back]").addEventListener("click", function (e) { e.preventDefault(); show("email"); });

  // The phone app: a letter with the links (the site's /api/reader-applink).
  var app = document.getElementById("f-app"), sent = document.getElementById("app-sent");
  app.addEventListener("submit", function (e) {
    e.preventDefault();
    var input = app.elements.email, err = app.querySelector(".err"), btn = app.querySelector("button");
    err.textContent = "";
    if (!input.value.trim() || !input.checkValidity()) { err.textContent = "Перевірте адресу."; return; }
    btn.disabled = true;
    post("/api/reader-applink", { email: input.value, came: came })
      .then(function (r) { sent.textContent = "Надіслали на " + (r.email || input.value.trim()) + ". Перевірте пошту."; app.hidden = true; sent.hidden = false; })
      .catch(function (e) { err.textContent = e instanceof TypeError ? DOWN : e.message; })
      .then(function () { btn.disabled = false; });
  });
})();
</script>
</body></html>`;
}

module.exports = { landingPage, PICTURES };

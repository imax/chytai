// What Claude costs, for the reader's stats (index.js collectStats), shown on the owner's «Адмінка» in the reader.

// $ per million tokens: [input, output, cache read, cache write]. Rough, for a sense of scale only.
const PRICES = {
  "claude-fable-5-1": [10, 50, 0.25, 12.5],
  "claude-fable-5": [10, 50, 1, 12.5],
  "claude-opus-5-6": [4, 20, 0.2, 5],
  "claude-opus-5-5": [4, 20, 0.2, 5],
  "claude-opus-5-5-fast": [8, 40, 0.4, 10], // fast mode: twice the price (ai.js "-fast")
  "claude-opus-5": [5, 25, 0.5, 6.25],
  "claude-opus-4-8": [5, 25, 0.5, 6.25],
  "claude-sonnet-5-6": [2, 10, 0.1, 2.5],
  "claude-sonnet-5-5": [2, 10, 0.2, 2.5],
  "claude-sonnet-5": [2, 10, 0.2, 2.5],
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125],
};

function priceFor(model) {
  if (PRICES[model]) return PRICES[model];
  const base = Object.keys(PRICES).find((k) => model.startsWith(k));
  return base ? PRICES[base] : null;
}

// Cost in USD of one { input, output, cacheRead, cacheWrite } token record; null when the model is unknown.
function cost(model, t) {
  const p = priceFor(model);
  if (!p) return null;
  return (t.input * p[0] + t.output * p[1] + t.cacheRead * p[2] + t.cacheWrite * p[3]) / 1e6;
}

// Names of the reader's controls and its features (Max 2026-11-20: moved here from web/admin.js, so the reader's own
// «Адмінка» and the site's /admin/reader read one list; collectStats sends both).
// The reader's controls by their id or data-action (reading-time.js count), for «Що натискають» on the owner's «Адмінка» (home.js, admin-view.js) and the site's /admin/reader.
const UI_NAMES = { "mention-link": "Згадана книжка в поясненні", "mention-text": "Згадана книжка в тексті", "mention-card": "Картка згаданої книжки", "act-mention-want": "Згадана: Хочу прочитати", "act-mention-drop": "Згадана: прибрати", "act-mention-topic": "Згадана: «Додати в тему»", "act-mention-topic-in": "Згадана: у тему", "act-mention-topic-new": "Згадана: нова тема з нею", "act-mention-topic-out": "Згадана: прибрали з теми", "act-scr-mentions": "Нотатки: усі згадані книжки", "r-pnav-mentions": "Панель: Згадані книжки", "act-mention-go": "Згадана: «Перейти» до пояснення чи розділу", "btn-library": "Мої книжки", "m-back": "Мої книжки (телефон)", "btn-toc": "Зміст", "btn-notes": "Нотатки", "btn-settings": "Налаштування", mlook: "Аа (вигляд)", "btn-font-down": "Менший шрифт", "btn-font-up": "Більший шрифт", "btn-panel": "Панель пояснень", "btn-search": "Пошук у книжці", "m-search": "Пошук у книжці (телефон)", "btn-print": "Друкувати", "btn-back": "Назад після посилання", "sel-explain": "Пояснити / Запитати", "sel-translate": "Перекласти", "sel-note": "Зберегти", "sel-mark-note": "Позначити", "sel-mic": "Голосом", "sel-open": "Відкрити пояснення", "ask-open": "Пояснення під абзацом: розгорнути", "ask-close": "Пояснення під абзацом: згорнути", gloss: "Словничок: слово", "gloss-ahead": "Підкреслене слово, підготовлене наперед", "act-gloss-know": "Словничок: «Знаю це слово»", word: "Одне слово: значення одразу", "word-ahead": "Одне слово: було підготовлене наперед", "word-list": "Одне слово: зі словничка книжки", "word-name": "Одне слово: ім'я чи місце зі списку книжки", "word-index": "Одне слово: ім'я з «Імен й понять» через сервер (кілька однакових чи покажчик ще не вантажився)", "open-book": "Відкрити книжку", "act-add": "Додати файл", "act-cover-photo": "Сфотографувати обкладинку", "act-free-all": "Вільна полиця: усі", "act-yakaboo": "Як додати з Yakaboo", "act-bookua": "Як додати з Book.ua", "bm-finished": "Меню книжки: прочитано", "bm-abandon": "Меню книжки: покинута", "bm-unread": "Меню книжки: зробити непрочитаною", "bm-nowoff": "Меню книжки: прибрати з «Читаю зараз»", "act-nowoff-undo": "Читаю зараз: «Повернути» в повідомленні", "act-now-more": "Читаю зараз: «⋯» (телефон)", "now-swipe": "Читаю зараз: гортнули до іншої книжки (телефон)", "act-unread-undo": "Непрочитана: «Повернути» в повідомленні", "act-abandon-undo": "Покинута: «Повернути» в повідомленні", "act-ab-read": "Про книжку: «Прочитано»", "act-ab-change": "Про книжку: «Змінити» оцінку", "act-ab-abandon": "Про книжку: «Покинути»", "act-ab-back": "Про книжку: «Повернути в «Читаю»»", "bm-search": "Меню книжки: пошук у книжці (до 06.12)", "act-ms-q": "Зміст: поле «Пошук у книжці»", "m-more": "У книжці: «⋯» (телефон)", "bm-about": "Меню книжки: про книжку", "act-title-about": "У книжці: назва → про книжку", "act-intro-open": "Перед главою: відкрити", "act-intro-hide": "Перед главою: сховати", "bm-keep": "Меню книжки: на пристрій", "bm-share": "Меню книжки: поділитися", "bm-edit": "Меню книжки: назва, обкладинка", "bm-cover-find": "Меню книжки: знайти обкладинку", "cover-pick": "Обкладинка: поставили знайдену", "cover-file": "Обкладинка: свій файл", "cover-reset": "Обкладинка: як у файлі", "bm-epub": "Меню книжки: EPUB", "bm-delete": "Меню книжки: видалити", "note-add": "Нова нотатка", "btn-logout": "Вийти", "r-pnav-journey": "Панель: Щоденник (до 13.12 Статистика)", "act-dy-tile": "Щоденник: обкладинка → записати", "act-dy-other": "Щоденник: «Інша книжка»", "act-dy-add": "Щоденник: «+» на сторінці", "act-dy-save": "Щоденник: «Записати» / «Зберегти»", "act-dy-find": "Щоденник: «Змінити» книжку", "act-dy-title": "Щоденник: записати як назву", "act-dy-entry": "Щоденник: відкрили запис", "act-dy-delete": "Щоденник: видалили запис", "act-dy-undo": "Щоденник: «Скасувати» в повідомленні", "act-dy-earlier": "Щоденник: «Раніше»", "act-dy-wprev": "Щоденник: ‹ попередній тиждень", "act-dy-wnext": "Щоденник: › наступний тиждень", "dy-week-swipe": "Щоденник: гортнули тиждень (телефон)", "pgq-mine": "Пошук на сторінці «Мої книжки»", "pgq-want": "Пошук на сторінці «Хочу прочитати»", "pgq-mentions": "Пошук на сторінці «Згадані книжки»", "r-pnav-want": "Панель: Хочу прочитати", "act-want-card": "Хочу прочитати: картка книжки", "act-want-free": "Хочу прочитати: читати безкоштовно", "act-want-mine": "Хочу прочитати: читати свій файл", "act-want-none": "Хочу прочитати: «Поки ніде»", "act-want-out": "Хочу прочитати: де взяти (посилання)", "act-want-libs": "Хочу прочитати: обрати бібліотеки", "act-want-lib-city": "Мої бібліотеки: місто", "act-want-lib-pick": "Мої бібліотеки: позначили бібліотеку", "act-want-lib-card": "Хочу прочитати: книжка з «Бібліотеки»", "act-want-shops": "Хочу прочитати: обрати книгарні", "act-want-shop-tab": "Мої книгарні: вкладка", "act-want-shop-pick": "Мої книгарні: позначили книгарню", "act-want-shop-card": "Хочу прочитати: книжка з «Мої книгарні»", "r-pnav-scratch": "Панель: Книжкові теми", "scr-write": "Нотатки: записали", "scr-think": "Нотатки: думка в темі", "act-scr-mic": "Нотатки: голосом", "act-scr-thinkmic": "Нотатки: думка голосом", "act-scr-photo": "Нотатки: фото", "act-scr-card": "Нотатки: картка книжки", "act-scr-add": "Нотатки: додати в тему", "act-scr-drop": "Нотатки: прибрати додану з теми", "act-scr-guess": "Нотатки: вибрали здогад", "act-scr-delete": "Нотатки: видалити тему", "act-scr-pickbook": "Нотатки: додати свою книжку", "act-scr-link": "Нотатки: книжку в тему", "act-scr-picktopic": "Книжка в Нотатках: додати в тему", "act-scr-into": "Книжка в Нотатках: у тему", "act-scr-newtopic": "Книжка в Нотатках: нова тема з нею", "act-scr-unlink": "Книжка в Нотатках: прибрати з теми", "act-scr-go": "Нотатки: перейти до нотатки", "act-scr-tab": "Книжка в Нотатках: вкладка", "act-scr-allbooks": "Нотатки: усі книжки", "act-scr-more": "Нотатки: про тему більше", "act-scr-unthink": "Нотатки: видалити думку", "intro-shown": "Перед главою: картка з'явилась", "intro-read": "Перед главою: розгорнули", "intro-gone": "Перед главою: зникла сама після 3 сторінок", "toc-go": "Зміст: перейшли до глави", "search-run": "Пошук у книжці: шукали", "search-go": "Пошук у книжці: перейшли до знайденого", psearch: "Пошук на панелі: шукали", "psearch-pick": "Пошук на панелі: відкрили знайдене", "act-psearch-cat": "Пошук на панелі: книжка з каталогу", "act-pcat-all": "Пошук на панелі: «Ще N» у каталозі", "act-pcat-open": "Пошук на панелі: «Шукати в каталозі Chytai»", "act-mean-go": "Пошук на панелі: «Шукати за змістом»", "gloss-book": "Словничок: відкрили книжку з ним", "gloss-nohl": "Словничок: книжка з ним, але пристрій не підкреслює (iOS до 17.2)", "act-gloss-start": "Підготувати словничок", "page-home": "Панель: мої книжки", "page-add": "Панель: додати книжку", "look-size": "Аа: розмір шрифту", "look-theme": "Аа: тема", "look-font": "Аа: шрифт", "look-margins": "Аа: поля", "look-spacing": "Аа: інтервал", "look-column": "Аа: ширина колонки", "look-pagetaps": "Аа: сторінки / прокрутка", "look-deskscroll": "Аа: сторінки / прокрутка (комп'ютер)", "look-gloss-on": "Аа: словничок «Менше»", "look-gloss-more": "Аа: словничок «Більше»", "look-gloss-off": "Аа: словничок вимкнули", "act-free-shelf": "Вільна полиця", "page-how": "Як це працює (паперові)", "done-shown": "Прочитано: кінець книжки, форма напоготові", "done-open": "Прочитано: форма відкрилась", "act-done-open": "Прочитано: тап на картку (до 06.12)", "act-done-card-hide": "Прочитано: сховати картку (до 06.12)", "act-done-star": "Прочитано: зірка", "act-done-send": "Прочитано: опублікувати", "act-done-hide": "Прочитано: закрити форму", "update-shown": "Нова версія: кнопка з'явилась", "update-go": "Нова версія: кнопка в шапці (телефон)", "update-go-panel": "Нова версія: кнопка на панелі (комп'ютер)", "set-update": "Налаштування: «Оновити» версію", "cover-card": "Обкладинка: картка книжки", "cover-card-add": "Обкладинка: додали з картки", "cover-card-want": "Обкладинка: Хочу прочитати з картки", "card-about": "Картка книжки: розгорнули «Про книжку»", "act-want-drop": "Хочу прочитати: прибрали книжку", "want-find": "Хочу прочитати: шукали, щоб додати", "act-want-find-add": "Хочу прочитати: додали з пошуку", "act-want-find-page": "Хочу прочитати: сторінка знайденої книжки", "act-want-more": "Хочу прочитати: «Усі» / «Згорнути» в розділі", "act-mention-want-new": "Згадана: Хочу прочитати (не було в каталозі)", "paper-page-num": "Паперова: вписали сторінку", "paper-page-photo": "Паперова: сторінка з фото", "r-pnav-shelves": "Панель: Полиці", "act-shelf-photo": "Домашня бібліотека: фото полиці", "act-shelf-paste": "Домашня бібліотека: вставити список", "act-shelf-save": "Домашня бібліотека: додали книжки", "act-shelf-open": "Бібліотека друга: відкрили", "act-shelf-book": "Домашня бібліотека: картка книжки", "act-shelf-reading": "Домашня бібліотека: «Читаю»", "act-fold-open": "Мої книжки: «Показати всі»", "act-shelf-drop": "Домашня бібліотека: прибрали книжку", "act-shelf-more": "Домашня бібліотека: додати книжки", "act-shelf-share": "Домашня бібліотека: поділитися", "act-shelf-settings": "Домашня бібліотека: налаштування", "act-shelf-copy": "Домашня бібліотека: скопіювали посилання", "act-shelf-fresh": "Домашня бібліотека: нове посилання", "act-shelf-kick": "Домашня бібліотека: прибрали друга", "act-shelf-follow": "Бібліотека друга: стежити", "act-shelf-unfollow": "Бібліотека друга: більше не стежити", "act-shelf-page": "Домашня бібліотека: сторінка книжки", "act-want-shelves": "Хочу прочитати: до «Полиць»", "act-want-shelf-card": "Хочу прочитати: книжка з «Полиці друзів»", "act-want-shelf-open": "Хочу прочитати: відкрили полицю друга з картки", "r-tab-home": "Вкладка: Мої книжки", "r-tab-search": "Вкладка: Хочу прочитати (була «Пошук»)", "act-home-all-mine": "Мої книжки: «Усі» мої книжки", "act-home-all-want": "Мої книжки: «Усі» в «Хочу прочитати»", "act-home-all-shelves": "Мої книжки: «Усі» полиці", "act-home-shelf": "Мої книжки: відкрили полицю з блоку", "act-home-set": "Головна: «Налаштувати головну»", "act-want-rent-card": "BookFlow: картка книжки", "home-blk": "Налаштувати головну: увімкнули чи сховали блок", "home-move": "Налаштувати головну: переставили блок", "act-search-want": "Пошук: Хочу прочитати з каталогу", "act-search-card": "Хочу прочитати: картка книжки з каталогу", "act-search-paper": "Картка з каталогу: «Читаю паперову»", "act-add-view-x": "Вільна полиця чи Yakaboo: «‹ Назад»", "act-shops-all": "Пошук: куплені на Yakaboo чи Book.ua", "r-tab-want": "Вкладка: Хочу", "r-tab-shelves": "Вкладка: Полиці", "r-tab-scratch": "Вкладка: Нотатки", "r-dnav-home": "Меню вгорі (комп'ютер): Мої книжки", "r-dnav-search": "Меню вгорі (комп'ютер): Хочу прочитати (було «Пошук»)", "r-dnav-scratch": "Меню вгорі (комп'ютер): Нотатки", "act-psearch": "Шапка: пошук", "act-add-sheet": "Аркуш «Додати книжку»", "r-tab-add": "Вкладка: Додати", "r-dnav-add": "Меню вгорі (комп'ютер): + Додати", "act-also-open": "Ще читаю: відкрили книжку", "src-move": "Налаштувати пошук: переставили блок", "act-fd-open": "Папки: відкрили папку", "act-fd-edit": "Папки: «Змінити»", "fd-move": "Папки: переставили", "act-fd-rename": "Папки: перейменувати", "act-fd-new": "Папки: «+ Нова папка»", "act-fd-create": "Папки: «Створити»", "act-fd-set": "Папки: «Налаштування»", "act-fd-drop": "Папки: видалити (кошик)", "act-fd-undo": "Папки: «Скасувати» видалення", "act-fd-again-go": "Папки: «Розкласти заново»", "act-mine-look": "Мої книжки: кнопка-повзунки", "act-hv-view": "Мої книжки: обкладинки, список чи папки", "act-hv-sw": "Мої книжки: перемикач в аркуші", "look-home-read-on": "Мої книжки: сховали прочитані", "look-home-read-off": "Мої книжки: показали прочитані", "look-home-here-on": "Мої книжки: лише завантажені", "look-home-here-off": "Мої книжки: усі, не лише завантажені", "look-home-grid": "Мої книжки: обкладинки", "look-home-list": "Мої книжки: список", "look-home-fold": "Мої книжки: папки", "bm-folder": "Меню книжки: перенести в папку", "act-fd-to": "Папки: перенесли книжку", "act-shops-go": "Аркуш «Додати книжку»: Yakaboo, Book.ua", "act-src-set": "Пошук: «Налаштувати пошук»", "act-src-free": "Пошук: Хочу прочитати → Безкоштовно", "act-src-buy": "Пошук: Хочу прочитати → В магазинах", "act-src-rent": "Пошук: Хочу прочитати → BookFlow", "act-src-libs": "Пошук: Хочу прочитати → Бібліотеки", "act-src-friends": "Пошук: Хочу прочитати → Є в друзів", "act-src-back": "Пошук: ← з місця", "act-src-sw": "Налаштувати пошук: вмикач блоку", "act-src-pick-shops": "Де шукати: книгарні", "act-src-pick-libs": "Де шукати: бібліотеки", "act-src-pick-formats": "Де шукати: формати", "act-me": "Аватарка в шапці (аркуш; проба «лише головна» з 13.12)", "me-scratch": "Аркуш аватарки: Нотатки (Книжкові теми)", "me-search": "Аркуш аватарки: Пошук", "me-add": "Аркуш аватарки: Додати книжку", "me-settings": "Аркуш аватарки: Налаштування", "me-trash": "Аркуш аватарки: Видалені книжки (до 13.12 Кошик)", "act-add-find": "Аркуш «Додати»: знайти", "act-add-shops": "Аркуш «Додати»: Yakaboo, Book.ua", "me-journey": "Аркуш «Я»: статистика (з 13.12 Щоденник)", "me-admin": "Аркуш «Я»: адмінка", "me-news": "Аркуш «Я»: що нового", "news-card": "Що нового: картка з'явилась", "news-all": "Що нового: «Усе» з картки", "act-news-x": "Що нового: сховали картку", "tour-shown": "Підсвітка для нових: з'явилась", "act-tour-next": "Підсвітка: «Далі»", "act-tour-done": "Підсвітка: «Зрозуміло»", "act-tour-skip": "Підсвітка: «Пропустити»", "act-tour-hit": "Підсвітка: тап на підсвічену кнопку", "act-welcome-open": "Перша книжка: «Почати читати»", "welcome-hint": "Перша книжка: картка «Спробуйте» з'явилась", "act-welcome-hint-hide": "Перша книжка: сховали картку", "welcome-hint-gone": "Перша книжка: картка зникла сама після 3 сторінок", "readers-index": "Імена й поняття: є в книжки", "bm-index": "Меню книжки: Імена й поняття", "bm-moreread": "Меню книжки: Ще почитати", "card-fold": "Пояснення на панелі: згорнули тапом по першому рядку", "act-rd-index": "Панель «Нотатки»: Імена й поняття (05.12)", "act-rd-more": "Панель «Нотатки»: Ще почитати (05.12)", "act-mt-index": "Зміст: вкладка «Імена й поняття»", "act-mt-toc": "Зміст: вкладка «Зміст»", "act-rd-go": "Імена й поняття: перейшли до місця", "act-rd-all": "Імена й поняття: «Усі»", "act-rd-book": "Ще почитати: картка книжки", "readers-mark": "Пояснення читачів: тап на місце в тексті", "act-rd-own": "Пояснення читачів: «Пояснити по-своєму»", "look-readers": "Аа: пояснення читачів", "look-new": "Вигляд узято з акаунта (пристрій без свого; бот №35)", "pic-open": "Фото: на весь екран", "pic-zoom": "Фото: зум", "pic-next": "Фото: наступне чи попереднє", "act-pic-close": "Фото: закрити (×)", "act-pic-prev": "Фото: ‹ (комп'ютер)", "act-pic-next": "Фото: › (комп'ютер)", "act-pic-more": "Фото: «Ще» в підписі", "place-other": "Місце з іншого пристрою: книжка перейшла сама", "place-back": "Місце з іншого пристрою: «← Назад»", "r-pnav-talks": "Панель: Розмови (телефон)", "r-top-talks": "Смуга вгорі: Розмови (комп'ютер)", "r-top-add": "Смуга вгорі: + Додати книжку (комп'ютер)", "tk-ask": "Розмови: питання про книжку", "tk-ask-free": "Розмови: питання без книжки", "act-tk-row": "Розмови: відкрили книжку в списку", "act-tk-new": "Розмови: «+ Нова»", "act-tk-go": "Розмови: «Перейти» до місця", "act-tk-earlier": "Розмови: «Ще N раніших»", "act-tk-back": "Розмови: «‹ Усі розмови» (телефон)", "act-dk-all-want": "Головна (комп'ютер): «Усі» в «Хочу прочитати»", "act-dk-all-mentions": "Головна (комп'ютер): «Усі» в «Згадані нещодавно»", "act-dk-all-scratch": "Головна (комп'ютер): «Усі» в «Книжкові теми»", "act-dk-all-journey": "Головна (комп'ютер): «Усі» в «Щоденнику» (до 13.12 «Статистика»)", "dk-ment": "Головна (комп'ютер): згадана книжка", "dk-topic": "Головна (комп'ютер): тема", "act-hb-want": "Головна (телефон): книжка з «Хочу прочитати»", "act-hb-all-want": "Головна (телефон): «Усі» в «Хочу прочитати»", "act-hb-all-mentions": "Головна (телефон): «Усі» в «Згаданих книжках»", "act-hb-all-scratch": "Головна (телефон): «Усі» в «Книжкових темах»", "hb-ment": "Головна (телефон): згадана книжка", "hb-topic": "Головна (телефон): тема", "act-hb-mine": "Головна (телефон): книжка з «Мої книжки»", "act-hb-all-mine": "Головна (телефон): «Усі» в «Мої книжки»", "act-hb-all-journey": "Головна (телефон): «Усі» в «Щоденнику» (до 13.12 «Статистика»)", "act-hb-all-talks": "Головна (телефон): «Усі» в «Розмовах»", "act-hb-all-lib": "Головна (телефон): «Усі» в «Домашній бібліотеці»", "act-hb-talk": "Головна: розмова з блоку", "act-hb-lib": "Головна (телефон): книжка з «Домашньої бібліотеки»", "act-hb-free": "Головна (телефон): книжка з «Вільної полиці»", "act-dk-all-talks": "Головна (комп'ютер): «Усі» в «Розмовах»", "act-dk-all-lib": "Головна (комп'ютер): «Усі» в «Домашній бібліотеці»", "act-dk-lib": "Головна (комп'ютер): книжка з «Домашньої бібліотеки»", "act-dk-free": "Головна (комп'ютер): книжка з «Вільної полиці»", "act-home-blk": "Налаштувати головну: увімкнули чи вимкнули блок", "act-hb-comm": "Головна (телефон): книжка зі «Спільноти»", "act-dk-comm": "Головна (комп'ютер): книжка зі «Спільноти»", "act-comm-all": "Спільнота: «Усі» (сторінка на сайті)", "act-comm-want": "Спільнота: Хочу прочитати з картки", "act-comm-paper": "Спільнота: «Читаю паперову» з картки", "act-comm-who": "Спільнота: сторінка читача на сайті", "search-meaning": "Пошук: за змістом (слів у нотатках нема)", "act-mean-hit": "Пошук: відкрили знайдене за змістом", "act-wall-note": "Пошук: нотатка зі стіни", "act-wall-book": "Пошук: фільтр нотаток за книжкою", "act-wall-more": "Пошук: «Ще N» нотаток", "act-wall-copy": "Нотатки: «Копіювати»" };
// Every feature of the reader in one table (Max 2026-11-19: «що у нас і як користуються або не користуються»): the
// tap names that mean it was used (`use`) and, where the reader is shown it first, those that mean they saw it
// (`seen`). A name ending in «*» takes every name that starts so. A new feature gets a row here.
const FEATURES = [
  ["Відкрили книжку", { use: ["open-book"] }],
  ["Пояснити / Запитати", { use: ["sel-explain", "sel-mic"] }],
  ["Пояснення під абзацом: розгорнули", { use: ["ask-open"] }],
  ["Перекласти", { use: ["sel-translate"] }],
  ["Словничок: підкреслене слово", { seen: ["gloss-book"], use: ["gloss"] }],
  ["Словничок: «Більше не показувати»", { use: ["act-gloss-know"] }],
  ["Словничок: «Менше / Більше / Ні»", { use: ["look-gloss-*"] }],
  ["Підготувати словничок", { use: ["act-gloss-start"] }],
  ["Одне слово (виділили)", { use: ["word"] }],
  ["Ім'я чи місце (виділили)", { use: ["word-name"] }],
  ["Оновити до нової версії", { seen: ["update-shown"], use: ["update-go", "update-go-panel", "set-update"] }],
  ["Про книжку", { use: ["bm-about", "act-title-about"] }],
  ["Обкладинка: картка «Про книжку» → додали", { seen: ["cover-card"], use: ["cover-card-add"] }],
  ["Обкладинка: картка → Хочу прочитати", { seen: ["cover-card"], use: ["cover-card-want"] }],
  ["Паперова: сторінка вписали / з фото", { use: ["paper-page-num", "paper-page-photo"] }],
  ["Зміст: перейшли до глави", { use: ["toc-go"] }],
  ["Пошук у книжці", { use: ["search-run"] }],
  ["Фото на весь екран", { use: ["pic-open"] }],
  ["Пошук у книжці: перейшли до знайденого", { use: ["search-go"] }],
  ["Пошук на панелі", { use: ["psearch"] }],
  ["Вкладка «Хочу прочитати»", { use: ["r-tab-search", "r-dnav-search", "act-search-want", "act-search-card", "act-search-paper"] }],
  ["Хочу прочитати в Пошуку", { use: ["act-want-card", "act-want-shop-card", "act-want-rent-card", "act-want-lib-card", "act-want-shelf-card", "act-src-free", "act-src-buy", "act-src-rent", "act-src-libs", "act-src-friends"] }],
  ["Налаштувати пошук", { use: ["act-src-set", "act-src-sw", "src-move", "act-src-pick-shops", "act-src-pick-libs", "act-src-pick-formats"] }],
  ["Ще читаю", { use: ["act-also-open"] }],
  ["Пошук на панелі: відкрили знайдене", { use: ["psearch-pick"] }],
  ["Пошук на панелі: каталог", { use: ["act-pcat-open", "act-psearch-cat", "act-pcat-all"] }],
  ["Пошук за змістом", { use: ["search-meaning"] }],
  ["Пошук за змістом: відкрили знайдене", { use: ["act-mean-hit"] }],
  ["Пошук: стіна нотаток (проба)", { use: ["act-wall-note", "act-wall-book", "act-wall-more"] }],
  ["Нотатки: видалили (з 27.12)", { use: ["act-note-del"] }],
  ["Нотатки: повернули видалену (з 27.12)", { use: ["act-note-undo"] }],
  ["Нотатки: скопіювали (з 27.12)", { use: ["act-wall-copy", "act-note-copy"] }],
  ["Нотатки: зберегли", { use: ["sel-note", "sel-mark-note", "note-add"] }],
  ["Нотатки: відкрили список", { use: ["btn-notes", "tab-notes"] }],
  ["Аа: вигляд", { use: ["look-size", "look-theme", "look-font", "look-margins", "look-spacing", "look-column", "look-pagetaps", "look-deskscroll", "btn-font-down", "btn-font-up"] }],
  ["Щоденник (до 13.12 Статистика)", { use: ["r-pnav-journey", "me-journey", "act-hb-all-journey", "act-dk-all-journey", "act-dy-tile", "act-dy-other", "act-dy-add", "act-dy-save", "act-dy-entry", "act-dy-wprev", "dy-week-swipe"] }],
  ["Пошук на сторінках «Усі» (з 14.12)", { use: ["pgq-mine", "pgq-want", "pgq-mentions"] }],
  ["Що нового", { use: ["r-pnav-news", "me-news", "news-all"], seen: ["news-card"] }],
  ["Хочу прочитати: відкрили", { use: ["r-pnav-want", "r-tab-want", "act-home-all-want"] }],
  ["Полиці: відкрили", { use: ["r-pnav-shelves", "r-tab-shelves", "act-home-all-shelves", "act-home-shelf"] }],
  ["Хочу прочитати: картка / читати", { use: ["act-want-card", "act-want-free", "act-want-mine"] }],
  ["Хочу прочитати: де взяти", { use: ["act-want-out"] }],
  ["Хочу прочитати: додати з пошуку", { use: ["want-find", "act-want-find-add"] }],
  ["Хочу прочитати: свої бібліотеки", { use: ["act-want-libs", "act-want-lib-pick", "act-want-lib-card"] }],
  ["Домашня бібліотека", { use: ["r-pnav-lib", "act-shelf-more", "act-shelf-save", "act-shelf-share", "act-shelf-settings", "act-shelf-copy", "act-shelf-book"] }],
  ["Аркуш «Мої книжки» (вигляд, перемикачі)", { use: ["act-mine-look", "act-hv-view", "act-hv-sw"] }],
  ["Папки в «Мої книжки»", { use: ["act-fd-open", "act-fd-edit", "fd-move", "act-fd-rename", "act-fd-new", "act-fd-create", "act-fd-set", "act-fd-again-go", "act-fd-drop", "act-fd-undo", "bm-folder", "act-fd-to"] }],
  ["Бібліотеки друзів", { use: ["act-shelf-follow", "act-want-shelf-card", "act-want-shelf-open"] }],
  ["Хочу прочитати: свої книгарні", { use: ["act-want-shops", "act-want-shop-pick", "act-want-shop-card"] }],
  ["Нотатки в панелі: відкрили", { use: ["r-pnav-scratch", "r-tab-scratch", "r-dnav-scratch", "me-scratch"] }],
  ["Нотатки в панелі: записали тему чи думку", { use: ["scr-write", "scr-think"] }],
  ["Нотатки в панелі: голосом / з фото", { use: ["act-scr-mic", "act-scr-thinkmic", "act-scr-photo"] }],
  ["Нотатки в панелі: книжка (картка / додати в тему)", { use: ["act-scr-card", "act-scr-add", "act-scr-drop"] }],
  ["Нотатки в панелі: свої книжки в темах", { use: ["act-scr-link", "act-scr-into", "act-scr-unlink", "act-scr-newtopic"] }],
  ["Нотатки в панелі: перейти до нотатки", { use: ["act-scr-go"] }],
  ["Імена й поняття", { use: ["bm-index", "act-rd-index", "act-mt-index", "act-rd-go", "act-rd-all"], seen: ["readers-index"] }],
  ["Ще почитати (до 15.12)", { use: ["bm-moreread", "act-rd-more", "act-rd-book"] }],
  ["Згадані книжки: сторінка в панелі", { use: ["r-pnav-mentions"] }],
  ["Головна на комп'ютері: картки праворуч", { use: ["act-dk-all-want", "act-dk-all-mentions", "act-dk-all-scratch", "act-dk-all-journey", "dk-ment", "dk-topic"] }],
  ["Головна на телефоні: блоки «Хочу», «Згадані», «Теми»", { use: ["act-hb-want", "act-hb-all-want", "act-hb-all-mentions", "act-hb-all-scratch", "hb-ment", "hb-topic"] }],
  ["Головна: свої блоки («Мої книжки» рядком, Статистика, Бібліотека, Вільна полиця)", { use: ["act-hb-mine", "act-hb-all-mine", "act-hb-all-journey", "act-hb-all-talks", "act-hb-all-lib", "act-hb-talk", "act-hb-lib", "act-hb-free", "act-dk-all-talks", "act-dk-all-lib", "act-dk-lib", "act-dk-free"] }],
  ["Головна: «Спільнота» (що читають інші)", { use: ["act-hb-comm", "act-dk-comm", "act-comm-all", "act-comm-who"] }],
  ["Спільнота: «Хочу прочитати» з картки", { use: ["act-comm-want", "act-comm-paper"] }],
  ["Налаштувати головну", { use: ["act-home-set", "act-home-blk", "home-move"] }],
  ["Згадані книжки: відкрили картку", { use: ["mention-link", "mention-text", "act-scr-mentions"] }],
  ["Згадані книжки: «Перейти» до пояснення", { use: ["act-mention-go"], seen: ["mention-card"] }],
  ["Згадані книжки: «Хочу прочитати»", { use: ["act-mention-want"] }],
  ["Згадані книжки: «Додати в тему»", { use: ["act-mention-topic", "act-mention-topic-in", "act-mention-topic-new"], seen: ["mention-card"] }],
  ["Додати книжку", { use: ["act-add", "page-add", "act-add-sheet", "r-tab-add", "r-dnav-add"] }],
  ["Підсвітка для нових", { use: ["act-tour-next", "act-tour-done", "act-tour-hit"], seen: ["tour-shown"] }],
  ["Перша книжка нового акаунта", { use: ["act-welcome-open"], seen: ["welcome-hint"] }],
  ["Як це працює (паперові)", { use: ["page-how"] }],
  ["Вільна полиця", { use: ["act-free-shelf", "act-free-all"] }],
  ["Позначити прочитаною / Оцінити (у «⋯» книжки)", { use: ["bm-finished"] }],
  ["Позначити покинутою (у «⋯» книжки)", { use: ["bm-abandon", "act-abandon-undo"] }],
  ["Зробити непрочитаною (меню книжки)", { use: ["bm-unread", "act-unread-undo"] }],
  ["Прибрати з «Читаю зараз»", { use: ["bm-nowoff", "act-nowoff-undo"] }],
  ["Гортати «Читаю зараз» (телефон)", { use: ["now-swipe"] }],
  ["Прочитано: відкрили форму", { seen: ["done-shown"], use: ["done-open"] }],
  ["Місце з іншого пристрою", { seen: ["place-other"], use: ["place-back"] }],
  ["Прочитано: опублікували на Chytai", { seen: ["done-shown"], use: ["act-done-send"] }],
  ["Знайти обкладинку: поставили", { seen: ["bm-cover-find"], use: ["cover-pick", "cover-file"] }],
];
// «Функції» rows from uiStats rows (index.js): readers who used it in 7 and 30 days (several names
// joined), taps in 30 days, Max's own, and readers who saw it where that is counted.
function featureRow(ui, [label, def]) {
  const pick = (names) => ui.filter((r) => names.some((x) => (x.endsWith("*") ? r.name.startsWith(x.slice(0, -1)) : r.name === x)));
  const sum = (rows) => {
    const who = new Set(), who7 = new Set();
    let n = 0, max = 0, guests = false;
    for (const r of rows) {
      for (const a of r.who || []) who.add(a);
      for (const a of r.who7 || []) who7.add(a);
      n += r.n || 0;
      max += r.max || 0;
      guests ||= !!r.guests;
    }
    return { readers: who.size, readers7: who7.size, n, max, guests };
  };
  return { label, use: sum(pick(def.use)), seen: def.seen ? sum(pick(def.seen)) : null };
}
const features = (ui) => (ui?.length && ui[0].who ? FEATURES.map((f) => featureRow(ui, f)) : []);

module.exports = { cost, features, UI_NAMES };

# Ключ Anthropic API: де він живе

Усі місця, які треба оновити, якщо міняєш `ANTHROPIC_API_KEY`. Значень тут немає й не має бути (репо публічне).

1. **Сайт** (Fly app `chytai-web`, web/server.js: «Чи варто читати?», огляди книжок, жанри, пошук українських видань, AI-проходи по каталогу):
   `fly secrets set ANTHROPIC_API_KEY=sk-ant-… -a chytai-web`
2. **Читалка** (Fly app `chytai`, server/index.js: Пояснити / Запитати, «Про книжку», імена, теми та інше):
   `fly secrets set ANTHROPIC_API_KEY=sk-ant-… -a chytai`
3. **Локально на Mac**: `~/Projects/chytai/.env`, рядок `ANTHROPIC_API_KEY=…`. Його читає web/scripts/advice-sample.mjs і скрипти проб на Mac. Потрібно лише для локального запуску.

Після цього відкликати старий ключ на https://platform.claude.com → API Keys.

Ключа Anthropic **немає** в GitHub Actions secrets (там лише FLY_API_TOKEN, FLY_API_TOKEN_WEB, EXPO_TOKEN, ASC_API_KEY_P8) і в iOS-застосунку (app/ — лише WebView).

`fly secrets set` сам перезапускає машини застосунку, окремий деплой не потрібен. family-ea не чіпати.

## Telegram-бот сповіщень (`TELEGRAM_BOT_TOKEN`)

Сайт пише Максу в Telegram (web/telegram.js). Токен від @BotFather лише на сайті:
`fly secrets set TELEGRAM_BOT_TOKEN=… -a chytai-web`
Чат, куди писати, бот запам'ятовує сам: перший, хто надіслав йому /start (meta `telegram:chat`). Щоб перепідключити, можна задати `TELEGRAM_CHAT_ID` або стерти `telegram:chat` у базі. Новий токен міняє адресу вебхука, сайт ставить її сам при старті. Ще один акаунт: він пише боту /start, Максу приходить запит з «Дозволити» (meta `telegram:extra`); /who показує, кому ще пише бот.

Читалка (Fly app `chytai`) з тим самим токеном перевіряє сайт кожні 5 хвилин і пише, коли він не відповідає:
`fly secrets set TELEGRAM_BOT_TOKEN=… -a chytai`
Чат їй передає сайт сам.

## Вебхук Resend (`RESEND_WEBHOOK_SECRET`)

Signing secret вебхука Resend (Resend → Webhooks), лише на сайті: `fly secrets set RESEND_WEBHOOK_SECRET=whsec_… -a chytai-web`. Без нього сайт не дізнається про недоставлені листи й скарги на спам (web/mailguard.js, README «Пошта і помилки»). Новий секрет з'являється, якщо вебхук у Resend створити заново.

## Вхід рецензента App Store (`REVIEW_LOGIN`)

Лише сайт: `fly secrets set REVIEW_LOGIN=<адреса на .test>:<шість цифр> -a chytai-web`. Листів на таку адресу не шлемо, код
той самий щоразу (web/auth.js `reviewCode`). Без секрета акаунта немає; після перевірки Apple його можна прибрати.

## Озвучка книжок (`ELEVENLABS_API_KEY`)

Лише читалка: `fly secrets set ELEVENLABS_API_KEY=… -a chytai` (ключ: elevenlabs.io → Developers → API Keys; голоси з бібліотеки працюють через API лише на платному плані). Без ключа «Слухати» ні в кого немає. Ліміти в символах: `LISTEN_DAY_CHARS` (52000, година на день: Макс і Ольга; решті половина), `LISTEN_MONTH_CHARS` (275000 на місяць на всіх). Ключі читачів лежать у базі зашифровані секретом `READER_SECRET`: новий секрет = ключі доведеться вписати знову.

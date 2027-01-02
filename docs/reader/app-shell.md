# App shells: Android font size, iPhone widget, app/App.js

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Android's system font size (Max 2026-11-22, bug №24, variant A): the shell sets `textZoom={100}` (the WebView grew
  only the letters: icons, covers and sheets stayed, text overflowed) and injects `app/zoom.js`, which rewrites the
  page's viewport meta to `width = screen / fontScale` with that scale (0.85–1.5): the whole page zooms, as in Chrome
  on Android (411 px at ×1.3 = 316 px; `window.__chytaiZoom`). A page in the app needs a viewport meta. So the reader
  must hold at 274 px: `@media (max-width: 340px)` at the end of style.css, the phone panel `min(318px, 100vw − 56px)`.
  Try: Playwright `isMobile` + `addInitScript(zoomScript(1.5))` (top frame); the old text-only zoom is emulated by
  `html { text-size-adjust: 130% }` in every frame.

- iPhone widget «Читаю зараз» (Max 2026-12-15, variant Б of canvas 1V4Vpo5z6panz1YYtiRoNZ; `app/targets/widget`,
  SwiftUI via `@bacons/apple-targets`, iOS 17+): small (the cover, place, bar), medium (cover, title, author, bar,
  «стор. N з M · P%», «Продовжити»), Lock Screen ring, line and inline. The page sends `{type: "widget", book, cover}`
  (home.js `widgetSync`: the book on screen, else «Читаю зараз»'s first; on a home draw, a page turn a minute apart
  at most, and when the app leaves the screen; only with «/widget» in the app's user agent), App.js `saveWidget`
  keeps it in App Group `group.com.maxua.chytai` ("now" JSON, "cover" base64 JPEG 300 px) and reloads the widget. A
  tap = `chytai://open?book=<path>` → `Shell.open`. Native: iOS runtime `1.5.0` (`ios.runtimeVersion`; Android
  stays on 1.4.0's OTA). `App widget check` (macos runner) compiles the widget on every push that touches it; a new
  TestFlight build = Actions → App build (ios). The iPhone's store version is `ios.version` (1.5.0: the widget, sound with the
  screen off); `version` stays 1.4.0, Android's OTA updates go by it.

- App shell (app/App.js): `menuItems={[]}` hides the system Copy / Paste bar over selections (the reader has its own
  toolbar); on Android it comes back while a text field has the focus (`FIELD_REPORTER`), else nothing could be pasted
  (a reader's sign-in code, 2026-11-17). No overscroll stretch: `overScrollMode="never"` there and
  `overscroll-behavior: none` on the page and the book's scroller. Android's back (also the edge swipe that opens the panel, bug №20; it reaches the page first as our own edge swipe, which a `touchcancel` undoes, №25) asks the page's `window.__chytaiBack()` (home.js):
  it closes what is open, from a book opens the panel over one's books, on «Мої книжки» after a touch at an edge
  (`edgeTouch`, 48 px, 2 s) opens the panel (left) or «Додати книжку» (right) (Max 2026-12-02); `false` = the app goes to the background.
  An App.js change reaches iPhones over the air and Android by a new APK.

- App Store (2026-12-27, from the company's team, e-mail code only: no Google in the app, so no Sign in with Apple):
  - «Пояснення від Claude» (guideline 5.1.2(i)): the app asks once, before anything goes to Claude (`#ai-consent`,
    renderer.js `AiConsent`). `settings.aiConsent`: "ask" (set at /auth in the app, or by a page that never asked),
    "yes", "no"; null = a browser account, works as before. The server's `aiOff(acct)` stops every way to Claude on
    "ask" and "no": a new Claude call for an account goes through `aiBudgetDenied`, `guideCaps`, `mentionCaps` or checks
    `aiOff` itself. After a "no" an explanation asks again; the settings have the switch.
  - «Видалити акаунт» (5.1.1(v)) in the settings: `POST /api/account/delete` → the site's `/api/reader-account/delete`
    (by the account's key), then `dropAccount` here. Not for the owner.
  - The reviewer's account is never shown to others (Max 2027-01-01): `auth.quiet` marks it, feed, ratings, book pages and «Читають зараз» skip it.
  - The reviewer signs in with a fixed code: the site's secret `REVIEW_LOGIN="address:six digits"`, only an address on a
    test domain (auth.js `reviewCode`); no secret, no such account.
  - The shell shows no service lines: updates come silently, page errors go only to `/api/client-error`.

- Google Play (2026-12-28, the company's account «Djinni.co», package `com.maxua.chytai`):
  - The bundle: Actions → App build → `android-play`; EAS makes and keeps the upload key, the `.aab` is the run's
    artifact `play-bundle`. The test APK (`android-test`) has another key: it is removed by hand before the store's app.
  - «Поскаржитися» under an answer from Claude, on an e-book's card and a paper book's question (AI-Generated Content
    policy: a report inside the app). Only in the Android app (`ANDROID_APP`, renderer.js `aiReportButton`); a second
    tap sends it, `POST /api/ai-report` → `alertOwner`: Max's mail and Telegram.
  - The account deletion address for the store's form: https://chytai.org.ua/privacy#delete.
  - `READ_MEDIA_IMAGES` (expo-screen-capture brings it, only for screenshot events we don't use) is blocked in
    app.json: Google asks for a declaration from every app that has it.

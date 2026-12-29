# The site's theme (web/theme.js)

- One icon in every page's footer row (`themeSwitch`), guests too (Max 2026-12-29: «просто іконкою»): a tap goes round
  light, dark and the system's (half a circle); from the system's the first tap picks the theme it isn't. The choice
  lives in the browser only (localStorage `chytai-theme`: `light` | `dark`, nothing = the system's), per device, and is
  not tied to the reader's own setting (another domain).
- `THEME_BOOT` stands in `<head>` before the styles and sets `html[data-theme]`, so there is no flash. app.js handles the
  taps (`theme:light` / `theme:dark` / `theme:auto` in the tap analytics), the back button and other open tabs.
- style.css: the dark colours stand twice at the top (the system's and `[data-theme="dark"]`): change both. A new colour
  that differs in the dark becomes a variable there; no `@media (prefers-color-scheme)` elsewhere, or «Світла» breaks.
- A light choice sets `color-scheme: only light` (CSS and meta), so Chrome on Android doesn't repaint the page dark.
- /tekst has no switch of its own but follows the choice (web/tekst/look.css). Letters stay light.

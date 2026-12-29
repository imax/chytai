// The site's theme on this device (Max 2026-12-29: a reader with a dark phone found the site black): «Як у системі» by
// default, «Світла» or «Темна» by one icon in the footer that goes round the three, for guests too. Kept in the browser only (localStorage
// `chytai-theme`: light | dark, nothing = the system's), so the pages stay the same for everyone.
// THEME_BOOT goes into <head> before the styles: the page is drawn in the right colours at once, with no flash.
// «only light» keeps Chrome on Android («Darken websites») from repainting a page the reader asked to be light.
const THEME_BOOT = `<script>(function(){var d=document.documentElement;window.chytaiTheme=function(){var t="";try{t=localStorage.getItem("chytai-theme")}catch(e){}if(t!=="light"&&t!=="dark")t="";if(t)d.dataset.theme=t;else delete d.dataset.theme;document.querySelector("meta[name=color-scheme]").content=t==="light"?"only light":t||"light dark";return t};chytaiTheme()})()</script>`;
// One icon in the footer's row (Max 2026-12-29: a line of words is too much). All three are in the page and the CSS shows
// the one for html[data-theme], so the right one is there from the start; app.js names it and handles the tap.
const icon = (cls, d) => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const themeSwitch = () => `<button class="theme" type="button" title="Тема: як у системі" aria-label="Тема: як у системі">${icon("t-auto", '<circle cx="12" cy="12" r="8.5"/><path class="fill" d="M12 3.5a8.5 8.5 0 0 1 0 17z"/>')}${icon("t-light", '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/>')}${icon("t-dark", '<path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2z"/>')}</button>`;

module.exports = { THEME_BOOT, themeSwitch };

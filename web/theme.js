// The site's theme on this device (Max 2026-12-29: a reader with a dark phone found the site black): «Як у системі» by
// default, «Світла» or «Темна» by the switch in the footer, for guests too. Kept in the browser only (localStorage
// `chytai-theme`: light | dark, nothing = the system's), so the pages stay the same for everyone.
// THEME_BOOT goes into <head> before the styles: the page is drawn in the right colours at once, with no flash.
// «only light» keeps Chrome on Android («Darken websites») from repainting a page the reader asked to be light.
const THEME_BOOT = `<script>(function(){var d=document.documentElement;window.chytaiTheme=function(){var t="";try{t=localStorage.getItem("chytai-theme")}catch(e){}if(t!=="light"&&t!=="dark")t="";if(t)d.dataset.theme=t;else delete d.dataset.theme;document.querySelector("meta[name=color-scheme]").content=t==="light"?"only light":t||"light dark";return t};chytaiTheme()})()</script>`;
const THEMES = [["", "Як у системі"], ["light", "Світла"], ["dark", "Темна"]];
const themeSwitch = () => `<span class="theme" role="group" aria-label="Тема сайту">Тема: ${THEMES.map(([id, name]) => `<button type="button" data-theme-set="${id}" data-ev="theme:${id || "auto"}" aria-pressed="${id ? "false" : "true"}">${name}</button>`).join("")}</span>`;

module.exports = { THEME_BOOT, themeSwitch };

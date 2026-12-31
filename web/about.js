// «Про мене» on a reader's page /@nick (Max 2026-12-29): a few words and links to Threads, Instagram, Telegram, YouTube and one more
// place. Kept in readers.about as JSON { text, threads, instagram, telegram, youtube, site }, so it goes with the account. Plain text: an address
// typed in the words stays words, only the link fields become links, and only to http(s).
const { domainToUnicode } = require("url");
const TEXT_MAX = 400;
const NICK = /^[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$/i;
const SOCIAL = {
  threads: { name: "Threads", hosts: ["threads.com", "threads.net"], href: (n) => `https://www.threads.com/@${n}` },
  instagram: { name: "Instagram", hosts: ["instagram.com"], href: (n) => `https://www.instagram.com/${n}/` },
  telegram: { name: "Telegram", hosts: ["t.me", "telegram.me"], nick: /^[a-z][a-z0-9_]{3,31}$/i, href: (n) => `https://t.me/${n}` },
  // A handle may be in any alphabet; an older channel has only an address, kept as «channel/UC…», «c/name», «user/name».
  youtube: { name: "YouTube", hosts: ["youtube.com"], nick: /^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}._·-]{1,28}[\p{L}\p{N}\p{M}])$/u, href: (n) => `https://www.youtube.com/${n.includes("/") ? n : `@${encodeURIComponent(n)}`}` },
};

function toUrl(v) {
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  return /^https?:$/.test(u.protocol) && !u.username && !u.password && /^[^.\s]+(\.[^.\s]+)+$/.test(u.hostname) && !/^[\d.]+$/.test(u.hostname) ? u : null;
}
// «@nick», «nick» or the profile's address → the nick; null when it is neither.
function nickOf(kind, v) {
  const s = String(v || "").trim();
  if (!s) return "";
  const { hosts, nick = NICK } = SOCIAL[kind];
  const ok = (n) => (nick.test(n) ? n : null);
  // «t.me/nick», «https://…», and an old YouTube channel as it is kept («channel/UC…»)
  const old = kind === "youtube" && s.match(/^(?:.*youtube\.com\/)?((?:channel|c|user)\/[\w.-]{1,60})\/?(?:[?#].*)?$/i);
  if (old && (s.startsWith(old[1]) || hosts.includes(toUrl(s)?.hostname.replace(/^(www|m)\./, "")))) return old[1];
  if (!s.includes("/")) return ok(s.replace(/^@/, ""));
  const u = toUrl(s);
  if (!u || !hosts.includes(u.hostname.replace(/^(www|m)\./, ""))) return null;
  let parts;
  try {
    parts = u.pathname.split("/").slice(1).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (kind === "telegram" && parts[0] === "s") parts.shift(); // t.me/s/<channel>, its page in a browser
  // youtube.com/watch is a video, not a channel
  if (kind === "youtube" && !parts[0].startsWith("@")) return null;
  return ok(parts[0].replace(/^@/, ""));
}
// What the form sent → { about } to keep (null when all is empty) or { error }.
function check(body = {}) {
  const text = String(body.about || "").replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n[\s]*/g, "\n").trim();
  if (text.length > TEXT_MAX) return { error: `Про себе: до ${TEXT_MAX} знаків.` };
  const about = { text };
  for (const kind of Object.keys(SOCIAL)) {
    const n = nickOf(kind, body[kind]);
    if (n == null) return { error: `${SOCIAL[kind].name}: впишіть нікнейм або адресу ${kind === "youtube" ? "каналу" : "профілю"}.` };
    about[kind] = n;
  }
  const site = String(body.site || "").trim();
  const u = site && toUrl(site);
  if (site && (!u || u.href.length > 200)) return { error: "Інше посилання: впишіть повну адресу, наприклад https://mysite.com.ua." };
  about.site = u ? u.href : "";
  return { about: Object.values(about).some(Boolean) ? about : null };
}
const parse = (json) => {
  try {
    return JSON.parse(json || "null");
  } catch {
    return null;
  }
};
// [[label, href]] for the page: «Threads», «Telegram», «mysite.com.ua».
function links(about) {
  if (!about) return [];
  const out = Object.entries(SOCIAL).filter(([k]) => about[k]).map(([k, s]) => [s.name, s.href(about[k])]);
  const u = about.site && toUrl(about.site);
  if (u) {
    const host = (domainToUnicode(u.hostname) || u.hostname).replace(/^www\./, "");
    const full = host + u.pathname.replace(/\/$/, "");
    out.push([full.length <= 32 && !full.includes("%") ? full : host, u.href]);
  }
  return out;
}
module.exports = { check, parse, links, TEXT_MAX, SOCIAL };

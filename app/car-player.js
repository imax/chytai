// «Слухати» in the car (docs/reader/car.md): the books on the car's screen and the player behind it. Here there is no
// page: the server cuts the book and makes the sound (server/car-api.js), this asks for a piece at a time and keeps the
// place. `lib`: react-native-audio-browser; `store`: { get, set } on the phone; `Xhr`: the class, a fake one in a test.
// No fetch and no setTimeout in this file: React Native stops JS timers while the app is not on screen, and its fetch
// waits for one. Everything moves by the player's own events.

const AHEAD = 40; // seconds left when the next piece is asked for (as listen.js)
const QUIET = 30 * 60000; // no touch this long: stops at the end of a piece
const SAVE = 15; // seconds heard between two places sent
const AWAY = 5 * 60000; // paused this long: the place is asked again, the book may have been read on the phone since
const JUMP = 15;
const AGENT = 'ChytaiApp/car (Android)';
const FAILED = 'Не вдалося озвучити. Спробуйте ще раз.';
const SIGN_IN = 'Спершу ввімкніть «Слухати» в Читалці на телефоні.';

export function makeCar({ lib, store, server, Xhr, now = Date.now }) {
  let kept = {}; // { key, me, speed }
  const loaded = Promise.resolve(store.get()).then((k) => { kept = k || {}; }, () => {});
  let onStart = () => {};
  let onMe = () => {};
  const keep = (patch) => { kept = { ...kept, ...patch }; onMe(kept.me || ''); Promise.resolve(store.set(kept)).catch(() => {}); };
  let books = [];
  let run = null; // { book, list, at, base, sound: id -> promise, made: ids, long: id -> seconds, … }

  function call(method, path, body, ms = 15000) {
    return new Promise((done, fail) => {
      const x = new Xhr();
      x.open(method, server + path);
      x.timeout = ms;
      x.setRequestHeader('Authorization', `Bearer ${kept.key}`);
      x.setRequestHeader('User-Agent', AGENT);
      if (body) x.setRequestHeader('Content-Type', 'application/json');
      x.onload = () => {
        let j = null;
        try { j = JSON.parse(x.responseText); } catch { /* not ours */ }
        if (x.status === 200 && j) return done(j);
        // Signed out on the phone: the key went with it.
        if (x.status === 401 && kept.key) keep({ key: '', me: '' }), lib.invalidateAllContent();
        fail(new Error(x.status === 401 ? SIGN_IN : j?.error || FAILED));
      };
      x.onerror = x.ontimeout = () => fail(new Error('Немає звʼязку.'));
      x.send(body ? JSON.stringify(body) : null);
    });
  }
  const q = encodeURIComponent;

  // ---------- The books ----------
  async function load() {
    await loaded;
    if (!kept.key) throw new Error(SIGN_IN);
    const r = await call('GET', '/api/car/books', null, 9000);
    books = r.books;
    if (!books.length) throw new Error(r.text || FAILED);
    return books;
  }
  const row = (b) => ({ id: `book|${b.path}`, src: `book|${b.path}`, title: b.title, artist: b.author, subtitle: [b.author, b.pct ? `${b.pct} %` : ''].filter(Boolean).join(' · '), artwork: b.cover });
  async function page() {
    try {
      return { path: '/books', title: 'Читаю', style: { display: 'grid' }, children: (await load()).map(row) };
    } catch (err) {
      return { error: err.message };
    }
  }
  // «Увімкни … в Читалці»: the book whose title and author have the most of the words said; no words = the last one read.
  async function search({ query, title, artist, album } = {}) {
    const list = await load().catch(() => []);
    const words = (s) => String(s || '').toLowerCase().split(/[^0-9a-zà-ÿа-яіїєґ]+/).filter(Boolean);
    const said = words(query || [title, artist, album].filter(Boolean).join(' '));
    if (!said.length) return list.slice(0, 1).map(row);
    // A word's ending changes with the case: «Тигроловів» is «Тигролови».
    const stem = (w) => w.slice(0, Math.max(3, w.length - 2));
    const hits = (b) => { const own = words(`${b.title} ${b.author}`); return said.filter((w) => w.length > 2 && own.some((o) => o.startsWith(stem(w)))).length; };
    return list.map((b) => [hits(b), b]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).map(([, b]) => row(b));
  }

  // ---------- A book ----------
  const track = (r, p) => ({ id: `piece|${r.book.path}|${p.id}`, src: `/api/car/sound?path=${q(r.book.path)}&id=${p.id}`, title: r.book.title, artist: p.chapter || r.book.author, artwork: r.book.cover });
  const say = (text) => lib.updateNowPlaying({ artist: text });
  const touch = (r = run) => { if (r) (r.touched = now()), (r.sent = false); };
  // A minute and a half of silence under «Готую голос…», while the piece is made.
  function wait(r) {
    if (r.waiting) return;
    r.waiting = true;
    lib.setQueue([{ id: `wait|${r.book.path}`, src: '/api/car/wait', title: r.book.title, artist: 'Готую голос…', artwork: r.book.cover }]);
    if (!r.held) lib.play();
  }
  async function begin(path) {
    if (run?.unsaved > 0) report(run);
    const r = (run = { book: books.find((b) => b.path === path) || { path, title: path.replace(/\.epub$/i, '') }, list: [], at: 0, sound: new Map(), made: new Set(), long: new Map(), heard: 0, unsaved: 0, touched: now() });
    onStart();
    wait(r);
    try {
      await loaded;
      if (!kept.key) throw new Error(SIGN_IN);
      const o = await call('GET', `/api/car/open?path=${q(path)}`);
      if (run !== r) return;
      r.book = { ...r.book, title: o.title || r.book.title, author: o.author || r.book.author };
      r.base = o.base;
      r.list = o.pieces;
      if (o.made) r.made.add(o.pieces[0].id);
      await start(r, 0, o.sec);
    } catch (err) {
      failed(r, err, { open: true });
    }
  }
  // The i-th piece, after asking for the ones that follow; null at the book's end.
  async function piece(r, i) {
    while (i >= r.list.length) {
      const more = (await call('GET', `/api/car/more?path=${q(r.book.path)}&after=${r.list.at(-1).id}`)).pieces;
      if (!more.length) return null;
      if (r.list.at(-1).id !== more[0].id && i >= r.list.length) r.list.push(...more);
    }
    return r.list[i];
  }
  // Resolves when the server has the piece's sound (up to 20 s for a new one).
  function ready(r, p) {
    let s = r.sound.get(p.id);
    if (s) return s;
    const first = !r.sent;
    r.sent = true;
    s = call('POST', '/api/car/ready', { path: r.book.path, id: p.id, touch: first }, 75000).then(
      () => { r.made.add(p.id); },
      (err) => { r.sound.delete(p.id); if (first) r.sent = false; throw err; },
    );
    r.sound.set(p.id, s);
    return s;
  }
  async function start(r, i, sec = 0) {
    r.at = i;
    r.stop = null;
    r.added = null;
    r.tried = null;
    const mine = (r.turn = {});
    r.turning = true; // until the player has the new piece, its events are about the old one
    try {
      const p = await piece(r, i);
      if (run !== r || r.turn !== mine) return;
      if (!p) return over(r);
      if (!r.made.has(p.id)) wait(r);
      await ready(r, p);
      if (run !== r || r.turn !== mine) return;
      r.waiting = r.turning = false;
      r.part = 0;
      r.tick = now();
      lib.setQueue([track(r, p)], 0, sec || 0);
      lib.setRate(kept.speed?.[r.book.path] || 1);
      if (!r.held) lib.play();
    } catch (err) {
      if (r.turn === mine) failed(r, err, { at: i, sec });
    }
  }
  function failed(r, err, stop) {
    if (run !== r) return;
    r.stop = stop;
    r.waiting = r.turning = false;
    lib.pause();
    say(err.message);
  }
  function over(r) {
    r.stop = { open: true };
    r.waiting = r.turning = false;
    lib.pause();
    say('Кінець книжки.');
  }
  // While the sound plays and its end is near; a failure shows only when its turn comes.
  async function ahead(r, left) {
    if (r.waiting || r.stop || r.tried === r.at || left > AHEAD || now() - r.touched > QUIET) return;
    const at = (r.tried = r.at);
    try {
      const p = await piece(r, at + 1);
      if (!p) return;
      await ready(r, p);
      if (run !== r || r.at !== at || r.waiting || r.stop || r.added) return;
      r.added = p.id;
      lib.add(track(r, p));
    } catch { /* `start` asks again and says why */ }
  }

  // ---------- The place ----------
  // `part`: of the piece at `i`; what was heard goes with it and stays for the next time when the network is gone.
  function report(r, i = r.at, part) {
    const p = r.list[i];
    if (!p || r.waiting || r.stop?.open) return;
    const sec = Math.round(r.heard);
    r.heard -= sec;
    r.unsaved = 0;
    call('POST', '/api/car/at', { path: r.book.path, id: p.id, part: part ?? r.part ?? 0, sec, base: r.base, at: now() }).catch(() => { r.heard += sec; });
  }
  function progress({ position, duration }) {
    const r = run;
    if (!r || r.waiting || r.turning || r.stop || !(duration > 0)) return;
    const t = now();
    const sec = Math.max(0, Math.min(10, (t - (r.tick || t)) / 1000));
    r.tick = t;
    r.heard += sec;
    r.unsaved += sec;
    r.part = position / duration;
    r.long.set(r.list[r.at]?.id, duration);
    if (r.unsaved >= SAVE) report(r);
    ahead(r, (duration - position) / (kept.speed?.[r.book.path] || 1));
  }
  function changed({ track: t }) {
    const [kind, path, id] = String(t?.id || '').split('|');
    if (kind !== 'piece') return;
    // The system brought back a piece after the app was closed: the book itself, from its place.
    if (!run || run.book.path !== path) return void begin(path);
    const r = run;
    const i = r.list.findIndex((p) => p.id === id);
    if (i < 0 || i === r.at) return;
    r.at = i;
    r.added = null;
    r.part = 0;
    report(r);
  }
  function ended() {
    const r = run;
    if (!r || r.stop) return;
    if (r.waiting) return lib.seekTo(0), lib.play();
    r.part = 1;
    report(r);
    if (now() - r.touched > QUIET) {
      r.stop = { at: r.at + 1 };
      lib.pause();
      return say('Пауза: 30 хвилин без дотику.');
    }
    start(r, r.at + 1);
  }
  function error({ error: e }) {
    const r = run;
    if (!e || e.retrying || !r || r.stop) return;
    const id = r.list[r.at]?.id;
    // The sound is gone from the server (the voice was changed, or it was long ago): made anew next time.
    r.made.delete(id);
    r.sound.delete(id);
    const { position, duration } = lib.getProgress();
    failed(r, new Error(['offline', 'unreachable', 'stalled'].includes(e.kind) ? 'Немає звʼязку.' : FAILED), r.list.length ? { at: r.at, sec: duration > 0 ? position : 0 } : { open: true });
  }

  // ---------- The buttons ----------
  async function play() {
    const r = run;
    if (!r) {
      const list = books.length ? books : await load().catch(() => []);
      if (list[0] && !run) begin(list[0].path);
      return;
    }
    const away = r.paused && now() - r.paused > AWAY;
    r.held = false;
    r.paused = 0;
    touch(r);
    if (r.stop?.open || away) return void begin(r.book.path);
    if (r.stop) return void start(r, r.stop.at, r.stop.sec);
    r.tick = now();
    onStart();
    lib.play();
  }
  function pause() {
    lib.pause();
    const r = run;
    if (!r) return;
    touch(r);
    r.held = true; // a piece made meanwhile waits for «play»
    r.paused ||= now();
  }
  // Any pause, also a call or the phone's own player taking the sound.
  function playing({ playing: on }) {
    const r = run;
    if (!r || r.waiting || r.turning) return;
    r.tick = now();
    if (on) r.paused = 0;
    else if (!r.stop) (r.paused ||= now()), r.unsaved > 0 && report(r);
  }
  function jump(sec) {
    const r = run;
    if (!r || r.waiting || r.stop) return;
    touch(r);
    const { position, duration } = lib.getProgress();
    const t = position + sec;
    if (t < 0 && r.at > 0) return void start(r, r.at - 1, Math.max(0, (r.long.get(r.list[r.at - 1].id) || 0) + t));
    if (duration > 0 && t >= duration) return void start(r, r.at + 1);
    lib.seekTo(Math.max(0, t));
  }

  function setup() {
    Promise.resolve(lib.setupPlayer({
      forwardJumpInterval: JUMP,
      backwardJumpInterval: JUMP,
      progressUpdateEventInterval: 5,
      capabilities: { jumpForward: true, jumpBackward: true, skipToNext: true, skipToPrevious: true, skipToQueueItem: false },
      android: { audioContentType: 'speech', wakeMode: 'network', appKilledPlaybackBehavior: 'continue-playback', remoteButtonLayout: { back: 'jump-backward', forward: 'jump-forward', overflow: [] } },
    })).catch(() => {});
    lib.configureBrowser({
      request: async () => { await loaded; return { baseUrl: server, userAgent: AGENT, headers: { Authorization: `Bearer ${kept.key || ''}` } }; },
      tabs: [{ title: 'Читаю', path: '/books', style: { display: 'grid' } }],
      routes: { '/books': page },
      search,
      handleTrackLoad: async ({ track: t }) => { const [kind, path] = String(t.id || t.src || '').split('|'); if (path && (kind === 'book' || kind === 'piece')) begin(path); },
      findTrack: async ({ id }) => { const [kind, path] = id.split('|'); const b = kind === 'book' && (books.length ? books : await load().catch(() => [])).find((x) => x.path === path); return b ? row(b) : undefined; },
      formatNavigationError: ({ error: e }) => ({ title: 'Читалка', message: e.code === 'callback-error' ? e.message : 'Немає звʼязку.' }),
    });
    lib.onProgressUpdated.addListener(progress);
    lib.onActiveTrackChanged.addListener(changed);
    lib.onQueueEnded.addListener(ended);
    lib.onPlaybackError.addListener(error);
    lib.onPlayingState.addListener(playing);
    lib.onRemoteSeek.addListener(() => touch());
    lib.handleRemotePlay(play);
    lib.handleRemotePause(pause);
    lib.handleRemoteNext(() => jump(JUMP));
    lib.handleRemotePrevious(() => jump(-JUMP));
    lib.handleRemoteJumpForward(() => jump(JUMP));
    lib.handleRemoteJumpBackward(() => jump(-JUMP));
    lib.onCarConnectedChanged.addListener((on) => on && lib.notifyContentChanged('/books'));
  }

  return {
    setup,
    // From the page (listen.js `car`): { key, me, speed }.
    take(msg) {
      const other = msg.key && msg.me !== kept.me;
      keep({ ...(msg.key ? { key: msg.key, me: msg.me } : {}), speed: msg.speed || kept.speed });
      if (other) (run = null), (books = []);
      if (msg.key) lib.invalidateAllContent();
      if (run) lib.setRate(kept.speed?.[run.book.path] || 1);
    },
    // Whose key is here: the page gives a new one only to a phone without it.
    onMe: (fn) => { onMe = fn; loaded.then(() => fn(kept.me || '')); },
    onStart: (fn) => { onStart = fn; },
  };
}

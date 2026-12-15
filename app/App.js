// Chytai for iPhone and Android: a thin native shell around the web reader.
//
// The reader itself (library, EPUB rendering, explanations) is the same code the browser gets
// from https://chytai.fly.dev, so every merge to main reaches the app through the usual Fly
// deploy. This shell only adds what Safari cannot: an icon on the home screen without Safari
// chrome, the login cookie that survives, a screenshot block while a publisher's protected book is
// open, and (later) the share sheet for EPUB files.
// Changes to the shell itself ship over the air with EAS Update, without an App Store review.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, Linking, Platform, Pressable, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ScreenCapture from 'expo-screen-capture';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import * as Updates from 'expo-updates';
import { WebView } from 'react-native-webview';
import { zoomScript } from './zoom';

// Android's WebView has no working speech recognition, so the page's dictation (dictation.js) asks the
// shell, which uses the phone's own recognizer (Google). Android only; iOS keeps Safari's own. Native
// module: the app needs a new build (1.4.0), so this OTA never reaches a build without it.
const NativeSpeech = Platform.OS === 'android' ? require('expo-speech-recognition').ExpoSpeechRecognitionModule : null;

// The iPhone widget «Читаю зараз» (targets/widget, Max 2026-12-15): the page tells the shell the book being read, its
// place and a small cover ({type: "widget"}, home.js `widgetSync`); the shell keeps them in the App Group the widget
// reads and asks it to draw again. Native module from @bacons/apple-targets, iOS build 1.5.0 on (a stub before that).
const APP_GROUP = 'group.com.maxua.chytai';
const Widget = Platform.OS === 'ios' ? (() => {
  try {
    const { ExtensionStorage } = require('@bacons/apple-targets');
    return { store: new ExtensionStorage(APP_GROUP), reload: () => ExtensionStorage.reloadWidget() };
  } catch { return null; }
})() : null;
const saveWidget = (msg) => {
  if (!Widget) return;
  try {
    Widget.store.set('now', msg.book ? JSON.stringify(msg.book) : undefined);
    if (msg.cover !== undefined) Widget.store.set('cover', msg.cover || undefined);
    Widget.reload();
  } catch { /* an older build */ }
};
// A tap on the widget opens chytai://open?book=<path>: the page opens that book (home.js Shell.open) once its library
// is there.
const bookFromUrl = (url) => {
  const m = /^chytai:\/\/open\?(?:.*&)?book=([^&#]*)/.exec(url || '');
  try { return m ? decodeURIComponent(m[1]) : null; } catch { return null; }
};
const openScript = (path) => `(function () {
  var p = ${JSON.stringify(path)}, n = 0;
  (function go() {
    if (window.Shell && window.Shell.books().length) return window.Shell.open(p);
    if (++n < 60) setTimeout(go, 250);
  })();
})(); true;`;

export const READER_URL = 'https://chytai.fly.dev';
// The reader's own addresses: chytai.fly.dev, and app.chytai.org.ua, where the server sends a request
// it does not see as the app's (on Android the very first one can go out before the WebView adds
// ChytaiApp to the user agent). Both stay inside the app.
const READER_HOSTS = new Set([new URL(READER_URL).host, 'app.chytai.org.ua']);

// The reader's own background colours (style.css), so the native area behind the page matches
// while it loads and the splash screen does not flash white on the dark theme.
const BG = '#ffffff';
const DARK_BG = '#1e1e20';

SplashScreen.preventAutoHideAsync().catch(() => {});

// Runs inside the page before its scripts: an uncaught error or rejected promise is sent to the
// shell, which shows it in a banner, since there is no console to read on a phone.
const ERROR_REPORTER = `
  (function () {
    var send = function (text) {
      try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'error', text: text })); } catch (e) {}
    };
    window.addEventListener('error', function (e) {
      send((e.message || 'error') + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : ''));
    });
    window.addEventListener('unhandledrejection', function (e) {
      var r = e.reason; send('unhandled: ' + (r && r.message ? r.message : String(r)));
    });
  })();
  true;
`;

// Android: tells the shell the page's env(safe-area-inset-top/bottom), once the page has a body.
const INSETS_REPORTER = `
  (function () {
    var measure = function () {
      try {
        var d = document.createElement('div');
        d.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;height:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
        document.body.appendChild(d);
        var cs = getComputedStyle(d);
        var top = parseFloat(cs.height) || 0, bottom = parseFloat(cs.paddingBottom) || 0;
        d.remove();
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'insets', top: top, bottom: bottom }));
      } catch (e) {}
    };
    var later = function () { setTimeout(measure, 50); };
    if (document.body) later(); else document.addEventListener('DOMContentLoaded', later);
    window.addEventListener('resize', later);
  })();
  true;
`;

// Android: tells the shell when a text field has the focus. The empty menuItems below takes away Android's own
// Cut / Copy / Paste bar too, so the e-mailed sign-in code could not be pasted (a reader, 2026-11-17); in a field
// the system bar comes back.
const FIELD_REPORTER = `
  (function () {
    var field = function (el) { return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable); };
    var send = function (on) { try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'field', on: on })); } catch (e) {} };
    document.addEventListener('focusin', function (e) { if (field(e.target)) send(true); }, true);
    document.addEventListener('focusout', function (e) { if (field(e.target)) send(false); }, true);
  })();
  true;
`;

// Android draws the app under the status and navigation bars. A recent Android WebView passes those
// insets to the page's env(safe-area-inset-*), and the reader's CSS keeps clear of them as on iOS; with
// the native padding as well the gaps were doubled (Max, 2026-11-05: tall margins in the side menu).
// An older WebView passes zeros, so the page reports what it sees (INSETS_REPORTER) and only then does
// the native side keep the page clear of the bars. On iOS the page always handles the insets itself.
export default function App() {
  // The strips above and below the page follow the phone's light or dark mode, like the splash screen.
  const dark = useColorScheme() === 'dark';
  const [pad, setPad] = useState(false);
  const onInsets = useCallback((top, bottom) => setPad(!(top > 0 || bottom > 0)), []);
  return (
    <SafeAreaProvider>
      {Platform.OS === 'android' ? (
        <SafeAreaView style={[styles.root, dark && { backgroundColor: DARK_BG }]} edges={pad ? ['top', 'bottom', 'left', 'right'] : []}>
          <Reader onInsets={onInsets} />
        </SafeAreaView>
      ) : (
        <Reader />
      )}
    </SafeAreaProvider>
  );
}

// While the page says a protected book is on screen (renderer.js, syncAppProtection): Android sets
// FLAG_SECURE, so screenshots and recordings come out black; iOS cannot forbid a screenshot, but
// expo-screen-capture renders the window into a secure text field's layer, which iOS leaves blank
// in screenshots and recordings. Needs a native build, not an over-the-air update.
const setProtected = (on) =>
  (on ? ScreenCapture.preventScreenCaptureAsync('book') : ScreenCapture.allowScreenCaptureAsync('book')).catch(() => {});

function Reader({ onInsets }) {
  const webview = useRef(null);
  // Android's own font size: the whole page zooms by it (zoom.js), not only the letters.
  const { fontScale } = useWindowDimensions();
  const canGoBack = useRef(false);
  const [failed, setFailed] = useState(null);
  const [ready, setReady] = useState(false);
  // A book a widget's tap asked for, opened once the page is there (onLoadEnd) or at once when it is.
  const pendingBook = useRef(null);
  const loaded = useRef(false);
  const [pageError, setPageError] = useState(null);
  const [progress, setProgress] = useState(1); // 0..1 while a page loads, 1 when done
  const [shellNote, setShellNote] = useState(null);
  const [inField, setInField] = useState(false); // Android: a text field has the focus (FIELD_REPORTER)
  // The status bar's icons follow the reader's theme (the page's «theme» message), not the phone's (bot №77).
  const [barStyle, setBarStyle] = useState('auto');
  // The area behind the page follows the reader's theme (its «theme» message), before that the phone's dark mode: it
  // was always white, so a phone in dark mode showed a white screen while the page loaded (Max 2026-12-07, bot).
  const scheme = useColorScheme();
  const [pageDark, setPageDark] = useState(null);
  const bg = { backgroundColor: (pageDark ?? scheme === 'dark') ? DARK_BG : BG };
  // Android kills the WebView's page process (memory) and the old view stays blank for good: a fresh one in its place.
  const [life, setLife] = useState(0);
  // When iOS kills the page's process (memory), what the app was doing: told to the page after the reload, which
  // reports it with its own note (web-bridge.js life → /api/page-gone) and opens the book it had on screen.
  const activeAt = useRef(Date.now());
  const gone = useRef(null);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') activeAt.current = Date.now(); });
    return () => sub.remove();
  }, []);
  const onGone = useCallback(() => {
    const active = Math.round((Date.now() - activeAt.current) / 1000);
    gone.current = { state: AppState.currentState, active };
    // In the background this is iOS's own housekeeping and the page puts the book back: nothing to say. On screen
    // a quiet line, no red banner (Max, 2026-11-11).
    if (AppState.currentState === 'active' && active >= 3) {
      setShellNote('сторінку перезавантажено: забракло памʼяті');
      setTimeout(() => setShellNote(null), 4000);
    }
    webview.current?.reload();
  }, []);
  const onRenderGone = useCallback(() => {
    gone.current = { state: AppState.currentState, active: Math.round((Date.now() - activeAt.current) / 1000) };
    setReady(false);
    setLife((n) => n + 1);
  }, []);

  // Which shell is running, and a foreground check for a newer one. expo-updates already checks
  // in the background and applies on the next launch; doing it here as well applies a fresh
  // update right away and shows what happened, since nothing else on a phone says whether an
  // over-the-air update arrived.
  useEffect(() => {
    const id = Updates.updateId ? Updates.updateId.slice(0, 8) : null;
    let note = Updates.isEmbeddedLaunch || !id ? 'оболонка: вбудована версія' : `оболонка: оновлення ${id}`;
    if (Updates.isEmergencyLaunch) note += ` (аварійний запуск: ${Updates.emergencyLaunchReason || '?'})`;
    setShellNote(note);
    const timer = setTimeout(() => setShellNote(null), 4000);
    if (Updates.isEnabled && !__DEV__) {
      (async () => {
        try {
          const check = await Updates.checkForUpdateAsync();
          if (!check.isAvailable) return;
          setShellNote('оболонка: завантажую оновлення…');
          await Updates.fetchUpdateAsync();
          await Updates.reloadAsync();
        } catch (err) {
          setShellNote(`оболонка: оновлення не вдалося: ${err.message}`);
        }
      })();
    }
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (ready || failed) SplashScreen.hideAsync().catch(() => {});
  }, [ready, failed]);

  useEffect(() => {
    const take = (url) => {
      const path = url && bookFromUrl(url);
      if (!path) return;
      if (loaded.current) webview.current?.injectJavaScript(openScript(path));
      else pendingBook.current = path;
    };
    Linking.getInitialURL().then(take).catch(() => {});
    const sub = Linking.addEventListener('url', (e) => take(e.url));
    return () => sub.remove();
  }, []);

  // Dictation for the page on Android: its start/stop/abort come in onMessage, events go back to
  // window.__chytaiSpeech (dictation.js turns them into what the Web Speech API would send).
  const toPage = useCallback((ev) => {
    webview.current?.injectJavaScript(`window.__chytaiSpeech && window.__chytaiSpeech(${JSON.stringify(ev)}); true;`);
  }, []);
  useEffect(() => {
    if (!NativeSpeech) return;
    const subs = [
      NativeSpeech.addListener('result', (e) => toPage({ type: 'result', isFinal: !!e.isFinal, text: e.results?.[0]?.transcript || '' })),
      NativeSpeech.addListener('error', (e) => toPage({ type: 'error', error: e.error })),
      NativeSpeech.addListener('end', () => toPage({ type: 'end' })),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [toPage]);
  const speech = useCallback(async (action) => {
    if (!NativeSpeech) return;
    try {
      if (action === 'stop') return NativeSpeech.stop();
      if (action === 'abort') return NativeSpeech.abort();
      const perm = await NativeSpeech.requestPermissionsAsync();
      if (!perm.granted) return toPage({ type: 'error', error: 'not-allowed' }), toPage({ type: 'end' });
      NativeSpeech.start({ lang: 'uk-UA', interimResults: true, continuous: true, addsPunctuation: true });
    } catch {
      toPage({ type: 'error', error: 'service-not-allowed' });
      toPage({ type: 'end' });
    }
  }, [toPage]);

  // Android's back button (and the swipe from the screen's edge, which is the same) goes back in the reader. On its
  // first page the page itself closes what is open or, in a book, opens the panel over your books, as that swipe
  // does there (bug report №20, 2026-11-20); with nothing to close it says `exit` and the app goes to the background.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack.current) {
        webview.current?.goBack();
        return true;
      }
      if (!webview.current) return false;
      webview.current.injectJavaScript(`(window.__chytaiBack && window.__chytaiBack()) || window.ReactNativeWebView.postMessage('{"type":"exit"}'); true;`);
      return true;
    });
    return () => sub.remove();
  }, []);

  // Links that leave the reader (a publisher's site in a footnote, a mailto) open in Safari;
  // everything on chytai.fly.dev stays inside the app.
  const onShouldStartLoadWithRequest = useCallback((request) => {
    // Only top-level navigations are ours to judge. epub.js renders every chapter in an iframe
    // whose src is a blob: URL, and a blocked iframe is a white page with no error anywhere.
    if (request.isTopFrame === false) return true;
    let host = '';
    try { host = new URL(request.url).host; } catch { return true; }
    if (READER_HOSTS.has(host) || request.url.startsWith('about:') || request.url.startsWith('blob:')) return true;
    Linking.openURL(request.url).catch(() => {});
    return false;
  }, []);

  const reload = useCallback(() => {
    setFailed(null);
    setReady(false);
    webview.current?.reload();
  }, []);

  return (
    <View style={[styles.root, bg]}>
      <StatusBar style={barStyle} />
      <WebView
        key={life}
        ref={webview}
        source={{ uri: READER_URL }}
        style={[styles.web, bg]}
        // The page extends under the status bar and the home indicator; the reader's CSS already
        // uses env(safe-area-inset-*) for its toolbar and margins, exactly as in Safari.
        contentInsetAdjustmentBehavior="never"
        // Lets the reader tell the app from Safari (renderer.js checks for ChytaiApp). «/camera»: this build
        // has the camera permission in Info.plist (paper books, 2026-11-02); without it iOS closes the app.
        // «/mic»: and the microphone and speech recognition ones (dictating a question).
        // «/speech» (Android, 1.4.0): dictation goes through the shell's recognizer, see NativeSpeech.
        // «/widget» (iOS, 1.5.0): the page sends the book being read for the widget (saveWidget).
        applicationNameForUserAgent={Platform.OS === 'android' ? 'ChytaiApp/camera/mic/speech' : Widget ? 'ChytaiApp/camera/mic/widget' : 'ChytaiApp/camera/mic'}
        allowsBackForwardNavigationGestures
        allowsInlineMediaPlayback
        mediaCapturePermissionGrantType="grant"
        // No sharedCookiesEnabled: with it, the login cookie set on the POST /login redirect reaches
        // page navigations but not the page's own fetch() calls, so /api answers 401, the page sends
        // itself back to /login, which redirects to / again, and the first build showed a white
        // screen. WKWebView's own persistent store keeps the cookie across launches by itself.
        // Lets Safari on a Mac (Develop menu) inspect the page inside the installed app.
        webviewDebuggingEnabled
        allowsLinkPreview={false}
        pullToRefreshEnabled={false}
        bounces={false}
        textInteractionEnabled
        // Android 12+ stretches the page at a scroll's end, the lines like an accordion (Max 2026-11-17).
        overScrollMode="never"
        // No system Copy / Look Up / Translate callout over a selection: the reader shows its
        // own toolbar there. An empty list keeps text and its handles selectable; the native side
        // is patches/react-native-webview+13.16.1.patch, so changing it needs a new build.
        menuItems={inField && Platform.OS === 'android' ? undefined : []}
        // The default whitelist (http, https, about:blank) silently cancels every other navigation
        // before onShouldStartLoadWithRequest runs. epub.js loads each chapter into an iframe via
        // srcdoc (about:srcdoc), so with the default the chapter frame stayed an empty about:blank
        // and the app showed a white page for every book. Everything is allowed here and the
        // handler below decides.
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
        // Offline reading: WKWebView runs a service worker (the reader's sw.js keeps the page, scripts and
        // fonts on the phone) only for the "app-bound" domains listed in app.json (WKAppBoundDomains) and
        // only with this set. Books and notes are kept in IndexedDB by the page itself. Needs a new build.
        limitsNavigationsToAppBoundDomains
        // Android grows only the letters by the system font size (bug №24, 2026-11-22): off here, and zoom.js
        // zooms the whole page by it instead.
        textZoom={Platform.OS === 'android' ? 100 : undefined}
        injectedJavaScriptBeforeContentLoaded={Platform.OS === 'android' ? zoomScript(fontScale) + ERROR_REPORTER + INSETS_REPORTER + FIELD_REPORTER : ERROR_REPORTER}
        onMessage={(e) => {
          try {
            const msg = JSON.parse(e.nativeEvent.data);
            if (msg.type === 'error') setPageError(String(msg.text).slice(0, 400));
            if (msg.type === 'protect') setProtected(!!msg.on);
            if (msg.type === 'theme') setBarStyle(msg.dark ? 'light' : 'dark'), setPageDark(!!msg.dark);
            if (msg.type === 'speech') speech(msg.action);
            if (msg.type === 'insets') onInsets?.(msg.top, msg.bottom);
            if (msg.type === 'field') setInField(!!msg.on);
            if (msg.type === 'widget') saveWidget(msg);
            if (msg.type === 'exit' && Platform.OS === 'android') BackHandler.exitApp();
          } catch { /* not ours */ }
        }}
        onNavigationStateChange={(nav) => { canGoBack.current = nav.canGoBack; }}
        onLoadStart={() => setProgress(0.05)}
        onLoadProgress={(e) => setProgress(e.nativeEvent.progress)}
        onLoadEnd={() => {
          setReady(true);
          setProgress(1);
          loaded.current = true;
          if (pendingBook.current) webview.current?.injectJavaScript(openScript(pendingBook.current));
          pendingBook.current = null;
          if (gone.current) webview.current?.injectJavaScript(`window.__chytaiGone = ${JSON.stringify(gone.current)}; true;`);
          gone.current = null;
        }}
        onError={(e) => setFailed(e.nativeEvent.description || 'Не вдалося завантажити')}
        // iOS kills the page's process when it runs out of memory (mostly while the app is in the background) and
        // leaves a white screen behind; a reload is the only way back (onGone).
        onContentProcessDidTerminate={onGone}
        onRenderProcessGone={onRenderGone}
        onHttpError={(e) => { if (e.nativeEvent.statusCode >= 500) setFailed(`Сервер відповів ${e.nativeEvent.statusCode}`); }}
      />
      {failed ? (
        <View style={styles.overlay}>
          <Text style={styles.title}>Chytai зараз недоступний</Text>
          <Text style={styles.detail}>{failed}</Text>
          <Pressable onPress={reload} style={styles.button}>
            <Text style={styles.buttonText}>Спробувати ще раз</Text>
          </Pressable>
        </View>
      ) : !ready ? (
        <View style={[styles.overlay, bg]} pointerEvents="none">
          <ActivityIndicator />
        </View>
      ) : null}
      {progress < 1 ? (
        <View style={styles.progressTrack} pointerEvents="none">
          <View style={[styles.progressBar, { width: `${Math.max(5, Math.round(progress * 100))}%` }]} />
        </View>
      ) : null}
      {shellNote ? (
        <Pressable onPress={() => setShellNote(null)} style={styles.note}>
          <Text style={styles.noteText}>{shellNote}</Text>
        </Pressable>
      ) : null}
      {pageError ? (
        <Pressable onPress={() => setPageError(null)} style={styles.banner}>
          <Text style={styles.bannerText} selectable>{pageError}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: BG },
  web: { flex: 1, backgroundColor: BG },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: BG,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  title: { fontSize: 20, fontWeight: '600', marginBottom: 8, color: '#222' },
  detail: { fontSize: 15, color: '#666', textAlign: 'center', marginBottom: 24 },
  button: { paddingVertical: 12, paddingHorizontal: 24, borderRadius: 10, backgroundColor: '#222' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '500' },
  // A thin bar under the status bar while a page or a login redirect loads, so a slow network
  // never looks like a frozen app.
  progressTrack: { position: 'absolute', top: Platform.OS === 'ios' ? 54 : 0, left: 0, right: 0, height: 3, backgroundColor: 'transparent' },
  progressBar: { height: 3, backgroundColor: '#3b82f6', borderTopRightRadius: 2, borderBottomRightRadius: 2 },
  banner: {
    position: 'absolute', left: 12, right: 12, bottom: 40,
    padding: 12, borderRadius: 10, backgroundColor: '#b3261e',
  },
  bannerText: { color: '#fff', fontSize: 13 },
  note: {
    position: 'absolute', alignSelf: 'center', bottom: 48,
    paddingVertical: 3, paddingHorizontal: 9, borderRadius: 10, backgroundColor: 'rgba(60,60,67,0.45)',
  },
  noteText: { color: 'rgba(255,255,255,0.9)', fontSize: 10 },
});

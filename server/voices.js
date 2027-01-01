// «Слухати» (listen.js): the services that read aloud, each as { models(key), make(key, …) }. Ours is ElevenLabs; a reader's
// own key may be any of them, known by how it begins. OpenAI is not here: its speech models close on 2027-01-06.
const EL = process.env.ELEVENLABS_URL || "https://api.elevenlabs.io";
const GEMINI = process.env.GEMINI_URL || "https://generativelanguage.googleapis.com";
const CARTESIA = process.env.CARTESIA_URL || "https://api.cartesia.ai";

// Only the kind of refusal goes on: an answer could repeat the book's text or the key. `status` tells a wrong key.
async function ask(url, headers, body, ms = 60000) {
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { ...headers, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  if (res.ok) return res;
  const j = await res.json().catch(() => null);
  const d = j?.detail || j?.error || j;
  const reason = (Array.isArray(d?.details) && d.details.find((x) => x?.reason)?.reason) || "";
  const kind = [d?.status || d?.code || d?.type || d?.error_code, reason].filter(Boolean).join(" ");
  throw Object.assign(new Error(`${res.status} ${String(kind).slice(0, 80)}`.trim()), { status: res.status, kind: String(kind) });
}

// ElevenLabs' three, by their names in the Voice Library (the ids are asked once).
const OURS = [
  { id: "anton", name: "Антон", lang: "uk", find: "Anton - Friendly and Warm" },
  { id: "vira", name: "Віра", lang: "uk", find: "Vira - Natural and Young" },
  { id: "james", name: "Джеймс", lang: "en", find: "James - Husky" },
];
const ids = new Map();
async function libraryId(key, v) {
  if (ids.has(v.id)) return ids.get(v.id);
  let seen = [];
  // The library's search is by words: the whole name first, then the first name within the language.
  for (const q of [{ search: v.find.replace(/ - | and /g, " ") }, { search: v.find.split(" - ")[1] }, { search: v.find.split(" - ")[0], language: v.lang }]) {
    const list = (await (await ask(`${EL}/v1/shared-voices?${new URLSearchParams({ ...q, page_size: "100" })}`, { "xi-api-key": key })).json()).voices || [];
    seen = [...seen, ...list.map((x) => String(x.name || ""))];
    const hit = list.find((x) => String(x.name || "").startsWith(v.find));
    if (hit) return ids.set(v.id, hit.voice_id), hit.voice_id;
  }
  throw new Error(`no voice «${v.find}»: ${seen.filter((n) => n.startsWith(v.find.split(" - ")[0])).slice(0, 8).join("; ")}`);
}

const short = (s, n = 40) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const MP3 = "mp3_44100_64"; // ~0.5 MB a minute

const SERVICES = {
  elevenlabs: {
    name: "ElevenLabs",
    is: (key) => /^(sk_(?!car_)[A-Za-z0-9]{20,}|[a-f0-9]{32})$/.test(key),
    async voices(key) {
      const H = { "xi-api-key": key };
      // A key limited to speech can't list the models: then v4 alone.
      let models = [{ model_id: "eleven_v4", name: "Eleven v4" }];
      let refused = 0;
      const denied = (err) => {
        if (/invalid_api_key|missing_api_key/.test(err.kind || "") || ![401, 403].includes(err.status)) throw err;
        refused++;
      };
      const all = await ask(`${EL}/v1/models`, H, null, 15000).then((r) => r.json(), denied);
      const can = (Array.isArray(all) ? all : []).filter((m) => m.can_do_text_to_speech && (!m.languages?.length || m.languages.some((l) => l.language_id === "uk")));
      if (can.length) models = can.sort((a, b) => (b.model_id === "eleven_v4") - (a.model_id === "eleven_v4")).slice(0, 8);
      const mine = await ask(`${EL}/v1/voices`, H, null, 15000).then((r) => r.json(), denied);
      const own = (mine?.voices || []).filter((v) => v.category && v.category !== "premade").slice(0, 15).map((v) => [v.voice_id, short(String(v.name).split(" - ")[0])]);
      if (refused === 2) await ask(`${EL}/v1/shared-voices?page_size=1`, H, null, 15000);
      const voices = [...OURS.map((v) => [v.id, v.name]), ...own];
      return models.map((m) => ({ model: m.model_id, name: short(m.name || m.model_id), voices }));
    },
    async make(key, { model, voice, text, before, lang }) {
      const our = OURS.find((v) => v.id === voice);
      const voice_id = our ? await libraryId(key, our) : voice;
      const H = { "xi-api-key": key };
      const talk = /^eleven_v[34]/.test(model);
      const res = talk
        ? await ask(`${EL}/v1/text-to-dialogue?output_format=${MP3}`, H, { model_id: model, language_code: lang, inputs: [{ text, voice_id }], ...(before && model !== "eleven_v3" ? { previous_text: before } : {}) })
        : await ask(`${EL}/v1/text-to-speech/${encodeURIComponent(voice_id)}?output_format=${MP3}`, H, { model_id: model, text, ...(before ? { previous_text: before } : {}) });
      return { buf: Buffer.from(await res.arrayBuffer()), ext: "mp3" };
    },
  },
  gemini: {
    name: "Gemini",
    is: (key) => /^(AIza[\w-]{30,}|AQ\.[\w.-]{20,})$/.test(key),
    async voices(key) {
      const all = (await (await ask(`${GEMINI}/v1beta/models?pageSize=1000`, { "x-goog-api-key": key }, null, 15000)).json()).models || [];
      const voices = ["Charon", "Kore", "Puck", "Aoede", "Sulafat", "Gacrux", "Algieba", "Leda"].map((v) => [v, v]);
      const tts = all.filter((m) => /tts/i.test(m.name) && (m.supportedGenerationMethods || []).includes("generateContent"));
      return tts.slice(0, 8).map((m) => ({ model: m.name.replace(/^models\//, ""), name: short(m.displayName || m.name.replace(/^models\//, "")), voices }));
    },
    async make(key, { model, voice, text }) {
      const res = await ask(`${GEMINI}/v1beta/models/${encodeURIComponent(model)}:generateContent`, { "x-goog-api-key": key }, {
        contents: [{ role: "user", parts: [{ text }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: /^gemini-(2|3\.1)/.test(model) ? { prebuiltVoiceConfig: { voiceName: voice } } : { voice } } },
      });
      const part = (await res.json()).candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
      let buf = Buffer.from(part?.data || "", "base64");
      if (buf.length && buf.toString("latin1", 0, 4) !== "RIFF") buf = wav(buf, Number(/rate=(\d+)/.exec(part.mimeType || "")?.[1]) || 24000);
      return { buf, ext: "wav" };
    },
  },
  cartesia: {
    name: "Cartesia",
    is: (key) => /^sk_car_[\w-]{10,}$/.test(key),
    async voices(key) {
      const H = { Authorization: `Bearer ${key}`, "Cartesia-Version": "2026-08-14" };
      const of = async (language, limit) => ((await (await ask(`${CARTESIA}/voices?language=${language}&limit=${limit}`, H, null, 15000)).json()).data || []).map((v) => [v.id, short(String(v.name).split(" - ")[0])]);
      const voices = [...new Map([...(await of("uk", 20)), ...(await of("en", 6))])];
      return [["sonic-3.6", "Sonic 3.6"], ["sonic-3.5", "Sonic 3.5"], ["sonic-3", "Sonic 3"]].map(([model, name]) => ({ model, name, voices }));
    },
    async make(key, { model, voice, text, lang }) {
      const res = await ask(`${CARTESIA}/tts/bytes`, { Authorization: `Bearer ${key}`, "Cartesia-Version": "2026-08-14" }, { model_id: model, transcript: text, voice: { id: voice }, language: lang, output_format: { container: "mp3", sample_rate: 44100, bit_rate: 64000 } });
      return { buf: Buffer.from(await res.arrayBuffer()), ext: "mp3" };
    },
  },
};
// Bare sound (16-bit, one channel), as the older Gemini models give it, with a WAV head.
function wav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0), h.writeUInt32LE(36 + pcm.length, 4), h.write("WAVEfmt ", 8), h.writeUInt32LE(16, 16), h.writeUInt16LE(1, 20), h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24), h.writeUInt32LE(rate * 2, 28), h.writeUInt16LE(2, 32), h.writeUInt16LE(16, 34), h.write("data", 36), h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
const serviceOf = (key) => Object.keys(SERVICES).find((s) => SERVICES[s].is(key)) || "";

module.exports = { SERVICES, OURS, serviceOf };

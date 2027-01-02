// For the car test on an emulator (.github/workflows/app-car-check.yml): a local reader with one book, a stand-in for
// ElevenLabs that answers after 4 s with a tone, and a car key in car-key.txt. `node scripts/car-test/reader.js <dir>`
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn, execSync } = require("child_process");
const dir = path.resolve(process.argv[2]);
const id = "7deff2f50c7c70f7";
fs.mkdirSync(`${dir}/accounts/${id}/books`, { recursive: true });
fs.copyFileSync(path.join(__dirname, "../../demo/ostap-vyshnia-myslyvski-usmishky.epub"), `${dir}/accounts/${id}/books/vyshnia.epub`);
execSync(`ffmpeg -loglevel error -y -f lavfi -i sine=300:d=12 -b:a 64k ${dir}/tone.mp3`);
http.createServer((q, r) => {
  if (/text-to/.test(q.url)) return setTimeout(() => r.setHeader("content-type", "audio/mpeg").end(fs.readFileSync(`${dir}/tone.mp3`)), 4000);
  r.setHeader("content-type", "application/json").end(JSON.stringify({ voices: ["Anton - Friendly and Warm", "Vira - Natural and Young", "James - Husky"].map((name, i) => ({ voice_id: `v${i}`, name, public_owner_id: "o" })) }));
}).listen(9911);
const sv = spawn("node", ["server/index.js"], { cwd: path.join(__dirname, "../.."), stdio: "inherit", env: { ...process.env, PORT: "8080", READER_SECRET: "x", DATA_DIR: dir, ANTHROPIC_API_KEY: "dummy", ELEVENLABS_URL: "http://localhost:9911", ELEVENLABS_API_KEY: "k", WEB_URL: "http://localhost:1", READER_DOMAIN: "" } });
process.on("exit", () => sv.kill());
const jar = { cookie: `reader_acct=${id}.${crypto.createHmac("sha256", "x").update(`acct:${id}`).digest("base64url")}` };
(async () => {
  let res;
  for (let i = 0; i < 60 && !res; i++) res = await fetch("http://localhost:8080/", { headers: jar }).catch(() => new Promise((r) => setTimeout(r, 500)));
  // The page's own session first, then a place in the book and the key.
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith("reader_acct=")).split(";")[0];
  const send = (method, url, body) => fetch(`http://localhost:8080${url}`, { method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  await send("PUT", "/api/position", { path: "vyshnia.epub", cfi: "epubcfi(/6/4!/4/2/20/1:46)", pct: 1 });
  fs.writeFileSync(`${dir}/car-key.txt`, (await send("POST", "/api/car-key", {})).key);
  console.log("car test reader is ready");
})();

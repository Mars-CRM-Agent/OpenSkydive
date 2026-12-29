// End-to-end check of cloud first, on-device fallback (src/voice/fallback.js) and on-device first
// (src/voice/local-first.js, prefer=local), on macOS and Windows:
//   node test/e2e-voice-fallback.js [<wav> --expect <regex>] [--model <on-device id>] [--phrases a,b] [--keep <port>]
// Starts a fake account server (test/fake-account-server.js) whose Mars Voice is down (socket cut off, as with no
// network) and then out of credits, and a second service from this checkout signed in to it, using this
// computer's downloaded voice models (OPENSKYDIVE_VOICE_DIR). Streams a spoken command to
// /voice/stream?model=mars&fallback=<model> in real time as the apps do, and checks that the take moves to the
// on-device model with one {notice} frame, recognises the command and ends with is_eof; then that fallback=off
// still fails with Mars Voice's own words. Without <wav>, macOS speaks the default phrase with `say`. The
// vocabulary goes as phrases, so a model that takes hotwords (Qwen3-ASR) hears it. --keep leaves
// the service running on that port (credits mode) for the app captures. Waits its turn in the live-test queue.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { connectWebSocket } from "../src/voice/ws.js";
import { fakeAccountServer } from "./fake-account-server.js";
import { liveSetup } from "./live-setup.js";
import { platform } from "../src/platform/index.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const wavArg = process.argv[2]?.startsWith("--") ? null : process.argv[2];
const model = arg("model", "auto");
const keep = arg("keep");
const phrases = arg("phrases", "Mars,MarsDataAI,OpenSkydive,Orca,Pinterest,相册");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "osd-voice-fallback-e2e-"));

/** Float32 samples of a 16 kHz mono WAV: PCM16 or Float32 (the "data" chunk). */
function samples(file) {
  const b = readFileSync(file);
  const float = b.readUInt16LE(20) === 3;
  for (let i = 12; i + 8 <= b.length;) {
    const id = b.toString("ascii", i, i + 4), size = b.readUInt32LE(i + 4);
    if (id === "data") {
      const d = b.subarray(i + 8, i + 8 + size);
      if (float) return new Float32Array(d.buffer.slice(d.byteOffset, d.byteOffset + size));
      const out = new Float32Array(size >> 1);
      for (let k = 0; k < out.length; k++) out[k] = d.readInt16LE(k * 2) / 32768;
      return out;
    }
    i += 8 + size + (size & 1);
  }
  throw new Error("no data chunk");
}
let wav = wavArg;
if (!wav) {
  wav = join(dir, "take.wav");
  execFileSync("say", ["-v", "Tingting", "-o", wav, "--file-format=WAVE", "--data-format=LEF32@16000", "打开计算器，计算十二加四十四。"]);
}
const audio = samples(wav);
const want = wavArg ? (arg("expect") ? new RegExp(arg("expect"), "i") : null) : /计算器/;

const free = () => new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
await liveSetup("test/e2e-voice-fallback.js", []);
const fake = await fakeAccountServer({ plan: "pro", voice: "down" }).start(0);
const token = "osd_e2e_fallback";
fake.tokens.add(token);
writeFileSync(join(dir, "account.json"), JSON.stringify({ token }), { mode: 0o600 });
const port = keep ? Number(keep) : await free();
const env = { ...process.env, OPENSKYDIVE_ACCOUNT_API: fake.base, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json"), OPENSKYDIVE_LOG_DIR: dir,
  OPENSKYDIVE_VOICE_DIR: process.env.OPENSKYDIVE_VOICE_DIR || join(platform.stateDir?.() ?? join(homedir(), ".local/state/openskydive"), "voice") };
delete env.OPENSKYDIVE_TOKEN;
const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { env, stdio: "ignore", windowsHide: true });
const done = (code) => { svc.kill(); fake.close(); try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the service may still be writing its log */ } process.exit(code); };
process.on("SIGINT", () => done(130));

const base = `http://127.0.0.1:${port}`;
let status = {};
for (let i = 0; i < 60 && !status.voice; i++) {
  status = await fetch(`${base}/account/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.json()).catch(() => ({}));
  if (!status.voice) await new Promise((ok) => setTimeout(ok, 500));
}
let failures = 0;
const check = (label, ok) => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} ${label}`); };
check(`signed in to the fake account server, Mars Voice offered (voice=${status.voice})`, status.voice === true);
if (!status.voice) done(1);

async function take(fallback, prefer = "cloud") {
  const ws = await connectWebSocket(`ws://127.0.0.1:${port}/voice/stream?model=mars&locale=zh-CN&fallback=${fallback}&prefer=${prefer}&phrases=${encodeURIComponent(phrases)}`);
  const got = [];
  const closed = new Promise((ok) => ws.on("close", ok));
  ws.on("message", (m) => got.push(JSON.parse(m)));
  const t0 = Date.now();
  for (let i = 0; i < audio.length; i += 1600) {
    ws.sendBinary(Buffer.from(audio.slice(i, i + 1600).buffer));
    await new Promise((ok) => setTimeout(ok, Math.max(0, t0 + (i + 1600) / 16 - Date.now())));
  }
  const doneAt = Date.now();
  ws.send("Done");
  await Promise.race([closed, new Promise((ok) => setTimeout(ok, 30000))]);
  return { got, endMs: Date.now() - doneAt, text: got.filter((r) => r.is_final).map((r) => r.text).join("") };
}

for (const mode of ["down", "credits"]) {
  fake.removeAllListeners("upgrade");
  fake.on("upgrade", (req, socket) => {
    if (mode === "down") { socket.destroy(); return; }
    const body = JSON.stringify({ error: "credits_exhausted" });
    socket.end(`HTTP/1.1 402 Payment Required\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`);
  });
  const t = await take(model);
  const notice = t.got.find((r) => r.notice);
  check(`Mars Voice ${mode}: one notice, on-device model ${notice?.model}`, t.got.filter((r) => r.notice).length === 1);
  check(`Mars Voice ${mode}: heard "${t.text}" ${t.endMs} ms after Done`, (want ? want.test(t.text) : t.text.length > 0) && !t.got.some((r) => r.error));
  check(`Mars Voice ${mode}: the take ended with is_eof`, t.got.at(-1)?.is_eof === true);
}
// On-device first (src/voice/local-first.js): the take starts on the on-device model and never dials Mars Voice.
let dials = 0;
fake.removeAllListeners("upgrade");
fake.on("upgrade", (req, socket) => { dials++; socket.destroy(); });
const first = await take(model, "local");
const firstNotice = first.got.find((r) => r.notice);
check(`on-device first: one notice before any text, reason ${firstNotice?.reason}, model ${firstNotice?.model}`,
  first.got.filter((r) => r.notice).length === 1 && first.got[0]?.notice && firstNotice?.reason === "local-first");
check(`on-device first: heard "${first.text}" ${first.endMs} ms after Done, Mars Voice dialled ${dials} times`,
  (want ? want.test(first.text) : first.text.length > 0) && dials === 0 && first.got.at(-1)?.is_eof === true);
const off = await take("off");
check(`fallback=off keeps Mars Voice's own error: "${off.got.find((r) => r.error)?.error}"`, off.got.some((r) => r.error) && !off.got.some((r) => r.notice));
console.log(failures ? `${failures} failed` : "all passed");
if (keep) { console.log(`service kept on ${base} (Ctrl+C ends it)`); } else done(failures ? 1 : 0);

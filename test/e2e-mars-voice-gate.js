// End-to-end check of the Mars Voice gate (src/voice/gate.js, mars-relay.js) against a real account server (macOS):
//   node test/e2e-mars-voice-gate.js <account server origin> <file holding a device token> [--silence-minutes 5]
// Starts a second service from this checkout on a free port, signed in with the token in a temporary state dir
// (as e2e-mars-voice.js), then streams to /voice/stream?model=mars as the apps do:
//   1. room tone only (noise at about -60 dBFS) for the given minutes, ten times faster than real time: the service
//      log must show no dictation and 0 bytes sent upstream;
//   2. for a Chinese and an English command (`say`), at normal level and 18 dB quieter, 10 s of room tone, the
//      command, 4 s of room tone, in real time: the first word must come back, and the bytes sent upstream must
//      cover only the speech with its pre-roll and trailing silence, not the room tone around it.
//   3. a take cancelled mid-speech (the app closes without "Done") must still end the server dictation within seconds.
// The token is never printed; the temporary state dir is removed on exit. It waits its turn in the live-test queue.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { connectWebSocket } from "../src/voice/ws.js";
import { liveSetup } from "./live-setup.js";

const args = process.argv.slice(2);
const [api, tokenFile] = args;
const minutes = Number(args[args.indexOf("--silence-minutes") + 1]) || 5;
if (!api || !tokenFile) { console.error("usage: node test/e2e-mars-voice-gate.js <origin> <token file> [--silence-minutes 5]"); process.exit(2); }
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "osd-mars-gate-e2e-"));
const raw = JSON.parse(readFileSync(tokenFile, "utf8").trim().startsWith("{") ? readFileSync(tokenFile, "utf8") : JSON.stringify({ token: readFileSync(tokenFile, "utf8").trim() }));
writeFileSync(join(dir, "account.json"), JSON.stringify({ token: raw.token }), { mode: 0o600 });

/** Float32 samples of a WAV that `say` wrote as LEF32@16000 (the "data" chunk). */
function samples(file) {
  const b = readFileSync(file);
  for (let i = 12; i + 8 <= b.length;) {
    const id = b.toString("ascii", i, i + 4), size = b.readUInt32LE(i + 4);
    if (id === "data") return new Float32Array(b.buffer.slice(b.byteOffset + i + 8, b.byteOffset + i + 8 + size));
    i += 8 + size + (size & 1);
  }
  throw new Error("no data chunk");
}
const say = (voice, text) => {
  const wav = join(dir, `${voice}.wav`);
  execFileSync("say", ["-v", voice, "-o", wav, "--file-format=WAVE", "--data-format=LEF32@16000", text]);
  return samples(wav);
};
const room = (secs) => Float32Array.from({ length: Math.round(secs * 16000) }, () => (Math.random() * 2 - 1) * 0.0017);
const concat = (...parts) => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const scaled = (a, gain) => a.map((x) => x * gain + (Math.random() * 2 - 1) * 0.0017);

const port = await new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
await liveSetup("test/e2e-mars-voice-gate.js", []);
const env = { ...process.env, OPENSKYDIVE_ACCOUNT_API: api, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json"), OPENSKYDIVE_LOG_DIR: dir };
delete env.OPENSKYDIVE_TOKEN;
const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { env, stdio: "ignore" });
const done = (code) => { svc.kill(); rmSync(dir, { recursive: true, force: true }); process.exit(code); };
process.on("SIGINT", () => done(130));
const base = `http://127.0.0.1:${port}`;
let me = {};
for (let i = 0; i < 60 && !me.voice; i++) {
  me = await fetch(`${base}/account/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.json()).catch(() => ({}));
  if (!me.voice) await new Promise((ok) => setTimeout(ok, 500));
}
let failures = 0;
const check = (label, ok) => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} ${label}`); };
check(`signed in (plan ${me.plan}) and the account offers Mars Voice`, me.voice === true);
if (!me.voice) done(1);

/** The relay's take summaries in the service log since `from` (line count). */
const takes = (from) => {
  let text = "";
  try { text = readFileSync(join(dir, "openskydive.log"), "utf8"); } catch { /* none yet */ }
  const lines = text.split("\n").slice(from);
  return { lines: text.split("\n").length, bursts: lines.filter((l) => /burst \d+ closed/.test(l)), takes: lines.filter((l) => /Mars Voice take /.test(l)) };
};

/** Streams `audio` (100 ms chunks every `pace` ms), sends Done, returns the final text. */
async function stream(audio, pace, locale) {
  const ws = await connectWebSocket(`ws://127.0.0.1:${port}/voice/stream?model=mars&locale=${locale}`);
  const got = [];
  const closed = new Promise((ok) => ws.on("close", ok));
  ws.on("message", (m) => got.push(JSON.parse(m)));
  for (let i = 0; i < audio.length; i += 1600) {
    ws.sendBinary(Buffer.from(audio.slice(i, i + 1600).buffer));
    await new Promise((ok) => setTimeout(ok, pace));
  }
  ws.send("Done");
  await Promise.race([closed, new Promise((ok) => setTimeout(ok, 20000))]);
  return { text: got.filter((r) => r.is_final).map((r) => r.text).join(" ").trim(), error: got.find((r) => r.error)?.error, eof: got.at(-1)?.is_eof === true };
}

// 1. A silent room in voice mode: takes recycle every 45 s, as the apps do.
let mark = takes(0).lines;
for (let t = 0; t < minutes * 60; t += 45) await stream(room(Math.min(45, minutes * 60 - t)), 10, "zh-CN");
const silent = takes(mark);
const sent = silent.takes.reduce((n, l) => n + Number(/(\d+) bytes sent/.exec(l)?.[1] ?? 0), 0);
check(`${minutes} min of room tone in ${silent.takes.length} takes: ${silent.bursts.length} dictations, ${sent} bytes sent upstream`, silent.bursts.length === 0 && sent === 0 && silent.takes.length > 0);

// 2. Commands after room tone, at normal level and 18 dB quieter.
const commands = [
  { voice: "Tingting", locale: "zh-CN", text: "打开计算器，计算十二加四十四。", first: /^打开/ },
  { voice: "Samantha", locale: "en-US", text: "Open Calculator and add twelve and forty four.", first: /^open\b/i },
];
for (const c of commands) {
  const speech = say(c.voice, c.text);
  for (const [label, gain] of [["normal", 1], ["quiet -18 dB", 0.126]]) {
    mark = takes(0).lines;
    const audio = concat(room(10), scaled(speech, gain), room(4));
    const r = await stream(audio, 100, c.locale);
    const log = takes(mark);
    const bytes = log.bursts.reduce((n, l) => n + Number(/, (\d+) bytes/.exec(l)?.[1] ?? 0), 0);
    const limit = (speech.length / 16000 + 0.8 + 2.5) * 32000;
    check(`${c.locale} ${label}: "${r.text}" starts with the first word`, c.first.test(r.text) && !r.error && r.eof);
    check(`${c.locale} ${label}: ${log.bursts.length} dictation(s), ${(bytes / 32000).toFixed(1)} s sent of ${(audio.length / 16000).toFixed(1)} s streamed (at most ${(limit / 32000).toFixed(1)} s)`, log.bursts.length >= 1 && bytes > 0 && bytes <= limit);
  }
}
// 3. The app leaves mid-speech without "Done" (a cancelled take): the server dictation gets "stop" and settles at once,
// not after the 34.5 s a dictation closed without "stop" ran on (production, 2026-12-21).
{
  mark = takes(0).lines;
  const ws = await connectWebSocket(`ws://127.0.0.1:${port}/voice/stream?model=mars&locale=zh-CN`);
  const speech = say("Tingting", "打开计算器");
  const audio = concat(room(1), speech);
  for (let i = 0; i < Math.min(audio.length, 16000 * 2.5); i += 1600) {
    ws.sendBinary(Buffer.from(audio.slice(i, i + 1600).buffer));
    await new Promise((ok) => setTimeout(ok, 100));
  }
  ws.close();
  let settled;
  for (let i = 0; i < 40 && !settled; i++) {
    await new Promise((ok) => setTimeout(ok, 500));
    try { settled = readFileSync(join(dir, "openskydive.log"), "utf8").split("\n").slice(mark).find((l) => /dictation settled/.test(l)); } catch { /* none yet */ }
  }
  const secs = Number(/settled ([\d.]+) s/.exec(settled ?? "")?.[1] ?? NaN);
  check(`a take cancelled mid-speech: the server dictation settled ${secs} s after the take ended (stop, not a bare close)`, secs < 8);
}
console.log(failures ? `${failures} failed` : "all passed");
done(failures ? 1 : 0);

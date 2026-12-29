// Echo bench with a real speaker and a real microphone (src/agent/echo-reply.js, the capture's echo cancellation).
// The app listens in voice mode; the computer's voice (Gemini speech, put into the app's events by proxy.js) plays on
// the app's own speaker; the user's words play on a second speaker. Each trial is marked in the proxy's log, and
// score.js counts per trial what the app sent: echo taken as a task, confirmations heard, barge-ins, repeats kept,
// and what recognition heard. Nothing is executed (proxy.js). Run it inside the room lock.
//   node bench/voice-echo/run.js --clips <dir> --out <dir> --app <OpenSkydive.app> --service <checkout> \
//     [--engine mars|local:<model>] [--sets results,confirm,barge,repeat,asr] [--reps 10] [--volumes 0.25,0.6,1]
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { trials } from "./trials.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const here = fileURLToPath(new URL(".", import.meta.url));
const clipsDir = resolve(arg("clips"));
const out = resolve(arg("out"));
const app = arg("app");
const service = resolve(arg("service", join(here, "../..")));
const engine = arg("engine", "mars");
const sets = arg("sets", "results,confirm,barge,repeat,asr").split(",");
const reps = Number(arg("reps", 10));
const volumes = arg("volumes", "0.25,0.6,1").split(",").map(Number);
const userGain = Number(arg("user-gain", 0));
// A directory of <trial id>.wav cut from a Mac round's microphone (replay-cut.js): played into the PC's input in place
// of the user's words, so the Windows capture meets a real room's echo; trials without a file are skipped.
const replay = arg("replay") && resolve(arg("replay"));
const ports = { service: Number(arg("service-port", 18960)), proxy: Number(arg("proxy-port", 18961)) };
const host = await import(process.platform === "win32" ? "./host-win.js" : "./host-mac.js");
const devices = host.preflight?.();
const clips = JSON.parse(readFileSync(join(clipsDir, "clips.json"), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(out, { recursive: true });

setTimeout(() => { console.error("run.js: time limit reached"); process.exit(3); }, Number(arg("limit-min", 40)) * 60000).unref();
const children = [];
process.on("exit", () => { for (const p of children) p.kill(); host.restore?.(); }); // a failure never leaves the service or proxy behind
function child(cmd, args, opts) { const p = spawn(cmd, args, { stdio: "inherit", ...opts }); children.push(p); return p; }
async function up(url, ms = 30000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(300)) { try { if ((await fetch(url)).ok) return; } catch { /* not yet */ } }
  throw new Error(`${url} did not answer`);
}
const post = async (path, body) => (await fetch(`http://127.0.0.1:${ports.proxy}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
/**
 * Before every trial: the app is still running and its microphone still streams audio (Mars Voice and local models
 * stream through the service). Otherwise stop at once instead of playing to nobody (bench 2026-12-26: the app was
 * closed mid-round and listening had stopped earlier, so later trials heard nothing and looked like passes).
 * Listening that ended while the app still runs (a spoken "Stop" closes the bar since the exit command) is opened
 * again once by restarting the app, marked in the log; a second silence stops the round.
 */
async function listening() {
  let mic;
  for (let i = 0; i < 12; i++, await sleep(500)) { // a take restarts between sends: allow a short gap
    mic = await (await fetch(`http://127.0.0.1:${ports.proxy}/__echo/mic`)).json();
    if (mic.streams && mic.ago !== null && mic.ago <= 2000) return null;
  }
  return mic;
}
async function alive(pid, t, relaunch) {
  if (!host.isRunning(pid)) throw new Error(`trial ${t.id}: the app (pid ${pid}) is no longer running`);
  if (!streamsAudio) return pid;
  let mic = await listening();
  if (!mic) return pid;
  await post("/__echo/mark", { relaunch: t.id, streams: mic.streams, ago: mic.ago });
  console.log(`trial ${t.id}: listening had ended (streams ${mic.streams}, last audio ${mic.ago} ms ago): app started again`);
  pid = await relaunch();
  if (!(mic = await listening())) return pid;
  throw new Error(`trial ${t.id}: the microphone stopped (streams ${mic.streams}, last audio ${mic.ago} ms ago)`);
}
const streamsAudio = engine === "mars" || engine.startsWith("local:");
const userFile = (text) => join(clipsDir, clips.user[text]);
const say = (text) => post("/__echo/say", { text, wav: join(clipsDir, clips.ai[text]) });

child(process.execPath, [join(service, "bin/openskydive.js"), "serve", "--port", String(ports.service)], { env: { ...process.env, OPENSKYDIVE_LOG_DIR: join(out, "service") } });
await up(`http://127.0.0.1:${ports.service}/health`);
child(process.execPath, [join(here, "proxy.js"), "--port", String(ports.proxy), "--upstream", `http://127.0.0.1:${ports.service}`, "--log", join(out, "proxy.jsonl"), "--mic", join(out, "mic.pcm")]);
await up(`http://127.0.0.1:${ports.proxy}/health`);

const plan = trials({ sets, reps, volumes });
if (!replay && !host.userSpeaker() && plan.some((t) => t.user)) throw new Error("no second speaker for the user's words: run --sets results");
let stopRecording = async () => {}, pid = null, volume = null;
async function launch() {
  if (pid) { host.stopApp(pid); await sleep(1500); }
  pid = host.startApp(app, { port: ports.proxy, env: { OPENSKYDIVE_SPEECH_LOG: join(out, "speech.log"), OPENSKYDIVE_VOICE_LOG: join(out, "voice.log") }, prefs: { speechEngine: engine, speakReplies: 1, voiceVolume: volume, voiceFallback: 0 } });
  await sleep(Number(arg("start-ms", 8000))); // the bar opens and its first take starts listening (slow PCs: more)
  return pid;
}
try {
  const speaker = host.userSpeaker();
  writeFileSync(join(out, "plan.json"), JSON.stringify({ engine, devices, sets, reps, volumes, userGain, service, app, plan }, null, 2));
  for (const t of plan) {
    const seg = replay && join(replay, `${t.id}.wav`);
    if (seg && !existsSync(seg)) continue;
    if (t.volume !== volume) {
      volume = t.volume;
      await post("/__echo/mark", { session: volume });
      pid = await launch();
    }
    pid = await alive(pid, t, launch);
    await post("/__echo/mark", { trial: t.id, set: t.set, volume, line: t.line ?? null, user: t.user ?? null });
    const ms = t.line ? (await say(t.line)).ms : 0;
    if (seg) {
      await host.play(seg, speaker, 0); // the whole trial as the Mac heard it, settle included
      await sleep(3000);
      continue;
    }
    if (t.user) {
      await sleep(Math.max(0, t.at(ms)));
      await host.play(userFile(t.user), speaker, userGain);
    } else await sleep(ms);
    await sleep(t.settle ?? 11000); // Mars Voice sends a take some seconds after the pause
  }
} finally {
  if (pid) host.stopApp(pid);
  host.restore?.();
  await post("/__echo/mark", { end: true }).catch(() => {});
  await stopRecording();
  for (const p of children) p.kill();
}
console.log(`done: ${plan.length} trials in ${out}; score with node bench/voice-echo/score.js ${out}`);
// A finished round exits even if a device or socket handle keeps the event loop alive (ROG 2026-12-28: the process
// stayed up after "done" until the time limit, so the next run never started).
process.exit(0);

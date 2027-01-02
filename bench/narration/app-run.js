#!/usr/bin/env node
// The founder's chain with the real app (task 2026-12-26): per round the app is launched in continuous voice mode
// on this machine, fed the round's timeline clip instead of the microphone (app-clips.js; OPENSKYDIVE_VOICE_FILE), and talks
// to a service of this checkout (service.js, Mars-Live picked in Settings as on 2026-12-25) through a logging proxy
// (proxy.js). The app does what it does for a user: it posts each take, starts or steers runs, plays the voice.
// Evidence per round in <out>/r<n>/: calls.jsonl (each take's words, verdict, path, time; each start or steer),
// screenshots (before, after each instruction's run), speech.log (what the app played and when it stopped),
// speech.wav (macOS: the app's own track) or output.wav (Windows: the cable the app played to), and round.json.
// Run in the machine's GUI session (a process from ssh gets no Screen Recording), inside the live queue.
//   node bench/narration/app-run.js --clips <dir> --account <account.json> --app <OpenSkydive.app|OpenSkydive.exe>
//     --out <dir> [--rounds 5] [--port 18945] [--native-app <helper.app>] [--native-socket <path>]
import "../../src/test-mac-only.js";
import { mkdirSync, writeFileSync, readFileSync, appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startService } from "./service.js";
import { startProxy } from "./proxy.js";
import { host } from "./app-host.js";
import { score } from "./app-score.js";
import { startLoopProbe } from "../../src/loop-probe.js";
import { reporter } from "../../test/desk/report.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const clips = arg("clips"), out = arg("out"), rounds = Number(arg("rounds", 5)), port = Number(arg("port", 18945)), app = arg("app");
const win = process.platform === "win32", sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(out, { recursive: true });
startLoopProbe((m) => console.log(JSON.stringify({ type: "bench-loop", at: new Date().toISOString(), m }))); // the proxy's loop (OPENSKYDIVE_VOICE_TRACE=1)
const root = fileURLToPath(new URL("../..", import.meta.url));
const svc = await startService({ root, port, account: arg("account"), mode: "founder", nativeApp: arg("native-app"), nativeSocket: arg("native-socket"), out: join(out, "service.jsonl") });
const runs = async () => (await svc.post("/agent/runs")).runs ?? [];
const local = (ms) => { const d = new Date(ms), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const vol = host.volume(); if (vol !== null) host.volume(0); // nothing is heard in the room: the app's own track records it
const rep = reporter();
rep.plan({ suite: "narration-app-run", steps: Array.from({ length: rounds }, (_, i) => ({ name: `round-${i + 1}`, expect: "round recorded" })) });

for (let r = 1; r <= rounds; r++) {
  rep.start(r);
  const dir = join(out, `r${r}`); mkdirSync(dir, { recursive: true });
  const { takes } = JSON.parse(readFileSync(join(clips, `r${r}`, "takes.json"), "utf8"));
  const calls = [];
  const proxy = await startProxy({ port: port + 1, target: port, onCall: (c) => { calls.push(c); appendFileSync(join(dir, "calls.jsonl"), `${JSON.stringify(c)}\n`); } });
  host.openDoc(dir); await sleep(1500);
  await host.shot(join(dir, "0-before.png"));
  const env = { OPENSKYDIVE_PORT: String(port + 1), OPENSKYDIVE_SPEECH_LOG: join(dir, "speech.log"), OPENSKYDIVE_VOICE_LOG: join(dir, "voice.log"),
    OPENSKYDIVE_VOICE_FILE: join(clips, `r${r}`, "timeline.wav") }; // one voice take hears the whole round: continuous mode keeps a take open across sentences
  if (win) env.OPENSKYDIVE_VOICE_DEVICE = "CABLE Input"; else env.OPENSKYDIVE_SPEECH_WAV = join(dir, "speech.wav");
  const rec = host.record(join(dir, "output.wav"));
  const t0 = Date.now();
  const inst = host.launch({ app, env, args: ["--voice"] });
  // A screenshot when the run of each instruction take ends (matched by the words the app posted for it).
  const shot = new Map(), shooting = [];
  while (Date.now() - t0 < 300_000) {
    await sleep(1000);
    const list = await runs().catch(() => []);
    for (const c of calls.filter((x) => (x.path === "/agent" || x.path === "/agent/steer") && x.res?.run_id)) {
      const run = list.find((x) => x.run_id === c.res.run_id);
      if (run?.result && !shot.has(c.res.run_id)) { shot.set(c.res.run_id, Date.now()); shooting.push(host.shot(join(dir, `${shot.size}-after-${c.res.run_id.slice(0, 8)}.png`))); }
    }
    const busy = list.some((x) => !x.result), last = Math.max(t0, ...calls.map((x) => x.at));
    if (Date.now() - t0 > (takes.at(-1).at + 10) * 1000 && Date.now() - last > 25_000 && !busy) break; // the clip is over, nothing heard or running
  }
  await sleep(4000);
  await Promise.all(shooting);
  inst.kill(); await rec.stop(); proxy.close();
  if (!win) try { writeFileSync(join(dir, "unified.log"), execFileSync("/usr/bin/log", ["show", "--start", local(t0 - 2000), "--predicate", 'eventMessage CONTAINS "OpenSkydive: speech"', "--style", "compact"], { encoding: "utf8", maxBuffer: 64 << 20 })); } catch { /* no log */ }
  host.closeDoc();
  const summary = score({ round: r, takes, calls, list: await runs().catch(() => []), dir, t0, win, shots: [...shot.entries()] });
  writeFileSync(join(dir, "round.json"), JSON.stringify(summary, null, 1));
  console.log(JSON.stringify({ type: "round", ...summary, calls: undefined }));
  rep.end(r, "done");
  await sleep(8000);
}
rep.finish("unjudged");
if (vol !== null) host.volume(vol);
process.exit(0);

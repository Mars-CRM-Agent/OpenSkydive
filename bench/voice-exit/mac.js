#!/usr/bin/env node
// Spoken exits end to end on macOS (PR "saying exit ends voice"): a test copy of OpenSkydive.app hears scripted takes
// in voice mode (OPENSKYDIVE_VOICE_FILE: `say` clips, no microphone, no focus taken), and bar.swift watches its
// windows and microphone. Per case: was the exit take answered without a model, did the bar and every floating
// window go, did the microphone and the run stop, did the app quit only for "quit OpenSkydive", and how long from
// the end of the words to the bar gone. After each case the copy is quit (SIGTERM, the menu's Quit path) and no
// process of it may remain. Run it on a test Mac inside its desktop lease, e.g.
//   node bench/voice-exit/mac.js --app /tmp/osd-after/OpenSkydive.app --bar /tmp/bar --label after --reps 3 --out r.json
// Only exit words and harmless requests are spoken: every take is a real instruction to the agent.
import "../../src/test-mac-only.js";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, statSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { CASES } from "./cases.js";
import { timeline } from "./timeline.js";
import { reporter } from "../../test/desk/report.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const app = arg("app"), bar = arg("bar"), label = arg("label", "run"), port = Number(arg("port", 18931));
const reps = Number(arg("reps", 3)), firstRep = Number(arg("first-rep", 1)), out = arg("out"), only = arg("cases")?.split(","), rec = arg("rec");
if (!app || !bar) { console.error("usage: mac.js --app <OpenSkydive.app> --bar <compiled bar.swift> [--label l] [--reps n] [--cases a,b] [--out f]"); process.exit(2); }
const LOG = join(homedir(), ".local/state/openskydive/openskydive.log");
const CLIPS = join(tmpdir(), "osd-voice-exit-clips");
const SPEECH = join(tmpdir(), `osd-voice-exit-speech-${process.pid}.log`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } };
const at = (line) => Date.parse(line.split(" ")[0]);

/** The case's takes as one timeline WAV (timeline.js), played as one take; returns { path, marks, exitEnd }. */
function clip(c) {
  mkdirSync(CLIPS, { recursive: true });
  const path = join(CLIPS, `${c.id}.wav`);
  const t = timeline(c);
  writeFileSync(path, t.data);
  return { path, marks: t.marks, exitEnd: t.exitEnd };
}

const appPid = () => sh("pgrep", ["-f", `${app}/Contents/MacOS/OpenSkydive`]).split("\n")[0] || null;
const servicePid = () => sh("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]).split("\n")[0] || null;
// What the copy itself may leave behind: its own process and anything started from inside its bundle.
const residue = () => ({ app: appPid(), helpers: sh("pgrep", ["-f", `${app}/Contents/Helpers`]) || null });

// The copy talks to a service of its own build on --port (an app given OPENSKYDIVE_PORT does not start one).
// `offline`: its cloud address points at a closed port, as with the network gone (Mars Voice then falls back to an
// on-device model, and the exit words need no network at all).
let service = null, serviceOffline = null;
async function ensureService(offline) {
  if (service && serviceOffline === offline) return;
  if (service) { try { process.kill(-service.pid, "SIGTERM"); } catch { /* gone */ } for (let i = 0; i < 40 && servicePid(); i++) await sleep(250); }
  serviceOffline = offline;
  service = await startService(offline ? { OPENSKYDIVE_ACCOUNT_API: "http://127.0.0.1:9" } : {});
}
async function startService(env) {
  const node = [`${app}/Contents/Resources/runtime/node`, `${app}/Contents/Resources/node/bin/node`, process.execPath].find(existsSync);
  const child = spawn(node, [`${app}/Contents/Resources/service/bin/openskydive.js`, "serve", "--port", String(port)], { stdio: "ignore", detached: true, env: { ...process.env, ...env } });
  for (let i = 0; i < 60 && !servicePid(); i++) await sleep(250);
  if (!servicePid()) throw new Error("the service did not start");
  return child;
}

// A recorder over ssh has no Screen Recording grant of its own. Where ~/osd-rec/WallRec.app exists (a helper app with
// that grant), screencapture runs under it as a one-shot launchd job (~/osd-rec/launch-once.sh); else directly.
const WALLREC = join(homedir(), "osd-rec");
function startFilm(file) {
  mkdirSync(join(file, ".."), { recursive: true });
  const args = ["-v", "-x", "-C", file];
  if (!existsSync(join(WALLREC, "WallRec.app"))) return { file, child: spawn("screencapture", args, { stdio: "ignore" }) };
  sh("zsh", [join(WALLREC, "launch-once.sh"), "osd-voice-exit-rec", "-", "--", join(WALLREC, "WallRec.app/Contents/MacOS/wall-snap-rec"), "--exec", "/usr/sbin/screencapture", ...args]);
  return { file, child: null };
}
async function stopFilm({ file, child }) {
  await sleep(800);
  if (child) { child.kill("SIGINT"); await new Promise((r) => { child.on("exit", r); setTimeout(r, 8000); }); return; }
  sh("pkill", ["-INT", "-f", `screencapture -v -x -C ${file}`]); // without -V, SIGINT ends the film and keeps it
  for (let i = 0; i < 32 && sh("pgrep", ["-f", `screencapture -v -x -C ${file}`]); i++) await sleep(250);
  sh("launchctl", ["remove", "osd-voice-exit-rec"]);
}

async function quitCopy(lines = []) {
  const pid = appPid();
  if (pid) sh("kill", ["-TERM", pid]); // AppDelegate: SIGTERM goes through terminate, like the menu's Quit
  for (let i = 0; i < 40 && appPid(); i++) await sleep(250);
  const left = residue();
  if (left.app) sh("kill", ["-KILL", left.app]);
  // A run the copy started lives on in this shared service (an app-owned service ends with the app): stop it, or
  // it keeps acting during the next case.
  for (const id of new Set(lines.map((l) => / agent ([0-9a-f-]{36}) status /.exec(l)?.[1]).filter(Boolean)))
    await fetch(`http://127.0.0.1:${port}/agent/stop`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run_id: id }) }).catch(() => {});
  return left;
}

async function run(c, rep) {
  await ensureService(!!c.offline);
  sh("osascript", ["-e", 'if application "Calculator" is running then quit application "Calculator"']);
  sh("open", ["-g", "-a", "Calculator"]); // what a mistaken "退出" as a task would act on: harmless
  await sleep(1200);
  const take = clip(c);
  // --rec: the first repetition of each case is filmed (screencapture keeps the video on SIGINT when run without -V)
  if (rec && rep === 1) mkdirSync(rec, { recursive: true });
  const film = rec && rep === firstRep ? startFilm(join(rec, `${label}-${c.id}.mov`)) : null;
  const offset = statSync(LOG).size, spoken = existsSync(SPEECH) ? statSync(SPEECH).size : 0;
  const t0 = Date.now();
  execFileSync("open", ["-n", "-g", "--env", `OPENSKYDIVE_PORT=${port}`, "--env", `OPENSKYDIVE_SPEECH_LOG=${SPEECH}`, "--env", "OPENSKYDIVE_UPDATE_FEED=http://127.0.0.1:9/none",
    "--env", `OPENSKYDIVE_VOICE_FILE=${take.path}`,
    app, "--args", "--voice", "-speechEngine", "mars", "-speakReplies", c.speak ? "YES" : "NO", "-listenOnOpen", "NO"]);
  let pid = null;
  for (let i = 0; i < 40 && !pid; i++) { await sleep(250); pid = appPid(); }
  const watch = [];
  const w = pid ? spawn(bar, [pid, String(c.seconds ?? 45)]) : null;
  w?.stdout.on("data", (d) => String(d).split("\n").filter(Boolean).forEach((l) => { try { watch.push(JSON.parse(l)); } catch { /* partial */ } }));
  const svc = servicePid();
  const deadline = t0 + (c.seconds ?? 45) * 1000;
  let lines = [];
  while (Date.now() < deadline) {
    await sleep(500);
    lines = readFileSync(LOG).subarray(offset).toString("utf8").split("\n").filter((l) => l.split(" ")[1] === svc);
    const exitLine = lines.find((l) => /agent intent ignored by command \(exit/.test(l));
    if (c.expect === "app" && exitLine && !appPid()) break;
    if (exitLine && Date.now() - at(exitLine) > 8000) break; // time to watch the bar stay gone and the take after it go unheard
    if (c.expect === "task" && lines.some((l) => / status (done|error|stopped)\b/.test(l))) break;
    if (!exitLine && Date.now() - t0 > take.exitEnd + 25000) break; // no exit answered (the build before the fix): the bar stays
  }
  w?.kill();
  const alive = !!appPid();
  const left = await quitCopy(lines);
  const said = existsSync(SPEECH) ? readFileSync(SPEECH).subarray(spoken).toString("utf8").split("\n").filter(Boolean) : [];
  if (film) await stopFilm(film);
  return judge(c, rep, { lines, said, watch, take, alive, left, pid });
}

function judge(c, rep, { lines, said, watch, take, alive, left, pid }) {
  const onset = lines.find((l) => /voice: speech began/.test(l)); // the take opens; its file plays from there
  const into = onset ? Number(/(\d+) ms into the take/.exec(onset)?.[1] ?? 0) : 0;
  const spokeEnd = onset ? at(onset) - into + take.exitEnd : null; // the exit words end this far into the file
  const exit = lines.find((l) => /agent intent ignored by command \(exit/.test(l)) ?? null;
  const intents = lines.filter((l) => /agent intent /.test(l));
  const intent = exit ?? intents.at(-1) ?? null;
  // The "你好" after the exit is heard only if voice still listens: it must never reach the service.
  // The app's own log (OPENSKYDIVE_SPEECH_LOG): a take heard after its "voice exit". A service intent line after the
  // exit can be an earlier take whose model check answered late, which the app drops.
  const quit = said.findIndex((l) => / voice exit /.test(l));
  const heardAfter = quit >= 0 && said.slice(quit + 1).some((l) => / take heard /.test(l));
  // Each run's first and last status. A check that answered just before the exit can start a run a few ms after it;
  // the exit must stop that one too. A run started well after the exit, or any run still going, fails the case.
  const runs = new Map();
  for (const l of lines) { const m = / agent (\S+) status (\w+)/.exec(l); if (m) runs.set(m[1], { first: runs.get(m[1])?.first ?? at(l), last: m[2] }); }
  const ended = (r) => /^(stopped|done|error)$/.test(r.last);
  const stopped = lines.some((l) => / status stopped/.test(l));
  // The bar is the layer-3 window; an agent cursor left by an earlier case (CursorCompanion, layer 25) is not the bar.
  const gone = exit ? watch.find((x) => x.t >= at(exit) - 50 && !x.windows.some((v) => v.layer === 3)) : null;
  const after = gone ? watch.filter((x) => x.t > gone.t) : [];
  const stayedGone = after.every((x) => !x.windows.some((v) => v.layer !== 25)); // a fading agent cursor is not the bar
  const micAfter = (gone ? [gone, ...after] : watch.slice(-1)).some((x) => x.mic);
  const runAfter = exit ? [...runs.values()].some((r) => r.first > at(exit) + 500 || (r.first > at(exit) && !ended(r))) : false;
  const runLeft = [...runs.values()].some((r) => !ended(r));
  const residueLeft = !!(left.app || left.helpers);
  const before = exit ? [...runs.values()].filter((r) => r.first < at(exit)) : [];
  const inRun = before.some((r) => r.last === "stopped") ? "stopped" : before.length ? "started" : null; // was a run going, and did this exit stop it
  let ok;
  if (c.expect === "voice") ok = !!exit && !!gone && stayedGone && alive && !heardAfter && !runAfter && !runLeft && !residueLeft && (!c.needsRun || inRun === "stopped" || inRun === c.needsRun);
  else if (c.expect === "app") ok = !!exit && !alive && !residueLeft;
  else ok = !exit && !!intent && /instruction/.test(intent) && !residueLeft;
  return {
    exitWatch: exit ? watch.filter((x) => x.t >= at(exit) - 500 && x.t <= at(exit) + 2500).map((x) => ({ dt: x.t - at(exit), windows: x.windows, mic: x.mic })) : null,
    label, case: c.id, rep, expect: c.expect, ok, ms: c.expect === "voice" && gone && spokeEnd ? gone.t - spokeEnd : null,
    // From the exit answer (the final words) to the bar gone: the part this change owns, without speech endpointing.
    afterAnswerMs: gone && exit ? gone.t - at(exit) : null, pid,
    intent: intent ? /agent intent (.*)/.exec(intent)?.[1].slice(0, 100) ?? null : null,
    exitAnswered: !!exit, heardAfter, barGone: !!gone, stayedGone, alive, micAfter, runAfter, runLeft, stopped, inRun, residue: residueLeft ? left : null,
    heard: said.filter((l) => / take heard | voice exit /.test(l)).map((l) => l.slice(11, 120)), // the app's side: what it heard
    log: lines.filter((l) => /voice:|intent|status|tool started/.test(l)).map((l) => l.slice(11, 23) + l.slice(29, 150)),
  };
}

const selected = CASES.filter((x) => !only || only.includes(x.id));
const rep = reporter();
const planSteps = [];
for (let r = firstRep; r < firstRep + reps; r++) for (const c of selected) planSteps.push({ name: `${c.id}-r${r}`, expect: c.expect });
rep.plan({ suite: "voice-exit-mac", steps: planSteps });
let seq = 0;
const results = [];
for (let r = firstRep; r < firstRep + reps; r++) { // batches of one repetition each: --first-rep 2, 3
  for (const c of selected) {
    const s = ++seq; rep.start(s);
    const res = await run(c, r);
    rep.end(s, res.ok ? "pass" : "fail");
    results.push(res);
    console.error(`${label} ${c.id} #${r}: ${res.ok ? "PASS" : "FAIL"}${res.ms != null ? ` ${res.ms} ms` : ""} intent=${res.intent ?? "-"}${res.residue ? " RESIDUE" : ""}`);
    if (out) writeFileSync(out, JSON.stringify(results, null, 2)); // kept as it goes: a lost lease still leaves results
  }
}
rep.finish();
try { process.kill(-service?.pid, "SIGTERM"); } catch { /* gone */ }

#!/usr/bin/env node
// Manual ways out on macOS, pressed for real (keys.swift): the Stop button, Esc, the stop hotkey, the status menu's
// Stop, collapsing the bar (the launcher hotkey) and the voice key, in three states:
//   listening   the bar summoned with its hotkey, voice mode on the real microphone, no task;
//   running     a typed task runs, the bar collapsed into RunBadge (no voice);
//   steering    a task runs and the bar is summoned again, listening (to steer it by voice).
// Per press: the copy's microphone input (CoreAudio, per process: bar.swift), the system's privacy indicators in the
// menu bar (Window Server "StatusIndicator" windows: shown while any microphone or screen capture runs; compared with
// the count before the copy started), the run's last status and any tool call after it in the service log (a tool
// call is what drives the window share), the copy's floating windows (the bar 600-670 pt wide by display, RunBadge
// about 400-450), and whether the
// bar opens and listens again at once. The copy talks to a service of its own build on --port, as mac.js does: the
// test Mac's running service on 18790 is the installed app's, an older build (it answered the build 920 runs).
// The test copy gets its own launcher, stop and voice keys, so the test Mac's installed OpenSkydive ignores them.
//   node bench/voice-exit/manual.js --app <OpenSkydive.app> --bar <bar> --keys <keys> --label after --reps 1 --out r.json
import "../../src/test-mac-only.js";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const app = arg("app"), bar = arg("bar"), keys = arg("keys"), label = arg("label", "run"), out = arg("out");
const reps = Number(arg("reps", 1)), only = arg("cases")?.split(","), port = Number(arg("port", 18932));
const LOG = join(homedir(), ".local/state/openskydive/openskydive.log");
let taskN = 20; // a new sum each case: the same words again are a repeat the agent may answer from memory
const task = () => `打开计算器，算一加二加三一直加到${taskN++}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, a) => { try { return execFileSync(cmd, a, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } };
const hex = (o) => `<${Buffer.from(JSON.stringify(o)).toString("hex")}>`;
// Carbon modifiers: control 4096 | option 2048 | shift 512; CGEvent flags for the same chord: 0xE0000.
const LAUNCHER = ["key", "37", String(0xe0000)], STOPKEY = ["key", "40", String(0xe0000)], VOICEKEY = ["mod", "61", String(0x80040)];
const press = (a) => { try { return execFileSync(keys, a, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch (e) { return `failed: ${e.stdout?.toString().trim() ?? ""}`; } };

const CONTROLS = {
  // RunBadge's; the bar's while a task runs ("Stop (Esc)" since the fix, the voice button before it); the listening bar's.
  button: (pid, state) => state === "running" ? press(["click", pid, "Stop"])
    : (state === "steering" && press(["click", pid, "Stop (Esc)"])) || press(["click", pid, "Stop voice mode"]),
  esc: () => press(["key", "53"]),
  stopkey: () => press(STOPKEY),
  menu: (pid) => press(["menu", pid, "Stop"]),
  collapse: () => press(LAUNCHER),
  voicekey: () => press(VOICEKEY),
};
// Not applicable, with the reason: running has the bar collapsed (no key window for Esc, nothing to collapse).
const NA = { "running/esc": "the bar is collapsed into RunBadge, so no OpenSkydive window takes Esc", "running/collapse": "the bar is already collapsed into RunBadge" };
// The bar after the press, by design: collapsing hides it; every stop leaves it as it was (open, or collapsed).
const barAfter = (state, control) => (control === "collapse" ? false : state !== "running");

const appPid = () => sh("pgrep", ["-f", `${app}/Contents/MacOS/OpenSkydive`]).split("\n")[0] || null;
const svcPid = () => sh("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]).split("\n")[0] || null;
const indicators = () => sh(keys, ["windows"]).split("\n").filter((l) => /^Window Server .*StatusIndicator/.test(l)).length;
const logSince = (offset, svc) => readFileSync(LOG).subarray(offset).toString("utf8").split("\n").filter((l) => l.split(" ")[1] === svc);
const runOf = (lines) => { let id = null, last = null; for (const l of lines) { const m = / agent ([0-9a-f-]{36}) status (\w+)/.exec(l); if (m) { id = m[1]; last = { s: m[2], t: Date.parse(l.split(" ")[0]) }; } } return { id, last }; };
async function until(fn, ms, step = 100) { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(step); } return fn(); }

async function one(state, control, rep) {
  sh("osascript", ["-e", 'if application "Calculator" is running then quit application "Calculator"']);
  sh("open", ["-g", "-a", "Calculator"]);
  await sleep(1000);
  const svc = svcPid(), offset = statSync(LOG).size, baseline = indicators();
  const args = ["-launcherHotkey", hex({ keyCode: 37, modifiers: 6656 }), "-stopHotkey", hex({ keyCode: 40, modifiers: 6656 }), "-voiceKey", "rightOption",
    "-listenOnOpen", "YES", "-speechEngine", "mars", "-speakReplies", "NO", ...(state === "listening" ? [] : ["--run", task()])];
  execFileSync("open", ["-n", "-g", "--env", `OPENSKYDIVE_PORT=${port}`, "--env", "OPENSKYDIVE_UPDATE_FEED=http://127.0.0.1:9/none", app, "--args", ...args]);
  const pid = await until(appPid, 10000);
  const watch = [];
  const w = spawn(bar, [pid, "60"]);
  w.stdout.on("data", (d) => String(d).split("\n").filter(Boolean).forEach((l) => { try { watch.push(JSON.parse(l)); } catch { /* partial */ } }));
  const now = () => watch.at(-1) ?? { mic: false, windows: [] };
  const r = { label, state, control, rep, pid, baseline };
  if (state !== "listening") r.runStarted = !!(await until(() => /acting|thinking/.test(runOf(logSince(offset, svc)).last?.s ?? "") && runOf(logSince(offset, svc)), 25000));
  else await sleep(2500);
  if (state !== "running") { press(LAUNCHER); r.listening = !!(await until(() => now().mic, 6000)); }
  r.before = { mic: now().mic, indicators: indicators(), windows: now().windows.map((x) => x.w) };
  const t0 = Date.now();
  r.pressed = CONTROLS[control](pid, state);
  const t = Date.now(); r.pressMs = t - t0; // finding a button or menu item through AX takes up to ~2 s: timed from the press
  const micOff = r.before.mic ? await until(() => watch.find((x) => x.t >= t0 && !x.mic), 4000) : { t };
  r.micOffMs = micOff ? Math.max(0, micOff.t - t) : null;
  await sleep(6000); // the screen-capture indicator lingers 4 s after the run's last reset (ShareIndicator.linger)
  const lines = logSince(offset, svc), run = runOf(lines);
  r.after = { mic: now().mic, micEver: watch.some((x) => x.t > t + 1500 && x.mic), indicators: indicators(), windows: now().windows.map((x) => x.w) };
  const ended = run.last && /stopped|done|error/.test(run.last.s);
  const toolsAfter = ended ? lines.filter((l) => / tool started /.test(l) && Date.parse(l.split(" ")[0]) > run.last.t).length : null;
  r.run = state === "listening" ? null : { id: run.id, last: run.last?.s, endMs: ended ? run.last.t - t : null, toolsAfter };
  r.bar = r.after.windows.some((w) => w >= 500);
  // Opens again at once: the launcher brings the bar back (when hidden) and it listens.
  if (!r.bar) press(LAUNCHER); else if (!now().mic) press(VOICEKEY);
  r.reopened = !!(await until(() => now().mic, 6000));
  press(STOPKEY);
  await sleep(800);
  w.kill();
  const runStill = state !== "listening" && run.id && !/stopped|done|error/.test(runOf(logSince(offset, svc)).last?.s ?? "");
  if (runStill) await fetch(`http://127.0.0.1:${port}/agent/stop`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run_id: run.id }) }).catch(() => {});
  sh("kill", ["-TERM", pid]);
  await until(() => !appPid(), 10000);
  r.residue = appPid() || sh("pgrep", ["-f", `${app}/Contents/Helpers`]) || null;
  if (r.residue) sh("pkill", ["-KILL", "-f", app]);
  const runOk = state === "listening" ? true : control === "collapse" ? !/stopped|done|error/.test(run.last?.s ?? "") : run.last?.s === "stopped" && r.run.endMs != null && r.run.endMs < 4000 && toolsAfter === 0;
  r.valid = state === "listening" || (r.runStarted && !(run.last && run.last.t < t0 && /done|error/.test(run.last.s))); // the run was still going at the press
  r.ok = r.micOffMs != null && r.micOffMs < 1500 && !r.after.micEver && runOk && r.bar === barAfter(state, control) && (control === "collapse" && state !== "listening" || r.after.indicators <= baseline) && r.reopened && !r.residue
    && (state === "running" || r.listening);
  r.log = lines.filter((l) => /status|voice:|tool (started|done)/.test(l)).map((l) => l.slice(11, 23) + l.slice(29, 140));
  // The copy's windows and microphone each time they changed, and the press, on the service log's clock.
  r.pressAt = new Date(t).toISOString().slice(11, 23);
  r.timeline = watch.filter((x, i) => i === 0 || JSON.stringify([x.mic, x.windows.map((w) => w.w)]) !== JSON.stringify([watch[i - 1].mic, watch[i - 1].windows.map((w) => w.w)]))
    .map((x) => `${new Date(x.t).toISOString().slice(11, 23)} mic=${x.mic ? 1 : 0} ${x.windows.map((w) => w.w).join(",")}`);
  return r;
}

// The build's own service (an app given OPENSKYDIVE_PORT does not start one), stopped at the end.
const node = [`${app}/Contents/Resources/runtime/node`, process.execPath].find(existsSync);
const service = spawn(node, [`${app}/Contents/Resources/service/bin/openskydive.js`, "serve", "--port", String(port)], { stdio: "ignore", detached: true });
if (!(await until(svcPid, 15000, 250))) throw new Error("the service did not start");
const results = [];
for (let rep = 1; rep <= reps; rep++) for (const state of ["listening", "running", "steering"]) for (const control of Object.keys(CONTROLS)) {
  const id = `${state}/${control}`;
  if (only && !only.includes(id)) continue;
  if (NA[id]) { if (rep === 1) results.push({ label, state, control, na: NA[id] }); continue; }
  let r = await one(state, control, rep);
  if (!r.valid) r = await one(state, control, rep); // the run had ended before the press: once more
  results.push(r);
  console.error(`${label} ${id} #${rep}: ${!r.valid ? "INVALID" : r.ok ? "PASS" : "FAIL"} mic-off ${r.micOffMs ?? "-"} ms, run ${r.run?.last ?? "-"} ${r.run?.endMs ?? ""}, tools-after ${r.run?.toolsAfter ?? "-"}, bar ${r.bar}, ind ${r.baseline}/${r.before.indicators}->${r.after.indicators}, reopen ${r.reopened}${r.residue ? " RESIDUE" : ""} | ${r.pressed}`);
  if (out) writeFileSync(out, JSON.stringify(results, null, 2));
}
try { process.kill(-service.pid, "SIGTERM"); } catch { /* gone */ }

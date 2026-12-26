#!/usr/bin/env node
// One recorded take: one scenario, one tool.
//
//   node bench/compare-video/take.js <scenario> <osd|skydive|freefall> [--out <dir>] [--timeout <s>] [--rehearse]
//
// It queues itself on the host-wide live queue (`openskydive queue --app <each scenario app>`)
// with FOCUS_STEAL_OK=1, then: silence the other tools -> clean frame (lib/clean.js) -> scenario
// setup -> park its windows in the recorded region -> readback must fail -> record -> tool.start
// (t0 = Return, or the POST for OpenSkydive) -> readback every 2 s until it passes or the
// timeout (180 s; 4 s after the tool says it is done) -> stop the tool -> 3.5 s tail -> stop
// recording -> reset, restore -> transcode the recording (lib/take-cleanup.js: the test machine is restored
// first) -> append a row to <out>/results.json and write a contact sheet.
// Pass is the scenario's own readback, never the tool's answer; ms runs from t0 to the start of
// the readback that passed. --rehearse does everything up to typing the prompt, then clears it:
// no recording, no Return, no row.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOOLS } from "./drivers/index.js";
import { TOOL_BUNDLES, TOOL_OWNERS, silence, unsilence } from "./drivers/common.js";
import { RECT, frameWatch, park, preflight, privacyMasks, restore } from "./lib/clean.js";
import { follower } from "./lib/follow.js";
import { resultShown, startWindows } from "./lib/start.js";
import { appNames, apps, hidePids, mainDisplay, windows } from "./lib/mac.js";
import { Recorder } from "./lib/recorder.js";
import { appendRow, outDir } from "./lib/results.js";
import { loadScenario } from "./lib/scenarios.js";
import { requeueEnv } from "./lib/requeue-guard.js";
import { onInterrupt, takeCleanup } from "./lib/take-cleanup.js";
import { contactSheet } from "./lib/sheet.js";
import { applescript, sleep } from "./lib/sh.js";

// Window owners of the tool being recorded. The other tools' windows count as dirty: another session's
// OpenSkydive observe reopened its command bar, listening, in the middle of a Freefall take.
const ownOwners = (id) => TOOL_OWNERS.filter((o) => (/^Freefall/.test(o) ? "freefall" : /^Skydive/.test(o) ? "skydive" : "osd") === id);
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith("--") && !["--out", "--timeout"].includes(args[i - 1]));
const [scenarioId, toolId] = positional;
const rehearse = args.includes("--rehearse");
const timeoutS = Number(flag("--timeout") ?? 180);
// Every poll round starts short-lived GUI clients (the readback's osascripts, the frame watch's and the
// follower's window lists), and WindowServer keeps one Mach port per exited client until logout: at
// 250 ms a failing 180 s take left 1.3k-2k of them (2026-12-23). Rounds start POLL_MS apart, and the
// loop stops DONE_GRACE_MS after the tool reports done. `ms` resolution is POLL_MS (row.poll_ms).
const POLL_MS = 2000;
const DONE_GRACE_MS = 4000;

async function main() {
  if (!scenarioId || !TOOLS[toolId]) {
    console.error("usage: take.js <scenario> <osd|skydive|freefall> [--out <dir>] [--timeout <s>] [--rehearse]");
    return 2;
  }
  const scenario = await loadScenario(scenarioId);
  if (!process.env.OPENSKYDIVE_QUEUE_HELD) return requeue(scenario);
  const tool = TOOLS[toolId];
  const family = tool.family ?? tool.id; // the brains are all OpenSkydive
  const out = outDir(process.argv);
  const info = await tool.info();
  const dir = join(out, "takes", scenario.id);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${tool.id}.mov`);
  const row = { scenario: scenario.id, scenario_source: scenario.source, tool: tool.id, tool_name: tool.name,
    version: info.version, model: info.model, tool_note: info.note, instruction: scenario.instruction,
    started_at: new Date().toISOString(), timeout_s: timeoutS };
  const live = { state: null, undo: null, rec: null, running: false, done: false };
  // What the clean frame changed, on disk until it is undone: a take that crashed is undone by the next.
  const saved = join(out, ".take-state.json");
  if (existsSync(saved)) {
    console.error(`take: restoring what an earlier take left changed (${saved})`);
    await restore(JSON.parse(readFileSync(saved, "utf8")));
    rmSync(saved, { force: true });
  }

  const cleanup = takeCleanup({ live, row, tool, scenario, unsilence, restore, done: () => rmSync(saved, { force: true }) });
  // A signal, also one during the normal end below, waits for that same end before it exits 130.
  const interrupted = onInterrupt({ live, row, cleanup });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => interrupted(sig));

  try {
    live.undo = await silence(family);
    live.state = await preflight({ keep: [...scenario.apps, ...TOOL_BUNDLES, ...tool.keep], dark: !scenario.ownsAppearance });
    writeFileSync(saved, JSON.stringify(live.state));
    await tool.arm();
    await scenario.setup();
    if (scenario.park !== false) {
      const outside = await park(live.state, scenario.apps);
      if (outside.length) row.parked_outside = outside;
    }
    writeFileSync(saved, JSON.stringify(live.state));
    const startBad = await startWindows(scenario, { state: live.state });
    writeFileSync(saved, JSON.stringify(live.state));
    if (startBad.length) { row.start_state = startBad; throw new Error(`harness: start state differs: ${startBad.join("; ")}`); }
    const masks = [...(await privacyMasks(scenario.apps)), ...(scenario.masks ? await scenario.masks() : [])];
    row.masks = masks.length;
    row.maskRects = masks;
    // Nothing but the scenario apps and the tools may be in the region when recording starts.
    // An app hidden a moment ago can still have a window on screen: hide what is there once more.
    // A Finder alert an earlier take left ("The name "Trip 2.jpg" can't be used", MBP 2026-12-26) stays drawn
    // while Finder is hidden, so it passed as a hidden app's empty window through two rounds: press its OK.
    await applescript(`tell application "System Events" to tell process "Finder"
      repeat with w in (every window whose subrole is "AXDialog")
        if exists button "OK" of w then click button "OK" of w
      end repeat
    end tell`).catch(() => {});
    let pw = frameWatch([...ownOwners(family), ...(await appNames(scenario.apps))]);
    await pw.sample(0);
    // A menu-bar module left open (another test's Control Center dropdown, MBP 2026-12-25) puts full-screen
    // click-catcher windows of Control Center over the region; Escape closes the dropdown and them.
    if (pw.dirty().some((d) => d.owner === "Control Center")) {
      await applescript('tell application "System Events" to key code 53').catch(() => {});
      await sleep(800);
      pw = frameWatch([...ownOwners(family), ...(await appNames(scenario.apps))]);
      await pw.sample(0);
    }
    if (pw.dirty().length) {
      const owners = new Set(pw.dirty().map((d) => d.owner));
      const pids = [...new Set((await windows()).filter((w) => owners.has(w.owner)).map((w) => w.pid))];
      live.state.hidden.push(...(await hidePids(pids)));
      writeFileSync(saved, JSON.stringify(live.state));
      await sleep(1000);
      pw = frameWatch([...ownOwners(family), ...(await appNames(scenario.apps))]);
      await pw.sample(0);
      // NSRunningApplication.hide can leave an app shown (Shortcuts with its Settings window open, Freefall
      // ff4-rep1 keynote, MBP 2026-12-26): ask System Events to hide what is still in the region.
      const left = [...new Set(pw.dirty().map((d) => d.owner))];
      if (left.length) {
        for (const name of left) {
          await applescript(`tell application "System Events" to set visible of (every process whose name is "${name.replace(/"/g, "")}") to false`).catch(() => {});
        }
        const lp = [...new Set((await windows()).filter((w) => left.includes(w.owner)).map((w) => w.pid))];
        live.state.hidden.push(...lp.filter((p) => !live.state.hidden.includes(p)));
        writeFileSync(saved, JSON.stringify(live.state));
        await sleep(1000);
        pw = frameWatch([...ownOwners(family), ...(await appNames(scenario.apps))]);
        await pw.sample(0);
      }
    }
    // A hidden app can leave a window in the list that draws nothing (Shortcuts, measured by
    // screenshot 2026-12-17): those are logged, not refused. A visible app's window still refuses.
    const hiddenOwners = new Set((await apps()).filter((x) => x.hidden).map((x) => x.name));
    const ghosts = pw.dirty().filter((d) => hiddenOwners.has(d.owner));
    if (ghosts.length) row.pre_dirty_hidden = ghosts;
    const stray = pw.dirty().filter((d) => !hiddenOwners.has(d.owner));
    if (stray.length) {
      row.pre_dirty = stray;
      throw new Error(`harness: windows in the region before recording: ${stray.map((d) => d.owner).join(", ")}`);
    }
    const pre = await scenario.readback();
    if (pre.pass) throw new Error(`readback passes before the instruction (${pre.detail}): the setup did not reset the state`);
    if (rehearse) {
      const beforeInput = async () => { row.start_state_at_input = await startWindows(scenario, { wait: 0 }); };
      if (!tool.checksStart) await beforeInput();
      await tool.start(scenario.instruction, { submit: false, beforeInput });
      if (tool.extra) Object.assign(row, tool.extra);
      row.rehearsed = true;
    } else await record(scenario, tool, file, dir, row, live);
  } catch (e) {
    row.error = e.message;
    if (e.stop) row.stopped = true;
  } finally {
    await cleanup();
  }
  // The signal handler prints the row and exits 130; an interrupted take is never appended as a result.
  if (live.interrupted) return new Promise(() => {});
  if (rehearse) {
    delete row.maskRects;
    console.log(JSON.stringify({ rehearse: row.error ? "failed" : "ok", ...row }, null, 1));
    return row.error ? 1 : 0;
  }
  if (row.file) row.sheet = await contactSheet(row.file, row.file.replace(/\.mov$/, "-sheet.png")).catch((e) => `failed: ${e.message}`);
  appendRow(out, row);
  console.log(JSON.stringify(row, null, 1));
  return row.stopped ? 4 : row.error ? 1 : 0;
}

// The recorded part of a take; fills row.
async function record(scenario, tool, file, dir, row, live) {
  const masks = row.maskRects;
  delete row.maskRects;
  if (existsSync(file)) renameSync(file, join(dir, `${tool.id}-${Date.now()}.mov`));
  const display = await mainDisplay();
  // The guard ends the recording on its own after the task timeout plus setup, readback and the 3.5 s tail.
  live.rec = new Recorder({ file, crop: RECT, scale: display.scale, masks, maxSeconds: timeoutS + 120 });
  await live.rec.start();
  const watch = frameWatch([...ownOwners(tool.family ?? tool.id), ...(await appNames(scenario.apps))], live.state);
  // Windows the task opens later are moved into the region as they appear (lib/follow.js).
  const follow = scenario.park !== false ? follower(scenario.apps) : null;
  await sleep(1000);
  live.running = true;
  // The start screen is checked again at the moment the instruction is given (a spoken prompt starts later).
  const beforeInput = async () => {
    const bad = await startWindows(scenario, { wait: 0 });
    if (bad.length) { row.start_state = bad; throw new Error(`harness: start state differs at the instruction: ${bad.join("; ")}`); }
  };
  if (!tool.checksStart) await beforeInput();
  const t0 = await tool.start(scenario.instruction, { beforeInput });
  if (tool.extra) Object.assign(row, tool.extra);
  let last = null, passAt = null, doneAt = null, passReadMs = null, maxReadMs = 0;
  while (Date.now() < t0 + timeoutS * 1000) {
    const at = Date.now();
    const timed = scenario.readback().catch((e) => ({ pass: false, detail: `readback error: ${e.message}` }))
      .then((r) => ({ r, ms: Date.now() - at }));
    follow?.sample(at - t0);
    const [{ r: rb, ms: readMs }] = await Promise.all([timed, watch.sample(at - t0)]);
    last = rb;
    maxReadMs = Math.max(maxReadMs, readMs);
    // The pass time is the start of the first passing readback; readback_ms (its duration) is the resolution.
    if (rb.pass) { passAt = at; passReadMs = readMs; break; }
    const st = await tool.status().catch(() => null);
    if (st?.state === "done") {
      doneAt ??= Date.now();
      row.tool_answer = String(st.text ?? "").slice(0, 300);
      if (Date.now() - doneAt > DONE_GRACE_MS) break;
    }
    await sleep(Math.max(0, POLL_MS - (Date.now() - at)));
  }
  const endAt = passAt ?? Date.now();
  // Bring the result window forward after passAt is recorded so the 3.5 s tail shows it clearly (timing is untouched).
  if (passAt && scenario.reveal) await scenario.reveal().catch(() => {});
  // A window opened just before the pass (Safari showing the saved page) is still brought into frame for the tail.
  await follow?.sample(Date.now() - t0);
  // A tool that can end its run by itself does so before it is stopped: stopping OpenSkydive's run at the pass made
  // its result card read "This task could not be finished. Details: Stopped." (MBP sample, 2026-12-25). The time
  // is the readback's; this only waits, at most 20 s, for the tool's own end.
  if (passAt && tool.settle) row.settled_ms = await tool.settle(20000).catch(() => null);
  await tool.stop();
  live.running = false;
  await sleep(3500);
  if (tool.stats) row.tool_stats = await tool.stats().catch(() => null);
  await watch.sample(Date.now() - t0);
  if (follow) { await follow.sample(Date.now() - t0); row.followed = follow.moved(); }
  // The readback reads app state, not pixels: QuickTime paused on the red frame passed with its window off
  // the left edge (sky-rep2, 2026-12-25). A pass also needs a task window on screen in the region at the end.
  const shownAtEnd = await resultShown(scenario);
  row.result_on_screen = shownAtEnd.length > 0;
  // The capture ends here; the transcode waits until cleanup has restored the test machine (lib/take-cleanup.js).
  await live.rec.end();
  Object.assign(row, { pass: Boolean(passAt), ms: endAt - t0, detail: last?.detail ?? null, file, dirty: watch.dirty(),
    readback_ms: passReadMs, readback_ms_max: maxReadMs, poll_ms: POLL_MS });
  live.fill = (r) => Object.assign(row, {
    t0_offset_s: +((t0 - r.startWall) / 1000).toFixed(3), end_offset_s: +((endAt - r.startWall) / 1000).toFixed(3),
    frames: r.frames, duration_s: r.duration, recorder: r.backend, recording_short_s: r.short_s });
  // Judged on the state after the tool stopped (founder 2026-12-26): a result that changed after the first
  // passing readback (2048 pressed past 20 keys) is not the instruction done.
  if (passAt && !row.result_on_screen) { row.pass = false; row.failure = "the result is not on screen at the end"; }
  if (passAt) {
    const fin = await scenario.readback().catch((e) => ({ pass: false, detail: `readback error: ${e.message}` }));
    row.final_detail = fin.detail;
    if (!fin.pass) { row.pass = false; row.failure = `result changed after the pass: ${fin.detail}`; }
  }
    if (!passAt) row.failure = doneAt ? "the tool finished but the readback did not pass" : `no pass within ${timeoutS} s`;
}

// Runs this same command again inside the live queue, approving the scenario's apps for it.
function requeue(scenario) {
  const self = fileURLToPath(import.meta.url);
  const q = ["queue", ...scenario.apps.flatMap((a) => ["--app", a]), "--", process.execPath, self, ...args];
  return new Promise((ok) => {
    const child = spawn("openskydive", q, { stdio: "inherit", env: requeueEnv({ FOCUS_STEAL_OK: "1" }) });
    child.on("exit", (code) => ok(code ?? 1));
  });
}

main().then((code) => process.exit(code), (e) => { console.error(e.stack || e.message); process.exit(1); });

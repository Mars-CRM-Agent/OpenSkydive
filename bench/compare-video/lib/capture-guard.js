#!/usr/bin/env node
// Runs one screen recorder and makes sure it ends: when the parent (the take) asks with SIGINT or SIGTERM,
// when the parent dies without asking, or when the time limit runs out. Then checks that replayd no longer
// writes the recording.
//
//   node capture-guard.js <parent pid> <max seconds> -- <recorder> [args...]
//
// Why not `screencapture -V <s>`: with -V, screencapture handles no SIGINT (it dies of it, or ignores it where
// SIGINT is already ignored, as in a background shell job) and writes nothing, and the limit counts recorded
// frames, not wall time, so on a still screen it never runs out (measured on the MBP, macOS 27.2.1, 2026-12-24).
// Without -V, SIGINT stops it and keeps the video; this guard sends that SIGINT.
// It starts detached (its own process group), so a signal to the take's terminal or a kill of the take does not
// reach the recorder directly.
//
// Stop order: SIGINT, again after 15 s, SIGTERM after 5 s more, SIGKILL after 5 s more. The last line on stdout
// is JSON: {code, signal, reason, files, leaked}. files: the replayd recordings opened during this recording;
// leaked: those replayd still has open 10 s after the recorder exited. The exit code is 0 only when the recorder
// exited 0 and nothing leaked.
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openRecordings as liveOpenRecordings, added } from "./replayd.js";

const STEPS = [[15000, "SIGINT"], [5000, "SIGTERM"], [5000, "SIGKILL"]];

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Runs the guard. Test options: openRecordings, steps, settleMs, pollMs, log, and control (gets .stop(why)
// instead of this process's signal handlers).
export async function guard({ parent, maxS, cmd, args, openRecordings = liveOpenRecordings, steps = STEPS,
  settleMs = 10000, pollMs = 1000, log = (s) => process.stderr.write(`capture-guard: ${s}\n`), control = null }) {
  const before = await openRecordings();
  const files = new Set();
  const note = async () => { for (const f of added(before, await openRecordings())) files.add(f); };
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
  log(`started ${Date.now()}`); // the take's sync point (Recorder.startWall)
  // Copy the recorder's output while the parent reads it; a closed pipe is ignored (node ignores SIGPIPE).
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { try { process.stderr.write(d); } catch { /* parent gone */ } });
  process.stderr.on("error", () => {});
  const exited = new Promise((ok) => child.on("exit", (code, signal) => ok({ code, signal })));
  child.on("error", (e) => log(`cannot start ${cmd}: ${e.message}`));
  let reason = null, done = false;
  exited.then(() => { done = true; });

  const stop = async (why) => {
    if (reason) return;
    reason = why;
    await note().catch(() => {});
    log(`stopping (${why})`);
    child.kill("SIGINT");
    for (const [ms, sig] of steps) {
      if (await Promise.race([exited.then(() => true), sleep(ms).then(() => false)])) return;
      log(`recorder still running, ${sig}`);
      child.kill(sig);
    }
  };
  if (control) control.stop = stop;
  else for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => stop(`asked (${sig})`));
  const startedAt = Date.now();
  const tick = setInterval(() => {
    if (done) return;
    if (parent && !alive(parent)) stop("the take exited without stopping the recording");
    else if (Date.now() - startedAt > maxS * 1000) stop(`time limit ${maxS} s`);
  }, pollMs);
  setTimeout(() => note().catch(() => {}), 2000).unref();

  const { code, signal } = await exited;
  clearInterval(tick);
  await note().catch(() => {});
  // replayd closes the file a moment after the recorder exits; give it settleMs.
  let leaked = [...files];
  for (const end = Date.now() + settleMs; leaked.length; await sleep(Math.min(500, settleMs))) {
    const open = await openRecordings();
    leaked = [...files].filter((f) => open.has(f));
    if (!leaked.length || Date.now() >= end) break;
  }
  if (leaked.length) log(`replayd is still writing ${leaked.join(", ")}; replayd itself is left running (other recordings use it)`);
  return { code, signal, reason: reason ?? "the recorder exited by itself", files: [...files], leaked };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  process.stdout.on("error", () => {});
  const [parent, maxS, sep, cmd, ...args] = process.argv.slice(2);
  if (sep !== "--" || !cmd) { console.error("usage: capture-guard.js <parent pid> <max seconds> -- <recorder> [args...]"); process.exit(2); }
  const r = await guard({ parent: Number(parent), maxS: Number(maxS), cmd, args });
  try { process.stdout.write(`${JSON.stringify(r)}\n`); } catch { /* parent gone */ }
  process.exit(r.code === 0 && !r.leaked.length ? 0 : 1);
}

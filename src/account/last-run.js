// How the run of the Windows app that opened a sign-in link ended (docs/account.md "When a sign-in does not
// finish"). The app writes <logDir>/crash.log (app-win Shell/CrashLog.cs): `start pid`, unhandled exceptions and
// `exit code N · <reason>` per process. Only the word below leaves the machine, never a line of the file.
//   quit      the user quit the app (or an update, up to v0.1.83)   update   it quit to install an update
//   update-failed   it quit, and the update it started then did not install (updates/failed.json)
//   crashed   it ended by itself after an unhandled exception
//   exited    it ended by itself, no exception written    killed    it wrote no exit line (Task Manager, power off, fail-fast)
//   service   the app kept running, only its service started again
//   unknown   no record: macOS, or the file is not there
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tail } from "./diag.js";

const TAIL = 256 * 1024;
const LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?(Z|[+-]\d\d:\d\d) \[(\d+)\] (start pid|exit code|xaml-unhandled|unhandled)(.*)$/;

// crash.log text -> [{start, exit, reason, threw}], oldest first. A pid may come back: a start line opens a new run.
export function runsOf(text) {
  const runs = [];
  const live = new Map();
  for (const line of String(text).split(/[\r\n]+/)) {
    const m = LINE.exec(line);
    if (!m) continue;
    const at = Date.parse(m[1] + (m[2] ?? "").slice(0, 4) + m[3]);
    if (m[5] === "start pid") { const run = { start: at, exit: null, reason: "", threw: false }; runs.push(run); live.set(m[4], run); continue; }
    const run = live.get(m[4]);
    if (!run) continue;
    if (m[5] === "exit code") { run.exit = at; run.reason = m[6].split(" · ").slice(1).join(" · ").trim(); live.delete(m[4]); }
    else run.threw = true;
  }
  return runs;
}

// The end of the run that was open at `at` (ms), as the app's later start sees it. `failedAt`: when a later start of
// the app found that the update did not install.
export function endOf(text, at, failedAt = 0) {
  const own = runsOf(text).filter((r) => !/^(forwarded|update )/.test(r.reason)); // a second launch that gave way at once
  const i = own.findLastIndex((r) => r.start <= at && (r.exit === null || r.exit > at));
  if (i < 0) return "unknown";
  const run = own[i];
  if (run.exit === null) return i < own.length - 1 ? "killed" : "service";
  if (run.reason === "quit for update") return failedAt > run.exit ? "update-failed" : "update";
  if (run.reason === "quit requested") return failedAt > run.exit ? "update-failed" : "quit";
  return run.threw ? "crashed" : "exited";
}

// The Windows app writes it at the start after a Setup that left the old version (UpdateInProgress.cs).
function updateFailedAt(logDir) {
  try { return Date.parse(JSON.parse(readFileSync(join(logDir, "updates", "failed.json"), "utf8")).last_failed_at) || 0; } catch { return 0; }
}

export function lastRunEnd(logDir, at) {
  try { return endOf(tail(join(logDir, "crash.log"), TAIL), at, updateFailedAt(logDir)); } catch { return "unknown"; }
}

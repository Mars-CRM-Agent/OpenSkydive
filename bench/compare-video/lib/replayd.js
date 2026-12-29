// Which screen recordings macOS's replayd still has open. `screencapture -v` asks replayd to record into
// ~/Library/Group Containers/group.com.apple.screencapture/ScreenRecordings/<uuid>.mov and moves that file to
// its own path when the recording stops. A recording that is never stopped properly stays open in replayd and
// can keep growing (2026-12-23 on the MBP: one take's recording grew for 24 h, about 12 GB an hour).
// replayd serves every recording on the Mac, so the harness only looks at it and never stops it.
import { tryRun } from "./sh.js";

const IN_RECORDINGS = /\/group\.com\.apple\.screencapture\/ScreenRecordings\/[^/]+\.mov$/;

// `lsof -Fn` output -> the ScreenRecordings movies in it.
export function parseOpenRecordings(lsofOut) {
  const files = new Set();
  for (const line of String(lsofOut ?? "").split("\n")) {
    if (line.startsWith("n") && IN_RECORDINGS.test(line)) files.add(line.slice(1));
  }
  return files;
}

// The recordings replayd has open now (empty when replayd is not running). run: (cmd, args) -> stdout or null.
export async function openRecordings(run = tryRun) {
  const pids = String((await run("pgrep", ["-x", "replayd"])) ?? "").split("\n").filter(Boolean);
  const files = new Set();
  for (const pid of pids) for (const f of parseOpenRecordings(await run("lsof", ["-Fn", "-p", pid]))) files.add(f);
  return files;
}

// Items of b that are not in a.
export const added = (a, b) => [...b].filter((f) => !a.has(f));

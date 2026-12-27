// One osascript process per call: how bench/compare/osa.js ran every readback before its resident
// pool, one WindowServer client (and one dead-name port) each. osa.js loads this only when
// OSD_BENCH_OSA=spawn, which only compare-video/step-loop.js --legacy sets, for its control run.
import { execFile } from "node:child_process";

let started = 0;
export const spawnStarted = () => started;

export function spawnOsa(src, { lang, argv = [], timeout }) {
  started++;
  const args = lang === "js" ? ["-l", "JavaScript", "-e", src, ...argv] : ["-e", src];
  return new Promise((ok, fail) => execFile("/usr/bin/osascript", args, { timeout, maxBuffer: 16 << 20 }, (err, out, errOut) =>
    (err ? fail(new Error((errOut || err.message).toString())) : ok(out.toString().replace(/\n$/, "")))));
}

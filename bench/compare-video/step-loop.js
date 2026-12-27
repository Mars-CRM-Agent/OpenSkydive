#!/usr/bin/env node
// A take's poll loop alone, to count the processes it starts: no recording, no tool, no setup.
//
//   node bench/compare-video/step-loop.js --steps <n> [--scenario dark-mode] [--interval <ms>] [--legacy] [--fail-at <k>]
//
// Runs <n> rounds of lib/poll.js pollRound (the scenario's readback, the follower, the frame watch),
// the rounds take.js record() runs between the instruction and the end, every --interval ms (100).
// It only reads: the follower follows no app, so it moves no window, and the frame watch has no
// clean-frame state, so it hides none. The default scenario's readback is `defaults read`.
// --legacy runs each osascript call in its own process (OSD_BENCH_OSA=spawn), as the harness did
// before the resident pool: the control run. --fail-at <k> throws in round k (the error path).
// Prints one JSON line: {steps, done, ms, legacy, osascript_started, pid, error?}. Exit 0, 1 on an
// error, 130 on SIGINT or SIGTERM. The pool's workers read stdin, so they end with this process.
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const steps = Number(flag("--steps"));
const interval = Number(flag("--interval", 100));
const failAt = Number(flag("--fail-at", 0));
const legacy = args.includes("--legacy");
if (!(steps > 0)) {
  console.error("usage: step-loop.js --steps <n> [--scenario <id>] [--interval <ms>] [--legacy] [--fail-at <k>]");
  process.exit(2);
}
if (legacy) process.env.OSD_BENCH_OSA = "spawn"; // read by bench/compare/osa.js when it loads, below

const { osaStarted } = await import("../compare/osa.js");
const { loadScenario } = await import("./lib/scenarios.js");
const { frameWatch } = await import("./lib/clean.js");
const { follower } = await import("./lib/follow.js");
const { pollRound } = await import("./lib/poll.js");

const scenario = await loadScenario(flag("--scenario", "dark-mode"));
const watch = frameWatch([]);
const follow = follower([]);
const t0 = Date.now();
let done = 0;
const report = (extra = {}) => console.log(JSON.stringify({ steps, done, ms: Date.now() - t0, legacy,
  osascript_started: osaStarted(), pid: process.pid, ...extra }));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { report({ interrupted: sig }); process.exit(130); });

try {
  for (let i = 1; i <= steps; i++) {
    const at = Date.now();
    if (i === failAt) throw new Error(`--fail-at ${failAt}`);
    await pollRound({ scenario, watch, follow, at, t0 });
    await follow.sample(at - t0); // the follower's round is not awaited in a take; one at a time here
    done = i;
    await new Promise((r) => setTimeout(r, Math.max(0, interval - (Date.now() - at))));
  }
  report();
  process.exit(0);
} catch (e) {
  report({ error: e.message });
  process.exit(1);
}

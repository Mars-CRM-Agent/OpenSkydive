#!/usr/bin/env node
// The public benchmark in one command: run the background-desktop suite through every tool, then
// rebuild the scoreboard (bench/results/scoreboard.json, docs/benchmarks.md) and the README charts.
// Our own refreshes, the watchdog's and anyone reproducing our numbers run exactly this.
//   npm run bench                        (all three tools, 5 reps)
//   npm run bench -- --backend native    (only the tools you have installed)
//   npm run bench -- --reps 10 --results /tmp/my-run   (keep your run apart from ours)
//   npm run bench -- --render-only       (rebuild scoreboard and charts from existing results)
// The run waits its turn in the host-wide live-test queue and restores every app it touches; see
// docs/benchmarks.md for what it needs and what it measures.
import { spawn } from "node:child_process";
import { resolve } from "node:path";

export const SUITE = ["calculator-keys", "calculator-ax-clicks", "textedit-unicode", "settings-read-pane",
  "preview-zoom", "stocks-catalyst-click", "finder-scroll-list"];
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = new URL("../", import.meta.url).pathname;
const results = resolve(arg("results", `${ROOT}bench/compare/results/tools`));
const ours = results === resolve(`${ROOT}bench/compare/results/tools`);

const SIGNAL_CODE = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
let activeChild = null;
let interrupted = null;
for (const sig of Object.keys(SIGNAL_CODE)) {
  process.on(sig, () => {
    interrupted ??= sig;
    if (activeChild && activeChild.exitCode === null && !activeChild.signalCode) {
      try { activeChild.kill(sig); } catch { /* already gone */ }
    } else {
      process.exit(SIGNAL_CODE[sig] ?? 130);
    }
  });
}

function step(args) {
  if (interrupted) process.exit(SIGNAL_CODE[interrupted] ?? 130);
  console.error(`$ node ${args.join(" ")}`);
  return new Promise((resolveStep) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: "inherit" });
    activeChild = child;
    child.on("close", (code, signal) => {
      if (activeChild === child) activeChild = null;
      if (interrupted) process.exit(code ?? SIGNAL_CODE[interrupted] ?? 130);
      if (code !== 0) process.exit(code ?? (signal ? 128 : 1));
      resolveStep();
    });
  });
}

if (!process.argv.includes("--render-only")) {
  await step(["bench/compare/run.js", "--backend", arg("backend", "native,chatgpt,agent-desktop"), "--task", SUITE.join(","),
    "--reps", arg("reps", "5"), "--results", results, "--fresh"]);
}
await step(["bench/scoreboard.js", "--results", results, ...(ours ? [] : ["--json", `${results}/scoreboard.json`, "--md", `${results}/none.md`])]);
if (ours) { await step(["docs/charts/build.js"]); await step(["bench/site.js"]); }
else console.error(`your scoreboard: ${results}/scoreboard.json (compare with bench/results/scoreboard.json)`);

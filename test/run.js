// `npm test`: every test/*.test.js through node --test. The files are listed here because Windows
// shells do not expand globs and Node 20's --test takes none, and a bare `node --test` would also
// run the live e2e scripts in this folder. Extra arguments go to node --test.
// All test subprocesses share a per-run temporary directory that is removed on exit or signal so
// individual tests calling mkdtempSync(join(tmpdir(), "osd-...")) never leak into the host TMPDIR.
// OSD_TEST_CONCURRENCY=<n> runs fewer files at once, for a busy host where tests with a time limit fail.
// Every test process also loads test/no-real-apps.js: a test that tries to start a real app fails the run.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const extra = process.argv.slice(2);
const hasExplicitFiles = extra.some((a) => !a.startsWith("-") && (a.endsWith(".test.js") || a.endsWith(".test.mjs")));
const files = hasExplicitFiles
  ? []
  : readdirSync(here).filter((f) => f.endsWith(".test.js")).sort().map((f) => join(here, f));

const runTmp = mkdtempSync(join(tmpdir(), "osd-test-run-"));
const cleanup = () => {
  try {
    rmSync(runTmp, { recursive: true, force: true });
  } catch {}
};

const realApps = join(runTmp, "real-apps.log");
const guard = `--import=${pathToFileURL(join(here, "no-real-apps.js")).href}`;
const nodeOptions = [process.env.NODE_OPTIONS, guard].filter(Boolean).join(" ");
const atOnce = /^[1-9]\d*$/.test(process.env.OSD_TEST_CONCURRENCY ?? "") ? [`--test-concurrency=${process.env.OSD_TEST_CONCURRENCY}`] : [];
const child = spawn(process.execPath, ["--test", ...atOnce, ...extra, ...files], {
  stdio: "inherit",
  // The presence gate's log, own-input record and judge stay out of the host's state directory.
  env: { ...process.env, TMPDIR: runTmp, TMP: runTmp, TEMP: runTmp, NODE_OPTIONS: nodeOptions, OSD_REAL_APP_LOG: realApps,
    OPENSKYDIVE_PRESENCE_LOG: join(runTmp, "presence-waits.jsonl"), OPENSKYDIVE_SELF_INPUT_FILE: join(runTmp, "self-input.jsonl"), OPENSKYDIVE_PRESENCE_JUDGE: "main" },
});

const onSignal = (sig) => {
  try {
    child.kill(sig);
  } catch {}
  cleanup();
  process.exit(sig === "SIGINT" ? 130 : sig === "SIGHUP" ? 129 : 143);
};
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, onSignal);

child.on("exit", (code, signal) => {
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.off(sig, onSignal);
  const launched = existsSync(realApps) ? readFileSync(realApps, "utf8") : "";
  cleanup();
  if (launched) {
    console.error(`\nnpm test: a unit test tried to start a real app (test/no-real-apps.js):\n\n${launched}`);
    process.exit(1);
  }
  if (signal) process.exit(signal === "SIGINT" ? 130 : signal === "SIGHUP" ? 129 : 143);
  process.exit(code ?? 1);
});

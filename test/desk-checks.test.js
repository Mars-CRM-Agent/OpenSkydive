// Desk test checks (test/desk, docs/desk-tests.md): the static gate stops the two mistakes that cost the 2026-12-24
// 20:37 screen-board slot, and the runner refuses such a test before it touches the desktop queue.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { lintClosure, ocrHas, variables, codeOnly } from "./desk/pslint.js";
import { load } from "./desk/plan.js";
import { staticGate } from "./desk/gate.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const fixture = (f) => readFileSync(join(here, "desk", "fixtures", f), "utf8");
const preflight = fixture("preflight-2037.ps1");
const lint = (text, role = "lib") => lintClosure([{ file: "x.ps1", text, role }]);
const rules = (found) => found.map((f) => f.rule).sort();

test("counter-example 1: $b and $B in the 20:37 preflight are one variable", () => {
  const clash = lint(preflight).filter((f) => f.rule === "case-clash");
  assert.equal(clash.length, 1);
  assert.match(clash[0].detail, /\$B .*\$b |\$b .*\$B /);
  // The fixed preflight named the bounds $sb: no clash left.
  assert.deepEqual(lint(preflight.replace(/\$b\b/g, "$sb")).filter((f) => f.rule === "case-clash"), []);
});

test("counter-example 2: OCR text matched without removing the spaces Windows OCR puts between Chinese letters", () => {
  const raw = lint(preflight).filter((f) => f.rule === "ocr-raw");
  assert.equal(raw.length, 1);
  assert.match(preflight.split("\n")[raw[0].line - 1], /includes\("多边形"\)/);
  const fixed = preflight.replace('JSON.stringify(r).includes("多边形")', 'JSON.stringify(r).replace(/\\s+/g, "").includes("多边形")');
  assert.deepEqual(lint(fixed).filter((f) => f.rule === "ocr-raw"), []);
  // On the real OCR output of the page the old match misses and the template's match finds it.
  const { lines } = JSON.parse(fixture("geometry-ocr.json"));
  assert.equal(JSON.stringify(lines).includes("多边形"), false);
  assert.equal(ocrHas(lines, "多边形"), true);
  assert.equal(ocrHas(lines, "正方形 ABGH"), true);
  assert.equal(ocrHas(lines, "三角形"), false);
});

test("an exit inside a script run by win-ps --interactive is refused (it ends the wrapper: exit 124)", () => {
  assert.equal(lint(preflight).filter((f) => f.rule === "exit").length, 2);
  assert.deepEqual(rules(lint("& $R\\preflight.ps1; exit $LASTEXITCODE")), ["exit"]);
  assert.deepEqual(lint("'exit 3' | Out-File x; # exit here is a comment\n$code = 3"), []);
  assert.deepEqual(lint("Stop-Process -Id 1; $exitCode = 0; Exit-PSSession"), []);
});

test("a clash across files of one closure is found; comments, single quotes and automatic names are not", () => {
  const found = lintClosure([{ file: "lib.ps1", text: "function A([string]$Path) { $Path }", role: "lib" }, { file: "suite.ps1", text: "$path = 1", role: "suite" }]);
  assert.deepEqual(rules(found), ["case-clash"]);
  assert.deepEqual(lint("# $X and $x\n$a = '$Y $y'; $_.Id; $PSItem; $env:TEMP; $Env:Path"), []);
  assert.deepEqual(variables('"$a $($b.c) `$d"').map((v) => v.name), ["a", "b"]);
  assert.equal(codeOnly("a 'b' # c").length, "a 'b' # c".length);
});

test("suite scripts start children through Start-DeskProcess only", () => {
  assert.deepEqual(rules(lint("Start-Process node -PassThru", "suite")), ["raw-start"]);
  assert.deepEqual(lint("Start-DeskProcess node @('a') -Hidden", "suite"), []);
});

const vars = Object.fromEntries(["CHECKOUT", "SHA", "WIN_ROOT", "CONFIG_DIR", "ACCOUNT_FILE", "FFMPEG", "STILL_GEOMETRY", "HARNESS", "TAKES", "CONFIG_FILE", "NATIVE_APP", "NODE", "RUN_NAME"].map((k) => [k, "x"]));

test("the template and both first plans pass the static gate", () => {
  for (const s of ["board-draw", "voice-direct"]) {
    const { plan, errors, base } = load(join(here, "desk", "suites", `${s}.json`), { vars });
    assert.deepEqual(staticGate(plan, base, errors), [], s);
  }
});

test("the runner refuses a plan that fails a check and never calls the lock or the test PC", () => {
  const dir = mkdtempSync(join(tmpdir(), "desk-refuse-"));
  const mark = join(dir, "called");
  const fake = join(dir, "fake.sh");
  writeFileSync(fake, `#!/bin/sh\necho "$0 $*" >> ${mark}\n`); chmodSync(fake, 0o755);
  writeFileSync(join(dir, "bad.ps1"), preflight.replace(/exit \d/g, "'x'"));
  const plan = { suite: "bad", platform: "win", sound: false, script: "bad.ps1", vars: { WIN_ROOT: "C:\\t" },
    steps: [{ name: "one", call: "Invoke-One", expect: "runs", est_s: 5, max_s: 10, rerun: true, desktop: true }] };
  writeFileSync(join(dir, "bad.json"), JSON.stringify(plan));
  const env = { ...process.env, DESK_WIN_LOCK: fake, DESK_WIN_PS: fake, DESK_SCP: fake, DESK_HOSTQ: fake };
  const r = spawnSync(process.execPath, [join(here, "desk", "run.js"), join(dir, "bad.json"), "--out", join(dir, "out")], { env, encoding: "utf8" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /case-clash/);
  assert.match(r.stdout, /ocr-raw/);
  assert.match(r.stdout, /refused: .* not queued/);
  assert.equal(existsSync(mark), false, "no lock, remote or report command may run");
});

test("a desktop batch that never gets the lock stops the run: no later batch, every step void, exit 3", { skip: process.platform === "win32" && "the stand-in commands are sh scripts" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "desk-nolock-"));
  const log = join(dir, "calls");
  const sh = (name, body) => { const f = join(dir, name); writeFileSync(f, `#!/bin/sh\necho "${name} $*" >> ${log}\n${body}\n`); chmodSync(f, 0o755); return f; };
  // win-ps passes the session-0 checks and has no events; the lock gives up as a timed-out wait does (75).
  const ps = sh("ps", 'echo ready; echo "desk check: 0 problems"; echo "desk selftest ok"');
  const env = { ...process.env, DESK_WIN_PS: ps, DESK_WIN_LOCK: sh("lock", "exit 75"), DESK_SCP: sh("scp", "exit 0"), DESK_HOSTQ: sh("hostq", "exit 0") };
  writeFileSync(join(dir, "ok.ps1"), "function Invoke-One { @{ result = 'pass' } }\n");
  const plan = { suite: "ok", platform: "win", sound: false, script: "ok.ps1", vars: { WIN_ROOT: "C:\\t" },
    steps: [{ name: "one", call: "Invoke-One", expect: "runs", est_s: 5, max_s: 10, rerun: true, desktop: true },
      { name: "score", call: "Invoke-One", expect: "scores", est_s: 5, max_s: 10, rerun: true, desktop: false }] };
  writeFileSync(join(dir, "ok.json"), JSON.stringify(plan));
  const r = spawnSync(process.execPath, [join(here, "desk", "run.js"), join(dir, "ok.json"), "--out", join(dir, "out")], { env, encoding: "utf8" });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /never started/);
  const res = JSON.parse(readFileSync(join(dir, "out", "results.json"), "utf8"));
  assert.deepEqual(res, { ...res, outcome: "env_void", results: { one: "void", score: "void" } });
  assert.equal(readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("ps ") && l.includes("-Batch")).length, 0, "the scoring batch must not run");
});

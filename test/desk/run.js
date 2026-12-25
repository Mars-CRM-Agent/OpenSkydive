#!/usr/bin/env node
// Runs a desk test plan (docs/desk-tests.md): checks first, then each desktop batch under the shared desktop lock,
// reporting every step through hostq (report.js). A test that fails a check is refused and never queues.
//   node test/desk/run.js <plan.json> [--var K=V]... [--vars <local.json>] [--only <feature|step|seq,...>]
//        [--check] [--owner <lock owner>] [--wait <seconds for the lock, default 21600>] [--out <local folder>]
//   --check   only the checks (static and session 0), no lock, nothing reported
// Exit: 0 every step passed or ran; 1 a step failed or was void; 2 refused by a check; 3 the run could not start.
import { fileURLToPath } from "node:url";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { load, batches } from "./plan.js";
import { staticGate, remoteGate, WIN_FILES } from "./gate.js";
import { reporter, feed } from "./report.js";
import { winPs, copyTo, copyBack, readEvents, underLock, psq } from "./remote.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const say = (s) => console.log(`${new Date().toTimeString().slice(0, 8)} ${s}`);

// --inner: what the lock runs for one desktop batch, so the stop after a timeout happens before the lock is freed.
if (flag("inner")) {
  const [entry, batchFile, dir, limit] = [opt("entry"), opt("batch"), opt("dir"), Number(opt("limit"))];
  const r = winPs(`& ${psq(entry)} -Batch ${psq(batchFile)}`, { interactive: true, timeout: limit + 90 });
  console.log(r.out.trim().split("\n").slice(-6).join("\n"));
  if (r.code === 124 || !/desk batch done/.test(r.out)) {
    const s = winPs(`& ${psq(entry)} -Mode stop -Dir ${psq(dir)}`, { interactive: true, timeout: 90 });
    console.log(`batch did not finish (exit ${r.code}); ${s.out.trim().split("\n").pop()}`);
  }
  process.exit(r.code === 0 && /desk batch done/.test(r.out) ? 0 : 1);
}

const file = argv.find((a) => a.endsWith(".json") && !a.startsWith("--") && argv[argv.indexOf(a) - 1] !== "--vars");
if (!file) { console.error("usage: node test/desk/run.js <plan.json> [--var K=V] [--vars f] [--only x] [--check]"); process.exit(3); }
const vars = { ...(opt("vars") ? JSON.parse(readFileSync(opt("vars"), "utf8")) : {}) };
argv.forEach((a, i) => { if (a === "--var") { const [k, ...v] = argv[i + 1].split("="); vars[k] = v.join("="); } });
const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
vars.RUN_NAME ??= `${basename(file, ".json")}-${stamp}`;
const { plan, errors, base } = load(file, { vars, onlyList: opt("only") });

// 1. Static checks: refuse before anything else happens.
const found = staticGate(plan, base, errors);
for (const f of found) say(`check ${f.rule} ${f.file}${f.line ? `:${f.line}` : ""}: ${f.detail}`);
if (found.length) { say(`refused: ${found.length} problem(s); the test was not queued`); process.exit(2); }

// 2. Code to the test PC (one copy per run, so a later edit never changes a running test), then session-0 checks.
const runDir = `${plan.vars.WIN_ROOT}\\${plan.vars.RUN_NAME}`, codeDir = `${runDir}\\code`;
const local = opt("out") ?? join(process.env.TMPDIR ?? "/tmp", "desk-runs", plan.vars.RUN_NAME);
mkdirSync(local, { recursive: true });
const checkFile = join(local, "check.json");
writeFileSync(checkFile, JSON.stringify({ stills: plan.stills ?? [] }));
try { copyTo([...WIN_FILES.map((f) => join(here, f)), join(base, plan.script), ...(plan.files ?? []).map((f) => join(base, f)), checkFile], codeDir); } catch (e) { say(e.message); process.exit(3); }
const remote = remoteGate(codeDir, `${codeDir}\\check.json`);
say(remote.out.split("\n").filter((l) => /^(ocr|parse|desk)/.test(l)).join("\n         "));
if (!remote.ok) { say("refused: the session-0 checks did not pass; the test was not queued"); process.exit(2); }
if (flag("check")) { say(`checks passed: ${plan.steps.length} steps in ${batches(plan).length} batch(es)`); process.exit(0); }

// 3. Batches: desktop ones under the lock, the others in session 0 without it.
const rep = reporter({ log: say });
rep.plan(plan, plan.vars.SHA);
rep.state("queued");
const owner = opt("owner") ?? `desk ${plan.suite} ${plan.vars.RUN_NAME.slice(-6)}`;
const results = {};
let n = 0, unstarted = false;
for (const b of batches(plan)) {
  n++;
  const dir = `${runDir}\\b${n}`;
  const limit = b.desktop ? b.limit_s : b.steps.reduce((s, x) => s + Number(x.max_s), 0) + 60;
  const batch = { dir, limit_s: limit, desktop: b.desktop, script: basename(plan.script), preflight: b.desktop ? plan.preflight ?? {} : {}, setup: b.desktop ? plan.setup : [], teardown: b.desktop ? plan.teardown : [], steps: b.steps };
  const bf = join(local, `batch-${n}.json`);
  writeFileSync(bf, JSON.stringify(batch, null, 1));
  copyTo([bf], codeDir);
  const winBatch = `${codeDir}\\batch-${n}.json`, entry = `${codeDir}\\entry.ps1`;
  say(`batch ${n}: ${b.steps.length} steps, ${b.desktop ? `desktop, about ${Math.round(b.est_s / 60)} min, at most ${Math.round(limit / 60)} min` : "no desktop"}`);
  let seen = 0;
  const tail = setInterval(() => { seen = feed(rep, readEvents(dir), seen); }, 20000);
  if (b.desktop) {
    const self = [process.execPath, join(here, "run.js"), "--inner", "--entry", entry, "--batch", winBatch, "--dir", dir, "--limit", String(limit)];
    const code = await underLock(owner, self, { waitS: Number(opt("wait") ?? 21600), sound: plan.sound, onLine: (l) => say(`  ${l}`) });
    say(`batch ${n} ended under the lock (exit ${code})`);
  } else {
    const r = winPs(`& ${psq(entry)} -Batch ${psq(winBatch)}`, { timeout: limit });
    say(`batch ${n}: ${r.out.trim().split("\n").pop()}`);
  }
  clearInterval(tail);
  const events = readEvents(dir);
  feed(rep, events, seen);
  for (const l of events) { try { const e = JSON.parse(l); if (e.seq && e.state === "end" && e.kind === "step") results[e.name] = e.result; } catch { } }
  for (const s of b.steps) results[s.name] ??= "void";
  if (!events.length) { say(`batch ${n} never started (no lock, or the test PC was unreachable): the later batches are not run`); unstarted = true; break; }
  const err = copyBack(dir, local);
  if (err) say(`copy back of ${dir}: ${err}`);
}
for (const s of plan.steps) results[s.name] ??= "void";

// Suites keep takes, stills and recordings in the run's out folder (shared by its batches): bring it back too.
const outErr = copyBack(`${runDir}\\out`, local);
if (outErr) say(`copy back of ${runDir}\\out: ${outErr}`);

// 4. Outcome.
const values = Object.values(results);
const outcome = values.every((v) => v === "pass" || v === "skip") ? "passed" : values.every((v) => v === "void") ? "env_void"
  : values.some((v) => v === "fail") ? (values.some((v) => v === "pass") ? "partial" : "failed") : values.some((v) => v === "done") ? "unjudged" : "partial";
rep.finish(outcome);
writeFileSync(join(local, "results.json"), JSON.stringify({ suite: plan.suite, run: plan.vars.RUN_NAME, job: rep.job, outcome, results }, null, 1));
say(`${outcome}: ${Object.entries(results).map(([k, v]) => `${k}=${v}`).join(" ")}`);
say(`results and evidence: ${local}`);
process.exit(unstarted ? 3 : outcome === "passed" || outcome === "unjudged" ? 0 : 1);

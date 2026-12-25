// Step reporting for desk tests, on its own so the convention can change in one place: hostq's test job and step
// commands (crates/hostq/TEST-STEPS.md in the automation repository). A report never decides a test: a missing
// hostq, an old one without `hostq test`, a refused or slow call are all logged and ignored (5 s per call).
import { spawnSync } from "node:child_process";

const RESULTS = new Set(["pass", "fail", "void", "skip", "done"]);

export function reporter({ bin = process.env.DESK_HOSTQ || "hostq", run = spawnSync, log = () => {} } = {}) {
  let job = process.env.HOSTQ_TEST_JOB || "";
  const call = (...args) => {
    const r = run(bin, ["test", ...args], { encoding: "utf8", timeout: 5000, env: { ...process.env, ...(job ? { HOSTQ_TEST_JOB: job } : {}) } });
    if (r.error || r.status !== 0) { log(`report skipped (hostq test ${args[0]}): ${r.error?.code ?? r.error?.message ?? `exit ${r.status}`} ${String(r.stderr ?? "").trim().slice(0, 160)}`); return ""; }
    return String(r.stdout ?? "").trim();
  };
  return {
    get job() { return job; },
    /** Registers the step list (name|expected per step); hostq prints the test id, offline too. */
    plan(plan, sha) {
      const args = ["plan", "--suite", plan.suite, ...plan.steps.flatMap((s) => ["--step", `${s.name}|${s.expect}`])];
      if (sha) args.push("--sha", sha);
      const id = call(...args).split(/\s+/).pop();
      if (id) job = id;
      return job;
    },
    state: (s) => call("state", s),
    start: (seq) => call("start", String(seq)),
    progress: (seq, line) => call("progress", String(seq), "--line", line),
    end(seq, result, note = "", evidence = "") {
      const args = ["end", String(seq), "--result", RESULTS.has(result) ? result : "void"];
      if (note) args.push("--note", String(note).slice(0, 500));
      if (evidence) args.push("--evidence", evidence);
      return call(...args);
    },
    finish: (result) => call("finish", ...(result ? ["--result", result] : [])),
  };
}

/** Feeds the test PC's event lines (entry.ps1 Write-DeskEvent) to a reporter; returns how many it consumed. */
export function feed(rep, lines, from = 0) {
  let n = from;
  for (const line of lines.slice(from)) {
    n++;
    let e; try { e = JSON.parse(line.replace(/^\uFEFF/, "")); } catch { continue; }
    if (e.state === "batch") rep.state("testing");
    else if (e.state === "preflight") rep.state(e.result === "pass" ? "testing" : "precheck");
    else if (e.kind === "step" && e.state === "start") rep.start(e.seq);
    else if (e.seq && e.state === "end" && e.kind !== "setup" && e.kind !== "teardown") rep.end(e.seq, e.result, e.note, e.evidence);
  }
  return n;
}

// Desk test plans: one JSON file per test, the same on every platform (docs/desk-tests.md). The step shape follows
// phone.js steps (one object per step, "optional" to go on after a failure) and the columns of hostq's test_plan
// (crates/hostq/TEST-STEPS.md): name, expected result, estimated and limit seconds, whether a step can rerun alone,
// whether it needs the desktop. A compact form ("each" + "takes") writes one line per take, as phonePlan's screens do.
//
//   { "suite": "board-draw", "platform": "win", "about": "…", "script": "suites/board.ps1",
//     "vars": {"PORT": "18799"},                          // defaults; --var K=V and a local --vars file override
//     "needs": ["CHECKOUT", "SHA"],                        // vars that must be given (paths stay out of the repo)
//     "preflight": {"min_free_gib": 2, "leftovers": ["*{RUN_NAME}*"], "build": {"checkout": "{CHECKOUT}", "sha": "{SHA}"},
//                   "visible": {"call": "Open-BoardPage", "args": {"page": "geometry"}, "text": "多边形"}},
//     "fixtures": [{"ocr": "fixtures/geometry-ocr.json", "text": "多边形"}],   // checked before queueing
//     "setup": [Step], "steps": [Step], "teardown": [Step],
//     "each": {Step fields}, "takes": [{"name": "geometry-1", "feature": "geometry", "args": {…}}, …],
//     "after": [Step] }                                    // numbered after the takes (scoring, say)
//   Step = { "name", "call" (the step function), "args"?: {…}, "expect": "…", "est_s", "max_s", "rerun": bool,
//            "desktop": bool, "feature"?: "…", "optional"?: bool }
// Setup and teardown steps run in every batch; only "steps" (and the expanded takes) are numbered and reported.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const BATCH_LIMIT_S = 20 * 60; // a desktop batch never holds the shared lock longer (founder rule)

const REQUIRED = ["name", "call", "expect", "est_s", "max_s", "rerun", "desktop"];

/** Replaces {VAR} in every string of `value`; unknown names stay as written (validate() reports them). */
export function fill(value, vars) {
  if (typeof value === "string") return value.replace(/\{([A-Z][A-Z0-9_]*)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  if (Array.isArray(value)) return value.map((v) => fill(v, vars));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, vars)]));
  return value;
}

/** The plan with takes expanded into steps and numbered from 1 (`seq`, hostq's plan_seq). */
export function expand(plan) {
  const takes = (plan.takes ?? []).map((t) => ({ ...plan.each, ...t, args: { ...plan.each?.args, ...t.args } }));
  const steps = [...(plan.steps ?? []), ...takes, ...(plan.after ?? [])].map((s, i) => ({ ...s, seq: i + 1 }));
  return { ...plan, steps, setup: plan.setup ?? [], teardown: plan.teardown ?? [] };
}

/** Problems with an expanded plan, as strings; empty when it can run. */
export function validate(plan) {
  const errors = [];
  for (const k of ["suite", "platform", "script"]) if (!plan[k]) errors.push(`plan needs "${k}"`);
  // Declared, never guessed from the words: true queues for the studio room lock too, false never waits for it.
  if (typeof plan.sound !== "boolean") errors.push('plan needs "sound": true (plays or records real sound in the room) or false');
  const names = new Set();
  for (const s of [...plan.setup, ...plan.steps, ...plan.teardown]) {
    for (const k of REQUIRED) if (s[k] === undefined || s[k] === "") errors.push(`step ${s.name ?? "?"} needs "${k}"`);
    if (names.has(s.name)) errors.push(`step name ${s.name} is used twice`);
    names.add(s.name);
    if (Number(s.max_s) < Number(s.est_s)) errors.push(`step ${s.name}: max_s ${s.max_s} is under est_s ${s.est_s}`);
    if (s.desktop && Number(s.max_s) > BATCH_LIMIT_S) errors.push(`step ${s.name}: max_s ${s.max_s} exceeds one batch (${BATCH_LIMIT_S} s)`);
  }
  const unfilled = JSON.stringify(plan).match(/\{[A-Z][A-Z0-9_]*\}/g);
  if (unfilled) errors.push(`vars not given: ${[...new Set(unfilled)].join(" ")}`);
  return errors;
}

/** Keeps the steps whose name or feature is in `only` (comma list); setup and teardown stay. */
export function only(plan, list) {
  if (!list) return plan;
  const want = new Set(String(list).split(",").map((s) => s.trim()).filter(Boolean));
  const steps = plan.steps.filter((s) => want.has(s.name) || want.has(s.feature) || want.has(String(s.seq)));
  return { ...plan, steps };
}

/**
 * The run order: consecutive steps that need the desktop form batches whose worst case (setup + steps + teardown
 * limits) stays within BATCH_LIMIT_S; steps that do not need it run between batches without the lock.
 * Returns [{desktop: true, steps, limit_s, est_s} | {desktop: false, steps}].
 */
export function batches(plan) {
  const fixed = [...plan.setup, ...plan.teardown].reduce((n, s) => n + Number(s.max_s), 0);
  const fixedEst = [...plan.setup, ...plan.teardown].reduce((n, s) => n + Number(s.est_s), 0);
  const out = [];
  for (const s of plan.steps) {
    const last = out.at(-1);
    if (!s.desktop) { if (last && !last.desktop) last.steps.push(s); else out.push({ desktop: false, steps: [s] }); continue; }
    if (last?.desktop && last.limit_s + Number(s.max_s) <= BATCH_LIMIT_S) { last.steps.push(s); last.limit_s += Number(s.max_s); last.est_s += Number(s.est_s); continue; }
    if (fixed + Number(s.max_s) > BATCH_LIMIT_S) throw new Error(`step ${s.name} cannot fit a batch with setup and teardown (${fixed + Number(s.max_s)} s)`);
    out.push({ desktop: true, steps: [s], limit_s: fixed + Number(s.max_s), est_s: fixedEst + Number(s.est_s) });
  }
  return out;
}

/** Reads a plan file and returns it expanded, filled, filtered and validated: {plan, errors, base}. */
export function load(file, { vars = {}, onlyList } = {}) {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const merged = { ...raw.vars, ...vars };
  const missing = (raw.needs ?? []).filter((k) => !(k in merged));
  let plan = fill(expand(raw), merged);
  plan = only(plan, onlyList);
  const errors = [...missing.map((k) => `var ${k} is needed (--var ${k}=… or --vars <file>)`), ...validate(plan)];
  if (!plan.steps.length) errors.push(`no step matches --only ${onlyList}`);
  return { plan: { ...plan, vars: merged }, errors, base: dirname(resolve(file)) };
}

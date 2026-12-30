// Run end codes (src/telemetry/run-code.js): an unfinished run says why with a fixed code, never with text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RUN_CODES, runEndCode, runFlags } from "../src/telemetry/run-code.js";
import { runRecord } from "../src/telemetry/record.js";

const failed = { ok: false, state: "error", ms: 5 };

test("each internal end message maps to its code", () => {
  assert.equal(runEndCode({ message: "said not done" }), "not_done");
  assert.equal(runEndCode({ message: "said it failed" }), "not_done");
  assert.equal(runEndCode({ message: "said not done", notFront: true }), "not_front");
  assert.equal(runEndCode({ message: "not verified" }), "not_verified");
  assert.equal(runEndCode({ message: "high-risk app" }), "high_risk");
  assert.equal(runEndCode({ message: "paused: credit cap 100 reached" }), "credit_cap");
  assert.equal(runEndCode({ message: "paused: it used its budget of 60 model turns" }), "turn_budget");
  assert.equal(runEndCode({ message: "paused: it is going in circles, repeating the same step without changing the app" }), "turn_budget");
  assert.equal(runEndCode({ text: "The model gave no answer." }), "no_answer");
  assert.equal(runEndCode({ message: "fetch failed", localDown: true }), "local_down");
});

test("other ends fall back to the error-text classifier", () => {
  assert.equal(runEndCode({ message: "paused: every call failed in the last 3 turns" }), null);
  assert.equal(runEndCode({ message: "paused: waiting for the user to finish a check" }), null);
  assert.equal(runEndCode({ message: "openskydive-cloud: HTTP 402 credits_exhausted" }), null);
  assert.equal(runEndCode({ text: "Here is the answer." }), null);
  assert.equal(runEndCode({ message: "said not done because" }), null); // only the exact internal strings
});

test("a run record carries the end code; done and stopped runs carry none", () => {
  assert.equal(runRecord({ result: failed, message: "said not done", planner: "byok", at: 0 }).error_code, "not_done");
  assert.equal(runRecord({ result: failed, message: "said not done", planner: "byok", at: 0, flags: { notFront: true } }).error_code, "not_front");
  const paused = runRecord({ result: failed, message: "paused: credit cap 100 reached", planner: "hosted:mars-2.0-flare", at: 0 });
  assert.deepEqual([paused.outcome, paused.error_code], ["paused", "credit_cap"]);
  const down = runRecord({ result: { ...failed, text: "Error: local-qwen4: fetch failed" }, message: "local-qwen4: fetch failed", planner: "local", at: 0, flags: { localDown: true } });
  assert.equal(down.error_code, "local_down");
  assert.equal(runRecord({ result: { ...failed, text: "The model gave no answer." }, planner: "byok", at: 0 }).error_code, "no_answer");
  assert.equal(runRecord({ result: { ok: true, state: "done", ms: 5 }, message: "said not done", planner: "byok", at: 0 }).error_code, null);
  assert.equal(runRecord({ result: { ok: false, state: "stopped", ms: 5 }, planner: "byok", at: 0, flags: { localDown: true } }).error_code, "aborted");
  for (const r of [paused, down]) assert.ok(!JSON.stringify(r).includes("fetch failed") && !JSON.stringify(r).includes("credit cap"));
});

test("runFlags reads the aim flag and a local planner that did not answer", () => {
  assert.deepEqual(runFlags({ aim: { notFront: true }, result: { text: "ok" } }, false), { notFront: true, localDown: false });
  assert.deepEqual(runFlags({ fallback: { failed: { reason: "local" } }, result: {} }, true), { notFront: false, localDown: true });
  assert.deepEqual(runFlags({ result: { text: "Error: local-qwen4: fetch failed" } }, true), { notFront: false, localDown: true });
  assert.deepEqual(runFlags({ result: { text: "Error: openskydive-cloud: fetch failed" } }, false), { notFront: false, localDown: false });
});

test("the codes are the eight the server accepts", () => {
  assert.deepEqual(RUN_CODES, ["not_done", "not_verified", "high_risk", "no_answer", "credit_cap", "turn_budget", "not_front", "local_down"]);
});

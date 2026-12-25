// Desk test plans, reporting and comparison (test/desk, docs/desk-tests.md): no test PC, no hostq needed.
import test from "node:test";
import assert from "node:assert/strict";
import { expand, validate, only, batches, fill, BATCH_LIMIT_S } from "./desk/plan.js";
import { reporter, feed } from "./desk/report.js";
import { compareVoice, compareBoard, boardVerdict } from "./desk/compare.js";

const step = (name, extra = {}) => ({ name, call: "S", expect: "e", est_s: 10, max_s: 60, rerun: true, desktop: true, ...extra });

test("takes expand from each, are numbered after steps, and after steps come last", () => {
  const p = expand({ suite: "s", platform: "win", sound: false, script: "s.ps1", steps: [step("a")], each: { ...step("t"), args: { X: 1 } },
    takes: [{ name: "t1", feature: "f", args: { Y: 2 } }, { name: "t2", feature: "g" }], after: [step("z", { desktop: false })] });
  assert.deepEqual(p.steps.map((s) => [s.seq, s.name]), [[1, "a"], [2, "t1"], [3, "t2"], [4, "z"]]);
  assert.deepEqual(p.steps[1].args, { X: 1, Y: 2 });
  assert.deepEqual(validate(p), []);
  assert.deepEqual(only(p, "g").steps.map((s) => s.name), ["t2"]);
  assert.deepEqual(only(p, "a,4").steps.map((s) => s.name), ["a", "z"]);
});

test("validate names missing columns, a limit under the estimate, unfilled vars and over-long steps", () => {
  const p = expand({ suite: "s", platform: "win", sound: false, script: "s.ps1", steps: [{ name: "a", call: "S" }, step("b", { max_s: 5 }), step("c", { args: { P: "{NOPE}" } }), step("d", { max_s: BATCH_LIMIT_S + 1 })] });
  const e = validate(p).join("\n");
  for (const want of ['step a needs "expect"', "max_s 5 is under est_s 10", "vars not given: {NOPE}", "exceeds one batch"]) assert.match(e, new RegExp(want.replace(/[{}()]/g, "\\$&")));
  assert.equal(fill("{A}-{B}", { A: 1 }), "1-{B}");
});

test("a plan must declare sound, so the desktop lock never guesses the room from its words", () => {
  const p = expand({ suite: "voice", platform: "win", script: "s.ps1", steps: [step("a")] });
  assert.match(validate(p).join("\n"), /plan needs "sound"/);
  assert.deepEqual(validate({ ...p, sound: false }), []);
});

test("desktop steps batch within 20 minutes counting setup and teardown; others run between batches", () => {
  const p = expand({ suite: "s", platform: "win", sound: false, script: "s.ps1", setup: [step("up", { max_s: 100 })], teardown: [step("down", { max_s: 20 })],
    steps: [...Array.from({ length: 20 }, (_, i) => step(`t${i}`, { max_s: 75 })), step("score", { desktop: false })] });
  const b = batches(p);
  assert.deepEqual(b.map((x) => [x.desktop, x.steps.length]), [[true, 14], [true, 6], [false, 1]]);
  assert.ok(b.filter((x) => x.desktop).every((x) => x.limit_s <= BATCH_LIMIT_S));
});

test("a missing or failing hostq never stops a test, and events map onto hostq test calls", () => {
  const calls = [];
  const run = (bin, args) => { calls.push(args.join(" ")); return args[1] === "plan" ? { status: 0, stdout: "t-1\n" } : { status: 1, stderr: "no such command" }; };
  const logs = [];
  const rep = reporter({ run, log: (l) => logs.push(l) });
  assert.equal(rep.plan({ suite: "s", steps: [step("a")] }, "abc"), "t-1");
  feed(rep, [JSON.stringify({ state: "batch" }), JSON.stringify({ state: "preflight", result: "void" }), JSON.stringify({ seq: 1, kind: "step", state: "start" }),
    JSON.stringify({ seq: 1, kind: "step", state: "end", result: "done", note: "n", evidence: "C:\\e.png" }), JSON.stringify({ seq: 2, kind: "setup", state: "end", result: "pass" }), "not json"]);
  assert.deepEqual(calls, ["test plan --suite s --step a|e --sha abc", "test state testing", "test state precheck", "test start 1", "test end 1 --result done --note n --evidence C:\\e.png"]);
  assert.equal(logs.length, 4);
  const gone = reporter({ bin: "/nonexistent/hostq", log: () => {} });
  assert.equal(gone.start(1), "");
});

test("voice takes agree with the baseline's majority, and either verdict agrees with a split baseline", () => {
  const base = [...Array(5)].map((_, i) => ({ id: "calc", ok: true })).concat([true, true, false, false, false].map((ok) => ({ id: "mixed", ok })), [{ id: "temu", ok: false }]);
  const mine = new Map([["calc", { ok: true }], ["mixed", { ok: true }], ["temu", { ok: true }]]);
  const rows = Object.fromEntries(compareVoice(mine, base).map((r) => [r.take, r.agree]));
  assert.deepEqual(rows, { calc: true, mixed: true, temu: false });
});

test("board takes agree when both runs reach the same verdict", () => {
  assert.equal(boardVerdict({ answered: true, correct: true, covered: 0, figures: 0 }), "pass");
  assert.equal(boardVerdict({ answered: true, correct: false }), "wrong answer");
  const rows = compareBoard(new Map([["geometry-1", { answered: true, correct: true, covered: 0, figures: 1 }]]), new Map([["geometry-1", { answered: true, correct: true, covered: 0, figures: 0 }]]));
  assert.deepEqual(rows.map((r) => [r.take, r.run, r.baseline, r.agree]), [["geometry-1", "figure problem", "pass", false]]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { outageMs, stallMs } from "../bench/cost/outage.js";

test("a turn's failed attempts and waits are lost time; its last attempt is not", () => {
  const trace = [
    { k: "turn", t: 5000, ms: 3000 },
    { k: "status", t: 20000, state: "retrying", msg: "2 s" },
    { k: "status", t: 32000, state: "retrying", msg: "4 s" },
    { k: "turn", t: 40000, ms: 30000 }, // started at 10000, last attempt at 36000
    { k: "turn", t: 45000, ms: 2000 },
  ];
  assert.equal(outageMs(trace), 26000);
  assert.equal(outageMs([{ k: "turn", t: 5000, ms: 3000 }]), 0);
  assert.equal(outageMs(undefined), 0);
});

test("a hung request counts beyond the median first token; a retried one is left to outageMs", () => {
  const turn = (ttft) => ({ k: "turn", t: 0, ms: ttft + 100, ttft });
  assert.equal(stallMs([[turn(2000), turn(60000)], [turn(1000), turn(2000)]]), 58000);
  assert.equal(stallMs([[turn(2000), { k: "status", t: 1, state: "retrying", msg: "2 s" }, turn(60000), turn(2000)]]), 0);
  assert.equal(stallMs([undefined, []]), 0);
});

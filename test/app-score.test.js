import { test } from "node:test";
import assert from "node:assert/strict";
import { score } from "../bench/narration/app-score.js";

const takes = [{ name: "say-1", kind: "say", text: "搜图的时候关键词很重要。" }, { name: "do-erase", kind: "do", text: "擦掉。" }];
const call = (text, res, extra = {}) => ({ path: "/agent/intent", at: 0, ms: 1, req: { text, ...extra }, res });

test("mid-take probes are not verdicts: talk is not a false trigger and partials are not unmatched", () => {
  const calls = [
    call("搜", { instruction: true, by: "probe" }, { probe: true }),
    call("搜图的时候关键词", { instruction: true, by: "probe" }, { probe: true }),
    call("搜图的时候关键词很重要。", { instruction: false, by: "model" }),
    call("擦掉。", { instruction: true, by: "local" }),
  ];
  const r = score({ round: 1, takes, calls, list: [], dir: "/nonexistent", t0: Date.now(), win: true, shots: [] });
  assert.equal(r.false_trigger, 0);
  assert.equal(r.missed, 0);
  assert.equal(r.unmatched, 0);
});

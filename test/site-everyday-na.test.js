import { test } from "node:test";
import assert from "node:assert/strict";
import { dataset } from "../bench/site-everyday.js";
import { EVERYDAY } from "../bench/site-strings-everyday.js";

// Two OpenSkydive takes, one marked Not applicable: it stays published as recorded and leaves the score.
const take = (scenario, tool, pass, ms) => ({ take: `${scenario}-${tool}`, scenario, tool, pass, ms, timeout_s: 180, readback: "x",
  version: "0.1.16", model: "Mars-2.0 Flare (low)", started_at: "2026-12-19T00:00:00Z", round: 5 });
const sum = { round: 5, date: "2026-12-21", scenarios: ["dark-mode", "game-2048"], instructions: { "dark-mode": "a", "game-2048": "b" },
  results: [take("dark-mode", "osd", true, 10000), take("game-2048", "osd", true, 20000), take("dark-mode", "skydive", true, 5000), take("game-2048", "skydive", false, 180000)],
  history: [], discarded: [], environment: {} };
const na = { "game-2048-osd": { since: "0.1.36", en: "N/A en", "zh-CN": "N/A cn", "zh-TW": "N/A tw" } };

test("a take marked Not applicable stays published but leaves its tool's score", () => {
  const d = dataset(sum, {}, "https://media/", na);
  const osd = d.tools.find((t) => t.id === "osd");
  assert.deepEqual([osd.passes, osd.total, osd.not_applicable, osd.median_pass_seconds], [1, 1, 1, 10]);
  const r = d.results.find((x) => x.tool === "osd" && x.scenario_id === "game-2048");
  assert.equal(r.pass, true, "the recorded result is kept");
  assert.deepEqual(r.not_applicable, { since: "0.1.36", reason: "N/A en", reason_i18n: { en: "N/A en", "zh-CN": "N/A cn", "zh-TW": "N/A tw" } });
  assert.match(d.summary, /OpenSkydive passed 1\/1 .*Not applicable to OpenSkydive since v0\.1\.36 .*Play 2048 in Chrome\.$/);
  assert.equal(d.tools.find((t) => t.id === "skydive").total, 2, "other tools keep every take");
  assert.equal(dataset(sum, {}, "https://media/", {}).tools.find((t) => t.id === "osd").total, 2, "nothing marked: every take counts");
  assert.match(EVERYDAY["zh-TW"].naNote({ na: [{ since: "0.1.36", name: "OpenSkydive", task: "x" }] }), /^自 v0\.1\.36 起不適用於 OpenSkydive/);
});

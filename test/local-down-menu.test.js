// Report osd-success-drop-20261231 F1: the Agent menu offered the built-in Qwen4 preset as a normal pick even with
// no local model server running, and every task on it then failed at once. A local planner whose server does not
// answer is now marked `down`, so the menu says "Not running" and opens Settings > Model instead of picking it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { RunManager } from "../src/agent/runs.js";
import { Engine } from "../src/engine.js";

const LOCAL = { name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4", convention: "norm1000" };
const OWN = { name: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-3-flash", convention: "norm1000" };

function manager() {
  const dir = mkdtempSync(join(tmpdir(), "osd-down-"));
  const file = join(dir, "config.json");
  writeFileSync(file, JSON.stringify({ provider: LOCAL.name, providers: [LOCAL, OWN] }));
  const rt = { cfg: { file, provider: { ...LOCAL }, providers: [{ ...LOCAL }, { ...OWN }], agent: {}, logDir: dir }, account: { token: "t", hostedProvider: () => null },
    run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const runs = new RunManager(rt, { planner: () => null });
  runs.reach.probe = async () => false; // never touch a real port
  return runs;
}
const row = (runs, name) => runs.deciderInfo().providers.find((p) => p.name === name);

test("a local planner whose server does not answer is marked down; others are not", () => {
  const runs = manager();
  runs.reach.mark(runs.rt.cfg.providers[0], false);
  assert.equal(row(runs, LOCAL.name).down, true);
  assert.equal(row(runs, OWN.name).down, undefined, "an own-key model is never probed");
});

test("a local planner that answers, or was never probed yet, is not marked", () => {
  const runs = manager();
  runs.reach.mark(runs.rt.cfg.providers[0], true);
  assert.equal(row(runs, LOCAL.name).down, undefined);
  const fresh = manager();
  fresh.reach.seen.clear();
  assert.equal(row(fresh, LOCAL.name).down, undefined, "unknown reads as usable until the probe answers");
});

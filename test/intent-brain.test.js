// Which chat model judges voice takes (intent-brain.js). On 2026-12-25 live video was picked in Settings while the
// voice runs went on with the chat model of the run they continued: the check found no model and let every take
// through as a task.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { intentProvider } from "../src/agent/intent-brain.js";
import { agentSettings } from "../src/agent/settings.js";

const chat = { name: "deepseek-aisa", baseUrl: "https://api.aisa.one/v1", model: "deepseek-v4.1-flash", apiKey: "k" };
const live = { name: "doubao-live", realtime: "doubao", model: "1.3.0.0", baseUrl: "" };
const local = { name: "local-qwen4", baseUrl: "http://127.0.0.1:9/v1", model: "qwen4" };

function manager(agent, providers = [chat, live]) {
  const rt = { cfg: { provider: providers[0], providers, agent, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, log() {} };
  return new RunManager(rt);
}

test("live video picked, a voice run on the chat model in progress: the check uses that run's model", () => {
  const runs = manager({ realtime: true, provider: "doubao-live", decider: "local" });
  assert.equal(runs.plannerName(agentSettings(runs.rt)), "doubao-live");
  runs.active = { provider: "deepseek-aisa", result: { ok: true } };
  assert.equal(intentProvider(runs, agentSettings(runs.rt))?.name, "deepseek-aisa");
});

test("live video picked and no run yet: the model used before live video judges", () => {
  const runs = manager({ realtime: true, provider: "doubao-live", beforeLive: "deepseek-aisa", decider: "local" });
  assert.equal(intentProvider(runs, agentSettings(runs.rt))?.name, "deepseek-aisa");
});

test("the planner still comes first, and never a streaming model or a local one that does not answer", () => {
  const runs = manager({ provider: "deepseek-aisa", plannerPinned: true }, [chat, live, local]);
  runs.active = { provider: "doubao-live" };
  assert.equal(intentProvider(runs, agentSettings(runs.rt))?.name, "deepseek-aisa");
  const only = manager({ realtime: true, provider: "doubao-live" }, [live, local]);
  only.reach.mark(local, false);
  only.active = { provider: "local-qwen4" };
  assert.equal(intentProvider(only, agentSettings(only.rt)), null);
});

test("live video picked, no run yet and nothing set up: the account's hosted chat model judges", () => {
  const cloud = { name: "openskydive-cloud", baseUrl: "https://example.invalid/v1", model: "flare", apiKey: "k" };
  const cloudLive = { name: "openskydive-cloud-live", realtime: "gemini", model: "m", baseUrl: "" };
  const runs = manager({ realtime: true, provider: "openskydive-cloud-live" }, [cloudLive, cloud]);
  runs.rt.account = { hostedProvider: () => "openskydive-cloud" };
  assert.equal(intentProvider(runs, agentSettings(runs.rt))?.name, "openskydive-cloud");
});

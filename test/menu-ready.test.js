// Founder 2026-12-31: the Agent menu offers only models that are set up (src/agent/ready.js). A local model whose server
// does not answer and a model with no key are left out; a pick that stops being set up is passed over by the planner
// choice (planner-pick.js) and wins again once it is back, without turning "Use the hosted model" on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { RunManager } from "../src/agent/runs.js";
import { CLOUD_PROVIDER } from "../src/account/index.js";
import { Engine } from "../src/engine.js";

const QWEN = { name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4" };
const OLLAMA = { name: "ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "llama4" };
const KEYED = { name: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-3-flash", apiKey: "k" };
const NOKEY = { name: "relay", baseUrl: "https://relay.example/v1", model: "gpt-6" };
const CLOUD = { name: CLOUD_PROVIDER, baseUrl: "http://127.0.0.1:9/v1", model: "Mars-2.0 Flare" };

const dir = mkdtempSync(join(tmpdir(), "osd-menuready-"));
process.env.OPENSKYDIVE_KEYS_FILE = join(dir, "provider-keys.json");
for (const k of Object.keys(process.env)) if (k.startsWith("OPENSKYDIVE_KEY_")) delete process.env[k];

// hosted: what account.hostedProvider answers ("Use the hosted model" on with a plan: the hosted default; off: null).
function manager(providers, { agent = {}, hosted = true } = {}) {
  const file = join(mkdtempSync(join(dir, "c-")), "config.json");
  writeFileSync(file, JSON.stringify({ providers: providers.filter((p) => p.name !== CLOUD_PROVIDER), agent }));
  const rt = {
    cfg: { file, provider: { ...providers[0] }, providers: providers.map((p) => ({ ...p })), agent, logDir: dir },
    account: { token: "t", hostedProvider: (pref) => (hosted ? (pref === CLOUD_PROVIDER ? pref : CLOUD_PROVIDER) : null) },
    run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {},
  };
  return new RunManager(rt, { planner: () => null });
}
const offered = (runs) => runs.deciderInfo().providers.filter((p) => p.kind !== "streaming").map((p) => p.name);

test("the menu leaves out a local model whose server does not answer, and a model with no key", () => {
  const runs = manager([QWEN, KEYED, NOKEY, CLOUD]);
  runs.reach.mark(QWEN, false);
  assert.deepEqual(offered(runs), [KEYED.name, CLOUD_PROVIDER]);
  runs.reach.mark(QWEN, true);
  assert.deepEqual(offered(runs), [QWEN.name, KEYED.name, CLOUD_PROVIDER], "listed once its server answers");
});

test("a local model is offered only after a probe answered", () => {
  const runs = manager([QWEN, CLOUD]);
  runs.reach.probe = () => new Promise(() => {}); // never answers within the test
  assert.deepEqual(offered(runs), [CLOUD_PROVIDER]);
});

test("a picked local model that stops answering is passed over; it wins again once it is back", () => {
  const runs = manager([QWEN, KEYED, CLOUD], { agent: { decider: "local", provider: QWEN.name, plannerPinned: true } });
  runs.reach.mark(QWEN, true);
  assert.equal(runs.deciderInfo().provider, QWEN.name);
  runs.reach.mark(QWEN, false);
  assert.equal(runs.deciderInfo().provider, CLOUD_PROVIDER, "hosted on: the hosted default stands in");
  runs.reach.mark(QWEN, true);
  assert.equal(runs.deciderInfo().provider, QWEN.name, "the saved pick is kept");
});

test("with the hosted model off, another set-up model of the user's stands in, never the hosted one", () => {
  const runs = manager([KEYED, QWEN, CLOUD], { agent: { decider: "local", provider: QWEN.name, plannerPinned: true }, hosted: false });
  runs.reach.mark(QWEN, false);
  assert.equal(runs.deciderInfo().provider, KEYED.name);
});

test("a picked model whose key is gone is passed over", () => {
  const runs = manager([OLLAMA, NOKEY, CLOUD], { agent: { decider: "local", provider: NOKEY.name, plannerPinned: true } });
  runs.reach.mark(OLLAMA, true);
  assert.equal(runs.deciderInfo().provider, CLOUD_PROVIDER);
});

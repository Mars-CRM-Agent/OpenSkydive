// The hosted Mars-2.0 Flare is the product default (founder 2026-12-21, docs/account.md "Default model"): signed
// out with only the built-in Qwen4 preset, a task asks for sign-in (code no_model); a model the user set up keeps
// working signed out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLOUD_PROVIDER } from "../src/account/index.js";
import { DEFAULT_PROVIDER } from "../src/config.js";
import { RunManager } from "../src/agent/runs.js";
import { plannerName, ownPlanner, isPreset } from "../src/agent/planner-pick.js";
import { modelStatus } from "../src/status.js";
import { Reach } from "../src/agent/reach.js";

const OWN = { name: "my-key", baseUrl: "https://api.example.com/v1", model: "m", apiKey: "sk-test" };
const signedOut = { token: null, hostedProvider: () => null, hostedGap: () => null };

function rt({ providers = [{ ...DEFAULT_PROVIDER }], provider, agent = {}, account = signedOut, explicitProvider } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-pick-"));
  const cfg = { providers, provider: provider ?? providers[0], agent, logDir: dir, explicitProvider };
  return { cfg, account, log() {}, engine: { x: {} } };
}

const down = () => { const r = new Reach(async () => false); return r; };
const up = (p) => { const r = new Reach(async () => true); r.mark(p, true); return r; };

test("the shipped preset is recognised; an edited one is the user's own", () => {
  assert.equal(isPreset({ ...DEFAULT_PROVIDER }), true);
  assert.equal(isPreset({ ...DEFAULT_PROVIDER, baseUrl: "http://127.0.0.1:11434/v1" }), false);
  assert.equal(ownPlanner(rt({ providers: [{ ...DEFAULT_PROVIDER, model: "llama" }] }).cfg, {}, down()), DEFAULT_PROVIDER.name);
});

test("signed out with only the preset and no server: the hosted default, which asks for sign-in", async () => {
  const r = rt();
  assert.equal(plannerName(r, {}, down()), CLOUD_PROVIDER);
  const runs = new RunManager(r);
  runs.reach = down();
  runs.reach.mark(r.cfg.provider, false);
  assert.equal(runs.plannerUsable({}), false);
  const run = runs.start("open Calculator");
  await run.closed;
  assert.equal(run.result.code, "no_model");
  assert.match(run.result.text, /Sign in to use the default model, Mars-2\.0 Flare/);
  const a = modelStatus(r, {}, runs.channel).agent;
  assert.deepEqual(a, { provider: CLOUD_PROVIDER, model: "Mars-2.0 Flare", kind: "hosted", source: "cloud", sign_in: true });
});

test("signed out, a model the user set up keeps the task: own key, a menu pick, a running preset, OPENSKYDIVE_PROVIDER", () => {
  assert.equal(plannerName(rt({ providers: [OWN, { ...DEFAULT_PROVIDER }] }), {}, down()), "my-key");
  assert.equal(plannerName(rt({ agent: { provider: DEFAULT_PROVIDER.name } }), {}, down()), DEFAULT_PROVIDER.name);
  const r = rt();
  assert.equal(plannerName(r, {}, up(r.cfg.provider)), DEFAULT_PROVIDER.name);
  assert.equal(plannerName(rt({ explicitProvider: true }), {}, down()), DEFAULT_PROVIDER.name);
});

test("signed in without a hosted model, or with no account feature, the configured provider stays", () => {
  const noPlan = { token: "osd_x", hostedProvider: () => null, hostedGap: () => "no_plan" };
  assert.equal(plannerName(rt({ account: noPlan }), {}, down()), DEFAULT_PROVIDER.name);
  assert.equal(plannerName(rt({ account: null }), {}, down()), DEFAULT_PROVIDER.name);
});

test("signed in with a plan, the hosted model wins over the preset", () => {
  const hosted = { token: "osd_x", hostedProvider: (p) => p ?? CLOUD_PROVIDER, hostedGap: () => null };
  assert.equal(plannerName(rt({ account: hosted }), {}, down()), CLOUD_PROVIDER);
});

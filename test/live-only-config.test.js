// A live video service (Gemini Live, Doubao) has no HTTP endpoint, so it can plan but never read a screenshot. A
// config.json that lists only such an entry, or names it as the vision provider, must still start the service (#158).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, DEFAULT_PROVIDER } from "../src/config.js";
import { listProviders, removeProvider, setProvider, useProvider } from "../src/providers.js";
import { setDecider } from "../src/agent/decider.js";
import { Vision } from "../src/vision/index.js";

const LIVE = { name: "doubao-live", realtime: "doubao", model: "1.3.0.0", convention: "norm1000", stream: true };
const RELAY = { name: "relay", baseUrl: "https://relay.example.com/v1", model: "m", convention: "pixels", stream: true };

function config(raw) {
  const dir = mkdtempSync(join(tmpdir(), "osd-live-only-"));
  const file = join(dir, "config.json");
  if (raw) writeFileSync(file, JSON.stringify(raw));
  return { file, env: { OPENSKYDIVE_CONFIG: file, OPENSKYDIVE_KEYS_FILE: join(dir, "keys.json") }, read: () => JSON.parse(readFileSync(file, "utf8")) };
}

test("a live service as the only, first or named provider never becomes the vision provider", () => {
  for (const [raw, vision] of [
    [{ providers: [LIVE] }, DEFAULT_PROVIDER.name],
    [{ provider: LIVE.name, providers: [LIVE] }, DEFAULT_PROVIDER.name],
    [{ providers: [LIVE, RELAY] }, RELAY.name],
    [{ provider: LIVE.name, providers: [LIVE, RELAY] }, RELAY.name],
    [{ provider: "gone", providers: [LIVE, RELAY] }, RELAY.name],
  ]) {
    const cfg = loadConfig(config(raw).env);
    assert.equal(cfg.provider.name, vision, JSON.stringify(raw));
    assert.doesNotThrow(() => new Vision(cfg.provider));
    assert.ok(cfg.providers.some((p) => p.name === LIVE.name), "the live service stays listed for the planner");
    assert.ok(cfg.providers.some((p) => p.name === vision), "the vision provider is listed");
    if (raw.provider !== "gone") assert.equal(cfg.configWarning, undefined, "a live entry is no config fault");
  }
});

test("an entry without baseUrl falls back with a warning; OPENSKYDIVE_BASE_URL completes it", () => {
  const { env } = config({ provider: "half", providers: [{ name: "half", model: "m" }, RELAY] });
  const cfg = loadConfig(env);
  assert.equal(cfg.provider.name, RELAY.name);
  assert.match(cfg.configWarning, /"half".*no baseUrl/);
  assert.equal(loadConfig({ ...env, OPENSKYDIVE_BASE_URL: "http://127.0.0.1:1/v1" }).provider.name, "half");
  assert.throws(() => loadConfig({ ...env, OPENSKYDIVE_PROVIDER: "half" }), /no baseUrl/);
  const preset = loadConfig(config({ providers: [{ name: DEFAULT_PROVIDER.name, model: "qwen4" }] }).env);
  assert.deepEqual([preset.provider.baseUrl, preset.providers.length], [DEFAULT_PROVIDER.baseUrl, 1]);
});

test("picking a live service on a fresh install keeps the built-in preset in the file, and the next start works", () => {
  const c = config();
  const cfg = loadConfig(c.env);
  const runs = {
    rt: { cfg }, plannerName: () => DEFAULT_PROVIDER.name,
    channel: { delegates: () => false, bridgesInfo: () => [] },
  };
  setDecider(runs, { realtime: true, provider: LIVE.name });
  assert.deepEqual(c.read().providers.map((p) => p.name), [DEFAULT_PROVIDER.name, LIVE.name]);
  const next = loadConfig(c.env);
  assert.equal(next.provider.name, DEFAULT_PROVIDER.name);
  assert.deepEqual([next.agent.realtime, next.agent.provider], [true, LIVE.name]);
  assert.doesNotThrow(() => new Vision(next.provider));
});

test("provider edits on a live-only file keep a vision provider", () => {
  const c = config({ provider: LIVE.name, providers: [LIVE] });
  assert.equal(listProviders(c.file, { env: c.env }).vision, DEFAULT_PROVIDER.name);
  assert.throws(() => useProvider(c.file, { name: LIVE.name, for: "vision" }), /live video service/);
  assert.equal(useProvider(c.file, { name: LIVE.name }).switched, "planner");
  setProvider(c.file, { name: RELAY.name, base_url: RELAY.baseUrl, model: "m", use: true }, { env: c.env });
  assert.equal(c.read().provider, RELAY.name);
  removeProvider(c.file, { name: RELAY.name }, { env: c.env });
  assert.equal(c.read().provider, DEFAULT_PROVIDER.name);
});

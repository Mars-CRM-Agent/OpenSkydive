// Issue #246, founder 2026-12-31: a live video service with no key is not offered in the command bar's Agent menu
// (ready.js); Settings › Model is where its key goes; a key failure of a live service says so (fallback.live), so the apps
// can name the way out: turn Live video off in the Agent menu. Configured keys and the hosted Mars-Live are unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { RunManager } from "../src/agent/runs.js";
import { CloudFallback } from "../src/agent/fallback.js";
import { CLOUD_PROVIDER, LIVE_PROVIDER } from "../src/account/index.js";
import { Engine } from "../src/engine.js";

const OWN = { name: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-3-flash", apiKey: "k" };
const CLOUD = { name: CLOUD_PROVIDER, baseUrl: "http://127.0.0.1:9/v1", model: "Mars-2.0 Flare" };
const DOUBAO = { name: "doubao-live", realtime: "doubao", model: "1.3.0.0", baseUrl: "" };
const MARS_LIVE = { name: LIVE_PROVIDER, baseUrl: "ws://127.0.0.1:9/live", realtime: "mars-live", model: "Mars-Live 1.0", apiKey: "token" };

// No key from the environment or a saved file leaks into the test.
const dir = mkdtempSync(join(tmpdir(), "osd-livekey-"));
process.env.OPENSKYDIVE_KEYS_FILE = join(dir, "provider-keys.json");
for (const k of Object.keys(process.env)) if (k.startsWith("OPENSKYDIVE_KEY_")) delete process.env[k];

function manager(providers, planner = null) {
  const file = join(mkdtempSync(join(dir, "c-")), "config.json");
  writeFileSync(file, JSON.stringify({ provider: OWN.name, providers: providers.filter((p) => p.name !== CLOUD_PROVIDER && p.name !== LIVE_PROVIDER) }));
  const rt = {
    cfg: { file, provider: { ...OWN }, providers: providers.map((p) => ({ ...p })), agent: {}, logDir: dir },
    account: { token: "t", hostedProvider: () => null }, run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {},
  };
  return new RunManager(rt, {
    planner: () => planner,
    fallback: (p) => new CloudFallback({ provider: p, providers: rt.cfg.providers, account: rt.account, build: () => null }),
  });
}

const lives = (runs) => runs.deciderInfo().providers.filter((p) => p.kind === "streaming").map((p) => p.name);

test("a live service with no key is not offered in the menu; one with a key and the hosted Mars-Live are", () => {
  assert.deepEqual(lives(manager([OWN, CLOUD, MARS_LIVE])), [LIVE_PROVIDER]);
  assert.deepEqual(lives(manager([OWN, CLOUD, DOUBAO])), [], "listed in config.json, still no key");
  assert.deepEqual(lives(manager([OWN, CLOUD, { ...DOUBAO, apiKey: "dk" }])), ["doubao-live"]);
  process.env.OPENSKYDIVE_KEY_DOUBAO_LIVE = "from-the-keychain";
  try { assert.deepEqual(lives(manager([OWN, CLOUD, DOUBAO])), ["doubao-live"], "a key the app passes"); }
  finally { delete process.env.OPENSKYDIVE_KEY_DOUBAO_LIVE; }
  assert.ok(manager([OWN, CLOUD, MARS_LIVE]).deciderInfo().providers.every((p) => p.needs_key === undefined), "nothing is offered only to say it needs a key");
});

test("a key failure of a live service tells the apps it was live video; other planners are unchanged", async () => {
  const fail = (err) => ({ async turn() { throw err; }, close() {} });
  const cases = [
    [DOUBAO, new Error("doubao-live: no API key; paste a Doubao speech API key in Settings"), { reason: "key", from: "Doubao Seed-Realtime 1.0", live: true }],
    [OWN, new Error("gemini: HTTP 401 invalid api key"), { reason: "key", from: "gemini-3-flash" }],
  ];
  for (const [p, err, want] of cases) {
    const runs = manager([OWN, CLOUD, DOUBAO], fail(err));
    runs.rt.cfg.agent = { decider: "local", provider: p.name, ...(p.realtime && { realtime: true }) };
    const events = [];
    runs.subscribe?.((e) => events.push(e));
    const r = await runs.start("open calculator", { provider: p.name }).done;
    const fin = events.find((e) => e.type === "final") ?? r;
    assert.deepEqual(fin.fallback, want);
  }
});

test("realtime audio in the Voice menu is offered only with a Gemini Live key (decider.live_audio)", () => {
  const LIVE = { name: "gemini-live", realtime: "gemini-live", model: "gemini-3.1-flash-live-preview", baseUrl: "" };
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    assert.equal(manager([OWN, CLOUD]).deciderInfo().live_audio, false, "no entry, no key");
    assert.equal(manager([OWN, CLOUD, LIVE]).deciderInfo().live_audio, false, "an entry with no key");
    assert.equal(manager([OWN, CLOUD, { ...LIVE, apiKey: "gk" }]).deciderInfo().live_audio, true);
    process.env.GEMINI_API_KEY = "from-the-environment";
    assert.equal(manager([OWN, CLOUD]).deciderInfo().live_audio, true, "the environment key the listener falls back to");
    delete process.env.GEMINI_API_KEY;
    process.env.OPENSKYDIVE_KEY_GEMINI_LIVE = "from-the-keychain";
    try { assert.equal(manager([OWN, CLOUD, LIVE]).deciderInfo().live_audio, true, "a key the app passes"); }
    finally { delete process.env.OPENSKYDIVE_KEY_GEMINI_LIVE; }
  } finally { if (saved === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = saved; }
});

test("voice-direct's listener uses the account's Mars-Live with the token in a header", async () => {
  const { liveProvider, openLive } = await import("../src/voice/live.js");
  const providers = [{ name: "gemini-live", realtime: "gemini-live", apiKey: "own" }, { name: "openskydive-cloud-live", realtime: "mars-live", baseUrl: "wss://relay.example/live", apiKey: "tok", model: "Mars-Live" }];
  assert.equal(liveProvider(providers, undefined, { hosted: true }).provider.name, "openskydive-cloud-live");
  assert.equal(liveProvider(providers).provider.name, "gemini-live");
  let seen;
  const connect = async (url, opts) => { seen = { url, opts }; throw new Error("stop here"); };
  await assert.rejects(openLive({ provider: providers[1], apiKey: "tok", connect }), /stop here/);
  assert.equal(seen.url, "wss://relay.example/live", "no key in the URL");
  assert.equal(seen.opts.headers.authorization, "Bearer tok");
});

test("a Mars-Live generation is priced as the relay prices it, times the billing markup", async () => {
  const { liveCredits } = await import("../src/agent/live-cost.js");
  // 1M audio tokens in ($3) and 1M text tokens out ($4.5): $7.5 x 3 x 100 credits per dollar.
  const c = liveCredits({ promptTokenCount: 1e6, promptTokensDetails: [{ modality: "AUDIO", tokenCount: 1e6 }], responseTokenCount: 1e6, responseTokensDetails: [{ modality: "TEXT", tokenCount: 1e6 }] });
  assert.equal(c.credits, 2250);
  assert.equal(liveCredits({}), null);
});

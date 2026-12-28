import { once } from "node:events";
// Relay providers (docs/relay-providers.md): config.json edits keep other keys, keys go to the 0600 key file and
// never into config.json or results, the MCP actions test before switching, and a restricted token cannot write.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { normalizeBaseUrl, checkName, setProvider, useProvider, removeProvider, listProviders, redact } from "../src/providers.js";
import { resolveApiKey } from "../src/config.js";
import { testProvider } from "../src/provider-test.js";
import { providerOp } from "../src/provider-ops.js";
import { executeAction, searchActions } from "../src/discovery/index.js";

const KEY = "sk-fake-relay-0123456789abcdef";

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "osd-providers-"));
  const file = join(dir, "config.json");
  writeFileSync(file, JSON.stringify({ pollMs: 300, providers: [{ name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4" }], provider: "local-qwen4", agent: { speed: "fast" } }));
  const env = { OPENSKYDIVE_KEYS_FILE: join(dir, "keys.json") };
  return { dir, file, env, done: () => rmSync(dir, { recursive: true, force: true }) };
}

// A fake relay: answers chat completions and /models only with the right bearer key.
async function relay(model = "gpt-4o") {
  const seen = [];
  const srv = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    seen.push({ url: req.url, auth: req.headers.authorization, body });
    if (req.headers.authorization !== `Bearer ${KEY}`) { res.writeHead(401).end(`{"error":"invalid key ${req.headers.authorization}"}`); return; }
    if (req.url === "/v1/models") { res.end(JSON.stringify({ data: [{ id: model }, { id: "other" }] })); return; }
    if (req.url === "/v1/chat/completions") {
      if (JSON.parse(body).model !== model) { res.writeHead(400).end('{"error":"model not found"}'); return; }
      res.end(JSON.stringify({ choices: [{ message: { content: "OK" } }] }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${srv.address().port}`, seen, close: () => srv.close() };
}

test("normalizeBaseUrl adds /v1 and drops endpoints and slashes", () => {
  assert.equal(normalizeBaseUrl("https://relay.example.com"), "https://relay.example.com/v1");
  assert.equal(normalizeBaseUrl("https://relay.example.com/v1/"), "https://relay.example.com/v1");
  assert.equal(normalizeBaseUrl("https://relay.example.com/v1/chat/completions"), "https://relay.example.com/v1");
  assert.equal(normalizeBaseUrl(" https://x.example/api/openai/v1 "), "https://x.example/api/openai/v1");
  assert.throws(() => normalizeBaseUrl("relay.example.com"), /full URL/);
  assert.throws(() => normalizeBaseUrl("ftp://relay.example.com"), /http/);
});

test("checkName refuses hosted names and names whose key variable collides", () => {
  assert.throws(() => checkName("openskydive-cloud"), /reserved/);
  assert.throws(() => checkName("my relay"), /letters/);
  assert.throws(() => checkName("my_relay", [{ name: "my-relay" }]), /too close/);
  assert.equal(checkName("my-relay", [{ name: "my-relay" }]), "my-relay");
});

test("setProvider keeps other keys, stores the key in the 0600 file only, and resolveApiKey reads it", () => {
  const s = sandbox();
  try {
    const r = setProvider(s.file, { name: "relay", base_url: "https://relay.example.com", api_key: KEY, model: "gpt-4o" }, { env: s.env });
    assert.deepEqual([r.added, r.base_url, r.key], [true, "https://relay.example.com/v1", "saved"]);
    const text = readFileSync(s.file, "utf8");
    assert.ok(!text.includes(KEY));
    const root = JSON.parse(text);
    assert.equal(root.pollMs, 300);
    assert.equal(root.agent.speed, "fast");
    assert.equal(root.provider, "local-qwen4");
    if (process.platform !== "win32") assert.equal(statSync(s.env.OPENSKYDIVE_KEYS_FILE).mode & 0o777, 0o600); // Windows has no POSIX modes
    assert.equal(resolveApiKey(root.providers[1], s.env), KEY);
    assert.ok(!JSON.stringify(r).includes(KEY));
  } finally { s.done(); }
});

test("useProvider switches vision, planner or both; removeProvider hands over and drops the key", () => {
  const s = sandbox();
  try {
    setProvider(s.file, { name: "relay", base_url: "https://relay.example.com/v1", api_key: KEY, model: "gpt-4o" }, { env: s.env });
    useProvider(s.file, { name: "relay", for: "planner" });
    let l = listProviders(s.file, { env: s.env });
    assert.deepEqual([l.vision, l.planner], ["local-qwen4", "relay"]);
    useProvider(s.file, { name: "relay" });
    l = listProviders(s.file, { env: s.env, hosted: "openskydive-cloud" });
    assert.deepEqual([l.vision, l.planner], ["relay", "openskydive-cloud"]);
    assert.match(l.planner_note, /hosted/);
    assert.throws(() => useProvider(s.file, { name: "nope" }), /unknown provider/);
    removeProvider(s.file, { name: "relay" }, { env: s.env });
    l = listProviders(s.file, { env: s.env });
    assert.equal(l.vision, "local-qwen4");
    assert.equal(JSON.parse(readFileSync(s.env.OPENSKYDIVE_KEYS_FILE, "utf8")).relay, undefined);
    assert.throws(() => removeProvider(s.file, { name: "local-qwen4" }, { env: s.env }), /last provider/);
  } finally { s.done(); }
});

test("testProvider proves URL, key and model together and never echoes the key", async () => {
  const r = await relay();
  try {
    const ok = await testProvider({ name: "t", baseUrl: r.url, model: "gpt-4o", apiKey: KEY });
    assert.equal(ok.ok, true);
    assert.equal(ok.model_listed, true);
    const badKey = await testProvider({ name: "t", baseUrl: r.url, model: "gpt-4o", apiKey: "sk-wrong-key-0000000000" });
    assert.equal(badKey.status, 401);
    assert.match(badKey.hint, /key was refused/);
    assert.equal(badKey.reason, "key");
    assert.ok(!badKey.error.includes("sk-wrong-key-0000000000"));
    const badModel = await testProvider({ name: "t", baseUrl: r.url, model: "gpt-5", apiKey: KEY });
    assert.equal(badModel.ok, false);
    assert.equal(badModel.model_listed, false);
    assert.deepEqual(badModel.models, ["gpt-4o", "other"]);
    const down = await testProvider({ name: "t", baseUrl: "http://127.0.0.1:9/v1", model: "x" });
    assert.match(down.error, /unreachable/);
    assert.equal(down.models, undefined);
    const gone = createServer().listen(0, "127.0.0.1");
    await once(gone, "listening");
    const { port } = gone.address();
    await new Promise((done) => gone.close(done));
    assert.equal((await testProvider({ name: "t", baseUrl: `http://127.0.0.1:${port}/v1`, model: "x" })).reason, "local");
    const wrongPath = await testProvider({ name: "t", baseUrl: `${r.url}/nope`, model: "gpt-4o", apiKey: KEY, format: "openai" });
    assert.equal(wrongPath.reason, "endpoint");
  } finally { r.close(); }
});

test("redact masks literal keys and key-shaped strings", () => {
  assert.equal(redact(`bad ${KEY} and Bearer abc.def`, KEY), "bad *** and Bearer ***");
  assert.equal(redact("token sk-abcdefghijkl"), "token sk-***");
});

test("providers.set over MCP tests first, switches on success, and applies without a restart", async () => {
  const s = sandbox();
  const r = await relay();
  const prev = process.env.OPENSKYDIVE_KEYS_FILE;
  process.env.OPENSKYDIVE_KEYS_FILE = s.env.OPENSKYDIVE_KEYS_FILE;
  const lines = [];
  const rt = { cfg: { file: s.file, providers: [{ name: "local-qwen4" }], provider: { name: "local-qwen4" } }, log: (m) => lines.push(m) };
  try {
    const hits = JSON.parse(searchActions({ query: "中转站" }).content[0].text).data.map((a) => a.id);
    assert.ok(hits.includes("providers.set"));
    const bad = await executeAction(rt, { action_id: "providers.set", input: { name: "relay", base_url: r.url, api_key: KEY, model: "gpt-5", use: true } });
    const b = bad.structuredContent;
    assert.equal(b.ok, false);
    assert.equal(b.switched, null);
    assert.equal(b.vision, "local-qwen4");
    const good = await executeAction(rt, { action_id: "providers.set", input: { name: "relay", model: "gpt-4o", use: true } });
    const g = good.structuredContent;
    assert.deepEqual([g.ok, g.switched, g.vision, g.planner, g.test.ok], [true, "both", "relay", "relay", true]);
    assert.equal(rt.cfg.provider.name, "relay");
    assert.equal(rt.cfg.agent.provider, "relay");
    assert.ok(r.seen.some((x) => x.url === "/v1/chat/completions" && x.auth === `Bearer ${KEY}`));
    for (const out of [JSON.stringify(bad), JSON.stringify(good), lines.join("\n"), readFileSync(s.file, "utf8")]) assert.ok(!out.includes(KEY));
    const denied = await executeAction(rt, { action_id: "providers.use", input: { name: "local-qwen4" } }, "c", { grant: { id: "t1", allowedApps: ["x"] } });
    assert.equal(denied.structuredContent.error, "token_scope_denied");
    const listed = await providerOp(rt, "list");
    assert.equal(listed.providers.find((p) => p.name === "relay").key, "saved");
  } finally {
    if (prev === undefined) delete process.env.OPENSKYDIVE_KEYS_FILE; else process.env.OPENSKYDIVE_KEYS_FILE = prev;
    r.close();
    s.done();
  }
});

test("providers.set(use) and providers.use turn off use_hosted when switching planner, not for vision-only", async () => {
  const s = sandbox();
  const r = await relay();
  const prev = process.env.OPENSKYDIVE_KEYS_FILE;
  process.env.OPENSKYDIVE_KEYS_FILE = s.env.OPENSKYDIVE_KEYS_FILE;
  let useHosted = true;
  const account = {
    hostedProvider: () => (useHosted ? "openskydive-cloud" : null),
    setUseHosted: (on) => { useHosted = !!on; return { use_hosted: useHosted }; },
  };
  const rt = { cfg: { file: s.file, providers: [{ name: "local-qwen4" }], provider: { name: "local-qwen4" } }, account, log: () => {} };
  try {
    const setRes = await providerOp(rt, "set", { name: "relay", base_url: r.url, api_key: KEY, model: "gpt-4o", use: true });
    assert.equal(setRes.ok, true);
    assert.equal(useHosted, false);
    assert.equal(setRes.planner, "relay");
    assert.equal(setRes.planner_note, undefined);
    // Turning hosted back on, then switching vision only must keep use_hosted on.
    useHosted = true;
    const visRes = await providerOp(rt, "use", { name: "relay", for: "vision" });
    assert.equal(visRes.ok, true);
    assert.equal(useHosted, true);
    assert.equal(visRes.planner, "openskydive-cloud");
    // Switching both (the Relay card's Use button) turns use_hosted off again.
    const bothRes = await providerOp(rt, "use", { name: "relay", for: "both" });
    assert.equal(bothRes.ok, true);
    assert.equal(useHosted, false);
    assert.equal(bothRes.planner, "relay");
    assert.equal(bothRes.planner_note, undefined);
  } finally {
    if (prev === undefined) delete process.env.OPENSKYDIVE_KEYS_FILE; else process.env.OPENSKYDIVE_KEYS_FILE = prev;
    r.close();
    s.done();
  }
});

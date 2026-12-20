// Anthropic-format relays and fallbacks through the provider operations an agent calls over MCP
// (providers.set/test/list/remove, src/provider-ops.js): format detection, saved format and auth, fallbacks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { executeAction } from "../src/discovery/index.js";
import { providerOp } from "../src/provider-ops.js";
import { KEY, anthropicRelay, openaiRelay } from "./relay-fakes.js";

async function withService(fn) {
  const dir = mkdtempSync(join(tmpdir(), "osd-relay-ops-"));
  const file = join(dir, "config.json");
  writeFileSync(file, JSON.stringify({ providers: [{ name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4" }], provider: "local-qwen4" }));
  const prev = process.env.OPENSKYDIVE_KEYS_FILE;
  process.env.OPENSKYDIVE_KEYS_FILE = join(dir, "keys.json");
  const lines = [];
  const rt = { cfg: { file, providers: [{ name: "local-qwen4" }], provider: { name: "local-qwen4" } }, log: (m) => lines.push(m) };
  try { await fn({ rt, file, lines }); } finally {
    if (prev === undefined) delete process.env.OPENSKYDIVE_KEYS_FILE; else process.env.OPENSKYDIVE_KEYS_FILE = prev;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("providers.set finds an Anthropic-only relay by itself, saves its format, switches, and never echoes the key", async () => {
  const ant = await anthropicRelay({ auth: "bearer" });
  try {
    await withService(async ({ rt, file, lines }) => {
      const r = await executeAction(rt, { action_id: "providers.set", input: { name: "claude-relay", base_url: `${ant.url}/v1/messages`, api_key: KEY, model: "claude-fake", use: true } });
      const s = r.structuredContent;
      assert.deepEqual([s.ok, s.switched, s.saved.format, s.test.format, s.test.auth], [true, "both", "anthropic", "anthropic", "bearer"]);
      const entry = JSON.parse(readFileSync(file, "utf8")).providers.find((p) => p.name === "claude-relay");
      assert.deepEqual([entry.format, entry.auth, entry.baseUrl], ["anthropic", "bearer", `${ant.url}/v1`]);
      assert.equal(rt.cfg.provider.format, "anthropic");
      const listed = await providerOp(rt, "list");
      assert.equal(listed.providers.find((p) => p.name === "claude-relay").format, "anthropic");
      const t = await executeAction(rt, { action_id: "providers.test", input: { name: "claude-relay" } });
      assert.equal(t.structuredContent.ok, true);
      for (const out of [JSON.stringify(r), JSON.stringify(t), lines.join("\n"), readFileSync(file, "utf8")]) assert.ok(!out.includes(KEY));
    });
  } finally { await ant.close(); }
});

test("an explicit format is kept without probing the other one, and fallbacks are checked, saved and cleaned up", async () => {
  const oai = await openaiRelay();
  const ant = await anthropicRelay();
  try {
    await withService(async ({ rt, file }) => {
      const a = await providerOp(rt, "set", { name: "oai", base_url: oai.url, api_key: KEY, model: "gpt-fake", format: "openai" });
      assert.equal(a.saved.format, "openai");
      assert.equal(oai.seen.length, 0, "no probe for an explicit format without use");
      const b = await providerOp(rt, "set", { name: "ant", base_url: ant.url, api_key: KEY, model: "claude-fake", format: "anthropic", fallbacks: ["oai", "local-qwen4"] });
      assert.equal(b.saved.base_url, `${ant.url}/v1`);
      assert.deepEqual(b.saved.fallbacks, ["oai", "local-qwen4"]);
      const self = await providerOp(rt, "set", { name: "ant", fallbacks: ["ant"] });
      assert.match(self.error, /itself/);
      const unknown = await providerOp(rt, "set", { name: "ant", fallbacks: ["nope"] });
      assert.match(unknown.error, /unknown fallback/);
      assert.deepEqual(rt.cfg.providers.find((p) => p.name === "ant").fallbacks, ["oai", "local-qwen4"]);
      await providerOp(rt, "remove", { name: "oai" });
      assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).providers.find((p) => p.name === "ant").fallbacks, ["local-qwen4"]);
      const cleared = await providerOp(rt, "set", { name: "ant", fallbacks: [] });
      assert.equal(cleared.saved.fallbacks, undefined);
    });
  } finally { await oai.close(); await ant.close(); }
});

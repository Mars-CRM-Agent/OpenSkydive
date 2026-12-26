// Model card marks (src/model-brand.js): the brand follows the model id, then the host, then the name, so a relay
// serving DeepSeek shows DeepSeek and a custom model nobody can name keeps its initials tile. Fake configs only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { modelBrand } from "../src/model-brand.js";
import { listProviders } from "../src/providers.js";

const BRANDS = new URL("../app/Resources/Brands/", import.meta.url);

test("the five cards of the founder's Settings page get their makers' marks", () => {
  assert.equal(modelBrand({ name: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" }), "deepseek");
  assert.equal(modelBrand({ name: "deepseek-aisa", baseUrl: "https://api.aisa.one/v1", model: "deepseek-v4.1-flash" }), "deepseek");
  assert.equal(modelBrand({ name: "gemini-flash-lite", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash-lite" }), "gemini");
  assert.equal(modelBrand({ name: "gemini-live", realtime: "gemini-live", model: "gemini-3.1-flash-live-preview" }), "gemini");
  assert.equal(modelBrand({ name: "doubao-live", realtime: "doubao", model: "1.3.0.0" }), "doubao");
});

test("the model decides, not the name the user typed", () => {
  // A relay (中转站) named after itself still shows the model's maker.
  assert.equal(modelBrand({ name: "aisa", baseUrl: "https://api.aisa.one/v1", model: "deepseek-v4.1-flash" }), "deepseek");
  assert.equal(modelBrand({ name: "my-gemini", baseUrl: "https://api.aisa.one/v1", model: "gpt-5.6-sol" }), "openai");
  assert.equal(modelBrand({ name: "router", baseUrl: "https://openrouter.ai/api/v1", model: "anthropic/claude-sonnet-5" }), "claude");
  assert.equal(modelBrand({ name: "x", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen3-vl-plus" }), "qwen");
  assert.equal(modelBrand({ name: "x", base_url: "https://ark.cn-beijing.volces.com/api/v3", model: "doubao-seed-1-6-vision" }), "doubao");
});

test("a maker's own host names the brand when the model id does not", () => {
  assert.equal(modelBrand({ name: "ds", baseUrl: "https://api.deepseek.com", model: "chat-latest" }), "deepseek");
  assert.equal(modelBrand({ name: "oa", baseUrl: "https://api.openai.com/v1", model: "ft:custom-1" }), "openai");
  assert.equal(modelBrand({ name: "an", baseUrl: "https://api.anthropic.com", model: "custom", format: "anthropic" }), "claude");
});

test("Mars models keep the Mars mark", () => {
  assert.equal(modelBrand({ name: "mars", baseUrl: "https://api.marsdata.ai/v1", model: "flare" }), "mars");
  assert.equal(modelBrand({ name: "relay", baseUrl: "https://api.aisa.one/v1", model: "mars-2.0-flare" }), "mars");
});

test("a custom model nobody can name keeps the initials tile", () => {
  assert.equal(modelBrand({ name: "my-model", baseUrl: "http://127.0.0.1:8000/v1", model: "local-7b" }), null);
  assert.equal(modelBrand({ name: "aisa", baseUrl: "https://api.aisa.one/v1", model: "kimi-k3" }), null);
  // Hosts that serve many makers name no brand on their own.
  assert.equal(modelBrand({ name: "ark", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", model: "ep-20261225-abcde" }), null);
  assert.equal(modelBrand({ name: "ali", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "glm-5" }), null);
  // Words that only contain a brand's letters do not match.
  assert.equal(modelBrand({ name: "geminiish", model: "togpt-1", baseUrl: "https://example.com/v1" }), null);
  assert.equal(modelBrand({}), null);
  assert.equal(modelBrand({ name: "bad", baseUrl: "not a url", model: "" }), null);
});

test("every brand the rule can name ships as a file in Resources/Brands", () => {
  for (const b of ["deepseek", "gemini", "doubao", "claude", "qwen", "openai", "mars"]) assert.ok(existsSync(new URL(`${b}.png`, BRANDS)), b);
});

test("the provider list carries brand only when one is known", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-brand-"));
  try {
    const file = join(dir, "config.json");
    writeFileSync(file, JSON.stringify({ providers: [
      { name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4" },
      { name: "deepseek-aisa", baseUrl: "https://api.aisa.one/v1", model: "deepseek-v4.1-flash" },
      { name: "mine", baseUrl: "http://127.0.0.1:9000/v1", model: "local-7b" },
    ], provider: "local-qwen4" }));
    const { providers } = listProviders(file, { env: { OPENSKYDIVE_KEYS_FILE: join(dir, "keys.json") } });
    assert.equal(providers.find((p) => p.name === "deepseek-aisa").brand, "deepseek");
    assert.equal("brand" in providers.find((p) => p.name === "mine"), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

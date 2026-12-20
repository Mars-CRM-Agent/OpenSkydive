// Anthropic-format relays (docs/relay-providers.md): the request and response conversion, the planner and the
// vision provider over a fake Anthropic-only relay, format and auth detection, and failover to fallbacks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toAnthropic } from "../src/relay/anthropic-request.js";
import { fromMessage } from "../src/relay/anthropic-response.js";
import { postChat, headersFor } from "../src/relay/transport.js";
import { fallbacksOf, setProviderSource } from "../src/relay/chain.js";
import { ChatBrain } from "../src/agent/chat.js";
import { Provider } from "../src/vision/provider.js";
import { Vision } from "../src/vision/index.js";
import { normalizeBaseUrl } from "../src/providers.js";
import { testProvider } from "../src/provider-test.js";
import { KEY, anthropicRelay, openaiRelay } from "./relay-fakes.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000002000000020806000000", "hex");

test("toAnthropic: system, tool calls, merged tool results, images, tool_choice, dropped extras", () => {
  const out = toAnthropic({
    model: "claude-x", stream: true, max_tokens: 512, chat_template_kwargs: { reasoning_effort: "off" }, reasoning_effort: "low", tool_choice: "none",
    tools: [{ type: "function", function: { name: "act", description: "do", parameters: { type: "object", properties: { app: { type: "string" } } } } }],
    messages: [
      { role: "system", content: "You plan." },
      { role: "user", content: "open calc" },
      { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "act", arguments: "{\"app\":\"calc\"}" } }, { id: "c2", type: "function", function: { name: "act", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: "done" },
      { role: "tool", tool_call_id: "c2", content: "done too" },
      { role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }, { type: "text", text: "Screenshot" }] },
      { role: "system", content: "Wrap up now." },
    ],
  });
  assert.equal(out.system, "You plan.");
  assert.equal(out.max_tokens, 512);
  assert.equal(out.stream, true);
  assert.equal(out.chat_template_kwargs, undefined);
  assert.equal(out.reasoning_effort, undefined);
  assert.deepEqual(out.tool_choice, { type: "none" });
  assert.deepEqual(out.tools[0], { name: "act", description: "do", input_schema: { type: "object", properties: { app: { type: "string" } } } });
  assert.deepEqual(out.messages.map((m) => m.role), ["user", "assistant", "user"]);
  assert.deepEqual(out.messages[1].content, [
    { type: "tool_use", id: "c1", name: "act", input: { app: "calc" } }, { type: "tool_use", id: "c2", name: "act", input: {} },
  ]);
  const last = out.messages[2].content;
  assert.deepEqual(last.slice(0, 2).map((b) => [b.type, b.tool_use_id]), [["tool_result", "c1"], ["tool_result", "c2"]]);
  assert.deepEqual(last[2], { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } });
  assert.deepEqual(last.at(-1), { type: "text", text: "Wrap up now." });
});

test("fromMessage maps text, tool use, stop reason and usage", () => {
  const r = fromMessage({ id: "m", model: "c", stop_reason: "tool_use", usage: { input_tokens: 3, output_tokens: 4 },
    content: [{ type: "text", text: "hi" }, { type: "tool_use", id: "t", name: "act", input: { a: 1 } }] });
  assert.equal(r.choices[0].message.content, "hi");
  assert.equal(r.choices[0].finish_reason, "tool_calls");
  assert.deepEqual(r.choices[0].message.tool_calls[0].function, { name: "act", arguments: "{\"a\":1}" });
  assert.equal(r.usage.total_tokens, 7);
});

test("headers: Anthropic relays get x-api-key or bearer and a version, OpenAI ones a bearer", () => {
  assert.deepEqual(headersFor({ format: "anthropic" }, "k"), { "content-type": "application/json", "anthropic-version": "2023-06-01", "x-api-key": "k" });
  assert.equal(headersFor({ format: "anthropic", auth: "bearer" }, "k").authorization, "Bearer k");
  assert.equal(headersFor({}, "k").authorization, "Bearer k");
});

test("normalizeBaseUrl per format: Anthropic bases end in /v1 and lose /messages", () => {
  assert.equal(normalizeBaseUrl("https://relay.example.com", "anthropic"), "https://relay.example.com/v1");
  assert.equal(normalizeBaseUrl("https://relay.example.com/v1/messages", "anthropic"), "https://relay.example.com/v1");
  assert.equal(normalizeBaseUrl("https://x.example/api/anthropic", "anthropic"), "https://x.example/api/anthropic/v1");
  assert.equal(normalizeBaseUrl("https://x.example/api/openai"), "https://x.example/api/openai");
});

test("planner over an Anthropic-only relay: streamed text, thinking and tool calls arrive as OpenAI deltas", async () => {
  const relay = await anthropicRelay({ reply: () => ({ thinking: "hmm", text: "Opening.", tools: [{ id: "tu_1", name: "act", input: { app: "calc", plan: ["7", "+"] } }] }) });
  try {
    const brain = new ChatBrain({ name: "ant", baseUrl: `${relay.url}/v1`, model: "claude-fake", format: "anthropic", apiKey: KEY });
    const calls = [];
    let thought = "";
    const r = await brain.turn({ messages: [{ role: "system", content: "sys" }, { role: "user", content: "go" }], tools: [{ type: "function", function: { name: "act", parameters: { type: "object" } } }], onToolCall: (c) => calls.push(c), onThought: (t) => { thought += t; } });
    assert.equal(r.text, "Opening.");
    assert.equal(thought, "hmm");
    assert.equal(r.finishReason, "tool_calls");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, "tu_1");
    assert.deepEqual(JSON.parse(calls[0].function.arguments), { app: "calc", plan: ["7", "+"] });
    const sent = relay.seen.at(-1);
    assert.equal(sent.url, "/v1/messages");
    assert.equal(sent.headers["x-api-key"], KEY);
    assert.equal(sent.body.system, "sys");
  } finally { await relay.close(); }
});

test("vision over an Anthropic-only relay: the image goes as a base64 block, the answer streams back", async () => {
  const relay = await anthropicRelay({ reply: () => ({ text: "(120, 45)" }) });
  try {
    const p = new Provider({ name: "ant", baseUrl: `${relay.url}/v1`, model: "claude-fake", format: "anthropic", apiKey: KEY, convention: "pixels" });
    const r = await p.ask({ mime: "image/png", bytes: PNG }, "where?", { system: "ground" });
    assert.equal(r.text, "(120, 45)");
    assert.equal(relay.seen.at(-1).body.messages[0].content[0].type, "image");
    assert.equal(p.meter.used, 17);
  } finally { await relay.close(); }
});

test("testProvider: auto finds the Anthropic format and a bearer-only relay, and lists its models", async () => {
  const plain = await anthropicRelay();
  const bearer = await anthropicRelay({ auth: "bearer" });
  try {
    const a = await testProvider({ baseUrl: plain.url, model: "claude-fake", apiKey: KEY, format: "auto" });
    assert.equal(a.ok, true);
    assert.equal(a.format, "anthropic");
    assert.equal(a.base_url, `${plain.url}/v1`);
    assert.equal(a.model_listed, true);
    const b = await testProvider({ baseUrl: bearer.url, model: "claude-fake", apiKey: KEY, format: "anthropic" });
    assert.equal(b.ok, true);
    assert.equal(b.auth, "bearer");
    const wrong = await testProvider({ baseUrl: plain.url, model: "nope", apiKey: KEY, format: "anthropic" });
    assert.equal(wrong.ok, false);
    assert.match(wrong.hint, /Anthropic Messages endpoint|model/);
    assert.deepEqual(wrong.models, ["claude-fake", "claude-other"]);
    assert.ok(!JSON.stringify([a, b, wrong]).includes(KEY));
  } finally { await plain.close(); await bearer.close(); }
});

test("testProvider gives a reasoning model room when max_tokens 1 is refused", async () => {
  const relay = await openaiRelay({ minTokens: 64 });
  try {
    const r = await testProvider({ baseUrl: `${relay.url}/v1`, model: "gpt-fake", apiKey: KEY, format: "openai" });
    assert.equal(r.ok, true);
    assert.deepEqual(relay.seen.filter((x) => x.url === "/v1/chat/completions").map((x) => x.body.max_tokens), [1, 512]);
  } finally { await relay.close(); }
});

test("postChat keeps a relay's failed status and text", async () => {
  const relay = await anthropicRelay();
  try {
    const res = await postChat({ baseUrl: `${relay.url}/v1`, format: "anthropic" }, { model: "claude-fake", messages: [] }, { key: "wrong" });
    assert.equal(res.status, 401);
    assert.match(await res.text(), /authentication_error/);
  } finally { await relay.close(); }
});

test("failover: the planner moves to the next provider on a server error, and skips the failed one for a while", async () => {
  const down = await openaiRelay({ status: 503 });
  const ant = await anthropicRelay({ reply: () => ({ text: "from backup" }) });
  try {
    const backup = { name: "backup", baseUrl: `${ant.url}/v1`, model: "claude-fake", format: "anthropic", apiKey: KEY };
    const primary = { name: "primary", baseUrl: `${down.url}/v1`, model: "gpt-fake", apiKey: KEY, fallbacks: ["backup", "missing", "primary"], extraBody: { chat_template_kwargs: { x: 1 } } };
    setProviderSource(() => [primary, backup]);
    assert.deepEqual(fallbacksOf(primary).map((p) => p.name), ["backup"]);
    const brain = new ChatBrain(primary);
    const retries = [];
    const r = await brain.turn({ messages: [{ role: "user", content: "hi" }], onRetry: (x) => retries.push(x) });
    assert.equal(r.text, "from backup");
    assert.equal(retries[0].switched_to, "backup");
    assert.equal(down.seen.length, 1, "no retries on the primary when a fallback exists");
    await brain.turn({ messages: [{ role: "user", content: "again" }] });
    assert.equal(down.seen.length, 1, "the failed primary cools down");
  } finally { setProviderSource(null); await down.close(); await ant.close(); }
});

test("failover: vision tries the fallbacks with their own format when the relay refuses or is gone", async () => {
  const ant = await anthropicRelay({ reply: () => ({ text: "yes" }) });
  try {
    const backup = { name: "backup", baseUrl: `${ant.url}/v1`, model: "claude-fake", format: "anthropic", apiKey: KEY };
    const primary = { name: "primary", baseUrl: "http://127.0.0.1:9/v1", model: "x", apiKey: KEY, fallbacks: ["backup"] };
    setProviderSource(() => [primary, backup]);
    const v = new Vision(primary);
    const ihdr = Buffer.concat([PNG, Buffer.alloc(16)]);
    const r = await v.check(ihdr, "Is it open?");
    assert.equal(r.yes, true);
  } finally { setProviderSource(null); await ant.close(); }
});

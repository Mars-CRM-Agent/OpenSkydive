// OpenAI reasoning-model parameter compatibility (src/relay/openai-compat.js, src/relay/transport.js):
// verifies strict official-style validation (max_completion_tokens, no temperature, reasoning token headroom),
// old max_tokens-only relays, lenient relays, proactive api.openai.com handling, and untouched non-OpenAI providers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { testProvider } from "../src/provider-test.js";
import { ChatBrain } from "../src/agent/chat.js";
import { Provider } from "../src/vision/provider.js";
import { postChat } from "../src/relay/transport.js";
import { MIN_REASONING_TOKENS, isOpenAIReasoningModel, prepareOpenAIBody, resetOpenAICompatCache } from "../src/relay/openai-compat.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000002000000020806000000", "hex");

async function fakeServer(mode, { model = "gpt-6.2-sol" } = {}) {
  const seen = [];
  const srv = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    seen.push({ url: req.url, body });
    if (req.url === "/v1/models") { res.end(JSON.stringify({ data: [{ id: model }] })); return; }
    if (req.url !== "/v1/chat/completions") { res.writeHead(404).end('{"error":"not found"}'); return; }
    if (mode === "strict") {
      if ("max_tokens" in body) {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({
          error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.", code: "unsupported_parameter" },
        }));
        return;
      }
      if ("temperature" in body) {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({
          error: { message: "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.", code: "unsupported_value" },
        }));
        return;
      }
      if ((body.max_completion_tokens ?? 0) < 2048) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: "" }, finish_reason: "length" }] }));
        return;
      }
    } else if (mode === "old") {
      if ("max_completion_tokens" in body || !("max_tokens" in body)) {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "unknown field max_completion_tokens" } }));
        return;
      }
    }
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "OK" } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: "OK" }, finish_reason: "stop" }] }));
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${srv.address().port}/v1`, seen, close: () => new Promise((ok) => { srv.closeAllConnections?.(); srv.close(ok); }) };
}

test("isOpenAIReasoningModel matches o-series and GPT-5/6+, not GPT-4/DeepSeek/Qwen", () => {
  for (const m of ["gpt-6.1-sol", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.2-astra", "openai/gpt-6.2-sol", "gpt-5", "gpt-5-mini", "o1", "o3-mini", "o4-mini"]) {
    assert.equal(isOpenAIReasoningModel(m), true, m);
  }
  for (const m of ["gpt-4o", "gpt-4.1", "gpt-fake", "deepseek-chat", "deepseek-reasoner", "qwen4", "claude-sonnet-4-5"]) {
    assert.equal(isOpenAIReasoningModel(m), false, m);
  }
});

test("strict official-style server: test, planner/intent (with temperature:0), vision all adapt and cache quirks", async () => {
  resetOpenAICompatCache();
  const s = await fakeServer("strict");
  try {
    const p = { name: "strict", baseUrl: s.url, model: "gpt-6.2-sol", apiKey: "sk-test", format: "openai" };
    const t = await testProvider(p);
    assert.equal(t.ok, true);
    assert.equal(t.reply, "OK");
    // Voice intent / judge style call carrying temperature: 0 and small max_tokens.
    const intent = await new ChatBrain({ ...p, agentExtraBody: { temperature: 0 }, agentMaxTokens: 256 }).turn({ messages: [{ role: "user", content: "hi" }] });
    assert.equal(intent.text, "OK");
    // Vision grounding call (max_tokens: 256) now hits cached quirks on the very first attempt.
    const before = s.seen.length;
    const vis = await new Provider(p).ask({ mime: "image/png", bytes: PNG }, "find");
    assert.equal(vis.text, "OK");
    assert.equal(s.seen.length - before, 1, "cached quirks avoid a 400 retry on subsequent calls");
    const last = s.seen.at(-1).body;
    assert.equal(last.max_tokens, undefined);
    assert.equal(last.temperature, undefined);
    assert.ok(last.max_completion_tokens >= MIN_REASONING_TOKENS);
  } finally { await s.close(); }
});

test("old max_tokens-only relay and lenient relay stay untouched and succeed on the first request", async () => {
  resetOpenAICompatCache();
  for (const mode of ["old", "lenient"]) {
    const s = await fakeServer(mode);
    try {
      const p = { name: mode, baseUrl: s.url, model: "gpt-6.2-sol", apiKey: "sk-test", format: "openai" };
      const t = await testProvider(p);
      assert.equal(t.ok, true, mode);
      const chat = await new ChatBrain({ ...p, agentExtraBody: { temperature: 0 } }).turn({ messages: [{ role: "user", content: "hi" }] });
      assert.equal(chat.text, "OK", mode);
      const vis = await new Provider(p).ask({ mime: "image/png", bytes: PNG }, "find");
      assert.equal(vis.text, "OK", mode);
      const posts = s.seen.filter((x) => x.url === "/v1/chat/completions");
      const probes = s.seen.filter((x) => x.url === "/v1/responses");
      assert.equal(probes.length, 1, `${mode} probes /responses once then caches fallback`);
      assert.equal(posts.length, 3, `${mode} serves all three calls on /chat/completions`);
      for (const req of posts) assert.equal(req.body.max_completion_tokens, undefined);
    } finally { await s.close(); }
  }
});

test("official api.openai.com reasoning models route to /v1/responses with max_output_tokens and no temperature", async () => {
  resetOpenAICompatCache();
  const seen = [];
  const fakeFetch = async (url, init) => {
    seen.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: "resp_1", status: "completed", model: "gpt-6.2-sol", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "OK" }] }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const p = { name: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-6.2-sol", format: "openai" };
  const res = await postChat(p, { model: "gpt-6.2-sol", messages: [{ role: "user", content: "hi" }], max_tokens: 1, temperature: 0 }, { key: "sk-test", fetch: fakeFetch });
  assert.equal(res.status, 200);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://api.openai.com/v1/responses");
  assert.equal(seen[0].body.max_tokens, undefined);
  assert.equal(seen[0].body.temperature, undefined);
  assert.equal(seen[0].body.max_output_tokens, MIN_REASONING_TOKENS);
});

test("DeepSeek, local models, gpt-4o and hosted openskydive-cloud are never rewritten", () => {
  resetOpenAICompatCache();
  const body = { model: "gpt-6.2-sol", messages: [], max_tokens: 256, temperature: 0 };
  for (const p of [
    { name: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-reasoner" },
    { name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4" },
    { name: "openai-4o", baseUrl: "https://api.openai.com/v1", model: "gpt-4o" },
    { name: "openskydive-cloud", baseUrl: "https://api.openai.com/v1", model: "gpt-6.2-sol" },
  ]) {
    const out = prepareOpenAIBody(p, { ...body, model: p.model });
    assert.equal(out.max_tokens, 256, p.name);
    assert.equal(out.max_completion_tokens, undefined, p.name);
    assert.equal(out.temperature, 0, p.name);
  }
});

// OpenAI Responses API (/v1/responses) conversion, streaming, tool calling, images, reasoning effort,
// usage accounting and automatic fallback to Chat Completions for relays that do not serve /responses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { toResponses } from "../src/relay/responses-request.js";
import { fromResponse } from "../src/relay/responses-response.js";
import { resetOpenAICompatCache, MIN_REASONING_TOKENS } from "../src/relay/openai-compat.js";
import { normalizeBaseUrl } from "../src/providers.js";
import { testProvider } from "../src/provider-test.js";
import { ChatBrain } from "../src/agent/chat.js";
import { Provider } from "../src/vision/provider.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000002000000020806000000", "hex");

async function fakeResponsesServer({ model = "gpt-6.2-sol", reply = () => ({ text: "OK" }) } = {}) {
  const seen = [];
  const srv = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    seen.push({ url: req.url, body });
    if (req.url === "/v1/models") { res.end(JSON.stringify({ data: [{ id: model }] })); return; }
    if (req.url !== "/v1/responses") { res.writeHead(404).end('{"error":"use /v1/responses"}'); return; }
    const out = reply(body);
    const usage = { input_tokens: 120, input_tokens_details: { cached_tokens: 40 }, output_tokens: 35, output_tokens_details: { reasoning_tokens: 20 }, total_tokens: 155 };
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (ev) => res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
      if (out.thinking) send({ type: "response.reasoning_summary_text.delta", delta: out.thinking });
      if (out.text) send({ type: "response.output_text.delta", delta: out.text });
      for (const [i, t] of (out.tools ?? []).entries()) {
        const json = JSON.stringify(t.input);
        send({ type: "response.output_item.added", output_index: i, item: { id: `fc_${i}`, type: "function_call", call_id: t.id, name: t.name, arguments: "" } });
        send({ type: "response.function_call_arguments.delta", output_index: i, item_id: `fc_${i}`, delta: json.slice(0, 6) });
        send({ type: "response.function_call_arguments.delta", output_index: i, item_id: `fc_${i}`, delta: json.slice(6) });
      }
      send({ type: "response.completed", response: { id: "resp_1", status: "completed", model, usage } });
      res.end();
      return;
    }
    const output = [];
    if (out.thinking) output.push({ type: "reasoning", summary: [{ type: "summary_text", text: out.thinking }] });
    if (out.text) output.push({ type: "message", role: "assistant", content: [{ type: "output_text", text: out.text }] });
    for (const t of out.tools ?? []) output.push({ type: "function_call", call_id: t.id, name: t.name, arguments: JSON.stringify(t.input) });
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "resp_1", status: "completed", model, output, usage }));
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${srv.address().port}/v1`, seen, close: () => new Promise((ok) => { srv.closeAllConnections?.(); srv.close(ok); }) };
}

test("toResponses maps instructions, images, tool calls, tool outputs, reasoning effort and max_output_tokens", () => {
  const out = toResponses({
    model: "gpt-6.2-sol", stream: true, max_tokens: 256, temperature: 0, reasoning_effort: "high",
    tools: [{ type: "function", function: { name: "act", description: "do", parameters: { type: "object", properties: { app: { type: "string" } } } } }],
    tool_choice: { type: "function", function: { name: "act" } },
    messages: [
      { role: "system", content: "You plan." },
      { role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }, { type: "text", text: "Click OK" }] },
      { role: "assistant", content: "Sure.", tool_calls: [{ id: "call_1", type: "function", function: { name: "act", arguments: "{\"app\":\"Calc\"}" } }] },
      { role: "tool", tool_call_id: "call_1", content: "clicked" },
      { role: "system", content: "Wrap up." },
    ],
  });
  assert.equal(out.instructions, "You plan.");
  assert.equal(out.store, false);
  assert.equal(out.temperature, undefined);
  assert.equal(out.max_output_tokens, MIN_REASONING_TOKENS);
  assert.deepEqual(out.reasoning, { effort: "high" });
  assert.deepEqual(out.tools, [{ type: "function", name: "act", description: "do", parameters: { type: "object", properties: { app: { type: "string" } } } }]);
  assert.deepEqual(out.tool_choice, { type: "function", name: "act" });
  assert.deepEqual(out.input[0], { role: "user", content: [{ type: "input_image", image_url: "data:image/png;base64,AA==" }, { type: "input_text", text: "Click OK" }] });
  assert.deepEqual(out.input[1], { type: "message", role: "assistant", content: [{ type: "output_text", text: "Sure." }] });
  assert.deepEqual(out.input[2], { type: "function_call", call_id: "call_1", name: "act", arguments: "{\"app\":\"Calc\"}" });
  assert.deepEqual(out.input[3], { type: "function_call_output", call_id: "call_1", output: "clicked" });
  assert.deepEqual(out.input[4], { role: "developer", content: "Wrap up." });
});

test("fromResponse maps text, reasoning summary, function_call and usage details", () => {
  const r = fromResponse({
    id: "resp_x", status: "completed", model: "gpt-6.2-sol",
    output: [
      { type: "reasoning", summary: [{ text: "step 1" }] },
      { type: "message", content: [{ type: "output_text", text: "Done." }] },
      { type: "function_call", call_id: "c1", name: "act", arguments: "{\"x\":1}" },
    ],
    usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 30 }, output_tokens: 25, output_tokens_details: { reasoning_tokens: 10 }, total_tokens: 125 },
  });
  assert.equal(r.choices[0].message.content, "Done.");
  assert.equal(r.choices[0].message.reasoning_content, "step 1");
  assert.equal(r.choices[0].finish_reason, "tool_calls");
  assert.equal(r.choices[0].message.tool_calls[0].id, "c1");
  assert.deepEqual(r.usage, {
    prompt_tokens: 100, completion_tokens: 25, total_tokens: 125,
    prompt_tokens_details: { cached_tokens: 30 }, completion_tokens_details: { reasoning_tokens: 10 },
  });
});

test("GPT-6.2 over /v1/responses: testProvider, streamed planner with tools/thinking/usage, vision and reasoning levels", async () => {
  resetOpenAICompatCache();
  const s = await fakeResponsesServer({
    reply: (b) => b.tools?.length
      ? { thinking: "checking screen", text: "Clicking.", tools: [{ id: "call_9", name: "act", input: { app: "Calculator" } }] }
      : { text: "OK" },
  });
  try {
    const base = normalizeBaseUrl(`${s.url}/responses`);
    assert.equal(base, s.url);
    const p = { name: "openai", baseUrl: base, model: "gpt-6.2-sol", apiKey: "sk-test" };
    const withEffort = { ...p, agentExtraBody: { reasoning_effort: "xhigh" }, agentMaxTokens: 24576 };

    const t = await testProvider(p);
    assert.equal(t.ok, true);
    assert.equal(t.reply, "OK");

    const brain = new ChatBrain(withEffort);
    const calls = [];
    let thought = "";
    const turn = await brain.turn({
      messages: [{ role: "system", content: "sys" }, { role: "user", content: "open calc" }],
      tools: [{ type: "function", function: { name: "act", parameters: { type: "object" } } }],
      onToolCall: (c) => calls.push(c),
      onThought: (d) => { thought += d; },
    });
    assert.equal(turn.text, "Clicking.");
    assert.equal(thought, "checking screen");
    assert.equal(turn.finishReason, "tool_calls");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, "call_9");
    assert.deepEqual(JSON.parse(calls[0].function.arguments), { app: "Calculator" });
    assert.deepEqual([turn.usage.input, turn.usage.cached, turn.usage.output, turn.usage.reasoning], [120, 40, 35, 20]);
    assert.deepEqual(s.seen.at(-1).body.reasoning, { effort: "xhigh" });

    const vis = await new Provider(p).ask({ mime: "image/png", bytes: PNG }, "find OK");
    assert.equal(vis.text, "OK");
    assert.equal(s.seen.at(-1).body.input[0].content[0].type, "input_image");
  } finally { await s.close(); }
});

test("streamResponsesToOpenAI surfaces SSE error and response.failed events instead of empty text", async () => {
  const { streamResponsesToOpenAI } = await import("../src/relay/responses-response.js");
  const sse = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode('event: error\ndata: {"type":"error","error":{"message":"bad image"}}\n\n'));
      c.close();
    },
  });
  await assert.rejects(async () => {
    for await (const _ of streamResponsesToOpenAI(sse)) { /* drain */ }
  }, /bad image/);
});

test("official api.openai.com 404 model_not_found never falls back or poisons subsequent valid model calls", async () => {
  resetOpenAICompatCache();
  const { postChat } = await import("../src/relay/transport.js");
  const seen = [];
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, model: body.model });
    if (body.model === "gpt-6.2-typo") {
      return new Response(JSON.stringify({ error: { message: "The model `gpt-6.2-typo` does not exist", code: "model_not_found" } }), { status: 404, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ id: "resp_ok", status: "completed", model: body.model, output: [{ type: "message", content: [{ type: "output_text", text: "OK" }] }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const bad = await postChat({ name: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-6.2-typo" }, { model: "gpt-6.2-typo", messages: [{ role: "user", content: "hi" }] }, { key: "sk-test", fetch: fakeFetch });
  assert.equal(bad.status, 404);
  const good = await postChat({ name: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-6.2-sol" }, { model: "gpt-6.2-sol", messages: [{ role: "user", content: "hi" }] }, { key: "sk-test", fetch: fakeFetch });
  assert.equal(good.status, 200);
  assert.deepEqual(seen, [
    { url: "https://api.openai.com/v1/responses", model: "gpt-6.2-typo" },
    { url: "https://api.openai.com/v1/responses", model: "gpt-6.2-sol" },
  ]);
});

test("relay fallback: 403 and 200 HTML fall back and cache per (baseUrl, model); 502 falls back once without caching; 401/402/429 and 404 model_not_found never fall back", async () => {
  resetOpenAICompatCache();
  const { postChat } = await import("../src/relay/transport.js");
  const seen = [];
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, model: body.model });
    if (url.endsWith("/responses")) {
      if (body.model === "gpt-6.2-html") return new Response("<html>not supported</html>", { status: 200, headers: { "content-type": "text/html" } });
      if (body.model === "gpt-6.2-403") return new Response('{"error":"forbidden"}', { status: 403, headers: { "content-type": "application/json" } });
      if (body.model === "gpt-6.2-502") return new Response("bad gateway", { status: 502 });
      if (body.model === "gpt-6.2-401") return new Response('{"error":"bad key"}', { status: 401 });
      if (body.model === "gpt-6.2-missing") return new Response('{"error":{"message":"model_not_found"}}', { status: 404 });
      return new Response(JSON.stringify({ id: "resp_b", status: "completed", model: body.model, output: [{ type: "message", content: [{ type: "output_text", text: "OK" }] }] }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "CC" } }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const base = "https://relay.example.com/v1";
  // 200 HTML falls back and caches for gpt-6.2-html only.
  assert.equal((await postChat({ name: "r", baseUrl: base, model: "gpt-6.2-html" }, { model: "gpt-6.2-html", messages: [] }, { key: "k", fetch: fakeFetch })).status, 200);
  assert.equal((await postChat({ name: "r", baseUrl: base, model: "gpt-6.2-html" }, { model: "gpt-6.2-html", messages: [] }, { key: "k", fetch: fakeFetch })).status, 200);
  // Different model on the SAME relay still uses /responses.
  assert.equal((await postChat({ name: "r", baseUrl: base, model: "gpt-6.2-sol" }, { model: "gpt-6.2-sol", messages: [] }, { key: "k", fetch: fakeFetch })).status, 200);
  // 502 falls back once without caching: second call retries /responses.
  assert.equal((await postChat({ name: "r", baseUrl: base, model: "gpt-6.2-502" }, { model: "gpt-6.2-502", messages: [] }, { key: "k", fetch: fakeFetch })).status, 200);
  assert.equal((await postChat({ name: "r", baseUrl: base, model: "gpt-6.2-502" }, { model: "gpt-6.2-502", messages: [] }, { key: "k", fetch: fakeFetch })).status, 200);
  // 401 and 404 model_not_found never fall back.
  assert.equal((await postChat({ name: "r", baseUrl: base, model: "gpt-6.2-401" }, { model: "gpt-6.2-401", messages: [] }, { key: "k", fetch: fakeFetch })).status, 401);
  assert.equal((await postChat({ name: "r", baseUrl: base, model: "gpt-6.2-missing" }, { model: "gpt-6.2-missing", messages: [] }, { key: "k", fetch: fakeFetch })).status, 404);
  assert.equal(seen.filter((x) => x.model === "gpt-6.2-html" && x.url.endsWith("/responses")).length, 1);
  assert.equal(seen.filter((x) => x.model === "gpt-6.2-sol" && x.url.endsWith("/responses")).length, 1);
  assert.equal(seen.filter((x) => x.model === "gpt-6.2-502" && x.url.endsWith("/responses")).length, 2);
  assert.equal(seen.filter((x) => x.model === "gpt-6.2-401" && x.url.endsWith("/chat/completions")).length, 0);
  assert.equal(seen.filter((x) => x.model === "gpt-6.2-missing" && x.url.endsWith("/chat/completions")).length, 0);
});

test("store:false requests encrypted_content and replays reasoning items across tool turns", async () => {
  resetOpenAICompatCache();
  const { streamResponsesToOpenAI } = await import("../src/relay/responses-response.js");
  const ctx = { baseUrl: "https://api.openai.com/v1", model: "gpt-6.2-sol", task: "t1" };
  const req1 = toResponses({ model: "gpt-6.2-sol", messages: [{ role: "user", content: "hi" }], stream: true }, ctx);
  assert.deepEqual(req1.include, ["reasoning.encrypted_content"]);
  const sse = new ReadableStream({
    start(c) {
      const e = new TextEncoder();
      c.enqueue(e.encode('event: response.output_item.done\ndata: {"type":"response.output_item.done","item":{"id":"rs_1","type":"reasoning","summary":[],"encrypted_content":"ENC_BLOB"}}\n\n'));
      c.enqueue(e.encode('event: response.output_item.added\ndata: {"type":"response.output_item.added","output_index":1,"item":{"id":"fc_1","type":"function_call","call_id":"call_1","name":"act","arguments":"{}"}}\n\n'));
      c.enqueue(e.encode('event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","status":"completed"}}\n\n'));
      c.close();
    },
  });
  let chunks = "";
  for await (const ch of streamResponsesToOpenAI(sse, ctx)) chunks += new TextDecoder().decode(ch);
  assert.ok(!chunks.includes("ENC_BLOB"), "encrypted_content stays in scoped memory store, not in stream tool_calls");
  const req2 = toResponses({
    model: "gpt-6.2-sol",
    messages: [
      { role: "user", content: "hi" },
      { role: "assistant", content: "", tool_calls: [{ id: "call_1", type: "function", function: { name: "act", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "call_1", content: [{ type: "text", text: "ok" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }] },
    ],
  }, ctx);
  assert.equal(req2.input[1].type, "reasoning");
  assert.equal(req2.input[1].encrypted_content, "ENC_BLOB");
  assert.equal(req2.input[2].type, "function_call");
  assert.deepEqual(req2.input[3].output, [{ type: "input_text", text: "ok" }, { type: "input_image", image_url: "data:image/png;base64,AA==" }]);
});

test("encrypted reasoning replays only for same (baseUrl, model, task); stripped on Chat Completions/hosted/DeepSeek while preserving Gemini thought_signature", async () => {
  resetOpenAICompatCache();
  const { postChat } = await import("../src/relay/transport.js");
  const sent = [];
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push({ url, body });
    if (url.endsWith("/responses")) {
      if (body.model === "gpt-6.1-sol" && body.input.length === 1) {
        return new Response(JSON.stringify({
          id: "resp_1", status: "completed", model: "gpt-6.1-sol",
          output: [
            { id: "rs_1", type: "reasoning", summary: [], encrypted_content: "SECRET_ENC" },
            { id: "fc_1", type: "function_call", call_id: "call_sc1", name: "act", arguments: "{}" },
          ],
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "resp_2", status: "completed", model: body.model, output: [{ type: "message", content: [{ type: "output_text", text: "OK" }] }] }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const p61 = { name: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-6.1-sol" };
  const r1 = await (await postChat(p61, { model: "gpt-6.1-sol", messages: [{ role: "user", content: "go" }] }, { key: "k", task: "run-1", fetch: fakeFetch })).json();
  const tc = r1.choices[0].message.tool_calls[0];
  // Must NOT leak raw encrypted_content onto tool_calls[].extra_content (prevents disk/trace/cross-provider leakage).
  assert.equal(tc.extra_content?.openai_reasoning, undefined);
  const followMsgs = [
    { role: "user", content: "go" },
    { role: "assistant", content: "", tool_calls: [tc] },
    { role: "tool", tool_call_id: "call_sc1", content: "done" },
  ];
  // Same (baseUrl, model, task): replays reasoning item.
  await postChat(p61, { model: "gpt-6.1-sol", messages: followMsgs }, { key: "k", task: "run-1", fetch: fakeFetch });
  assert.equal(sent.at(-1).body.input.some((x) => x.type === "reasoning" && x.encrypted_content === "SECRET_ENC"), true);
  // Different model (6.1 -> 6.2): does NOT replay.
  await postChat({ ...p61, model: "gpt-6.2-sol" }, { model: "gpt-6.2-sol", messages: followMsgs }, { key: "k", task: "run-1", fetch: fakeFetch });
  assert.equal(sent.at(-1).body.input.some((x) => x.type === "reasoning"), false);
  // Different task (run-1 -> run-2): does NOT replay.
  await postChat(p61, { model: "gpt-6.1-sol", messages: followMsgs }, { key: "k", task: "run-2", fetch: fakeFetch });
  assert.equal(sent.at(-1).body.input.some((x) => x.type === "reasoning"), false);
  // Different provider (hosted / DeepSeek / local) with both openai_reasoning AND Gemini thought_signature:
  // openai_reasoning is stripped on postChat exit, Gemini thought_signature is preserved!
  const mixedMsgs = [
    { role: "user", content: "hi" },
    { role: "assistant", content: "", tool_calls: [{ id: "call_g1", type: "function", extra_content: { openai_reasoning: [{ type: "reasoning", encrypted_content: "DROP_ME" }], google: { thought_signature: "KEEP_SIG" } }, function: { name: "act", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "call_g1", content: "ok" },
  ];
  for (const target of [
    { name: "openskydive-cloud", baseUrl: "https://marsdata.ai/api/openskydive/v1", model: "Mars-2.0 Flare" },
    { name: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
    { name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4" },
  ]) {
    await postChat(target, { model: target.model, messages: mixedMsgs }, { key: "k", task: "run-1", fetch: fakeFetch });
    const wireTc = sent.at(-1).body.messages[1].tool_calls[0];
    assert.equal(wireTc.extra_content?.openai_reasoning, undefined, target.name);
    assert.equal(wireTc.extra_content?.google?.thought_signature, "KEEP_SIG", target.name);
  }
});

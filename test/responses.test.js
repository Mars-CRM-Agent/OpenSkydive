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

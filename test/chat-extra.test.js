import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fakeLLM, text, call, finish } from "./fake-llm.js";
import { ChatBrain, isThought, readUsage, repairArgs } from "../src/agent/chat.js";
import { errorCode } from "../src/telemetry/record.js";

// The OpenSkydive gateway renames Google's extra_content.google to extra_content.mars: thought
// parts stay out of the answer, and a tool call's signature goes back unchanged on the next turn.
test("thought parts under any extra_content key stay out of the text; call signatures are kept", async () => {
  const sig = { mars: { thought_signature: "c2ln" } };
  const llm = await fakeLLM([[
    { choices: [{ delta: { content: "planning the click", extra_content: { mars: { thought: true } } } }] },
    text("Done."),
    call(0, { id: "c1", type: "function", extra_content: sig, function: { name: "click", arguments: "{}" } }),
    finish("tool_calls"),
  ]]);
  const thoughts = [];
  const r = await new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }).turn({ messages: [], tools: [], onThought: (t) => thoughts.push(t) });
  assert.equal(r.text, "Done.");
  assert.deepEqual(thoughts, ["planning the click"]);
  assert.deepEqual(r.toolCalls[0].extra_content, sig);
  assert.equal(isThought({ google: { thought: true } }), true);
  assert.equal(isThought({ mars: { thought_signature: "x" } }), false);
  assert.equal(isThought(undefined), false);
  llm.close();
});

test("ChatBrain sends configurable toolChoice when tools are non-empty, and honours per-turn override", async () => {
  const llm = await fakeLLM([
    [text("ok"), finish("stop")],
    [text("ok"), finish("stop")],
    [text("wrap up"), finish("stop")],
  ]);
  const brain = new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m", toolChoice: "required" });
  const dummyTool = [{ type: "function", function: { name: "observe", parameters: { type: "object", properties: {} } } }];
  await brain.turn({ messages: [], tools: dummyTool });
  await brain.turn({ messages: [], tools: [] });
  await brain.turn({ messages: [], tools: dummyTool, toolChoice: "none" });
  assert.equal(llm.requests[0].tool_choice, "required");
  assert.equal(llm.requests[1].tool_choice, undefined);
  assert.equal(llm.requests[2].tool_choice, "none");
  llm.close();
});

test("ChatBrain rejects an empty model name before sending a request", async () => {
  const brain = new ChatBrain({ name: "provider-2", baseUrl: "http://127.0.0.1:1/v1", model: "  " });
  await assert.rejects(
    () => brain.turn({ messages: [{ role: "user", content: "hi" }], tools: [] }),
    (err) => {
      assert.match(err.message, /provider-2: no model name configured/);
      assert.match(err.message, /Settings → Model/);
      assert.equal(errorCode(err.message), "model");
      return true;
    },
  );
});

test("ChatBrain surfaces provider, URL, cause and hint on network fetch failure", async () => {
  const srv = createServer().listen(0, "127.0.0.1");
  await new Promise((ok) => srv.once("listening", ok));
  const { port } = srv.address();
  await new Promise((ok) => srv.close(ok));
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const brain = new ChatBrain({ name: "local-qwen4", baseUrl, model: "qwen4" });
  await assert.rejects(
    () => brain.turn({ messages: [{ role: "user", content: "hi" }], tools: [] }),
    (err) => {
      assert.match(err.message, /local-qwen4/);
      assert.ok(err.message.includes(baseUrl), err.message);
      assert.match(err.message, /fetch failed/i);
      assert.match(err.message, /ECONNREFUSED/i);
      assert.match(err.message, /Settings/);
      assert.equal(errorCode(err.message), "model");
      assert.ok(err.cause instanceof Error);
      return true;
    },
  );
});

// Token metering: the stream asks for its usage chunk, and the brain sums it per run, with the
// DeepSeek cache-hit field read as cached tokens. A server that refuses stream_options is asked again without it.
test("ChatBrain reads the usage chunk and sums it over turns", async () => {
  const llm = await fakeLLM([
    [text("a"), finish("stop"), { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 600, image_tokens: 900 }, completion_tokens_details: { reasoning_tokens: 5 } } }],
    [text("b"), finish("stop"), { choices: [], usage: { prompt_tokens: 500, completion_tokens: 10, prompt_cache_hit_tokens: 400 } }],
  ]);
  const brain = new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" });
  const r = await brain.turn({ messages: [{ role: "user", content: "hi" }], tools: [] });
  await brain.turn({ messages: [{ role: "user", content: "hi" }], tools: [] });
  assert.deepEqual(llm.requests[0].stream_options, { include_usage: true });
  assert.equal(r.usage.input, 1000);
  assert.equal(r.usage.cached, 600);
  assert.ok(r.usage.bytes > 0);
  const { bytes, ...sum } = brain.usage;
  assert.ok(bytes > 0);
  assert.deepEqual(sum, { requests: 2, reported: 2, input: 1500, cached: 1000, output: 30, reasoning: 5, thoughts: 0, image: 900 });
  llm.close();
});

test("ChatBrain drops stream_options for a server that refuses it", async () => {
  let n = 0;
  const srv = createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      n++;
      if (JSON.parse(b).stream_options) { res.writeHead(400); return res.end('{"error":"unknown field stream_options"}'); }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`data: ${JSON.stringify(text("ok"))}\n\ndata: [DONE]\n\n`);
    });
  }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const brain = new ChatBrain({ name: "old", baseUrl: `http://127.0.0.1:${srv.address().port}/v1`, model: "m" });
  const r = await brain.turn({ messages: [], tools: [] });
  await brain.turn({ messages: [], tools: [] });
  assert.equal(r.text, "ok");
  assert.equal(n, 3); // refused once, then never sent again
  assert.equal(brain.usage.reported, 0);
  srv.close();
});

test("a Doubao point written as one x pair is read as x and y", async () => {
  assert.equal(repairArgs('{"app":"Calculator","x": 169 18}'), '{"app":"Calculator","x": 169, "y": 18}');
  assert.equal(repairArgs('{"x":1,"y":2}'), '{"x":1,"y":2}');
  assert.equal(repairArgs("not json"), "not json");
  const llm = await fakeLLM([[call(0, { id: "c1", type: "function", function: { name: "click", arguments: '{"x": 169 18}' } }), finish("tool_calls")]]);
  const got = [];
  await new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }).turn({ messages: [], tools: [], onToolCall: (c) => got.push(JSON.parse(c.function.arguments)) });
  assert.deepEqual(got, [{ x: 169, y: 18 }]);
  llm.close();
});

test("readUsage reports tokens only total_tokens counts as thoughts; output and reasoning keep the vendor's own counts", () => {
  const studio = readUsage({ prompt_tokens: 36, completion_tokens: 2, total_tokens: 57 });
  assert.deepEqual([studio.output, studio.reasoning, studio.thoughts], [2, 0, 19]);
  const vertex = readUsage({ prompt_tokens: 36, completion_tokens: 2, total_tokens: 57, completion_tokens_details: { reasoning_tokens: 19 } });
  assert.deepEqual([vertex.output, vertex.reasoning, vertex.thoughts], [2, 19, 19]);
  const deepseek = readUsage({ prompt_tokens: 32, completion_tokens: 16, total_tokens: 48, completion_tokens_details: { reasoning_tokens: 14 } });
  assert.deepEqual([deepseek.output, deepseek.reasoning, deepseek.thoughts], [16, 14, 0]);
  assert.equal(readUsage({ prompt_tokens: 10, completion_tokens: 3 }).thoughts, 0);
});

// Fake relays for test/relay*.test.js: an Anthropic Messages-only relay (x-api-key or bearer) and an
// OpenAI-only one, each logging what it was asked. Ports are picked by the OS.
import { createServer } from "node:http";

export const KEY = "sk-ant-fake-relay-0123456789abcdef";

const sse = (res, events) => {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
};

// Streams a reply: optional text, then optional tool calls (their JSON split in two deltas).
export function anthropicEvents({ text = "", tools = [], thinking = "" } = {}) {
  const ev = [{ type: "message_start", message: { id: "msg_1", model: "claude-fake", usage: { input_tokens: 10, output_tokens: 1 } } }];
  let i = 0;
  if (thinking) {
    ev.push({ type: "content_block_start", index: i, content_block: { type: "thinking", thinking: "" } });
    ev.push({ type: "content_block_delta", index: i, delta: { type: "thinking_delta", thinking } });
    ev.push({ type: "content_block_stop", index: i++ });
  }
  if (text) {
    ev.push({ type: "content_block_start", index: i, content_block: { type: "text", text: "" } });
    for (const part of text.match(/.{1,4}/gs)) ev.push({ type: "content_block_delta", index: i, delta: { type: "text_delta", text: part } });
    ev.push({ type: "content_block_stop", index: i++ });
  }
  for (const t of tools) {
    const json = JSON.stringify(t.input);
    ev.push({ type: "content_block_start", index: i, content_block: { type: "tool_use", id: t.id, name: t.name, input: {} } });
    ev.push({ type: "content_block_delta", index: i, delta: { type: "input_json_delta", partial_json: json.slice(0, 5) } });
    ev.push({ type: "content_block_delta", index: i, delta: { type: "input_json_delta", partial_json: json.slice(5) } });
    ev.push({ type: "content_block_stop", index: i++ });
  }
  ev.push({ type: "message_delta", delta: { stop_reason: tools.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 7 } });
  ev.push({ type: "message_stop" });
  return ev;
}

async function listen(handler) {
  const seen = [];
  const srv = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const r = { url: req.url, method: req.method, headers: req.headers, body: body ? JSON.parse(body) : null };
    seen.push(r);
    handler(r, res);
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${srv.address().port}`, seen, close: () => new Promise((ok) => { srv.closeAllConnections?.(); srv.close(ok); }) };
}

/** Anthropic-only relay: /v1/messages and /v1/models; reply(body) -> {text, tools, thinking}. auth "bearer" wants Bearer. */
export function anthropicRelay({ model = "claude-fake", auth = "x-api-key", reply = () => ({ text: "OK" }) } = {}) {
  return listen((r, res) => {
    const key = auth === "bearer" ? r.headers.authorization?.replace(/^Bearer /, "") : r.headers["x-api-key"];
    if (key !== KEY) { res.writeHead(401, { "content-type": "application/json" }).end('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}'); return; }
    if (r.url === "/v1/models" && r.method === "GET") { res.end(JSON.stringify({ data: [{ id: model }, { id: "claude-other" }] })); return; }
    if (r.url !== "/v1/messages" || r.method !== "POST") { res.writeHead(404).end('{"error":"not found"}'); return; }
    if (!r.headers["anthropic-version"]) { res.writeHead(400).end('{"error":"anthropic-version required"}'); return; }
    if (r.body.model !== model) { res.writeHead(404).end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: `model: ${r.body.model}` } })); return; }
    const out = reply(r.body);
    if (r.body.stream) { sse(res, anthropicEvents(out)); return; }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      id: "msg_1", type: "message", role: "assistant", model, stop_reason: out.tools?.length ? "tool_use" : "end_turn",
      content: [...(out.text ? [{ type: "text", text: out.text }] : []), ...(out.tools ?? []).map((t) => ({ type: "tool_use", id: t.id, name: t.name, input: t.input }))],
      usage: { input_tokens: 10, output_tokens: 2 },
    }));
  });
}

/** OpenAI-only relay: /v1/chat/completions (status fixed by `status`, else a text reply) and /v1/models. minTokens: a reasoning model's floor. */
export function openaiRelay({ model = "gpt-fake", status = 200, text = "OK", minTokens = 0 } = {}) {
  return listen((r, res) => {
    if (r.headers.authorization !== `Bearer ${KEY}`) { res.writeHead(401).end('{"error":"bad key"}'); return; }
    if (r.url === "/v1/models") { res.end(JSON.stringify({ data: [{ id: model }] })); return; }
    if (r.url !== "/v1/chat/completions") { res.writeHead(404).end('{"error":"not found"}'); return; }
    if (status !== 200) { res.writeHead(status).end('{"error":"upstream down"}'); return; }
    if ((r.body.max_tokens ?? Infinity) < minTokens) { res.writeHead(400).end('{"error":{"message":"Could not finish the message because max_tokens or model output limit was reached."}}'); return; }
    if (!r.body.stream) { res.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: "stop" }] })); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    res.end();
  });
}

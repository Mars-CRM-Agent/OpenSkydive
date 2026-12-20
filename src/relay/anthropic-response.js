// Anthropic Messages response -> OpenAI Chat Completions response, whole or streamed (SSE), so the planner
// (src/agent/chat.js) and the vision provider (src/vision/provider.js) read an Anthropic relay exactly like
// an OpenAI one. Thinking deltas become reasoning_content, which the planner shows as thoughts.
// Written for this project after the stream mapping in one-api's relay/adaptor/anthropic (MIT); NOTICE.md.

const STOP = { end_turn: "stop", stop_sequence: "stop", max_tokens: "length", tool_use: "tool_calls", refusal: "content_filter", pause_turn: "stop" };
export const finishReason = (r) => (r ? STOP[r] ?? r : null);

export const usageOf = (u) => (u ? {
  prompt_tokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
  completion_tokens: u.output_tokens ?? 0,
  total_tokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0),
} : undefined);

/** A whole Messages response as a chat.completion object. */
export function fromMessage(msg) {
  const text = [];
  const thinking = [];
  const calls = [];
  for (const b of msg.content ?? []) {
    if (b.type === "text") text.push(b.text);
    else if (b.type === "thinking") thinking.push(b.thinking ?? "");
    else if (b.type === "tool_use") calls.push({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } });
  }
  const message = { role: "assistant", content: text.join("") };
  if (thinking.length) message.reasoning_content = thinking.join("");
  if (calls.length) message.tool_calls = calls;
  return {
    id: msg.id, object: "chat.completion", model: msg.model,
    choices: [{ index: 0, message, finish_reason: finishReason(msg.stop_reason) }],
    ...(msg.usage && { usage: usageOf(msg.usage) }),
  };
}

// Anthropic SSE events -> chat.completion.chunk objects. Tool calls are numbered in the order their
// blocks start, as OpenAI streams number them.
export class StreamMapper {
  constructor() {
    this.id = "";
    this.model = "";
    this.tools = new Map(); // content block index -> tool call index
    this.usage = {};
  }

  chunk(delta, finish = null, usage) {
    return { id: this.id, object: "chat.completion.chunk", model: this.model, choices: [{ index: 0, delta, finish_reason: finish }], ...(usage && { usage }) };
  }

  /** One event (its parsed data) -> zero or more chunks. */
  map(ev) {
    switch (ev?.type) {
      case "message_start":
        this.id = ev.message?.id ?? "";
        this.model = ev.message?.model ?? "";
        Object.assign(this.usage, ev.message?.usage ?? {});
        return [this.chunk({ role: "assistant", content: "" })];
      case "content_block_start": {
        const b = ev.content_block ?? {};
        if (b.type === "tool_use") {
          const i = this.tools.size;
          this.tools.set(ev.index, i);
          return [this.chunk({ tool_calls: [{ index: i, id: b.id, type: "function", function: { name: b.name, arguments: "" } }] })];
        }
        if (b.type === "text" && b.text) return [this.chunk({ content: b.text })];
        return [];
      }
      case "content_block_delta": {
        const d = ev.delta ?? {};
        if (d.type === "text_delta" && d.text) return [this.chunk({ content: d.text })];
        if (d.type === "thinking_delta" && d.thinking) return [this.chunk({ reasoning_content: d.thinking })];
        if (d.type === "input_json_delta" && this.tools.has(ev.index)) {
          return [this.chunk({ tool_calls: [{ index: this.tools.get(ev.index), function: { arguments: d.partial_json ?? "" } }] })];
        }
        return [];
      }
      case "message_delta":
        Object.assign(this.usage, ev.usage ?? {});
        return [this.chunk({}, finishReason(ev.delta?.stop_reason), usageOf(this.usage))];
      case "error":
        throw new Error(`relay stream error: ${ev.error?.type ?? ""} ${ev.error?.message ?? ""}`.trim());
      default:
        return [];
    }
  }
}

/** An Anthropic SSE body (async iterable of bytes) as OpenAI SSE bytes, ending with data: [DONE]. */
export function streamToOpenAI(body) {
  const enc = new TextEncoder();
  const mapper = new StreamMapper();
  const iter = (async function* () {
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of body) {
      buf += dec.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        let ev;
        try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
        for (const c of mapper.map(ev)) yield enc.encode(`data: ${JSON.stringify(c)}\n\n`);
        if (ev.type === "message_stop") { yield enc.encode("data: [DONE]\n\n"); return; }
      }
    }
    yield enc.encode("data: [DONE]\n\n");
  })();
  return new ReadableStream({
    async pull(ctl) {
      try {
        const { value, done } = await iter.next();
        if (done) ctl.close(); else ctl.enqueue(value);
      } catch (e) { ctl.error(e); }
    },
    async cancel(reason) { await iter.return?.(reason); },
  });
}

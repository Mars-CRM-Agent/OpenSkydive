// OpenAI Responses API (/v1/responses) response -> OpenAI Chat Completions response, whole or
// streamed (SSE), so ChatBrain, vision Provider and testProvider read /v1/responses identically
// to /v1/chat/completions (text, reasoning summaries, tool calls and usage/cached/reasoning tokens).

export function usageFromResponses(u) {
  if (!u || typeof u !== "object") return undefined;
  const input = u.input_tokens ?? 0;
  const output = u.output_tokens ?? 0;
  const total = u.total_tokens ?? (input + output);
  const cached = u.input_tokens_details?.cached_tokens ?? 0;
  const reasoning = u.output_tokens_details?.reasoning_tokens ?? 0;
  return {
    prompt_tokens: input,
    completion_tokens: output,
    total_tokens: total,
    ...(cached > 0 && { prompt_tokens_details: { cached_tokens: cached } }),
    ...(reasoning > 0 && { completion_tokens_details: { reasoning_tokens: reasoning } }),
  };
}

function finishReasonOf(resp, hasTools) {
  if (hasTools) return "tool_calls";
  if (resp?.status === "incomplete") {
    const r = resp.incomplete_details?.reason;
    if (r === "max_output_tokens") return "length";
    if (r === "content_filter") return "content_filter";
  }
  return "stop";
}

/** A whole Responses API object as a chat.completion object. */
export function fromResponse(resp) {
  const text = [];
  const thinking = [];
  const calls = [];
  const encrypted = [];
  for (const item of resp?.output ?? []) {
    if (item?.type === "message") {
      for (const part of item.content ?? []) {
        if (part?.type === "output_text" && part.text) text.push(part.text);
        else if (part?.type === "refusal" && part.refusal) text.push(part.refusal);
      }
    } else if (item?.type === "reasoning") {
      for (const s of item.summary ?? []) if (s?.text) thinking.push(s.text);
      if (item.encrypted_content) encrypted.push({ id: item.id, type: "reasoning", summary: item.summary ?? [], encrypted_content: item.encrypted_content });
    } else if (item?.type === "function_call") {
      const args = typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments ?? {});
      calls.push({ id: item.call_id ?? item.id ?? "", type: "function", function: { name: item.name ?? "", arguments: args } });
    }
  }
  if (encrypted.length && calls.length) calls[0].extra_content = { openai_reasoning: encrypted };
  const usage = usageFromResponses(resp?.usage);
  return {
    id: resp?.id ?? "resp",
    object: "chat.completion",
    model: resp?.model,
    choices: [{
      index: 0,
      message: {
        role: "assistant",
        content: text.length ? text.join("") : null,
        ...(thinking.length && { reasoning_content: thinking.join("") }),
        ...(calls.length && { tool_calls: calls }),
      },
      finish_reason: finishReasonOf(resp, calls.length > 0),
    }],
    ...(usage && { usage }),
  };
}

const enc = new TextEncoder();
const emit = (c, obj) => c.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));

/** Convert a Responses API SSE ReadableStream into an OpenAI Chat Completions SSE stream. */
export function streamResponsesToOpenAI(body) {
  const byItemId = new Map();
  const byOutputIndex = new Map();
  const encrypted = [];
  let attachedReasoning = false;
  let nextToolIndex = 0;
  let doneSent = false;

  return new ReadableStream({
    async start(ctl) {
      const dec = new TextDecoder();
      let buf = "";
      const handleLine = (line) => {
        if (!line.startsWith("data:")) return;
        const raw = line.slice(5).trim();
        if (!raw || raw === "[DONE]") return;
        let ev;
        try { ev = JSON.parse(raw); } catch { return; }
        const type = ev.type;
        if (type === "response.output_text.delta" && ev.delta) {
          emit(ctl, { choices: [{ index: 0, delta: { content: ev.delta }, finish_reason: null }] });
        } else if ((type === "response.reasoning_summary_text.delta" || type === "response.reasoning_text.delta") && ev.delta) {
          emit(ctl, { choices: [{ index: 0, delta: { reasoning_content: ev.delta }, finish_reason: null }] });
        } else if (type === "response.output_item.done" && ev.item?.type === "reasoning" && ev.item.encrypted_content) {
          encrypted.push({ id: ev.item.id, type: "reasoning", summary: ev.item.summary ?? [], encrypted_content: ev.item.encrypted_content });
          if (nextToolIndex > 0) {
            attachedReasoning = true;
            emit(ctl, { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, extra_content: { openai_reasoning: [...encrypted] } }] }, finish_reason: null }] });
          }
        } else if (type === "response.output_item.added" && ev.item?.type === "function_call") {
          const idx = nextToolIndex++;
          if (ev.item.id) byItemId.set(ev.item.id, idx);
          if (ev.output_index !== undefined) byOutputIndex.set(ev.output_index, idx);
          const extra = idx === 0 && encrypted.length && !attachedReasoning ? { extra_content: { openai_reasoning: [...encrypted] } } : {};
          if (extra.extra_content) attachedReasoning = true;
          emit(ctl, {
            choices: [{
              index: 0,
              delta: {
                tool_calls: [{
                  index: idx,
                  id: ev.item.call_id ?? ev.item.id ?? "",
                  type: "function",
                  ...extra,
                  function: { name: ev.item.name ?? "", arguments: ev.item.arguments ?? "" },
                }],
              },
              finish_reason: null,
            }],
          });
        } else if (type === "response.function_call_arguments.delta" && ev.delta) {
          const idx = byItemId.get(ev.item_id) ?? byOutputIndex.get(ev.output_index) ?? 0;
          emit(ctl, { choices: [{ index: 0, delta: { tool_calls: [{ index: idx, function: { arguments: ev.delta } }] }, finish_reason: null }] });
        } else if (type === "response.completed" || type === "response.incomplete") {
          const finish = finishReasonOf(ev.response, nextToolIndex > 0);
          emit(ctl, { choices: [{ index: 0, delta: {}, finish_reason: finish }] });
          const usage = usageFromResponses(ev.response?.usage);
          if (usage) emit(ctl, { choices: [], usage });
          ctl.enqueue(enc.encode("data: [DONE]\n\n"));
          doneSent = true;
        } else if (type === "error" || type === "response.failed") {
          const msg = ev.error?.message ?? ev.response?.error?.message ?? "Responses API stream error";
          throw new Error(msg);
        }
      };

      try {
        for await (const chunk of body) {
          buf += dec.decode(chunk, { stream: true });
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            handleLine(buf.slice(0, nl).trim());
            buf = buf.slice(nl + 1);
          }
        }
        if (buf.trim()) handleLine(buf.trim());
        if (!doneSent) ctl.enqueue(enc.encode("data: [DONE]\n\n"));
        ctl.close();
      } catch (e) {
        ctl.error(e);
      }
    },
  });
}

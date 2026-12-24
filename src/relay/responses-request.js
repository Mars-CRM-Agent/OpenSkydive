// OpenAI Chat Completions body -> OpenAI Responses API (/v1/responses) request body.
// Callers (planner ChatBrain, vision Provider, connection test) build OpenAI Chat Completions
// bodies; src/relay/transport.js converts here when routing to /v1/responses.
import { MIN_REASONING_TOKENS, isOpenAIReasoningModel, recallReasoning } from "./openai-compat.js";

const textOf = (content) => (typeof content === "string" ? content
  : Array.isArray(content) ? content.filter((c) => c?.type === "text").map((c) => c.text).join("\n") : String(content ?? ""));

function userContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content ?? "");
  const parts = [];
  for (const c of content) {
    if (c?.type === "text") parts.push({ type: "input_text", text: String(c.text ?? "") });
    else if (c?.type === "image_url") {
      const url = typeof c.image_url === "string" ? c.image_url : c.image_url?.url;
      const detail = typeof c.image_url === "object" ? c.image_url?.detail : undefined;
      if (url) parts.push({ type: "input_image", image_url: String(url), ...(detail && { detail }) });
    }
  }
  return parts.length ? parts : "";
}

function mapTools(tools) {
  if (!Array.isArray(tools) || !tools.length) return undefined;
  return tools.map((t) => {
    if (t?.type === "function" && t.function) {
      const f = t.function;
      return {
        type: "function",
        name: f.name,
        ...(f.description && { description: f.description }),
        parameters: f.parameters ?? { type: "object", properties: {} },
        ...(f.strict !== undefined && { strict: f.strict }),
      };
    }
    return t;
  });
}

function mapToolChoice(tc) {
  if (!tc) return undefined;
  if (typeof tc === "string") return tc;
  if (tc.type === "function" && tc.function?.name) return { type: "function", name: tc.function.name };
  return tc;
}

/** Convert an OpenAI Chat Completions request body into an OpenAI Responses API body. */
export function toResponses(body, ctx = null) {
  const instructions = [];
  const input = [];
  let seenNonSystem = false;

  for (const m of body.messages ?? []) {
    if (!m) continue;
    if (m.role === "system" || m.role === "developer") {
      const t = textOf(m.content).trim();
      if (!t) continue;
      if (!seenNonSystem) instructions.push(t);
      else input.push({ role: "developer", content: t });
      continue;
    }
    seenNonSystem = true;
    if (m.role === "user") {
      input.push({ role: "user", content: userContent(m.content) });
      continue;
    }
    if (m.role === "assistant") {
      // Replay encrypted reasoning items ONLY when (baseUrl, model, task) match the originating turn.
      if (ctx && Array.isArray(m.tool_calls)) {
        const seenIds = new Set();
        for (const tc of m.tool_calls) {
          const items = recallReasoning(tc?.id, ctx);
          if (!items) continue;
          for (const r of items) {
            const key = r.id ?? r.encrypted_content;
            if (r?.type === "reasoning" && r.encrypted_content && !seenIds.has(key)) {
              seenIds.add(key);
              input.push(r);
            }
          }
        }
      }
      const t = textOf(m.content);
      if (t) input.push({ type: "message", role: "assistant", content: [{ type: "output_text", text: t }] });
      for (const tc of m.tool_calls ?? []) {
        const args = typeof tc.function?.arguments === "string"
          ? tc.function.arguments
          : JSON.stringify(tc.function?.arguments ?? {});
        input.push({ type: "function_call", call_id: tc.id, name: tc.function?.name ?? "", arguments: args });
      }
      continue;
    }
    if (m.role === "tool") {
      const hasImage = Array.isArray(m.content) && m.content.some((c) => c?.type === "image_url");
      input.push({ type: "function_call_output", call_id: m.tool_call_id, output: hasImage ? userContent(m.content) : textOf(m.content) });
    }
  }

  const out = { model: body.model, input, store: false };
  if (instructions.length) out.instructions = instructions.join("\n\n");
  if (body.stream !== undefined) out.stream = !!body.stream;

  const reasoningModel = isOpenAIReasoningModel(body.model);
  if (body.reasoning && typeof body.reasoning === "object") out.reasoning = body.reasoning;
  else if (body.reasoning_effort && body.reasoning_effort !== "off") out.reasoning = { effort: body.reasoning_effort };
  if (reasoningModel || out.reasoning) out.include = ["reasoning.encrypted_content"];

  const rawMax = body.max_output_tokens ?? body.max_completion_tokens ?? body.max_tokens;
  if (rawMax !== undefined) {
    const n = Number(rawMax);
    const floor = reasoningModel || out.reasoning ? MIN_REASONING_TOKENS : 1;
    out.max_output_tokens = Number.isFinite(n) ? Math.max(n, floor) : MIN_REASONING_TOKENS;
  }

  if (!reasoningModel) {
    if (body.temperature !== undefined) out.temperature = body.temperature;
    if (body.top_p !== undefined) out.top_p = body.top_p;
  }

  const tools = mapTools(body.tools);
  if (tools) out.tools = tools;
  const tc = mapToolChoice(body.tool_choice);
  if (tc !== undefined) out.tool_choice = tc;
  return out;
}

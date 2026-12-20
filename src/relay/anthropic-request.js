// OpenAI Chat Completions request -> Anthropic Messages request, for relays (中转站) that only speak the
// Anthropic format (docs/relay-providers.md). The planner, the vision provider and the connection test all
// build OpenAI bodies; src/relay/transport.js converts here when a provider has format "anthropic".
// Written for this project after the request mapping in one-api's relay/adaptor/anthropic (MIT) and
// LiteLLM's Anthropic transformation (MIT); see NOTICE.md.

const DEFAULT_MAX_TOKENS = 4096;
// OpenAI body fields that have an Anthropic twin; anything else (chat_template_kwargs, reasoning_effort,
// vendor extras) is dropped, since Anthropic endpoints refuse unknown fields.
const KEEP = { temperature: "temperature", top_p: "top_p", stream: "stream" };

const textOf = (content) => (typeof content === "string" ? content
  : Array.isArray(content) ? content.filter((c) => c?.type === "text").map((c) => c.text).join("\n") : String(content ?? ""));

// data:<mime>;base64,<data> -> an Anthropic image block; a remote URL stays a URL source.
export function imageBlock(url) {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(String(url ?? ""));
  if (m) return { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } };
  return { type: "image", source: { type: "url", url: String(url) } };
}

function partsOf(content) {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  if (!Array.isArray(content)) return content == null ? [] : [{ type: "text", text: String(content) }];
  const out = [];
  for (const c of content) {
    if (c?.type === "text" && c.text) out.push({ type: "text", text: c.text });
    else if (c?.type === "image_url") out.push(imageBlock(c.image_url?.url ?? c.image_url));
  }
  return out;
}

function parseArgs(s) {
  if (s && typeof s === "object") return s;
  try { const v = JSON.parse(s || "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : { value: v }; } catch { return { raw: String(s) }; }
}

// tool_choice: "auto" | "none" | "required" | {type: "function", function: {name}}
export function toolChoice(choice) {
  if (choice == null) return undefined;
  if (choice === "none") return { type: "none" };
  if (choice === "required" || choice === "any") return { type: "any" };
  if (choice === "auto") return { type: "auto" };
  const name = choice?.function?.name;
  return name ? { type: "tool", name } : undefined;
}

export const toolsOf = (tools) => (tools ?? []).filter((t) => t?.function?.name).map((t) => ({
  name: t.function.name,
  ...(t.function.description && { description: t.function.description }),
  input_schema: t.function.parameters && typeof t.function.parameters === "object" ? t.function.parameters : { type: "object", properties: {} },
}));

/** Messages in the Anthropic shape: alternating user/assistant turns, tool results inside user turns. */
export function messagesOf(messages) {
  const system = [];
  const out = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last?.role === role) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  for (const m of messages ?? []) {
    if (m.role === "system" || m.role === "developer") {
      // A system message before the first turn is the system prompt; a later one is said in the thread.
      if (!out.length) system.push(textOf(m.content));
      else push("user", [{ type: "text", text: textOf(m.content) }]);
    } else if (m.role === "tool") {
      const parts = partsOf(m.content);
      push("user", [{ type: "tool_result", tool_use_id: m.tool_call_id, content: parts.length ? parts : [{ type: "text", text: "(no output)" }] }]);
    } else if (m.role === "assistant") {
      const blocks = partsOf(m.content).filter((b) => b.type === "text" && b.text.trim());
      for (const c of m.tool_calls ?? []) {
        blocks.push({ type: "tool_use", id: c.id, name: c.function?.name, input: parseArgs(c.function?.arguments) });
      }
      push("assistant", blocks);
    } else {
      push("user", partsOf(m.content));
    }
  }
  // The first turn must be the user's.
  if (out[0]?.role === "assistant") out.unshift({ role: "user", content: [{ type: "text", text: "(continue)" }] });
  if (!out.length) out.push({ role: "user", content: [{ type: "text", text: "(continue)" }] });
  return { system: system.filter(Boolean).join("\n\n"), messages: out };
}

/** The Anthropic Messages body for an OpenAI Chat Completions body. */
export function toAnthropic(body) {
  const { system, messages } = messagesOf(body.messages);
  const out = { model: body.model, max_tokens: body.max_tokens ?? body.max_completion_tokens ?? DEFAULT_MAX_TOKENS, messages };
  if (system) out.system = system;
  for (const [from, to] of Object.entries(KEEP)) if (body[from] !== undefined) out[to] = body[from];
  if (body.stop) out.stop_sequences = Array.isArray(body.stop) ? body.stop : [body.stop];
  const tools = toolsOf(body.tools);
  if (tools.length) {
    out.tools = tools;
    const tc = toolChoice(body.tool_choice);
    if (tc) out.tool_choice = tc;
  }
  return out;
}

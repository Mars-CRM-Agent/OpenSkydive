// Model providers as discovery actions (docs/relay-providers.md): an agent adds a relay (中转站) or any
// OpenAI- or Anthropic-format endpoint the user names, tests it, switches to it and reports back, without the user
// opening Settings. Handled by src/provider-ops.js, the same code the app's Settings > Model uses.
const NAME = { type: "string", minLength: 1, maxLength: 48, description: "Provider name: letters, digits, '.', '_' or '-' (e.g. my-relay)" };
const FORMAT = { type: "string", enum: ["auto", "openai", "anthropic"], description: "API format: openai (Chat Completions, <base_url>/chat/completions), anthropic (Messages, <base_url>/messages) or auto (default for a new provider: test both and keep the one that answers)" };
const AUTH = { type: "string", enum: ["x-api-key", "bearer"], description: "Anthropic format only: how the key is sent (default x-api-key; bearer for relays set up for ANTHROPIC_AUTH_TOKEN; the test finds it by itself)" };
const FOR = { type: "string", enum: ["both", "vision", "planner"], description: "What it serves: vision (finding what to click), planner (the command bar's built-in agent) or both (default)" };

export const PROVIDER_DOMAIN = {
  app: "providers",
  name: "Model providers",
  aliases: ["provider", "model", "relay", "proxy", "中转站", "中转", "供应商", "模型", "api key", "base url", "openai compatible", "anthropic", "claude", "messages api", "fallback", "failover", "备用", "cc switch", "ccswitch", "openrouter"],
  description: "OpenSkydive's own model providers: list them, add a relay (中转站) or any OpenAI- or Anthropic-format API with its base URL, key and model, test it, switch to it, give it fallbacks, remove it.",
};

const op = (o) => ({ app: "providers", platform: "all", requiresApp: false, kind: "providers", ...o });

export const PROVIDER_ACTIONS = [
  op({
    id: "providers.list", concurrency: "read_only", op: "list",
    keywords: ["list", "providers", "models", "current", "active", "in use", "当前", "模型"],
    description: "List OpenSkydive's model providers, which one serves vision and which plans, and where each key comes from (never the key).",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    notes: "key is one of saved (set through providers.set), app (pasted in Settings), env, config, command or none. planner_note says when a signed-in hosted model plans instead.",
    example: { action_id: "providers.list", input: {} },
  }),
  op({
    id: "providers.set", concurrency: "exclusive", op: "set", write: true,
    keywords: ["add", "set", "configure", "relay", "中转站", "配置", "api key", "base url", "proxy", "switch", "use"],
    description: "Add or update a provider (a relay / 中转站, OpenAI or Anthropic format): base URL, API key, model, fallbacks. With use: true it tests the connection and switches to it when the test passes.",
    inputSchema: {
      type: "object", required: ["name"], additionalProperties: false,
      properties: {
        name: NAME,
        base_url: { type: "string", maxLength: 300, description: "The relay's base URL, e.g. https://relay.example.com/v1 (/v1 is added when no path is given; a pasted .../chat/completions or .../messages is trimmed)" },
        format: FORMAT,
        auth: AUTH,
        fallbacks: { type: "array", maxItems: 5, items: { type: "string", maxLength: 48 }, description: "Saved providers to try, in order, when this one does not answer, refuses the key, rate limits or fails (e.g. [\"backup-relay\", \"local-qwen4\"]); [] clears them" },
        api_key: { type: "string", maxLength: 400, description: "The relay's API key; stored for OpenSkydive only (never in config.json or a log)" },
        model: { type: "string", maxLength: 200, description: "Model name as the relay knows it, e.g. gpt-4o, claude-sonnet-4-5 or qwen2.5-vl-72b-instruct" },
        convention: { type: "string", enum: ["norm1000", "norm1000yx", "norm1", "pixels"], description: "Coordinate convention of the model's click answers (default pixels; Qwen models: norm1000)" },
        stream: { type: "boolean", description: "Stream answers (default true; turn off for a relay that breaks on streaming)" },
        use: { type: "boolean", description: "Test, then switch to it when the test passes" },
        for: FOR,
        force: { type: "boolean", description: "With use: switch even when the test fails" },
        test: { type: "boolean", description: "With use: false skips the test" },
      },
    },
    notes: "Never repeat the key back to the user. Result: saved (where the key comes from, the format), test {ok, format, status, error, hint, models, model_listed}, switched, and the provider list. When test.model_listed is false, offer the names in test.models. A relay that offers both formats works with either; Claude models usually answer clicks in pixels.",
    example: { action_id: "providers.set", input: { name: "my-relay", base_url: "https://relay.example.com/v1", api_key: "<the user's key>", model: "gpt-4o", use: true } },
  }),
  op({
    id: "providers.test", concurrency: "read_only", op: "test", write: true,
    keywords: ["test", "check", "connection", "ping", "测试", "连通", "relay", "models"],
    description: "Test a provider: one tiny request in its format (OpenAI or Anthropic) with its URL, key and model, plus the model names it lists.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: { name: NAME, base_url: { type: "string", maxLength: 300 }, api_key: { type: "string", maxLength: 400 }, model: { type: "string", maxLength: 200 }, format: FORMAT, auth: AUTH },
    },
    notes: "Give name for a saved provider (other fields override it for this test only), or base_url and model (and api_key) for an unsaved one. format auto tries both formats; the result's format says which answered.",
    example: { action_id: "providers.test", input: { name: "my-relay" } },
  }),
  op({
    id: "providers.use", concurrency: "exclusive", op: "use", write: true,
    keywords: ["use", "switch", "activate", "切换", "启用", "provider"],
    description: "Switch OpenSkydive to a saved provider for vision, planning or both; applies to the next click and task, no restart.",
    inputSchema: { type: "object", required: ["name"], additionalProperties: false, properties: { name: NAME, for: FOR } },
    notes: "A signed-in account with \"Use the hosted model\" on still plans on the hosted model: the result's planner_note says so.",
    example: { action_id: "providers.use", input: { name: "my-relay" } },
  }),
  op({
    id: "providers.remove", concurrency: "exclusive", op: "remove", write: true,
    keywords: ["remove", "delete", "删除", "provider"],
    description: "Remove a provider and its saved key; the last provider stays.",
    inputSchema: { type: "object", required: ["name"], additionalProperties: false, properties: { name: NAME } },
    notes: "Only when the user asked to remove it.",
    example: { action_id: "providers.remove", input: { name: "my-relay" } },
  }),
];

# Relay providers (中转站)

Use a relay (中转站), a gateway or any other API in the OpenAI or the Anthropic format as OpenSkydive's model: its base
URL, your key and a model name. Keep several, switch between them in one click, and give one a fallback, in Settings
(macOS and Windows) or by asking an agent ([issue #38](https://github.com/Mars-CRM-Agent/OpenSkydive/issues/38)).
You do not need CC Switch or any other tool: OpenSkydive talks to the relay itself.

## Formats

| Format | Requests | Key | Base URL |
|---|---|---|---|
| `openai` | `<base_url>/chat/completions` (Chat Completions) | `Authorization: Bearer <key>` | `/v1` is added when the URL has no path |
| `anthropic` | `<base_url>/messages` (Messages, `anthropic-version: 2023-06-01`) | `x-api-key: <key>`, or `Authorization: Bearer <key>` with `auth: "bearer"` | always ends in `/v1` (`https://api.example.com/anthropic` becomes `.../anthropic/v1`) |

A pasted `.../chat/completions` or `.../messages` is trimmed. Leave the format on **Detect automatically** (`auto`):
the connection test tries OpenAI first, then Anthropic, keeps the one that answers, and for an Anthropic relay that
refuses `x-api-key` tries the key as a bearer token. A relay that offers both formats works with either.

The planner, the vision provider and the connection test all build OpenAI requests; for an Anthropic relay
`src/relay/` converts each request (system prompt, tool definitions and calls, tool results, screenshots as base64
image blocks, `tool_choice`) and converts the answer back, whole or streamed, so tool calls stream into the planner as
they do from an OpenAI relay. Body fields an Anthropic endpoint does not know (`chat_template_kwargs`,
`reasoning_effort`, vendor extras) are left out. Extended thinking is not requested.

## In the app

Settings > Model > **Relays and custom APIs** (macOS and Windows):

1. **Add a relay**: name, base URL, API format, API key, model, coordinates, and "If it fails, use".
2. **Test connection** sends one tiny request (`max_tokens: 1`) with that URL, key and model, shows the format that
   answered, and lists the model names the relay serves (`GET <base_url>/models`, when it has one). A wrong model
   shows the names it lists; pick one.
3. **Save and use** saves it and switches to it only when the test passes. Each relay then has a card with what it
   serves now (clicks, planning or both), its format, key state and fallback, and Test, Edit, Use and Remove.

A switch applies to the next click and the next task, without restarting the service.

## By an agent

Any agent connected to OpenSkydive over MCP can do the whole setup. Tell it, for example, "帮我把中转站配上，地址
https://relay.example.com，key sk-…，模型 claude-sonnet-4-5", or paste the prompt from **Let an agent set it up** with
your details filled in. The agent uses the discovery actions of the `providers` domain:

| Action | What it does |
|---|---|
| `providers.list` | The providers, their format and fallbacks, which one serves vision (finding what to click) and which plans, and where each key comes from (never the key) |
| `providers.set` | Add or update `{name, base_url, api_key, model, format?, auth?, fallbacks?, convention?, stream?}`; with `use: true` it tests and switches when the test passes (`force: true` switches anyway; `for`: `both`, `vision` or `planner`). A new provider without `format` is detected |
| `providers.test` | Test a saved provider, or unsaved `{base_url, model, api_key, format?}` |
| `providers.use` | Switch to a saved provider (`for` as above) |
| `providers.remove` | Remove a provider and its saved key (it is also dropped from other providers' fallbacks) |

```json
{ "action_id": "providers.set",
  "input": { "name": "claude-relay", "base_url": "https://relay.example.com", "api_key": "<key>", "model": "claude-sonnet-4-5", "use": true } }
```

The result carries `test` (`ok`, `format`, `status`, `error`, `hint`, `models`, `model_listed`), `switched` and the
provider list. A client holding a token limited to some apps ([client tokens](client-tokens.md)) may only list:
changing providers would let it send screenshots elsewhere.

## Failover

`fallbacks` names other saved providers in order (`["backup-relay", "local-qwen4"]`; Settings sets the first one).
When a request gets no answer, a refused key or endpoint (401, 403, 404), a timeout (408), a rate limit (429) or a
server error (5xx, 529), the same request goes to the next one at once, each with its own URL, key, format, model and
coordinates. The planner then skips the failed provider for 60 s; the command bar says "<name> failed …, switching to
<fallback>". Vision falls back the same way before the signed-in hosted model is tried. Pick fallbacks that answer
clicks in the same coordinates for planning: the planner's screenshots are prepared for the first provider's.

## Keys

A key set here, by the app's relay sheet or an agent, is kept in `provider-keys.json` in the state folder
(`~/.local/state/openskydive` on macOS, `%LOCALAPPDATA%\OpenSkydive` on Windows), readable only by you (mode 0600 on
macOS). It never goes into `config.json`, a log line, a trace or a tool result; error text from a relay is masked
before it is shown. The service reads the file on every lookup, so a new key needs no restart. A key pasted later under
Settings > Model > Provider replaces it (that one is kept in the Keychain or Credential Manager, and the file's entry
is dropped). Lookup order: `apiKey`, `apiKeyEnv`, this file, a pasted key, `apiKeyCommand` ([models](models.md)).

## Planner and vision

`provider` in `config.json` is the vision provider (it finds what to click); `agent.provider` is the command bar's
built-in planner. `use` switches both unless told otherwise. Switching the planner turns "Use the hosted model"
off, so the pick takes effect. If you turn it back on while signed in, the hosted model plans again and
`providers.list` says so in `planner_note`.

Coordinates: a relay serving a general model (GPT, Claude, Gemini) usually answers clicks in `pixels`; Qwen models
answer in `norm1000`. Check a new model with `node bench/grounding-conventions.js <provider>` before relying on it.

## Where it comes from

The conversion and failover are OpenSkydive's own code (`src/relay/`, plain JavaScript, no new dependency). They were
written after the request and stream mapping of [one-api](https://github.com/songquanpeng/one-api)
(`relay/adaptor/anthropic`, MIT) and the Anthropic transformation and router fallbacks of
[LiteLLM](https://github.com/BerriAI/litellm) (MIT, outside its `enterprise/` folder); see [NOTICE](../NOTICE.md).

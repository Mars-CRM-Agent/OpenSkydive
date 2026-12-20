# Relay providers (中转站)

Use a relay (中转站), a gateway or any other OpenAI-compatible API as OpenSkydive's model: its base URL, your key
and a model name. Keep several and switch between them in one click, in Settings or by asking an agent
([issue #38](https://github.com/Mars-CRM-Agent/OpenSkydive/issues/38)). You do not need CC Switch for this.

OpenSkydive speaks the OpenAI Chat Completions format (`<base_url>/chat/completions`, `Authorization: Bearer <key>`).
Use the relay's OpenAI-compatible address, usually ending in `/v1`; an Anthropic Messages address (`/v1/messages`)
does not work, and the connection test says so (HTTP 404 with a hint).

## In the app

Settings > Model > **Relays and custom APIs**:

1. **Add a relay**: name, base URL (`/v1` is added when the URL has no path), API key, model, coordinates.
2. **Test connection** sends one tiny request (`max_tokens: 1`) with that URL, key and model, and lists the model names
   the relay serves (`GET /models`, when it has one). A wrong model shows the names it lists; pick one.
3. **Save and use** saves it and switches to it only when the test passes. Each relay then has a card with what it
   serves now (clicks, planning or both), its key state, Test, Use, Edit and Remove.

A switch applies to the next click and the next task, without restarting the service.

## By an agent

Any agent connected to OpenSkydive over MCP can do the whole setup. Tell it, for example, "帮我把中转站配上，地址
https://relay.example.com/v1，key sk-…，模型 gpt-4o", or paste the prompt from **Let an agent set it up** with your
details filled in. The agent uses the discovery actions of the `providers` domain:

| Action | What it does |
|---|---|
| `providers.list` | The providers, which one serves vision (finding what to click) and which plans, and where each key comes from (never the key) |
| `providers.set` | Add or update `{name, base_url, api_key, model, convention?, stream?}`; with `use: true` it tests and switches when the test passes (`force: true` switches anyway; `for`: `both`, `vision` or `planner`) |
| `providers.test` | Test a saved provider, or unsaved `{base_url, model, api_key}` |
| `providers.use` | Switch to a saved provider (`for` as above) |
| `providers.remove` | Remove a provider and its saved key |

```json
{ "action_id": "providers.set",
  "input": { "name": "my-relay", "base_url": "https://relay.example.com/v1", "api_key": "<key>", "model": "gpt-4o", "use": true } }
```

The result carries `test` (`ok`, `status`, `error`, `hint`, `models`, `model_listed`), `switched` and the provider list.
A client holding a token limited to some apps ([client tokens](client-tokens.md)) may only list: changing providers
would let it send screenshots elsewhere.

## Keys

A key set here, by the app's relay sheet or an agent, is kept in `provider-keys.json` in the state folder
(`~/.local/state/openskydive` on macOS, `%LOCALAPPDATA%\OpenSkydive` on Windows), readable only by you (mode 0600).
It never goes into `config.json`, a log line, a trace or a tool result; error text from a relay is masked before it is
shown. The service reads the file on every lookup, so a new key needs no restart. A key pasted later under
Settings > Model > Provider replaces it (that one is kept in the Keychain or Credential Manager). Lookup order:
`apiKey`, `apiKeyEnv`, this file, a pasted key, `apiKeyCommand` ([models](models.md)).

## Planner and vision

`provider` in `config.json` is the vision provider (it finds what to click); `agent.provider` is the command bar's
built-in planner. `use` switches both unless told otherwise. While you are signed in with "Use the hosted model"
on, the hosted model still plans; `providers.list` says so in `planner_note`.

Coordinates: a relay serving a general model (GPT, Claude, Gemini) usually answers clicks in `pixels`; Qwen models
answer in `norm1000`. Check a new model with `node bench/grounding-conventions.js <provider>` before relying on it.

## Not yet

- Importing providers from an existing CC Switch install.
- Anthropic Messages-format relays.
- The Windows Settings page (specified in [settings panes](windows-parity/settings-panes.md) 5.5); the actions above
  already work there.

# Built-in agent: HTTP API and settings

Reference for the command bar's built-in agent ([README](../README.md#built-in-agent)).

## HTTP API (same port as `/mcp`)

| Request | Body | Reply |
|---|---|---|
| `POST /agent` | `{instruction, provider?, max_turns?}` | `{run_id}`. A run in progress is stopped first. |
| `POST /agent/steer` | `{run_id?, text}` | `{run_id}`. A finished run starts a new one. |
| `POST /agent/stop` | `{run_id?}` | `{run_id, stopped}` |
| `POST /agent/memory/reset` | `{}` | `{reset: true}` |
| `GET /agent/decider` | — | `{decider, provider, claude_model, claude_effort, claude_models, claude_efforts, delegating, bridges, providers}`; each provider carries `levels` (thinking levels it takes) and `level` (the one it runs at, `""` when none) |
| `POST /agent/decider` | `{decider?, provider?, bridge_id?, claude_model?, claude_effort?, reasoning?}` | Updates the decider live (persisted to `config.json`) and returns the new state. `reasoning` is the thinking level of `provider` (or of the planner provider in use) |
| `GET /events` | `?run_id=`, `Last-Event-ID` | SSE stream, one JSON object per `data:` line |

Events carry `type` and `run_id`:

- `{type: "status", state: "planning" | "acting" | "done" | "stopped" | "error", message?}`
- `{type: "text", delta}`: streamed model text.
- `{type: "step", app, action, label?, point?, x?, y?, window_frame?}`: sent just before each action.
  `point` is in global screen points (top-left origin of the main display). For a pixel or vision
  target, it is converted through the window frame. For an AX element, it is the element's own centre
  when the service may use the Accessibility API (`/health` reports `ax_trusted`).
- `{type: "tool", name, state: "started" | "done" | "failed", ms?, note?}`
- `{type: "turn", n, ms, first_token_ms, tool_calls}`
- `{type: "final", ok, text, turns, tool_calls, ms}`

A subscriber without `Last-Event-ID` first receives the events of the run in progress, so connecting
just after `POST /agent` misses nothing. A ping comment is sent every 15 s. Requests that carry an
`Origin` header, and POSTs that are not `application/json`, are refused, so a web page cannot drive
the desktop. `OPENSKYDIVE_TOKEN` applies here as well.

## Agent settings (`config.json`, re-read at the start of every run)

```json
{
  "agent": { "provider": "local-qwen4", "speed": "fast", "instructions": "Answer in one sentence." }
}
```

- `speed`: `fast` sets reasoning off, `balanced` low, `thorough` high. Reasoning is set only on
  providers whose `extraBody` already carries `chat_template_kwargs.reasoning_effort`.
- `reasoning`: the thinking level picked per provider, `{"<provider name>": "<level>"}`, from the command
  bar's Agent menu (click a model, then a level) or typed into the bar. It wins over `speed` for that
  provider and goes into the planner's requests only, never into vision grounding, the observer or the
  intent check. A picked level other than `off` raises the turn's `max_tokens` (4096 low to 32768 max),
  since thinking tokens count against it. A provider offers levels only where the way to send them is
  known, from its `reasoningStyle`:

  | `reasoningStyle` | Levels | Sent as |
  |---|---|---|
  | `template` (default when `extraBody` carries `chat_template_kwargs.reasoning_effort`) | off, low, medium, high | `chat_template_kwargs.reasoning_effort` |
  | `deepseek` | off, high, max | `thinking: {type: "disabled"}`, or `{type: "enabled"}` with `reasoning_effort` |
  | `openai` | low, medium, high | `reasoning_effort` |

  Measured 2026-12-16 on `deepseek-v4.1-flash` through the AIsa gateway: thinking on or off is what changes
  the work (a hard puzzle ran past 16000 thinking tokens with it on); `reasoning_effort` low, high and max
  differed little. Calculator benchmark (`test/e2e-agent.js`, 5 tasks): off 5/5, median 7.7 s; high 5/5, 8.6 s.

## Switching by typing

Words typed (or spoken) into the command bar that are only a switch are applied at once, with no model
turn (`src/agent/switch.js`), so they also work when the current decider is broken: "切到 sonnet",
"把模型换成 haiku", "use qwen4", "切换到 deepseek-v4.1-flash", "用内置规划器", "思考强度调到高",
"思考强度调高", "thinking off", "claude 思考强度 xhigh". Every word besides the model, the level and
filler ("切到", "把", "模型", "please") must be accounted for; "打开计算器" or "open the high score page"
go to the decider as tasks. A level applies to Claude Code when Claude is named or decides now, else to
the built-in planner's provider. The run's `final` text says what changed, in the language typed.
- Turn budget: a run keeps going while it makes progress, up to 40 (`fast`), 60 (`balanced`) or 100
  (`thorough`) model turns, or `agent.maxTurns`. It pauses early when it stalls: 5 turns in a row whose
  calls all failed, or a loop (the last turns repeat a cycle of up to 12 turns three times, with the
  same calls leaving the app in the same states). Repeating a call that changes the app, such as
  scrolling a long list, counts as progress. A steer starts a fresh budget. A paused run
  asks the model for a short report of what is done and what is left, ends with state `error` and
  message `paused: …`, and continues on the same thread when the user replies "continue".
- `instructions`: appended to the planner's system prompt.
- Memory: the last 8 runs' instructions and answers, in
  `~/.local/state/openskydive/agent-memory.json`, are shown to the planner as context.
- A provider may take its key from `apiKey`, from `apiKeyEnv`, or from `apiKeyCommand` (an argv array,
  for example a Keychain lookup).
- **Realtime brain (optional, off by default).** A provider with `"realtime": "gemini-live"` runs the
  same loop over a Gemini Live session (`src/agent/realtime.js`). It is enabled only with
  `agent.realtime: true`.

## Playbooks

Notes only the user has ("yesterday's film" is this draft, each clip starts at these times) reach every
decider (Claude Code, Antigravity, the built-in planner) as playbooks: Markdown files in
`~/.config/openskydive/playbooks/` (beside `config.json`; `OPENSKYDIVE_PLAYBOOKS` overrides the folder).
A file starts with a header naming its trigger words:

```
---
triggers: yesterday's film, 昨天的片子
---
The notes, in the words the agent should read.
```

An instruction that contains a trigger (letter case ignored) gets the playbook's text appended, after the
user's words (`src/agent/playbooks.js`). Files are read for each instruction, so an edit applies to the
next one without a restart. A playbook holds at most 8000 characters.

OpenSkydive also ships built-in skills that work the same way: `skills/<name>/SKILL.md` files whose header
sets `playbook: true` and lists `triggers` (under `metadata` is fine). One comes in only when no playbook
of the user's own matches the instruction, so the user's notes for a task always win. The 剪映 rebuild
(`skills/jianying-rebuild`, [jianying.md](jianying.md)) is one.

## Multi-target grounding

With `static_layout`, consecutive `locate_click` steps are grounded on one frame. By default this is
one model call that returns every `point_2d` (`multiTarget: "batch"`). It falls back to one call per
target when the answer is short. The other modes are `"parallel"` and `"sequential"`.
`node bench/grounding-multi.js` compares the three modes.


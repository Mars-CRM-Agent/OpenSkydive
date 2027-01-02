# Built-in agent: HTTP API and settings

Reference for the command bar's built-in agent ([README](../README.md#built-in-agent)).

## HTTP API (same port as `/mcp`)

| Request | Body | Reply |
|---|---|---|
| `POST /agent` | `{instruction, provider?, max_turns?}` | `{run_id}`. A run in progress is stopped first. |
| `POST /agent/steer` | `{run_id?, text}` | `{run_id}`. A finished run starts a new one. |
| `POST /agent/stop` | `{run_id?}` | `{run_id, stopped}` |
| `POST /agent/memory/reset` | `{}` | `{reset: true}` |
| `POST /agent/task` | `{instruction, apps, …}` | A task from another app: never stops a run, limited apps, approvals ([agent-task.md](agent-task.md)) |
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
- `{type: "task", instruction, beside, agent?, agent_id?}`: with `agent.concurrent` on, a task the scheduler started; `beside` is
  the run it works next to (`null` for the first), and a task beside another names the cursor its steps use (`planner:<model>@2`).
- `{type: "approval", approval_id, name, args, app, target, secure_field}`: a task's input step waits for its caller ([agent-task.md](agent-task.md)).

A subscriber without `Last-Event-ID` first receives the events of the run in progress, so connecting
just after `POST /agent` misses nothing. A ping comment is sent every 15 s. Requests that carry an
`Origin` header, and POSTs that are not `application/json`, are refused, so a web page cannot drive
the desktop. `OPENSKYDIVE_TOKEN` applies here as well.

## Terminals and password managers

The built-in agent never controls a terminal, an SSH client or a password manager. It opens one, or brings it to the front, only
when the user typed a request to open that app in OpenSkydive's own app (`src/agent/kept-apps.js`): "打开终端", "open Termius".
Nothing is clicked or typed there, and what the app shows is not read, in that run or in later ones of its thread. Spoken words,
an app the typed words do not ask to open, and a file or address given along are refused. The apps say where the words came from
in `context.input`: `typed`, `voice`, or `dictated` (words of a voice take sent another way, such as from the field).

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

- `concurrent` (on by default; `false` turns it off): new words during a run are scheduled (`src/agent/sched.js`).
  "停" (or "stop") stops the newest task and "全部停下" ("stop all") every task, by rule. Otherwise a small call of the
  planner model (thinking off) reads the words against the running task: a correction or addition goes into it as
  a steer; only words it calls a separate task start a new run beside it, with its own context, cursor and result
  (at most 3 at once). Unsure, or words that send, pay or delete, go into the running task in order. A sentence that
  holds several unrelated tasks ("…，另外…") is split the same way at `POST /agent`. Apps are held one task at a time
  (`src/agent/claims.js`): a task that needs an app another task is using waits for it, and a step that needs the
  keyboard focus, the clipboard or the real pointer holds the whole desktop. The bench is `bench/sched`.

- `skipClosingCall` and `mergeSteps` (both on by default; `false` turns one off, as does
  `OPENSKYDIVE_SKIP_CLOSING=0` or `OPENSKYDIVE_MERGE_STEPS=0`, which win over the config). With
  `skipClosingCall` the planner may end a run with the call that finishes it, by writing the answer in that
  call's `done_message`; the run ends only when the app reads back what the call asked for, every call of
  the turn succeeded and no stop or confirmation check is pending. With `mergeSteps` the planner sends the
  steps it can already fully specify in one turn; a step that sends, pays, buys, deletes, quits or confirms
  always goes in a turn of its own. Both add their notes and fields only to requests whose tools can use
  them, so other requests are unchanged. Measured 2026-12-24 (13 tasks on macOS and Windows, 5 runs per
  side): every median faster (QuickTime 12.1 to 3.1 s), 0 false "done" in 18 failing or partial tasks.
- `closeJudged` (on by default; `false` or `OPENSKYDIVE_CLOSE_JUDGED=0` turns it off; needs `skipClosingCall`): typing,
  keys, clicks and opening an app take a `done_message` too (`src/agent/close-judged.js`). The run ends on it only when
  the check every answer gets, a fresh look at the changed apps and a judge blind to the run, says DONE. A request that
  asks to read or tell something, a number the app does not show, a failed step or no verdict goes on as before.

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
- Credit cap (hosted models, signed in): one task spends at most 100 credits (`agent.taskCredits`; 0 turns
  it off). Between turns the run sums the server's receipts of its answered hosted calls and pauses before
  the next call once the sum reaches the cap, or when one more call like the last would pass it. A call that
  still passed it is refunded by name (`POST /api/openskydive/refund`), so the task never costs more than the
  cap. The pause makes no further model call: it ends with code `credit_cap`, state `error` and message
  `paused: credit cap …`, says in the user's language what was used and that "continue" goes on with a fresh
  cap, and is not refunded as an unfinished task. Source and the data behind 100: `src/agent/credit-cap.js`.
- `instructions`: appended to the planner's system prompt.
- Memory: the last 8 runs' instructions and answers, in
  `~/.local/state/openskydive/agent-memory.json`, are shown to the planner as context.
- A provider may take its key from `apiKey`, from `apiKeyEnv`, or from `apiKeyCommand` (an argv array,
  for example a Keychain lookup).
- **Realtime brain (optional, off by default).** A provider with `"realtime": "gemini-live"` runs the
  same loop over a Gemini Live session (`src/agent/realtime.js`). It is enabled only with
  `agent.realtime: true`. In the apps (macOS and Windows), Settings > Model > Live video does it: "Turn on live
  video" writes `agent.realtime`, "Service" picks Gemini Live or Doubao (below), and the app adds that service's
  provider (`gemini-live` or `doubao-live`) with the picked "Live model" and makes it `agent.provider`; the pasted
  key is kept in the Keychain or Credential Manager and reaches the service as `OPENSKYDIVE_KEY_GEMINI_LIVE` or
  `OPENSKYDIVE_KEY_DOUBAO_LIVE` after "Save and restart service". Live video turned on this way
  wins over a signed-in account's hosted model (`livePlanner`, `src/agent/settings.js`): it runs on the user's
  own key. While Live is silent for 45 s during a turn the brain sends one nudge user turn, and a second
  silence fails the turn instead of waiting for the server to close the session; text said before an
  `interrupted` is dropped from the answer.
- **Doubao realtime brain (optional).** A provider with `"realtime": "doubao"` (model `1.3.0.0`) runs the loop
  over Volcengine Seed-Realtime 1.0, 豆包实时音视频通话 (`src/agent/doubao.js`), with the same live video. Its key is
  a 豆包语音 console API Key (`X-Api-Key`) whose project has 实时音视频通话 turned on (billed per minute of vision
  and of voice); without it the handshake answers `45000030 requested resource not granted`. Seed-Realtime
  starts a reply only on speech: a user text item is kept as history but answers nothing, and
  `response.create` is refused as an unknown event (measured 2026-12-20). So the run travels as text in the
  session instructions (rebuilt with `session.update` when the user adds a message), and a short phrase in the
  system voice ("请继续" or "Please continue", made once per process by `say` on macOS or System.Speech on Windows,
  `src/agent/doubao-cue.js`; a provider's `"cue"` names a 16 kHz mono WAV instead) is spoken into the session to
  start each reply. A reply still running (its voice plays for seconds after its text) is cancelled first, since a
  cue spoken over it was not taken. Tool results go back as tool items and the model continues by itself; the
  answer is the text of the reply (`response.output_text`), and its voice is ignored. Frames must be JPEG and at
  most 2 a second (the gateway drops faster ones silently), so the brain refuses others. The final event's
  `usage` carries `visionMs` and `audioMs`, the billed durations from `response.done`. Measured 2026-12-20 on
  macOS through `POST /agent` (live video on): Calculator `128 × 46 − 389` answered 5499, read from the video,
  in 3 of 3 runs (3 to 6 s, 2 to 4 turns); a code word shown only in a streamed frame was read and used in a tool
  call 3 of 3 times.
- **Live video (realtime brain only, on by default).** Once a run has read or acted on an app, the
  window of the newest such app streams into the Live session as video frames (`realtimeInput`, at most
  1 fps, the Live API's own limit; JPEG at most 1024 px wide; `src/agent/video.js`). The macOS helper holds a
  ScreenCaptureKit stream of that window for the run (`frame` with `stream: true`, see
  [native-executor.md](native-executor.md#live-video-stream)): each pull returns the newest frame, or nothing when
  the window has not changed, so a frame costs an encode instead of a capture and a still window sends no frames.
  The stream ends a few seconds after the run, and by itself when the service dies. The first frame of a newly
  watched app is sent before the next turn starts. Live takes video into user turns only: the answer to a tool
  response ignores frames that arrived while the call ran (measured: an invented answer instead of a word shown
  only in the frame). So when new frames arrived since the last user turn, the tool responses are followed by a
  short "continue" user turn that also carries the newest frame inline: streamed frames are not ordered against
  that turn, and relying on them alone the model used the frame only 3 to 5 times in 10. Frames never start or
  interrupt a turn themselves, and the session gets a sliding context window, since audio-video sessions end
  after about 2 minutes without one. Pixel coordinates keep referring to the last screenshot an observe or
  action returned, never to a video frame. Turn it off or tune it per provider with `"video": false` or
  `"video": { "fps": 1, "maxWidth": 1024, "minTiles": 0 }` (`minTiles`: the changed 32 px tiles a new frame needs,
  see [native-executor.md](native-executor.md#live-video-stream); 0, the default, sends every pixel change). It needs the macOS native executor (a helper without streams sends
  single-shot PNG frames instead) and a Live model; chat providers (local Qwen4 included) take screenshots per
  request and get no video. The final event carries `video_frames`, `video_streamed` (frames that came from
  the stream) and `usage` (`prompt`, `response` and `image` tokens summed over the run's generations, from Live's
  `usageMetadata`). Gemini Live bills every frame in full, with no reuse between frames: a 1024 px frame is 60
  IMAGE tokens, identical or not, and stays in the context, so it is paid again in every later generation
  (measured 2026-12-18, gemini-3.1-flash-live-preview, 5 identical frames 300 tokens). A frame not sent is the
  only saving; in the Calculator runs the frames were a few per run and the screenshots and turns kept in the
  context made most of the input. Measured 2026-12-17 on gemini-3.1-flash-live-preview (built-in agent, spare-port service): a code
  word shown only inside an image in TextEdit, observed without a screenshot, was read 9/10 with the streamed
  video (5/10 with the earlier single-shot frames, the same day; 0/5 without video); Calculator through
  `POST /agent` passed 10/10 with video (median 2.6 s) and 9/10 without (median 2.2 s), steer and stop passing on
  both.
- **Spoken feedback.** The command bar speaks in a Gemini voice, never a voice synthesized by macOS or Windows
  (founder 2026-12-22). With a live-video planner (Gemini Live on the user's key, Mars-Live 1.0, Doubao
  Seed-Realtime) it is that planner's own voice: live models answer in AUDIO anyway (TEXT is refused at setup;
  the text is Live's output transcription), so the voice was already generated and billed. With a
  screenshot-mode planner (Flare, Ember, Blaze, a local model) `src/agent/tts.js` speaks a short line when the
  task starts and the result when it ends through the account's speech route
  (`POST /api/openskydive/v1/speech`, Gemini TTS, billed in credits like other hosted models, about 0.14 credits
  for a 3-second line, so about 0.3 credits per task); the user needs no key of their own. When the route
  fails or the account has no plan, the run stays silent and the card says why (`voice` event with `error`);
  there is no fallback to a system voice. Either way `src/agent/voiceout.js` passes the audio to the apps as
  `voice` events on `GET /events` (base64 PCM16 24 kHz chunks, the words they say, and `flush` when Live
  reports `interrupted` or `toolCallCancellation`), sent live with no id and never logged or traced; an app
  that connects without `Last-Event-ID` hears the last 8 seconds. A short note in the instructions
  (`VOICE_NOTE`) asks the model to speak briefly in the user's language: a sentence as it starts, a few words
  when it moves to another app, the result in one or two sentences. The words go to the echo filter
  (`voicedLately`, `src/agent/voicecmd.js`), so a microphone that hears the voice never turns it into a task;
  with realtime audio on macOS the microphone runs with the system's voice processing (echo cancellation). The
  apps play it (macOS `SpeechOutput.swift`, AVAudioEngine; Windows `SpeechOutput.cs`, winmm), stop it when the
  user talks over it, and stay silent while voice feedback is off (speaker button, Settings > Voice, "别说话了").
  The Doubao start signal (`doubao-cue.js`) is a shipped clip made with Doubao speech synthesis, not `say`.
  A live generation that ends with words but no audio (Gemini Live sent only its output transcription in 6 of 9
  Windows runs on 2026-12-22) is spoken through the speech route instead, in the same voice
  (`VoiceOut.unvoiced`, `SpokenLines.unvoiced`), so live video never goes silent while the account can speak.
- **Voices.** `src/agent/voiceconf.js` holds the catalog (Mars Live's ids and names: 极光 Aurora, 雪松 Cedar, …,
  each with a gender and a style) and `config.json` `agent.voice.name` the one picked; without a pick the default
  (极光, female) speaks. The account server's `GET /api/openskydive/v1/speech/voices` says which voices it offers:
  the 8 Gemini voices (4 female, 4 male), or Doubao voices only where no Gemini voice is offered (mainland China).
  The speech route speaks the picked voice and falls back to a Doubao voice of the same gender only when Gemini
  fails; with live video, Gemini Live gets the same voice through `speechConfig`. Settings > Voice > Voices (macOS
  `VoicePicker.swift`, Windows `VoicePane.Voices.cs`) and the voice menu list them by name, gender and provider
  with a free preview (`POST /agent/voice/preview`); `GET`/`POST /agent/voice` read and store the pick. The user
  can also say "换成女声", "换成男声" or a voice's name: `change_settings` `voice_name` (`appsettings.js`) stores it
  and the next line already speaks in it. The pick survives a restart (it is in `config.json`).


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


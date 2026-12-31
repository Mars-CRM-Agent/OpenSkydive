# Voice-direct (prototype, off by default)

The voice key's audio goes into a realtime session that hears the user, answers and calls the tools. A take that
would open a new session is checked first (below); the session then hears the whole take as audio, and its own
input transcription is a subtitle only, never the text a run acts on.

## Turn it on

`config.json`:

```json
{ "agent": { "voiceDirect": { "enabled": true, "region": "auto" } } }
```

`region`: `"cn"` (mainland China), `"global"`, or `"auto"` (the system time zone: Asia/Shanghai and the other
mainland zones mean `cn`). `OPENSKYDIVE_VOICE_DIRECT=1` and `OPENSKYDIVE_VOICE_DIRECT_REGION` do the same for tests.

- Windows: the app reads the same switch and streams the voice key's audio to `WS /agent/audio`
  (`app-win/.../CommandBar/LiveAudio.cs`); no setting is shown.
- macOS: pick the existing realtime audio engine (`speechEngine` = the LiveAudio engine); the service decides the rest.

## Full duplex (outside mainland China, the default)

From the first loud chunk two Mars-Live sessions hear the take (`src/agent/voice-duplex.js`):

- the **brain**, a realtime planner run that listens and plans, so it is ready to act when the user stops speaking;
- the **judge** (`listener.js`, judge only), which decides whether the words are a request to the computer.

Every tool call of the brain waits for the judge. An instruction lets the calls through; talk stops the run before any
tool ran; no verdict within 8 s of the release counts as talk. When the brain's session does not open in time, the
planner runs the judge's words, after the same yes. Speaking while the task runs goes into the brain's session. Talk is
billed for the generations it caused; silence causes none. `agent.voiceDirect.brain` picks another arrangement for
comparison: `"planner"` or `"live"` start the brain only after the verdict and act about 4 s later.

`bench/voice-direct/judge.js` tests the judge alone (about a minute, no desktop): commands must pass, talk must not.

The checks below (recognizer plus Ember before a session opens) now apply to the mainland China route only.

## Which session hears it

| Region | Session | Needs |
|---|---|---|
| Mainland China | Doubao Seed-Realtime 1.0 (`"realtime": "doubao"`) | a Doubao realtime key (Settings > Model > Live video) |
| Elsewhere | Gemini Live (`"gemini-live"`), or the account's hosted Mars-Live | a Gemini key, or a plan with Mars-Live |

Mainland China never uses Google: no Gemini Live, no Mars Voice (Chirp) fallback.

## Behaviour

- **Check before a session opens:** a live session is billed per generation, so a take that would open one is first
  judged by the same small chat model as the text route's live gate (`src/agent/voice-direct-gate.js`, using
  `live-gate.js`): the account's Mars-1.8 Ember, then Mars-2.0 Flare; else the user's own chat model; with no model at
  all the take passes. A recognizer hears the take for this check only (Mars Voice; in mainland China only a voice
  model on this computer, and with none there the take is refused with a message). The check runs while the user
  speaks: words that held still 0.5 s are judged, and a "yes" for the take's current words opens the session at once.
  Clear short commands ("打开计算器", "停") pass without a model. Talk opens nothing. Push-to-talk takes are checked
  too: in this mode a key press would otherwise open a billed session.
- **Start:** the take's audio is kept from its first word while it is checked and the session connects, then sent
  in order (up to 30 s).
- **Barge-in and additions:** speaking while the run works goes into the same session, unchecked (no new session
  is billed, and a "stop" must not wait). Gemini Live cancels the
  running tool calls; Doubao cuts its reply. The words join the run as heard (kind `voice`), never re-sent as text.
- **Guards:** tools run through the same loop as a typed task (app approvals, high-risk app refusals, `hand_to_user`).
- **Session does not open (3 s) or fails before any tool ran:** the take's audio (up to 30 s) is transcribed and
  goes the usual way (intent check, then a run). Mainland China: only a voice model installed on this computer;
  with none, the user is told to type or install one. Elsewhere: Mars Voice, else an installed model.
- **Session drops after a tool ran:** nothing is replayed; the run ends and the user decides whether to go on.

## Cost (official list prices, 2026-12-23)

- Doubao Seed-Realtime 1.0: voice 0.2 yuan/min, with video frames 0.4 yuan/min
  ([price page](https://www.volcengine.com/docs/6561/1359370)).
- Gemini Live: per modality and token ([pricing](https://ai.google.dev/gemini-api/docs/pricing)).

Each check costs about 0.05 credits on Ember (PR #267 bench), against roughly 8 to 11 credits for one Mars-Live
instruction.

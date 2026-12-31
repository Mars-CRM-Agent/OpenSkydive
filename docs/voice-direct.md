# Voice-direct (prototype, off by default)

The voice key's audio goes straight into a realtime session that hears the user, answers and calls the tools. Nothing
is transcribed first: the session's own input transcription is a subtitle only, never the text a run acts on.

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

## Which session hears it

| Region | Session | Needs |
|---|---|---|
| Mainland China | Doubao Seed-Realtime 1.0 (`"realtime": "doubao"`) | a Doubao realtime key (Settings > Model > Live video) |
| Elsewhere | Gemini Live (`"gemini-live"`), or the account's hosted Mars-Live | a Gemini key, or a plan with Mars-Live |

Mainland China never uses Google: no Gemini Live, no Mars Voice (Chirp) fallback.

## Behaviour

- **Start:** a key press opens the session at once; speech said while it connects (about 1 s) is buffered and sent.
- **Barge-in and additions:** speaking while the run works goes into the same session. Gemini Live cancels the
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

## Windows live frames

The Windows helper now answers a `frame` with `stream: true` as a JPEG at most `max_width` wide (`native-win`
`raster.rs` `fit_width`, `jpeg_base64`) instead of a full-size PNG, and does not record that frame's size for pixel
input. Before this, Doubao (JPEG only) received no frames at all on Windows; with frames flowing, a Doubao run with
live video is billed at the video rate.

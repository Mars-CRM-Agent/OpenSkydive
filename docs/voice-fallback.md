# Voice input: cloud first, on-device fallback

Mars Voice (the account's cloud dictation, `src/voice/mars.js`) is the default voice input for signed-in users with a
plan. Since this change a Mars Voice take also names an on-device model, and moves to it in the same take when Mars
Voice cannot serve it. The user keeps talking; the command bar's listening line names the on-device model.

## When a take moves on-device

`src/voice/fallback.js`, for `/voice/stream?model=mars&fallback=auto|<model id>`:

| Trigger | Detected | Delay before the on-device model starts |
|---|---|---|
| Signed out, no plan, credits used up, a refusal still remembered | `openMarsVoice` refuses at the start | none |
| No network, server error mid-take | the relay reports an error | none |
| Network hangs | no connection to the server 3 s (`NO_CONNECT_MS`) after speech starts | 3 s |
| The dictation never ends | no end 6 s (`FINISH_MS`) after the app's `Done` | 6 s |

The service keeps the take's audio (up to 120 s). The on-device model hears everything after the last text Mars
Voice settled, so no words are lost and none come twice. Text already shown stays. The app gets one frame
`{"notice": "...", "model": "<id>"}` before the on-device results.

`fallback=auto` picks the best installed model in `FALLBACK_ORDER`. With no model installed, the take runs on Mars
Voice alone and the default fallback model starts downloading, so the next take has one. `fallback=off` keeps the
old behaviour: a failed Mars Voice take ends with Mars Voice's own error words.

## Settings

- macOS: Settings > Voice > Mars Voice > "Use an on-device model when Mars Voice is unavailable" (`voiceFallback`,
  on by default).
- Windows: the same switch on the Mars Voice card (`AppPrefs.VoiceFallback`, on by default).
- On-device only: pick a local model card instead of Mars Voice. Nothing leaves the computer.

## Measuring

`bench/asr-edge` scores recognizers on a mixed Chinese-English command set spoken by macOS voices (never a person),
each clip also with pink noise at about 15 dB SNR:

```sh
node bench/asr-edge/make.js --out <set>                       # 220 clips: 40 lines, 3 Chinese and 2 English voices, clean and noisy
node bench/asr-edge/run.js <set> --runtime <state>/voice/runtime/sherpa-onnx-2.0.4 \
     --installed <state>/voice/models --models <hand-downloaded sherpa-onnx models> --json out.json
node bench/asr-edge/cloud.js <set> --model mars --json cloud.json   # through the running service, billed
```

Scores: character error rate (case, spaces and punctuation ignored), product words kept (Mars, MarsDataAI,
OpenSkydive, Orca, Pinterest, 相册 and others), first-text latency (speech onset to the first text), release-to-text
latency (the end of speech to the final text, as on a push-to-talk release), CPU seconds per audio second and peak
memory, each model in its own process with two threads.

`node test/e2e-voice-fallback.js` checks the whole path against a fake account server whose Mars Voice is down and
then out of credits.

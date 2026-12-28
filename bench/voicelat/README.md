# Voice latency split

Times a spoken task stretch by stretch, the way a user waits through it: speech end, the service hearing the speech
end, the app sending the take, the intent check, the run starting, the first action, each gap between actions, the
answer, and the first audio of the spoken reply. Every take runs the real app and its own service with a test
account, so these are real tasks on a real desktop: keep the sentences harmless (no delete, send, publish, pay or
edits to real data).

1. Build the clips: `node bench/voicelat/make.js bench/voicelat/set-zh.json --out <dir> [--noise -26]`
   (`set-zh-win.json` on Windows). Each scenario is one 16 kHz WAV of `say` lines with silent gaps; `--noise`
   lays steady room noise under it. The manifest gives each line's end and the clip length.
2. Run a batch on a test machine, inside its test lease:
   - macOS: `bench/voicelat/mac-run.sh <manifest> <out> <account.json> [reps] [scenarios...]` (`VL_APP` picks the app).
   - Windows: `bench/voicelat/win-run.ps1 -Manifest <m> -Out <dir> -Account <account.json> [-App <exe>] [-Root <checkout>]`,
     as a one-shot interactive scheduled task.
3. Split the logs: `node bench/voicelat/split.js <out>/* [--json split.json]`.

The service logs the burst stop on trailing silence (speech ended 2 s before, `src/voice/gate.js`) and the first
audio of each spoken line (`src/agent/tts.js`); the app logs each utterance and send (macOS `OPENSKYDIVE_VOICE_LOG`,
Windows `crash.log` in scripted takes).

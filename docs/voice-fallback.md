# Voice input: on-device first, cloud and on-device fallback

Mars Voice (the account's cloud dictation, `src/voice/mars.js`) is the default voice input for signed-in users with a
plan. Since this change a Mars Voice take also names an on-device model, and moves to it in the same take when Mars
Voice cannot serve it. The user keeps talking; the command bar's listening line names the on-device model.

## On-device first

Since 2026-12-22 both apps also send `prefer=local` (Settings > Voice > Mars Voice > "Listen on this computer first",
off by default since 2026-12-24, only with the fallback switch on). `src/voice/local-first.js` then opens the take on the model
`fallback=auto` picks and goes to Mars Voice, with the fallback below, only when no model is installed or the model
cannot open. The app gets one frame `{"notice": "...", "model": "<id>", "reason": "local-first"}` before any text, and
the listening line reads "Listening · <model> · on this computer". With no model installed the take runs on Mars Voice
and the default model starts downloading, so later takes run on the computer. It is off by default: on 200 public real-speech
short utterances (ASCEND Chinese, mixed and English, SLURP English commands; 2026-12-24) Qwen3-ASR 0.6B made fewer
errors than Mars Voice overall (character error rate Mac 10.0% vs 12.3%, Windows 10.6% vs 12.7%) and in English
(Mac 7.9% vs 12.9%, Windows 8.5% vs 13.1%), but more on mixed Chinese-English speech (Mac 18.0% vs 13.8%, Windows 17.7%
vs 14.6%: it often writes the English words in Chinese). Time from release to final text was within about 300 ms either
way and depended on the network (Mac median 368 vs 654 ms, Windows 595 vs 516 ms). The bar for turning it on by default
was no group more than 3 points worse, on both platforms.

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

`fallback=auto` picks the best installed model in `FALLBACK_ORDER` (Qwen3-ASR 0.6B, then X-ASR whole-sentence, then
the others). With no model installed, the take runs on Mars Voice alone and a fallback model starts downloading, so
the next take has one: Qwen3-ASR on a computer with 16 GB of memory or more, else X-ASR whole-sentence.
Models that take a word list (Qwen3-ASR) get the app's vocabulary, which both apps now send to local models too. `fallback=off` keeps the
old behaviour: a failed Mars Voice take ends with Mars Voice's own error words.

## Settings

- macOS: Settings > Voice > Mars Voice > "Use an on-device model when Mars Voice is unavailable" (`voiceFallback`,
  on by default).
- Windows: the same switch on the Mars Voice card (`AppPrefs.VoiceFallback`, on by default).
- "Listen on this computer first" (`voiceLocalFirst` / `AppPrefs.VoiceLocalFirst`, off by default): on starts
  takes on the computer; off is cloud first with the on-device fallback.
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
then out of credits, then a `prefer=local` take, which must start on the on-device model without dialling Mars Voice.

Real speech: the same scripts run on any set in the `make.js` manifest shape. The 2026-12-22 run used 100 utterances
from ASCEND (CAiRE/ASCEND on Hugging Face, CC BY-SA 4.0, spontaneous mixed Chinese-English conversation): all splits,
utterances labelled `mixed`, 2-8 s, without `[UNK]`, taken in turn from each of the 23 speakers, resampled to 16 kHz
with the same lead-in, padding and loudness as `make.js`. Each clip's English words are its "words", so the word
score is the share of English words kept. The product words are still sent as the vocabulary.

## Results: real speech (2026-12-22)

100 ASCEND utterances (417 s, 23 speakers, 305 English words). Windows ROG, two threads per model; Mars Voice through
the service with the product words as phrases, locale zh-CN, 0 errors.

| Model | CER | English words kept | Release to text (median) | Peak memory |
|---|---|---|---|---|
| X-ASR zh-en whole sentence | 9.8% | 270/305 | 91 ms | 0.5 GB |
| Fun-ASR-Nano with vocabulary | 10.9% | 263/305 | 992 ms | 1.4 GB |
| X-ASR zh-en streaming | 12.1% | 255/305 | 61 ms | 0.7 GB |
| Qwen3-ASR 0.6B | 12.6% | 248/305 | 652 ms | 1.9 GB |
| Qwen3-ASR 0.6B with vocabulary | 14.1% | 248/305 | 908 ms | 1.9 GB |
| SenseVoice Small | 14.2% | 220/305 | 134 ms | 0.4 GB |
| Mars Voice (cloud) | 18.9% | 224/305 | 942 ms | none |
| FireRedASR2 CTC | 20.3% | 175/305 | 1015 ms | 0.9 GB |
| Paraformer zh | 32.8% | 48/305 | 98 ms | 0.4 GB |

A vocabulary of words the speaker does not say costs Qwen3-ASR 1.5 points here; on the command set, where the
speaker says them, it gains product words (182 against 115 of 266). `FALLBACK_ORDER` keeps Qwen3-ASR first for that.

## Results: synthetic commands (2026-12-21)

220 clips, two threads per model. Windows: ROG, Ryzen 9 9950X3D2. macOS: MacBook Pro, M4 Max. Mars Voice through the
service with the product words as phrases. CER is on all clips (clean and noisy); latency is the median release-to-text
time.

| Model | Download | CER (Win) | Product words (Win) | Release to text, Win / Mac | Peak memory, Win / Mac |
|---|---|---|---|---|---|
| Qwen3-ASR 0.6B with vocabulary | 879 MB | 18.3% | 182/266 | 815 / 520 ms | 1.9 / 2.7 GB |
| X-ASR zh-en whole sentence | 136 MB | 19.1% | 93/266 | 72 / 52 ms | 0.5 / 0.9 GB |
| Mars Voice (cloud) | none | 22.2% | 165/266 | 896 ms | none |
| SenseVoice Small | 166 MB | 26.6% | 45/266 | 87 / 83 ms | 0.4 / 1.0 GB |
| X-ASR zh-en streaming (the previous pick) | 134 MB | 31.5% | 73/266 | 40 / 26 ms | 1.2 / 1.5 GB |

Fun-ASR-Nano (842 MB, 18.3% with hotwords, 144/266) is as accurate but heavier and its weights' licence is unsettled;
FireRedASR2 CTC (28.6%), Paraformer zh (38.9%), Whisper base (45.8%) and Moonshine base zh (53.9%, non-commercial
licence) are not in the catalog. The clips are synthetic voices; real speakers may rank the models differently.

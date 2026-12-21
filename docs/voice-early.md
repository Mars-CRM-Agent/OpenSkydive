# Voice: acting before the sentence ends, and product words

Two things make a voice command feel slow or wrong: OpenSkydive waits for the whole sentence, checks it with a
model and plans before anything happens, and names it has never heard ("Mars") come back as common words
("mac"). This page covers how the apps and the service deal with both, and how to measure them.

## Early actions

While a take is heard, the apps post each partial text to `POST /agent/early {take, text}` (macOS
`EarlyVoice.swift`, Windows `EarlyVoice.cs`). The service (`src/agent/early.js`) looks only at the head of the
take: an "open <app>" there (打开相册, 请帮我打开备忘录, open Notes) opens that app at once, in the background as
`open_app` does. Chinese app names map through a small table per platform; other names must match an installed
app exactly (macOS Applications folders), so "打开 Pinterest" opens nothing early when no such app exists.

- **Change of mind.** "打开相册，不对，打开备忘录": once the take says 不对 (or 算了, scratch that, never mind…), the
  service quits the app it opened (never one that was already running) and opens the new target. Esc on a take
  sends `drop` and takes the action back the same way.
- **The rest of the take.** When the take ends, its final text is posted first. The intent check then passes a
  take whose head is the action already taken, with no model call, and the run is told
  `[Already done while the user was speaking: Notes was opened …]`, so the planner goes on with the rest instead
  of opening the app again.
- **Utterances.** Each utterance in voice mode has its own key, so a second sentence is a new command, not a
  change of mind of the first.

## Mars Voice pieces

Mars Voice settles text in pieces that can end mid-word ("打开相册，不对，打" then "开计算器，…"). The relay
(`src/voice/mars-relay.js`) now turns settled text into an utterance only at a sentence end or when the burst is
over; before that the apps get it as partial text. Earlier, each piece was sent as its own command.

## Vocabulary

Both apps add built-in terms after the user's own vocabulary (Settings > Voice): Mars, MarsDataAI, Mars Voice,
Orca, Pinterest, OpenSkydive and common app names. Doubao gets them as hotwords, Mars Voice as phrases, and the
rewrite as the spelling to use. Users add their own words, and "heard => meant" fixes, in the same table.
`test/vocabulary-builtin.test.js` keeps both apps' lists in step with `bench/asr/vocab.js`.

## Measuring

- `node bench/asr/make.js --out <dir>` speaks `bench/asr/corpus.json` (24 lines with product words) with two
  Chinese and two English macOS voices; `node bench/asr/run.js <dir> --engines mars,x-asr-zh-en,sense-voice,doubao`
  streams each clip in real time and reports product words kept, character error rate and the time from speech
  onset to the first text naming the line's first word. Doubao needs `DOUBAO_API_KEY`.
- `bench/asr/e2e.js` runs a test copy of the macOS app in voice mode on a recording against a service on its own
  port, inside the live-test queue, and reads the service log: `voice: speech began`, `voice: first words`,
  `voice early: opened …`, `agent intent …` and the run's first `tool started`.

Results of 2026-12-21 (macOS, Tingting voice):

| Engine | Before: speech onset to first action | After |
|---|---|---|
| Local X-ASR (streaming partials) | 9.4–17.9 s | 1.7–2.4 s |
| Mars Voice (no partial text) | 10.5–16.1 s | 5.5–7.3 s |
| Windows (ROG), local X-ASR, one push-to-talk take | 10.4–13.1 s | 2.0–2.3 s to start (the open itself takes 0.6–4.4 s there) |

| Recognizer (48 clips, 58 product words) | Words kept before | After |
|---|---|---|
| Mars Voice | 70.7% | 81.0% |
| Doubao streaming ASR 2.0 | 72.4% | 81.0% |
| Local X-ASR / SenseVoice (no vocabulary input) | 43.1% / 27.6% | unchanged |

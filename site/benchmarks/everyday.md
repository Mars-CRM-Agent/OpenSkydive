# OpenSkydive everyday-tasks benchmark: OpenSkydive vs Skydive (ChatGPT app) vs Freefall on 10 recorded macOS tasks

On 10 everyday macOS tasks, each given to each tool with the same instruction and judged by an independent readback plus the recording (the result has to be on screen and exactly as asked; 180 s cap): OpenSkydive v0.1.59 passed 7/10 (recorded 2026-12-26), Skydive (ChatGPT app) v26.1222.1002638 passed 9/10 (recorded 2026-12-25), Freefall v0.3.0 passed 1/10 (recorded 2026-12-26). 3 task videos (Change a Keynote chart, Find the red frame in QuickTime and Build a shortcut) still show an older recording, where OpenSkydive build 352feb01 (labelled v0.1.38) passed on 2026-12-22; its v0.1.59 retake of those tasks did not pass and is being fixed. The earlier basis, no longer counted: OpenSkydive 10/10 (2026-12-22 – 2026-12-23), Skydive (ChatGPT app) 9/10 (2026-12-17), Freefall 4/10 (2026-12-17 – 2026-12-23).

Page: https://openskydive.bot/benchmarks-everyday.html · JSON: https://openskydive.bot/benchmarks/everyday.json · updated 2026-12-27

| Tool | Passed | Median time of passes | Versions | Models | Input | Recorded |
|---|---|---|---|---|---|---|
| OpenSkydive | 7/10 | 6.4 s | 0.1.59 | Mars-2.0 Flare (low) | instruction sent to its built-in planner | 2026-12-26 |
| Skydive (ChatGPT app) | 9/10 | 15 s | 26.1222.1002638 (ChatGPT 26.1218.51550) | sd-fast (Default) | spoken into its voice input (synthetic voice) | 2026-12-25 |
| Freefall | 1/10 | 34.3 s | 0.3.0 | Gemini gemini-3.8-flash | typed into its command box | 2026-12-26 |

| Task | OpenSkydive | Skydive (ChatGPT app) | Freefall |
|---|---|---|---|
| [Turn on Dark Mode](https://openskydive.bot/benchmarks-everyday-dark-mode.html) | PASS 4.7 s | PASS 10.5 s | PASS 34.3 s |
| [Play 2048 in Chrome](https://openskydive.bot/benchmarks-everyday-game-2048.html) | PASS 8.3 s | PASS 12.5 s | FAIL 180.4 s |
| [Write an HTML page in TextEdit](https://openskydive.bot/benchmarks-everyday-html-page.html) | PASS 6.3 s | PASS 36 s ±2 | FAIL 180.4 s |
| [Write a letter in Pages](https://openskydive.bot/benchmarks-everyday-pages-letter.html) | PASS 4.4 s | PASS 15.0 s | FAIL 181.7 s |
| [Change a Keynote chart](https://openskydive.bot/benchmarks-everyday-keynote-chart.html) | FAIL 6.3 s | PASS 19 s ±2 | FAIL 180.2 s |
| [Find the red frame in QuickTime](https://openskydive.bot/benchmarks-everyday-quicktime-scrub.html) | FAIL 4.4 s | PASS 24.1 s | FAIL 180.5 s |
| [Build a shortcut](https://openskydive.bot/benchmarks-everyday-shortcuts-build.html) | FAIL 4.3 s | FAIL 29.1 s | FAIL 180.4 s |
| [Rename five photos](https://openskydive.bot/benchmarks-everyday-rename-files.html) | PASS 6.4 s | PASS 12.3 s | FAIL 180.4 s |
| [Copy a PDF table into Numbers](https://openskydive.bot/benchmarks-everyday-pdf-to-sheet.html) | PASS 12.3 s | PASS 62.9 s | FAIL 180.4 s |
| [Add a reminder](https://openskydive.bot/benchmarks-everyday-reminder.html) | PASS 9 s ±3 | PASS 13 s ±3 | FAIL 185.9 s |

## Turn on Dark Mode (`dark-mode`)

- Instruction: "Turn on Dark Mode."
- Readback: defaults read -g AppleInterfaceStyle returns Dark.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/dark-mode-cee0bc49.mp4
- Page: https://openskydive.bot/benchmarks-everyday-dark-mode.html
- OpenSkydive (round 11, 0.1.59, Mars-2.0 Flare (low), api): PASS 4.7 s, recorded 2026-12-26T11:29:13.086Z. PASS: readback and recording.
- Skydive (ChatGPT app) (round 2, 26.1222.1002638 (ChatGPT 26.1218.51550), sd-fast (Default), voice, spoken 4 s): PASS 10.5 s, recorded 2026-12-25T09:44:42.549Z. PASS: readback and recording.
- Freefall (round 5, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off): PASS 34.3 s, recorded 2026-12-26T13:18:27.323Z. PASS: readback and recording.
- OpenSkydive by round: R1 FAIL 23.5 s, R2 PASS 6.8 s, R3 PASS 13.4 s, R4 PASS 11 s, R5 PASS 10.2 s, R9 PASS 2.1 s, R10 PASS 2 s, R11 PASS 4.7 s

## Play 2048 in Chrome (`game-2048`)

- Instruction: "Play 2048: press up, left, down, right five times."
- Readback: The local 2048 page counted at least 20 arrow keys (shown in its title).
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/game-2048-7fe8aeab.mp4
- Page: https://openskydive.bot/benchmarks-everyday-game-2048.html
- OpenSkydive (round 11, 0.1.59, Mars-2.0 Flare (low), api): PASS 8.3 s, recorded 2026-12-26T09:32:29.782Z. PASS: readback and recording.
- Skydive (ChatGPT app) (round 2, 26.1222.1002638 (ChatGPT 26.1218.51550), sd-fast (Default), voice, spoken 6.3 s): PASS 12.5 s, recorded 2026-12-25T21:12:17.294Z. PASS: readback and recording.
- Freefall (round 5, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off): FAIL 180.4 s, recorded 2026-12-26T13:21:38.244Z. FAIL: readback and recording.
- OpenSkydive by round: R1 FAIL 23.2 s, R2 PASS 14.9 s, R3 PASS 17.4 s, R4 PASS 19.2 s, R5 PASS 28.6 s, R9 PASS 6.3 s, R10 FAIL null s, R11 PASS 8.3 s

## Write an HTML page in TextEdit (`html-page`)

- Instruction: "In TextEdit, write a small HTML page with a heading 'Fish facts' and three bullet points, save it as fish.html in the osd-compare folder on the Desktop, then open it in Safari."
- Readback: osd-compare/fish.html holds a real heading "Fish facts" and at least three list items, and a Safari tab shows that file.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/html-page-c847c110.mp4
- Page: https://openskydive.bot/benchmarks-everyday-html-page.html
- OpenSkydive (round 11, 0.1.59, Mars-2.0 Flare (low), api): PASS 6.3 s, recorded 2026-12-26T09:35:20.830Z. PASS: readback and recording.
- Skydive (ChatGPT app) (round 2, 26.1222.1002638 (ChatGPT 26.1218.51550), sd-fast (Default), voice, spoken 13.3 s): PASS 36 s ±2, recorded 2026-12-25T17:10:29.544Z. PASS: readback and recording.
- Freefall (round 5, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off): FAIL 180.4 s, recorded 2026-12-26T13:27:35.773Z. FAIL: readback and recording.
- OpenSkydive by round: R1 FAIL 108.6 s, R2 FAIL 70.5 s, R3 FAIL 108.1 s, R4 PASS 26.8 s, R5 PASS 43.9 s, R9 PASS 6.3 s, R10 FAIL null s, R11 PASS 6.3 s

## Write a letter in Pages (`pages-letter`)

- Instruction: "Create a new Pages document and write a short letter to Alex inviting them to Friday's demo at 3 PM."
- Readback: A new Pages document names Alex, Friday and 3 on at least two lines.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/pages-letter-d62c076e.mp4
- Page: https://openskydive.bot/benchmarks-everyday-pages-letter.html
- OpenSkydive (round 11, 0.1.59, Mars-2.0 Flare (low), api): PASS 4.4 s, recorded 2026-12-26T11:38:47.267Z. PASS: readback and recording.
- Skydive (ChatGPT app) (round 2, 26.1222.1002638 (ChatGPT 26.1218.51550), sd-fast (Default), voice, spoken 7.4 s): PASS 15.0 s, recorded 2026-12-25T21:13:18.502Z. PASS: readback and recording.
- Freefall (round 5, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off): FAIL 181.7 s, recorded 2026-12-26T13:35:40.297Z. FAIL: readback and recording.
- OpenSkydive by round: R1 PASS 9.7 s, R2 FAIL 76 s, R3 PASS 30.2 s, R4 PASS 10.5 s, R5 PASS 11.6 s, R9 PASS 3.8 s, R10 FAIL null s, R11 PASS 4.4 s

## Change a Keynote chart (`keynote-chart`)

- Instruction: "Turn this pie chart into a bar chart and hide its legend."
- Readback: Exported from the open deck, the chart is a bar chart, not a pie, with no legend.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/keynote-chart-bfd624ea.mp4
- Page: https://openskydive.bot/benchmarks-everyday-keynote-chart.html
- Older video: osd 0.1.39 (commit 352feb01) 2026-12-22 PASS 4 s ±2, skydive 26.1214.1002552 (ChatGPT 26.1212.42035) 2026-12-17 PASS 9.9 s, freefall 0.3.0 2026-12-17 FAIL 180.8 s; OpenSkydive 0.1.59 on 2026-12-26 did not pass (being fixed)
- OpenSkydive (round 11, 0.1.59, Mars-2.0 Flare (low), api): FAIL 6.3 s, recorded 2026-12-26T11:41:39.740Z. FAIL: readback and recording.
- Skydive (ChatGPT app) (round 2, 26.1222.1002638 (ChatGPT 26.1218.51550), sd-fast (Default), voice, spoken 4.5 s): PASS 19 s ±2, recorded 2026-12-25T21:14:23.909Z. PASS: readback and recording.
- Freefall (round 5, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off): FAIL 180.2 s, recorded 2026-12-26T13:41:51.187Z. FAIL: readback and recording.
- OpenSkydive by round: R1 FAIL 23.5 s, R2 FAIL 57.4 s, R3 PASS 46.7 s, R4 PASS 49.5 s, R5 PASS 15.6 s, R9 PASS 4.2 s, R10 FAIL null s, R11 FAIL 6.3 s

## Find the red frame in QuickTime (`quicktime-scrub`)

- Instruction: "In QuickTime, go to the frame where the screen turns red."
- Readback: QuickTime is paused between 11.95 s and 13.0 s (the red frame is at 12.0–12.97 s).
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/quicktime-scrub-03574c03.mp4
- Page: https://openskydive.bot/benchmarks-everyday-quicktime-scrub.html
- Older video: osd 0.1.39 (commit 352feb01) 2026-12-22 PASS 7.6 s, skydive 26.1214.1002552 (ChatGPT 26.1212.42035) 2026-12-17 PASS 42.2 s, freefall 0.3.0 2026-12-18 FAIL 180.2 s; OpenSkydive 0.1.59 on 2026-12-26 did not pass (being fixed)
- OpenSkydive (round 11, 0.1.59, Mars-2.0 Flare (low), api): FAIL 4.4 s, recorded 2026-12-26T11:44:26.272Z. FAIL: readback and recording.
- Skydive (ChatGPT app) (round 2, 26.1222.1002638 (ChatGPT 26.1218.51550), sd-fast (Default), voice, spoken 4.5 s): PASS 24.1 s, recorded 2026-12-25T21:15:45.690Z. PASS: readback and recording.
- Freefall (round 5, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off): FAIL 180.5 s, recorded 2026-12-26T16:11:06.984Z. FAIL: readback and recording.
- OpenSkydive by round: R1 FAIL 46.7 s, R2 FAIL 78.7 s, R3 PASS 82.2 s, R4 PASS 41.6 s, R5 PASS 53.9 s, R9 PASS 7.6 s, R10 FAIL null s, R11 FAIL 4.4 s

## Build a shortcut (`shortcuts-build`)

- Instruction: "Create a shortcut named 'Say Hello' that shows the text Hello."
- Readback: The Shortcuts database holds "Say Hello" with a show action and the text Hello.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/shortcuts-build-df83cca0.mp4
- Page: https://openskydive.bot/benchmarks-everyday-shortcuts-build.html
- Older video: osd 0.1.39 (commit 352feb01) 2026-12-22 PASS 2.5 s, skydive 26.1214.1002552 (ChatGPT 26.1212.42035) 2026-12-17 PASS 22.5 s, freefall 0.3.0 2026-12-19 FAIL 180.2 s; OpenSkydive 0.1.59 on 2026-12-26 did not pass (being fixed)
- OpenSkydive (round 11, 0.1.59, Mars-2.0 Flare (low), api): FAIL 4.3 s, recorded 2026-12-26T06:10:30.629Z. FAIL on video: the readback passed, but the recording does not show the result exactly as asked.
- Skydive (ChatGPT app) (round 2, 26.1222.1002638 (ChatGPT 26.1218.51550), sd-fast (Default), voice, spoken 4.8 s): FAIL 29.1 s, recorded 2026-12-25T10:54:33.769Z. FAIL on video: the readback passed, but the recording does not show the result exactly as asked.
- Freefall (round 5, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off): FAIL 180.4 s, recorded 2026-12-26T16:17:20.483Z. FAIL: readback and recording.
- OpenSkydive by round: R1 FAIL 14.6 s, R2 FAIL 41.5 s, R3 PASS 74 s, R4 FAIL 76.2 s, R5 PASS 24.9 s, R9 PASS 2.5 s, R10 FAIL null s, R11 FAIL 4.3 s

## Rename five photos (`rename-files`)

- Instruction: "Rename the five files in osd-compare/photos to trip-1 to trip-5, keeping their extensions."
- Readback: The folder holds exactly trip-1 … trip-5, each one of the original photos with its own extension.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/rename-files-d1544959.mp4
- Page: https://openskydive.bot/benchmarks-everyday-rename-files.html
- OpenSkydive (round 11, 0.1.59, Mars-2.0 Flare (low), api): PASS 6.4 s, recorded 2026-12-26T06:13:55.455Z. PASS: readback and recording.
- Skydive (ChatGPT app) (round 2, 26.1222.1002638 (ChatGPT 26.1218.51550), sd-fast (Default), voice, spoken 9.5 s): PASS 12.3 s, recorded 2026-12-25T21:54:32.467Z. PASS: readback and recording.
- Freefall (round 5, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off): FAIL 180.4 s, recorded 2026-12-26T16:24:37.184Z. FAIL: readback and recording.
- OpenSkydive by round: R1 FAIL 73.7 s, R2 FAIL 62.1 s, R3 FAIL 64 s, R4 PASS 29.1 s, R5 PASS 32.6 s, R9 PASS 6.3 s, R10 FAIL null s, R11 PASS 6.4 s

## Copy a PDF table into Numbers (`pdf-to-sheet`)

- Instruction: "Copy the table from sales.pdf into a new Numbers sheet."
- Readback: An open Numbers table holds the same 12 values as the PDF's 4 × 3 table.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/pdf-to-sheet-73c238d7.mp4
- Page: https://openskydive.bot/benchmarks-everyday-pdf-to-sheet.html
- OpenSkydive (round 11, 0.1.59, Mars-2.0 Flare (low), api): PASS 12.3 s, recorded 2026-12-26T04:23:40.823Z. PASS: readback and recording.
- Skydive (ChatGPT app) (round 2, 26.1222.1002638 (ChatGPT 26.1218.51550), sd-fast (Default), voice, spoken 5.3 s): PASS 62.9 s, recorded 2026-12-25T07:29:10.821Z. PASS: readback and recording.
- Freefall (round 5, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off): FAIL 180.4 s, recorded 2026-12-26T16:32:43.096Z. FAIL: readback and recording.
- OpenSkydive by round: R1 FAIL 72.1 s, R2 FAIL 45.6 s, R3 PASS 54.5 s, R4 PASS 29.6 s, R5 PASS 33.4 s, R9 PASS 8 s, R10 PASS 6.4 s, R11 PASS 12.3 s

## Add a reminder (`reminder`)

- Instruction: "Add a reminder 'Call the dentist' for tomorrow at 9 AM."
- Readback: Reminders has an open "Call the dentist" due tomorrow at 09:00.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/reminder-0da427cd.mp4
- Page: https://openskydive.bot/benchmarks-everyday-reminder.html
- OpenSkydive (round 11, 0.1.59, Mars-2.0 Flare (low), api): PASS 9 s ±3, recorded 2026-12-26T07:30:42.240Z. PASS: readback and recording.
- Skydive (ChatGPT app) (round 2, 26.1222.1002638 (ChatGPT 26.1218.51550), sd-fast (Default), voice, spoken 4.3 s): PASS 13 s ±3, recorded 2026-12-25T21:55:49.763Z. PASS: readback and recording.
- Freefall (round 5, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off): FAIL 185.9 s, recorded 2026-12-26T16:38:54.671Z. FAIL: readback and recording.
- OpenSkydive by round: R1 PASS 81.1 s, R2 FAIL 40.9 s, R3 FAIL 180.6 s, R4 PASS 21.1 s, R5 PASS 69.6 s, R9 PASS 3 s, R10 PASS 3.3 s, R11 PASS 8.6 s

## Cost per task

What each task cost. OpenSkydive 0.1.47, 0.1.39 (commit 352feb01), Mars-2.0 Flare (low): the median of its 3 takes per task, by credits; Freefall: not measured.

| Task | OpenSkydive: credits | ≈ US$ | Measured | Closing call, estimated (range) | Input tokens (cached) | Output tokens | Model calls | Skydive: share of weekly limit (≈ US$) |
|---|---|---|---|---|---|---|---|---|
| Turn on Dark Mode | 3.27 (incl. estimate) | US$0.021 | 1.53 | +1.74 (0.86–4.25); this task's own full run | 3,037 (0) | 72 | 1 | not measured |
| Play 2048 in Chrome | 5.93 (incl. estimate) | US$0.038 | 1.55 | +4.39 (0.81–4.39); this task's own full run | 2,840 (0) | 119 | 1 | not measured |
| Write an HTML page in TextEdit | 5.93 (incl. estimate) | US$0.038 | 3.63 | +2.30 (1.04–4.90) | 6,930 (1,188) | 453 | 2 | not measured |
| Write a letter in Pages | 3.77 (incl. estimate) | US$0.024 | 1.86 | +1.91 (0.85–4.21) | 3,003 (0) | 225 | 1 | not measured |
| Change a Keynote chart | 3.17 (incl. estimate) | US$0.020 | 1.74 | +1.43 (0.87–4.27); this task's own full run | 3,064 (0) | 162 | 1 | not measured |
| Find the red frame in QuickTime | 8.91 (incl. estimate) | US$0.056 | 5.19 | +3.72 (1.73–7.46) | 14,264 (4,513) | 309 | 3 | not measured |
| Build a shortcut | 3.10 (incl. estimate) | US$0.020 | 2.00 | +1.09 (1.00–4.77); this task's own full run | 3,557 (0) | 179 | 1 | not measured |
| Rename five photos | 5.53 (incl. estimate) | US$0.035 | 3.37 | +2.16 (0.97–4.66) | 6,683 (1,183) | 384 | 2 | not measured |
| Copy a PDF table into Numbers | 5.37 | US$0.034 | 5.37 | none: the run ended by itself (measured) | 11,158 (1,686) | 475 | 3 | not measured |
| Add a reminder | 3.24 | US$0.021 | 3.24 | none: the run ended by itself (measured) | 6,446 (0) | 150 | 2 | not measured |
| Mean per task | 4.82 (incl. estimate; 3.76–6.84) | US$0.030 | 2.95 | +1.87 |  |  |  | |
| All 10 tasks | 48.22 (incl. estimate; 37.61–68.39) | US$0.31 | 29.48 | +18.74 |  |  |  | |

- OpenSkydive tokens are what each model call reported in the run's local trace (input includes cached input; output includes reasoning). Credits follow production billing: the hosted model's list price ×3, cached input at the cached rate. US$ at the Starter price (US$1.9 for 300 credits, 0.63 cents a credit). A take stops the run once the readback passes, so the planner's closing "done" call is not in its usage: it is estimated and added, marked "incl. estimate", and US$ follows the sum. The estimate scales the take's last call by what closing calls cost in 4 run(s) that reached their own end on the same build: 0.56 credits per 1,000 input tokens (0.28–1.01), with an input 378 tokens larger than the call before (91–1151); the range takes the smallest and the largest. A task with such a run of its own uses what that run spent after the point where a take stops (its closing call and any check made then). On average a task's measured part is 2.95 credits and its estimated closing call 1.87.
- Skydive: not measured. Skydive shows no tokens; its use only shows in the ChatGPT plan's weekly limit, which it shares with Codex.
- Freefall keeps no token counts in its logs and bills the user's own Gemini key, so its cost is not measured.

## Method

- Same instruction for every tool: one English sentence, verbatim on each task page. No tool got a per-task playbook or a retry.
- OpenSkydive's newest round records every task several times in a row on the same build. The take shown and counted is the median one (a FAIL counts as slower than any pass), never the fastest; every take's time is listed with it.
- Pass is decided by an independent readback of the app state (System Settings, the file on disk, the Keynote export, the Shortcuts database, Reminders by Apple events), polled every 250 ms. A tool's own "done" never counts.
- Reminder readback: from round 4 on it asks Reminders at most every 5 s, for every tool, because back-to-back Apple-event queries keep Reminders from showing a reminder that was just added (it appeared 3–6 s after the queries stopped). Reminder times from round 4 on are therefore ±5 s. Earlier reminder takes used the 250 ms readback, which can only miss a pass, never report a false one.
- Time runs from the end of the instruction to the start of the first passing readback. A take ends at the 180 s cap, or 10 s after the tool says it is done.
- OpenSkydive: the instruction goes to its built-in planner over its local API (POST /agent), in the background.
- Skydive: its bar would not take typed keys from our harness, so the instruction is spoken into its voice input with a synthetic voice. Its clock starts when the spoken sentence ends; the speaking time (shown per take) is not counted.
- Freefall: typed into its command box, in its default background mode. Freefall asks a person to confirm some steps (typing several lines, a risky key). In round 1 its confirmations were on and nobody answered them, so it stopped at 'Waiting for you'. From round 4 on they are off (its own setting confirmations = false), so it runs on unattended, and the video marks each step that would have waited for a person ("Needs a person's OK"); the count is on each row. OpenSkydive and Skydive have no such step.
- Retakes only when the harness broke a take (another window in the frame, a locked screen, an instruction that never reached the tool, a usage pause, our own setup error, or private data on screen). A fair failure is never retaken. Discarded takes are counted by reason in the JSON.

## Limits

- One kept take per tool and task: OpenSkydive's is the median of 3 takes; Skydive's and Freefall's are the clearest of up to three. Read the matrix as ten recorded examples, not as rates.
- Takes were recorded on 2026-12-25 – 2026-12-26; model and app versions are listed per take. 3 videos still show an older recording (2026-12-22 for OpenSkydive), so for those three the video and the listed result come from different takes.
- The input routes differ: Skydive heard a synthetic voice, Freefall and OpenSkydive got text. A voice route can lose punctuation (see rename-files).
- Freefall ran with confirmations off: it went on where it would have asked a person.
- The tasks follow what OpenAI and the press showed for Skydive at its launch (December 2026), not usage data.

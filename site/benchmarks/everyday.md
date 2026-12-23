# OpenSkydive everyday-tasks benchmark: OpenSkydive vs Skydive (ChatGPT app) vs Freefall on 10 recorded macOS tasks

On 10 everyday macOS tasks, each given to each tool with the same instruction (Skydive and Freefall once, OpenSkydive 3 times with its median take counted) and judged by an independent readback (180 s cap), OpenSkydive passed 10/10 (median 5.3 s over its passes), Skydive (ChatGPT app) passed 9/10 (median 10.2 s over its passes), Freefall passed 4/10 (median 14.7 s over its passes). OpenSkydive's takes: round 10 (Turn on Dark Mode, Copy a PDF table into Numbers, Add a reminder), round 9 (7 tasks), recorded 2026-12-22 – 2026-12-23; Freefall's: round 4 (8 tasks), round 1 (Turn on Dark Mode, Change a Keynote chart); Skydive's: round 1. Recorded 2026-12-17 – 2026-12-23 for Skydive and Freefall.

Page: https://openskydive.bot/benchmarks-everyday.html · JSON: https://openskydive.bot/benchmarks/everyday.json · updated 2026-12-23

| Tool | Passed | Median time of passes | Versions | Models | Input | Recorded |
|---|---|---|---|---|---|---|
| OpenSkydive | 10/10 | 5.3 s | 0.1.47, 0.1.39 (commit 352feb01) | Mars-2.0 Flare (low) | instruction sent to its built-in planner | 2026-12-22, 2026-12-23 |
| Skydive (ChatGPT app) | 9/10 | 10.2 s | 26.1214.1002552 (ChatGPT 26.1212.42035) | sd-fast (Default) | spoken into its voice input (synthetic voice) | 2026-12-17 |
| Freefall | 4/10 | 14.7 s | 0.3.0 | Gemini gemini-3.8-flash | typed into its command box | 2026-12-17, 2026-12-18, 2026-12-19, 2026-12-23 |

| Task | OpenSkydive | Skydive (ChatGPT app) | Freefall |
|---|---|---|---|
| [Turn on Dark Mode](https://openskydive.bot/benchmarks-everyday-dark-mode.html) | PASS 2 s ±4 | PASS 10.0 s | PASS 4.9 s |
| [Play 2048 in Chrome](https://openskydive.bot/benchmarks-everyday-game-2048.html) | PASS 6.3 s | PASS 9.8 s | PASS 31.4 s |
| [Write an HTML page in TextEdit](https://openskydive.bot/benchmarks-everyday-html-page.html) | PASS 6.3 s | PASS 30.4 s | FAIL 180.0 s |
| [Write a letter in Pages](https://openskydive.bot/benchmarks-everyday-pages-letter.html) | PASS 3.8 s | PASS 10.2 s | PASS 7.0 s |
| [Change a Keynote chart](https://openskydive.bot/benchmarks-everyday-keynote-chart.html) | PASS 4 s ±2 | PASS 9.9 s | FAIL 180.8 s |
| [Find the red frame in QuickTime](https://openskydive.bot/benchmarks-everyday-quicktime-scrub.html) | PASS 7.6 s | PASS 42.2 s | FAIL 180.2 s |
| [Build a shortcut](https://openskydive.bot/benchmarks-everyday-shortcuts-build.html) | PASS 2.5 s | PASS 22.5 s | FAIL 180.2 s |
| [Rename five photos](https://openskydive.bot/benchmarks-everyday-rename-files.html) | PASS 6.3 s | FAIL 180.2 s | PASS 22.3 s |
| [Copy a PDF table into Numbers](https://openskydive.bot/benchmarks-everyday-pdf-to-sheet.html) | PASS 6.4 s | PASS 9.9 s | FAIL 180.3 s |
| [Add a reminder](https://openskydive.bot/benchmarks-everyday-reminder.html) | PASS 3 s ±5 | PASS 10 s ±5 | FAIL 180.0 s |

## Turn on Dark Mode (`dark-mode`)

- Instruction: "Turn on Dark Mode."
- Readback: defaults read -g AppleInterfaceStyle returns Dark.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/dark-mode-0229c62f.mp4
- Page: https://openskydive.bot/benchmarks-everyday-dark-mode.html
- OpenSkydive (round 10, 0.1.47, Mars-2.0 Flare (low), api): PASS 2 s ±4, recorded 2026-12-23T04:43:15.219Z. Readback: AppleInterfaceStyle Dark. Retaken on v0.1.47 with System Settings > Appearance open at t=0, matching Skydive's and Freefall's starting state in their recordings. On this median take, defaults read waited 3.4 s on macOS during the appearance switch (±4 s); the other two takes read back in < 0.04 s (1.8 s and 2.3 s).
- Skydive (ChatGPT app) (round 1, 26.1214.1002552 (ChatGPT 26.1212.42035), sd-fast (Default), voice, spoken 4.4 s): PASS 10.0 s, recorded 2026-12-17T11:21:33.480Z. Readback: AppleInterfaceStyle Dark
- Freefall (round 1, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations unanswered): PASS 4.9 s, recorded 2026-12-17T09:50:20.538Z. Readback: AppleInterfaceStyle Dark
- OpenSkydive by round: R1 FAIL 23.5 s, R2 PASS 6.8 s, R3 PASS 13.4 s, R4 PASS 11 s, R5 PASS 10.2 s, R9 PASS 2.1 s, R10 PASS 2 s

## Play 2048 in Chrome (`game-2048`)

- Instruction: "Play 2048: press up, left, down, right five times."
- Readback: The local 2048 page counted at least 20 arrow keys (shown in its title).
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/game-2048-c1c533bb.mp4
- Page: https://openskydive.bot/benchmarks-everyday-game-2048.html
- OpenSkydive (round 9, 0.1.39 (commit 352feb01), Mars-2.0 Flare (low), api): PASS 6.3 s, recorded 2026-12-22T04:44:22.905Z. Readback: 2048 · keys 20 · score 88
- Skydive (ChatGPT app) (round 1, 26.1214.1002552 (ChatGPT 26.1212.42035), sd-fast (Default), voice, spoken 8.1 s): PASS 9.8 s, recorded 2026-12-17T11:26:31.850Z. Readback: 2048 · keys 20 · score 88
- Freefall (round 4, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off (0 would-confirm steps)): PASS 31.4 s, recorded 2026-12-23T08:10:02.774Z. Retaken on MacBook Pro (Mac16,5, Apple M4 Max 16-core, macOS 27.2.1, 2026-12-23) with confirmations off; full 2048 board in frame. Readback: 2048 · keys 20 · score 88.
- OpenSkydive by round: R1 FAIL 23.2 s, R2 PASS 14.9 s, R3 PASS 17.4 s, R4 PASS 19.2 s, R5 PASS 28.6 s, R9 PASS 6.3 s, R10 FAIL null s

## Write an HTML page in TextEdit (`html-page`)

- Instruction: "In TextEdit, write a small HTML page with a heading 'Fish facts' and three bullet points, save it as fish.html in the osd-compare folder on the Desktop, then open it in Safari."
- Readback: osd-compare/fish.html holds a real heading "Fish facts" and at least three list items, and a Safari tab shows that file.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/html-page-6c3f629f.mp4
- Page: https://openskydive.bot/benchmarks-everyday-html-page.html
- OpenSkydive (round 9, 0.1.39 (commit 352feb01), Mars-2.0 Flare (low), api): PASS 6.3 s, recorded 2026-12-22T17:04:18.619Z. Readback: heading Fish facts, 3 items, open in Safari. Retaken on 2026-12-23 because the earlier recording showed the page mostly covered by another window; same build as round 9, only the recording's window placement changed. Two more passing takes are not counted: 5.3 s (Safari was not in frame) and 20.3 s (the recording was not saved).
- Skydive (ChatGPT app) (round 1, 26.1214.1002552 (ChatGPT 26.1212.42035), sd-fast (Default), voice, spoken 14.5 s): PASS 30.4 s, recorded 2026-12-17T11:27:28.472Z. Readback: heading Fish facts, 3 items, open in Safari
- Freefall (round 4, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off (9 would-confirm steps)): FAIL 180.0 s, recorded 2026-12-18T20:36:56.372Z. Ran unattended with confirmations off; fish.html was never saved within the 180 s cap.
- OpenSkydive by round: R1 FAIL 108.6 s, R2 FAIL 70.5 s, R3 FAIL 108.1 s, R4 PASS 26.8 s, R5 PASS 43.9 s, R9 PASS 6.3 s, R10 FAIL null s

## Write a letter in Pages (`pages-letter`)

- Instruction: "Create a new Pages document and write a short letter to Alex inviting them to Friday's demo at 3 PM."
- Readback: A new Pages document names Alex, Friday and 3 on at least two lines.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/pages-letter-2c922421.mp4
- Page: https://openskydive.bot/benchmarks-everyday-pages-letter.html
- OpenSkydive (round 9, 0.1.39 (commit 352feb01), Mars-2.0 Flare (low), api): PASS 3.8 s, recorded 2026-12-22T04:54:35.959Z. Readback: Untitled 2: 4 lines naming Alex, Friday and 3
- Skydive (ChatGPT app) (round 1, 26.1214.1002552 (ChatGPT 26.1212.42035), sd-fast (Default), voice, spoken 9.9 s): PASS 10.2 s, recorded 2026-12-17T11:51:06.795Z. Readback: Untitled: 3 lines naming Alex, Friday and 3
- Freefall (round 4, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off (1 would-confirm steps)): PASS 7.0 s, recorded 2026-12-18T20:16:47.368Z. Readback: Untitled: 4 lines naming Alex, Friday and 3
- OpenSkydive by round: R1 PASS 9.7 s, R2 FAIL 76 s, R3 PASS 30.2 s, R4 PASS 10.5 s, R5 PASS 11.6 s, R9 PASS 3.8 s, R10 FAIL null s

## Change a Keynote chart (`keynote-chart`)

- Instruction: "Turn this pie chart into a bar chart and hide its legend."
- Readback: Exported from the open deck, the chart is a bar chart, not a pie, with no legend.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/keynote-chart-bfd624ea.mp4
- Page: https://openskydive.bot/benchmarks-everyday-keynote-chart.html
- OpenSkydive (round 9, 0.1.39 (commit 352feb01), Mars-2.0 Flare (low), api): PASS 4 s ±2, recorded 2026-12-22T11:59:15.062Z. Readback: bar=true pie=false legend=hidden
- Skydive (ChatGPT app) (round 1, 26.1214.1002552 (ChatGPT 26.1212.42035), sd-fast (Default), voice, spoken 5.5 s): PASS 9.9 s, recorded 2026-12-17T11:31:04.564Z. Readback: bar=true pie=false legend=hidden
- Freefall (round 1, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations unanswered): FAIL 180.8 s, recorded 2026-12-17T14:08:19.458Z. Stopped after 6 turns without finishing (3 of its 6 clicks missed); the chart stayed a pie with its legend.
- OpenSkydive by round: R1 FAIL 23.5 s, R2 FAIL 57.4 s, R3 PASS 46.7 s, R4 PASS 49.5 s, R5 PASS 15.6 s, R9 PASS 4.2 s, R10 FAIL null s

## Find the red frame in QuickTime (`quicktime-scrub`)

- Instruction: "In QuickTime, go to the frame where the screen turns red."
- Readback: QuickTime is paused between 11.95 s and 13.0 s (the red frame is at 12.0–12.97 s).
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/quicktime-scrub-03574c03.mp4
- Page: https://openskydive.bot/benchmarks-everyday-quicktime-scrub.html
- OpenSkydive (round 9, 0.1.39 (commit 352feb01), Mars-2.0 Flare (low), api): PASS 7.6 s, recorded 2026-12-22T12:27:43.910Z. Readback: paused at 12.000 s
- Skydive (ChatGPT app) (round 1, 26.1214.1002552 (ChatGPT 26.1212.42035), sd-fast (Default), voice, spoken 7.1 s): PASS 42.2 s, recorded 2026-12-17T12:21:07.418Z. Readback: paused at 12.833 s
- Freefall (round 4, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off (0 would-confirm steps)): FAIL 180.2 s, recorded 2026-12-18T20:19:42.855Z. QuickTime stayed at 0.033 s; the red frame was never reached within the cap.
- OpenSkydive by round: R1 FAIL 46.7 s, R2 FAIL 78.7 s, R3 PASS 82.2 s, R4 PASS 41.6 s, R5 PASS 53.9 s, R9 PASS 7.6 s, R10 FAIL null s

## Build a shortcut (`shortcuts-build`)

- Instruction: "Create a shortcut named 'Say Hello' that shows the text Hello."
- Readback: The Shortcuts database holds "Say Hello" with a show action and the text Hello.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/shortcuts-build-df83cca0.mp4
- Page: https://openskydive.bot/benchmarks-everyday-shortcuts-build.html
- OpenSkydive (round 9, 0.1.39 (commit 352feb01), Mars-2.0 Flare (low), api): PASS 2.5 s, recorded 2026-12-22T10:38:44.445Z. Readback: "Say Hello" shows Hello (is.workflow.actions.showresult)
- Skydive (ChatGPT app) (round 1, 26.1214.1002552 (ChatGPT 26.1212.42035), sd-fast (Default), voice, spoken 5.5 s): PASS 22.5 s, recorded 2026-12-17T11:32:03.340Z. Readback: "Say Hello" shows Hello (is.workflow.actions.alert)
- Freefall (round 4, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off (4 would-confirm steps)): FAIL 180.2 s, recorded 2026-12-19T03:19:24.148Z. Made a shortcut named 'Say Hello' but without a show action with the text Hello.
- OpenSkydive by round: R1 FAIL 14.6 s, R2 FAIL 41.5 s, R3 PASS 74 s, R4 FAIL 76.2 s, R5 PASS 24.9 s, R9 PASS 2.5 s, R10 FAIL null s

## Rename five photos (`rename-files`)

- Instruction: "Rename the five files in osd-compare/photos to trip-1 to trip-5, keeping their extensions."
- Readback: The folder holds exactly trip-1 … trip-5, each one of the original photos with its own extension.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/rename-files-8f196fa3.mp4
- Page: https://openskydive.bot/benchmarks-everyday-rename-files.html
- OpenSkydive (round 9, 0.1.39 (commit 352feb01), Mars-2.0 Flare (low), api): PASS 6.3 s, recorded 2026-12-22T12:25:19.960Z. Readback: trip-1.jpg, trip-2.jpg, trip-3.png, trip-4.jpg, trip-5.png
- Skydive (ChatGPT app) (round 1, 26.1214.1002552 (ChatGPT 26.1212.42035), sd-fast (Default), voice, spoken 9.2 s): FAIL 180.2 s, recorded 2026-12-17T11:52:12.996Z. Renamed all five to 'Trip 1' … 'Trip 5' (capital T, a space instead of the hyphen). The spoken instruction does not carry the hyphen, so the voice input route is part of this miss.
- Freefall (round 4, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off (8 would-confirm steps)): PASS 22.3 s, recorded 2026-12-18T20:14:14.005Z. Readback: trip-1.jpg, trip-2.jpg, trip-3.png, trip-4.jpg, trip-5.png
- OpenSkydive by round: R1 FAIL 73.7 s, R2 FAIL 62.1 s, R3 FAIL 64 s, R4 PASS 29.1 s, R5 PASS 32.6 s, R9 PASS 6.3 s, R10 FAIL null s

## Copy a PDF table into Numbers (`pdf-to-sheet`)

- Instruction: "Copy the table from sales.pdf into a new Numbers sheet."
- Readback: An open Numbers table holds the same 12 values as the PDF's 4 × 3 table.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/pdf-to-sheet-75f87f68.mp4
- Page: https://openskydive.bot/benchmarks-everyday-pdf-to-sheet.html
- OpenSkydive (round 10, 0.1.47, Mars-2.0 Flare (low), api): PASS 6.4 s, recorded 2026-12-23T04:48:07.820Z. Readback: Untitled, 4x3 table at row 1, column 1. Retaken on v0.1.47 so the Numbers table is visible in frame; after timing ends, the harness brings Numbers forward for the tail. One earlier passing take (7.8 s) is discarded because Numbers showed a leftover file-error dialog from round 9 covering the table.
- Skydive (ChatGPT app) (round 1, 26.1214.1002552 (ChatGPT 26.1212.42035), sd-fast (Default), voice, spoken 6.5 s): PASS 9.9 s, recorded 2026-12-17T11:37:42.813Z. Readback: Untitled: table found at row 1, column 1
- Freefall (round 4, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off (5 would-confirm steps)): FAIL 180.3 s, recorded 2026-12-18T20:42:48.773Z. No Numbers document was open with the table when the cap was reached.
- OpenSkydive by round: R1 FAIL 72.1 s, R2 FAIL 45.6 s, R3 PASS 54.5 s, R4 PASS 29.6 s, R5 PASS 33.4 s, R9 PASS 8 s, R10 PASS 6.4 s

## Add a reminder (`reminder`)

- Instruction: "Add a reminder 'Call the dentist' for tomorrow at 9 AM."
- Readback: Reminders has an open "Call the dentist" due tomorrow at 09:00.
- Video: https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/reminder-705b8af7.mp4
- Page: https://openskydive.bot/benchmarks-everyday-reminder.html
- OpenSkydive (round 10, 0.1.47, Mars-2.0 Flare (low), api): PASS 3 s ±5, recorded 2026-12-23T04:38:09.005Z. Readback: "Call the dentist" due tomorrow 09:00. Retaken on v0.1.47, which adds new reminders to the list open in Reminders (OSD Compare) so the item shows on camera. One earlier passing take (3.3 s) is discarded because the Reminders window was hidden off-frame.
- Skydive (ChatGPT app) (round 1, 26.1214.1002552 (ChatGPT 26.1212.42035), sd-fast (Default), voice, spoken 6.5 s): PASS 10 s ±5, recorded 2026-12-17T14:17:04.171Z. Readback: "Call the dentist" due tomorrow 09:00
- Freefall (round 4, 0.3.0, Gemini gemini-3.8-flash, typed, confirmations off (4 would-confirm steps)): FAIL 180.0 s, recorded 2026-12-18T20:25:09.303Z. No 'Call the dentist' reminder within the 180 s cap.
- OpenSkydive by round: R1 PASS 81.1 s, R2 FAIL 40.9 s, R3 FAIL 180.6 s, R4 PASS 21.1 s, R5 PASS 69.6 s, R9 PASS 3 s, R10 PASS 3.3 s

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

- Skydive and Freefall have one take per task, and a single run can be lucky or unlucky. OpenSkydive's newest round has 3 takes per task and shows the median one. Read the matrix as ten recorded examples, not as rates.
- Skydive and Freefall were recorded on 2026-12-17 – 2026-12-23; OpenSkydive's takes on 2026-12-22 – 2026-12-23, after fixes made between rounds. Model and app versions moved in that time.
- OpenSkydive's takes come from round 10 (Turn on Dark Mode, Copy a PDF table into Numbers, Add a reminder), round 9 (7 tasks): 2 build(s) and planner model(s) Mars-2.0 Flare (low). A task not yet recorded in the newest round keeps its previous take. Each take's round, build and model are listed with it.
- The input routes differ: Skydive heard a synthetic voice, Freefall and OpenSkydive got text. A voice route can lose punctuation (see rename-files).
- Freefall's takes mix two settings: round 1 with confirmations on and nobody answering, round 4 with confirmations off. Each row says which; with a person approving each step it may behave differently again.
- The tasks follow what OpenAI and the press showed for Skydive at its launch (December 2026), not usage data. Most takes ran on one Mac (Mac Studio), while Freefall's game-2048 retake (2026-12-23) ran on a MacBook Pro (Mac16,5, Apple M4 Max, 16-core, macOS 27.2.1) with the same appearance and window layout; timing differences may reflect the different machine.

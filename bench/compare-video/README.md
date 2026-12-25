# Recorded comparison: OpenSkydive, Skydive, Freefall

Ten everyday Mac tasks, each given to three computer-use agents as the same typed English
instruction, recorded and put side by side. The scenarios (fixture, instruction, independent
readback, reset) live in [`scenarios/`](scenarios/); this directory records and composes them.

## Run

```sh
# one take: one scenario, one tool (osd | skydive | freefall)
node bench/compare-video/take.js dark-mode osd --out <dir>
node bench/compare-video/take.js dark-mode osd --out <dir> --rehearse   # no recording, no Return

# Skydive takes in one queue hold (usage-pause Continue pressed at most once per batch, never above 80 %)
node bench/compare-video/skydive-batch.js dark-mode game-2048 --out <dir>

# the side-by-side clip of one scenario, then the reel with the scoreboard
node bench/compare-video/compose.js dark-mode --out <dir>
node bench/compare-video/compose.js --reel --out <dir>
```

`<dir>` defaults to `$COMPARE_VIDEO_OUT`, else `~/Movies/OpenSkydive/compare-video`. A take writes
`takes/<scenario>/<tool>.mov`, a contact sheet `takes/<scenario>/<tool>-sheet.png` and a row in
`results.json`; compose writes `composed/<scenario>.mp4` and `composed/reel.mp4`.

## What a take does

1. Queues itself on the host-wide live queue (`openskydive queue --app <scenario apps>`), with
   `FOCUS_STEAL_OK=1`: Skydive works in the foreground and Freefall brings its box to the front.
2. Silences the other two tools so only one can hear the prompt: OpenSkydive's bar and Skydive's
   launcher are closed, Freefall's box is closed, and Freefall is quit during Skydive takes (both
   bind ⌃Space; the harness never presses ⌃Space).
3. Clean frame ([`lib/clean.js`](lib/clean.js)): every app that is not the scenario's or a tool's is
   hidden (and shown again after), the appearance is Dark unless the scenario owns it, the keyboard
   input source is ABC (an input method would rewrite the typed prompt), and the pointer waits
   outside the recorded region. Only an 800x1340-point region at the top centre of the main display
   is recorded; the scenario's windows are parked inside it. A window the task opens later (a new document, the
   browser window that shows a saved page) is moved into the region as it appears
   ([`lib/follow.js`](lib/follow.js); the row lists it under `followed`), so the clip shows the result. Personal text the scenario apps show
   (the user's name, email addresses, the Family row) is found by accessibility and blacked out
   while recording. Any other window that enters the region is logged in the row's `dirty` list.
4. Scenario setup; the readback must fail before the instruction is given.
5. Records the region with `screencapture -v` (ScreenCaptureKit), re-encoded afterwards to constant 30 fps HEVC
   on VideoToolbox (`COMPARE_RECORDER=avfoundation` uses ffmpeg's AVFoundation input instead). screencapture runs
   under `lib/capture-guard.js`, which stops it with SIGINT (the video is kept) when the take ends, when the take
   dies without stopping it, or at the take's timeout plus 120 s, and then checks that macOS's `replayd` no
   longer writes the recording. A recording replayd still writes fails the take with the file's path under
   `~/Library/Group Containers/group.com.apple.screencapture/ScreenRecordings/`; replayd itself is never stopped,
   since other recordings use it. `screencapture -V` is not used: with it, SIGINT ends screencapture without
   writing the video, and the limit counts recorded frames, so on a still screen it never runs out.
6. Gives the instruction:
   - **OpenSkydive**: types the instruction into its command bar, as a person does (founder 2026-12-25: the
     clip must show the product, not only its cursor). The launcher hotkey opens the bar, ⌘N starts a new task,
     the typed text is read back by accessibility, then Return (t0). The app then puts the bar away and shows its
     mark and status capsule at the top of the screen (RunBadge), its labelled cursor, and the result where the
     run acted. "Start listening when the command bar opens" is off for the take (`openskydive://set`, put back
     after), so no microphone opens. The bar talks to the app's own service, so the take runs on the app's
     planner and account; the row says `osd_input: "bar"`. `OSD_INPUT=http` keeps the earlier route (`POST /agent`
     with the planner's `provider`, bar closed).
   - **Skydive**: by voice, its main input. For the take the default microphone is the BlackHole 2ch
     virtual device and Skydive's launcher is in its voice form (`skydive.launcherInput = voice`); the
     instruction is spoken into it with `say -v 'Zoe (Premium)' -r 170 -a "BlackHole 2ch"`, never to the
     speakers. t0 is the end of playback and `speech_ms` is logged; the microphone, the preference
     and the input device are put back after the take (also after a crash). `SKYDIVE_INPUT=typed` keeps
     the typed route, which on 2026-12-17 never reached Skydive's launcher (keys went to the front
     app; the take stops and clears ChatGPT's composer if they land there).
   - **Freefall**: ⇧⌘Space opens its command box; the focused field is verified by accessibility,
     the prompt typed and read back, Return. "Let the model see Freefall" is turned on for the take
     so its pointer and pills appear in the recording, and put back after.
7. t0 is that Return (or the request). The readback runs every 2 s until it passes, 180 s pass,
   or 4 s after the tool says it is done (each round starts short-lived osascript clients, and
   WindowServer keeps a port for every exited one until logout). `ms` runs from t0 to the start of the readback that
   passed; pass never rests on a tool's own answer.
8. Stops the tool, records 2.5 s more, resets the scenario and puts everything back. What the clean
   frame changed is kept in `<dir>/.take-state.json` until it is undone, so a take that crashed is
   undone by the next one.

## Compose

A scenario clip is 3840x2160: the instruction on top, OpenSkydive | Skydive | Freefall below, each
pane labelled with the tool, its model and version. The panes are synced at t0 with one second
before it. The band under each pane counts from t0 and stops at that tool's result, which then
shows as a PASS or FAIL badge, with the pane outlined in the same colour; a pane whose tool ended
early holds its last frame. The reel joins the clips in scenario order and ends on a scoreboard.
Labels are drawn with AppKit ([`lib/cards.js`](lib/cards.js)); decoding, scaling and encoding run on
VideoToolbox only.

Freefall asks a person to confirm some steps (multi-line typing, Return where the focused element is
unknown or may send, a high risk score). For the comparison its confirmations are off
(`confirmations = false` in `~/.config/freefall/config.toml`), so it runs on, and the clip marks each
step where it would have waited: an orange card on its pane and "asks a person to confirm N×" under
its name; OpenSkydive, which has no confirmation step, reads "no confirmation needed". The steps come
from Freefall's own verdicts, which it does not store: capture its brain's WebSocket while the takes
run, then write them into the rows ([`lib/confirmMarks.js`](lib/confirmMarks.js),
[`lib/wscap.js`](lib/wscap.js)):

```
sudo tcpdump -i lo0 -U -s 0 -w <capture.pcap> "tcp src port 8765"   # start it, then restart Freefall
node bench/compare-video/freefall-verdicts.js <capture.pcap> --out <dir>
```

## One OpenSkydive, three brains

`COMPARE_SET=brains` records the same take with three planners instead of three products
([`drivers/brains.js`](drivers/brains.js)): `live` (a Gemini Live provider; the app window streams into
the session as video), `claude` (the Claude Code decider started with `openskydive claude`; it sees the
app through MCP observe screenshots) and `deepseek` (a hosted chat provider; a screenshot with each
observe). `calculator` is a short scenario kept for this set (not in `SCENARIOS`).

```sh
COMPARE_SET=brains node bench/compare-video/take.js calculator live --out <dir>
COMPARE_SET=brains node bench/compare-video/compose.js calculator --out <dir>
```

The provider names come from `COMPARE_LIVE_PROVIDER` (default `gemini-live`, which needs
`agent.realtime: true`) and `COMPARE_CHAT_PROVIDER` (default `deepseek-aisa`).

Repeated takes and their summary (the published live-video benchmark):

```sh
node bench/compare-video/brains-bench.js --reps 5 --out <dir>          # 5 rounds x 2 scenarios x 3 brains
node bench/compare-video/brains-bench.js --summary --since <ISO> --out <dir>   # -> <dir>/brains-summary.json
```

Each round holds the live queue once. The published run used a service instance of its own, so other work on
the Mac could not share it: start one from this checkout with `node bin/openskydive.js serve --port 18795`,
point the takes at it with `OPENSKYDIVE_URL=http://127.0.0.1:18795`, and start the Claude decider for that
port with `OPENSKYDIVE_PORT=18795 openskydive claude`. A take the harness broke (recorder or fixture error)
is kept in the rows as `harness_error` and left out of every statistic. `node bench/site-live.js
<dir>/brains-summary.json` writes the site pages and `site/benchmarks/live-video.json`.

## Public cut (openskydive.bot)

The site page `benchmarks-everyday.html` (overview) and `benchmarks-everyday-<task>.html` (one per task) show the
current round with every kept take on video. The private
side-by-side clips can show what the recording masks missed (a home path in a browser address bar, a
bookmarks bar, an account chip), so the public videos are cut again with a privacy pass:

```sh
# 1. find personal text in every kept take (Vision OCR at full size, every 0.5 s) -> boxes and times
node bench/compare-video/privacy.js <first round dir> <current round dir> --out <dir>/public-blur.json
# 2. one side-by-side clip per task, blurred where those boxes show (and, for takes not typed into the bar, OpenSkydive's
#    voice bar, PUBLIC_BLUR; a bar take's top strip is left readable and checked on the sheet), H.264;
#    the site uses 720p at 1.6 Mbit/s (about 25-40 MB a clip)
for t in dark-mode game-2048 html-page pages-letter keynote-chart quicktime-scrub shortcuts-build rename-files pdf-to-sheet reminder; do
  node bench/compare-video/compose.js $t --out <current round dir> --base <first round dir> --label "osd=Round <n>" \
    --privacy <dir>/public-blur.json --dest <public dir> --height 720 --codec h264 --bitrate 1600k
done
# 3. raw takes: each kept take whole, blurred the same way
node bench/compare-video/export-raw.js --out <current round dir> --base <first round dir> \
  --privacy <dir>/public-blur.json --dest <public dir>/raw
# 4. summary, posters, upload and pages (overview + ten task pages in three languages, everyday.json and .md,
#    the sitemap and llms.txt blocks); --upload copies each clip to the media bucket under a new name only
node bench/compare-video/summary.js --base <first round dir> --round 1=<dir> --round 2=<dir> ... --out <dir>/summary.json
#    a round recorded several times takes its dirs comma-separated (--round 9=<rep1>,<rep2>,<rep3>): each task keeps the
#    median take (a FAIL counts as slower than any pass, never the fastest), and every take of the round is listed;
#    compose.js then gets a round dir whose results.json holds those median takes
node bench/site-everyday.js <dir>/summary.json --clips <public dir> --upload
#    cost per task (bench/everyday-cost.js): OpenSkydive's usage from the bench service's traces folder
#    (OPENSKYDIVE_TRACES_DIR) for every take the page counts, its median take by credits; Skydive's share of the
#    weekly limit from bench/results/everyday-skydive.json; --render rewrites the JSON/.md and the overview pages
node bench/everyday-cost.js --traces <bench service traces dir> --takes <rep1>/results.json <rep2>/results.json ... --render
# 5. after the push has deployed: every number on the pages against the JSON, as an agent without JavaScript reads it
node bench/site-everyday-check.js https://openskydive.bot
```

`privacy.js`'s pattern (`PRIVATE`) covers home paths, the account name, e-mail addresses, the browser's account
chip and bookmarks bar (blurred across the whole bar), iCloud document lists and Chrome's New Tab page
(everything below its search box: the shortcut tiles are the user's own sites). In shortcuts-build and rename-files
(`lib/privacyText.js` `SCENE_TEXT`) it blurs every line inside compose.js's fixed areas that is not the app's own UI,
the task's words or a fixture, and those boxes replace the fixed areas, so a window the task opens over them (the
shortcut editor, the renamed files) stays readable. Every public video is still looked
at frame by frame (contact sheet) before it is uploaded: OCR can miss a frame. The videos are not in this
repository; they are uploaded beside the site, and the page links them. The summary lists discarded takes by
reason category only, never their free-text note, which can name what was on screen.

Retakes follow one rule: a fair failure is never retried; a take is discarded and recorded again only when the
harness broke it (another window or dialog in the region, a locked screen, an instruction that never reached the
tool, a usage pause, our setup error, or a voice command that replaced the run), and the discarded row stays in
`results.json` with its reason. A take that showed personal data is discarded and never published.

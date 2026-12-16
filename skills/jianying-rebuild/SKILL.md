---
name: jianying-rebuild
description: Put clips on a 剪映 (Jianying Pro for Mac) timeline at exact times with several cursors, then check every start to the frame.
metadata:
  triggers: 剪映, Jianying, JianyingPro, 剪映专业版
  playbook: true
---

# 剪映 timeline work with several cursors

Use this when the user wants material placed on a 剪映 timeline at given times (rebuild a cut, line up
sound effects, "剪一遍", several mice at once). For anything else in 剪映 (titles, effects, export),
observe and act as usual.

Never work by screenshot coordinates or guessed scales here. The `jianying` act step finds every
control by its accessibility name, measures the timeline itself, and reads 剪映's own frame counter:

| Step | Does |
|---|---|
| `{"jianying": {"add": ["voice.wav", "ding.wav"]}}` | clicks each media card and its "+": the file lands at the playhead (0 s on a fresh draft), on its own track |
| `{"jianying": {"snapping": "off"}}` | snapping off (also `on`, `read`, `restore`: back to what `on`/`off` found) |
| `{"jianying": {"calibrate": true}}` | measures points per second from ruler clicks and the playhead readout (needs a clip on the timeline) |
| `{"jianying": {"align": [{"clip": "ding.wav", "at": 7.6961}]}}` | moves each clip to its time (seconds, or `"00:00:07:21"`) |
| `{"jianying": {"verify": [{"clip": "ding.wav", "at": 7.6961}]}}` | reads each clip's start from the playhead and reports frames off |
| `{"jianying": {"plan": {"draft": "<draft name>"}}}` | the whole rebuild as ready calls (no clicks); also `{"file": "<schedule.json>"}` or `{"clips": [{"name", "at"}]}` |

Add `"fps": 25` (or the draft's rate) to a step when the draft is not 30 fps. `app` is `剪映`.

## Rebuild a timeline

1. Open the draft that holds the material: observe 剪映 with a screenshot; on its home page click the
   draft's thumbnail picture (its title does not open it), with
   `{"wait": {"ax_contains": "MainTimeLineRoot"}, "timeout_ms": 20000}` after the click. Never open a
   draft the user called finished or final unless they asked to change it.
2. Get the calls: one act with `{"jianying": {"plan": {...}}}` naming where the times come from: the
   user's own list (`clips`), a schedule JSON (`file`), or another draft whose cut to copy (`draft`,
   a draft 剪映 has not opened since it was saved; an opened one is encrypted and the step says so).
   Add `"only": ["a.wav", ...]` to `plan` to take some files of a draft.
3. Send the calls it returns, in order, each exactly as written:
   1. **add**, `act_together`: up to four cursors put the cards on the timeline.
   2. **prepare**, `act`: snapping off, then calibrate.
   3. **align**, `act_together`: the cursors move their clips at the same time.
   4. **restore**, `act`: snapping back as it was.
   5. **verify**, `act`: one line per clip, `OK` or `OFF ... (+N frame(s))`.
4. A clip that verify reports `OFF`: send `{"jianying": {"align": [{"clip": ..., "at": ..., "from": <found seconds>}]}}`
   with snapping off, then verify that clip again. Do not drag clips yourself.
5. Reply in one sentence with how many clips are on their frame.

If a call fails, its error says what to do. Common ones:

- `no media card "x"`: the file is not in the draft's media panel (it lists what is); import it or fix the name.
- `is outside 剪映's window`: scroll the media panel (or the timeline) so the card or clip shows.
- `cannot tell whether snapping is on`: observe with a screenshot (the magnet is teal when on,
  white when off) and click it yourself; then go on with calibrate.
- `the clips span only N pt`: zoom the timeline in with its zoom slider, then calibrate again.

## Why these steps

Measured in 剪映 12.0.0 for Mac on 2026-12-16: dragging a card from the media panel to the timeline
does nothing in the background, while the card's "+" corner works; snapping pulls a clip dragged
10 s onto a neighbour's edge (10.667 s); a scale read off a screenshot was 1.5% off and put clips 2-3
frames late at 70 s, while the ruler-and-playhead measurement put every clip on its frame. With these
steps four cursors rebuilt a seven-clip cut in about 34 s.

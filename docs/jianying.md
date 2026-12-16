# 剪映: rebuild a timeline with several cursors

OpenSkydive can put clips on a 剪映 (Jianying Pro for Mac) timeline at exact times, with up to four
cursors working at once, and then check each clip's start to the frame, all in the background. No
playbook of your own is needed: the act step `{jianying: ...}` finds every control by its
accessibility name and measures the timeline on your screen, and the built-in skill
`skills/jianying-rebuild/SKILL.md` tells any deciding agent how to use it.

| Part | File |
|---|---|
| The act step `{jianying: {...}}` | `src/jianying/step.js` (operations in `ops.js`, `timeline.js`) |
| Accessibility names of 剪映's controls | `src/jianying/names.js` |
| Click offsets, snapping colours, ruler fit, timecodes | `src/jianying/geometry.js` |
| Schedules from JSON or a draft | `src/jianying/schedule.js` |
| The rebuild's calls and report | `src/jianying/rebuild.js` |
| `openskydive jianying ...` | `src/jianying/cli.js` |
| Guide for deciding agents | `skills/jianying-rebuild/SKILL.md` |

## Three ways in

1. **Say it.** In the command bar: "用剪映把这些素材按草稿 X 的时间排一遍，用四个鼠标". Any
   instruction that names 剪映 brings in the built-in skill (unless one of your own playbooks matches,
   which then wins). The decider opens the draft, asks `{jianying: {plan: ...}}` for the calls and sends
   them.
2. **From any MCP agent.** Send the steps yourself; the act tool's description lists them.
3. **From a terminal**, with the draft open in 剪映's editor:

   ```
   openskydive jianying schedule <source>            # what would go where
   openskydive jianying plan <source> [--cursors 4]  # the calls, without running them
   openskydive jianying rebuild <source> [--cursors 4] [--report report.md]
   ```

   `<source>` is a schedule JSON, a `draft_content.json`, a draft folder or a draft's name (looked up
   in `~/Movies/JianyingPro/User Data/Projects/com.lveditor.draft/`). `--only a.wav,b.wav` takes some
   files of it. `rebuild` exits 1 unless every clip is on its target frame.

A schedule JSON:

```json
{"fps": 30, "clips": [{"name": "picture.mp4", "at": 0}, {"name": "voice.wav", "at": 0.333}, {"name": "ding.wav", "at": "00:00:07:21"}]}
```

`name` is the file name the media panel shows; `at` is seconds or `HH:MM:SS:FF`.

## The steps

| Step | How |
|---|---|
| `add: [names]` | Finds the card whose label `material.library.item.<hashes>.<file name, URL-encoded>.apply` names the file, clicks the card and then its "+" corner (48 pt right of and 37 pt below the thumbnail's centre), and waits until `MTLSVideoP:<name>` or `MTLSAudioP:<name>` appears. The element's centre is either the "+" or the card: the step tries one, then the other, and keeps the one that worked. A card click and its "+" click never interleave with another cursor's. |
| `snapping: on/off/read/restore` | The switch is the element `adsorb`. Its state is not in the accessibility tree, so the step captures a frame (at the plan's `max_width`, so the model's coordinate space stays the same) and counts teal (on) and white (off) pixels around it. |
| `calibrate` | Turns snapping off for the duration, clicks the time ruler (25.6 pt below the snapping switch) at four points across the clips, reads `currentProgress|HH:MM:SS:FF` after each, and fits points per second and the x of 0 s by least squares. Readings past the project's end are dropped; a fit off by more than 1.5 frames is refused. It leaves the playhead at 0 s. |
| `align: [{clip, at, from?}]` | Moves each clip by `at - from` with the `shift` step at the measured scale, within one frame. `from` defaults to where `add` put the clip in this service run, else 0 s. |
| `verify: [{clip, at}]` | Turns snapping on for the duration and clicks the ruler a few frames left and right of each target. When both clicks read the same frame, the playhead snapped onto the clip's edge: that frame is the clip's start as 剪映 counts it (`playhead snap`). Otherwise the row shows the start `align` measured (`shift estimate`). The probes stay closer to the target than to any other clip's start, so the playhead does not snap to a neighbour. |
| `plan: {draft | file | clips, only?}` | Returns the five calls below as text, without touching 剪映. |

Every step but `plan` uses only background clicks and drags, so plans made of them share 剪映 in
`act_together` (`laneOf` in `src/tools.js`).

## The rebuild

1. **add** (`act_together`): the schedule split round-robin among up to four cursors.
2. **prepare** (`act`): snapping off, then calibrate. Calibrating comes after the adds: ruler clicks
   move the playhead, and new clips land at the playhead.
3. **align** (`act_together`): clips that belong at 0 s stay; the others are split among the cursors.
4. **restore** (`act`): snapping as it was before step 2.
5. **verify** (`act`): the frame report.

`openskydive jianying rebuild` sends an align that failed once more (clips already in place are
skipped), always restores snapping, and prints a Markdown report: each phase's time, then one row per
clip with its target, the start found, frames off and where that start was read from. Each cursor is
its own MCP client named after the cursor, so the HUD shows one named cursor per group.

## Schedules from a draft

From `draft_content.json`, each media file's first use on a video or audio track becomes a clip;
pieces cut from one file that follow each other on the timeline and in the file are joined back into
one clip. A file used twice, a piece that starts inside its file (trimmed) or plays at another speed
is listed under `skipped` with the reason, never placed wrong. Text tracks are ignored. 剪映 encrypts
a draft's content once it has opened the draft: use a copy saved before that, or a schedule JSON.

## Limits

- macOS, 剪映 12.0.0, the native executor. Names and offsets were read on 2026-12-16; a 剪映 update
  that renames controls breaks the steps with an error naming the missing control.
- The media panel must show the cards (it is not scrolled), and the timeline the clips. Each added
  file takes a new track; more tracks than the timeline shows need its scroll bar.
- One clip per file: the same file at two times is not supported.
- `align` without `from` after a service restart assumes the clip starts at 0 s.

## Not yet verified live

Written on 2026-12-16 while the live service was busy with a recording, so these were checked only
against the simulated editor in `test/jianying-fake.js`. Check them in the real 剪映 before relying
on the steps:

1. Whether the `.apply` element's centre is the "+" or the card (the step tries both; the report of
   the first `add` says which one worked).
2. That the ruler lies 25.6 pt below the snapping switch at other window sizes.
3. That a ruler click with snapping on snaps the playhead onto a clip's edge (`verify` falls back to
   `shift estimate` when it does not).
4. The teal and white thresholds of the snapping switch on a non-Retina display.

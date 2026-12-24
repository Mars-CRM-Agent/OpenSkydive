# Point shots

Say "this", "here", "这个" or "这里" while the command bar listens, and OpenSkydive keeps a picture of what
you point at: the display under the pointer with a numbered red ring where the pointer was, your words as a
caption, and a close-up crop. A click while listening does the same at the click. The click still reaches
the app under it; nothing moves, nothing comes to the front, nothing is typed.

Each shot shows on screen as it is taken: a numbered red ring pops in where the pointer was, and a bubble
under it shows your words as they are heard. The marks fade a few seconds after you stop talking.

Shots of one request are kept together in a batch folder with a Markdown note, and the agent forwards the
batch when you ask: in the background to an Orca bot or terminal or to the model, or visibly, pasted into
the input box of the app you name.

Both switches (Settings > Voice > Point shots: pointing words, and clicks) are off by default since
2026-12-24: with them on, every click while listening drew a ring. Turn them on there. An
older version's stored values are turned off once on upgrade; a switch turned on after that stays on. While the
word switch is off the bar sends `point: {shots: false}` with the pointer, so the service takes no shot of its own
either: "把这个发给 X" then has no fresh shot to send.

## Where the files are

| OS | Default folder |
|---|---|
| macOS | `~/Library/Application Support/OpenSkydive/Points` |
| Windows | `%LOCALAPPDATA%\OpenSkydive\Points` |

Settings > Voice > Point shots shows the folder and opens it. `point.dir` in config.json or
`OPENSKYDIVE_POINT_DIR` moves it. Each batch folder holds:

```
<batch>/01-shot.png      the display as captured
<batch>/01-marked.png    with the ring, its number and the words
<batch>/01-closeup.png   a crop around the ring
<batch>/notes.md         the request, each mark's words and absolute image paths
<batch>/batch.json       the same as data, plus where it was forwarded
<batch>/forward.md       the body of the last Orca forward
```

A batch stays open for new shots until it is forwarded or ten minutes pass without one.

## How a shot is taken

- **The command bar** (macOS `PointMarks.swift`, Windows `PointMarks.cs`): a new pointing word in what is
  heard so far, or a left click while listening, posts `POST /point` with the pointer position. The take's
  shots go with the request as `context.point`.
- **The service**: a typed or spoken request whose words point (`src/point/deixis.js`) and whose context has a
  pointer gets one shot before the run starts, unless the bar already took them.
- **An agent over MCP**: `execute_action` with `point.capture`, `point.list` or `point.forward` (domain
  `point`; find them with `list_apps` / `search_actions`).

The bar asks with `early: true`: the service answers once the raw capture is on disk, the bar's overlay
(macOS `PointOverlay.swift`, Windows `PointOverlay.cs`: click-through, never activates) shows the ring
then, so a ring is never in its own shot; the service draws the saved ring in the queue. A later shot of the
same take does show the earlier rings, as annotations that build up. When the take ends
(`POST /point/describe`), each shot the bar showed live is drawn again from its raw capture with the words
heard until the next mark (the last one with the whole request), so the files match what was on screen.

The planner sees one `[Point shots: ...]` line with the batch, the marked images and the forward mode, and has
the `forward_points` and `mark_screen` tools.

## Drawing on screen (mark_screen)

"圈出这里", "圈出鼠标所在的位置" or "circle where my mouse is", typed or spoken, gives the planner `mark_screen`
(`src/point/mark.js`; offered for circling words such as 圈, 标出, 标注, 框出, circle, highlight, or whenever the request
carries point shots). With no coordinates it circles the newest point mark, else the pointer the bar sent with the
request, else the pointer a point shot finds; `x`/`y` circle another spot in screen coordinates. The service
publishes `{type: "mark", x, y, seconds, label?}` on `GET /events`, and the app draws a numbered red ring there on its
own click-through overlay (macOS `PointMarks.circle`, Windows `PointMarks.Circle`), separate from the take's live
marks, so a take that starts or ends does not clear it. Like a pen, `shape` draws a `box`, an `arrow` pointing at
the spot, an `underline` or a `cross` around it ("在这下面划一条线", "画个箭头指着它"), and `strokes` draws freehand
polylines in screen coordinates (scribbles, check marks, any figure); the service sends every shape but the ring as
`strokes`, which the apps draw in the ring's red over a white halo, with the label under the drawing. The ring fades after `seconds` (default 6, 2-30). Nothing
moves, nothing comes to the front, nothing is typed. Before v0.1.37 the planner had only `forward_points` and
answered that it had no annotation tool.

## Forwarding

```json
"point": {
  "forward": { "mode": "background", "target": "orca", "bot": "My project bot", "chat": "home",
               "terminal": "build", "prefix": "", "apps": { "Antigravity": { "keys": ["cmd+l"] } } }
}
```

Two ways, chosen in Settings > Voice > Point shots ("When I ask to send them", sent with each take as
`context.point.mode`) or in `mode`; the user's words win either way:

- `background` (default, recommended): `orca`, `terminal` or `model`, without touching the screen. `app` only
  when the user names a desktop app or says paste ("贴到", "paste into").
- `paste`: `app` whenever the user names an app the shots can be pasted into.

Targets:

- `orca`: `orca agent send` into the bot's Home Chat (or the chat id in `chat`, from `orca bot chats`), with the
  batch's notes as the text (words first, then the absolute image paths a bot on the same computer opens). A bot
  name said aloud matches the one bot whose name contains it. Needs the orca CLI (`point.forward.orcaCli` sets its
  path; on Windows it must be `orca.exe`, not `orca.cmd`); `orca orchestration send` is not used,
  since it needs a sending Orca terminal an app does not have.
- `terminal`: `orca terminal send` into the one live Orca terminal whose title contains `to` (or a `term_…`
  handle), as one line and Enter: the words, then the newest marked image and `notes.md` as absolute paths. One
  line, because a terminal runs what it gets line by line.
- `model`: the planner reads the newest marked image, its close-up and all the words, and its answer comes back.
- `app` (`src/point/paste.js`, `paste-win32.js`): the app named in `to` comes to the front (opened first when
  it only sits in the tray or is a Store app on Windows), `apps[<name>].keys` are pressed to focus its input
  box if set, and the newest marked images (up to 4) and the words are pasted with the clipboard. Nothing is
  sent; Return stays with the user. Every key is posted only while that app is still in front, and the
  clipboard comes back afterwards. This is the one point-shot path that takes the focus and the clipboard.
- `prefix`: a fixed first line on every forward, e.g. "test, no action needed".

## HTTP

| Route | Body | Answer |
|---|---|---|
| `GET /point` | | `{folder, batches}` |
| `POST /point` | `{x?, y?, said?, note?, source?, app?, window?, batch?, early?}` | `{batch, dir, notes, mark}`; with `early`, `{batch, dir, mark: {n, x, y}, early}` once the raw capture is on disk |
| `POST /point/describe` | `{batch?, request}` | `{batch, dir}` |
| `POST /point/forward` | `{batch?, target?, to?, chat?, message?}` | `{batch, target, to, reply}` |

macOS points are screen points with a top-left origin on the main display; Windows points are physical
pixels. Scripted checks set `OPENSKYDIVE_POINTER="x,y"` (beside `OPENSKYDIVE_VOICE_FILE`) so a recorded
check points without moving the real pointer.

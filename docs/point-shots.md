# Point shots

Say "this", "here", "这个" or "这里" while the command bar listens, and OpenSkydive keeps a picture of what
you point at: the display under the pointer with a numbered red ring where the pointer was, your words as a
caption, and a close-up crop. A click while listening does the same at the click. The click still reaches
the app under it; nothing moves, nothing comes to the front, nothing is typed.

Shots of one request are kept together in a batch folder with a Markdown note, and the agent can forward
the batch to an Orca bot or to the vision model.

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

The planner sees one `[Point shots: ...]` line with the batch and the marked images, and has the
`forward_points` tool.

## Forwarding

```json
"point": {
  "forward": { "target": "orca", "bot": "My project bot", "chat": "home", "prefix": "" }
}
```

- `orca`: `orca agent send` into the bot's Home Chat (or the chat id in `chat`, from `orca bot chats`), with the
  batch's notes as the text (words first, then the absolute image paths a bot on the same computer opens). A bot
  name said aloud matches the one bot whose name contains it. Needs the orca CLI (`point.forward.orcaCli` sets its
  path); `orca orchestration send` is not used, since it needs a sending Orca terminal an app does not have.
- `model`: the newest marked image and all the words go to the configured vision model; its answer comes back.
- `prefix`: a fixed first line on every forward, e.g. "test, no action needed".

## HTTP

| Route | Body | Answer |
|---|---|---|
| `GET /point` | | `{folder, batches}` |
| `POST /point` | `{x?, y?, said?, note?, source?, app?, window?, batch?}` | `{batch, dir, notes, mark}` |
| `POST /point/describe` | `{batch?, request}` | `{batch, dir}` |
| `POST /point/forward` | `{batch?, target?, to?, chat?, message?}` | `{batch, target, to, reply}` |

macOS points are screen points with a top-left origin on the main display; Windows points are physical
pixels. Scripted checks set `OPENSKYDIVE_POINTER="x,y"` (beside `OPENSKYDIVE_VOICE_FILE`) so a recorded
check points without moving the real pointer.

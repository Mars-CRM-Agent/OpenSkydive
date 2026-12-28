# What a task knows about the screen

A request often means "this window" or an app by a half-heard name. A run therefore starts with facts the program
reads, not with the planner's guess. Code: `src/agent/aim.js` (when), `src/apps/desk.js` (the list),
`src/apps/screen-picture.js` (the picture), `src/point/secret-windows.js` (password managers).

## The list: every task

`[Screen now: ...]` names the app and window in front, the windows seen on the main screen with their places, and
which screen is the main one. `[Running apps, ...]` gives each running app with the id to use in tool calls.
A password manager is named without its window title. The list waits at most 0.7 s; later than that the task goes on
without it.

It is one message (kind `desk`). When another app comes to the front it is read again and replaces the old one, so
the planner never holds two screens. It is dropped when the run ends, and the observer's notes on disk skip it.

## The picture: spoken tasks and calls only

| Question | Answer |
|---|---|
| When | One when a task spoken into the command bar or a call starts; one more each time a different app is in front after a tool call or a new message. None between tasks. A request to mark the screen brings its own look (docs/screen-board.md), so it takes none at the start. |
| Which app comes up | A spoken step brings its app to the front first (`src/agent/stage.js`). When the user named an app, a look (`observe`) at another app is read in the background: it is not raised and adds no picture. Acting on an app raises it as before. |
| Who gets it | The model that runs the task, once. A model on this computer gets the list only. |
| Who never does | Typed tasks, `POST /agent/task`, channels, and agents connected over MCP: the app marks spoken words with `context.input` = `"voice"` (`spoken()` in `src/agent/stage.js`), nothing else does. |
| What | The main screen, scaled to 1280 px wide, JPEG. |
| Password managers | Painted black before the image is encoded. The window list is read before and after the capture: if it cannot be read, or a password manager moved in between (two tries), no picture is sent and the task goes on with the list. |
| Kept | In memory for the run, then dropped. Never on disk, in run records (docs/run-traces.md) or in support logs. The log says only its time, its size and whether something was painted black. |
| Time | Taken beside the list; the task waits at most 1.2 s for it. |

A password manager is recognised by the program that owns the window. A panel its browser extension opens belongs to
the browser window: it is not recognised and not painted. Close it before a spoken task or marking.

macOS captures with ScreenCaptureKit in the native helper (`display`, `DisplayCapture.swift`), Windows with
GDI in the native helper (`display`, `native-win/src/win/screen.rs`). With the `chatgpt`
executor there is no picture.

## Other pictures of a whole screen

| Picture | Taken | Password managers | File |
|---|---|---|---|
| Screen board (`mark_screen` look, docs/screen-board.md) | when the task marks the screen | painted black, or no picture | temporary, deleted after use |
| Point shots (docs/point-shots.md) | when the user asks to mark, turned the switches on, or an MCP client calls `point.capture` | painted black, or no picture and no file | kept in the Points folder |

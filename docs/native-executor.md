# Native executor: contract

OpenSkydive's own macOS executor, with no OpenAI code. It replaces the backend that drives the ChatGPT
app's computer-use runtime (`src/executor/openskydive.js`, kept as the `chatgpt` backend for comparison
until the native one matches it). Founder 2026-12-15: build the whole executor in-house and compare the two
on background computer-use tasks.

## Parts and owners

| Part | Path | Language | Owner tab |
|---|---|---|---|
| Helper app: AX tree, window capture, AX actions, keyboard and text input, socket server | `native/` (Swift package; product `OpenSkydiveNative.app`) | Swift | NAT·核心 |
| Background pointer input (click, drag, scroll into a window that is not frontmost, pointer never moves) | `native/Sources/OSDNative/Pointer/` | Swift | NAT·指针 |
| JS backend over the socket, backend switch, doctor, bundling into OpenSkydive.app | `src/executor/native.js`, `src/executor/native/`, `src/config.js` (`executor.backend`), `app/build.sh` | JavaScript, shell | NAT·接入 |
| Comparison harness and report | `bench/compare/`, `docs/native-executor-results.md` | JavaScript | NAT·对照 |

Each tab edits only its paths; a change to this contract is committed here first and announced to the other
tabs with `session-send`.

## Process and permissions

1. `OpenSkydiveNative.app` is an LSUIElement helper bundle nested at
   `OpenSkydive.app/Contents/Helpers/OpenSkydiveNative.app` and signed with the same Developer ID identity
   `app/build.sh` uses.
2. The service spawns its executable (`Contents/MacOS/OSDNative`) directly, detached and unref'd — never
   through LaunchServices (`open`). When the service is hosted by `OpenSkydive.app`, the helper inherits
   `OpenSkydive.app` (`fun.brezza.openskydive.app`) as its TCC responsible process, so the user grants one
   Accessibility row and one Screen Recording row (`OpenSkydive`) and never sees an `OpenSkydiveNative` row.
   One instance per user (`flock` on `native.lock`); a second launch exits. A service with a non-default
   socket (`OPENSKYDIVE_NATIVE_SOCKET`) gives its helper a lock beside that socket (`OPENSKYDIVE_NATIVE_LOCK`),
   so a test service never loses the lock to the user's helper. The service watches the helper it launched:
   one that exits before opening its socket fails the call at once with its exit code, signal or the pid
   that holds the lock, instead of waiting out the launch timeout (#224). Detached spawn lets the helper
   survive a service restart (`openskydive restart`), while `OpenSkydive.app` stops it on quit, relaunch,
   permission grant flip and self-update (`ServiceSupervisor.stopNestedHelper`, `UpdateInstaller`).
   On each new connection the service asks `health` for the helper's pid; a helper process that started before
   its own executable last changed (the app was updated or rebuilt under it), or before this service with
   missing grants, is stopped with SIGTERM and launched again (`src/executor/native/fresh.js`).
   `/health` lists what keeps the service from driving apps in `degraded` (`host_app_gone`: the
   OpenSkydive.app that started it died without stopping it; `ax_untrusted`; `helper_unavailable` with the
   last launch failure; `src/host.js`). The app replaces a service whose host app is gone once it is idle
   (`app/Sources/OpenSkydive/ServiceOrphan.swift`).
   When the service runs outside `OpenSkydive.app` (development CLI `node bin/openskydive.js serve`), the
   spawned helper inherits the launching terminal's TCC grants; running `OpenSkydiveNative.app` standalone
   via `native/build.sh --open` launches it as its own process.
3. It listens on the Unix socket `~/.local/state/openskydive/native.sock` (0600). Requests and replies are JSON
   lines: `{"id": n, "op": "...", ...}` → `{"id": n, "ok": true, ...}` or `{"id": n, "ok": false, "error": "..."}`.
4. Requests on one connection run at the same time; replies come back as each finishes, matched by `id`.
   The service orders them (its per-app lanes, `src/lanes.js`): requests on different apps at once, pointer-only
   plans on one app at once too (two agents dragging in one window), anything that types, presses keys or names
   element indices alone on its app, and drawing with the real mouse alone. Gestures on one process take a lock
   in the helper, so the events of one drag never interleave with another's. Background `type` and `key` share an
   input gate in the helper; briefly taking the front for an Electron editor (below) holds it alone.
5. Without a grant it answers `{"ok": false, "error": "permission: accessibility"}` (or `screen-recording`) and
   never prompts by itself; onboarding in OpenSkydive.app asks.
6. While the Mac's screen is locked (lock screen or screen saver), or this user's session is not on screen (another
   user is switched in, or the helper runs outside the signed-in desktop), the accessibility API answers a
   meaningless recursive `application X` tree and capture shows nothing. Every op that names an `app` then fails
   before resolving or launching it: `{"ok": false, "error": "screen-locked: <why>", "code": "screen_locked"}`.
   The lock comes from IOKit's console properties (`IOConsoleLocked`, the session's `IOConsoleUsers` entry), since
   on recent macOS `CGSessionCopyCurrentDictionary` no longer carries `CGSSessionScreenIsLocked`. `health` reports
   it as `session`: `active`, `locked`, `not-on-console` or `no-session`; `openskydive doctor` prints it. Every
   structured error also carries `code` (`permission`, `needs_focus`, `not_found`, `invalid_args`,
   `unimplemented`, `screen_locked`); the error text keeps its prefix for older clients.

## Operations

`app` is a bundle id, an app name or an `.app` path; the helper resolves it to a running pid and launches the
app in the background (`NSWorkspace.openApplication`, `activates = false`) when it is not running.

High-risk apps (`HIGH_RISK` in `src/executor/approvals.js`: password managers, terminals, consent and remote UI) get no
input, nor does a browser the user turned off in Settings › Browsers (browsers are on by default;
`docs/browser-control.md`). For those the service refuses a plan on one before its first step and every input method of the executor throws
`high-risk: ...` before a request reaches the helper (`src/executor/highrisk.js`, `src/executor/guard.js`; a name is
resolved to its bundle id first). Reads (`ax`, `frame`, `hash`, `window`, `element`), `pid`, `reset` and `quit`
pass. The built-in agent ends its run with the reason in the user's language.

| op | arguments | reply | Meaning |
|---|---|---|---|
| `ax` | `app`, `full`, `window?` | `text`, `capture_id` | Accessibility tree of the app's main window, its other windows (below) and its menu bar, in the text format below, plus a monotonic snapshot identifier `capture_id` (`c1`, `c2`, …). Callers can pass snapshot-scoped element tokens `"<capture_id>:<index>"` (e.g. `"c7:17"`) or top-level `capture_id` on `click`, `scroll` and `element`; stale tokens fail fast with `not_found` instead of hitting a renumbered element |
| `frame` | `app`, `ocr?`, `max_width?`, `stream?` | `png` (base64), `width`, `height`, `scale`, `window`, `text?` | `max_width` caps the frame's width (ScreenCaptureKit captures it that small; `scale` drops below the backing scale), and that frame's size is then the pixel space of coordinate input. One window, captured with ScreenCaptureKit (`SCScreenshotManager`, window filter); no stream outlives the call. With `ocr: true`, `text` lists the lines Apple Vision recognizes on the frame (zh-Hans, zh-Hant, en-US, on the Mac) as `{text, x, y, width, height, confidence}` in frame pixels, top-left origin; `observe` asks for it when the AX tree has no content (WeChat 4.x, canvases). With `stream: true` the reply is a frame of the window's live video stream instead (below) |
| `hash` | `app` | `hash` | Cheap change detector of the same window (pixels or AX, the helper's choice) |
| `click` | `app`, `target`, `button?`, `count?`, `hold_ms?`, `modifiers?`, `window?`, `size?` | | `hold_ms` (default 22, at most 5000) is how long the button stays down (the mouse-up is built after the hold, so its timestamp shows it); `modifiers` (`cmd`, `shift`, `alt`, `ctrl`) ride on the button events; without it, coordinate input into Device Hub carries `cmd`, which its view of a streamed physical iPhone needs to forward the press, and `[]` sends a plain click; `target` is an element index from the last `ax` of this app, or `[x, y]` in the pixel space of a frame: of window `window` (its CGWindowID) at `size` (`{width, height}`) when given, which the client sends from its last `frame`; a gone `window` fails. An element index whose AX action does not apply falls back to a pointer click in the window that element sits in, never in another window in front. A menu bar title (`AXMenuBarItem`) is never opened: the click fails with `invalid-args: menu "File" was not opened: …` and points to the key shortcut, since an open menu keeps a background app in its menu-tracking loop (Apple events wait, a document `open` waits, its old key window keeps the text typed next) |
| `drag` | `app`, `from`, `to`, `modifiers?`, `window?`, `size?` | | `modifiers` as for `click`. Pixel points of the last frame (or of `window` at `size`, as for `click`) |
| `scroll` | `app`, `target`, `direction`, `pages`, `window?`, `size?` | | `target` as for `click` |
| `type` | `app`, `text` | | Unicode text arrives intact (Chinese, emoji); `\n` and `\t` act as keys |
| `key` | `app`, `key` | | xdotool-style: `Return`, `Escape`, `super+a`, `ctrl+shift+Tab` |
| `window` | `app` | `x`, `y`, `width`, `height` | Main window frame in global screen points |
| `element` | `app`, `index` or `want` | `x`, `y`, `label` | Centre of an element in global screen points, and its live label. `want` (`{id?, text?}`) matches the identifier, else a description or title equal to `text`, else one that starts with `text` (a label carrying a value, `totalProgress\|00:02:17:01`) |
| `pid` | `app` | `pid` | The running process `app` names, 0 when it is not running; never launches it. The service keys its per-app lanes on it, so a name, a bundle id and a path of one app share a lane |
| `quit` | `app`, `timeout_ms?` | `state`, `name?`, `pid?` | Quits a running app as its Quit menu command does (`NSRunningApplication.terminate`, a quit Apple Event that needs no Automation grant): every window and tab closes. Never launches the app and never force-quits. `state` is `quit`, `not-running`, or `running` when it is still up after `timeout_ms` (default 5000, at most 15000), most likely asking something first (unsaved changes, "close all tabs?"). The service then sends one `key` of Escape (an open menu of the app blocks the quit request while it tracks) and asks once more. Refuses Finder, Dock, the login window, menu bar and notification services, and OpenSkydive itself. A background app ignores a synthesized cmd+w (it has no key window) and Chromium browsers want cmd+q held, so the service sends a `key` of cmd+q here. For two minutes after a quit the service fails reads and actions on that app while it is not running, instead of letting the helper start it again |
| `reset` | `app?` | | With `app`: that app's request ended; drop its window bindings and end its indicator 4 s later unless another request on it comes first (requests on other apps may still run). Without: drop window bindings and release anything held. The activity indicator (below) ends 4 s later unless another request comes first. Element indices stay valid until the next `ax` of the app replaces them (a client observes in one request and clicks in the next); apps that quit are dropped. Any menu the app still has open (a context menu from a right click, a pop-up button's menu, a menu bar menu) is closed with `AXCancel` first, so no request leaves the app blocked |

Every op must leave the front app, the key window and the pointer position exactly as they were. Anything that
would need focus fails with `error: "needs-focus: <why>"` instead of taking it. On macOS, Electron targets
default to the private SkyLight route ([native-pointer.md](native-pointer.md#skylight-route-route-skylight-default-for-electron))
when `SkyLight.available` (founder decision 2026-12-19): Electron editors receive text and keys in the background
(`route: "skylight"`, `focusTaken: false`, `verified` true when AX read the text back), and Electron left clicks
land on the exact point. The 2026-12-16 brief-focus exception (`ElectronFocus`, replying `focusTaken: true` and
`focusMs`) stays only as the automatic fallback when SkyLight is unavailable or lands nothing, or when a request
explicitly passes `route: "public"`. No other app class takes focus.

`click`, `type`, `key` and `scroll` take an optional `route`: omitted defaults to `skylight` for Electron targets (when
available) and `public` for others (with `scroll` trying AX scroll first and falling back to SkyLight wheel scroll
for WKWebView/Tauri/Electron views without an AX scrollbar); `route: "public"` forces the public `CGEventPostToPid` / `ElectronFocus` path;
`route: "skylight"` requests SkyLight first for any target.

## ActionResult contract

Action ops (`click`, `type`, `key`, `drag`, `scroll`) may include structured `ActionResult` fields in their JSON
reply, and `act` attaches the normalized fields to every step event in `events` plus a rolled-up `effect` on the
plan reply (`src/action-result.js`):

| Field | Values / meaning |
|---|---|
| `effect` | `confirmed` (readback or wait proved the change), `partial` (interrupted or partial landing; never resend blindly), `unverifiable` (events posted without readback), `suspected_noop` (target covered or postcondition unchanged), `refused` (needs-focus, permission, screen-locked, high-risk, or policy refusal) |
| `route` | Optional delivery path used: `skylight`, `public`, `ax`, `ax-scroll`, `cdp`, `brief-focus`, `front-mouse`, `excel-script`, `closed-loop`, `vision`, `wait`, `quit` |
| `evidence` | Optional short observation (e.g. `ax readback matched`, `chose "2D Bar"`, `covered: ...`) |
| `hint` | Optional recovery guidance when `effect !== "confirmed"` |

Older helpers that omit `effect` are normalized by `NativeExecutor` from legacy fields (`verified`, `focusTaken`,
`covered`, `chose`, `items`).

## Activity indicator

While the helper works on an app, macOS marks that app's window with its window-sharing indicator: a purple pill
the target app itself draws at the window's top-left, the same mark a window shared in a call carries. It tells
the person which window an agent is driving. The helper holds a 2x2, 1 fps single-window `SCStream` on the
window from the first request that names the app (`frame` moves it to the window it captured) and drops its
frames; single-shot `SCScreenshotManager` captures never show the pill. It ends 4 s after `reset` unless another
request comes first, so it does not blink off between an agent's requests, and after 60 s without any request
from a client that never resets. If the person stops sharing from the pill, that app stays unmarked until the
indicators end. The pill covers the window's close, minimize and zoom buttons while it shows, and frames include
it. `OPENSKYDIVE_INDICATOR=0` in the helper's environment turns it off.

## Live video stream

`frame` with `stream: true` (`native/Sources/OSDNative/StreamPull.swift`) answers from a ScreenCaptureKit
`SCStream` of the app's main window instead of a fresh capture, for a client that wants the window
continuously (the built-in agent's live video into Gemini Live, `src/agent/video.js`). Arguments: `max_width`
(default 1024), `fps` (default 1), `after` (the last `seq` the client has), `format` (`jpeg`, the default,
or `png`), `quality` (JPEG, default 0.7) and `min_tiles` (default 0, below). Reply: `{seq, data, mime, width, height, streaming: true}`, or
`{seq, unchanged: true}` when the newest frame is the one `after` names.

- The first pull upgrades the app's indicator stream (above) to the window's size and frame rate, so the
  window never has two streams; it answers with the stream's first frame, or, when none arrives within
  600 ms or the stream cannot run, with one single-shot capture (`streaming: false`, `seq` 0).
- Later pulls read the frame ScreenCaptureKit last delivered and encode it: no capture per pull. A
  single-window stream reports a complete frame about every interval even when nothing changed, so the
  helper hashes each frame's pixels and a new `seq` means a different picture.
- With `min_tiles` above 0, a different picture also needs that many 32 x 32 tiles that changed visibly against the last frame given
  a `seq` (`TileDiff` in `OSDNativeSupport`: 1 - SSIM, averaged over R, G and B, above 0.05, the threshold
  LMMs-Lab measured for GPT-6.3 Astra's video compression on 2026-12-17). A spinner, a progress tick or a clock
  (one or two tiles) then gives the client no new frame; small changes add up against that frame until enough
  tiles differ. It is off by default: on Calculator and Activity Monitor (2026-12-18) it sent no fewer frames,
  since their changes span many tiles, and a gate can hide a small change the model needs.
- Every pull counts as a request for the indicator's timers: the stream lives while the client pulls, ends
  4 s after a `reset` that names the app when no pull follows, and ends after 60 s without a request from
  a client that died. It also ends when the window closes; the next pull then answers with a single-shot capture
  or starts a new stream. `ping` reports `liveVideo`, the streams carrying video now.
- A stream frame never changes the pixel space of coordinate input (only a plain `frame` does). The stream
  shows the purple pill even with `OPENSKYDIVE_INDICATOR=0`, since macOS draws it for every single-window stream.

Measured 2026-12-17 on Calculator, one pull a second for 30 s, six alternating runs: a pull took 23 to 39 ms
(median) against 90 to 112 ms for a single-shot `frame`; the static window sent 2 to 4 frames instead of 30; the
helper used 0.34 to 0.41 s of CPU against 0.52 to 0.60 s; WindowServer's CPU differed by -1.2 to +5.6 s per
30 s (mean +1.7 s), within the noise of the other work on the host. A JPEG frame of a 1024 px window is about
50 KB of base64 against 89 KB for the PNG.

## Other windows

With two documents open in one app, `ax` reads the main one and lists each other titled standard window after
it, at depth 0: `12 standard window steer-sb.txt, Help: another window of TextEdit, behind the one above; …,
Secondary Actions: Raise`. A `click` on that index raises the window within its app (`AXRaise`, then `AXMain`):
the app is never activated and the front app keeps the key window. `ax` with `window` (a title, or the start of
one followed by a space) reads that window without raising it and without replacing the snapshot clicks use;
the service's result check reads the windows a run changed this way (`src/agent/otherwins.js`). The Windows
helper gives the same: its reads list the app's windows of the same kind with titles, the service shows them as
rows after the tree, and a click on a row binds that window (`src/executor/native/winrows.js`).

## AX text format

Same as the `chatgpt` backend, because the engine, the agent and the vision fallback parse it
(`src/executor/axframe.js` `parseAxLine`, `ax_contains`). One element per line, tab-indented by depth, index first:

```
Window: "Calculator", App: Calculator.
0 standard window Calculator, ID: main, Secondary Actions: Raise
	1 split group main, SidebarNavigationSplitView
			7 text Description: Edit field, Value: 1,048,576
			17 button Description: 5, ID: Five
			27 button Equals
34 menu bar
	35 Calculator
```

Role nouns are the AX role description in lower case; attributes are `Description`, `ID` (AXIdentifier),
`Value`, `Help`, `Secondary Actions`, separated by `, `. A line break inside a value shows as ` ¶ ` (`ValueText`).
Indices are stable until the next `ax` of that app.

## JS backend

`src/executor/native.js` exports `NativeExecutor` with the same methods as `OpenSkydiveExecutor`: `ax`, `frame`,
`lastSize`, `hash`, `click`, `type`, `key`, `drag`, `strokes`, `scroll`, `windowFrame`, `elementCentre`, `reset`,
`close`. `executor.backend` in the config (`OPENSKYDIVE_EXECUTOR`): `native` (the default since
2026-12-16, founder decision after the comparison in docs/native-executor-results.md) or `chatgpt`.

## Comparison (acceptance for switching the default)

The harness runs the same background tasks on both backends and records, per task and backend: success
(independent readback, never the executor's own "ok"), latency, pointer moved, front app changed, key window
changed, leftover processes and capture streams, WindowServer CPU. App matrix: Calculator (AppKit), TextEdit
(Chinese and emoji), Notes, Finder, System Settings (SwiftUI), a Catalyst app, an Electron app (VS Code or Orca),
Xcode's simulator chooser or another heavy AppKit app, Preview. Native becomes the default when it matches or beats
`chatgpt` on success for every app in the matrix and never moves the pointer or the front app.

## App resolution

Several processes may share a bundle id or name: 剪映 (`com.lemon.lvpro`) runs its main app beside a tray helper
and nested service apps with the same id. The helper takes the regular (Dock) app with a window
(`InstancePick` in `native/Sources/OSDNativeSupport`), never simply the first one listed. For helpers built before
that rule, the service sends the Foreground instance's `.app` path instead of such a bundle id
(`src/executor/native/apps.js`, from `lsappinfo`, cached for a minute).

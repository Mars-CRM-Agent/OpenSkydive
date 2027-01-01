# Windows executor: contract

OpenSkydive on Windows, wave 1: the service (`src/`, unchanged MCP surface) runs on Windows and drives apps through
a Windows build of the native helper. The JS side stays fixed: the helper speaks the same JSON-lines protocol, the
same ops, the same AX text format and the same `needs-focus:` / `permission:` errors as the macOS helper
(`docs/native-executor.md`). Windows is a second helper behind `NativeExecutor`, not a third executor backend.

Out of wave 1: the Windows app (tray, hotkey bar, HUD, onboarding, settings, voice), an installer, and the `chatgpt`
backend (it needs the macOS ChatGPT app; on Windows it fails with a clear message). The `draw` step came after wave 1
(below), and so did the command-bar decider on Windows: Antigravity, `docs/clients/antigravity.md`.

## Parts and owners

| Part | Path | Language | Owner tab |
|---|---|---|---|
| Helper: pipe server, router, app resolution, UIA tree to AX text, window capture, OCR, `window` / `element` / `hash` / `reset`, crate manifest | `native-win/` except `native-win/src/input/` | Rust | WIN·核心 |
| Background input: `click` / `type` / `key` / `drag` / `scroll`, the input spike and its results | `native-win/src/input/`, `docs/windows-input-spike.md` | Rust | WIN·输入 |
| Service on win32: platform split, helper discovery and launch, pipe path, config and state dirs, doctor, unit tests green on Windows, a Windows e2e | `src/` (platform code), `test/`, `bin/` | JavaScript | WIN·接入 |

Each tab edits only its paths. WIN·输入 asks WIN·核心 (or edits `Cargo.toml` with a one-line dependency commit, pushed
at once) when it needs a crate. A change to this contract is committed here first and announced to the other tabs.

## Helper language: Rust

The helper is a Rust crate on the `windows` crate (UI Automation over COM, `Windows.Graphics.Capture`,
`Windows.Media.Ocr`, Win32 messages). Reasons: one self-contained `.exe` with no runtime for users to install, the
toolchain is plain `cargo`, and every API above is reachable from `windows`. The alternative is C# on .NET 8
(NativeAOT for one exe): better UIA ergonomics, larger binary. Revisit only if a needed API is missing in `windows`.

## Process

1. The helper is `openskydive-native.exe` (crate `native-win`, `cargo build --release`). One instance per user
   session; a second start exits 0.
2. The service starts it detached (`spawn`, `detached: true`, `windowsHide: true`), never as a console child that
   dies with the service. Discovery order: `executor.nativeApp` / `OPENSKYDIVE_NATIVE_APP`, next to the service
   (`<service root>/native-win/target/release/openskydive-native.exe`), then
   `%LOCALAPPDATA%\Programs\OpenSkydive\openskydive-native.exe`.
3. The helper must run in the user's interactive desktop session. A process started from a non-interactive logon
   (an SSH session, a service in session 0) sees no windows; it answers `permission: no-desktop` to every op.
4. Integrity: the helper runs at the user's normal (medium) integrity, never elevated. Windows blocks input and some
   UIA calls into elevated windows (UIPI); for those it answers `permission: elevated (<image>)`. Tests must run at
   normal integrity too, or they hide failures users would hit. `frame` still pictures such a window, for `observe`
   and a live session: that window alone, from `Windows.Graphics.Capture`, never the screen, so no window over it or
   beside it is in the picture. A password manager, a minimized window, one across two displays, or one that cannot be
   told, measured or captured at its own size gets the same `permission: elevated` answer and no picture (`native-win/src/elevated.rs`).
5. No permission grants exist on Windows (no TCC). `openskydive doctor` reports helper found, helper answers, desktop
   session interactive, integrity level, whether the display is awake, and a probe (`ax` and `hash` of Explorer's
   taskbar or an open window). The helper's `health` reply carries `display` (`on`, `off`, `dimmed`, `unknown`,
   from `GUID_CONSOLE_DISPLAY_STATE`): with the display asleep Windows stops laying out UWP and WinUI apps, whose UIA
   tree then holds only a title bar.
6. One helper serves one pipe: its single-instance mutex is keyed by the pipe name, so a helper on a test pipe
   (`OPENSKYDIVE_NATIVE_SOCK`) and the default one run side by side in one session.

## Transport

Node on Windows cannot connect to a filesystem path: `net.createConnection` needs a named pipe. The default socket on
win32 is `\\.\pipe\openskydive-native-<user name>`, created with an ACL for the current user only. The client
(`src/executor/native/client.js`) is unchanged; only `DEFAULT_SOCKET` gains a win32 branch. Requests and replies are
JSON lines exactly as on macOS: `{"id": n, "op": "...", ...}` → `{"id": n, "ok": true, ...}` or `{"ok": false, "error"}`.

## Overlapping requests

As on macOS, the helper answers requests on one connection at once and replies as each finishes, matched by `id`
(native-win 0.2.0; `health` says `concurrent: true`). The service therefore runs requests on different apps at the
same time (`NativeExecutor.concurrent`), each in its app's lane keyed by the process (`pid`), and each request ends
with `reset` of its app only. Inside the helper:

- The pipe is overlapped, so a reply from a worker never waits behind the pending read of the next request; the
  handle closes only after the connection's last reply is out.
- A pool of 12 worker threads, each with COM initialised as MTA and its own UIA client, D3D11 device and OCR engine.
  Element indices (per pid) and frame sizes (per window) are shared, so an `ax` on one thread and a `click` on
  another agree. `reset {app}` drops only that app's frames; `reset` without `app` drops all.
- One gesture at a time per process: two plans on one app (the service shares pointer-only plans) alternate whole,
  so a drag's down, moves and up never interleave. Different apps never wait for each other.
- An input gate: background input (posted messages, MSAA, `WM_CHAR`) holds it shared. Whatever may take the
  foreground holds it alone: brief focus for Electron / Chromium, a launch (the app is looked for again once alone, so
  two cursors never start it twice) and restoring a minimized window. The before/after focus check of an input op
  sits inside the gate, so no op restores focus over another's legitimate focus take.
- `draw` (Paint, real mouse with `SendInput`) stays in the service and runs alone: `laneOf` makes it exclusive and
  it holds the host-wide desk, as `open_app` with `front: true` does.
- Stop (`native-win/src/cancel.rs`): a request sent with `"cancellable": true` can be stopped by
  `{"op": "cancel", "cancel_id": n}` on the same connection. The reader thread handles it at once (it gets no reply)
  and wakes the request even while every worker is busy; the original request still answers, with `stopped`, once
  any pressed button is released. A dropped connection stops its own outstanding requests. Input already handed to
  Windows cannot be withdrawn. Brief focus also yields to the user: it refuses (`needs-focus`) while a mouse button
  is held or when the pointer or the foreground moved just before input, and gives the front back only when the
  target's own app took it.

`OPENSKYDIVE_NATIVE_TRACE=1` in the helper's environment logs each op's start and end with its worker thread to
`native.log` (millisecond timestamps), which shows the overlap.

## What `app` names

In this order: an absolute `.exe` path; a URI (`scheme:rest`, a scheme of two characters or more and no white space,
such as `ms-settings:display`), which names the packaged app its protocol opens (the AppUserModelID the shell gives
for the protocol; #195: a Settings page is SystemSettings.exe), whatever page that app shows, never a high-risk app,
and is opened with `ShellExecuteEx` when that app is not running (a URI with no packaged app is not opened and
answers `not-found`); an AppUserModelID (contains `!`, such as
`Microsoft.WindowsCalculator_8wekyb3d8bbwe!App`); an image name, case-insensitive, `.exe` optional (`notepad`,
`CalculatorApp.exe`); the FileDescription or main window title of a running process (`Calculator`). The helper
resolves it to the process's top-level visible window that is not a tool window; for an app that is not running it
launches it without activating it where Windows allows (`SW_SHOWNOACTIVATE`, `ShellExecuteEx` / app activation
manager for AUMIDs). If a launch takes the foreground anyway, the helper restores the previous foreground window and
replies `focusTaken: true`. Before capturing a minimized window the helper requests a restore without
activation (`SW_SHOWNOACTIVATE`). For Notepad it also requests a repaint of the editor and places the window
directly behind the foreground window if the foreground is unchanged and both windows have the same
always-on-top setting. The foreground window can still cover part or all of the document. If Notepad
takes focus, the helper attempts to give it back and reports `focusTaken: true`. It leaves a switch to a
third window alone. The approvals list
(`openskydive trust`) keys Windows apps by lower-case image name (`calculatorapp.exe`) or AUMID.

When several processes of one app have windows (File Explorer folder windows in separate `explorer.exe`
processes), the one whose window is in front wins; before, the process listed first did, whichever window the run
was in.

### Window binding

A run works in one window of an app. `ax`, `frame` and `window` reply `bound`, `{window, pid}`: the app window they
used (the owner of a modal dialog they showed) and its process. The service sends it back as `bind` on that app's later ops
(`src/executor/native/bind.js`); the helper then uses that window, or a window of another kind in front of it in
the same process (a copy or conflict dialog, a modal dialog), never another window of the same kind (another folder
window). When the bound window closed, or its handle now belongs to another process, the op answers
`not-found: bound window <id> of <app> is gone`: a read is asked again without `bind` and binds the window it
finds, an action fails, so keys and clicks never go to a window nobody looked at.

The same reads also list `windows`: the app windows of the bound window's kind (class) in any process of the app,
front first, each `{window, pid}`. When the run's own action opened another window of that kind (Ctrl+N, "open in new
window", a message opened in its own window), the first read after it follows the front one if it was not in the list
the last read before the action saw; the header line of that read says the run is now in a new window. A window that
was open before the action (another folder window the user brought forward) never takes the binding.

Bindings belong to one run: the MCP session that asked, or one built-in agent run (`Runtime.run`'s `scope`), so a new
task starts unbound and two runs never clear each other's bindings. One left unused for 10 minutes is dropped.
`open_app` with a file, or brought to the front (`Start-Process`, which gives multi-window apps a new window), drops the
run's binding for that app; without either it does nothing on Windows (`src/platform/win32.js`), so the binding stays.
A quit drops it too. Helpers without binding (macOS, older Windows helpers) send no `bound`, and nothing changes for them.

The service lists those windows after the AX text as rows a click on which binds that window
(`src/executor/native/winrows.js`). For a document editor (Word, Excel, PowerPoint, Notepad, WordPad) with two or more
windows open, the window input goes to now gets a row too, and typing or a key press is refused until the run has chosen
a window on its rows: `nothing was typed: Word has 2 windows open and this task has not chosen one, so input would go
into "steer-sb - Word". Click the row of the window this task works in (…)`. An unaddressed read binds the window in
front, which may be another task's document; typed at once, a task's words went into it (scheduling bench, Windows).
A read by title binds nothing, so it chooses nothing. A browser's or File Explorer's windows are not guarded.

Some apps keep every document in a top-level window of one GUI thread (Word), and posted input follows the document
the thread works in, whatever window it is sent to. Input bound to another of those documents first makes it the
working one (`src/win/active_doc.rs`), never taking the front: with the app in front, its thread's active window is set
from inside its input queue (`AttachThreadInput` + `SetActiveWindow`), so the front moves only between the app's own
windows; with the app behind another one, the document is sent `WM_ACTIVATE` on and off, which Word takes as its working
document while no window changes the foreground, and the previous one goes right below it in z-order (the document an
app behind others works in is its window of that kind nearest the front). The op replies `document: made "<title>" the
window <image> works in`, and is refused (`needs-focus`) only when the switch does not take. The app's own next-window
key (Word: Ctrl+F6) is never used: posted, Word ignored it every time.

## Operations

Same table as `docs/native-executor.md`, with these Windows meanings:

| op | Windows behaviour |
|---|---|
| `ax` | UIA tree of the app's main window, or with `window` (a title) of that other window of the app's kind, read only: no `bound`, the element store unchanged, and a text area whose value is empty shows its whole text through its TextPattern, paragraph breaks as ` ¶ ` (control view, `CacheRequest` of the properties below), plus its menu bar when one exists; may include monotonic `capture_id` (`c1`, `c2`, …) for snapshot-scoped element tokens `"<capture_id>:<index>"` on `click`, `scroll`, and `element` |
| `frame` | One window: `Windows.Graphics.Capture` single frame (`CreateForWindow`, `IsBorderRequired = false` where the OS allows), fallback `PrintWindow(PW_RENDERFULLCONTENT)`. `width`/`height` in pixels, `scale` = window DPI / 96, `window` = `{x, y, width, height, id}` with `id` the HWND as a number. No capture session outlives the call. `blank: true` when the window shows nothing below its title bar (with the display asleep a freshly started UWP or WinUI app, such as Paint, shows only its title bar); `PrintWindow` is tried first and kept when it shows something |
| `display` | No `app`. `{display: [x, y, width, height], black: [[...]], max_width, quality}` in physical pixels: the screen area copied with `BitBlt`, the `black` areas painted over, scaled and encoded as JPEG in memory (`src/win/screen.rs`); replies `{jpeg, width, height}`. Only a spoken task asks for it ([screen-context.md](screen-context.md)). It is in the helper because Windows Defender takes a PowerShell script that captures the screen and answers in base64 for a screen grabber |
| `frame` + `stream: true` | A live video frame for a realtime planner (`src/agent/video.js`): the same single-shot capture, scaled to `max_width` (default 1024) and encoded by WinRT `BitmapEncoder` as JPEG (`format` "jpeg", the default, `quality` 0.7) or PNG (`format` "png"). Reply as the macOS helper's stream (`StreamPull.swift`): `{seq: 0, data, mime, width, height, streaming: false}`; seq 0 means the service compares frames by content. Doubao Seed-Realtime takes only the JPEG its session declares; a frame without `stream` stays a full-size lossless PNG for recognition, marks and pointing |
| `frame` + `ocr` | `Windows.Media.Ocr` over the frame, languages in order zh-Hans, zh-Hant, en-US among those installed; same `{text, x, y, width, height, confidence}` shape (`confidence` is 1 when the engine gives none) |
| `hash` | Cheap change detector of the same window (downscaled pixel hash or UIA structure hash) |
| `click`, `drag`, `scroll` | Spike order (`docs/windows-input-spike.md`). The window under the point is found from the target's own top-level window (`ChildWindowFromPointEx`), so a covered window still gets its control. Some controls still check the window under the mouse when the button comes up (a WinForms button raises Click only when `WindowFromPoint` is itself), so before a mouse click, drag or wheel (not an MSAA action) the helper hit-tests the point (`src/cover.rs`, `src/input/cover.rs`): under another app's window the input still goes out and the reply carries `covered: <note>`, which `act` adds to the step's note; under one of OpenSkydive's own windows (`OpenSkydive.exe`, such as the command bar's result card, which moves aside when an agent's step lands under it) it waits up to 800 ms for the window to give way and otherwise fails with `covered: ...`, sending nothing. Classic Win32 and DirectUI: posted mouse / wheel messages (any button, `count`, `hold_ms`, `ctrl`/`shift`/`alt` held in the target thread's key state). XAML: a plain left click through MSAA (`accSelect` for list, tree, row and tab items, else `accDoDefaultAction` of the hit or its nearest ancestor). Where MSAA cannot (no action at the point, such as WinUI 3 toolbars and palettes; a combo box, which hit-tests to its selected item; a toggle element, which answers the MSAA press without changing; right, double, modified or long clicks), the click goes through brief focus as for Chromium (`focusTaken: true`); scroll and drag stay `needs-focus`. Chromium / Electron (non-high-risk only): CDP over loopback when the app already exposes `--remote-debugging-port` (`src/executor/cdp.js`, pure background), else brief focus in the helper (`AttachThreadInput` + `SetForegroundWindow` + `SendInput` + cursor/foreground restore, replying `focusTaken: true`, `focusMs`, `focusRestored`). High-risk apps (terminals, password managers, consent and remote UI) always answer `needs-focus` and are never driven. Browsers are not high-risk (issue #65): they go through brief focus like any Chromium app, and the service refuses a browser the user turned off before the request reaches the helper (`docs/browser-control.md`). An element target acts at its centre the same way. Never UIA pattern calls: they bring the target to the foreground |
| `type` | Unicode text intact (Chinese, emoji): posted `WM_CHAR` per UTF-16 unit to the window holding focus in the target's GUI thread; `\n` and `\t` act as keys (XAML: `needs-focus` for those). Chromium / Electron (non-high-risk only): CDP `Input.insertText` when available (pure background), else brief focus with `SendInput` (`KEYEVENTF_UNICODE`), replying `focusTaken: true`, `focusMs`, `focusRestored` |
| `key` | xdotool-style names. `super` and `cmd` mean Ctrl (the primary command modifier, so plans written for a Mac keep working); `win` names the Windows key. `alt`, `shift`, `ctrl` as written. Classic windows: posted key messages, modifiers held in the target thread's key state until that thread has taken the messages (`src/input/hold.rs`; a fixed 120 ms hold let a busy Notepad type `n` for Ctrl+N). A window that does not answer for 3 s gets nothing and the reply is `refused: ...`. XAML: a character key without modifiers (letters, digits, punctuation) goes as `WM_CHAR`; `Escape`, `Return`, `Tab`, `BackSpace`, arrows and modifier combinations answer `needs-focus` (posted key-down and `WM_CHAR` 0x1B both measured: neither lands). In Calculator the service presses the button that does the same instead (`src/executor/calc-keys.js`). The Windows key: `needs-focus`. Chromium / Electron (non-high-risk only): CDP `Input.dispatchKeyEvent` when available (pure background), else brief focus with `SendInput`, replying `focusTaken: true`, `focusMs`, `focusRestored` |
| `window` | Main window frame in virtual-screen physical pixels (`DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)`) |
| `element` | Centre of an element in the same space as `window`, and its `label`; `want.text` matches a label equal to it, else one that starts with it |
| `frame` + `max_width` (optional) | Cap the frame's width; the smaller frame's size is then the coordinate space. A helper may ignore it: the service then scales the frame down itself (macOS only today) |
| `reset` | Drop window bindings, release held keys and buttons; element indices stay valid until the next `ax` of that app |
| `pid` | The running process `app` names, 0 when it is not running; never launches it. Also its `image`, its `aumid` when packaged, and `debug_port`: the DevTools port on its command line, 0 for none, left out when the command line cannot be read |
| `quit` | Closes the app as its windows' close buttons do: `WM_CLOSE` to each of its app windows, in the background; never launches or kills it. `state`: `quit` (the process exited or no app window is left, as a closed UWP app may linger suspended), `not-running`, or `running` after `timeout_ms` (most likely a dialog such as unsaved changes). Explorer, the shell hosts and OpenSkydive are refused; an elevated app answers `permission: elevated` |

`modifiers` on `click` / `drag` (`cmd`, `shift`, `alt`, `ctrl`) map as for `key`. The Device Hub `cmd` default of
macOS does not apply on Windows.

Action replies (`click`, `type`, `key`, `drag`, `scroll`) share the `ActionResult` contract defined in
`docs/native-executor.md` (`effect`: `confirmed` | `partial` | `unverifiable` | `suspected_noop` | `refused`,
plus optional `route` such as `posted-msg`, `msaa`, `cdp`, `brief-focus`, `evidence`, and `hint`). Replies that
only include legacy fields (`covered`, `focusTaken`, `verified`) are normalized automatically by `NativeExecutor`.

Every op leaves the foreground window, the keyboard focus and the cursor position exactly as they were. Never
`SetForegroundWindow`, `SetCursorPos`, `SendInput` or UIA `SetFocus` on another app's window: anything that needs them
fails with `needs-focus: <why>` instead. The only exceptions are a launch or restore that takes the foreground anyway
(the helper attempts to give it back and reports `focusTaken`), brief focus for non-high-risk Electron /
Chromium apps without a loopback CDP port (restores cursor and previous foreground/focus, replies `focusTaken: true`,
`focusMs`, and `focusRestored` — `false` when the previous foreground is elevated and cannot be given back from medium
integrity; target under 1 s), and `draw` / `open_app` with `front: true` in the service (below). High-risk apps
(terminals, password managers, consent and remote UI) are never driven by either CDP or brief focus, and the
service refuses any input to them, and to a browser the user turned off, before it reaches the helper or CDP (`src/executor/guard.js`, by image name, path, AUMID or display name).

## After wave 1: drawing, app names, dialogs, frame size

- `draw` is the one step that takes the foreground, as on macOS: `src/executor/pen-win.js` (in the service, not the
  helper, whose rule above stays) raises the window of the last frame (`AttachThreadInput` + `SetForegroundWindow`,
  never a key: an Alt tap puts the app's menu bar into keyboard mode, which swallows the pen), draws each polyline with
  `SendInput` (absolute, virtual-desktop coordinates, per-monitor DPI aware), checks before every 6 strokes that the
  window is still in front, then puts the cursor and the previous front window back. It refuses before pressing when
  a stroke's start, middle or end is not on that window or the window's shape differs from the screenshot. Measured on
  Paint: a square drawn at frame pixels 600-700 x 350-450 landed exactly there, and the cursor came back.
- `open_app` with `front: true` raises a running app's window the same way. Paint and Notepad (WinUI) render their
  content only after they have been in front, so a canvas is raised before its screenshot.
- App names as people say them ("剪映", "画图") come from the Start menu when the helper does not know them
  (`src/platform/win32-apps.js`): the entry's AUMID, or its shortcut's program; later calls name the running image.
  The helper also takes a windowed process with the launched image's name, for launchers that start the real app from
  another folder and exit (剪映's `Apps\JianyingPro.exe`).
- A main window disabled by a modal dialog it owns (an update prompt, a push-notification prompt) resolves to that
  dialog (`GW_ENABLEDPOPUP`), so observe shows what the user sees and clicks reach it.
- The helper returns full-size frames; `max_width` is applied in the service in plain JavaScript
  (`src/executor/native/png.js`; macOS keeps `sips`). A live video frame (`stream: true`) is the exception: the
  helper scales and encodes it itself.

## AX text format

Same lines as macOS, so `src/executor/axframe.js` `parseAxLine`, `ax_contains` and the vision fallback parse them:

```
Window: "Calculator", App: CalculatorApp.exe.
0 window Calculator, ID: main
	1 group Display is 0
		7 text Description: Display is 0, ID: CalculatorResults
		17 button Five, ID: num5Button, Secondary Actions: Invoke
34 menu bar
```

A chosen row (UIA SelectionItem `IsSelected`) carries `(selected)` right after its role, as on macOS:
`3 list item (selected) a.txt`.

- Role noun: the English name of the UIA control type in lower case with spaces (`button`, `edit`, `list item`,
  `menu bar`, `tab item`), from a fixed table: never `LocalizedControlType`, which follows the display language.
- Title after the role: `Name`. Attributes, separated by `, `: `Description` (`FullDescription`, else
  `HelpText`), `ID` (`AutomationId`), `Value` (ValuePattern, else RangeValue as a number, else Toggle state),
  `Secondary Actions` (supported action patterns: `Invoke`, `Toggle`, `Expand`, `Select`, `Scroll`). A line break
  inside a value shows as ` ¶ ` (`src/axfmt.rs` `clean_value`), so text on a new line reads apart from text on the same one.
- Offscreen and zero-size elements are dropped; depth capped at 40, elements at 4000 (the tail says how many were cut).

## Input: the main risk, spiked first

Background coordinate input has no general Windows equivalent. Posted window messages (`WM_LBUTTONDOWN` to the child
HWND under the point) reach classic Win32 controls, but XAML (Calculator, new Notepad, Settings) and Chromium/Electron
surfaces render into one HWND and often ignore posted mouse messages; `SendInput` moves the real cursor and goes to
the foreground window. WIN·输入's first deliverable is a spike over the acceptance matrix that measures, per surface
and per method (posted messages, UIA `ElementFromPoint` plus a pattern, `WM_POINTER` injection where it stays in the
background), what lands and what breaks the invariants. Its results go to `docs/windows-input-spike.md` and the chosen
order of methods into the `click` row above before the full op set is built. Text input is spiked the same way:
ValuePattern / TextPattern, `WM_CHAR` / `WM_IME_CHAR` to the focused child (`GetGUIThreadInfo`), clipboard paste via
posted `WM_PASTE`.

## Acceptance

Per op and per app: success checked by independent readback (a fresh `ax` or the app's own state, never the helper's
`ok`), latency, and cursor position, foreground window and focused element unchanged. Matrix: a classic Win32 app
(Character Map), Calculator (XAML), Notepad (Windows 11), File Explorer, an Electron app (VS Code), and an app with no
UIA content for OCR. Wave 1 is done when `npm test` passes on Windows and macOS, `openskydive doctor` is green on
Windows, and a Windows e2e drives Calculator to a checked result over MCP at normal integrity.

## Rules for every tab

- Public repository: no host names, IP addresses, user or account names, or private paths in code, docs or commit
  messages. English only. Files 200 lines or fewer, hard limit 300. Stage explicit paths only.
- macOS keeps working: `npm test` passes on the Mac before every push; platform code branches on `process.platform`.
- Live tests on a Windows host hold that host's GUI lock and run in its interactive session at normal integrity.

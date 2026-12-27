# web-core

The browser core OpenSkydive uses to work in a user's own Chromium browser (Chrome, Edge, Brave, Arc, Vivaldi,
Chromium, Opera) over the Chrome DevTools Protocol. Plain JavaScript (ESM, Node >= 20), no dependencies, no imports
from the rest of OpenSkydive, so other tools can use it as is.

| Export | Does |
|---|---|
| `activePort(id)`, `envPorts()` | The browser's DevTools port: its `DevToolsActivePort` file, or `OPENSKYDIVE_BROWSER_CDP` |
| `openBackground(id, url, {endpoint?})` | Opens `url` in a background tab (no focus taken) and leases it |
| `openPage(id, {endpoint?})` | The leased page, else the front page: a `WebPage`; `endpoint` drives a gateway lease (its http endpoint) instead of a port |
| `WebPage#clickText(text)` | Clicks the element whose accessible name or text matches, at its centre |
| `WebPage#insertText(text)` | Inserts text into the focused element |
| `await WebPage#observe(listener)` | Start collecting this page's network completions, failures, exceptions and console errors |
| `WebPage#elementAt(x, y)`, `WebPage#markedShot(marks)` | The element under a viewport point; a PNG with numbered, captioned element boxes |
| `CdpSocket`, `httpJson` (`./cdp-ws`) | Loopback-only WebSocket and HTTP JSON clients |

Element lookup and hit testing include open shadow roots and same-origin frames. Rectangles are in the
top viewport's CSS pixels. Text clicks wait for a stable, unobscured centre and stay inside visible
modal dialogs. A disabled or blocked match throws `ElementBlocked` (code `disabled` or `blocked`).
A detached or crashed session rejects its pending requests with `TargetEnded`.

Start observation before navigation. Only the current page session is observed. Requests and
errors from cross-site iframes in separate target sessions are outside its scope.
The synchronous listener receives `{type: "finished", url,
method, status}` (including HTTP errors and redirects), `{type: "failed", url, method, error}`
for transport failures, or `{type: "exception" | "console", text}`. A failed request also includes
`canceled: true` when the browser reports cancellation. Request status may be absent
when the browser did not report it. Treat URLs and messages as potentially sensitive.
`await observation.waitForIdle({idleMs: 500, timeoutMs: 10000})` waits for a full quiet interval
with no outstanding observed requests. Call `observation.stop()` in a finally block. This detaches
only this listener and rejects any unfinished waits. Other subscribers keep their event domains.

Its users in this repository: `src/executor/web-route.js` (element clicks and typing), `src/agent/weblink.js`
(background tabs), `src/point/web.js` (element-boxed point shots). See `docs/browser-control.md`.

Versioning: the package version follows OpenSkydive's release version; a change to an export's behaviour is
listed in CHANGELOG.md. License: MIT, as the rest of the repository.

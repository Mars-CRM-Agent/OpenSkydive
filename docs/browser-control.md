# Browser control

Issue #65. Since v0.1.37 OpenSkydive controls web browsers by default; each browser has its own switch in
Settings › Browsers (macOS and Windows). Password managers, terminals, consent and remote-control apps are never
controlled (`HIGH_RISK` in `src/executor/approvals.js`).

## Switches

| Piece | Where |
|---|---|
| Browser catalogue (id, name, macOS bundle id, Windows image, install paths) | `src/executor/browsers.js` `BROWSERS` |
| Browsers turned off | config.json `"browserControlOff": ["safari", …]`, written only by the app (`BrowserControl.swift`, `BrowserControl.cs`) |
| Installed browsers and their switch, for both settings pages | `GET /browsers` → `{browsers: [{id, name, on}]}` (read only) |
| Enforcement | `src/executor/guard.js` before every input method and helper request, on every backend |

- The list is read again whenever config.json changes (mtime and size), so a switch applies to the next input with
  no restart. A config file that exists but cannot be parsed turns every browser off.
- No MCP tool, planner action or service route writes the list: only a person in the app changes it.
- A run refused in a browser that is off ends with why, in the user's language; the final event carries
  `browser_off: {id, name}` and the command bar offers the switch (macOS: a confirmation, then on; Windows: it opens
  Settings › Browsers).
- The first time OpenSkydive sends input to a browser, that run's answer ends with one sentence saying browser
  control can be turned off in Settings › Browsers (once per browser and machine; state dir `browser-notice.json`).

## The direct web route

When a Chromium browser (Chrome, Edge, Brave, Arc, Vivaldi, Chromium, Opera) that is on has its DevTools port
open, OpenSkydive works on the page over the Chrome DevTools Protocol instead of screen coordinates
(`src/web-core/web-cdp.js`, `src/executor/web-route.js`):

| Step | Over CDP | Without a port (and in Safari, Firefox) |
|---|---|---|
| Open a site or search (`open_app` with `url` / `search`) | `Target.createTarget {background: true}`: a background tab, no focus taken; the tab is leased | The system opens the URL in the browser |
| Click a named element (`click` with text) | The DOM element whose accessible name or text matches, scrolled into view, clicked at its centre with CDP mouse events | Accessibility element or screen point |
| Type after such a click | `Input.insertText` into the element that click focused | Native typing |
| Point shot ("this", "这个") in a page | The DOM element under the pointer boxed, numbered and captioned in a page screenshot, saved beside the shot as `<n>-web.png` and listed in notes.md | The screen shot with its ring |

- The port comes from `OPENSKYDIVE_BROWSER_CDP` (`chrome=9222,edge=9333`) or the browser's own
  `DevToolsActivePort` file, which the browser writes when remote debugging is on (for Chrome:
  `chrome://inspect/#remote-debugging`, or `--remote-debugging-port` with a separate `--user-data-dir`).
- Loopback only (`src/web-core/cdp-ws.js`). Both the HTTP target list and the browser-level socket with
  `Target.attachToTarget {flatten: true}` are supported.
- Leases: element actions go to the page OpenSkydive opened itself before any other tab, so the user's own tabs are
  left alone. A lease ends when its tab closes or a new page is opened; the tab stays for the user to see.
- Any CDP failure falls back to the native route; the guard has already checked the browser's switch.

## Not yet

- Password fields: a browser that is on can be typed into anywhere, password fields included. A per-field rule
  (never type into `input[type=password]`) is a follow-up.
- Connected agents (MCP clients) act in a browser only after the user allows it once in Settings › Browsers
  ("Let connected agents control browsers", config.json `mcpBrowserControl`, `src/executor/mcp-browser.js`); one grant
  covers every browser that is on and stays until the user turns it off. The command bar and its delegate need none.

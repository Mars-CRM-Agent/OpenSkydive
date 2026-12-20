# Progressive Tool Discovery

OpenSkydive's MCP surface started with two general-purpose UI tools, `observe` and `act` (`src/tools.js`). As app-specific and host capabilities grew—Excel scripting (`write`, `chart`, `note`, `icon`, `fill`), Jianying Pro timeline automation (`open`, `place`, `cut`, `add`, `snapping`, `calibrate`, `align`, `verify`, `plan`), canvas detection/drawing (`src/canvas.js`), and foreground desk inspection (`src/desk.js`)—two failure modes emerged:

1. **Prompt bloat in `tools/list`**: documenting every app-specific step inside `act`'s description grows the initial tool payload on every turn, even when the agent is only clicking Calculator or Safari.
2. **Per-capability tool explosion**: registering one MCP tool per capability (`excel_write`, `excel_chart`, `jianying_place`, ...) would quickly push `tools/list` to dozens of schemas.

This document specifies a progressive discovery layer modelled on the multi-step discovery pattern (browse domains -> search compact summaries -> load one schema/guide on demand -> execute), adapted for local desktop automation while keeping `observe` and `act` fully backward compatible.

## Design Goals

- **Fixed `tools/list` footprint**: adding new app-specific actions adds zero bytes to `tools/list`.
- **Schemas on demand**: `list_apps` and `search_actions` never return JSON schemas; schemas load only in `get_action_guide` and are enforced in `execute_action`.
- **Bounded search**: `search_actions` returns at most 5 compact summaries by default (`limit` 1–20).
- **Backward compatibility**: `observe` and `act` retain their exact contracts and continue accepting every existing step (`fill`, `write`, `chart`, `note`, `icon`, `jianying`, `draw`, `strokes`, etc.).
- **Shared runtime invariants**: every `execute_action` call honors the same per-app lanes (`src/lanes.js`), host-wide foreground desk lock (`src/desk.js`), `executor.reset()` cleanup, HUD `onStep` events, usage telemetry (`src/telemetry/record.js`), and channel draw safety gates as `observe`/`act`.
- **Platform parity**: discovery works on both macOS and Windows; platform-specific capabilities (such as Excel AppleScript and Jianying Pro on macOS) remain discoverable with `available: false` and a clear `reason` on unsupported platforms.

## MCP Tool Surface

`TOOLS` in `src/tools.js` exposes six tools:

| Tool | Purpose | Returns schemas? |
|---|---|---|
| `observe` | Read an app's accessibility tree (and optional screenshot/OCR) | Existing tool |
| `act` | Run a multi-step UI plan in one call (backward compatible) | Existing tool |
| `list_apps` | List capability domains (`excel`, `jianying`, `canvas`, `desk`, `providers`) with availability and action counts | No |
| `search_actions` | Keyword search across capabilities; returns at most 5 compact summaries by default | No |
| `get_action_guide` | Return the full contract for one `action_id`: schema, platform/concurrency rules, notes, and example | Yes (single action) |
| `execute_action` | Validate `input` against the action's schema and execute it through `Runtime` | Validates only |

### Why there is no `list_connections` tool

SaaS connector gateways need a connection-selection step because one provider can have multiple OAuth accounts (`default`, `work`). OpenSkydive drives local desktop apps and host state on the current machine—there are no provider OAuth accounts or connection aliases. Target selection is an optional `app` parameter on `execute_action` (with domain defaults such as `com.microsoft.Excel` and `com.lemon.lvpro` when a capability targets one app), while live windows and drafts are inspected via `observe` or domain-specific read actions.

## Tool Contracts

### `list_apps`

Input:
- `query` (string, optional): case-insensitive substring filter over domain id, name, aliases, and summary.
- `limit` (integer, optional, default 20, range 1–50).
- `cursor` (string, optional): opaque pagination cursor returned as `nextCursor` by a previous call.

Output JSON:
```json
{
  "ok": true,
  "data": [
    { "app": "excel", "name": "Microsoft Excel", "description": "...", "available": true, "actionCount": 5 }
  ],
  "nextCursor": null
}
```

### `search_actions`

Input:
- `query` (string, required, nonempty, max 256 chars): keywords describing what the agent wants to do.
- `app` (string, optional): restrict search to one capability domain id (`excel`, `jianying`, `canvas`, `desk`, `providers`).
- `limit` (integer, optional, default 5, range 1–20).

Output JSON:
```json
{
  "ok": true,
  "data": [
    { "id": "excel.chart", "app": "excel", "description": "Insert a native Excel chart over a cell range.", "available": true }
  ]
}
```

When an action is unavailable on the current platform (for example `excel.chart` on Windows), the summary includes `"available": false` and a short `"reason"`.

### `get_action_guide`

Input:
- `action_id` (string, required): exact action identifier from `search_actions` (e.g. `jianying.place`).

Output JSON:
- `id`, `app`, `description`, `available`, `reason` (when unavailable), `platform` (`"darwin"` | `"all"`), `concurrency` (`"shared"` | `"exclusive"` | `"read_only"`), `defaultApp` (if any), `requiresApp` (boolean), `inputSchema` (JSON Schema for `input`), `notes` (concise operational guidance, including dynamic data such as installed `excel.fill` pattern names), and `example` (ready-to-send `execute_action` payload).
- Unknown `action_id` returns `{ ok: false, error: "unknown_action", message: "..." }` with `isError: true`.

### `execute_action`

Input:
- `action_id` (string, required): exact action identifier.
- `input` (object, optional, default `{}`): action-specific arguments validated against `inputSchema`.
- `app` (string, optional): target app bundle id, name, or path. Required for generic domains (`canvas`); optional for single-app domains (`excel`, `jianying`) where it defaults to the domain's app; ignored for host domains (`desk`).
- `state`, `screenshot`, `max_width`, `timeout_ms` (optional): forwarded to `act` for UI-backed actions.

Validation and error codes (before touching the executor or lanes):
- `unknown_action`: `action_id` is not registered.
- `action_unavailable`: the action is not supported on the current platform (`process.platform`).
- `invalid_input`: `input` (or missing required `app`) fails schema validation; lists every failing field.

## Capability Catalog (Initial Domains)

| Domain | Actions | Platform | Concurrency / Runtime path |
|---|---|---|---|
| `excel` | `excel.write`, `excel.chart`, `excel.note`, `excel.icon`, `excel.fill` | `darwin` | Delegates to `Runtime.call("act", ...)` on `com.microsoft.Excel` (or caller `app`). `write`/`chart`/`note`/`icon` share Excel's lane; `fill` runs in Excel's lane. |
| `jianying` | `jianying.open`, `jianying.place`, `jianying.cut`, `jianying.add`, `jianying.snapping`, `jianying.calibrate`, `jianying.align`, `jianying.verify`, `jianying.plan` | `darwin` (`plan` is `all`) | `plan` runs locally with no UI or lane; all other ops delegate to `Runtime.call("act", ...)` on `com.lemon.lvpro` (or caller `app`), sharing Jianying's lane. |
| `canvas` | `canvas.detect`, `canvas.draw`, `canvas.strokes` | `all` | `detect` captures one frame inside `Runtime.run({ app })` (with `reset`) and runs `findCanvas` (`src/canvas.js`); `draw` delegates to foreground `act {draw}` (holds `desk`, gated by `wantsDraw` on the command-bar channel); `strokes` delegates to background `act {strokes}`. |
| `desk` | `desk.status` | `all` | Read-only host inspection: returns `deskStatus()` (`src/desk.js`) plus `Runtime.lanes.detail()`. No lane or desk lock required. |

## Module Layout

To stay well under the 300-line file limit:

- `src/discovery/catalog.js`, `catalog-excel.js`, `catalog-jianying.js`: declarative domain and action registry (ids, keywords, descriptions, platform availability, JSON schemas, notes, examples).
- `src/discovery/validate.js`: lightweight JSON-Schema validator for `execute_action` inputs.
- `src/discovery/index.js`: `DISCOVERY_TOOLS` definitions, pagination/search/guide logic, and `executeAction(rt, args, client, hooks)` dispatch.
- `src/tools.js`: appends `DISCOVERY_TOOLS` to `TOOLS`, trims verbose Excel/Jianying step specs from `act`'s description (pointing callers to `search_actions` / `get_action_guide`), and routes the four discovery tools in `Runtime.call()`.
- `src/agent/channel.js` and `src/agent/delegate.js`: inherit `DISCOVERY_TOOLS` via `...TOOLS` and apply the same `draw` safety check to `execute_action` when `action_id === "canvas.draw"`.
- `src/stdio.js`: inherits `TOOLS` automatically and proxies all six tools to the HTTP service (or falls back to the local `Runtime`).

## Future Extensions

- Additional app adapters (e.g. WeChat messaging, browser/CDP helpers, Windows-native Excel COM) register in `src/discovery/catalog.js` without changing `tools/list`.
- A lightweight `GET /mcp/tools` inspection endpoint or CLI subcommand (`openskydive actions`) can reuse the same catalog module.

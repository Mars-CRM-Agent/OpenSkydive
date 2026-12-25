# WorkBuddy over MCP

Status: verified end to end on 2026-12-15 over native Streamable HTTP (`http://127.0.0.1:18790/mcp`).

| Item | Value |
|---|---|
| Client | WorkBuddy AI for macOS 5.11.4 (`com.workbuddy.workbuddy-ai`, official `workbuddy.ai` arm64 DMG) |
| Transport | Native Streamable HTTP (`type: "http"`, stateless) |
| Config file | `~/.workbuddy-ai/mcp.json` (international), `~/.workbuddy/mcp.json` (mainland China) |
| Tools seen | 2 (`observe`, `act`) |

## Two editions

WorkBuddy ships two editions that read different files. Writing the other edition's file does nothing:
the server never appears under Custom connectors.

| Edition | macOS bundle id | User MCP file |
|---|---|---|
| International (workbuddy.ai) | `com.workbuddy.workbuddy-ai` | `~/.workbuddy-ai/mcp.json` |
| Mainland China (workbuddy.cn) | `com.tencent.workbuddy.mac` | `~/.workbuddy/mcp.json` |

The end-to-end run above used the international edition. For the mainland China edition (5.13.2, checked
2026-12-25) the path comes from [Tencent's MCP guide](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide)
and the app's own `dataFolderName` (`.workbuddy`). The app's bundled CLI, pointed at that folder, connected
to OpenSkydive with the entry below. A signed-in chat in that edition has not been run. On Windows the same
folder names are expected under `%USERPROFILE%`; not verified.

## Setup

1. Ensure OpenSkydive.app is running and its service is healthy (`curl -s http://127.0.0.1:18790/health`).
2. Add `openskydive` to your edition's MCP file (table above) (back up the file first if it already exists):

   ```json
   {
     "mcpServers": {
       "openskydive": {
         "type": "http",
         "url": "http://127.0.0.1:18790/mcp"
       }
     }
   }
   ```

3. Restart WorkBuddy AI if it was already running so the user MCP provider picks up the file.
4. In WorkBuddy AI, open **Experts · Skills · Connectors → Connectors → Custom connectors**, locate `openskydive`, and click **Trust**. WorkBuddy immediately probes the server (`state=ready`) and indexes `observe` and `act` in `~/.workbuddy-ai/mcp-tool-list.json`.

## Verify

Allow Calculator and open it in the background:

```sh
openskydive trust allow com.apple.calculator
open -g -a Calculator
```

In a WorkBuddy AI chat, ask:

```text
Use the openskydive MCP tools (observe and act) to operate the macOS Calculator app (do not use bash, python, or AppleScript): compute 12 * 34 + 5 in Calculator and report the final display.
```

Verified result: WorkBuddy discovered `mcp__openskydive__observe` and `mcp__openskydive__act` via `ToolSearch`, called `observe` and `act` on Calculator, and reported `413` (`12×34+5`). An independent AX read of Calculator confirmed `12 × 34 + 5` and `413`.

Service log (`~/.local/state/openskydive/openskydive.log`):

```text
2026-12-15T13:18:25.780Z 9518 mcp initialize from 127.0.0.1 ua=WorkBuddy/5.11.4 client=openskydive/1.0.0
2026-12-15T13:18:25.985Z 9518 mcp tools/list from 127.0.0.1 ua=WorkBuddy/5.11.4
2026-12-15T13:18:32.933Z 9518 mcp tools/call:observe from 127.0.0.1 ua=WorkBuddy/5.11.4
2026-12-15T13:18:35.738Z 9518 unknown observe Calculator ok=true 2803ms
2026-12-15T13:18:39.017Z 9518 mcp tools/call:act from 127.0.0.1 ua=WorkBuddy/5.11.4
```

## Known limits

- **Config path**: WorkBuddy AI 5.11.4 on macOS reads `~/.workbuddy-ai/mcp.json` (not `~/.workbuddy/mcp.json`).
- **Trust gate**: Servers added directly to `~/.workbuddy-ai/mcp.json` are loaded by the user provider (`items=1`) but remain inactive until **Trust** is clicked in **Connectors → Custom connectors**.
- **Deferred tool loading**: WorkBuddy exposes custom MCP tools lazily through `ToolSearch` and `DeferExecuteTool`, so naming `openskydive` (or `observe`/`act`) in the prompt helps avoid falling back to Bash/AppleScript.
- **Per-app trust**: Target macOS apps still require `openskydive trust allow <bundle-id>` before `observe`/`act` can control them.
- **Stateless logging**: Because OpenSkydive's HTTP transport is stateless, `tools/call` execution lines log `unknown` as the client while the preceding `mcp … ua=WorkBuddy/5.11.4` line identifies the caller.

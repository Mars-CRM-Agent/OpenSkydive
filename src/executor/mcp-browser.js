// Browsers and external MCP clients (founder 2026-12-22): an agent that connects over MCP (Claude Code, Cursor,
// WorkBuddy …) may act in a browser only after the user allowed it once in Settings › Browsers ("Let connected agents
// control browsers", config.json "mcpBrowserControl": true, written only by the app, revocable there). One grant
// covers every browser that is on; it is remembered until the user turns it off. The command bar's own planners and
// the agent it delegates to (claude-code-channel, resident) act for the user who asked, so they need no grant.
import { readFileSync, statSync } from "node:fs";
import { knownHighRisk } from "./highrisk.js";
import { browserOf } from "./browsers.js";
import { platform } from "../platform/index.js";

export const KEY = "mcpBrowserControl";
export const INTERNAL = new Set(["claude-code-channel", "resident"]);
let cache = { file: null, mtimeMs: -1, size: -1, on: false };

// Whether the user allowed connected agents to control browsers; read again whenever the config file changes.
export function mcpBrowserAllowed(file = platform.configFile()) {
  let st;
  try { st = statSync(file); } catch { return false; }
  if (cache.file === file && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache.on;
  let on = false;
  try { on = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""))?.[KEY] === true; } catch { /* unreadable: not allowed */ }
  cache = { file, mtimeMs: st.mtimeMs, size: st.size, on };
  return on;
}

// The refusal an external client gets for act in a browser without the grant, or null.
export function mcpBrowserRefusal(client, app, allowed = mcpBrowserAllowed) {
  if (INTERNAL.has(String(client))) return null;
  const b = browserOf(knownHighRisk(app));
  if (!b || allowed()) return null;
  return {
    code: "mcp_browser_off", app: String(app),
    message: `The user has not allowed connected agents to control browsers, so nothing was done in ${b.name}. Ask the user to turn on "Let connected agents control browsers" once in OpenSkydive Settings › Browsers; it is remembered until they turn it off. You can still open a page with open_app url or search, which needs no input.`,
  };
}

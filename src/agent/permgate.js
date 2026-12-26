// Before the built-in agent spends hosted-model credits on macOS, the native helper must hold Accessibility
// and Screen Recording: without them every step fails with `permission` after a paid planner turn (a paying
// user lost 9 of 17 actions that way on 2026-12-18). The check asks the helper's health, which never prompts.
// macOS caches the Screen Recording answer per process, so a helper started before the grant still reports
// false: it is restarted once and asked again, so a task right after the grant runs. Windows has no such
// approvals, and a backend without a helper (chatgpt) or a helper that does not answer in time passes.
import { platform } from "../platform/index.js";
import { agentSettings } from "./settings.js";
import { isCloud } from "../account/index.js";
import { isDirectShortcutOnly } from "./shortcuts.js";
import { parseSwitch } from "./switch.js";

const HEALTH_MS = 3000;

export class PermissionError extends Error {
  constructor(missing) {
    super(`OpenSkydive needs ${missing.map((m) => (m === "accessibility" ? "Accessibility" : "Screen Recording")).join(" and ")} before it can run a task. Open Settings > Permissions to allow it.`);
    this.status = 409;
    this.extra = { code: "permission", missing };
  }
}

// The approvals the helper lacks (["accessibility", "screen-recording"]), or null when none is missing or unknown.
export async function permissionGap(client, os = platform) {
  if (os.name !== "darwin" || typeof client?.call !== "function") return null;
  const health = () => client.call("health", {}, { timeoutMs: HEALTH_MS });
  let h;
  try { h = await health(); } catch { return null; }
  if ((h?.screenRecording === false || h?.accessibility === false) && typeof client.restartForScreenGrant === "function") {
    try {
      if (await client.restartForScreenGrant(await client.open({ launch: true }))) h = await health();
    } catch { /* keep the first answer */ }
  }
  const missing = [];
  if (h?.accessibility === false) missing.push("accessibility");
  if (h?.screenRecording === false) missing.push("screen-recording");
  return missing.length ? missing : null;
}

// Throws PermissionError when a run started now would plan on a hosted model without the approvals it needs.
// `provider`: the provider the request names, if any. Runs an attached MCP agent decides spend no credits.
// For a direct OpenSkydive shortcut change (isDirectShortcutOnly), returns { shortcutOnly: true, missing }
// instead of throwing so the run may call ONLY change_settings with shortcut args; any other tool still fails
// with PermissionError inside AgentRun.exec.
export async function assertCanRun(runs, provider, os = platform, instruction = "") {
  const rt = runs.rt;
  const settings = agentSettings(rt);
  if (runs.channel?.delegates?.(settings, provider)) return null;
  // A switch (MCP mode, auto, a model, "which mode") is applied by the service with no model or app: a missing
  // permission must not keep the user from switching, least of all back out of a mode that cannot work.
  if (instruction && parseSwitch(instruction, rt.cfg.providers ?? [])) return null;
  let name;
  try { name = runs.provider(provider, settings).name; } catch { return null; }
  if (!isCloud(name)) return null;
  const missing = await permissionGap(rt.executor?.client, os);
  if (!missing) return null;
  if (isDirectShortcutOnly(instruction)) return { shortcutOnly: true, missing };
  throw new PermissionError(missing);
}

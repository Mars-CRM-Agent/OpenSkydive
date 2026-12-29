// RunManager's side of who decides (decidermode.js): what change_settings and the switches reach, the Settings pane a
// missing step opens, the sentence a run starts with when the MCP agent it should have gone to is away, and the Agent
// menu's "MCP agent only" starting Claude Code when nothing is attached.
import { setDeciderControl } from "./appsettings.js";
import { applyDecider } from "./decidermode.js";
import { saveAgentSettings } from "./settings.js";
import { openSettings } from "./tools.js";
import { autoAgentOf, autoPatch, serviceDecider } from "./agent-decider.js";

export function installDeciderHooks(runs) {
  // OPENSKYDIVE_NO_APP_LINKS=1: a test service beside a running app logs the page instead of bringing that app's Settings forward.
  runs.openSettings = (pane) => (process.env.OPENSKYDIVE_NO_APP_LINKS === "1" ? Promise.resolve(runs.rt.log?.(`settings: would open pane ${pane}`)) : openSettings(pane));
  runs.saveAgent = (patch) => saveAgentSettings(runs.rt, patch);
  // "Use the hosted model" turned on, or a fresh sign-in (account/index.js), releases the command bar's pin.
  if (runs.rt?.account) runs.rt.account.onHostedOn = () => saveAgentSettings(runs.rt, { plannerPinned: false });
  setDeciderControl((req, zh) => applyDecider(runs, req, zh));
}

// The first sentence of a built-in run that stood in for an absent MCP agent ("mcp" mode, channel.js delegates).
export function mcpLead(runs, settings, instruction) {
  if ((settings.decider ?? "auto") !== "mcp" || runs.channel.attached()) return "";
  const zh = /[\u3400-\u9fff]/.test(instruction);
  // Read when the task ends: "reconnecting" only while a Claude Code the service runs is really starting again.
  return () => {
    const d = serviceDecider(runs);
    const back = !!(d?.running?.() || d?.starting);
    const who = d && (back || autoAgentOf(settings)) ? d.name : zh ? "MCP 智能体" : "The MCP agent";
    if (zh) return back ? `${who} 没接上，正在重连；这次由内置模型完成。` : `${who} 没接上，这次由内置模型完成。`;
    return back ? `${who} is not connected and is reconnecting; the built-in model did this task.` : `${who} is not connected; the built-in model did this task.`;
  };
}

// POST /agent/decider with decider "mcp" (the Agent menu or Settings) and no agent attached: start Claude Code.
export function afterDeciderPick(runs, body) {
  const d = serviceDecider(runs);
  if (body?.decider === "mcp" && !runs.channel.attached() && d) {
    d.ensure().then((r) => { if (r.bridge) runs.saveAgent?.(autoPatch(d.tag)); }).catch(() => {});
  }
}

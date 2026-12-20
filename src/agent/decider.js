// What decides the command bar's tasks and how the user switches it at once (GET/POST /agent/decider, the Agent
// menu in the command bar on macOS and Windows, typed switches in switch.js): the decider mode, the attached MCP
// agent, the Claude Code model and effort, the built-in planner model, its thinking level, and live video.
//
// A model picked here wins over the hosted default of a signed-in account (agent.plannerPinned, set for a
// model that is not hosted and cleared for a hosted one), so "my own key" takes effect without turning the
// hosted model off for grounding. Live video on (agent.realtime with a realtime provider as agent.provider, the
// same keys Settings > Model > Live video writes) remembers the model it replaced in agent.beforeLive; off
// returns to it.
import { agentSettings, livePlanner, saveAgentSettings } from "./settings.js";
import { reasoningLevels, reasoningLevel, CLAUDE_MODELS, CLAUDE_EFFORTS, DEFAULT_CLAUDE_EFFORT } from "./reasoning.js";
import { isLocal } from "../status.js";
import { isCloud, LIVE_PROVIDER } from "../account/index.js";

// Where a model runs, for the menu: cloud (the plan's hosted models), local (a server on this computer), key (an
// API key the user gave: an official API or a relay), live (a live video service).
export const sourceOf = (p) => p.realtime ? "live" : isCloud(p.name) ? "cloud" : isLocal(p) ? "local" : "key";

export function deciderInfo(runs) {
  const s = agentSettings(runs.rt);
  const all = runs.rt.cfg.providers ?? [];
  const providers = all.map((x) => ({
    name: x.name, model: x.model, kind: x.realtime ? "streaming" : isLocal(x) ? "local" : "hosted", source: sourceOf(x),
    levels: reasoningLevels(x), level: reasoningLevel(x, s) ?? "",
  }));
  const live = livePlanner(s, all);
  return {
    decider: s.decider ?? "auto",
    provider: runs.plannerName(s),
    realtime: !!live,
    live_provider: live ?? livePick(s, all) ?? "",
    claude_model: s.claudeModel ?? "",
    claude_effort: s.claudeEffort ?? DEFAULT_CLAUDE_EFFORT,
    claude_models: CLAUDE_MODELS,
    claude_efforts: CLAUDE_EFFORTS,
    delegating: runs.channel.delegates(s),
    bridges: runs.channel.bridgesInfo(),
    providers,
  };
}

// The live video service turning live video on picks: the saved one when it is realtime, else the hosted
// Mars-Live, else the first realtime provider in the config.
function livePick(s, all) {
  const live = all.filter((p) => p.realtime);
  return live.find((p) => p.name === s.provider)?.name ?? live.find((p) => p.name === LIVE_PROVIDER)?.name ?? live[0]?.name;
}

// reasoning: the thinking level of `provider` (or of the current planner provider).
// realtime: live video on (with `provider` a realtime provider, else the one livePick names) or off.
export function setDecider(runs, { decider, provider, bridge_id, claude_model, claude_effort, reasoning, realtime } = {}) {
  if (bridge_id !== undefined) runs.channel.select(bridge_id);
  const s = agentSettings(runs.rt);
  const all = runs.rt.cfg.providers ?? [];
  const patch = {};
  if (decider !== undefined) patch.decider = decider;
  if (claude_model !== undefined) patch.claudeModel = claude_model;
  if (claude_effort !== undefined) patch.claudeEffort = claude_effort;
  if (realtime === true) {
    const name = all.some((p) => p.name === provider && p.realtime) ? provider : livePick(s, all);
    if (!name) throw new Error("no live video service is set up; add one in Settings > Model > Live video");
    const was = livePlanner(s, all) ? s.beforeLive : runs.plannerName(s);
    Object.assign(patch, { realtime: true, provider: name, beforeLive: was ?? "" });
    // Live video is the built-in planner: the MCP agent would never run it.
    if ((patch.decider ?? s.decider) !== "local") patch.decider = "local";
  } else if (realtime === false) {
    const back = provider ?? (all.some((p) => p.name === s.beforeLive && !p.realtime) ? s.beforeLive : "");
    Object.assign(patch, { realtime: false, provider: back, beforeLive: "" });
    if (back) patch.plannerPinned = !isCloud(back);
  } else if (provider !== undefined) {
    patch.provider = provider;
    const p = all.find((x) => x.name === provider);
    // A realtime provider picked as the model is live video on; any other pick turns live video off.
    if (p?.realtime) Object.assign(patch, { realtime: true, beforeLive: livePlanner(s, all) ? s.beforeLive ?? "" : runs.plannerName(s) ?? "" });
    else if (p) Object.assign(patch, { plannerPinned: !isCloud(p.name), ...(s.realtime && { realtime: false, beforeLive: "" }) });
  }
  if (reasoning !== undefined) patch.reasoning = { provider: provider ?? runs.provider(undefined, s).name, level: reasoning };
  if (Object.keys(patch).length) saveAgentSettings(runs.rt, patch);
  return deciderInfo(runs);
}

// What decides the command bar's tasks and how the user switches it at once (GET/POST /agent/decider, the Agent
// menu in the command bar on macOS and Windows, typed switches in switch.js): the decider mode, the attached MCP
// agent, the Claude Code model and effort, the built-in planner model, its thinking level, and live video.
//
// A model picked here wins over the hosted default of a signed-in account (agent.plannerPinned, set for a
// model that is not hosted and cleared for a hosted one), so "my own key" takes effect without turning the
// hosted model off for grounding. Live video on (agent.realtime with a realtime provider as agent.provider, the
// same keys Settings > Model > Live video writes) remembers the model it replaced in agent.beforeLive; off
// returns to it.
//
// The live video services are always offered (founder 2026-12-20: Doubao belongs in the menu): Mars-Live while a plan
// includes it, Gemini Live and Doubao Seed-Realtime 1.0 always. One with no provider entry yet is added to
// config.json when picked, as Settings > Model > Live video adds it (app LiveVideo.swift / LiveVideoPane.cs); its key
// comes from there or from the environment. One with no key is marked needs_key (its "realtime" kind), and the apps
// open Settings > Model on that service instead of switching (issue #246): a missing key is a named failure, so the run would end on it every time,
// with no hosted fallback (fallback.js).
import { agentSettings, livePlanner, saveAgentSettings } from "./settings.js";
import { keySource, providersOf, readRoot } from "../providers.js";
import { writeAtomic } from "../provider-keys.js";
import { DOUBAO_MODEL } from "./doubao.js";
import { reasoningLevels, reasoningLevel, CLAUDE_MODELS, CLAUDE_EFFORTS, DEFAULT_CLAUDE_EFFORT } from "./reasoning.js";
import { isLocal } from "../status.js";
import { isCloud, LIVE_PROVIDER } from "../account/index.js";

// Where a model runs, for the menu: cloud (the plan's hosted models), local (a server on this computer), key (an
// API key the user gave: an official API or a relay), live (a live video service).
// The live video services the menu offers whether or not config.json lists them yet, with their display names.
export const LIVE_SERVICES = [
  { name: "gemini-live", realtime: "gemini-live", model: "gemini-3.1-flash-live-preview", label: "Gemini Live", convention: "norm1000", stream: true },
  { name: "doubao-live", realtime: "doubao", model: DOUBAO_MODEL, label: "Doubao Seed-Realtime 1.0", convention: "norm1000", stream: true },
];
const liveLabel = (p) => p.name === LIVE_PROVIDER ? p.model : LIVE_SERVICES.find((x) => x.realtime === p.realtime)?.label;

export const sourceOf = (p) => p.realtime ? "live" : isCloud(p.name) ? "cloud" : isLocal(p) ? "local" : "key";

// A live video service the user runs on their own key, with no key anywhere (config, environment, saved, the app's).
// Its "realtime" kind (gemini-live, doubao) when it needs one, so the apps open Settings on that service.
const needsKey = (p) => !!p.realtime && !isCloud(p.name) && keySource(p) === "none";

export function deciderInfo(runs) {
  const s = agentSettings(runs.rt);
  const all = runs.rt.cfg.providers ?? [];
  const providers = all.map((x) => ({
    name: x.name, model: x.model, kind: x.realtime ? "streaming" : isLocal(x) ? "local" : "hosted", source: sourceOf(x),
    ...(x.realtime && { label: liveLabel(x) ?? x.model }), ...(needsKey(x) && { needs_key: x.realtime }), levels: reasoningLevels(x), level: reasoningLevel(x, s) ?? "",
    ...(!x.realtime && isLocal(x) && runs.reach?.usable?.(x) === false && { down: true }), // its model server does not answer (reach.js): the menu says so and opens Settings › Model
  }));
  // A live service with no entry yet: offered all the same (added when picked).
  for (const v of LIVE_SERVICES) {
    if (!all.some((p) => p.realtime === v.realtime)) providers.push({ name: v.name, model: v.model, kind: "streaming", source: "live", label: v.label, setup: false, ...(needsKey(v) && { needs_key: v.realtime }), levels: [], level: "" });
  }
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
  if (realtime === true || (realtime === undefined && provider !== undefined)) addLiveService(runs, provider);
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

// A live service picked before config.json lists it: its entry is added (file and memory), with no key in it, after
// the built-in preset when the file listed nothing, so it is never the only provider (issue #158).
function addLiveService(runs, name) {
  const v = LIVE_SERVICES.find((x) => x.name === name);
  const cfg = runs.rt.cfg;
  if (!v || (cfg.providers ?? []).some((p) => p.name === name)) return;
  const { label, ...entry } = v;
  cfg.providers = [...(cfg.providers ?? []), { ...entry, baseUrl: "" }];
  if (!cfg.file) return;
  const root = readRoot(cfg.file);
  root.providers = [...providersOf(root).filter((p) => p.name !== name), entry];
  writeAtomic(cfg.file, `${JSON.stringify(root, null, 2)}\n`, 0o644);
}

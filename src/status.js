// What /health reports about the two models in play, for the command bar's status capsules:
//   mcp    the vision model behind the MCP tools (observe, act), the last MCP client that connected,
//          and its token quota and use (vision/meter.js).
//   agent  who decides the command bar's tasks: the attached MCP agent (kind "mcp", agent/channel.js)
//          or the built-in planner on a local model, a hosted chat model, or a streaming (realtime) model.
import { agentSettings, livePlanner } from "./agent/settings.js";

const LOOPBACK = /^https?:\/\/(127\.\d+\.\d+\.\d+|localhost|\[::1\])(:\d+)?(\/|$)/i;

export const LIVE_NAMES = { "gemini-live": "Gemini Live", doubao: "Doubao Seed-Realtime 1.0" };

export const isLocal = (p) => !p.realtime && LOOPBACK.test(p.baseUrl ?? "");

// Last client that sent an MCP initialize, from the body of an /mcp request.
export function noteClient(state, body, resolved = null) {
  const msgs = Array.isArray(body) ? body : body ? [body] : [];
  const info = msgs.find((m) => m?.method === "initialize")?.params?.clientInfo;
  const name = resolved && resolved !== "unknown" ? resolved : info?.name;
  if (info?.name && name) state.lastClient = { name: String(name).slice(0, 60), at: new Date().toISOString() };
}

export function modelStatus(rt, state = {}, channel = null) {
  const p = rt.cfg.provider;
  const meter = rt.engine?.vision?.provider?.meter;
  const mcp = { provider: p.name, model: p.model, local: isLocal(p), client: state.lastClient ?? null,
    tokens: meter ? meter.snapshot(isLocal(p)) : { used: null, quota: { kind: isLocal(p) ? "unlimited" : "unknown" } } };
  let wanted = rt.cfg.agent?.provider ?? p.name;
  let settings = rt.cfg.agent ?? {};
  try { settings = agentSettings(rt); wanted = settings.provider ?? wanted; } catch { /* keep the startup config */ }
  // The planner a run would use (runs.js plannerName: live video, a pinned pick, the hosted model of an active plan,
  // the saved pick); without a RunManager, the hosted model wins over the saved pick.
  wanted = channel?.runs?.plannerName?.(settings) ?? livePlanner(settings, rt.cfg.providers) ?? rt.account?.hostedProvider?.(settings.provider) ?? wanted;
  if (channel?.delegates(settings)) return { mcp, agent: { provider: "mcp", model: channel.label(), kind: "mcp" } };
  const a = rt.cfg.providers?.find((x) => x.name === wanted) ?? p;
  const kind = a.realtime ? "streaming" : isLocal(a) ? "local" : "hosted";
  // A live planner on the user's own key reads as its service, "Gemini Live" (founder 2026-12-19) or "Doubao
  // Seed-Realtime 1.0" (its session model "1.3.0.0" means nothing to a user); the model id stays in Settings.
  // source: where it runs, as the Agent menu says it (decider.js sourceOf: cloud, local, key, live).
  const source = a.realtime ? "live" : a.name?.startsWith("openskydive-cloud") ? "cloud" : isLocal(a) ? "local" : "key";
  return { mcp, agent: { provider: a.name, model: LIVE_NAMES[a.realtime] ?? a.model, kind, source } };
}

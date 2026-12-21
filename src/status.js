// What /health reports about the two models in play, for the command bar's status capsules:
//   mcp    the vision model behind the MCP tools (observe, act), the last MCP client that connected,
//          and its token quota and use (vision/meter.js).
//   agent  who decides the command bar's tasks: the attached MCP agent (kind "mcp", agent/channel.js)
//          or the built-in planner on a local model, a hosted chat model, or a streaming (realtime) model.
import { agentSettings, livePlanner } from "./agent/settings.js";
import { plannerName, needsSignIn, HOSTED_DEFAULT_MODEL } from "./agent/planner-pick.js";
import { isCloud as isCloudName } from "./account/index.js";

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
  let settings = rt.cfg.agent ?? {};
  try { settings = agentSettings(rt); } catch { /* keep the startup config */ }
  // The planner a run would use (runs.js plannerName, planner-pick.js). Without a RunManager: live video, the hosted
  // model (a plan, or the free credits signed out), the saved pick, else the same pick a run would make.
  const saved = settings.provider ?? rt.cfg.agent?.provider;
  const wanted = channel?.runs?.plannerName?.(settings) ?? livePlanner(settings, rt.cfg.providers) ?? rt.account?.hostedProvider?.(settings.provider)
    ?? (rt.cfg.providers?.some((x) => x.name === saved) ? saved : plannerName(rt, settings));
  // Signed out on the hosted default with no free credits and no MCP agent: the capsule names the default and says it needs sign-in.
  if (needsSignIn(rt, wanted) && !channel?.attached?.()) return { mcp, agent: { provider: wanted, model: HOSTED_DEFAULT_MODEL, kind: "hosted", source: "cloud", sign_in: true } };
  const free = rt.account && !rt.account.token ? rt.account.free?.status?.() : null;
  if (channel?.delegates(settings)) return { mcp, agent: { provider: "mcp", model: channel.label(), kind: "mcp" } };
  const a = rt.cfg.providers?.find((x) => x.name === wanted) ?? p;
  const kind = a.realtime ? "streaming" : isLocal(a) ? "local" : "hosted";
  // A live planner on the user's own key reads as its service, "Gemini Live" (founder 2026-12-19) or "Doubao
  // Seed-Realtime 1.0" (its session model "1.3.0.0" means nothing to a user); the model id stays in Settings.
  // source: where it runs, as the Agent menu says it (decider.js sourceOf: cloud, local, key, live).
  const source = a.realtime ? "live" : a.name?.startsWith("openskydive-cloud") ? "cloud" : isLocal(a) ? "local" : "key";
  return { mcp, agent: { provider: a.name, model: LIVE_NAMES[a.realtime] ?? a.model, kind, source, ...(free && a.name === wanted && isCloudName(a.name) && { free_credits: free }) } };
}

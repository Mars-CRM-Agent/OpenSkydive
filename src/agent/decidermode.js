// Who decides the command bar's tasks, changed by talking (founder 2026-12-25: "切换到 MCP 模式，接 Claude Code" is
// OpenSkydive changing its own settings, never typing into another app). One path for the typed or spoken switch
// (switch.js) and for change_settings (appsettings.js): it saves through RunManager.setDecider, the same call the
// Agent menu makes (POST /agent/decider), and answers from the state read back, so it never says a switch happened
// that did not.
//   MCP (an agent named or "MCP 模式"): only once that agent is attached. Claude Code and Antigravity are started in the
//     background when they are not (agent-decider.js); with no agent attached the mode stays as it was, so the user is never locked out.
//   auto, built-in: at once. A built-in model by name (a planner, or a live video service such as Mars-Live).
//   Claude Code's model (opus, sonnet, haiku): saved, and a session the service started restarts on it now.
import { isClaude } from "./claude-decider.js";
import { autoPatch } from "./agent-decider.js";
import { CLAUDE_MODELS } from "./reasoning.js";

export const AGENTS = [
  { key: "claude", name: "Claude Code", re: /claude|克劳德|cloud code/i, login: "claude" },
  { key: "codex", name: "Codex", re: /codex/i },
  { key: "antigravity", name: "Antigravity", re: /antigravity|\bagy\b|反重力/i, login: "agy" },
];
const agentOf = (words) => AGENTS.find((a) => a.re.test(String(words ?? "")));
const bridgeOf = (bridges, a) => bridges.find((b) => (a.key === "claude" ? isClaude(b) : a.re.test(b.client ?? "")));
// The deciders the service can start itself (agent-decider.js), by agent key.
const starter = (runs, key) => ({ claude: runs.claude, antigravity: runs.antigravity })[key] ?? null;
const MODE = { auto: ["Auto", "自动"], mcp: ["MCP agent only", "只用 MCP 智能体"], local: ["Built-in planner", "内置规划器"] };

// The Claude Code model a word names: opus, sonnet or haiku ("opens 5.6" is how Opus 5.6 is often heard).
export function claudeModelOf(words) {
  const s = String(words ?? "").toLowerCase().replace(/\bopens?\b|欧帕斯|奥帕斯/g, "opus").replace(/十四行诗/g, "sonnet").replace(/俳句/g, "haiku");
  return CLAUDE_MODELS.find((m) => new RegExp(`\\b${m}\\b`).test(s)) ?? null;
}

// The built-in model a word names: a provider by its name, model or menu label, best (longest) match first.
export function providerOf(providers, words) {
  const s = String(words ?? "").toLowerCase().replace(/[\s_]+/g, "-");
  if (!s) return null;
  const keys = providers.flatMap((p) => [p.name, p.model, p.label].filter(Boolean).map((k) => [String(k).toLowerCase().replace(/[\s_]+/g, "-"), p]));
  keys.sort((a, b) => b[0].length - a[0].length);
  return (keys.find(([k]) => s === k) ?? keys.find(([k]) => k.length > 2 && (s.includes(k) || k.includes(s))))?.[1] ?? null;
}

const agentName = (b) => (isClaude(b) ? "Claude Code" : AGENTS.find((a) => a.re.test(b.client))?.name ?? b.client) + (b.model ? ` (${b.model})` : "");
const plannerName = (info) => { const p = info.providers.find((x) => x.name === info.provider); return p?.label ?? p?.model ?? info.provider ?? "?"; };

// Who decides now, in one sentence, from GET /agent/decider's state.
export function describe(info, zh) {
  const active = info.bridges.find((b) => b.active);
  const who = info.delegating && active ? agentName(active) : plannerName(info);
  const mode = MODE[info.decider]?.[zh ? 1 : 0] ?? info.decider;
  const extra = info.claude_model && info.delegating && active && isClaude(active) ? (zh ? `，Claude Code 模型 ${info.claude_model}` : `, Claude Code model ${info.claude_model}`) : "";
  return zh ? `现在是${mode}模式，由 ${who} 决策${extra}。` : `Mode: ${mode}; ${who} decides${extra}.`;
}

const missingText = (a, missing, zh, r = {}) => ({
  install: zh ? `${a.name} 还没安装，所以没切换。已打开设置的「已连接的智能体」，装好后再说一次。` : `${a.name} is not installed, so nothing changed. Settings › Connected Agents is open; ask again once it is installed.`,
  login: zh ? `${a.name} 还没登录，所以没切换。在终端运行 ${a.login ?? "claude"} 登录一次后再说一次。` : `${a.name} is not signed in, so nothing changed. Sign in once (run ${a.login ?? "claude"}), then ask again.`,
  network: r.relay
    ? (zh ? `${a.name} 连不上它设置的接口地址 ${r.host}，所以没切换。这个地址来自 ANTHROPIC_BASE_URL；中转站不能用了就改掉或删掉它，再说一次。` : `${a.name} cannot reach ${r.host}, the API address set in ANTHROPIC_BASE_URL, so nothing changed. If that relay no longer works, change or remove it, then ask again.`)
    : (zh ? `${a.name} 连不上 ${r.host}，所以没切换。检查网络或代理后再说一次。` : `${a.name} cannot reach ${r.host}, so nothing changed. Check the network or proxy, then ask again.`),
}[missing] ?? (zh ? `${a.name} 没有接上命令栏，所以没切换。` : `${a.name} is not connected to the command bar, so nothing changed.`));

// req: {decider?: auto|mcp|local|current, agent?: words naming an agent, model?: words naming a built-in model,
// claudeModel?: words naming a Claude Code model}. Resolves {ok, text}; never throws.
export async function applyDecider(runs, req = {}, zh = false) {
  try {
    const providers = runs.deciderInfo().providers;
    const patch = {};
    let agent = req.agent ? agentOf(req.agent) : null;
    if (req.agent && !agent) return { ok: false, text: zh ? `不认识「${req.agent}」这个智能体。` : `No agent called "${req.agent}".` };
    const cm = req.claudeModel ? claudeModelOf(req.claudeModel) : null;
    if (req.claudeModel && !cm) return { ok: false, text: zh ? `Claude Code 的模型只有 ${CLAUDE_MODELS.join("、")}。` : `Claude Code models: ${CLAUDE_MODELS.join(", ")}.` };
    if (cm) { patch.claude_model = cm; agent ??= AGENTS[0]; }
    if (req.model) {
      const p = providerOf(providers, req.model);
      if (!p) return { ok: false, text: zh ? `没有叫「${req.model}」的内置模型。` : `No built-in model called "${req.model}".` };
      Object.assign(patch, { decider: "local", provider: p.name }, p.kind === "streaming" && { realtime: true });
    } else if (req.decider === "local" || req.decider === "auto") patch.decider = req.decider;
    if (req.decider === "mcp" && !agent) {
      const any = runs.channel.attached();
      agent = any ? AGENTS.find((a) => bridgeOf([any], a)) ?? { key: "any", name: any.client, re: /./ } : AGENTS[0];
    }
    if (agent && !req.model) {
      let b = agent.key === "any" ? runs.channel.attached() : bridgeOf(runs.channel.bridges, agent);
      if (agent.key === "claude" && b && cm && runs.claude?.running() && runs.deciderInfo().claude_model !== cm) {
        runs.setDecider({ claude_model: cm }); // the session the service runs restarts on the new model
        const r = await runs.claude.restart();
        b = r.bridge ?? null;
      }
      const svc = starter(runs, agent.key);
      if (!b && svc) {
        const r = await svc.ensure();
        b = r.bridge ?? null;
        if (!b) {
          if (r.missing === "install") await runs.openSettings?.("agents").catch(() => {});
          return { ok: false, text: r.missing ? missingText(agent, r.missing, zh, r) : `${missingText(agent, "", zh)}${r.error ? ` (${r.error})` : ""}` };
        }
      }
      if (!b) return { ok: false, text: missingText(agent, "", zh) };
      Object.assign(patch, { decider: "mcp", bridge_id: b.id });
      if (runs.deciderInfo().realtime) patch.realtime = false; // live video plans by itself: it goes off so the agent decides
      if (svc) patch.auto = agent.key;
    }
    const { auto, ...body } = patch;
    if (Object.keys(body).length) runs.setDecider(body);
    if (auto) runs.saveAgent?.(autoPatch(auto));
    const info = runs.deciderInfo();
    const now = describe(info, zh);
    if (body.decider === "mcp" && !(info.decider === "mcp" && info.delegating)) return { ok: false, text: (zh ? "没切换成功。" : "The switch did not take. ") + now };
    if (body.decider && body.decider !== "mcp" && info.decider !== body.decider) return { ok: false, text: (zh ? "没切换成功。" : "The switch did not take. ") + now };
    if (!Object.keys(body).length) return { ok: true, text: now };
    return { ok: true, text: (zh ? "已切换。" : "Switched. ") + now };
  } catch (e) {
    return { ok: false, text: (zh ? "没切换：" : "Not switched: ") + e.message };
  }
}

// Words about who decides ("MCP 模式", "决策", "内置规划器") are about OpenSkydive itself: a click, typing or a key press in an
// app the words do not name is refused (founder 2026-12-25: the live model typed "/mcp" into the front app 4 times).
const ABOUT_DECIDER = /\bmcp\b|决策|決策|规划器|規劃器|内置模型|內建模型|\b(decider|planner)\b/i;
const namesApp = (words, app) => String(app ?? "").toLowerCase().split(/[.\s/\\-]+/).filter((t) => t.length > 2 && !/^(com|app|org|net|exe|www)$/.test(t)).some((t) => words.includes(t));
const inOwnApp = (messages, args = {}) => {
  const words = messages.map((m) => String(m.content ?? "")).join("\n").toLowerCase();
  return !ABOUT_DECIDER.test(words) || namesApp(words, args.app);
};
const SELF = "this request changes OpenSkydive itself (who decides, its MCP mode or model): call change_settings, never type or click in another app for it";
export const SELF_GUARDS = Object.fromEntries(["click", "type_text", "press_key", "scroll", "drag"].map((n) => [n, [inOwnApp, SELF]]));

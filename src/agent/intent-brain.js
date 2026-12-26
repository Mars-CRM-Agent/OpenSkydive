// The chat model that judges voice takes (RunManager.intent, intent.js). It was only the memory provider or the
// planner the settings name, so with live video picked in Settings (a streaming planner) there was none, while the
// voice runs went on with the chat model of the run they continued (steer passes run.provider): on 2026-12-25 every
// take of a recording ran unjudged as a new task (logged "by fallback 0ms (no model to check with)", 25 times in two
// stretches). Now the first usable chat model of: agent.memoryProvider, the planner, the provider of the run in
// progress or just finished (the one the take would continue), the model used before live video (beforeLive), and
// the model the user set up themselves, then the hosted chat model of the account. Never a streaming one, never a local one whose server does not answer.
import { ChatBrain } from "./chat.js";
import { plannerConfig } from "./settings.js";
import { ownPlanner } from "./planner-pick.js";

/** The provider that judges takes, or null when none can. `settings`: agentSettings(rt). */
export function intentProvider(runs, settings = {}) {
  const { rt } = runs;
  const providers = rt.cfg.providers ?? [];
  let planner = null;
  try { planner = runs.provider(undefined, settings)?.name ?? null; } catch (e) { rt.log?.(`agent: intent check has no planner: ${e.message}`); }
  const names = [settings.memoryProvider, planner, runs.active?.provider, settings.beforeLive, ownPlanner(rt.cfg, settings, runs.reach), rt.account?.hostedProvider?.()];
  for (const name of names) {
    const p = name && providers.find((x) => x.name === name);
    if (p && !p.realtime && runs.reach.usable(p)) return p;
  }
  return null;
}

/** A ChatBrain for the check: reasoning off, temperature 0 (the same take gets the same verdict), a short reply. */
export function intentBrain(runs, settings, { rewrite = false } = {}) {
  const p = intentProvider(runs, settings);
  if (!p) return null;
  const cfg = plannerConfig(p, { reasoning: "off" });
  const extra = { ...(cfg.agentExtraBody ?? cfg.extraBody ?? {}), temperature: 0 };
  return new ChatBrain({ ...cfg, agentExtraBody: extra, agentMaxTokens: rewrite ? 1024 : 256, timeoutMs: 10000 });
}

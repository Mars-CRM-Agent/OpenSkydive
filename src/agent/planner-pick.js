// Which planner decides a command-bar task when the run names none (founder 2026-12-21, docs/account.md
// "Default model"): the product default is the hosted Mars-2.0 Flare. Signed out it runs on the install's 200 free
// credits (account/free.js); once they are spent, or none could be had, the task asks for sign-in. In order:
//   1. live video on the user's own key (Settings > Model > Live video), signed in or not; then a model pinned in
//      the command bar (agent.plannerPinned, decider.js);
//   2. signed in with a plan and "Use the hosted model" on: the hosted model the user picked, else the default
//      (a saved local pick does not override it, founder 2026-12-18);
//   3. signed out: a hosted model the user picked in the Agent menu, while free credits are left;
//   4. a model the user set up: a pick in the Agent menu or Model settings (agent.provider), an active
//      provider that is not the built-in Qwen4 preset (their own key, Ollama, a relay, an edited preset,
//      OPENSKYDIVE_PROVIDER), or the preset itself while its server answers (they installed and run it);
//   5. signed out: the hosted default on the free credits, else the hosted default as a name only, so the run
//      asks for sign-in (code no_model, delegate.js noAgent); signed in without a hosted model: the configured provider.
// A model pick (steps 1 and 4) that is no longer set up (ready.js: its key gone, its local server not answering) is passed
// over, so the next step decides; the pick stays saved and wins again once it is back (founder 2026-12-31). Passing
// over never turns "Use the hosted model" back on: a user who chose their own model is not moved onto paid credits.
import { CLOUD_PROVIDER, isCloud } from "../account/index.js";
import { DEFAULT_PROVIDER } from "../config.js";
import { livePlanner } from "./settings.js";
import { ready } from "./ready.js";

// The hosted default's product name, shown before sign-in; signed in, the server's gateway names it.
export const HOSTED_DEFAULT_MODEL = "Mars-2.0 Flare";

// The built-in local preset exactly as shipped (name, server and model), which the apps write into a fresh
// config: being there is not a choice. Any edit to it makes it the user's own.
export const isPreset = (p) => !!p && p.name === DEFAULT_PROVIDER.name && p.baseUrl === DEFAULT_PROVIDER.baseUrl && p.model === DEFAULT_PROVIDER.model;

// The planner the user set up themselves (step 3), or undefined.
export function ownPlanner(cfg, settings = {}, reach) {
  const known = (n) => n && !isCloud(n) && cfg.providers?.some((x) => x.name === n && !x.realtime && ready(x, reach)) ? n : undefined;
  const picked = known(settings.provider) ?? known(cfg.agent?.provider);
  if (picked) return picked;
  const p = cfg.provider;
  if (!p || isCloud(p.name) || p.realtime) return undefined;
  if (!isPreset(p) || cfg.explicitProvider) return p.name;
  reach?.refresh?.(p);
  return reach?.known?.(p) === true ? p.name : undefined;
}

// True while the planner is the hosted default as a name only (signed out, no free credits left): the task needs sign-in.
export const needsSignIn = (rt, name) => name === CLOUD_PROVIDER && !!rt.account && !rt.account.token && !rt.cfg.providers?.some((p) => p.name === name);

export function plannerName(rt, settings = {}, reach) {
  const { cfg, account } = rt;
  const live = livePlanner(settings, cfg.providers);
  if (live) return live;
  // A model picked in the command bar wins over the hosted default and the free credits (decider.js plannerPinned).
  if (settings.plannerPinned && cfg.providers?.some((x) => x.name === settings.provider && !x.realtime && ready(x, reach))) return settings.provider;
  if (account?.token) return account.hostedProvider?.(settings.provider) ?? ownPlanner(cfg, settings, reach) ?? cfg.provider.name;
  const pick = settings.provider ?? cfg.agent?.provider;
  const hostedPick = isCloud(pick) ? account?.hostedProvider?.(pick) : null;
  return hostedPick ?? ownPlanner(cfg, settings, reach) ?? account?.hostedProvider?.() ?? (account ? CLOUD_PROVIDER : cfg.provider.name);
}

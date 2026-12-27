// Why nothing can decide a command-bar task (DelegateRun.noAgent): no MCP agent took it and the built-in
// planner has no usable model. Returns the final event's code and its English sentence; the apps show each
// code in the UI language (AgentClient.swift, AgentClient.cs).
//   free_used  signed out, the install's free credits spent (account/free.js)
//   no_model   signed out: sign in for the hosted default, or add a model (issue #10)
//   no_plan    signed in without a running trial or plan (docs/account.md)
//   hosted_off signed in, "Use the hosted model" off, "auto" moved the task here only because the local
//              planner model is not running (issue #332): pick a Mars model in the Agent menu
//   no_agent   anything else, e.g. "MCP only" with no agent attached
import { FREE_USED_TEXT } from "../account/free.js";
import { agentSettings } from "./settings.js";

export function noDecider(rt, runs) {
  const account = rt.account;
  if (!account?.token) {
    if (account?.free?.credits?.()) return { code: "free_used", text: FREE_USED_TEXT };
    return { code: "no_model", text: "Sign in to use the default model, Mars-2.0 Flare: new accounts get free credits. Or add your own model under Settings > Model." };
  }
  const gap = account.hostedGap?.();
  if (gap === "no_plan") {
    return { code: "no_plan", text: "Your account has no active plan, so the hosted model is off. Choose a plan under Settings > Account, or add a model under Settings > Model." };
  }
  if (gap === "off" && localPlannerDown(rt, runs)) {
    return { code: "hosted_off", text: "The hosted model is off and the local model is not running. Pick a Mars model in the Agent menu." };
  }
  return { code: "no_agent", text: "No agent is connected to the command bar. Connect one over MCP (for Claude Code: `openskydive claude`; other agents: docs/clients), or pick a planner model in the Agent menu." };
}

// "auto" delegated the task because the built-in planner's local model does not answer (channel.js delegates);
// "MCP only" delegates whatever the planner, so its missing agent stays no_agent.
function localPlannerDown(rt, runs) {
  let settings = {};
  try { settings = agentSettings(rt); } catch { /* a runtime without a config file: defaults */ }
  if ((settings.decider ?? "auto") !== "auto") return false;
  return runs?.plannerUsable?.(settings) === false;
}

// ActionResult contract shared across the plan engine, MCP tools, macOS helper and Windows helper.
// Every executed step reports one of five effects plus optional route, evidence and hint so callers
// and planners can distinguish confirmed changes from unverifiable posts, partial landings, no-ops
// and refusals without parsing free-form notes.

export const EFFECTS = Object.freeze(["confirmed", "partial", "unverifiable", "suspected_noop", "refused"]);
const EFFECT_SET = new Set(EFFECTS);

export function actionResult({ effect, route, evidence, hint } = {}) {
  const out = { effect: EFFECT_SET.has(effect) ? effect : "unverifiable" };
  if (route) out.route = String(route);
  if (evidence) out.evidence = String(evidence);
  if (hint) out.hint = String(hint);
  return out;
}

// Normalize a native helper reply into an ActionResult (compatible with helpers that return only
// legacy fields such as `route`, `verified`, `focusTaken`, `covered`, `chose`, `items`).
export function fromHelperReply(op, r = {}) {
  const route = r?.route ?? (r?.focusTaken ? "brief-focus" : undefined);
  if (EFFECT_SET.has(r?.effect)) {
    return actionResult({ effect: r.effect, route, evidence: r.evidence, hint: r.hint });
  }
  if (r?.covered) {
    return actionResult({
      effect: "suspected_noop",
      route,
      evidence: String(r.covered),
      hint: "target point was covered by another window; verify with observe or uncover the window",
    });
  }
  if (r?.verified === true) {
    return actionResult({ effect: "confirmed", route, evidence: "ax readback matched" });
  }
  if (r?.chose) {
    return actionResult({ effect: "confirmed", route: route ?? "ax", evidence: `chose ${JSON.stringify(r.chose)}` });
  }
  if (Array.isArray(r?.items)) {
    return actionResult({ effect: "confirmed", route: route ?? "ax", evidence: `listed ${r.items.length} menu item(s)` });
  }
  if (op === "key") {
    return actionResult({
      effect: "unverifiable",
      route,
      hint: "keys have no readback; verify with a wait or observe",
    });
  }
  return actionResult({ effect: "unverifiable", route });
}

// Classify a succeeded step from its step object, note and optional executor ActionResult.
export function resultForStep(step, note, execResult) {
  if (step.wait) return actionResult({ effect: "confirmed", route: "wait", evidence: note });
  if (execResult && EFFECT_SET.has(execResult.effect)) return execResult;
  if ("quit" in step) {
    const running = typeof note === "string" && /still running/i.test(note);
    return actionResult({
      effect: running ? "partial" : "confirmed",
      route: "quit",
      evidence: note,
      ...(running && { hint: "app may have a confirmation dialog open; observe it" }),
    });
  }
  if ("draw" in step) return actionResult({ effect: "confirmed", route: "front-mouse", evidence: note });
  if ("fill" in step || "write" in step || "chart" in step || "note" in step || "icon" in step) {
    return actionResult({ effect: "confirmed", route: "excel-script", evidence: note });
  }
  if ("shift" in step || "jianying" in step) {
    return actionResult({ effect: "confirmed", route: "closed-loop", evidence: note });
  }
  if ("locate_click" in step) {
    return actionResult({ effect: "unverifiable", route: execResult?.route ?? "vision", evidence: note });
  }
  return actionResult({ effect: "unverifiable", route: execResult?.route });
}

// Classify a failed step from its error message.
export function resultForError(err, { refused = false, aborted = false } = {}) {
  const msg = String(err?.message ?? err ?? "");
  if (refused || /\b(needs-focus|permission|screen-locked|high-risk|refused|not opened)\b/i.test(msg)) {
    return actionResult({ effect: "refused", evidence: msg, hint: hintForError(msg) });
  }
  if (aborted || /interrupted after |partial\/corrupted|landed partial/i.test(msg)) {
    return actionResult({ effect: "partial", evidence: msg, hint: "observe the app before retrying so partial input is not duplicated" });
  }
  if (/nothing changed|did not accept|not met in \d+ ms|no change/i.test(msg)) {
    return actionResult({ effect: "suspected_noop", evidence: msg, hint: hintForError(msg) });
  }
  return actionResult({ effect: "unverifiable", evidence: msg });
}

function hintForError(msg) {
  if (/needs-focus/i.test(msg)) return "target requires foreground focus or an accessible control";
  if (/permission/i.test(msg)) return "grant the required OS permission in OpenSkydive onboarding/settings";
  if (/screen-locked/i.test(msg)) return "unlock the desktop session before acting";
  if (/nothing changed/i.test(msg)) return "check that the intended tool or control is active via observe";
  if (/not met in \d+ ms/i.test(msg)) return "observe the app to inspect current state before retrying";
  return undefined;
}

// Roll up per-step effects into one plan-level effect.
export function summarizeEffects(events = []) {
  if (!events.length) return "confirmed";
  const effects = events.map((e) => e.effect).filter(Boolean);
  if (effects.includes("refused")) return "refused";
  if (effects.includes("partial")) return "partial";
  if (effects.includes("suspected_noop")) return "suspected_noop";
  if (effects.includes("confirmed")) return "confirmed";
  return "unverifiable";
}

// A step's note as the planner reads it (agent/loop.js). The note alone said "pressed" for a delete
// chord that did nothing and for one that chose "删除1张照片" alike (2026-12-21), so a menu item the
// helper chose, and a step it saw have no effect, are named after the note.
export function stepNote(e) {
  if (e?.effect === "suspected_noop" && e.evidence) return `${e.note}, but it had no effect: ${e.evidence}${e.hint ? ` (${e.hint})` : ""}`;
  if (e?.effect === "confirmed" && /^chose the menu item/.test(e.evidence ?? "")) return `${e.note}: ${e.evidence}`;
  return e?.note;
}

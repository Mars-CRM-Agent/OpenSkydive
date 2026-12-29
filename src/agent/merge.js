// Merged steps (on by default; off with config agent.mergeSteps: false or OPENSKYDIVE_MERGE_STEPS=0): fewer model turns
// per task. A request offering a native tool tells the planner to send every step it can already fully specify in one turn, and gets
// combined actions that do in one call what took a call and a look each: textedit save_path + open_with,
// files rename_all, quicktime find_color (native-tools/). Calls of one turn already run in order per app.
// A batch stops early, so the model looks again before going on:
//   - after a step that failed, or whose result says it may not have landed (suspected no-op, partial);
//   - after a step on an app whose screen then shows a sheet, dialog or alert, or another front window;
//   - before a step that sends, pays, buys, deletes, publishes, quits or asks for confirmation, unless it is the first
//     call of its turn: such a step is never merged behind others and keeps every confirmation it has.
import { isNativeTool } from "./native-tools/index.js";

export const mergeStepsOn = (settings, env = process.env) => (env.OPENSKYDIVE_MERGE_STEPS ? env.OPENSKYDIVE_MERGE_STEPS !== "0" : settings?.mergeSteps !== false);

const HINTS = { textedit: "textedit save_path with open_with opens the saved file in an app", files: "files rename_all renames a whole folder from a pattern", quicktime: "quicktime find_color jumps to the first frame of a colour" };
// The merge note for a request offering these tools, or "" when none is a native tool (nothing to merge safely).
// hand_to_user goes in every request and does no app step, so it alone never brings the note.
const NOT_STEPS = new Set(["hand_to_user"]);
export function mergeNote(tools) {
  const names = tools.map((t) => t.function?.name);
  if (!names.some((n) => isNativeTool(n) && !NOT_STEPS.has(n))) return "";
  const hints = names.filter((n) => HINTS[n]).map((n) => HINTS[n]);
  return "\n\nCall steps whose arguments you already know in one turn, in order; the turn stops at a failed step or a screen change. " +
    (hints.length ? `One call can do several steps: ${hints.join("; ")}. ` : "") + "A step that sends, pays, buys, deletes, quits or confirms goes in a turn of its own.";
}

// Extra properties and actions of the combined calls, merged into the native tool schemas.
const COMBINED = {
  textedit: { props: { open_with: { type: "string", description: "With save_path: an app to open the saved file in as well, in the background (for an HTML page, \"Safari\")" } } },
  files: { actions: ["rename_all"], props: {
    pattern: { type: "string", description: "For rename_all: new name with {n} for the number, such as trip-{n}; every file in path is renamed in name order" },
    start: { type: "integer", description: "For rename_all: the first number (default 1)" },
    keep_extension: { type: "boolean", description: "For rename_all: keep each file's extension (default true)" },
  } },
  quicktime: { actions: ["find_color"], props: { color: { type: "string", enum: ["red", "green", "blue", "yellow", "white", "black"], description: "For find_color: jump to the first frame that is mostly this colour, paused" } } },
};

export function withCombined(tools) {
  return tools.map((t) => {
    const c = COMBINED[t.function?.name];
    if (!c) return t;
    const p = t.function.parameters;
    const action = p.properties.action && c.actions ? { action: { ...p.properties.action, enum: [...p.properties.action.enum, ...c.actions] } } : {};
    return { ...t, function: { ...t.function, parameters: { ...p, properties: { ...p.properties, ...action, ...c.props } } } };
  });
}

const SENSITIVE = /\b(send|pay|purchase|buy|order|checkout|delete|remove|trash|erase|discard|confirm|submit|publish|post|tweet|share|sign out|log out)\b|发送|付款|支付|购买|下单|删除|移除|清空|确认|提交|发布|发表|分享|退出登录/i;
const argsOf = (call) => { try { return JSON.parse(call.function.arguments || "{}"); } catch { return {}; } };

// The accessibility line of element `i` in an app state, or "".
const lineOf = (state, i) => (state ?? "").split("\n").find((l) => new RegExp(`^\\s*${i}\\s`).test(l)) ?? "";

// Whether a call must not run behind other calls of its turn. latest: app -> newest AX state the run read.
export function sensitive(name, args, latest = new Map()) {
  if (name === "quit_app" || name === "activate_app") return true;
  if (name === "shortcuts" && args.action === "run") return true;
  if (isNativeTool(name)) return false;
  const state = latest.get(args.app);
  const said = [args.text, args.key, args.keys, args.option, args.description].flat().filter(Boolean).join(" ");
  const targets = [args.element].flat().filter((v) => v != null).map((i) => lineOf(state, i)).join(" ");
  return SENSITIVE.test(`${said} ${targets}`) || (/^(return|enter)$/i.test(String(args.key ?? "")) && /mail|message|wechat|slack|teams|discord/i.test(String(args.app)));
}

// Lines of an AX state that show a window-level change: a sheet, dialog or alert, or the first window.
const popup = (state) => /\b(sheet|dialog|alert)\b/i.test(state ?? "");
const frontWindow = (state) => (state ?? "").split("\n").find((l) => /\bwindow\b/i.test(l))?.replace(/^\s*\d+\s+/, "").trim() ?? "";

// Why the rest of a turn stops after this result, or null to go on. before: the app's state before the step.
export function stopAfter(out, before) {
  const text = out?.text ?? "";
  if (/^(error|failed|cancelled)/.test(text)) return "an earlier step of this turn failed";
  if (/suspected_noop|partial/.test(JSON.stringify(out?.failed ?? "")) || /\bsuspected_noop\b|\bpartial\b/.test(text)) return "an earlier step of this turn may not have landed";
  if (out?.state && popup(out.state) && !popup(before)) return "a sheet, dialog or alert appeared after an earlier step of this turn";
  if (out?.state && before && frontWindow(out.state) && frontWindow(before) && frontWindow(out.state) !== frontWindow(before)) return "the front window changed after an earlier step of this turn";
  return null;
}

// Wrap run.exec: per turn (one AbortSignal each), a stop reason cancels the calls still to run, and a
// sensitive call runs only as the first call of its turn.
export function guardTurns(run) {
  const exec = run.exec.bind(run);
  const turns = new WeakMap();
  run.exec = async (call, signal, slot = 0, skipState = null) => {
    const turn = turns.get(signal) ?? { n: 0, stop: null };
    turns.set(signal, turn);
    const name = call.function.name, args = argsOf(call);
    const first = turn.n++ === 0;
    if (turn.stop) return { call, text: `cancelled: ${turn.stop}; observe the app and plan the rest again` };
    if (!first && sensitive(name, args, run.latest)) { turn.stop = `"${name}" needs a turn of its own`; return { call, text: "cancelled: this step sends, pays, deletes, publishes, quits or asks for confirmation, so it never runs behind other steps; check the screen, then call it again by itself" }; }
    const before = args.app ? run.latest.get(args.app) : null;
    const out = await exec(call, signal, slot, skipState);
    turn.stop = stopAfter(out, before);
    return out;
  };
}

// place_bar: the deciders' way to lock, unlock, move and reset OpenSkydive's own command bar in place, as the
// "Lock position" switch and "Reset to center" button in Settings do. The apps apply it from openskydive://set
// (SettingsLink.swift, SettingsLink.cs), like change_settings, and keep the bar inside its screen (BarSpot).
// Every planner is offered the tool on every run and reads its description to tell this bar from another
// app's window: no word list decides (issue #147). It also names what the user's words are about (target), so
// a small model that reaches for the tool on "center this window" is told no instead of moving the bar.
import { platform } from "../platform/index.js";

/** Places on the bar's screen; default is where a bar the user never moved opens (top centre). */
export const PLACES = ["default", "top_left", "top", "top_right", "left", "middle", "right", "bottom_left", "bottom", "bottom_right"];
export const NUDGES = ["up", "down", "left", "right"];
export const NUDGE_MAX = 10;
export const TARGETS = ["command_bar", "app_window", "screen", "content"];

export const PLACE_HELP = "Move, lock or unlock OpenSkydive's own command bar (悬浮条, 命令栏, 胶囊, 输入框, this bar) in place, without opening Settings or touching the screen. " +
  "lock true keeps the bar where it is, so dragging no longer moves it (锁定当前位置, 别让它乱动); lock false lets it be dragged again. " +
  "to puts it at a place on its screen; default is its usual top centre place, for 重置居中, 居中 or 放回原位; middle is the middle of the screen. " +
  "nudge moves it a little (往下一点). The lock stays as it is unless you give lock. " +
  "Use it when the user asks this of the bar, or names nothing at all. A window, an app, the screen, a title or a picture is not the bar: never use it for those.";

export const PLACE_PROPERTIES = {
  target: { type: "string", enum: TARGETS, description: "what the user's own words ask to lock or move: command_bar for this bar or when they name nothing (锁定位置, reset to center); " +
    "app_window for any window (这个窗口, this window), screen for the screen itself (锁定屏幕, lock the screen), content for a title, text or picture (把标题居中, centre the title)" },
  lock: { type: "boolean", description: "true locks the bar's position, false unlocks it; unlocking or unpinning leaves the bar where it is, so send lock alone" },
  to: { type: "string", enum: PLACES, description: "where to put the bar; left and right keep its height on the screen" },
  nudge: { type: "string", enum: NUDGES, description: "move the bar a little this way; not with to" },
  steps: { type: "integer", description: `how far to nudge: 1 for a bit (一点), 3 for a lot (1-${NUDGE_MAX})` },
};

// Tool arguments -> {to?, nudge?, steps?, lock?}, or {error} for the model.
export function placeChange(a = {}) {
  const has = (k) => a[k] !== undefined && a[k] !== null;
  if (a.target !== "command_bar") {
    return { error: TARGETS.includes(a.target) ? "nothing was moved or locked: place_bar only does this to OpenSkydive's own command bar, and the user means something else. Do what they asked with the other tools, or say you cannot"
      : `target must be one of ${TARGETS.join(", ")}` };
  }
  if (!has("lock") && !has("to") && !has("nudge")) return { error: "give lock, to or nudge" };
  if (has("lock") && typeof a.lock !== "boolean") return { error: "lock must be true or false" };
  if (has("to") && has("nudge")) return { error: "give to or nudge, not both" };
  if (has("to") && !PLACES.includes(a.to)) return { error: `to must be one of ${PLACES.join(", ")}` };
  if (has("nudge") && !NUDGES.includes(a.nudge)) return { error: `nudge must be one of ${NUDGES.join(", ")}` };
  const steps = a.steps ?? 1;
  if (has("nudge") && !(Number.isInteger(steps) && steps >= 1 && steps <= NUDGE_MAX)) return { error: `steps must be an integer from 1 to ${NUDGE_MAX}` };
  return { ...(has("to") && { to: a.to }), ...(has("nudge") && { nudge: a.nudge, steps }), ...(has("lock") && { lock: a.lock }) };
}

// The apps take the parts in order: a lock comes after the move (it locks the new place), an unlock before it.
export function placeLink(c) {
  const q = new URLSearchParams();
  if (c.lock === false) q.set("barLocked", "false");
  if (c.to) q.set("barPlace", c.to);
  if (c.nudge) q.set("barNudge", `${c.nudge}:${c.steps}`);
  if (c.lock) q.set("barLocked", "true");
  return `openskydive://set?${q}`;
}

const WHERE = { default: "back at its usual top centre place", middle: "in the middle of the screen", left: "at the left edge", right: "at the right edge" };
export function placeNote(c) {
  const said = [];
  if (c.to) said.push(`the command bar is ${WHERE[c.to] ?? `at the ${c.to.replace("_", " ")} of the screen`}`);
  if (c.nudge) said.push(`the command bar moved ${c.nudge} by ${c.steps === 1 ? "one step" : `${c.steps} steps`} (it stops at the screen's edge)`);
  if (c.lock === true) said.push("its position is locked: dragging does not move it, clicking, typing and talking work as before");
  if (c.lock === false) said.push("its position is unlocked: it can be dragged again");
  if (c.lock === undefined) said.push("a locked bar stays locked");
  return `ok: ${said.join("; ")}. This is done: confirm it in one short sentence, in the language of the user's last message (English words: answer in English), without observing anything`;
}

// Runs the tool: the result text for the model; throws when the app cannot be reached.
export async function placeBar(args, open = platform.openAppLink) {
  const c = placeChange(args);
  if (c.error) return `error: ${c.error}`;
  await open(placeLink(c));
  return placeNote(c);
}

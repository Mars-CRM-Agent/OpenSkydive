// forward_points: the command bar's planners (agent/loop.js, the channel decider, delegate.js) send
// the user's point shots to an Orca bot or the vision model. Shared so every planner reads one rule.
export const FORWARD_POINTS_HELP = "Send the point shots of this request (the '[Point shots: ...]' line: screenshots with numbered red rings where the user pointed, " +
  "plus their words). Targets: orca = an Orca bot's chat (to = the bot's name as the user said it); terminal = an Orca terminal (to = its title); " +
  "model = the model reads them and its answer comes back; app = the visible way: the named desktop app (ChatGPT, Claude, Antigravity, Orca) comes to the front " +
  "and the images and words are pasted into its input box, not sent. Choose by the user's words and the line's forward mode: background = orca/terminal/model, " +
  "app only when the user names a desktop app or says paste (贴到, 粘贴); paste = app whenever the user names an app. " +
  "Only when the user asked to send, forward, share or paste them (发给, 转发, 贴到, send to); message is a short line saying what the user wants done.";

export const FORWARD_POINTS_PROPERTIES = {
  target: { type: "string", enum: ["orca", "terminal", "model", "app"], description: "orca (default), terminal, model or app" },
  to: { type: "string", description: "The Orca bot's name, the Orca terminal's title, or the app's name; omit for the one set in OpenSkydive's config" },
  message: { type: "string", description: "What the user wants done with the shots, in their words" },
  batch: { type: "string", description: "Batch from the '[Point shots: ...]' line; omit for the newest" },
};

// Offered once the request carries point shots or asks to send something on.
const SEND = /转发|发给|发到|发送|发进|传给|传到|交给|發給|發到|轉發|傳給|傳到|贴到|贴进|粘贴|貼到|貼上|\b(forward|send|share|paste)\b/i;
// The user asks to send something on ("把这个发给 QA", "paste it into Claude").
export const asksToSend = (text) => SEND.test(String(text ?? ""));
export const wantsForward = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" &&
  (m.content.includes("[Point shots:") || SEND.test(m.content)));

export { markScreen } from "./mark.js";

// A steer into a running run (a voice take while it works) may bring point shots or a newer pointer: the run
// points at them from then on, so mark_screen and forward_points see the newest spot.
export const pointedContext = (old, c) => (c?.point?.batch || c?.pointer
  ? { ...old, ...(c.point?.batch && { point: c.point }), ...(c.pointer && { pointer: c.pointer }) } : old);

// Runs forward_points on rt.points; returns the text the planner reads.
export async function forwardPoints(points, args = {}) {
  if (!points) return "error: point shots are not available here";
  try {
    const r = await points.forward({ batch: args.batch, target: args.target, to: args.to, message: args.message });
    const where = r.target === "orca" ? `Orca ${r.to}${r.chat && r.chat !== "home" ? ` (${r.chat} chat)` : ""}` : r.target === "terminal" ? `Orca terminal ${r.to}` : r.target === "app" ? `the input box of ${r.to}` : `model ${r.to}`;
    return `ok: sent point batch ${r.batch} to ${where}${r.reply ? `. ${r.target === "model" ? "Its answer" : "Done"}: ${r.reply.slice(0, 800)}` : ""}`;
  } catch (e) {
    return `error: ${e.message}`;
  }
}
export { markOut } from "./mark.js";
export { boardFirst } from "./board-run.js";

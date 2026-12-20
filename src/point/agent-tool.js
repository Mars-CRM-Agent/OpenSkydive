// forward_points: the command bar's planners (agent/loop.js, the channel decider, delegate.js) send
// the user's point shots to an Orca bot or the vision model. Shared so every planner reads one rule.
export const FORWARD_POINTS_HELP = "Send the point shots of this request (the '[Point shots: ...]' line: screenshots with numbered red rings where the user pointed, " +
  "plus their words) to an Orca bot (target orca; to = the bot's name as the user said it) or to the vision model (target model; its answer comes back). " +
  "Only when the user asked to send, forward or share them (发给, 转发, send to); message is a short line saying what the user wants done.";

export const FORWARD_POINTS_PROPERTIES = {
  target: { type: "string", enum: ["orca", "model"], description: "orca (default) or model" },
  to: { type: "string", description: "The Orca bot's name; omit to use the one set in OpenSkydive's config" },
  message: { type: "string", description: "What the user wants done with the shots, in their words" },
  batch: { type: "string", description: "Batch from the '[Point shots: ...]' line; omit for the newest" },
};

// Offered once the request carries point shots or asks to send something on.
const SEND = /转发|发给|发送|發給|轉發|\b(forward|send|share)\b/i;
export const wantsForward = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" &&
  (m.content.includes("[Point shots:") || SEND.test(m.content)));

// Runs forward_points on rt.points; returns the text the planner reads.
export async function forwardPoints(points, args = {}) {
  if (!points) return "error: point shots are not available here";
  try {
    const r = await points.forward({ batch: args.batch, target: args.target, to: args.to, message: args.message });
    const where = r.target === "orca" ? `Orca ${r.to}${r.chat && r.chat !== "home" ? ` (${r.chat} chat)` : ""}` : `model ${r.to}`;
    return `ok: sent point batch ${r.batch} to ${where}${r.reply ? `. ${r.target === "model" ? "Its answer" : "Orca said"}: ${r.reply.slice(0, 800)}` : ""}`;
  } catch (e) {
    return `error: ${e.message}`;
  }
}

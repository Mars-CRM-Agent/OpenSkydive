// Point shots as discovery actions (docs/point-shots.md): an agent takes a shot of what the user points
// at, lists the batches kept on disk and forwards one to an Orca bot or terminal, the model, or an app's input box.
// Handled by src/point/ through src/discovery/index.js (kind "point").
export const POINT_DOMAIN = {
  app: "point",
  name: "Point shots",
  aliases: ["point", "pointer", "screenshot", "annotate", "mark", "this", "here", "指点", "截图", "圈出", "批注", "这个", "这里", "转发", "orca", "bot"],
  description: "Screenshots of what the user points at: the display under the pointer with a numbered red ring and the words said, kept in a local folder, forwarded to an Orca bot or terminal, the model, or pasted into an app's input box.",
};

const op = (o) => ({ app: "point", platform: "all", requiresApp: false, kind: "point", ...o });
const BATCH = { type: "string", maxLength: 80, description: "Batch folder name from point.capture or point.list (default: the newest batch)" };

export const POINT_ACTIONS = [
  op({
    id: "point.capture", concurrency: "read_only", op: "capture",
    keywords: ["capture", "screenshot", "shot", "pointer", "mark", "circle", "this", "here", "long", "scrolling", "截图", "圈出", "这个", "这里", "鼠标", "长截图", "滚动截图"],
    description: "Take a point shot: the display under the pointer (or at x, y) with a numbered red ring where it points, the words as a caption, and a close-up. Never moves the pointer or the focus.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        x: { type: "number", description: "Screen x (macOS: points, top-left origin on the main display; Windows: physical pixels). Omit both x and y for where the pointer is now" },
        y: { type: "number", description: "Screen y, as x" },
        said: { type: "string", maxLength: 400, description: "The user's words that go with this mark (shown as the caption)" },
        note: { type: "string", maxLength: 400, description: "An extra note for this mark" },
        long: { type: "boolean", description: "macOS: a long screenshot instead: the window under the pointer is scrolled down and its frames stitched into one tall image (the page scrolls back after; the window is not brought forward)" },
        pages: { type: "number", minimum: 1, maximum: 12, description: "Long shot: at most this many frames (default 6)" },
        batch: BATCH,
      },
    },
    notes: "Shots of one request join one batch folder (notes.md lists each mark with absolute image paths). Result: batch, dir, notes, mark {n, x, y, marked, closeup, shot}.",
    example: { action_id: "point.capture", input: { said: "I want this effect in our product" } },
  }),
  op({
    id: "point.list", concurrency: "read_only", op: "list",
    keywords: ["list", "history", "folder", "recent", "batches", "历史", "目录", "最近"],
    description: "List recent point-shot batches (newest first) and the folder they are kept in.",
    inputSchema: { type: "object", additionalProperties: false, properties: { limit: { type: "number", minimum: 1, maximum: 50 } } },
    notes: "Each batch: batch, dir, created, request, marks (n, said, marked image path), forwarded.",
    example: { action_id: "point.list", input: { limit: 5 } },
  }),
  op({
    id: "point.forward", concurrency: "shared", op: "forward", write: true,
    keywords: ["forward", "send", "share", "paste", "orca", "bot", "terminal", "model", "app", "转发", "发给", "发送", "粘贴", "贴到"],
    description: "Forward a point-shot batch in the background to an Orca bot (target orca, to = the bot's name) or an Orca terminal (target terminal, to = its title or handle), to the model (target model, its answer comes back), or visibly into an app (target app, to = ChatGPT, Claude, Antigravity, Orca: the app comes to the front and its input box gets the images and words, not sent).",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        batch: BATCH,
        target: { type: "string", enum: ["orca", "terminal", "model", "app"], description: "Default: point.forward.target in config.json (orca)" },
        to: { type: "string", maxLength: 120, description: "Orca bot name (`orca bot list`), Orca terminal title or handle (`orca terminal list`), or app name; default from point.forward" },
        chat: { type: "string", maxLength: 80, description: "Orca chat: \"home\" (default) is the bot's Home Chat, or a chat id from `orca bot chats`" },
        message: { type: "string", maxLength: 1000, description: "A line from the user to put first" },
        send: { type: "boolean", description: "Target app only: press Return after pasting, when the user asked for it to be sent" },
      },
    },
    notes: "Only when the user asked to send it. Orca forwarding wakes the bot: say what it is for in message. A terminal gets one line and Enter. Target app takes the focus and the clipboard (given back after): only when the user asked to paste into that app.",
    example: { action_id: "point.forward", input: { target: "orca", to: "My project bot", message: "Please add this effect to our product" } },
  }),
];

// Runs a point action on rt.points (src/point/index.js).
export async function pointOp(points, opName, input = {}) {
  if (opName === "capture") {
    const r = await points.capture({ ...input, source: "agent" });
    return { ok: true, folder: points.dir, ...r };
  }
  if (opName === "list") {
    const batches = points.list(input.limit ?? 10).map((b) => ({
      batch: b.batch, dir: b.dir, created: b.created, request: b.request ?? null,
      marks: b.marks.map((m) => ({ n: m.n, said: m.said ?? null, marked: m.marked })), forwarded: b.forwarded ?? [],
    }));
    return { ok: true, folder: points.dir, batches };
  }
  if (opName === "forward") return { ok: true, ...(await points.forward(input)) };
  throw new Error(`unknown point op ${opName}`);
}

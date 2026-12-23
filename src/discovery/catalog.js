// Declarative registry of OpenSkydive's app-specific and host capabilities.
// Loaded on demand by src/discovery/index.js so tools/list stays small and constant-sized.
import { EXCEL_ACTIONS } from "./catalog-excel.js";
import { JIANYING_ACTIONS } from "./catalog-jianying.js";
import { PROVIDER_DOMAIN, PROVIDER_ACTIONS } from "./catalog-providers.js";
import { POINT_DOMAIN, POINT_ACTIONS } from "./catalog-point.js";

const POLYLINES = {
  type: "array", minItems: 1,
  description: "Polylines in window screenshot pixels: [[[x, y], ...], ...]",
  items: { type: "array", minItems: 2, items: { type: "array", minItems: 2, maxItems: 2, items: { type: "number" } } },
};

export const DOMAINS = [
  {
    app: "excel",
    name: "Microsoft Excel",
    aliases: ["sheet", "spreadsheet", "表格", "excel"],
    description: "Background Excel automation: write values/formulas, native charts, text boxes, cell icons, and pixel art.",
    defaultApp: "com.microsoft.Excel",
  },
  {
    app: "jianying",
    name: "Jianying Pro",
    aliases: ["剪映", "剪映专业版", "lvpro", "timeline", "video"],
    description: "Jianying Pro timeline automation by accessibility name: open drafts, place/cut/align/verify clips, and build multi-cursor plans.",
    defaultApp: "com.lemon.lvpro",
  },
  {
    app: "canvas",
    name: "Drawing Canvas",
    aliases: ["draw", "sketch", "paint", "polylines", "画布", "绘图"],
    description: "Detect an app's drawing canvas rectangle and draw smoothed polylines (foreground real mouse or background strokes).",
  },
  {
    app: "desk",
    name: "Host Desk & Lanes",
    aliases: ["queue", "lock", "foreground", "concurrency", "桌面锁", "队列"],
    description: "Inspect the host-wide foreground desk lock and active per-app execution lanes.",
  },
  PROVIDER_DOMAIN,
  POINT_DOMAIN,
];

const CANVAS_AND_DESK_ACTIONS = [
  {
    id: "canvas.detect", app: "canvas", platform: "all", concurrency: "read_only", requiresApp: true,
    keywords: ["canvas", "detect", "bounds", "rectangle", "draw", "paint", "notes", "画布", "检测"],
    description: "Detect the largest plain-colour drawing canvas rectangle in an app window (in screenshot pixels).",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: { max_width: { type: "number", minimum: 100, maximum: 8192, description: "Optional screenshot width cap in pixels" } },
    },
    notes: "Returns {frame, canvas} where canvas is {x, y, width, height} or null. Pass the same max_width to canvas.draw.",
    example: { action_id: "canvas.detect", app: "Notes", input: { max_width: 1280 } },
    kind: "canvas_detect",
  },
  {
    id: "canvas.draw", app: "canvas", platform: "all", concurrency: "exclusive", requiresApp: true,
    keywords: ["canvas", "draw", "sketch", "paint", "polylines", "pencilkit", "mouse", "画", "绘图"],
    description: "Draw smoothed polylines on an app's canvas with the real mouse (foreground, auto-fitted to canvas).",
    inputSchema: {
      type: "object", required: ["lines"], additionalProperties: false,
      properties: { lines: POLYLINES },
    },
    notes: "Brings the app to the front while drawing, holds the host-wide desk lock, then restores the previous front app and pointer.",
    example: { action_id: "canvas.draw", app: "Notes", input: { lines: [[[200, 200], [300, 200], [250, 280], [200, 200]]] } },
    toStep: (input) => ({ draw: input.lines }),
    defaultOptions: { screenshot: true, state: "none" },
  },
  {
    id: "canvas.strokes", app: "canvas", platform: "all", concurrency: "shared", requiresApp: true,
    keywords: ["canvas", "strokes", "drag", "polylines", "background", "笔画"],
    description: "Send background drag polylines to an app without taking focus.",
    inputSchema: {
      type: "object", required: ["lines"], additionalProperties: false,
      properties: { lines: POLYLINES },
    },
    notes: "Runs in the background; note that PencilKit canvases (such as Notes Markup) require canvas.draw instead.",
    example: { action_id: "canvas.strokes", app: "Preview", input: { lines: [[[100, 100], [180, 140]]] } },
    toStep: (input) => ({ strokes: input.lines }),
  },
  {
    id: "desk.status", app: "desk", platform: "all", concurrency: "read_only", requiresApp: false,
    keywords: ["desk", "status", "lock", "queue", "lanes", "foreground", "busy", "桌面锁", "队列"],
    description: "Inspect the host-wide foreground desk holder, waiters, and active per-app lanes.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    notes: "Read-only and instantaneous; never acquires a lane or the desk lock.",
    example: { action_id: "desk.status", input: {} },
    kind: "desk_status",
  },
];

export const ACTIONS = [...EXCEL_ACTIONS, ...JIANYING_ACTIONS, ...CANVAS_AND_DESK_ACTIONS, ...PROVIDER_ACTIONS, ...POINT_ACTIONS];

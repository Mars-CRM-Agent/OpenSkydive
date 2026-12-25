// Read-only tasks for bench/live-cost/run.js: they open an app, read or compute, or draw on the screen overlay;
// none sends, deletes, buys or edits a document. The first three are the ones whose answers were off on 2026-12-25
// (an "open" task answered with a calculation).
export const TASKS = process.platform === "win32" ? [
  { id: "open-calc-zh", text: "打开计算器" },
  { id: "open-notepad-en", text: "Open Notepad" },
  { id: "calc-zh", text: "用计算器算一下二十五乘以四" },
  { id: "calc-en", text: "What's twelve times eight on the calculator" },
  { id: "draw-zh", text: "在屏幕上画个公式" },
] : [
  { id: "open-calc-zh", text: "打开计算器" },
  { id: "open-notes-en", text: "Open Notes" },
  { id: "calc-zh", text: "用计算器算一下二十五乘以四" },
  { id: "calc-en", text: "What's twelve times eight on the calculator" },
  { id: "draw-zh", text: "在屏幕上画个公式" },
];

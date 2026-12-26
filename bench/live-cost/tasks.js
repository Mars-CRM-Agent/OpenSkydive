// Read-only tasks for bench/live-cost/run.js: they open an app, read or compute, or draw on the screen overlay;
// none sends, deletes, buys or edits a document. The first three are the ones whose answers were off on 2026-12-25
// (an "open" task answered with a calculation, "Open Notes" typed a note).
// `check(row)` is the task's own pass rule, stricter than the run's ok: an open task must not click or type, a sum must
// be answered with its number, a drawing must have drawn. row: { ok, answer, tools: [{ name, args } | { name, state }] }.
const used = (row, ...names) => (row.tools ?? []).some((t) => names.includes(t.name) && !t.state);
const drew = (row) => (row.tools ?? []).some((t) => t.name === "mark_screen" && t.state === "done");
const says = (row, n) => new RegExp(`(^|[^\\d.,])${n}(?![\\d.,]*\\d)`).test(String(row.answer ?? ""));
const opened = (row) => !!row.ok && !used(row, "click", "type_text", "press_key");

const COMMON = [
  { id: "calc-zh", text: "用计算器算一下二十五乘以四", check: (r) => !!r.ok && says(r, 100) },
  { id: "calc-en", text: "What's twelve times eight on the calculator", check: (r) => !!r.ok && says(r, 96) },
  { id: "draw-zh", text: "在屏幕上画个公式", check: (r) => !!r.ok && drew(r) },
];
export const TASKS = [
  { id: "open-calc-zh", text: "打开计算器", check: opened },
  process.platform === "win32" ? { id: "open-notepad-en", text: "Open Notepad", check: opened } : { id: "open-notes-en", text: "Open Notes", check: opened },
  ...COMMON,
];

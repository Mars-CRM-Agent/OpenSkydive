// What run.js needs from the computer it runs on, for Windows and macOS: the processes of some apps (to close what a
// take opened), what the apps show after a take (state checks), and closing an app's untitled windows before one.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mac = process.platform === "darwin";
const ps = (args) => execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", ...args]).toString();
const osa = (js) => execFileSync("osascript", ["-l", "JavaScript", "-e", js]).toString().trim();

export const DEFAULT_KILL = mac ? "TextEdit,Calculator" : "notepad,calculatorapp,mspaint,windowsterminal,openconsole,cmd,msedge,termius,powershell";

const SHARED = new Set(["msedge"]);

/** "pid name" of every running process of these names. */
export function pids(names) {
  try {
    if (mac) {
      const want = new Set(names.map((n) => n.toLowerCase()));
      return new Set(execFileSync("ps", ["-axo", "pid=,comm="]).toString().split("\n").map((l) => l.trim().match(/^(\d+)\s+(.*)$/))
        .filter((m) => m && want.has(m[2].split("/").pop().toLowerCase())).map((m) => `${m[1]} ${m[2].split("/").pop()}`));
    }
    return new Set(ps(["-Command", `Get-Process ${names.join(",")} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $($_.ProcessName)" }`]).split(/\r?\n/).filter(Boolean));
  } catch { return new Set(); }
}

/**
 * Ends the processes of `names` that were not in `before`; returns their names. On macOS it first closes, unsaved,
 * the TextEdit documents with no file whose text matches `written` (what the take was told to write), so a test
 * line never lingers in a TextEdit that was already open, nor comes back when TextEdit restores its windows.
 */
export function cleanup(names, before, written) {
  if (mac && written) {
    try {
      osa(`const se = Application("System Events"); if (se.processes.whose({ name: "TextEdit" }).length) {
        const te = Application("TextEdit"), re = new RegExp(${JSON.stringify(written)}, "i");
        for (const d of te.documents()) { if (!d.path() && re.test(d.text())) d.close({ saving: "no" }); } } ""`);
    } catch { /* none open */ }
  }
  // A browser already running owns the processes a new tab starts (its renderers): never end those.
  const had = (name) => [...before].some((p) => p.split(" ").slice(1).join(" ").toLowerCase() === name);
  const after = [...pids(names)].filter((p) => !before.has(p) && !(SHARED.has(p.split(" ").slice(1).join(" ").toLowerCase()) && had(p.split(" ").slice(1).join(" ").toLowerCase())));
  for (const p of after) {
    const id = p.split(" ")[0];
    try { mac ? process.kill(Number(id), "SIGTERM") : execFileSync("taskkill", ["/F", "/PID", id], { stdio: "ignore" }); } catch { /* gone */ }
  }
  return after.map((p) => p.split(" ").slice(1).join(" ").toLowerCase());
}

/**
 * What the apps show now, or null when it could not be read: { notepad: [document text], calculator: [display],
 * edge: [{ id, name }] (every Edge tab: runtime id and title), edge_windows: [{ title, cloaked, tabs }], procs: { name: [pid] } }. On macOS `notepad` is TextEdit's documents.
 */
export function readback(procs) {
  try {
    if (mac) {
      const docs = JSON.parse(osa(`const se = Application("System Events"); if (!se.processes.whose({ name: "TextEdit" }).length) "[]";
        else JSON.stringify(Application("TextEdit").documents().map((d) => d.text()))`) || "[]");
      const running = {};
      for (const n of procs) running[n] = [...pids([n])].map((p) => Number(p.split(" ")[0]));
      return { notepad: docs, calculator: [], edge: [], edge_windows: [], procs: running };
    }
    return JSON.parse(ps(["-File", join(here, "readback.ps1"), "-Procs", procs.join(",") || "mspaint"]).trim());
  } catch { return null; }
}

/**
 * Closes the Edge tabs with these UIAutomation runtime ids (tabs a take opened: ids not in the read-back before it).
 * Windows only; returns the ids it closed.
 */
export function closeTabs(ids) {
  if (mac || !ids.length) return [];
  try { return ps(["-File", join(here, "closetabs.ps1"), "-Ids", ids.join(",")]).split(/\r?\n/).map((x) => x.trim()).filter(Boolean); } catch { return []; }
}

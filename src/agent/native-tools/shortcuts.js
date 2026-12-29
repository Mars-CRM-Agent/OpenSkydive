// macOS Shortcuts tool: create, list or run Apple Shortcuts reliably without fragile UI clicking.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asq, exec, osascript } from "./sh.js";
import { checkNamed } from "../../consent/index.js";
import { libraryActionCount, refreshActionCount, runViaEvents } from "./shortcuts-library.js";

const APP = "com.apple.shortcuts";
const SHORTCUTS_RE = /快捷指令|(?<!keyboard\s)\bshortcuts?\b(?!\s+keys?\b)/i;

export const wantsShortcuts = (messages) =>
  messages.some((m) => m.role === "user" && typeof m.content === "string" && SHORTCUTS_RE.test(m.content));

export const SHORTCUTS_HELP = "Create, list or run Apple Shortcuts on macOS directly. " +
  "For create, pass name and an array of actions (e.g. show_result, show_alert, show_notification, speak_text, open_url, text).";

export const SHORTCUTS_PROPERTIES = {
  action: { type: "string", enum: ["create", "list", "run"], description: "Operation to perform in Apple Shortcuts" },
  name: { type: "string", description: "Shortcut name (required for create and run)" },
  actions: {
    type: "array",
    description: "Ordered actions when creating a shortcut",
    items: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["show_result", "show_alert", "show_notification", "speak_text", "open_url", "text"] },
        text: { type: "string", description: "Text, message, or body for the action" },
        title: { type: "string", description: "Optional title for show_alert or show_notification" },
        url: { type: "string", description: "URL for open_url" },
      },
      required: ["type"],
    },
  },
};

export function buildWorkflowActions(actions) {
  if (!Array.isArray(actions) || !actions.length) throw new Error("actions must be a non-empty array");
  return actions.map((a) => {
    switch (a.type) {
      case "show_result":
        return { WFWorkflowActionIdentifier: "is.workflow.actions.showresult", WFWorkflowActionParameters: { Text: String(a.text ?? "") } };
      case "show_alert":
        return { WFWorkflowActionIdentifier: "is.workflow.actions.alert", WFWorkflowActionParameters: { WFAlertActionTitle: String(a.title ?? "Alert"), WFAlertActionMessage: String(a.text ?? "") } };
      case "show_notification":
        return { WFWorkflowActionIdentifier: "is.workflow.actions.notification", WFWorkflowActionParameters: { ...(a.title && { WFNotificationActionTitle: String(a.title) }), WFNotificationActionBody: String(a.text ?? "") } };
      case "speak_text":
        return { WFWorkflowActionIdentifier: "is.workflow.actions.speaktext", WFWorkflowActionParameters: { WFTextActionText: String(a.text ?? "") } };
      case "open_url":
        return { WFWorkflowActionIdentifier: "is.workflow.actions.openurl", WFWorkflowActionParameters: { WFInput: String(a.url ?? a.text ?? "") } };
      case "text":
        return { WFWorkflowActionIdentifier: "is.workflow.actions.gettext", WFWorkflowActionParameters: { WFTextActionText: String(a.text ?? "") } };
      default:
        throw new Error(`unsupported shortcut action type: ${a.type}`);
    }
  });
}

export function buildShortcutPlist(actions) {
  return {
    WFWorkflowActions: buildWorkflowActions(actions),
    WFWorkflowClientVersion: "2607",
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: "900",
    WFWorkflowIcon: { WFWorkflowIconStartColor: 4282601983, WFWorkflowIconGlyphNumber: 59511 },
    WFWorkflowImportQuestions: [],
    WFWorkflowInputContentItemClasses: [],
    WFWorkflowTypes: [],
    WFWorkflowOutputContentItemClasses: [],
  };
}

const ADD_BUTTON_RE = /\b(Add Shortcut|Replace)\b|添加快捷指令|加入捷徑|替换|取代/i;

// Press the "Add Shortcut" confirmation button in Shortcuts without stealing focus.
// Prefers OpenSkydive's native AX executor (fast, handles SwiftUI labels), with System Events fallback.
async function pressAddButton(run, { x, timeoutMs = 15000 } = {}) {
  const labels = ["Add Shortcut", "添加快捷指令", "加入捷徑", "Replace", "替换", "取代"];
  const seScript = `tell application "System Events"
    if not (exists (first process whose bundle identifier is ${asq(APP)})) then return "no_proc"
    tell (first process whose bundle identifier is ${asq(APP)})
      repeat with w in windows
        repeat with b in (every button of entire contents of w)
          try
            set t to title of b
            if {${labels.map(asq).join(", ")}} contains t then
              perform action "AXPress" of b
              return "pressed:" & t
            end if
          end try
        end repeat
      end repeat
    end tell
    return "waiting"
  end tell`;
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      if (x?.ax && x?.click) {
        const dump = await x.ax(APP).catch(() => "");
        for (const line of String(dump).split("\n")) {
          const m = /^\s*(\d+)\s+button\b(.*)$/i.exec(line);
          if (m && ADD_BUTTON_RE.test(m[2])) {
            await x.click(APP, Number(m[1]));
            return m[2].trim().slice(0, 40) || "Add Shortcut";
          }
        }
      } else {
        const r = await osascript(seScript, 8000, run).catch(() => "waiting");
        if (r.startsWith("pressed:")) return r.slice(8);
      }
      await new Promise((ok) => setTimeout(ok, 250));
    }
  } finally {
    await x?.reset?.(APP).catch(() => {});
  }
  return null;
}

export async function runShortcuts(args = {}, { run = exec, rt, refresh } = {}) {
  const action = String(args.action ?? "").toLowerCase();
  if (action === "list") {
    const out = await run("shortcuts", ["list"], { timeout: 15000 });
    const lines = out ? out.split("\n").filter(Boolean) : [];
    return { text: `ok: ${lines.length} shortcuts (${lines.slice(0, 40).join(", ")}${lines.length > 40 ? ", ..." : ""})` };
  }
  if (action === "run") {
    if (!args.name) return { text: "error: name is required for run" };
    await checkNamed(rt?.consent, args.name, APP); // a Shortcut named as a payment waits for the user
    return runViaEvents(args.name, run);
  }
  if (action !== "create") return { text: "error: action must be create, list, or run" };
  if (!args.name) return { text: "error: name is required for create" };

  let plist;
  try { plist = buildShortcutPlist(args.actions); } catch (e) { return { text: `error: ${e.message}` }; }
  const safeName = String(args.name).replace(/[/\\:]/g, "-").trim();
  const dir = mkdtempSync(join(tmpdir(), "osd-shortcut-"));
  try {
    const raw = join(dir, "raw.json");
    const unsigned = join(dir, "unsigned.shortcut");
    const signed = join(dir, `${safeName}.shortcut`);
    writeFileSync(raw, JSON.stringify(plist));
    await run("plutil", ["-convert", "binary1", "-o", unsigned, raw], { timeout: 10000 });
    // Local signing (people-who-know-me) takes ~200 ms; fall back to anyone if unavailable.
    try {
      await run("shortcuts", ["sign", "--mode", "people-who-know-me", "--input", unsigned, "--output", signed], { timeout: 15000 });
    } catch {
      await run("shortcuts", ["sign", "--mode", "anyone", "--input", unsigned, "--output", signed], { timeout: 60000 });
    }
    await run("/usr/bin/open", ["-g", signed], { timeout: 15000 });
    const x = rt?.engine?.x;
    const btn = await pressAddButton(run, { x, timeoutMs: 15000 });
    if (!btn) return { text: `error: opened "${safeName}.shortcut" in Shortcuts, but no Add Shortcut button appeared` };
    // Confirm the shortcut appears in the user's library (handle Replace prompt if duplicate existed).
    await new Promise((ok) => setTimeout(ok, 350));
    await pressAddButton(run, { x, timeoutMs: 1000 }).catch(() => null);
    // An import stores the actions, but the open Shortcuts window lists "0 actions" until Shortcuts loads
    // the library again: relaunch it in the background and read the count back. Never report a shortcut
    // Shortcuts lists as empty as created.
    const want = plist.WFWorkflowActions.length;
    if ((await libraryActionCount(safeName, run)) == null) return { text: `error: imported "${safeName}" (pressed ${btn}), but Shortcuts does not list it` };
    const count = await refreshActionCount(safeName, run, refresh);
    if (count == null) return { text: `error: imported "${safeName}" (pressed ${btn}), but Shortcuts does not list it` };
    if (count === 0) return { text: `error: imported "${safeName}", but Shortcuts lists it with 0 actions` };
    return { text: `ok: created shortcut "${safeName}" with ${count} action(s)${count === want ? "" : ` (expected ${want})`}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

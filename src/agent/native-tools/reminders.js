// macOS Reminders tool: add, list or complete reminders via Apple Events without GUI clicking.
import { asq, exec, jxa, osascript } from "./sh.js";

const APP = "com.apple.reminders";
// The third: asking for a new one (新建一条提醒, 加个提醒, 新增提醒).
const REMINDERS_RE = /提醒事项|提醒我|[建增加设設记記][^，。,.]{0,8}提醒|待办|日程提醒|\breminders?\b/i;

export const wantsReminders = (messages) =>
  messages.some((m) => m.role === "user" && typeof m.content === "string" && REMINDERS_RE.test(m.content));

export const REMINDERS_HELP = "Add, list or complete reminders in Apple Reminders directly via Apple Events (much faster and more reliable than clicking Reminders UI). " +
  "Pass due_date (YYYY-MM-DD, \"today\", or \"tomorrow\") and due_time (\"09:00\", \"9 AM\", \"14:30\") when a date or time is requested.";

export const REMINDERS_PROPERTIES = {
  action: { type: "string", enum: ["add", "list", "complete"], description: "Operation to perform in Reminders" },
  title: { type: "string", description: "Reminder title (required for add and complete)" },
  due_date: { type: "string", description: "Optional due date: YYYY-MM-DD, today, or tomorrow" },
  due_time: { type: "string", description: "Optional due time: HH:MM (24h) or 9 AM / 3:30 PM" },
  list: { type: "string", description: "Reminders list name, only when the user names a list; never guess one. Omitted, add uses the list open in Reminders (else the default list) and list reads the default list" },
  notes: { type: "string", description: "Optional notes body for the reminder" },
};

// Parse due_date + due_time into { year, month, day, hours, minutes } in local time, or null.
export function parseDueDateTime(dueDate, dueTime, now = new Date()) {
  if (!dueDate && !dueTime) return null;
  let d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0, 0, 0);
  if (dueDate) {
    const s = String(dueDate).trim().toLowerCase();
    if (s === "today" || s === "今天") {
      // keep today
    } else if (s === "tomorrow" || s === "明天") {
      d.setDate(d.getDate() + 1);
    } else {
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
      if (!m) throw new Error(`invalid due_date "${dueDate}" (use YYYY-MM-DD, today, or tomorrow)`);
      d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 9, 0, 0, 0);
    }
  }
  let hours = 9, minutes = 0;
  if (dueTime) {
    const t = String(dueTime).trim();
    const m12 = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(t);
    const m24 = /^(\d{1,2}):(\d{2})$/.exec(t);
    if (m12) {
      hours = Number(m12[1]) % 12 + (m12[3].toLowerCase() === "pm" ? 12 : 0);
      minutes = Number(m12[2] ?? 0);
    } else if (m24) {
      hours = Number(m24[1]);
      minutes = Number(m24[2]);
    } else {
      throw new Error(`invalid due_time "${dueTime}" (use HH:MM or "9 AM")`);
    }
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) throw new Error(`invalid due_time "${dueTime}"`);
  }
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hours, minutes };
}

// The list open in Reminders, or "" when it cannot be read (not running, no window, no Accessibility).
// The window title is the app's name whatever list is open, so it says nothing. The content pane, the
// split group's AXLayoutArea, carries the open list's name as its AXIdentifier (macOS 27.2, 2026-12-23);
// a smart list such as Today puts its own name there, so it ends in the default list, as in the app itself.
const SHOWN_LIST = `ObjC.import("AppKit"); ObjC.import("ApplicationServices");
function run() {
  if (!$.AXIsProcessTrusted()) return "";
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("${APP}");
  if (!Number(apps.count)) return "";
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? ObjC.castRefToObject(r[0]) : null; };
  const list = (el, n) => { const v = get(el, n), out = []; for (let i = 0; v && i < v.count; i++) out.push(v.objectAtIndex(i)); return out; };
  const text = (el, n) => { const v = get(el, n), u = v ? ObjC.unwrap(v) : ""; return typeof u === "string" ? u : ""; };
  const app = $.AXUIElementCreateApplication(apps.objectAtIndex(0).processIdentifier);
  const main = get(app, "AXMainWindow");
  for (const win of [...(main ? [main] : []), ...list(app, "AXWindows")]) {
    for (const split of list(win, "AXChildren").filter((e) => text(e, "AXRole") === "AXSplitGroup")) {
      const pane = list(split, "AXChildren").find((e) => text(e, "AXRole") === "AXLayoutArea");
      if (pane) return text(pane, "AXIdentifier");
    }
  }
  return "";
}`;
const shownList = (run) => jxa(SHOWN_LIST, 5000, run).catch(() => "");

export async function runReminders(args = {}, { run = exec, now = () => new Date() } = {}) {
  const action = String(args.action ?? "").toLowerCase();
  if (action === "list") {
    const target = args.list ? `list ${asq(args.list)}` : "default list";
    const out = await osascript(`tell application id ${asq(APP)}
      set out to {}
      repeat with r in (every reminder of ${target} whose completed is false)
        set end of out to (name of r)
      end repeat
      set AppleScript's text item delimiters to linefeed
      return out as text
    end tell`, 30000, run);
    return { text: out ? `ok: incomplete reminders:\n${out}` : "ok: no incomplete reminders found" };
  }
  if (action === "complete") {
    if (!args.title) return { text: "error: title is required for complete" };
    const out = await osascript(`tell application id ${asq(APP)}
      set ms to (every reminder whose name is ${asq(args.title)} and completed is false)
      if (count of ms) is 0 then return "missing"
      set completed of item 1 of ms to true
      return "done"
    end tell`, 30000, run);
    return { text: out === "done" ? `ok: completed reminder "${args.title}"` : `error: no incomplete reminder named "${args.title}"` };
  }
  if (action !== "add") return { text: "error: action must be add, list, or complete" };
  if (!args.title) return { text: "error: title is required for add" };

  let dt;
  try { dt = parseDueDateTime(args.due_date, args.due_time, now()); } catch (e) { return { text: `error: ${e.message}` }; }
  const dateBlock = dt ? `set d to current date
    set day of d to 1
    set year of d to ${dt.year}
    set month of d to ${dt.month}
    set day of d to ${dt.day}
    set time of d to ${dt.hours * 3600 + dt.minutes * 60}` : "";
  const props = [`name:${asq(args.title)}`];
  if (dt) props.push("due date:d", "remind me date:d");
  if (args.notes) props.push(`body:${asq(args.notes)}`);

  // A list the user names wins; else the list open in Reminders, when exactly one list has that name;
  // else the default list, and the result says so, for the answer to pass on.
  const shown = args.list ? "" : await shownList(run);
  const pick = args.list ? `set targetList to list ${asq(args.list)}` : `set targetList to default list${shown && `
      set ms to (every list whose name is ${asq(shown)})
      if (count of ms) is 1 then
        set targetList to item 1 of ms
        set how to "shown"
      end if`}`;
  const out = await osascript(`${dateBlock}
    set how to "${args.list ? "named" : "default"}"
    tell application id ${asq(APP)}
      ${pick}
      set r to make new reminder at targetList with properties {${props.join(", ")}}
      return how & linefeed & (name of targetList) & linefeed & (id of r)
    end tell`, 30000, run);
  const lines = out.split("\n"), how = lines[0], id = lines.length > 2 ? lines.at(-1) : null, listName = lines.slice(1, id ? -1 : undefined).join("\n");
  const where = how === "shown" ? ", the list open in Reminders" : how === "default"
    ? `, the default list, because the list open in Reminders could not be determined. Tell the user it was saved in "${listName}"` : "";

  const when = dt ? ` due ${dt.year}-${String(dt.month).padStart(2, "0")}-${String(dt.day).padStart(2, "0")} ${String(dt.hours).padStart(2, "0")}:${String(dt.minutes).padStart(2, "0")}` : "";
  return { text: `ok: added reminder "${args.title}"${when} in list "${listName}"${where}`, ...(id && { reminder_id: id }) }; // reminder_id: for the readback (readback.js)
}

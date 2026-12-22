// macOS Reminders tool: add, list or complete reminders via Apple Events without GUI clicking.
import { asq, exec, osascript } from "./sh.js";

const APP = "com.apple.reminders";
const REMINDERS_RE = /提醒事项|提醒我|待办|日程提醒|\breminders?\b/i;

export const wantsReminders = (messages) =>
  messages.some((m) => m.role === "user" && typeof m.content === "string" && REMINDERS_RE.test(m.content));

export const REMINDERS_HELP = "Add, list or complete reminders in Apple Reminders directly via Apple Events (much faster and more reliable than clicking Reminders UI). " +
  "Pass due_date (YYYY-MM-DD, \"today\", or \"tomorrow\") and due_time (\"09:00\", \"9 AM\", \"14:30\") when a date or time is requested.";

export const REMINDERS_PROPERTIES = {
  action: { type: "string", enum: ["add", "list", "complete"], description: "Operation to perform in Reminders" },
  title: { type: "string", description: "Reminder title (required for add and complete)" },
  due_date: { type: "string", description: "Optional due date: YYYY-MM-DD, today, or tomorrow" },
  due_time: { type: "string", description: "Optional due time: HH:MM (24h) or 9 AM / 3:30 PM" },
  list: { type: "string", description: "Optional Reminders list name; omitted uses the currently shown list or default list" },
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

  // If no explicit list is given and Reminders has an open window whose title matches a list,
  // add to that visible list so the user sees it appear immediately; otherwise use default list.
  const listExpr = args.list
    ? `set targetList to list ${asq(args.list)}`
    : `set targetList to default list
    try
      tell application "System Events"
        if exists (first process whose bundle identifier is ${asq(APP)}) then
          set winTitle to name of window 1 of (first process whose bundle identifier is ${asq(APP)})
          tell application id ${asq(APP)}
            if exists list winTitle then set targetList to list winTitle
          end tell
        end if
      end tell
    end try`;

  const listName = await osascript(`${dateBlock}
    tell application id ${asq(APP)}
      ${listExpr}
      make new reminder at targetList with properties {${props.join(", ")}}
      return name of targetList
    end tell`, 30000, run);

  const when = dt ? ` due ${dt.year}-${String(dt.month).padStart(2, "0")}-${String(dt.day).padStart(2, "0")} ${String(dt.hours).padStart(2, "0")}:${String(dt.minutes).padStart(2, "0")}` : "";
  return { text: `ok: added reminder "${args.title}"${when} in list "${listName}"` };
}

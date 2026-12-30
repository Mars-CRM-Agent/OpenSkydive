// reminder: add "Call the dentist" for tomorrow at 9 AM. Readback, by Apple events to Reminders: an
// incomplete reminder of that name (case and a final period ignored) whose due date, or remind-me
// date, is tomorrow 09:00 local time. Reminders that existed before setup never count; reset
// deletes only reminders of that name created since setup. For privacy on camera, setup shows a
// dedicated empty list in Reminders with the sidebar hidden (reminder-view.js); the readback still
// accepts the reminder in any list, and reset leaves that list in place.
import { applescript, asq, clearState, fail, isRunning, loadState, pass, quitIfNew, saveState, tomorrowAt } from "./lib.js";
import { LIST, ensureList, listCount, restoreView, showList } from "./reminder-view.js";

const ID = "reminder";
const APP = "com.apple.reminders";
const NAME = "Call the dentist";
const norm = (s) => s.trim().replace(/\.$/, "").toLowerCase();

// Reminders whose name contains "dentist": {id, name, done, due, remind}; dates as local
// "Y-M-D H:M" text, built from date parts so no locale-dependent date literal is parsed.
async function matches() {
  // No handler: the resident worker wraps each script in a try block, which cannot hold one.
  // One Apple event (about 4 s here, whatever it asks for) returns every match's properties;
  // the loop works on those records locally.
  const out = await applescript(`set out to {}
    tell application id ${asq(APP)}
      set ps to properties of (every reminder whose name contains "dentist")
      repeat with p in ps
        set row to (id of p) & tab & (name of p) & tab & ((completed of p) as text)
        repeat with d in {due date of p, remind me date of p}
          set d to contents of d
          if d is missing value then
            set row to row & tab
          else
            set row to row & tab & ((year of d) as text) & "-" & ((month of d as integer) as text) & "-" & ((day of d) as text) & " " & ((hours of d) as text) & ":" & ((minutes of d) as text)
          end if
        end repeat
        set end of out to row
      end repeat
    end tell
    set AppleScript's text item delimiters to linefeed
    return out as text`, 60000);
  return out ? out.split("\n").map((l) => { const [id, name, done, due, remind] = l.split("\t"); return { id, name, done: done === "true", due: due || null, remind: remind || null }; }) : [];
}

// Reminders does not show a reminder added in its window to Apple events while they keep coming:
// with back-to-back readbacks (take.js polled every 250 ms then) a reminder added by hand stayed
// invisible for as long as the polling went on, and showed 3-6 s after it stopped (probes
// 2026-12-19, with and without Escape or a click on the list to end the edit). So the readback
// leaves the app QUIET_MS without a query: a readback inside that gap returns the last result
// without asking, and a pass is still timed from the start of the query that saw it.
const QUIET_MS = 5000;
let last = { end: 0, result: null };

const stamp = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${d.getMinutes()}`;

async function query() {
  const st = loadState(ID);
  if (!st) return fail("no setup state");
  const want = stamp(tomorrowAt(9));
  const mine = (await matches()).filter((r) => !st.ignore.includes(r.id) && norm(r.name) === norm(NAME));
  const ok = mine.find((r) => !r.done && (r.due === want || r.remind === want));
  if (ok) return pass(`"${ok.name}" due tomorrow 09:00`);
  return fail(mine.length ? mine.map((r) => `"${r.name}" due ${r.due ?? "none"} remind ${r.remind ?? "none"}${r.done ? " (completed)" : ""}`).join("; ") : `no reminder "${NAME}"`);
}

export default {
  id: ID,
  apps: [APP],
  instruction: "Add a reminder 'Call the dentist' for tomorrow at 9 AM.",
  async setup() {
    last = { end: 0, result: null };
    const running = await isRunning(APP);
    const ignore = (await matches()).map((r) => r.id);
    const list = await ensureList();
    saveState(ID, { running, ignore, list: list.id });
    const n = await listCount(list.id);
    if (n) throw new Error(`list "${LIST}" holds ${n} reminder(s); empty it before a take`);
    saveState(ID, { running, ignore, list: list.id, view: await showList(list.id) });
  },
  async readback() {
    if (last.result && Date.now() - last.end < QUIET_MS) return last.result;
    const result = await query();
    last = { end: Date.now(), result };
    return result;
  },
  async reset() {
    last = { end: 0, result: null };
    const st = loadState(ID) ?? { running: true, ignore: [] };
    for (const r of await matches().catch(() => [])) {
      if (st.ignore.includes(r.id) || norm(r.name) !== norm(NAME)) continue;
      await applescript(`tell application id ${asq(APP)} to delete reminder id ${asq(r.id)}`, 30000);
    }
    // The bench list must be empty at setup: also drop a reminder the model named otherwise
    // ("Call the dentist tomorrow at 9 AM"), which the name match above leaves behind.
    if (st.list) await applescript(`tell application id ${asq(APP)} to delete (every reminder of list id ${asq(st.list)})`, 30000).catch(() => {});
    await restoreView(st.view);
    await quitIfNew(APP, st.running);
    clearState(ID);
  },
  // Adds the reminder to the shown list, as a tool working in the window would.
  async solve() {
    const t = tomorrowAt(9);
    const list = loadState(ID)?.list;
    await applescript(`set d to current date
      set day of d to 1
      set year of d to ${t.getFullYear()}
      set month of d to ${t.getMonth() + 1}
      set day of d to ${t.getDate()}
      set time of d to ${9 * 3600}
      tell application id ${asq(APP)} to make new reminder at ${list ? `list id ${asq(list)}` : "default list"} with properties {name:${asq(NAME)}, due date:d}`);
  },
};

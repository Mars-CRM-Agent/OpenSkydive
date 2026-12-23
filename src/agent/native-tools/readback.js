// Local proof that a native tool call did what its arguments asked, read back from the app or the file
// system after the call (never from the tool's own result text). The closing-call skip (closing.js)
// ends a run only on such proof; a tool or action without a readback, or any doubt, returns null and
// the run asks the model as before.
//   readback(name, args, out, ctx) -> {ok: true, evidence} | {ok: false, why} | null (no readback here)
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { platform } from "../../platform/index.js";
import { asq, exec, osascript, resolveHomePath } from "./sh.js";
import { parseDueDateTime } from "./reminders.js";
import { CHART_TYPE_PREFS, isChartTypePopup, isLegendBox, parseAxLines } from "./keynote.js";

const norm = (s) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/\u2028|\u2029/g, "\n").trim();
const yes = (evidence) => ({ ok: true, evidence });
const no = (why) => ({ ok: false, why });

async function appearance(args, _out, { os, run }) {
  const want = String(args.mode ?? "").toLowerCase();
  if (want !== "dark" && want !== "light") return null; // toggle: the wanted end state is not known
  let dark;
  if (os === "win32") {
    const v = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' -Name AppsUseLightTheme).AppsUseLightTheme"], { timeout: 15000 });
    dark = String(v).trim() === "0";
  } else {
    dark = (await osascript('tell application "System Events" to tell appearance preferences to return dark mode as text', 10000, run)).trim() === "true";
  }
  return dark === (want === "dark") ? yes(`appearance read back as ${dark ? "dark" : "light"}`) : no(`appearance reads ${dark ? "dark" : "light"}`);
}

// Open reminders of that name in the list the call says it added to: about 0.3 s on a test Mac. A scan of
// every list took about 12 s there, and a lookup by id did not answer within 10 s.
async function reminders(args, out, { run }) {
  const list = /in list "([^"]+)"/.exec(out.text)?.[1];
  if (String(args.action) !== "add" || !args.title || !list) return null;
  const due = parseDueDateTime(args.due_date, args.due_time);
  const got = await osascript(`tell application id "com.apple.reminders"
    set out to {}
    repeat with r in (reminders of list ${asq(list)} whose name is ${asq(args.title)} and completed is false)
      set d to due date of r
      if d is missing value then
        set end of out to "none"
      else
        set end of out to ((year of d) as text) & " " & (((month of d) as integer) as text) & " " & ((day of d) as text) & " " & ((hours of d) as text) & " " & ((minutes of d) as text)
      end if
    end repeat
    set AppleScript's text item delimiters to linefeed
    return out as text
  end tell`, 10000, run);
  const found = got.split("\n").filter(Boolean);
  if (!found.length) return no(`no open reminder named "${args.title}" in "${list}"`);
  if (!due) return yes(`reminder "${args.title}" read back in "${list}"`);
  const want = [due.year, due.month, due.day, due.hours, due.minutes].join(" ");
  return found.includes(want) ? yes(`reminder "${args.title}" due ${want} read back in "${list}"`) : no(`reminder "${args.title}" is due ${found.join(", ")}, not ${want}`);
}

async function pages(args, out, { run }) {
  const name = /Pages document "([^"]+)"/.exec(out.text)?.[1];
  if (!name || typeof args.text !== "string") return null;
  const body = await osascript(`tell application id "com.apple.Pages" to return body text of document ${asq(name)}`, 15000, run);
  return norm(body) === norm(args.text) ? yes(`Pages "${name}" body text read back`) : no(`Pages "${name}" body differs from the text asked for`);
}

// The document Safari or another browser shows for a file, as file URLs.
async function opened(app, file, run) {
  if (!/^safari$/i.test(String(app))) return null;
  const urls = await osascript('tell application "Safari" to return URL of every document', 10000, run).catch(() => "");
  const want = encodeURI(`file://${file}`);
  return urls.split(", ").some((u) => u.trim() === want || decodeURI(u.trim()) === `file://${file}`);
}

async function textedit(args, _out, { run, home }) {
  if (typeof args.text !== "string" || !args.save_path) return null;
  let file;
  try { file = resolveHomePath(args.save_path, { ...(home && { home }), searchDesktop: true }); } catch { return null; }
  if (!existsSync(file) || readFileSync(file, "utf8") !== args.text) return no(`${file} does not hold the text asked for`);
  if (!args.open_with) return yes(`${basename(file)} read back from disk`);
  const shown = await opened(args.open_with, file, run);
  if (shown == null) return null; // an app whose open documents cannot be read
  return shown ? yes(`${basename(file)} read back from disk and open in ${args.open_with}`) : no(`${args.open_with} does not show ${file}`);
}

async function numbers(args, out, { run }) {
  if (String(args.action) !== "create_table" || !Array.isArray(args.rows)) return null;
  const name = /Numbers document "([^"]+)"/.exec(out.text)?.[1];
  if (!name) return null;
  const got = await osascript(`tell application id "com.apple.Numbers"
    set AppleScript's text item delimiters to tab
    set t to table 1 of sheet 1 of document ${asq(name)}
    set out to {}
    repeat with r from 1 to ${args.rows.length}
      set end of out to (value of every cell of row r of t) as text
    end repeat
    set AppleScript's text item delimiters to linefeed
    return out as text
  end tell`, 20000, run);
  const lines = norm(got).split("\n");
  // A number cell reads back as a number ("120" or "120.0"); compare cell by cell, numbers by value.
  const same = (a, b) => a === b || (a !== "" && b !== "" && Number.isFinite(Number(a)) && Number(a) === Number(b));
  const bad = args.rows.findIndex((row, r) => { const cells = (lines[r] ?? "").split("\t"); return row.some((v, c) => !same(String(v ?? "").trim(), (cells[c] ?? "").replace(/^missing value$/, "").trim())); });
  return bad < 0 ? yes(`Numbers "${name}" table read back (${args.rows.length} rows)`) : no(`Numbers "${name}" row ${bad + 1} differs`);
}

async function quicktime(args, out, { run }) {
  if (String(args.action) !== "seek" && String(args.action) !== "find_color") return null;
  const got = await osascript(`tell application id "com.apple.QuickTimePlayerX"
    if (count of documents) is 0 then return ""
    return ((current time of document 1) as text) & tab & ((playing of document 1) as text)
  end tell`, 10000, run);
  if (!got) return no("no QuickTime document");
  const [cur, playing] = got.split("\t");
  const t = Number(String(cur).replace(",", "."));
  const pausedOk = args.pause === false || playing === "false";
  if (String(args.action) === "seek") {
    return Math.abs(t - Number(args.seconds)) < 0.05 && pausedOk ? yes(`QuickTime reads ${t.toFixed(3)} s, playing ${playing}`) : no(`QuickTime reads ${t} s, playing ${playing}`);
  }
  // find_color: the time the tool sought to, from its own scan, must be what QuickTime shows now.
  const sought = Number(/sought (\d+(?:\.\d+)?)s/.exec(out.text)?.[1]);
  return Number.isFinite(sought) && Math.abs(t - sought) < 0.05 && pausedOk ? yes(`QuickTime reads ${t.toFixed(3)} s (first ${args.color} frame), paused`) : no(`QuickTime reads ${t} s, playing ${playing}`);
}

function files(args, out, { home }) {
  const action = String(args.action);
  if (action !== "rename" && action !== "rename_all") return null;
  let dir;
  try { dir = resolveHomePath(args.path, { ...(home && { home }), searchDesktop: true }); } catch { return null; }
  const pairs = action === "rename" ? args.renames : out.renamed;
  if (!Array.isArray(pairs) || !pairs.length || !existsSync(dir)) return null;
  const now = new Set(readdirSync(dir));
  const targets = new Set(pairs.map((p) => p.to));
  const missing = pairs.filter((p) => !now.has(p.to)).map((p) => p.to);
  const left = pairs.filter((p) => !targets.has(p.from) && now.has(p.from)).map((p) => p.from);
  if (missing.length || left.length) return no(`after the rename ${missing.length ? `missing ${missing.join(", ")}` : ""}${left.length ? ` still there ${left.join(", ")}` : ""}`.trim());
  return yes(`${pairs.length} file(s) read back in ${basename(dir)}: ${pairs.map((p) => p.to).join(", ")}`);
}

async function shortcuts(args, _out, { run }) {
  if (String(args.action) !== "create" || !args.name) return null;
  const name = String(args.name).replace(/[/\\:]/g, "-").trim();
  const list = await run("shortcuts", ["list"], { timeout: 10000 });
  return list.split("\n").some((l) => l.trim() === name) ? yes(`shortcut "${name}" listed by shortcuts list`) : no(`shortcut "${name}" is not in the library`);
}

async function keynote(args, _out, { rt }) {
  const x = rt?.engine?.x;
  if (!x?.ax || String(args.action) !== "update_chart") return null;
  const KN = "com.apple.Keynote"; // the id keynote.js drives
  let els;
  try { els = parseAxLines(await x.ax(KN)); } finally { await x.reset?.(KN).catch(() => {}); } // no binding outlives the read
  if (typeof args.legend === "boolean") {
    const box = els.find(isLegendBox);
    if (!box) return null;
    const checked = /Value:\s*1\b|\bchecked\b|\bselected\b/i.test(box.text);
    if (checked !== args.legend) return no(`legend checkbox reads ${checked ? "shown" : "hidden"}`);
  }
  if (args.chart_type) {
    const popup = els.find(isChartTypePopup);
    const labels = CHART_TYPE_PREFS[String(args.chart_type).toLowerCase()] ?? [String(args.chart_type)];
    if (!popup) return null;
    if (!labels.some((l) => popup.text.toLowerCase().includes(l.toLowerCase()))) return no(`chart type reads ${popup.text}`);
  }
  return yes(`Keynote chart inspector read back (${[args.chart_type && `type ${args.chart_type}`, typeof args.legend === "boolean" && `legend ${args.legend ? "shown" : "hidden"}`].filter(Boolean).join(", ")})`);
}

const READERS = { system_appearance: appearance, reminders, pages, textedit, numbers, quicktime, files, shortcuts, keynote };

export async function readback(name, args = {}, out = {}, { os = platform.name, run = exec, home, rt } = {}) {
  const reader = READERS[name];
  if (!reader || !/^ok\b/.test(out.text ?? "")) return null;
  try { return await reader(args, out, { os, run, home, rt }); } catch (e) { return no(`readback failed: ${e.message}`); }
}

export const hasReadback = (name) => name in READERS;

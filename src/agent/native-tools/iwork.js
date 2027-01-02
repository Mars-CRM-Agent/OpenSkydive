// macOS iWork (Numbers, Pages) and TextEdit direct tools via Apple Events / UTF-8 file write.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { asq, exec, osascript, resolveHomePath } from "./sh.js";
import { wideNewlines } from "../newlines.js";

const NUMBERS = "com.apple.Numbers";
const PAGES = "com.apple.Pages";
const TEXTEDIT = "com.apple.TextEdit";

const NUMBERS_RE = /表格|电子表格|数字表格|\b(numbers|spreadsheet|sheet|table)\b/i;
const PAGES_RE = /\bpages\b|文稿/i;
const TEXTEDIT_RE = /文本编辑|\btext\s*edit\b|\bhtml\b/i;

export const wantsNumbers = (messages) =>
  messages.some((m) => m.role === "user" && typeof m.content === "string" && NUMBERS_RE.test(m.content));
export const wantsPages = (messages) =>
  messages.some((m) => m.role === "user" && typeof m.content === "string" && PAGES_RE.test(m.content));
export const wantsTextEdit = (messages) =>
  messages.some((m) => m.role === "user" && typeof m.content === "string" && TEXTEDIT_RE.test(m.content));

export const NUMBERS_HELP = "Create a new Apple Numbers spreadsheet populated with a 2D table of rows, or read tables from an open Numbers document, directly via Apple Events.";
export const NUMBERS_PROPERTIES = {
  action: { type: "string", enum: ["create_table", "read_table"], description: "Operation to perform in Apple Numbers" },
  rows: {
    type: "array",
    description: "For create_table: 2D array of rows, e.g. [[\"Region\", \"Q1\", \"Q2\"], [\"North\", \"120\", \"135\"]]",
    items: { type: "array", items: { type: "string" } },
  },
};

export const PAGES_HELP = "Create or write text into an Apple Pages document directly via Apple Events.";
export const PAGES_PROPERTIES = {
  action: { type: "string", enum: ["write_document"], description: "Write body text into a new (or empty open) Pages document" },
  text: { type: "string", description: "Full text content to write into the Pages document" },
  new_document: { type: "boolean", description: "If true, always create a new document even if a blank one is already open" },
};

export const TEXTEDIT_HELP = "Write plain text or code (such as HTML) in TextEdit and optionally save it to a file inside the user's home folder, without rich-text escaping or Save dialogs.";
export const TEXTEDIT_PROPERTIES = {
  action: { type: "string", enum: ["write_document"], description: "Write plain text in TextEdit (and save to save_path if provided)" },
  text: { type: "string", description: "Plain text / HTML content to write" },
  save_path: { type: "string", description: "Optional path inside the home folder to save the file (e.g. ~/Desktop/osd-compare/fish.html)" },
};

export async function runNumbers(args = {}, { run = exec } = {}) {
  const action = String(args.action ?? "").toLowerCase();
  if (action === "read_table") {
    const out = await osascript(`tell application id ${asq(NUMBERS)}
      if (count of documents) is 0 then return ""
      set AppleScript's text item delimiters to tab
      set t to table 1 of sheet 1 of document 1
      set out to {}
      repeat with r in rows of t
        set end of out to (value of every cell of r) as text
      end repeat
      set AppleScript's text item delimiters to linefeed
      return out as text
    end tell`, 20000, run);
    return { text: out ? `ok: table 1 of document 1:\n${out}` : "ok: no open Numbers document" };
  }
  if (action !== "create_table") return { text: "error: action must be create_table or read_table" };
  const rows = args.rows;
  if (!Array.isArray(rows) || !rows.length || !rows.every((r) => Array.isArray(r) && r.length > 0)) {
    return { text: "error: rows must be a non-empty 2D array of strings" };
  }
  const numRows = rows.length;
  const numCols = Math.max(...rows.map((r) => r.length));
  const sets = [];
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      sets.push(`set value of cell ${c + 1} of row ${r + 1} of t to ${asq(String(rows[r][c] ?? ""))}`);
    }
  }
  const docName = await osascript(`tell application id ${asq(NUMBERS)}
    set d to make new document
    set t to table 1 of sheet 1 of d
    if (row count of t) < ${numRows} then set row count of t to ${numRows}
    if (column count of t) < ${numCols} then set column count of t to ${numCols}
    ${sets.join("\n    ")}
    return name of d
  end tell`, 30000, run);
  return { text: `ok: created Numbers document "${docName}" with ${numRows}x${numCols} table` };
}

export async function runPages(args = {}, { run = exec } = {}) {
  const action = String(args.action ?? "").toLowerCase();
  if (action !== "write_document") return { text: "error: action must be write_document" };
  if (typeof args.text !== "string" || !args.text.length) return { text: "error: text is required" };
  args = { ...args, text: wideNewlines(args.text) };
  // Build AppleScript string with explicit `return` for line breaks so paragraphs render cleanly.
  const parts = args.text.replace(/\r\n/g, "\n").split("\n").map(asq).join(" & return & ");
  const forceNew = args.new_document === true;
  const docName = await osascript(`tell application id ${asq(PAGES)}
    set targetDoc to missing value
    ${forceNew ? "" : `if (count of documents) > 0 then
      repeat with d in documents
        try
          if (body text of d) is "" then
            set targetDoc to d
            exit repeat
          end if
        end try
      end repeat
    end if`}
    if targetDoc is missing value then set targetDoc to make new document
    set body text of targetDoc to ${parts}
    return name of targetDoc
  end tell`, 30000, run);
  return { text: `ok: wrote text into Pages document "${docName}"` };
}

export async function runTextEdit(args = {}, { run = exec, home } = {}) {
  const action = String(args.action ?? "").toLowerCase();
  if (action !== "write_document") return { text: "error: action must be write_document" };
  if (typeof args.text !== "string") return { text: "error: text is required" };
  args = { ...args, text: wideNewlines(args.text) };
  if (args.save_path) {
    let target;
    try { target = resolveHomePath(args.save_path, { ...(home && { home }), searchDesktop: true }); } catch (e) { return { text: `error: ${e.message}` }; }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, args.text, "utf8");
    await run("/usr/bin/open", ["-g", "-b", TEXTEDIT, target], { timeout: 15000 }).catch(() => {});
    // open_with (merged steps, merge.js): the saved file also opens in that app (a browser for HTML), in the background.
    if (args.open_with) {
      try { await run("/usr/bin/open", ["-g", "-a", String(args.open_with), target], { timeout: 15000 }); } catch (e) { return { text: `error: saved ${target} and opened it in TextEdit, but ${args.open_with} could not open it: ${e.message}` }; }
      return { text: `ok: saved plain text to ${target}, opened it in TextEdit and in ${args.open_with}` };
    }
    return { text: `ok: saved plain text to ${target} and opened it in TextEdit` };
  }
  const parts = args.text.replace(/\r\n/g, "\n").split("\n").map(asq).join(" & linefeed & ");
  await osascript(`tell application id ${asq(TEXTEDIT)}
    make new document with properties {text:${parts}}
  end tell`, 15000, run);
  return { text: "ok: created new plain-text document in TextEdit" };
}

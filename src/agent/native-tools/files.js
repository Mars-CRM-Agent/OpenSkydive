// Cross-platform safe file operations (list, batch rename, PDF text extraction) inside the user's home folder.
import { existsSync, readdirSync, renameSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { platform } from "../../platform/index.js";
import { asq, exec, jxa, osascript, resolveHomePath } from "./sh.js";

const FILES_RE = /重命名|改名|批量|文件夹|目录|\b(rename|files?|folders?|directory|directories|pdf)\b/i;

export const wantsFiles = (messages) =>
  messages.some((m) => m.role === "user" && typeof m.content === "string" && FILES_RE.test(m.content));

export const FILES_HELP = "List files in a folder, batch-rename files inside a folder, or extract text from a PDF file (inside the user's home folder). " +
  "Use rename to rename multiple files in one call instead of renaming one by one in Finder/Explorer. Use read_pdf to read tables or text from a PDF directly.";

export const FILES_PROPERTIES = {
  action: { type: "string", enum: ["list", "rename", "read_pdf"], description: "File operation to perform" },
  path: { type: "string", description: "Folder path (for list/rename) or PDF file path/name (for read_pdf). Relative paths check ~, ~/Desktop, and ~/Documents." },
  renames: {
    type: "array",
    description: "For rename: list of {from, to} filenames inside path (keeps files in the same folder, never overwrites existing files)",
    items: {
      type: "object",
      properties: { from: { type: "string" }, to: { type: "string" } },
      required: ["from", "to"],
    },
  },
};

function validName(name) {
  return typeof name === "string" && name.length > 0 && !name.includes("/") && !name.includes("\\") && name !== "." && name !== "..";
}

// Find an open PDF's path in macOS Preview when the user only named the file (e.g. "sales.pdf").
async function findOpenPreviewPdf(name, run) {
  const out = await osascript(`tell application id "com.apple.Preview"
    set out to {}
    repeat with d in documents
      try
        set end of out to (name of d) & tab & (path of d)
      end try
    end repeat
    set AppleScript's text item delimiters to linefeed
    return out as text
  end tell`, 10000, run).catch(() => "");
  const want = basename(name).toLowerCase();
  for (const line of out.split("\n").filter(Boolean)) {
    const [docName, docPath] = line.split("\t");
    if (docPath && (docName.toLowerCase() === want || basename(docPath).toLowerCase() === want)) return docPath;
  }
  return null;
}

// rename_all: every visible file in dir, sorted by name, renamed to pattern with {n} = start, start + 1, ...;
// keep_extension (default true) keeps the extension each file has.
export function patternPairs(dir, { pattern, start = 1, keep_extension = true } = {}) {
  if (typeof pattern !== "string" || !pattern.includes("{n}") || /[\\/]/.test(pattern)) return { error: "rename_all needs pattern with {n}, such as trip-{n}" };
  const names = readdirSync(dir).filter((n) => !n.startsWith(".") && statSync(join(dir, n)).isFile()).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!names.length) return { error: `no files in ${dir}` };
  const first = Number.isInteger(start) ? start : 1;
  return names.map((from, i) => ({ from, to: pattern.replaceAll("{n}", String(first + i)) + (keep_extension !== false ? extname(from) : "") }));
}

export async function runFiles(args = {}, { os = platform.name, run = exec, home } = {}) {
  const action = String(args.action ?? "").toLowerCase();
  if (!args.path) return { text: "error: path is required" };

  if (action === "list") {
    let dir;
    try { dir = resolveHomePath(args.path, { ...(home && { home }), searchDesktop: true }); } catch (e) { return { text: `error: ${e.message}` }; }
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return { text: `error: folder not found: ${dir}` };
    const names = readdirSync(dir).filter((n) => !n.startsWith(".")).sort();
    return { text: `ok: ${dir} (${names.length} items):\n${names.join("\n")}` };
  }

  if (action === "rename" || action === "rename_all") {
    let dir;
    try { dir = resolveHomePath(args.path, { ...(home && { home }), searchDesktop: true }); } catch (e) { return { text: `error: ${e.message}` }; }
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return { text: `error: folder not found: ${dir}` };
    const all = action === "rename_all" ? patternPairs(dir, args) : null; // merged steps (merge.js): list and rename in one call
    if (all?.error) return { text: `error: ${all.error}` };
    const pairs = all ?? args.renames;
    if (!Array.isArray(pairs) || !pairs.length) return { text: "error: renames must be a non-empty array of {from, to}" };
    const fromSet = new Set(), toSet = new Set();
    for (const p of pairs) {
      if (!validName(p?.from) || !validName(p?.to)) return { text: `error: invalid filename in rename pair ${JSON.stringify(p)}` };
      if (!existsSync(join(dir, p.from))) return { text: `error: source file not found: ${p.from}` };
      if (fromSet.has(p.from)) return { text: `error: duplicate source filename: ${p.from}` };
      if (toSet.has(p.to)) return { text: `error: duplicate target filename: ${p.to}` };
      fromSet.add(p.from);
      toSet.add(p.to);
    }
    for (const to of toSet) {
      if (!fromSet.has(to) && existsSync(join(dir, to))) return { text: `error: target file already exists: ${to}` };
    }
    // Two-phase rename via temporary names avoids collisions when swapping or shifting names.
    const tag = `.osd-tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const staged = [];
    try {
      for (let i = 0; i < pairs.length; i++) {
        const tmp = `${tag}-${i}`;
        renameSync(join(dir, pairs[i].from), join(dir, tmp));
        staged.push({ tmp, to: pairs[i].to, from: pairs[i].from });
      }
      for (const s of staged) renameSync(join(dir, s.tmp), join(dir, s.to));
    } catch (e) {
      for (const s of staged) {
        if (existsSync(join(dir, s.tmp))) try { renameSync(join(dir, s.tmp), join(dir, s.from)); } catch {}
      }
      return { text: `error: rename failed: ${e.message}` };
    }
    const summary = pairs.map((p) => `${p.from} -> ${p.to}`).join(", ");
    return { text: `ok: renamed ${pairs.length} file(s) in ${dir}: ${summary}`, renamed: pairs };
  }

  if (action === "read_pdf") {
    let target = null;
    try {
      const candidate = resolveHomePath(args.path, { ...(home && { home }), searchDesktop: true });
      if (existsSync(candidate)) target = candidate;
    } catch (e) {
      if (os !== "darwin") return { text: `error: ${e.message}` };
    }
    if (!target && os === "darwin") {
      const openPath = await findOpenPreviewPdf(args.path, run);
      if (openPath) {
        try { target = resolveHomePath(openPath, { ...(home && { home }) }); } catch (e) { return { text: `error: ${e.message}` }; }
      }
    }
    if (!target || !existsSync(target)) return { text: `error: PDF file not found: ${args.path}` };
    if (os !== "darwin") return { text: `error: read_pdf is only supported on macOS; observe the PDF viewer window instead` };
    const text = await jxa(`ObjC.import("PDFKit");
      const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(${JSON.stringify(target)}));
      if (!doc || doc.isNil()) throw new Error("could not open PDF");
      const out = [];
      for (let i = 0; i < doc.pageCount; i++) out.push(ObjC.unwrap(doc.pageAtIndex(i).string) || "");
      out.join("\\n---\\n");`, 15000, run);
    return { text: `ok: text of ${target}:\n${text.slice(0, 12000)}` };
  }

  return { text: "error: action must be list, rename, or read_pdf" };
}

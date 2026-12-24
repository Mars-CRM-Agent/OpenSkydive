// The local log line for a failed tool (#195: the support bundle said only "tool failed observe",
// so nobody could tell which helper call broke). It goes to openskydive.log on the device, which
// leaves it only inside a support bundle the user sends; the usage log is unchanged (it keeps the
// class alone, telemetry/record.js).
//
// Kept: the error class (as the usage log counts it), the helper op and stage (ax, frame, png, ocr,
// hash, an input op) and the helper's message with user content cut out: the app as named (it can
// be a window title), anything quoted (titles, typed text), paths, file names, the rest of a
// "named ..." phrase and any non-ASCII text (a title or screen text in another language; Windows'
// localized messages keep their code). Errors that are not the helper's give their class only.
import { errorCode } from "../telemetry/record.js";

const MAX = 160;
const QUOTED = /"[^"]*"|'[^']*'|“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』/g;
const PATH = /[A-Za-z]:[\\/]\S*|\\\\\S+|(?:^|(?<=\s))~?\/\S+/g;
const FILE = /\b[\w-][\w.-]*\.(?!exe\b)[A-Za-z][A-Za-z0-9]{0,4}\b/g;
const NON_ASCII = /[^\x00-\x7F]+(?:[\s\p{P}]*[^\x00-\x7F]+)*/gu;

// An app named by its image (explorer.exe) or bundle id (com.apple.finder) is kept; a name that may
// be a window title is not.
const SAFE_APP = /^(?:[\w-]+\.exe|[a-z0-9-]+(?:\.[a-z0-9-]+){2,})$/i;
const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function failureLine(tool, app, text) {
  const s = String(text ?? "");
  const head = `tool ${tool} failed: ${errorCode(s)}`;
  const m = /\bnative ([\w-]+): ([^\n]*)/.exec(s);
  if (!m) return /could not scale the frame/.test(s) ? `${head}, png` : head;
  const [, op, raw] = m;
  const stage = /\bpng\b/i.test(raw) ? "png" : /\bocr\b/i.test(raw) ? "ocr" : op;
  return `${head}, ${stage}: ${redact(raw, app)}`;
}

export function redact(raw, app) {
  let s = raw;
  if (app) s = s.replace(new RegExp(`(?<![\\w.-])${escape(String(app))}(?![\\w-])`, "gi"), SAFE_APP.test(app) ? String(app) : "<app>");
  s = s.replace(/\b(named|called|titled)\s.*$/i, "$1 <name>")
    .replace(QUOTED, "<text>")
    .replace(PATH, "<path>")
    .replace(FILE, "<file>")
    .replace(NON_ASCII, "…")
    .replace(/…\.\w+/g, "…")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > MAX ? `${s.slice(0, MAX - 1)}…` : s;
}

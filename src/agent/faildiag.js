// The local log line for a failed tool (#195: the support bundle said only "tool failed observe",
// so nobody could tell which helper call broke). It goes to openskydive.log on the device, which
// leaves it only inside a support bundle the user sends; the usage log is unchanged (it keeps the
// class alone, telemetry/record.js).
//
// Kept: the error class (as the usage log counts it), the helper op and stage (ax, frame, png, ocr,
// hash, an input op) and the helper's message with user content cut out: the app as named (it can
// be a window title), anything quoted (titles, typed text), paths, file names, the rest of a
// "named ..." phrase and any non-ASCII text (a title or screen text in another language; Windows'
// localized messages keep their code). A path or an unclosed quote drops the rest of the message but
// its 0x error codes; a file name outside a path drops all of it. Errors that are not the helper's
// give their class only.
import { errorCode } from "../telemetry/record.js";

const MAX = 160;
const QUOTED = /"[^"]*"|(?<![A-Za-z])'[^']*'(?![A-Za-z])|“[^”]*”|‘[^’]*’(?![A-Za-z])|「[^」]*」|『[^』]*』/g; // an apostrophe closes no quote
const PATH_START = /[A-Za-z]:[\\/]|\\\\|\bfile:\/\/|(?:^|(?<=\s))~?\/(?=\S)/;
const LONE_QUOTE = /["“”‘「」『』]|(?<![A-Za-z])['’]|['’](?![A-Za-z])/;
const CODE = /\b0x[0-9a-f]{8}\b/gi;
const APP = "\x01app\x01"; // the kept app name while the rest is cut
const FILE = /\b[\w-][\w.-]*\.(?!exe\b)[A-Za-z][A-Za-z0-9]{0,4}\b/;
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
  const keep = app && SAFE_APP.test(app);
  if (app) s = s.replace(new RegExp(`(?<![\\w.-])${escape(String(app))}(?![\\w-])`, "gi"), keep ? APP : "<app>");
  s = s.replace(/\b(named|called|titled)\s.*$/i, "$1 <name>").replace(QUOTED, "<text>");
  // A path or a quote left open runs to an end nobody can find (spaces are allowed in both), so
  // everything after it goes; a file name outside a path takes the whole message, since the words
  // before it may be part of the name. Windows error codes survive either cut.
  s = cut(s, PATH_START, "<path>");
  s = cut(s, LONE_QUOTE, "<text>");
  if (FILE.test(s)) s = ["<file>", ...codes(s)].join(" ");
  s = s.replace(NON_ASCII, "…").replace(/…\.\w+/g, "…").replace(/\s+/g, " ").trim();
  if (keep) s = s.split(APP).join(String(app));
  return s.length > MAX ? `${s.slice(0, MAX - 1)}…` : s;
}

const codes = (t) => t.match(CODE) ?? [];
function cut(s, re, mark) {
  const m = re.exec(s);
  return m ? [s.slice(0, m.index).trimEnd(), mark, ...codes(s.slice(m.index))].filter(Boolean).join(" ") : s;
}

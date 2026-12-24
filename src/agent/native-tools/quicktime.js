// macOS QuickTime Player tool: info, exact timestamp seek, and labeled frame contact-sheet sampling.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asq, exec, osascript } from "./sh.js";
import { COLORS, firstColorTime, rawFramesOf } from "./quickfind.js";

const QT = "com.apple.QuickTimePlayerX";
const QUICKTIME_RE = /\bquicktime\b|视频|影片|帧|\b(video|movie|clip|frame|scrub|seek)\b/i;

export const wantsQuickTime = (messages) =>
  messages.some((m) => m.role === "user" && typeof m.content === "string" && QUICKTIME_RE.test(m.content));

export const QUICKTIME_HELP = "Inspect, sample frames from, or seek QuickTime Player directly. " +
  "Use sample_frames to view a contact sheet of evenly-spaced frames with exact timestamps in one call (you can zoom into a narrower [start, end] range if needed), " +
  "then use seek to jump QuickTime directly to the exact timestamp (paused).";

export const QUICKTIME_PROPERTIES = {
  action: { type: "string", enum: ["info", "seek", "sample_frames"], description: "Operation to perform in QuickTime Player" },
  seconds: { type: "number", description: "For seek: target playback time in seconds (e.g. 12.0)" },
  pause: { type: "boolean", description: "For seek: whether to pause after seeking (default true)" },
  start: { type: "number", description: "For sample_frames: start time in seconds (default 0)" },
  end: { type: "number", description: "For sample_frames: end time in seconds (default video duration)" },
  count: { type: "integer", description: "For sample_frames: number of frames to sample (4-25, default 16)" },
};

async function qtDocInfo(run) {
  const out = await osascript(`tell application id ${asq(QT)}
    if (count of documents) is 0 then return ""
    set d to document 1
    set p to ""
    try
      set p to POSIX path of (file of d as alias)
    end try
    return (name of d) & tab & p & tab & (duration of d) & tab & (current time of d) & tab & (playing of d)
  end tell`, 10000, run);
  if (!out) return null;
  const [name, file, dur, cur, playing] = out.split("\t");
  return { name, file, duration: Number(dur), current_time: Number(cur), playing: playing === "true" };
}

function findFfmpeg() {
  for (const p of ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"]) {
    if (p === "ffmpeg" || existsSync(p)) return p;
  }
  return "ffmpeg";
}

export async function runQuickTime(args = {}, ctx = {}) {
  const { run = exec } = ctx;
  const action = String(args.action ?? "").toLowerCase();

  if (action === "info") {
    const info = await qtDocInfo(run);
    if (!info) return { text: "error: no open document in QuickTime Player" };
    return { text: `ok: QuickTime "${info.name}" duration=${info.duration.toFixed(3)}s current=${info.current_time.toFixed(3)}s playing=${info.playing}` };
  }

  if (action === "seek") {
    const sec = Number(args.seconds);
    if (!Number.isFinite(sec) || sec < 0) return { text: "error: seconds must be a non-negative number" };
    const shouldPause = args.pause !== false;
    const out = await osascript(`tell application id ${asq(QT)}
      if (count of documents) is 0 then return "none"
      set d to document 1
      ${shouldPause ? "pause d" : ""}
      set current time of d to ${sec}
      return (current time of d as text) & tab & (playing of d as text)
    end tell`, 10000, run);
    if (out === "none") return { text: "error: no open document in QuickTime Player" };
    const [cur, playing] = out.split("\t");
    return { text: `ok: QuickTime seeked to ${Number(cur).toFixed(3)}s (playing=${playing})` };
  }

  if (action === "sample_frames") {
    const info = await qtDocInfo(run);
    if (!info) return { text: "error: no open document in QuickTime Player" };
    if (!info.file || !existsSync(info.file)) return { text: "error: QuickTime document has no readable local file path; use press_key and observe instead" };
    const start = Math.max(0, Number.isFinite(Number(args.start)) ? Number(args.start) : 0);
    const end = Math.min(info.duration, Number.isFinite(Number(args.end)) ? Number(args.end) : info.duration);
    if (end <= start) return { text: `error: invalid range [${start}, ${end}] for duration ${info.duration.toFixed(2)}s` };
    const count = Math.max(4, Math.min(25, Number.isInteger(args.count) ? args.count : 16));
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    const span = end - start;
    const step = span / count;
    const timestamps = Array.from({ length: count }, (_, i) => +(start + i * step).toFixed(3));
    const fps = count / span;

    const dir = mkdtempSync(join(tmpdir(), "osd-qt-"));
    try {
      const sheet = join(dir, "sheet.jpg");
      const ffmpeg = findFfmpeg();
      // Pick the first frame at or after each start + i*step so cell i matches its reported timestamp within ~1 frame.
      const vf = `select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,${step.toFixed(6)}),scale=320:-1,tile=${cols}x${rows}`;
      await run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-hwaccel", "videotoolbox", "-ss", String(start), "-t", String(span + 0.05), "-i", info.file, "-vf", vf, "-fps_mode", "vfr", "-frames:v", "1", "-q:v", "4", sheet], { timeout: 20000 });
      if (!existsSync(sheet)) return { text: "error: failed to extract contact sheet frames" };
      const image = readFileSync(sheet);
      const gridLines = [];
      for (let r = 0; r < rows; r++) {
        const cells = timestamps.slice(r * cols, (r + 1) * cols).map((t) => `${t.toFixed(2)}s`);
        if (cells.length) gridLines.push(`Row ${r + 1}: [${cells.join(" | ")}]`);
      }
      return {
        text: `ok: contact sheet of "${info.name}" (${info.duration.toFixed(2)}s total, ${cols}x${rows} grid, left-to-right top-to-bottom):\n${gridLines.join("\n")}\nCall quicktime seek with the exact timestamp (or sample_frames on a narrower [start, end] range to zoom in).`,
        image,
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // find_color (merged steps, merge.js): scan locally for the first frame of a colour, seek there, pause.
  if (action === "find_color") {
    const color = String(args.color ?? "").toLowerCase();
    if (!COLORS.includes(color)) return { text: `error: color must be one of ${COLORS.join(", ")}` };
    const info = await qtDocInfo(run);
    if (!info) return { text: "error: no open document in QuickTime Player" };
    if (!info.file || !existsSync(info.file)) return { text: "error: QuickTime document has no readable local file path; use sample_frames instead" };
    const start = Math.max(0, Number.isFinite(Number(args.start)) ? Number(args.start) : 0);
    const end = Math.min(info.duration, Number.isFinite(Number(args.end)) ? Number(args.end) : info.duration);
    const t = await (ctx.firstColorTime ?? firstColorTime)(color, { start, end, frames: rawFramesOf(findFfmpeg(), info.file) });
    if (t == null) return { text: `ok: no ${color} frame in "${info.name}" between ${start.toFixed(2)}s and ${end.toFixed(2)}s; nothing was changed` };
    const out = await osascript(`tell application id ${asq(QT)}
      set d to document 1
      pause d
      set current time of d to ${t}
      return (current time of d as text) & tab & (playing of d as text)
    end tell`, 10000, run);
    const [cur, playing] = out.split("\t");
    return { text: `ok: QuickTime sought ${Number(cur).toFixed(3)}s, the first ${color} frame of "${info.name}" (playing=${playing})` };
  }

  return { text: "error: action must be info, seek, sample_frames or find_color" };
}

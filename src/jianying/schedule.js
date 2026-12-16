// Schedules for the 剪映 rebuild: which file goes on the timeline at which time.
//   {"fps": 30, "clips": [{"name": "voice.wav", "at": 0.333}, {"name": "ding.wav", "at": "00:00:07:21"}]}
// name is the file name as the media panel shows it; at is seconds or a timecode (HH:MM:SS:FF at fps).
// A schedule can also come from a 剪映 draft (draft_content.json): each media file's first use on a
// video or audio track, with cut pieces that follow each other in the file joined back together.
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import { parseTime } from "../shift.js";

export const MAX_CURSORS = 4;
const US = 1e6; // draft times are microseconds

export function normalize(input, { only } = {}) {
  const list = Array.isArray(input) ? input : input?.clips;
  if (!Array.isArray(list) || !list.length) throw new Error("schedule needs clips: [{name, at}, ...]");
  const fps = Number(input?.fps) > 0 ? Number(input.fps) : 30;
  const seen = new Set();
  const clips = [];
  for (const [i, c] of list.entries()) {
    const name = String(c?.name ?? "").trim();
    if (!name) throw new Error(`schedule clip ${i + 1} needs name: the file name as the media panel shows it`);
    const at = typeof c.at === "number" ? c.at : parseTime(String(c.at ?? ""), fps);
    if (!Number.isFinite(at) || at < 0) throw new Error(`schedule clip "${name}": at must be seconds (>= 0) or HH:MM:SS:FF`);
    if (seen.has(name)) throw new Error(`schedule: "${name}" is listed twice; each file goes on the timeline once`);
    seen.add(name);
    clips.push({ name, at: +at.toFixed(4) });
  }
  const keep = only?.length ? clips.filter((c) => only.includes(c.name)) : clips;
  if (only?.length && keep.length !== only.length) {
    const missing = only.filter((n) => !keep.some((c) => c.name === n));
    throw new Error(`schedule has no clip ${missing.map((n) => `"${n}"`).join(", ")}`);
  }
  return { fps, clips: keep.sort((a, b) => a.at - b.at), skipped: input?.skipped ?? [] };
}

// A draft's content (draft_content.json, parsed) as a schedule. Pieces the steps cannot rebuild
// (a file used twice, a piece that starts inside its file or plays at another speed) are listed
// in skipped with the reason, never placed wrong.
export function fromDraft(draft, opts = {}) {
  const files = new Map();
  for (const kind of ["videos", "audios"]) for (const m of draft?.materials?.[kind] ?? []) if (m?.id && m.path) files.set(m.id, basename(m.path));
  const runs = new Map(); // file -> [{start, end, src0, src1}]
  for (const track of draft?.tracks ?? []) {
    if (!["video", "audio"].includes(track?.type)) continue;
    for (const s of track.segments ?? []) {
      const name = files.get(s.material_id);
      if (!name || !s.target_timerange) continue;
      const t = s.target_timerange, src = s.source_timerange ?? { start: 0, duration: t.duration };
      const list = runs.get(name) ?? [];
      list.push({ start: t.start, end: t.start + t.duration, src0: src.start, src1: src.start + src.duration, speed: src.duration / (t.duration || 1) });
      runs.set(name, list);
    }
  }
  const clips = [], skipped = [];
  for (const [name, pieces] of runs) {
    pieces.sort((a, b) => a.start - b.start);
    const joined = [];
    for (const p of pieces) {
      const last = joined.at(-1);
      if (last && Math.abs(last.end - p.start) < 1000 && Math.abs(last.src1 - p.src0) < 1000) { last.end = p.end; last.src1 = p.src1; } else joined.push({ ...p });
    }
    const why = joined.length > 1 ? `used ${joined.length} times` : joined[0].src0 > 1000 ? "starts inside the file (trimmed)" : Math.abs(joined[0].speed - 1) > 0.01 ? "plays at another speed" : null;
    if (why) skipped.push({ name, reason: why });
    else clips.push({ name, at: joined[0].start / US });
  }
  if (!clips.length) throw new Error(`the draft has no video or audio piece the steps can rebuild${skipped.length ? ` (${skipped.map((s) => `${s.name}: ${s.reason}`).join("; ")})` : ""}`);
  return normalize({ fps: draft.fps ?? 30, clips, skipped }, opts);
}

// Where 剪映 for Mac keeps its drafts.
export const draftsDir = (env = process.env) => join(env.HOME || homedir(), "Movies", "JianyingPro", "User Data", "Projects", "com.lveditor.draft");

function readDraft(file, opts) {
  let draft;
  try { draft = JSON.parse(readFileSync(file, "utf8")); } catch {
    throw new Error(`${file} is not readable JSON: 剪映 encrypts a draft's content once it has opened the draft. Use a copy saved before it was opened, or write the schedule as JSON`);
  }
  return fromDraft(draft, opts);
}

// A schedule from a JSON schedule, a draft_content.json, a draft folder or a draft's name.
export function loadSchedule(src, { env = process.env, only } = {}) {
  if (src && typeof src === "object") return normalize(src, { only });
  const s = String(src ?? "").trim();
  if (!s) throw new Error("schedule source: a schedule JSON file, a draft folder or a draft name");
  const path = existsSync(s) ? s : join(draftsDir(env), s);
  if (!existsSync(path)) throw new Error(`no schedule file, draft folder or draft named "${s}" (drafts are in ${draftsDir(env)})`);
  if (statSync(path).isDirectory()) return readDraft(join(path, "draft_content.json"), { only });
  const text = readFileSync(path, "utf8");
  let json;
  try { json = JSON.parse(text); } catch { return readDraft(path, { only }); }
  return json?.tracks && json?.materials ? fromDraft(json, { only }) : normalize(json, { only });
}

// The clips split among at most `cursors` cursors, round-robin in time order, so each cursor gets
// a share of early and late targets. Each group is named for its cursor on screen.
export function split(clips, cursors = MAX_CURSORS) {
  const n = Math.max(1, Math.min(MAX_CURSORS, Math.floor(cursors) || 1, clips.length));
  const groups = Array.from({ length: n }, () => []);
  clips.forEach((c, i) => groups[i % n].push(c));
  return groups.map((g) => ({ cursor: cursorName(g), clips: g }));
}

function cursorName(group) {
  const first = group[0].name.replace(/\.[^.]+$/, "").slice(0, 16);
  return group.length > 1 ? `${first} +${group.length - 1}` : first;
}

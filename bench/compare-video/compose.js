#!/usr/bin/env node
// Side-by-side comparison videos from the recorded takes.
//
//   node bench/compare-video/compose.js <scenario> [--out <dir>]        -> <out>/composed/<scenario>.mp4
//   node bench/compare-video/compose.js --reel [--order a,b,c] [--out <dir>] -> <out>/composed/reel.mp4
//
// A later round of one tool: --base <dir> takes the other tools' takes from an earlier round's
// results.json (a tool with any row in <out> uses only <out>'s rows); --label <tool>=<text> puts a
// pill with that text beside the tool's pane name and scoreboard column (repeatable); --height <px>
// scales the clips down on VideoToolbox (scale_vt) after composing; --codec h264 encodes with
// h264_videotoolbox instead of hevc_videotoolbox; --bitrate <rate> sets the video bitrate (default 10M at
// 1080p, 24M above); --privacy <file> blurs the boxes privacy.js found; --dest <dir> writes the clips there.
//
// A scenario clip is 3840x2160: the instruction on top, then OpenSkydive | Skydive | Freefall,
// each pane labelled with the tool and its model. The panes are synced at t0 (the moment each
// tool was given the instruction, from results.json) with PRE seconds before it; the band under
// each pane counts from t0 and stops at that tool's own result, which then shows as a PASS or FAIL
// badge with the pane outlined in the same colour. A pane whose tool ended early holds its last
// frame. The reel joins the scenario clips (scenarios/index.js order, else --order, else results
// order) and ends on a scoreboard card. Decoding, scaling and encoding run on VideoToolbox.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ORDER, SET, TOOLS } from "./drivers/index.js";
import { drawCards, rect, text } from "./lib/cards.js";
import { NOTE_H, noteFrames, parseNotes } from "./lib/notes.js";
import { autonomyNote, confirmCards, confirmNote } from "./lib/confirmMarks.js";
import { latest, outDir, readRows } from "./lib/results.js";
import { scenarioOrder } from "./lib/scenarios.js";
import { run } from "./lib/sh.js";

const W = 3840, H = 2160, PANE_W = 1074, PANE_H = 1800, PANE_Y = 250, BAND_Y = 2060, BAND_H = 100;
const GAP = Math.floor((W - 3 * PANE_W) / 4);
const paneX = (i) => GAP + i * (PANE_W + GAP);
const TAIL = 3.0, FPS = 30;
const BG = "#0d0f14", GREY = "#9aa3b2", GREEN = "#2ecc71", RED = "#e5484d";
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
// Seconds shown before t0 (--pre, default 1): a longer lead shows each tool taking the instruction, e.g. OpenSkydive's
// command bar with the typed line. Every pane must have that much recording before its t0.
const PRE = Math.max(0, Number(flag("--pre") ?? 1));
const HEIGHT = Number(flag("--height") ?? 0);
const H264 = flag("--codec") === "h264";
// --privacy <file>: boxes privacy.js found, per take file, blurred only while they show.
const PRIVACY = flag("--privacy") ? JSON.parse(readFileSync(flag("--privacy"), "utf8")) : {};
// --dest <dir>: write the clips there instead of <out>/composed (a public cut beside the private one).
const composedDir = (out) => flag("--dest") ?? join(out, "composed");
// A keyframe every 2 s: VideoToolbox's default (one every 0.4 s) spent the 1.6 Mbit/s web cut on keyframes (SSIM 0.987 -> 0.992).
const encFor = (h264) => [...(h264 ? ["-c:v", "h264_videotoolbox"] : ["-c:v", "hevc_videotoolbox", "-tag:v", "hvc1"]),
  "-b:v", flag("--bitrate") ?? (HEIGHT && HEIGHT <= 1080 ? "10M" : "24M"), "-g", String(2 * FPS), "-pix_fmt", "nv12", "-r", String(FPS)];
const ENC = encFor(H264);
// With --height the 3840x2160 composite is only an intermediate: keep it at master quality so --bitrate
// applies once, to the scaled file.
const MASTER = HEIGHT ? ["-c:v", "hevc_videotoolbox", "-tag:v", "hvc1", "-b:v", "40M", "-pix_fmt", "nv12", "-r", String(FPS)] : ENC;
// --label osd=第二轮 (repeatable): {tool: text}.
const LABELS = Object.fromEntries(args.flatMap((a, i) => (a === "--label" && args[i + 1]?.includes("=") ? [args[i + 1].split(/=(.*)/s).slice(0, 2)] : [])));
const LABEL_BG = "#f5a524";
const NOTES = parseNotes(args);
const pill = (cx, y, label) => [rect(cx - 120, y, 240, 72, LABEL_BG, 36), text(label, cx, y + 8, 46, "#0d0f14", "bold", "center")];

// Composed at 3840x2160; with --height the file is scaled on VideoToolbox and re-encoded.
async function finish(src, dst, enc = ENC) {
  if (!HEIGHT) return run("mv", ["-f", src, dst]);
  const w = Math.round((HEIGHT * W) / H / 2) * 2;
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-hwaccel", "videotoolbox", "-hwaccel_output_format", "videotoolbox_vld",
    "-i", src, "-vf", `scale_vt=w=${w}:h=${HEIGHT},hwdownload,format=nv12`, ...enc, "-movflags", "+faststart", "-y", dst], { timeout: 1800000 });
  rmSync(src, { force: true });
}

// Areas blurred in every pane of a scenario, in points of the recorded region (lib/clean.js RECT;
// the scenario's window is parked at the same place in every take). shortcuts-build: the user's
// own shortcut names in the library grid and the folder list; game-2048: Chrome's bookmarks bar
// (lead, 2026-12-17). Anything another window shows over these areas is blurred as well, unless privacy.js
// scanned the take for the scene's text (SCENE_TEXT). The folder list starts at y 420: on the second Mac its first
// folder sits at y 446 (round 8, 2026-12-22).
export const BLUR = {
  "shortcuts-build": [{ x: 262, y: 255, w: 520, h: 1070 }, { x: 25, y: 420, w: 215, h: 220 }],
  // Chrome's bookmarks bar (a bookmark title of the user's), measured at y 132-173 in the takes.
  "game-2048": [{ x: 0, y: 128, w: 800, h: 50 }],
  // Finder's sidebar (home folder name, device and volume names, tags); it scrolls, so a fixed
  // mask misses rows (round 2, 2026-12-18).
  // Takes from 2026-12-26 open the photos window without its sidebar (scenarios/rename-files.js): `before` limits
  // an area to takes started earlier.
  "rename-files": [{ x: 20, y: 240, w: 160, h: 1090, before: "2026-12-26" }],
};
// Public cut only (--privacy): areas blurred for a whole take of one tool. OpenSkydive's voice bar and HUD at the top
// of the region can show words dictated at the Mac for other apps (round 3, 2026-12-18).
export const PUBLIC_BLUR = { osd: [{ x: 30, y: 36, w: 700, h: 160 }] };
// A take typed into OpenSkydive's command bar (drivers/osd.js, row.osd_input "bar") must show the bar, its status
// capsule and result (founder 2026-12-25): its top strip is never blurred whole. The privacy pass (privacy.js boxes)
// and the frame-by-frame sheet check still cover it; fixed BLUR areas are cut to start under the strip.
export const BAR_STRIP = 200;
const barTake = (row) => row?.tool === "osd" && row?.osd_input === "bar";
export const publicBlur = (row) => (barTake(row) ? [] : PUBLIC_BLUR[row?.tool] ?? []);
const dated = (row, areas) => areas.filter((r) => !r.before || String(row?.started_at ?? "") < r.before);
export const fixedBlur = (row, all = [], areas = dated(row, all)) => (!barTake(row) ? areas : areas
  .filter((r) => r.y + r.h > BAR_STRIP).map((r) => (r.y >= BAR_STRIP ? r : { ...r, y: BAR_STRIP, h: r.y + r.h - BAR_STRIP })));
const REGION_W = 800;

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
const NAMES = { "html-page": "HTML page", "pdf-to-sheet": "PDF to sheet", "quicktime-scrub": "QuickTime scrub", "game-2048": "Game 2048" };
const title = (id) => NAMES[id] ?? id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

// The result a pane ends on: {label, color, end (s after t0)}.
function outcome(r) {
  if (!r) return { label: "NOT RECORDED", color: GREY, end: 0 };
  if (r.error || r.ms === undefined) return { label: "NO RESULT", color: GREY, end: 0 };
  // A slow readback (readback_ms over 1 s) makes the time coarse: shown in whole seconds with ± its duration.
  // Only a pass time has a resolution; a fail is the cap or the tool's own end.
  const res = r.pass ? r.readback_ms ?? 0 : 0;
  const time = res > 1000 ? `${Math.round(r.ms / 1000)} s ±${Math.ceil(res / 1000)}` : secs(r.ms);
  return { label: `${r.pass ? "PASS" : "FAIL"}  ${time}`, color: r.pass ? GREEN : RED, end: r.ms / 1000 };
}

export async function composeScenario(out, id, rows) {
  const takes = latest(rows)[id] ?? {};
  const tools = ORDER.map((t) => ({ id: t, row: takes[t] && existsSync(takes[t].file) ? takes[t] : null }));
  if (!tools.some((t) => t.row)) throw new Error(`no takes for ${id}`);
  for (const t of tools) t.out = outcome(t.row);
  // A tool's own done state can come after its pass (settled_ms, take.js): its pane runs on until it shows. The PASS
  // badge and the time stay at the readback.
  for (const t of tools) t.hold = Math.max(TAIL, t.row?.pass && t.row.settled_ms != null ? t.row.settled_ms / 1000 + 1.5 : 0);
  const short = tools.filter((t) => t.row && t.row.t0_offset_s < PRE);
  if (short.length) throw new Error(`--pre ${PRE}: ${short.map((t) => `${t.id} has ${t.row.t0_offset_s} s before t0`).join(", ")}`);
  const span = Math.max(...tools.map((t) => t.out.end + t.hold));
  const total = PRE + span;
  const tmp = join(tmpdir(), `osd-compose-${id}-${process.pid}`);
  mkdirSync(tmp, { recursive: true });
  const instruction = tools.find((t) => t.row)?.row.instruction ?? "";

  // Header and labels, drawn once; the panes go over the dark boxes.
  // The instruction fits the header (bold SF is about 0.53 em per character); a long one takes two
  // lines, split at the space nearest its middle.
  const quoted = `“${instruction}”`;
  const fit = (s, max) => Math.min(max, Math.floor((W - 1500) / (s.length * 0.53)));
  let lines = [quoted];
  if (fit(quoted, 58) < 44) {
    const mid = quoted.length / 2;
    let cut = quoted.indexOf(" ", Math.floor(mid));
    const back = quoted.lastIndexOf(" ", Math.floor(mid));
    if (cut < 0 || (back > 0 && mid - back < cut - mid)) cut = back;
    lines = [quoted.slice(0, cut), quoted.slice(cut + 1)];
  }
  const head = Math.min(...lines.map((l) => fit(l, lines.length > 1 ? 44 : 58)));
  const items = [...lines.map((l, k) => text(l, W / 2, lines.length > 1 ? 12 + k * (head + 10) : 36 + (58 - head) / 2, head, "#ffffff", "bold", "center")),
    text(title(id), 64, 48, 36, GREY, "regular"),
    text(tools.some((t) => t.row?.input_route === "voice") ? "same instruction: typed, spoken to Skydive · macOS" : "same typed instruction · macOS", W - 64, 48, 32, GREY, "regular", "right")];
  tools.forEach((t, i) => {
    const r = t.row;
    items.push(text(TOOLS[t.id].name, paneX(i) + PANE_W / 2, 132, 52, "#ffffff", "bold", "center"));
    if (LABELS[t.id]) items.push(...pill(paneX(i) + 140, 124, LABELS[t.id]));
    const how = r?.input_route === "voice" ? ` · spoken prompt${r.speech_ms ? ` ${secs(r.speech_ms)}` : ""}` : SET === "brains" && r?.tool_note ? ` · ${r.tool_note}` : "";
    items.push(text(r ? `${r.model ?? "model not shown"}${r.version ? ` · v${r.version.split(" ")[0]}` : ""}${how}${confirmNote(r)}${autonomyNote(t.id, tools.map((x) => x.row))}` : "", paneX(i) + PANE_W / 2, 196, 30, GREY, "regular", "center"));
    items.push(rect(paneX(i), PANE_Y, PANE_W, PANE_H, "#1a1d24"));
    if (!r) items.push(text("not recorded", paneX(i) + PANE_W / 2, PANE_Y + PANE_H / 2, 40, GREY, "regular", "center"));
  });
  const frames = [{ file: join(tmp, "bg.png"), w: W, h: H, bg: BG, items }];
  // Freefall's confirmation moments (lib/confirmMarks.js), overlaid on its pane while they last.
  const marks = tools.map((t, i) => confirmCards(t.row, tmp, PANE_W, PRE, i));
  for (const m of marks) frames.push(...m.frames);
  const notes = noteFrames(tools, NOTES, tmp, PANE_W);
  frames.push(...notes.filter(Boolean));

  // Timer band at 10 fps until every pane has its result.
  const n = Math.ceil((PRE + Math.max(...tools.map((t) => t.out.end)) + 0.3) * 10);
  for (let k = 0; k <= n; k++) {
    const at = k / 10 - PRE;
    const band = [];
    tools.forEach((t, i) => {
      const cx = paneX(i) + PANE_W / 2;
      if (!t.row) return;
      if (at >= t.out.end) {
        band.push(rect(cx - 260, 10, 520, 80, t.out.color, 40), text(t.out.label, cx, 20, 50, "#0d0f14", "mono", "center"));
      } else band.push(text(secs(Math.max(0, at) * 1000), cx, 14, 60, at < 0 ? GREY : "#ffffff", "mono", "center"));
    });
    frames.push({ file: join(tmp, `band-${String(k).padStart(5, "0")}.png`), w: W, h: BAND_H, bg: BG, items: band });
  }
  await drawCards(frames);

  const inputs = ["-loop", "1", "-framerate", String(FPS), "-t", total.toFixed(3), "-i", join(tmp, "bg.png"),
    "-framerate", "10", "-i", join(tmp, "band-%05d.png")];
  const chains = [];
  let last = "[0:v]", idx = 2;
  tools.forEach((t, i) => {
    if (!t.row) return;
    const start = Math.max(0, t.row.t0_offset_s - PRE);
    // trim_at_s (set by hand in results.json): from that recording time on, the pane holds its frame.
    // Include readback_ms so a slow readback (e.g. macOS appearance switch) never cuts the pane before the change shows.
    const rbS = t.row.pass && t.row.readback_ms > 1000 ? t.row.readback_ms / 1000 : 0;
    const len = Math.min(PRE + t.out.end + Math.max(rbS + TAIL, t.hold), t.row.trim_at_s ? t.row.trim_at_s - start : Infinity);
    inputs.push("-hwaccel", "videotoolbox", "-hwaccel_output_format", "videotoolbox_vld", "-ss", start.toFixed(3), "-t", len.toFixed(3), "-i", t.row.file);
    const edge = (PRE + t.out.end).toFixed(3);
    const k = PANE_W / REGION_W;
    // Blurred areas: one blurred copy of the pane shows through a mask with a drawbox per area (privacy
    // boxes timed with enable), so the cost stays flat however many boxes a take has; a split/crop/overlay
    // chain per box ran for hours on a take with 50+ boxes (html-page, 2026-12-19; as export-raw.js does).
    const area = (r, on = "") => {
      const x = Math.round(r.x * k / 2) * 2, y = Math.round(r.y * k / 2) * 2;
      const w = Math.max(8, Math.min(Math.round(r.w * k / 2) * 2, PANE_W - x)), h = Math.max(8, Math.min(Math.round(r.h * k / 2) * 2, PANE_H - y));
      return `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:c=white:t=fill${on}`;
    };
    // A take privacy.js scanned for the scene's text (SCENE_TEXT, boxes with scene: true) has timed boxes instead of BLUR's.
    const own = PRIVACY[t.row.file] ?? [], fixed = own.some((r) => r.scene) ? [] : fixedBlur(t.row, BLUR[id]);
    const areas = [...[...fixed, ...(flag("--privacy") ? publicBlur(t.row) : [])].map((r) => area(r)), ...own.map((r) =>
      area(r, `:enable='between(t,${(r.from_s - start).toFixed(2)},${(r.to_s - start).toFixed(2)})'`))];
    const blurs = areas.length ? `split=3[m${i}][b${i}][k${i}];[k${i}]format=gray,lut=y=0,${areas.join(",")}[a${i}];`
      + `[b${i}]boxblur=24:2:12:2[bb${i}];[bb${i}][a${i}]alphamerge[ba${i}];[m${i}][ba${i}]overlay=format=yuv420,` : "";
    // blur_ranges (set by hand in results.json, recording seconds): the whole pane is blurred then,
    // e.g. a tool opened a file browser with personal file names.
    const hide = (t.row.blur_ranges ?? []).map((r) => `boxblur=40:4:enable='between(t,${(r.from_s - start).toFixed(2)},${(r.to_s - start).toFixed(2)})',`).join("");
    chains.push(`[${idx}:v]scale_vt=w=${PANE_W}:h=${PANE_H},hwdownload,format=nv12,setpts=PTS-STARTPTS,${blurs || hide ? `format=yuv420p,${blurs}${hide}` : ""}`
      + `tpad=stop_mode=clone:stop_duration=${total.toFixed(3)},`
      + `drawbox=x=0:y=0:w=iw:h=ih:color=0x${t.out.color.slice(1)}:t=12:enable='gte(t,${edge})'[p${i}]`);
    chains.push(`${last}[p${i}]overlay=${paneX(i)}:${PANE_Y}:shortest=0[v${i}]`);
    last = `[v${i}]`;
    idx++;
    if (notes[i]) {
      inputs.push("-loop", "1", "-framerate", String(FPS), "-t", total.toFixed(3), "-i", notes[i].file);
      chains.push(`${last}[${idx}:v]overlay=${paneX(i)}:${PANE_Y + PANE_H - NOTE_H}[n${i}]`);
      last = `[n${i}]`;
      idx++;
    }
    for (const [j, c] of marks[i].cards.entries()) {
      inputs.push("-loop", "1", "-framerate", String(FPS), "-t", total.toFixed(3), "-i", c.file);
      chains.push(`${last}[${idx}:v]overlay=${paneX(i)}:${PANE_Y + 40}:enable='between(t,${c.from.toFixed(2)},${c.to.toFixed(2)})'[c${i}_${j}]`);
      last = `[c${i}_${j}]`;
      idx++;
    }
  });
  chains.push(`${last}[1:v]overlay=0:${BAND_Y}:eof_action=repeat,format=nv12[out]`);
  const dir = composedDir(out);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${id}.mp4`);
  const big = join(tmp, "full.mp4");
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", ...inputs, "-filter_complex", chains.join(";"), "-map", "[out]",
    "-t", total.toFixed(3), ...MASTER, "-movflags", "+faststart", "-y", big], { timeout: 1800000 });
  await finish(big, file);
  rmSync(tmp, { recursive: true, force: true });
  return { file, total, tools: tools.map((t) => ({ tool: t.id, result: t.out.label })) };
}

// Scoreboard card: one row per scenario, one column per tool, then the totals.
// enc: the scenario clips' codec, so the concat demuxer in reel() reads the card too (a card in
// another codec than the clips was silently dropped from the reel).
async function scoreboard(out, ids, rows, enc = ENC) {
  const best = latest(rows);
  const colX = (i) => 1500 + i * 760;
  const items = [text("Ten everyday Mac tasks, one instruction each", W / 2, 70, 64, "#ffffff", "bold", "center"),
    text("pass = an independent check of the app's state, never the agent's own answer; time = from the instruction to that check", W / 2, 160, 32, GREY, "regular", "center"),
    text("instructions typed to OpenSkydive and Freefall, spoken to Skydive (its time starts when the speech ends); ±n s = a slow check's own duration", W / 2, 205, 28, GREY, "regular", "center")];
  ORDER.forEach((t, i) => {
    items.push(text(TOOLS[t].name, colX(i), 300, 48, "#ffffff", "bold", "center"));
    if (LABELS[t]) items.push(...pill(colX(i) + 330, 292, LABELS[t]));
  });
  const totals = ORDER.map(() => ({ pass: 0, ms: [] }));
  ids.forEach((id, r) => {
    const y = 400 + r * 140;
    items.push(text(title(id), 220, y + 18, 44, "#ffffff", "regular"));
    ORDER.forEach((t, i) => {
      const o = outcome(best[id]?.[t]);
      if (o.color === GREEN) { totals[i].pass++; totals[i].ms.push(o.end); }
      items.push(rect(colX(i) - 250, y, 500, 90, o.color === GREY ? "#2a2e37" : o.color, 45),
        text(o.label, colX(i), y + 18, 40, o.color === GREY ? GREY : "#0d0f14", "mono", "center"));
    });
  });
  const ty = 400 + ids.length * 140 + 30;
  items.push(text("Passed", 220, ty + 10, 44, GREY, "bold"));
  totals.forEach((s, i) => {
    const v = s.ms.sort((a, b) => a - b), h = Math.floor(v.length / 2);
    const med = v.length ? (v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2) : undefined;
    items.push(text(`${s.pass}/${ids.length}${med !== undefined ? ` · median ${med.toFixed(1)} s` : ""}`, colX(i), ty + 10, 44, "#ffffff", "mono", "center"));
  });
  const png = join(composedDir(out), "scoreboard.png");
  await drawCards([{ file: png, w: W, h: H, bg: BG, items }]);
  const clip = join(composedDir(out), "scoreboard.mp4");
  const big = join(tmpdir(), `osd-scoreboard-${process.pid}.mp4`);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-loop", "1", "-framerate", String(FPS), "-t", "8", "-i", png, ...enc, "-y", big]);
  await finish(big, clip, enc);
  return clip;
}

async function reel(out, rows) {
  const order = flag("--order")?.split(",") ?? (await scenarioOrder());
  const have = Object.keys(latest(rows));
  const ids = (order.length ? order : have).filter((id) => have.includes(id));
  const clips = [];
  for (const id of ids) {
    const f = join(composedDir(out), `${id}.mp4`);
    if (!existsSync(f)) await composeScenario(out, id, rows);
    clips.push(f);
  }
  const first = clips[0] && (await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name", "-of", "csv=p=0", clips[0]]));
  clips.push(await scoreboard(out, ids, rows, first ? encFor(first === "h264") : ENC));
  const list = join(tmpdir(), `osd-reel-${process.pid}.txt`);
  writeFileSync(list, clips.map((c) => `file '${c.replace(/'/g, "'\\''")}'`).join("\n") + "\n");
  const file = join(composedDir(out), "reel.mp4");
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-hwaccel", "videotoolbox", "-f", "concat", "-safe", "0", "-i", list,
    ...ENC, "-movflags", "+faststart", "-y", file], { timeout: 3600000 });
  rmSync(list, { force: true });
  return { file, scenarios: ids };
}

async function main() {
  const out = outDir(process.argv);
  // --base: the earlier round's takes of every tool that has no row in <out>.
  const own = readRows(out), base = flag("--base") ? readRows(flag("--base")) : [];
  const mine = new Set(own.map((r) => r.tool));
  const rows = [...base.filter((r) => !mine.has(r.tool)), ...own];
  const id = args.find((a, i) => !a.startsWith("--") && !["--out", "--order", "--base", "--label", "--height", "--codec", "--privacy", "--dest", "--bitrate", "--pre"].includes(args[i - 1]));
  const res = args.includes("--reel") ? await reel(out, rows) : id ? await composeScenario(out, id, rows) : null;
  if (!res) { console.error("usage: compose.js <scenario> | --reel [--order a,b,c] [--out <dir>]"); return 2; }
  console.log(JSON.stringify(res, null, 1));
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) main().then((c) => process.exit(c), (e) => { console.error(e.stack || e.message); process.exit(1); });

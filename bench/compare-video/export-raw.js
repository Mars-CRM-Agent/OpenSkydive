#!/usr/bin/env node
// Public copies of the raw takes: each kept take whole, unedited apart from privacy blur.
//
//   node bench/compare-video/export-raw.js --base <dir> --out <dir> --privacy <public-blur.json> --dest <dir> [--bitrate 6M]
//
// The kept takes are the ones compose.js uses: OpenSkydive from --out, Skydive and Freefall from --base
// (the first round). Each becomes <dest>/<scenario>-<tool>.mp4 at the recorded size: compose.js BLUR areas
// and compose.js PUBLIC_BLUR areas of the tool for the whole take, privacy.js boxes while they show; H.264 on VideoToolbox so every browser plays it, faststart.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as compose from "./compose.js";
const { BLUR } = compose, PUBLIC_BLUR = compose.PUBLIC_BLUR ?? {};
import { latest, readRows } from "./lib/results.js";
import { run } from "./lib/sh.js";

const REGION_W = 800;

async function size(file) {
  const [w, h] = (await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file])).trim().split(",").map(Number);
  return { w, h };
}

// One blurred copy of the frame shows through a grey mask: each area is a drawbox on the mask, timed
// with enable, so the cost stays flat however many boxes a take has (a split/crop/overlay chain per
// box ran for hours on takes with 50+ boxes).
export async function exportTake(row, boxes, file, bitrate = "6M") {
  const { w: W, h: H } = await size(row.file);
  const k = W / REGION_W;
  const area = (r, on = "") => {
    const x = Math.round(r.x * k / 2) * 2, y = Math.round(r.y * k / 2) * 2;
    const w = Math.max(8, Math.min(Math.round(r.w * k / 2) * 2, W - x)), h = Math.max(8, Math.min(Math.round(r.h * k / 2) * 2, H - y));
    return `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:c=white:t=fill${on}`;
  };
  // Boxes privacy.js found for the scene's text (scene: true) replace BLUR's fixed areas, as in compose.js.
  const marks = [...(boxes.some((r) => r.scene) ? [] : BLUR[row.scenario] ?? []).map((r) => area(r)),
    ...(PUBLIC_BLUR[row.tool] ?? []).map((r) => area(r)),
    ...boxes.map((r) => area(r, `:enable='between(t,${r.from_s.toFixed(2)},${r.to_s.toFixed(2)})'`))];
  const vf = marks.length
    ? `[0:v]format=yuv420p,split=3[m][b][k];[k]format=gray,lut=y=0,${marks.join(",")}[a];[b]boxblur=24:2:12:2[bb];[bb][a]alphamerge[ba];[m][ba]overlay=format=yuv420,format=nv12[v]`
    : "[0:v]format=nv12[v]";
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-hwaccel", "videotoolbox", "-i", row.file, "-filter_complex", vf, "-map", "[v]", "-an",
    "-c:v", "h264_videotoolbox", "-b:v", bitrate, "-movflags", "+faststart", "-y", file], { timeout: 1800000 });
  return file;
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const [base, out, dest] = [flag("--base"), flag("--out"), flag("--dest")];
  if (!base || !out || !dest) { console.error("usage: export-raw.js --base <dir> --out <dir> --privacy <file> --dest <dir> [--bitrate 6M]"); return 2; }
  const privacy = flag("--privacy") ? JSON.parse(readFileSync(flag("--privacy"), "utf8")) : {};
  const own = latest(readRows(out)), first = latest(readRows(base));
  mkdirSync(dest, { recursive: true });
  for (const id of new Set([...Object.keys(own), ...Object.keys(first)])) {
    for (const [tool, row] of [["osd", own[id]?.osd], ["skydive", first[id]?.skydive], ["freefall", first[id]?.freefall]]) {
      if (!row || !existsSync(row.file)) continue;
      const file = join(dest, `${id}-${tool}.mp4`);
      if (existsSync(file) && !args.includes("--force")) continue;
      if (!privacy[row.file]) console.warn(`${id}/${tool}: no privacy scan for this take`);
      await exportTake(row, privacy[row.file] ?? [], file, flag("--bitrate") ?? "6M");
      console.log(`${id}/${tool} -> ${file}`);
    }
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) main().then((c) => process.exit(c), (e) => { console.error(e.stack || e.message); process.exit(1); });

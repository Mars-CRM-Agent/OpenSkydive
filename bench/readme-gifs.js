#!/usr/bin/env node
// GIFs of the everyday benchmark's side-by-side recordings for the READMEs, and the README block that shows them.
//   node bench/readme-gifs.js [--upload] [--force] [--only <scenario>[,<scenario>]] [--readme-only]
// Reads site/benchmarks/everyday.json (written by bench/site-everyday.js). For each task whose clip has no GIF yet in
// bench/results/readme-gifs.json (or with --force), it downloads the public clip, cuts it from the instruction to a
// few seconds after the last passing tool, speeds it up to at most MAX_SHOWN seconds, holds the clip's final frame
// (every tool's result) and writes a GIF: VideoToolbox decodes and scales, ffmpeg's palette makes the GIF. A GIF over
// MAX_BYTES is made again at a lower frame rate, then a smaller width. With --upload each GIF goes to MEDIA_BUCKET as
// <scenario>-<8 hex of the GIF's SHA-1>.gif, never over an existing object. Then the block between the everyday markers
// of the three READMEs is written again (bench/readme-everyday.js). GIFs live in the public media bucket, beside the
// site's clips, so the repository does not grow by ~30 MB on every recut.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LANGS, readmeFile, render, splice } from "./readme-everyday.js";

const ROOT = new URL("../", import.meta.url).pathname;
const DATA = `${ROOT}site/benchmarks/everyday.json`;
const MANIFEST = `${ROOT}bench/results/readme-gifs.json`;
const MEDIA_BUCKET = "gs://mars-crm-public-media/openskydive-media/readme-gifs/";
const MEDIA_URL = "https://storage.googleapis.com/mars-crm-public-media/openskydive-media/readme-gifs/";
const WORK = join(process.env.TMPDIR ?? tmpdir(), "openskydive-readme-gifs");
// GitHub proxies README images through camo, which refuses large files: stay well under 5 MB.
const MAX_BYTES = 4.5 * 1024 * 1024;
const MAX_SHOWN = 14; // seconds of sped-up action before the held last frame
const TAIL = 5; // seconds kept after the last passing tool, so its PASS stamp is on screen
const HOLD = 2.5; // seconds the final frame is held
const TRIES = [{ width: 720, fps: 10 }, { width: 720, fps: 8 }, { width: 640, fps: 8 }, { width: 560, fps: 7 }];
// Anchor of the first insertion: the README title, right after the user demos at the top of each README.
const BEFORE = "# OpenSkydive\n";

const args = process.argv.slice(2), has = (n) => args.includes(n), flag = (n) => (has(n) ? args[args.indexOf(n) + 1] : null);
const run = (cmd, a) => execFileSync(cmd, a, { stdio: ["ignore", "pipe", "inherit"] }).toString();
const duration = (f) => Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).trim());
const sha8 = (f) => createHash("sha1").update(readFileSync(f)).digest("hex").slice(0, 8);

function download(s) {
  const f = join(WORK, `${s.clip}.mp4`);
  if (!existsSync(f)) run("curl", ["-sSfL", "-o", f, s.video_url]);
  return f;
}

// Cut [0, end], speed it up by `speed`, append the last frame held for HOLD seconds, write a GIF.
function encode(src, out, { end, speed, width, fps }) {
  const len = duration(src);
  const vt = (w) => `scale_vt=w=${w}:h=-2,hwdownload,format=nv12`;
  const graph = [
    `[0:v]trim=end=${end},setpts=(PTS-STARTPTS)/${speed},${vt(width)},fps=${fps},format=yuv420p,setsar=1[run]`,
    `[1:v]${vt(width)},fps=${fps},trim=end_frame=1,tpad=stop_mode=clone:stop_duration=${HOLD},format=yuv420p,setsar=1[hold]`,
    `[run][hold]concat=n=2:v=1,split[a][b]`,
    `[a]palettegen=max_colors=128:stats_mode=diff[p]`,
    `[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
  ].join(";");
  const vtIn = ["-hwaccel", "videotoolbox", "-hwaccel_output_format", "videotoolbox_vld"];
  run("ffmpeg", ["-v", "error", "-y", ...vtIn, "-t", String(end + 0.5), "-i", src,
    ...vtIn, "-ss", String(Math.max(0, len - 0.3)), "-i", src, "-filter_complex", graph, "-loop", "0", out]);
  return statSync(out).size;
}

function makeGif(s) {
  const src = download(s);
  const len = duration(src);
  const passes = s.results.filter((r) => r.pass).map((r) => r.seconds);
  // The clip starts about a second before the instruction ends; TAIL covers that and the stamp.
  const end = Math.min(len, Math.max(...passes, 0) + TAIL);
  const speed = Math.max(1, Math.ceil(end / MAX_SHOWN));
  for (const t of TRIES) {
    const out = join(WORK, `${s.id}-${t.width}-${t.fps}.gif`);
    const bytes = encode(src, out, { end, speed, ...t });
    console.log(`${s.id}: ${t.width}px ${t.fps} fps ${speed}× ${end.toFixed(1)} s of ${len.toFixed(1)} s -> ${(bytes / 1048576).toFixed(2)} MB`);
    if (bytes <= MAX_BYTES) return { out, bytes, speed, shown_seconds: Math.round((end / speed + HOLD) * 10) / 10, source_seconds: Math.round(end * 10) / 10, ...t };
  }
  throw new Error(`${s.id}: no GIF under ${MAX_BYTES} bytes`);
}

function upload(file, name) {
  const dst = `${MEDIA_BUCKET}${name}`;
  try { execFileSync("gcloud", ["storage", "objects", "describe", dst], { stdio: "ignore" }); console.log(`kept ${dst}`); return; } catch {}
  execFileSync("gcloud", ["storage", "cp", file, dst, "--content-type=image/gif", "--cache-control=public, max-age=86400"], { stdio: "inherit" });
}

const data = JSON.parse(readFileSync(DATA, "utf8"));
const gifs = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : {};
if (!has("--readme-only")) {
  mkdirSync(WORK, { recursive: true });
  const only = flag("--only")?.split(",");
  for (const s of data.scenarios) {
    if (only && !only.includes(s.id)) continue;
    if (!has("--force") && gifs[s.id]?.clip === s.clip) continue;
    const g = makeGif(s);
    const name = `${s.id}-${sha8(g.out)}.gif`;
    if (has("--upload")) upload(g.out, name);
    else console.log(`not uploaded (no --upload): ${g.out} would be ${MEDIA_URL}${name}`);
    gifs[s.id] = { clip: s.clip, gif: name, url: `${MEDIA_URL}${name}`, bytes: g.bytes, width: g.width, fps: g.fps,
      speed: g.speed, source_seconds: g.source_seconds, shown_seconds: g.shown_seconds };
  }
  writeFileSync(MANIFEST, JSON.stringify(gifs, null, 1) + "\n");
}
for (const lang of LANGS) {
  const f = `${ROOT}${readmeFile(lang)}`;
  writeFileSync(f, splice(readFileSync(f, "utf8"), render(lang, data, gifs), BEFORE));
}
const total = data.scenarios.reduce((n, s) => n + (gifs[s.id]?.bytes ?? 0), 0);
console.log(`READMEs written; ${data.scenarios.length} GIFs, ${(total / 1048576).toFixed(1)} MB in all`);

// QuickTime find_color (merged steps, merge.js): find the first frame of the open movie whose picture is
// mostly one named colour, locally, then seek there and pause. One call instead of a contact sheet, a
// narrower contact sheet and a seek (three model turns). The scan decodes on the GPU (VideoToolbox) and
// reads 8x8 RGB thumbnails as raw pixels: a coarse pass at 10 fps, then a fine pass at 60 fps over the
// tenth of a second before the first hit, so the time found is within one 60 fps step of the change.
import { execFile } from "node:child_process";

export const COLORS = ["red", "green", "blue", "yellow", "white", "black"];
const SIDE = 8, FRAME = SIDE * SIDE * 3;

// Whether a frame's mean colour is the named one.
export function isColor(name, [r, g, b]) {
  switch (name) {
    case "red": return r >= 140 && g <= 0.55 * r && b <= 0.55 * r;
    case "green": return g >= 120 && r <= 0.6 * g && b <= 0.6 * g;
    case "blue": return b >= 120 && r <= 0.6 * b && g <= 0.7 * b;
    case "yellow": return r >= 150 && g >= 150 && b <= 0.5 * Math.min(r, g);
    case "white": return r >= 200 && g >= 200 && b >= 200;
    case "black": return r <= 40 && g <= 40 && b <= 40;
    default: return false;
  }
}

// Mean RGB of each 8x8 frame in a raw rgb24 buffer.
export function means(buf) {
  const out = [];
  for (let o = 0; o + FRAME <= buf.length; o += FRAME) {
    let r = 0, g = 0, b = 0;
    for (let i = o; i < o + FRAME; i += 3) { r += buf[i]; g += buf[i + 1]; b += buf[i + 2]; }
    const n = SIDE * SIDE;
    out.push([r / n, g / n, b / n]);
  }
  return out;
}

const rawFrames = (ffmpeg, file, start, span, fps) => new Promise((ok, fail) => {
  const args = ["-hide_banner", "-loglevel", "error", "-hwaccel", "videotoolbox", "-ss", String(start), "-t", String(span), "-i", file,
    "-vf", `fps=${fps},scale=${SIDE}:${SIDE},format=rgb24`, "-f", "rawvideo", "-"];
  execFile(ffmpeg, args, { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, timeout: 30000 }, (e, stdout) => (e ? fail(e) : ok(stdout)));
});

// The time of the first frame of `color` in [start, end), or null. frames(start, span, fps) -> Buffer.
export async function firstColorTime(color, { start, end, frames }) {
  const coarse = means(await frames(start, end - start, 10));
  const i = coarse.findIndex((m) => isColor(color, m));
  if (i < 0) return null;
  const hit = start + i / 10;
  const from = Math.max(start, hit - 0.1);
  const fine = means(await frames(from, hit - from + 0.02, 60));
  const j = fine.findIndex((m) => isColor(color, m));
  return +(j < 0 ? hit : from + j / 60).toFixed(3);
}

export const rawFramesOf = (ffmpeg, file) => (start, span, fps) => rawFrames(ffmpeg, file, start, span, fps);

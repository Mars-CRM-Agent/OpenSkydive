// Recordings for bench/voice-terse/live.js, made on a Mac: each case's lines with `say` (Tingting) into
// <out>/<case>-<n>.wav, and the case on one timeline (6 s lead, lines at the case's times) into <out>/<case>.wav.
//   node bench/voice-terse/make-clips.js <out dir>
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { CASES } from "./cases.js";

const out = process.argv[2] ?? "clips", FFMPEG = process.env.FFMPEG || "ffmpeg";
mkdirSync(out, { recursive: true });
for (const [name, c] of Object.entries(CASES)) {
  const parts = c.say.map((line, i) => {
    const aiff = join(out, `${name}-${i + 1}.aiff`), wav = join(out, `${name}-${i + 1}.wav`);
    execFileSync("say", ["-v", "Tingting", "-r", "190", "-o", aiff, line]);
    execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-i", aiff, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav]);
    rmSync(aiff);
    return wav;
  });
  const end = 6 + c.at.at(-1) + 8;
  const inputs = parts.flatMap((p) => ["-i", p]);
  const delays = parts.map((_, i) => `[${i}:a]adelay=${(6 + c.at[i]) * 1000}:all=1[a${i}]`).join(";");
  const mix = `${delays};${parts.map((_, i) => `[a${i}]`).join("")}amix=inputs=${parts.length}:normalize=0,apad=whole_dur=${end}[m]`;
  execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", mix, "-map", "[m]", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", join(out, `${name}.wav`)]);
  console.log(`${name}: ${parts.length} lines, ${end} s`);
}

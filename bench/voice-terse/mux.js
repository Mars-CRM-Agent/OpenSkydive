// Sound for a recorded round (bench/voice-terse/live.js): the screen recording, what the app played (its speech track,
// OPENSKYDIVE_SPEECH_WAV, time zero in speech.log's "track <epoch>" line) and the instructions it was fed (the voice
// file, which starts with the take: the service log's "speech began on mars N ms into the take" line, 6 s lead).
// Video is copied; only the audio is encoded.
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export function mux({ dir, video, recAt, voice, out, ffmpeg = "ffmpeg" }) {
  const speech = join(dir, "speech.wav");
  const trackAt = Number(/track (\d+(?:\.\d+)?)/.exec(readFileSync(join(dir, "speech.log"), "utf8"))?.[1]) * 1000;
  const began = /^(\S+) \d+ voice: speech began on mars (\d+) ms into the take/m.exec(readFileSync(join(dir, "openskydive.log"), "utf8"));
  const takeAt = began ? Date.parse(began[1]) - Number(began[2]) : null;
  const inputs = ["-i", video], mix = [];
  if (existsSync(speech) && trackAt) { inputs.push("-itsoffset", String((trackAt - recAt) / 1000), "-i", speech); mix.push(`[${mix.length + 1}:a]aresample=48000[a${mix.length}]`); }
  if (takeAt) { inputs.push("-itsoffset", String((takeAt - recAt) / 1000), "-i", voice); mix.push(`[${mix.length + 1}:a]aresample=48000,volume=0.6[a${mix.length}]`); }
  if (!mix.length) throw new Error("no sound to add");
  const graph = `${mix.join(";")};${mix.map((_, i) => `[a${i}]`).join("")}amix=inputs=${mix.length}:normalize=0[m]`;
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", graph, "-map", "0:v", "-map", "[m]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", out]);
}

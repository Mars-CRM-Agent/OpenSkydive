#!/usr/bin/env node
// Builds the clips of a voice latency run (bench/voicelat/README.md): each scenario of a set file is one 16 kHz
// mono WAV the app plays into a take (OPENSKYDIVE_VOICE_FILE), its lines spoken by macOS `say` with the scenario's
// gaps of silence between them. --noise <dBFS> lays steady room noise under the whole clip (a real microphone
// never hears digital silence; the app's own sound gate measures the pause against it). Writes <out>/manifest.json
// with, per scenario, the file and where each line's speech ends (seconds from the clip start).
//   node bench/voicelat/make.js <set.json> --out <dir> [--noise -42] [--voice Tingting]
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const set = JSON.parse(readFileSync(resolve(argv[0] ?? ""), "utf8"));
const out = resolve(flag("out", ""));
const noise = flag("noise") === undefined ? null : Number(flag("noise"));
const voice = flag("voice", "Tingting");
const LEAD = 0.6; // silence before the first word, s
const TAIL = 1.0; // silence after the last word (the app adds 3 s more), s
mkdirSync(out, { recursive: true });

const ff = (...a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);
const duration = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());

// Where speech ends in a WAV: the end of the last stretch silencedetect does not call silence.
function speechEnd(file) {
  let log = "";
  try { log = execFileSync("ffmpeg", ["-hide_banner", "-i", file, "-af", "silencedetect=n=-45dB:d=0.15", "-f", "null", "-"], { stdio: ["ignore", "pipe", "pipe"] }).toString(); } catch (e) { log = String(e.stderr ?? ""); }
  const starts = [...String(log).matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const total = duration(file);
  const last = starts.at(-1);
  return last !== undefined && total - last < 1.5 ? last : total;
}

const manifest = { voice, noise, scenarios: [] };
for (const sc of set.scenarios) {
  const parts = [], ends = [];
  let at = LEAD;
  parts.push({ silence: LEAD });
  sc.lines.forEach((line, i) => {
    const raw = join(out, `${sc.id}-${i}.wav`);
    execFileSync("say", ["-v", voice, "-o", `${raw}.aiff`, line]);
    ff("-i", `${raw}.aiff`, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", raw);
    ends.push(+(at + speechEnd(raw)).toFixed(3));
    at += duration(raw);
    parts.push({ file: raw });
    const gap = i < sc.lines.length - 1 ? (sc.gaps?.[i] ?? set.gap ?? 4) : TAIL;
    parts.push({ silence: gap });
    at += gap;
  });
  const list = join(out, `${sc.id}.txt`);
  writeFileSync(list, parts.map((p) => p.file ? `file '${p.file}'` : `file '${silence(p.silence)}'`).join("\n") + "\n");
  const clean = join(out, `${sc.id}.clean.wav`), file = join(out, `${sc.id}.wav`);
  ff("-f", "concat", "-safe", "0", "-i", list, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", clean);
  if (noise === null) ff("-i", clean, "-c", "copy", file);
  else ff("-i", clean, "-f", "lavfi", "-i", `anoisesrc=color=pink:sample_rate=16000:amplitude=${(10 ** (noise / 20)).toFixed(5)}`, "-filter_complex", "[0][1]amix=inputs=2:duration=first:normalize=0", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", file);
  manifest.scenarios.push({ id: sc.id, lines: sc.lines, file, ends, length: +duration(file).toFixed(3) });
}
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 1));
console.log(`${manifest.scenarios.length} clips in ${out}${noise === null ? "" : ` (room noise ${noise} dBFS)`}`);

function silence(s) {
  const f = join(out, `silence-${s}.wav`);
  ff("-f", "lavfi", "-i", `anullsrc=r=16000:cl=mono`, "-t", String(s), "-c:a", "pcm_s16le", f);
  return f;
}

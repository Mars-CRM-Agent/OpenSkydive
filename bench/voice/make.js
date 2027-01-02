#!/usr/bin/env node
// Builds a voice test set for realtime audio (docs/voice-realtime.md): every line of bench/voice/corpus.json
// spoken by each voice as 16 kHz mono PCM16 WAV and, with --record, also played through the speakers and recorded
// through a microphone, so the set carries a real room (speaker, distance, noise) as the app's microphone would.
//   node bench/voice/make.js --out <dir> [--tts-cmd "<command>"] [--tts-name <name>] [--no-say]
//                            [--record "<microphone name>"] [--volume <0-100>]
// Voices: macOS `say` (Tingting for Chinese, Samantha for English) unless --no-say, and any TTS command given by
// --tts-cmd, run through /bin/sh with {text} (a file holding the line), {out} (a WAV to write) and {lang} (zh or
// en) filled in. --record names an input device as ffmpeg's avfoundation lists it; output goes to the default
// speakers, at --volume while recording (default and cap 8, founder 2026-12-29: room playback must stay near silent;
// the previous volume is restored, at most 8). Writes <dir>/manifest.json for run.js.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const out = resolve(arg("out", ""));
// Output volume for room playback: the request (default the cap), never above VOLUME_CAP; a bad value falls back to it.
const VOLUME_CAP = 8;
function cappedVolume(requested) {
  const n = Number(requested ?? VOLUME_CAP);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), VOLUME_CAP) : VOLUME_CAP;
}

if (!arg("out")) { console.error("usage: node bench/voice/make.js --out <dir> [--tts-cmd <cmd>] [--record <microphone>]"); process.exit(2); }
const corpus = JSON.parse(readFileSync(new URL("corpus.json", import.meta.url), "utf8"));
const SAY = { zh: "Tingting", en: "Samantha" };
const voices = [];
if (!process.argv.includes("--no-say")) voices.push({ name: "say", speak: (text, file, lang) => sayTo(text, file, lang) });
if (arg("tts-cmd")) voices.push({ name: arg("tts-name", "tts"), speak: (text, file, lang) => ttsTo(text, file, lang) });

function sayTo(text, file, lang) {
  execFileSync("say", ["-v", SAY[lang], "-o", `${file}.aiff`, text]);
  pcm16(`${file}.aiff`, file);
}

function ttsTo(text, file, lang) {
  const textFile = `${file}.txt`;
  writeFileSync(textFile, text);
  const cmd = arg("tts-cmd").replaceAll("{text}", q(textFile)).replaceAll("{out}", q(`${file}.src.wav`)).replaceAll("{lang}", lang);
  execFileSync("/bin/sh", ["-c", cmd], { stdio: ["ignore", "ignore", "inherit"] });
  pcm16(`${file}.src.wav`, file);
}

const q = (s) => `'${s.replaceAll("'", "'\\''")}'`;
const pcm16 = (src, dst) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", src, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", dst]);
const seconds = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The avfoundation index of the microphone whose name contains `name`.
function microphone(name) {
  let list = "";
  try { execFileSync("ffmpeg", ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""], { stdio: "pipe" }); } catch (e) { list = String(e.stderr); }
  const audio = list.split("audio devices:")[1] ?? "";
  const m = [...audio.matchAll(/\[(\d+)\] (.+)/g)].find((x) => x[2].toLowerCase().includes(name.toLowerCase()));
  if (!m) throw new Error(`no microphone named "${name}" in:\n${audio}`);
  return m[1];
}

// Plays `src` through the speakers while the microphone records it, with a little room before and after.
async function record(src, dst, device) {
  const rec = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "avfoundation", "-i", `:${device}`,
    "-t", String(seconds(src) + 1.4), "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", dst], { stdio: "ignore" });
  const done = new Promise((r) => rec.on("exit", r));
  await sleep(500);
  execFileSync("afplay", [src]);
  await done;
}

const sets = [];
for (const v of voices) {
  const dir = join(out, "clean", v.name);
  mkdirSync(dir, { recursive: true });
  const set = { name: `${v.name}/clean`, voice: v.name, kind: "clean", scenarios: [] };
  for (const s of corpus.scenarios) {
    const steps = s.steps.map((step, i) => {
      const file = join(dir, `${s.id}-${i + 1}.wav`);
      if (!existsSync(file)) { console.error(`${v.name}: ${s.id} ${i + 1}`); v.speak(step.text, file, s.lang); }
      return { ...step, file: file.slice(out.length + 1) };
    });
    set.scenarios.push({ id: s.id, lang: s.lang, steps });
  }
  sets.push(set);
}

if (arg("record")) {
  await import("../../src/test-mac-only.js"); // plays aloud
  const device = microphone(arg("record"));
  const volume = cappedVolume(arg("volume"));
  const before = execFileSync("osascript", ["-e", "output volume of (get volume settings)"]).toString().trim();
  execFileSync("osascript", ["-e", `set volume output volume ${volume}`]);
  try {
    for (const clean of [...sets]) {
      const set = { ...clean, name: `${clean.voice}/room`, kind: "room", scenarios: [] };
      mkdirSync(join(out, "room", clean.voice), { recursive: true });
      for (const s of clean.scenarios) {
        const steps = [];
        for (const step of s.steps) {
          const file = step.file.replace(/^clean\//, "room/");
          console.error(`record ${file}`);
          await record(join(out, step.file), join(out, file), device);
          steps.push({ ...step, file });
        }
        set.scenarios.push({ ...s, steps });
      }
      sets.push(set);
    }
  } finally {
    execFileSync("osascript", ["-e", `set volume output volume ${cappedVolume(before)}`]);
  }
}

writeFileSync(join(out, "manifest.json"), JSON.stringify({ created: new Date().toISOString(), sets }, null, 2));
console.log(`${sets.length} sets, ${sets.reduce((n, s) => n + s.scenarios.reduce((m, x) => m + x.steps.length, 0), 0)} lines: ${join(out, "manifest.json")}`);

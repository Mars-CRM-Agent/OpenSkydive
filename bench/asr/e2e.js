#!/usr/bin/env node
// Voice take to first action, end to end on macOS: a test copy of OpenSkydive.app hears a recording in voice mode
// (OPENSKYDIVE_VOICE_FILE, no microphone, no focus taken) against a service already serving on --port, and the
// service log says when speech began, when the first words came, when the take was checked and when the first
// action ran (an early open, or the planner's first tool). Run it inside the live-test queue, e.g.
//   openskydive queue --app com.apple.calculator -- node bench/asr/e2e.js --app <OpenSkydive.app> --label after \
//     --engine x-asr-zh-en --port 18911 --clips <a.wav>,<b.wav> --reps 3 --json <file>
// The engine is set for the test copy only (an argument-domain default), never in the user's settings.
import "../../src/test-mac-only.js";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, basename } from "node:path";
import { macArgs, quietEnv } from "../quiet.js"; // the test copy speaks into a file, not the room

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const app = arg("app"), port = Number(arg("port", 18911)), engine = arg("engine", "x-asr-zh-en"), label = arg("label", "run");
const clips = (arg("clips") ?? "").split(",").filter(Boolean);
const reps = Number(arg("reps", 3));
const quit = (arg("quit", "Calculator")).split(",").filter(Boolean);
if (!app || !clips.length) { console.error("usage: node bench/asr/e2e.js --app <OpenSkydive.app> --clips <wav,...> [--engine id] [--port n] [--reps n]"); process.exit(2); }
const LOG = arg("log", join(homedir(), ".local/state/openskydive/openskydive.log")); // the service's log (a test service: its own dir)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const servicePid = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]).toString().trim().split("\n")[0];

function linesSince(offset) {
  const buf = readFileSync(LOG);
  return buf.subarray(offset).toString("utf8").split("\n").filter((l) => l.split(" ")[1] === servicePid);
}
const at = (line) => Date.parse(line.split(" ")[0]);
const first = (lines, re) => lines.find((l) => re.test(l));

async function take(clip) {
  for (const a of quit) { try { execFileSync("osascript", ["-e", `if application "${a}" is running then quit application "${a}"`]); } catch { /* not running */ } }
  await sleep(1500);
  const offset = statSync(LOG).size;
  const started = Date.now();
  const env = { OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_VOICE_FILE: clip, ...quietEnv(join(arg("json") ? join(arg("json"), "..") : tmpdir(), `${label}-${basename(clip, ".wav")}-${started}-speech.wav`)) };
  execFileSync("open", ["-n", "-g", ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), app, "--args", "--voice", "-speechEngine", engine, ...macArgs()]);
  let lines = [];
  while (Date.now() - started < 60000) {
    await sleep(500);
    lines = linesSince(offset);
    if (first(lines, / status (done|failed|stopped)\b/)) break;
  }
  try { execFileSync("pkill", ["-f", `${app}/Contents/MacOS/OpenSkydive`]); } catch { /* gone */ }
  const onset = first(lines, /voice: speech began/), words = first(lines, /voice: first words/);
  const intent = first(lines, /agent intent /), planning = first(lines, / status planning/);
  const early = first(lines, /voice early: opened/), tool = first(lines, / tool started /), done = first(lines, / status (done|failed|stopped)/);
  const action = [early, tool].filter(Boolean).sort((a, b) => at(a) - at(b))[0];
  const since = (l) => (l && onset ? at(l) - at(onset) : null);
  return {
    label, engine, clip: basename(clip), firstWordsMs: since(words), intentMs: since(intent), planningMs: since(planning),
    firstActionMs: since(action), firstAction: action ? (early && action === early ? `early ${early.split("opened ")[1]?.split(" ")[0]}` : `tool ${tool.split("tool started ")[1]}`) : null,
    doneMs: since(done), result: done?.match(/status (\w+)/)?.[1] ?? "timeout", intentBy: intent?.match(/by (\w+)/)?.[1] ?? null,
    log: lines.filter((l) => /voice|intent|status|tool started|early/.test(l)).map((l) => l.slice(24, 200)),
  };
}

const results = [];
for (let r = 0; r < reps; r++) {
  for (const c of clips) {
    const res = await take(c);
    results.push(res);
    console.error(`${label} ${engine} ${res.clip}: first action ${res.firstActionMs} ms (${res.firstAction}), intent ${res.intentMs} ms by ${res.intentBy}, ${res.result} at ${res.doneMs} ms`);
  }
}
const out = arg("json");
if (out) {
  const prev = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : [];
  writeFileSync(out, JSON.stringify([...prev, ...results], null, 2));
}

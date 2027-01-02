// Live check of spoken feedback on the realtime voice path (Mars-Live): one short result per task, no "好的".
// Per round it starts the service under test with a fresh config (provider openskydive-cloud-live), starts the app in
// voice mode on that port, feeds the case's instructions, and counts what was spoken (cases.js): lines, characters,
// 好的, repeats, false done claims, the computer's own words taken as a task, success and seconds per task.
//   node bench/voice-terse/live.js --service <service dir> --account-file <account.json> --clips <dir> --out <dir>
//        [--label before|after] [--cases five,open,...] [--rounds 3] [--port 18941] [--record speaker]
// Clips: <dir>/<case>.wav (the case on one timeline, 6 s lead; make-clips.js) fed as OPENSKYDIVE_VOICE_FILE, and
// <dir>/<case>-<n>.wav played aloud at the case's times for a `speaker` case (the app hears its own voice too).
// Run it inside `openskydive queue --app <calculator>`; the speaker case needs the room (test-queue --need audio).
import "../../src/test-mac-only.js";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync, copyFileSync, openSync } from "node:fs";
import { mux } from "./mux.js";
import { join } from "node:path";
import { homedir } from "node:os";
import { CASES, count } from "./cases.js";
import { reporter } from "../../test/desk/report.js";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 && process.argv[i + 1] != null ? process.argv[i + 1] : d; };
const SVC = arg("service"), ACCT = arg("account-file"), CLIPS = arg("clips", "clips"), OUT = arg("out", "out");
const LABEL = arg("label", "run"), ROUNDS = Number(arg("rounds", 3)), PORT = Number(arg("port", 18941));
const NAMES = arg("cases", Object.keys(CASES).join(",")).split(","), RECORD = new Set(arg("record", "").split(",").filter(Boolean));
const win = process.platform === "win32", FFMPEG = process.env.FFMPEG || (existsSync("/opt/homebrew/bin/ffmpeg") ? "/opt/homebrew/bin/ffmpeg" : "ffmpeg");
const APP = arg("app", win ? `${process.env.LOCALAPPDATA}\\Programs\\OpenSkydive\\OpenSkydive.exe` : "/Applications/OpenSkydive.app");
const NODE = arg("node", process.execPath), APP_SETTINGS = arg("app-settings"); // Windows: app-settings.json (Mars Voice on) for the round
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } };

const host = win ? {
  play: (file) => spawnSync("powershell.exe", ["-NoProfile", "-Command", `(New-Object Media.SoundPlayer '${file}').PlaySync()`]),
  calculator: () => spawnSync("cmd.exe", ["/c", "start", "", "calc.exe"]),
  quitCalculator: () => {}, // other sessions may hold a Calculator here; win-run.ps1 closes only the ones this run started
  launch(env) {
    const p = spawn(APP, ["--allow-multiple", "--voice"], { detached: true, stdio: "ignore", env: { ...process.env, ...env } });
    p.unref();
    return () => sh("taskkill", ["/PID", String(p.pid), "/T", "/F"]);
  },
  record: (file) => spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-f", "gdigrab", "-framerate", "15", "-i", "desktop", "-f", "dshow", "-i", `audio=${arg("input", "CABLE Output (VB-Audio Virtual Cable)")}`,
    "-c:v", "h264_nvenc", "-preset", "p5", "-rc", "constqp", "-qp", "24", "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", "300", file], { stdio: ["pipe", "ignore", "inherit"] }),
} : {
  play: (file) => spawnSync(process.env.FFPLAY || "ffplay", ["-nodisp", "-autoexit", "-loglevel", "error", file]),
  calculator: () => spawnSync("open", ["-a", "Calculator"]),
  // A Calculator quit while it had no window restores none at its next background launch (the early open), so its saved
  // window state goes with it (test Mac, 2026-12-26: "no window for Calculator" in every round that opened it by voice).
  quitCalculator: () => { spawnSync("osascript", ["-e", 'quit app "Calculator"']); rmSync(join(homedir(), "Library/Containers/com.apple.calculator/Data/Library/Saved Application State/com.apple.calculator.savedState"), { recursive: true, force: true });
    // A relaunched Calculator shows its last input and result again: every round starts from 0.
    for (const k of ["LastResultValue", "RestoreInputValue", "RestoreResultValue"]) spawnSync("defaults", ["delete", "com.apple.calculator", k], { stdio: "ignore" }); },
  // Not out loud (a test Mac's speakers reach other devices' microphones, 2026-12-26): -voiceVolume <real>0</real>
  // (a bare 0 reads as a string) sits in this process's argument domain, so the installed app's settings and the Mac's default output stay as they are. What it would have
  // said is still played into speech.wav and the transcription, which the counts read.
  launch(env, aloud) {
    execFileSync("open", ["-n", "-g", ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), APP, "--args", "--voice", "-speechEngine", "mars",
      ...(aloud ? [] : ["-voiceVolume", "<real>0</real>"])]);
    return () => { for (const pid of sh("pgrep", ["-f", `${APP}/Contents/MacOS/OpenSkydive`]).split("\n").filter(Boolean)) if (sh("ps", ["-o", "command=", "-p", pid]).includes("--voice")) sh("kill", [pid]); };
  },
  // The screen only: no microphone (a room microphone hears people, 2026-12-25). mux.js adds what the app played
  // (OPENSKYDIVE_SPEECH_WAV) and the instructions it was fed afterwards.
  record(file, err) {
    const list = spawnSync(FFMPEG, ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""]).stderr?.toString() ?? "";
    const screen = list.match(/\[(\d+)\] Capture screen 0/)?.[1];
    if (screen == null) return null;
    return spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-f", "avfoundation", "-framerate", "15", "-capture_cursor", "1", "-pixel_format", "nv12", "-i", `${screen}:none`,
      "-c:v", "hevc_videotoolbox", "-b:v", "8M", "-tag:v", "hvc1", "-t", "300", file], { stdio: ["pipe", "ignore", openSync(err, "w")] });
  },
};

// The service's event stream: voice words and audio per run and generation, run starts and ends.
function listen(port, sink) {
  const ctl = new AbortController();
  (async () => {
    const res = await fetch(`http://127.0.0.1:${port}/events?after=999999999`, { signal: ctl.signal });
    let buf = "";
    for await (const chunk of res.body) {
      buf += Buffer.from(chunk).toString();
      for (let i; (i = buf.indexOf("\n\n")) >= 0;) { const d = buf.slice(0, i).match(/^data: (.*)$/m)?.[1]; buf = buf.slice(i + 2); if (d) try { sink(JSON.parse(d), Date.now()); } catch {} }
    }
  })().catch(() => {});
  return () => ctl.abort();
}

async function service(dir) {
  const cfg = join(dir, "config.json");
  writeFileSync(cfg, JSON.stringify({ agent: { provider: "openskydive-cloud-live", realtime: true, decider: "local" }, providers: [] }, null, 2));
  const env = { ...process.env, OPENSKYDIVE_PORT: String(PORT), OPENSKYDIVE_CONFIG: cfg, OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_ACCOUNT_FILE: ACCT };
  const p = spawn(NODE, [join(SVC, "bin", "openskydive.js"), "serve", "--port", String(PORT)], { env, stdio: "ignore" });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/health`)).ok) return p; } catch {} await sleep(250); }
  p.kill(); throw new Error("service did not start");
}

// Tasks from the round's run traces: instruction, start, tools with their end state, ok and run time.
function tasks(dir) {
  const root = join(dir, "traces"), out = [];
  for (const day of existsSync(root) ? readdirSync(root).filter((d) => /^\d{4}-/.test(d)) : []) for (const f of readdirSync(join(root, day)).filter((n) => n.endsWith(".jsonl"))) {
    const evs = readFileSync(join(root, day, f), "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
    const s = evs.find((e) => e.type === "run_start"), fin = evs.findLast((e) => e.type === "final");
    if (!s) continue;
    const tools = evs.filter((e) => e.type === "tool" && e.state !== "started").map((e) => ({ name: e.name, state: e.state,
      args: evs.findLast((s) => s.type === "tool" && s.state === "started" && s.name === e.name && s.at <= e.at)?.args }));
    const steers = evs.filter((e) => e.type === "instruction" && e.text).map((e) => ({ text: e.text, at: Date.parse(e.at) })); // words added to the run
    out.push({ id: s.run_id, instruction: s.instruction, at: Date.parse(s.at), steers, tools, ok: !!fin?.ok, ms: fin?.ms ?? null });
  }
  return out.sort((a, b) => a.at - b.at);
}

async function round(name, c, n) {
  const dir = join(OUT, `${LABEL}-${name}-r${n}`);
  rmSync(dir, { recursive: true, force: true }); // a round reads every trace in its dir: start empty
  mkdirSync(dir, { recursive: true });
  const svc = await service(dir);
  host.quitCalculator(); await sleep(1000); // a running Calculator without a window stays windowless when opened early
  if (c.app) { host.calculator(); await sleep(1500); }
  const gens = new Map(), runs = new Map(), finals = new Map();
  let last = Date.now();
  const stop = listen(PORT, (ev, at) => {
    if (ev.type === "voice" && ev.run_id) {
      const k = `${ev.run_id}:${ev.gen}`, g = gens.get(k) ?? { run: ev.run_id, gen: ev.gen, text: "", audio: 0, at };
      if (typeof ev.text === "string") g.text += ev.text;
      if (ev.audio) g.audio++;
      gens.set(k, g); last = at;
    }
    if (ev.type === "status" && ev.run_id && !runs.has(ev.run_id)) runs.set(ev.run_id, at);
    if (ev.type === "final" && ev.run_id) { finals.set(ev.run_id, at); last = at; }
  });
  const video = join(dir, `screen.${win ? "mp4" : "mov"}`), recAt = Date.now();
  const rec = RECORD.has(name) ? host.record(video, join(dir, "ffmpeg.err")) : null;
  const env = { OPENSKYDIVE_PORT: String(PORT), OPENSKYDIVE_SPEECH_LOG: join(dir, "speech.log"), ...(c.speaker ? {} : { OPENSKYDIVE_VOICE_FILE: join(CLIPS, `${name}.wav`) }) };
  if (!win) env.OPENSKYDIVE_SPEECH_WAV = join(dir, "speech.wav");
  else if (!c.speaker) env.OPENSKYDIVE_VOICE_DEVICE = "CABLE Input"; // this copy's voice to VB-Cable, whatever the default is
  if (win && APP_SETTINGS) { copyFileSync(APP_SETTINGS, join(dir, "app-settings.json")); env.OPENSKYDIVE_LOG_DIR = dir; } // the Windows app reads its settings there
  const quit = host.launch(env, !!c.speaker);
  const t0 = Date.now();
  if (c.speaker) {
    await sleep(6000);
    for (let i = 0; i < c.say.length; i++) { await sleep(Math.max(0, t0 + 6000 + c.at[i] * 1000 - Date.now())); host.play(join(CLIPS, `${name}-${i + 1}.wav`)); }
  } else await sleep((6 + c.at.at(-1) + 4) * 1000);
  const open = () => [...runs.keys()].some((id) => !finals.has(id));
  while ((open() || Date.now() - last < 20_000) && Date.now() - t0 < 180_000) await sleep(1000);
  quit(); stop();
  if (rec) { rec.stdin.end("q"); await new Promise((ok) => { rec.on("exit", ok); setTimeout(ok, 8000); }); }
  if (rec && !win) try { mux({ dir, video, recAt, voice: join(CLIPS, `${name}.wav`), out: join(OUT, `${LABEL}-${name}-r${n}.mov`), ffmpeg: FFMPEG }); } catch (e) { console.log(`mux failed: ${e.message}`); }
  svc.kill(); await sleep(1500);
  const lines = [...gens.values()].filter((g) => g.text.trim() && g.audio > 0).map((g) => ({ run: g.run, at: g.at, text: g.text.trim() }));
  const r = { lines, tasks: tasks(dir) };
  const counted = count(c, r), clean = counted.success && ["ok_word", "repeats", "false_done", "self", "cut", "english", "rawname"].every((k) => !counted[k]);
  const row = { label: LABEL, case: name, round: n, ...counted, clean, said: lines.map((l) => l.text), instructions: r.tasks.map((t) => t.instruction), steers: r.tasks.flatMap((t) => t.steers.map((s) => s.text)) };
  console.log(`${LABEL} ${name} r${n}: ${row.success ? "ok" : "FAIL"} lines=${row.lines} chars=${row.chars} 好的=${row.ok_word} repeats=${row.repeats} false_done=${row.false_done} self=${row.self} cut=${row.cut} english=${row.english} rawname=${row.rawname} clean=${row.clean} task_s=${row.task_s.join("/")}`);
  for (const l of row.said) console.log(`  said: ${l}`);
  for (const t of row.instructions) console.log(`  task: ${t}`);
  for (const t of row.steers) console.log(`  steer: ${t}`);
  return row;
}

mkdirSync(OUT, { recursive: true });
const rep = reporter();
const planSteps = [];
for (const name of NAMES) for (let n = 1; n <= ROUNDS; n++) planSteps.push({ name: `${name}-r${n}`, expect: "case passes" });
rep.plan({ suite: "voice-terse-live", steps: planSteps });
let seq = 0;
const rows = [];
for (const name of NAMES) for (let n = 1; n <= ROUNDS; n++) {
  const s = ++seq; rep.start(s);
  try {
    const row = await round(name, CASES[name], n);
    rows.push(row);
    rep.end(s, row.success ? "pass" : "fail");
  } catch (e) {
    console.log(`${LABEL} ${name} r${n}: error ${e.message}`);
    rows.push({ label: LABEL, case: name, round: n, error: e.message });
    rep.end(s, "void", e.message);
  }
  writeFileSync(join(OUT, `${LABEL}-${NAMES.length > 1 ? "cases" : NAMES[0]}-rows.json`), JSON.stringify(rows, null, 1));
  await sleep(3000);
}
rep.finish();

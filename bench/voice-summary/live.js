// Live check of spoken feedback in a row of voice instructions (founder 2026-12-24 19:34: "不停地说『好的好的』"):
// five recorded instructions play one after another into the default output, the app's voice test copy hears them
// on the default input, and the service's voice events are counted per round: lines spoken, how many say "好的", runs
// started, and runs whose instruction is the computer's own words. The screen is recorded with the input's sound.
//   node bench/voice-summary/live.js --port 18932 --log-dir <service OPENSKYDIVE_LOG_DIR> --clips <dir of 1-5.wav> --out <dir> [--rounds 3]
// With a virtual cable as both default output and input (BlackHole on the test Mac, VB-Cable on the ROG) nothing
// plays in the room and the spoken answers loop back into the input as an echo would. Run it inside
// `openskydive queue --app <calculator>`.
// Instructions only touch the calculator and the clock: nothing is deleted, sent or bought.
import "../../src/test-mac-only.js";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { macArgs, quietEnv, requireVirtualOutput } from "../quiet.js";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg("port", 18932)), LOGDIR = arg("log-dir"), OUT = arg("out", "out"), ROUNDS = Number(arg("rounds", 3));
const LABEL = arg("label", "run"), GAP_MS = Number(arg("gap", 4000)), CLIPS = arg("clips", "clips");
// --voice-file <wav>: the five instructions on one timeline (8 s lead, 4 s gaps) fed to the app instead of its input
// (OPENSKYDIVE_VOICE_FILE): no system volume in the way, but the spoken answers are not heard back.
const VOICE_FILE = arg("voice-file"), VOICE_S = Number(arg("voice-s", 33));
const fileEnv = VOICE_FILE ? { OPENSKYDIVE_VOICE_FILE: VOICE_FILE } : {};
// Clip mode plays to the default output: a virtual cable only, or --aloud on the rack-speaker lane (quiet.js). With a
// voice file the test copy stays quiet (its answers go to <label>-round<n>-speech.wav on macOS, VB-Cable on Windows).
if (!VOICE_FILE) requireVirtualOutput();
const quiet = (round) => VOICE_FILE ? quietEnv(join(OUT, `${LABEL}-round${round}-speech.wav`)) : {};
const win = process.platform === "win32";
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const APP = arg("app", win ? `${process.env.LOCALAPPDATA}\\Programs\\OpenSkydive\\OpenSkydive.exe` : "/Applications/OpenSkydive.app");
const SAY = ["打开计算器。", "在计算器里算一下十二乘以八。", "再加上一百。", "现在几点了？", "把计算器清零。"]; // what clips 1-5 say
const HEARD_AS = [...SAY, "在计算器里算一下12乘以8", "再加上100"]; // the recognizer writes the numbers as digits
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } };

const host = win ? {
  play: (file) => spawnSync("powershell.exe", ["-NoProfile", "-Command", `(New-Object Media.SoundPlayer '${file}').PlaySync()`]),
  launch(round) {
    const p = spawn(APP, ["--allow-multiple", "--show", "voice-mode"], { detached: true, stdio: "ignore", env: { ...process.env, OPENSKYDIVE_PORT: String(PORT), OPENSKYDIVE_SPEECH_LOG: join(OUT, `${LABEL}-speech.log`), ...fileEnv, ...quiet(round) } });
    p.unref();
    return () => sh("taskkill", ["/PID", String(p.pid), "/T", "/F"]);
  },
  record: (file) => spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-f", "gdigrab", "-framerate", "15", "-i", "desktop", "-f", "dshow", "-i", `audio=${arg("input", "CABLE Output (VB-Audio Virtual Cable)")}`,
    "-c:v", "h264_nvenc", "-preset", "p5", "-rc", "constqp", "-qp", "24", "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", "300", file], { stdio: ["pipe", "ignore", "inherit"] }),
} : {
  play: (file) => spawnSync(process.env.FFPLAY || "ffplay", ["-nodisp", "-autoexit", "-loglevel", "error", file]),
  launch(round) {
    const env = { OPENSKYDIVE_PORT: String(PORT), OPENSKYDIVE_SPEECH_LOG: join(OUT, `${LABEL}-speech.log`), ...fileEnv, ...quiet(round) };
    execFileSync("open", ["-n", "-g", ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), APP, "--args", "--voice", "-speechEngine", "mars", ...(VOICE_FILE ? macArgs() : [])]);
    return () => { for (const pid of sh("pgrep", ["-f", `${APP}/Contents/MacOS/OpenSkydive`]).split("\n").filter(Boolean)) if (sh("ps", ["-o", "command=", "-p", pid]).includes("--voice")) sh("kill", [pid]); };
  },
  record(file) {
    const list = spawnSync(FFMPEG, ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""]).stderr?.toString() ?? "";
    const screen = list.match(/\[(\d+)\] Capture screen 0/)?.[1], mic = list.match(new RegExp(`\\[(\\d+)\\] ${arg("input", "BlackHole 2ch")}`))?.[1];
    if (screen == null) return null;
    // Screen and microphone as two inputs: one "screen:mic" device pair failed to open on the test Mac.
    const audio = mic == null ? [] : ["-f", "avfoundation", "-i", `:${mic}`];
    return spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-f", "avfoundation", "-framerate", "15", "-pixel_format", "nv12", "-i", `${screen}:none`, ...audio,
      "-c:v", "hevc_videotoolbox", "-b:v", "10M", "-tag:v", "hvc1", ...(audio.length ? ["-c:a", "aac"] : []), "-t", "300", file], { stdio: ["pipe", "ignore", "inherit"] });
  },
};

// The service's event stream: voice lines (a new generation with words) and run starts.
function listen(port, sink) {
  const ctl = new AbortController();
  (async () => {
    const res = await fetch(`http://127.0.0.1:${port}/events?after=999999999`, { signal: ctl.signal });
    let buf = "";
    for await (const chunk of res.body) {
      buf += Buffer.from(chunk).toString();
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) { const block = buf.slice(0, i); buf = buf.slice(i + 2); const d = block.match(/^data: (.*)$/m)?.[1]; if (d) try { sink(JSON.parse(d), Date.now()); } catch {} }
    }
  })().catch(() => {});
  return () => ctl.abort();
}

const bare = (s) => String(s ?? "").replace(/[\p{P}\p{S}\s]+/gu, "");
const instructionOf = (id) => {
  const dir = join(LOGDIR, "traces");
  for (const day of existsSync(dir) ? readdirSync(dir).filter((d) => /^\d{4}-/.test(d)) : []) {
    const f = readdirSync(join(dir, day)).find((n) => n.includes(id));
    if (f) return readFileSync(join(dir, day, f), "utf8").match(/"instruction":"([^"]*)"/)?.[1] ?? null;
  }
  return null;
};
// The computer's words as a task: a run of 4+ characters of a spoken line that is not in what was said to it.
const selfWords = (instruction, lines) => { const b = bare(instruction); return lines.some((l) => { const x = bare(l); for (let i = 0; i + 4 <= x.length; i++) { const w = x.slice(i, i + 4); if (b.includes(w) && !HEARD_AS.some((s) => bare(s).includes(w))) return true; } return false; }); };

mkdirSync(OUT, { recursive: true });
const rows = [];
for (let round = 1; round <= ROUNDS; round++) {
  const lines = new Map(), runs = new Map(), finals = new Map(), firstVoice = [];
  let last = Date.now();
  const since = Date.now() + 1000; // the stream first replays the last run's events: skipped
  const stopListen = listen(PORT, (ev, at) => {
    if (at < since) return;
    if (ev.type === "voice" && typeof ev.text === "string" && ev.text.trim()) { const k = `${ev.run_id}:${ev.gen}`; lines.set(k, (lines.get(k) ?? "") + ev.text); last = at; }
    if (ev.type === "voice" && ev.audio) { last = at; if (!firstVoice.length || at - firstVoice.at(-1) > 3000) firstVoice.push(at); }
    if (ev.type === "final" && ev.run_id) { finals.set(ev.run_id, at); last = at; }
    if (ev.type === "status" && ev.run_id && !runs.has(ev.run_id)) runs.set(ev.run_id, at);
    if (ev.type === "status" && ["done", "error", "stopped"].includes(ev.state)) last = at;
  });
  const video = join(OUT, `${LABEL}-round${round}.${win ? "mp4" : "mov"}`), rec = host.record(video);
  const quit = host.launch(round);
  await sleep(8000); // the voice bar starts listening
  const t0 = Date.now();
  if (VOICE_FILE) await sleep(VOICE_S * 1000); // the timeline plays from the take's start
  else for (let i = 1; i <= SAY.length; i++) { host.play(join(CLIPS, `${i}.wav`)); await sleep(GAP_MS); }
  // Over once every run has ended and nothing was said or done for 25 s (the summary comes after the last run ends).
  const open = () => [...runs.keys()].some((id) => !finals.has(id));
  while ((open() || Date.now() - last < 25_000) && Date.now() - t0 < 240_000) await sleep(1000);
  quit(); stopListen();
  if (rec) { rec.stdin.end("q"); await new Promise((ok) => { rec.on("exit", ok); setTimeout(ok, 8000); }); }
  const spoken = [...lines.values()];
  const tasks = [...runs.keys()].map((id) => ({ id, instruction: instructionOf(id) }));
  const row = { label: LABEL, round, spoken, lines: spoken.length, ok: spoken.join("").split("好的").length - 1, tasks, self: tasks.filter((t) => t.instruction && selfWords(t.instruction, spoken)).length, video: rec ? video : null };
  // Seconds from the last run's end to the first sound after it: how long the summary takes.
  const lastFinal = Math.max(0, ...finals.values()), after = firstVoice.find((t) => t >= lastFinal);
  row.summary_s = lastFinal && after ? +((after - lastFinal) / 1000).toFixed(1) : null;
  rows.push(row);
  console.log(`${LABEL} round ${round}: ${row.lines} lines, ${row.ok} 好的, ${tasks.length} tasks, ${row.self} from its own words, summary ${row.summary_s ?? "-"} s after the last run ended`);
  for (const l of spoken) console.log(`  said: ${l}`);
  for (const t of tasks) console.log(`  task: ${t.instruction}`);
  await sleep(5000);
}
writeFileSync(join(OUT, `${LABEL}-rows.json`), JSON.stringify(rows, null, 1));

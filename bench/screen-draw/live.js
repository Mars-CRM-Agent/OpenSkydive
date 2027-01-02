#!/usr/bin/env node
// Screen drawing by voice, end to end on macOS and Windows: a test copy of the app hears a spoken request in voice mode
// (OPENSKYDIVE_VOICE_FILE, Mars Voice, no microphone) against a test service from this checkout on --port, signed in
// with a test account. Each take records the main display, keeps a screenshot of the finished figure, lists the apps
// that started during the take, and times speech end -> first stroke -> figure drawn from the service log.
// Platform steps (recording, app lists, launch) are in host.js. On macOS start the bench from a terminal that holds
// Screen Recording (Ghostty); on Windows, in the signed-in desktop session (an Interactive scheduled task).
// Run it inside the live-test queue on a test Mac, never on a Mac someone works at:
//   node bench/screen-draw/live.js --app /Applications/OpenSkydive.app --port 18931 --log <service log> --out <dir> \
//     [--reps 5] [--only pelican,square] [--no-record]
// The service is started by the caller (OPENSKYDIVE_LOG_DIR=<dir> node bin/openskydive.js serve --port <n>).
import "../../src/test-mac-only.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { host } from "./host.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const app = arg("app", process.platform === "win32" ? `${process.env.LOCALAPPDATA}\\Programs\\OpenSkydive\\OpenSkydive.exe` : "/Applications/OpenSkydive.app"), port = Number(arg("port", 18931)), LOG = arg("log");
const stateDir = arg("state", process.env.OPENSKYDIVE_LOG_DIR), out = arg("out"), reps = Number(arg("reps", 5)), only = arg("only")?.split(","), record = !process.argv.includes("--no-record");
if (!LOG || !out) { console.error("usage: node bench/screen-draw/live.js --log <service log> --out <dir> [--app] [--port] [--reps] [--only]"); process.exit(2); }
mkdirSync(out, { recursive: true });

export const PROMPTS = {
  pelican: "在我屏幕上画一个鹈鹕骑自行车。",
  square: "在我的屏幕上画一个正方形。",
  phrasing: "来测试一下，你在屏幕上面给我画一个正方形。",
  control: "在备忘录里画一个正方形。",
};
const REPS = { control: 3 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const servicePid = host.servicePid(port);
if (!servicePid) { console.error(`no service listens on ${port}`); process.exit(2); }

/** The clip and its voiced length, so speech end = onset + voiced length. macOS reads a 16 kHz Float32 WAV that say writes;
 *  Windows reads 16 kHz PCM16 behind a 44-byte header (MicCapture.cs), made beforehand: ffmpeg -i x.wav -c:a pcm_s16le -fflags +bitexact. */
function clip(name) {
  const file = join(out, `${name}.wav`);
  if (!existsSync(file)) execFileSync("say", ["-v", "Tingting", "-o", file, "--file-format=WAVE", "--data-format=LEF32@16000", PROMPTS[name]]);
  const b = readFileSync(file);
  let float = true;
  for (let i = 12; i + 8 <= b.length;) {
    const id = b.toString("ascii", i, i + 4), size = b.readUInt32LE(i + 4);
    if (id === "fmt ") float = b.readUInt16LE(i + 8) === 3;
    if (id === "data") {
      const raw = b.buffer.slice(b.byteOffset + i + 8, b.byteOffset + i + 8 + size - (float ? size % 4 : size % 2));
      const s = float ? new Float32Array(raw) : Float32Array.from(new Int16Array(raw), (v) => v / 32768);
      let first = 0, last = s.length - 1;
      while (first < s.length && Math.abs(s[first]) < 0.01) first++;
      while (last > 0 && Math.abs(s[last]) < 0.01) last--;
      return { file, voiced: (last - first) / 16000, lead: first / 16000 };
    }
    i += 8 + size + (size & 1);
  }
  throw new Error("no data chunk");
}

const lines = (offset) => readFileSync(LOG).subarray(offset).toString("utf8").split(/\r?\n/).filter((l) => l.split(" ")[1] === servicePid);
const at = (l) => Date.parse(l.split(" ")[0]);
const find = (ls, re) => ls.find((l) => re.test(l));

async function take(name, rep) {
  const c = clip(name), tag = `${name}-${rep}`;
  const before = host.apps(), frontBefore = host.front();
  const rec = record ? host.recorder(join(out, `${tag}.${process.platform === "win32" ? "mp4" : "mov"}`)) : null;
  if (rec) await sleep(1500);
  const offset = statSync(LOG).size, started = Date.now();
  const quit = host.launch({ app, port, clip: c.file, stateDir, speechWav: join(out, `${tag}-speech.wav`) });
  let ls = [], shot = null, opened = new Set(), polls = 0;
  while (Date.now() - started < 120000) {
    await sleep(400);
    ls = lines(offset);
    if (polls++ % 3 === 0) for (const a of host.apps()) if (!before.has(a) && a !== host.self) opened.add(a);
    const marked = find(ls, / tool (?!started)\w+ mark_screen/);
    if (marked && !shot) { await sleep(900); shot = join(out, `${tag}.png`); host.shoot(shot); }
    if (find(ls, / status (done|failed|stopped)\b/)) break;
  }
  for (const a of host.apps()) if (!before.has(a) && a !== host.self) opened.add(a);
  if (!shot) { shot = join(out, `${tag}.png`); host.shoot(shot); }
  await sleep(1500);
  if (rec) await rec.stop();
  quit();
  const onset = find(ls, /voice: speech began/), intent = find(ls, /agent intent /);
  const firstMark = find(ls, / tool started mark_screen/), marked = find(ls, / tool (?!started)\w+ mark_screen/);
  const firstTool = find(ls, / tool started /), done = find(ls, / status (done|failed|stopped)/);
  const speechEnd = onset ? at(onset) + c.voiced * 1000 : null;
  const secs = (l) => (l && speechEnd ? +((at(l) - speechEnd) / 1000).toFixed(1) : null);
  const tools = ls.filter((l) => / tool started /.test(l)).map((l) => l.split(" tool started ")[1]);
  return {
    take: tag, prompt: PROMPTS[name], firstStrokeS: secs(firstMark), drawnS: secs(marked), doneS: secs(done), firstToolS: secs(firstTool),
    tools, result: done?.match(/status (\w+)/)?.[1] ?? "timeout", intent: intent?.slice(24, 160) ?? null,
    opened: [...opened], frontBefore, frontAfter: host.front(), screenshot: shot, video: rec?.file ?? null,
    log: ls.filter((l) => /voice|intent|status|tool |mark/.test(l)).map((l) => l.slice(11, 220)),
  };
}

const rows = existsSync(join(out, "rows.json")) ? JSON.parse(readFileSync(join(out, "rows.json"), "utf8")) : [];
for (const name of Object.keys(PROMPTS).filter((n) => !only || only.includes(n))) {
  for (let r = 1; r <= (REPS[name] ?? reps); r++) {
    const row = await take(name, r);
    rows.push(row);
    writeFileSync(join(out, "rows.json"), JSON.stringify(rows, null, 2));
    console.log(`${row.take}: first stroke ${row.firstStrokeS} s, drawn ${row.drawnS} s, ${row.result} ${row.doneS} s, tools ${row.tools.join(",")}, opened [${row.opened}]`);
    await sleep(2000); // the figure went with the test copy; the next take starts on a clear screen
  }
}
process.exit(0);

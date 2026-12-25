#!/usr/bin/env node
// Screen drawing with a hosted planner, offline: each request runs through the real RunManager and planner (the
// account file's hosted model), with no executor and no app opened (platform calls that would open or show
// anything are refused), and the mark_screen event the run publishes is kept. Prints, per run, the seconds from
// the start to the mark (the first stroke on screen) and to the run's end, the tools called and the stroke count,
// and writes each figure as an SVG of the display it was fitted to, for a person to judge.
//   OPENSKYDIVE_ACCOUNT_FILE=<test account.json> node bench/screen-draw/offline.js --out <dir> [--reps 5] [--level high] [--only <part>]
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadConfig } from "../../src/config.js";
import { Account } from "../../src/account/index.js";
import { RunManager } from "../../src/agent/runs.js";
import { platform } from "../../src/platform/index.js";
import { displayAt } from "../../src/point/display.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const OUT = resolve(arg("out", join(tmpdir(), "osd-screen-draw")));
const REPS = Number(arg("reps", 5));
const LEVEL = arg("level", null);
const POINTER = { x: 900, y: 500 };
const SCREEN = (await displayAt(POINTER)) ?? { x: 0, y: 0, width: 1440, height: 900 }; // the display markScreen fits to (read only)
export const PROMPTS = [
  { id: "pelican", text: "在我屏幕上画一个鹈鹕骑自行车。" },
  { id: "pelican2", text: "在我的屏幕上画一个鹈鹕骑自行车。" },
  { id: "square", text: "来测试一下，你在屏幕上面给我画一个正方形。" },
];

// Nothing on this Mac opens, comes to the front or is clicked.
const refuse = (what) => () => { throw new Error(`bench: ${what} is refused offline`); };
for (const k of ["openApp", "openSettings", "startInBackground", "activate"]) if (typeof platform[k] === "function") platform[k] = refuse(k);

mkdirSync(OUT, { recursive: true });
const env = { ...process.env, OPENSKYDIVE_LOG_DIR: mkdtempSync(join(tmpdir(), "osd-sd-log-")) };
const cfg = loadConfig(env);
const account = new Account({ cfg, port: 0 });
const failed = async () => ({ ok: false, failed: { error: "bench: no executor offline" }, events: [], total_ms: 0 });
const rt = {
  cfg, account, log() {}, points: null, screen: null, judge: false,
  run: (fn) => fn(), engine: { x: {}, plan: failed },
};
const runs = new RunManager(rt);
if (LEVEL) cfg.agent = { ...cfg.agent, reasoningBy: { ...cfg.agent?.reasoningBy, "openskydive-cloud": LEVEL } };

const svg = (strokes) => `<svg xmlns="http://www.w3.org/2000/svg" width="${SCREEN.width}" height="${SCREEN.height}" viewBox="${SCREEN.x} ${SCREEN.y} ${SCREEN.width} ${SCREEN.height}"><rect width="100%" height="100%" fill="#f4f4f4"/>` +
  strokes.map((s) => `<polyline fill="none" stroke="#e5322d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" points="${s.map((p) => p.join(",")).join(" ")}"/>`).join("") + "</svg>";

async function once(p, rep) {
  const t0 = Date.now(), events = [];
  const unsub = ((f) => { runs.subs.add(f); return () => runs.subs.delete(f); })((e) => events.push({ ...e, t: Date.now() - t0 }));
  const run = runs.start(p.text, { provider: "openskydive-cloud", thread: "new", context: { pointer: POINTER } });
  await run.closed.catch(() => {});
  unsub();
  const mark = events.find((e) => e.type === "mark");
  const final = events.find((e) => e.type === "final");
  const tools = events.filter((e) => e.type === "tool" && e.state === "started").map((e) => e.name);
  const row = { id: p.id, rep, first_mark_s: mark ? +(mark.t / 1000).toFixed(1) : null, end_s: +(((final?.t) ?? Date.now() - t0) / 1000).toFixed(1),
    strokes: mark?.strokes?.length ?? 0, points: mark?.strokes?.flat().length ?? 0, seconds: mark?.seconds ?? null, tools, answer: final?.text?.slice(0, 80) ?? "" };
  if (mark?.strokes) writeFileSync(join(OUT, `${p.id}-${rep}.svg`), svg(mark.strokes));
  return row;
}

const only = arg("only", "");
const rows = [];
for (const p of PROMPTS.filter((x) => x.id.includes(only))) {
  for (let r = 1; r <= REPS; r++) {
    const row = await once(p, r);
    rows.push(row);
    console.log(JSON.stringify(row));
  }
}
writeFileSync(join(OUT, "rows.json"), JSON.stringify(rows, null, 2));
process.exit(0);

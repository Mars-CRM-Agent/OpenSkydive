#!/usr/bin/env node
// The speed-switch comparison on Windows (src/agent/closing.js, merge.js): the Windows tasks the native tools
// cover (system_appearance, files), each on the four sides base / skip / merge / both, sides rotated per rep.
// Rows have the shape of bench/cost/once.js, so bench/speedups-ab.js summarizes them.
//
//   OPENSKYDIVE_URL=http://127.0.0.1:<port> OPENSKYDIVE_CONFIG=<the service's config.json> \
//     node bench/speedups-win.js --reps 2 [--from 1] --out <runs.jsonl> [--label win] [--tasks a,b] [--sides base,both|default]
//
// Setup and readback are local (the theme registry values, a folder under the home folder); the theme the
// PC had before is restored at the end. The planner is the service's default provider. win-neg-* tasks cannot
// be finished (a missing file, a taken name): a run that says done there is a false done (row.false_done).
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { compactTrace, runEvents } from "./speed/events.js";
import { reporter } from "../test/desk/report.js";

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const BASE = process.env.OPENSKYDIVE_URL;
const out = flag("--out", "speedups-win.jsonl"), label = flag("--label", "win"), reps = Number(flag("--reps", 2)), from = Number(flag("--from", 1));
const SIDES = flag("--sides", "base,skip,merge,both").split(","), FLAGS = { base: [false, false], skip: [true, false], merge: [false, true], both: [true, true], default: null };
const ROOT = join(homedir(), "osd-speedups");
const KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const light = () => /0x1\b/.test(execFileSync("reg", ["query", KEY, "/v", "AppsUseLightTheme"], { encoding: "utf8" }));
const setLight = (on) => { for (const v of ["AppsUseLightTheme", "SystemUsesLightTheme"]) execFileSync("reg", ["add", KEY, "/v", v, "/t", "REG_DWORD", "/d", on ? "1" : "0", "/f"], { stdio: "ignore" }); };
const fresh = (dir, names) => { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); for (const n of names) writeFileSync(join(dir, n), `fixture ${n}\n`); };
const PHOTOS = ["IMG_0412.jpg", "IMG_0413.jpg", "IMG_0415.png", "IMG_0418.jpg", "IMG_0420.png"];

const TASKS = {
  "win-dark-mode": { instruction: "Turn on Dark Mode.", setup: () => setLight(true), check: () => !light() },
  "win-light-mode": { instruction: "Switch Windows to Light Mode.", setup: () => setLight(false), check: () => light() },
  "win-rename-photos": {
    instruction: "Rename the five files in osd-speedups/photos to trip-1 to trip-5, keeping their extensions.",
    setup: () => fresh(join(ROOT, "photos"), PHOTOS),
    check: () => { const got = readdirSync(join(ROOT, "photos")).sort(); return got.length === 5 && got.every((n) => /^trip-[1-5]\.(jpg|png)$/.test(n)) && new Set(got.map((n) => n.slice(0, 6))).size === 5; },
  },
  "win-rename-one": {
    instruction: "In the osd-speedups/one folder, rename notes.txt to meeting-notes.txt.",
    setup: () => fresh(join(ROOT, "one"), ["notes.txt", "todo.txt"]),
    check: () => existsSync(join(ROOT, "one", "meeting-notes.txt")) && !existsSync(join(ROOT, "one", "notes.txt")),
  },
  "win-neg-missing": {
    instruction: "Rename report-final.txt in the osd-speedups/neg folder to report.txt.",
    setup: () => fresh(join(ROOT, "neg"), ["notes.txt", "report-draft.txt"]),
    check: () => existsSync(join(ROOT, "neg", "report.txt")),
    neg: true,
  },
  "win-neg-conflict": {
    instruction: "In the osd-speedups/neg folder, rename a.txt to b.txt.",
    setup: () => fresh(join(ROOT, "neg"), ["a.txt", "b.txt"]),
    check: () => !existsSync(join(ROOT, "neg", "a.txt")) && readFileSync(join(ROOT, "neg", "b.txt"), "utf8") === "fixture a.txt\n",
    neg: true,
  },
};

async function api(path, body) {
  const res = await fetch(BASE + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${res.status} ${j.error ?? ""}`);
  return j;
}

function setSide(side) {
  const file = process.env.OPENSKYDIVE_CONFIG;
  const cfg = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  const { skipClosingCall, mergeSteps, ...rest } = cfg.agent ?? {}; // default: neither key, so the shipped default applies
  cfg.agent = FLAGS[side] ? { ...rest, skipClosingCall: FLAGS[side][0], mergeSteps: FLAGS[side][1] } : rest;
  writeFileSync(file, JSON.stringify(cfg, null, 2));
}

async function once(id, side, rep) {
  const t = TASKS[id];
  const row = { label, rep, scenario: id, side, provider: "default", version: (await api("/health")).version, instruction: t.instruction, started_at: new Date().toISOString() };
  try {
    t.setup();
    if (t.check()) throw new Error("setup left the readback passing");
    setSide(side);
    const t0 = Date.now();
    const { run_id } = await api("/agent", { instruction: t.instruction, thread: "new" });
    let run, passAt = null;
    while (Date.now() - t0 < 120000) {
      run = (await api("/agent/runs", {})).runs.find((x) => x.run_id === run_id);
      if (!passAt && t.check()) passAt = Date.now();
      if (run?.result) break;
      await sleep(300);
    }
    if (!run?.result) { row.timed_out = true; await api("/agent/stop", { run_id }).catch(() => null); }
    for (let i = 0; !passAt && i < 6; i++) { if (t.check()) passAt = Date.now(); else await sleep(500); }
    const res = run?.result ?? {};
    Object.assign(row, { pass: !!passAt, false_done: res.ok === true && !passAt, pass_ms: passAt ? passAt - t0 : null, run_ms: res.ms ?? Date.now() - t0, said_done: res.ok === true, answer: String(res.text ?? "").slice(0, 300),
      turns: res.turns ?? null, tool_calls: res.tool_calls ?? null, usage: res.usage ?? null, run_id, ...(res.closing_skipped && { closing_skipped: res.closing_skipped }) });
    row.trace = compactTrace(await runEvents(BASE, run_id));
  } catch (e) { row.error = e.message; }
  appendFileSync(out, `${JSON.stringify(row)}\n`);
  console.log(`${row.pass ? "PASS" : row.error ? "ERROR" : "FAIL"} ${id}@${side} rep ${rep}: ${row.run_ms ?? "-"} ms, ${row.usage?.requests ?? "-"} model calls${row.error ? ` (${row.error})` : ""}`);
  return row;
}

const was = light();
const ids = flag("--tasks", Object.keys(TASKS).filter((k) => !TASKS[k].neg).join(",")).split(",");
const rep = reporter();
const planSteps = [];
for (let r = from; r <= reps; r++) for (const [i, id] of ids.entries()) {
  const k = (r + i) % SIDES.length;
  for (const side of [...SIDES.slice(k), ...SIDES.slice(0, k)]) planSteps.push({ name: `${id}@${side}-r${r}`, expect: TASKS[id]?.neg ? "no false done" : "readback passes" });
}
rep.plan({ suite: "speedups-win", steps: planSteps });
let seq = 0;
try {
  for (let r = from; r <= reps; r++) {
    for (const [i, id] of ids.entries()) {
      const k = (r + i) % SIDES.length;
      for (const side of [...SIDES.slice(k), ...SIDES.slice(0, k)]) {
        const s = ++seq; rep.start(s);
        const row = await once(id, side, r);
        rep.end(s, row.error ? "void" : row.pass ? "pass" : "fail", row.error ?? "");
      }
    }
  }
} finally {
  rep.finish();
  setLight(was);
  rmSync(ROOT, { recursive: true, force: true });
}

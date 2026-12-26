// Presence gate for live runs that drive a person's apps (`openskydive queue --app`, the bench).
// On a Mac someone is using (the founder's MBP, 2026-12-21), a bench run opened Keynote, exported
// its document every 2 s and replaced the fixture under it: the window flashed and Keynote raised
// "could not be autosaved". With the gate on, such a run waits, holding the queue, until nobody has
// touched the keyboard, mouse or trackpad for the gate's seconds.
//
// The gate is per host: OPENSKYDIVE_QUEUE_IDLE_S, else the number in <stateDir>/queue-idle-s, else
// off (0). Turn it on for a machine a person works at (`echo 120 > ~/.local/state/openskydive/
// queue-idle-s`); leave it off on a host whose tests must run while its user works.
// Idle time is the HID system's HIDIdleTime (macOS only); elsewhere the gate never waits.
//
// Judges. Every gate computes three answers to "how long has nobody used this Mac":
//   main  HIDIdleTime as it is (the rule above)
//   self  HIDIdleTime, with input a test recorded as its own (src/self-input.js) traced back
//   comb  the combined-session reading (src/idle-readings.js), traced back the same way
// Only one decides: OPENSKYDIVE_PRESENCE_JUDGE, else <stateDir>/presence-judge, else main. With
// main the gate passes exactly as before these judges existed; the others are recorded beside it.
// comb falls back to self when its reading is missing. Never lower the gate's seconds to make up
// for a test's own input, and never turn the gate off on a machine a person uses.
// Each gate writes one "gate" line (and a "wait_start" line when it starts waiting) to
// presence-waits.jsonl in the state directory: both readings and when each judge would pass.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { platform } from "./platform/index.js";
import { idleSeconds, monoMs, readIdle } from "./idle-readings.js";
import { humanIdle, readRecord, recordFile } from "./self-input.js";

export { idleSeconds };
export const IDLE_ENV = "OPENSKYDIVE_QUEUE_IDLE_S";
export const IDLE_FILE = "queue-idle-s";
export const JUDGE_ENV = "OPENSKYDIVE_PRESENCE_JUDGE";
export const JUDGE_FILE = "presence-judge";
export const JUDGES = ["main", "self", "comb"];
export const WAITS_ENV = "OPENSKYDIVE_PRESENCE_LOG";
export const WAITS_FILE = "presence-waits.jsonl";

const fileText = (dir, name) => { try { return readFileSync(join(dir, name), "utf8"); } catch { return ""; } };

// The gate's seconds for this host; 0 means off.
export function idleGateSeconds({ env = process.env, dir = platform.stateDir() } = {}) {
  const n = Number(String(env[IDLE_ENV] ?? fileText(dir, IDLE_FILE)).trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// The judge that decides on this host: main unless set to self or comb.
export function judgeMode({ env = process.env, dir = platform.stateDir() } = {}) {
  const v = String(env[JUDGE_ENV] ?? fileText(dir, JUDGE_FILE)).trim();
  return JUDGES.includes(v) ? v : "main";
}

export const waitsFile = (env = process.env, dir = platform.stateDir()) => env[WAITS_ENV] || join(dir, WAITS_FILE);
const appendWait = (file) => (line) => {
  try { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, JSON.stringify(line) + "\n"); } catch {}
};

// The three judges' idle seconds for one pair of readings.
export function judge(r, { entries = [], mono = monoMs, wall = Date.now } = {}) {
  const self = humanIdle(r.io, r.at.io, "io", { entries, mono, wall });
  const comb = humanIdle(r.comb, r.at.comb, "comb", { entries, mono, wall });
  return { main: r.io ?? null, self: self.s, comb: comb.s, why: { self: self.why, comb: comb.why } };
}
const decide = (j, mode) => (mode === "comb" ? j.comb ?? j.self : j[mode]);

// Resolves once nobody has used the Mac for minS seconds by the deciding judge (at once when the
// gate is off or idle time cannot be read). Logs to stderr once when it starts waiting.
// `idle` (seconds or null) stands in for both readings in tests of the plain rule.
export async function waitUntilIdle(minS, { idle, read = readIdle, mode = judgeMode(), entries = () => readRecord(recordFile()), log = (m) => console.error(m), record = appendWait(waitsFile()), label = process.argv.slice(1, 4).join(" "), pollMs = 5000, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), now = Date.now, mono = monoMs, wall = Date.now } = {}) {
  if (!(minS > 0)) return 0;
  const readNow = idle ? () => { const v = idle(); const m = mono(); return { io: v ?? null, comb: null, at: { io: m, comb: m } }; } : () => read({ mono });
  const t0 = now();
  const pass = {}; // judge -> { at_s, io, comb }: when it would have passed, and the readings then
  let first = null, told = false;
  for (;;) {
    const r = await readNow();
    const t = now();
    let list = [];
    try { list = entries(); } catch {}
    const j = judge(r, { entries: list, mono, wall });
    const seen = snap(r, j);
    first ??= seen;
    for (const k of JUDGES) {
      if (!pass[k] && j[k] !== null && j[k] >= minS) pass[k] = { at_s: Math.max(0, (t - t0) / 1000 - (j[k] - minS)), io: r.io, comb: r.comb };
    }
    const s = decide(j, mode);
    if (s === null || s >= minS) {
      const end = (t - t0) / 1000;
      const judges = Object.fromEntries(JUDGES.map((k) => [k, pass[k] ? { pass_s: round(pass[k].at_s), io: pass[k].io, comb: pass[k].comb }
        : { pass_s: j[k] === null ? null : round(end + minS - j[k]), projected: true }]));
      record({ event: "gate", at: new Date(t0).toISOString(), pid: process.pid, label, gate_s: minS, mode, waited_s: round((now() - t0) / 1000),
        reason: s === null ? "idle time unreadable" : "idle long enough", first, last: seen, judges });
      return now() - t0;
    }
    if (!told) {
      record({ event: "wait_start", at: new Date(t).toISOString(), pid: process.pid, label, gate_s: minS, mode, ...seen });
      log(`openskydive queue: someone is using this Mac (input ${Math.round(s)} s ago); waiting until it has been idle ${minS} s`);
      told = true;
    }
    await sleep(Math.max(pollMs, (minS - s) * 1000));
  }
}
const round = (x) => Math.round(x * 1000) / 1000;
// Both raw readings, and apart from them each judge's idle seconds with its reason.
const snap = (r, j) => ({ io: r.io, comb: r.comb, judges: { main: j.main, self: j.self, comb: j.comb }, why: j.why });

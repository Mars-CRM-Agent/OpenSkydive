// Presence gate for live runs that drive a person's apps (`openskydive queue --app`, the bench).
// On a Mac someone is using (the founder's MBP, 2026-12-21), a bench run opened Keynote, exported
// its document every 2 s and replaced the fixture under it: the window flashed and Keynote raised
// "could not be autosaved". With the gate on, such a run waits, holding the queue, until nobody has
// touched the keyboard, mouse or trackpad for the gate's seconds.
//
// The gate is per host: OPENSKYDIVE_QUEUE_IDLE_S, else the number in <stateDir>/queue-idle-s, else
// off (0). Turn it on for a machine a person works at (`echo 120 > ~/.local/state/openskydive/
// queue-idle-s`); leave it off on a host whose tests must run while its user works.
// Idle time is the HID system's HIDIdleTime (macOS only); elsewhere the gate never waits. Input a
// test sent itself, and recorded in src/self-input.js, does not count; any other input does, and
// without a usable record the gate keeps the plain idle time. Never lower the gate's seconds to
// make up for a test's own input, and never turn it off on a machine a person uses.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { platform } from "./platform/index.js";
import { humanIdle } from "./self-input.js";

export const IDLE_ENV = "OPENSKYDIVE_QUEUE_IDLE_S";
export const IDLE_FILE = "queue-idle-s";
export const WAITS_ENV = "OPENSKYDIVE_PRESENCE_LOG";
export const WAITS_FILE = "presence-waits.jsonl";

// Seconds since the last user input, or null where it cannot be read.
export function idleSeconds({ os = process.platform, run = execFileSync } = {}) {
  if (os !== "darwin") return null;
  try {
    const out = run("ioreg", ["-c", "IOHIDSystem", "-d", "4", "-r", "-k", "HIDIdleTime"], { encoding: "utf8", timeout: 5000 });
    const ns = out.match(/"HIDIdleTime"\s*=\s*(\d+)/)?.[1];
    return ns ? Number(BigInt(ns) / 1000000n) / 1000 : null;
  } catch { return null; }
}

// The gate's seconds for this host; 0 means off.
export function idleGateSeconds({ env = process.env, dir = platform.stateDir() } = {}) {
  const raw = env[IDLE_ENV] ?? (() => { try { return readFileSync(join(dir, IDLE_FILE), "utf8"); } catch { return ""; } })();
  const n = Number(String(raw).trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// The gate's reading: seconds since a person last used the Mac, with the HID idle time resolved
// against the own-input record (src/self-input.js), so a test's own synthetic input does not count.
export const gateIdle = (opts = {}) => humanIdle({ idle: idleSeconds, ...opts });

// Where wait lines go: one JSON line when a wait starts and one when it ends (WAITS_FILE in the
// state directory, or OPENSKYDIVE_PRESENCE_LOG), so waits can be counted without reading stderr.
export const waitsFile = (env = process.env, dir = platform.stateDir()) => env[WAITS_ENV] || join(dir, WAITS_FILE);
const appendWait = (file) => (line) => {
  try { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, JSON.stringify(line) + "\n"); } catch {}
};

// Resolves once nobody has used the Mac for minS seconds (at once when the gate is off or idle time
// cannot be read). idle() returns seconds or {s, raw, why} (gateIdle). Logs once when it starts
// waiting and once when it stops, to stderr and as wait_start / wait_end lines.
export async function waitUntilIdle(minS, { idle = gateIdle, log = (m) => console.error(m), record = appendWait(waitsFile()), label = process.argv.slice(1, 4).join(" "), pollMs = 5000, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), now = Date.now } = {}) {
  if (!(minS > 0)) return 0;
  const t0 = now();
  let start = null;
  for (;;) {
    const v = idle();
    const r = typeof v === "number" || v === null || v === undefined ? { s: v ?? null, raw: v ?? null, why: "plain idle time" } : v;
    if (r.s === null || r.s >= minS) {
      if (start) {
        const waited = (now() - t0) / 1000;
        record({ event: "wait_end", at: new Date(now()).toISOString(), pid: process.pid, label, gate_s: minS, waited_s: waited, reason: r.s === null ? "idle time unreadable" : "idle long enough", idle_s: r.s, raw_idle_s: r.raw, why: r.why });
        log(`openskydive queue: waited ${Math.round(waited)} s for this Mac to be idle ${minS} s`);
      }
      return now() - t0;
    }
    if (!start) {
      start = { s: r.s };
      record({ event: "wait_start", at: new Date(now()).toISOString(), pid: process.pid, label, gate_s: minS, idle_s: r.s, raw_idle_s: r.raw, reason: "input counted as a person's", why: r.why });
      log(`openskydive queue: someone is using this Mac (input ${Math.round(r.s)} s ago); waiting until it has been idle ${minS} s`);
    }
    await sleep(Math.max(pollMs, (minS - r.s) * 1000));
  }
}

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
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { platform } from "./platform/index.js";

export const IDLE_ENV = "OPENSKYDIVE_QUEUE_IDLE_S";
export const IDLE_FILE = "queue-idle-s";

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

// Resolves once the user has been idle for minS seconds (at once when the gate is off or idle time
// cannot be read). Logs once when it starts waiting.
export async function waitUntilIdle(minS, { idle = idleSeconds, log = (m) => console.error(m), pollMs = 5000, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
  if (!(minS > 0)) return 0;
  const t0 = Date.now();
  let told = false;
  for (;;) {
    const s = idle();
    if (s === null || s >= minS) return Date.now() - t0;
    if (!told) { log(`openskydive queue: someone is using this Mac (input ${Math.round(s)} s ago); waiting until it has been idle ${minS} s`); told = true; }
    await sleep(Math.max(pollMs, (minS - s) * 1000));
  }
}

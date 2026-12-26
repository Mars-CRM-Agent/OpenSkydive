// The two idle readings the presence gate compares (macOS only; elsewhere both are null).
//   io    HIDIdleTime of the IOHIDSystem service (ioreg): any input resets it, a person's or a
//         program's, including events a program posts to one process (CGEventPostToPid, SkyLight).
//   comb  CGEventSourceSecondsSinceLastEventType(combinedSessionState, any input): on a test VM it
//         did not reset for events posted to one process, and did reset for virtual-hardware
//         input, cliclick, System Events keys and HID-tap events. Read through JXA in the resident
//         osascript pool, so it needs no compiler and no privacy grant.
// A reading that fails, times out or is not available is null; callers record it as missing.
import { execFileSync } from "node:child_process";
import { jxa as poolJxa } from "./osa/pool.js";

export const READINGS = ["io", "comb"];
export const monoMs = () => Number(process.hrtime.bigint() / 1000n) / 1000;

// Seconds since the last input by HIDIdleTime, or null where it cannot be read.
export function idleSeconds({ os = process.platform, run = execFileSync } = {}) {
  if (os !== "darwin") return null;
  try {
    const out = run("ioreg", ["-c", "IOHIDSystem", "-d", "4", "-r", "-k", "HIDIdleTime"], { encoding: "utf8", timeout: 5000 });
    const ns = out.match(/"HIDIdleTime"\s*=\s*(\d+)/)?.[1];
    return ns ? Number(BigInt(ns) / 1000000n) / 1000 : null;
  } catch { return null; }
}

const COMBINED_JXA = `ObjC.import("CoreGraphics");
ObjC.bindFunction("CGEventSourceSecondsSinceLastEventType", ["double", ["int", "unsigned int"]]);
function run() { return String($.CGEventSourceSecondsSinceLastEventType(0, 4294967295)); }`;

// Seconds since the last input by the combined session event state, or null. Runs in the resident
// osascript pool (src/osa/pool.js), never a new osascript per reading.
export async function combinedIdleSeconds({ os = process.platform, jxa = poolJxa, timeout = 3000 } = {}) {
  if (os !== "darwin") return null;
  try {
    const n = Number(String(await jxa(COMBINED_JXA, [], { timeout })).trim());
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : null;
  } catch { return null; }
}

// Both readings with the monotonic instant (ms) each was taken at (the middle of its read).
export async function readIdle({ mono = monoMs, io = idleSeconds, comb = combinedIdleSeconds } = {}) {
  const t0 = mono(); const vio = io(); const t1 = mono(); const vcomb = await comb(); const t2 = mono();
  return { io: vio, comb: vcomb, at: { io: (t0 + t1) / 2, comb: (t1 + t2) / 2 } };
}

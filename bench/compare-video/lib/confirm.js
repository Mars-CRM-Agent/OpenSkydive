// Answers Freefall's confirmation pill the way a person watching would, and logs each answer.
//
// Freefall asks before some actions (typing text, risky keys): a pill with the action, a countdown,
// "Cancel" and "Now" appears near the target, drawn on its full-screen overlay (no accessibility
// element). Unanswered, the countdown ends with a deny and Freefall stops the task. The lead decided
// (2026-12-18) that the harness answers it like a person: it finds the pill by on-device text
// recognition (Vision, through lib/ocr.jxa.js) on a screenshot of the main display, clicks "Now"
// with the real pointer, puts the pointer back, and records the time and the pill's text so the
// composed video can mark every confirmation a person had to give.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FREEFALL } from "../drivers/common.js";
import { mainDisplay, movePointer, pointer } from "./mac.js";
import { cliclick, jxa, run, sleep } from "./sh.js";

// The checks and the text recognition run in the harness's resident osascript workers (bench/compare/osa.js).
// Each used to be a process of its own (`agent-desktop find`, `osascript`), and WindowServer keeps one Mach
// port per exited client until logout: at 250 ms a 180 s take ran about 700 of them (2026-12-23).
const OCR = readFileSync(fileURLToPath(new URL("./ocr.jxa.js", import.meta.url)), "utf8");
const PERIOD_MS = 1000;
// "true" when an element of the app's windows has that exact title, description or value. At most
// 1,000 elements (about 3.7 ms each in JXA, 2026-12-27), so a walk ends inside the 5 s timeout: a call
// that times out ends its worker, and the next call would start a new osascript.
const HAS_TEXT = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function run(argv) {
  const byId = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]);
  if (!(byId.count > 0)) return "false";
  const app = $.AXUIElementCreateApplication(byId.objectAtIndex(0).processIdentifier);
  const r0 = Ref(); if ($.AXUIElementCopyAttributeValue(app, $("AXWindows"), r0) !== 0) return "false";
  const W = ObjC.castRefToObject(r0[0]), stack = [];
  for (let i = 0; i < W.count; i++) stack.push([W.objectAtIndex(i), 0]);
  const names = $(["AXTitle", "AXDescription", "AXValue", "AXChildren"]);
  for (let n = 0; stack.length && n < 1000; n++) {
    const [el, d] = stack.pop();
    const r = Ref(); if ($.AXUIElementCopyMultipleAttributeValues(el, names, 0, r) !== 0) continue;
    const v = ObjC.castRefToObject(r[0]);
    for (let i = 0; i < 3; i++) { const s = v.objectAtIndex(i); if (s.isKindOfClass($.NSString) && s.js === argv[1]) return "true"; }
    const k = v.objectAtIndex(3);
    if (d < 25 && k.isKindOfClass($.NSArray)) for (let i = 0; i < k.count; i++) stack.push([k.objectAtIndex(i), d + 1]);
  }
  return "false";
}`;

// The "Now" button right of "Cancel" on one line, with the pill text left of "Cancel".
export function findPill(words) {
  for (const now of words.filter((w) => /^now$/i.test(w.text.trim()))) {
    const cancel = words.find((w) => /^cancel$/i.test(w.text.trim()) && Math.abs(w.y - now.y) < now.h
      && w.x < now.x && now.x - (w.x + w.w) < 6 * now.h);
    if (!cancel) continue;
    const text = words.filter((w) => w !== now && w !== cancel && Math.abs(w.y - now.y) < now.h && w.x + w.w <= cancel.x + 2)
      .sort((a, b) => a.x - b.x).map((w) => w.text).join(" ");
    return { x: now.x + now.w / 2, y: now.y + now.h / 2, text };
  }
  return null;
}

// Whether Freefall's box says it is waiting for an answer (an accessibility read).
const waiting = () => jxa(HAS_TEXT, [FREEFALL, "Waiting for you"], 5000).then((o) => o === "true").catch(() => false);

// The pill as on-screen words now; fast recognition (0.5 s on the 5K display; accurate takes 1.6 s,
// longer than the pill's countdown).
async function readPill(png) {
  await run("screencapture", ["-x", "-D1", png]);
  return findPill(JSON.parse(await jxa(OCR, [png, "fast"], 15000)));
}

// Starts watching; returns { confirms, misses, stop() }. t0 is the wall time the instruction was sent.
export function answerConfirmations(t0) {
  const confirms = [], misses = [];
  const dir = mkdtempSync(join(tmpdir(), "ff-confirm-"));
  const png = join(dir, "screen.png");
  let on = true;
  const loop = (async () => {
    const scale = (await mainDisplay()).scale || 2;
    while (on) {
      const at = Date.now();
      if (await waiting()) {
        // The pill can come a few seconds after the label: read until it shows or the wait ends.
        let pill = null, tries = 0;
        while (on && !pill && tries < 40) {
          tries++;
          pill = await readPill(png).catch(() => null);
          if (!pill && !(await waiting())) break;
        }
        if (process.env.FF_CONFIRM_DEBUG) console.error(`confirm: waiting at ${((at - t0) / 1000).toFixed(2)} s, ${tries} read(s), pill ${pill ? "found" : "none"} at ${((Date.now() - t0) / 1000).toFixed(2)} s`);
        if (pill) {
          const back = await pointer().catch(() => null);
          await cliclick(`c:${Math.round(pill.x / scale)},${Math.round(pill.y / scale)}`);
          confirms.push({ at_s: +((at - t0) / 1000).toFixed(2), clicked_s: +((Date.now() - t0) / 1000).toFixed(2), text: pill.text.slice(0, 160) });
          if (back) await movePointer(back.x, back.y);
        } else misses.push(+((at - t0) / 1000).toFixed(2));
        while (on && (await waiting())) await sleep(PERIOD_MS);
      }
      await sleep(Math.max(0, PERIOD_MS - (Date.now() - at)));
    }
  })();
  return {
    confirms,
    misses,
    async stop() { on = false; await loop.catch(() => {}); rmSync(dir, { recursive: true, force: true }); },
  };
}

// Starting desktop capture calls IGraphicsCaptureItemInterop.CreateForWindow (an out-of-process COM call on the STA
// UI thread), which pumps messages via CoWaitForMultipleHandles. When called synchronously from XAML's LayoutUpdated
// or CompositionTarget.Rendering tick while a 60 Hz animation (listening glow / level meter) is running, that pump
// re-enters XAML's render tick and fails fast with 0xC000027B (stowed 0x8000FFFF E_UNEXPECTED).
// LiquidLayer must defer DesktopFeed.Reconcile() to the next dispatcher turn, and MagnifierSource.SetActive() must
// guard against re-entering StartCapture() while CreateForWindow pumps the 250 ms timer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/CommandBar/${p}`, import.meta.url), "utf8");
const between = (src, from, to) => {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `missing ${from}`);
  return to ? src.slice(a, src.indexOf(to, a + 1)) : src.slice(a);
};

test("LiquidLayer defers DesktopFeed reconciliation out of XAML layout and rendering ticks", () => {
  const layer = read("LiquidLayer.cs");
  assert.doesNotMatch(layer, /DesktopFeed\.Reconcile\(/, "LiquidLayer never calls Reconcile synchronously");
  assert.match(between(layer, "public void OnHidden()", "public void Revert("), /DesktopFeed\.RequestReconcile\(\)/);
  assert.match(between(layer, "public void SetShapes("), /if \(target\.Frames == 0\) DesktopFeed\.RequestReconcile\(\);/);
});

test("DesktopFeed.RequestReconcile coalesces and posts Reconcile on the dispatcher queue", () => {
  const feed = read("DesktopFeed.cs");
  const req = between(feed, "public static void RequestReconcile()", "public static void Reconcile()");
  assert.match(req, /Interlocked\.Exchange\(ref reconcilePending, 1\) != 0/, "coalesces burst calls in one frame");
  assert.match(req, /queue\.TryEnqueue\(\(\) =>/, "runs on the next dispatcher turn outside XAML's tick");
  assert.match(req, /Volatile\.Write\(ref reconcilePending, 0\);\s+Reconcile\(\);/, "clears pending before reconciling");
});

test("MagnifierSource.SetActive guards against re-entering StartCapture while CreateForWindow pumps messages", () => {
  const src = read("MagnifierSource.cs");
  const setActive = between(src, "public void SetActive(", "void StartFrameWatchdog(");
  assert.match(setActive, /if \(disposed \|\| active == this\.active\) return;/, "tracks active state, not only tick.IsRunning");
  const markActive = setActive.indexOf("this.active = true;");
  const startCap = setActive.indexOf("StartCapture();");
  assert.ok(markActive >= 0 && startCap > markActive, "marks active before StartCapture runs");
  assert.match(setActive, /StartCapture\(\); \}\s+SummonTiming\.Mark\("capture-started"\);\s+if \(disposed \|\| !this\.active\) \{ StopCapture\(\); return; \}/,
    "cleans up if deactivated or disposed while CreateForWindow pumped messages");
});

test("a hidden bar parks its capture, and a resumed one draws only frames that match the desktop", () => {
  const src = read("MagnifierSource.cs"), park = read("MagnifierSource.Park.cs"), draw = read("MagnifierSource.Draw.cs");
  assert.match(src, /if \(!park\) StopCapture\(\); else lock \(captureGate\) \{ \}/, "a hide keeps the session but waits for a frame being drawn");
  assert.match(src, /var resumed = session is not null && Preshow\(thumbnail: !afterMove\);\s+Follow\(\);/, "the desktop is sampled before the magnifier shows");
  assert.match(park, /shownAt, long\.MaxValue\);[\s\S]*gate\.ArmExpect\(desktop\);[\s\S]*shownAt, SystemNow\(\)\)/, "no frame counts before the gate can check it");
  assert.match(draw, /if \(Stale\(frame\)\) return;[\s\S]*if \(gate\.Hold\(bitmap, w, h\)\) return;/);
  assert.match(src, /if \(starting\) return;/, "a show during the prewarm starts no second session");
});

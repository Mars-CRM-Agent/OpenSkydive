import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Pressing the result card takes the foreground from the command bar while the button is down. Closing the bar at
// once moved the not-yet-dragged card to the bar's place (OutputFloat.BarChanged): it jumped 40 px and flashed the
// desktop of its old place (ROG run b22). The bar now decides after the button is up, once a drag has pinned the card.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/${p}`, import.meta.url), "utf8");

test("a press on our own window defers the bar's click-away decision until the button is up", () => {
  const decide = win("CommandBar/HudWindow.Deactivate.cs");
  assert.match(decide, /DispatcherQueuePriority\.Low, \(\) => DecideClickAway\(\)\)/);
  assert.match(decide, /if \(fg == hwnd\) return;\s*\/\/[^\n]*\n\s*if \(DeferWhilePressed\(fg\)\) return;[\s\S]*Hide\(\);/,
    "the deferral is checked before any close");
  const defer = win("CommandBar/HudWindow.ClickAway.cs");
  assert.match(defer, /if \(fg == 0 \|\| !GlassDrag\.ButtonDown\(\) \|\| !IsOwnWindow\(fg\)\) return false;/,
    "only a press on OpenSkydive's own window waits; a click on another app still closes the bar at once");
  assert.match(defer, /if \(visible && GlassDrag\.ButtonDown\(\) && DateTime\.UtcNow - pressWaitFrom < PressWaitMax\) return;\s*t\.Stop\(\);\s*DecideClickAway\(\);/,
    "after the button is up the same decision runs again, so the bar still closes as it did");
  assert.match(defer, /pid == \(uint\)Environment\.ProcessId/);
});

test("a dragged card is pinned before the bar can close, so closing the bar does not move it", () => {
  const drag = win("CommandBar/OutputFloat.Drag.cs");
  assert.match(drag, /if \(backdrop\.BeginGlassDrag\(press, [^)]*\)\) \{ pinned = true; return false; \}/);
  const bar = win("CommandBar/OutputFloat.Bar.cs");
  assert.match(bar, /if \(!visible \|\| pinned \|\|/);
});

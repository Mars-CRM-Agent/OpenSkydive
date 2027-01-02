import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The running badge and the agent cursors that leave it (PR #432). The Windows app has no .NET test project for its
// windows, so this reads the source, as the other app-win tests do; the PR's run on Windows checks them on screen.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/${p}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const body = (src, head) => {
  const from = src.indexOf(head);
  assert.ok(from >= 0, head);
  return src.slice(from, src.indexOf("\n    }\n", from));
};

test("the badge comes up above the bar that folds into it", () => {
  const sync = body(win("CommandBar/RunBadge.cs"), "public void Sync(");
  const show = sync.indexOf("window.AppWindow.Show(activateWindow: false);");
  assert.ok(show >= 0);
  assert.match(sync.slice(show), /SetWindowPos\(hwnd, HudWin32\.FloatLayer, 0, 0, 0, 0,\n\s+HudWin32\.SWP_NOMOVE \| HudWin32\.SWP_NOSIZE \| HudWin32\.SWP_NOACTIVATE/);
});

test("the glass shrinks with the folding bar", () => {
  assert.match(body(win("CommandBar/HudWindow.cs"), "void UpdateBackdropShapes()"), /if \(\(!visible && !flight\.IsLanding\) \|\|/);
  assert.match(win("CommandBar/PanelFlight.cs"), /public void Fold\(Action done\)\n    \{\n        IsLanding = IsFolding = true;/);
});

test("a step with no point keeps its agent's cursor and never makes one", () => {
  const follow = body(win("Companion/CursorCompanion.cs"), "internal void Follow(");
  const early = follow.slice(follow.indexOf("if (useBadge && pointPx is null)"), follow.indexOf("return;"));
  assert.match(early, /cursor\?\.DismissAfter\(idleTimeoutSec\);/);
  assert.doesNotMatch(early, /Create\(/);
});

test("clearing a run keeps the departure point, hiding the badge drops it", () => {
  const src = win("Companion/CursorCompanion.cs");
  assert.doesNotMatch(body(src, "internal void ClearRun()"), /departure = null|CancelLaunch/);
  assert.match(body(src, "internal void CancelLaunch()"), /departure = null;\n\s+ClearWaiting\(\);/);
});

test("steps of a run that ended move no cursor", () => {
  const handle = body(win("CommandBar/HudModel.Events.cs"), "void HandleEvent(");
  assert.ok(handle.indexOf("endedRuns.Contains(ended)) return;") < handle.indexOf("StepReceived?.Invoke("));
});

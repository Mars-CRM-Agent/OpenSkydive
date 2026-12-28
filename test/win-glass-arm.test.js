import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Two follow-ups of the liquid-glass drag (issue #161, PR #174): the glass trace no longer writes on the UI thread,
// and the result card can switch to its drag look before its 5 DIP drag threshold (off until the look is confirmed).
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/${p}`, import.meta.url), "utf8");

test("the glass trace is written by its own thread unless the synchronous mode is asked for", () => {
  const glass = win("CommandBar/LiquidGlass.cs");
  assert.match(glass, /TraceLog\.Write\(Path\.Combine\(dir, "liquid-glass\.log"\)/);
  assert.doesNotMatch(glass, /File\.AppendAllText/, "no file write left on the caller's thread");
  const log = win("CommandBar/TraceLog.cs");
  assert.match(log, /OPENSKYDIVE_GLASS_TRACE_SYNC"\) == "1"/);
  assert.match(log, /if \(Sync\)\s*\{\s*using \(PressTiming\.Span\("ui: trace write"\)\) Append\(path, line\);/,
    "the synchronous mode times each write as UI-thread work, so a stall shows in the frame-gap trace");
  assert.match(log, /IsBackground = true/);
  assert.match(log, /ProcessExit \+= [^;]*CompleteAdding\(\); writer\.Join\(500\);/, "queued lines are written before exit");
  assert.match(log, /trace write took \{ms:F1\} ms/, "a slow write is logged either way");
});

test("an armed card drag that is already committed moves at once; arming is off by default", () => {
  const drag = win("CommandBar/GlassDrag.cs");
  assert.match(drag, /var arm = TakeArm\(\);\s*if \(!arm\.Switched\) using \(PressTiming\.Span\("ui: drag look switch"\)\) enter\(\);/);
  assert.match(drag, /if \(!arm\.Committed\)\s*\{\s*try \{ compositor\.RequestCommitAsync\(\)/,
    "a look not yet committed still waits for its commit, so the window never moves ahead of it");
  assert.match(drag, /if \(arm\.Committed\) \{ Show\(gen, "armed before the threshold"\); Track\(\); \}/);
  const arm = win("CommandBar/GlassDrag.Arm.cs");
  assert.match(arm, /if \(armed && gen == armGeneration\) armedCommitted = true;/);
  assert.match(arm, /var committed = armedCommitted \|\| Ms\(armedTicks\) >= CommitWaitMs;\s*if \(!committed\) armHandoff = armGeneration;/);
  assert.match(arm, /else if \(active && gen == armHandoff\) Show\(generation, "armed commit"\);/,
    "a drag that took an armed switch before its commit moves as soon as that commit lands");
  assert.match(arm, /LiquidGlass\.Trace\("drag disarmed: no drag"\);\s*exit\(false\);/, "a press without a drag restores the look");
  const card = win("CommandBar/OutputCard.Drag.cs");
  assert.match(card, /if \(!armed && \(dx >= ArmDip \|\| dy >= ArmDip\)\) \{ armed = true; onDragArmed\?\.Invoke\(true\); \}\s*if \(dx < 5 && dy < 5\) return;/);
  assert.match(card, /void EndDrag\(\)\s*\{\s*dragOrigin = null;\s*Disarm\(\);/);
  const float = win("CommandBar/OutputFloat.Drag.cs");
  assert.match(float, /OPENSKYDIVE_CARD_ARM"\) == "1"/);
  assert.match(float, /void ArmDrag\(bool on\) \{ if \(ArmOn\) backdrop\.ArmGlassDrag\(on\); \}/);
});

test("an armed click disarms before it opens the card", () => {
  const card = win("CommandBar/OutputCard.cs");
  const drag = win("CommandBar/OutputCard.Drag.cs");
  assert.match(card, /headerBtn\.Click \+= \(_, _\) => \{ if \(!dragged\) ToggleAfterDisarm\(\);/);
  assert.match(drag, /var wasArmed = armed;[\s\S]*Disarm\(\);\s*if \(!wasArmed\) \{ onToggleExpand\(\); return; \}/,
    "a plain click opens at once; only an armed one waits for the look at rest");
});

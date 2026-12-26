import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Issue #137: on a hybrid-GPU laptop the Magnification control behind the liquid glass stopped redrawing after the
// first frame, and the bar kept a frozen copy of the window that had been behind it until it closed. The Windows app
// has no .NET test project, so this reads its source, as the other app-win tests do; the run on Windows freezes a
// working feed with OPENSKYDIVE_GLASS_FEED_FREEZE=hide|drop.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/${p}`, import.meta.url), "utf8");
const between = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a) + 1));
// MagnifierSource is split in two partial files; Draw and Blank live in MagnifierSource.Draw.cs, read first.
const magnifier = () => win("CommandBar/MagnifierSource.Draw.cs") + "\n" + win("CommandBar/MagnifierSource.cs");

test("every drawn frame answers the heartbeat, and the follow tick runs it after the first frame", () => {
  const src = magnifier();
  const draw = between(src, "void Draw(", "bool Blank(");
  assert.match(draw, /if \(frame is null \|\| FeedHeartbeat\.Dropping\) return;/, "the drop hook sits before any check");
  const drawn = draw.indexOf("ds.DrawImage(");
  const beat = draw.indexOf("heartbeat.Frame(bitmap, w, h);");
  assert.ok(drawn >= 0 && beat > drawn, "a frame answers once it is on the surface");
  assert.ok(beat < draw.indexOf("if (target.Frames++ != 0) return;"), "later frames answer too, not only the first");
  assert.match(src, /tick\.Tick \+= \(_, _\) =>\s*\{\s*using \(PressTiming\.Span\("ui: magnifier follow"\)\) Follow\(\);\s*using \(PressTiming\.Span\("ui: heartbeat"\)\) Beat\(\);\s*\};/);
  const show = between(src, "public void SetActive(", "void StartFrameWatchdog(");
  assert.match(show, /pacing\.Shown\(\);\s+heartbeat\.Shown\(\);/, "each show starts the heartbeat again");
});

test("a stale feed restarts once, then steps down to the blur backdrop", () => {
  const src = magnifier();
  const beat = between(src, "void Beat(", "void Fail(");
  assert.match(beat, /Verdict\.Fail\) Fail\("stale backdrop/);
  assert.match(beat, /Verdict\.Restart\) \{ SetActive\(false\); SetActive\(true\); \}/);
  const hb = win("CommandBar/FeedHeartbeat.cs");
  const tick = between(hb, "public Verdict Tick()", "void Probe(");
  assert.match(tick, /if \(restarted\) return Verdict\.Fail;\s+restarted = true;\s+return Verdict\.Restart;/);
  assert.match(tick, /answered = false;[\s\S]*restarted = false;/, "an answered probe forgives the restart");
});

test("an unanswered probe counts only while the screen is composed and the session unlocked", () => {
  const hb = win("CommandBar/FeedHeartbeat.cs");
  const tick = between(hb, "public Verdict Tick()", "void Probe(");
  assert.match(tick, /if \(!Composing\(\) \|\| Locked\(\)\) LiquidGlass\.Trace\(/);
  assert.ok(tick.indexOf("Locked()") < tick.indexOf("++misses"), "the guard comes before the count");
  assert.match(hb, /public const int Misses = 2;/);
  assert.match(hb, /const int NudgeLevels = 2/, "the probe stays below what the eye sees");
  assert.match(hb, /OPENSKYDIVE_GLASS_FEED_FREEZE/);
});

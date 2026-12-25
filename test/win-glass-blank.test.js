import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Issue #146: on some Windows systems the Magnification control behind the liquid glass draws only black, and the bar
// opened inside a black box. The Windows app has no .NET test project, so this reads its source, as the other
// app-win tests do; the run on Windows forces blank frames with OPENSKYDIVE_GLASS_FEED_BLANK=1.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/${p}`, import.meta.url), "utf8");
// MagnifierSource is split in two partial files; Draw and Blank live in MagnifierSource.Draw.cs, read first.
const magnifier = () => win("CommandBar/MagnifierSource.Draw.cs") + "\n" + win("CommandBar/MagnifierSource.cs");

test("a blank first frame is not drawn, and blank frames in a row turn liquid glass off", () => {
  const src = magnifier();
  const draw = src.slice(src.indexOf("void Draw("), src.indexOf("bool Blank("));
  const blank = draw.indexOf("if (target.Frames == 0 && Blank(bitmap, w, h)) return;");
  assert.ok(blank >= 0, "Draw checks the first frames of a show");
  assert.ok(blank < draw.indexOf("ds.DrawImage("), "before anything reaches the surface");
  assert.ok(blank < draw.indexOf("target.Frames++"), "and before the frame counts as the first");
  const check = src.slice(src.indexOf("bool Blank("), src.indexOf("public void Dispose()"));
  assert.match(check, /blankFrames == BlankFrame\.Limit\) queue\.TryEnqueue\(\(\) => Fail\(/);
  assert.match(check, /blankFrames = 0; return false;/, "a frame with content resets the count");
  const show = src.slice(src.indexOf("public void SetActive("), src.indexOf("void StartFrameWatchdog("));
  assert.match(show, /target\.Frames = 0;\s+blankFrames = 0;/, "each show starts counting again");
});

test("black and clear pixels count as blank, anything brighter does not", () => {
  const src = win("CommandBar/BlankFrame.cs");
  assert.match(src, /const byte Dark = 2;/);
  assert.match(src, /bgra\[i\] > Dark \|\| bgra\[i \+ 1\] > Dark \|\| bgra\[i \+ 2\] > Dark\) return false;/);
  assert.match(src, /OPENSKYDIVE_GLASS_FEED_BLANK/);
});

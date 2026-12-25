// Issue #148: the glass surface was resized from the capture pool's thread while XAML committed a frame on the
// window's thread; the commit failed with D2DERR_WRONG_STATE (DCompTreeHost::PreCommitMainDevice) and XAML ended
// the app. The surface is resized only on the window's thread, never while a frame is drawn into it, and a resize
// that throws there (a lost graphics device) is logged and retried, then turns liquid glass off, instead of
// escaping the dispatcher callback as an unhandled exception.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/CommandBar/${p}`, import.meta.url), "utf8");
const draw = read("MagnifierSource.Draw.cs");
const between = (src, from, to) => { const a = src.indexOf(from); assert.ok(a >= 0, `missing ${from}`); return src.slice(a, src.indexOf(to, a)); };

test("the glass surface is resized on the window's thread, never from the capture thread", () => {
  const frame = between(draw, "void Draw(Direct3D11CaptureFramePool sender)", "bool Blank(");
  assert.doesNotMatch(frame, /CanvasComposition\.Resize\(/, "Draw never resizes on the capture thread");
  assert.match(frame, /Interlocked\.Exchange\(ref resizing, 1\) == 0\) queue\.TryEnqueue\(\(\) => ResizeSurface\(w, h\)\);/,
    "Draw hands one resize at a time to the window's thread");
  const resize = between(draw, "void ResizeSurface(", "void Draw(");
  const calls = [...draw.matchAll(/CanvasComposition\.Resize\(/g)];
  assert.equal(calls.length, 1, "one resize in the file");
  assert.match(resize, /lock \(surfaceGate\) CanvasComposition\.Resize\(target\.Surface/, "the resize holds the gate");
  assert.doesNotMatch(read("MagnifierSource.cs"), /CanvasComposition\.Resize\(/, "no resize elsewhere");
});

test("a resize that throws on the window's thread is logged and retried, then turns liquid glass off", () => {
  const resize = between(draw, "void ResizeSurface(", "void Draw(");
  assert.match(resize, /catch \(Exception ex\)/, "the dispatcher callback never lets an exception out");
  assert.match(resize, /CrashLog\.Write\(\$"glass: surface resize to \{w\}x\{h\} failed \(\{\+\+resizeFailures\} in a row\)", ex\)/, "logged with its stack");
  assert.match(resize, /if \(resizeFailures >= ResizeFailureLimit\) Fail\(/, "repeated failures take the existing Fail path");
  assert.match(resize, /resizeFailures = 0;/, "a resize that works resets the count");
  assert.match(resize, /finally \{ Volatile\.Write\(ref resizing, 0\); \}/, "the next frame may ask again");
  assert.match(draw, /const int ResizeFailureLimit = 3;/);
});

test("every drawing session on the glass surface holds the same gate as the resize", () => {
  for (const file of ["MagnifierSource.cs", "MagnifierSource.Draw.cs"]) {
    for (const m of read(file).matchAll(/CanvasComposition\.CreateDrawingSession\(target\.Surface/g)) {
      const before = read(file).slice(Math.max(0, m.index - 120), m.index);
      assert.match(before, /lock \(surfaceGate\)/, `${file}: drawing session at ${m.index} outside the gate`);
    }
  }
});

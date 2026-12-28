// Issue #161 (drag start latency): the magnifier control captures the screen in its WM_PAINT every 33 ms. On the bar
// window's thread that work delayed a press reaching WinUI by up to a frame or more, so the drag started late. The
// magnifier's windows, timers and paint run on their own thread; the bar's thread keeps the surface resizes and the
// callbacks into the window (first frame, stopped, failed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/CommandBar/${p}`, import.meta.url), "utf8");
const src = read("MagnifierSource.cs");
const draw = read("MagnifierSource.Draw.cs");
const thread = read("MagnifierThread.cs");
const between = (s, from, to) => { const a = s.indexOf(from); assert.ok(a >= 0, `missing ${from}`); return s.slice(a, s.indexOf(to, a)); };

test("the magnifier source is built on its own thread, with OPENSKYDIVE_MAG_THREAD=0 as the way back", () => {
  assert.match(thread, /DispatcherQueueController\.CreateOnDedicatedThread\(\)/);
  assert.match(thread, /OPENSKYDIVE_MAG_THREAD"\) != "0"/);
  assert.match(src, /MagnifierThread\.Invoke\(MagnifierThread\.QueueFor\(ui\), \(\) => new MagnifierSource\(/);
  assert.match(read("DesktopFeed.cs"), /target\.Source = MagnifierSource\.Create\(/);
  assert.doesNotMatch(read("DesktopFeed.cs"), /new MagnifierSource\(/);
  assert.match(src, /queue = MagnifierThread\.QueueFor\(ui\);/);
});

test("calls from the window's thread are queued to the magnifier's thread in call order", () => {
  for (const name of ["public void SetActive(", "public void FollowNow(", "public void Dispose()", "void Fail("]) {
    const body = between(src, name, "\n    }\n");
    assert.match(body, /if \(!queue\.HasThreadAccess\)/, `${name} hops to the magnifier's thread`);
  }
});

test("callbacks into the window and surface resizes go back to the window's thread", () => {
  assert.match(src, /luma = new BackdropLuma\(device, ui, target\.Hwnd\);/);
  assert.match(src, /MagnifierThread\.Post\(ui, stopped\)/);
  assert.match(src, /MagnifierThread\.Post\(ui, \(\) => onFailed\(reason\)\)/);
  const frame = between(draw, "void Draw(", "bool Blank(");
  assert.match(frame, /ui\.TryEnqueue\(\(\) => ResizeSurface\(w, h\)\)/);
  assert.match(frame, /ui\.TryEnqueue\(\(\) =>\s*\{\s*if \(disposed\) return;[\s\S]*target\.FirstFrame\?\.Invoke\(\);/);
});

test("the Magnification API starts on the magnifier's thread, the one that owns its windows", () => {
  const init = between(src, "public static bool TryInitialize()", "\n    }\n");
  assert.match(init, /MagnifierThread\.Dedicated is \{ HasThreadAccess: false \} mags\) return MagnifierThread\.Invoke\(mags, TryInitialize\);/);
  assert.ok(init.indexOf("MagnifierThread.Invoke(") < init.indexOf("EnsureMagnification()"), "hop first, then initialise");
  assert.doesNotMatch(src, /static extern bool MagInitialize\(\)/, "no second MagInitialize on another thread");
});

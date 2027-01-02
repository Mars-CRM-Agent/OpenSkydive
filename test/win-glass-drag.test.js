import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Issue #161: dragging the Windows command bar with refractive liquid glass slid the stale desktop copy across the
// screen. The system move loop moves the window on the first mouse message, before the compositor has hidden that
// copy, and holding the loop back to wait for it dropped the mouse's travel. GlassDrag moves the window itself: the
// press hides the copy (the live blur under it is always attached), the window moves only once that is on screen, and
// always to the press position plus the cursor's travel, so no movement is lost.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/${p}`, import.meta.url), "utf8");
const between = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a) + 1));

test("GlassDrag tracks the cursor from the press and holds the window until the drag look is on screen", () => {
  const src = win("CommandBar/GlassDrag.cs");
  const begin = between(src, "public void Begin(", "public void Cancel()");
  assert.match(begin, /ClientToScreen\(hwnd, ref startCursor\);[\s\S]*press\.X \* rasterScale/,
    "the travel counts from the pointer event's own position, not from the cursor when a late handler runs");
  assert.doesNotMatch(src, /GetMessagePos\(/, "the last message's position is as late as the cursor");
  // A flick released before the press is handled lands at the queued button-up's position, not the cursor's now.
  assert.match(begin, /if \(!ButtonDown\(\)\) \{ Track\(\); TrackRelease\(\); Release\(\); \}/);
  assert.match(src, /PeekMessage\(out var m, 0, WM_LBUTTONUP, WM_LBUTTONUP, PM_NOREMOVE\)/);
  assert.match(src, /target = \(start\.X \+ m\.Pt\.X - startCursor\.X, start\.Y \+ m\.Pt\.Y - startCursor\.Y\);/);
  assert.match(begin, /startCursor\.X < rect\.Left[\s\S]*startCursor = now;/, "a position off the window falls back to the cursor");
  assert.match(begin, /SetCapture\(hwnd\);\s*\}\s*using \(PressTiming\.Span\("ui: drag look switch"\)\) enter\(\);/, "the switch starts on the press, not on the first move");
  assert.match(begin, /CompositionTarget\.Rendering \+= rendering;/);
  const track = between(src, "void Track()", "void Apply()");
  assert.match(track, /target = \(start\.X \+ p\.X - startCursor\.X, start\.Y \+ p\.Y - startCursor\.Y\);/,
    "the window goes where the cursor says, so a move before the switch is shown is not lost");
  const apply = between(src, "void Apply()", "void Release()");
  assert.match(apply, /if \(!shown \|\| target == applied\) return;/);
  assert.match(apply, /SetWindowPos\(hwnd, 0, target\.X, target\.Y/);
  const shown = between(src, "void OnRendering(", "nint OnMessage(");
  assert.match(begin, /enter\(\);[\s\S]*compositor\.RequestCommitAsync\(\)\.Completed = [\s\S]*Show\(gen, "committed"\)/,
    "the window waits for the compositor to commit the switch, not for a count of frame callbacks (ROG run b13)");
  assert.doesNotMatch(src, /ticksLeft|OPENSKYDIVE_DRAG_TICKS/);
  assert.doesNotMatch(between(src, "void OnRendering(", "void ReleaseSoon("), /TrackRelease\(\)|PeekMessage\(/, "no message queue read inside XAML's render tick (0x8000FFFF)");
  const show = between(src, "void Show(int gen", "static bool ButtonDown()");
  assert.doesNotMatch(src, /DwmFlush\(|OPENSKYDIVE_DRAG_FLUSH/, "the commit alone orders the switch before the move (ROG run b15)");
  assert.match(show, /return;\s*shown = true;[\s\S]*Apply\(\);\s*if \(released\) Finish\(\);/,
    "a release before the switch is shown still lands the window under the cursor");
  assert.match(shown, /if \(!shown && Ms\(pressTicks\) >= CommitWaitMs\) Show\(generation, "no commit reported"\);/);
  assert.match(shown, /if \(!released\)\s*\{\s*Track\(\);[\s\S]*?if \(!ButtonDown\(\)\) \{ Track\(\); ReleaseSoon\(\); \}/,
    "every frame reads the cursor and the button, so a drag moves even when no mouse message reaches the window");
  const msgs = between(src, "nint OnMessage(", "void Track()");
  assert.doesNotMatch(between(msgs, "case WM_CAPTURECHANGED:", "break;"), /Release\(\)/,
    "losing the capture does not end the drag while the button is still down");
  assert.doesNotMatch(src, /WM_NCLBUTTONDOWN|SC_MOVE|PostMessage/, "no system move loop for liquid glass");
});

test("LiquidLayer keeps the blur backdrop attached under the copy and only hides the copy for a drag", () => {
  const src = win("CommandBar/LiquidLayer.cs");
  const ctor = between(src, "public LiquidLayer(", "public void BeginDrag()");
  assert.doesNotMatch(ctor, /SystemBackdrop = null/);
  assert.match(ctor, /new MARGINS \{ L = -1, R = -1, T = -1, B = -1 \}/);
  const enter = between(src, "void EnterDragLook()", "void OnDragMoved()");
  assert.match(enter, /sprite\.IsVisible = false;/);
  assert.match(enter, /HudGlass\.SetSuspended\(content, true\);/);
  assert.doesNotMatch(enter, /SetWindowRgn|SystemBackdrop|DwmExtendFrameIntoClientArea|SetActive/,
    "nothing slow or outside the glass changes on the press");
  const movedFn = between(src, "void OnDragMoved()", "void ExitDragLook(");
  assert.match(movedFn, /stale = true;[\s\S]*target\.Paused = true;/);
  const exit = between(src, "void ExitDragLook(", "void RestoreLook()");
  assert.match(exit, /if \(!stale\)[\s\S]*RestoreLook\(\);/, "a click with no move restores at once");
  assert.match(exit, /resuming = true;[\s\S]*SetActive\(false\);\s*window\.DispatcherQueue\.TryEnqueue\([\s\S]*SetActive\(true, afterMove: true\)/,
    "the capture starts again on a later dispatcher turn, never in the call that stopped it");
  const first = between(src, "void OnFirstFrame()", "public void RememberShapes(");
  assert.match(first, /if \(reverted \|\| dragging \|\| target\.Flying \|\| target\.Frames == 0\) return;/);
  assert.match(first, /stale = false;\s*RestoreLook\(\);/);
});

test("HudBackdrop keeps the drag mask current at rest and routes drags", () => {
  const backdrop = win("CommandBar/HudBackdrop.cs");
  const setShapes = between(backdrop, "public void SetShapes(", "internal void Rebuild()");
  assert.match(setShapes, /else liquid\?\.RememberShapes\(next, rasterScale\);/);
  assert.match(setShapes, /size = windowPixels;[\s\S]*Rebuild\(\);/);
  assert.match(backdrop, /BeginGlassDrag\(Windows\.Foundation\.Point press, double rasterScale\) => liquid\?\.BeginDrag\(press, rasterScale\) == true;/);
  assert.doesNotMatch(backdrop, /WM_NCLBUTTONDOWN|HTCAPTION/, "no window falls back to the system move loop (#177, #233)");
  assert.match(win("CommandBar/LiquidLayer.cs"), /public bool BeginDrag\(Windows\.Foundation\.Point press, double rasterScale\) \{ if \(reverted\) return false;/);
  // The result card keeps main's drag (#233) and hands the move to the glass from the press, as the bar does.
  assert.match(win("CommandBar/OutputFloat.Drag.cs"), /bool StartDrag\(Point press\)\s*\{\s*if \(backdrop\.BeginGlassDrag\(press, scaleHost\.XamlRoot\?\.RasterizationScale \?\? 1\)\) \{ pinned = true; return false; \}/);
  assert.match(win("CommandBar/OutputFloat.cs"), /backdrop\.DragEnded \+= SaveDraggedPosition;/);
  // The bar keeps main's drag (lock, flight, settle) and hands the move to the glass from the press (#161, #177).
  const drag = win("CommandBar/HudWindow.Drag.cs");
  const start = between(drag, "bool StartDrag(", "void GlassDragEnded(");
  assert.match(start, /BarLocked \|\| flight\.IsFlying\) return false;[\s\S]*dragOrigin = [\s\S]*var scale = scaleHost\.XamlRoot\?\.RasterizationScale \?\? 1;\s*if \(backdrop\.BeginGlassDrag\(press, scale\)\) return false;[\s\S]*dragFrom = PressOnScreen\(press, scale, now\);/,
    "without liquid glass the drag is measured from the press too (ROG run b15, 150%: -240,48 of -300,60)");
  const onScreen = between(drag, "HudWin32.POINT PressOnScreen(", "void GlassDragEnded(");
  assert.match(onScreen, /HudWin32\.ClientToScreen\(hwnd, ref p\)[\s\S]*press\.X \* scale[\s\S]*return inside \? p : now;/);
  assert.match(drag, /backdrop\.DragEnded \+= GlassDragEnded;/);
  assert.match(between(drag, "void GlassDragEnded(", "void FollowDrag("), /Settle\(\);/);
  assert.match(win("CommandBar/HudView.cs"), /BarDragStarting\?\.Invoke\(e\.GetCurrentPoint\(null\)\.Position\)/);
  const card = win("CommandBar/OutputCard.Drag.cs");
  assert.match(card, /pressInWindow = e\.GetCurrentPoint\(null\)\.Position;/);
  assert.match(card, /following = onDragStarted\(pressInWindow\);/, "the output card's drag starts from its press, not from the 5 DIP threshold");

  const feed = win("CommandBar/DesktopFeed.cs");
  assert.match(feed, /var shown = IsWindowVisible\(t\.Hwnd\);\s+t\.Source\?\.SetActive\(shown && !t\.Paused && !t\.Flying, afterMove: t\.Landed, park: !t\.Paused\)/);
  const glass = win("CommandBar/HudGlass.cs");
  assert.match(glass, /static Brush DragFill\(\) => new SolidColorBrush\(Color\.FromArgb\(0,/, "the XAML fill only clears the refraction");
  assert.match(backdrop, /CreateEffectFactory\(tinted, \["tint\.Color"\]\)/, "the live blur carries an animatable tint");
  assert.match(backdrop, /liquid\.DragLook = DragTint;/);
  assert.match(backdrop, /InsertColor\("tint\.Color", GlassLegibility\.BlobTint\)/, "the drag look takes the glass's current tint (ROG run b12)");
  const layer = win("CommandBar/LiquidLayer.cs");
  assert.match(between(layer, "void EnterDragLook()", "void OnDragMoved()"), /DragLook\?\.Invoke\(\);[\s\S]*sprite\.IsVisible = false;/,
    "tinted before the copy is hidden");
});

test("FeedHeartbeat never leaves the magnifier tinted or paints a faint box around the bar", () => {
  const hb = win("CommandBar/FeedHeartbeat.cs");
  assert.match(hb, /public bool SuppressDraw => nudged \|\| Environment\.TickCount64 < Interlocked\.Read\(ref settleUntilMs\);/,
    "frames still carrying a cleared nudge are not drawn either");
  const nudge = between(hb, "bool SetNudge(", "static double Mean(");
  assert.ok(nudge.indexOf("if (on) nudged = true;") < nudge.indexOf("MagSetColorEffect("), "suppress before the nudge applies");
  assert.match(nudge, /if \(!on\) \{ Interlocked\.Exchange\(ref settleUntilMs, Environment\.TickCount64 \+ SettleMs\); nudged = false; \}/);
  assert.match(between(hb, "public void Frame(", "public void ClearNudge("), /SequenceEqual\(before\)\)\s*Interlocked\.Exchange\(ref settleUntilMs, 0\);/);
  assert.match(hb, /public void ClearNudge\(\)/);
  const probe = between(hb, "void Probe(", "bool SetNudge(");
  assert.match(probe, /SetNudge\(true\)/, "probe pulses nudge on instead of toggling it on for a full interval");
  const frame = between(hb, "public void Frame(", "public void ClearNudge(");
  assert.match(frame, /onAnswered\?\.Invoke\(\);/, "probe clears the colour nudge immediately when answered");

  const mag = win("CommandBar/MagnifierSource.cs") + "\n" + win("CommandBar/MagnifierSource.Draw.cs");
  assert.match(mag, /SetLayeredWindowAttributes\(host, 0, 1, 2\);/, "magnifier host stays invisible on screen");
  assert.match(mag, /if \(!heartbeat\.SuppressDraw\)/, "nudged probe frames are never drawn onto the glass surface");
});

test("a resume after a drag draws no frame from the old place, and changes nothing on screen (ROG runs b10, b11)", () => {
  const mag = win("CommandBar/MagnifierSource.cs");
  const active = between(mag, "public void SetActive(", "void StartFrameWatchdog()");
  assert.match(active, /if \(afterMove\) gate\.Arm\(\);[\s\S]*Follow\(\);[\s\S]*StartCapture\(\);/, "armed before frames flow");
  assert.match(active, /StopCapture\(\);[^\n]*\s*gate\.Reset\(\);/);
  assert.doesNotMatch(mag, /MagSetColorEffect|ResumeMarker/, "no tint marks the frame: it showed on screen (b11)");
  const follow = between(mag, "void Follow()", "void StartCapture()");
  assert.match(follow, /target\.Paused/, "a paused feed keeps its source at the place of the last frame drawn");
  const draw = win("CommandBar/MagnifierSource.Draw.cs");
  const hold = draw.indexOf("gate.Hold("), paint = draw.indexOf("ds.DrawImage(bitmap"), remember = draw.indexOf("gate.Remember(");
  assert.ok(hold > 0 && hold < paint, "old-place frames are dropped before anything is drawn");
  assert.ok(hold < draw.indexOf("Blank(bitmap"), "a held frame never counts as a blank one");
  assert.ok(remember > paint, "the thumbnail is of a frame that was drawn");
  const g = win("CommandBar/ResumeGate.cs");
  const holdFn = between(g, "public bool Hold(", "static void Shrink(");
  assert.match(holdFn, /if \(differs \|\| \(held >= CapFrames && now - firstHeldMs >= CapMs\)\)/, "drawn once it differs, or after the cap");
  assert.match(between(g, "public void Remember(", "public void Arm()"), /armed\) return;/, "held frames never replace the old thumbnail");
});

test("the desktop copy is clipped to the glass and a tray flight parks the capture", () => {
  const layer = win("CommandBar/LiquidLayer.cs");
  const outline = win("CommandBar/LiquidLayer.Outline.cs");
  assert.match(layer, /if \(ready && shapes\.Count > 0\) ClipDesktop\(shapes, rasterScale\);/, "the copy never fills the window's margin");
  const flight = outline.slice(outline.indexOf("public void SetFlight("));
  assert.match(flight, /SetWindowRgn\(hwnd, 0, false\);[\s\S]*SetActive\(false, park: true\);/, "no region, or the tray glyph is cut off; the session stays");
  assert.match(layer, /RestoreLook\(\);\s*SetShapes\(lastShapes, lastScale\);/, "the region is cut again once the bar has landed");
  const feed = win("CommandBar/DesktopFeed.cs");
  assert.match(feed, /if \(!watching\) timer\?\.Stop\(\);/, "nothing polls while every window is hidden");
  for (const f of ["HudWindow.cs", "OutputFloat.cs", "RunBadge.cs"])
    assert.match(win("CommandBar/" + f), /SWP_SHOWWINDOW\);[\s\S]{0,80}backdrop\.OnShown\(\);|backdrop\.OnShown\(\);[\s\S]{0,200}SWP_SHOWWINDOW/, f + " wakes the capture on show");
});

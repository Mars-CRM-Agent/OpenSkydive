import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The first-run pages must stay readable when a high display scale leaves less than their 1000x688 DIP, and when Windows
// "Text size" is enlarged. The layouts themselves are measured by app-win/tests/OnboardingFitTests on Windows; this
// keeps the rules it relies on in the source, on every platform.
const src = new URL("../app-win/src/OpenSkydive.Win/", import.meta.url);
const read = (p) => readFileSync(new URL(p, src), "utf8");
const pages = readdirSync(new URL("Onboarding/", src)).filter((f) => f.endsWith(".cs"));

test("the window takes its pixels from the scale and is capped by the work area", () => {
  const fit = read("Shell/WindowFit.cs");
  assert.match(fit, /Math\.Min\(\(int\)Math\.Ceiling\(designWidth \* scale\), Math\.Max\(\d+, work\.Width - 20\)\)/);
  assert.match(fit, /Math\.Min\(\(int\)Math\.Ceiling\(designHeight \* scale\), Math\.Max\(\d+, work\.Height - 20\)\)/);
  assert.match(read("Shell/WindowChrome.cs"), /WindowFit\.Place\(/);
});

test("the open window is sized again when the scale, the display or the work area changes", () => {
  const fit = read("Shell/WindowFit.cs");
  assert.match(fit, /case WmDpiChanged or WmDisplayChange:/);
  assert.match(fit, /case WmSettingChange when wParam == SpiSetWorkArea:/);
  const window = read("Onboarding/OnboardingWindow.cs");
  assert.match(window, /WindowFit\.Follow\(this, PageWidth, PageHeight\);/);
  assert.match(window, /_host\.SizeChanged \+= \(_, _\) => FitPage\(\);/);
  // The event comes from a background thread.
  assert.match(window, /OnTextScaleChanged\([^)]*\) => DispatcherQueue\.TryEnqueue\(FitPageSoon\);/);
});

test("a window that only lacks its own frame gets the design's layout", () => {
  const window = read("Onboarding/OnboardingWindow.cs");
  assert.match(window, /Room\(double design, double actual\) => actual >= design - Frame \? design : actual;/);
  assert.match(window, /width = Room\(PageWidth, _host\.ActualWidth\), height = Room\(PageHeight, _host\.ActualHeight\);/);
});

test("a page reflows: only the drawn demos are scaled as a picture", () => {
  const boxes = pages.filter((f) => read(`Onboarding/${f}`).includes("new Viewbox"));
  assert.deepEqual(boxes, ["OnboardingFit.cs"]);
  for (const demo of ["OnboardingDemos.cs", "ShortcutsDemoView.cs"])
    assert.match(read(`Onboarding/${demo}`), /IsTextScaleFactorEnabled = false/, demo);
});

test("the main button stays outside the part that scrolls", () => {
  const scenes = read("Onboarding/OnboardingWindow.Scenes.cs");
  assert.match(scenes, /page\.Children\.Add\(fit\.Scroller\(content\)\);/);
  assert.match(scenes, /page\.Children\.Add\(footer\);/);
  assert.match(scenes, /right\.Children\.Add\(fit\.Scroller\(column\)\);/);
  assert.match(scenes, /right\.Children\.Add\(footer\);/);
});

test("the notice window grows with its text and keeps its buttons outside the part that scrolls", () => {
  const notice = read("Shell/NoticeWindow.cs");
  assert.match(notice, /MinWidth = 420, MinHeight = 230;/);
  assert.match(notice, /Math\.Max\(MinHeight, \(int\)Math\.Ceiling\(height\)\)/);
  assert.match(notice, /MinWidth \* UiSettings\.TextScaleFactor/);
  assert.match(notice, /new ScrollViewer\s*\{\s*Content = message,/);
  assert.match(notice, /page\.Children\.Add\(buttons\);/);
  assert.match(notice, /WindowFit\.Follow\(this, \(\) => design\);/);
  assert.match(notice, /TextSizeChanged\([^)]*\) => DispatcherQueue\.TryEnqueue\(Grown\);/);
});

const exe = process.env.OPENSKYDIVE_ONBOARDING_FIT;
test("no onboarding page or notice is cut at any offered scale and text size", { skip: !exe && "set OPENSKYDIVE_ONBOARDING_FIT to the built OnboardingFitTests exe" }, () => {
  for (const size of ["100", "150", "225"]) {
    const out = mkdtempSync(join(tmpdir(), "onboarding-fit-"));
    const run = spawnSync(exe, ["--out", out, "--text-scale", size], { timeout: 600_000 });
    const lines = readFileSync(join(out, "result.txt"), "utf8").split(/\r?\n/);
    assert.equal(run.status, 0, `text ${size} %\n${lines.filter((l) => /^(FAIL offered|CRASH)/.test(l)).join("\n")}`);
  }
});

// The idle command bar's placeholder over light glass (C9 follow-up): a backing at the task rows' reading depth and a
// placeholder bright enough for 4.5:1 there, still dimmer than typed words.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = (p) => readFileSync(new URL(`../app/Sources/${p}`, import.meta.url), "utf8");
const idle = app("OpenSkydive/HUDIdleBar.swift");
const view = app("OpenSkydive/HUDView.swift");
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const ratio = (a, b) => (Math.max(lin(a), lin(b)) + 0.05) / (Math.min(lin(a), lin(b)) + 0.05);

test("the backing has the task rows' reading depth (Pill.pill(reading:), sched-ui)", () => {
  assert.match(idle, /static let fill = Color\(white: 0\.12, opacity: 0\.78\)/);
});

test("the placeholder keeps 4.5:1 over the backing on the lightest glass, and stays dimmer than typed words", () => {
  const [, w, o] = idle.match(/Color\(white: ([\d.]+), opacity: ([\d.]+)\)/).map(Number);
  const a = Number(idle.match(/static let placeholder = ([\d.]+)/)[1]);
  // Liquid Glass measured up to linear luminance 0.53 over white on the test Air; allow brighter stripes (sRGB 0.86).
  for (const glass of [0.76, 0.86]) {
    const bg = o * w + (1 - o) * glass;
    assert.ok(ratio(a + (1 - a) * bg, bg) >= 4.5, `placeholder on glass ${glass}`);
    assert.ok(ratio(1, bg) >= 7, `typed words on glass ${glass}`);
  }
  assert.ok(a <= 0.75, "the placeholder must stay visibly dimmer than typed (full white) words");
});

test("one look: the listening scrim's band, with no switch for other looks", () => {
  assert.match(idle, /band\.cover\(t \* h\)/);
  assert.doesNotMatch(idle + view, /idleBarStyle|IdleBar\.style|case flat/);
});

test("the bar draws the backing while not listening and hands over to the listening scrim", () => {
  assert.match(view, /\.background \{ IdleBacking\(band: caption == nil \? ListeningBand\.text : IdleBar\.captionBand\)\.opacity\(model\.isListening \? 0 : 1\)\.animation\(ListeningBand\.ease\(!model\.isListening\), value: model\.isListening\) \}/);
  // AppKit ignores a prompt's style: the readable placeholder is a label behind the empty field.
  assert.match(view, /TextField\(text: \$model\.text, prompt: Text\(""\)\)/);
  assert.match(view, /if model\.text\.isEmpty \{\n\s*Text\(placeholder\)\.font\(\.system\(size: 17, weight: \.medium\)\)\n\s*\.foregroundStyle\(Color\.white\.opacity\(IdleBar\.placeholder\)\)/);
});

test("with a caption the band reaches over it, and the caption is as bright as the placeholder (task-row follow-up)", () => {
  const [, top, bottom] = idle.match(/captionBand = VoiceGlowTextBand\(top: ([\d.]+), bottom: ([\d.]+)/).map(Number);
  // The 11 pt caption and the 17 pt field share the 56 pt bar, from about 9 to 45 pt.
  assert.ok(top <= 9 && bottom >= 45);
  assert.match(view, /Text\(caption\)\.font\(\.system\(size: 11, weight: \.semibold\)\)\.foregroundStyle\(Color\.white\.opacity\(IdleBar\.placeholder\)\)/);
});

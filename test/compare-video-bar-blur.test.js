// A take typed into OpenSkydive's command bar keeps its top strip readable in the public cut (founder 2026-12-25).
import test from "node:test";
import assert from "node:assert/strict";
import { BAR_STRIP, PUBLIC_BLUR, fixedBlur, publicBlur } from "../bench/compare-video/compose.js";

test("an HTTP take keeps the voice-bar blur; a bar take has none", () => {
  assert.deepEqual(publicBlur({ tool: "osd" }), PUBLIC_BLUR.osd);
  assert.deepEqual(publicBlur({ tool: "osd", osd_input: "http" }), PUBLIC_BLUR.osd);
  assert.deepEqual(publicBlur({ tool: "osd", osd_input: "bar" }), []);
  assert.deepEqual(publicBlur({ tool: "skydive" }), []);
});

test("fixed areas of a bar take start under the bar strip", () => {
  const areas = [{ x: 0, y: 128, w: 800, h: 50 }, { x: 0, y: 150, w: 100, h: 100 }, { x: 0, y: 400, w: 10, h: 10 }];
  assert.deepEqual(fixedBlur({ tool: "osd", osd_input: "bar" }, areas),
    [{ x: 0, y: BAR_STRIP, w: 100, h: 50 }, { x: 0, y: 400, w: 10, h: 10 }]);
  assert.deepEqual(fixedBlur({ tool: "skydive" }, areas), areas);
  assert.deepEqual(fixedBlur({ tool: "osd", osd_input: "bar" }, undefined), []);
});

// VadHistory (src/voice/vad-preroll.js): offline VAD pre-roll stitching, clamping and memory bounds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { VadHistory } from "../src/voice/vad-preroll.js";

const ramp = (from, len) => Float32Array.from({ length: len }, (_, i) => from + i);

test("VadHistory prepends up to preRoll samples before seg.start", () => {
  const h = new VadHistory(10);
  for (let i = 0; i < 40; i += 8) h.push(ramp(i, 8), i >= 24);
  const seg = { start: 24, samples: ramp(24, 12) };
  const out = h.prepend(seg);
  assert.deepEqual([...out], [...ramp(14, 22)]);
});

test("VadHistory never overlaps the previous segment's end", () => {
  const h = new VadHistory(10);
  for (let i = 0; i < 48; i += 8) h.push(ramp(i, 8), true);
  const first = h.prepend({ start: 8, samples: ramp(8, 12) }); // ends at 20
  assert.deepEqual([...first], [...ramp(0, 20)]);
  const second = h.prepend({ start: 24, samples: ramp(24, 10) }); // only 4 samples before start since prevEnd=20
  assert.deepEqual([...second], [...ramp(20, 14)]);
});

test("VadHistory handles a segment starting at 0 or right after prevEnd", () => {
  const h = new VadHistory(10);
  h.push(ramp(0, 16), true);
  const out = h.prepend({ start: 0, samples: ramp(0, 16) });
  assert.deepEqual([...out], [...ramp(0, 16)]);
  h.push(ramp(16, 16), true);
  const next = h.prepend({ start: 16, samples: ramp(16, 16) });
  assert.deepEqual([...next], [...ramp(16, 16)]);
});

test("VadHistory prunes old idle audio to stay bounded", () => {
  const h = new VadHistory(512);
  for (let i = 0; i < 200; i++) h.push(new Float32Array(512), false); // 6.4 s idle
  const kept = h.chunks.reduce((n, c) => n + c.samples.length, 0);
  assert.ok(kept <= 512 + 16000 + 512, `expected bounded idle buffer, got ${kept}`);
});

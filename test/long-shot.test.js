import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pointConfig } from "../src/point/config.js";
import { Points } from "../src/point/index.js";
import { withPointShots, pointLine } from "../src/point/context.js";
import { encodePng } from "../src/executor/native/png.js";

const png = () => encodePng({ width: 4, height: 3, data: Buffer.alloc(4 * 3 * 4, 200) });
const shooter = (calls, kind) => async (args, paths) => {
  calls.push({ kind, ...args });
  for (const p of Object.values(paths)) writeFileSync(p, png());
  return { x: args.x, y: args.y, px: 10, py: 10, scale: 2, width: 4, height: 3, ...(kind === "long" && { long: { frames: 3, app: "Safari", title: "Page" } }) };
};
const make = (calls) => new Points({ ...pointConfig({}, {}), dir: mkdtempSync(join(tmpdir(), "osd-long-")) },
  { shoot: shooter(calls, "shot"), long: shooter(calls, "long") });

test("a long-shot request with a pointer takes one long shot, even without a pointing word", async () => {
  const calls = [];
  const points = make(calls);
  const c = await withPointShots(points, "截一张长截图，翻译成中文发给豆包", { pointer: { x: 400, y: 300 } });
  assert.deepEqual(calls.map((c) => c.kind), ["long"]);
  assert.equal(c.point.marks[0].long, true);
  assert.match(pointLine(c), /a long screenshot/);
  assert.equal(points.get(c.point.batch).marks[0].long.frames, 3);
});

test("shots the bar took get one long shot added at the pointer", async () => {
  const calls = [];
  const points = make(calls);
  const r = await points.capture({ x: 100, y: 120, said: "这个页面", source: "voice" });
  const ctx = { pointer: { x: 400, y: 300 }, point: { batch: r.batch } };
  const c = await withPointShots(points, "把这个页面截一张长截图", ctx);
  assert.deepEqual(calls.map((c) => c.kind), ["shot", "long"]);
  assert.deepEqual([calls[1].x, calls[1].y], [400, 300]);
  assert.equal(c.point.marks.length, 2);
  await withPointShots(points, "把这个页面截一张长截图", ctx);
  assert.equal(calls.length, 2, "only one long shot per batch");
});

test("an ordinary pointing request takes no long shot", async () => {
  const calls = [];
  const points = make(calls);
  await withPointShots(points, "把这个发给 DeepSeek", { pointer: { x: 1, y: 2 } });
  assert.deepEqual(calls.map((c) => c.kind), ["shot"]);
});

test("without a long shooter the request still gets an ordinary shot", async () => {
  const calls = [];
  const points = new Points({ ...pointConfig({}, {}), dir: mkdtempSync(join(tmpdir(), "osd-long-")) }, { shoot: shooter(calls, "shot"), long: null });
  await withPointShots(points, "这个截一张长截图", { pointer: { x: 1, y: 2 } });
  assert.deepEqual(calls.map((c) => c.kind), ["shot"]);
});

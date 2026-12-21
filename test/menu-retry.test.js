// A named-key chord whose menu item stayed disabled with the app in front is pressed again after the
// last plain click is repeated with the app in front (src/executor/canvas-click.js keyAfterFrontClick).
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyAfterFrontClick, rememberClick } from "../src/executor/canvas-click.js";

const DISABLED = { effect: "suspected_noop", evidence: 'its menu item "删除照片" stayed disabled with the app in front' };
const fakeX = (reply) => {
  const x = { ops: [], resets: 0, lastSize: () => ({ width: 2400, height: 1440 }), windows: new Map([["Photos", { id: 7, x: 360, y: 90, width: 1200, height: 720 }]]),
    elementCentre: async () => ({ point: [960, 450] }), reset: async () => { x.resets++; }, op: async (op, a) => { x.ops.push([op, a]); return reply; } };
  return x;
};
const deps = (clicks) => ({ desk: async () => () => {}, session: async () => ({ click: async (px) => clicks.push(px), end: async () => {} }) });

test("the last plain click is repeated in front and the key pressed again", async () => {
  const x = fakeX({ effect: "confirmed", evidence: 'chose the menu item "删除1张照片" with the app briefly in front' });
  const clicks = [];
  rememberClick(x, "Photos", 83, {});
  const note = await keyAfterFrontClick(x, "Photos", "cmd+BackSpace", DISABLED, deps(clicks));
  assert.deepEqual(clicks, [[1200, 720]], "element 83's centre, in frame pixels");
  assert.deepEqual(x.ops, [["key", { app: "Photos", key: "cmd+BackSpace" }]]);
  assert.match(note, /clicked again with Photos briefly in front/);
});

test("nothing is repeated without a disabled item, a plain click, or for another app", async () => {
  const x = fakeX({ effect: "confirmed" });
  const clicks = [];
  assert.equal(await keyAfterFrontClick(x, "Photos", "cmd+BackSpace", DISABLED, deps(clicks)), null, "no click remembered");
  rememberClick(x, "Photos", 83, { count: 2 });
  assert.equal(await keyAfterFrontClick(x, "Photos", "cmd+BackSpace", DISABLED, deps(clicks)), null, "a double click is not plain");
  rememberClick(x, "Photos", 83, {});
  assert.equal(await keyAfterFrontClick(x, "Photos", "cmd+BackSpace", { effect: "unverifiable" }, deps(clicks)), null);
  assert.equal(await keyAfterFrontClick(x, "Notes", "cmd+BackSpace", DISABLED, deps(clicks)), null);
  assert.equal(clicks.length, 0);
});

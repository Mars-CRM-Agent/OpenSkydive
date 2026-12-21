// mark_screen (src/point/mark.js): "圈出这里" / "圈出鼠标所在的位置" draws a ring on screen through a mark event,
// and the result card's sentences follow the words' language (final event lang).
import { test } from "node:test";
import assert from "node:assert/strict";
import { markScreen, markSpot, wantsMark, shapeStrokes, cleanStrokes } from "../src/point/mark.js";
import { toolsFor, toPlan } from "../src/agent/tools.js";
import { pointedContext } from "../src/point/agent-tool.js";
import { wordsLang, Narrator } from "../src/agent/narrate.js";

const said = (...s) => s.map((content) => ({ role: "user", content }));
const names = (msgs, o) => toolsFor(msgs, o).map((t) => t.function.name);

test("mark_screen is offered for circling words in Chinese and English, or with point shots", () => {
  for (const w of ["圈出鼠标所在的位置", "圈出这里", "圈一下屏幕这个位置", "帮我标出保存按钮", "在这下面划一条线", "画个箭头指着它", "circle where my mouse is", "highlight this", "underline this"]) {
    assert.ok(wantsMark(said(w)), w);
    assert.ok(names(said(w)).includes("mark_screen"), w);
  }
  assert.ok(!names(said("打开计算器")).includes("mark_screen"));
  assert.ok(names(said("这个是什么"), { shots: true }).includes("mark_screen"));
  assert.deepEqual(toPlan("mark_screen", { x: 1, y: 2 }), { mark: { x: 1, y: 2 } });
});

test("the spot: the planner's x/y, else the newest point mark, else the bar's pointer", () => {
  const context = { pointer: { x: 10.4, y: 20.6 }, point: { batch: "b", marks: [{ n: 1, x: 1, y: 2 }, { n: 2, x: 1167, y: 484 }] } };
  assert.deepEqual(markSpot({ x: 5, y: 6 }, context), { x: 5, y: 6, from: "planner" });
  assert.deepEqual(markSpot({}, context), { x: 1167, y: 484, from: "point" });
  assert.deepEqual(markSpot({}, { pointer: context.pointer }), { x: 10, y: 21, from: "pointer" });
  assert.equal(markSpot({}, null), null);
});

test("markScreen publishes one mark event and tells the planner it is shown", async () => {
  const events = [];
  const text = await markScreen({ args: { label: "这里", seconds: 99 }, context: { pointer: { x: 300, y: 200 } }, emit: (e) => events.push(e) });
  assert.match(text, /^ok: a red ring is shown/);
  assert.deepEqual(events, [{ type: "mark", x: 300, y: 200, seconds: 30, shape: "ring", label: "这里" }]);
});

test("without a spot, a point shot finds the pointer; with neither the planner is told", async () => {
  const events = [];
  const points = { capture: async (a) => { assert.equal(a.source, "agent"); return { mark: { x: 7, y: 8 } }; } };
  assert.match(await markScreen({ args: {}, emit: (e) => events.push(e), points }), /^ok:/);
  assert.equal(events[0].x, 7);
  assert.match(await markScreen({ args: {}, emit: () => assert.fail("no event") }), /^error: no spot/);
});

test("a steer that brings point shots updates what the run points at", () => {
  const old = { app: "x", pointer: { x: 1, y: 1 } };
  assert.equal(pointedContext(old, {}), old);
  const next = pointedContext(old, { pointer: { x: 9, y: 9 }, point: { batch: "b", marks: [] } });
  assert.deepEqual(next, { app: "x", pointer: { x: 9, y: 9 }, point: { batch: "b", marks: [] } });
});

test("the final event's lang follows the words, so a Chinese instruction gets an all-Chinese card", () => {
  assert.deepEqual(wordsLang("圈出我鼠标在的这个位置。"), { lang: "zh-Hans" });
  assert.deepEqual(wordsLang("圈出這裡"), { lang: "zh-Hant" });
  assert.deepEqual(wordsLang("circle this"), { lang: "en" });
  assert.equal(wordsLang("123"), null);
});

test("a run that starts as a steer says only its start line, in the words' language", () => {
  const out = [];
  let later;
  const n = new Narrator((e) => out.push(e), { instructionOf: () => "圈出我鼠标在的这个位置。", defer: (f) => { later = f; }, setTimer: () => 0, clearTimer: () => {} });
  n.observe({ type: "status", state: "planning", message: "steered", run_id: "r1" });
  later();
  assert.deepEqual(out.map((e) => [e.kind, e.lang]), [["start", "zh-Hans"]]);
  n.observe({ type: "status", state: "planning", message: "steered", run_id: "r1" });
  assert.equal(out.at(-1).kind, "steer");
  assert.equal(out.at(-1).lang, "zh-Hans");
});

test("shapes become strokes around the spot; a ring stays the app's own", async () => {
  assert.deepEqual(shapeStrokes("ring", 0, 0, 10), []);
  assert.deepEqual(shapeStrokes("underline", 100, 100, 10), [[[86, 105], [114, 105]]]);
  assert.equal(shapeStrokes("arrow", 100, 100, 40).length, 2);
  assert.equal(shapeStrokes("box", 100, 100, 40)[0].length, 5);
  const events = [];
  await markScreen({ args: { shape: "arrow" }, context: { pointer: { x: 500, y: 400 } }, emit: (e) => events.push(e), os: "darwin" });
  assert.equal(events[0].shape, "arrow");
  assert.deepEqual(events[0].strokes[0].at(-1), [489, 412]); // the shaft ends just short of the spot
});

test("freehand strokes are cleaned, capped and drawn as given", async () => {
  assert.deepEqual(cleanStrokes([[[1.4, 2.6], [3, 4], ["x", 1]], [[5, 6]], "no"]), [[[1, 3], [3, 4]]]);
  const events = [];
  const text = await markScreen({ args: { strokes: [[[10, 10], [20, 30], [40, 5]]] }, emit: (e) => events.push(e) });
  assert.match(text, /^ok: 1 freehand stroke/);
  assert.equal(events[0].shape, "freehand");
  assert.deepEqual(events[0].strokes, [[[10, 10], [20, 30], [40, 5]]]);
  assert.match(await markScreen({ args: { shape: "freehand", x: 1, y: 1 }, emit: () => {} }), /^error: freehand needs strokes/);
});

test("relative strokes are drawn around the spot; check is a built-in shape", async () => {
  const events = [];
  await markScreen({ args: { relative: true, strokes: [[[-10, 0], [0, 10], [20, -15]]] }, context: { pointer: { x: 100, y: 200 } }, emit: (e) => events.push(e) });
  assert.deepEqual(events[0].strokes, [[[90, 200], [100, 210], [120, 185]]]);
  assert.equal(events[0].shape, "freehand");
  assert.equal(shapeStrokes("check", 100, 100, 10)[0].length, 3);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { canvasClick, notCanvas } from "../src/executor/canvas-click.js";

const CANVAS = { roles: ["AXGroup", "AXScrollArea", "AXSplitGroup", "AXWindow", "AXApplication"], actions: ["AXShowMenu"] };

// A NativeExecutor stand-in: a frame of 200x100 px of a window of 100x50 pt at (10, 20); hash()
// answers the queued values in turn (the last one repeats).
function fakeX({ hashes = ["h0"], size = { width: 200, height: 100 }, window = { x: 10, y: 20, width: 100, height: 50, id: 7 } } = {}) {
  const log = [];
  const q = [...hashes];
  return {
    log,
    lastSize: () => size,
    windows: new Map(window ? [["App", window]] : []),
    hash: async () => { log.push("hash"); return q.length > 1 ? q.shift() : q[0]; },
    reset: async (app) => { log.push(`reset ${app}`); },
  };
}

function deps(log, hit = CANVAS, { fail } = {}) {
  return {
    hit: async (app, pt) => { log.push(`hit ${pt}`); return hit; },
    session: async (app, o) => {
      log.push(`front ${app} ${o.window.id}`);
      if (fail) throw new Error(fail);
      return { click: async (p) => { log.push(`front click ${p}`); }, end: async () => { log.push("end"); } };
    },
    desk: async () => { log.push("desk"); return () => log.push("desk released"); },
    polls: 3,
    gapMs: 1,
  };
}

const sender = (log, r = "ok") => async () => { log.push("click"); return r; };

test("a dead click on a canvas is clicked once more with the app in front, holding the desk", async () => {
  const x = fakeX();
  const r = await canvasClick(x, "App", [100, 50], {}, sender(x.log), deps(x.log));
  assert.match(r, /^clicked; .*briefly in front/);
  assert.match(r, /A text field or text entry it opened takes type_text now/);
  // [100, 50] px of a 200x100 frame of a 100x50 pt window at (10, 20) -> (60, 45) on screen.
  assert.deepEqual(x.log, ["hash", "click", "hash", "hash", "hash", "hit 60,45", "desk", "reset App", "front App 7", "front click 100,50", "end", "desk released"]);
});

test("a click that changed the screen is never sent again", async () => {
  const x = fakeX({ hashes: ["h0", "h0", "h1"] });
  assert.equal(await canvasClick(x, "App", [100, 50], {}, sender(x.log), deps(x.log)), "ok");
  assert.deepEqual(x.log, ["hash", "click", "hash", "hash"]);
});

test("an unchanged click on a control, text or web content is never sent again", async () => {
  for (const hit of [
    { roles: ["AXButton", "AXToolbar", "AXWindow", "AXApplication"], actions: ["AXPress"] },
    { roles: ["AXTextArea", "AXScrollArea", "AXWindow", "AXApplication"], actions: [] },
    { roles: ["AXGroup", "AXWebArea", "AXScrollArea", "AXWindow", "AXApplication"], actions: [] },
    { roles: ["AXImage", "AXGroup", "AXWindow", "AXApplication"], actions: ["AXPress"] },
    null,
  ]) {
    const x = fakeX();
    assert.equal(await canvasClick(x, "App", [100, 50], {}, sender(x.log), deps(x.log, hit)), "ok");
    assert.deepEqual(x.log, ["hash", "click", "hash", "hash", "hash", "hit 60,45"], JSON.stringify(hit));
  }
});

test("clicks with options and clicks without a measured window skip the check", async () => {
  const cases = [
    ["Name", {}, {}],
    [17, { option: "2D Bar" }, {}],
    [[100, 50], { modifiers: ["cmd"] }, {}],
    [[100, 50], { count: 2 }, {}],
    [[100, 50], { holdMs: 300 }, {}],
    [[100, 50], {}, { window: null }],
  ];
  for (const [target, opts, xo] of cases) {
    const x = fakeX(xo);
    assert.equal(await canvasClick(x, "App", target, opts, sender(x.log), deps(x.log)), "ok");
    assert.deepEqual(x.log, ["click"], JSON.stringify([target, opts, xo]));
  }
});

test("a background click that reported something else is passed on as is", async () => {
  const x = fakeX();
  assert.equal(await canvasClick(x, "App", [100, 50], {}, sender(x.log, "clicked; covered"), deps(x.log)), "clicked; covered");
  assert.deepEqual(x.log, ["hash", "click"]);
});

test("a front click that cannot start is reported, the desk is released", async () => {
  const x = fakeX();
  const r = await canvasClick(x, "App", [100, 50], {}, sender(x.log), deps(x.log, CANVAS, { fail: "App did not come to the front" }));
  assert.match(r, /^clicked; .*failed: App did not come to the front/);
  assert.equal(x.log.at(-1), "desk released");
});

test("notCanvas names why a point is not a canvas", () => {
  assert.equal(notCanvas(CANVAS), null);
  assert.match(notCanvas({ roles: ["AXCheckBox", "AXWindow", "AXApplication"], actions: [] }), /AXCheckBox/);
  assert.match(notCanvas({ roles: ["AXGroup", "AXApplication"], actions: [] }), /window/);
  assert.match(notCanvas(null), /nothing/);
});

test("a bare menu-bar hit inside the app's window is a hit-test miss (a canvas); at the bar itself it is not", async () => {
  const BAR = { roles: ["AXMenuBar", "AXApplication"], actions: ["AXCancel"] };
  const win = { x: 840, y: 84, width: 880, height: 713 };
  assert.equal(notCanvas(BAR, [1192, 654], win), null);
  assert.match(notCanvas(BAR, [1192, 12], win), /AXMenuBar/, "above the window: the real menu bar");
  assert.match(notCanvas(BAR), /AXMenuBar/, "no point or window to check against");
  assert.match(notCanvas({ roles: ["AXMenuBarItem", "AXMenuBar", "AXApplication"], actions: ["AXPress"] }, [1192, 654], win), /AXMenuBarItem/);
  const x = fakeX();
  const r = await canvasClick(x, "App", [100, 50], {}, sender(x.log), deps(x.log, BAR));
  assert.match(r, /briefly in front/, "the window at (10, 20) 100x50 pt holds the point (60, 45)");
});

test("clickNote turns the helper's menu and chosen replies into results the planner reads", async () => {
  const { clickNote } = await import("../src/executor/canvas-click.js");
  assert.equal(clickNote({}), "ok");
  assert.equal(clickNote({ covered: "a window covers it" }), "clicked; a window covers it");
  assert.equal(clickNote({ menu: ["2D Column", "2D Bar"] }, 86), 'clicked; nothing is chosen yet: its menu was read and closed again. To choose, call click with element 86 and option set to one of these items: "2D Column", "2D Bar"');
  assert.equal(clickNote({ chosen: "2D Bar" }), 'clicked; chose "2D Bar" from its menu');
});

test("an option reaches the helper with the element click; with [x, y] the step fails before any click", async () => {
  const { fakeHelper, socketPath } = await import("./native-fake.js");
  const { NativeExecutor } = await import("../src/executor/native.js");
  const { Engine } = await import("../src/engine.js");
  const path = socketPath();
  const h = await fakeHelper(path, { click: (req) => (req.option ? { chosen: req.option } : {}) });
  const x = new NativeExecutor({ socket: path, timeoutMs: 2000, launchWaitMs: 2000 }, () => {}, { verify: null, canvasClick: null });
  try {
    const ok = await new Engine(x, null).plan({ app: "A", steps: [{ click: 72, option: "2D Bar" }] });
    assert.equal(ok.ok, true);
    assert.equal(ok.events[0].note, 'clicked; chose "2D Bar" from its menu');
    const bad = await new Engine(x, null).plan({ app: "A", steps: [{ click: [5, 5], option: "2D Bar" }] });
    assert.equal(bad.ok, false);
    assert.match(bad.failed.error, /option takes the title of a menu item/);
    assert.deepEqual(h.seen.filter((r) => r.op === "click").map((r) => [r.target, r.option]), [[72, "2D Bar"]]);
  } finally {
    await x.close();
    await h.close();
  }
});

test("the planner's click passes option only with an element", async () => {
  const { toPlan } = await import("../src/agent/tools.js");
  assert.deepEqual(toPlan("click", { app: "A", element: 72, option: "2D Bar" }).plan.steps, [{ click: 72, option: "2D Bar" }]);
  assert.deepEqual(toPlan("click", { app: "A", element: 72 }).plan.steps, [{ click: 72 }]);
  assert.match(toPlan("click", { app: "A", x: 5, y: 6, option: "2D Bar" }).error, /give its element index/);
});

test("an index click that changed nothing on a canvas object is clicked again at the element's centre, in front", async () => {
  const x = fakeX();
  x.elementCentre = async (app, i) => { x.log.push(`centre ${i}`); return { point: [60, 45] }; };
  const r = await canvasClick(x, "App", 18, {}, sender(x.log), deps(x.log));
  assert.match(r, /briefly in front/);
  assert.deepEqual(x.log, ["hash", "click", "hash", "hash", "hash", "centre 18", "hit 60,45", "desk", "reset App", "front App 7", "front click 100,50", "end", "desk released"]);
  const y = fakeX();
  y.elementCentre = async () => ({ point: [500, 500] }); // outside the measured window
  assert.equal(await canvasClick(y, "App", 18, {}, sender(y.log), deps(y.log)), "ok");
  assert.ok(!y.log.some((l) => l.startsWith("front")));
});

test("an actionless inline AXButton or unfocused toolbar/inline text field is retried in front; list fields and pressable buttons are not", async () => {
  const token = { roles: ["AXButton", "AXUnknown", "AXScrollArea", "AXSplitGroup", "AXWindow", "AXApplication"], actions: [] };
  assert.equal(notCanvas(token), null);
  const toolbarField = { roles: ["AXGroup", "AXToolbar", "AXWindow", "AXApplication"], actions: [], unfocusedField: true };
  assert.equal(notCanvas(toolbarField), null);
  // Pressable button, toolbar button, or list-view name field stay rejected.
  assert.match(notCanvas({ ...token, actions: ["AXPress"] }), /AXButton/);
  assert.match(notCanvas({ roles: ["AXButton", "AXToolbar", "AXWindow", "AXApplication"], actions: [] }), /AXButton/);
  assert.match(notCanvas({ roles: ["AXTextField", "AXCell", "AXRow", "AXOutline", "AXWindow", "AXApplication"], actions: [], unfocusedField: true }), /AXTextField/);
  const x = fakeX();
  assert.match(await canvasClick(x, "App", [100, 50], {}, sender(x.log), deps(x.log, token)), /briefly in front/);
  const z = fakeX();
  assert.match(await canvasClick(z, "App", [100, 50], {}, sender(z.log), deps(z.log, toolbarField)), /briefly in front/);
});

test("an element the last AX read names as a control is clicked once, with no screen hashes", async () => {
  const x = fakeX();
  x.dumps = new Map([["App", "0 standard window App\n\t6 button Continue\n\t9 group\n\t12 checkbox Title"]]);
  for (const i of [6, 12]) {
    x.log.length = 0;
    assert.equal(await canvasClick(x, "App", i, {}, sender(x.log), deps(x.log)), "ok");
    assert.deepEqual(x.log, ["click"], `element ${i}`);
  }
  // A group (a canvas candidate) still gets the hashes.
  x.log.length = 0;
  await canvasClick(x, "App", 9, {}, sender(x.log), deps(x.log, { roles: ["AXButton"], actions: ["AXPress"] }));
  assert.equal(x.log[0], "hash");
});

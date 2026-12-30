// Windows, two documents of one app: input goes only into a window the run chose (src/executor/native/winrows.js
// guard). Typing straight after an unaddressed read put a task's words into the document in front, another task's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WindowRows, axRead } from "../src/executor/native/winrows.js";
import { Bindings, bindScope } from "../src/executor/native/bind.js";

const two = { text: 'Window: "steer-sb - Word", App: winword.exe.\n0 window steer-sb - Word\n\t1 document Value: 第一行', bound: { window: 22, pid: 5 },
  windows: [{ window: 22, pid: 5, title: "steer-sb - Word" }, { window: 11, pid: 5, title: "steer-sa - Word" }] };

const setup = () => {
  const rows = new WindowRows(), bindings = new Bindings();
  const x = { winRows: rows, bindings, dumps: new Map(), captureIds: new Map(),
    op: async (op, a) => bindings.run(op, a.app, a, async (b) => (a.window ? { text: "read by title", bound: { window: a.window === "steer-sa - Word" ? 11 : 22, pid: 5 } } : { ...two, bind: b.bind }), op === "ax") };
  return { rows, bindings, x };
};

test("after an unaddressed read of two documents, input is refused and names where it would go", async () => {
  const { rows, bindings, x } = setup();
  await bindScope.run("run-a", async () => {
    await axRead(x, "Word", true);
    assert.throws(() => rows.guard(bindings, "Word"), (e) => {
      assert.match(e.message, /^nothing was sent: Word has 2 windows open and this task has not chosen one, so input would go into "steer-sb - Word"\./);
      assert.match(e.message, /Click the row of the window this task works in \(2 "steer-sb - Word", 3 "steer-sa - Word"; observe Word to list them\)/);
      return true;
    });
  });
});

test("a clicked row is a choice, the one input goes to now included: input goes on", async () => {
  const { rows, bindings, x } = setup();
  await bindScope.run("run-a", async () => {
    await axRead(x, "Word", true);
    assert.equal(rows.pick(bindings, "Word", 3), 'ok: reads and input now go to the window "steer-sa - Word"');
    assert.doesNotThrow(() => rows.guard(bindings, "Word"));
  });
  await bindScope.run("run-b", async () => {
    await axRead(x, "Word", true);
    assert.throws(() => rows.guard(bindings, "Word"), /this task has not chosen one/, "another run's pick is not this run's");
    await axRead(x, "Word", true, "steer-sb - Word");
    assert.throws(() => rows.guard(bindings, "Word"), /not chosen/, "a read by title binds nothing, so it chooses nothing");
    assert.equal(rows.pick(bindings, "Word", 2), 'ok: reads and input now go to the window "steer-sb - Word"');
    assert.doesNotThrow(() => rows.guard(bindings, "Word"));
  });
});

test("one window, or an app never read, is not guarded", async () => {
  const rows = new WindowRows(), bindings = new Bindings();
  rows.add("Notepad", { text: "x", bound: { window: 3, pid: 1 }, windows: [{ window: 3, pid: 1, title: "a.txt - Notepad" }] });
  assert.doesNotThrow(() => rows.guard(bindings, "Notepad"));
  assert.doesNotThrow(() => rows.guard(bindings, "Excel"));
});

test("only document editors are guarded, by any name the run gives them", () => {
  const rows = new WindowRows(), bindings = new Bindings();
  const many = (app) => rows.add(app, { text: "x", bound: { window: 1, pid: 1 }, windows: [{ window: 1, pid: 1, title: "a" }, { window: 2, pid: 1, title: "b" }] });
  for (const app of ["WINWORD.EXE", "Microsoft Word", "Word (WINWORD.EXE)", "Excel", "notepad.exe", "TextEdit"]) {
    many(app);
    assert.throws(() => rows.guard(bindings, app, "typed"), /^Error: nothing was typed:/, app);
  }
  for (const app of ["Google Chrome", "chrome.exe", "explorer.exe", "File Explorer"]) {
    many(app);
    assert.doesNotThrow(() => rows.guard(bindings, app, "typed"), app);
  }
});

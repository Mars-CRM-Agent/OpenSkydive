import { test } from "node:test";
import assert from "node:assert/strict";
import { Verifier } from "../src/agent/verify.js";
import { asksOpen, showOpened, toShow } from "../src/agent/front.js";

const res = (name, app, text = "ok") => ({ call: { function: { name, arguments: JSON.stringify({ app }) } }, text });

// A fake run: the runtime runs the action at once and the executor raises windows (Windows), so no app is launched.
function runOf(said, results, { raise = async () => true } = {}) {
  const verifier = new Verifier();
  verifier.note(results);
  const log = [];
  const rt = { run: (fn, opts) => { log.push(opts); return fn(); }, engine: { x: { raise: async (app) => { log.push(`raise ${app}`); return raise(app); } } }, log: (m) => log.push(m) };
  return { run: { said, verifier, rt }, log };
}

test("open words in Chinese and English ask to open an app", () => {
  for (const s of ["打开浏览器", "帮我启动记事本", "打開瀏覽器", "open Notepad", "Launch Safari"]) assert.ok(asksOpen([s]), s);
  for (const s of ["关闭浏览器", "算一下 6 × 7", "reopening hours"]) assert.ok(!asksOpen([s]), s);
});

test("a request that only opens an app brings it to the front at the end (#59)", async () => {
  const { run, log } = runOf(["打开浏览器"], [res("open_app", "Microsoft Edge", "ok: Microsoft Edge is running in the background")]);
  assert.equal(toShow(run.said, run.verifier), "Microsoft Edge");
  assert.equal(await showOpened(run), "Microsoft Edge");
  assert.equal(log[0].exclusive, true, "bringing an app up holds the whole desk");
  assert.equal(log[1], "raise Microsoft Edge");
});

test("an app opened to work in stays in the background", async () => {
  const { run, log } = runOf(["打开计算器算 6 × 7"], [res("open_app", "Calculator"), res("type_text", "Calculator", "ok: typed")]);
  assert.equal(await showOpened(run), null);
  assert.deepEqual(log, []);
});

test("an app the planner opened on its own, without open words, stays in the background", async () => {
  const { run } = runOf(["明天有什么安排"], [res("open_app", "Calendar"), res("observe", "Calendar")]);
  assert.equal(toShow(run.said, run.verifier), null);
});

test("an app already brought up, quit, or that failed to open is not raised again", () => {
  assert.equal(toShow(["打开记事本"], runOf([], [res("open_app", "Notepad"), res("activate_app", "notepad")]).run.verifier), null);
  assert.equal(toShow(["open Safari"], runOf([], [res("open_app", "Safari"), res("quit_app", "Safari")]).run.verifier), null);
  assert.equal(toShow(["open Paint"], runOf([], [res("open_app", "Paint", "error: Paint did not open")]).run.verifier), null);
});

test("a failure to bring the app up never throws: the answer stands", async () => {
  const { run, log } = runOf(["open Notepad"], [res("open_app", "Notepad")]);
  run.rt.run = async () => { throw new Error("desk busy"); };
  assert.equal(await showOpened(run), null);
  assert.ok(log.some((m) => typeof m === "string" && m.includes("show Notepad: desk busy")));
});

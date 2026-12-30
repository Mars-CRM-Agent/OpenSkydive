// Done per instruction (src/agent/ledger.js, settle.js, judge.js rules 8-12): replays of the two 2026-12-25 runs
// with made-up words and apps, and the runs that must still end not done.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { Ledger } from "../src/agent/ledger.js";
import { judgeMessages } from "../src/agent/judge.js";
import { steeredOut } from "../src/agent/settle.js";

const APP = "Notes";
const rt = () => ({ run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} });
const runOf = (brain, events, instruction, extra = {}) => new AgentRun({ id: "r", instruction, brain, rt: rt(), emit: (e) => events.push(e), judge: true, ...extra });
const isJudge = (req) => /^You check whether a computer task was done/.test(req.messages[0].content);
const judgeText = (req) => (req.messages ?? req)[1].content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
const res = (call, text = "ok") => ({ call, text });

test("ledger: scrolls and drawings are read by instruction; a clear and a scroll both leave no drawings", () => {
  const said = ["滚动一下，把这条圈出来再标注一遍", "滚动幅度再大一些", "把画面上的信息全部清空"];
  const l = new Ledger(() => said.slice(0, l.n));
  l.n = 1;
  l.note([res(tc("a", "scroll", { app: APP, direction: "up", pages: 1 })), res(tc("b", "mark_screen", { look: true }))]);
  l.note([res(tc("c", "mark_screen", { items: [{ type: "rect", x: 1, y: 2, w: 3, h: 4 }, { type: "text", x: 1, y: 1, text: "要点" }] }))]);
  assert.match(l.lines().at(-1), /2 item\(s\) drawn after instruction 1, with the text "要点"/);
  l.n = 2;
  l.note([res(tc("d", "scroll", { app: APP, direction: "up", pages: 5 }))]);
  assert.match(l.lines().at(-1), /none, the drawings made after instruction 1 went away when the window under them scrolled/);
  l.note([res(tc("e", "mark_screen", { items: [{ type: "rect", x: 1, y: 2, w: 3, h: 4 }] }))]);
  l.n = 3;
  l.note([res(tc("f", "mark_screen", { clear: true }))]);
  const [steps, board] = l.lines();
  assert.match(steps, /after instruction 1: scrolled up 1 page\(s\) in Notes: ran/);
  assert.match(steps, /after instruction 2: scrolled up 5 page\(s\) in Notes: ran/);
  assert.match(steps, /after instruction 3: cleared OpenSkydive's drawings on the screen: ran/);
  assert.match(board, /none, cleared after instruction 3/);
  assert.ok(!/look/.test(steps), "a look is not a step");
});

test("ledger: failed calls and clicks are not evidence", () => {
  const l = new Ledger(() => ["x"]);
  l.note([res(tc("a", "scroll", { app: APP, direction: "down" }), "failed: no such element"), res(tc("b", "click", { app: APP, x: 1, y: 1 })), res(tc("c", "mark_screen", { clear: true }), "error: no board")]);
  assert.equal(l.lines().length, 1);
  assert.match(l.lines()[0], /scrolled down 1 page\(s\) in Notes: failed/);
  assert.equal(l.board, null);
});

test("judgeMessages: several instructions are numbered in order, settled ones marked, ledger lines and rules 8-12 added", () => {
  const l = new Ledger(() => ["a", "b"]); l.settle(1); l.note([res(tc("s", "scroll", { app: APP, direction: "up" }))]);
  const m = judgeMessages(["a", "b"], [], l), text = judgeText(m);
  assert.match(text, /The user's instructions, in the order given:\n1\. "a" \(already checked done\)\n2\. "b"/);
  assert.match(text, /read by code from their results/);
  assert.match(m[0].content, /8\. Instructions given one after another/);
  assert.match(m[0].content, /10\. Circling, marking, drawing or clearing on the screen is OpenSkydive's own overlay/);
  assert.match(m[0].content, /11\. The accessibility text shows a line break inside a value as ¶/);
  assert.match(m[0].content, /13\. Text added to a document goes only where the request puts it/);
  assert.match(m[0].content, /BEFORE "第一行", NOW "橙子第一行"/);
  assert.match(m[0].content, /12\. A request that names the document, file, note or chat to work in is done only in that one/);
  assert.match(judgeText(judgeMessages(["only one"], [])), /^The user's request:\n"only one"/, "one instruction reads as before");
});

test("replay 220212: scroll, mark, scroll more, clear: the verdict gets every instruction in order with the steps run", async () => {
  const events = [];
  let run;
  const brain = new ScriptBrain([
    { calls: [tc("s1", "scroll", { app: APP, element: 2, direction: "up", pages: 1 })] },
    (req, signal) => { run.steer("滚动幅度再大一些"); return signal.aborted ? { text: "" } : { text: "" }; },
    { calls: [tc("s2", "scroll", { app: APP, element: 2, direction: "up", pages: 6 })] },
    (req, signal) => { run.steer("把画面上的信息全部清空"); return { text: "" }; },
    { calls: [tc("c", "mark_screen", { clear: true })] },
    { text: "已清空屏幕上的全部标注。" },
    (req) => (isJudge(req) ? { text: "1. 滚动: 已执行\n3. 清空: 无标注\nDONE" } : { text: "?" }),
  ]);
  run = runOf(brain, events, "滚动一下，把现在这条圈掉，再重新标注一遍。");
  const out = await run.start();
  assert.equal(out.ok, true, out.text);
  const req = brain.requests.find(isJudge);
  assert.ok(req, "the answer got a verdict");
  const text = judgeText(req);
  assert.match(text, /1\. "滚动一下，把现在这条圈掉，再重新标注一遍。"\n2\. "滚动幅度再大一些"\n3\. "把画面上的信息全部清空"/);
  assert.match(text, /after instruction 1: scrolled up 1 page\(s\) in Notes: ran/);
  assert.match(text, /after instruction 2: scrolled up 6 page\(s\) in Notes: ran/);
  assert.match(text, /none, cleared after instruction 3/);
  assert.deepEqual(events.filter((e) => e.type === "instruction").map((e) => e.n), [2, 3]);
});

test("replay 215939: words that come while a finished answer is checked never end the run as Error: steered", async () => {
  const events = [];
  let run;
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: APP, element: 7 })] },
    { text: "已打开「项目」。" },
    (req) => { run.steer("再打开第二个"); return { text: "DONE" }; }, // verdict; the new words arrive mid-call
    { calls: [tc("c2", "click", { app: APP, element: 8 })] },
    { text: "已打开第二个。" },
    (req) => (isJudge(req) ? { text: "DONE" } : { text: "?" }),
  ]);
  run = runOf(brain, events, "打开笔记，找到项目。");
  const out = await run.start();
  assert.equal(out.ok, true);
  assert.equal(out.text, "已打开第二个。");
  assert.ok(!events.some((e) => e.type === "final" && /steered/.test(e.text)));
  assert.deepEqual(events.filter((e) => e.type === "settled").map((e) => e.n), [1], "the first instruction is recorded done");
  const after = brain.requests[3].messages;
  assert.ok(after.some((m) => m.role === "assistant" && m.content === "已打开「项目」。"), "the earlier answer stays in the thread");
  assert.match(judgeText(brain.requests[5]), /1\. "打开笔记，找到项目。" \(already checked done\)\n2\. "再打开第二个"/);
});

test("not done stays not done: a steer during a NOT DONE verdict goes on, and an answer that still did nothing ends not done", async () => {
  let run;
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: APP, element: 7 })] },
    { text: "已经找到了。" },
    (req) => { run.steer("找名字里有 Bot 的"); return { text: "NOT DONE: 没有找到这个条目" }; },
    { text: "已经找到了。" }, // claims again without acting
    (req) => (isJudge(req) ? { text: "NOT DONE: 仍然没有找到" } : { text: "?" }),
  ]);
  run = runOf(brain, [], "打开笔记，找到 X。");
  const out = await run.start();
  assert.equal(out.ok, false);
  assert.match(out.text, /^未完成：/);
});

for (const queue of [false, true]) test(`new words during a check that ends not verified (queue ${queue}): the run does not end, it does the added words`, async () => {
  // A steer during the judge call keeps a verdict for the new words (Verifier.steered), so a judge NOT DONE sends the run
  // back; an end comes from the other checks (a web page that never loaded). Here the second check ends the run as not
  // verified while the user adds words.
  let run;
  const events = [];
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: APP, element: 7 })] },
    { text: "已经找到了。" },
    { calls: [tc("p", "click", { app: APP, element: 3 })] },
    { text: "已置顶。" },
    (req) => (isJudge(req) ? { text: "DONE" } : { text: "?" }),
  ]);
  run = runOf(brain, events, "打开笔记，找到 X。");
  const review = run.verifier.review.bind(run.verifier);
  let checks = 0;
  run.verifier.review = async (...a) => {
    if (++checks > 1) return review(...a);
    run.steer("再把它置顶", undefined, queue); // queue: a spoken addition (steer.js) that never aborts the step
    return { end: "未完成：没有找到 X" };
  };
  const out = await run.start();
  assert.equal(out.ok, true, out.text);
  assert.equal(checks, 2);
  assert.equal(events.filter((e) => e.type === "settled").length, 0, "a check that did not pass settles nothing");
  assert.ok(!events.some((e) => e.type === "final" && /没有找到 X/.test(e.text ?? "")), "the not-verified end was not taken");
  assert.ok(brain.requests.some((q) => JSON.stringify(q.messages ?? []).includes("再把它置顶")), "the added words reach the planner");
});

test("an answer that says not done while new words wait: nothing is settled and the run takes up the words", async () => {
  let run;
  const events = [];
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: APP, element: 7 })] },
    { text: "未完成：没有找到 X" },
    { calls: [tc("y", "click", { app: APP, element: 9 })] },
    { text: "已找到 Y。" },
    (req) => (isJudge(req) ? { text: "DONE" } : { text: "?" }),
  ]);
  run = runOf(brain, events, "打开笔记，找到 X。");
  const review = run.verifier.review.bind(run.verifier);
  let checks = 0;
  run.verifier.review = async (...a) => { if (++checks > 1) return review(...a); run.steer("换成找 Y"); return null; }; // words come as the answer is checked
  const out = await run.start();
  assert.equal(out.ok, true, out.text);
  assert.equal(checks, 2);
  assert.equal(events.filter((e) => e.type === "settled").length, 0, "an answer that says not done settles nothing");
});

test("steeredOut: only an abort of a steer the run has not taken in resumes it", () => {
  const ctl = new AbortController(); ctl.abort(new Error("steered"));
  const run = { stopped: false, result: null, inbox: ["more"], ctl };
  assert.equal(steeredOut(run, new Error("steered")), true);
  assert.equal(steeredOut({ ...run, inbox: [] }, new Error("steered")), false);
  assert.equal(steeredOut({ ...run, stopped: true }, new Error("steered")), false);
  assert.equal(steeredOut(run, new Error("fetch failed")), false);
});

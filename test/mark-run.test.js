// A run that marks the screen (src/point/mark-run.js): it ends as done only when the marks, and the words the user asked
// for, are really there; and a correction after a mark can mark again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { guardMarks } from "../src/point/mark-run.js";
import { markState } from "../src/point/mark-state.js";
import { toolsFor } from "../src/agent/tools.js";
import { Verifier } from "../src/agent/verify.js";

function fake(...said) {
  const run = { said, context: {}, saidMessages: () => said.map((content) => ({ role: "user", content })), events: [], verifier: { review: async () => null } };
  run.emit = (e) => run.events.push(e);
  guardMarks(run);
  run.end = (answer) => run.verifier.review([], null, answer);
  return run;
}
const board = (texts = 0) => ({ type: "mark", shape: "board", board: { id: "b", paths: [{}], texts: Array.from({ length: texts }, () => ({})) } });

test("saying it is marked with nothing drawn goes back once, then the run is not done", async () => {
  const run = fake("把第二条消息标注出来");
  assert.match((await run.end("已经标注好了。")).push, /nothing is drawn/);
  assert.equal((await run.end("已经标注好了。")).end, "这次任务没能完成。");
});

test("a run that marks, or says plainly that it cannot, ends with its own answer", async () => {
  const run = fake("标出这一行");
  run.emit(board());
  assert.equal(await run.end("已标出。"), null);
  assert.equal(await fake("标出这一行").end("抱歉，屏幕上找不到这一行。"), null);
  assert.equal(await fake("今天星期几").end("今天星期五。"), null);
});

test("a mark made in the app itself is not a missing one", async () => {
  const run = fake("把第三行标记成黄色");
  run.verifier.acted = true;
  assert.equal(await run.end("已标记成黄色。"), null);
});

test("mark and analyse needs the words on the screen too", async () => {
  const run = fake("标注这条消息并分析一下");
  run.emit(board(0));
  assert.match((await run.end("已标出并分析。")).push, /words on the screen/);
  run.emit({ ...board(1), clear: true });
  assert.equal(await run.end("已标出并分析。"), null);
});

test("mark and analyse needs the mark too, not only words", async () => {
  const words = { type: "mark", shape: "board", board: { id: "b", paths: [], texts: [{}, {}] } };
  for (const said of ["标注这条消息并分析一下", "把这条消息圈出来"]) {
    const run = fake(said);
    run.emit(words);
    assert.match((await run.end("已标出。")).push, /only words are drawn/);
    run.emit({ type: "mark", clear: true });
    run.emit(board(1));
    assert.equal(await run.end("已标出。"), null);
  }
  const answers = fake("把这道题的答案标出来");
  answers.emit(words);
  assert.equal(await answers.end("已标出。"), null);
  for (const said of ["在屏幕上给红色气球旁边标注几个字，这里要注意。", "给第二行代码旁边标注：这里要注意", "在旁边标注个批注"]) {
    const note = fake(said);
    note.emit(words);
    assert.equal(await note.end("已标注。"), null, `words-only note must not require a stroke: ${said}`);
  }
});

test("words still over the page are not done", async () => {
  const run = fake("标出重点并说明");
  run.emit(board(1));
  markState(run).last = { drawn: true, texts: 1, left: ['item 2 (text "x") covers print (80% of its box): move it'] };
  assert.match((await run.end("已完成。")).push, /not right yet.*covers print/);
  assert.ok((await run.end("已完成。")).end);
});

test("mark_screen stays offered for a correction after a mark", () => {
  const names = (o) => toolsFor([{ role: "user", content: "位置不对，应该是上面那条" }], o).map((t) => t.function.name);
  assert.ok(!names({}).includes("mark_screen"));
  assert.ok(names({ shots: true }).includes("mark_screen"));
});

// New words arriving mid-task are an instruction of their own (agent/settle.js): the first one's marks do not answer it.
function steerable(...said) {
  const run = { said, context: {}, saidMessages: () => run.said.map((content) => ({ role: "user", content })), events: [], verifier: { settled: 0, steers: 0, review: async () => null, steered() { this.steers++; }, settle(n) { this.settled = n; } } };
  run.emit = (e) => run.events.push(e);
  guardMarks(run);
  run.end = (answer) => run.verifier.review([], null, answer);
  run.add = (words) => { run.said.push(words); run.verifier.steered(); };
  return run;
}

test("a second instruction in the same run needs marks of its own", async () => {
  const run = steerable("在屏幕上把第二条消息框出来");
  run.emit(board());
  assert.equal(await run.end("已经框好了。"), null);
  run.add("再把第三条也标注出来");
  run.verifier.settle(1);
  assert.deepEqual([run.verifier.steers, run.verifier.settled], [1, 1], "the run's own check hears both");
  assert.match((await run.end("已经标注好了。")).push, /nothing is drawn/);
  run.emit(board());
  assert.equal(await run.end("已经标注好了。"), null);
});

test("new words before the first answer stands: one more way back for them, and the marks still count", async () => {
  const run = steerable("把第二条消息标注出来");
  assert.ok((await run.end("已经标注好了。")).push);
  run.add("用红色标注");
  assert.ok((await run.end("已经标注好了。")).push, "not ended at once");
  run.emit(board());
  assert.equal(await run.end("已经标注好了。"), null);
});

test("a question after the marks is just answered", async () => {
  const run = steerable("在屏幕上把第二条消息框出来");
  run.emit(board());
  run.add("今天星期几");
  run.verifier.settle(1);
  assert.equal(await run.end("今天星期五。"), null);
});

test("the marks' own check and the run's claim check send an unbacked answer back once in all", async () => {
  const said = ["把第二条消息标注出来", "不对，重新标注"], run = { said, context: {}, saidMessages: () => said.map((content) => ({ role: "user", content })), emit() {}, verifier: new Verifier({ said: () => said }) };
  guardMarks(run);
  run.verifier.note([{ call: { function: { name: "observe", arguments: '{"app":"Notes"}' } }, text: "ok: state of Notes follows", app: "Notes" }]);
  assert.match((await run.verifier.review([], null, "已经重新标注了。")).push, /nothing is drawn/);
  assert.equal((await run.verifier.review([], null, "已经重新标注了。")).end, "这次任务没能完成。", "the second time it ends as not done");
});

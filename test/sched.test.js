import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { tc, gate } from "./fake-brain.js";
import { RunManager } from "../src/agent/runs.js";
import { Engine } from "../src/engine.js";
import { Scheduler, concurrentOn, ruleKind, startScheduled, steerScheduled } from "../src/agent/sched.js";
import { AppClaims, DESKTOP } from "../src/agent/claims.js";

const CALC = "com.apple.calculator", NOTES = "com.apple.TextEdit", CAL = "com.apple.iCal";

// One planner for every run, answering by task: the first request of a task observes its app (after `holds[task]`,
// when given), later ones answer with the task's own words. Tasks are told apart by their first user message.
class TaskBrain {
  constructor(tasks) { this.tasks = tasks; this.seen = new Map(); this.requests = []; }
  async turn({ messages, signal, onToolCall }) {
    const first = messages.find((m) => m.role === "user" && typeof m.content === "string")?.content ?? "";
    const key = Object.keys(this.tasks).find((k) => first.includes(k));
    const n = (this.seen.get(key) ?? 0) + 1;
    this.seen.set(key, n);
    this.requests.push({ key, n });
    const t = this.tasks[key];
    if (n === 1) {
      if (t.hold) await Promise.race([t.hold.p, new Promise((_, no) => signal?.addEventListener("abort", () => no(signal.reason)))]);
      const call = tc(`o${key}`, "observe", { app: t.app });
      onToolCall?.(call);
      return { text: "", toolCalls: [call], ms: 1, firstTokenMs: 1 };
    }
    return { text: t.answer, toolCalls: [], ms: 1, firstTokenMs: 1 };
  }
}

function manager(planner, { concurrent = true, verdict = "SEPARATE" } = {}) {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m", contextTokens: 32768 };
  const order = [];
  const rt = { cfg: { provider, providers: [provider], agent: { concurrent }, logDir: mkdtempSync(join(tmpdir(), "osd-")) },
    run: (fn, o) => { order.push(o?.label ?? ""); return fn(); }, engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const runs = new RunManager(rt, { planner: () => planner });
  runs.sched = new Scheduler(runs, { brain: () => ({ turn: async () => ({ text: verdict }) }) });
  return { runs, order };
}

test("ruleKind: stop words, stop-all words, risky and correcting words, a run waiting on the user", () => {
  assert.equal(ruleKind(null, "全部停下"), "stop_all");
  assert.equal(ruleKind(null, "都停"), "stop_all");
  assert.equal(ruleKind(null, "stop everything"), "stop_all");
  assert.equal(ruleKind(null, "停"), "stop");
  assert.equal(ruleKind(null, "停下。"), "stop");
  assert.equal(ruleKind(null, "把这封邮件发送给他"), "steer", "send never runs beside another task");
  assert.equal(ruleKind(null, "删除第二行"), "steer");
  assert.equal(ruleKind(null, "不对，改成蓝色"), "steer");
  assert.equal(ruleKind(null, "打开日历看看明天", true), "steer", "a run waiting on the user gets the words");
  assert.equal(ruleKind(null, "打开日历看看明天"), null, "the model decides");
});

test("unrelated words start a task beside the one in progress; each keeps its own result", async () => {
  const hold = gate();
  const brain = new TaskBrain({ "输入 42": { app: CALC, hold, answer: "计算器显示 42。" }, "写一行字": { app: NOTES, answer: "文本里写好了。" } });
  const { runs } = manager(brain);
  const a = runs.start("在计算器里输入 42");
  const b = await steerScheduled(runs, a.id, "另外在文本编辑里写一行字");
  assert.notEqual(b.id, a.id, "a task of its own");
  assert.equal(runs.active, a, "the task in progress stays the bar's task");
  assert.ok(b.side && !a.result && !a.stopped);
  assert.equal(b.taskNo, 2, "its own numbered cursor");
  assert.equal(a.taskNo, undefined);
  await b.closed;
  assert.equal(b.result.ok, true, b.result.text);
  assert.ok(!a.result, "the first task still runs while the second ended");
  hold.open();
  await a.closed;
  assert.equal(a.result.ok, true, a.result.text);
  assert.match(a.result.text, /42/);
  assert.doesNotMatch(a.result.text, /文本/, "no result of the other task");
  assert.doesNotMatch(b.result.text, /42/);
  assert.deepEqual(a.said, ["在计算器里输入 42"], "the words went to the new task, not into the first");
});

test("two tasks in one app run in order: the later one waits for the app until the first ends", async () => {
  const hold = gate();
  const brain = new TaskBrain({ "输入 42": { app: CALC, answer: "42 done" }, "输入 7": { app: CALC, answer: "7 done" } });
  const turn = brain.turn.bind(brain);
  brain.turn = async (req) => { const r = await turn(req); if (r.text === "42 done") await hold.p; return r; };
  const { runs, order } = manager(brain);
  const a = runs.start("在计算器里输入 42");
  while (!order.some((l) => /observe/.test(l))) await new Promise((r) => setTimeout(r, 5));
  const b = await steerScheduled(runs, a.id, "再开一个任务：在计算器里输入 7");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(order.filter((l) => /observe/.test(l)).length, 1, "the second task has not touched the app the first holds");
  hold.open();
  await Promise.all([a.closed, b.closed]);
  assert.equal(order.filter((l) => /observe/.test(l)).length, 2);
  assert.equal(a.result.ok, true);
  assert.equal(b.result.ok, true, b.result.text);
});

test("停 stops the newest task only; 全部停下 stops every task", async () => {
  const h1 = gate(), h2 = gate();
  const brain = new TaskBrain({ "输入 42": { app: CALC, hold: h1, answer: "a" }, "写一行字": { app: NOTES, hold: h2, answer: "b" } });
  const { runs } = manager(brain);
  const a = runs.start("在计算器里输入 42");
  await new Promise((r) => setTimeout(r, 5));
  const b = await steerScheduled(runs, a.id, "另外在文本编辑里写一行字");
  await steerScheduled(runs, a.id, "停");
  await b.closed;
  assert.ok(b.stopped && !a.stopped, "the newest task stopped, the first goes on");
  const c = await steerScheduled(runs, a.id, "另外在文本编辑里写一行字");
  await steerScheduled(runs, a.id, "全部停下");
  await Promise.all([a.closed, c.closed]);
  assert.ok(a.stopped && c.stopped);
});

test("in order when unsure, when the switch is off, and when the words would send", async () => {
  for (const [opts, words] of [[{ verdict: "UNSURE" }, "在文本编辑里写一行字"], [{ concurrent: false }, "在文本编辑里写一行字"], [{}, "把结果发送给小王"]]) {
    const hold = gate();
    const brain = new TaskBrain({ "输入 42": { app: CALC, hold, answer: "a" } });
    const { runs } = manager(brain, opts);
    if (opts.concurrent === false) runs.sched = undefined;
    const a = runs.start("在计算器里输入 42");
    const r = await steerScheduled(runs, a.id, words);
    assert.equal(r.id, a.id, `${JSON.stringify(opts)} ${words}: the words join the task in progress`);
    assert.equal(a.said.at(-1), words);
    a.stop(); hold.open();
    await a.closed;
  }
});

test("AppClaims: a held app waits, a crossing wait is refused, DESKTOP is one more key", async () => {
  const c = new AppClaims();
  const a = { id: "a" }, b = { id: "b" };
  await c.hold("Calculator.app", a);
  await c.hold(DESKTOP, b);
  let got = false;
  const wait = c.hold("/Applications/Calculator.app", b).then(() => { got = true; });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(got, false, "b waits for the app a holds");
  await assert.rejects(c.hold(DESKTOP, a), /in use by another task/, "a waiting for what b holds would deadlock");
  a.result = { ok: true };
  await wait;
  assert.equal(got, true);
  assert.deepEqual(c.owners(), { [DESKTOP]: "b", calculator: "b" });
});

test("one sentence with three independent tasks starts three runs side by side; a dependent one stays one", async () => {
  const brain = new TaskBrain({ "输入 42": { app: CALC, answer: "42" }, "写一行字": { app: NOTES, answer: "写好了" }, "打开日历": { app: CAL, answer: "日历开了" } });
  const { runs } = manager(brain, { verdict: JSON.stringify(["在计算器里输入 42", "在文本编辑里写一行字", "打开日历"]) });
  const a = await startScheduled(runs, "在计算器里输入 42，同时在文本编辑里写一行字，再打开日历");
  await new Promise((r) => setTimeout(r, 5)); // the split answers while the first run plans
  const tasks = [];
  runs.subscribe((e) => { if (e.type === "task") tasks.push(e); });
  const all = [...runs.runs.values()];
  assert.equal(all.length, 3);
  assert.deepEqual(tasks.map((e) => [e.run_id, e.beside]), [[all[0].id, null], [all[1].id, all[0].id], [all[2].id, all[0].id]], "each task announced");
  assert.deepEqual(tasks.map((e) => e.agent_id ?? null), [null, "planner:m@2", "planner:m@3"], "with the cursor its steps use");
  assert.deepEqual(all.map((r) => r.instruction), ["在计算器里输入 42", "在文本编辑里写一行字", "打开日历"]);
  assert.equal(runs.active, a);
  await Promise.all(all.map((r) => r.closed));
  assert.deepEqual(all.map((r) => r.result.ok), [true, true, true]);
  assert.deepEqual(all.map((r) => r.result.text), ["42", "写好了", "日历开了"], "each run reports only its own task");

  const one = manager(new TaskBrain({ "打开计算器": { app: CALC, answer: "ok" } }), { verdict: JSON.stringify(["打开计算器然后输入 42"]) });
  const r = await startScheduled(one.runs, "打开计算器然后输入 42");
  assert.equal(one.runs.runs.size, 1);
  assert.equal(r.instruction, "打开计算器然后输入 42");
  await r.closed;
});

test("a task beside another fails on its own: the other ends done", async () => {
  const hold = gate();
  const brain = new TaskBrain({ "输入 42": { app: CALC, hold, answer: "计算器显示 42。" }, "写一行字": { app: NOTES, answer: "x" } });
  const turn = brain.turn.bind(brain);
  brain.turn = async (req) => { // this call's task, read before any await (the other task's calls interleave)
    if (req.messages.find((m) => m.role === "user")?.content?.includes?.("写一行字")) throw Object.assign(new Error("model refused"), { status: 400 });
    return turn(req);
  };
  const { runs } = manager(brain);
  const a = runs.start("在计算器里输入 42");
  const b = await steerScheduled(runs, a.id, "另外在文本编辑里写一行字");
  await b.closed;
  assert.equal(b.result.ok, false);
  assert.ok(!a.result && !a.stopped, "the failure stopped nothing else");
  hold.open();
  await a.closed;
  assert.equal(a.result.ok, true, a.result.text);
});

test("on by default: no setting is on; a setting the user made, false or true, stands", () => {
  assert.equal(concurrentOn(undefined), true);
  assert.equal(concurrentOn({}), true);
  assert.equal(concurrentOn({ concurrent: false }), false, "turned off by the user: stays off");
  assert.equal(concurrentOn({ concurrent: true }), true, "turned on by the user: stays on");
  for (const [agent, want] of [[{}, true], [{ concurrent: false }, false], [{ concurrent: true }, true]]) {
    const { runs } = manager(null);
    runs.rt.cfg.agent = agent;
    assert.equal(runs.sched.on(), want, JSON.stringify(agent));
  }
});

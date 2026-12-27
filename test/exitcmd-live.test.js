// "退出" over realtime audio (route A): the listener answers it from the word list whatever tool its model picked,
// and a realtime planner that hears the user directly is stopped by the same check (src/agent/exitcmd.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Listener } from "../src/agent/listener.js";
import { AudioSession } from "../src/agent/audio.js";

function fakeRuns() {
  return {
    rt: { cfg: { providers: [{ name: "gemini-live", realtime: "gemini-live", model: "m", apiKey: "k" }], agent: {} } },
    seq: 0, active: null, calls: [],
    subscribe: () => () => {},
    provider() { throw new Error("none"); },
    start(text) { this.calls.push(["start", text]); this.active = { id: `r${this.calls.length}`, instruction: text, said: [text] }; return this.active; },
    steer(id, text) { this.calls.push(["steer", id, text]); return this.active; },
    stop(id) { this.calls.push(["stop", id]); this.active.result = { text: "Stopped." }; return this.active; },
  };
}

async function listening(runs) {
  const session = { responses: [] };
  const sent = [];
  const l = new Listener({
    runs, send: (v) => sent.push(v),
    open: async () => ({ audio() {}, audioEnd() {}, note() {}, toolResponse: (r) => session.responses.push(...r), close() {} }),
  });
  await l.start();
  const say = async (words, name, args) => {
    l.message({ serverContent: { inputTranscription: { text: words } } });
    l.message({ toolCall: { functionCalls: [{ id: `c${session.responses.length}`, name, args }] } });
    await l.inflight;
  };
  return { l, session, sent, say };
}

test("the listener ends the session on 退出 even when its model starts a task with the word", async () => {
  const runs = fakeRuns();
  const { session, sent, say } = await listening(runs);
  await say("打开计算器", "start_task", { instruction: "打开计算器" });
  await say("退出。", "start_task", { instruction: "退出" });
  assert.deepEqual(runs.calls, [["start", "打开计算器"], ["stop", "r1"]], "no run named 退出, the running one stopped");
  assert.deepEqual(sent.at(-1), { type: "dispatch", action: "exit", exit: "voice", text: "退出。" });
  assert.equal(session.responses.at(-1).response.result, "The user ended the voice session.");
});

test("quit OpenSkydive over realtime audio asks the app to quit; 退出 Safari stays a task", async () => {
  const runs = fakeRuns();
  const { sent, say } = await listening(runs);
  await say("quit OpenSkydive", "stop_task", {});
  assert.equal(sent.at(-1).exit, "app");
  await say("退出 Safari", "start_task", { instruction: "退出 Safari" });
  assert.deepEqual(runs.calls.at(-1), ["start", "退出 Safari"]);
});

test("a realtime planner hearing 停止 itself: the run stops and the app is told to end voice", () => {
  const runs = fakeRuns();
  const run = runs.start("写一段话");
  const sent = [];
  const s = new AudioSession({ runs, ws: { send: (m) => sent.push(JSON.parse(m)), close() {} }, open: async () => ({ close() {} }) });
  Object.assign(s, { route: "brain", run, brain: {} });
  s.live({ serverContent: { inputTranscription: { text: "停止" } } });
  s.live({ serverContent: { turnComplete: true } });
  assert.deepEqual(runs.calls.at(-1), ["stop", "r1"]);
  assert.deepEqual(sent.at(-1), { type: "dispatch", action: "exit", exit: "voice", text: "停止" });
  assert.equal(run.said.length, 1, "the exit words never join the run");
});

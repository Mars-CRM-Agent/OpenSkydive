// A voice take whose lead app was opened early (early.js) and whose run then answered "done" with no tool call
// (#256): "打开访达，进入下载文件夹。" opened Finder while the user spoke, and the run answered
// "访达已经打开并处于“下载”文件夹中。" after 1 turn and 0 tool calls, over a Finder window on the home folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Thread, withContext } from "../src/agent/thread.js";
import { Engine } from "../src/engine.js";
import { EARLY_PUSH, earlyBeyond } from "../src/agent/early-check.js";

const rt = () => ({ run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} });
const FALSE_DONE = "访达已经打开并处于“下载”文件夹中。";

async function run(instruction, replies, context = { early: "Finder" }) {
  const brain = new ScriptBrain(replies);
  const res = await new AgentRun({ id: "e1", instruction, brain, rt: rt(), emit() {}, thread: new Thread(), context }).start();
  return { res, brain };
}

test("the early note says only the app was opened and the rest is still to do", () => {
  const said = withContext("打开访达，进入下载文件夹。", { early: "Finder" });
  assert.match(said, /Already done while the user was speaking: Finder was opened/);
  assert.match(said, /nothing else/);
  assert.match(said, /check/);
});

test("a take asking more than opening the app is sent back when it answers with no tool call", async () => {
  const { res, brain } = await run("打开访达，进入下载文件夹。", [
    { text: FALSE_DONE },
    { calls: [tc("o", "observe", { app: "Finder" })] },
    { text: "已进入下载文件夹。" },
  ]);
  assert.equal(brain.requests.length, 3);
  const pushed = brain.requests[1].messages.at(-1);
  assert.equal(pushed.role, "user");
  assert.equal(pushed.content, EARLY_PUSH("Finder"));
  assert.equal(res.ok, true);
});

test("it is sent back once: a second answer with no tool call goes to the usual checks", async () => {
  const { brain } = await run("打开访达，进入下载文件夹。", [{ text: FALSE_DONE }]);
  assert.equal(brain.requests.length, 2);
});

test("a take that only opens the app ends on its first answer: no extra model call", async () => {
  const [app, wordsList, reply] = process.platform === "win32"
    ? ["Notepad", ["打开记事本", "打开记事本。", "帮我打开一下记事本吧", "open Notepad"], "记事本已打开。"]
    : ["Finder", ["打开访达", "打开访达。", "帮我打开一下访达吧", "open Finder"], "访达已打开。"];
  for (const words of wordsList) {
    const { res, brain } = await run(words, [{ text: reply }], { early: app });
    assert.equal(brain.requests.length, 1, words);
    assert.equal(res.ok, true, words);
  }
});

test("a run with no early app, or one that already called a tool, is never sent back by this check", async () => {
  const plain = await run("打开访达，进入下载文件夹。", [{ text: FALSE_DONE }], {});
  assert.equal(plain.brain.requests.length, 1);
  const worked = await run("打开访达，进入下载文件夹。", [
    { calls: [tc("o", "observe", { app: "Finder" })] },
    { text: "已进入下载文件夹。" },
  ]);
  assert.equal(worked.brain.requests.length, 2);
});

test("beyond the lead: the words left after the verb and the spoken app name", () => {
  assert.equal(earlyBeyond("打开访达，进入下载文件夹。", "darwin"), true);
  assert.equal(earlyBeyond("打开访达", "darwin"), false);
  assert.equal(earlyBeyond("open Finder", "darwin"), false);
  assert.equal(earlyBeyond("open Finder and go to Downloads", "darwin"), true);
  assert.equal(earlyBeyond("打开记事本，写一句你好", "win32"), true);
  assert.equal(earlyBeyond("打开记事本", "win32"), false);
});

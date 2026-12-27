import { test } from "node:test";
import assert from "node:assert/strict";
import { typesClock, withoutClock, CLOCK_NOTE } from "../src/agent/frame-clock.js";
import { RealtimeBrain, VIDEO_NOTE } from "../src/agent/realtime.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { FakeExecutor } from "./fake-llm.js";

const NOW = 29970512 * 60000 + 48000, run = (said = ["切到左卡。"], video = {}) => ({ said, video });
const types = (text, r = run(), now = NOW) => typesClock(r, "type_text", { app: "Calculator", text }, now);

test("the clock of the live video is never typed, however the model dresses it up", () => {
  for (const t of ["29970512/48=", "29970512:48", "\\e29970511/19=", "29,970,512 ÷ 48", "29970509"]) assert.equal(types(t), true, t);
});

test("other numbers are typed as asked", () => {
  for (const t of ["1024*1024=", "29970400/48=", "129970512", "2997", "hello", ""]) assert.equal(types(t), false, t);
});

test("a number the user said is theirs, even when it is the present minute", () => {
  assert.equal(types("29970512/48=", run(["算一下 29,970,512 除以 48"])), false);
});

test("only a run with live video, and only typing", () => {
  assert.equal(types("29970512/48=", run(undefined, null)), false);
  assert.equal(typesClock(run(), "observe", { app: "29970512" }, NOW), false);
});

test("the live session is told what the number is", () => assert.ok(VIDEO_NOTE.endsWith(CLOCK_NOTE)));

test("in a run, the clock never reaches the app and the model hears why; what was asked for is typed", async () => {
  class Frames extends FakeExecutor { concurrent = true; async op() { return { seq: 1, data: "J", mime: "image/jpeg" }; } }
  class Live extends RealtimeBrain {
    constructor() { super({ name: "rt", model: "m" }); this.heard = []; this.plan = [`${Math.floor(Date.now() / 60000)}/48=`, "144/12="]; }
    sendFrame() { return true; }
    async turn({ messages, onToolCall }) {
      this.heard.push(messages.at(-1).content);
      const text = this.plan.shift(); if (!text) return { text: "Done.", toolCalls: [], ms: 1 };
      const c = { id: text, type: "function", function: { name: "type_text", arguments: JSON.stringify({ app: "com.apple.calculator", text }) } };
      onToolCall(c); return { text: "", toolCalls: [c], ms: 1 };
    }
    close() {}
  }
  const x = new Frames(), brain = new Live(), rt = { run: (fn) => fn(), engine: new Engine(x, null, { pollMs: 20 }), log() {} };
  assert.equal((await new AgentRun({ id: "r", instruction: "144/12", brain, rt, emit() {} }).start()).ok, true);
  assert.deepEqual(x.log.filter((l) => l[0] === "type"), [["type", "144/12="]]);
  assert.match(brain.heard[1], /^error: that number is the clock of the live video/);
});

test("an answer never says the clock: the rest of it, or the answer before it, stands", () => {
  const r = run();
  assert.equal(withoutClock(r, "左卡已打开。", NOW), "左卡已打开。");
  assert.equal(withoutClock(r, "29970512:10", NOW), "左卡已打开。");
  assert.equal(withoutClock(r, "Zorka is in front. 29970512/48 is 624385.67.", NOW), "Zorka is in front.");
  assert.equal(withoutClock(run(), "29970512:10", NOW), "", "nothing said yet: the model is asked once more");
  assert.equal(withoutClock(run(undefined, null), "29970512:10", NOW), "29970512:10", "no live video, no clock");
  assert.equal(withoutClock(run(["29970512 加 1 是多少"]), "29970512 加 1 是 29970513。", NOW), "29970512 加 1 是 29970513。");
});

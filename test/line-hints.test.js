// Earlier lines of a changed text that NOW no longer holds as lines of their own are stated to the verdict by code
// (src/agent/line-hints.js, judge.js rule 13).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lineHints } from "../src/agent/line-hints.js";
import { judgeMessages } from "../src/agent/judge.js";

const script = (v) => `Window: "sched-x.applescript", App: Script Editor.\n\t\t\t\t8 text entry area Description: script source, ID: _NS:336, Value: ${v}, Secondary Actions: Show Menu`;
const one = (before, now, changed = true) => [{ app: "Script Editor", changed, before: { state: script(before) }, now: { state: script(now) } }];

test("a first line joined to other words is stated; the line kept and a new one below is not", () => {
  const [h] = lineHints(one("-- 第一行", "-- -- 第一行 ¶ -- 香蕉"));
  assert.match(h, /^Script Editor: the line "-- 第一行" that BEFORE shows in "text entry area Description: script source, ID: _NS:336" is no longer a line of its own in NOW, which reads "-- -- 第一行 ¶ -- 香蕉"/);
  assert.deepEqual(lineHints(one("-- 第一行", "-- 第一行 ¶ 香蕉")), []);
  assert.equal(lineHints(one("第一行", "橙子第一行")).length, 1);
  assert.equal(lineHints(one("第一行", "第一行橙子")).length, 1);
});

test("an app that shows a break as a space keeps its line; nothing is said of an unchanged app or text", () => {
  assert.deepEqual(lineHints(one("第一行", "第一行 橙子")), []);
  assert.deepEqual(lineHints(one("a (b)", "x a (b) y")), []);
  assert.deepEqual(lineHints(one("第一行", "橙子第一行", false)), []);
  assert.deepEqual(lineHints(one("第一行", "第一行")), []);
});

test("the verdict request carries the line as checked by code", () => {
  const [, user] = judgeMessages(["在 Script Editor 的 sched-x 里另起一行写上香蕉"], one("-- 第一行", "-- -- 第一行 ¶ -- 香蕉"));
  const text = user.content.filter((p) => p.type === "text").map((p) => p.text).join("\n");
  assert.match(text, /Checked by code:\nScript Editor: the line "-- 第一行"/);
});

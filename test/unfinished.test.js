import { test } from "node:test";
import assert from "node:assert/strict";
import { unfinished } from "../src/agent/unfinished.js";

test("an answer that says the run's own work is unfinished ends as not done, without the opener too", () => {
  const said = ["在 Word 的 steer-sa 文档末尾另起一行写上苹果，再在 steer-sb 写上橙子"];
  const a = "Word 这边，“苹果”已经在 steer-sa，而“橙子”错写进了 steer-sa。还没完成的是：在 steer-sb 末尾另起一行写“橙子”。";
  assert.equal(unfinished(a, said, true), `未完成：${a}`);
  assert.equal(unfinished("Not done yet: the second cell is empty.", ["Fill A1 and A2"], true), "Not done: the second cell is empty.");
  assert.equal(unfinished("steer-sb 文档还没写上“橙子”。", said, true), "未完成：steer-sb 文档还没写上“橙子”。");
});

test("a finished answer, or one that only reports what it read, stands", () => {
  assert.equal(unfinished("已在 steer-sa 末尾另起一行写上“苹果”，并保存了文档。", [], true), null);
  assert.equal(unfinished("提醒事项里还有 2 项还没完成：买牛奶、交电费。", ["我还有什么没做"], false), null);
  assert.equal(unfinished("Done: both cells are filled.", [], true), null);
});

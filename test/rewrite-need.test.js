import { test } from "node:test";
import assert from "node:assert/strict";
import { needsRewrite } from "../src/voice/rewrite-need.js";
import { withBuiltinNames } from "../src/voice/names.js";

const V = withBuiltinNames([]);

test("push-to-talk takes go to the rewrite only when a word may be misheard", () => {
  for (const t of ["打开 Tim 后台", "帮我在 h 里 search 一下 shoppie seller center", "OpenSkydive and compute 72 divided by eight", "打开 turn 后台"]) assert.ok(needsRewrite(t, V), t);
  for (const t of ["打开计算器，算一下128×46。", "打开记事本，写一句今天天气不错", "在浏览器里打开拼多多", "打开画图", "等一下，改成介绍北京。"]) assert.ok(!needsRewrite(t, V), t);
  assert.ok(needsRewrite("在浏览器里打开拼多朵", V), "one character away from 拼多多");
});

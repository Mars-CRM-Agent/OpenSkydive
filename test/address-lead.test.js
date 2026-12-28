// A call to the audience to look, then a request (intent-local.js addressedCommand; founder 2026-12-28, item 841):
// starts without the model. Talk that addresses the audience about what the agent did, does or how a task is done
// still goes to the model. These are development lines; set F (bench/narration/heldout-f.js) is the unseen measure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addressedCommand, quickCommand, quickVerdict, localVerdict } from "../src/agent/intent-local.js";

const REQUESTS = [
  "大家看好了，画一个对数函数。", "同学们看这里，把关键词标出来。", "大家注意看，我让它画一个正方形。",
  "各位请看屏幕，搜索一下天气。", "大家注意，现在把这段文字复制一下",
  "Okay everyone, look here: circle the answer.", "Watch this, everyone, I'll have it draw a triangle.",
  "Everyone, look, draw the axis first.", "Okay, watch closely, let it erase everything.",
  "Alright class, eyes up here, highlight the second line.",
  "Okay viewers, look at the top, have it highlight the title.", "大家留意，让他把第三行删掉。", "Students, check the left side, then ask it to circle the date.",
];
const TALK = [
  "大家看，它刚才画了一个圆。", "大家看好了，画函数要先定坐标轴。", "同学们注意，删除之前一定要备份。", "大家看，打开设置就能找到。",
  "大家看，我让它画了一个正方形。", "大家看，画好了。", "同学们看，标出来的就是重点。", "大家看这里，画出来的曲线是抛物线。",
  "大家看，画一个圆就这么简单。", "同学们，这个功能很好用。", "大家好。",
  "Everyone, look, it just drew a circle.", "Watch how it draws the circle.", "Watch, it's going to draw a square.",
  "Look here, everyone, the answer is five.", "Look, everyone, this is the answer.",
  "Everyone, look, draw your own version at home.", "同学们注意，回去自己画一个试试。", "Viewers, check the corner, it already typed your name.",
  "Class, watch it draw a hexagon.", "Everyone, watch, it will erase the outline next.", "大家跟上，它马上就画完了。",
  "大家看到没有，它把结果标出来了。", "观众请看，这就是我们要的效果。", "Okay students, look at the board, the answer is on the left.",
  "大家注意听，接下来讲第三题。", "Folks, eyes up, this part is important.", "大家看，让它自己选吧。",
];

test("a call to look, then a request, starts at once by the local rule", () => {
  for (const t of REQUESTS) {
    assert.equal(addressedCommand(t), true, t);
    assert.equal(quickVerdict(t)?.by, "local", t);
    assert.equal(localVerdict(t).instruction, true, `${t}: also with no model to check with`);
  }
});

test("talk to the audience about what the agent did, does or how a task goes is left to the model", () => {
  for (const t of TALK) {
    assert.equal(addressedCommand(t), false, t);
    assert.equal(quickCommand(t), false, t);
  }
});

test("the call to look alone, or a request with no call before it, is no addressed command", () => {
  for (const t of ["大家看好了。", "Watch this, everyone.", "清空屏幕，再画一个函数。", "画一个正方形"]) assert.equal(addressedCommand(t), false, t);
  assert.equal(quickCommand("清空屏幕，再画一个函数。"), true, "a plain request stays a quick command");
});

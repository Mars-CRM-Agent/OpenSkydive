// Maths asked for on the screen with no page and no app named goes to the board, not to a free drawing or Notes
// (board-words.js mathWords; founder's voice run on 0.1.56, 2026-12-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardWords } from "../src/point/board-words.js";
import { screenDrawWords } from "../src/point/screen-draw.js";
import { wantsDraw } from "../src/agent/tools.js";

const user = (content) => [{ role: "user", content }];

test("a formula or a function asked for by voice is board writing", () => {
  for (const t of ["在屏幕上画个公式。", "画一个函数给我。", "在屏幕上画 y 等于 x 平方的图像。", "在屏幕上画 y=x² 的图像", "在屏幕上写一元二次方程的求根公式。", "写出求根公式", "draw the graph of y = x^2 on my screen", "write the quadratic formula"]) {
    assert.equal(boardWords(t), true, t);
    assert.equal(wantsDraw(user(t)), false, `${t}: no canvas`);
  }
});

test("pictures, code, spreadsheets and named apps keep their own route", () => {
  for (const t of ["在我屏幕上画一个鹈鹕骑自行车", "画一只猫", "帮我写一个 Python 函数", "在表格里写个求和公式", "在备忘录里画一个函数", "用画图画 y=x²", "打开计算器", "写一封邮件"]) assert.equal(boardWords(t), false, t);
  assert.equal(screenDrawWords("在我屏幕上画一个鹈鹕骑自行车"), true);
  assert.equal(wantsDraw(user("在备忘录里画一个函数")), true);
});

test("a worksheet on the screen is read before it is answered, in the ways it is asked for", () => {
  for (const t of ["做一下屏幕上的这张小练习，把答案写在横线上。", "做一下这张练习", "把答案写在横线上", "把解题过程写在题目旁边"]) assert.equal(boardWords(t), true, t);
  for (const t of ["把答案写在邮件里发给老师", "把会议答案写到表格里", "做一下运动计划"]) assert.equal(boardWords(t), false, t);
});

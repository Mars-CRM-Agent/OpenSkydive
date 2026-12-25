// A picture on the screen itself (#204, screen-draw.js) and writing about a page (the screen board) share words such as
// "在屏幕上画": a request with no question, page or working in it is the free drawing; one about the page is the board.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardWords } from "../src/point/board-words.js";
import { wantsDraw } from "../src/agent/tools.js";
import { wantsMark } from "../src/point/mark.js";
import { drawTarget, screenDrawWords } from "../src/point/screen-draw.js";

const user = (content) => [{ role: "user", content }];

test("a free picture on the screen is not a board request, and still gets mark_screen and no canvas", () => {
  for (const s of ["在我屏幕上画一个鹈鹕骑自行车", "屏幕上面给我画一个正方形", "draw a cat on my screen"]) {
    assert.equal(screenDrawWords(s), true, s);
    assert.equal(boardWords(s), false, s);
    assert.equal(wantsMark(user(s)), true, s);
    assert.equal(wantsDraw(user(s)), false, s);
  }
});

test("writing about a page stays on the board, even when it says 屏幕 and 画", () => {
  for (const s of ["在屏幕上画出第2题的图", "在屏幕上写出第2题的过程", "draw the graph for question 2 on the screen", "讲一下第2题，并把它的图像画出来", "做这张试卷"]) {
    assert.equal(boardWords(s), true, s);
    assert.equal(wantsDraw(user(s)), false, s);
  }
});

test("naming an app keeps the canvas route", () => {
  assert.equal(boardWords("在备忘录里画一只猫"), false);
  assert.equal(drawTarget(["在备忘录里画一只猫"]), "canvas");
  assert.equal(wantsDraw(user("在备忘录里画一只猫")), true);
});

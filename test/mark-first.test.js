// A mark on something the page shows starts from a picture of the screen (src/point/page-mark.js, board-run.js), and the
// mouse pointer's position is the place only when the user points. The screen here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePng } from "../src/executor/native/png.js";
import { boardFirst } from "../src/point/board-run.js";
import { guardMarks, runMark } from "../src/point/mark-run.js";
import { markState } from "../src/point/mark-state.js";
import { classicToItem, marksPage, pointsHere, requestOf } from "../src/point/page-mark.js";
import { screenDrawWords } from "../src/point/screen-draw.js";

const png = encodePng({ width: 800, height: 450, data: Buffer.alloc(800 * 450 * 4, 250) });
const take = async () => ({ display: { x: 0, y: 0, width: 800, height: 450 }, dpi: 1, window: { id: 5, pid: 9, owner: "Editor", title: "", x: 0, y: 0, width: 800, height: 450 }, png });
function fake(said, context = {}) {
  const run = { id: "r", said: [said], context, saidMessages: () => [{ role: "user", content: said }], events: [], pushed: [], thread: { push: (m) => run.pushed.push(m) }, rt: { points: null }, take, verifier: { review: async () => null } };
  run.emit = (e) => run.events.push(e);
  guardMarks(run);
  return run;
}
const pointer = { x: 700, y: 400 };

const PAGE = ["在屏幕上给第二行代码下面画一条线。", "在屏幕上把第二行代码框出来。", "在屏幕上画个箭头，指向第二行代码。", "在屏幕上给第二行代码旁边标注几个字，这里要注意。", "把写着周六集合的那条消息圈出来", "draw an arrow to the second line", "underline the title"];
const NOT = ["圈一下", "把这个圈出来", "在鼠标这里画个圈", "在屏幕上面给我画一个圈", "在屏幕上画一个指向右边的箭头", "把邮件标记为已读", "打开朋友圈", "在备忘录里画一条线", "把第三行单元格标出来", "打开计算器", "搜索框里输入你好", "draw a circle on my screen", "circle this"];

test("a mark on a named thing is told from a drawing, a pointed place and a mark inside an app", () => {
  for (const t of PAGE) { assert.equal(marksPage(t), true, t); assert.equal(screenDrawWords(t), false, t); assert.equal(pointsHere(t), false, t); }
  for (const t of NOT) assert.equal(marksPage(t), false, t);
  assert.equal(screenDrawWords("在屏幕上面给我画一个圈"), true);
});

test("such a request starts with the screen, and earlier marks stay", async () => {
  const run = fake("把第二行代码框出来", { pointer });
  await boardFirst(run);
  assert.equal(run.pushed.length, 1);
  assert.equal(run.pushed[0].content[0].type, "image_url");
  assert.match(run.pushed[0].content[1].text, /never the mouse pointer's position/);
  assert.equal(run.events.length, 0, "nothing is wiped");
  assert.equal(markState(run).picture.kind, "look");
  for (const t of ["打开计算器", "把这个圈出来"]) { const other = fake(t, { pointer }); await boardFirst(other); assert.equal(other.pushed.length, 0, t); }
  const fix = fake("标错了，是第三行", { marked: true });
  await boardFirst(fix);
  assert.equal(fix.pushed.length, 1, "a correction looks again");
});

test("the pointer's position is refused once with a picture, then the run is not done", async () => {
  const run = fake("把第二行代码框出来", { pointer });
  const r = await runMark(run, { shape: "box", x: 700, y: 400 });
  assert.match(r.text, /nothing was drawn: that is where the mouse pointer is/);
  assert.ok(r.image);
  assert.equal(run.events.length, 0);
  await runMark(run, { shape: "box", x: 700, y: 400 });
  assert.equal((await run.verifier.review([], null, "已经框出来了。")).push !== undefined, true);
  assert.equal((await run.verifier.review([], null, "已经框出来了。")).end, "这次任务没能完成。");
});

test("where the user points, the classic mark stands; elsewhere it becomes an item in the picture's coordinates", async () => {
  const run = fake("把这个圈出来", { pointer });
  assert.match((await runMark(run, { shape: "ring", x: 700, y: 400 })).text, /^ok: a red ring/);
  assert.equal(classicToItem({ shape: "ring" }, { said: "圈一下", context: { pointer } }), null);
  assert.deepEqual(classicToItem({ shape: "underline", x: 100, y: 90, label: "标题" }, { said: "给标题下面画一条线", context: { pointer } }), { args: { label: "标题", items: [{ type: "underline", x: 100, y: 90 }] } });
});

test("a full stop heard before the words to write changes nothing: they do not point", () => {
  const said = "在屏幕上给写着，记得提前10分钟到的那条消息，旁边标注几个字。这里要注意。";
  assert.ok(marksPage(said) && !pointsHere(said));
  assert.ok(pointsHere("在这里标注几个字。要注意。"));
});

test("a request spoken in pieces is one request; a complete one, or one that changes it, stands alone", () => {
  assert.equal(requestOf(["在屏幕上给第二行代码。旁边。", "标注。", "几个字？", "这里要注意。"]), "在屏幕上给第二行代码旁边标注几个字，这里要注意。");
  assert.equal(requestOf(["把写着周六早上集合的那条消息", "框出来"]), "把写着周六早上集合的那条消息框出来");
  assert.equal(requestOf(["给第一行代码下面画一条线", "再给第三行代码画个框"]), "再给第三行代码画个框");
  assert.equal(requestOf(["给第二行代码下面画一条线", "不是这句，是下面那句"]), "不是这句，是下面那句");
  assert.equal(requestOf(["underline the second", "line"]), "underline the second line");
  assert.equal(requestOf(["打开计算器", "谢谢"]), "谢谢");
  assert.equal(requestOf([]), undefined);
});

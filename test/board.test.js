// The screen board (docs/screen-board.md): maths text, shapes built in screen space, the coordinate mapping on
// Retina, scaled and multi-display setups, and which requests offer it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mathText } from "../src/point/mathtext.js";
import { buildBoard, spaceOf, colorOf, COLORS, MAX_TEXT } from "../src/point/board.js";
import { boardWords, wantsBoard, isClear } from "../src/point/board-words.js";
import { wantsMark } from "../src/point/mark.js";
import { toolsFor, wantsDraw } from "../src/agent/tools.js";
import { taskNotes } from "../src/agent/notes.js";

const said = (t) => [{ role: "user", content: t }];
const near = (a, b, d = 0.6) => assert.ok(Math.abs(a - b) <= d, `${a} vs ${b}`);

test("school maths in LaTeX or ASCII becomes the Unicode a paper uses", () => {
  assert.equal(mathText("\\sqrt{12}"), "√12");
  assert.equal(mathText("\\sqrt{x-2}"), "√(x-2)");
  assert.equal(mathText("\\frac{22\\pi}{5}"), "22π/5");
  assert.equal(mathText("\\frac{x+1}{x-1}"), "(x+1)/(x-1)");
  assert.equal(mathText("\\\\frac{1}{4}"), "1/4"); // escaped twice by the planner (Windows run, 2026-12-23)
  // A line break escaped twice (Mac run, 2026-12-24) still breaks the line; \\neq and \\notin stay signs.
  assert.equal(mathText("解析：\\n1. x - 1 \\neq 0\\n   故 a \\notin B"), "解析：\n1. x - 1 ≠ 0\n 故 a ∉ B");
  assert.equal(mathText("\\\\sqrt{3}"), "√3");
  assert.equal(mathText("m(m-1)^2"), "m(m-1)²");
  assert.equal(mathText("x^{2}+y_1"), "x²+y₁");
  assert.equal(mathText("\\angle BAC = 132^\\circ"), "∠BAC = 132°");
  assert.equal(mathText("x \\neq -1 \\Rightarrow y = 3a(x+1)"), "x ≠ -1 ⇒ y = 3a(x+1)");
  assert.equal(mathText("$a \\geq 2$, b != 3, c <= 4, d => e"), "a ≥ 2, b ≠ 3, c ≤ 4, d ⇒ e");
  assert.equal(mathText("S_{侧} = \\pi r l"), "S侧 = π r l");
  assert.equal(mathText("\\sqrt[3]{8}"), "∛8");
  assert.equal(mathText("x^{ab+1}"), "xᵃᵇ⁺¹");
  assert.equal(mathText("e^{\\pi r}"), "e^(π r)");
});

test("coordinates map from the look's picture to the screen on Retina, scaled and second displays", () => {
  // A Retina MacBook: 1512x982 points shown as a 1600 px picture.
  const mac = spaceOf({ display: { x: 0, y: 0, width: 1512, height: 982 }, image: { width: 1600, height: 1039 } });
  const { texts } = buildBoard([{ type: "text", x: 800, y: 400, text: "a" }], mac);
  near(texts[0].x, 756); near(texts[0].y, 378);
  // A second display to the left and above the main one (negative origin).
  const left = spaceOf({ display: { x: -1920, y: -300, width: 1920, height: 1080 }, image: { width: 1600, height: 900 } });
  const b = buildBoard([{ type: "line", from: [0, 0], to: [1600, 900] }], left);
  assert.deepEqual(b.paths[0].pts, [[-1920, -300], [0, 780]]);
  // Windows at 150%: physical pixels, a 2560 px monitor right of the main one; strokes scale with the dpi.
  const win = spaceOf({ display: { x: 2560, y: 0, width: 2560, height: 1440 }, image: { width: 1600, height: 900 }, dpi: 1.5 });
  const w = buildBoard([{ type: "point", x: 800, y: 450 }], win);
  near(w.boxes[0].x + w.boxes[0].w / 2, 3840); near(w.paths[0].width, 3.9);
});

test("a regular polygon stays regular when the planner answers on a 0-1000 grid of a wide picture", () => {
  const sp = spaceOf({ display: { x: 0, y: 0, width: 1600, height: 900 }, image: { width: 1600, height: 900 } }, { norm: true });
  const { paths } = buildBoard([{ type: "polygon", x: 500, y: 500, r: 100, sides: 6 }], sp);
  const pts = paths[0].pts.slice(0, 6), c = [800, 450];
  for (const p of pts) near(Math.hypot(p[0] - c[0], p[1] - c[1]), 160, 0.8);
  near(pts[0][0], 800); near(pts[0][1], 290); // first vertex at the top
});

test("an angle mark takes the angle between its rays, an arc by its ends the smaller way round", () => {
  const sp = spaceOf();
  // Vertex A, rays to F (up-right, 60°) and H (straight down): the angle is 150°, on the right.
  const { paths, texts } = buildBoard([{ type: "angle", x: 100, y: 100, from: [130, 48], to: [100, 160], r: 20, label: "150°" }], sp);
  const xs = paths[0].pts.map((p) => p[0]);
  assert.ok(Math.min(...xs) >= 99.5, "stays on the right of the vertex");
  near(Math.hypot(paths[0].pts[0][0] - 100, paths[0].pts[0][1] - 100), 20);
  assert.equal(texts[0].lines[0], "150°");
  const arc = buildBoard([{ type: "arc", x: 100, y: 100, from: [130, 48], to: [100, 160] }], sp).paths[0].pts;
  near(Math.hypot(arc.at(-1)[0] - 100, arc.at(-1)[1] - 100), Math.hypot(30, 52), 0.8);
  assert.ok(arc.every((p) => p[0] >= 99.5));
  const major = buildBoard([{ type: "arc", x: 100, y: 100, from: [130, 48], to: [100, 160], major: true }], sp).paths[0].pts;
  assert.ok(major.some((p) => p[0] < 60), "major goes round the left");
});

test("axes put later items in maths units; open points are filled with the background", () => {
  const sp = spaceOf();
  const { paths, texts } = buildBoard([
    { type: "axes", x: 200, y: 300, unit: 40, xmin: -2, xmax: 4, ymin: -2, ymax: 3, xticks: [1], yticks: [1] },
    { type: "line", on: "axes", from: [-2, -1], to: [3, 4] },
    { type: "point", on: "axes", x: 1, y: 2, open: true },
  ], sp, { bg: () => "#1F1F22" });
  const line = paths.find((p) => p.item === 1);
  assert.deepEqual(line.pts, [[120, 340], [320, 140]]);
  const pt = paths.find((p) => p.item === 2);
  assert.equal(pt.fillColor, "#1F1F22");
  assert.ok(texts.some((t) => t.lines[0] === "O") && texts.some((t) => t.lines[0] === "x"));
});

test("colours, sizes and bad items", () => {
  assert.equal(colorOf("Yellow"), COLORS.yellow);
  assert.equal(colorOf("#30d158"), "#30D158");
  assert.equal(colorOf("teal"), COLORS.blue);
  const sp = spaceOf();
  const { texts, warnings } = buildBoard([{ type: "text", x: 1, y: 1, text: "大", size: 500 }, { type: "hexagon" }, { type: "line", from: [1] }], sp);
  assert.equal(texts[0].size, MAX_TEXT);
  assert.match(warnings.join(" "), /item 2: unknown type "hexagon"/);
  assert.match(warnings.join(" "), /item 3 \(line\): from and to are required/);
});

test("the board is offered for papers, questions and writing on the screen, not for ordinary tasks", () => {
  for (const w of ["做这张试卷", "帮我做一下这张卷子", "讲一下第12题", "讲讲这道题", "把第1题的图画出来，并写出解题过程", "在旁边写出解题过程",
    "批改这份作业", "第三题怎么做", "solve this page", "explain question 3 on this worksheet", "write the answers on the screen", "fill in the blanks"]) {
    assert.ok(boardWords(w), w);
    assert.ok(wantsMark(said(w)), w);
    assert.ok(toolsFor(said(w)).some((t) => t.function.name === "mark_screen"), w);
    assert.match(taskNotes([w]), /Writing on the user's screen/, w);
  }
  for (const w of ["打开计算器", "帮我写一封邮件", "回答这个问题", "这个问题怎么解决", "讲个笑话", "解压这个文件", "打开画图，画一个鹈鹕骑自行车",
    "提醒我明天交作业", "open Safari and search for the weather", "send this to Alice", "what is the main idea of this article?"]) {
    assert.ok(!boardWords(w), w);
    assert.ok(!toolsFor(said(w)).some((t) => t.function.name === "mark_screen"), w);
    assert.equal(taskNotes([w]).includes("Writing on the user's screen"), false, w);
  }
});

test("a figure for a question goes on the screen, a picture still opens a canvas", () => {
  assert.ok(!wantsDraw(said("把这题的图画出来")));
  assert.ok(!wantsDraw(said("在旁边画出坐标系和函数图像")));
  assert.ok(wantsDraw(said("打开画图，画一个鹈鹕骑自行车")));
  assert.ok(wantsDraw(said("draw a cat in Paint")));
  assert.ok(wantsBoard(said("把这题的图画出来")));
});

test("a clear request is the whole utterance", () => {
  for (const w of ["擦掉", "擦掉。", "全部擦掉", "把屏幕上的书写都擦掉", "清除标注", "清空", "clear", "Clear it", "erase the drawings", "wipe the board please"]) assert.ok(isClear(w), w);
  for (const w of ["擦掉第三题的答案再重写", "清除浏览器缓存", "clear the browser history", "把桌面清空一下然后打开微信", "删掉这个文件"]) assert.ok(!isClear(w), w);
});

// An answer and its working sent as one text of two lines (src/point/worked-answer.js): the answer stands on its blank.
// On a dark worksheet the rule ran through such blocks (macOS, 2026-12-26). The pages are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePng } from "../src/executor/native/png.js";
import { readLook } from "../src/point/look.js";
import { markScreen } from "../src/point/mark.js";
import { answerOf } from "../src/point/worked-answer.js";

const ROWS = [120, 200, 280], TEXT = ["1. 12 + 30 =", "2. 7 × 8 =", "3. 三角形的内角和是"];
function sheet(paper, ink) {
  const width = 800, height = 400, data = Buffer.alloc(width * height * 4, 255);
  const put = (x, y, v) => { const i = (y * width + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) put(x, y, paper);
  for (const y0 of ROWS) { for (let y = y0; y < y0 + 16; y++) for (let x = 60; x < 180; x++) if ((x >> 1) % 4 < 1 || (x % 16 < 12 && (y - y0) % 7 < 2)) put(x, y, ink); for (let x = 200; x < 330; x++) put(x, y0 + 18, ink); }
  return { width, height, data };
}
// Read whole, and letter by letter as macOS does in some lines.
const whole = ROWS.map((y, i) => ({ text: TEXT[i], tokens: [[TEXT[i], 60, y, 120, 16]] }));
const letters = ROWS.map((y, i) => ({ text: TEXT[i], tokens: [...TEXT[i].replace(/ /g, "")].map((ch, n, all) => [ch, 60 + (120 / all.length) * n, y, 120 / all.length, 16]) }));
async function draw(img, items, words = whole) {
  const events = [], take = async () => ({ display: { x: 0, y: 0, width: 800, height: 400 }, dpi: 1, window: { id: 1, pid: 2, owner: "Safari", title: "", x: 0, y: 0, width: 800, height: 400 }, png: encodePng(img) });
  const { look } = await readLook({ take, ocr: async () => words });
  const text = await markScreen({ args: { items }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, state: { refused: 0, fixes: 0, said: "Do this worksheet, write the answers on the lines." } });
  return { text, texts: events.find((e) => e.board)?.board.texts ?? [] };
}
const onLine = (t, i) => { const line = ROWS[i] + 18, foot = t.y + t.size * 1.12; assert.ok(foot <= line && foot >= line - 6, `"${t.lines[0]}" ends at ${foot}, its line is at ${line}`); assert.ok(t.x > 200 && t.x < 330, `x ${t.x}`); };

for (const [name, paper, ink] of [["light", 255, 29], ["dark", 22, 200]]) {
  test(`only the answer goes on the line when its working repeats the question (${name} page)`, async () => {
    for (const [q, words] of [[true, whole], [false, whole], [true, letters]]) {
      const items = [["42 \\n 12+30 = 42", 0], ["7x8 = 56\n56", 1], ["180° \\n 三角形内角和 180°", 2]].map(([text, i]) => ({ text, x: 262, y: ROWS[i] + 8, ...(q && { q: `${i + 1}` }) }));
      const { text, texts } = await draw(sheet(paper, ink), items, words);
      assert.match(text, /^ok: 3 text/);
      assert.deepEqual(texts.map((t) => t.lines), [["42"], ["56"], ["180°"]]);
      texts.forEach(onLine);
    }
  });
}

test("working that says something new stands beside the blank, off the print", async () => {
  const { texts } = await draw(sheet(255, 29), [{ type: "text", q: "1", x: 262, y: 128, text: "42\ncarry nothing: 42" }]);
  assert.deepEqual(texts.map((t) => t.lines.join(" ")), ["42", "carry nothing: 42"]);
  onLine(texts[0], 0);
  assert.ok(texts[1].x >= 330, `x ${texts[1].x}`);
});

test("lines of working without a repeated answer, a formula and one line stay one text", () => {
  for (const t of ["x + 2 = 5\nx = 3", "a \\neq b", "42", "", "first point\nsecond point"]) assert.equal(answerOf(t), null, t);
});

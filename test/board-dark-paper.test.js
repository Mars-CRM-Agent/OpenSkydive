// Pages in dark mode: a blank is a light rule on dark paper (src/point/look.js inkGrid, place.js). Every quiz take on a dark
// page had its answers under or across the lines, on a light page none (macOS, 2026-12-26). The pages are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePng } from "../src/executor/native/png.js";
import { inkGrid, readLook } from "../src/point/look.js";
import { markScreen } from "../src/point/mark.js";
import { blanksOf } from "../src/point/place.js";
import { gridBrackets } from "../src/point/snap-bracket.js";

const LIGHT = { paper: 255, ink: 29, rule: 60 }, DARK = { paper: 22, ink: 245, rule: 150 };
const ROWS = [120, 180, 240, 300], TEXT = ["1. 12 + 30 =", "2. 7 x 8 =", "3. 81 / 9 =", "4. 45 - 18 ="];
// Four sums with a blank after each: letters 16 rows high at x 60-180, the rule at x 200-330, 18 rows under their top.
function sheet({ paper, ink, rule }, { beside = null } = {}) {
  const width = 800, height = 400, data = Buffer.alloc(width * height * 4, 255);
  const put = (x, y, v) => { const i = (y * width + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) put(x, y, beside != null && x >= 500 ? beside : paper);
  for (const y0 of ROWS) { for (let y = y0; y < y0 + 16; y++) for (let x = 60; x < 180; x++) if ((x >> 1) % 4 < 1 || (x % 16 < 12 && (y - y0) % 7 < 2)) put(x, y, ink); for (let x = 200; x < 330; x++) put(x, y0 + 18, rule); }
  return { width, height, data };
}
const words = ROWS.map((y, i) => ({ text: TEXT[i], tokens: [[TEXT[i], 60, y, 120, 16]] }));
async function draw(img, items, said = "Solve this worksheet on screen and write each answer on the blank line.", windows = undefined) {
  const events = [], take = async () => ({ display: { x: 0, y: 0, width: 800, height: 400 }, dpi: 1, window: { id: 1, pid: 2, owner: "Safari", title: "", x: 0, y: 0, width: 800, height: 400 }, windows, png: encodePng(img) });
  const { look } = await readLook({ take, ocr: async () => words });
  const text = await markScreen({ args: { items }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, state: { refused: 0, fixes: 0, said } });
  return { text, texts: events.find((e) => e.board)?.board.texts ?? [] };
}
const onLine = (t, i) => { const line = ROWS[i] + 18, foot = t.y + t.size * 1.12; assert.ok(foot <= line && foot >= line - 6, `"${t.lines[0]}" ends at ${foot}, its line is at ${line}`); assert.ok(t.x > 200 && t.x < 330, `x ${t.x}`); };

for (const [name, tone] of [["light", LIGHT], ["dark", DARK], ["dark, a faint rule", { ...DARK, rule: 70 }]]) {
  test(`answers stand on their lines on a ${name} page, with or without the question's number and a place`, async () => {
    assert.deepEqual(blanksOf({ grid: inkGrid(sheet(tone)), display: { x: 0, y: 0, width: 800 }, image: { width: 800 }, window: null }).map((b) => [b.x0, b.x1, Math.round(b.y)]), ROWS.map((y) => [200, 330, y + 18]));
    const answers = ["42", "56", "9", "27"];
    for (const item of [(a, i) => ({ text: a, x: 250, y: ROWS[i] + 14 }), (a, i) => ({ type: "text", text: a, q: `${i + 1}.`, x: 255, y: ROWS[i] + 22 }), (a, i) => ({ type: "text", text: a, q: `${i + 1}` })]) {
      const { text, texts } = await draw(sheet(tone), answers.map(item));
      assert.match(text, /^ok: 4 text/);
      texts.forEach((t, i) => { assert.equal(t.lines[0], answers[i]); onLine(t, i); });
    }
  });
}

test("a line of working on the other kind of paper beside the page is not put on a blank", async () => {
  for (const [tone, beside] of [[LIGHT, 22], [DARK, 255]]) {
    const { texts } = await draw(sheet(tone, { beside }), [{ type: "text", text: "12 + 30", x: 560, y: 124 }], "write the working beside the worksheet");
    assert.ok(texts[0].x >= 500, `x ${texts[0].x}`);
  }
});

test("an edge between light and dark reads as before, and empty brackets are found on dark paper", () => {
  const { width, height, data } = sheet(LIGHT);
  for (let y = 350; y < height; y++) for (let x = 400; x < 700; x++) data.fill(20, (y * width + x) * 4, (y * width + x) * 4 + 3);
  assert.equal(blanksOf({ grid: inkGrid({ width, height, data }), display: { x: 0, y: 0, width: 800 }, image: { width: 800 }, window: null }).length, 4);
  for (const { paper, ink } of [LIGHT, DARK]) {
    const p = sheet({ paper, ink: paper, rule: paper });
    for (let y = 100; y < 118; y++) for (const x of [180, 181, 184, 185, 194, 195, 232, 233]) p.data.fill(ink, (y * 800 + x) * 4, (y * 800 + x) * 4 + 3);
    assert.ok(gridBrackets(inkGrid(p), 215, 108, 60), `paper ${paper}`);
  }
});

test("the edge of a button on our own command bar is no blank: the answer stands on the question's line", async () => {
  for (const tone of [LIGHT, DARK]) {
    const img = sheet(tone); // the button's lower edge, right of question 1 and nearer to its letters than its own blank
    for (let x = 400; x < 520; x++) for (const c of [0, 1, 2]) img.data[(123 * 800 + x) * 4 + c] = tone.rule;
    const bar = [{ owner: "OpenSkydive", title: "Command Bar", shows: true, cloak: 0, x: 340, y: 20, width: 440, height: 130 }];
    const { texts } = await draw(img, [{ q: "1", text: "42" }, { q: "2", text: "56" }], undefined, bar);
    texts.forEach((t, i) => onLine(t, i));
  }
});

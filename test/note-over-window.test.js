// A note beside its mark keeps off another window that lies over the page (src/point/place-note.js, board-mark.js). Seated
// under a system alert over half a balloon, "这里要注意" was not seen and the run said it was written (macOS, 2026-12-28).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readLook } from "../src/point/look.js";
import { inkBox } from "../src/point/labels.js";
import { markScreen } from "../src/point/mark.js";
import { encodePng } from "../src/executor/native/png.js";

const W = 1600, H = 1000;
async function draw(items, alert) {
  const data = Buffer.alloc(W * H * 4, 255);
  // A red disc for the balloon at (700, 400), radius 60, picture pixels.
  for (let y = 340; y < 460; y++) for (let x = 640; x < 760; x++) if ((x - 700) ** 2 + (y - 400) ** 2 < 3600) data.set([210, 40, 40], (y * W + x) * 4);
  const png = encodePng({ width: W, height: H, data });
  const take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: { id: 5, pid: 9, owner: "Page", title: "", x: 0, y: 0, width: W, height: H }, windows: [{ id: 5, owner: "Page", x: 0, y: 0, width: W, height: H }, alert], png });
  const events = [], { look } = await readLook({ take, ocr: async () => [], norm: "live" }); look.words();
  const state = { refused: 0, fixes: 0, said: "在屏幕上给图里的红色气球旁边标注几个字，这里要注意。" };
  const r = await markScreen({ args: { items }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, norm: "live", state });
  return { r: String(r.text ?? r), board: events.findLast((e) => e.board)?.board, state };
}
const meets = (b, a) => b.x0 < a.x + a.width && b.x1 > a.x && b.y0 < a.y + a.height && b.y1 > a.y;

test("a note asked for under a window over the page is seated off it, by its mark", async () => {
  const alert = { owner: "UserNotificationCenter", x: 700, y: 200, width: 420, height: 440, over: true };
  const { board } = await draw([{ type: "text", text: "这里要注意", x: 500, y: 400, size: 16 }], alert);
  const note = board.texts.find((t) => t.lines.join("") === "这里要注意"), box = inkBox(note);
  assert.ok(!meets(box, alert), `off the alert: ${JSON.stringify(box)}`);
  assert.ok(Math.hypot((box.x0 + box.x1) / 2 - 700, (box.y0 + box.y1) / 2 - 400) < 300, "near the balloon");
});

test("with no visible place by its mark the note is reported not written, never done", async () => {
  const alert = { owner: "SecurityAgent", x: 0, y: 0, width: 1420, height: 1000, over: true };
  const { r, state } = await draw([{ type: "text", text: "这里要注意", x: 500, y: 400, size: 16 }], alert);
  assert.match(`${r} ${JSON.stringify(state.last?.left ?? [])}`, /was not written|not finished|Nothing was drawn|nothing was drawn/i);
});

test("a box drawn mostly under a window over the page, or words it cuts into, are named hidden; marks beside it are not", async () => {
  const { hiddenMarks } = await import("../src/point/hidden-marks.js");
  const look = { over: [[576, 271, 936, 499]] }, items = [{ type: "rect" }, { type: "point" }, { type: "circle" }, { type: "text" }];
  const box = { item: 0, pts: [[558, 305], [763, 305], [763, 448], [558, 448], [558, 305]] };
  const ring = { item: 2, pts: Array.from({ length: 33 }, (_, k) => [480 + 70 * Math.cos(k / 5.1), 385 + 80 * Math.sin(k / 5.1)]) };
  const cut = { item: 1, x: 536, y: 363, size: 9.7, lines: ["这里要注意"] }, clear = { item: 3, x: 300, y: 380, size: 16, lines: ["这里要注意"] };
  const notes = hiddenMarks(look, [box, ring], [cut, clear], items);
  assert.deepEqual(notes.map((n) => n.split(" was")[0]), ["item 1 (rect)", "item 2 (point)"]);
  assert.match(notes[0], /was not written/);
  assert.deepEqual(hiddenMarks({ over: [] }, [box], [cut], items), []);
});

test("an arrow whose head is under a window over the page is named hidden, however much of its line shows", async () => {
  const { hiddenMarks } = await import("../src/point/hidden-marks.js");
  const look = { over: [[577, 169, 937, 397]] }, items = [{ type: "arrow" }, { type: "arrow" }];
  const under = { item: 0, pts: [[1306, 288], [635, 300]] }, clear = { item: 1, pts: [[364, 385], [511, 302]] };
  assert.deepEqual(hiddenMarks(look, [under, clear], [], items).map((n) => n.split(" was")[0]), ["item 1 (arrow)"]);
});

test("a window in only one of the two lists of the capture still counts as over the page", async () => {
  const { readLook } = await import("../src/point/look.js");
  const { encodePng } = await import("../src/executor/native/png.js");
  const png = encodePng({ width: 1600, height: 1000, data: Buffer.alloc(1600 * 1000 * 4, 255) });
  const page = { id: 5, owner: "Page", x: 0, y: 0, width: 1600, height: 1000, shows: true }, alert = { id: 9, owner: "powershell", x: 577, y: 169, width: 360, height: 228, shows: true };
  const take = async () => ({ display: { x: 0, y: 0, width: 1600, height: 1000 }, dpi: 1, window: page, windows: [page], windowsAfter: [alert, page], png });
  const { look } = await readLook({ take, ocr: async () => [], norm: "live" });
  assert.deepEqual(look.over, [[577, 169, 937, 397]]);
});

test("a line with an end well under a window over the page is named hidden, one that meets its edge is not", async () => {
  const { hiddenMarks } = await import("../src/point/hidden-marks.js");
  const look = { over: [[577, 169, 937, 397]] }, items = [{ type: "line" }, { type: "line" }];
  const into = { item: 0, pts: [[896, 432], [614, 346]] }, clear = { item: 1, pts: [[520, 300], [585, 300]] };
  assert.deepEqual(hiddenMarks(look, [into, clear], [], items).map((n) => n.split(" was")[0]), ["item 1 (line)"]);
});

// The Windows round of 2026-12-24 (6371ddfe): the look picked a test window of another process that showed nothing,
// the board kept its writing inside that 746 × 353 box, answers left their blanks and figures ran into the working.
// These pin the window pick, the window's trust, answers that stay put and the automatic checks of a board.
import test from "node:test";
import assert from "node:assert/strict";
import { pickWindow } from "../src/point/look-win32.js";
import { windowHolds } from "../src/point/window-trust.js";
import { separateLabels } from "../src/point/place.js";
import { keepInArea } from "../src/point/keep-in.js";
import { clearFigures, clearLabels } from "../src/point/labels.js";
import { buildBoard } from "../src/point/board.js";
import { cardOnWriting, offBlank, textOnFigure } from "../src/point/board-checks.js";

const SKIP = ["OpenSkydive", "OpenSkydive.Win", "openskydive-native"];
const win = (o) => ({ id: 1, pid: 1, owner: "x", title: "", cls: "Chrome_WidgetWin_1", ex: 0, cloak: 0, x: 0, y: 0, width: 800, height: 600, dpi: 96, fg: false, shows: true, ...o });

test("the page is picked, not a window above it that shows nothing nor OpenSkydive's own bar", () => {
  // z-order as on the ROG: OpenSkydive's bar in front, the hidden W17 test window, then the page in Edge.
  const list = [
    win({ id: 10, owner: "OpenSkydive.Win", fg: true, x: 300, y: 600, width: 680, height: 60 }),
    win({ id: 11, owner: "powershell", title: "W17 测试窗口 12（假数据）", cls: "WindowsForms10", x: 47, y: 60, width: 746, height: 353, shows: false }),
    win({ id: 12, owner: "msedge", title: "口算与填空（长页）", x: 7, y: 0, width: 1073, height: 566 }),
    win({ id: 13, owner: "WindowsTerminal", x: 129, y: 44, width: 1115, height: 628, shows: false }),
  ];
  assert.equal(pickWindow(list, SKIP).owner, "msedge");
  // The foreground window wins when it is an ordinary one that shows.
  assert.equal(pickWindow(list.map((w) => ({ ...w, fg: w.id === 13, shows: w.id !== 11 })), SKIP).id, 13);
  // Nothing shows: no window, never the hidden one.
  assert.equal(pickWindow(list.map((w) => ({ ...w, shows: false })), SKIP), null);
});

test("a window that does not hold the items the planner placed is not trusted", () => {
  const look = { window: { x: 47, y: 60, width: 746, height: 353 } };
  // Answers down to y 579 on a page the window ends at 413: the window is not the page.
  assert.equal(windowHolds(look, [{ type: "text", text: "25", x: 404, y: 176 }, { type: "text", text: "20", x: 456, y: 579 }]), false);
  assert.equal(windowHolds(look, [{ type: "text", text: "25", x: 404, y: 176 }, { type: "circle", x: 500, y: 300 }]), true);
  // Points drawn on axes are in the axes' units, not on the screen.
  assert.equal(windowHolds(look, [{ type: "axes", x: 200, y: 300 }, { type: "point", on: "axes", x: -900, y: 4 }]), true);
  assert.equal(windowHolds({ window: null }, [{ x: 1, y: 1 }]), null);
});

const T = (o) => ({ x: 0, y: 0, lines: ["x"], size: 16, item: 0, color: "#fff", ...o });

test("an answer on its blank stays where it is: no later rule moves it", () => {
  const seated = T({ x: 760, y: 380, lines: ["C"], item: 1, seated: true }), label = T({ x: 764, y: 382, lines: ["150°"], item: 2 });
  separateLabels([label, seated]);
  assert.deepEqual([seated.x, seated.y], [760, 380]);
  keepInArea([], [seated], [], { x0: 0, y0: 0, x1: 700, y1: 400 });
  assert.deepEqual([seated.x, seated.y, seated.size], [760, 380, 16]);
});

test("a figure with no room to move makes way by moving the working beside it, and the check finds no clash", () => {
  // Ten lines of working at the top left and axes under them that run into it; the window ends just below the axes.
  const work = T({ x: 20, y: 40, size: 15, item: 0, lines: Array.from({ length: 10 }, (_, i) => `line ${i + 1} of the working`) });
  const axes = [{ item: 1, pts: [[30, 300], [330, 300]], width: 2.6 }, { item: 1, pts: [[180, 150], [180, 420]], width: 2.6 }];
  const tick = T({ x: 150, y: 305, lines: ["-1"], size: 13, item: 1, label: true, of: "axes" });
  const groups = [new Set([1])];
  assert.equal(textOnFigure(axes, [work, tick], groups).length, 1);
  clearFigures(axes, [work, tick], groups, { area: { x0: 0, y0: 0, x1: 900, y1: 430 } });
  assert.deepEqual(textOnFigure(axes, [work, tick], groups), []);
});

test("the checks: an answer off its blank, and a card on the writing", () => {
  const on = T({ x: 520, y: 400, lines: ["25"], item: 0 }), off = T({ x: 520, y: 330, lines: ["20"], item: 1 });
  assert.deepEqual(offBlank([on, off], [{ item: 0, blank: { x0: 500, x1: 580, y: 420 } }, { item: 1, blank: { x0: 500, x1: 580, y: 470 } }]), [2]);
  const started = T({ x: 680, y: 125, lines: ["started"], item: 3 });
  assert.equal(cardOnWriting({ x0: 708, y0: 120, x1: 1268, y1: 178 }, [], [started]), true);
  assert.equal(cardOnWriting({ x0: 12, y0: 12, x1: 572, y1: 70 }, [], [started]), false);
});

test("the origin's O is no vertex: the ticks of axes stay by their ticks", () => {
  // Axes item 3 with its tick labels and O; a line (item 4) through them. As a vertex letter, O made every tick astray.
  // A tick mark just left of the origin gives O a corner to belong to; points on the line give the ticks other dots.
  const paths = [{ item: 3, pts: [[80, 300], [380, 300]], width: 2 }, { item: 3, pts: [[230, 450], [230, 150]], width: 2 }, { item: 3, pts: [[200, 296], [200, 304]], width: 2 },
    { item: 4, pts: [[250, 440], [380, 160]], width: 2.6 }, { item: 5, closed: true, pts: [[304,290],[303,293],[300,294],[297,293],[296,290],[297,287],[300,286],[303,287],[304,290]], width: 2 }, { item: 6, closed: true, pts: [[349,190],[348,193],[345,194],[342,193],[341,190],[342,187],[345,186],[348,187],[349,190]], width: 2 }];
  const tick = (s, x, y) => T({ x, y, lines: [s], size: 14, item: 3, label: true, of: "axes" });
  const texts = [tick("O", 214, 304), tick("2", 214, 205), tick("3", 214, 160), tick("x", 378, 304), tick("y", 238, 140)];
  const was = texts.map((t) => [t.x, t.y]);
  clearLabels(paths, texts, { axes: new Set([3]) });
  assert.deepEqual(texts.map((t) => [t.x, t.y]), was);
});

test("a tick's number with no free spot by its tick is left out, not moved beside another tick", () => {
  // "(0, 1)" took the spot left of the y axis at 1; the tick's "1" would have moved up beside "2" and read as 12.
  const paths = [{ item: 3, pts: [[80, 300], [380, 300]], width: 2 }, { item: 3, pts: [[230, 450], [230, 150]], width: 2 }];
  const one = T({ x: 214, y: 245, lines: ["1"], size: 14, item: 3, label: true, of: "axes" });
  const two = T({ x: 214, y: 205, lines: ["2"], size: 14, item: 3, label: true, of: "axes" });
  const pt = T({ x: 176, y: 242, lines: ["(0, 1) point"], size: 14, item: 5, label: true });
  const block = T({ x: 120, y: 262, lines: ["working that fills the rest"], size: 14, item: 6 });
  const texts = [pt, one, two, block];
  clearLabels(paths, texts, { axes: new Set([3]), only: (t) => t.of === "axes" });
  assert.ok(!texts.includes(one) || Math.hypot(one.x - 214, one.y - 245) <= 14, `1 at ${one.x},${one.y}`);
  assert.ok(texts.includes(two));
});

test("text written on axes takes its size in board units, not in the axes' units", () => {
  const sp = { s: 1, ox: 0, oy: 0, nx: 1.28, ny: 0.72, dpi: 1 };
  const { texts } = buildBoard([{ type: "axes", x: 200, y: 400, unit: 30, xmin: -3, xmax: 3, ymin: -2, ymax: 4 },
    { type: "text", on: "axes", text: "y = x + 1", size: 14, x: 0.2, y: -1.2 }, { type: "text", text: "working", size: 14, x: 500, y: 100 }], sp);
  const cap = texts.find((t) => t.lines[0] === "y = x + 1"), work = texts.find((t) => t.lines[0] === "working");
  assert.equal(cap.size, work.size);
});

test("a page window that is topmost is still the page", () => {
  const list = [win({ id: 1, owner: "msedge", ex: 0x200008, x: 6, y: 0, width: 1076, height: 566 }), win({ id: 2, owner: "Docker Desktop", x: 8, y: 1, width: 2818, height: 1799 })];
  assert.equal(pickWindow(list, SKIP).id, 1);
  assert.equal(pickWindow(list.map((w) => ({ ...w, fg: w.id === 1 })), SKIP).id, 1);
});

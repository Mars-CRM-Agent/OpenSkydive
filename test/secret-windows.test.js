// Password managers are painted out of the screen board's look before anything reads it (point/secret-windows.js).
// Every window and picture here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodePng, encodePng } from "../src/executor/native/png.js";
import { guardDarwin, guardWin32, guarded, isSecret, paintOver, secretRects, paintAside } from "../src/point/secret-windows.js";
import { lookText, takeLook } from "../src/point/look.js";
import { boardLook } from "../src/point/board-mark.js";
import { boardFirst } from "../src/point/board-run.js";

const display = { x: 0, y: 0, width: 800, height: 600 };
const win = (owner, x, y, width, height, more = {}) => ({ owner, x, y, width, height, layer: 0, alpha: 1, ...more });
const page = win("Preview", 0, 0, 800, 600), vault = win("1Password", 200, 100, 400, 300, { app: "com.1password.1password", title: "Bank login" });
// A picture that is red all over: any red left inside the vault is a leak.
const red = (w = 400, h = 300) => { const data = Buffer.alloc(w * h * 4); for (let i = 0; i < data.length; i += 4) { data[i] = 255; data[i + 3] = 255; } return encodePng({ width: w, height: h, data }); };
const at = (png, x, y) => { const p = decodePng(png), i = (Math.round(y / 2) * p.width + Math.round(x / 2)) * 4; return [...p.data.subarray(i, i + 3)]; };
const BLACK = [0, 0, 0], RED = [255, 0, 0];
const area = (rects) => rects.reduce((n, r) => n + r.width * r.height, 0);
const shot = (more = {}) => ({ display, dpi: 1, window: null, png: red(), ...more });

test("password managers are known by id, program and name; an unknown program counts as one", () => {
  for (const w of [vault, win("KeePassXC"), win("Bitwarden"), win("LastPass.exe"), win("Proton Pass"), { app: "com.apple.Passwords", owner: "密码" }, win("ApplicationFrameHost", 0, 0, 9, 9, { title: "Keeper" }), win("")]) assert.equal(isSecret(w), true, JSON.stringify(w));
  for (const w of [page, win("Google Chrome"), win("Terminal"), win("ApplicationFrameHost", 0, 0, 9, 9, { title: "Calculator" }), win("Window Server")]) assert.equal(isSecret(w), false, w.owner);
});

test("only what shows of a password manager is covered", () => {
  assert.equal(area(secretRects([vault, page], display)), 400 * 304, "in front: the whole window, rounded out to whole cells");
  assert.deepEqual(secretRects([page, vault], display), [], "fully behind an opaque window: nothing");
  const half = secretRects([win("Preview", 0, 0, 400, 600), vault], display);
  assert.ok(half.length && half.every((r) => r.x === 400 && r.width === 200), "half covered: the other half");
  assert.deepEqual(secretRects([page], display), []);
  assert.deepEqual(secretRects([win("1Password", 900, 0, 200, 200)], display), [], "on another display");
});

test("a rounded corner of the window in front hides nothing", () => {
  const same = win("Preview", 200, 100, 400, 300), left = secretRects([same, vault], display);
  assert.ok(left.length, "the four corners stay covered");
  assert.ok(left.every((r) => (r.x < 232 || r.x + r.width > 568) && (r.y < 132 || r.y + r.height > 368)));
});

test("a window that may be see-through hides nothing", () => {
  const whole = area(secretRects([vault], display));
  for (const over of [win("OpenSkydive", 0, 0, 800, 600), win("Preview", 0, 0, 800, 600, { alpha: 0.9 }), win("Shade", 0, 0, 800, 600, { layer: 25 }),
    win("overlay", 0, 0, 800, 600, { ex: 0x80000 }), win("overlay", 0, 0, 800, 600, { ex: 0x20 }), win("Ghostty", 0, 0, 800, 600), win("Preview", 0, 0, 800, 600, { cloak: 2 })]) {
    assert.equal(area(secretRects([over, vault], display)), whole, over.owner);
  }
});

test("a display left of the main one keeps its own coordinates", () => {
  const d = { x: -800, y: -100, width: 800, height: 600 };
  const rects = secretRects([win("1Password", -600, 0, 400, 300)], d), png = paintOver(red(), rects, d);
  assert.ok(rects.every((r) => r.x === -600));
  assert.deepEqual(at(png, 400, 250), BLACK);
  assert.deepEqual(at(png, 100, 250), RED);
});

test("macOS: the windows are listed before and after the capture and the vault comes out black, edge included", async () => {
  const order = [];
  const take = guardDarwin(async (o) => { order.push(`take ${o.width}`); return shot({ window: { ...vault } }); }, async () => { order.push("list"); return [vault, page]; });
  const r = await take({ width: 1600 });
  assert.deepEqual(order, ["list", "take 1600", "list"]);
  for (const [x, y] of [[200, 100], [400, 250], [598, 398]]) assert.deepEqual(at(r.png, x, y), BLACK);
  assert.deepEqual(at(r.png, 100, 50), RED);
  assert.equal(r.hidden, true);
  assert.equal(r.window.title, "", "a vault item's name is not told either");
});

test("Windows: both lists of the capture script are used, and window titles stay for other apps", async () => {
  const windows = [win("KeePassXC", 0, 0, 200, 200, { title: "db.kdbx" }), win("msedge", 0, 0, 800, 600, { title: "Paper" })];
  const r = await guardWin32(async () => shot({ windows, windowsAfter: windows }))({});
  assert.deepEqual(at(r.png, 100, 100), BLACK);
  assert.deepEqual(r.windows.map((w) => w.title), ["", "Paper"]);
  assert.deepEqual(r.windowsAfter.map((w) => w.title), ["", "Paper"], "the list after the capture goes on as well, its vault titles told as little");
});

test("without a password manager the picture is passed on untouched", async () => {
  const s = shot();
  const r = await guardDarwin(async () => s, async () => [page])({});
  assert.equal(r.png, s.png);
  assert.equal(r.hidden, false);
});

test("a vault that moved during the capture means a new capture, and no picture when it keeps moving", async () => {
  let n = 0;
  const moved = (x) => [{ ...vault, x }, page];
  const lists = [moved(0), moved(200), moved(200), moved(200)];
  const r = await guardDarwin(async () => { n++; return shot(); }, async () => lists.shift())({});
  assert.equal(n, 2);
  assert.deepEqual(at(r.png, 400, 250), BLACK);
  let x = 0;
  await assert.rejects(guardDarwin(async () => shot(), async () => moved((x += 40)))({}), /no picture was taken.*kept moving/);
});

test("no window list, an empty one or a failed painting: no picture, a clear error", async () => {
  await assert.rejects(guardDarwin(async () => shot(), async () => { throw new Error("denied"); })({}), /no picture was taken.*denied/);
  await assert.rejects(guardDarwin(async () => shot(), async () => [])({}), /no picture was taken.*empty/);
  await assert.rejects(guardWin32(async () => shot({ windows: [page] }))({}), /no picture was taken.*empty/);
  await assert.rejects(guardDarwin(async () => shot({ png: Buffer.from("not a png") }), async () => [vault])({}), /no picture was taken/);
});

const screen = guarded(async () => shot({ windows: [vault, page] }), { list: async (s) => ({ before: s.windows, after: s.windows }) });
const broken = guarded(async () => shot(), { list: async () => ({}) });
const same = async (png) => png;

test("the look's picture, its OCR and its text all come from the painted picture", async () => {
  const { readFileSync } = await import("node:fs");
  let read;
  const { look, image, text } = await takeLook({ take: screen, encode: same, ocr: (file) => { read = readFileSync(file); return []; } });
  await look.ocr;
  for (const png of [image, read]) assert.deepEqual(at(png, 400, 250), BLACK);
  assert.match(text, /password manager's window is painted black/);
  assert.doesNotMatch(lookText({ ...look, hidden: false }), /password manager/);
});

test("a point shot keeps only the painted picture, and no file and no older batch when hiding fails", async () => {
  const { existsSync, mkdtempSync, readFileSync, readdirSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { Points } = await import("../src/point/index.js");
  const { hiddenShoot } = await import("../src/point/shoot.js");
  const { withPointShots, pointLine } = await import("../src/point/context.js");
  const grab = async () => shot({ x: 400, y: 250, scale: 1 }), order = [];
  let move = 0;
  const windows = async () => [{ ...vault, x: vault.x + (move &&= move + 40) }, page];
  const draw = async (_args, at, paths) => { order.push("draw"); assert.equal(at.png, undefined); assert.ok(existsSync(paths.shot)); return { x: at.x, y: at.y, px: 0, py: 0, width: 1, height: 1, display: at.display }; };
  const points = new Points({ dir: mkdtempSync(join(tmpdir(), "osd-points-")), caption: true, forward: {} }, { shoot: hiddenShoot(guardDarwin(grab, windows, paintAside), draw), web: null });
  const first = await points.capture({ said: "这里", source: "click", early: true });
  order.push("ring"); await points.queue;
  assert.equal(first.early, true);
  assert.deepEqual(at(readFileSync(points.get(first.batch).marks[0].shot), 400, 250), BLACK);
  move = 1;
  points.store.close(); // the refused shot would start a batch of its own
  const kept = readdirSync(points.dir, { recursive: true }).sort();
  await assert.rejects(points.capture({ said: "那里", source: "click", early: true }), /no picture was taken/);
  assert.deepEqual(readdirSync(points.dir, { recursive: true }).sort(), kept, "no file and no folder for a refused shot");
  assert.equal(readdirSync(points.get(first.batch).dir).filter((f) => f.endsWith(".png")).length, 1);
  await assert.rejects(points.forward({}), /no picture was taken/);
  // The bar's take had one shot, and it failed: the older batch does not stand in for it.
  const c = await withPointShots(points, "把这个发给 QA", { point: { taken: 1 } });
  assert.equal(c.point.batch, undefined);
  assert.match(pointLine(c), /^\[Point shot not taken: no picture was taken, because password managers/);
  move = 0;
  await points.capture({ said: "再来", source: "click" });
  assert.equal(points.missed(), "");
});

test("mark_screen look and a board request's first look send no picture when hiding fails", async () => {
  const r = await boardLook({ take: broken });
  assert.equal(r.image, undefined);
  assert.match(r.text, /^error: could not see the screen: no picture was taken/);
  // boardFirst takes the platform's look; unit tests have none, so it must end in words, never in a picture.
  const pushed = [];
  await boardFirst({ id: "r", clearMs: 0, saidMessages: () => [{ role: "user", content: "做这张试卷" }], thread: { push: (m) => pushed.push(m) }, emit() {} });
  assert.equal(typeof pushed[0].content, "string");
  assert.match(pushed[0].content, /^error: could not see the screen/);
});

test("the picture a refused mark sends back, and the one taken beside a window's picture, are painted too", async () => {
  const { aim } = await import("../src/point/aim.js");
  const { noteWindow } = await import("../src/point/mark-run.js");
  const { markState } = await import("../src/point/mark-state.js");
  // No picture was seen in this run, so the box is a guess: nothing is drawn and the screen as it is goes back.
  const r = await aim({ items: [{ type: "rect", x: 300, y: 200, w: 60, h: 40 }] }, { picture: null, take: screen });
  assert.match(r.error, /not seen the screen/);
  assert.equal(r.look.hidden, true);
  assert.ok(r.image?.length, "made from look.png");
  assert.deepEqual(at(r.look.png, 400, 250), BLACK);
  const frames = [], frame = { x: 0, y: 0, width: 800, height: 600 };
  const run = { id: "w", context: {}, saidMessages: () => [{ role: "user", content: "在屏幕上圈出标题" }], rt: { engine: { x: { windowFrame: async () => frame } } }, take: async (o) => { frames.push(o.frame); return screen(o); } };
  await noteWindow(run, "Preview", null, "on-device OCR of a 800x600 frame");
  const look = await markState(run).picture.look;
  assert.deepEqual(frames, [frame]);
  assert.deepEqual(at(look.png, 400, 250), BLACK);
});

test("Windows: a look at one window captures its monitor, names that window and keeps both lists for the guard", async () => {
  const { writeFileSync } = await import("node:fs");
  const { lookWin32 } = await import("../src/point/look-win32.js");
  const w = (id, x, fg) => ({ id, owner: "msedge", title: id, x, y: 0, width: 800, height: 600, fg, shows: true, cloak: 0, ex: 0, cls: "Chrome", dpi: 96 });
  const windows = [w("front", 0, true), w("asked", -1500, false)], sent = [];
  const run = (_cmd, _args, o, done) => { const a = JSON.parse(o.env.OSD_LOOK_ARGS); sent.push(a.at); writeFileSync(a.out, red()); done(null, JSON.stringify({ display, dpi: 1, at: a.at, windows, windowsAfter: windows })); };
  // The caller's rectangle counts in the shadow border.
  const r = await lookWin32({ frame: { x: -1508, y: 0, width: 816, height: 608 } }, run);
  assert.deepEqual([sent[0], r.window.id, r.windowsAfter.length], [{ x: -1100, y: 304 }, "asked", 2]);
  assert.deepEqual([(await lookWin32({}, run)).window.id, sent[1]], ["front", null]);
  await lookWin32({ width: 0, at: { x: null, y: null } }, run);
  assert.deepEqual(sent[2], { x: null, y: null });
});

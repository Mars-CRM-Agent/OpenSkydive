// The picture of the main screen for a spoken task: black over password managers, or no picture (src/apps/screen-picture.js, desk.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { macPicture, screenPicture, takePicture, winPicture } from "../src/apps/screen-picture.js";
import { Desk, deskLine } from "../src/apps/desk.js";

const screen = { x: 0, y: 0, width: 1600, height: 1000, main: true };
const page = { owner: "Preview", app: "com.apple.Preview", x: 0, y: 0, width: 1600, height: 1000, layer: 0, alpha: 1 };
const vault = { owner: "Bitwarden", app: "com.bitwarden.desktop", title: "Bank", x: 400, y: 200, width: 400, height: 300, layer: 0, alpha: 1 };
const cam = (lists) => { const asked = []; let i = 0; return { asked, windows: async () => { const l = lists[Math.min(i++, lists.length - 1)]; if (l instanceof Error) throw l; return l; }, capture: async (_s, black, width) => { asked.push({ black, width }); return Buffer.from("jpeg"); } }; };

test("what shows of a password manager is sent to the capture as black areas", async () => {
  const c = cam([[vault, page]]), r = await takePicture(screen, c);
  assert.deepEqual([r.image.toString(), r.hidden, c.asked.length, c.asked[0].width], ["jpeg", true, 1, 1280]);
  assert.ok(c.asked[0].black.every((b) => b.x >= 392 && b.x + b.width <= 808));
  const none = cam([[page]]);
  assert.equal((await takePicture(screen, none)).hidden, false); assert.deepEqual(none.asked[0].black, []);
});

test("a window that opened during the capture: it is taken again, with that window black", async () => {
  const c = cam([[page], [vault, page]]), r = await takePicture(screen, c);
  assert.equal(c.asked.length, 2); assert.ok(r.hidden && c.asked[1].black.length);
});

test("no list, an empty list, a moving window or a failed capture: no picture", async () => {
  const moved = (x) => [{ ...vault, x }, page];
  for (const lists of [[new Error("denied")], [[]], [null], [moved(0), moved(100), moved(200), moved(300), moved(400)]]) {
    const r = await takePicture(screen, cam(lists)); assert.equal(r.image, null, JSON.stringify(lists)); assert.ok(r.why);
  }
  assert.equal((await takePicture(screen, { ...cam([[page]]), capture: async () => { throw new Error("no permission"); } })).image, null);
  assert.equal((await takePicture(screen, { ...cam([[page]]), capture: async () => Buffer.alloc(0) })).image, null);
});

test("each platform's capture gets the screen first, then the black areas, and answers in memory", async () => {
  const calls = [], jpeg = Buffer.from("x").toString("base64");
  const m = macPicture({ call: async (op, a) => { calls.push([op, a]); return { jpeg }; } });
  assert.equal((await m.capture(screen, [{ x: 1, y: 2, width: 3, height: 4 }], 1280)).toString(), "x");
  assert.deepEqual(calls[0], ["display", { display: [0, 0, 1600, 1000], black: [[1, 2, 3, 4]], max_width: 1280, quality: 0.7 }]);
  const lines = [], ops = [], w = winPicture({ call: async (op, a) => { ops.push([op, a]); return { jpeg }; } }, { ask: async (q) => { lines.push(q); return { windows: [page] }; } });
  assert.deepEqual(await w.windows(), [page]); await w.capture(screen, [], 1280);
  assert.ok(lines.length === 2 && lines.every((q) => q === "windows"));
  assert.equal(ops[0][0], "display");
  assert.deepEqual(ops[0][1].display, [0, 0, 1600, 1000]);
  assert.equal(screenPicture({}, "darwin"), null, "the chatgpt executor has no helper of ours");
});

test("the desk takes a picture only when asked, and names a password manager without its title", async () => {
  const c = cam([[page]]), d = new Desk({ os: "darwin", picture: c, front: async () => null, read: async () => ({ front: { id: page.app, name: "Preview" }, screens: [screen], windows: [{ ...page, name: "Preview", title: "Paper" }, { ...vault, name: "Bitwarden" }] }) });
  const typed = await d.look(); assert.equal(typed.picture, undefined); assert.equal(c.asked.length, 0);
  const said = await d.look({ picture: true }); assert.ok((await said.picture).image); assert.equal(c.asked.length, 1);
  assert.match(deskLine({ front: { id: vault.app, name: "Bitwarden" }, screens: [screen], windows: [{ ...vault, name: "Bitwarden" }] }), /a password manager; its content is hidden/);
  assert.doesNotMatch(typed.line, /Bank/);
});

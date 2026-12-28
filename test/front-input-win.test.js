// The Windows foreground route (front-input-win.js) over a fake driver: no PowerShell runs.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { canFront } from "../src/frontplan.js";
import { FrontDriver, asciiJson, imageNames, winFrontSession } from "../src/executor/front-input-win.js";
import { FRONT_PS } from "../src/executor/front-ps-win.js";
import { parseKeyWin } from "../src/executor/keyname-win.js";

const WIN = { id: 4242, x: 100, y: 50, width: 800, height: 600 };

// A driver that answers by op; `on` overrides an op. Records every request.
function fakeDriver(on = {}) {
  const calls = [];
  const base = {
    front: () => ({ hwnd: 7, pid: 70 }),
    point: () => ({ x: 5, y: 6 }),
    move: () => ({}),
    raise: (q) => ({ frame: q.hwnd === WIN.id ? { ...WIN, hwnd: WIN.id, pid: 99 } : { x: 0, y: 0, width: 10, height: 10 } }),
    still: () => ({ frame: { ...WIN } }),
    title: () => ({ alive: true, title: "File Transfer" }),
    click: () => ({ result: "clicked" }),
    keys: () => ({ result: "pressed" }),
    paste: () => ({ result: "pasted" }),
  };
  return {
    calls,
    closed: false,
    async call(q) { calls.push(q); const r = (on[q.op] ?? base[q.op])(q); if (r instanceof Error) throw r; return { ok: true, ...r }; },
    close() { this.closed = true; },
  };
}

test("key specs map to the helper's virtual keys", () => {
  assert.deepEqual(parseKeyWin("Return"), { vk: 0x0d, ext: false, mods: [] });
  assert.deepEqual(parseKeyWin("cmd+v"), { vk: 0x56, ext: false, mods: [0x11] });
  assert.deepEqual(parseKeyWin("ctrl+shift+Tab"), { vk: 0x09, ext: false, mods: [0x11, 0x10] });
  assert.deepEqual(parseKeyWin("ctrl++"), { ch: "+", mods: [0x11] });
  assert.deepEqual(parseKeyWin("comma"), { ch: ",", mods: [] });
  assert.deepEqual(parseKeyWin("Down"), { vk: 0x28, ext: true, mods: [] });
  assert.deepEqual(parseKeyWin("F12"), { vk: 0x7b, ext: false, mods: [] });
  assert.deepEqual(parseKeyWin("win"), { vk: 0x5b, ext: true, mods: [] });
  assert.throws(() => parseKeyWin("hyper+a"), /unknown modifier/);
  assert.throws(() => parseKeyWin("nosuchkey"), /unknown key/);
});

test("requests go out as ASCII JSON that decodes to the same text", () => {
  const line = asciiJson({ op: "paste", text: "你好 ✓" });
  assert.match(line, /^[\x20-\x7e]+$/);
  assert.equal(JSON.parse(line).text, "你好 ✓");
});

test("the driver script checks the foreground before every event and keeps the pasted text out of clipboard history", () => {
  assert.match(FRONT_PS, /foreach \(uint f in new uint\[\] \{ 0, 0x0002, 0x0004 \}\) \{ Must\(h\);/);
  assert.match(FRONT_PS, /CanIncludeInClipboardHistory/);
  assert.match(FRONT_PS, /SendInput\(1, new IN\[\] \{ i \}, Marshal\.SizeOf\(typeof\(IN\)\)\) != 1\) throw/);
  assert.doesNotMatch(FRONT_PS, /\$\{/); // no JS template slot left unfilled
});

test("a session raises the window, clicks in its frame, pastes text, presses keys and gives everything back", async () => {
  const d = fakeDriver();
  const s = await winFrontSession("WeChat", { size: { width: 400, height: 300 }, window: WIN, driver: d });
  await s.click([200, 150]);
  await s.type("你好");
  await s.key("Return");
  await s.end();
  const ops = d.calls.map((c) => c.op);
  assert.deepEqual(ops.slice(0, 3), ["front", "point", "raise"]);
  assert.deepEqual(d.calls.find((c) => c.op === "click"), { op: "click", hwnd: WIN.id, x: 500, y: 350 });
  assert.deepEqual(d.calls.find((c) => c.op === "paste"), { op: "paste", hwnd: WIN.id, text: "你好" });
  assert.deepEqual(d.calls.find((c) => c.op === "keys").keys, [{ vk: 0x0d, ext: false, mods: [] }]);
  assert.equal(ops.filter((o) => o === "still").length, 3); // checked before each input
  assert.deepEqual(d.calls.at(-2), { op: "move", x: 5, y: 6 });
  assert.deepEqual(d.calls.at(-1), { op: "raise", hwnd: 7 });
  assert.equal(s.restored, true);
  assert.equal(d.closed, true);
});

test("losing the front or a covered point keeps front-input.js's words", async () => {
  const d = fakeDriver({ click: () => new Error("covered"), keys: () => new Error("front-lost:explorer:") });
  const s = await winFrontSession("WeChat", { size: { width: 800, height: 600 }, window: WIN, driver: d });
  await assert.rejects(s.click([10, 10]), /another window covers it/);
  await assert.rejects(s.key("Return"), /another app \(explorer\) took the front/);
  await s.end();
});

test("a window of another shape than the last screenshot is refused before any input", async () => {
  const d = fakeDriver();
  await assert.rejects(winFrontSession("WeChat", { size: { width: 300, height: 300 }, window: WIN, driver: d }), /not the one the last screenshot shows/);
  assert.equal(d.calls.some((c) => ["click", "keys", "paste"].includes(c.op)), false);
  assert.equal(d.closed, true);
});

test("restored is false when the previous front window could not be brought back", async () => {
  const d = fakeDriver({ raise: (q) => ({ frame: q.hwnd === WIN.id ? { ...WIN, pid: 99 } : null }) });
  const s = await winFrontSession("WeChat", { size: { width: 800, height: 600 }, window: WIN, driver: d });
  await s.end();
  assert.equal(s.restored, false);
});

test("a titled session checks the title before every input", async () => {
  let title = "File Transfer";
  const d = fakeDriver({ title: () => ({ alive: true, title }) });
  const s = await winFrontSession("WeChat", { window: WIN, title: "File Transfer", driver: d });
  await s.type("hi");
  title = "Someone else";
  await assert.rejects(s.key("Return"), /no longer titled "File Transfer"; nothing more was sent/);
  assert.equal(d.calls.filter((c) => c.op === "keys").length, 0);
  await s.end();
});

test("canFront covers the native helper on Windows; WeChat goes by its image names", () => {
  const x = { windows: new Map(), lastSize() {}, windowFrame() {} };
  assert.equal(canFront(x, "win32"), true);
  assert.equal(canFront(x, "darwin"), true);
  assert.equal(canFront(x, "linux"), false);
  assert.deepEqual(imageNames("微信"), ["Weixin", "WeChat"]);
  assert.deepEqual(imageNames("C:\\Apps\\Notepad.exe"), ["Notepad"]);
});

// A child process whose stdout answers each stdin line through `reply`.
function fakeChild(reply) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdout.setEncoding = () => {};
  child.stderr = new EventEmitter();
  child.lines = [];
  child.stdin = { write: (l) => { child.lines.push(l); setImmediate(() => child.stdout.emit("data", reply(JSON.parse(l)))); }, end() {} };
  child.kill = () => {};
  return child;
}

test("the driver matches answers to requests in order and fails pending calls when the process exits", async () => {
  const child = fakeChild((q) => (q.op === "front" ? 'noise\r\n{"ok":true,"hwnd":1}\r\n' : '{"ok":false,"error":"front-lost:x:"}\n'));
  const d = new FrontDriver({ spawn: (cmd, args) => { assert.equal(cmd, "powershell.exe"); assert.ok(args.includes("-Sta")); return child; } });
  assert.equal((await d.call({ op: "front" })).hwnd, 1);
  await assert.rejects(d.call({ op: "keys", text: "é" }), /front-lost:x:/);
  assert.match(child.lines[1], /\\u00e9/);
  const silent = fakeChild(() => "");
  const d2 = new FrontDriver({ spawn: () => silent });
  const pending = d2.call({ op: "front" });
  silent.emit("exit", 1);
  await assert.rejects(pending, /foreground driver exited/);
  d.close();
  d2.close();
});

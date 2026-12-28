import { test } from "node:test";
import assert from "node:assert/strict";
import { FrontSessionWin, parseKeyWin, WinFrontDriver } from "../src/executor/front-session-win.js";
import { CS, PS } from "../src/executor/front-session-win-ps.js";
import { imageNames } from "../src/wintitles-win.js";

test("key specs map to virtual-key codes, with cmd and super as Ctrl and extended keys marked", () => {
  assert.deepEqual(parseKeyWin("Return"), [0x0d, 0, 0]);
  assert.deepEqual(parseKeyWin("cmd+a"), [0x41, 0, 0, 0x11]);
  assert.deepEqual(parseKeyWin("ctrl+shift+Tab"), [0x09, 0, 0, 0x11, 0x10]);
  assert.deepEqual(parseKeyWin("A"), [0x41, 0, 0, 0x10]);
  assert.deepEqual(parseKeyWin("Down"), [0x28, 1, 0]);
  assert.deepEqual(parseKeyWin("?"), [0, 0, 63]); // the layout decides the key and Shift
  assert.deepEqual(parseKeyWin("alt+F4"), [0x73, 0, 0, 0x12]);
  assert.throws(() => parseKeyWin("hyper+x"), /unknown modifier/);
  assert.throws(() => parseKeyWin("你"), /unknown key/);
});

const FRAME = { x: 100, y: 50, width: 1200, height: 900, pid: 777, id: 4242 };

// A fake driver: answers like the PowerShell process and records each call.
function driver({ up = true, fail = {} } = {}) {
  const log = [];
  return {
    log,
    closed: false,
    close() { this.closed = true; log.push(["close"]); },
    async call(op, args = {}) {
      log.push([op, args]);
      if (fail[op]) throw new Error(fail[op]);
      if (op === "front") return { hwnd: 11, pid: 5 };
      if (op === "cursor") return { x: 5, y: 6 };
      if (op === "raise") return args.hwnd === FRAME.id ? { raised: true, frame: FRAME } : { raised: true, frame: { ...FRAME, id: args.hwnd } };
      if (op === "still") return up ? { up: true, frame: FRAME } : { up: false };
      return { ok: true };
    },
  };
}

const posted = (log) => log.filter((l) => ["click", "keys", "paste"].includes(l[0]));

test("clicks land at screen pixels of the window in front, text is pasted, keys go out, all for its pid; then the cursor and the front come back", async () => {
  const d = driver();
  const s = await new FrontSessionWin("WeChat", { size: { width: 600, height: 450 }, window: { id: 4242 }, driver: d }).start();
  await s.click([300, 100]);
  await s.type("文件传输助手");
  await s.key("Return");
  await s.end();
  assert.deepEqual(posted(d.log), [
    ["click", { pid: 777, x: 700, y: 250 }],
    ["paste", { pid: 777, text64: Buffer.from("文件传输助手").toString("base64") }],
    ["keys", { pid: 777, keys: [[0x0d, 0, 0]] }],
  ]);
  assert.deepEqual(d.log.slice(-3), [["move", { x: 5, y: 6 }], ["raise", { hwnd: 11 }], ["close"]]);
});

test("a window of another shape than the screenshot sends nothing, and the session still gives everything back", async () => {
  const d = driver();
  await assert.rejects(new FrontSessionWin("WeChat", { size: { width: 1000, height: 1000 }, window: { id: 4242 }, driver: d }).start(), /not the one the last screenshot shows/);
  assert.equal(posted(d.log).length, 0);
  assert.deepEqual(d.log.slice(-3), [["move", { x: 5, y: 6 }], ["raise", { hwnd: 11 }], ["close"]]);
});

test("no window id: the app does not come forward and nothing is sent", async () => {
  const d = driver();
  await assert.rejects(new FrontSessionWin("WeChat", { size: { width: 600, height: 450 }, window: null, driver: d }).start(), /did not come to the front/);
  assert.equal(posted(d.log).length, 0);
  assert.ok(d.closed);
});

test("losing the front brings the window back, and gives up after three tries", async () => {
  const d = driver({ up: false });
  const s = await new FrontSessionWin("WeChat", { size: { width: 600, height: 450 }, window: { id: 4242 }, driver: d }).start();
  await s.key("Return");
  assert.equal(d.log.filter((l) => l[0] === "raise").length, 2);
  for (let i = 0; i < 3; i++) await s.key("Return").catch(() => {});
  await assert.rejects(s.key("Return"), /kept losing the front/);
});

test("a front-lost or covered refusal from the process reads as nothing sent", async () => {
  let d = driver({ fail: { keys: "front-lost:explorer:" } });
  let s = await new FrontSessionWin("WeChat", { size: { width: 600, height: 450 }, window: { id: 4242 }, driver: d }).start();
  await assert.rejects(s.key("Return"), /another app \(explorer\) took the front before the key Return; it was not sent/);
  d = driver({ fail: { click: "covered" } });
  s = await new FrontSessionWin("WeChat", { size: { width: 600, height: 450 }, window: { id: 4242 }, driver: d }).start();
  await assert.rejects(s.click([1, 1]), /another window covers it/);
});

test("an app that was in front already is not raised again at the end", async () => {
  const d = driver();
  d.call = ((orig) => async (op, args) => (op === "front" ? { hwnd: 4242, pid: 777 } : orig.call(d, op, args)))(d.call);
  const s = await new FrontSessionWin("WeChat", { size: { width: 600, height: 450 }, window: { id: 4242 }, driver: d }).start();
  await s.end();
  assert.equal(d.log.filter((l) => l[0] === "raise").length, 1);
});

test("the PowerShell process gets one JSON line per call and its replies resolve in order", async () => {
  const { EventEmitter } = await import("node:events");
  const written = [];
  let child;
  const spawnFn = (cmd, args) => {
    child = new EventEmitter();
    child.cmd = cmd; child.args = args;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = {
      write: (l) => { written.push(JSON.parse(l)); setImmediate(() => child.stdout.emit("data", `{"ok":true,"hwnd":9,"pid":3}\r\n`)); },
      end: (l) => { written.push(JSON.parse(l)); setImmediate(() => { child.exitCode = 0; child.emit("exit", 0); }); },
    };
    child.kill = () => {};
    setImmediate(() => child.stdout.emit("data", "noise\r\n{\"ok\":true,\"ready\":true}\r\n"));
    return child;
  };
  const d = new WinFrontDriver({ spawnFn });
  assert.deepEqual(await d.call("front"), { ok: true, hwnd: 9, pid: 3 });
  assert.equal(child.cmd, "powershell.exe");
  assert.ok(child.args.includes("-Sta")); // the clipboard needs a single-threaded apartment
  d.close();
  assert.deepEqual(written, [{ op: "front" }, { op: "quit" }]);
  await new Promise((r) => setImmediate(r));
  await assert.rejects(d.call("front"), /ended/);
});

test("the script checks the front before each input and keeps the pasted text out of clipboard history", () => {
  assert.match(CS, /static void Must\(uint pid\)/);
  assert.equal((CS.match(/Must\(pid\)/g) ?? []).length, 2); // click (each event) and keys (each press); paste goes through Keys
  assert.match(CS, /throw new Exception\("covered"\)/);
  assert.match(CS, /ExcludeClipboardContentFromMonitorProcessing/);
  assert.match(PS, /SetProcessDpiAwarenessContext/);
});

test("WeChat on Windows is Weixin.exe (4.x) or WeChat.exe (3.x); other apps go by image name", () => {
  assert.deepEqual(imageNames("WeChat"), ["Weixin", "WeChat"]);
  assert.deepEqual(imageNames("C:\\Program Files\\Tencent\\Weixin\\Weixin.exe"), ["Weixin", "WeChat"]);
  assert.deepEqual(imageNames("notepad.exe"), ["notepad"]);
});

test("input Windows refuses (UIPI) reads as not sent, and a front window that cannot come back is reported", async () => {
  const d = driver({ fail: { keys: "input-refused" } });
  d.call = ((orig) => async (op, args) => (op === "raise" && args.hwnd === 11 ? { raised: false } : orig.call(d, op, args)))(d.call);
  const s = await new FrontSessionWin("WeChat", { size: { width: 600, height: 450 }, window: { id: 4242 }, driver: d }).start();
  await assert.rejects(s.key("Return"), /Windows refused the input for the key Return.*it was not sent/);
  await s.end();
  assert.equal(s.restored, false);
});

test("the act result names what came back, and what could not", async () => {
  const { restoredWords } = await import("../src/frontplan.js");
  assert.equal(restoredWords({}), "the previous front app, the pointer and the clipboard were restored");
  assert.equal(restoredWords({ restored: false }), "the pointer and the clipboard were restored, but the previous front app could not be brought back");
  assert.equal(restoredWords({ clipboardRestored: false }), "the previous front app and the pointer were restored, but the clipboard could not be brought back");
  const d = driver();
  d.call = ((orig) => async (op, args) => (op === "paste" ? { ok: true, result: "pasted; clipboard not restored" } : orig.call(d, op, args)))(d.call);
  const s = await new FrontSessionWin("WeChat", { size: { width: 600, height: 450 }, window: { id: 4242 }, driver: d }).start();
  await s.type("hi");
  assert.equal(s.clipboardRestored, false);
  const b = driver({ fail: { paste: "clipboard-busy:read (held by RogClip)" } });
  const s2 = await new FrontSessionWin("WeChat", { size: { width: 600, height: 450 }, window: { id: 4242 }, driver: b }).start();
  await assert.rejects(s2.type("hi"), /the clipboard stayed busy \(held by RogClip\), so the text was not sent/);
});

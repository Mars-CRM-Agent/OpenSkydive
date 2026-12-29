import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { drawFrontWin } from "../src/executor/pen-win.js";
import { NativeExecutor } from "../src/executor/native.js";
import { win32 } from "../src/platform/win32.js";
import { Runtime } from "../src/tools.js";

const WINDOW = { id: 4242, x: 100, y: 50, width: 1200, height: 800 };
const SIZE = { width: 1200, height: 800 };

// A fake execFile: records the call and the job file, answers with `out`.
const fake = (out, seen) => (cmd, args, opts, cb) => {
  const file = args.at(-1);
  seen.push({ cmd, args, script: readFileSync(args.at(-2), "utf8"), job: JSON.parse(readFileSync(file, "utf8")), file });
  setImmediate(() => cb(null, out, ""));
  return { kill() {} };
};

test("pen-win draws in one PowerShell process from a job file with the window, the frame size and rounded lines", async () => {
  const seen = [];
  const r = await drawFrontWin("mspaint.exe", [[[10.4, 20.6], [30, 40]]], { size: SIZE, window: WINDOW, run: fake('noise\n{"segments":1,"total":1,"where":"window 4242"}\n', seen) });
  assert.deepEqual(r, { segments: 1, where: "window 4242" });
  const s = seen[0];
  assert.equal(s.cmd, "powershell.exe");
  assert.ok(s.args.includes("-File"));
  const { stop, ...job } = s.job;
  assert.deepEqual(job, { hwnd: 4242, size: SIZE, lines: [[[10, 21], [30, 40]]] });
  assert.ok(stop.startsWith(s.file.slice(0, -"job.json".length)));
  assert.ok(s.script.startsWith("﻿"));
  assert.match(s.script, /SendInput/);
  assert.match(s.script, /SetCursorPos\(\$c\.X, \$c\.Y\)/); // the cursor comes back
  assert.ok(!existsSync(s.file)); // the job's temp folder is removed
});

// The fixed waits of one stroke: every Thread.Sleep in OsdPen.Line except the one between moves.
function strokePauses(script) {
  const body = script.slice(script.indexOf("public static int Line("), script.indexOf("\n  }\n}"));
  const moves = body.match(/for \(int j[^\n]*/)[0];
  return [...body.replace(moves, "").matchAll(/Thread\.Sleep\((\d+)\)/g)].map((m) => Number(m[1]));
}

test("pen-win waits only as long as Paint needs around each stroke (#240)", async () => {
  const seen = [];
  await drawFrontWin("mspaint.exe", [[[1, 1], [2, 2]]], { size: SIZE, window: WINDOW, run: fake('{"segments":1,"total":1}', seen) });
  const pauses = strokePauses(seen[0].script);
  assert.equal(pauses.length, 3); // before pen down, after it, after pen up
  const total = pauses.reduce((a, b) => a + b, 0);
  assert.ok(total <= 10, `fixed pauses per stroke ${pauses.join("+")} = ${total} ms (was 200 ms in #240)`);
});

// A drawing process that runs until it sees the stop file (or, deaf to it, until killed).
const drawing = (seen, { deaf = false } = {}) => (cmd, args, opts, cb) => {
  const job = JSON.parse(readFileSync(args.at(-1), "utf8"));
  const run = { mode: job.mode, killed: false, stopped: false };
  seen.push(run);
  if (job.mode === "release") { setImmediate(() => cb(null, '{"released":true}', "")); return { kill() {} }; }
  const poll = setInterval(() => {
    if (deaf || !existsSync(job.stop)) return;
    clearInterval(poll);
    run.stopped = true;
    cb(null, '{"error":"interrupted","segments":1,"total":9}', "");
  }, 2);
  return { kill() { clearInterval(poll); run.killed = true; cb(new Error("killed"), "", ""); } };
};

test("pen-win interrupts a drawing through the stop file, so the script releases the button itself", async () => {
  const seen = [];
  const ctl = new AbortController();
  const p = drawFrontWin("mspaint.exe", [[[1, 1], [2, 2]]], { size: SIZE, window: WINDOW, signal: ctl.signal, run: drawing(seen) });
  ctl.abort(new Error("steered"));
  await assert.rejects(p, /steered/);
  assert.deepEqual(seen, [{ mode: undefined, killed: false, stopped: true }]);
});

test("pen-win kills a drawing that ignores the stop and then releases the button", async () => {
  const seen = [];
  const ctl = new AbortController();
  ctl.abort(new Error("stopped")); // aborted before the process started
  await assert.rejects(drawFrontWin("mspaint.exe", [[[1, 1], [2, 2]]], { size: SIZE, window: WINDOW, signal: ctl.signal, graceMs: 20, run: drawing(seen, { deaf: true }) }), /stopped/);
  assert.deepEqual(seen.map((r) => [r.mode, r.killed]), [[undefined, true], ["release", false]]);
});

test("pen-win reports the script's refusal and a partial drawing", async () => {
  await assert.rejects(drawFrontWin("mspaint.exe", [[[1, 1], [2, 2]]], { size: SIZE, window: WINDOW, run: fake('{"error":"nothing drawn: point 1,1 is not on the app\'s window","segments":0,"total":1}', []) }),
    /nothing drawn: point 1,1 is not on the app's window$/);
  await assert.rejects(drawFrontWin("mspaint.exe", [[[1, 1], [2, 2]]], { size: SIZE, window: WINDOW, run: fake('{"error":"the window lost the front","segments":3,"total":9}', []) }),
    /lost the front \(3 of 9 segment\(s\) drawn\)/);
  await assert.rejects(drawFrontWin("mspaint.exe", [[[1, 1], [2, 2]]], { size: SIZE, window: {} }), /no window of mspaint\.exe/);
});

test("on Windows the native executor draws with pen-win in the window of the last frame", async () => {
  assert.equal(win32.draw, true);
  const calls = [];
  const x = new NativeExecutor({}, () => {}, {
    draw: true,
    pen: async (app, lines, o) => { calls.push({ app, lines, ...o }); return { segments: 1, where: "w" }; },
    client: { connected: false, call: async () => ({}) },
  });
  x.sizes.set("mspaint.exe", SIZE);
  x.windows.set("mspaint.exe", WINDOW);
  assert.deepEqual(await x.drawFront("mspaint.exe", [[[1, 1], [2, 2]]]), { segments: 1, where: "w" });
  assert.deepEqual(calls[0].window, WINDOW);
  assert.deepEqual(calls[0].size, SIZE);
});

test("on Windows open_app front: true raises the app's own window by the helper's window id", async () => {
  const raised = [];
  const x = new NativeExecutor({}, () => {}, {
    raiseWin: async (hwnd) => { raised.push(hwnd); return true; },
    client: { connected: true, call: async (op, args) => (op === "window" ? { x: 0, y: 0, width: 10, height: 10, windowId: 77, app: args.app } : {}) },
  });
  assert.equal(await x.raise("mspaint.exe"), true);
  assert.deepEqual(raised, [77]);
});

test("on Windows an app name the helper cannot launch is found in the Start menu and asked again", async () => {
  const sent = [];
  const x = new NativeExecutor({}, () => {}, {
    findApp: async (name) => (name === "剪映" ? "C:\\Apps\\JianyingPro.exe" : null),
    client: { connected: true, call: async (op, args) => { sent.push(args.app); if (args.app === "剪映") throw new Error("not-found: no running app or program named 剪映"); return { text: "Window: ok" }; } },
  });
  assert.equal(await x.ax("剪映"), "Window: ok");
  assert.equal(await x.ax("剪映"), "Window: ok"); // remembered: no second miss
  assert.deepEqual(sent, ["剪映", "C:\\Apps\\JianyingPro.exe", "JianyingPro.exe"]);
});

test("on Windows a remembered image that is not running sends the name back to the Start menu; a launcher's elevated moment is waited out", async () => {
  const sent = [];
  let running = false;
  let launches = 0;
  const x = new NativeExecutor({}, () => {}, {
    findApp: async (name) => (name === "剪映" ? "C:\\Apps\\JianyingPro.exe" : null),
    client: { connected: true, call: async (op, args) => {
      sent.push(args.app);
      if (args.app === "C:\\Apps\\JianyingPro.exe") { launches++; running = true; throw new Error("permission: elevated (jianyingpro.exe)"); }
      if (!running || args.app === "剪映") throw new Error(`not-found: no running app or program named ${args.app}`);
      return { text: "Window: ok" };
    } },
  });
  x.settleMs = 1;
  x.found.set("剪映", "JianyingPro.exe"); // remembered from an earlier launch; the app has quit since
  assert.equal(await x.ax("剪映"), "Window: ok");
  assert.equal(launches, 1);
  assert.deepEqual(sent, ["JianyingPro.exe", "C:\\Apps\\JianyingPro.exe", "JianyingPro.exe"]);
});

test("an app's screenshots keep the max_width last asked for it", () => {
  const keep = Runtime.prototype.keepWidth;
  const rt = {};
  assert.deepEqual(keep.call(rt, "act", { app: "mspaint.exe", steps: [] }), { app: "mspaint.exe", steps: [] });
  keep.call(rt, "observe", { app: "mspaint.exe", screenshot: true, max_width: 1000 });
  assert.equal(keep.call(rt, "act", { app: "mspaint.exe", steps: [] }).max_width, 1000);
  assert.equal(keep.call(rt, "observe", { app: "剪映" }).max_width, undefined);
  assert.equal(keep.call(rt, "act", { app: "mspaint.exe", max_width: 1280 }).max_width, 1280);
  assert.equal(keep.call(rt, "observe", { app: "mspaint.exe" }).max_width, 1280);
});

// Window binding (#195 follow-up): with File Explorer windows in several explorer.exe processes,
// `explorer.exe` named whichever process came first, so keys could land in another folder window.
// The helper now reports the window it used (`bound`); later ops on that app carry it (`bind`), and
// a bound window that closed is never swapped for another one by an action.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeExecutor } from "../src/executor/native.js";
import { fakeHelper, socketPath, PNG } from "./native-fake.js";

const make = (path) => new NativeExecutor({ socket: path, timeoutMs: 2000, launchWaitMs: 2000 }, () => {}, { verify: null, cdp: null });
const gone = (id) => { throw new Error(`not-found: bound window ${id} of explorer.exe is gone`); };

test("ops on an app carry the window its last read used", async () => {
  const path = socketPath();
  const h = await fakeHelper(path, {
    ax: () => ({ text: "Window: \"Sorted\"", bound: { window: 7001, pid: 40 } }),
    frame: () => ({ png: PNG.toString("base64"), width: 1, height: 1, window: { id: 7001 }, bound: { window: 7001, pid: 40 } }),
  });
  const x = make(path);
  try {
    await x.ax("explorer.exe");
    assert.equal(h.seen.at(-1).bind, undefined);
    await x.key("explorer.exe", "f2");
    assert.deepEqual(h.seen.at(-1).bind, { window: 7001, pid: 40 });
    await x.type("explorer.exe", "a.doc");
    assert.deepEqual(h.seen.at(-1).bind, { window: 7001, pid: 40 });
    await x.frame("explorer.exe");
    assert.deepEqual(h.seen.at(-1).bind, { window: 7001, pid: 40 });
    await x.ax("notepad.exe");
    assert.equal(h.seen.at(-1).bind, undefined, "another app has its own binding");
  } finally { await x.close(); await h.close(); }
});

test("an action on a bound window that closed fails instead of going to another window", async () => {
  const path = socketPath();
  let closed = false;
  const h = await fakeHelper(path, {
    ax: (r) => (closed && r.bind ? gone(r.bind.window) : { text: "x", bound: { window: closed ? 7002 : 7001, pid: 40 } }),
    key: (r) => (closed && r.bind?.window === 7001 ? gone(7001) : {}),
  });
  const x = make(path);
  try {
    await x.ax("explorer.exe");
    closed = true;
    await assert.rejects(x.key("explorer.exe", "ctrl+v"), /bound window 7001 .* is gone/);
    assert.equal(h.ops().filter((o) => o === "key").length, 1, "the key is not sent again without the binding");
    // The next read looks again and binds the window it finds; actions then go there.
    await x.ax("explorer.exe");
    assert.equal(h.seen.at(-1).bind, undefined);
    await x.key("explorer.exe", "ctrl+v");
    assert.deepEqual(h.seen.at(-1).bind, { window: 7002, pid: 40 });
  } finally { await x.close(); await h.close(); }
});

test("a read whose bound window closed looks again once; quit and unbind drop the binding", async () => {
  const path = socketPath();
  let closed = false;
  const h = await fakeHelper(path, {
    ax: (r) => (closed && r.bind?.window === 7001 ? gone(7001) : { text: "x", bound: { window: closed ? 7003 : 7001, pid: 40 } }),
    quit: () => ({ state: "quit" }),
    pid: () => ({ pid: 0 }),
  });
  const x = make(path);
  try {
    await x.ax("explorer.exe");
    closed = true;
    assert.equal(await x.ax("explorer.exe"), "x");
    assert.deepEqual(h.seen.slice(-2).map((r) => r.bind?.window), [7001, undefined]);
    x.unbind("explorer.exe");
    await x.key("explorer.exe", "f5");
    assert.equal(h.seen.at(-1).bind, undefined);
  } finally { await x.close(); await h.close(); }
});

test("a helper that names no window (macOS, an older Windows helper) gets no binding", async () => {
  const path = socketPath();
  const h = await fakeHelper(path, { frame: () => ({ png: PNG.toString("base64"), width: 1, height: 1, window: { id: 9 }, bound: 9 }) });
  const x = make(path);
  try {
    await x.ax("Finder");
    await x.frame("Finder");
    await x.key("Finder", "cmd+n");
    assert.ok(h.seen.every((r) => r.bind === undefined));
  } finally { await x.close(); await h.close(); }
});

// #224: a helper that exits right after launch (a second instance that lost the native.lock race,
// a socket it could not bind, a crash) fails the call at once with the reason, instead of a
// 15 s socket timeout; a helper for a non-default socket gets its own lock beside that socket.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { NativeExecutor } from "../src/executor/native.js";
import { helperStatus } from "../src/executor/native/launch-status.js";
import { darwin } from "../src/platform/darwin.js";
import { lockHolder } from "../src/platform/darwin-helper.js";
import { fakeHelper, socketPath } from "./native-fake.js";

const make = (path, opts = {}, deps = {}) => new NativeExecutor({ socket: path, timeoutMs: 2000, launchWaitMs: 5000, ...opts }, () => {}, { verify: null, findHelper: () => "/X.app", ...deps });
const exitedWith = (r, ms = 20) => async () => ({ pid: 4242, exited: new Promise((ok) => setTimeout(() => ok(r), ms)) });

test("a helper that exits with an error before opening its socket fails the call at once", async () => {
  const x = make(socketPath(), {}, { launchHelper: exitedWith({ code: 1, signal: null, detail: "OSDNative failed to start: bind" }) });
  const t0 = Date.now();
  await assert.rejects(x.ax("A"), /native helper exited \(code 1\) before opening .*: OSDNative failed to start: bind/);
  // Well before launchWaitMs (5 s); a loaded host took 1.9 s.
  assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms`);
  assert.match(helperStatus().error, /exited \(code 1\)/);
});

test("a helper killed by a signal names the signal", async () => {
  const x = make(socketPath(), {}, { launchHelper: exitedWith({ code: null, signal: "SIGKILL" }) });
  await assert.rejects(x.ax("A"), /native helper exited \(signal SIGKILL\) before opening/);
});

test("a clean exit (another instance holds the lock) waits a moment for that instance, then names it", async () => {
  const x = make(socketPath(), {}, { launchHelper: exitedWith({ code: 0, signal: null, detail: "pid 777 holds native.lock" }) });
  const t0 = Date.now();
  await assert.rejects(x.ax("A"), /native helper exited \(code 0\) before opening .*: pid 777 holds native\.lock/);
  assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0} ms`);
});

test("a clean exit while the lock holder opens the socket still connects", async () => {
  const path = socketPath();
  let h;
  const x = make(path, {}, {
    launchHelper: async () => { setTimeout(async () => { h = await fakeHelper(path); }, 300); return { pid: 1, exited: Promise.resolve({ code: 0, signal: null }) }; },
  });
  try {
    assert.match(await x.ax("A"), /Calculator/);
    assert.equal(helperStatus(), null, "a later success clears the failure");
  } finally {
    await x.close();
    await h?.close();
  }
});

test("a launch failure while the host app is gone says to reopen OpenSkydive", async () => {
  const x = make(socketPath(), { launchWaitMs: 200 }, {
    launchHelper: async () => {},
    host: () => ({ pid: 99, app: "/Applications/OpenSkydive.app", gone: true }),
  });
  await assert.rejects(x.ax("A"), /did not open .* within 200 ms after launch.*OpenSkydive app that started this service \(pid 99\) has quit/);
});

test("darwin launchHelper: a non-default socket gets its own lock, and the handle reports the exit", async () => {
  const spawned = [];
  const spawn = (exe, args, opts) => {
    const c = new EventEmitter();
    c.pid = 31337;
    c.unref = () => {};
    spawned.push(opts);
    setImmediate(() => { c.emit("spawn"); setImmediate(() => c.emit("exit", 0, null)); });
    return c;
  };
  const dir = mkdtempSync(join(tmpdir(), "osd-lock-"));
  const h = await darwin.launchHelper("/H.app", { socket: posix.join(dir, "t.sock") }, spawn);
  // darwin builds macOS paths with posix separators, so the test does too (it also runs on Windows CI).
  assert.equal(spawned[0].env.OPENSKYDIVE_NATIVE_LOCK, posix.join(dir, "native.lock"));
  assert.equal(h.pid, 31337);
  const r = await h.exited;
  assert.deepEqual([r.code, r.signal], [0, null]);
});

test("lockHolder names a live lock holder, and stays quiet when there is none", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-lock-"));
  assert.equal(lockHolder(join(dir, "native.lock")), null);
  writeFileSync(join(dir, "native.lock"), `${process.pid}\n`);
  assert.match(lockHolder(join(dir, "native.lock"), { comm: () => "/A/OSDNative" }), new RegExp(`pid ${process.pid} \\(/A/OSDNative\\) holds .*native\\.lock but does not serve this socket`));
  writeFileSync(join(dir, "native.lock"), "999999\n");
  assert.equal(lockHolder(join(dir, "native.lock")), null, "a dead pid in the file is not a holder");
});

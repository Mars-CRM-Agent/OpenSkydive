// #224: a service the OpenSkydive app started notices when that app is gone, and /health says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostWatch, degradedReasons } from "../src/host.js";

const APP = "/Applications/OpenSkydive.app/Contents/MacOS/OpenSkydive";

test("a service started by the app is hosted while the app lives, gone once it is reparented", () => {
  let ppid = 500;
  const w = hostWatch({ os: "darwin", ppid: () => ppid, comm: (p) => (p === 500 ? APP : "/sbin/launchd"), alive: (p) => p === 500 });
  assert.deepEqual(w.state(), { pid: 500, app: "/Applications/OpenSkydive.app", gone: false });
  ppid = 1;
  assert.deepEqual(w.state(), { pid: 500, app: "/Applications/OpenSkydive.app", gone: true });
});

test("a host that died before reparenting shows is gone too", () => {
  const w = hostWatch({ os: "darwin", ppid: () => 500, comm: () => APP, alive: () => false });
  assert.equal(w.state().gone, true);
});

test("a service started from a terminal or a test is never reported as orphaned", () => {
  let ppid = 600;
  const w = hostWatch({ os: "darwin", ppid: () => ppid, comm: () => "/bin/zsh", alive: () => false });
  ppid = 1;
  assert.equal(w.state(), null);
});

test("hostWatch is inert off macOS and when ps fails", () => {
  assert.equal(hostWatch({ os: "win32", ppid: () => 1, comm: () => APP, alive: () => true }).state(), null);
  assert.equal(hostWatch({ os: "darwin", ppid: () => 5, comm: () => { throw new Error("ps"); }, alive: () => true }).state(), null);
});

test("degradedReasons lists what keeps the service from driving apps", () => {
  assert.deepEqual(degradedReasons({ host: { pid: 5, app: "/A.app", gone: false }, ax: true, helper: null }), []);
  assert.deepEqual(degradedReasons({ host: null, ax: null, helper: null }), [], "unknown AX is not a degradation");
  const all = degradedReasons({ host: { pid: 5, app: "/A.app", gone: true }, ax: false, helper: { error: "native helper exited (code 0)", at: "t" } });
  assert.deepEqual(all.map((r) => r.code), ["host_app_gone", "ax_untrusted", "helper_unavailable"]);
  assert.match(all[0].detail, /\/A\.app \(pid 5\) has quit/);
  assert.equal(all[2].detail, "native helper exited (code 0)");
});

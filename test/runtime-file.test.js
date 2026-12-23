import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as mod from "../src/runtime-file.js";
import { claimRuntime, probeRuntime, readRuntime, releaseRuntime, runtimePath, runtimeRecord, writeAtomic, RUNTIME_SCHEMA } from "../src/runtime-file.js";

const tmp = () => mkdtempSync(join(tmpdir(), "osd-runtime-"));

test("runtimeRecord carries the agreed fields and no token", () => {
  const rec = runtimeRecord({ port: 18795, pid: 42, started: "2026-12-23T00:00:00.000Z", serviceVersion: "0.1.48",
    env: { OPENSKYDIVE_APP_PATH: "/Applications/OpenSkydive.app", OPENSKYDIVE_APP_VERSION: "0.1.48", OPENSKYDIVE_TOKEN: "secret" } });
  assert.deepEqual(Object.keys(rec).sort(), ["app_path", "app_version", "health_url", "mcp_url", "pid", "port", "schema", "service_version", "started"]);
  assert.equal(rec.schema, RUNTIME_SCHEMA);
  assert.equal(rec.health_url, "http://127.0.0.1:18795/health");
  assert.ok(!JSON.stringify(rec).includes("secret"));
  assert.equal(runtimeRecord({ port: 1, started: "x", serviceVersion: "9.9.9", env: {} }).app_path, null);
});

test("writeAtomic leaves one owner-only file and no temp file", () => {
  const dir = tmp();
  try {
    const file = runtimePath(dir);
    let restricted = null;
    writeAtomic(file, { a: 1 }, { platform: "win32", restrict: (p) => { restricted = p; } });
    assert.match(restricted, /\.runtime\.json\.\d+\.tmp$/, "the ACL is set on the temp file before the rename");
    writeAtomic(file, { a: 2 });
    assert.deepEqual(readRuntime(file), { a: 2 });
    assert.deepEqual(readdirSync(dir), ["runtime.json"]);
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("claimRuntime keeps a live owner's record and replaces a stale one", async () => {
  const dir = tmp();
  try {
    const file = runtimePath(dir);
    writeAtomic(file, { schema: 1, port: 1, pid: 111, started: "a" });
    const mine = { schema: 1, port: 2, pid: 222, started: "b" };
    const kept = await claimRuntime(file, mine, { alive: () => true, probe: async () => true });
    assert.equal(kept.written, false);
    assert.equal(readRuntime(file).pid, 111);
    const stale = await claimRuntime(file, mine, { alive: () => true, probe: async () => false }); // pid reused by another program
    assert.equal(stale.written, true);
    assert.equal(readRuntime(file).pid, 222);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("releaseRuntime removes only this process's own record", () => {
  const dir = tmp();
  try {
    const file = runtimePath(dir);
    writeFileSync(file, JSON.stringify({ pid: 999999 }));
    assert.equal(releaseRuntime(file, 1234), false);
    assert.equal(readRuntime(file).pid, 999999);
    assert.equal(releaseRuntime(file, 999999), true);
    assert.equal(readRuntime(file), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("probeRuntime confirms pid and started time with /health", async () => {
  const health = { name: "openskydive", pid: 77, started: "s1" };
  const srv = createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(health)); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  try {
    assert.equal(await probeRuntime({ port, pid: 77, started: "s1" }), true);
    assert.equal(await probeRuntime({ port, pid: 78, started: "s1" }), false);
    assert.equal(await probeRuntime({ port, pid: 77, started: "s0" }), false);
  } finally { srv.close(); }
  assert.equal(await probeRuntime({ port, pid: 77, started: "s1" }), false, "nothing listens any more");
});

test("restrictToUser grants the user's SID alone and drops inherited entries", () => {
  const calls = [];
  const exec = (cmd, args) => { calls.push([cmd, ...args]); return cmd === "whoami" ? '"rog\\admin","S-1-5-21-1-2-3-1001"\r\n' : ""; };
  const { restrictToUser, currentSid } = mod;
  restrictToUser("C:\\x\\.runtime.json.1.tmp", { exec, sid: () => currentSid({ exec }) });
  assert.deepEqual(calls.at(-1), ["icacls", "C:\\x\\.runtime.json.1.tmp", "/inheritance:r", "/grant:r", "*S-1-5-21-1-2-3-1001:F"]);
});

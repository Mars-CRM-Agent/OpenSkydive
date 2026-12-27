import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
// The native helper and app swap these tests cover exist on macOS only.
import { join } from "node:path";
import { attachIsolatedHelper, nativeBackendConfig } from "../bench/compare/backends.js";
import { recoverPendingBackups, withInstalledApp } from "../bench/with-app.js";

function fakeFsDeps(state) {
  const copyFile = (src, dst) => {
    mkdirSync(dst, { recursive: true });
    writeFileSync(join(dst, "marker.json"), readFileSync(join(src, "marker.json"), "utf8"));
  };
  return {
    exists: (p) => existsSync(p),
    copy: copyFile,
    remove: (p) => rmSync(p, { recursive: true, force: true }),
    verify: (p) => { if (!existsSync(join(p, "marker.json"))) throw new Error(`bad bundle ${p}`); },
    inspect: (p) => JSON.parse(readFileSync(join(p, "marker.json"), "utf8")),
    isRunning: () => state.running,
    quit: async () => { state.events.push("quit"); state.running = false; },
    open: () => { state.events.push("open"); state.running = true; },
    waitHealth: async (url) => { state.events.push(`health:${url}`); return true; },
    pidAlive: (pid) => state.alivePids.has(pid),
    runCmd: async (cmd, args) => {
      state.events.push(`run:${cmd} ${args.join(" ")}`.trim());
      return state.onRun ? state.onRun() : 0;
    },
  };
}

function makeFakeBundle(dir, name, info) {
  const p = join(dir, name);
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, "marker.json"), JSON.stringify(info));
  return p;
}

test("nativeBackendConfig isolates the socket whenever OPENSKYDIVE_NATIVE_APP is set alone", { skip: process.platform === "win32" && "macOS helper socket paths" }, () => {
  assert.deepEqual(nativeBackendConfig({}), { isolated: false });
  const iso = nativeBackendConfig({ OPENSKYDIVE_NATIVE_APP: "/wt/native/build/OpenSkydiveNative.app" }, { pid: 42, now: 1000, tmp: "/tmp" });
  assert.equal(iso.nativeApp, "/wt/native/build/OpenSkydiveNative.app");
  assert.equal(iso.socket, "/tmp/osd-bench-42-1000/native.sock");
  assert.equal(iso.isolatedDir, "/tmp/osd-bench-42-1000");
  assert.equal(iso.isolated, true);
  const explicit = nativeBackendConfig({ OPENSKYDIVE_NATIVE_APP: "/wt/H.app", OPENSKYDIVE_NATIVE_SOCKET: "/tmp/x.sock" });
  assert.deepEqual(explicit, { nativeApp: "/wt/H.app", socket: "/tmp/x.sock", isolated: false });
});

test("attachIsolatedHelper verifies binary path and stops helper + removes socket dir on close", async () => {
  const killed = [];
  const removed = [];
  let closed = false;
  const x = {
    client: { call: async () => ({ pid: 9999, accessibility: true, screenRecording: true }) },
    close: async () => { closed = true; },
  };
  const cfg = { nativeApp: "/wt/OpenSkydiveNative.app", socket: "/tmp/iso-1/native.sock", isolatedDir: "/tmp/iso-1", isolated: true };
  attachIsolatedHelper(x, cfg, () => {}, {
    killPid: (pid) => killed.push(pid),
    alive: () => false,
    processPath: () => "/wt/OpenSkydiveNative.app/Contents/MacOS/OSDNative",
    realpath: (p) => p,
    removeDir: (p) => removed.push(p),
    signals: false,
  });
  await x.connect();
  await x.close();
  assert.equal(closed, true);
  assert.deepEqual(killed, [9999]);
  assert.deepEqual(removed, ["/tmp/iso-1"]);
});

test("attachIsolatedHelper rejects if a different helper binary answered", async () => {
  const killed = [];
  const x = {
    client: { call: async () => ({ pid: 8888, accessibility: true, screenRecording: true }) },
    close: async () => {},
  };
  attachIsolatedHelper(x, { nativeApp: "/wt/OpenSkydiveNative.app", socket: "/tmp/iso-2/native.sock", isolatedDir: "/tmp/iso-2", isolated: true }, () => {}, {
    killPid: (pid) => killed.push(pid),
    alive: () => false,
    processPath: () => "/Applications/OpenSkydive.app/Contents/Helpers/OpenSkydiveNative.app/Contents/MacOS/OSDNative",
    realpath: (p) => p,
    removeDir: () => {},
    signals: false,
  });
  await assert.rejects(() => x.connect(), /native helper mismatch/);
  assert.deepEqual(killed, [8888]);
});

test("withInstalledApp restores original app and reopens + checks 18790 after mid-run failure", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-withapp-"));
  try {
    const orig = makeFakeBundle(dir, "Applications/OpenSkydive.app", { version: "0.1.61", build: "1065", cdhash: "abc" });
    const built = makeFakeBundle(dir, "build/OpenSkydive.app", { version: "0.1.61", build: "1076", cdhash: "def" });
    const backupRoot = join(dir, "backups");
    let seenDuringRun = null;
    const state = {
      running: true,
      alivePids: new Set(),
      events: [],
      onRun: () => {
        seenDuringRun = JSON.parse(readFileSync(join(orig, "marker.json"), "utf8"));
        return 1; // simulate benchmark failure
      },
    };
    const code = await withInstalledApp({
      app: built,
      cmd: "npm",
      args: ["run", "bench"],
      dest: orig,
      backupRoot,
      healthUrl: "http://127.0.0.1:18790/health",
      deps: fakeFsDeps(state),
      log: () => {},
    });
    assert.equal(code, 1);
    assert.equal(seenDuringRun.build, "1076");
    assert.deepEqual(JSON.parse(readFileSync(join(orig, "marker.json"), "utf8")), { version: "0.1.61", build: "1065", cdhash: "abc" });
    assert.equal(state.running, true);
    assert.ok(state.events.includes("open"));
    assert.ok(state.events.includes("health:http://127.0.0.1:18790/health"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("withInstalledApp restores even when command throws, and does not reopen if app was not running", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-withapp-throw-"));
  try {
    const orig = makeFakeBundle(dir, "Applications/OpenSkydive.app", { version: "0.1.61", build: "1065", cdhash: "abc" });
    const built = makeFakeBundle(dir, "build/OpenSkydive.app", { version: "0.1.61", build: "1076", cdhash: "def" });
    const state = {
      running: false,
      alivePids: new Set(),
      events: [],
      onRun: () => { throw new Error("boom"); },
    };
    await assert.rejects(() => withInstalledApp({
      app: built, cmd: "bench", dest: orig, backupRoot: join(dir, "backups"), deps: fakeFsDeps(state), log: () => {},
    }), /boom/);
    assert.equal(JSON.parse(readFileSync(join(orig, "marker.json"), "utf8")).build, "1065");
    assert.equal(state.running, false);
    assert.ok(!state.events.includes("open"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recoverPendingBackups restores an abandoned backup left by a dead process (e.g. SIGKILL)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-withapp-recover-"));
  try {
    const dest = makeFakeBundle(dir, "Applications/OpenSkydive.app", { version: "0.1.61", build: "1076", cdhash: "def" });
    const backupRoot = join(dir, "backups");
    const entry = join(backupRoot, "1700000000000-99999");
    const backupApp = makeFakeBundle(entry, "OpenSkydive.app", { version: "0.1.61", build: "1065", cdhash: "abc" });
    writeFileSync(join(entry, "manifest.json"), JSON.stringify({
      dest, backupDir: entry, backupApp, hadOriginal: true,
      original: { version: "0.1.61", build: "1065", cdhash: "abc" },
      wasRunning: true, healthUrl: "http://127.0.0.1:18790/health", pid: 99999,
    }));
    const state = { running: false, alivePids: new Set(), events: [] };
    const recovered = await recoverPendingBackups({ backupRoot, deps: fakeFsDeps(state), log: () => {} });
    assert.deepEqual(recovered, ["1700000000000-99999"]);
    assert.equal(JSON.parse(readFileSync(join(dest, "marker.json"), "utf8")).build, "1065");
    assert.equal(state.running, true);
    assert.equal(existsSync(entry), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("withInstalledApp restores original app when interrupted by SIGTERM", { skip: process.platform === "win32" && "POSIX signal exit codes" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-withapp-sig-"));
  try {
    const orig = makeFakeBundle(dir, "Applications/OpenSkydive.app", { version: "0.1.61", build: "1065", cdhash: "abc" });
    const built = makeFakeBundle(dir, "build/OpenSkydive.app", { version: "0.1.61", build: "1076", cdhash: "def" });
    const readyFile = join(dir, "ready");
    const logFile = join(dir, "events.json");
    const runner = join(dir, "runner.mjs");
    writeFileSync(runner, `
      import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { defaultDeps, withInstalledApp } from ${JSON.stringify(join(process.cwd(), "bench/with-app.js"))};
      const events = [];
      const realRunCmd = defaultDeps().runCmd;
      const deps = {
        exists: existsSync,
        copy: (s, d) => { mkdirSync(d, { recursive: true }); writeFileSync(join(d, "marker.json"), readFileSync(join(s, "marker.json"), "utf8")); },
        remove: (p) => rmSync(p, { recursive: true, force: true }),
        verify: () => {},
        inspect: (p) => JSON.parse(readFileSync(join(p, "marker.json"), "utf8")),
        isRunning: () => true,
        quit: async () => { events.push("quit"); },
        open: () => { events.push("open"); },
        waitHealth: async () => { events.push("health"); return true; },
        pidAlive: () => false,
        // Ready only once realRunCmd has set its signal handlers: before that, SIGTERM kills the runner outright.
        runCmd: (cmd, args) => { const p = realRunCmd(cmd, args); writeFileSync(${JSON.stringify(readyFile)}, "1"); return p; },
      };
      const code = await withInstalledApp({
        app: ${JSON.stringify(built)},
        cmd: process.execPath,
        args: ["-e", "setInterval(() => {}, 1000)"],
        dest: ${JSON.stringify(orig)},
        backupRoot: ${JSON.stringify(join(dir, "backups"))},
        deps,
        log: () => {},
      });
      writeFileSync(${JSON.stringify(logFile)}, JSON.stringify({ code, events }));
      process.exit(code);
    `);
    const child = spawn(process.execPath, [runner], { stdio: "ignore" });
    for (let i = 0; i < 60 && !existsSync(readyFile); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(existsSync(readyFile), true, "child reached runCmd");
    child.kill("SIGTERM");
    const exitCode = await new Promise((ok) => child.on("exit", (c) => ok(c)));
    assert.equal(exitCode, 143); // 128 + SIGTERM(15)
    assert.equal(JSON.parse(readFileSync(join(orig, "marker.json"), "utf8")).build, "1065");
    const { events } = JSON.parse(readFileSync(logFile, "utf8"));
    assert.ok(events.includes("open"));
    assert.ok(events.includes("health"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

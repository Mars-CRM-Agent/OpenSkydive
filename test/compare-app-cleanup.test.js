// App-cleanup and signal-handling guarantees of the comparison benchmark harness (bench/compare).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { quitIfStarted } from "../bench/compare/apps.js";
import { createRunCleanup, installSignalCleanup } from "../bench/compare/cleanup.js";

const CLEANUP_URL = new URL("../bench/compare/cleanup.js", import.meta.url).href;

test("quitIfStarted never touches an app that was already running before the run", async () => {
  const calls = [];
  const ran = await quitIfStarted("com.apple.stocks", true, {
    isRunning: async () => { calls.push("isRunning"); return true; },
    applescript: async () => { calls.push("applescript"); },
    terminate: async () => { calls.push("terminate"); },
  });
  assert.equal(ran, false);
  assert.deepEqual(calls, []);
});

test("quitIfStarted checks isRunning first so AppleScript never launches an unstarted app", async () => {
  const calls = [];
  const ran = await quitIfStarted("com.apple.stocks", false, {
    isRunning: async () => { calls.push("isRunning"); return false; },
    applescript: async () => { calls.push("applescript"); },
    terminate: async () => { calls.push("terminate"); },
  });
  assert.equal(ran, false);
  assert.deepEqual(calls, ["isRunning"]);
});

test("quitIfStarted escalates from AppleScript quit to terminate and forceTerminate if the app stays alive", async () => {
  const calls = [];
  let state = 3; // alive after quit (2), alive after terminate (1), gone after forceTerminate (0)
  const ran = await quitIfStarted("com.apple.stocks", false, {
    isRunning: async () => state > 0,
    applescript: async (id) => { calls.push(`as:${id}`); state = 2; },
    terminate: async (id, force) => { calls.push(`term:${id}:${force}`); state = force ? 0 : 1; },
    until: async (fn) => fn(),
  });
  assert.equal(ran, true);
  assert.deepEqual(calls, [
    "as:com.apple.stocks",
    "term:com.apple.stocks:false",
    "term:com.apple.stocks:true",
  ]);
});

test("createRunCleanup quits only touched apps that were not running beforehand and survives step errors", async () => {
  const closed = [];
  const revoked = [];
  const quit = [];
  const killed = [];
  const live = { backend: { close: async () => { closed.push("backend"); throw new Error("close boom"); } }, interrupted: null };
  const cleanup = createRunCleanup({
    live,
    wasRunning: {
      "com.apple.stocks": false,
      "com.apple.calculator": true,
      "com.apple.Preview": false,
      "com.apple.TextEdit": false,
    },
    touchedApps: new Set(["com.apple.stocks", "com.apple.calculator", "com.apple.TextEdit"]),
    startedApps: () => ["com.apple.stocks"],
    approvedBefore: new Set(["com.apple.finder"]),
    listApproved: () => ["com.apple.finder", "com.apple.stocks"],
    revoke: (id) => revoked.push(id),
    quitIfStarted: async (app, was) => {
      quit.push([app, was]);
      if (app === "com.apple.stocks") throw new Error("stocks busy");
    },
    cursorPids: async () => [4242],
    killPid: (pid) => killed.push(pid),
    say: () => {},
  });
  const errors1 = await cleanup();
  const errors2 = await cleanup(); // idempotent: runs only once
  assert.equal(errors1, errors2);
  assert.deepEqual(closed, ["backend"]);
  assert.deepEqual(revoked, ["com.apple.stocks"]);
  // Preview was not touched, Calculator was already running; only Stocks and TextEdit are quit.
  assert.deepEqual(quit, [["com.apple.stocks", false], ["com.apple.TextEdit", false]]);
  assert.deepEqual(killed, [4242]);
  assert.equal(errors1.length, 2);
});

// The child's run: cleanup wired to SIGTERM; it prints READY once listening. raise: how the signal reaches it.
async function runChild(raise) {
  const script = `
    import { createRunCleanup, installSignalCleanup } from ${JSON.stringify(CLEANUP_URL)};
    const live = { backend: { close: async () => console.log("CLOSED_BACKEND") }, interrupted: null };
    const cleanup = createRunCleanup({
      live,
      wasRunning: { "com.apple.stocks": false, "com.apple.calculator": true, "com.apple.Preview": false },
      touchedApps: new Set(["com.apple.stocks", "com.apple.calculator"]),
      startedApps: () => [],
      approvedBefore: new Set(),
      listApproved: () => [],
      revoke: () => {},
      quitIfStarted: async (app, was) => console.log("QUIT:" + app + ":" + was),
      keepCursor: true,
      say: () => {},
    });
    installSignalCleanup({ live, cleanup, say: () => {} });
    console.log("READY");
    setInterval(() => {}, 1000);
    ${raise === "self" ? 'setTimeout(() => process.emit("SIGTERM", "SIGTERM"), 20);' : ""}
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let sent = false;
  child.stdout.on("data", (d) => {
    out += d.toString();
    if (raise === "kill" && !sent && out.includes("READY")) {
      sent = true;
      child.kill("SIGTERM");
    }
  });
  const code = await new Promise((resolve) => child.on("close", (c) => resolve(c)));
  return { code, out };
}

const teardown = ({ code, out }) => {
  assert.equal(code, 143);
  assert.match(out, /CLOSED_BACKEND/);
  assert.match(out, /QUIT:com\.apple\.stocks:false/);
  assert.doesNotMatch(out, /QUIT:com\.apple\.calculator/);
  assert.doesNotMatch(out, /QUIT:com\.apple\.Preview/);
};

// Windows has no POSIX signals: kill("SIGTERM") ends the process at once and no handler runs (exit code null).
test("installSignalCleanup runs app teardown on SIGTERM and exits 143", { skip: process.platform === "win32" && "POSIX signal exit codes" }, async () => {
  teardown(await runChild("kill"));
});

test("the SIGTERM handler itself tears the apps down and exits 143, on every platform", async () => {
  teardown(await runChild("self"));
});

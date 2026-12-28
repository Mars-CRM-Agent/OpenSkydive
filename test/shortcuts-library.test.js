// Apple Shortcuts create/run: library action-count readback and refresh, run through Shortcuts Events
// (src/agent/native-tools/shortcuts.js, shortcuts-library.js). Fakes only; no Shortcuts app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runShortcuts } from "../src/agent/native-tools/shortcuts.js";
import { libraryActionCount, refreshActionCount, runViaEvents } from "../src/agent/native-tools/shortcuts-library.js";

// A fake shell: Shortcuts reports `stale` actions until it is relaunched (open -g -b), then `fresh`.
function fakeShortcuts({ stale = 0, fresh = 1, relaunchFixes = true, exists = true, runReply = "missing value", runError } = {}) {
  const calls = [];
  let relaunched = false;
  const run = async (cmd, args) => {
    const line = [cmd, ...args].join(" ");
    calls.push(line);
    if (cmd === "/usr/bin/open" && args.includes("-b")) { relaunched = true; return ""; }
    if (cmd !== "/usr/bin/osascript") return "";
    const src = args.at(-1);
    if (src.includes("get action count")) {
      if (!exists) throw new Error("Can’t get shortcut (-1728)");
      return String(relaunched && relaunchFixes ? fresh : stale);
    }
    if (src.includes("is running")) return "false";
    if (src.includes("System Events")) return "pressed:Add Shortcut";
    if (src.includes("run shortcut")) { if (runError) throw new Error(runError); return runReply; }
    return "";
  };
  return { run, calls, get relaunched() { return relaunched; } };
}

const fast = { wait: async () => {}, pollFor: 2000, pollMs: 500 };

test("libraryActionCount reads the stored count, null when the shortcut is missing", async () => {
  assert.equal(await libraryActionCount("Say Hello", fakeShortcuts({ stale: 2 }).run), 2);
  assert.equal(await libraryActionCount("Say Hello", fakeShortcuts({ exists: false }).run), null);
});

test("refreshActionCount relaunches Shortcuts in the background until the count is right", async () => {
  const f = fakeShortcuts();
  assert.equal(await refreshActionCount("Say Hello", f.run, fast), 1);
  assert.ok(f.calls.some((c) => c.includes("to quit")));
  assert.ok(f.calls.includes("/usr/bin/open -g -b com.apple.shortcuts"), "relaunch never takes the focus");
});

test("refreshActionCount gives up with 0 after its tries", async () => {
  const f = fakeShortcuts({ relaunchFixes: false });
  assert.equal(await refreshActionCount("Say Hello", f.run, { ...fast, tries: 2 }), 0);
  assert.equal(f.calls.filter((c) => c.startsWith("/usr/bin/open -g -b")).length, 2);
});

test("create reports the library's action count after a refresh", async () => {
  const f = fakeShortcuts();
  const r = await runShortcuts({ action: "create", name: "Say Hello", actions: [{ type: "show_result", text: "Hello" }] }, { run: f.run });
  assert.equal(r.text, 'ok: created shortcut "Say Hello" with 1 action(s)');
  assert.ok(f.relaunched);
});

test("create never reports success for a shortcut listed with 0 actions", async () => {
  const f = fakeShortcuts({ relaunchFixes: false });
  const r = await runShortcuts({ action: "create", name: "Say Hello", actions: [{ type: "show_result", text: "Hello" }] }, { run: f.run, refresh: fast });
  assert.match(r.text, /^error: .*0 actions/);
});

test("create relaunches Shortcuts even when the stored count already reads right", async () => {
  // Shortcuts Events can store 1 while the open window still lists 0 (MBP, 2026-12-28).
  const f = fakeShortcuts({ stale: 1 });
  const r = await runShortcuts({ action: "create", name: "Say Hello", actions: [{ type: "text", text: "Hello" }] }, { run: f.run });
  assert.match(r.text, /^ok: created .* 1 action/);
  assert.ok(f.relaunched);
});

test("create reports a shortcut the library does not list", async () => {
  const r = await runShortcuts({ action: "create", name: "Say Hello", actions: [{ type: "text", text: "Hi" }] }, { run: fakeShortcuts({ exists: false }).run });
  assert.match(r.text, /^error: .*does not list it/);
});

test("run goes through Shortcuts Events, not the shortcuts CLI", async () => {
  const f = fakeShortcuts({ runReply: "Hello" });
  assert.equal((await runViaEvents("Say Hello", f.run)).text, 'ok: ran "Say Hello": Hello');
  assert.ok(!f.calls.some((c) => c.startsWith("shortcuts run")));
  assert.equal((await runShortcuts({ action: "run", name: "Say Hello" }, { run: fakeShortcuts().run })).text, 'ok: ran "Say Hello"');
});

test("run reports a shortcut still showing its own window, and real errors", async () => {
  const waiting = await runViaEvents("Say Hello", fakeShortcuts({ runError: "AppleEvent timed out. (-1712)" }).run, 3);
  assert.match(waiting.text, /^ok: started "Say Hello"; it is still running after 3 s/);
  const missing = await runViaEvents("Nope", fakeShortcuts({ runError: "Can’t get shortcut \"Nope\". (-1728)" }).run);
  assert.match(missing.text, /^error: could not run "Nope"/);
});

test("refreshActionCount has Shortcuts Events store the count before it relaunches Shortcuts", async () => {
  const f = fakeShortcuts({ stale: 1 });
  assert.equal(await refreshActionCount("Say Hello", f.run, fast), 1);
  const events = f.calls.findIndex((c) => c.includes("com.apple.shortcuts.events") && c.includes("get action count"));
  const quit = f.calls.findIndex((c) => c.includes("to quit"));
  assert.ok(events >= 0 && quit > events, "Events read comes first");
  assert.ok(f.calls.slice(quit).some((c) => c.includes('application id "com.apple.shortcuts" to get action count')), "count read from Shortcuts after the relaunch");
});

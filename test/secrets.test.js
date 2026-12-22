import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../src/engine.js";
import { secureTarget, PasswordFieldError, fillPassword, hostOf, readSaved } from "../src/secrets/index.js";

const SECRET = "hunter2-Ω";
const BASE = { ax: async () => "0 window Login", frame: async () => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 0x11, 8, 3, 0x30, 1, 0xcc, 0, 0, 0]), hash: async () => "h", lastSize: () => ({ width: 460, height: 816 }) };

test("a password field is known from the helper's typetarget, or from the page when the helper cannot tell", async () => {
  assert.equal(await secureTarget({ typeTarget: async () => ({ found: true, secure: true }) }, "Notes"), true);
  assert.equal(await secureTarget({ typeTarget: async () => ({ found: true, secure: false }) }, "Notes"), false);
  assert.equal(await secureTarget({}, "Notes"), false, "no typeTarget and not a browser: not checked");
  const page = (v) => ({ async call() { return v; }, close() {} });
  assert.equal(await secureTarget({ typeTarget: async () => { throw new Error("unknown op"); } }, "Google Chrome", { open: async () => page(true) }), true);
  assert.equal(await secureTarget({}, "Microsoft Edge", { open: async () => page(false) }), false);
  assert.equal(await secureTarget({}, "Safari", { open: async () => assert.fail("Safari has no DevTools page") }), false);
});

test("typing into a password field is refused, nothing is typed, and the planner is told to use fill_password", async () => {
  const typed = [];
  const x = { ...BASE, typeTarget: async () => ({ found: true, secure: true }), type: async (app, s) => { typed.push(s); } };
  const res = await new Engine(x, {}).plan({ app: "Notes", steps: [{ type: "my password" }] });
  assert.equal(res.ok, false);
  assert.match(JSON.stringify(res), /password field: .*fill_password.*Never ask the user to tell you the password/);
  assert.deepEqual(typed, []);
  assert.equal(new PasswordFieldError("X").code, "password_field");
});

test("fill_password types the saved password and never returns it", async () => {
  const typed = [];
  const r = await fillPassword({ type: async (app, s) => { typed.push([app, s]); } }, "Google Chrome", { site: "https://github.com/login", account: "me" }, async (q) => {
    assert.deepEqual(q, { site: "https://github.com/login", account: "me" });
    return SECRET;
  });
  assert.deepEqual(typed, [["Google Chrome", SECRET]]);
  assert.ok(!r.includes(SECRET));
  assert.match(r, /filled the password saved for https:\/\/github.com\/login \(me\); it is not shown/);
});

test("the engine's fill_password step shows no password in its events or result", async () => {
  const events = [];
  const x = { ...BASE, type: async () => {} };
  const eng = new Engine(x, {});
  const res = await eng.plan({ app: "Notes", steps: [{ fill_password: { site: "" } }] }, { onStep: (e) => events.push(e) });
  assert.equal(res.ok, false, "no site: refused before any read");
  assert.match(JSON.stringify(res), /fill_password needs site/);
  assert.ok(!JSON.stringify(events).includes(SECRET));
});

test("saved passwords: macOS looks for an internet password, then a generic one; Windows asks before reading", async () => {
  assert.equal(hostOf("https://www.github.com/login"), "github.com");
  assert.equal(hostOf("chat.deepseek.com"), "chat.deepseek.com");
  const calls = [];
  const mac = async (file, args) => { calls.push(args.slice(0, 3).join(" ")); if (args[0] === "find-generic-password" && args[2] === "github.com") return `${SECRET}\n`; throw new Error("not found"); };
  assert.equal(await readSaved({ site: "github.com" }, { os: "darwin", exec: mac }), SECRET);
  assert.deepEqual(calls, ["find-internet-password -s github.com", "find-internet-password -s www.github.com", "find-generic-password -s github.com"]);
  await assert.rejects(readSaved({ site: "x.com" }, { os: "darwin", exec: async () => { throw new Error("no"); } }), (e) => /no password saved for x\.com in the Keychain/.test(e.message) && !e.message.includes(SECRET));
  const winNo = async () => { const e = new Error("exit 3"); e.code = 3; throw e; };
  await assert.rejects(readSaved({ site: "x.com" }, { os: "win32", exec: winNo }), /did not allow/);
  let input = null;
  assert.equal(await readSaved({ site: "x.com" }, { os: "win32", exec: async (f, a, o) => { input = o.input; return SECRET; } }), SECRET);
  assert.equal(input, "x.com\n");
});

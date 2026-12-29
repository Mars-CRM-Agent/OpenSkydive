import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccountStore, restrictToUser } from "../src/account/store.js";

test("the ACL is set when a save creates the file and on the first save, not on every save", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "osd-store-")), "account.json");
  const calls = [];
  const store = new AccountStore(file, { restrict: (f) => { calls.push(f); return Promise.resolve(true); } });
  store.save({ token: "a" });
  store.update({ plan: "pro" });
  store.save({ token: "b" });
  assert.deepEqual(calls, [file], "overwriting keeps the file's DACL");
  store.clear();
  store.save({ token: "c" });
  assert.equal(calls.length, 2, "a recreated file is restricted again");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).token, "c");
  assert.equal(await store.restricted, true);
  const other = new AccountStore(file, { restrict: (f) => { calls.push(f); return Promise.resolve(true); } });
  other.save({ token: "d" });
  assert.equal(calls.length, 3, "a new process restricts a file an older version left open");
});

test("restrictToUser runs PowerShell without blocking, on Windows only", async () => {
  assert.equal(await restrictToUser("x", { os: "darwin", run: () => assert.fail("no PowerShell off Windows") }), false);
  const run = (cmd, args, opts, done) => {
    assert.equal(cmd, "powershell.exe");
    assert.match(args.at(-1), /'C:\\Users\\o''brien\\account\.json'$/);
    setImmediate(() => done(null));
  };
  const p = restrictToUser("C:\\Users\\o'brien\\account.json", { os: "win32", run });
  assert.equal(await p, true);
  assert.equal(await restrictToUser("f", { os: "win32", run: (c, a, o, done) => done(new Error("denied")) }), false);
});

// Two services sharing one account file refresh it at once; neither may write it back without the token.
test("two processes updating one account file keep the token", { skip: process.platform === "win32" && "in-place saves on Windows" }, async () => {
  const { spawn } = await import("node:child_process");
  const { writeFileSync } = await import("node:fs");
  const file = join(mkdtempSync(join(tmpdir(), "osd-store-")), "account.json");
  writeFileSync(file, JSON.stringify({ token: "t", account: {} }));
  const src = new URL("../src/account/store.js", import.meta.url).href;
  const body = `const { AccountStore } = await import(${JSON.stringify(src)});
    const s = new AccountStore(process.argv[1], { restrict: async () => false });
    let lost = 0; for (let i = 0; i < 400; i++) if (!s.update({ account: { n: i, pad: "p".repeat(900) } }).token) lost++;
    console.log(lost);`;
  const run = () => new Promise((resolve) => {
    const p = spawn(process.execPath, ["--input-type=module", "-e", body, file]);
    let out = ""; p.stdout.on("data", (d) => (out += d)); p.on("close", () => resolve(Number(out.trim())));
  });
  assert.deepEqual(await Promise.all([run(), run()]), [0, 0]);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).token, "t");
});

test("a save off Windows leaves no temporary file and keeps mode 0600", { skip: process.platform === "win32" && "POSIX modes" }, async () => {
  const { readdirSync, statSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "osd-store-"));
  const store = new AccountStore(join(dir, "account.json"), { restrict: async () => false });
  store.save({ token: "a" });
  store.update({ plan: "pro" });
  assert.deepEqual(readdirSync(dir), ["account.json"]);
  assert.equal(statSync(join(dir, "account.json")).mode & 0o777, 0o600);
  assert.deepEqual(store.load(), { token: "a", plan: "pro" });
});

// An empty or broken account file that does not change reads as signed out at once: /health reads the token
// several times, and a wait on every read kept it past the app's 1.5 s probe on Windows (2026-12-25).
test("an unchanged empty or broken account file is not read again and again", async () => {
  const { writeFileSync } = await import("node:fs");
  const file = join(mkdtempSync(join(tmpdir(), "osd-store-")), "account.json");
  writeFileSync(file, "");
  const store = new AccountStore(file, { restrict: async () => false });
  const t0 = performance.now();
  for (let i = 0; i < 50; i++) assert.deepEqual(store.load(), {});
  assert.ok(performance.now() - t0 < 500, `50 reads of an empty file took ${Math.round(performance.now() - t0)} ms`);
  writeFileSync(file, "{\"token\":");
  assert.deepEqual(store.load(), {}, "a broken file reads as signed out");
  writeFileSync(file, JSON.stringify({ token: "t" }));
  assert.deepEqual(store.load(), { token: "t" }, "the file is read again once it changes");
});

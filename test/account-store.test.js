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

test("an old account file that does not parse reads as signed out at once, without waiting out the retries", async () => {
  const { writeFileSync, utimesSync } = await import("node:fs");
  const file = join(mkdtempSync(join(tmpdir(), "osd-store-")), "account.json");
  writeFileSync(file, ""); // an empty account.json left from an earlier version
  const old = new Date(Date.now() - 60_000); utimesSync(file, old, old);
  const store = new AccountStore(file, { restrict: async () => false });
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) assert.deepEqual(store.load(), {});
  assert.ok(performance.now() - t0 < 50, "20 reads of a stale unparseable file must not wait");
});

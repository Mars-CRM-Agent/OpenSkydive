// Point shots off by default (2026-12-24): the Mac migration (PointMarkDefaults.swift) compiled with swiftc and run on
// a throwaway defaults suite; Windows' (PointMarkMigration.cs) runs in app-win/tests/VoiceKeyTests. The service side:
// a request whose bar has point shots off ({point: {shots: false}}) takes no shot of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withPointShots } from "../src/point/context.js";

const root = new URL("..", import.meta.url).pathname;

test("Mac: stored true turns off once, a later pick stays", { skip: process.platform !== "darwin" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-pmd-"));
  try {
    const bin = join(dir, "check");
    execFileSync("swiftc", ["-o", bin, join(root, "app/Sources/OpenSkydive/PointMarkDefaults.swift"), join(root, "test/swift/point-mark-defaults/main.swift")], { stdio: "pipe" });
    assert.equal(execFileSync(bin, { encoding: "utf8" }).trim(), "ok");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("service: point shots off in the bar means no shot for 这个", async () => {
  let shots = 0;
  const points = { capture: async () => { shots++; return { batch: "b1" }; }, describe: () => ({ batch: "b1", dir: "/x", notes: "n", marks: [] }), cfg: {} };
  const ctx = { pointer: { x: 10, y: 20 }, point: { shots: false } };
  const out = await withPointShots(points, "把这个发给测试 bot", ctx);
  assert.equal(shots, 0);
  assert.deepEqual(out, ctx);
  await withPointShots(points, "把这个发给测试 bot", { pointer: { x: 10, y: 20 } });
  assert.equal(shots, 1, "with the switch on (no flag) the shot is still taken");
});

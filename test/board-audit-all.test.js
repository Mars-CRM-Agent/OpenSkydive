import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { changes, parse, pool } from "../bench/board/audit-all.js";

test("session dirs take a name and a baseline", () => {
  const o = parse(["--jobs", "3", "--root", "/runs", "mac15/out-1", "win-v2:new:old"]);
  assert.equal(o.jobs, 3);
  assert.equal(o.root, "/runs");
  assert.deepEqual(o.dirs, [{ dir: "mac15/out-1", name: "mac15-out-1", base: null }, { dir: "win-v2", name: "new", base: "old" }]);
});

test("arguments that would mix or skip audits are refused", () => {
  assert.throws(() => parse([]), /at least one session dir/);
  assert.throws(() => parse(["a/b", "x:a-b"]), /two session dirs write to a-b/);
  assert.throws(() => parse(["--jobs", "0", "a"]), /--jobs/);
  assert.throws(() => parse(["--job", "2", "a"]), /unknown option/);
});

test("only the replay fields of a take count as a change", () => {
  const before = [{ take: "a", circles_now: ["B"], pass: true }, { take: "b", circles_now: [] }];
  assert.deepEqual(changes(before, [{ take: "a", circles_now: ["B"], pass: false }, { take: "b", circles_now: [] }]), []);
  assert.deepEqual(changes(before, [{ take: "a", circles_now: ["C"] }]), [
    { take: "a", field: "circles_now", before: ["B"], after: ["C"] },
    { take: "b", field: "take", before: "audited", after: "missing" },
  ]);
});

test("the pool keeps the order and its limit", async () => {
  let live = 0, most = 0;
  const out = await pool([30, 5, 20, 1], 2, async (ms) => { most = Math.max(most, ++live); await new Promise((r) => setTimeout(r, ms)); live--; return ms; });
  assert.deepEqual(out, [30, 5, 20, 1]);
  assert.equal(most, 2);
});

test("an audit that cannot run fails the pass and says so", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-audit-all-"));
  writeFileSync(join(dir, "not-a-session"), "");
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../bench/board/audit-all.js", import.meta.url)), "--root", dir, "--out", join(dir, "out"), "missing"], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /missing AUDIT FAILED Error: ENOENT/);
  assert.match(r.stdout, /audits failed 1/);
});

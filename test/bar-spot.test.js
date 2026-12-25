// Where a move of the command bar lands on macOS (app/Sources/OpenSkydive/BarSpot.swift): the file is compiled with
// its checks, no screen needed. Windows' copy is checked by app-win/tests/BarSpotTests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const at = (f) => fileURLToPath(new URL(f, import.meta.url));
const noSwift = process.platform !== "darwin" || spawnSync("xcrun", ["--find", "swiftc"]).status !== 0;

test("moves, nudges and edges on two screens and three bar sizes", { skip: noSwift && "needs swiftc on macOS" }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bar-spot-"));
  try {
    const exe = path.join(dir, "checks");
    execFileSync("xcrun", ["swiftc", "-parse-as-library", at("../app/Sources/OpenSkydive/BarSpot.swift"), at("fixtures/bar-spot-checks.swift"), "-o", exe], { stdio: "pipe" });
    assert.match(spawnSync(exe, { encoding: "utf8" }).stdout, /all checks passed/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// The Mac result card's place under the command bar (app/Sources/OpenSkydive/CardSlot.swift), compiled with swiftc:
// the same gap under the bar's last row after a drag or a new scale, and above the bar at the screen's bottom edge.
// HUDController+Place.swift moves the card with every bar move and resize; the live check is on the MBP (PR notes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;

test("Mac: the result card keeps its gap under the bar", { skip: process.platform !== "darwin" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-card-slot-"));
  try {
    const bin = join(dir, "check");
    execFileSync("swiftc", ["-o", bin, join(root, "app/Sources/OpenSkydive/CardSlot.swift"), join(root, "test/swift/card-slot/main.swift")], { stdio: "pipe" });
    assert.equal(execFileSync(bin, { encoding: "utf8" }).trim(), "ok");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

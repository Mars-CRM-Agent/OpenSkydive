// Voice mode started at launch stops after 5 minutes without an accepted command (app/Sources/OpenSkydive/
// VoiceIdleClock.swift): the file is compiled with its checks. Windows' copy is checked by app-win/tests/VoiceIdleTests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const at = (f) => fileURLToPath(new URL(f, import.meta.url));
const noSwift = process.platform !== "darwin" || spawnSync("xcrun", ["--find", "swiftc"]).status !== 0;

test("quiet spell, a run holding the clock, and the shortened limit", { skip: noSwift && "needs swiftc on macOS" }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "voice-idle-"));
  try {
    const exe = path.join(dir, "checks");
    execFileSync("xcrun", ["swiftc", "-parse-as-library", at("../app/Sources/OpenSkydive/VoiceIdleClock.swift"), at("fixtures/voice-idle-checks.swift"), "-o", exe], { stdio: "pipe" });
    const r = spawnSync(exe, { encoding: "utf8" });
    assert.match(r.stdout, /all checks passed/, r.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

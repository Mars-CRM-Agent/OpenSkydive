// A sign-in reads the service status before it opens the browser (app/Sources/OpenSkydive/SignInGate.swift): the
// file is compiled with its checks. Windows' copy is checked by app-win/tests/SignInGateTests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const at = (f) => fileURLToPath(new URL(f, import.meta.url));
const noSwift = process.platform !== "darwin" || spawnSync("xcrun", ["--find", "swiftc"]).status !== 0;

test("signed in adopts the status; signed out or no answer opens the browser", { skip: noSwift && "needs swiftc on macOS" }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "signin-gate-"));
  try {
    const exe = path.join(dir, "checks");
    execFileSync("xcrun", ["swiftc", "-parse-as-library", at("../app/Sources/OpenSkydive/SignInGate.swift"), at("fixtures/signin-gate-checks.swift"), "-o", exe], { stdio: "pipe" });
    const r = spawnSync(exe, { encoding: "utf8" });
    assert.match(r.stdout, /all checks passed/, r.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

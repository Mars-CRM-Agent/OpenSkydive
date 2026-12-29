// The command bar opens ready for typing unless the user turned "start listening when the command bar opens" on:
// the service's reading of the app's stored setting must match the app's default on both platforms.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readMac, readWin } from "../src/agent/iconclick.js";

const defaults = (stored) => (_cmd, args) => {
  const v = stored[args[2]];
  if (v == null) throw new Error("The domain/default pair does not exist");
  return Buffer.from(`${v}\n`);
};

test("macOS: never set reads as off, a stored choice is kept", () => {
  assert.equal(readMac(defaults({})).listenOnOpen, false);
  assert.equal(readMac(defaults({ listenOnOpen: "1" })).listenOnOpen, true);
  assert.equal(readMac(defaults({ listenOnOpen: "0" })).listenOnOpen, false);
});

test("Windows: never set reads as off, a stored choice is kept", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-listen-"));
  const file = join(dir, "app-settings.json");
  writeFileSync(file, JSON.stringify({ VoiceKey: "LeftCtrl" }));
  assert.equal(readWin(file).listenOnOpen, false);
  writeFileSync(file, JSON.stringify({ ListenOnOpen: true }));
  assert.equal(readWin(file).listenOnOpen, true);
  assert.equal(readWin(join(dir, "missing.json")).listenOnOpen, false);
});

// The app's own reading (app/Sources/OpenSkydive/ListenDefaults.swift), compiled with its checks: the bar opens for
// typing, and the answer to a spoken payment question is listened for as before this default changed.
const at = (f) => fileURLToPath(new URL(f, import.meta.url));
const noSwift = process.platform !== "darwin" || spawnSync("xcrun", ["--find", "swiftc"]).status !== 0;
test("macOS app: summon and payment-answer listening read from stored values", { skip: noSwift && "needs swiftc on macOS" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "listen-defaults-"));
  try {
    const exe = join(dir, "checks");
    execFileSync("xcrun", ["swiftc", "-parse-as-library", at("../app/Sources/OpenSkydive/ListenDefaults.swift"), at("fixtures/listen-defaults-checks.swift"), "-o", exe], { stdio: "pipe" });
    const r = spawnSync(exe, { encoding: "utf8" });
    assert.match(r.stdout, /all checks passed/, r.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

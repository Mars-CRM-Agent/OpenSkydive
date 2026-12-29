// SpeechInput.echoCancelled configures minimum other-audio ducking when enabling macOS voice processing (issue #385).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const has = (cmd, args) => spawnSync(cmd, args, { stdio: "ignore" }).status === 0;

test("macOS: SpeechInput.echoCancelled sets minimum other-audio ducking", { skip: process.platform !== "darwin" || !has("swiftc", ["--version"]) }, (t) => {
  const bin = join(mkdtempSync(join(tmpdir(), "osd-ducking-")), "voice-ducking");
  execFileSync("swiftc", [
    "-o", bin,
    join(root, "app/Sources/OpenSkydive/SpeechInput+Audio.swift"),
    join(root, "test/swift/voice-ducking/main.swift"),
  ], { stdio: "pipe" });
  const out = execFileSync(bin, [], { encoding: "utf8" }).trim();
  if (out === "skip") {
    t.skip("voice processing unavailable on this audio device");
    return;
  }
  assert.equal(out, "ok");
});

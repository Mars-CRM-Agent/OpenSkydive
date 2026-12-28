// When the microphone heard sound, as the apps tell it with a spoken answer (SpokenSounds.swift, SpokenSounds.cs), on the
// same levels (test/fixtures/spoken-sounds.json): the Swift check on macOS with swiftc, the C# one on Windows with dotnet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixture = join(root, "test", "fixtures", "spoken-sounds.json");
const has = (cmd, args) => spawnSync(cmd, args, { stdio: "ignore" }).status === 0;

test("macOS: SpokenSounds.swift tells when the microphone heard sound", { skip: process.platform !== "darwin" || !has("swiftc", ["--version"]) }, () => {
  const bin = join(mkdtempSync(join(tmpdir(), "osd-sounds-")), "spoken-sounds");
  execFileSync("swiftc", ["-o", bin, join(root, "app/Sources/OpenSkydive/SpokenSounds.swift"), join(root, "test/swift/spoken-sounds/main.swift")], { stdio: "pipe" });
  assert.equal(execFileSync(bin, [fixture], { encoding: "utf8" }).trim(), "ok");
});

test("Windows: SpokenSounds.cs tells when the microphone heard sound", { skip: process.platform !== "win32" || !has("dotnet", ["--version"]) }, () => {
  const out = execFileSync("dotnet", ["run", "--project", join(root, "app-win/tests/SpokenSoundsTests"), "--", fixture], { encoding: "utf8" });
  assert.match(out, /^ok\s*$/m);
});

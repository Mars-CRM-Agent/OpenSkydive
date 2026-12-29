// The command bar opens ready for typing unless the user turned "start listening when the command bar opens" on:
// the service's reading of the app's stored setting must match the app's default on both platforms.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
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

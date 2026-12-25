// bench/quiet.js: a live bench's test copy stays out of the room unless it is meant to be heard on rack-speaker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { macArgs, quietEnv } from "../bench/quiet.js";

// A file URL, not a path: a bare Windows path (C:\...) is not a valid ESM import specifier.
const quiet = new URL("../bench/quiet.js", import.meta.url).href;

test("macOS: the copy plays at zero, typed so the argument domain reads a number", { skip: process.platform === "win32" }, () => {
  assert.deepEqual(macArgs(), ["-voiceVolume", "<real>0</real>"]);
  assert.deepEqual(macArgs(true), []);
  assert.deepEqual(quietEnv("/x/speech.wav"), { OPENSKYDIVE_SPEECH_WAV: "/x/speech.wav" });
  assert.deepEqual(quietEnv("/x/speech.wav", true), {});
});

test("--aloud without the rack-speaker lane is refused", () => {
  const run = (env, extra = []) => spawnSync(process.execPath, ["--input-type=module", "-e",
    `const { aloud } = await import(${JSON.stringify(quiet)}); console.log(aloud());`, "--", "--aloud", ...extra],
    { env: { ...process.env, HOSTQ_LEASE_TOKENS: "", ...env }, encoding: "utf8" });
  const no = run({});
  assert.equal(no.status, 3);
  assert.match(no.stderr, /rack-speaker/);
  assert.equal(run({ HOSTQ_LEASE_TOKENS: "mbp-desktop=a,rack-speaker=b" }).stdout.trim(), "true");
  assert.equal(run({}, ["--rack-speaker", "tok"]).stdout.trim(), "true");
  assert.equal(execFileSync(process.execPath, ["--input-type=module", "-e",
    `const { aloud } = await import(${JSON.stringify(quiet)}); console.log(aloud());`], { encoding: "utf8" }).trim(), "false");
});

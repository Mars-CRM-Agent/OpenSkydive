import { test } from "node:test";
import assert from "node:assert/strict";
import { observeApp } from "../src/screentext.js";

test("observeApp falls back to read-only screen capture when Windows reports permission: elevated", async () => {
  const frames = [];
  const x = {
    ax: async () => { throw new Error("native ax: permission: elevated (powershell.exe)"); },
    frame: async (app, opts) => { frames.push({ app, opts }); return Buffer.from("FAKEPNG"); },
    lastBlank: () => false,
    lastCaptureId: () => "cap-1",
  };
  const r = await observeApp(x, { app: "powershell.exe", screenshot: false });
  assert.equal(frames.length, 1);
  assert.equal(frames[0].app, "powershell.exe");
  assert.deepEqual(r.png, Buffer.from("FAKEPNG"));
  assert.match(r.text, /Read-only view of the main screen for powershell\.exe/);
  assert.match(r.text, /answer directly from what you see/);
});

test("observeApp rethrows non-elevated ax errors unchanged", async () => {
  const x = {
    ax: async () => { throw new Error("native ax: not-found: no running app"); },
    frame: async () => Buffer.from("FAKEPNG"),
  };
  await assert.rejects(() => observeApp(x, { app: "missing.exe", screenshot: true }), /not-found/);
});

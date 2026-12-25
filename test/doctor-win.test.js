// Windows doctor (#195): besides UI Automation (ax) and window capture (hash) it takes a frame the
// way observe does (at the planner's width) and checks that the PNG decodes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { doctorLines } from "../src/executor/native/doctor.js";
import { win32Platform } from "../src/platform/win32.js";
import { fakeHelper, socketPath, PNG } from "./native-fake.js";

const win = win32Platform({ env: {}, home: "C:\\Users\\u", user: "u" });
const run = (path) => doctorLines({ backend: "native", socket: path }, { findHelper: () => "C:\\H.exe", platform: win }).then((l) => l.join("\n"));

test("doctor on Windows checks frame and png", async () => {
  const path = socketPath();
  const h = await fakeHelper(path, { health: () => ({ interactive: true, integrity: "medium", version: "0.2.2", pid: 7 }) });
  try {
    const lines = await run(path);
    assert.match(lines, /ui automation: ok/);
    assert.match(lines, /window capture: ok/);
    assert.match(lines, /frame and png: ok/);
    const frame = h.seen.find((r) => r.op === "frame");
    assert.equal(frame.app, "explorer.exe");
    assert.equal(frame.max_width, 1280);
  } finally { await h.close(); }
});

test("doctor on Windows says when the frame fails or is no PNG", async () => {
  for (const [frame, want] of [
    [() => { throw new Error("failed: PrintWindow failed"); }, /frame and png: unknown \(failed: PrintWindow failed\)/],
    [() => ({ png: Buffer.from("nope").toString("base64"), width: 1, height: 1 }), /frame and png: unknown \(not a PNG\)/],
  ]) {
    const path = socketPath();
    const h = await fakeHelper(path, { health: () => ({ interactive: true, integrity: "medium" }), frame });
    try { assert.match(await run(path), want); } finally { await h.close(); }
  }
});

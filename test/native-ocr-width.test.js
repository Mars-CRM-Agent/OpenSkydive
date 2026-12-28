import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeExecutor } from "../src/executor/native.js";
import { fakeHelper, socketPath, PNG } from "./native-fake.js";

// The Windows helper returns full frames: the service scales the picture and the OCR boxes together.
test("screenText with maxWidth scales the frame, its text boxes and the recorded size", async () => {
  const path = socketPath();
  const text = [{ text: "Piano roll", x: 1000, y: 400, width: 200, height: 40, confidence: 0.9 }];
  const h = await fakeHelper(path, { frame: () => ({ png: PNG.toString("base64"), width: 2560, height: 1440, text }) });
  const x = new NativeExecutor({ socket: path, timeoutMs: 2000, launchWaitMs: 2000 }, () => {}, { verify: null, scaleDown: async (png) => png });
  try {
    const shot = await x.screenText("FL64.exe", { maxWidth: 1280 });
    assert.deepEqual([shot.width, shot.height], [1280, 720]);
    assert.deepEqual(shot.text, [{ text: "Piano roll", x: 500, y: 200, width: 100, height: 20, confidence: 0.9 }]);
    assert.deepEqual(x.lastSize("FL64.exe"), { width: 1280, height: 720 });
    assert.equal((await x.screenText("FL64.exe")).width, 2560);
  } finally {
    await x.close();
    await h.close();
  }
});

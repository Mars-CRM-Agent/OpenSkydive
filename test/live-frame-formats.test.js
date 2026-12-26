// Live video frames reach the model on both helpers and both live models: the macOS and the Windows
// helper answer `frame` with `stream: true` as JPEG (StreamPull.swift, native-win/src/win/encode.rs),
// Doubao takes only JPEG and Gemini Live takes either. A frame a session refuses is logged by format
// and count, never dropped silently (v0.1.60 on Windows sent Doubao 0 of its frames without a word).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DoubaoBrain } from "../src/agent/doubao.js";
import { RealtimeBrain } from "../src/agent/realtime.js";
import { videoFor } from "../src/agent/video.js";

const manual = () => ({ setInterval: () => ({}), clearInterval() {} });
const JPEG = (n) => `/9j/${"A".repeat(8)}${n}`;
const PNG = (n) => `iVBORw0KGgo${n}`;

// Each helper's reply to a live frame request, numbered so every pull is a new picture.
const HELPERS = {
  mac: (n, args) => ({ seq: n, data: JPEG(n), mime: "image/jpeg", width: args.max_width, height: 600, streaming: true }),
  windows: (n, args) => ({ seq: 0, data: JPEG(n), mime: "image/jpeg", width: args.max_width, height: 576, streaming: false, capture: "wgc" }),
  "windows v0.1.60": (n) => ({ png: PNG(n), width: 1920, height: 1080, scale: 1, capture: "wgc", window: {} }),
};

class Helper {
  constructor(reply) { this.reply = reply; this.concurrent = true; this.n = 0; this.calls = []; }
  async op(op, args) { assert.equal(op, "frame"); this.calls.push(args); return this.reply(++this.n, args); }
  async reset() {}
}

const BRAINS = {
  doubao: () => new DoubaoBrain({ name: "doubao-live", apiKey: "k" }),
  gemini: () => new RealtimeBrain({ name: "gemini-live", model: "m" }),
};

// A brain with an open session that records what reaches the socket.
function open(make) {
  const brain = make(), wire = [];
  brain.ws = { readyState: 1, send: (m) => wire.push(JSON.parse(m)) };
  return { brain, wire };
}
const frameOf = (m) => m.image ?? m.realtimeInput?.video?.data;

async function run(helperName, brainName, pulls = 3) {
  const { brain, wire } = open(BRAINS[brainName]);
  const helper = new Helper(HELPERS[helperName]), logs = [];
  const pump = videoFor(brain, { engine: { x: helper }, log: (m) => logs.push(m) });
  assert.ok(pump, "live video runs on this pair");
  pump.timers = manual();
  pump.watch("Notepad");
  for (let i = 1; i < pulls; i++) { // watch() pulled the first
    await pump.inflight;
    brain.frameAt = 0; // Doubao takes two frames a second; the test does not wait out the gap
    await pump.tick();
  }
  await pump.stop();
  return { pump, wire: wire.map(frameOf).filter(Boolean), logs, helper };
}

for (const helper of ["mac", "windows"]) {
  for (const brain of ["doubao", "gemini"]) {
    test(`${helper} helper + ${brain}: live frames reach the session as JPEG, more with every new picture`, async () => {
      const r = await run(helper, brain, 3);
      assert.ok(r.helper.calls.every((a) => a.stream === true && a.max_width === 1024), "a capped stream request");
      assert.equal(r.wire.length, 3, "every new picture is sent");
      assert.equal(r.pump.sent, 3);
      assert.ok(r.wire.every((d) => d.startsWith("/9j/")), "JPEG frames");
      assert.deepEqual(r.logs, [], "nothing dropped");
    });
  }
}

test("a frame in a format the session refuses is logged by format and count, without its content", async () => {
  const r = await run("windows v0.1.60", "doubao", 4);
  assert.equal(r.wire.length, 0, "Doubao takes JPEG only");
  assert.equal(r.pump.dropped.get("image/png"), 4);
  assert.equal(r.logs.length, 2, "one line at the first drop, one with the count at the end");
  assert.match(r.logs[0], /image\/png/);
  assert.match(r.logs[1], /dropped 4 image\/png frames \(0 sent\)/);
  assert.ok(r.logs.every((l) => !l.includes("iVBOR")), "no picture data in the log");
});

test("Gemini Live takes the older PNG reply as it did before", async () => {
  const r = await run("windows v0.1.60", "gemini", 2);
  assert.deepEqual(r.wire, [PNG(1), PNG(2)]);
  assert.deepEqual(r.logs, []);
});

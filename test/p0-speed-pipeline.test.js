import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../src/engine.js";
import { observeApp } from "../src/screentext.js";
import { Shots } from "../src/agent/shots.js";
import { screenWindows, screenLine } from "../src/agent/screen.js";
import { AgentRun } from "../src/agent/loop.js";

// Minimal valid 1x1 JPEG (SOI + SOF0 with 640x480 + EOI) so imageSize() parses mime=image/jpeg.
function fakeJpeg(w = 640, h = 480) {
  return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, (h >> 8) & 0xff, h & 0xff, (w >> 8) & 0xff, w & 0xff, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9]);
}

test("P0-1: multi-call turn on the same app skips intermediate AX dumps and keeps the last one", async () => {
  let axCalls = 0;
  const x = {
    key: async () => "ok",
    ax: async () => { axCalls++; return `1 button Done (${axCalls})`; },
    reset: async () => {},
  };
  const engine = new Engine(x, { locate: async () => ({ x: 0, y: 0 }) });
  const rt = { engine, run: (fn) => fn(), endTurn: async () => {} };
  let turn = 0;
  const brain = {
    turn: async ({ onToolCall }) => {
      turn++;
      if (turn === 1) {
        onToolCall({ id: "c1", function: { name: "press_key", arguments: JSON.stringify({ app: "Finder", key: "Return" }) } });
        onToolCall({ id: "c2", function: { name: "press_key", arguments: JSON.stringify({ app: "Finder", key: "Tab" }) } });
        onToolCall({ id: "c3", function: { name: "press_key", arguments: JSON.stringify({ app: "Finder", key: "Return" }) } });
        return { text: "", ms: 10 };
      }
      return { text: "Done.", ms: 10 };
    },
  };
  const run = new AgentRun({ id: "t1", instruction: "test", brain, rt, emit: () => {}, verify: false });
  const res = await run.start();
  assert.equal(res.ok, true);
  assert.equal(axCalls, 1, "only the final call on Finder in the turn should run ax()");
});

test("P0-2: Shots.fit skips sips/encode when frame is already JPEG within maxWidth", async () => {
  let encodeCalls = 0;
  const shots = new Shots({ maxWidth: 1280, encode: async () => { encodeCalls++; return fakeJpeg(640, 480); } });
  const jpg = fakeJpeg(800, 600);
  const out = await shots.fit("Finder", jpg);
  assert.equal(out, jpg);
  assert.equal(encodeCalls, 0);
  assert.equal(shots.scaleOf("Finder"), 1);
});

test("P0-3: observeApp fetches AX and screenshot concurrently for open apps", async () => {
  const order = [];
  const jpg = fakeJpeg(800, 600);
  const x = {
    ax: async () => {
      order.push("ax:start");
      await new Promise((r) => setTimeout(r, 40));
      order.push("ax:end");
      return "1 button A\n2 button B\n3 button C\n4 button D\n5 text field E";
    },
    frame: async (_app, opts) => {
      order.push(`frame:start:${opts?.format ?? "png"}`);
      await new Promise((r) => setTimeout(r, 40));
      order.push("frame:end");
      return jpg;
    },
  };
  const res = await observeApp(x, { app: "Finder", screenshot: true, max_width: 1280, format: "jpeg" });
  assert.equal(res.png, jpg);
  assert.equal(order[0], "frame:start:jpeg");
  assert.equal(order[1], "ax:start");
});

test("P0-4: screenWindows uses helper windows op directly when available", async () => {
  const calls = [];
  const client = {
    call: async (op) => {
      calls.push(op);
      return { windows: [{ app: "Google Chrome", title: "2048" }, { app: "OpenSkydive", title: "Bar" }] };
    },
  };
  const wins = await screenWindows({ client });
  if (process.platform === "darwin" || process.platform === "win32") {
    assert.deepEqual(calls, ["windows"]);
    assert.equal(screenLine(wins), '[Screen: windows on screen, front first: Google Chrome "2048"]');
  } else {
    assert.deepEqual(wins, []);
  }
});

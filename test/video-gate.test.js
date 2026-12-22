import { test } from "node:test";
import assert from "node:assert/strict";
import { RealtimeBrain } from "../src/agent/realtime.js";
import { videoFor } from "../src/agent/video.js";

test("minTiles reaches the helper's frame op only when the provider sets it", async () => {
  const pulls = [];
  const x = { concurrent: true, op: async (op, args) => { pulls.push(args); return { seq: 1, data: "D", mime: "image/jpeg" }; }, reset: async () => {} };
  const rt = { engine: { x }, log() {} };
  await videoFor(new RealtimeBrain({ name: "rt", model: "m", video: { minTiles: 0 } }), rt).capture("a", 1024);
  await videoFor(new RealtimeBrain({ name: "rt", model: "m" }), rt).capture("a", 1024);
  assert.equal(pulls[0].min_tiles, 0, "0 turns the tile gate off");
  assert.equal("min_tiles" in pulls[1], false, "unset: the helper's default (3 tiles)");
});

test("Live usageMetadata is summed per generation, image tokens counted apart", () => {
  const b = new RealtimeBrain({ name: "rt", model: "m" });
  b.addUsage(undefined);
  // Shapes as gemini-3.1-flash-live-preview sent them on 2026-12-18.
  b.addUsage({ promptTokenCount: 142, responseTokenCount: 27, promptTokensDetails: [{ modality: "TEXT", tokenCount: 124 }] });
  b.addUsage({ promptTokenCount: 302, responseTokenCount: 24, promptTokensDetails: [{ modality: "TEXT", tokenCount: 134 }, { modality: "IMAGE", tokenCount: 60 }] });
  assert.deepEqual(b.usage, { prompt: 444, response: 51, image: 60, turns: 2 });
});

test("usage arriving after a toolCall ended the turn is still counted", async () => {
  const saved = globalThis.WebSocket;
  let sock;
  globalThis.WebSocket = class {
    constructor() { sock = this; this.readyState = 1; setImmediate(() => this.onopen?.()); }
    send(m) { if (JSON.parse(m).setup) setImmediate(async () => { await this.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) }); this.ready = true; }); }
    close() {}
  };
  try {
    const b = new RealtimeBrain({ name: "rt", model: "m", video: false });
    const said = b.turn({ messages: [{ role: "system", content: "S" }, { role: "user", content: "go" }], tools: [] });
    // Wait until setup completed: a fixed 10 ms sleep raced it on a loaded host.
    while (!sock?.ready) await new Promise((r) => setTimeout(r, 5));
    sock.onmessage({ data: JSON.stringify({ toolCall: { functionCalls: [{ id: "1", name: "observe", args: {} }] } }) });
    const r = await said;
    assert.equal(r.toolCalls.length, 1);
    await sock.onmessage({ data: JSON.stringify({ serverContent: { turnComplete: true }, usageMetadata: { promptTokenCount: 500, responseTokenCount: 9 } }) });
    assert.deepEqual(b.usage, { prompt: 500, response: 9, image: 0, turns: 1 });
    b.close();
  } finally { globalThis.WebSocket = saved; }
});

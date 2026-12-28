// A window that runs as administrator on Windows: its own picture to look at, or the refusal. Never the screen, on any
// way in: the agent's observe, a client's observe over MCP, and the frames of a live session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { observeApp } from "../src/screentext.js";
import { videoFor } from "../src/agent/video.js";
import { Runtime } from "../src/tools.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082", "hex");
const REFUSED = "native ax: permission: elevated (mmc.exe)";
const refuse = async () => { throw new Error(REFUSED); };
const executor = (frame, more = {}) => ({ concurrent: true, ax: refuse, frame, click: refuse, type: refuse, key: refuse, hash: refuse, reset: async () => {}, close: async () => {}, ...more });

for (const screenshot of [false, true]) test(`observe gives the picture of an elevated window alone (screenshot ${screenshot})`, async () => {
  const frames = [];
  const r = await observeApp(executor(async (app) => { frames.push(app); return PNG; }), { app: "mmc.exe", screenshot });
  assert.deepEqual([frames, r.png], [["mmc.exe"], PNG]);
  assert.match(r.text, /Read-only picture of the window of mmc\.exe/);
  assert.doesNotMatch(r.text, /main screen/);
});

for (const [name, frame] of [["refuses", refuse], ["fails", async () => { throw new Error("capture: no frame within 1.5 s"); }], ["gives none", async () => null]]) {
  for (const screenshot of [false, true]) test(`observe keeps the refusal when the picture ${name} (screenshot ${screenshot})`, async () => {
    await assert.rejects(() => observeApp(executor(frame), { app: "mmc.exe", screenshot }), (e) => e.message === REFUSED);
  });
}

test("observe reports other errors as they are", async () => {
  await assert.rejects(() => observeApp({ ax: async () => { throw new Error("native ax: not-found: no running app"); }, frame: async () => PNG }, { app: "missing.exe", screenshot: true }), /not-found/);
});

async function overMcp(x, args) {
  const rt = new Runtime({ mcpOutputMode: "compatible", pollMs: 10, logDir: "/tmp", provider: { name: "fake" }, executor: { backend: "native" } }, { executor: x, vision: {}, log: () => {} });
  const [a, b] = InMemoryTransport.createLinkedPair(), server = rt.server("test-client", "session:1"), client = new Client({ name: "test-client", version: "1" });
  await server.connect(b); await client.connect(a);
  try { return await client.callTool({ name: "observe", arguments: args }); } finally { await client.close(); await server.close(); }
}

test("over MCP: the window's picture, or an error without any picture", async () => {
  const seen = await overMcp(executor(async () => PNG), { app: "mmc.exe", screenshot: true });
  assert.equal(seen.content.filter((c) => c.type === "image").length, 1);
  const none = await overMcp(executor(refuse), { app: "mmc.exe", screenshot: true });
  assert.equal(none.isError, true);
  assert.match(none.content[0].text, /permission: elevated/);
  assert.equal(none.content.some((c) => c.type === "image"), false);
});

test("a live session gets no frame when the window's picture is refused, and the next app's frames again", async () => {
  const sent = [], asked = [];
  const op = async (name, { app, stream }) => { asked.push([name, app, stream]); if (app === "mmc.exe") await refuse(); return { data: "anBn", mime: "image/jpeg", seq: 0 }; };
  const pump = videoFor({ video: { fps: 0.01, maxWidth: 640 }, sendFrame: (data) => { sent.push(data); return true; } }, { engine: { x: { concurrent: true, op, reset: async () => {} } } });
  try {
    pump.watch("mmc.exe"); await pump.flush();
    assert.deepEqual(sent, []);
    pump.watch("notepad.exe"); await pump.flush(); await pump.flush();
    assert.deepEqual(sent, ["anBn"]);
    assert.ok(asked.every(([n, , stream]) => n === "frame" && stream === true));
  } finally { await pump.stop(); }
});

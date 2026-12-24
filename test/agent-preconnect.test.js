// preconnect.js: the Live socket warmed while the user speaks is reused, closed when unused, and never in the way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Preconnect, onEarly, warmTarget, preconnect } from "../src/agent/preconnect.js";
import { RealtimeBrain, liveUrl } from "../src/agent/realtime.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A WebSocket that opens or fails when told; sends nothing by itself.
class FakeWs {
  static made = [];
  constructor(url) { this.url = url; this.readyState = 0; this.closed = false; this.sent = []; FakeWs.made.push(this); }
  opened() { this.readyState = 1; this.onopen?.(); }
  failed() { this.readyState = 3; this.onerror?.(); this.onclose?.({}); }
  send(m) { this.sent.push(JSON.parse(m)); if (JSON.parse(m).setup) setImmediate(() => this.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) })); }
  close() { this.closed = true; this.readyState = 3; }
}
const pool = (ms = 1000) => { FakeWs.made = []; return new Preconnect({ open: (u) => new FakeWs(u), ms }); };

test("a warm socket is handed over once, with nothing sent on it", async () => {
  const p = pool();
  assert.equal(p.warm("wss://a"), true);
  FakeWs.made[0].opened();
  const ws = await p.take("wss://a");
  assert.equal(ws, FakeWs.made[0]);
  assert.deepEqual(ws.sent, []);
  assert.equal(await p.take("wss://a"), null);
  assert.equal(await pool().take("wss://other"), null);
});

test("a handshake still under way is waited for and then handed over", async () => {
  const p = pool();
  p.warm("wss://a");
  setTimeout(() => FakeWs.made[0].opened(), 10);
  assert.equal(await p.take("wss://a"), FakeWs.made[0]);
});

test("an unused socket closes after the warm time", async () => {
  const p = pool(20);
  p.warm("wss://a");
  FakeWs.made[0].opened();
  await sleep(50);
  assert.equal(FakeWs.made[0].closed, true);
  assert.equal(await p.take("wss://a"), null);
});

test("a failed handshake gives null, so the caller opens its own", async () => {
  const p = pool();
  p.warm("wss://a");
  setTimeout(() => FakeWs.made[0].failed(), 5);
  assert.equal(await p.take("wss://a"), null);
  const q = pool();
  q.warm("wss://a");
  FakeWs.made[0].failed();
  assert.equal(await q.take("wss://a"), null);
  assert.equal(new Preconnect({ open: () => { throw new Error("no network"); } }).warm("wss://a"), false);
});

test("warming twice in a row opens one socket; a take's later partials do not warm again", () => {
  const p = pool();
  const rt = live({ realtime: "gemini-live" });
  p.warm(warmTarget(rt));
  p.warm(warmTarget(rt));
  assert.equal(FakeWs.made.length, 1);
  const seen = new Set();
  for (const text of ["打", "打开", "打开计算器"]) onEarly(rt, { take: "t1", text }, p, seen);
  assert.equal(FakeWs.made.length, 1); // same url as the one already warm
  onEarly(rt, { take: "t1", drop: true }, p, seen);
  assert.equal(FakeWs.made[0].closed, true);
});

// A runtime whose live-video planner is the given provider.
const live = (extra, agent = { realtime: true, provider: "gl" }) => ({
  cfg: { agent, providers: [{ name: "gl", model: "gemini-3.1-flash-live-preview", apiKey: "k", ...extra }] },
});

test("only live video on the user's own Gemini key is warmed", () => {
  const saved = globalThis.WebSocket;
  globalThis.WebSocket ??= FakeWs;
  try {
    assert.equal(warmTarget(live({ realtime: "gemini-live" })), liveUrl({ apiKey: "k" }));
    assert.match(warmTarget(live({ realtime: "gemini-live" })), /^wss:\/\/generativelanguage\.googleapis\.com\/.*\?key=k$/);
    assert.equal(warmTarget(live({ realtime: "mars-live", baseUrl: "wss://mars.example" })), null);
    assert.equal(warmTarget(live({ realtime: "doubao" })), null);
    assert.equal(warmTarget(live({ realtime: "gemini-live", video: false })), null);
    assert.equal(warmTarget(live({ realtime: "gemini-live" }, { realtime: false, provider: "gl" })), null);
    assert.equal(warmTarget(live({}, { provider: "gl" })), null);
  } finally { globalThis.WebSocket = saved; }
});

test("connect() uses the warm socket, and opens its own when the warm one failed", async () => {
  const saved = globalThis.WebSocket;
  globalThis.WebSocket = class extends FakeWs { constructor(u) { super(u); setImmediate(() => this.opened()); } };
  try {
    const cfg = { name: "gl", model: "m", apiKey: "k" };
    for (const fail of [false, true]) {
      FakeWs.made = [];
      preconnect.warm(liveUrl(cfg));
      const warm = FakeWs.made[0];
      if (fail) warm.failed(); else await sleep(5);
      const b = new RealtimeBrain(cfg);
      await b.connect([{ role: "system", content: "SYS" }], []);
      assert.equal(FakeWs.made.length, fail ? 2 : 1);
      assert.equal(b.ws, fail ? FakeWs.made[1] : warm);
      assert.ok(b.ws.sent[0].setup);
      b.close();
    }
  } finally { globalThis.WebSocket = saved; preconnect.close("test"); }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { NativeExecutor } from "../src/executor/native.js";
import { NativeClient } from "../src/executor/native/client.js";
import { CdpBridge } from "../src/executor/cdp.js";
import { withConsentScope } from "../src/consent/gate.js";
import { Engine } from "../src/engine.js";

const platform = { name: "win32" };

test("Stop during app resolution does not enqueue a native click, including a vision click", async () => {
  for (const direct of [true, false]) {
    const ctl = new AbortController();
    const calls = [];
    const executor = new NativeExecutor({}, undefined, {
      platform, cdp: null,
      names: { resolve: async () => { ctl.abort(new Error("stopped")); return "editor.exe"; } },
      client: { async call(op) { calls.push(op); return {}; } },
    });
    const engine = new Engine(executor, null);
    const step = direct ? { click: [10, 20] } : { locate_click: "button" };
    const located = direct ? null : { point: [10, 20], size: [100, 100] };
    await assert.rejects(engine.act("Editor", step, located, { signal: ctl.signal }), /stopped/);
    assert.deepEqual(calls, []);
  }
});

test("Stop after browser mouse move suppresses the press, with no native fallback", async () => {
  const ctl = new AbortController(), sent = [];
  const cdp = new CdpBridge();
  cdp.resolvePort = async () => 42;
  cdp.session = async () => ({ ws: { send: async (_, e) => {
    sent.push(e.type);
    ctl.abort(new Error("stopped"));
  } } });
  const x = new NativeExecutor({}, undefined, { platform, cdp, client: { call: async () => sent.push("native") } });
  await assert.rejects(withConsentScope({ signal: ctl.signal }, () => x.click("browser.exe", [1, 2])), /stopped/);
  assert.deepEqual(sent, ["mouseMoved"]);
});

test("Stop after a browser press sends its release but never the second press", async () => {
  const ctl = new AbortController(), sent = [];
  const cdp = new CdpBridge();
  cdp.resolvePort = async () => 42;
  cdp.session = async () => ({ ws: { send: async (_, e) => {
    sent.push(e.type);
    if (e.type === "mousePressed") ctl.abort(new Error("stopped"));
  } } });
  await assert.rejects(cdp.tryOp("click", { app: "browser.exe", target: [2, 3], count: 2 }, { signal: ctl.signal }), /stopped/);
  assert.deepEqual(sent, ["mouseMoved", "mousePressed", "mouseReleased"]);
});

test("Stop while a helper connects sends no request", async () => {
  const ctl = new AbortController();
  const client = new NativeClient({});
  client.open = async () => { ctl.abort(new Error("stopped")); return { write: () => assert.fail("sent") }; };
  await assert.rejects(client.call("click", {}, { signal: ctl.signal }), /stopped/);
});

test("Stop cancels only that request and waits for the original reply before releasing the lane", async () => {
  const sent = [], ctl = new AbortController();
  const client = new NativeClient({});
  client.open = async () => ({ write: (s) => sent.push(JSON.parse(s)) });
  const a = client.call("click", {}, { signal: ctl.signal });
  const b = client.call("click", {});
  await new Promise((resolve) => setImmediate(resolve));
  ctl.abort();
  assert.deepEqual(sent, [{ id: 1, op: "click", cancellable: true }, { id: 2, op: "click" }, { op: "cancel", cancel_id: 1 }]);
  assert.equal(client.pending.size, 2);
  client.data('{"id":2,"ok":true}\n{"id":1,"ok":false,"error":"stopped"}\n');
  await assert.rejects(a, /stopped/);
  assert.equal((await b).ok, true);
  assert.equal(client.pending.size, 0);
  assert.equal(getEventListeners(ctl.signal, "abort").length, 0);
});

test("A completed request releases its abort listener and cannot be cancelled later", async () => {
  const ctl = new AbortController(), sent = [];
  const client = new NativeClient({});
  client.open = async () => ({ write: (s) => {
    sent.push(JSON.parse(s));
    client.data('{"id":1,"ok":true}\n');
  } });
  await client.call("window", {}, { signal: ctl.signal });
  assert.equal(getEventListeners(ctl.signal, "abort").length, 0);
  ctl.abort();
  assert.equal(sent.length, 1);
});

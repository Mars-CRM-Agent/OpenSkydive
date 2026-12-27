import { test } from "node:test";
import assert from "node:assert/strict";
import { CdpSocket } from "../src/web-core/cdp-ws.js";
import { WebPage } from "../src/web-core/web-cdp.js";

function harness() {
  const socket = new CdpSocket("ws://127.0.0.1:1/");
  const page = (id) => new WebPage(socket, id);
  const sent = [];
  socket.send = async (name, params, ms, session) => { sent.push([name, session]); };
  function send(sessionId, method, params) {
    const payload = Buffer.from(JSON.stringify({ sessionId, method, params }));
    const header = Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255]);
    socket.buf = Buffer.concat([header, payload]);
    socket.drain();
  }
  return { socket, page, send, sent };
}
const req = { requestId: "1", request: { url: "http://localhost/test", method: "GET" } };

test("page observation isolates request ids, records redirects and lets subscribers stop independently", async () => {
  const { send, page, sent, socket } = harness();
  const events = [], sibling = [];
  const a = await page("a").observe(e => events.push(e));
  const b = await page("b").observe(e => sibling.push(e));
  assert.deepEqual(sent.slice(0, 3), ["Network", "Runtime", "Inspector"].map(d => [d + ".enable", "a"]));
  for (const id of ["a", "b"]) send(id, "Network.requestWillBeSent", req);
  send("a", "Network.requestWillBeSent", { ...req, redirectResponse: { status: 301 } });
  send("a", "Network.responseReceived", { requestId: "1", response: { status: 404 } });
  send("a", "Network.loadingFinished", { requestId: "1" });
  await a.waitForIdle({ idleMs: 5 });
  assert.deepEqual(events, [301, 404].map(status => ({ type: "finished", ...req.request, status })));
  await assert.rejects(b.waitForIdle({ idleMs: 0, timeoutMs: 20 }), /timeout/);
  a.stop();
  send("b", "Network.loadingFailed", { requestId: "1", errorText: "failed" });
  assert.deepEqual(sibling, [{ type: "failed", ...req.request, error: "failed" }]);
  await b.waitForIdle({ idleMs: 0 });
  b.stop();
  assert.equal(socket.listeners.size, 0);
});

test("a canceled request retains the browser error and cancellation flag", async () => {
  const { send, page } = harness();
  const events = [];
  const observer = await page("a").observe(e => events.push(e));
  send("a", "Network.requestWillBeSent", req);
  send("a", "Network.responseReceived", { requestId: "1", response: { status: 200 } });
  send("a", "Network.loadingFailed", { requestId: "1", errorText: "net::ERR_ABORTED", canceled: true });
  await observer.waitForIdle({ idleMs: 0 });
  observer.stop();
  assert.deepEqual(events, [{ type: "failed", ...req.request, status: 200, error: "net::ERR_ABORTED", canceled: true }]);
});

test("direct pages deliver exceptions and error messages only until cancellation", async () => {
  const { send, page } = harness();
  const events = [];
  const a = await page().observe(e => events.push(e));
  send(undefined, "Runtime.exceptionThrown", { exceptionDetails: { exception: { description: "boom" } } });
  for (const type of ["log", "error"]) send(undefined, "Runtime.consoleAPICalled", { type, args: [{ value: "oops" }, { value: 0 }] });
  const waiting = a.waitForIdle();
  a.stop();
  a.stop();
  await assert.rejects(waiting, /stopped/);
  send(undefined, "Runtime.exceptionThrown", { exceptionDetails: { text: "later" } });
  assert.deepEqual(events, [{ type: "exception", text: "boom" }, { type: "console", text: "oops 0" }]);
});

test("traffic restarts a quiet window and target loss rejects pending waits", async () => {
  const { send, page, socket } = harness();
  const a = await page("a").observe(() => {});
  const b = await page("b").observe(() => {});
  const waiting = a.waitForIdle({ idleMs: 5, timeoutMs: 25 });
  send("a", "Network.requestWillBeSent", req);
  await assert.rejects(waiting, /timeout/);
  const both = [a.waitForIdle(), b.waitForIdle()];
  send("a", "Inspector.targetCrashed");
  await assert.rejects(both[0], /ended/);
  assert.equal(socket.listeners.size, 1);
  socket.close();
  await assert.rejects(both[1], /closed/);
});

test("enabling a domain or consuming an event can fail without breaking other listeners", async () => {
  const { socket, page, send } = harness();
  const failed = page("a");
  failed.send = async () => { throw new Error("enable failed"); };
  await assert.rejects(failed.observe(() => {}), /enable failed/);
  assert.equal(socket.listeners.size, 0);
  const a = await page("a").observe(() => { throw new Error("consumer"); });
  let count = 0;
  const b = await page("a").observe(() => count++);
  send("a", "Runtime.exceptionThrown", { exceptionDetails: { text: "error" } });
  await assert.rejects(a.waitForIdle(), /consumer/);
  assert.equal(count, 1);
  b.stop();
});

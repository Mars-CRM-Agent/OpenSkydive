import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { CdpSocket } from "../src/web-core/cdp-ws.js";
import { ElementBlocked, WebPage } from "../src/web-core/web-cdp.js";
import { webRoute } from "../src/executor/web-route.js";
import { checkSecureTyping } from "../src/secrets/field.js";

function deliver(socket, message) {
  const payload = Buffer.from(JSON.stringify(message));
  assert.ok(payload.length < 126);
  socket.buf = Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  socket.drain();
}

for (const event of [
  { method: "Target.detachedFromTarget", sessionId: "parent", params: { sessionId: "a" } },
  { method: "Inspector.targetCrashed", sessionId: "a" },
]) {
  test(event.method + " rejects all and only the affected session's requests", async () => {
    const socket = new CdpSocket("ws://127.0.0.1:1/test");
    socket.sendFrame = () => {};
    const a = new WebPage(socket, "a");
    const b = new WebPage(socket, "b");
    const expired = [a.send("Runtime.evaluate"), a.send("Page.captureScreenshot")];
    const other = b.send("Runtime.evaluate");
    const root = socket.send("Target.getTargets");
    deliver(socket, event);
    assert.equal(socket.pending.size, 2);
    deliver(socket, { id: 3, sessionId: "b", result: { value: 1 } });
    deliver(socket, { id: 4, result: { targetInfos: [] } });
    for (const promise of expired) await assert.rejects(promise, /detached|crashed/);
    await assert.rejects(a.send("Runtime.evaluate"), /closed/);
    assert.deepEqual(await other, { value: 1 });
    assert.deepEqual(await root, { targetInfos: [] });
    assert.equal(socket.pending.size, 0);
  });
}

test("an explicitly disabled target cannot trigger native fallback or retain web focus", async () => {
  const calls = [];
  const page = {
    clickText(name) {
      if (name === "Save") throw new ElementBlocked("disabled");
      return { tag: "input", label: name };
    },
    insertText() { calls.push("web"); },
    close() {},
  };
  const x = webRoute({ clickText() { calls.push("native click"); }, type() { calls.push("native type"); } },
    { open: async () => page });
  await x.clickText("Google Chrome", "Name");
  await assert.rejects(x.clickText("Google Chrome", "Save"), { code: "disabled" });
  await x.type("Google Chrome", "test");
  assert.deepEqual(calls, ["native type"]);
});

test("the password guard follows the focused path through alternating frames and open shadow roots", async () => {
  const field = { type: "password" };
  const child = { activeElement: { shadowRoot: { activeElement: field } } };
  const document = { activeElement: { shadowRoot: { activeElement: { contentDocument: child } } } };
  const open = async () => ({
    call: fn => runInNewContext(`(${fn})()`, { document }),
    close() {},
  });
  const check = () => checkSecureTyping({}, "Microsoft Edge", { open });
  await assert.rejects(check(), /password field/);
  field.type = "text";
  field.autocomplete = "section-user current-password";
  await assert.rejects(check(), /password field/);
  field.autocomplete = "username";
  await check();
});

test("an unpainted background control on macOS requests one frame before checking stability again", async t => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  t.after(() => Object.defineProperty(process, "platform", platform));
  for (const state of ["unpainted", "already painted", "capture failed", "blocked after paint", "Windows"]) {
    Object.defineProperty(process, "platform", { ...platform, value: state === "Windows" ? "win32" : "darwin" });
    const calls = [];
    const page = new WebPage({ async send(method, params, _ms, id) {
      assert.equal(id, "frame");
      calls.push(method);
      if (method === "Page.captureScreenshot") {
        assert.equal(params.clip.width * params.clip.height, 1);
        if (state === "capture failed") throw Error("capture failed");
      }
    } }, "frame");
    page.call = async () => {
      if (calls.length && state === "blocked after paint") return { blocked: "disabled" };
      return { tag: "button", label: "Next", rect: [0, 0, 20, 20], x: 10, y: 10, needsPaint: state !== "already painted" };
    };
    if (state === "blocked after paint") await assert.rejects(page.clickText("Next"), { code: "disabled" });
    else await page.clickText("Next");
    assert.deepEqual(calls, [
      ...(state === "already painted" || state === "Windows" ? [] : ["Page.captureScreenshot"]),
      ...Array(state === "blocked after paint" ? 0 : 3).fill("Input.dispatchMouseEvent"),
    ]);
  }
});

test("an element that moves must settle before sending fractional mouse events", async () => {
  const events = [];
  const page = new WebPage({ async send(m, p) { events.push([m, p.x, p.y]); } });
  const positions = [1, 10.375, 10.375];
  page.call = async () => {
    const x = positions.shift();
    return { label: "Mini", tag: "button", x, y: 17.5, rect: [x - 1, 16, 2, 3] };
  };
  await page.clickText("Mini");
  assert.equal(positions.length, 0);
  assert.deepEqual(events, Array(3).fill(["Input.dispatchMouseEvent", 10.375, 17.5]));
});

test("a temporary miss or a different label cannot redirect the click", async () => {
  const page = new WebPage(null);
  const hit = { label: "Save", tag: "button", x: 50, y: 20, rect: [0, 0, 100, 40] };
  const changed = { ...hit, label: "Save another" };
  const samples = [hit, null, changed, changed, hit, hit];
  page.call = async () => samples.shift();
  page.clickAt = () => assert.equal(samples.length, 0);
  assert.equal(await page.clickText("Save"), hit);
});

test("the native route cannot bypass a failed hit test", async () => {
  for (const reason of ["modal", "obscured or moving", "disappeared"]) {
    let invoked = false;
    const page = { clickText() { throw new ElementBlocked(reason); }, close() {} };
    const x = webRoute({ clickText() { invoked = true; } }, { open: async () => page });
    await assert.rejects(x.clickText("Google Chrome", "Choose"), { code: "blocked" });
    assert.equal(invoked, false);
  }
});

test("marked shots end their temporary capture and remove the overlay on screenshot failure", async () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  try {
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    for (const hidden of [true, false]) {
      const calls = [];
      const page = new WebPage({ send(method, params, ms, session) {
        assert.equal(session, "test");
        calls.push(method);
        if (method === "Page.captureScreenshot") throw new Error("capture failed");
        return Promise.resolve({});
      } }, "test");
      page.call = async fn => {
        if (String(fn).includes("document.hidden")) return hidden;
        calls.push(String(fn).includes("?.remove()") ? "remove" : "mark");
      };
      await assert.rejects(page.markedShot([]), /capture failed/);
      assert.deepEqual(calls, hidden
        ? ["Page.startScreencast", "mark", "Page.captureScreenshot", "Page.stopScreencast", "remove"]
        : ["mark", "Page.captureScreenshot", "remove"]);
    }
  } finally { Object.defineProperty(process, "platform", platform); }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { activePort, envPorts, openBackground, openPage, WebPage } from "../src/web-core/web-cdp.js";
import { webRoute } from "../src/executor/web-route.js";
import { webMark } from "../src/point/web.js";

process.env.OPENSKYDIVE_CONFIG = join(mkdtempSync(join(tmpdir(), "osd-web-")), "config.json"); // every browser on

// A fake CDP socket: answers by method, records what was sent.
function fakeWs(answers = {}) {
  const sent = [];
  return { sent, connected: true, async connect() {}, close() { this.closed = true; },
    async send(method, params, _t, sessionId) { sent.push({ method, params, sessionId }); const a = answers[method]; return typeof a === "function" ? a(params) : a ?? {}; } };
}

test("the DevTools port comes from the env or the browser's DevToolsActivePort file", () => {
  assert.deepEqual([...envPorts("chrome=9222, edge=x,brave=9333")], [["chrome", 9222], ["brave", 9333]]);
  const read = (f) => { assert.equal(f, join(homedir(), "Library", "Application Support", "Google", "Chrome", "DevToolsActivePort")); return "9229\n/devtools/browser/abc\n"; };
  assert.deepEqual(activePort("chrome", { os: "darwin", read }), { port: 9229, path: "/devtools/browser/abc" });
  assert.deepEqual(activePort("edge", { os: "win32", env: { LOCALAPPDATA: "C:\\L" }, read: (f) => { assert.match(f, /Microsoft\\Edge\\User Data/); return "9300\n/devtools/browser/x"; } }), { port: 9300, path: "/devtools/browser/x" });
  assert.equal(activePort("safari", { os: "darwin", read }), null, "Safari has no DevTools port");
  assert.equal(activePort("chrome", { os: "darwin", read: () => { throw new Error("ENOENT"); } }), null);
});

test("a page opens from the HTTP list, or from the browser socket with an attached session", async () => {
  const ws = fakeWs();
  const page = await openPage("chrome", { ports: new Map([["chrome", 9222]]), json: async () => [{ type: "page", url: "devtools://x", webSocketDebuggerUrl: "ws://127.0.0.1:9222/a" }, { type: "page", id: "T1", url: "https://deepseek.com", webSocketDebuggerUrl: "ws://127.0.0.1:9222/b" }], connect: (u) => { assert.equal(u, "ws://127.0.0.1:9222/b"); return ws; } });
  assert.ok(page instanceof WebPage);
  const bws = fakeWs({ "Target.getTargets": { targetInfos: [{ type: "page", targetId: "P", url: "https://x" }] }, "Target.attachToTarget": { sessionId: "S" } });
  const p2 = await openPage("chrome", { ports: new Map(), active: () => ({ port: 9229, path: "/devtools/browser/abc" }), json: async () => { throw new Error("404"); }, connect: () => bws });
  await p2.insertText("hi");
  assert.deepEqual(bws.sent.at(-1), { method: "Input.insertText", params: { text: "hi" }, sessionId: "S" });
  assert.equal(await openPage("chrome", { ports: new Map(), active: () => null }), null, "no port: no page");
});

test("openBackground opens a background tab, waits for its title, and later actions go to that leased tab", async () => {
  const ws = fakeWs({ "Target.createTarget": { targetId: "L1" }, "Target.attachToTarget": { sessionId: "tab" },
    "Page.getFrameTree": { frameTree: { frame: { url: "https://chat.deepseek.com/" } } }, "Target.getTargetInfo": { targetInfo: { title: "DeepSeek", url: "https://chat.deepseek.com/" } } });
  const r = await openBackground("edge", "https://chat.deepseek.com", { ports: new Map([["edge", 9300]]), json: async () => ({ webSocketDebuggerUrl: "ws://127.0.0.1:9300/browser" }), connect: () => ws, sleep: async () => {} });
  assert.deepEqual(r, { title: "DeepSeek", url: "https://chat.deepseek.com/" });
  assert.deepEqual(ws.sent[0], { method: "Target.createTarget", params: { url: "https://chat.deepseek.com", background: true }, sessionId: undefined });
  assert.equal(ws.sent.find((c) => c.method === "Page.getFrameTree").sessionId, "tab");
  let used = null;
  await openPage("edge", { ports: new Map([["edge", 9300]]), json: async () => [{ type: "page", id: "F", url: "https://front", webSocketDebuggerUrl: "ws://127.0.0.1:9300/front" }, { type: "page", id: "L1", url: "https://chat.deepseek.com/", webSocketDebuggerUrl: "ws://127.0.0.1:9300/lease" }], connect: (u) => { used = u; return fakeWs(); } });
  assert.equal(used, "ws://127.0.0.1:9300/lease");
});

test("the web route clicks by element over CDP, types only after its own click, and falls back otherwise", async () => {
  const calls = [];
  const x = { async clickText(app, t) { calls.push(["native-click", app, t]); return "ok"; }, async type(app, t) { calls.push(["native-type", app, t]); return "ok"; }, async click(app) { calls.push(["native-coord", app]); return "ok"; } };
  const page = { found: true, async clickText(t) { calls.push(["web-click", t]); return this.found ? { tag: "button", label: t } : null; }, async insertText(t) { calls.push(["web-type", t]); }, close() {} };
  webRoute(x, { open: async (id) => (id === "chrome" ? page : null) });
  assert.equal(await x.type("Google Chrome", "before any click"), "ok");
  assert.match(await x.clickText("Google Chrome", "Send"), /web element <button> "Send"/);
  await x.type("Google Chrome", "hello");
  await x.click("Google Chrome", [1, 1]);
  await x.type("Google Chrome", "into the address bar");
  await x.clickText("Safari", "Send");
  page.found = false;
  await x.clickText("Google Chrome", "Nowhere");
  assert.deepEqual(calls, [["native-type", "Google Chrome", "before any click"], ["web-click", "Send"], ["web-type", "hello"], ["native-coord", "Google Chrome"],
    ["native-type", "Google Chrome", "into the address bar"], ["native-click", "Safari", "Send"], ["web-click", "Nowhere"], ["native-click", "Google Chrome", "Nowhere"]]);
});

test("a point shot in a web page keeps the page with the element under the pointer boxed and numbered", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "osd-webmark-")), "01-web.png");
  let marks = null;
  const page = { async viewport() { return { x: 100, y: 180, dpr: 2, url: "https://chat.deepseek.com/" }; },
    async elementAt(x, y) { assert.deepEqual([x, y], [400, 220]); return { rect: [380, 200, 60, 40], tag: "button", label: "Send" }; },
    async markedShot(m) { marks = m; return Buffer.from("PNG"); }, close() {} };
  const r = await webMark({ app: "Google Chrome", x: 500, y: 400, n: 1, words: "这个按钮", file }, { open: async () => page, os: "darwin" });
  assert.deepEqual(r, { file, tag: "button", label: "Send", url: "https://chat.deepseek.com/" });
  assert.deepEqual(marks, [{ n: 1, rect: [380, 200, 60, 40], note: "这个按钮" }]);
  assert.equal(readFileSync(file, "utf8"), "PNG");
  assert.equal(await webMark({ app: "Notes", x: 1, y: 1, n: 1, file }, { open: async () => page }), null, "not a browser");
  assert.equal(await webMark({ app: "Safari", x: 1, y: 1, n: 1, file: file + "2" }, { open: async () => null }), null, "no CDP");
  assert.ok(!existsSync(file + "2"));
});

test("a gateway lease endpoint is used as is: its HTTP list and its browser socket, never a port of its own", async () => {
  const urls = [];
  const ws = fakeWs({ "Target.createTarget": { targetId: "T9" }, "Target.attachToTarget": { sessionId: "tab" },
    "Page.getFrameTree": { frameTree: { frame: { url: "https://example.test/" } } }, "Target.getTargetInfo": { targetInfo: { title: "Fixture", url: "https://example.test/" } } });
  const json = async (u) => { urls.push(u); return u.endsWith("/json/version") ? { webSocketDebuggerUrl: "ws://127.0.0.1:23114/lease/abc/devtools/browser/x" } : [{ type: "page", id: "T9", url: "https://example.test/", webSocketDebuggerUrl: "ws://127.0.0.1:23114/lease/abc/devtools/page/T9" }]; };
  const r = await openBackground("chrome", "https://example.test/", { endpoint: "http://127.0.0.1:23114/lease/abc/", json, connect: () => ws, sleep: async () => {}, active: () => assert.fail("no port discovery") });
  assert.equal(r.title, "Fixture");
  let used = null;
  await openPage("chrome", { endpoint: "http://127.0.0.1:23114/lease/abc", json, connect: (u) => { used = u; return fakeWs(); }, active: () => assert.fail("no port discovery") });
  assert.deepEqual(urls, ["http://127.0.0.1:23114/lease/abc/json/version", "http://127.0.0.1:23114/lease/abc/json/list"]);
  assert.equal(used, "ws://127.0.0.1:23114/lease/abc/devtools/page/T9");
});

test("openBackground never turns an uncommitted tab or a URL-only timeout into a page", async () => {
  for (const targetInfo of [{ title: "New Tab", url: "about:blank" }, { title: "example.com", url: "https://example.com/" },
    { title: "https://example.com/", url: "https://example.com/" }, { title: "Error", url: "chrome-error://chromewebdata/" }]) {
    const ws = fakeWs({ "Target.createTarget": { targetId: "T" }, "Target.getTargetInfo": { targetInfo },
      "Target.attachToTarget": { sessionId: "tab" }, "Page.getFrameTree": { frameTree: { frame: { url: "chrome-error://chromewebdata/", unreachableUrl: targetInfo.url } } } });
    const result = await openBackground("edge", "https://example.com/", { ports: new Map([["edge", 9300]]), timeoutMs: 0,
      json: async () => ({ webSocketDebuggerUrl: "ws://127.0.0.1:9300/browser" }), connect: () => ws });
    assert.equal(result.title, null);
    assert.equal(ws.closed, true);
  }
});

test("losing the new target after creation reports failure without a native retry", async () => {
  const ws = fakeWs({ "Target.createTarget": { targetId: "T" }, "Target.attachToTarget": () => { throw new Error("closed"); } });
  const result = await openBackground("chrome", "https://example.test/", { ports: new Map([["chrome", 9300]]),
    json: async () => ({ webSocketDebuggerUrl: "ws://127.0.0.1:9300/browser" }), connect: () => ws });
  assert.equal(result.title, null);
  assert.equal(ws.closed, true);
});

test("stop closes a pending background lookup without retrying the address in front", async () => {
  const ctl = new AbortController();
  const ws = fakeWs({ "Target.createTarget": { targetId: "stop" }, "Target.attachToTarget": { sessionId: "tab" },
    "Target.getTargetInfo": { targetInfo: { title: "", url: "about:blank" } } });
  const wait = openBackground("chrome", "https://example.com/", {
    ports: new Map([["chrome", 9222]]), json: async () => ({ webSocketDebuggerUrl: "ws://localhost" }),
    connect: () => ws, signal: ctl.signal, timeoutMs: 1000,
  });
  setImmediate(() => ctl.abort(new Error("stopped")));
  await assert.rejects(wait, /stopped/);
  assert.ok(ws.closed);
  assert.equal(ws.sent.filter((s) => s.method === "Target.getTargetInfo").length, 1);
});

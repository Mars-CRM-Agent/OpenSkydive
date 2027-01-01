import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { CdpBridge, isHighRiskApp, parseKeySpec, parseEnvPorts } from "../src/executor/cdp.js";
import { assertLoopback } from "../src/executor/cdp-ws.js";
import { NativeExecutor } from "../src/executor/native.js";
import { win32Platform } from "../src/platform/win32.js";
import { fakeHelper, socketPath } from "./native-fake.js";

// Minimal local mock CDP server (HTTP /json/list + RFC 6455 WS echo/recorder) on 127.0.0.1:0.
function startMockCdp(dpr = 2) {
  const seen = [];
  const server = createServer((req, res) => {
    if (req.url === "/json/list") {
      const { port } = server.address();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([{ type: "page", title: "Mock", webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/1` }]));
      return;
    }
    res.writeHead(404).end();
  });
  server.on("upgrade", (req, sock) => {
    const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let buf = Buffer.alloc(0);
    sock.on("data", (c) => {
      buf = Buffer.concat([buf, c]);
      while (buf.length >= 6) {
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 8) return; len = buf.readUInt16BE(2); off = 4; }
        if (buf.length < off + 4 + len) return;
        const mask = buf.subarray(off, off + 4);
        const payload = Buffer.from(buf.subarray(off + 4, off + 4 + len));
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
        buf = buf.subarray(off + 4 + len);
        const msg = JSON.parse(payload.toString("utf8"));
        seen.push(msg);
        const result = msg.method === "Runtime.evaluate" ? { result: { value: dpr } } : {};
        const out = Buffer.from(JSON.stringify({ id: msg.id, result }));
        const head = out.length < 126 ? Buffer.from([0x81, out.length]) : Buffer.from([0x81, 126, out.length >> 8, out.length & 255]);
        sock.write(Buffer.concat([head, out]));
      }
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, port: server.address().port, seen })));
}

test("CDP refuses high-risk apps and non-loopback URLs", async () => {
  for (const app of ["iexplore.exe", "windowsterminal.exe", "termius.exe", "1password.exe", "keepassxc.exe"]) {
    assert.equal(isHighRiskApp(app), true, `${app} must be high risk`);
  }
  for (const app of ["code.exe", "Cursor", "ComfyUI.exe"]) {
    assert.equal(isHighRiskApp(app), false, `${app} should not be high risk`);
  }
  assert.throws(() => assertLoopback("http://192.168.1.10:9222/json/list"), /non-loopback/);
  assert.doesNotThrow(() => assertLoopback("http://127.0.0.1:9222/json/list"));
});

test("CDP parses key specs and env port maps", () => {
  assert.deepEqual(parseKeySpec("super+a"), { key: "a", code: "KeyA", vk: 65, text: undefined, modifiers: 2 });
  assert.deepEqual(parseKeySpec("ctrl+shift+Tab"), { key: "Tab", code: "Tab", vk: 9, text: "\t", modifiers: 10 });
  assert.deepEqual(parseKeySpec("Return"), { key: "Enter", code: "Enter", vk: 13, text: "\r", modifiers: 0 });
  const m = parseEnvPorts("code=9222, comfyui.exe=9223");
  assert.equal(m.get("code.exe"), 9222);
  assert.equal(m.get("comfyui.exe"), 9223);
});

test("CdpBridge drives click, type, key, scroll, drag over loopback with DPR scaling and refuses high-risk apps", async () => {
  const { server, port, seen } = await startMockCdp(2);
  const cdp = new CdpBridge(() => {}, { ports: { "code.exe": port, "wt.exe": port } });
  try {
    // A high-risk app (a terminal) is refused even if a port is configured; browsers are not high-risk (#65)
    assert.equal(await cdp.tryOp("click", { app: "wt.exe", target: [100, 100] }), null);
    assert.equal(seen.length, 0);

    // Click scales 200x100 by DPR=2 -> 100x50 CSS pixels
    const rClick = await cdp.tryOp("click", { app: "code.exe", target: [200, 100], button: "left", count: 1 });
    assert.deepEqual(rClick, { ok: true, via: "cdp" });
    const pressed = seen.find((m) => m.method === "Input.dispatchMouseEvent" && m.params.type === "mousePressed");
    assert.equal(pressed.params.x, 100);
    assert.equal(pressed.params.y, 50);

    // Type splits \n into Enter key and sends Unicode via Input.insertText
    await cdp.tryOp("type", { app: "code.exe", text: "Hi 你好 🙂\nNext" });
    const inserts = seen.filter((m) => m.method === "Input.insertText").map((m) => m.params.text);
    assert.deepEqual(inserts, ["Hi 你好 🙂", "Next"]);
    assert.ok(seen.some((m) => m.method === "Input.dispatchKeyEvent" && m.params.key === "Enter"));

    // Scroll sends mouseWheel
    await cdp.tryOp("scroll", { app: "code.exe", target: [100, 200], direction: "down", pages: 1 });
    const wheel = seen.find((m) => m.method === "Input.dispatchMouseEvent" && m.params.type === "mouseWheel");
    assert.equal(wheel.params.deltaY, 600);
  } finally {
    cdp.close();
    server.close();
  }
});

test("NativeExecutor prefers CDP when available and falls back to helper otherwise", async () => {
  const calls = [];
  const fakeClient = { connected: false, call: async (op, args) => { calls.push({ op, args }); return { ok: true }; }, close: () => {} };
  const fakeCdp = {
    tryOp: async (op, args) => (args.app === "code.exe" ? { ok: true, via: "cdp" } : null),
    close: () => {},
  };
  const ex = new NativeExecutor({}, () => {}, { client: fakeClient, cdp: fakeCdp, names: { resolve: async (a) => a } });
  await ex.type("code.exe", "hello");
  assert.equal(calls.length, 0, "CDP handled code.exe without hitting helper");
  await ex.type("cursor.exe", "hello");
  assert.equal(calls.length, 1, "cursor.exe without CDP fell through to helper");
  assert.equal(calls[0].op, "type");
});

test("only a matching running Windows package bypasses port discovery", async () => {
  const notepad = { pid: 42, image: "notepad.exe", aumid: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" };
  const paint = { pid: 84, image: "mspaint.exe", aumid: "Microsoft.Paint_8wekyb3d8bbwe!App" };
  for (const [app, process, skip] of [
    ["Notepad", notepad, true], ["MSPaint.exe", paint, true],
    ["notepad", { ...notepad, aumid: "Other_8wekyb3d8bbwe!App" }, false],
    ["notepad", { ...notepad, image: "code.exe" }, false],
    ["notepad", { ...notepad, pid: 0 }, false],
    ["notepad", { pid: 42 }, false], // old helper
    ["notepad", null, false],
  ]) {
    let probes = 0;
    const cdp = new CdpBridge(undefined, {
      ports: {}, identify: async () => { if (!process) throw Error("offline"); return process; },
      probePort: async () => { probes++; return null; },
    });
    assert.equal(await cdp.tryOp("type", { app, text: "hello" }), null);
    assert.equal(probes, skip ? 0 : 1, JSON.stringify(process));
  }
});

test("recheck identity across restarts, including reuse of a PID or a cached port", async () => {
  const native = { pid: 42, image: "notepad.exe", aumid: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" };
  let current = native, probes = 0;
  const cdp = new CdpBridge(undefined, { ports: {}, identify: async () => current, probePort: async () => 9000 + ++probes });
  assert.equal(await cdp.resolvePort("notepad"), null);
  current = { ...native, pid: 43, aumid: null };
  assert.equal(await cdp.resolvePort("notepad"), 9001);
  current = { ...current, pid: 44 };
  assert.equal(await cdp.resolvePort("notepad"), 9002);
  current = { ...native, pid: 44 };
  assert.equal(await cdp.resolvePort("notepad"), null);
  current = { ...current, aumid: null };
  assert.equal(await cdp.resolvePort("notepad"), 9003);
});

test("a running process is probed once; a restart, an unidentified target or a failed probe asks again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  let current = { pid: 7, image: "explorer.exe" }, answer = null, probes = 0;
  const cdp = new CdpBridge(undefined, { ports: {}, identify: async () => current, probePort: async () => { probes++; return answer; } });
  const ask = async () => { t.mock.timers.tick(60_000); return cdp.resolvePort("explorer"); };
  assert.equal(await ask(), null);
  assert.equal(await ask(), null);
  assert.equal(probes, 1, "same process: the answer is kept past 5 s");
  current = { pid: 8, image: "explorer.exe" }; answer = 9222;
  assert.equal(await ask(), 9222);
  assert.equal(await ask(), 9222);
  assert.equal(probes, 2, "a restarted app is probed once more");
  current = { pid: 9, image: "explorer.exe" }; answer = undefined; // PowerShell failed or timed out
  assert.equal(await ask(), null);
  answer = 9333;
  assert.equal(await ask(), 9333, "a failed probe is not kept for the process");
  current = { pid: 9, image: "other.exe" };
  await ask(); await ask();
  assert.equal(probes, 5, "the process the helper names is the key, whatever the app was called");
});

test("an app named by its Start menu id or display name is probed by its process, once", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const asked = [], calc = { pid: 7, image: "calculatorapp.exe", aumid: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App" };
  const cdp = new CdpBridge(undefined, { ports: {}, identify: async () => calc, probePort: async (img) => { asked.push(img); return null; } });
  for (const app of ["Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "Calculator", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"]) {
    t.mock.timers.tick(60_000);
    assert.equal(await cdp.resolvePort(app), null);
  }
  assert.deepEqual(asked, ["calculatorapp.exe"]);
});

test("the helper's debug_port is taken with no query; a high-risk process behind another name is refused", async () => {
  let id = { pid: 7, image: "code.exe", debug_port: 9222 }, probes = 0;
  const cdp = new CdpBridge(undefined, { ports: {}, identify: async () => id, probePort: async () => { probes++; return 9999; } });
  assert.equal(await cdp.resolvePort("Visual Studio Code"), 9222);
  id = { ...id, debug_port: 0 };
  assert.equal(await cdp.resolvePort("Visual Studio Code"), null);
  assert.equal(probes, 0);
  id = { pid: 8, image: "WindowsTerminal.exe", debug_port: 9222 };
  assert.equal(await cdp.resolvePort("My Shell"), null, "never a terminal, whatever it is called");
});

test("browser, Electron and WebView2 inputs retain discovery, and explicit ports take priority", async () => {
  const probes = [], identities = [];
  const cdp = new CdpBridge(undefined, {
    ports: { notepad: 9224 }, identify: async (app) => identities.push(app),
    probePort: async (image) => { probes.push(image); return null; },
  });
  const apps = ["chrome.exe", "code.exe", "msedgewebview2.exe"];
  for (const app of apps) assert.equal(await cdp.tryOp("type", { app, text: "hello" }), null);
  assert.equal(await cdp.resolvePort("notepad"), 9224);
  assert.deepEqual(probes, apps);
  assert.deepEqual(identities, apps);
});

test("on Windows every input asks the helper which process is the target before it acts", async () => {
  const path = socketPath();
  const h = await fakeHelper(path, { pid: () => ({ pid: 7, image: "explorer.exe" }) });
  const x = new NativeExecutor({ socket: path, timeoutMs: 2000 }, () => {}, { verify: null, platform: win32Platform({ env: {}, home: "C:\\Users\\u", user: "u" }) });
  let probes = 0;
  x.cdp.probePort = async () => { probes++; return null; }; // no PowerShell, no debugging port
  try {
    await x.click("explorer", [1, 2]);
    await x.type("explorer", "a");
    await x.key("explorer", "Return");
    await x.drag("explorer", [1, 2], [3, 4]);
    await x.scroll("explorer", [1, 2], "down", 1);
    assert.deepEqual(h.ops(), ["click", "type", "key", "drag", "scroll"].flatMap((op) => ["pid", op]));
    assert.equal(probes, 1, "the port is probed once for one process");
  } finally {
    await x.close();
    await h.close();
  }
});

// Progressive tool discovery tests: list_apps -> search_actions -> get_action_guide -> execute_action.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Runtime, TOOLS } from "../src/tools.js";
import { listApps, searchActions, getActionGuide, executeAction, isDrawAction } from "../src/discovery/index.js";

const parse = (res) => JSON.parse(res.content[0].text);

// Minimal valid RGBA PNG encoder for synthetic canvas detection tests.
function makePng(width, height, pixelFn) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = pixelFn(x, y);
      const o = y * (width * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) {
      c ^= byte;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function fakeRuntime(extraExec = {}) {
  const calls = [];
  const executor = {
    concurrent: true,
    ax: async (app) => { calls.push(["ax", app]); return "0 window Main"; },
    frame: async (app, opts) => {
      calls.push(["frame", app, opts]);
      // 120x100 image: dark toolbar at top (y < 20), white canvas below (y >= 20, x 10..110)
      return makePng(120, 100, (x, y) => (y >= 20 && x >= 10 && x < 110 ? [255, 255, 255] : [30, 30, 30]));
    },
    strokes: async (app, lines) => { calls.push(["strokes", app, lines.length]); return lines[0].length - 1; },
    drawFront: async (app, lines) => { calls.push(["drawFront", app, lines.length]); return { segments: lines.length }; },
    hash: async () => "h1",
    reset: async (...args) => { calls.push(["reset", ...args]); },
    close: async () => {},
    ...extraExec,
  };
  const dir = mkdtempSync(join(tmpdir(), "osd-disc-"));
  const rt = new Runtime({ provider: {}, executor: {}, pollMs: 10, logDir: dir }, { executor, vision: {}, log: () => {}, deskDir: dir });
  return { rt, calls, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("TOOLS exposes fixed 6-tool surface without per-capability bloat", () => {
  assert.deepEqual(TOOLS.map((t) => t.name), ["observe", "act", "list_apps", "search_actions", "get_action_guide", "execute_action"]);
  const act = TOOLS.find((t) => t.name === "act");
  assert.ok(act.description.length < 3500, `act description should stay lean, got ${act.description.length}`);
  assert.doesNotMatch(act.description, /christmas-tree/);
  assert.match(act.description, /search_actions/);
});

test("list_apps browses domains with filtering, pagination, and platform availability", () => {
  const all = parse(listApps({}, { platform: "darwin" }));
  assert.equal(all.ok, true);
  assert.deepEqual(all.data.map((d) => d.app), ["excel", "jianying", "canvas", "desk", "providers", "point"]);
  assert.equal(all.nextCursor, null);
  for (const d of all.data) assert.equal("inputSchema" in d, false);

  const p1 = parse(listApps({ limit: 2 }, { platform: "darwin" }));
  assert.equal(p1.data.length, 2);
  assert.equal(p1.nextCursor, "2");
  const p2 = parse(listApps({ limit: 2, cursor: p1.nextCursor }, { platform: "darwin" }));
  assert.equal(p2.data.length, 2);
  assert.equal(p2.nextCursor, "4");

  const zh = parse(listApps({ query: "剪映" }, { platform: "darwin" }));
  assert.deepEqual(zh.data.map((d) => d.app), ["jianying"]);

  const win = parse(listApps({}, { platform: "win32" }));
  const winExcel = win.data.find((d) => d.app === "excel");
  assert.equal(winExcel.available, false);
  assert.match(winExcel.reason, /macOS/);
  assert.equal(win.data.find((d) => d.app === "desk").available, true);

  assert.equal(listApps({ cursor: "bad" }).isError, true);
  assert.equal(listApps({ limit: 0 }).isError, true);
});

test("search_actions returns <=5 compact summaries without schemas", () => {
  const jy = parse(searchActions({ query: "jianying" }, { platform: "darwin" }));
  assert.equal(jy.ok, true);
  assert.equal(jy.data.length, 5, "default cap must be <=5");
  for (const item of jy.data) {
    assert.deepEqual(Object.keys(item).sort(), ["app", "available", "description", "id"]);
  }

  const chart = parse(searchActions({ query: "chart", app: "excel" }, { platform: "darwin" }));
  assert.equal(chart.data[0].id, "excel.chart");

  const win = parse(searchActions({ query: "write", app: "excel" }, { platform: "win32" }));
  assert.equal(win.data[0].available, false);
  assert.match(win.data[0].reason, /darwin/);

  assert.equal(searchActions({ query: "" }).isError, true);
  assert.equal(searchActions({ query: "a".repeat(257) }).isError, true);
  assert.equal(searchActions({ query: "chart", app: "unknown" }).isError, true);
  assert.equal(searchActions({ query: "chart", limit: 25 }).isError, true);
});

test("get_action_guide returns full schema, dynamic notes, and rejects unknown ids", () => {
  const g = parse(getActionGuide({ action_id: "excel.fill" }, { platform: "darwin" }));
  assert.equal(g.ok, true);
  assert.equal(g.data.id, "excel.fill");
  assert.equal(g.data.inputSchema.type, "object");
  assert.match(g.data.notes, /christmas-tree/);
  assert.equal(g.data.example.action_id, "excel.fill");

  const miss = getActionGuide({ action_id: "excel.nope" });
  assert.equal(miss.isError, true);
  assert.equal(parse(miss).error, "unknown_action");
});

test("execute_action validates before touching executor and runs desk.status + jianying.plan", async () => {
  const { rt, calls, cleanup } = fakeRuntime();
  try {
    const unk = await rt.call("execute_action", { action_id: "no.such" });
    assert.equal(unk.isError, true);
    assert.equal(parse(unk).error, "unknown_action");

    const unavail = await executeAction(rt, { action_id: "excel.chart", input: { data: "A1:B2" } }, "test", {}, { platform: "win32" });
    assert.equal(unavail.isError, true);
    assert.equal(parse(unavail).error, "action_unavailable");

    // excel.chart exists on macOS only: on Windows it is unavailable before its input is looked at.
    const bad = await executeAction(rt, { action_id: "excel.chart", input: { type: "bogus" } }, "test", {}, { platform: "darwin" });
    assert.equal(bad.isError, true);
    assert.equal(parse(bad).error, "invalid_input");

    const noApp = await rt.call("execute_action", { action_id: "canvas.detect", input: {} });
    assert.equal(noApp.isError, true);
    assert.equal(parse(noApp).error, "invalid_input");

    const desk = await rt.call("execute_action", { action_id: "desk.status", input: {} });
    assert.equal(desk.isError, undefined);
    const deskJson = parse(desk);
    assert.equal(deskJson.ok, true);
    assert.equal(deskJson.desk.holder, null);
    assert.ok("lanes" in deskJson);

    const plan = await rt.call("execute_action", {
      action_id: "jianying.plan",
      input: { fps: 30, clips: [{ name: "voice.wav", at: 0.5 }], cursors: 2 },
    });
    assert.equal(plan.isError, undefined);
    assert.match(parse(plan).plan, /voice\.wav/);

    assert.equal(calls.length, 0, "validation, desk.status, and jianying.plan must not touch the executor");
  } finally { cleanup(); }
});

test("execute_action runs canvas.detect and canvas.strokes through Runtime lanes and reset", async () => {
  const { rt, calls, cleanup } = fakeRuntime();
  try {
    const det = await rt.call("execute_action", { action_id: "canvas.detect", app: "Notes", input: { max_width: 120 } });
    assert.equal(det.isError, undefined);
    const dj = parse(det);
    assert.equal(dj.ok, true);
    assert.deepEqual(dj.frame, { width: 120, height: 100 });
    assert.ok(dj.canvas && dj.canvas.width >= 90 && dj.canvas.height >= 70);
    assert.deepEqual(calls.map((c) => c[0]), ["frame", "reset"]);

    calls.length = 0;
    const st = await rt.call("execute_action", { action_id: "canvas.strokes", app: "Preview", input: { lines: [[[10, 10], [50, 50]]] } });
    assert.equal(st.isError, false);
    assert.deepEqual(calls.map((c) => c[0]), ["strokes", "reset"]);
    assert.equal(isDrawAction("execute_action", { action_id: "canvas.draw" }), true);
    assert.equal(isDrawAction("execute_action", { action_id: "canvas.strokes" }), false);
  } finally { cleanup(); }
});

test("execute_action enforces per-client app grants on canvas.detect", async () => {
  const { rt, calls, cleanup } = fakeRuntime();
  try {
    const grant = { id: "tok-1", allowedApps: ["com.apple.calculator"] };
    const denied = await rt.call("execute_action", { action_id: "canvas.detect", app: "Notes", input: {} }, "test", { grant });
    assert.equal(denied.isError, true);
    assert.equal(calls.length, 0);
  } finally { cleanup(); }
});

test("backward compatibility: observe and act continue working directly", async () => {
  const { rt, cleanup } = fakeRuntime();
  try {
    const obs = await rt.call("observe", { app: "Notes" });
    assert.equal(obs.isError, undefined);
    assert.match(obs.content[0].text, /0 window Main/);

    const act = await rt.call("act", { app: "Preview", steps: [{ strokes: [[[10, 10], [20, 20]]] }], state: "none" });
    assert.equal(act.isError, false);
    assert.equal(parse(act).ok, true);
  } finally { cleanup(); }
});

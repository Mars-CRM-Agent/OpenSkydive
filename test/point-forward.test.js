// Point shots, second round: early answers for the live ring, captions redrawn at the end of a take,
// the forward mode, the Orca terminal target and the visible paste into an app (docs/point-shots.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pointConfig } from "../src/point/config.js";
import { Points } from "../src/point/index.js";
import { pointLine, withPointShots } from "../src/point/context.js";
import { matchTerminal, sendToTerminal, terminalLine } from "../src/point/forward.js";
import { pasteParts, sendToApp } from "../src/point/paste.js";
import { winKeys } from "../src/point/paste-win32.js";
import { forwardPoints, wantsForward, FORWARD_POINTS_PROPERTIES } from "../src/point/agent-tool.js";
import { encodePng } from "../src/executor/native/png.js";

const png = () => encodePng({ width: 4, height: 3, data: Buffer.alloc(48, 200) });
const tmp = () => mkdtempSync(join(tmpdir(), "osd-point2-"));

// A shooter that grabs, then waits for `drawn` before it finishes drawing.
function slowShoot(log) {
  let release;
  const drawn = new Promise((ok) => { release = ok; });
  const shoot = async (args, paths) => {
    writeFileSync(paths.shot, png());
    log.push(`grab ${args.n}`);
    args.onGrab?.();
    await drawn;
    writeFileSync(paths.marked, png()); writeFileSync(paths.closeup, png());
    log.push(`drawn ${args.n}`);
    return { x: args.x, y: args.y, px: 10, py: 20, scale: 2, width: 100, height: 80, display: { x: 0, y: 0, width: 50, height: 40 } };
  };
  return { shoot, release: () => release() };
}

test("early capture: the answer comes once the raw shot is on disk; the mark is kept after drawing", async () => {
  const log = [];
  const { shoot, release } = slowShoot(log);
  const p = new Points({ ...pointConfig({}, {}), dir: tmp() }, { shoot, remark: null });
  const r = await p.capture({ x: 5, y: 6, said: "把这个", source: "voice", early: true });
  assert.equal(r.early, true);
  assert.equal(r.mark.n, 1);
  assert.deepEqual(log, ["grab 1"]);
  assert.equal(p.get(r.batch).marks.length, 0);
  release();
  await p.queue;
  assert.deepEqual(log, ["grab 1", "drawn 1"]);
  const m = p.get(r.batch).marks[0];
  assert.equal(m.caption, "1. 把这个");
  assert.equal(m.image.scale, 2);
});

test("describe: live marks are drawn again with the words heard until the next mark, the last with the whole request", async () => {
  const remarks = [];
  const shoot = async (a, paths) => { for (const f of Object.values(paths)) writeFileSync(f, png()); return { x: a.x, y: a.y, px: 1, py: 2, scale: 1, width: 4, height: 3 }; };
  const p = new Points({ ...pointConfig({}, {}), dir: tmp() }, { shoot, remark: async (a) => { remarks.push(a.caption); } });
  const one = await p.capture({ x: 1, y: 1, said: "把这个", source: "voice" });
  await p.capture({ x: 2, y: 2, said: "把这个放到这里", source: "voice", batch: one.batch });
  await p.capture({ x: 3, y: 3, said: "agent words", source: "agent", batch: one.batch });
  p.describe(one.batch, "把这个放到这里，然后发给 ChatGPT");
  await p.queue;
  assert.deepEqual(remarks, ["1. 把这个放到这里", "2. agent words"]);
  assert.equal(p.get(one.batch).marks[0].caption, "1. 把这个放到这里");
});

test("config and context: forward mode, app keys and the planner line", async () => {
  const c = pointConfig({}, { point: { forward: { mode: "paste", target: "app", terminal: "build", apps: { Antigravity: { keys: ["cmd+l", 3] } } } } });
  assert.equal(c.forward.mode, "paste");
  assert.equal(c.forward.target, "orca"); // app is never the automatic target
  assert.equal(c.forward.terminal, "build");
  assert.deepEqual(c.forward.apps, { Antigravity: { keys: ["cmd+l"] } });
  assert.equal(pointConfig({}, {}).forward.mode, "background");
  const shoot = async (a, paths) => { for (const f of Object.values(paths)) writeFileSync(f, png()); return { x: 1, y: 1, px: 1, py: 1, width: 4, height: 3 }; };
  const p = new Points({ ...pointConfig({}, {}), dir: tmp() }, { shoot, remark: null });
  const r = await p.capture({ x: 1, y: 1, said: "这个", source: "voice" });
  const ctx = await withPointShots(p, "把这个贴到 ChatGPT", { point: { batch: r.batch, mode: "paste" } });
  assert.equal(ctx.point.mode, "paste");
  assert.match(pointLine(ctx), /forward mode: paste/);
  assert.equal(wantsForward([{ role: "user", content: "把这个贴到 ChatGPT" }]), true);
  assert.deepEqual(FORWARD_POINTS_PROPERTIES.target.enum, ["orca", "terminal", "model", "app"]);
});

const batch = { batch: "b1", dir: "/p/b1", request: "看看这个\n效果", marks: [{ n: 1, said: "这个", marked: "/p/b1/01-marked.png" }, { n: 2, marked: "/p/b1/02-marked.png" }] };

test("terminal: a title names one live terminal; the forward is one line and Enter", async () => {
  const listing = JSON.stringify({ result: { terminals: [
    { handle: "term_a", title: "Build bot", connected: true, writable: true },
    { handle: "term_b", title: "build logs", connected: false },
    { handle: "term_c", title: "Docs", connected: true, writable: true },
  ] } });
  assert.equal(matchTerminal("build", listing), "term_a");
  assert.equal(matchTerminal("term_zz", ""), "term_zz");
  assert.equal(matchTerminal("o", listing), null);
  const line = terminalLine(batch, null, "测试");
  assert.doesNotMatch(line, /\n/);
  assert.match(line, /^测试 看看这个 效果 \[OpenSkydive point shots: 2 marked image\(s\), newest \/p\/b1\/02-marked\.png ; notes \/p\/b1\/notes\.md\]$/);
  const calls = [];
  const run = (cli, args, opts, cb) => { calls.push(args); cb(null, args[1] === "list" ? listing : '{"ok":true}', ""); };
  const r = await sendToTerminal(batch, { terminal: "build", cli: "orca", run });
  assert.equal(r.to, "term_a");
  assert.deepEqual(calls[1].slice(0, 4), ["terminal", "send", "--terminal", "term_a"]);
  assert.ok(calls[1].includes("--enter"));
  await assert.rejects(sendToTerminal(batch, { terminal: "nothing", cli: "orca", run }), /no single live terminal/);
});

test("app: the newest images and the words go to the platform paster; nothing is sent", async () => {
  assert.deepEqual(pasteParts(batch, null), { images: ["/p/b1/01-marked.png", "/p/b1/02-marked.png"], text: "看看这个\n效果" });
  const got = [];
  const darwin = async (a) => { got.push(a); return { images: a.images.length, text: true }; };
  const r = await sendToApp(batch, { app: "ChatGPT", message: "加到产品里", keys: ["cmd+l"], os: "darwin", darwin });
  assert.deepEqual(got[0], { app: "ChatGPT", keys: ["cmd+l"], send: false, images: ["/p/b1/01-marked.png", "/p/b1/02-marked.png"], text: "加到产品里" });
  assert.match(r.reply, /not sent/);
  const darwinSent = async (a) => { got.push(a); return { images: a.images.length, text: true, sent: a.send }; };
  const sent = await sendToApp(batch, { app: "DeepSeek", message: "开始做", send: true, os: "darwin", darwin: darwinSent });
  assert.equal(got.at(-1).send, true);
  assert.match(sent.reply, /sent with Return/);
  await assert.rejects(sendToApp(batch, { os: "darwin", darwin }), /no app/);
  await assert.rejects(sendToApp(batch, { app: "X", os: "linux" }), /not available on linux/);
  assert.deepEqual(winKeys("ctrl+l"), [0x11, 0x4c]);
  assert.deepEqual(winKeys("ctrl+shift+F2"), [0x11, 0x10, 0x71]);
  assert.throws(() => winKeys("ctrl+nope"), /unknown key/);
});

test("forward: target app and terminal route through Points with the configured keys; the result line names them", async () => {
  const shoot = async (a, paths) => { for (const f of Object.values(paths)) writeFileSync(f, png()); return { x: 1, y: 1, px: 1, py: 1, width: 4, height: 3 }; };
  const seen = [];
  const send = {
    app: async (b, o) => { seen.push(["app", o.app, o.keys]); return { target: "app", to: o.app, reply: "pasted 1 image(s) into Antigravity; not sent" }; },
    terminal: async (b, o) => { seen.push(["terminal", o.terminal]); return { target: "terminal", to: "term_x" }; },
  };
  const cfg = pointConfig({}, { point: { forward: { terminal: "build", apps: { Antigravity: { keys: ["cmd+l"] } } } } });
  const p = new Points({ ...cfg, dir: tmp() }, { shoot, remark: null, send });
  await p.capture({ said: "这个", source: "agent" });
  assert.match(await forwardPoints(p, { target: "app", to: "antigravity" }), /input box of antigravity/);
  await p.capture({ said: "这个", source: "agent" });
  assert.match(await forwardPoints(p, { target: "terminal" }), /Orca terminal term_x/);
  assert.deepEqual(seen, [["app", "antigravity", ["cmd+l"]], ["terminal", "build"]]);
});

test("app (macOS): an app that opens slowly gets a second bringUp; other failures do not", async () => {
  const { pasteDarwin } = await import("../src/point/paste.js");
  let ups = 0;
  const up = async () => { if (++ups === 1) throw new Error("ChatGPT did not come to the front"); return { pid: 7 }; };
  const post = async (a) => JSON.stringify({ images: a.images.length, text: !!a.text, pid: a.pid });
  assert.deepEqual(await pasteDarwin({ app: "ChatGPT", images: ["/a.png"], text: "x" }, { up, post, retryMs: 1 }), { images: 1, text: true, pid: 7 });
  assert.equal(ups, 2);
  await assert.rejects(pasteDarwin({ app: "X", images: [], text: "" }, { up: async () => { throw new Error("no such app"); }, post, retryMs: 1 }), /no such app/);
});

test("planner tools: a run carrying point shots is offered forward_points whatever the words; 发到 counts as sending", async () => {
  const { toolsFor } = await import("../src/agent/tools.js");
  const names = (msgs, o) => toolsFor(msgs, o).map((t) => t.function.name);
  const said = [{ role: "user", content: "我要把这个效果加到我们的产品当中" }];
  assert.equal(names(said).includes("forward_points"), false);
  assert.equal(names(said, { shots: true }).includes("forward_points"), true);
  assert.equal(names([{ role: "user", content: "把这个发到 Orca 的 build 终端" }]).includes("forward_points"), true);
});

test("Windows paste: CLIXML errors read as words; the script names variables before a colon safely", async () => {
  const { psError, pasteScript } = await import("../src/point/paste-win32.js");
  const err = '#< CLIXML\r\n<Objs Version="1.1.0.1"><S S="Error">no open window of ChatGPT_x000D__x000A_</S><S S="Error">At line:1</S></Objs>';
  assert.equal(psError(err), "no open window of ChatGPT At line:1");
  assert.equal(psError("plain error\nmore"), "plain error");
  const ps = Buffer.from(pasteScript(), "base64").toString("utf16le");
  assert.doesNotMatch(ps, /"[^"]*\$[A-Za-z]+:[^"]*"/); // "$name:" in a string is a drive-qualified variable in PowerShell
});

test("app: a name split or re-cased by speech finds the one installed app", async () => {
  const { looseAppName } = await import("../src/point/paste.js");
  const list = (d) => (d === "/A" ? ["MarsDataAI.app", "Safari.app"] : ["DeepSeek Harness.app", "notes.txt"]);
  assert.equal(looseAppName("Mars Data AI", ["/A", "/B"], list), "MarsDataAI");
  assert.equal(looseAppName("deepseek harness", ["/A", "/B"], list), "DeepSeek Harness");
  assert.equal(looseAppName("DeepSeek-Harness.app", ["/A", "/B"], list), "DeepSeek Harness");
  assert.equal(looseAppName("Doubao", ["/A", "/B"], list), null);
  assert.equal(looseAppName("x", ["/missing"], () => { throw new Error("ENOENT"); }), null);
});

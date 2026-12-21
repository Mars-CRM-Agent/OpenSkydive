import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { deictics, isDeictic } from "../src/point/deixis.js";
import { pointConfig, defaultPointDir } from "../src/point/config.js";
import { Points } from "../src/point/index.js";
import { withPointShots, pointLine } from "../src/point/context.js";
import { bodyOf, homeChat, matchBot, orcaCli, sendToOrca, subjectOf } from "../src/point/forward.js";
import { forwardPoints, wantsForward } from "../src/point/agent-tool.js";
import { pointRoute } from "../src/point/http.js";
import { pointOp } from "../src/discovery/catalog-point.js";
import { encodePng } from "../src/executor/native/png.js";
import { withContext } from "../src/agent/thread.js";
import { toolsFor, toPlan } from "../src/agent/tools.js";

const png = () => encodePng({ width: 4, height: 3, data: Buffer.alloc(4 * 3 * 4, 200) });
// A shooter that writes small PNGs and reports the point it was given (or a fixed "pointer now").
const fakeShoot = (calls = []) => async (args, paths) => {
  calls.push(args);
  for (const p of Object.values(paths)) writeFileSync(p, png());
  return { x: args.x ?? 500, y: args.y ?? 300, px: 1000, py: 600, scale: 2, width: 2880, height: 1800 };
};
const make = (over = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "osd-point-"));
  const cfg = { ...pointConfig({}, {}), dir, ...over.cfg };
  return new Points(cfg, { shoot: fakeShoot(over.calls), long: over.long ?? null, send: over.send, now: over.now });
};

test("deictic words: Chinese and English pointing words count, fillers and grammar do not", () => {
  for (const t of ["我要把这个效果加到我们的产品当中", "把那个挪到这里", "move this here", "Put it there.", "这里的配色"]) assert.equal(isDeictic(t), true, t);
  for (const t of ["打开计算器", "I think that works", "there is a bug", "那个，帮我打开微信", "open Safari"]) assert.equal(isDeictic(t), false, t);
  assert.deepEqual(deictics("把那个挪到这里").map((d) => d.word), ["那个", "这里"]);
});

test("config: default folder per OS, env and config.json override, forward settings", () => {
  assert.match(defaultPointDir("darwin", {}, "/Users/u"), /Library\/Application Support\/OpenSkydive\/Points$/);
  assert.match(defaultPointDir("win32", { LOCALAPPDATA: "C:\\L" }, "C:\\U"), /OpenSkydive[\\/]Points$/);
  const c = pointConfig({ OPENSKYDIVE_POINT_DIR: "/tmp/p" }, { point: { forward: { target: "model", bot: "QA bot" }, caption: false } }, "darwin");
  assert.equal(c.dir, "/tmp/p");
  assert.equal(c.caption, false);
  assert.deepEqual([c.forward.target, c.forward.bot, c.forward.chat], ["model", "QA bot", "home"]);
  assert.equal(pointConfig({}, { point: { forward: { target: "email" } } }).forward.target, "orca");
});

test("capture: shots of one request share a batch folder with notes.md and numbered files", async () => {
  const calls = [];
  const points = make({ calls });
  const a = await points.capture({ x: 120, y: 80, said: "我要这个效果", source: "voice", app: "Safari" });
  const b = await points.capture({ said: "放到这里", source: "click" });
  assert.equal(a.batch, b.batch);
  assert.deepEqual([a.mark.n, b.mark.n], [1, 2]);
  assert.deepEqual(calls.map((c) => c.caption), ["1. 我要这个效果", "2. 放到这里"]);
  assert.deepEqual([calls[0].x, calls[1].x], [120, null]); // no x/y: the pointer where it is now
  for (const k of ["shot", "marked", "closeup"]) assert.ok(existsSync(b.mark[k]), k);
  assert.match(b.mark.marked, /02-marked\.png$/);
  const notes = readFileSync(join(a.dir, "notes.md"), "utf8");
  assert.match(notes, /## 1\. 我要这个效果/);
  assert.match(notes, /over Safari, at screen \(120, 80\); marked by voice/);
  assert.match(notes, /marked by a click/);
  assert.equal(points.list()[0].marks.length, 2);
});

test("capture: a batch closes once forwarded, and after ten idle minutes", async () => {
  let now = Date.parse("2026-12-21T10:00:00Z");
  const sent = [];
  const points = make({ now: () => now, send: { orca: async (b, o) => { sent.push({ b, o }); return { target: "orca", to: `bot:${o.bot}`, chat: o.chat }; } } });
  const a = await points.capture({ said: "这个" });
  const r = await points.forward({ to: "Test bot", message: "demo" });
  assert.equal(r.to, "bot:Test bot");
  assert.equal(sent[0].o.chat, "home");
  assert.equal(points.get(a.batch).forwarded[0].ok, true);
  now += 1000;
  const b = await points.capture({ said: "这里" });
  assert.notEqual(b.batch, a.batch);
  now += 11 * 60 * 1000;
  const c = await points.capture({ said: "那里" });
  assert.notEqual(c.batch, b.batch);
});

test("forward: a failed send is recorded and the batch stays open", async () => {
  const points = make({ send: { orca: async () => { throw new Error("no bot"); } } });
  const a = await points.capture({ said: "这个" });
  await assert.rejects(points.forward({}), /no bot/);
  assert.equal(points.get(a.batch).forwarded[0].ok, false);
  const b = await points.capture({ said: "这里" });
  assert.equal(b.batch, a.batch);
});

test("forward: no Orca bot of that name but an installed app: pasted into the app and sent", async () => {
  const pasted = [];
  const points = make({ send: {
    orca: async () => { throw new Error("orca: no chat found for bot DeepSeek Harness"); },
    app: async (b, o) => { pasted.push(o); return { target: "app", to: o.app, reply: "pasted" }; },
    findApp: (n) => (n === "DeepSeek Harness" ? "DeepSeek Harness" : null),
  } });
  const a = await points.capture({ said: "这个" });
  const r = await points.forward({ target: "orca", to: "DeepSeek Harness" });
  assert.equal(r.to, "DeepSeek Harness");
  assert.equal(pasted[0].send, true);
  const rec = points.get(a.batch).forwarded[0];
  assert.deepEqual([rec.target, rec.ok], ["app", true]);
  await points.capture({ said: "那里" });
  await assert.rejects(points.forward({ target: "orca", to: "Nobody" }), /no chat found|no bot/);
});

test("orca: the CLI gets a handoff to the bot with the notes as body", async () => {
  const points = make();
  const a = await points.capture({ said: "我要把这个效果加到我们的产品当中" });
  const b = points.get(a.batch);
  let seen;
  const listing = `"bot:Mars项目" (claude)  id address: bot:1\n"bot:OpenSkydive项目" (claude)  id address: bot:2\nbot:Relip (claude)  id address: bot:3\n`;
  const chats = "chat:11111111-2222-3333-4444-555555555555  Home Chat (current)  active 8m ago\n";
  const run = (cli, args, opts, cb) => {
    if (args[0] === "bot" && args[1] === "list") return cb(null, listing, "");
    if (args[0] === "bot" && args[1] === "chats") { seen.chatsFor = args[3]; return cb(null, chats, ""); }
    seen.args = args; seen.env = opts.env; cb(null, "sent msg_1", "");
  };
  seen = {};
  assert.equal(matchBot("OpenSkydive", listing), "OpenSkydive项目");
  assert.equal(matchBot("relip", listing), "Relip");
  assert.equal(matchBot("项目", listing), "项目"); // two bots match: left as said
  assert.equal(matchBot("QA", ""), "QA");
  const r = await sendToOrca(b, { bot: "OpenSkydive", message: "演示，无需处理", cli: "/x/orca", run });
  assert.equal(seen.chatsFor, "OpenSkydive项目");
  assert.deepEqual(seen.args.slice(0, 4), ["agent", "send", "orca_session_id:11111111-2222-3333-4444-555555555555", "--text"]);
  assert.match(seen.args[4], /^OpenSkydive: 演示，无需处理\n\n演示，无需处理\n/);
  assert.match(seen.args[4], /01-marked\.png/);
  assert.equal(r.to, "bot:OpenSkydive项目");
  assert.equal(homeChat("", "chat:abc"), "abc");
  assert.equal(homeChat("", "new"), null);
  assert.equal(r.reply, "sent msg_1");
  await assert.rejects(sendToOrca(b, { cli: "/x/orca", run }), /no bot/);
  assert.match(subjectOf(b), /^OpenSkydive: 我要把这个效果/);
  assert.match(bodyOf(b, ""), /Folder: /);
  assert.match(bodyOf(b, "做这个", "【测试】"), /^【测试】\n\n做这个\n\n# Point shots/);
  assert.equal(orcaCli({ orcaCli: "/c/orca" }), "/c/orca");
  assert.equal(orcaCli({}, { PATH: "/a:/b" }, (p) => p === "/b/orca"), "/b/orca");
});

test("model: the newest marked image and the words go to the vision model", async () => {
  const points = make();
  await points.capture({ said: "这个按钮" });
  let asked;
  const vision = { cfg: { name: "fake" }, frame: (buf) => ({ bytes: buf, mime: "image/png" }), via: (fn) => fn({ ask: async (img, prompt) => { asked = { img, prompt }; return { text: "它是一个蓝色按钮" }; } }) };
  points.vision = vision;
  const r = await points.forward({ target: "model" });
  assert.equal(r.reply, "它是一个蓝色按钮");
  assert.match(asked.prompt, /red ring/);
  assert.match(asked.prompt, /## 1\. 这个按钮/);
});

test("request context: a deictic take with a pointer gets a shot before the run; others do not", async () => {
  const calls = [];
  const points = make({ calls });
  const ctx = { pointer: { x: 640, y: 400 }, app_name: "Google Chrome", window_title: "OpenSkydive" };
  const out = await withPointShots(points, "我要把这个效果加到我们的产品当中", ctx);
  assert.equal(out.point.marks.length, 1);
  assert.deepEqual([calls[0].x, calls[0].y], [640, 400]);
  assert.equal(points.get(out.point.batch).request, "我要把这个效果加到我们的产品当中");
  assert.equal(await withPointShots(points, "打开计算器", ctx), ctx);
  const noPointer = { app: "x" };
  assert.equal(await withPointShots(points, "这个", noPointer), noPointer);
  // The bar took the shots itself: no new shot, the batch is described.
  const own = await withPointShots(points, "放到这里", { pointer: { x: 1, y: 1 }, point: { batch: out.point.batch } });
  assert.equal(calls.length, 1);
  assert.equal(own.point.batch, out.point.batch);
  const line = pointLine(out);
  assert.match(line, /^\[Point shots: .*mark 1 at screen \(640, 400\): .*01-marked\.png/);
  assert.match(withContext("我要把这个效果加到我们的产品当中", out), /^\[Pointer: over Google Chrome.*\n\[Point shots: /);
  // A failing shooter never blocks the run.
  const broken = new Points({ ...points.cfg }, { shoot: async () => { throw new Error("no screen"); }, long: null });
  const logs = [];
  assert.equal(await withPointShots(broken, "这个", ctx, (m) => logs.push(m)), ctx);
  assert.match(logs[0], /no screen/);
});

test("planner: forward_points is offered with point shots and runs on rt.points", async () => {
  const shots = [{ role: "user", content: "[Point shots: batch x]\n我要这个" }];
  assert.ok(toolsFor(shots).some((t) => t.function.name === "forward_points"));
  assert.ok(!toolsFor([{ role: "user", content: "打开计算器" }]).some((t) => t.function.name === "forward_points"));
  assert.ok(wantsForward([{ role: "user", content: "转发给测试 bot" }]));
  assert.deepEqual(toPlan("forward_points", { to: "bot" }), { forward: { to: "bot" } });
  const points = { forward: async (a) => ({ batch: "b1", target: "orca", to: `bot:${a.to}`, chat: "new", reply: "sent" }) };
  assert.match(await forwardPoints(points, { to: "QA" }), /^ok: sent point batch b1 to Orca bot:QA \(new chat\)/);
  assert.match(await forwardPoints({ forward: async () => { throw new Error("no shots"); } }, {}), /^error: no shots/);
  assert.match(await forwardPoints(null, {}), /^error/);
});

test("discovery ops and HTTP routes", async () => {
  const points = make();
  const cap = await pointOp(points, "capture", { said: "这个" });
  assert.equal(cap.ok, true);
  assert.equal(cap.folder, points.dir);
  const list = await pointOp(points, "list", { limit: 3 });
  assert.equal(list.batches[0].marks[0].said, "这个");
  const srv = createServer((req, res) => pointRoute(req, res, new URL(req.url, "http://x"), points));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const get = await (await fetch(`${base}/point`)).json();
    assert.equal(get.folder, points.dir);
    const post = await fetch(`${base}/point`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ x: 5, y: 6, said: "这里", source: "click" }) });
    const shot = await post.json();
    assert.equal(shot.mark.source, "click");
    assert.equal(shot.mark.n, 2);
    const desc = await fetch(`${base}/point/describe`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ request: "整句话" }) });
    assert.equal((await desc.json()).batch, shot.batch);
    assert.equal((await fetch(`${base}/point`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" })).status, 415);
    assert.equal((await fetch(`${base}/point`, { headers: { origin: "http://evil" } })).status, 403);
  } finally { srv.close(); }
});

test("request context: shots still on their way (taken, no batch) are waited for, not shot again", async () => {
  const calls = [];
  const points = make({ calls });
  const pending = points.capture({ x: 3, y: 4, said: "这里", source: "voice" });
  const out = await withPointShots(points, "放到这里", { pointer: { x: 9, y: 9 }, point: { taken: 1 } });
  await pending;
  assert.equal(calls.length, 1);
  assert.equal(out.point.marks[0].x, 3);
});

test("orca: the forward never borrows an Orca terminal's agent identity", async () => {
  const { orcaEnv } = await import("../src/point/forward.js");
  const env = orcaEnv({ PATH: "/bin", ORCA_TERMINAL_HANDLE: "term_1", ORCA_TAB_ID: "t", ORCA_USER_DATA_PATH: "/u" });
  assert.deepEqual(env, { PATH: "/bin", ORCA_USER_DATA_PATH: "/u" });
});

test("model: the planner reads the marked image and close-up and answers; an empty answer fails", async () => {
  const points = make();
  await points.capture({ said: "这个效果" });
  let sent;
  points.brain = () => ({ name: "planner", turn: async ({ messages }) => { sent = messages; return { text: "用 CSS 渐变文字实现" }; } });
  points.send.model = (b, o) => import("../src/point/forward.js").then((m) => m.sendToModel(b, { ...o, encode: async (p) => p }));
  const r = await points.forward({ target: "model" });
  assert.equal(r.reply, "用 CSS 渐变文字实现");
  assert.equal(sent[0].content.filter((c) => c.type === "image_url").length, 2);
  assert.equal(points.get(r.batch).forwarded.at(-1).reply, "用 CSS 渐变文字实现");
  points.brain = () => ({ name: "planner", turn: async () => ({ text: " " }) });
  await points.capture({ said: "这里" });
  await assert.rejects(points.forward({ target: "model" }), /returned no answer/);
});

test("capture: the same words at the same spot within a minute keep the first shot", async () => {
  const calls = [];
  const points = make({ calls });
  const a = await points.capture({ x: 10, y: 20, said: "这个效果" });
  const b = await points.capture({ x: 10, y: 20, said: "这个效果" });
  assert.equal(b.repeated, true);
  assert.equal(b.mark.n, 1);
  assert.equal(calls.length, 1);
  const c = await points.capture({ x: 10, y: 20, said: "放到这里" });
  assert.equal(c.mark.n, 2);
  assert.equal(a.batch, c.batch);
});

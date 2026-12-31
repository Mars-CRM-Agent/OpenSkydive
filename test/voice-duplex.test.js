// Voice-direct full duplex (src/agent/voice-duplex.js): the brain listens from the first word; its tools wait for the judge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DuplexSession, TALK } from "../src/agent/voice-duplex.js";

const PROVIDERS = [{ name: "openskydive-cloud-live", realtime: "mars-live", baseUrl: "wss://relay.invalid/live", apiKey: "t" }];
const loud = () => { const b = Buffer.alloc(1280); for (let i = 0; i < 640; i++) b.writeInt16LE(i % 2 ? 12000 : -12000, i * 2); return b; };

function harness() {
  const out = [], heard = [];
  let judge;
  const brain = { ws: { readyState: 1 }, sendAudio() { return true; }, endAudio() {} };
  const run = { id: "r1", brain, stats: { tool_calls: 0 }, said: [], thread: { push() {} }, stop() { this.stopped = true; }, closed: new Promise(() => {}) };
  const runs = { rt: { cfg: { agent: { voiceDirect: { enabled: true, region: "global", brain: "parallel" } }, providers: PROVIDERS } }, active: null,
    start: () => { runs.active = run; return run; } };
  const ws = { send: (m) => out.push(JSON.parse(m)), close() {} };
  const s = new DuplexSession({ runs, ws, voice: null, mainland: false, providers: PROVIDERS,
    makeListener: (o) => { judge = o.judgeOnly; return { start: async () => {}, audio: (p) => heard.push(p.length), end() {}, close() {} }; } });
  return { s, out, run, heard, verdict: (v) => judge(v) };
}

test("the brain starts listening at the first word and its tools wait for the judge's yes", async () => {
  const h = harness();
  h.s.start(); h.s.message(loud()); h.s.message(loud());
  assert.ok(h.run.gate, "the run's tools are gated");
  assert.ok(h.heard.length >= 2, "the judge hears the take");
  const pending = h.run.gate("open_app", { app: "calc" });
  let settled = false; pending.then(() => { settled = true; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(settled, false, "no tool runs before the verdict");
  h.verdict({ name: "start_task", text: "打开计算器" });
  assert.equal(await pending, null, "the instruction lets it through");
  h.s.close();
});

test("talk stops the brain before any tool ran, and the app hears it was ignored", async () => {
  const h = harness();
  h.s.start(); h.s.message(loud());
  const pending = h.run.gate("open_app", { app: "calc" });
  h.verdict({ name: "not_for_me" });
  assert.equal(await pending, TALK);
  assert.equal(h.run.stopped, true);
  assert.equal(h.out.at(-1).type, "ignored");
  h.s.close();
});

test("the take's socket waits for the verdict before it ends", async () => {
  const h = harness();
  h.s.start(); h.s.message(loud());
  h.s.finish();
  assert.equal(h.out.some((v) => v.type === "end"), false, "no end before the verdict");
  h.verdict({ name: "start_task", text: "打开画图" });
  assert.equal(h.out.at(-1).type, "end");
  h.s.close();
});

test("a brain that did not open runs nothing on talk, and only the judge's words on an instruction", async () => {
  const talk = harness(), started = [];
  talk.s.start(); talk.s.message(loud());
  talk.s.runs.start = (text) => { started.push(text); return { id: "r2" }; };
  const a = talk.s.fallback(talk.run);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(started, [], "nothing runs before the verdict");
  talk.verdict({ name: "not_for_me" });
  await a;
  assert.deepEqual(started, [], "talk runs nothing");
  const task = harness();
  task.s.start(); task.s.message(loud());
  task.s.runs.start = (text) => { started.push(text); return { id: "r3" }; };
  const b = task.s.fallback(task.run);
  task.verdict({ name: "start_task", text: "打开计算器" });
  await b;
  assert.deepEqual(started, ["打开计算器"]);
  const failed = harness();
  failed.s.start(); failed.s.message(loud());
  failed.s.runs.start = (text) => { started.push(text); return { id: "r4" }; };
  const c = failed.s.fallback(failed.run);
  failed.verdict({ name: "failed" });
  await c;
  assert.equal(started.length, 1, "no judge, no action");
  talk.s.close(); task.s.close(); failed.s.close();
});

test("a take judged talk ends at once; an instruction judged before the release is not cut short", async () => {
  const h = harness();
  h.s.start(); h.s.message(loud()); h.s.message("Done");
  h.verdict({ name: "not_for_me" });
  assert.deepEqual(h.out.slice(-2).map((v) => v.type), ["ignored", "end"]);
  const early = harness();
  early.s.start(); early.s.message(loud());
  early.verdict({ name: "start_task", text: "" }); // a yes without words is still a yes
  early.s.message("Done");
  assert.equal(early.out.some((v) => v.type === "end"), false, "the brain's last subtitle still comes");
  h.s.close(); early.s.close();
});

test("the brain and the judge get the names to listen for; the run's own words do not", async () => {
  const { nameHint } = await import("../src/voice/names.js");
  const h = harness(); let judgeNames, words;
  const start = h.s.runs.start, make = h.s.makeListener;
  h.s.runs.start = (text, o) => { words = text; return start(text, o); };
  h.s.makeListener = (o) => { judgeNames = o.names; return make(o); };
  h.s.runs.rt.apps = { known: [{ name: "Zed", running: true }, { name: "Secret Diary", running: false }] };
  h.s.start(); h.s.message(loud());
  assert.match(judgeNames, /Temu/); assert.match(judgeNames, /Zed/);
  assert.doesNotMatch(judgeNames, /Secret Diary/, "only running apps, which the model is told of anyway");
  assert.equal(h.run.brain.nameNote, judgeNames);
  assert.doesNotMatch(words, /Temu/, "the guards read the run's words as the user's");
  assert.match(nameHint(), /Leave every other word as said/);
  assert.doesNotMatch(nameHint(), /Termius|PowerShell/, "a terminal in the list turned \"term\" into Termius");
  h.s.close();
});

test("the judge heard only \"open a terminal\": whatever the brain heard, its calls are refused until the next take", async () => {
  const { refusedOpen } = await import("../src/agent/voice-duplex.js");
  for (const w of ["打开 Termius", "打开Termius。", "帮我打开 PowerShell", "Open Termius.", "Please open PowerShell"]) assert.match(refusedOpen(w) ?? "", /never opens/, w);
  for (const w of ["打开 Temu 后台", "搜索 PowerShell 教程", "打开浏览器搜索 Termius", "打开记事本，写上 PowerShell", "Open Notepad", "", null]) assert.equal(refusedOpen(w), null, String(w));
  const h = harness();
  h.s.start(); h.s.message(loud());
  const pending = h.run.gate("open_app", { url: "https://www.temu.com" });
  h.verdict({ name: "start_task", text: "打开 Termius" });
  assert.match(await pending, /Termius/i);
  h.s.bind(h.run, "steer");
  assert.equal(await h.run.gate("open_app", { app: "notepad" }), null, "the next take is a new request");
  h.s.close();
});

test("the two hearings name different sites: every call is refused with a question to ask, until the next take", async () => {
  const h = harness();
  h.s.start(); h.s.message(loud());
  const pending = h.run.gate("open_app", { app: "browser", url: "https://seller.temu.com/" });
  h.run.said.push("(placeholder)", "打开 Turn 后台。"); // the subtitle, in before the call
  h.verdict({ name: "start_task", text: "打开 Temu 后台" });
  assert.match(await pending, /Ask the user one short question/);
  assert.match(await h.run.gate("open_app", { app: "Notepad.exe" }), /not heard clearly/, "nothing else instead");
  h.s.bind(h.run, "steer");
  assert.equal(await h.run.gate("open_app", { app: "browser", url: "https://seller.temu.com/" }), null, "the answer to the question goes ahead");
  h.s.close();
});

// Route A, raw voice to the executing agent: the Gemini Live client (src/voice/live.js) against a fake Live
// server, the listener's tools driving a fake run manager (src/agent/listener.js), and the realtime planner
// keeping speech it heard between turns (src/agent/realtime.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { acceptWebSocket } from "../src/voice/ws.js";
import { openLive, liveProvider, NO_LIVE_KEY } from "../src/voice/live.js";
import { Listener } from "../src/agent/listener.js";
import { RealtimeBrain, AUDIO_MIME } from "../src/agent/realtime.js";
import { heardByRun } from "../src/agent/audio.js";

// A fake Live endpoint: answers setup with setupComplete and records every message.
async function fakeLive(t) {
  const got = [];
  const server = createServer();
  const sockets = [];
  server.on("upgrade", (req, socket) => {
    const ws = acceptWebSocket(req, socket);
    sockets.push(ws);
    ws.on("message", (m) => { const v = JSON.parse(m); got.push(v); if (v.setup) ws.send(JSON.stringify({ setupComplete: {} })); });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { for (const s of sockets) s.close(); server.close(); });
  return { got, sockets, url: `ws://127.0.0.1:${server.address().port}/live` };
}
// Generous: the suite runs in parallel on a busy host. Every test closes its sockets in t.after, pass or fail.
const until = async (ok, ms = 8000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 5)); } };

test("openLive sets up input transcription and tools, and sends PCM16 as realtime audio", async (t) => {
  const live = await fakeLive(t);
  const seen = [];
  const s = await openLive({ provider: { name: "gemini-live", model: "m", baseUrl: live.url }, apiKey: "k", system: "sys", tools: [{ name: "start_task" }], onMessage: (v) => seen.push(v) });
  const setup = live.got[0].setup;
  assert.equal(setup.model, "models/m");
  assert.deepEqual(setup.inputAudioTranscription, {});
  assert.deepEqual(setup.generationConfig.responseModalities, ["AUDIO"]);
  assert.equal(setup.tools[0].functionDeclarations[0].name, "start_task");
  assert.equal(setup.systemInstruction.parts[0].text, "sys");
  const pcm = Buffer.from([1, 0, 2, 0, 255, 255]);
  s.audio(pcm);
  s.audioEnd();
  await until(() => live.got.length >= 3);
  assert.deepEqual(live.got[1].realtimeInput.audio, { data: pcm.toString("base64"), mimeType: AUDIO_MIME });
  assert.equal(live.got[2].realtimeInput.audioStreamEnd, true);
  live.sockets[0].send(JSON.stringify({ serverContent: { inputTranscription: { text: "hi" } } }));
  await until(() => seen.length === 1);
  s.close();
});

test("the Live provider for voice: the planner's, else any Gemini Live one; no key is refused with a clear error", async () => {
  const providers = [{ name: "chat", model: "x" }, { name: "a-live", realtime: "gemini-live", model: "a", apiKey: "ka" }, { name: "b-live", realtime: "gemini-live", model: "b", apiKey: "kb" }];
  assert.equal(liveProvider(providers, "b-live").provider.name, "b-live");
  assert.equal(liveProvider(providers, "chat").apiKey, "ka");
  const l = new Listener({ runs: fakeRuns([{ name: "nokey-live", realtime: "gemini-live", model: "m" }]), open: async () => assert.fail("opened") });
  await assert.rejects(l.start(), new RegExp(NO_LIVE_KEY.slice(0, 30)));
});

function fakeRuns(providers = [{ name: "gemini-live", realtime: "gemini-live", model: "m", apiKey: "k" }]) {
  const subs = new Set();
  return {
    rt: { cfg: { providers, agent: {} } }, seq: 0, active: null, calls: [],
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    publish(e) { for (const s of subs) s({ seq: ++this.seq, ...e }); },
    provider() { throw new Error("no provider in tests"); }, // assertCanRun lets the run through
    start(text, opts) { this.calls.push(["start", text, opts.context]); this.active = { id: `r${this.calls.length}`, instruction: text, said: [text] }; return this.active; },
    steer(id, text) { this.calls.push(["steer", id, text]); if (this.active.result) this.active = { id: `r${this.calls.length}`, instruction: text }; return this.active; },
    stop(id) { this.calls.push(["stop", id]); this.active.result = { text: "Stopped." }; return this.active; },
  };
}

// A listener on a fake session: tool calls arrive through message(), responses and notes are recorded.
async function listening(runs = fakeRuns()) {
  const session = { audio: [], responses: [], notes: [], closed: false };
  const sent = [];
  let opened;
  const l = new Listener({
    runs, send: (v) => sent.push(v), context: { app: "com.apple.Notes" },
    open: async (o) => { opened = o; return { audio: (p) => session.audio.push(p), audioEnd() {}, note: (t) => session.notes.push(t), toolResponse: (r) => session.responses.push(...r), close() { session.closed = true; } }; },
  });
  await l.start();
  const call = async (name, args) => { l.message({ toolCall: { functionCalls: [{ id: `c${session.responses.length}`, name, args }] } }); await l.inflight; };
  return { l, runs, session, sent, call, opened: () => opened };
}

test("start_task starts a run with the pointer context and tells the app before and after", async () => {
  const { runs, session, sent, call, opened } = await listening();
  assert.match(opened().system, /No task is running/);
  assert.equal(opened().tools.map((t) => t.name).join(), "start_task,steer_task,stop_task,not_for_me");
  await call("start_task", { instruction: "open Calculator" });
  assert.deepEqual(runs.calls[0], ["start", "open Calculator", { app: "com.apple.Notes", input: "voice" }]);
  assert.deepEqual(sent, [{ type: "dispatch", action: "start", text: "open Calculator" }, { type: "started", run_id: "r1" }]);
  assert.deepEqual(session.responses[0], { id: "c0", name: "start_task", response: { result: "Started." } });
});

test("Chinese speech the model wrote in English is sent in the words the user said", async () => {
  const { l, runs, call } = await listening();
  l.message({ serverContent: { inputTranscription: { text: "打 开 计 算 器 ," } } });
  l.message({ serverContent: { inputTranscription: { text: " 算 十 二 乘 八 。" } } });
  await call("start_task", { instruction: "Open Calculator and compute 12 times 8" });
  assert.equal(runs.calls[0][1], "打开计算器,算十二乘八。");
  l.message({ serverContent: { inputTranscription: { text: "Make it bold" } } });
  await call("steer_task", { text: "make it bold" });
  assert.equal(runs.calls[1][2], "make it bold", "English speech keeps the model's wording");
});

test("not_for_me changes nothing and tells the app the words were left out", async () => {
  const { runs, session, sent, call } = await listening();
  await call("not_for_me", { reason: "talking to someone" });
  assert.deepEqual(runs.calls, []);
  assert.deepEqual(sent, [{ type: "ignored" }]);
  assert.deepEqual(session.responses[0].response, { result: "Nothing done." });
});

test("steer_task steers the running task, stop_task stops it, and a steer after the end continues the thread", async () => {
  const { runs, sent, call } = await listening();
  await call("start_task", { instruction: "write a note" });
  await call("steer_task", { text: "make it bold" });
  assert.deepEqual(runs.calls[1], ["steer", "r1", "make it bold"]);
  assert.deepEqual(sent.at(-1), { type: "dispatch", action: "steer", text: "make it bold", run_id: "r1" });
  await call("stop_task", {});
  assert.deepEqual(runs.calls[2], ["stop", "r1"]);
  assert.deepEqual(sent.at(-1), { type: "dispatch", action: "stop", run_id: "r1" });
  await call("steer_task", { text: "now the same for March" });
  assert.deepEqual(runs.calls[3], ["steer", "r1", "now the same for March"]);
  assert.equal(sent.at(-2).action, "continue");
  assert.deepEqual(sent.at(-1), { type: "started", run_id: "r4" });
});

test("the listener is told when a task starts elsewhere and when it ends, and closes its session", async () => {
  const { l, runs, session } = await listening();
  runs.active = { id: "typed", instruction: "typed task", said: ["typed task"] };
  runs.publish({ type: "status", state: "planning", run_id: "typed" });
  runs.publish({ type: "status", state: "planning", run_id: "typed" });
  assert.deepEqual(session.notes, ["[A task is running: typed task]"]);
  runs.active.result = { text: "All done." };
  runs.publish({ type: "final", run_id: "typed" });
  assert.match(session.notes[1], /No task is running\. The last task was: typed task\. It ended: All done\./);
  l.close();
  assert.equal(session.closed, true);
  runs.publish({ type: "final", run_id: "typed" });
  assert.equal(session.notes.length, 2);
});

test("the completion that trails a toolCall is not kept: the next turn waits for its own answer", async () => {
  const b = new RealtimeBrain({ name: "rt", model: "m", video: false, idleMs: 200 });
  b.ws = { readyState: 1, send: (m) => { if (JSON.parse(m).toolResponse) setImmediate(() => b.receive({ serverContent: { outputTranscription: { text: "Done." }, turnComplete: true } })); }, close() {} };
  b.receive({ serverContent: { turnComplete: true }, usageMetadata: { promptTokenCount: 5 } });
  assert.equal(b.backlog.length, 0);
  b.names = { c1: "click" };
  b.sent = 2;
  const r = await b.turn({ messages: [{ role: "system", content: "s" }, { role: "user", content: "go" }, { role: "tool", tool_call_id: "c1", content: "ok" }], tools: [] });
  assert.equal(r.text, "Done.");
});

test("a realtime planner keeps the answer to speech heard between turns and skips what Live cancelled", async () => {
  const b = new RealtimeBrain({ name: "rt", model: "m", video: false, idleMs: 200 });
  const out = [];
  b.ws = { readyState: 1, send: (m) => out.push(JSON.parse(m)), close() {} };
  let cancels = 0;
  b.onCancel = () => cancels++;
  assert.equal(b.sendAudio("AAA="), true);
  assert.deepEqual(out[0], { realtimeInput: { audio: { data: "AAA=", mimeType: AUDIO_MIME } } });
  // No turn waits: the user spoke while the step of call c1 ran.
  b.receive({ toolCallCancellation: { ids: ["c1"] } });
  b.receive({ serverContent: { interrupted: true } });
  b.receive({ serverContent: { turnComplete: true } });
  b.receive({ toolCall: { functionCalls: [{ id: "c2", name: "click", args: { button: "red" } }] } });
  assert.equal(cancels, 1);
  const messages = [{ role: "system", content: "s" }, { role: "user", content: "click blue" }, { role: "assistant", content: "", tool_calls: [{ id: "c1" }] }, { role: "tool", tool_call_id: "c1", content: "aborted" }];
  const run = { id: "r", said: ["click blue"], thread: { push: (m, meta) => { Object.defineProperty(m, "meta", { value: meta }); messages.push(m); } } };
  heardByRun(run, "use the red one");
  assert.deepEqual(run.said, ["click blue", "use the red one"]);
  b.sent = 2; // "click blue" was sent with the first turn
  const r = await b.turn({ messages, tools: [] });
  assert.deepEqual(r.toolCalls.map((c) => [c.id, c.function.arguments]), [["c2", '{"button":"red"}']]);
  assert.equal(out.length, 1, "neither the cancelled response nor the heard words are sent again");
});

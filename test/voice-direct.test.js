// Voice-direct: the voice key's audio goes straight into a realtime run (voice-direct.js); the subtitle is only shown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DirectSession, DIRECT_INSTRUCTION, directConfig, directProvider, inMainland } from "../src/agent/voice-direct.js";
import { DoubaoBrain, LISTEN_NOTE } from "../src/agent/doubao.js";
import { fallbackRecognizer, toFloat, NO_LOCAL_MODEL } from "../src/agent/voice-direct-fallback.js";

const PROVIDERS = [{ name: "gemini-live", realtime: "gemini-live" }, { name: "doubao-live", realtime: "doubao" }];

test("off by default; mainland China picks Doubao and never Google", () => {
  assert.equal(directConfig({ agent: {} }).enabled, false);
  assert.equal(directConfig({ agent: { voiceDirect: true } }).enabled, true);
  assert.equal(directConfig({ agent: { voiceDirect: { enabled: true, region: "cn" } } }).region, "cn");
  assert.equal(inMainland("auto", "Asia/Shanghai"), true);
  assert.equal(inMainland("auto", "Asia/Singapore"), false);
  assert.equal(inMainland("global", "Asia/Shanghai"), false);
  assert.equal(directProvider(PROVIDERS, true).name, "doubao-live");
  assert.equal(directProvider(PROVIDERS, false).name, "gemini-live");
  assert.equal(directProvider([{ name: "gemini-live", realtime: "gemini-live" }], true), null, "no Gemini fallback in mainland China");
  assert.equal(fallbackRecognizer({ voice: null, mainland: true, account: { token: "t", store: { load: () => ({ account: { voice: { path: "/v" } } }) } } }), null, "no Mars Voice (Google) fallback in mainland China");
  assert.deepEqual(fallbackRecognizer({ voice: null, mainland: false, account: { token: "t", store: { load: () => ({ account: { voice: { path: "/v" } } }) } } }), { kind: "mars" });
  assert.match(NO_LOCAL_MODEL, /no voice model/);
  assert.equal(toFloat([Buffer.from([0x00, 0x40])])[0], 0.5);
});

// A run manager whose runs have a brain that opens when told; ws collects what the app would get.
function harness({ open = false } = {}) {
  const out = [], sentAudio = [], started = [];
  const brain = { ws: { readyState: open ? 1 : 0 }, sendAudio(d) { if (this.ws.readyState !== 1) return false; sentAudio.push(d); return true; }, endAudio() { this.ended = true; } };
  const run = { id: "r1", brain, stats: { tool_calls: 0 }, said: [], thread: { push: (...a) => run.pushed = a }, stop() { this.stopped = true; } };
  let resolveClosed; run.closed = new Promise((r) => { resolveClosed = r; });
  const runs = { rt: { cfg: { agent: { voiceDirect: { enabled: true, region: "cn" } }, providers: PROVIDERS } }, active: null, start: (instruction, opts) => { started.push([instruction, opts]); runs.active = run; return run; }, intent: async (t) => ({ instruction: true, text: t }) };
  const ws = { send: (m) => out.push(JSON.parse(m)), close() { this.closed = true; } };
  const s = new DirectSession({ runs, ws, voice: null });
  return { s, out, sentAudio, started, run, brain, end: (r) => { run.result = r; resolveClosed(); } };
}
const loud = () => { const b = Buffer.alloc(1280); for (let i = 0; i < 640; i++) b.writeInt16LE(i % 2 ? 12000 : -12000, i * 2); return b; };

test("a take starts a listening Doubao run at once; speech said while it connects is sent once it opens, in order", async () => {
  const h = harness();
  h.s.start();
  assert.deepEqual(h.out[0], { type: "ready", route: "brain" });
  h.s.message(loud()); h.s.message(loud());
  assert.equal(h.started.length, 1);
  assert.deepEqual(h.started[0], [DIRECT_INSTRUCTION, { provider: "doubao-live", context: null }]);
  assert.equal(h.run.direct, true); assert.equal(h.brain.listen, true); assert.equal(h.run.fallback, null);
  assert.deepEqual(h.out.slice(1).map((v) => v.type), ["dispatch", "started"]);
  assert.equal(h.sentAudio.length, 0, "buffered while connecting");
  h.brain.ws.readyState = 1;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(h.sentAudio.length, 2, "the buffered speech went in");
  h.s.close();
});

test("the session's own transcription is only a subtitle, joined to the run's words as heard (kind voice)", async () => {
  const h = harness({ open: true });
  h.s.start(); h.s.message(loud());
  h.brain.onLive({ type: "conversation.item.input_audio_transcription.delta", delta: "打开 temu" });
  h.brain.onLive({ type: "conversation.item.input_audio_transcription.completed", transcript: "打开Temu后台" });
  const subs = h.out.filter((v) => v.type === "transcript");
  assert.deepEqual(subs.map((v) => [v.text, v.final]), [["打开 temu", false], ["打开Temu后台", true]]);
  assert.deepEqual(h.run.said, ["打开Temu后台"]);
  assert.deepEqual(h.run.pushed[1], { kind: "voice", run: "r1" });
  h.s.message("Done");
  assert.equal(h.brain.ended, true);
  h.s.close();
});

test("a session that failed after a tool ran is never replayed", async () => {
  const h = harness({ open: true });
  let fell = false;
  h.s.fallback = async () => { fell = true; };
  h.s.start(); h.s.message(loud());
  h.end({ ok: false, state: "error", text: "Error: doubao-live: session closed (1006 )", tool_calls: 2 });
  await new Promise((r) => setImmediate(r));
  assert.equal(fell, false);
  const g = harness({ open: true });
  g.s.fallback = async () => { fell = true; };
  g.s.start(); g.s.message(loud());
  g.end({ ok: false, state: "error", text: "Error: doubao-live: websocket failed (HTTP 401 …)", tool_calls: 0 });
  await new Promise((r) => setImmediate(r));
  assert.equal(fell, true, "nothing ran yet: the take goes the usual way");
  h.s.close(); g.s.close();
});

test("Doubao in direct mode: the user's audio unmutes and streams in 20 ms packets; no cue starts a turn", async () => {
  const sent = [];
  class Sock { constructor() { this.readyState = 1; Sock.last = this; setImmediate(() => this.onopen?.()); } send(m) { const v = JSON.parse(m); sent.push(v); if (v.type === "session.create") setImmediate(() => this.onmessage?.({ data: JSON.stringify({ type: "session.created" }) })); } close() { this.readyState = 3; } }
  const b = new DoubaoBrain({ name: "db", apiKey: "k", idleMs: 60 }, { WebSocket: Sock, cue: async () => { throw new Error("no cue in direct mode"); }, pace: 0 });
  b.direct = true; b.listen = true;
  const turn = b.turn({ messages: [{ role: "system", content: "SYS" }, { role: "user", content: DIRECT_INSTRUCTION }], tools: [] });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(sent[0].session.instructions.endsWith(LISTEN_NOTE));
  assert.ok(!/Act on this now/.test(sent[0].session.instructions));
  assert.equal(b.sendAudio(Buffer.alloc(1280).toString("base64")), true);
  assert.deepEqual(sent.slice(1).map((v) => v.type), ["input_audio_mute.commit", "input_audio_unmute.commit", "input_audio_buffer.append", "input_audio_buffer.append"]);
  Sock.last.onmessage({ data: JSON.stringify({ type: "response.function_call_arguments.done", items: [{ call_id: "c1", name: "open_app", arguments: "{\"app\":\"msedge\"}" }] }) });
  const r = await turn;
  assert.equal(r.toolCalls[0].function.name, "open_app");
  b.endAudio();
  assert.deepEqual(sent.slice(-2).map((v) => v.type), ["input_audio_buffer.commit", "input_audio_mute.commit"]);
  b.close();
});

test("Doubao in direct mode: a first turn with no speech ends instead of speaking a cue", async () => {
  class Sock { constructor() { this.readyState = 1; setImmediate(() => this.onopen?.()); } send(m) { const v = JSON.parse(m); if (v.type === "session.create") setImmediate(() => this.onmessage?.({ data: JSON.stringify({ type: "session.created" }) })); } close() {} }
  const b = new DoubaoBrain({ name: "db", apiKey: "k", idleMs: 30 }, { WebSocket: Sock, cue: async () => { throw new Error("no cue"); }, pace: 0 });
  b.direct = true;
  await assert.rejects(b.turn({ messages: [{ role: "system", content: "S" }, { role: "user", content: DIRECT_INSTRUCTION }], tools: [] }), /no speech heard/);
});

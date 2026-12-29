// "Listen on this computer first" and the live gate (#267, src/agent/live-gate.js): a take the on-device model heard
// wakes the gate as a Mars Voice take does, and its text gets the same verdict before any Mars-Live session opens.
// With the switch off, the take runs on Mars Voice exactly as on main.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acceptWebSocket, connectWebSocket } from "../src/voice/ws.js";
import { voiceUpgrade } from "../src/voice/routes.js";
import { RunManager } from "../src/agent/runs.js";
import { ScriptBrain } from "./fake-brain.js";
import { quickVerdict } from "../src/agent/intent-local.js";

const PATH = "/api/openskydive/v1/transcriptions/stream";
// TASK is a whole request the local rule decides (no Ember call); LOOSE is a real request it cannot, which Ember judges.
const TALK = "你今天晚上回来吃饭吗", TASK = "在屏幕上画个公式", LOOSE = "这块给我标红一下";

/** A fake account server that answers every take with `text`, as Mars Voice does. */
async function marsServer(text) {
  const seen = { takes: 0 };
  const s = createServer((req, res) => res.writeHead(404).end());
  s.on("upgrade", (req, socket) => {
    seen.takes++;
    const ws = acceptWebSocket(req, socket);
    ws.send(JSON.stringify({ type: "ready" }));
    ws.on("message", (m) => {
      if (typeof m !== "string") { ws.send(JSON.stringify({ type: "text", final: "", interim: text.slice(0, 2) })); return; }
      ws.send(JSON.stringify({ type: "text", final: text, interim: "" }));
      ws.send(JSON.stringify({ type: "done", text }));
      ws.close();
    });
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${s.address().port}`, seen, close: () => { s.closeAllConnections(); s.close(); } };
}

/** An on-device voice registry with Qwen3-ASR installed; its takes say `text`. */
function localVoice(text) {
  const opened = [];
  return {
    opened,
    list: () => ({ models: [{ id: "qwen3-asr-0.6b", installed: true }], runtime: { supported: true } }),
    install: () => assert.fail("nothing to download"),
    async open(id, onResult) {
      opened.push(id);
      return { feed: () => {}, done: () => onResult({ type: "result", text, is_final: true, is_eof: true }), close: () => {} };
    },
  };
}

/** The service's /voice/stream; every onHeard call is recorded ("speech" for a loud frame, "words" for text). */
async function service(voice, base) {
  const heard = [];
  const account = { token: "osd_good", api: { base }, store: { load: () => ({ account: { voice: { path: PATH } } }) } };
  const s = createServer();
  s.on("upgrade", (req, socket) => voiceUpgrade(req, socket, new URL(req.url, "http://x"), voice, () => {}, account, (speech) => heard.push(speech ? "speech" : "words")));
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  return { url: `ws://127.0.0.1:${s.address().port}/voice/stream`, heard, close: () => { s.closeAllConnections(); s.close(); } };
}

const chunk = (loud) => Buffer.from(Float32Array.from({ length: 1600 }, (_, i) => loud ? 0.25 * Math.sin(2 * Math.PI * 180 * i / 16000) : 0).buffer);

/** One take: 0.5 s of silence, 0.5 s of speech, "Done"; returns the final text the app would get. */
async function take(url) {
  const ws = await connectWebSocket(url);
  const got = [];
  const closed = new Promise((r) => ws.on("close", r));
  ws.on("message", (m) => got.push(JSON.parse(m)));
  for (let i = 0; i < 10; i++) ws.sendBinary(chunk(i >= 5));
  await new Promise((r) => setTimeout(r, 50));
  ws.send("Done");
  await closed;
  return { got, text: got.filter((m) => m.is_final && m.text).map((m) => m.text).join("") };
}

/** A Mars-Live planner whose takes Ember judges: talk out, an instruction in (as in live-gate.test.js). */
function liveRuns() {
  const live = { name: "openskydive-cloud-live", realtime: "mars-live", model: "Mars-Live 1.0", baseUrl: "wss://x/live", apiKey: "t" };
  const flare = { name: "openskydive-cloud", baseUrl: "https://x/v1", model: "Mars-2.0 Flare", apiKey: "t" };
  const ember = { name: "openskydive-cloud-ember", baseUrl: "https://x/v1", model: "Mars-1.8 Ember", apiKey: "t" };
  const rt = { cfg: { provider: flare, providers: [live, flare, ember], agent: { realtime: true, provider: live.name }, logDir: mkdtempSync(join(tmpdir(), "osd-lf-gate-")) }, account: { store: { load: () => ({ token: "t" }) } }, log: () => {} };
  const judge = new ScriptBrain([(req) => ({ text: req.messages.some((m) => String(m.content).includes(TALK)) ? '{"instruction": false, "reason": "talk"}' : '{"instruction": true}' })]);
  const runs = new RunManager(rt, { gate: (p) => (p.name === ember.name ? judge : new ScriptBrain([{ text: '{"instruction": true}' }])) });
  return { runs, judge };
}

for (const [said, verdict] of [[TALK, false], [TASK, true], [LOOSE, true]]) {
  test(`switch on: the on-device take "${said}" wakes the gate and gets the same verdict (${verdict})`, async () => {
    const mars = await marsServer("云端不该被用到");
    const voice = localVoice(said);
    const svc = await service(voice, mars.base);
    try {
      const { got, text } = await take(`${svc.url}?model=mars&fallback=qwen3-asr-0.6b&prefer=local&locale=zh-CN`);
      assert.deepEqual(voice.opened, ["qwen3-asr-0.6b"]);
      assert.equal(mars.seen.takes, 0, "Mars Voice is not dialled");
      assert.equal(got[0].notice !== undefined, true, "the listening line comes first");
      assert.equal(text, said);
      assert.ok(svc.heard.includes("speech") && svc.heard.includes("words"), `the gate is woken by speech and by words: ${svc.heard}`);
      const { runs, judge } = liveRuns();
      const v = await runs.intent(text);
      assert.equal(v.instruction, verdict);
      // A short take that is a whole request starts by the local rule (intent-local.js); anything else Ember judges.
      assert.equal(judge.requests.length, quickVerdict(text) ? 0 : 1, "Ember judged the on-device text unless the local rule did");
      assert.equal(runs.active, null, "no run, no live session from the verdict alone");
    } finally { svc.close(); mars.close(); }
  });

  test(`switch off: the take "${said}" runs on Mars Voice as on main, and gets the same verdict (${verdict})`, async () => {
    const mars = await marsServer(said);
    const voice = localVoice("本机不该被用到");
    const svc = await service(voice, mars.base);
    try {
      const { got, text } = await take(`${svc.url}?model=mars&fallback=qwen3-asr-0.6b&locale=zh-CN`);
      assert.deepEqual(voice.opened, [], "the on-device model stays closed while Mars Voice answers");
      assert.equal(mars.seen.takes, 1);
      assert.equal(got.some((m) => m.notice !== undefined), false, "no listening line");
      assert.equal(text, said);
      assert.ok(svc.heard.includes("speech") && svc.heard.includes("words"), `the gate is woken by speech and by words: ${svc.heard}`);
      const { runs, judge } = liveRuns();
      assert.equal((await runs.intent(text)).instruction, verdict);
      assert.equal(judge.requests.length, quickVerdict(text) ? 0 : 1);
    } finally { svc.close(); mars.close(); }
  });
}

test("a real request the local rule cannot decide is judged by Ember once, on Mars Voice and on device", async () => {
  assert.equal(quickVerdict(LOOSE), null, "the local rule leaves it to the judge");
  for (const local of [false, true]) {
    const mars = await marsServer(local ? "云端不该被用到" : LOOSE);
    const svc = await service(localVoice(local ? LOOSE : "本机不该被用到"), mars.base);
    try {
      const { text } = await take(`${svc.url}?model=mars&fallback=qwen3-asr-0.6b${local ? "&prefer=local" : ""}&locale=zh-CN`);
      assert.equal(text, LOOSE);
      const { runs, judge } = liveRuns();
      assert.equal((await runs.intent(text)).instruction, true);
      assert.equal(judge.requests.length, 1, "Ember judged it exactly once");
      assert.equal(runs.active, null, "no run, no live session from the verdict alone");
    } finally { svc.close(); mars.close(); }
  }
});

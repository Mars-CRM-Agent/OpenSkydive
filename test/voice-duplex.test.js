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

// "擦掉" said seconds after the computer said "已经擦掉并画好函数了" (Windows bench 2026-12-26) was dropped as echo:
// its words were all in the voice's line. Apps without voice_quiet_ms (PR #301) now have it kept by the service when
// the take's first partial came well after its own voice ended (echo-late.js); its own voice heard back, a take
// begun while it played, and a whole voiced line are still left out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { agentRoute } from "../src/agent/http.js";
import { isLateReply, ownVoiceEnd, LATE_GAP_MS } from "../src/agent/echo-late.js";

const RATE = 24000;
const pcm = (s) => Buffer.alloc(Math.round(s * RATE) * 2).toString("base64");
const LINE = "已经擦掉并画好函数了。";

async function service() {
  const rt = { cfg: { providers: [], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-late-")) }, run: (fn) => fn(), engine: { x: {} }, log() {} };
  const runs = new RunManager(rt, { planner: () => null });
  let t = 1_000_000;
  runs.voice.now = () => t;
  const srv = createServer((req, res) => agentRoute(req, res, new URL(req.url, "http://h"), runs));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = async (path, body) => (await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  return { runs, srv, post, at: (ms) => { t = ms; }, now: () => t };
}

function speak(runs, run, text, seconds) {
  runs.voice.hearRun(run, { serverContent: { outputTranscription: { text } } });
  for (let i = 0; i < 3; i++) runs.voice.hearRun(run, { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: `audio/pcm;rate=${RATE}`, data: pcm(seconds / 3) } }] } } });
  runs.voice.hearRun(run, { serverContent: { turnComplete: true } });
}

test("擦掉 begun 3 s after the voice ended is the user's request, not echo", async () => {
  const { runs, srv, post, at, now } = await service();
  try {
    const t0 = now();
    speak(runs, "r1", LINE, 2.5);
    at(t0 + 2500 + 3000); await post("/agent/early", { take: "k1", text: "擦" });
    at(now() + 1500);
    const v = await post("/agent/intent", { text: "擦掉。", spoken: [LINE] });
    assert.notEqual(v.by, "echo");
  } finally { srv.close(); }
});

test("its own voice heard back, a take begun while it played, and a whole voiced line stay echo", async () => {
  const { runs, srv, post, at, now } = await service();
  try {
    const t0 = now();
    speak(runs, "r1", LINE, 2.5);
    at(t0 + 1000); await post("/agent/early", { take: "k1", text: "已经擦掉" }); // the mic hears the voice
    at(t0 + 2500 + 4000);
    assert.equal((await post("/agent/intent", { text: "已经擦掉并画好函数了", spoken: [LINE] })).by, "echo");
    at(t0 + 2500 + 600); await post("/agent/early", { take: "k2", text: "擦掉" }); // too soon after the voice
    at(now() + 1000);
    assert.equal((await post("/agent/intent", { text: "擦掉", spoken: [LINE] })).by, "echo");
  } finally { srv.close(); }
});

test("an app that measured the silence itself is never overridden; an app line of its own blocks the fallback", () => {
  assert.equal(isLateReply("擦掉", [LINE], { voiceEnd: 0, takeStart: LATE_GAP_MS - 1 }), false);
  assert.equal(isLateReply("擦掉", [LINE], { voiceEnd: 0, takeStart: LATE_GAP_MS }), true);
  assert.equal(isLateReply("已经擦掉并画好函数了", [LINE], { voiceEnd: 0, takeStart: 9000 }), false);
  assert.equal(isLateReply("确认", ["要删除这 3 个文件吗？说确认或取消。", "确认。"], { voiceEnd: 0, takeStart: 9000 }), false);
  assert.equal(isLateReply("擦掉", [LINE], { voiceEnd: null, takeStart: 9000 }), false);
  assert.equal(ownVoiceEnd(["已经擦掉并画好"], [{ at: 5, text: LINE }]), 5);
  assert.equal(ownVoiceEnd(["好的，正在打开相册"], [{ at: 5, text: LINE }]), null);
  assert.equal(ownVoiceEnd([], []), null);
});

test("with voice_quiet_ms from the app the service keeps the word filter's own verdict", async () => {
  const { runs, srv, post, at, now } = await service();
  try {
    const t0 = now();
    speak(runs, "r1", LINE, 2.5);
    at(t0 + 2500 + 3000); await post("/agent/early", { take: "k1", text: "擦" });
    at(now() + 1500);
    assert.equal((await post("/agent/intent", { text: "擦掉", spoken: [LINE], voice_quiet_ms: 0 })).by, "echo");
  } finally { srv.close(); }
});

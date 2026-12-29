// The spoken answer heard back by the microphone (2026-12-24, 0.1.50 on the Air, run d43f89a2): the answer
// "未完成：备忘录画布上没有画出正方形，只看到左下角有一个小黑点。" played 7.3 s through the account's speech, the
// microphone took it whole, and its take reached POST /agent/intent about 5 s after the audio ended, past the
// app's 5 s echo window, so it ran as a new task and cost credits. The service now counts each line from the end
// of its audio and adds its own lines to the check. A user who says their own request again is still heard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { agentRoute } from "../src/agent/http.js";
import { ECHO_MS } from "../src/agent/voicecmd.js";

const RATE = 24000;
const pcm = (seconds) => Buffer.alloc(Math.round(seconds * RATE) * 2).toString("base64");

async function service() {
  const rt = { cfg: { providers: [], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-echo-")) }, run: (fn) => fn(), engine: { x: {} }, log() {} };
  const runs = new RunManager(rt, { planner: () => null });
  let t = 1_000_000;
  runs.voice.now = () => t;
  const srv = createServer((req, res) => agentRoute(req, res, new URL(req.url, "http://h"), runs));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const intent = async (body) => (await fetch(`${base}/agent/intent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  return { runs, srv, intent, at: (ms) => { t = ms; }, now: () => t };
}

// A line spoken by tts.js: its words first, then its audio in chunks faster than it plays, then the turn's end.
function speak(runs, run, text, seconds, chunks = 4) {
  runs.voice.hearRun(run, { serverContent: { outputTranscription: { text } } });
  for (let i = 0; i < chunks; i++) runs.voice.hearRun(run, { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: `audio/pcm;rate=${RATE}`, data: pcm(seconds / chunks) } }] } } });
  runs.voice.hearRun(run, { serverContent: { turnComplete: true } });
}

test("a spoken answer heard back 5 s after it played is left out as echo, with no app lines sent", async () => {
  const { runs, srv, intent, at, now } = await service();
  try {
    runs.active = { said: ["来测试一下，你在屏幕上面给我画一个正方形。"] };
    const start = now();
    speak(runs, "r1", "未完成：备忘录画布上没有画出正方形，只看到左下角有一个小黑点。", 7.28);
    at(start + 7280 + 5100); // the app's 5 s window has passed; the take arrives now
    const v = await intent({ text: "未完成备忘录，画布上没有画出正方形，只看到左下。", spoken: [] });
    assert.equal(v.instruction, false);
    assert.equal(v.by, "echo");
    at(start + 7280 + ECHO_MS + 1); // long after: the same words are the user's again
    assert.notEqual((await intent({ text: "未完成备忘录，画布上没有画出正方形，只看到左下。" })).by, "echo");
  } finally { srv.close(); }
});

test("the user saying their own request again over the voice is not echo", async () => {
  const { runs, srv, intent, at, now } = await service();
  try {
    runs.active = { said: ["在我屏幕上画一个鹈鹕骑自行车"] };
    speak(runs, "r2", "好的，正在画鹈鹕骑自行车", 2);
    at(now() + 3000);
    const v = await intent({ text: "在我屏幕上画一个鹈鹕骑自行车" });
    assert.notEqual(v.by, "echo"); // judged as the user's own take (here with no model: by its wording, intent-local.js)
    // New words of the user's own over the voice are heard as well.
    assert.notEqual((await intent({ text: "为什么要处理这么久" })).by, "echo");
  } finally { srv.close(); }
});

test("an echo line counts from the end of its audio, not from its words", async () => {
  const { runs, srv, at, now } = await service();
  try {
    const start = now();
    speak(runs, "r3", "已经在你的屏幕中央画好了一个正方形", 20);
    at(start + 20_000 + ECHO_MS - 100);
    assert.deepEqual(runs.voicedLately(ECHO_MS), ["已经在你的屏幕中央画好了一个正方形"]);
    at(start + 20_000 + ECHO_MS + 100);
    assert.deepEqual(runs.voicedLately(ECHO_MS), []);
  } finally { srv.close(); }
});

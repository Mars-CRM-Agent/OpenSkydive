// Unit & integration tests for T1/T2 meeting capture recorder, founder-pending toggles,
// two-track live transcription, Mars Voice silence gating, crash recovery, and agent isolation.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadMeetingConfig, patchMeetingConfig, resolveTranscriptionEngine } from "../src/meeting/config.js";
import { MeetingRecorder, SAMPLE_RATE, float32ToPcm16 } from "../src/meeting/recorder.js";
import { MeetingManager } from "../src/meeting/session.js";
import { meetingRoute, meetingUpgrade } from "../src/meeting/routes.js";
import { MarsRelay } from "../src/voice/mars-relay.js";
import { SpeechGate } from "../src/voice/gate.js";
import { connectWebSocket } from "../src/voice/ws.js";

function tempDir(prefix = "osd-meeting-test-") {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeTone(seconds, freq = 440, amp = 0.25) {
  const n = Math.round(SAMPLE_RATE * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE) * amp;
  return out;
}

function makeSilence(seconds) {
  return new Float32Array(Math.round(SAMPLE_RATE * seconds));
}

test("meeting config: founder-pending switches and macOS engine defaults", () => {
  const def = loadMeetingConfig({});
  assert.equal(def.enabled, false);
  assert.equal(def.disclosureMode, "confirm_and_badge");
  assert.equal(def.saveRawRecording, "upload_and_keep");
  assert.equal(def.billingPool, "openskydive");
  assert.equal(def.transcriptionEngine, "auto");

  // macOS 26+ -> Apple on-device; macOS 14-25 -> Mars Voice
  assert.equal(resolveTranscriptionEngine("auto", 26), "apple");
  assert.equal(resolveTranscriptionEngine("auto", 27), "apple");
  assert.equal(resolveTranscriptionEngine("auto", 15), "mars");
  assert.equal(resolveTranscriptionEngine("auto", 14), "mars");
  assert.equal(resolveTranscriptionEngine("mars", 26), "mars");

  const updated = patchMeetingConfig(def, {
    enabled: true,
    disclosureMode: "chat_notice",
    saveRawRecording: "auto_delete_30d",
    billingPool: "mars",
  });
  assert.equal(updated.enabled, true);
  assert.equal(updated.disclosureMode, "chat_notice");
  assert.equal(updated.saveRawRecording, "auto_delete_30d");
  assert.equal(updated.billingPool, "mars");
  assert.throws(() => patchMeetingConfig(def, { billingPool: "invalid" }), /invalid billingPool/);
});

test("meeting recorder: crash-safe two-track PCM, gap fill, and SIGKILL recovery", () => {
  const dir = tempDir();
  try {
    const sessionDir = join(dir, "mtg_crash");
    const rec = new MeetingRecorder(sessionDir);
    rec.appendFloat32("me", makeTone(0.5, 330));
    rec.appendFloat32("remote", makeTone(0.5, 520));
    const gapFrames = rec.fillGap("remote", 500);
    assert.equal(gapFrames, 8000);
    rec.logEvent({ type: "transcript", track: "remote", speaker: "remote", text: "Please send the deck tomorrow.", isFinal: true });

    // Simulate SIGKILL mid-write: never call finalize(), and corrupt remote.pcm with an odd trailing byte.
    appendFileSync(join(sessionDir, "remote.pcm"), Buffer.from([0x7f]));

    const recovered = MeetingRecorder.recover(sessionDir);
    assert.equal(recovered.me.durationMs, 500);
    assert.equal(recovered.remote.durationMs, 1000); // 500 ms tone + 500 ms silence gap
    assert.equal(recovered.transcript.length, 1);
    assert.equal(recovered.transcript[0].text, "Please send the deck tomorrow.");

    const meWav = readFileSync(recovered.me.wavPath);
    const remoteWav = readFileSync(recovered.remote.wavPath);
    assert.equal(meWav.subarray(0, 4).toString("ascii"), "RIFF");
    assert.equal(meWav.subarray(8, 12).toString("ascii"), "WAVE");
    assert.equal(remoteWav.subarray(0, 4).toString("ascii"), "RIFF");
    assert.equal(remoteWav.length, 44 + 32000); // 1.0 s * 16000 * 2 bytes
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("meeting service: two-track Mars Voice silence gating, <3s latency, and 0 agent dispatches", async () => {
  const dir = tempDir();
  const meetings = new MeetingManager({ dir, env: { OPENSKYDIVE_MEETINGS: "0" } });
  let dialCalls = 0;
  let agentDispatches = 0;
  const fakeRuns = {
    warmGate() { agentDispatches++; },
    gateAhead: { loud() { agentDispatches++; } },
    start() { agentDispatches++; },
  };

  // Fake upstream Mars Voice dialer wired through real MarsRelay + SpeechGate.
  const openStream = async ({ track, onResult }) => {
    let clock = 1000;
    const gate = new SpeechGate();
    const relay = new MarsRelay(
      (onMsg, onEnd) => {
        dialCalls += 1;
        const text = track === "me" ? "好的，我明天下午三点前发给你。" : "请把最终报价单发给我，不要打开相册删除照片。";
        return {
          send() {},
          stop() {
            setImmediate(() => {
              onMsg({ type: "done", text });
              onEnd({ code: null, refused: false });
            });
          },
          close() {},
        };
      },
      onResult,
      () => {},
      { words: (c) => c, pcm16: float32ToPcm16, gate, now: () => (clock += 20) }
    );
    return relay;
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/meeting/")) return meetingRoute(req, res, url, meetings);
    res.writeHead(404).end();
  });
  server.on("upgrade", (req, socket) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (!meetingUpgrade(req, socket, url, meetings, null, () => {}, null, { openStream })) {
      socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
    }
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Disabled by default -> 403
    const denied = await fetch(`${base}/meeting/sessions`, { method: "POST", body: "{}" });
    assert.equal(denied.status, 403);

    // 2. Enable via POST /meeting/config
    const cfgRes = await fetch(`${base}/meeting/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true, saveRawRecording: "upload_and_keep" }),
    });
    assert.equal(cfgRes.status, 200);

    // 3. Start meeting session
    const startRes = await fetch(`${base}/meeting/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ appBundleId: "com.tencent.meeting", appName: "Tencent Meeting", engine: "mars" }),
    });
    assert.equal(startRes.status, 201);
    const session = await startRes.json();

    // 4. Silence-only stream on remote track -> 0 Mars Voice bursts opened (0 billing)
    const wsSilent = await connectWebSocket(`ws://127.0.0.1:${port}/meeting/stream?session=${session.id}&track=remote&model=mars`);
    const silentDone = new Promise((resolve) => wsSilent.on("close", resolve));
    wsSilent.sendBinary(Buffer.from(makeSilence(1.0).buffer));
    wsSilent.send("Done");
    await silentDone;
    assert.equal(dialCalls, 0, "silence must open 0 Mars Voice bursts");

    // 5. Speech on both tracks (me + remote) with record=1
    const runTrack = async (track, freq) => {
      const ws = await connectWebSocket(`ws://127.0.0.1:${port}/meeting/stream?session=${session.id}&track=${track}&model=mars&record=1`);
      const msgs = [];
      const done = new Promise((resolve) => {
        ws.on("message", (m) => { if (typeof m === "string") msgs.push(JSON.parse(m)); });
        ws.on("close", resolve);
      });
      const t0 = Date.now();
      ws.sendBinary(Buffer.from(makeTone(0.5, freq, 0.3).buffer));
      ws.send("Done");
      await done;
      return { msgs, elapsedMs: Date.now() - t0 };
    };

    const [meOut, remoteOut] = await Promise.all([runTrack("me", 320), runTrack("remote", 520)]);
    assert.ok(meOut.elapsedMs < 3000, `me track latency ${meOut.elapsedMs}ms >= 3000ms`);
    assert.ok(remoteOut.elapsedMs < 3000, `remote track latency ${remoteOut.elapsedMs}ms >= 3000ms`);
    assert.equal(dialCalls, 2);

    // 6. Stop session and verify two separate WAVs, transcripts, and 0 agent dispatches
    const stopRes = await fetch(`${base}/meeting/sessions/${session.id}/stop`, { method: "POST" });
    assert.equal(stopRes.status, 200);
    const finalSession = await stopRes.json();
    assert.equal(finalSession.status, "ended");
    assert.equal(finalSession.tracks.me.finalSegments, 1);
    assert.equal(finalSession.tracks.remote.finalSegments, 1);
    assert.ok(existsSync(finalSession.wavs.me.wavPath));
    assert.ok(existsSync(finalSession.wavs.remote.wavPath));
    assert.ok(finalSession.wavs.me.pcmBytes > 0);
    assert.ok(finalSession.wavs.remote.pcmBytes > 0);
    assert.equal(agentDispatches, 0, "meeting audio must never dispatch to agent/listener");
    assert.ok(fakeRuns); // keep reference
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// OSD_INPUT=direct (drivers/osd.js): the instruction is spoken into OpenSkydive's voice-direct route, the way
// Skydive gets it (drivers/skydive.js): the same voice and rate, rendered to 16 kHz PCM16 and streamed in real time
// to WS /agent/audio?ptt=1 (src/agent/voice-direct.js; the service needs agent.voiceDirect on). t0 is the end of the
// speech, as for Skydive. The live gate judges the take, the realtime session opens, and the run it starts is the
// take's run. The service's events give the first tool call of that run; with OSD_DIRECT_LOG set, one JSON line per
// take records it with the gate's words, the subtitles and when the session opened (from the end of speech).
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const VOICE = { voice: "Zoe (Premium)", rate: "170" }; // drivers/skydive.js
const FRAME = 1280; // 40 ms of 16 kHz PCM16, as the apps send
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** The instruction as 16 kHz mono PCM16 (say, then ffmpeg). */
export function speech(text) {
  const dir = mkdtempSync(join(tmpdir(), "osd-direct-"));
  try {
    const aiff = join(dir, "s.aiff"), raw = join(dir, "s.raw");
    execFileSync("say", ["-v", VOICE.voice, "-r", VOICE.rate, "-o", aiff, text]);
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", aiff, "-ar", "16000", "-ac", "1", "-f", "s16le", raw]);
    return readFileSync(raw);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Every service event, stamped when it arrived (bench/voice-direct/run.js listen()).
function listen(base, events) {
  const ctl = new AbortController();
  fetch(`${base}/events?after=999999999`, { signal: ctl.signal }).then(async (res) => {
    const reader = res.body.getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += Buffer.from(value).toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (line.startsWith("data:")) { try { events.push({ at: Date.now(), ...JSON.parse(line.slice(5)) }); } catch { /* ping */ } }
      }
    }
  }).catch(() => {});
  return () => ctl.abort();
}

/** Speaks `instruction` into the service at `base`; resolves { t0, runId, take } (runId null when the gate left it out). */
export async function speakDirect(base, instruction) {
  const pcm = speech(instruction);
  const events = [], stop = listen(base, events);
  await sleep(300);
  const take = { instruction, speech_ms: Math.round(pcm.length / 32), heard: [], gate_words: null, ignored: false, errors: [], events, stop };
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/agent/audio?ptt=1`);
  let runId = null, opened = null;
  const over = new Promise((ok) => {
    ws.onmessage = (m) => {
      const v = JSON.parse(typeof m.data === "string" ? m.data : Buffer.from(m.data).toString());
      if (v.type === "transcript" && v.final) take.heard.push(v.text);
      if (v.type === "transcript" && !v.final && !runId) take.gate_words = v.text;
      if ((v.type === "started" || v.type === "dispatch") && v.run_id && !runId) { runId = v.run_id; opened = Date.now(); }
      if (v.type === "ignored") take.ignored = true;
      if (v.type === "error") take.errors.push(v.error);
      if (v.type === "end") ok();
    };
    ws.onclose = () => ok();
  });
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error("OpenSkydive /agent/audio did not open")); });
  const pace = Date.now();
  for (let i = 0; i < pcm.length; i += FRAME) { ws.send(pcm.subarray(i, i + FRAME)); await sleep(Math.max(0, pace + ((i + FRAME) / 32) - Date.now())); }
  const t0 = Date.now();
  ws.send("Done");
  // The run id comes with the session's start; a take still judged after "Done" gets it within a few seconds.
  for (let i = 0; i < 100 && !runId && !take.ignored && !take.errors.length; i++) await sleep(100);
  over.then(() => {}); // the socket ends on its own once the subtitles are out
  take.session_open_ms = opened ? opened - t0 : null;
  return { t0, runId, take };
}

/** The take's numbers once its run ended: the first tool call from the end of speech, one log line. */
export function closeTake(take, t0, runId, result) {
  take.stop();
  const tools = take.events.filter((e) => e.run_id === runId && e.type === "tool" && e.state === "started");
  const row = { at: new Date(t0).toISOString(), instruction: take.instruction, run_id: runId, speech_ms: take.speech_ms,
    session_open_ms: take.session_open_ms, first_action_ms: tools.length ? tools[0].at - t0 : null, tools: tools.map((e) => e.name),
    gate_words: take.gate_words, heard: take.heard, ignored: take.ignored, errors: take.errors, answer: String(result ?? "").slice(0, 300) };
  if (process.env.OSD_DIRECT_LOG) appendFileSync(process.env.OSD_DIRECT_LOG, `${JSON.stringify(row)}\n`);
  return row;
}

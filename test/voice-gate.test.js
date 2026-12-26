// The Mars Voice gate (src/voice/gate.js) and relay (src/voice/mars-relay.js) with a fake server dial: a silent
// room opens no dictation, speech opens one with its pre-roll, trailing silence, a stalled app and a burst that
// hears no words close it, and "Done" settles the take.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SpeechGate, RATE } from "../src/voice/gate.js";
import { MarsRelay } from "../src/voice/mars-relay.js";
import { pcm16, marsVoiceWords } from "../src/voice/mars.js";

/** Room tone: noise at `amp` (RMS about amp/sqrt(3)). */
const room = (secs, amp = 0.002) => Float32Array.from({ length: Math.round(secs * RATE) }, () => (Math.random() * 2 - 1) * amp);
/** Speech-like: a 180 Hz tone with a 4 Hz syllable envelope. */
const speech = (secs, amp = 0.05) => Float32Array.from({ length: Math.round(secs * RATE) }, (_, i) =>
  amp * Math.sin(2 * Math.PI * 180 * i / RATE) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * i / RATE)));

/** Feeds audio in 100 ms chunks, as the apps send it. */
function play(relay, audio) {
  for (let i = 0; i < audio.length; i += 1600) relay.feed(audio.subarray(i, i + 1600));
}

function harness({ reply } = {}) {
  const dials = [], results = [], log = [];
  let t = 0;
  const dial = (onMessage, onEnd) => {
    const d = { bytes: 0, stops: 0, chunks: [], onMessage, onEnd };
    d.send = (pcm) => { d.bytes += pcm.length; d.chunks.push(pcm); };
    d.stop = () => { d.stops++; (reply ?? ((x) => { x.onMessage({ type: "done", text: "打开计算器。" }); x.onEnd({ code: null }); }))(d); };
    d.close = () => {};
    dials.push(d);
    return { send: d.send, stop: d.stop, close: d.close };
  };
  const relay = new MarsRelay(dial, (r) => results.push(r), (l) => log.push(l), { words: marsVoiceWords, pcm16, gate: new SpeechGate({ floor: 0.001 }), now: () => t });
  return { relay, dials, results, log, advance: (ms) => { t += ms; } };
}

test("five minutes of a silent room open no dictation, and Done ends the take at once", () => {
  const h = harness();
  for (let i = 0; i < 300; i++) play(h.relay, room(1));
  assert.equal(h.dials.length, 0);
  h.relay.done();
  assert.deepEqual(h.results, [{ type: "result", text: "", segment: 0, is_final: true, is_eof: true }]);
  assert.match(h.log.at(-1), /0 bursts, 0 bytes sent/);
});

test("speech after room tone opens one dictation with the pre-roll, and trailing silence stops it", () => {
  const h = harness();
  play(h.relay, room(10));
  play(h.relay, speech(1.5));
  assert.equal(h.dials.length, 1);
  // The first send carries the 0.8 s before the onset was confirmed: the soft start of the first word.
  assert.ok(h.dials[0].chunks[0].length >= 0.75 * RATE * 2, `pre-roll ${h.dials[0].chunks[0].length} bytes`);
  play(h.relay, room(1.5));
  assert.equal(h.dials[0].stops, 0, "a pause under 2 s keeps the dictation");
  play(h.relay, room(1));
  assert.equal(h.dials[0].stops, 1);
  assert.ok(h.dials[0].bytes < 6 * RATE * 2, "about 4.5 s of audio, never the whole take");
  play(h.relay, room(5));
  play(h.relay, speech(1));
  assert.equal(h.dials.length, 2, "the next speech opens the next dictation");
  h.relay.done();
  const finals = h.results.filter((r) => r.is_final);
  assert.deepEqual(finals.map((r) => [r.text, r.segment, r.is_eof]), [["打开计算器。", 0, false], ["打开计算器。", 1, false], ["", 2, true]]);
});

test("a dictation stops when the app sends no audio, and when it hears no words in 12 s", () => {
  const h = harness();
  play(h.relay, speech(1));
  assert.equal(h.dials.length, 1);
  h.advance(3500);
  h.relay.tick();
  assert.equal(h.dials[0].stops, 1, "stalled app");
  const n = harness({ reply: (d) => d.onEnd({ code: "transcription_failed" }) });
  play(n.relay, speech(1));
  n.advance(12500);
  play(n.relay, speech(0.1));
  n.relay.tick();
  assert.equal(n.dials[0].stops, 1, "no words");
  assert.equal(n.results.filter((r) => r.error || r.type === "error").length, 0, "a noise burst is no error");
  n.relay.close();
});

test("short speech the gate was still judging when Done came is sent", () => {
  const h = harness();
  play(h.relay, room(2));
  play(h.relay, speech(0.1));
  h.relay.done();
  assert.equal(h.dials.length, 1);
  assert.equal(h.dials[0].stops, 1);
  assert.equal(h.results.at(-1).is_eof, true);
});

test("a refused dictation fails the take with the apps' words", () => {
  const h = harness();
  play(h.relay, speech(1));
  h.dials[0].onEnd({ code: "credits_exhausted", refused: true });
  assert.deepEqual(h.results.at(-1), { type: "error", message: marsVoiceWords("credits_exhausted") });
});

test("a quiet speaker (about -46 dBFS) in a quiet room still opens a dictation", () => {
  const h = harness();
  play(h.relay, room(5, 0.0015));
  play(h.relay, speech(1, 0.007));
  assert.equal(h.dials.length, 1);
  h.relay.close();
});

test("a fan that starts mid-take stops counting as speech within seconds", () => {
  const h = harness({ reply: (d) => d.onEnd({ code: "transcription_failed" }) });
  play(h.relay, room(5));
  for (let i = 0; i < 300; i++) play(h.relay, room(1, 0.03));
  assert.ok(h.dials.length <= 1, `${h.dials.length} dictations`);
  assert.ok(h.dials.every((d) => d.bytes < 10 * RATE * 2), "a short one at most");
  h.relay.close();
});

test("a word said alone stops its dictation after 0.8 s of silence; a pause inside longer speech keeps 2 s", () => {
  const h = harness();
  play(h.relay, room(5));
  play(h.relay, speech(0.6)); // "退出"
  play(h.relay, room(0.6));
  assert.equal(h.dials[0].stops, 0, "0.6 s after a short word: still listening");
  play(h.relay, room(0.4));
  assert.equal(h.dials[0].stops, 1, "1 s after a short word: settled");
  play(h.relay, room(5));
  play(h.relay, speech(0.6)); // "退出" then, without a long pause, "计算器"
  play(h.relay, room(0.5));
  play(h.relay, speech(0.9));
  play(h.relay, room(1.5));
  assert.equal(h.dials[1].stops, 0, "about 1.2 voiced seconds: the 2 s pause applies");
  play(h.relay, room(0.7));
  assert.equal(h.dials[1].stops, 1);
});

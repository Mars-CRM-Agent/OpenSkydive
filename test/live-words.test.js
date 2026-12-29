// A live generation's words in numbers (live-words.js): the cut text of a spoken answer is reported, a whole answer
// is not, words after turnComplete count as late for their own generation and never for the next one, and the log
// holds no words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LiveWords, looksCut, audioMsOf } from "../src/agent/live-words.js";

// One PCM16 24 kHz chunk of `ms` milliseconds.
const audio = (ms = 250) => ({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: Buffer.alloc((ms * 48) | 0).toString("base64") } }] } } });
const words = (text) => ({ serverContent: { outputTranscription: { text } } });
const both = (text, ms = 250) => ({ serverContent: { ...audio(ms).serverContent, outputTranscription: { text } } });
const complete = (tokens) => ({ serverContent: { turnComplete: true }, ...(tokens && { usageMetadata: { responseTokenCount: tokens, responseTokensDetails: [{ modality: "AUDIO", tokenCount: tokens }] } }) });

function manual() {
  const timers = new Map(); let n = 0;
  return { set: (f) => { timers.set(++n, f); return n; }, clear: (id) => timers.delete(id), fire: () => { const fs = [...timers.values()]; timers.clear(); fs.forEach((f) => f()); } };
}

function run(seq) {
  const lines = [], timers = manual();
  const w = new LiveWords((l) => lines.push(l), { timers });
  for (const v of seq) (Array.isArray(v) ? w.push(v[0], true) : w.push(v));
  timers.fire();
  return lines;
}

test("the act-2 answer is reported: its words stop on a Chinese character, its voice is 2 s", () => {
  const lines = run([both("计算结果"), ...Array(7).fill(audio()), complete()]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^words: audio 2000 ms, 4 characters, sentence end no, interrupted no, tool no, late 0 characters, short yes$/);
});

test("whole answers are not reported: a sentence, a bare number, digits, mixed Chinese and English", () => {
  for (const text of ["结果是 408。", "408", "结果是 408", "结果是四百零八。", "已打开 Notes", "已在 Excel 里写好。", "Done!"]) {
    const [line] = run([both(text), ...Array(7).fill(audio()), complete()]);
    assert.match(line, /short no$/, text);
  }
});

test("the log has numbers only, never the words", () => {
  const [line] = run([both("计算结果是 408。"), complete()]);
  assert.ok(!/计算|408/.test(line), line);
});

test("an interrupted generation, one that ends in a tool call and a cue without words are not reported", () => {
  assert.match(run([both("计算结果"), audio(), audio(), audio(), { serverContent: { interrupted: true } }, complete()])[0], /interrupted yes.*short no$/);
  assert.match(run([both("我先打开"), audio(), audio(), audio(), { toolCall: { functionCalls: [{ name: "open_app", args: {} }] } }, complete()])[0], /tool yes.*short no$/);
  assert.match(run([audio(), audio(), audio(), audio(), complete()])[0], /0 characters.*short no$/);
});

test("a short sound is too short to judge, and a generation without audio has no length", () => {
  assert.match(run([both("好"), complete()])[0], /audio 250 ms.*short no$/);
  assert.match(run([words("计算结果"), complete()])[0], /audio \? ms.*short \?$/);
});

test("the audio length comes from Live's audio tokens when it reports them, else from the bytes", () => {
  assert.equal(audioMsOf({ responseTokensDetails: [{ modality: "AUDIO", tokenCount: 50 }] }, 4800, 24000), 2000);
  assert.equal(audioMsOf(null, 96000, 24000), 2000);
  assert.equal(audioMsOf(null, 0, 24000), null);
  assert.match(run([both("计算结果"), complete(50)])[0], /audio 2000 ms/);
});

test("words after turnComplete count as late for that generation, not for the next one", () => {
  // [message] marks one live-late.js took as the ended answer's; a late message carries audio too (elev-2)
  const lines = run([both("计算结果"), audio(), audio(), audio(), complete(), [both("是 408。")], [complete()], both("现在是三点。"), complete()]);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /4 characters.*late 5 characters, short yes$/);
  assert.match(lines[1], /6 characters.*late 0 characters, short no$/);
});

test("the next generation starting right away writes the line at once; a quiet session writes it when the timer runs out", () => {
  const lines = [], timers = manual();
  const w = new LiveWords((l) => lines.push(l), { timers });
  [both("结果是 408。"), complete()].forEach((v) => w.push(v));
  assert.equal(lines.length, 0, "waits for late words");
  w.push(audio());
  assert.equal(lines.length, 1, "a new generation started");
  [both("好的。"), complete()].forEach((v) => w.push(v));
  timers.fire();
  assert.equal(lines.length, 2);
});

test("Doubao's messages and a message without content are ignored", () => {
  assert.deepEqual(run([{ type: "response.audio.delta", delta: "AAAA" }, null, {}]), []);
});

test("looksCut needs an audio length", () => {
  assert.equal(looksCut({ audioMs: null, text: "计算结果" }), null);
  assert.equal(looksCut({ audioMs: 2000, text: "计算结果" }), true);
  assert.equal(looksCut({ audioMs: 2000, text: "计算结果", interrupted: true }), false);
});

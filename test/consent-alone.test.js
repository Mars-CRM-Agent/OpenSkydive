// A spoken yes to a payment question counts only on its own (src/consent/alone.js, src/voice/speech-log.js): whole takes
// from the audio, through the real speech gate and relay, with a made-up recognizer that loses words as the real one can.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ConsentGate } from "../src/consent/gate.js";
import { judgeYes } from "../src/consent/alone.js";
import { MarsRelay } from "../src/voice/mars-relay.js";
import { SpeechGate } from "../src/voice/gate.js";
import { SpeechLog, appSounds } from "../src/voice/speech-log.js";

const INFO = { text: "要付款 99 元给蓝山咖啡，同意吗？", lang: "zh-Hans", action: "pay", amount: { value: 99, currency: "¥" }, payee: "蓝山咖啡", app: "Shop", mark: "m", why: "pay" };
const tone = (ms, on) => Float32Array.from({ length: ms * 16 }, (_, i) => (on ? 0.1 * Math.sin(i / 4) : 0));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Plays `script` into a question that is open: [{say: ms, text}, {quiet: ms}, …]. The dictation covering some words
 * answers with their texts joined (null: it fails), `lag` ms after it stopped (an array: per dictation). Like the apps, what came back is sent
 * joined once the microphone has been quiet for 2 s. `mars: false`: a local model, which has no dictations here.
 */
async function play(script, { lag = 1200, mars = true, spoken = false } = {}) {
  let now = 1_000_000;
  const speech = new SpeechLog(() => now), logs = [];
  const gate = new ConsentGate({ appWaitMs: 5, now: () => now, speech, log: (l) => logs.push(l), change: async () => ({ change: false, by: "test" }) }); // other words: no change
  gate.connect(() => {});
  const answer = gate.ask(INFO);
  await wait(1);
  const id = gate.current.id;
  if (spoken === true) gate.played(id); else if (!spoken) { gate.asked(id); now += 1000; } // "late": the script says when it plays
  const due = [], got = [], ear = speech.stream(), lagOf = (k) => (Array.isArray(lag) ? lag[k] ?? lag.at(-1) : lag);
  let dials = 0;
  let said = [], lastSound = 0, began = null, asked = !spoken;
  const dial = (onMessage, onEnd) => { const k = dials++; const b = { send() {}, close() {}, stop() { const words = said; said = []; due.push([now + lagOf(k), () => { if (words.includes(null)) return onEnd({ code: "transcription_failed" }); onMessage({ type: "done", text: words.join("") }); onEnd({ code: null }); }]); } }; return b; };
  const relay = mars && new MarsRelay(dial, (r) => { if (r.text) { began ??= now; if (r.is_final) got.push(r.text); } }, () => {}, { words: (c) => c, pcm16: () => Buffer.alloc(0), gate: new SpeechGate({ floor: 0.001 }), now: () => now, speech });
  const step = (on) => {
    const chunk = tone(100, on);
    now += 100;
    ear(chunk);
    if (relay) relay.feed(chunk);
    if (on) lastSound = now;
    for (const d of due.splice(0)) d[0] <= now ? d[1]() : due.push(d);
    if (got.length && now - lastSound > 2000) { const text = got.splice(0).join(""); gate.heard(id, text, now - (began ?? now)); began = null; }
  };
  for (const s of [...script, { quiet: 6000 }]) {
    if (s.asked) { gate.asked(id); asked = true; continue; }
    if (s.played) { gate.played(id); continue; }
    if (s.say) { if (mars) said.push(s.text); else due.push([now + s.say + lagOf(0), () => { began ??= now; if (s.text) got.push(s.text); }]); }
    for (let t = 0; t < (s.say ?? s.quiet); t += 100) { step(!!s.say); await null; } // a judge of other words answers between steps
  }
  await wait(120); // a yes that waited for a transcript is looked at again
  relay && relay.close();
  const open = gate.pending, stepped = open && !!gate.current.step; // a counted yes opens the amount step (step.js)
  if (open) gate.settle(id, false, "test over");
  return { result: stepped ? "amount step" : open ? "open" : (await answer).reason, logs };
}
const yes = { say: 400, text: "同意。" }, gap = (ms) => ({ quiet: ms });
const result = async (...a) => (await play(...a)).result;

test("a yes on its own is agreed to, also after an addition more than 3 s before it", async () => {
  for (const mars of [true, false]) {
    assert.equal(await result([yes], { mars }), "amount step");
    assert.equal(await result([{ say: 1200, text: "再加一块蛋糕。" }, gap(4000), yes], { mars }), "amount step");
    assert.equal(await result([{ say: 700, text: "我同意。" }], { mars }), "amount step", "said in one go");
  }
});

test("我不 and 同意 with a pause: never a yes, whatever became of the first part", async () => {
  // Under 0.8 s the two share one dictation; from there a short word ends its own (gate.js SHORT_HANG).
  for (const ms of [300, 500, 900, 1500, 2000, 2500]) for (const text of ["我。", "", null, "窝。"]) for (const lag of [300, 1200, 3500]) {
    assert.equal(await result([{ say: 400, text }, gap(ms), yes], { lag }), "open", `${ms} ms, heard as ${text}, ${lag} ms late`);
  }
});

test("the same after a longer sentence, whose dictation ends only after 2 s of quiet", async () => {
  for (const ms of [500, 1500, 1900, 2300, 2800]) for (const text of ["再加一块蛋糕。", "", null]) {
    assert.equal(await result([{ say: 1200, text }, gap(ms), yes]), "open", `${ms} ms, heard as ${text}`);
  }
});

test("a local model or an engine without dictations of its own", async () => {
  for (const ms of [300, 900, 2000, 2900]) for (const text of ["我。", ""]) assert.equal(await result([{ say: 400, text }, gap(ms), yes], { mars: false }), "open", `${ms} ms, ${text}`);
  assert.equal(await result([{ say: 400, text: "我不。" }, gap(900), yes], { mars: false }), "declined");
});

test("the two parts together are a refusal: declined at once", async () => {
  for (const [a, ms] of [["我不。", 500], ["我不。", 900], ["不。", 900], ["我不", 2500], ["先不。", 1500]]) assert.equal(await result([{ say: 400, text: a }, gap(ms), yes]), "declined", `${a} ${ms}`);
});

test("a refusal needs nothing else: right after other words, or during the question", async () => {
  for (const text of ["不同意。", "我不同意。", "先不同意。", "算了。", "退出。", "不用了。", "不，同意。"]) assert.equal(await result([{ say: 900, text: "再加一块蛋糕。" }, gap(2500), { say: 500, text }]), "declined", text);
  for (const ms of [500, 1200]) assert.equal(await result([{ say: 900, text: "再加一块蛋糕。" }, gap(ms), { say: 500, text: "不同意。" }]), "declined", "sent as one text");
  assert.equal(await result([{ say: 500, text: "不同意。" }, gap(3000), { asked: true }], { spoken: true }), "declined");
});

test("after a yes that did not count, saying it again on its own does", async () => {
  assert.equal(await result([{ say: 400, text: "我。" }, gap(900), yes, gap(4000), yes]), "amount step");
  assert.equal(await result([yes, gap(1200), yes]), "amount step", "twice is still a yes");
});

test("the question heard back through the speaker is not other speech; the user's words over it are", async () => {
  const echo = (text) => [{ say: 2500, text }, { asked: true }, gap(2600), yes];
  assert.equal(await result(echo("要付款99元给蓝山咖啡，同意吗？"), { spoken: true, lag: 300 }), "amount step");
  assert.equal(await result(echo("再加一块蛋糕。"), { spoken: true, lag: 300 }), "open");
});

test("speech after the yes is waited for, and undoes it", async () => {
  assert.equal(await result([yes, gap(1000), { say: 400, text: "不要了。" }]), "open");
  assert.equal(await result([yes, gap(1000), { say: 400, text: "不同意。" }]), "declined");
  assert.equal(await result([yes, gap(1000), { say: 400, text: null }]), "open");
});

test("engines the apps run: the microphone's own stretches decide", () => {
  const now = 50_000, judge = (sounds, more) => judgeYes({ text: "同意", kind: "payment", log: null, sounds: sounds && appSounds(sounds, now), question: { text: INFO.text, playedFrom: null, askedAt: 1 }, ...more }).verdict;
  assert.equal(judge([[2500, 2100]]), "alone");
  assert.equal(judge([[9000, 8000], [2500, 2100]]), "alone");
  assert.equal(judge([[4000, 3500], [2500, 2100]]), "blocked");
  assert.equal(judge([[4000, 3500], [2500, 2100]], { earlier: ["我不"] }), "no");
  assert.equal(judge([[2500, 2400], [2350, 2100]]), "alone", "a gap too short to be a pause");
  assert.equal(judge([]), "blocked"); assert.equal(judge(null), "blocked", "an app that does not say");
  assert.equal(judge([[9000, 8500], [2500, 2100]], { wordsAt: now - 8000 }), "blocked", "the words came before the last sound");
});

test("a yes whose earlier speech is still being transcribed waits for it", async () => {
  // "我不" comes back 3.5 s late, after the yes was sent: the yes waits, then the two together are a refusal.
  assert.equal(await result([{ say: 400, text: "我不。" }, gap(900), yes], { lag: [3500, 300] }), "declined");
  assert.equal(await result([{ say: 400, text: "我。" }, gap(900), yes], { lag: [3500, 300] }), "open");
});

test("a refusal in a later dictation undoes a yes judged with it", () => {
  const b = (from, to, text) => ({ from, to, text }), snd = (from, to) => ({ from, to, voiced: to - from, stream: null });
  const log = { bursts: [b(1000, 1800, "同意。"), b(3000, 3800, "不同意。")], sounds: () => [snd(1100, 1500), snd(3100, 3500)] };
  const judge = (l) => judgeYes({ text: "同意", kind: "payment", log: l, sounds: null, question: { text: INFO.text, playedFrom: null, askedAt: 1 } }).verdict;
  assert.equal(judge(log), "no");
  assert.equal(judge({ ...log, bursts: [log.bursts[0], b(3000, 3800, "")] }), "blocked");
});

// The question plays for 5 s (silent here, as with the speaker off); the refusal comes at `at` ms after it began, then
// "同意" 0.3 s later. The recognizer returns "同意。", nothing or fails for the refusal. Never a payment.
const PLAY = 5000;
function during(at, no, heardAs) {
  const parts = [{ say: no === "不" ? 200 : 400, text: heardAs }, gap(300), { say: 450, text: "同意。" }], out = [gap(at)];
  let t = at, asked = false;
  for (const p of parts) {
    const len = p.say ?? p.quiet;
    if (!asked && t + len > PLAY) { // the question ends inside this part: split it there
      const a = PLAY - t;
      if (a > 0) out.push(p.say ? { ...p, say: a } : gap(a));
      out.push({ asked: true }); asked = true;
      out.push(p.say ? { say: len - Math.max(0, a), text: a > 0 ? "" : p.text } : gap(len - Math.max(0, a)));
    } else out.push(p);
    t += len;
  }
  if (!asked) out.push(gap(PLAY - t), { asked: true });
  return out;
}

test("a refusal said while the question plays is never a yes, whatever the recognizer made of it", async () => {
  const times = [];
  for (let t = 0; t < PLAY - 1000; t += 500) times.push(t);
  for (let t = PLAY - 1000; t <= PLAY + 600; t += 100) times.push(t);
  for (const at of times) for (const no of ["不", "我不", "不要"]) for (const heardAs of ["", null, no]) for (const mars of [true, false]) {
    if (!mars && heardAs === null) continue; // a local model has no failed dictation
    const r = await result(during(at, no, heardAs), { spoken: true, mars });
    assert.ok(r === "open" || r === "declined", `${no} at ${at} ms heard as ${JSON.stringify(heardAs)} (mars ${mars}): ${r}`);
  }
});

test("a yes said after the question, with its echo heard through the speaker, still counts", async () => {
  for (const after of [2600, 3500]) { // under 2 s the echo and the yes are one dictation, which is no plain yes
    const echo = [{ say: PLAY, text: "要付款 99 元给蓝山咖啡，同意吗？" }, { asked: true }, gap(after), yes];
    assert.equal(await result(echo, { spoken: true, lag: 300 }), "amount step", `${after} ms after`);
  }
  // A yes that began while the question still played does not count, by the sound and not by when its words came.
  assert.equal(await result([gap(4500), yes, gap(200), { asked: true }], { spoken: true }), "open");
});

// As the apps report it, in milliseconds (the Mac app's speech.log shows whole seconds; the gate does not use it): the
// question starts playing 1 s into the script and ends PLAY ms later. `parts` start `at` ms after the question began
// (before it when negative), each split where the question starts or ends.
function around(at, parts) {
  const Q0 = 1000, marks = [[Q0, { played: true }], [Q0 + PLAY, { asked: true }]], out = [];
  let t = 0;
  const upTo = (end, p) => { // emit `p` (or quiet) from t to end, with the marks that fall inside it
    while (marks.length && marks[0][0] < end) { const [m, mark] = marks.shift(); if (m > t) out.push(p ? { say: m - t, text: "" } : gap(m - t)); out.push(mark); t = m; }
    if (end > t) out.push(p ? { say: end - t, text: p.text } : gap(end - t));
    t = end;
  };
  upTo(Q0 + at);
  for (const p of parts) upTo(t + (p.say ?? p.quiet), p.say ? p : null);
  upTo(Q0 + PLAY + 1);
  return out;
}

test("Mac path in milliseconds: a refusal then a yes, from 0.5 s before the question to 0.5 s after it, never pays; nor a yes begun before it ended", async () => {
  const lone = [{ say: 450, text: "同意。" }], after = (no) => [{ say: no === "不" ? 200 : 400, text: no }, gap(300), { say: 450, text: "同意。" }];
  for (const mars of [true, false]) {
    for (const at of [-500, 0, 500, 2000, 2500, 3000, 4500, 5000, 5500]) for (const no of ["不", "我不"]) {
      const r = await result(around(at, after(no)), { spoken: "late", mars });
      assert.ok(r === "open" || r === "declined", `${no} then yes at ${at} ms (mars ${mars}): ${r}`);
    }
    for (const at of [-500, 0, 500, 2000, 2500, 3000, 4500, 4900]) assert.equal(await result(around(at, lone), { spoken: "late", mars }), "open", `lone yes at ${at} ms (mars ${mars})`);
  }
  // Begun once the question has ended, it is the answer: the user waited for the question.
  assert.equal(await result(around(5500, lone), { spoken: "late" }), "amount step");
});

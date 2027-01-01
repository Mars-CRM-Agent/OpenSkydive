// The gate on a live planner's own voice (Gemini Live, Mars-Live; voiceout.js). In real use most Mars-Live runs opened
// with "好的", some spoke while still working, said the same result twice after a check turn, closed with an offer
// ("还需要我做点什么吗？") or claimed a mark they never made. The instructions (VOICE_NOTE) ask for one short result; this gate holds the program to it:
//   1. The first moment of each generation is held until its words are known (HOLD_UNITS units, or HOLD_MS of audio,
//      or its end). Measured on those runs, the voice streams at about the speed it plays (0.15-0.17 s a character
//      from first token to turnComplete), so holding a whole answer would delay it by its own length.
//   2. Then: a generation that calls a tool says nothing (it is working); one that claims a thing done that no tool did
//      (speechtext.js falseClaim) says nothing, and verify.js sends the run back; one that opens with "好的" or
//      "抱歉" is not played: its words without the opening are spoken through the account's speech route in the same
//      catalog voice (tts.js), never a system voice; anything else plays at once.
//   3. A closing offer is cut where it starts; a generation that turns into a tool call is cut there.
//   4. Once a run has spoken a result, a later answer (after a check, a nudge or new video) is held whole and played only
//      when it says something new: a repeat of the result (similar >= REPEAT) is dropped, and so is a fragment of fewer than
//      HOLD_UNITS units (a check turn on the test Mac answered only "calculator." after "计算器已打开。", 2026-12-25).

import { ack, falseClaim, offerAt, saysDone, similar, tidy, unitsOf } from "./speechtext.js";

export const HOLD_UNITS = 4;
export const HOLD_MS = 1200;
export const REPEAT = 0.8;

// The same result again: similar words and no number the result did not have. An added instruction's answer often
// repeats the earlier one and adds to it ("12乘以8是96，再加上100是196" after "12乘以8是96", test Mac 2026-12-25).
const numbers = (t) => String(t ?? "").match(/\d+(?:\.\d+)?/g) ?? [];
// A short answer that carries a number the result did not ("42。" after an earlier answer) is a result, not a fragment.
export const addsNumber = (text, answered) => { const had = new Set(numbers(answered)); return numbers(text).some((n) => !had.has(n)); };
export function repeatOf(text, answered) {
  if (!answered || !(similar(text, answered) >= REPEAT)) return false;
  const had = new Set(numbers(answered));
  return !numbers(text).some((n) => !had.has(n));
}

const fresh = () => ({ mode: "hold", audio: [], text: "", at: null, tool: false, heard: false });

/** One Live message of a live run (vo: VoiceOut, g: the run's generation state, said: voiceOf(v)). */
export function hearLive(vo, run, g, said, v) {
  if (said.flush) {
    if (g.open) { vo.cast({ type: "voice", run_id: run, gen: g.gen, flush: said.flush }); vo.next(g, { remember: false }); }
    g.st = null; // held words of a generation the user talked over are never said
  }
  const st = (g.st ??= fresh());
  for (const a of said.audio) {
    st.at ??= vo.now(); st.heard = true;
    if (st.mode === "live") out(vo, run, g, a); else if (st.mode !== "mute") st.audio.push(a);
  }
  if (said.text) {
    const before = st.text.length;
    st.text += said.text;
    if (st.mode === "live") {
      // Words up to a closing offer go out; the offer itself never does.
      const at = offerAt(st.text);
      const shown = at < 0 ? said.text : st.text.slice(before, Math.max(before, at));
      if (shown) words(vo, run, g, shown);
    }
  }
  if (v?.toolCall) st.tool = true;
  if (st.mode === "hold" && (st.tool || said.done || unitsOf(st.text).length >= HOLD_UNITS || (st.at != null && vo.now() - st.at >= HOLD_MS))) decide(vo, run, g, st);
  if (st.mode === "live" && (st.tool || offerAt(st.text) >= 0)) cut(vo, run, g, st, st.tool ? "tool" : "offer");
  if (said.done) end(vo, run, g, st);
}

function decide(vo, run, g, st) {
  if (st.tool) st.mode = "mute";
  else if (g.answered) st.mode = "full";
  else if (!vo.claimOk(run, st.text)) st.mode = "mute";
  else if (ack(st.text) && vo.speaks(run)) st.mode = "respeak";
  else { st.mode = "live"; for (const a of st.audio) out(vo, run, g, a); st.audio = []; const at = offerAt(st.text); const shown = at < 0 ? st.text : st.text.slice(0, at); if (shown) words(vo, run, g, shown); }
}

function end(vo, run, g, st) {
  g.st = null;
  if (!st.heard && !st.text.trim()) return; // a bare turnComplete after a tool call
  const clean = tidy(st.text);
  const backed = vo.claimOk(run, st.text);
  let said = "";
  if (st.tool || st.mode === "mute") said = "";
  else if (st.mode === "full") {
    if (clean && backed && (unitsOf(clean).length >= HOLD_UNITS || addsNumber(clean, g.answered)) && !repeatOf(clean, g.answered)) {
      said = clean;
      if (clean !== st.text.trim()) respeak(vo, run, clean);
      else if (st.audio.length) { for (const a of st.audio) out(vo, run, g, a); words(vo, run, g, st.text); }
      else { words(vo, run, g, st.text); return fillIn(vo, run, g, clean, said); }
    }
  } else if (st.mode === "respeak") { if (clean && backed) { respeak(vo, run, clean); said = clean; } }
  else if (st.mode === "live") {
    said = backed ? clean : "";
    // Words without audio (Gemini Live sent only its transcription in 6 of 9 Windows runs, 2026-12-22): spoken by tts.js
    // under this generation's number, so the two never mix.
    if (!g.audio && g.said.trim() && !st.cut) return fillIn(vo, run, g, clean || g.said.trim(), said);
  }
  if (said && !st.tool) g.answered = said;
  if (g.open) vo.next(g);
}

// Words cast without audio: tts.js speaks them under this generation's number; the live voice goes on in the next.
function fillIn(vo, run, g, text, said) {
  const gen = g.gen;
  g.filling = gen; g.filled = false;
  if (said) g.answered = said;
  vo.next(g);
  vo.unvoiced?.(run, text, gen);
}

function cut(vo, run, g, st, why) {
  if (g.open) vo.cast({ type: "voice", run_id: run, gen: g.gen, flush: why });
  st.mode = "mute"; st.cut = true; st.audio = [];
}

function respeak(vo, run, text) { vo.unvoiced?.(run, text, null); }

function out(vo, run, g, a) {
  g.open = g.audio = true;
  vo.plays(g, g.line, a.data, a.rate);
  vo.cast({ type: "voice", run_id: run, gen: g.gen, audio: a.data, rate: a.rate });
}

function words(vo, run, g, text) {
  g.open = true;
  g.said += text;
  vo.cast({ type: "voice", run_id: run, gen: g.gen, text });
  vo.echo(g, text);
}

/** The claim check VoiceOut asks (runs.js): false when the words claim a thing no tool of the run did. */
export const claimCheck = (verifier) => (text) => !verifier || !verifier.calls ||
  (!(verifier.opens?.failed?.click && saysDone(text)) && !falseClaim(text, verifier.okNow?.() ?? new Set()));

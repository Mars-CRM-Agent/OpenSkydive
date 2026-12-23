import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract and behavior tests for issue #136: when the microphone hears speech-level audio for several seconds
// but the system speech recognizer produces no text, both Windows and macOS fall back only to an already
// installed local model (never cloud / Mars Voice, never auto-downloading) and tell the user to speak again,
// or show a clear hint with a one-click button to Settings > Voice. Sparse noises never accumulate and active
// cancellation never shows the hint.
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const win = (p) => read(`app-win/src/OpenSkydive.Win/${p}`);
const mac = (p) => read(`app/Sources/OpenSkydive/${p}`);
const body = (src, start, end) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
};

// Mirror of SilentSpeechWatch (UtterancePause.cs and SpeechInput+Pause.swift) for deterministic timeline tests.
function createWatch({ floorInit = 0.12, minLevel = 0.3, mult = 2.5 } = {}) {
  const MIN_SPEECH = 1.2, WAIT = 4.5, WINDOW = 6.0, QUIET_RESET = 2.0;
  let samples = [], floor = floorInit, firstSpeech = null, lastSound = null, lastSample = null, disabled = false;
  const windowSpeech = () => samples.reduce((a, s) => a + s.dt, 0);
  const prune = (now) => {
    samples = samples.filter((s) => now - s.at <= WINDOW);
    if (samples.length === 0 && (lastSound === null || now - lastSound >= QUIET_RESET)) firstSpeech = null;
  };
  return {
    hear(level, now) {
      if (disabled) return;
      prune(now);
      floor = level < floor ? level : floor + (level - floor) * 0.002;
      if (level > Math.max(minLevel, floor * mult)) {
        if (firstSpeech === null) firstSpeech = now;
        lastSound = now;
        if (lastSample !== null) {
          const dt = now - lastSample;
          if (dt > 0 && dt <= 0.5) samples.push({ at: now, dt });
        }
      } else if (lastSound !== null && now - lastSound >= QUIET_RESET && windowSpeech() < MIN_SPEECH) {
        samples = []; firstSpeech = null; lastSound = null;
      }
      lastSample = now;
    },
    noteWords() { disabled = true; },
    due(now) {
      if (disabled) return null;
      prune(now);
      if (samples.length === 0) { firstSpeech = null; return null; }
      if (lastSound !== null && now - lastSound >= QUIET_RESET && windowSpeech() < MIN_SPEECH) {
        samples = []; firstSpeech = null; lastSound = null; return null;
      }
      if (firstSpeech === null || windowSpeech() < MIN_SPEECH) return null;
      const elapsed = now - firstSpeech;
      return elapsed >= WAIT ? elapsed : null;
    },
  };
}

test("SilentSpeechWatch: sparse short sounds 20 s apart never trigger", () => {
  const w = createWatch();
  for (let burst = 0; burst < 6; burst++) {
    const start = burst * 20;
    for (let t = 0; t < 20; t += 0.1) {
      const now = start + t;
      w.hear(t < 0.4 ? 0.7 : 0.12, now);
      assert.equal(w.due(now), null, `should not trigger at t=${now.toFixed(1)}`);
    }
  }
});

test("SilentSpeechWatch: continuous speech with no words triggers at ~4.5 s", () => {
  const w = createWatch();
  let triggeredAt = null;
  for (let t = 0; t <= 6; t += 0.1) {
    w.hear(t < 2.0 ? 0.7 : 0.12, t);
    if (w.due(t) !== null) { triggeredAt = t; break; }
  }
  assert.ok(triggeredAt !== null && triggeredAt >= 4.5 && triggeredAt <= 4.7, `expected ~4.5 s, got ${triggeredAt}`);
});

test("SilentSpeechWatch: does not trigger after words arrive", () => {
  const w = createWatch();
  for (let t = 0; t <= 6; t += 0.1) {
    w.hear(0.7, t);
    if (Math.abs(t - 1.5) < 0.05) w.noteWords();
    assert.equal(w.due(t), null);
  }
});

test("Windows and macOS share the same sliding-window SilentSpeechWatch constants and never trigger on active cancel", () => {
  const winWatch = win("CommandBar/UtterancePause.cs");
  const macWatch = mac("SpeechInput+Pause.swift");
  for (const [label, src] of [["Windows", winWatch], ["macOS", macWatch]]) {
    assert.match(src, /1\.2/, `${label} missing 1.2 s min speech`);
    assert.match(src, /4\.5/, `${label} missing 4.5 s wait`);
    assert.match(src, /6\.0/, `${label} missing 6.0 s sliding window`);
    assert.match(src, /2\.0/, `${label} missing 2.0 s quiet reset`);
  }
  const winVoice = win("CommandBar/VoiceInput.cs");
  assert.match(winVoice, /public void Stop\(\) \{ userCanceled = true; onEnd = null; End\(null\); \}/);
  assert.match(winVoice, /!wasCanceled && wasFinishing && !streamingUtterances && silentWatch\.HadSpeech/);
  const macVoice = mac("SpeechInput.swift");
  assert.match(macVoice, /func stop\(\) \{ userCanceled = true; onEnd = nil; onNoWords = nil; end\(error: nil\) \}/);
  assert.match(macVoice, /!wasCanceled && wasFinishing && !joinsSegments && !keepsOpen && silentWatch\.hadSpeech\(\) && heard\.isEmpty/);
});

test("Windows: silent-speech fallback uses only an installed local model, never cloud or auto-download", () => {
  const voice = win("CommandBar/VoiceInput.cs");
  const handler = body(voice, "void HandleNoWords(double elapsed)", "void Heard(string utt)");
  assert.match(handler, /InstalledModel\(\) is \{ \} model/);
  assert.doesNotMatch(handler, /MarsVoice/, "no-words fallback must not upload speech to Mars Voice");
  assert.doesNotMatch(handler, /Install\(/, "no-words fallback must not auto-download a model");
  assert.match(handler, /Trouble = SpeechTrouble\.NoWords;/);
  assert.match(win("CommandBar/HudModel.Voice.cs"), /VoiceFix is SpeechTrouble\.NoRecognizer or SpeechTrouble\.NoWords/);
  assert.match(win("CommandBar/SpeechTrouble.cs"), /SpeechTrouble\.NoWords => Loc\.T\("Voice_NoWords"\)/);
});

test("macOS: silent-speech fallback uses only an installed local model and offers one-click Voice settings", () => {
  const hudVoice = mac("HUDModel+Voice.swift");
  const handler = body(hudVoice, "private func voiceHeardNoWords()", "\n    }\n");
  assert.match(handler, /LocalVoiceModels\.shared\.installed/);
  assert.doesNotMatch(handler, /MarsVoice/, "no-words fallback must not upload speech to Mars Voice");
  assert.doesNotMatch(handler, /\.install\(/, "no-words fallback must not auto-download a model");
  assert.match(handler, /offersVoiceSettings = true/);
  assert.match(mac("OutputCard.swift"), /model\.offersVoiceSettings && !model\.outputOpen/);
  assert.match(mac("OutputExpiry.swift"), /model\.offersVoiceSettings/);
  assert.match(mac("HUDController.swift"), /model\.openVoiceSettings = \{ \[weak self\] in SettingsView\.request\(\.voice\)/);
});

test("both platforms localize the silent-speech and re-speak copy in en, zh-Hans and zh-Hant", () => {
  for (const locale of ["en-US", "zh-Hans", "zh-Hant"]) {
    const resw = win(`Strings/${locale}/Resources.resw`);
    assert.match(resw, /name="Voice_NoWords"/, `${locale} missing Voice_NoWords`);
    assert.match(resw, /name="Voice_WindowsNoWordsFallbackLocal"/, `${locale} missing Voice_WindowsNoWordsFallbackLocal`);
  }
  assert.match(win("Strings/en-US/Resources.resw"), /please speak again/);
  assert.match(win("Strings/zh-Hans/Resources.resw"), /请再说一遍/);
  assert.match(win("Strings/zh-Hant/Resources.resw"), /請再說一遍/);
  for (const locale of ["zh-Hans", "zh-Hant"]) {
    const strings = read(`app/Resources/${locale}.lproj/Localizable.strings`);
    assert.match(strings, /Apple speech heard no words · switched to %@, please speak again/, `${locale} missing Apple fallback notice`);
    assert.match(strings, /Microphone hears sound, but Apple speech produced no text/, `${locale} missing Apple no-words hint`);
    assert.match(strings, /"Get X-ASR"/, `${locale} missing Get X-ASR`);
    assert.match(strings, /"Open Settings › Voice"/, `${locale} missing Open Settings › Voice`);
  }
});

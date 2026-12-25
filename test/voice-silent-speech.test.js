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
// VoiceInput is split in two partial files: the take itself and how it ends.
const winVoiceInput = () => win("CommandBar/VoiceInput.cs") + win("CommandBar/VoiceInput.End.cs");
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
  const winVoice = winVoiceInput();
  assert.match(winVoice, /public void Stop\(\) \{ userCanceled = true; onEnd = null; End\(null\); \}/);
  assert.match(winVoice, /NoWordsHint\.On && error is null && !wasCanceled && wasFinishing && !streamingUtterances && silentWatch\.HadSpeech/);
  const macVoice = mac("SpeechInput.swift");
  assert.match(macVoice, /func stop\(\) \{ userCanceled = true; onEnd = nil; onNoWords = nil; end\(error: nil\) \}/);
  assert.match(macVoice, /!wasCanceled && wasFinishing && !joinsSegments && !keepsOpen && silentWatch\.hadSpeech\(\) && heard\.isEmpty/);
});

test("Windows: silent-speech fallback uses only an installed local model, never cloud or auto-download", () => {
  const voice = winVoiceInput();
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
  assert.match(handler, /installedVoiceModel, voice\.continuous/);
  assert.match(hudVoice, /LocalVoiceModels\.shared\.installed/);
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
  assert.match(win("Strings/en-US/Resources.resw"), /now · say again/);
  assert.match(win("Strings/zh-Hans/Resources.resw"), /已改用 \{0\}，请再说</);
  assert.match(win("Strings/zh-Hant/Resources.resw"), /已改用 \{0\}，請再說</);
  for (const locale of ["zh-Hans", "zh-Hant"]) {
    const strings = read(`app/Resources/${locale}.lproj/Localizable.strings`);
    assert.match(strings, /"%@ now · say again"/, `${locale} missing Apple fallback notice`);
    assert.match(strings, /The microphone hears you, but Apple speech produced no text/, `${locale} missing Apple no-words hint`);
    assert.match(strings, /"Get X-ASR"/, `${locale} missing Get X-ASR`);
    assert.match(strings, /"Open Settings › Voice"/, `${locale} missing Open Settings › Voice`);
  }
});

// The no-words hint and its Settings button were approved for release on 2026-12-25: on by default on both platforms.
// OPENSKYDIVE_VOICE_NO_WORDS_HINT=0 turns it off, so a take with sound but no words keeps listening as in 0.1.48 unless
// an installed local model can take over.
test("the no-words hint is on by default on both platforms, and the switch can still turn it off", () => {
  const winHint = body(win("CommandBar/SpeechTrouble.cs"), "public static class NoWordsHint", "\n}\n");
  assert.match(winHint, /const bool Default = true;/);
  assert.match(winHint, /OPENSKYDIVE_VOICE_NO_WORDS_HINT/);
  const macHint = body(mac("SpeechInput+Pause.swift"), "enum NoWordsHint", "\n}\n");
  assert.match(macHint, /private static let defaultOn = true/);
  assert.match(macHint, /OPENSKYDIVE_VOICE_NO_WORDS_HINT/);
});

test("with the hint off and no local model, neither platform watches for no words or shows the hint", () => {
  const voice = winVoiceInput();
  assert.match(voice, /static bool WatchesNoWords\(\) => NoWordsHint\.On \|\| LocalVoiceModels\.Shared\.List is null \|\| InstalledModel\(\) is not null;/);
  const arms = voice.match(/silentWatch\.Reset\(enabled: true\)/g) ?? [];
  const guarded = voice.match(/if \(WatchesNoWords\(\)\) \{ silentWatch\.Reset\(enabled: true\); onNoWords = HandleNoWords; \}/g) ?? [];
  assert.equal(guarded.length, arms.length, "every arming of the no-words watch checks WatchesNoWords");
  const handler = body(voice, "void HandleNoWords(double elapsed)", "void Heard(string utt)");
  const guard = handler.indexOf("InstalledModel() is null && !NoWordsHint.On");
  assert.ok(guard > 0 && guard < handler.indexOf("mic.Stop()"), "hint off: the take keeps listening, nothing is torn down");

  const speech = mac("SpeechInput.swift");
  assert.doesNotMatch(speech, /silentWatch\.reset\(enabled: true\)/);
  assert.match(speech, /silentWatch\.reset\(enabled: watchesNoWords\)/);
  const hudVoice = mac("HUDModel+Voice.swift");
  assert.match(hudVoice, /watchesNoWords: NoWordsHint\.on \|\| \(voice\.continuous && \(LocalVoiceModels\.shared\.list == nil \|\| installedVoiceModel != nil\)\)/);
  const macHandler = body(hudVoice, "private func voiceHeardNoWords()", "\n    }\n");
  assert.ok(macHandler.indexOf("if !NoWordsHint.on { listen(); return }") < macHandler.indexOf("offersVoiceSettings = true"));
});

test("the fallback line names the model by its first word and stays short enough for the bar", async () => {
  // The bar's status line has room for about 25 Latin characters on macOS (it shares the row with the placeholder).
  assert.match(read("app/Sources/OpenSkydive/HUDModel+Voice.swift"), /String\(ui: "\\\(model\.shortName\) now · say again"\)/);
  assert.match(win("CommandBar/VoiceInput.cs"), /Loc\.Format\("Voice_WindowsNoWordsFallbackLocal", model\.ShortName\)/);
  const { MODELS } = await import("../src/voice/catalog.js");
  const longest = Math.max(...MODELS.map(m => m.name.split(" ")[0].length));
  assert.ok(`${"x".repeat(longest)} now · say again`.length <= 26, "the English fallback line no longer fits the bar");
});

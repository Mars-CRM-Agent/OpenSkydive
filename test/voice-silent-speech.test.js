import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for issue #136: when the microphone hears speech-level audio for several seconds but the
// system speech recognizer produces no text, both Windows and macOS fall back only to an already installed
// local model (never cloud / Mars Voice, never auto-downloading), or show a clear hint with a one-click
// button to Settings > Voice.
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const win = (p) => read(`app-win/src/OpenSkydive.Win/${p}`);
const mac = (p) => read(`app/Sources/OpenSkydive/${p}`);
const body = (src, start, end) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
};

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

test("both platforms localize the silent-speech copy in en, zh-Hans and zh-Hant", () => {
  for (const locale of ["en-US", "zh-Hans", "zh-Hant"]) {
    const resw = win(`Strings/${locale}/Resources.resw`);
    assert.match(resw, /name="Voice_NoWords"/, `${locale} missing Voice_NoWords`);
    assert.match(resw, /name="Voice_WindowsNoWordsFallbackLocal"/, `${locale} missing Voice_WindowsNoWordsFallbackLocal`);
  }
  for (const locale of ["zh-Hans", "zh-Hant"]) {
    const strings = read(`app/Resources/${locale}.lproj/Localizable.strings`);
    assert.match(strings, /Apple speech heard no words/, `${locale} missing Apple fallback notice`);
    assert.match(strings, /Microphone hears sound, but Apple speech produced no text/, `${locale} missing Apple no-words hint`);
    assert.match(strings, /"Get X-ASR"/, `${locale} missing Get X-ASR`);
    assert.match(strings, /"Open Settings › Voice"/, `${locale} missing Open Settings › Voice`);
  }
});

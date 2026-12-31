// Every way out of the command bar stops what voice started (founder 2026-12-24): the Stop button and Esc end the
// microphone and the task in one press, a collapsed bar never keeps listening, and the voice key during a run stops
// everything without listening again. Checked in the macOS and Windows sources, since neither app runs in npm test.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const body = (text, signature) => {
  const at = text.indexOf(signature);
  assert.ok(at >= 0, `missing ${signature}`);
  let depth = 0;
  for (let i = text.indexOf("{", at); i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(at, i + 1);
  }
  throw new Error(`unclosed ${signature}`);
};

const MAC = "app/Sources/OpenSkydive/";
const WIN = "app-win/src/OpenSkydive.Win/CommandBar/";

test("macOS: Stop and Esc end voice and the task together", () => {
  const stop = body(src(`${MAC}HUDModel.swift`), "func stop() {");
  assert.match(stop, /stopRunAndVoice\(\)/);
  assert.doesNotMatch(stop, /return/);
  assert.match(body(src(`${MAC}HUDController.swift`), "private func escape()"), /model\.stop\(\)/);
});

test("Stop button during a run stops the run and voice, also while the bar listens to steer it", () => {
  const mac = body(src(`${MAC}HUDView.swift`), "@ViewBuilder private var controls: some View {");
  assert.match(mac, /^[^]*?if model\.phase == \.running \|\| model\.consent != nil \{\s*stopButton\(action: model\.stop\)/);
  const win = src(`${WIN}HudView.cs`);
  assert.match(win, /if \(model\.Phase == HudPhase\.Running \|\| model\.Consent is not null\) model\.Stop\(\);\s*else if \(model\.IsListening\) model\.ToggleListening\(\);/);
});

test("macOS: closing the bar always stops listening, also during a run", () => {
  const close = body(src(`${MAC}HUDController.swift`), "private func close()");
  assert.match(close, /if model\.isListening \{ model\.endVoice\(send: false\) \}/);
  assert.doesNotMatch(close, /phase/);
});

test("macOS: the voice key during a run stops the run and voice", () => {
  const key = body(src(`${MAC}HUDController.swift`), "func watchVoiceKey(");
  assert.match(key, /phase == \.running \{[^}]*stopRunAndVoice\(\)/s);
});

test("Windows: Stop and Esc end voice and the task together", () => {
  const stop = body(src(`${WIN}HudModel.cs`), "public void Stop()");
  assert.match(stop, /EndVoice\(send: false\)/);
  assert.match(stop, /StopRun\(\)/);
  assert.doesNotMatch(stop, /return/);
  const esc = src(`${WIN}HudWindow.Escape.cs`);
  assert.match(body(esc, "void HandleEscape()"), /if \(Model\.IsBusy \|\| Model\.Consent is not null\) Model\.Stop\(\); else Hide\(\);/);
  // An Esc the view never got is handled from the keyboard hook, once, and only with the bar in front.
  assert.match(body(esc, "void OnHookEscape(long seen)"), /GetForegroundWindow\(\) != hwnd\) return;[^]*escHandledAt >= seen[^]*HandleEscape\(\);/);
  assert.match(src(`${WIN}HudWindow.cs`), /WatchEscape\(\);/);
  // Esc is taken by the whole bar, not only the text box, which is hidden while listening.
  assert.match(src(`${WIN}HudView.cs`), /\n        PreviewKeyDown \+= \(_, e\) => \{ if \(!e\.Handled && e\.Key == VirtualKey\.Escape\)/);
  assert.match(src(`${WIN}HudView.cs`), /new KeyboardAccelerator \{ Key = VirtualKey\.Escape \}/);
  assert.match(esc, /uMsg == WM_KEYDOWN && wParam == VK_ESCAPE && visible/);
  assert.doesNotMatch(body(src(`${WIN}HudView.cs`), "void OnInputKeyDown"), /Escape/);
});

test("Windows: hiding the bar (hotkey, tray icon) always stops listening", () => {
  assert.match(body(src(`${WIN}HudWindow.cs`), "public void Hide()"), /if \(Model\.IsListening\) Model\.EndVoice\(send: false\)/);
});

test("Windows: the voice key during a run stops everything and does not listen again", () => {
  const running = body(src(`${WIN}HudWindow.VoiceKey.cs`), "if (Model.Phase == HudPhase.Running)");
  assert.match(running, /Model\.Stop\(\)/);
  assert.doesNotMatch(running, /StartVoice/);
});

test("macOS: plain Esc in HUDPanel calls onCancel before the text field editor can consume it, sparing IME marked text", () => {
  const send = body(src(`${MAC}HUDPanel.swift`), "override func sendEvent(_ event: NSEvent) {");
  assert.match(send, /event\.keyCode == UInt16\(kVK_Escape\)/);
  assert.match(send, /hasMarkedText\(\) != true/);
  assert.match(send, /onCancel\(\)/);
});

test("Windows: clicking the bar while listening takes keyboard focus so Esc reaches HudView", () => {
  const win = src(`${WIN}HudView.cs`) + src(`${WIN}HudView.Pointer.cs`);
  assert.match(win, /barHost\.PointerPressed \+= \(_, e\) =>[\s\S]*?if \(model\.IsListening\) InputPressed\?\.Invoke\(\);/);
  assert.match(win, /FocusInput\(\) => typingStack\.Visibility == Visibility\.Visible \? inputBox\.Focus\(FocusState\.Programmatic\) : actionBtn\.Focus\(FocusState\.Pointer\);/);
});

test("macOS: a replayed end of the previous run does not end the new one before its id is known", () => {
  // Without this, Stop and Esc were ignored for the rest of a run whose bar had taken the last run's "stopped" as its own.
  const model = src(`${MAC}HUDModel.swift`);
  assert.match(body(model, "private func handle(_ event: AgentEvent) {"), /phase == \.running, runID == nil, early\.hold\(event\)/);
  assert.match(body(model, "func started(_ id: String) {"), /early\.release\(for: id\)/);
  assert.match(body(model, "func begin(_ line: String) {"), /early\.drop\(\)/);
  const ends = src(`${MAC}EarlyEnds.swift`);
  assert.match(ends, /"stopped", "error", "done"/);
  assert.match(ends, /run == nil \|\| run == id/);
});

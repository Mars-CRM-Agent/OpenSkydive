import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The command bar's "Turn On <browser>…" offer (issue #65) behaves on Windows as on macOS, and the Settings switches
// are reachable by UI Automation. The Windows app has no .NET test project, so these read its source, as the other
// app-win tests do; the ROG end-to-end run in the PR checks the same four points on screen.
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const win = (p) => read(`app-win/src/OpenSkydive.Win/${p}`);
const body = (src, start, end) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
};

test("the offer keeps the card on screen, on both platforms", () => {
  const mac = body(read("app/Sources/OpenSkydive/OutputExpiry.swift"), "private var held", "\n    }\n");
  assert.match(mac, /model\.offersBrowser != nil/, "macOS card holds while it offers a browser");
  const held = body(win("CommandBar/OutputExpiry.cs"), "bool Held =>", ";");
  assert.match(held, /model\.OffersBrowser is not null/, "Windows card fades after 20 s while it still offers a browser");
});

test("one press on the offer asks to confirm that browser", () => {
  const card = win("CommandBar/OutputCard.cs");
  assert.match(card, /offeringBrowser is \{ \} browser\) shownModel\?\.TurnOnBrowser\?\.Invoke\(browser\)/);
  assert.doesNotMatch(win("CommandBar/HudModel.cs"), /OpenBrowsers/, "the offer no longer only opens the page");
  const bar = win("CommandBar/HudWindow.cs");
  assert.match(bar, /TurnOnBrowser = id => \{ BrowserControl\.RequestConfirm\(id\); SettingsPanes\.Request\(SettingsPaneId\.Browsers\)/);
  const pane = win("Settings/BrowsersPane.cs");
  // The list can arrive before the new Settings window lays the page out: ask once the page is loaded.
  assert.match(pane, /if \(root\.IsLoaded\) _ = AskIfRequested\(\);\s*else root\.Loaded \+= \(_, _\) => _ = AskIfRequested\(\);/);
  const ask = body(pane, "async Task AskIfRequested()", "\n        }\n");
  assert.match(ask, /BrowserControl\.TakeConfirmRequest\(\) is \{ \} ask/);
  assert.match(ask, /await BrowserControl\.ConfirmAndEnable\(root\.XamlRoot, row\.Id, row\.Name\)/);
  assert.match(ask, /!BrowserControl\.Enabled\(\)\.Contains\(ask\)/, "a browser already on is not asked about");
  // A request nobody took within a minute is dropped, so a later visit never asks out of the blue.
  assert.match(win("Shell/BrowserControl.cs"), /DateTime\.UtcNow - q\.At < TimeSpan\.FromMinutes\(1\) \? q\.Id : null/);
});

test("the card drops the offer once that browser is on, wherever it was turned on", () => {
  const control = win("Shell/BrowserControl.cs");
  const set = body(control, "public static bool Set(", "catch");
  assert.ok(set.indexOf("Changed?.Invoke(id, on)") > set.indexOf("File.Move("), "Changed fires only after the file is written");
  const model = win("CommandBar/HudModel.cs");
  assert.match(model, /BrowserControl\.Changed \+= OnBrowserChanged;/);
  assert.match(model, /BrowserControl\.Changed -= OnBrowserChanged;/);
  const handler = win("CommandBar/HudModel.Browser.cs");
  assert.match(handler, /if \(!on \|\| OffersBrowser != id\) return;\s*OffersBrowser = null;\s*Notify\(\);/);
  // macOS clears it after its confirmation succeeds.
  assert.match(read("app/Sources/OpenSkydive/OutputCard.swift"), /confirmAndEnable\(id, name: name\) \{ model\.offersBrowser = nil \}/);
});

test("the command bar's windows step back while the confirmation is open", () => {
  const confirm = body(win("Shell/BrowserControl.cs"), "public static async Task<bool> ConfirmAndEnable", "\n    }\n");
  assert.match(confirm, /StepBack\(true\);\s*try \{[^}]*dialog\.ShowAsync\(\)[^}]*\}\s*finally \{ OpenSkydive\.CommandBar\.HudWin32\.StepBack\(false\); \}/);
  const hud = win("CommandBar/HudWin32.cs");
  assert.match(hud, /FloatLayer => SteppedBack \? HWND_BOTTOM : HWND_TOPMOST/);
  assert.match(body(hud, "public static void ConfigureFloatingWindow", "\n    }\n"), /FollowLayer\(window, hwnd\);/);
  // Every reposition keeps the layer: a card placed while the dialog is open stays behind it.
  for (const f of ["CommandBar/OutputFloat.cs", "CommandBar/OutputFloat.Bar.cs", "CommandBar/HudWindow.cs"]) {
    assert.doesNotMatch(win(f), /HWND_TOPMOST/, `${f} puts itself back on top while the dialog is open`);
    assert.match(win(f), /HudWin32\.FloatLayer/);
  }
});

test("Settings switches are toggles in the UI Automation tree", () => {
  const chrome = win("Shell/WindowChrome.cs");
  assert.match(chrome, /public static MacSwitch MakeMacSwitch\(bool initial, Action<bool> onChanged\) => new\(initial, onChanged\);/);
  assert.match(chrome, /control is MacSwitch && string\.IsNullOrEmpty\(AutomationProperties\.GetName\(control\)\)\) AutomationProperties\.SetName\(control, label\)/);
  const sw = win("Shell/MacSwitch.cs");
  assert.match(sw, /protected override AutomationPeer OnCreateAutomationPeer\(\) => new MacSwitchPeer\(this\);/);
  assert.match(sw, /class MacSwitchPeer\(MacSwitch owner\) : FrameworkElementAutomationPeer\(owner\), IToggleProvider/);
  assert.match(sw, /patternInterface == PatternInterface\.Toggle \? this/);
  assert.match(sw, /public void Toggle\(\) => owner\.Flip\(\);/);
  assert.match(sw, /TogglePatternIdentifiers\.ToggleStateProperty/, "a flip is announced to UIA clients");
  assert.match(sw, /VirtualKey\.Space or VirtualKey\.Enter/, "the keyboard flips it");
  assert.match(sw, /IsTabStop = true;/);
});

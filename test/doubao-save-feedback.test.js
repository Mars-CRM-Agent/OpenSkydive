// Issue #268: on Windows, Settings > Voice > Doubao gave no feedback on Save. Save is now off while the key field is
// empty (as on macOS), and a Credential Manager write that fails is logged and shown on the card instead of being
// swallowed. The behaviour itself is checked by app-win/tests/CredentialWriteTests (dotnet run on Windows).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.env.OSD_TEST_ROOT || fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(root, "app-win/src/OpenSkydive.Win", p), "utf8");
const method = (src, sig) => {
  const at = src.indexOf(sig);
  assert.ok(at >= 0, `no ${sig}`);
  return src.slice(at, src.indexOf("\n    }", at));
};

test("DoubaoToken.Save and ModelKeys.Save report a refused write instead of swallowing it", () => {
  for (const [file, sig] of [["Shell/DoubaoToken.cs", "public static bool Save("], ["Shell/ModelKeys.cs", "public static bool Save("]]) {
    const body = method(read(file), sig);
    assert.doesNotMatch(body, /catch\s*\{\s*\}/, `${file} still swallows the error`);
    assert.match(body, /CredentialWrite\.Try\(/, `${file} does not go through CredentialWrite`);
    assert.match(body, /return ok;/, `${file} does not return the result`);
  }
});

test("the log line never carries the exception text, so a key cannot reach the log", () => {
  const body = read("Shell/CredentialWrite.cs");
  assert.doesNotMatch(body, /\.Message|\$"[^"]*\{e\}|ToString\(\)/);
});

test("the Doubao card disables Save on an empty key field and shows a refused write", () => {
  const card = method(read("Settings/VoicePane.Cards.cs"), "VoiceModelCard DoubaoCard()");
  assert.doesNotMatch(card, /save\.IsEnabled = true/, "Save is always enabled");
  assert.match(card, /save\.IsEnabled = DoubaoSaveForm\.CanSave\(token\.Password\)/);
  assert.match(card, /var written = DoubaoToken\.Save\(/);
  assert.match(card, /card\.SetError\(DoubaoSaveForm\.ErrorKey\(!written\)/);
  assert.match(read("Shell/DoubaoSaveForm.cs"), /"Voice_DoubaoSaveFailed"/);
});

test("the failure sentence exists in en-US, zh-Hans and zh-Hant", () => {
  for (const lang of ["en-US", "zh-Hans", "zh-Hant"]) {
    const m = read(`Strings/${lang}/Resources.resw`).match(/<data name="Voice_DoubaoSaveFailed"[^>]*><value>([^<]+)<\/value>/);
    assert.ok(m && m[1].includes("Windows"), `${lang} lacks Voice_DoubaoSaveFailed`);
  }
});

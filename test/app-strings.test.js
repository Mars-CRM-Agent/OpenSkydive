// The macOS app's translation tables (app/Resources/<lang>.lproj): they parse, both Chinese tables carry the
// same keys, and every translation keeps its key's format specifiers. The keys the Swift code uses are
// checked by build.sh, which has the compiler list them (app/l10n.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check, loadTable, parseStrings, specifiers, TRANSLATED } from "../app/l10n.js";

test("the .strings parser reads comments, escapes and positional specifiers", () => {
  const t = parseStrings('/* c */\n"a \\"b\\"" = "x\\ny";\n// line\n"%@ in %@" = "在 %2$@ 中%1$@";');
  assert.equal(t.get('a "b"'), "x\ny");
  assert.deepEqual(specifiers("%@ in %@"), ["@", "@"]);
  assert.deepEqual(specifiers("在 %2$@ 中%1$lld"), ["lld", "@"]);
  assert.throws(() => parseStrings('"a" = "b"; "a" = "c";'), /duplicate/);
});

test("the translated tables parse and keep every key's format specifiers", () => {
  const { errors } = check(null);
  assert.deepEqual(errors, []);
});

test("Simplified and Traditional Chinese translate the same keys", () => {
  for (const name of ["Localizable", "Runtime", "InfoPlist"]) {
    const [hans, hant] = TRANSLATED.map((lang) => [...loadTable(lang, name).keys()].sort());
    assert.deepEqual(hant, hans, `${name}.strings`);
  }
});

test("macOS and Windows localize all DelegateRun noAgent service codes", () => {
  const swift = readFileSync(new URL("../app/Sources/OpenSkydive/AgentClient.swift", import.meta.url), "utf8");
  const cs = readFileSync(new URL("../app-win/src/OpenSkydive.Win/CommandBar/AgentClient.cs", import.meta.url), "utf8");
  for (const code of ["no_model", "no_plan", "hosted_off", "no_agent"]) {
    assert.match(swift, new RegExp(`"${code}"`), `AgentClient.swift missing ${code}`);
    assert.match(cs, new RegExp(`"${code}"`), `AgentClient.cs missing ${code}`);
  }
  for (const lang of ["en-US", "zh-Hans", "zh-Hant"]) {
    const resw = readFileSync(new URL(`../app-win/src/OpenSkydive.Win/Strings/${lang}/Resources.resw`, import.meta.url), "utf8");
    for (const key of ["Agent_NoModel", "Agent_NoPlan", "Agent_HostedOff", "Agent_NoAgent", "Fallback_RefundSignIn"]) {
      assert.match(resw, new RegExp(`name="${key}"`), `${lang}/Resources.resw missing ${key}`);
    }
  }
  const macCard = readFileSync(new URL("../app/Sources/OpenSkydive/OutputCard.swift", import.meta.url), "utf8");
  const winFloat = readFileSync(new URL("../app-win/src/OpenSkydive.Win/CommandBar/OutputFloat.cs", import.meta.url), "utf8");
  assert.match(macCard, /dismissOutput\(expired: true\);\s*model\.openAccount\?\(\)/, "macOS Sign in dismisses output card");
  assert.match(winFloat, /onSignIn:\s*\(\)\s*=>\s*\{\s*model\.DismissOutput\(\);\s*model\.OpenAccount\?\.Invoke\(\);\s*\}/, "Windows Sign in dismisses output card");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Pull request #434: opening a card of the Windows command bar rebuilt both capsules of the status row, so their glass
// flickered. The Windows app's views have no .NET test project, so this reads the source, as the other win-* tests do.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/CommandBar/${p}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const between = (src, a, b) => {
  const from = src.indexOf(a), to = src.indexOf(b, from + 1);
  assert.ok(from >= 0 && to > from, `${a} … ${b}`);
  return src.slice(from, to);
};

test("opening or closing a card does not rebuild the capsules", () => {
  const key = between(win("HudView.Refresh.cs"), "var key = string.Join(", "if (key == capsulesKey) return;");
  assert.doesNotMatch(key, /MenuOpen/);
});

test("switching cards changes both flags before one refresh", () => {
  const agent = between(win("HudView.Refresh.cs"), "public void SetAgentMenuOpen(", "void RefreshIdleCapsules()");
  const voice = between(win("HudView.Voice.cs"), "public void SetVoiceMenuOpen(", "void RefreshVoiceMenu()");
  assert.match(agent, /if \(open\) voiceMenuOpen = false;/);
  assert.match(voice, /agentMenuOpen = false;/);
  for (const body of [agent, voice]) assert.equal(body.match(/\bRefresh\(\);\n    }/g)?.length, 1);
});

test("the chevron turns with the macOS spring and keeps its angle when a capsule is rebuilt", () => {
  const morph = win("DropdownMorph.cs");
  assert.match(morph, /turn\.To\(open \? 1 : 0, 0\.3, 0, reduceMotion: !SkydiveMotion\.Enabled\);/);
  assert.match(morph, /NewChevron\(\) => chevron = new RotateTransform \{ Angle = 180 \* turn\.Value \};/);
  assert.match(morph, /if \(!spring\.Settled \|\| !turn\.Settled\) return;/, "the frame hook stays until both springs rest");
  assert.match(win("HudView.MenuPill.cs"), /RenderTransform = menu\.NewChevron\(\),/);
});

test("the card still grows out of its capsule as on macOS", () => {
  const morph = win("DropdownMorph.cs");
  assert.match(morph, /spring\.To\(open \? 1 : 0, open \? 0\.42 : 0\.3, open \? 0\.22 : 0,/);
  assert.match(morph, /blob\.Show\(cap,/);
});

test("the capsules are drawn over the cards, so a closing card does not blur their labels", () => {
  const order = [...win("HudView.cs").matchAll(/statusLayer\.Children\.Add\(([\w.]+)\);/g)].map((m) => m[1]);
  assert.equal(order.length, 5);
  assert.equal(order.at(-1), "statusIdleRow");
});

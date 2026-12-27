// The founder removed the dark band behind the command bar's text (2026-12-27: "删除这个黑色的中间遮罩样式"): the
// listening scrim and glow text band on macOS (#298), the idle backing on macOS (#307) and the glow shield on Windows
// (#226). Nothing may draw a dark band or dim the glow behind the bar's line of text again.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("macOS: the bar lays nothing under its text and the glow is not dimmed behind it", () => {
  const view = read("app/Sources/OpenSkydive/HUDView.swift");
  const effects = read("app/Sources/OpenSkydive/HUDEffects.swift");
  const layers = read("app/Sources/VoiceGlowKit/VoiceGlowLayers.swift");
  assert.doesNotMatch(view + effects, /ListeningScrim|IdleBacking|ListeningBand|textBand/);
  assert.doesNotMatch(layers, /textBand|VoiceGlowTextBand/);
  assert.equal(existsSync(new URL("../app/Sources/VoiceGlowKit/VoiceGlowTextBand.swift", import.meta.url)), false);
  assert.equal(existsSync(new URL("../app/Sources/OpenSkydive/HUDIdleBar.swift", import.meta.url)), false);
});

test("Windows: the voice glow is drawn whole, with no shield behind the listening text", () => {
  const glow = read("app-win/src/OpenSkydive.Win/CommandBar/VoiceGlow.cs");
  const view = read("app-win/src/OpenSkydive.Win/CommandBar/HudView.cs");
  assert.doesNotMatch(glow + view, /GlowShield|\.Shield\(|ShieldText/);
  assert.equal(existsSync(new URL("../app-win/src/OpenSkydive.Win/CommandBar/VoiceGlowKit/GlowShield.cs", import.meta.url)), false);
});

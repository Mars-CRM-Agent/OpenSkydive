import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// C9 on the Mac: the voice glow is drawn over the command bar, so at its brightest the words being heard washed out
// (about 1.96:1). VoiceGlowTextBand dims the glow behind the bar's line of text in a soft full-width band, as the
// Windows GlowShield does: the text row padded 3 pt, spread 3 pt, blurred by a vertical Gaussian of σ 9 pt, raised so
// the whole row is covered, and scaled by how bright the glow is. This test reads the Swift source, mirrors the band's
// profile and checks the lines that wire it to the bar.
const app = (p) => readFileSync(new URL(`../app/Sources/${p}`, import.meta.url), "utf8");
const band = app("VoiceGlowKit/VoiceGlowTextBand.swift");
const num = (name) => Number(band.match(new RegExp(`public var ${name}: Double = ([\\d.]+)`))[1]);
const [pad, spread, sigma] = ["pad", "spread", "sigma"].map(num);
const effects = app("OpenSkydive/HUDEffects.swift");
const [, top, bottom, maxDim] = effects.match(/VoiceGlowTextBand\(top: ([\d.]+), bottom: ([\d.]+), maxDim: ([\d.]+)\)/).map(Number);
const shield = readFileSync(new URL("../app-win/src/OpenSkydive.Win/CommandBar/VoiceGlowKit/GlowShield.cs", import.meta.url), "utf8");
const winNum = (name) => Number(shield.match(new RegExp(`${name} = ([\\d.]+)`))[1]);

// erf, Abramowitz and Stegun 7.1.26 (|error| < 1.5e-7).
const erf = (x) => {
  const s = Math.sign(x), a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
  return s * (1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a));
};
function cover(y) {
  const a = top - pad - spread, b = bottom + pad + spread, s = Math.max(0.5, sigma) * Math.SQRT2;
  const blurred = (y) => 0.5 * (erf((y - a) / s) - erf((y - b) / s));
  const edge = Math.min(blurred(top), blurred(bottom));
  return edge > 0 ? Math.min(1, blurred(y) / edge) : 0;
}
const keep = (y, need) => 1 - maxDim * Math.min(Math.max(need, 0), 1) * cover(y);

test("the band uses the Windows shield's padding, spread and blur", () => {
  assert.equal(pad, winNum("Pad"));
  assert.equal(spread, winNum("SpreadY"));
  assert.equal(sigma, winNum("BlurY"));
});

test("the whole text row is covered, and the band fades out smoothly above and below it", () => {
  for (let y = top; y <= bottom; y += 0.5) assert.ok(cover(y) > 0.999, `row ${y}`);
  for (let y = 0; y < 56; y += 0.5) assert.ok(Math.abs(cover(y + 0.5) - cover(y)) < 0.1, `step at ${y}`);
  assert.ok(cover(0) < cover(top) && cover(56) < cover(bottom));
});

test("the band follows the glow's brightness: none without glow, the most at full glow", () => {
  assert.equal(keep((top + bottom) / 2, 0), 1);
  assert.ok(Math.abs(keep((top + bottom) / 2, 1) - (1 - maxDim)) < 1e-9);
  assert.ok(keep((top + bottom) / 2, 0.5) > keep((top + bottom) / 2, 1));
  assert.match(band, /static func need\(_ frame: VoiceGlowFrame\) -> Double \{ frame\.presence \* frame\.glow \}/);
});

test("the listening bar's glow carries the band; the layers mask every glow layer with it", () => {
  assert.match(effects, /BottomGlow\(shape: shape, level: levels\.last \?\? 0\.12, textBand: Self\.barText\)/);
  assert.match(effects, /options\.textBand = textBand/);
  const layers = app("VoiceGlowKit/VoiceGlowLayers.swift");
  assert.match(layers, /\.clipShape\(RoundedRectangle[^\n]*\n\s*\.mask \{\n\s*if let band = c\.options\.textBand \{\n\s*band\.mask\(need: VoiceGlowTextBand\.need\(f\)/);
  // The onboarding demo bar keeps its glow as it is.
  assert.match(app("OpenSkydive/OnboardingDemoParts.swift"), /BottomGlow\(shape: Capsule\(\), level: levels\.last\)/);
});

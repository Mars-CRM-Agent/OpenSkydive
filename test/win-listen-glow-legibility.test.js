import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// While listening, the Windows bar's transcript sat on the colourful voice glow: over a white desktop its brightest
// lobe read about #B1777E behind the words, 3.6:1 for white text. VoiceGlow now dims the glow under each text box
// (VoiceGlowKit/GlowShield.cs) as far as that text's colour needs. The app has no .NET test project, so this reads
// the source and mirrors GlowShield.Apply and BarInk.MaxBackdropGrey; the source checks keep the mirror in step.
// On the ROG's HDR desktop the first version still read 2.2:1: Windows blends a translucent glow in linear light there,
// so the shield now takes the brighter of an sRGB and a linear-light blend. Captures of that version still read 3.4:1
// under white text, and the outermost strokes caught undimmed glow through the buffer's linear upscaling: the shield
// aims for 7:1 and reaches Pad points past each side of the box before it fades.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/CommandBar/${p}`, import.meta.url), "utf8");
const shieldSrc = win("VoiceGlowKit/GlowShield.cs");
const feather = Number(shieldSrc.match(/const double Feather = ([\d.]+);/)[1]);
const pad = Number(shieldSrc.match(/const double Pad = ([\d.]+);/)[1]);
const target = Number(shieldSrc.match(/const double TargetRatio = ([\d.]+);/)[1]);
const readable = Number(win("LiquidGlassLook.cs").match(/const double ReadableGrey = ([\d.]+);/)[1]);

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((Math.min(1, c) + 0.055) / 1.055) ** 2.4);
const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const srgbOver = (r, g, b, a, k, glass) => lum(k * r + (1 - k * a) * glass, k * g + (1 - k * a) * glass, k * b + (1 - k * a) * glass);
// Linear light: the straight colour linearised, then mixed with the linearised glass (as an HDR desktop composes).
const linearOver = (r, g, b, a, k, glass) => {
  const ka = k * a, lg = lin(glass);
  if (ka <= 0) return lum(glass, glass, glass);
  return 0.2126 * (ka * lin(r / a) + (1 - ka) * lg) + 0.7152 * (ka * lin(g / a) + (1 - ka) * lg) + 0.0722 * (ka * lin(b / a) + (1 - ka) * lg);
};
const over = (r, g, b, a, k, glass) => Math.max(srgbOver(r, g, b, a, k, glass), linearOver(r, g, b, a, k, glass));

function maxBackdropGrey([a8, , g8], ratio = 4.5) {
  const a = a8 / 255;
  let lo = 0, hi = 255;
  for (let k = 0; k < 16; k++) {
    const g = (lo + hi) / 2, t = a * g8 + (1 - a) * g;
    if ((lum(t / 255, t / 255, t / 255) + 0.05) / (lum(g / 255, g / 255, g / 255) + 0.05) >= ratio) lo = g; else hi = g;
  }
  return lo;
}

function apply(bytes, bw, bh, sx, sy, box, glassGrey, maxGrey) {
  const [left, top, right, bottom] = [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad];
  const limit = lum(maxGrey / 255, maxGrey / 255, maxGrey / 255), glass = glassGrey / 255;
  for (let py = 0; py < bh; py++) {
    const y = (py + 0.5) * sy, dy = Math.max(0, top - y, y - bottom);
    for (let px = 0; px < bw; px++) {
      const x = (px + 0.5) * sx, dx = Math.max(0, left - x, x - right);
      const mask = 1 - Math.min(1, Math.hypot(dx, dy) / feather);
      if (mask <= 0) continue;
      const i = (py * bw + px) * 4;
      const [b, g, r, a] = [0, 1, 2, 3].map((c) => bytes[i + c] / 255);
      if (a <= 0 || over(r, g, b, a, 1, glass) <= limit) continue;
      let lo = 0, hi = 1;
      for (let k = 0; k < 10; k++) { const mid = (lo + hi) / 2; if (over(r, g, b, a, mid, glass) <= limit) lo = mid; else hi = mid; }
      const scale = 1 - mask * (1 - lo);
      for (let c = 0; c < 4; c++) bytes[i + c] = Math.round(bytes[i + c] * scale);
    }
  }
}

test("the mirror follows GlowShield and BarInk", () => {
  assert.match(shieldSrc, /double mask = 1 - Math\.Min\(1, Math\.Sqrt\(dx \* dx \+ dy \* dy\) \/ Feather\);/);
  assert.match(shieldSrc, /if \(Over\(r, g, b, a, mid, glass\) <= limit\) lo = mid; else hi = mid;/);
  assert.match(shieldSrc, /double scale = 1 - mask \* \(1 - lo\);/);
  assert.match(shieldSrc, /return Math\.Max\(srgb, linear\);/);
  assert.match(shieldSrc, /left -= Pad; top -= Pad; right \+= Pad; bottom \+= Pad;/);
  assert.match(shieldSrc, /0\.2126 \* \(ka \* Lin\(r \/ a\) \+ \(1 - ka\) \* lg\)/);
  assert.match(win("BarInk.cs"), /if \(\(lt \+ 0\.05\) \/ \(lg \+ 0\.05\) >= ratio\) lo = g; else hi = g;/);
  assert.match(win("BarInk.cs"), /MaxBackdropGrey\(Color ink, double ratio = 4\.5\)/);
  assert.ok(Math.abs(maxBackdropGrey([255, 255, 255, 255]) - 118) < 1.5, "white body text");
  assert.ok(Math.abs(maxBackdropGrey([190, 255, 255, 255]) - 93) < 1.5, "secondary text");
});

test("under text the brightest glow reads at 4.5:1 or better in sRGB and linear-light blending, the glow elsewhere untouched", () => {
  const sx = 2, sy = 2, bw = 200, bh = 30, box = [100, 15, 300, 45];
  const lobes = [[255, 255, 255], [255, 180, 190], [120, 255, 140], [90, 170, 255]];
  // Opaque lobes and the translucent edge of one (alpha 0.35), where the two blends differ most.
  for (const ink of [[255, 255, 255, 255], [190, 255, 255, 255]])
    for (const alpha of [1, 0.35]) for (const [r, g, b] of lobes) {
      const bytes = new Uint8Array(bw * bh * 4);
      const pm = (c) => Math.round(c * alpha);
      for (let i = 0; i < bytes.length; i += 4) bytes.set([pm(b), pm(g), pm(r), pm(255)], i); // premultiplied
      const before = bytes.slice();
      const maxGrey = maxBackdropGrey(ink, target);
      apply(bytes, bw, bh, sx, sy, box, readable, maxGrey);
      const glass = readable / 255;
      for (let py = 0; py < bh; py++)
        for (let px = 0; px < bw; px++) {
          const x = (px + 0.5) * sx, y = (py + 0.5) * sy, i = (py * bw + px) * 4;
          const [B, G, R, A] = [0, 1, 2, 3].map((c) => bytes[i + c] / 255);
          // The box and the pad beyond it, where the filtered-up glow still reaches the outermost strokes.
          const inside = x >= box[0] - pad && x <= box[2] + pad && y >= box[1] - pad && y <= box[3] + pad;
          if (inside) {
            // Backdrop luminance under each blend; the text (white at its alpha) over a grey of that luminance.
            for (const bgLum of [srgbOver(R, G, B, A, 1, glass), linearOver(R, G, B, A, 1, glass)]) {
              const grey = bgLum <= 0.0031308 ? bgLum * 12.92 : 1.055 * bgLum ** (1 / 2.4) - 0.055;
              const t = (ink[0] / 255) + (1 - ink[0] / 255) * grey;
              const ratio = (lum(t, t, t) + 0.05) / (bgLum + 0.05);
              assert.ok(ratio >= 4.5, `ink ${ink[0]} over lobe ${[r, g, b]} at alpha ${alpha}: ${ratio.toFixed(2)}:1`);
            }
            // Hue kept: the dimmed pixel is the same colour, scaled.
            if (bytes[i + 3] > 20) assert.ok(Math.abs(bytes[i + 2] / bytes[i + 3] - r / 255) < 0.08);
          }
          const reach = pad + feather;
          const far = x < box[0] - reach || x > box[2] + reach || y < box[1] - reach || y > box[3] + reach;
          if (far) assert.deepEqual([...bytes.slice(i, i + 4)], [...before.slice(i, i + 4)]);
        }
    }
});

test("the bar shields both listening labels, before each frame is uploaded", () => {
  assert.match(win("HudView.cs"), /voiceGlow\.Shield\(earsLabel, listenText\);/);
  const glow = win("VoiceGlow.cs");
  assert.match(glow, /renderer\.Render\(frame, w, h\);\n\s+ShieldText\(w, h\);/);
  assert.match(glow, /LiquidGlassLook\.ReadableGrey,\n\s+BarInk\.MaxBackdropGrey\(ink\.Color, GlowShield\.TargetRatio\)\);/);
});

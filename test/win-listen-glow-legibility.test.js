import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// While listening, the Windows bar's transcript sat on the colourful voice glow: over a white desktop its brightest
// lobe read about #B1777E behind the words, 3.6:1 for white text. VoiceGlow now dims the glow under each text box
// (VoiceGlowKit/GlowShield.cs) as far as that text's colour needs. The app has no .NET test project, so this reads
// the source and mirrors GlowShield.Apply and BarInk.MaxBackdropGrey; the source checks keep the mirror in step.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/CommandBar/${p}`, import.meta.url), "utf8");
const shieldSrc = win("VoiceGlowKit/GlowShield.cs");
const feather = Number(shieldSrc.match(/const double Feather = ([\d.]+);/)[1]);
const readable = Number(win("LiquidGlassLook.cs").match(/const double ReadableGrey = ([\d.]+);/)[1]);

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((Math.min(1, c) + 0.055) / 1.055) ** 2.4);
const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const over = (r, g, b, a, k, glass) => lum(k * r + (1 - k * a) * glass, k * g + (1 - k * a) * glass, k * b + (1 - k * a) * glass);

function maxBackdropGrey([a8, , g8]) {
  const a = a8 / 255;
  let lo = 0, hi = 255;
  for (let k = 0; k < 16; k++) {
    const g = (lo + hi) / 2, t = a * g8 + (1 - a) * g;
    if ((lum(t / 255, t / 255, t / 255) + 0.05) / (lum(g / 255, g / 255, g / 255) + 0.05) >= 4.5) lo = g; else hi = g;
  }
  return lo;
}

function apply(bytes, bw, bh, sx, sy, [left, top, right, bottom], glassGrey, maxGrey) {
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
  assert.match(win("BarInk.cs"), /if \(\(lt \+ 0\.05\) \/ \(lg \+ 0\.05\) >= 4\.5\) lo = g; else hi = g;/);
  assert.ok(Math.abs(maxBackdropGrey([255, 255, 255, 255]) - 118) < 1.5, "white body text");
  assert.ok(Math.abs(maxBackdropGrey([190, 255, 255, 255]) - 93) < 1.5, "secondary text");
});

test("under text the brightest glow reads at 4.5:1 or better, and the glow elsewhere is untouched", () => {
  const sx = 2, sy = 2, bw = 200, bh = 30, box = [100, 15, 300, 45];
  const lobes = [[255, 255, 255], [255, 180, 190], [120, 255, 140], [90, 170, 255]];
  for (const ink of [[255, 255, 255, 255], [190, 255, 255, 255]])
    for (const [r, g, b] of lobes) {
      const bytes = new Uint8Array(bw * bh * 4);
      for (let i = 0; i < bytes.length; i += 4) bytes.set([b, g, r, 255], i); // opaque, premultiplied
      const before = bytes.slice();
      const maxGrey = maxBackdropGrey(ink);
      apply(bytes, bw, bh, sx, sy, box, readable, maxGrey);
      const glass = readable / 255;
      for (let py = 0; py < bh; py++)
        for (let px = 0; px < bw; px++) {
          const x = (px + 0.5) * sx, y = (py + 0.5) * sy, i = (py * bw + px) * 4;
          const [B, G, R, A] = [0, 1, 2, 3].map((c) => bytes[i + c] / 255);
          const bg = [R, G, B].map((c) => c + (1 - A) * glass);
          const t = bg.map((c) => (ink[0] / 255) * (ink[1] / 255) + (1 - ink[0] / 255) * c);
          const inside = x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
          if (inside) {
            const ratio = (lum(...t) + 0.05) / (lum(...bg) + 0.05);
            assert.ok(ratio >= 4.45, `ink ${ink[0]} over lobe ${[r, g, b]} at ${ratio.toFixed(2)}:1`);
            // Hue kept: the dimmed pixel is the same colour, scaled.
            if (bytes[i + 3] > 20) assert.ok(Math.abs(bytes[i + 2] / bytes[i + 3] - r / 255) < 0.08);
          }
          const far = x < box[0] - feather || x > box[2] + feather || y < box[1] - feather || y > box[3] + feather;
          if (far) assert.deepEqual([...bytes.slice(i, i + 4)], [...before.slice(i, i + 4)]);
        }
    }
});

test("the bar shields both listening labels, before each frame is uploaded", () => {
  assert.match(win("HudView.cs"), /voiceGlow\.Shield\(earsLabel, listenText\);/);
  const glow = win("VoiceGlow.cs");
  assert.match(glow, /renderer\.Render\(frame, w, h\);\n\s+ShieldText\(w, h\);/);
  assert.match(glow, /LiquidGlassLook\.ReadableGrey, BarInk\.MaxBackdropGrey\(ink\.Color\)\);/);
});

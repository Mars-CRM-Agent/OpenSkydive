import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// C9: the transcript and the "listening" label sat on the glow's bright lobes and could not be read. GlowShield dims
// the glow behind them in a soft band: the dimming each pixel under a text box needs is spread across the bar, blurred
// towards its top and bottom, raised as a whole where the blur fell short, and eased in and out over time. Captures on
// the ROG's HDR desktop showed the glow 2.0-2.45 times lighter than linear blending predicts, hence HdrGain. This test
// reads the source constants, mirrors the algorithm, and checks the source lines that the mirror copies.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/CommandBar/${p}`, import.meta.url), "utf8");
const src = win("VoiceGlowKit/GlowShield.cs");
const num = (name) => Number(src.match(new RegExp(`${name} = ([\\d.]+)`))[1]);
const [pad, spreadY, blurX, blurY, target, gain, riseS, fallS] =
  ["Pad", "SpreadY", "BlurX", "BlurY", "TargetRatio", "HdrGain", "RiseSeconds", "FallSeconds"].map(num);
const readable = Number(win("LiquidGlassLook.cs").match(/const double ReadableGrey = ([\d.]+);/)[1]);

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((Math.min(1, c) + 0.055) / 1.055) ** 2.4);
const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const srgbOver = (r, g, b, a, k, glass) => lum(k * r + (1 - k * a) * glass, k * g + (1 - k * a) * glass, k * b + (1 - k * a) * glass);
const hdrOver = (r, g, b, a, k, glass) => {
  const ka = k * a, lg = lin(glass);
  if (ka <= 0) return lg;
  const linear = 0.2126 * (ka * lin(r / a) + (1 - ka) * lg) + 0.7152 * (ka * lin(g / a) + (1 - ka) * lg) + 0.0722 * (ka * lin(b / a) + (1 - ka) * lg);
  return lg + gain * (linear - lg);
};
const over = (...v) => Math.max(srgbOver(...v), hdrOver(...v));

function maxBackdropGrey([a8, , g8], ratio) {
  const a = a8 / 255; let lo = 0, hi = 255;
  for (let k = 0; k < 16; k++) {
    const g = (lo + hi) / 2, t = a * g8 + (1 - a) * g;
    if ((lum(t / 255, t / 255, t / 255) + 0.05) / (lum(g / 255, g / 255, g / 255) + 0.05) >= ratio) lo = g; else hi = g;
  }
  return lo;
}

function apply(bytes, bw, bh, sx, sy, boxes, glassGrey, shown, dt) {
  const n = bw * bh, req = new Float32Array(n), glass = glassGrey / 255;
  let any = false;
  for (const [l, t, r, b, maxGrey] of boxes) {
    if (maxGrey >= 255) continue;
    const limit = lum(maxGrey / 255, maxGrey / 255, maxGrey / 255);
    for (let py = Math.max(0, Math.trunc((t - pad) / sy)); py <= Math.min(bh - 1, Math.ceil((b + pad) / sy)); py++)
      for (let px = Math.max(0, Math.trunc((l - pad) / sx)); px <= Math.min(bw - 1, Math.ceil((r + pad) / sx)); px++) {
        const i = (py * bw + px) * 4, [B, G, R, A] = [0, 1, 2, 3].map((c) => bytes[i + c] / 255);
        if (A <= 0 || over(R, G, B, A, 1, glass) <= limit) continue;
        let lo = 0, hi = 1;
        for (let k = 0; k < 10; k++) { const mid = (lo + hi) / 2; if (over(R, G, B, A, mid, glass) <= limit) lo = mid; else hi = mid; }
        req[py * bw + px] = Math.max(req[py * bw + px], 1 - lo); any = true;
      }
  }
  let field = null, lift = 1;
  if (any) {
    // Spread across each row (the band has no ends), then a little vertically, then blur vertically.
    const rows = new Float32Array(n), ry = Math.ceil(spreadY / sy), sp = new Float32Array(n);
    for (let y = 0; y < bh; y++) { let m = 0; for (let x = 0; x < bw; x++) m = Math.max(m, req[y * bw + x]); rows.fill(m, y * bw, y * bw + bw); }
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let m = 0; for (let j = Math.max(0, y - ry); j <= Math.min(bh - 1, y + ry); j++) m = Math.max(m, rows[j * bw + x]); sp[y * bw + x] = m; }
    const s = blurY / sy, r = Math.max(1, Math.ceil(3 * s)), w = []; let sum = 0;
    for (let k = -r; k <= r; k++) { w.push(Math.exp(-k * k / (2 * s * s))); sum += w.at(-1); }
    field = new Float32Array(n);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let v = 0; for (let k = -r; k <= r; k++) v += w[k + r] * sp[Math.min(bh - 1, Math.max(0, y + k)) * bw + x]; field[y * bw + x] = v / sum; }
    for (let p = 0; p < n; p++) if (req[p] > 0) lift = Math.max(lift, req[p] / Math.max(1e-6, field[p]));
  }
  const rise = 1 - Math.exp(-dt / riseS), fall = 1 - Math.exp(-dt / fallS);
  for (let p = 0; p < n; p++) {
    const goal = field ? Math.min(1, field[p] * lift) : 0;
    let now = shown[p]; now += (goal - now) * (goal > now ? rise : fall); shown[p] = now < 1e-4 ? 0 : now;
    if (shown[p] <= 0) continue;
    for (let c = 0; c < 4; c++) bytes[p * 4 + c] = Math.round(bytes[p * 4 + c] * (1 - shown[p]));
  }
}

test("the shield mirror matches the source", () => {
  assert.ok(src.includes("SpreadX = double.PositiveInfinity"));
  // The vertical passes run down each column over all bh rows; a length of 1 left the band with hard top and bottom
  // edges on the ROG while this mirror passed.
  assert.match(src, /Spread\(req, a, bw, bh, rx, 1, bw\);\n\s+Spread\(a, b, bw, bh, ry, bw, bh\);/);
  assert.match(src, /Blur\(b, a, bw, bh, BlurY \/ sy, bw, bh\);/);
  assert.match(src, /int lines = step == 1 \? bh : bw;/);
  assert.match(src, /return Math\.Max\(srgb, lg \+ HdrGain \* \(linear - lg\)\);/);
  assert.match(src, /if \(req\[p\] > 0\) lift = Math\.Max\(lift, req\[p\] \/ Math\.Max\(1e-6, a\[p\]\)\);/);
  assert.match(src, /now \+= \(target - now\) \* \(target > now \? rise : fall\);/);
  assert.match(src, /if \(!any\) \{ Ease\(bytes, n, null, 1, shown, dt\); return; \}/);
  assert.match(src, /if \(Over\(r, g, b, a, mid, glass\) <= limit\) lo = mid; else hi = mid;/);
  assert.match(win("BarInk.cs"), /if \(\(lt \+ 0\.05\) \/ \(lg \+ 0\.05\) >= ratio\) lo = g; else hi = g;/);
});

// A 560 x 56 pt bar at 2 pt per pixel; the label and transcript boxes sit across its middle.
const bw = 280, bh = 28, sx = 2, sy = 2;
const inks = { label: [255, 255, 255, 255], take: [255, 255, 255, 255], status: [190, 255, 255, 255] };
const boxesFor = (second) => [[20, 18, 86, 41, maxBackdropGrey(inks.label, target)], [180, 18, 372, 38, maxBackdropGrey(inks[second], target)]];
const glowBytes = ([r, g, b], alpha) => { const out = new Uint8Array(bw * bh * 4); const pm = (c) => Math.round(c * alpha); for (let i = 0; i < out.length; i += 4) out.set([pm(b), pm(g), pm(r), pm(255)], i); return out; };
const settle = (bytes, boxes) => { const shown = new Float32Array(bw * bh); let out; for (let f = 0; f < 60; f++) { out = bytes.slice(); apply(out, bw, bh, sx, sy, boxes, readable, shown, 1 / 30); } return { out, shown }; };

test("behind the words the brightest glow reads at 4.5:1 or better, as an sRGB or an HDR desktop shows it", () => {
  const glass = readable / 255;
  for (const second of ["take", "status"]) for (const alpha of [1, 0.35])
    for (const lobe of [[255, 255, 255], [255, 180, 190], [120, 255, 140], [90, 170, 255]]) {
      const boxes = boxesFor(second), { out } = settle(glowBytes(lobe, alpha), boxes);
      boxes.forEach(([l, t, r, b], k) => {
        const ink = k === 0 ? inks.label : inks[second];
        for (let py = Math.ceil(t / sy); py <= Math.floor(b / sy); py++) for (let px = Math.ceil(l / sx); px <= Math.floor(r / sx); px++) {
          const i = (py * bw + px) * 4, [B, G, R, A] = [0, 1, 2, 3].map((c) => out[i + c] / 255);
          for (const bg of [srgbOver(R, G, B, A, 1, glass), hdrOver(R, G, B, A, 1, glass)]) {
            const grey = bg <= 0.0031308 ? bg * 12.92 : 1.055 * bg ** (1 / 2.4) - 0.055, a = ink[0] / 255, t2 = a + (1 - a) * grey;
            const ratio = (lum(t2, t2, t2) + 0.05) / (bg + 0.05);
            assert.ok(ratio >= 4.5, `${second} ink ${ink[0]} over ${lobe} at alpha ${alpha}: ${ratio.toFixed(2)}:1`);
          }
          if (out[i + 3] > 20) assert.ok(Math.abs(out[i + 2] / out[i + 3] - lobe[0] / 255) < 0.08, "hue kept");
        }
      });
    }
});

test("the dimming is a band with no ends or hard edges", () => {
  const { shown } = settle(glowBytes([255, 255, 255], 1), boxesFor("take"));
  for (let y = 0; y < bh; y++) {
    const row = shown.subarray(y * bw, y * bw + bw);
    assert.ok(Math.max(...row) - Math.min(...row) < 1e-6, `row ${y} is even across the bar`);
    if (y > 0) assert.ok(Math.abs(row[0] - shown[(y - 1) * bw]) < 0.2, `row ${y} steps by ${Math.abs(row[0] - shown[(y - 1) * bw]).toFixed(2)}`);
  }
});

test("the band eases in with the words and out after them, and no text leaves the glow untouched", () => {
  const bytes = glowBytes([255, 180, 190], 1), shown = new Float32Array(bw * bh), boxes = boxesFor("take");
  const settled = settle(bytes, boxes).shown[14 * bw];
  apply(bytes.slice(), bw, bh, sx, sy, boxes, readable, shown, 1 / 30);
  assert.ok(shown[14 * bw] < settled * 0.5, "first frame stays short of the full band");
  for (let f = 0; f < 60; f++) apply(bytes.slice(), bw, bh, sx, sy, boxes, readable, shown, 1 / 30);
  const full = shown[14 * bw];
  apply(bytes.slice(), bw, bh, sx, sy, [], readable, shown, 1 / 30);
  assert.ok(shown[14 * bw] > full * 0.8, "it fades rather than vanishing");
  const untouched = bytes.slice();
  apply(untouched, bw, bh, sx, sy, [], readable, new Float32Array(bw * bh), 1 / 30);
  assert.deepEqual([...untouched], [...bytes]);
});

test("the bar shields both listening labels each frame, before the frame is uploaded", () => {
  assert.match(win("HudView.cs"), /voiceGlow\.Shield\(earsLabel, listenText\);/);
  const glow = win("VoiceGlow.cs");
  assert.match(glow, /renderer\.Render\(frame, w, h\);\n\s+ShieldText\(w, h\);/);
  assert.match(glow, /BarInk\.MaxBackdropGrey\(ink\.Color, GlowShield\.TargetRatio\)\);/);
  assert.match(glow, /LiquidGlassLook\.ReadableGrey, shieldShown, dt\);/);
});

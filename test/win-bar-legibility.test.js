import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The Windows command bar's white text vanished over a white desktop: at its 0.45 tint the glass shader renders the
// window behind as pure white (ddagrab on the ROG), so white labels and icons had no contrast at all.
// The app has no .NET test project, so this reads the source, as the other app-win tests do: it takes the glass
// constants, mirrors LiquidGlassLook.TintOver, and checks every text colour of the bar over glass on any desktop grey.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/CommandBar/${p}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const look = win("LiquidGlassLook.cs");
const num = (name) => {
  const m = look.match(new RegExp(`const double ${name} = ([\\d./ ]+);`));
  assert.ok(m, `${name} in LiquidGlassLook.cs`);
  return Function(`return ${m[1]}`)();
};
const barTint = num("BarTint");
const readingTint = num("ReadingTint");
const maxTint = num("MaxTint");
const readable = num("ReadableGrey");
const rendered = num("RenderedTint");
const gain = num("BackdropGain");
// The grey the shader shows for tint t over desktop grey b (LiquidGlassLook.RenderedTint, measured).
const glassGrey = (t, b) => Math.min(255, rendered * t + (1 - t) * gain * b);

// Mirrors LiquidGlassLook.TintOver; the source check below keeps the two in step.
const tintOver = (b, base) => Math.max(base, Math.min(gain * b <= readable ? 0 : (gain * b - readable) / (gain * b - rendered), maxTint));

const lin = (c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const over = ([a, r, g, b], bg) => [r, g, b].map((c, i) => (a / 255) * c + (1 - a / 255) * bg[i]);

const ink = win("BarInk.cs");
const inkColor = (name) => {
  const m = ink.match(new RegExp(`${name} = Color\\.FromArgb\\((\\d+), (\\d+), (\\d+), (\\d+)\\)`));
  assert.ok(m, `BarInk.${name}`);
  return m.slice(1).map(Number);
};
const parse = (expr) => {
  if (expr === "Colors.White") return [255, 255, 255, 255];
  const named = expr.match(/^BarInk\.(\w+)$/);
  if (named) return inkColor(named[1]);
  const argb = expr.match(/^Color\.FromArgb\(([^)]+)\)$/);
  if (argb) return argb[1].split(",").map((s) => Number(s.trim()));
  return null;
};

// Every text and icon colour in the bar's own windows (capsule, status row, task rows, output card, menus).
const files = ["HudView.cs", "HudView.Refresh.cs", "HudView.Voice.cs", "HudView.Speaker.cs", "OutputCard.cs", "MenuRows.cs", "RunBadge.cs", "CreditsStrip.cs"];
const inks = files.flatMap((f) =>
  [...win(f).matchAll(/(Placeholder)?Foreground = new SolidColorBrush\(([^;\n]*?\)?)\)[,;]/g)].map((m) => ({
    where: `${f}: ${m[0].slice(0, 70)}`, placeholder: !!m[1], color: parse(m[2].trim()),
  }))
    // The credits strip's black "Top up" label sits on its own white capsule, not on the glass.
    .filter((i) => i.color && !(f === "CreditsStrip.cs" && i.color[1] === 0)));
// Text buttons take their colour as an argument (the credits strip's "Plans" and its close cross).
inks.push(...[...win("CreditsStrip.cs").matchAll(/TextButton\([^,]+, (BarInk\.\w+|Colors\.White|Color\.FromArgb\([^)]*\))/g)].map((m) => ({ where: `CreditsStrip.cs: ${m[0]}`, placeholder: false, color: parse(m[1].trim()) })).filter((i) => i.color));

test("the glass tint follows the desktop only where the desktop is bright", () => {
  assert.match(look, /var lifted = BackdropGain \* backdropGrey;\n\s+var need = lifted <= ReadableGrey \? 0 : \(lifted - ReadableGrey\) \/ \(lifted - RenderedTint\);/);
  assert.match(look, /return Math\.Max\(baseTint, Math\.Min\(need, MaxTint\)\);/);
  // Over a dark desktop the founder's 0.45 look stays as it was.
  for (const b of [0, 30, 50]) assert.equal(tintOver(b, barTint), barTint, `desktop grey ${b}`);
  // The calibration points: 0.45 over white renders white (the bug), 1.0 the measured #4F.
  assert.equal(glassGrey(barTint, 255), 255);
  assert.ok(Math.abs(glassGrey(1, 255) - 0x4f) <= 2 && Math.abs(glassGrey(0.78, 255) - 0x9c) <= 4);
  // Over white the glass goes as dark as the text needs, no darker than fully tinted.
  assert.ok(Math.abs(glassGrey(tintOver(255, barTint), 255) - readable) < 0.5);
  assert.ok(maxTint <= 1);
});

test("every bar text stays readable over glass on any desktop", () => {
  assert.ok(inks.length >= 15, `found ${inks.length} text colours`);
  assert.ok(inks.some((i) => i.placeholder), "the placeholder colour is checked");
  assert.equal(inks.filter((i) => i.where.startsWith("CreditsStrip.cs: TextButton")).length, 2, "Plans and the close cross");
  for (const base of [barTint, readingTint])
    for (let b = 0; b <= 255; b += 5) {
      const t = tintOver(b, base);
      const glass = [0, 1, 2].map(() => glassGrey(t, b));
      for (const { where, placeholder, color } of inks) {
        const ratio = contrast(over(color, glass), glass);
        const min = placeholder ? 3 : 4.5;
        assert.ok(ratio >= min, `${where} at ${ratio.toFixed(2)}:1 over glass on desktop grey ${b} (tint ${t.toFixed(2)})`);
      }
    }
});

test("each glass window measures its desktop and its brushes follow", () => {
  assert.match(win("LiquidGlass.cs"), /GlassLegibility\.Track\(element, glass\);/);
  const mag = win("MagnifierSource.cs");
  assert.match(win("MagnifierSource.Draw.cs"), /heartbeat\.Frame\(bitmap, w, h\);\n\s+using \(PressTiming\.Span\("capture: luma readback"\)\) luma\.Frame\(bitmap, w, h\);/);
  assert.match(mag, /luma\.Dispose\(\);/);
  assert.match(win("LiquidGlass.cs"), /BlobTint => GlassLegibility\.BlobTint;/);
});

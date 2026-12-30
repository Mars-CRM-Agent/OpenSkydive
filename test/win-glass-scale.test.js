import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The desktop copy under the Windows glass is captured in physical pixels but painted in XAML's DIP space (issue #145).
// The Windows app has no .NET test project, so this reads its source, as the other app-win tests do; the PR's run on
// Windows compares the picture on screen at 100, 150 and 175 %.
const win = (p) => readFileSync(new URL(`../app-win/src/OpenSkydive.Win/${p}`, import.meta.url), "utf8");

test("the unstretched desktop copy is scaled back by the display scale", () => {
  const layer = win("CommandBar/LiquidLayer.cs");
  assert.match(layer, /feed\.Stretch = CompositionStretch\.None;/);
  const set = layer.slice(layer.indexOf("public void SetShapes("));
  const scale = set.indexOf("ScaleFeed(rasterScale);");
  assert.ok(scale >= 0, "SetShapes keeps the copy on the current display scale");
  assert.ok(scale < set.indexOf("if (key == regionKey) return;"), "also when the glass shapes did not change");
  assert.match(layer, /feed\.Scale = new Vector2\(\(float\)\(1 \/ rasterScale\)\);/);
});

test("every glass window passes its display scale", () => {
  for (const file of ["HudWindow.cs", "RunBadge.cs", "OutputFloat.cs"])
    assert.match(win(`CommandBar/${file}`),
      /backdrop\.SetShapes\(HudGlass\.Shapes\(scaleHost, root\.RasterizationScale\), [^;]+, root\.RasterizationScale\);/, file);
});

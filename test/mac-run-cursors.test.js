// The Mac app's running badge and the agent cursors that leave it: the paths (CursorPath.swift, compiled with swiftc)
// and the rules that keep a cursor from showing where no agent acts. test/win-run-cursors.test.js is the Windows half;
// both apps draw the same motion, so the numbers they share are compared here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const mac = (f) => readFileSync(join(root, "app/Sources/OpenSkydive", f), "utf8").replaceAll("\r\n", "\n");
const win = (f) => readFileSync(join(root, "app-win/src/OpenSkydive.Win", f), "utf8").replaceAll("\r\n", "\n");

test("Mac: cursors land on their targets and the badge leaves them free", { skip: process.platform !== "darwin" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-run-cursors-"));
  try {
    const bin = join(dir, "check");
    execFileSync("swiftc", ["-o", bin, join(root, "app/Sources/OpenSkydive/CursorPath.swift"), join(root, "test/swift/run-cursors/main.swift")], { stdio: "pipe" });
    assert.equal(execFileSync(bin, { encoding: "utf8" }).trim(), "ok");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Mac: a step with no point never makes a cursor for the bar's own tasks", () => {
  const src = mac("CursorCompanion.swift");
  const ours = src.slice(src.indexOf("} else if ours {"), src.indexOf("waiting.append("));
  assert.match(ours, /guard let p else \{ return \}/);
});

test("Mac: a step that arrives after its run ended moves no cursor", () => {
  const src = mac("HUDModel.swift");
  const early = src.indexOf("if let run, ended.contains(run) { return }");
  assert.ok(early > 0 && early < src.indexOf("onStep?("));
});

test("Mac: a folding bar counts as away", () => {
  assert.match(mac("HUDController.swift"), /var isVisible: Bool \{ panel\.isVisible && !flight\.isFolding \}/);
  assert.equal(mac("HUDController.swift").match(/barVisible(:| =) \{ \[weak self\] in self\?\.isVisible \?\? false \}/g)?.length, 2);
});

test("both apps: same badge sizes and timings", () => {
  const badge = mac("RunBadge.swift"), mark = mac("BadgeMark.swift"), path = mac("CursorPath.swift");
  const wBadge = win("CommandBar/RunBadge.cs"), wMotion = win("CommandBar/RunBadge.Motion.cs");
  const num = (src, re) => { const m = src.match(re); assert.ok(m, String(re)); return Number(m[1]); };
  assert.equal(num(badge, /reach: CGFloat = (\d+)/), num(wBadge, /BaseHeight = (\d+)/));
  assert.equal(num(badge, /markTop: CGFloat = (\d+)/), num(wBadge, /Top = (\d+)/));
  assert.equal(num(mark, /side: CGFloat = (\d+)/), num(wBadge, /MarkSize = (\d+)/));
  assert.equal(num(badge, /textMax: CGFloat = (\d+)/), num(wBadge, /MaxWidth = (\d+)/));
  assert.equal(num(mark, /spin\.duration = ([\d.]+)/), num(wMotion, /spin\.Duration = TimeSpan\.FromSeconds\(([\d.]+)\)/));
  assert.equal(Math.round(num(path, /spacing = ([\d.]+)/) * 1000), num(win("Companion/CursorCompanion.cs"), /SpacingMs = (\d+)/));
  assert.equal(Math.round(num(path, /launch \? ([\d.]+) : min/) * 1000), num(win("Companion/AgentCursorWindow.Motion.cs"), /launch \? (\d+) :/));
  assert.equal(num(mac("PanelFlight.swift"), /foldDuration: TimeInterval = ([\d.]+)/), num(win("CommandBar/PanelFlight.cs"), /Run\((\.\d+), t =>\n\s+\{\n\s+if \(t == 0\) return;/));
});

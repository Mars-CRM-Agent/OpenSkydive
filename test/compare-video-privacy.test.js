// Text rules of the public comparison videos' privacy pass (bench/compare-video/lib/privacyText.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SCENE_TEXT, inArea, ownFile, sceneLine } from "../bench/compare-video/lib/privacyText.js";

const ok = (scene, s) => SCENE_TEXT[scene].test(sceneLine(s));

test("shortcuts-build keeps Shortcuts' own UI and the task's words, and blurs the user's shortcut names", () => {
  for (const s of ["Show Alert", "• Web", "n Play Music", "Say Hello", "1 action", "2026/12/8, 23:38", "Typed \"Say Hello\"",
    "Add actions from the right to create a shortcut."]) assert.equal(ok("shortcuts-build", s), true, s);
  for (const s of ["打开抖音扫一扫", "Toggle Superwhisper Dictation", "Create Recording", "New Shortcut 4", "VPN指令", "MAIAN"])
    assert.equal(ok("shortcuts-build", s), false, s);
});

test("rename-files keeps Finder's generic sidebar rows and the fixtures, and blurs volume and device names", () => {
  for (const s of ["Favourites", "iCloud Drive", "Macintosh HD", "trip-1.jpg", "Today at 12:44", "PNG image"]) assert.equal(ok("rename-files", s), true, s);
  for (const s of ["MarsWork", "studio_tim...", "iPhone", "HonorSuite"]) assert.equal(ok("rename-files", s), false, s);
});

test("ownFile treats a fixture split by a space as a fixture, and other file names as the user's", () => {
  for (const s of ["Trip 2.jpg", "IMG_ 0415.png", "trip-3.png", "fish.html"]) assert.equal(ownFile(s), false, s);
  for (const s of ["notes.md", "report 2.pdf", "budget.xlsx"]) assert.equal(ownFile(s), true, s);
});

test("inArea tests the centre of a Vision box (fractions, origin bottom left) against areas in points", () => {
  const H = 1340, areas = [{ x: 25, y: 420, w: 215, h: 220 }];
  assert.equal(inArea({ x: 50 / 800, w: 100 / 800, y: 1 - 460 / H, h: 20 / H }, areas, H), true);
  assert.equal(inArea({ x: 300 / 800, w: 100 / 800, y: 1 - 460 / H, h: 20 / H }, areas, H), false);
});

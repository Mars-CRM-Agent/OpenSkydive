import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pruneReleases } from "../src/release/prune.js";

test("a published release keeps its installers and dSYMs, a pending candidate keeps everything", () => {
  const state = mkdtempSync(join(tmpdir(), "osd-prune-"));
  const put = (path) => { mkdirSync(dirname(join(state, path)), { recursive: true }); writeFileSync(join(state, path), "x"); };
  const has = (path) => existsSync(join(state, path));
  try {
    for (const v of ["1.0.0", "1.0.1"]) {
      for (const f of [`OpenSkydive-${v}.zip`, `OpenSkydive-${v}.dmg`, "src/package.json", "src/node_modules/a/i.js", `src/app/build/OpenSkydive-${v}.zip`,
        "src/app/build/OpenSkydive.app/Contents/Info.plist", "src/app/.build/out/ModuleCache.noindex/m", "src/app/.build/out/Products/Release/OpenSkydive.dSYM/i",
        "src/native/.build/out/Intermediates.noindex/o"]) put(`${v}/${f}`);
    }
    put("candidate.json");
    assert.deepEqual(pruneReleases(state, "1.0.1"), ["1.0.0"]);
    for (const kept of ["OpenSkydive-1.0.0.zip", "OpenSkydive-1.0.0.dmg", "src/package.json", "src/app/.build/out/Products/Release/OpenSkydive.dSYM/i"]) assert.ok(has(`1.0.0/${kept}`), kept);
    for (const gone of ["src/node_modules", "src/app/build/OpenSkydive.app", "src/app/build/OpenSkydive-1.0.0.zip", "src/app/.build/out/ModuleCache.noindex", "src/native/.build/out/Intermediates.noindex"]) assert.ok(!has(`1.0.0/${gone}`), gone);
    assert.ok(has("1.0.1/src/node_modules/a/i.js") && has("1.0.1/src/app/build/OpenSkydive.app/Contents/Info.plist"));
    assert.deepEqual(pruneReleases(state, "1.0.1"), []);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});

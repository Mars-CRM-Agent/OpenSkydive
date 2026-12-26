// Drops what a published release can rebuild from its tag. Kept: the installers, notes, the clone and the dSYMs
// (crash reports of a shipped version need the symbols of that exact build).
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const VERSION = /^\d+\.\d+\.\d+$/;
const BUILD_DIRS = ["app/.build/out", "native/.build/out"];

/** Prunes every release directory under `state` except `keep` (a candidate not yet published). Returns the versions pruned. */
export function pruneReleases(state, keep = null) {
  const pruned = [];
  for (const version of existsSync(state) ? readdirSync(state) : []) {
    if (!VERSION.test(version) || version === keep) continue;
    const src = join(state, version, "src");
    const targets = [join(src, "node_modules"), join(src, "app/build/OpenSkydive.app"), join(src, "app/build", `OpenSkydive-${version}.zip`)];
    // The build copy of the zip goes only while the release's own copy is there.
    if (!existsSync(join(state, version, `OpenSkydive-${version}.zip`))) targets.splice(1);
    for (const dir of BUILD_DIRS) {
      const out = join(src, dir);
      if (existsSync(out)) targets.push(...readdirSync(out).filter((name) => name !== "Products").map((name) => join(out, name)));
    }
    const present = targets.filter((path) => existsSync(path));
    for (const path of present) rmSync(path, { recursive: true, force: true });
    if (present.length) pruned.push(version);
  }
  return pruned;
}

// A take's own folder for its documents, and the end of every earlier one. Takes left their folders in the temp
// directory (137 on one Windows test machine, 2026-12-29), so a run that searched File Explorer for "steer-sa" found and
// opened an earlier take's copy, which already held the words asked for; the readback, matched by document name,
// read that copy and scored a run that wrote nothing as done. Takes on one machine run one at a time (the live-test
// queue, the desktop lock), so every older folder of the bench is no take's any more.
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const drop = (path) => { try { rmSync(path, { recursive: true, force: true }); } catch {} };

/** Removes every earlier take folder named `prefix`* and makes this take's (its real path: TextEdit reports one). */
export function takeDir(prefix) {
  const root = tmpdir();
  let names = [];
  try { names = readdirSync(root).filter((n) => n.startsWith(prefix)); } catch {}
  for (const n of names) drop(join(root, n));
  return realpathSync(mkdtempSync(join(root, prefix)));
}

/** Removes the take's folder once its editors have closed its documents (an open file keeps a Windows folder). */
export const dropDir = (dir) => { if (dir) drop(dir); };

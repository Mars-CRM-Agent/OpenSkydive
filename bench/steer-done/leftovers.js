// Documents a take's agent made on macOS ("Untitled" TextEdit or Script Editor documents, which autosave into iCloud
// Drive) are closed without saving when the take ends and their autosaved files moved to the Trash, so the next take
// starts without them: on 2026-12-26 a dozen left by earlier takes drew the planner into the wrong window in most takes
// of the rounds after. Documents open before the take's first document are never touched.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const osa = (s) => { try { return execFileSync("osascript", ["-e", s], { encoding: "utf8" }).trim(); } catch { return ""; } };
// Asked in two scripts: compiling a `tell application` block launches an app with a dynamic dictionary such as Script
// Editor even inside an "is running" test, so a take would start the app it only meant to look at.
const running = (app) => osa(`application "${app}" is running`) === "true";
const names = (app) => (running(app) ? osa(`tell application "${app}" to get name of every document`) : "").split(", ").filter(Boolean);

/** For one app and its iCloud container (com~apple~TextEdit): mark() at the take's start, close() at its end. */
export function leftovers(app, container) {
  let before = null, since = 0;
  const dir = join(homedir(), "Library", "Mobile Documents", container, "Documents");
  return {
    mark() { if (!before) { before = new Set(names(app)); since = Date.now() - 1000; } },
    close() {
      if (!before) return;
      for (const n of names(app)) if (!before.has(n) && n.startsWith("Untitled")) osa(closeEach(app, `name is "${n}"`));
      if (existsSync(dir)) for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (f.startsWith("Untitled") && statSync(p).birthtimeMs >= since) osa(`tell application "Finder" to delete (POSIX file "${p}" as alias)`);
      }
      before = null;
    },
  };
}

/** AppleScript that closes, without saving, every document of app whose name matches `where` (an AppleScript test on
 *  `name`). One at a time: `close (every document whose …)` fails once two match ("Invalid index"), and the error was
 *  swallowed, so on 2026-12-26 about thirty copies of the bench's own documents had piled up in TextEdit. */
export const closeEach = (app, where) =>
  `tell application "${app}"\nrepeat 100 times\nif (count of (every document whose ${where})) is 0 then exit repeat\nclose (first document whose ${where}) saving no\nend repeat\nend tell`;

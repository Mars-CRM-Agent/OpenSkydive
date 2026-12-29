// open_app with a file the planner has just saved from another app: the file can be missing for a
// moment (the save still writing, or a sheet asking which extension to keep), and a bare "does not
// exist" sent planners into retrying the open blind. Wait briefly, then say what to look at.
// A document the app already shows from another folder is not missing: asked for "the steer-sb
// document" while TextEdit had steer-sb.txt open from a temporary folder, a run guessed
// ~/Documents/steer-sb.txt, read "does not exist" and spent its last turns searching Finder for a file
// it had already written to (2026-12-27). `openTitle(name)` returns the title of an open window of the
// app showing a file of that name, or null; the error then says the document is open instead.
import { existsSync } from "node:fs";

export async function awaitFile(path, { ms = 2000, step = 200, exists = existsSync, openTitle = null } = {}) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path) && !/^file:/i.test(path)) return; // a web address, not a file
  const end = Date.now() + ms;
  for (;;) {
    if (exists(path)) return;
    if (Date.now() >= end) break;
    await new Promise((r) => setTimeout(r, step));
  }
  const name = String(path).split(/[\\/]/).pop();
  const title = openTitle ? await Promise.resolve(openTitle(name)).catch(() => null) : null;
  if (title) {
    throw new Error(`${path} is not there, but the app already has a window titled ${JSON.stringify(title)}: that document is ` +
      "open from another folder. Do not look for it by path, and never make a file of that name: work in that window.");
  }
  throw new Error(`${path} does not exist yet. If an app was just saving it, observe that app before opening it again: `
    + "the save may be waiting on a confirmation (such as which file extension to keep) or may have used another name.");
}

// The title of a window in `titles` that shows the file `name` (TextEdit "steer-sb.txt", "steer-sb.txt — Edited").
export const titleFor = (titles, name) => titles.find((t) => t === name || String(t).startsWith(`${name} `)) ?? null;

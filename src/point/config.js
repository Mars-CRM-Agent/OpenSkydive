// Settings of point shots (docs/point-shots.md): where they are kept and where they are forwarded.
//   config.json  "point": {"dir": "...", "forward": {"target": "orca", "bot": "...", "chat": "new", "prefix": "..."}, "caption": true}
//   env          OPENSKYDIVE_POINT_DIR overrides dir.
// The default folder is the user's own, outside Desktop, Documents and Downloads, so writing there
// raises no macOS privacy prompt: ~/Library/Application Support/OpenSkydive/Points on macOS,
// %LOCALAPPDATA%\OpenSkydive\Points on Windows.
import { homedir } from "node:os";
import { join } from "node:path";

export const TARGETS = ["orca", "model"];

export function defaultPointDir(os = process.platform, env = process.env, home = homedir()) {
  if (os === "win32") return join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "OpenSkydive", "Points");
  return join(home, "Library", "Application Support", "OpenSkydive", "Points");
}

const text = (v, n = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);

export function pointConfig(env = process.env, fromFile = {}, os = process.platform) {
  const p = fromFile.point && typeof fromFile.point === "object" ? fromFile.point : {};
  const f = p.forward && typeof p.forward === "object" ? p.forward : {};
  const target = TARGETS.includes(f.target) ? f.target : "orca";
  return {
    dir: text(env.OPENSKYDIVE_POINT_DIR, 500) || text(p.dir, 500) || defaultPointDir(os, env),
    caption: p.caption !== false,
    forward: {
      target,
      bot: text(f.bot, 80),
      chat: text(f.chat, 80) || "home",
      orcaCli: text(f.orcaCli, 500),
      prefix: text(f.prefix, 300), // a fixed first line on every forward (e.g. "test, no action needed")
    },
  };
}

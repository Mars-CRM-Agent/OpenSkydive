// Settings of point shots (docs/point-shots.md): where they are kept and where they are forwarded.
//   config.json  "point": {"dir": "...", "caption": true, "forward": {"mode": "background", "target": "orca",
//                "bot": "...", "chat": "home", "terminal": "...", "prefix": "...", "apps": {"Antigravity": {"keys": ["cmd+l"]}}}}
//   env          OPENSKYDIVE_POINT_DIR overrides dir.
// The default folder is the user's own, outside Desktop, Documents and Downloads, so writing there
// raises no macOS privacy prompt: ~/Library/Application Support/OpenSkydive/Points on macOS,
// %LOCALAPPDATA%\OpenSkydive\Points on Windows.
//
// Forward targets: orca (an Orca bot's chat), terminal (an Orca terminal), model (the planner reads the
// shots and answers), app (the visible way: the app comes to the front, its input box gets the marked
// image and the words through the clipboard; nothing is sent). mode is the user's preference the
// planner reads: "background" (default) uses app only when the user names an app or says paste;
// "paste" prefers app whenever the user names an app the shots can be pasted into.
import { homedir } from "node:os";
import { join } from "node:path";

export const TARGETS = ["orca", "terminal", "model", "app"];
export const MODES = ["background", "paste"];

export function defaultPointDir(os = process.platform, env = process.env, home = homedir()) {
  if (os === "win32") return join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "OpenSkydive", "Points");
  return join(home, "Library", "Application Support", "OpenSkydive", "Points");
}

const text = (v, n = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);

// Per-app keys pressed after the app comes up, before the paste (to focus its input box).
function appKeys(v) {
  if (!v || typeof v !== "object") return {};
  const out = {};
  for (const [name, a] of Object.entries(v)) {
    const keys = Array.isArray(a?.keys) ? a.keys.filter((k) => typeof k === "string" && k.trim()).slice(0, 4) : [];
    if (name.trim()) out[name.trim()] = { keys };
  }
  return out;
}

export function pointConfig(env = process.env, fromFile = {}, os = process.platform) {
  const p = fromFile.point && typeof fromFile.point === "object" ? fromFile.point : {};
  const f = p.forward && typeof p.forward === "object" ? p.forward : {};
  return {
    dir: text(env.OPENSKYDIVE_POINT_DIR, 500) || text(p.dir, 500) || defaultPointDir(os, env),
    caption: p.caption !== false,
    forward: {
      mode: MODES.includes(f.mode) ? f.mode : "background",
      target: TARGETS.includes(f.target) && f.target !== "app" ? f.target : "orca",
      bot: text(f.bot, 80),
      chat: text(f.chat, 80) || "home",
      terminal: text(f.terminal, 120),
      orcaCli: text(f.orcaCli, 500),
      prefix: text(f.prefix, 300), // a fixed first line on every forward (e.g. "test, no action needed")
      apps: appKeys(f.apps),
    },
  };
}

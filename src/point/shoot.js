// One point shot on this platform: the display's picture with password managers painted out (secret-windows.js), then the
// ring, its number and the words on it. No file of the batch exists before the picture is painted; when it cannot be
// painted, or the windows cannot be listed, the shot fails and leaves no file (index.js says so to the planner).
import { writeFileSync } from "node:fs";
import { guardDarwin, guardWin32, paintAside } from "./secret-windows.js";
import { drawDarwin, grabDarwin, remarkDarwin } from "./shoot-darwin.js";
import { drawWin32, grabWin32, remarkWin32 } from "./shoot-win32.js";

/** shoot(args, paths). onGrab runs once the capture is on disk, before the drawing: the bar shows its live ring then, so
 * the ring on screen is never in its own shot. */
export const hiddenShoot = (grab, draw) => async ({ x = null, y = null, onGrab, ...args }, paths) => {
  const { png, ...shot } = await grab({ x, y });
  writeFileSync(paths.shot, png);
  onGrab?.();
  return draw(args, shot, paths);
};

export const platformShoot = (os = process.platform) => (os === "win32" ? hiddenShoot(guardWin32(grabWin32, paintAside), drawWin32) : os === "darwin" ? hiddenShoot(guardDarwin(grabDarwin, undefined, paintAside), drawDarwin) : null);
export const platformRemark = (os = process.platform) => (os === "win32" ? remarkWin32 : os === "darwin" ? remarkDarwin : null);

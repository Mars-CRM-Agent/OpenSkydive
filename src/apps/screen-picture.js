// One picture of the user's main screen for a task they speak: when the task starts, and again when another app comes
// to the front while it works (agent/aim.js decides when; docs/screen-context.md). Password managers are black in it.
// The windows are listed before and after the capture: when what shows of a password manager differs, or the windows
// cannot be listed, or the picture cannot be painted, there is no picture. The capture process paints and encodes in
// memory (the native helper's `display` op), so nothing is written to disk here or there.
import { macWindows, secretRects } from "../point/secret-windows.js";
import { winHost } from "./win-host.js";

export const PICTURE_WIDTH = 1280;
const TRIES = 2;
const list4 = (r) => [r.x, r.y, r.width, r.height];

// The native helper of either platform (DisplayCapture.swift, native-win screen.rs) blacks out, scales and encodes.
const helper = (client) => async (screen, black, width) => Buffer.from((await client.call("display", { display: list4(screen), black: black.map(list4), max_width: width, quality: 0.7 }, { timeoutMs: 5000 })).jpeg, "base64");
/** What a platform needs: windows() front first, and capture(screen, black, width) -> JPEG. */
export const macPicture = (client) => ({ windows: macWindows, capture: helper(client) });
export const winPicture = (client, host = winHost()) => ({ windows: async () => (await host.ask("windows")).windows, capture: helper(client) });

/** The platform's way to take one, or null without our native helper (the chatgpt executor). */
export const screenPicture = (executor, os = process.platform) => (typeof executor?.client?.call !== "function" ? null : os === "win32" ? winPicture(executor.client) : os === "darwin" ? macPicture(executor.client) : null);

/** {image: JPEG | null, hidden, why?}. before: a windows() promise already on its way. */
export async function takePicture(screen, { windows, capture, width = PICTURE_WIDTH }, before = null) {
  try {
    for (let n = 0; n < TRIES; n++) {
      const a = rects(await (n ? windows() : before ?? windows()), screen);
      const image = await capture(screen, a, width);
      const b = rects(await windows(), screen);
      if (JSON.stringify(a) !== JSON.stringify(b)) continue;
      if (!image?.length) throw new Error("the picture is empty");
      return { image, hidden: a.length > 0 };
    }
    return { image: null, why: "a password manager's window kept moving" };
  } catch (e) { return { image: null, why: e.message }; }
}

function rects(windows, screen) {
  if (!Array.isArray(windows) || !windows.length) throw new Error("the windows could not be listed");
  return secretRects(windows, screen);
}

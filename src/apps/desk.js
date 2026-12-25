// Which app the user has in front, for the program's own checks (agent/aim.js): the app itself only, no window title
// and no picture. Nothing is read outside a run.
import { platform } from "../platform/index.js";
import { macFront } from "./desk-mac.js";
import { winHost } from "./win-host.js";
import { runningWin } from "./win-probe.js";

const OWN = /^fun\.brezza\.openskydive|^openskydive(?:[.-](?:win|native))?(?:\.exe)?$/i;
/** OpenSkydive's own app or helper. */
export const isOwn = (id) => OWN.test(String(id ?? ""));

async function winFront(host = winHost()) {
  const v = await runningWin(host);
  return v.front ? { id: v.front, name: v.apps.find((a) => a.id === v.front)?.name ?? v.front } : null;
}

export class Desk {
  constructor({ os = platform.name, front } = {}) { this.read = front ?? (os === "win32" ? () => winFront() : macFront); }
  /** {id, name} of the app in front, or null. */
  front() { return this.read(); }
}

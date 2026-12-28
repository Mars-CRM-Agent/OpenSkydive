// What is on the user's screen when a task they started begins, and again when another app comes to the front while
// it works: a short list written by the program (the app in front and its window title, the visible windows and
// where they are, which screen is the main one). A password manager is named without its title. For a task the user
// speaks, one picture of the main screen goes with it (screen-picture.js). Nothing is read outside a run:
// agent/aim.js asks when a run starts and stops with it.
import { isSecret } from "../point/secret-windows.js";
import { platform } from "../platform/index.js";
import { macDesk, macFront } from "./desk-mac.js";
import { winHost } from "./win-host.js";
import { runningWin } from "./win-probe.js";
import { takePicture } from "./screen-picture.js";

const MAX_WINDOWS = 8, CELL = 16;
const OWN = /^fun\.brezza\.openskydive|^openskydive(?:[.-](?:win|native))?(?:\.exe)?$/i;
const SHELL = /^(?:com\.apple\.(?:dock|WindowManager|controlcenter|notificationcenterui|Spotlight|wallpaper\S*|systemuiserver|loginwindow|TextInput\S*)|)$/i;

async function readWin(host = winHost()) {
  const v = await runningWin(host);
  const nameOf = (id) => v.apps.find((a) => a.id === id)?.name ?? id;
  return { front: v.front ? { id: v.front, name: nameOf(v.front) } : null, screens: v.screens,
    windows: v.windows.filter((w) => w.app && !w.min && !w.cloaked).map((w) => ({ app: w.app, name: nameOf(w.app), title: w.title, x: w.x, y: w.y, width: w.width, height: w.height, layer: 0 })) };
}
const secret = (w) => isSecret({ app: w.app, owner: w.name });
/** OpenSkydive's own app or helper. */
export const isOwn = (id) => OWN.test(String(id ?? ""));

const holds = (s, w) => { const x = w.x + w.width / 2, y = w.y + w.height / 2; return x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height; };

// Which window owns each cell of the screen: windows are laid from the back to the front, like the screen does.
function owners(windows, s, cell = CELL) {
  const cols = Math.ceil(s.width / cell), rows = Math.ceil(s.height / cell), own = new Int16Array(cols * rows).fill(-1);
  for (let i = windows.length - 1; i >= 0; i--) {
    const w = windows[i];
    for (let r = Math.max(0, Math.ceil((w.y - s.y) / cell)); r < Math.min(rows, Math.floor((w.y + w.height - s.y) / cell)); r++) {
      for (let c = Math.max(0, Math.ceil((w.x - s.x) / cell)); c < Math.min(cols, Math.floor((w.x + w.width - s.x) / cell)); c++) own[r * cols + c] = i;
    }
  }
  return { own, cols, rows, cell };
}

const clean = (s, n = 60) => String(s ?? "").replace(/[\s[\]"]+/g, " ").trim().slice(0, n);
const label = (w) => (secret(w) ? `${clean(w.name)} (a password manager; its content is hidden from you)` : `${clean(w.name)}${clean(w.title) ? ` "${clean(w.title)}"` : ""}`);

/** The list as one line for the planner. */
export function deskLine(d) {
  const main = d.screens.find((s) => s.main) ?? d.screens[0];
  const wins = d.windows.filter((w) => !w.layer && !OWN.test(w.app) && !OWN.test(w.name) && !SHELL.test(w.app) && w.width >= 100 && w.height >= 60);
  const front = d.front && !OWN.test(d.front.id) ? d.front : wins[0] ? { id: wins[0].app, name: wins[0].name } : null;
  if (!front && !wins.length) return "[Screen: no app window is visible]";
  const top = wins.find((w) => w.app === front?.id);
  const seen = d.screens.map((s) => { const o = owners(wins, s); const n = new Map(); for (const i of o.own) if (i >= 0) n.set(i, (n.get(i) ?? 0) + 1); return { s, n, cell: o.cell }; });
  const parts = [], behind = [];
  wins.forEach((w, i) => {
    const area = Math.max(1, w.width * w.height);
    const share = seen.reduce((sum, v) => sum + (v.n.get(i) ?? 0) * v.cell * v.cell, 0) / area;
    const n = d.screens.findIndex((s) => holds(s, w));
    if (share < 0.05) { if (!behind.includes(clean(w.name)) && w.name !== front?.name) behind.push(clean(w.name)); return; }
    const s = d.screens[n] ?? main;
    const at = w.width >= s.width * 0.97 && w.height >= s.height * 0.9 ? "filling the screen" : `at ${Math.round(w.x - s.x)},${Math.round(w.y - s.y)} size ${Math.round(w.width)}x${Math.round(w.height)}`;
    if (parts.length < MAX_WINDOWS) parts.push(`${label(w)} ${at}${share < 0.5 ? ", partly covered" : ""}${s === main ? "" : ` on screen ${n + 1}`}`);
  });
  const size = `main screen ${Math.round(main.width)}x${Math.round(main.height)}${d.screens.length > 1 ? `, ${d.screens.length} screens` : ""}`;
  return `[Screen now (${size}): in front: ${front ? `${top ? label(top) : clean(front.name)} (${front.id})` : "none"}. Visible windows, front first: ${parts.join("; ") || "none"}.${behind.length ? ` Behind them: ${behind.slice(0, 8).join(", ")}.` : ""}]`;
}

export class Desk {
  /** picture: {windows, capture} (screen-picture.js), or null where no picture can be taken. */
  constructor({ os = platform.name, read, front, picture = null, now = Date.now } = {}) {
    Object.assign(this, { now, picture });
    this.read = read ?? (os === "win32" ? () => readWin() : macDesk);
    this.readFront = front ?? (os === "win32" ? async () => (await readWin()).front : macFront);
  }

  /** {line, front: id | null, ms}: the list now. With picture, also a promise of {image: JPEG | null, hidden, why, ms}. */
  async look({ picture = false } = {}) {
    const t0 = this.now(), want = picture && !!this.picture, before = want ? this.picture.windows() : null;
    before?.catch(() => {});
    const d = await this.read(), out = { line: deskLine(d), front: d.front?.id ?? null, ms: this.now() - t0 };
    const main = d.screens.find((s) => s.main) ?? d.screens[0];
    if (!want || !main) return out;
    return { ...out, picture: takePicture(main, this.picture, before).then((p) => ({ ...p, ms: this.now() - t0 })) };
  }
  front() { return this.readFront(); }
}

// --note <tool>=<line 1>|<line 2> (repeatable, compose.js): a strip at the foot of that tool's pane, just above its
// timer, for a condition that makes its time not comparable (founder 2026-12-26: our Mac's Stage Manager and slow
// network in the Skydive takes). Drawn over the recording for the whole clip.
import { join } from "node:path";
import { text } from "./cards.js";

export const NOTE_H = 120;
const AMBER = "#f5a524";

export const parseNotes = (args) => Object.fromEntries(args.flatMap((a, i) =>
  (a === "--note" && args[i + 1]?.includes("=") ? [args[i + 1].split(/=(.*)/s).slice(0, 2)] : [])));

// One card per pane with a note (null otherwise), for drawCards.
export const noteFrames = (tools, notes, tmp, paneW) => tools.map((t) => (t.row && notes[t.id] ? {
  file: join(tmp, `note-${t.id}.png`), w: paneW, h: NOTE_H, bg: "#0d0f14",
  items: notes[t.id].split("|").map((l, k, all) => text(l, paneW / 2, (NOTE_H - all.length * 44) / 2 + k * 44, 36, AMBER, "regular", "center")),
} : null));

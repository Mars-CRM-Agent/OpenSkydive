// Does a figure given as data agree with the working beside it? What does not is sent back once, before anything is drawn.
import { TIME_NAME } from "./data-items.js";
import { mathText } from "./mathtext.js";

const AGAIN = "Call mark_screen again with every item, the working too.";

// "t=2s, h = 60 - 20 = 40 m" of the working says where the thing is at 2 s: Map(time -> places it is given).
function placesAt(items) {
  const out = new Map();
  for (const it of items) for (const l of (it?.type ?? "text") === "text" && it?.text != null ? mathText(String(it.text)).split(/\r?\n|\\n/) : []) {
    const t = [...l.matchAll(/(?:(?<![a-z])t\s*=\s*|(?<![a-z])[hsxy]\s*[(（]\s*)(\d+(?:\.\d+)?)\s*(?:s(?![a-z])|秒)/gi)], v = /=\s*(\d+(?:\.\d+)?)\s*(?:m(?![\w/²])|米)\s*[。.]?\s*$/.exec(l);
    if (t.length === 1 && v) out.set(+t[0][1], (out.get(+t[0][1]) ?? new Set()).add(+v[1]));
  }
  return out;
}

/**
 * Why a figure goes back, or "". A graph over time began at 0.5 s, so the stretch before the brakes was missing, and a
 * throw stood at 15 m after 2 s beside working that says 40 m: 15 m is the way between two places (macOS, 2026-12-27).
 */
export function figureFault(items) {
  if (!Array.isArray(items)) return "";
  const late = items.find((it) => it?.type === "graph" && TIME_NAME.test(String(it.xAxis?.text ?? it.xAxis?.name ?? "")) && Math.min(...it.lines.flatMap((l) => l.points.map((p) => p[0]))) > 0);
  if (late) return `the graph's line begins at ${Math.min(...late.lines.flatMap((l) => l.points.map((p) => p[0])))} on the axis of time: give its points from time 0 on, every stretch of the motion. ${AGAIN}`;
  const said = placesAt(items);
  for (const it of items) for (const s of it?.type === "track" ? it.stops ?? [] : []) {
    const t = /(?<![\d.])(\d+(?:\.\d+)?)\s*(?:s(?![a-z])|秒)/i.exec(String(s.label ?? "")), v = t && said.get(+t[1]);
    if (v?.size === 1 && !v.has(Math.abs(s.at))) return `the track has "${s.label}" at ${s.at}, and your working has ${[...v][0]} m there: at is the place itself, and the way between two places is a span {from, to, label}. ${AGAIN}`;
  }
  // Every place of the track is a number the working does not have: 1, 4 and 9 m stood for 5, 20 and 45 m (macOS, 2026-12-27).
  const text = items.filter((it) => (it?.type ?? "text") === "text" && it?.text != null).map((it) => mathText(String(it.text))).join("\n");
  for (const it of items) if (it?.type === "track" && it.unit && it.stops.length > 2) {
    const has = new Set([...text.matchAll(new RegExp(`(?<![\\d.])(\\d+(?:\\.\\d+)?)\\s*${it.unit.replace(/[^\p{L}\p{N}]/gu, "\\$&")}(?![\\w/²])`, "gu"))].map((m) => +m[1])), at = it.stops.map((s) => Math.abs(s.at)).filter((v) => v);
    if (has.size > 1 && at.length > 1 && !at.some((v) => has.has(v))) return `the track's places are ${at.join(", ")} ${it.unit}, and your working has ${[...has].slice(0, 4).join(", ")} ${it.unit}: at is the worked-out value of each place. ${AGAIN}`;
  }
  return "";
}

const WORD = /(?<![A-Za-z_\\{/]|\d\s?)[A-Za-z]{4,}(?![A-Za-z_}(])/g;

/** Names in a figure for a request in Chinese without the stray foreign words that nobody said: "0 (t=0s) Finance" stood at the start of a fall (macOS, 2026-12-27). words: the page's lines. */
export function plainNames(items, { said = "", words = [] } = {}) {
  if (!Array.isArray(items) || !/\p{Script=Han}/u.test(said ?? "") || !items.some((it) => it?.type === "track" || it?.type === "graph")) return items;
  const known = [said, ...(words ?? []).flatMap((l) => (l.tokens ?? []).map((t) => t[0])), ...items.filter((it) => (it?.type ?? "text") === "text").map((it) => String(it?.text ?? ""))].join(" ").toLowerCase();
  const plain = (v) => (typeof v === "string" && /[A-Za-z]{4}/.test(v) ? v.replace(WORD, (w) => (known.includes(w.toLowerCase()) ? w : "")).replace(/[(（]\s*[)）]/g, "").replace(/\s{2,}/g, " ").trim() : v), all = (l) => l?.map((s) => ({ ...s, label: plain(s.label) }));
  return items.map((it) => (it?.type === "track" ? { ...it, name: plain(it.name), stops: all(it.stops), spans: all(it.spans) } : it?.type === "graph" ? { ...it, lines: all(it.lines), marks: all(it.marks), ...(it.title && { title: plain(it.title) }) } : it));
}

// Does a figure given as data agree with the working beside it? What does not is sent back once, before anything is drawn.
import { TIME_NAME } from "./data-items.js";
import { mathText } from "./mathtext.js";
import { placesAt } from "./time-places.js";

// "h = 45", "ymax = 45 m": a place by its name; not "Δh = 25", nor a speed.
const PLACE = /(?<![A-Za-zΔ])[hxyHXY](?:_?\{?max\}?|[₀-₉\d])?\s*=\s*(\d+(?:\.\d+)?)(?![\d.]|\s*(?:m\/|[+×*/·^²−-]))/;
const AGAIN = "Call mark_screen again with every item, the working too.";

const near = (a, b) => Math.abs(a - b) <= 0.02 * Math.max(a, b);

// The stops of a track with the place each one's name gives. On an axis of time the names give the places, so there are none.
function namedPlaces(it) {
  if (it?.type !== "track" || TIME_NAME.test(it.name ?? "") || /^(?:s|min|h|秒|分|时)$/.test(it.unit ?? "")) return [];
  return (it.stops ?? []).map((q) => { const v = PLACE.exec(mathText(String(q.label ?? "")))?.[1]; return { q, v: v == null ? null : +v }; });
}

/** Tracks whose every stop names its place stand where the names say: "h=5m", "h=20m" and "h=45m" were given at 60, 160 and 320, places on the screen, and the fall was out of scale (macOS, 2026-12-27). */
export function placesByName(items) {
  if (!Array.isArray(items)) return items;
  return items.map((it) => {
    const n = namedPlaces(it);
    if (n.length < 3 || n.some((q) => q.v == null) || n.every((q) => near(q.v, Math.abs(q.q.at))) || new Set(n.map((q) => q.v)).size < n.length) return it;
    // The order along the track is the same by both, or the names mean something else.
    const by = (f) => [...n].sort((x, y) => f(x) - f(y)).map((q) => n.indexOf(q)).join();
    if (by((q) => q.v) !== by((q) => Math.abs(q.q.at))) return it;
    const to = new Map(n.map((q) => [q.q.at, q.v]));
    return { ...it, stops: n.map((q) => ({ ...q.q, at: q.v })), spans: (it.spans ?? []).filter((p) => to.has(p.from) && to.has(p.to)).map((p) => ({ ...p, from: to.get(p.from), to: to.get(p.to) })) };
  });
}

// "木箱" stood on the upright arrow for its N (macOS, 2026-12-27): among named forces, the body's own name is none.
const A_FORCE = /[力重拉推支弹彈浮阻摩张張压壓]|=\s*\d|^[A-Za-z][A-Za-z₀-₉\d]{0,3}$/, bodyName = (t) => /^\p{Script=Han}{1,6}$/u.test(t) && !A_FORCE.test(t);
function bodyAsForce(items) {
  const names = items.filter((it) => it?.type === "star").flatMap((it) => it.arrows.map((a) => mathText(String(a.label ?? "")).trim())), off = names.find(bodyName);
  return off && names.filter((n) => A_FORCE.test(n)).length >= 2 ? `the arrow named "${off}" has the body's name: give the force on it, with its size: {type: "arrow", from, to, label: "N = 20 N"}. ${AGAIN}` : "";
}

/** Why a graph over time goes back where none of the times worked out beside it is a place or a stretch on its axis, or "": braking took "(0 - 20)/(-5) = 4 s" and the line came down in 3 s, from 0.5 to 3.5 (macOS, 2026-12-27). */
function stretchFault(items) {
  const graph = items.find((it) => it?.type === "graph" && TIME_NAME.test(String(it.xAxis?.text ?? it.xAxis?.name ?? "")));
  if (!graph) return "";
  const text = items.filter((it) => (it?.type ?? "text") === "text" && it?.text != null).map((it) => mathText(String(it.text))).join("\n");
  // Worked out: the end of a line that has a sum before it, not a time the page gave.
  const times = [...text.matchAll(/^[^\n]*\d\s*\)?\s*[+/÷×−-]\s*\(?\s*[−-]?\d[^\n]*=\s*(\d+(?:\.\d+)?)\s*(?:s(?![a-z²])|秒)\s*[。.;；,，]?\s*$/gmu)].map((m) => +m[1]);
  const at = [...new Set(graph.lines.flatMap((l) => l.points.map((p) => p[0])))];
  if (!times.length || !at.every(Number.isFinite) || times.some((t) => at.some((a) => at.some((b) => near(t, Math.abs(a - b)))))) return "";
  return `your working has a stretch of ${times[0]} s, and the graph's times are ${at.join(", ")}: no stretch between them is that long. Give each point the time worked out for it. ${AGAIN}`;
}

/**
 * Why a figure goes back, or "". A graph over time began at 0.5 s, so the stretch before the brakes was missing, and a
 * throw stood at 15 m after 2 s beside working that says 40 m: 15 m is the way between two places (macOS, 2026-12-27).
 */
export function figureFault(items) {
  if (!Array.isArray(items)) return "";
  const late = items.find((it) => it?.type === "graph" && TIME_NAME.test(String(it.xAxis?.text ?? it.xAxis?.name ?? "")) && Math.min(...it.lines.flatMap((l) => l.points.map((p) => p[0]))) > 0);
  if (late) return `the graph's line begins at ${Math.min(...late.lines.flatMap((l) => l.points.map((p) => p[0])))} on the axis of time: give its points from time 0 on, every stretch of the motion. ${AGAIN}`;
  const stretch = stretchFault(items) || bodyAsForce(items);
  if (stretch) return stretch;
  for (const it of items) {
    const off = namedPlaces(it).find((n) => n.v != null && !near(n.v, Math.abs(n.q.at)));
    if (off) return `the track has "${off.q.label}" at ${off.q.at}: at is the place itself, so its name cannot give ${off.v}. Give each its own stop. ${AGAIN}`;
  }
  // "t=1s" at 25 and at 40: nothing is in two places at one time (macOS, 2026-12-27).
  for (const it of items) if (it?.type === "track" && ["up", "down"].includes(it.dir)) {
    const when = new Map();
    for (const s of it.stops ?? []) {
      const t = /(?<![\d.])(\d+(?:\.\d+)?)\s*(?:s(?![a-z])|秒)/i.exec(String(s.label ?? ""))?.[1];
      if (t != null && when.has(t) && when.get(t) !== s.at) return `the track has the time ${t} s at ${when.get(t)} and at ${s.at}: give each stop its own time. ${AGAIN}`;
      if (t != null) when.set(t, s.at);
    }
  }
  const said = placesAt(items);
  // Loose upright arrows beside working that says where the thing is at each time, and none of those places in the drawing (macOS, 2026-12-27).
  const up = items.filter((it) => ["arrow", "line"].includes(it?.type) && Array.isArray(it.from) && Array.isArray(it.to) && Math.abs(it.to[0] - it.from[0]) <= 4 && Math.abs(it.to[1] - it.from[1]) >= 60), known = new Set([...said.values()].flatMap((v) => [...v])), words = items.filter((it) => (it?.type ?? "text") === "text" && !/\n/.test(mathText(String(it?.text ?? "")))).map((it) => mathText(String(it.text)));
  if (up.length > 1 && known.size > 1 && !items.some((it) => ["graph", "track", "star", "axes", "polygon"].includes(it?.type)) && !words.some((t) => (t.match(/\d+(?:\.\d+)?/g) ?? []).some((n) => known.has(Number(n))))) return `your arrows show none of the places your working gives (${[...said].filter(([, v]) => v.size === 1).map(([t, v]) => `${[...v][0]} m at ${t} s`).join(", ")}): draw them as one item {type: "track", dir: "up", "down" or "right", unit: "m", stops: [{at: place, label: "t=1s"}, ...], spans: [{from, to, label}]}. ${AGAIN}`;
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

const WORD = /(?<![A-Za-z_\\{/]|\d\s?)[A-Za-z]{4,}(?![A-Za-z_}(]|\s*=)/g;

/** Names in a figure for a request in Chinese without the stray foreign words that nobody said: "0 (t=0s) Finance" stood at the start of a fall (macOS, 2026-12-27). words: the page's lines. */
export function plainNames(items, { said = "", words = [] } = {}) {
  if (!Array.isArray(items) || !/\p{Script=Han}/u.test(said ?? "") || !items.some((it) => it?.type === "track" || it?.type === "graph")) return items;
  const known = [said, ...(words ?? []).flatMap((l) => (l.tokens ?? []).map((t) => t[0])), ...items.filter((it) => (it?.type ?? "text") === "text").map((it) => String(it?.text ?? ""))].join(" ").toLowerCase();
  const plain = (v) => (typeof v === "string" && /[A-Za-z]{4}/.test(v) ? v.replace(WORD, (w) => (known.includes(w.toLowerCase()) ? w : "")).replace(/[(（]\s*[)）]/g, "").replace(/\s{2,}/g, " ").trim() : v), all = (l) => l?.map((s) => ({ ...s, label: plain(s.label) }));
  return items.map((it) => (it?.type === "track" ? { ...it, name: plain(it.name), stops: all(it.stops), spans: all(it.spans) } : it?.type === "graph" ? { ...it, lines: all(it.lines), marks: all(it.marks), ...(it.title && { title: plain(it.title) }) } : it));
}

/** Why working goes back that is in English for a request and a page in Chinese, or "": "Distance in 2nd s = 40m - 25m = 15m." (macOS, 2026-12-27). */
export function foreignWorking(items, words, said = "") {
  const han = /\p{Script=Han}/u, page = (words ?? []).map((l) => (l.tokens ?? []).map((t) => t[0]).join("")).join("");
  if (!Array.isArray(items) || !/思路|过程|過程|步骤|步驟/.test(said) || /[英日韩韓法德]\s*[文语語]|english/i.test(said) || (page.match(/\p{Script=Han}/gu) ?? []).length < 12) return "";
  const own = items.filter((it) => (it?.type ?? "text") === "text" && it?.text != null).map((it) => mathText(String(it.text)));
  return own.some((t) => han.test(t)) || !own.some((t) => [...t].length > 24 && /(?<![A-Za-z])(?!tan|sin|cos|max|min)[A-Za-z]{4,}(?![A-Za-z])/.test(t)) ? "" : `your working is in English, and the user and the page are in Chinese: write every step in Chinese. ${AGAIN}`;
}

/** Why values worked out with 9.8 go back where the page says that g is 10, or "": a weight of 19.6 N stood for 20 N (macOS, 2026-12-27). */
export function gravityFault(items, words) {
  const page = (words ?? []).map((l) => (l.tokens ?? []).map((t) => t[0]).join("")).join("");
  if (!Array.isArray(items) || !/g\s*(?:取|=|＝)\s*(?:g\s*=\s*)?10(?![\d.])/i.test(page) || /9\.8/.test(page)) return "";
  const own = items.flatMap((it) => [it?.text, it?.label, ...(it?.stops ?? []).map((s) => s?.label)]).filter(Boolean).map((v) => mathText(String(v))).join("\n");
  const bad = /(?<![\d.])9\.80?(?![\d])/.exec(own)?.[0] ?? [...own.matchAll(/(?<![\d.])(\d+\.\d+)\s*(?:N|牛)(?![\w])/g)].map((m) => m[1]).find((v) => Math.abs(v / 9.8 - Math.round(v / 9.8)) < 1e-6);
  return bad ? `the page says g = 10 m/s², and your items have ${bad}: work every value out again with 10. ${AGAIN}` : "";
}

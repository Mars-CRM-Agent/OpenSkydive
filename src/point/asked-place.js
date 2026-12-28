// The place a question asks to have marked on its figure: "mark the meeting point on the segment". One take gave the
// segment as data with its two ends only, and the meeting point by hand on a second line, which was dropped with that
// line (macOS, 2026-12-27).
import { isData } from "./data-items.js";
import { near, seg } from "./hand-drawn.js";
import { mathText } from "./mathtext.js";

const fin = Number.isFinite, textOf = (it) => mathText(String(it?.text ?? "")), nameOf = (it) => mathText(String(it?.label ?? it?.text ?? "")).trim();
const numbers = (items) => [...new Set(items.flatMap((it) => [...`${textOf(it)}\n${(it?.stops ?? []).map((s) => s.label).join("\n")}`.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]))))].filter((v) => v > 0);
// A place read off a line drawn by hand is only as good as the hand: the value counts when the working has it, or two of its numbers make it.
const known = (v, all) => { const ok = (n) => Math.abs(n - v) <= Math.abs(v) * 0.01; return all.find(ok) ?? all.flatMap((a) => all.map((b) => a * b)).find(ok) ?? null; };

/** Items with the named points of a level line drawn beside a level track put on that track, where their values are known. */
export function placeFromHand(items) {
  const tracks = Array.isArray(items) ? items.filter(isData) : [], t = tracks[0];
  if (tracks.length !== 1 || t.type !== "track" || ["up", "down"].includes(t.dir) || t.stops.length < 2) return items;
  const level = items.map(seg).filter((s) => s && s.dx >= 90 && s.dy <= 4).sort((a, b) => b.dx - a.dx)[0];
  if (!level) return items;
  const x0 = Math.min(level.a[0], level.b[0]), lo = t.stops[0].at, hi = t.stops.at(-1).at, all = numbers(items), more = [];
  for (const it of items) {
    const name = nameOf(it);
    if (!["point", "circle"].includes(it?.type) || !name || /\d/.test(name) || !fin(it.x) || !fin(it.y) || !near([it.x, it.y], level, 14) || t.stops.some((s) => s.label.includes(name))) continue;
    const v = known(lo + ((it.x - x0) / level.dx) * (hi - lo), all);
    if (v != null && v > lo && v < hi && !t.stops.some((s) => s.at === v)) more.push({ it, stop: { at: v, label: name } });
  }
  return more.length ? items.filter((it) => !more.some((m) => m.it === it)).map((it) => (it === t ? { ...t, stops: [...t.stops, ...more.map((m) => m.stop)].sort((a, b) => a.at - b.at) } : it)) : items;
}

// "45 m - 20 m = 25 m": two places of a path and the way between them.
const WAY = /(?<![\d.])(\d+(?:\.\d+)?)\s*(?:km|cm|mm|m|米)?\s*[-−–]\s*(\d+(?:\.\d+)?)\s*(?:km|cm|mm|m|米)?\s*=\s*(\d+(?:\.\d+)?)\s*(km|cm|mm|m)(?![\w/²³])/g;
// "Δh = h₂ - h₁ = 15 m": the way alone, between the one pair of places that far apart.
const APART = /(?<![a-z])[hsxy][₀-₉]+ₛ?\s*[-−–]\s*[hsxy][₀-₉]+ₛ?\s*=\s*(\d+(?:\.\d+)?)\s*(km|cm|mm|m)(?![\w/²³])/gi;
// "第2秒内上升的距离是 15 m" under a formula of its own, with no difference of two places (macOS, 2026-12-27).
const WITHIN = /第\s*[\d一二三四五六]+\s*(?:秒|s)\s*[内內][^\n。；;=\d]{0,14}(?:是|为|為|=|：|:)\s*(\d+(?:\.\d+)?)\s*(km|cm|mm|m)(?![\w/²³])/gi;
// "The 2nd second is from t = 1 s to t = 2 s … h = (20 + 10)/2 = 15 m": the last length worked out.
const SECOND = /第\s*[\d一二三四五六]+\s*(?:秒|s)\s*[内內]/g, RESULT = /=\s*(\d+(?:\.\d+)?)\s*(km|cm|mm|m)(?![\w/²³])/g;
// "20 m" on the stretch from 20 to 45, "0 m" on the one before: each had the place it starts from (macOS, 2026-12-27).
// And "3s (25m)" on the stop at 45, the way of the stretch before it.
// A stretch says how long it is: one of 25 m was called "h₃", which the working has as 45 m, and one had no number (macOS, 2026-12-27).
function measured(s, t, said) {
  const l = Number(Math.abs(s.to - s.from).toFixed(6)), name = mathText(String(s.label ?? "")).trim().replace(/\s*=$/, "");
  if (!["up", "down"].includes(t.dir) || !/^(?:km|cm|mm|m)$/.test(t.unit ?? "") || !fin(l) || !l || new RegExp(`(?<![\\d.])${l}(?!\\d|\\.\\d)\\s*\\S`).test(name) || /\d\s*(?:km|cm|mm|m)(?![a-z/²³])/i.test(name)) return s;
  const value = `${l} ${t.unit}`, other = /^[\p{L}Δ][\p{L}]?[₀-₉]*$/u.test(name) && !/[\u4e00-\u9fff]/.test(name);
  if (!name || (/^\d/.test(name) && Number(name) === l)) return { ...s, label: value };
  if (!other) return { ...s, label: `${name} ${value}` };
  const has = [...said.matchAll(/(?<![\p{L}Δ])([\p{L}Δ]{1,2}[₀-₉]*)\s*=(?:[^\n，。；,;]*=)?\s*(\d+(?:\.\d+)?)/gu)].filter((m) => m[1] === name).map((m) => Number(m[2]));
  return { ...s, label: has.length && !has.includes(l) ? value : `${name} = ${value}` };
}

function trueLengths(t, said = "") {
  const len = /^\s*(\d+(?:\.\d+)?)\s*(km|cm|mm|m)\s*$/, one = (s) => { const m = len.exec(mathText(String(s.label ?? ""))), l = Math.abs(s.to - s.from), v = Number(m?.[1]); return m && (!t.unit || t.unit === m[2]) && v !== l && (v === s.from || v === s.to) ? { ...s, label: `${Number(l.toFixed(6))} ${m[2]}` } : s; };
  const stops = t.stops.map((s, i) => { const m = /^(.*\S)\s*[(（]\s*(\d+(?:\.\d+)?)\s*(?:km|cm|mm|m)\s*[)）]\s*$/.exec(mathText(String(s.label ?? ""))); return i && m && t.unit && Number(m[2]) !== s.at && Math.abs(s.at - t.stops[i - 1].at - Number(m[2])) < 1e-9 ? { ...s, label: m[1] } : s; });
  const spans = (t.spans ?? []).map(one).map((s) => measured(s, t, said));
  return stops.every((q, i) => q === t.stops[i]) && spans.every((p, i) => p === t.spans[i]) ? t : { ...t, stops, spans };
}

/** A fall or a throw without a stretch gets the one its working ends with: what the question asks for was on none of three figures (macOS, 2026-12-27). */
export function stretchFromWorking(raw) {
  const said = Array.isArray(raw) ? raw.filter((it) => !isData(it)).map(textOf).join("\n") : "";
  const items = Array.isArray(raw) ? raw.map((it) => (it?.type === "track" && isData(it) ? trueLengths(it, said) : it)) : raw;
  const tracks = Array.isArray(items) ? items.filter((it) => it?.type === "track" && isData(it)) : [], t = tracks[0]; // a graph beside it says nothing of its stretches
  if (tracks.length !== 1 || !["up", "down"].includes(t.dir) || t.spans?.length) return items;
  const at = (v) => v > 0 && t.stops.some((s) => s.at === v), rows = items.flatMap((it) => (isData(it) ? [] : [...textOf(it).matchAll(WAY)])).map((m) => [Number(m[1]), Number(m[2]), Number(m[3]), m[4]]);
  const w = rows.findLast(([a, b, c, u]) => at(a) && at(b) && a > b && Math.abs(a - b - c) < 1e-9 && (!t.unit || t.unit === u));
  const way = w ?? pairApart(items, t);
  return way ? items.map((it) => (it === t ? { ...t, unit: t.unit || way[3], bare: undefined, /* the working has these places */ spans: [{ from: way[1], to: way[0], label: `${way[2]} ${way[3]}` }] } : it)) : items;
}

function pairApart(items, t) {
  const last = (re) => items.flatMap((it) => (isData(it) ? [] : [...textOf(it).replace(/\\n/g, "\n").matchAll(re)])).at(-1), m = last(APART) ?? last(WITHIN) ?? (last(SECOND) ? last(RESULT) : undefined), c = Number(m?.[1]), ats = t.stops.map((s) => s.at).filter((v) => v > 0);
  if (!m || (t.unit && t.unit !== m[2])) return null;
  const pairs = ats.flatMap((a) => ats.filter((b) => a > b && Math.abs(a - b - c) < 1e-9).map((b) => [a, b]));
  if (ats.includes(c)) return null;
  return pairs.length === 1 ? [...pairs[0], c, m[2]] : null;
}

const PLOT = /[画畫作绘繪][^。；;！？!?]{0,30}?(?:图像|圖像|图象|圖象|图线|圖線|曲线图|曲線圖|折线图|折線圖|[-–—]\s*[a-z]\s*[图圖])|\b(?:draw|sketch|plot)\b[^.!?]{0,40}\bgraph\b/i, WHEN = /^\s*(?:t\s*=\s*)?\d+(?:\.\d+)?\s*(?:s|秒|min|分钟|分鐘|h|小时|小時)?\s*$/i;
const PACED = /^\s*(?:t\s*=\s*)?(\d+(?:\.\d+)?)\s*(?:s|秒|min|分钟|分鐘|h|小时|小時)\s*[(（,，:：]\s*[^()（）]*?\/\s*(?:s|h|min)²?\s*[)）]?\s*$/i; // "0.5s (20m/s)": the time and the speed then
/** Why a level row of times alone goes back where the page asks for a graph, or "": it was the axis of the graph, and the run said done (macOS, 2026-12-27). */
export function graphMissing(items, words) {
  const data = Array.isArray(items) ? items.filter(isData) : [], when = (s) => WHEN.test(s.label || String(s.at)) || Number(PACED.exec(s.label)?.[1] ?? NaN) === s.at;
  if (!data.length || !data.every((t) => t.type === "track" && t.dir === "right" && !t.spans?.length && t.stops.every(when)) || !data.some((t) => /^\s*(?:t|时间|時間)\s*(?:$|[/(（])/.test(t.name ?? "") || t.stops.some((s) => /[a-z秒分时時]/i.test(s.label ?? "")))) return "";
  const page = (words ?? []).map((l) => (l.tokens ?? []).map((t) => t[0]).join("")).join("");
  return PLOT.test(page) ? 'the page asks for a graph, and your track is only its axis of time: give one item {type: "graph", xname, xunit, yname, yunit, points: [[x, y], ...]} in the values of the two quantities instead of the track. Call mark_screen again with every item, the working too.' : "";
}

const MARK = /标(?:出|明|注出?)\s*([\u4e00-\u9fff]{1,7}点)(?=的位置|[。；;，,.]|$)|標(?:出|明|註出?)\s*([\u4e00-\u9fff]{1,7}點)(?=的位置|[。；;，,.]|$)/g, ANY = /^(?:原|各|两|兩|三|四|这|這|该|該|每个|每個|所有|以上|下列).?.?[点點]$/;
/** Why a figure without the point the page asks to have marked goes back, or "". */
export function placeMissing(items, words) {
  const data = Array.isArray(items) ? items.filter(isData) : [];
  if (!data.some((it) => it.type === "track")) return "";
  // "40 - 25 = 15 m" and a track of the start and the top only (macOS, 2026-12-27).
  const up = data.length === 1 && ["up", "down"].includes(data[0].dir) && !data[0].spans?.length ? data[0] : null, way = up && items.flatMap((it) => (isData(it) ? [] : [...textOf(it).matchAll(WAY)])).at(-1);
  const lack = way && Math.abs(way[1] - way[2] - way[3]) < 1e-9 ? [way[2], way[1]].filter((v) => Number(v) > 0 && !up.stops.some((s) => s.at === Number(v))) : [];
  if (lack.length) return `your working finds the places ${way[2]} ${way[4]} and ${way[1]} ${way[4]}, and your track has no stop at ${lack.join(" and ")}: every stop is {at: its height or distance, not a time or a speed, label: its time}, and spans: [{from: ${way[2]}, to: ${way[1]}, label: "${way[3]} ${way[4]}"}]. Call mark_screen again with every item, the working too.`;
  const page = (words ?? []).map((l) => (l.tokens ?? []).map((t) => t[0]).join("")).join(""), asked = [...page.matchAll(MARK)].map((m) => m[1] ?? m[2]).filter((n) => !ANY.test(n));
  const has = (n) => data.some((it) => [...(it.stops ?? []), ...(it.marks ?? [])].some((s) => mathText(String(s.label ?? "")).includes(n)));
  const gone = asked.find((n) => !has(n));
  return gone ? `the page asks to mark "${gone}" on the figure, and your track has no such stop: add {at: its value, worked out from the question's numbers, label: "${gone}"} to stops. Call mark_screen again with every item, the working too.` : "";
}

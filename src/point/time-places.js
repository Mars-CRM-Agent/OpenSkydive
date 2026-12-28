// A fall or a throw given by its times ("t=1s" at 1, "t=2s" at 2), or at places that are not the working's, beside working
// that says where the thing is at each time: the program puts the places in. Sent back, seven of twelve such figures cost
// another turn, and one that was not stood out of scale (macOS, 2026-12-27).
import { TIME_NAME } from "./data-items.js";
import { mathText } from "./mathtext.js";

const N = "(\\d+(?:\\.\\d+)?)", SEC = "\\s*(?:s(?![a-z])|秒)";
// "t = 2s", "h(2 s)", "h(2)", "前2秒", "h₂ₛ": the time a line of the working is about.
const WHEN = new RegExp(`(?:(?<![a-z])t[₀-₉]*\\s*=\\s*|(?<![a-z])[hsxy]\\s*[(（]\\s*|(?<!第)前\\s*)${N}${SEC}|(?<![a-z])[hsxy]\\s*[(（]\\s*${N}\\s*[)）]`, "gi");
const FAR = /=\s*(\d+(?:\.\d+)?)\s*(?:m(?![\w/²])|米)\s*[。.；;，,]?\s*$/, WAY = /[Δ∆△]|[hsxyHSXY][₀-₉]+ₛ?\s*[-−–]\s*[hsxyHSXY][₀-₉]|第\s*[\d一二三四五]+\s*秒[内內]|差/, NAME = /(?<![a-z])([hsxy][₀-₉]+ₛ?)(?![₀-₉a-z])/gi;
const digits = (v) => Number([...v].map((c) => "₀₁₂₃₄₅₆₇₈₉".indexOf(c)).filter((d) => d >= 0).join(""));
const timesIn = (l) => [...new Set([...l.matchAll(WHEN)].map((m) => Number(m[1] ?? m[2])))];

/** Where the working says the thing is at each time: Map(time -> places it is given). A way between two places is none. */
export function placesAt(items) {
  const out = new Map(), names = new Map(), add = (t, v) => out.set(t, (out.get(t) ?? new Set()).add(v));
  for (const it of items) {
    if ((it?.type ?? "text") !== "text" || it?.text == null) continue;
    let head = null; // "t = 2s:" stands over "h₂ = ... = 20 m"
    for (const l of mathText(String(it.text)).replace(/\s*(?:\r?\n|\\n)\s*(?==)/g, " ").split(/\r?\n|\\n/)) { // "h(1) = 30(1) - 5(1)²" goes on in "= 25 m"
      const t = timesIn(l), v = FAR.exec(l), own = [...new Set([...l.matchAll(NAME)].map((m) => m[1]))], lead = /^[\s\d.、)）]*([hsxy][₀-₉]+ₛ?)\s*=/i.exec(l)?.[1];
      if (t.length === 1 && !v && own.length === 1 && !WAY.test(l)) names.set(own[0], t[0]); // "2. 计算 t=1s 时的位移 h₁"
      if (v && t.length === 1) add(t[0], Number(v[1]));
      else if (v && !t.length && !WAY.test(l)) {
        const n = lead && digits(lead), squared = n && new RegExp(`(?<![\\d.])${n}\\s*[)）]?\\s*²`).test(l); // "s₃ = 1/2 × 10 × 3² = 45 m" is at 3 s
        const when = lead?.endsWith("ₛ") || squared ? n : lead && names.has(lead) ? names.get(lead) : head;
        if (when != null) add(when, Number(v[1]));
      }
      head = t.length === 1 && !v && /(?:[:：]|[时時][，,]?)\s*$/.test(l) && !WAY.test(l) ? t[0] : null;
    }
  }
  return out;
}

const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const CLOCK = new RegExp(`(?<![\\d.])${N}${SEC}`, "i"), PLACED = /(?<![\w.])\d+(?:\.\d+)?\s*(?:m(?![\w/²])|米)|(?:^|[^a-zΔ])[hsxy][₀-₉]*\s*=\s*\d/i;

// {at: 2, label: "20m (t=2)"}: the label has the place, and at is the time (macOS, 2026-12-27).
function fromLabels(it) {
  const both = (l) => /^\s*(\d+(?:\.\d+)?)\s*[/／]\s*\d+(?:\.\d+)?\s*(?:m|米)\s*$/.exec(l)?.[1]; // "2/20m" at 2 (macOS, 2026-12-27)
  const q = it.stops.map((s) => { const l = mathText(String(s?.label ?? s?.text ?? "")), m = [...l.matchAll(/(?<![\w.])(\d+(?:\.\d+)?)\s*(?:m(?![\w/²])|米)/g)], t = CLOCK.exec(l)?.[1] ?? /t\s*=\s*(\d+(?:\.\d+)?)/.exec(l)?.[1] ?? both(l); return { s, at: num(s?.at ?? s?.value), v: m.length === 1 ? Number(m[0][1]) : null, t: num(t) }; });
  if (q.length < 3 || q.some((p) => p.v == null || p.at == null || p.t !== p.at) || new Set(q.map((p) => p.v)).size < q.length || q.every((p) => p.v === p.at)) return it;
  const to = (v) => q.find((p) => p.at === num(v))?.v, spans = (Array.isArray(it.spans) ? it.spans : []).map((p) => ({ ...p, from: to(p?.from), to: to(p?.to) }));
  return spans.some((p) => p.from == null || p.to == null) ? it : { ...it, unit: "m", ...(TIME_NAME.test(String(it.name ?? "")) && { name: "" }), stops: q.map((p) => ({ ...p.s, at: p.v, ...(both(mathText(String(p.s?.label ?? ""))) && { label: `t = ${p.t} s` }) })), ...(spans.length && { spans }) };
}

function placed(raw, said) {
  const it = fromLabels(raw);
  // Places named only by their numbers, 25 and 40, get the times the working gives them (macOS, 2026-12-27).
  const time = (at) => { const t = [...said].filter(([, v]) => v.size === 1 && v.has(at)).map(([k]) => k); return t.length === 1 ? t[0] : null; };
  if ((/^\s*(?:m|米)\s*$/.test(String(it.unit ?? "")) || (!/[a-z]/i.test(String(it.unit ?? "")) && /[(（/]\s*(?:m|米)\s*[)）]?\s*$/.test(String(it.name ?? "")))) && it.stops.some((s) => num(s?.at) > 0 && num(s?.label) === num(s?.at) && time(num(s.at)) != null)) return { ...it, stops: it.stops.map((s) => { const t = num(s?.at) > 0 && num(s?.label) === num(s?.at) ? time(num(s.at)) : null; return t == null ? s : { ...s, label: `t = ${t} s` }; }) };
  const stops = it.stops.map((s) => ({ s, at: num(s?.at ?? s?.value), label: mathText(String(s?.label ?? s?.text ?? "")).trim() }));
  if (stops.length < 3 || stops.some((q) => q.at == null || PLACED.test(q.label))) return it;
  const clock = TIME_NAME.test(String(it.name ?? "")) || /^\s*(?:s|秒)\s*$/.test(String(it.unit ?? "")), when = (q) => { const m = CLOCK.exec(q.label); return m ? Number(m[1]) : q.at === 0 || /t[₀0]?\s*=\s*0(?![\d.])/.test(q.label) ? 0 : clock || num(/^\d+(?:\.\d+)?(?=\s*(?:[,，(（]|$))/.exec(q.label)?.[0]) === q.at ? q.at : null; };
  const all = stops.map((q) => { const t = when(q), v = said.get(t); return { ...q, t, v: v ? (v.size === 1 ? [...v][0] : null) : t === 0 ? 0 : null }; });
  // A time by itself that the working has no place for is left out when three others have theirs.
  const good = all.filter((q) => q.v != null), rest = all.filter((q) => q.v == null);
  if (good.length < 3 || rest.some((q) => q.t == null || (num(q.label) == null && q.label.replace(/^t\s*=\s*/, "").replace(CLOCK, "").trim())) || new Set(good.map((q) => q.v)).size < good.length) return it;
  // Right places under a name of time, "时间 (s)" for 0, 20 and 45, are the way's.
  if (good.every((q) => q.v === Math.abs(q.at))) return clock ? { ...it, unit: "m", name: "" } : it;
  const to = (v) => (good.find((q) => q.at === v) ?? good.find((q) => q.t === v))?.v, spans = (Array.isArray(it.spans) ? it.spans : []).map((p) => ({ ...p, from: to(num(p?.from)), to: to(num(p?.to)) }));
  if (spans.some((p) => p.from == null || p.to == null)) return it;
  return { ...it, unit: "m", ...(clock && { name: "" }), stops: good.map((q) => ({ at: q.v, label: num(q.label) != null || !q.label ? `t = ${q.t} s` : q.label.replace(/^(\d+(?:\.\d+)?)(?=\s*[,，(（])/, (m) => (Number(m) === q.t ? `t = ${m} s` : m)) })), ...(spans.length && { spans }) };
}

// Places of a fall without names, and as many named points one under another beside it: the names are the places' (macOS, 2026-12-27).
function namedStops(list) {
  const name = (it) => it.label ?? it.text, home = list.find((it) => it?.type === "track" && Array.isArray(it.stops) && it.stops.length > 2 && it.stops.every((s) => num(s?.at ?? s) != null && !s?.label)), dir = home?.dir ?? home?.track?.dir;
  const dots = home && /^(?:down|up)$/.test(dir) ? list.filter((it) => it?.type === "point" && typeof name(it) === "string" && num(it.x) != null && num(it.y) != null) : [];
  if (dots.length !== home?.stops.length || dots.some((p) => Math.abs(p.x - dots[0].x) > 6)) return list;
  const rows = [...dots].sort((a, b) => (dir === "up" ? b.y - a.y : a.y - b.y)), stops = home.stops.map((s) => num(s?.at ?? s)).sort((a, b) => a - b).map((at, i) => ({ at, label: name(rows[i]) }));
  return list.filter((it) => !dots.includes(it)).map((it) => (it === home ? { ...it, stops } : it));
}

/** Raw items (tidy-items.js) with the places of upright tracks put in from the working. */
export function placesForTimes(raw) {
  const list = namedStops(raw);
  if (!list.some((it) => it && typeof it === "object" && Array.isArray(it.stops))) return list;
  const said = placesAt(list);
  // One place beside the others, {at: 45, label: "t=3s", stops: [...]}, is a stop as well (macOS, 2026-12-27).
  const whole = (it) => (it && Array.isArray(it.stops) && num(it.at) != null && it.label && it.x == null && !it.stops.some((s) => num(s?.at ?? s) === num(it.at)) ? { ...it, stops: [...it.stops, { at: num(it.at), label: it.label }], at: undefined, label: undefined } : it);
  // An "underline" that stands upright beside a track is a stroke through the working.
  const stray = (it) => it?.type === "underline" && Array.isArray(it.from) && Array.isArray(it.to) && Math.abs(it.to[0] - it.from[0]) < Math.abs(it.to[1] - it.from[1]);
  const level = (it) => /right|left|horizontal|向右|向左|水平/i.test(String(it.dir ?? it.direction ?? it.track?.dir ?? ""));
  return list.filter((it) => !stray(it)).map(whole).map((it) => (it && typeof it === "object" && Array.isArray(it.stops) && !level(it) ? placed(it, said) : it));
}

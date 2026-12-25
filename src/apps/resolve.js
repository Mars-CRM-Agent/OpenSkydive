// The app a user's words mean, found among the apps this computer really has (inventory.js), never guessed:
//   findApp("欧卡", apps) -> {app, how} | {ask: [2-3 apps]} | {none: true, near: [apps]}
// In order: the exact id or name (in any language the app ships), a name the user confirmed before in this
// conversation, a common alias (early.js ALIASES), the same pinyin (威信: 微信), a part of the name (Chrome), and
// last the sound (phonetic.js: 欧卡, O 卡: Orca). An app that runs, or sits in the Dock or taskbar, wins a tie.
import { ALIASES } from "../agent/early.js";
import { isGenericBrowser } from "../agent/browser.js";
import { sameReading, sounds, soundsLike } from "./phonetic.js";

const HAN = /\p{Script=Han}/u;
const SURE = 0.82; // sounds: right transliterations score 0.84 and up, unrelated apps 0.72 and less
const NEAR = 0.62;
const LEAD_BY = 0.08;

export const norm = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/\.(?:app|exe)$/, "").replace(/[\s\p{P}\p{S}\u200b-\u200f\u00ad\u2060]+/gu, "");
const image = (p) => String(p ?? "").split(/[\\/]/).at(-1).toLowerCase();
/** Every id an entry answers to, lower case. */
export const idsOf = (a) => [a.id, a.open, a.aumid, a.path, a.image, image(a.path)].filter(Boolean).map((s) => s.toLowerCase());
export const sameApp = (a, b) => !!a && !!b && (a === b || idsOf(a).some((i) => idsOf(b).includes(i)));
export const byId = (id, apps) => { const k = String(id ?? "").trim().replace(/\/+$/, "").toLowerCase(); return k ? apps.find((a) => idsOf(a).includes(k)) ?? null : null; };

const weight = (a) => (a.active ? 1 : 0) + (a.running ? 4 : 0) + (a.dock ? 2 : 0) - (a.agent && !a.running ? 3 : 0);
const ranked = (l) => [...l].sort((a, b) => weight(b) - weight(a));
// One app out of several equal matches: the only one that runs, else the only one in the Dock, else the user says.
function settle(list, how) {
  const l = ranked(list);
  if (l.length === 1 || (l[0].running && !l[1].running) || (!l[0].running && l[0].dock && !l[1].dock)) return { app: l[0], how };
  if (new Set(l.map((a) => norm(a.name))).size === 1) return { app: l[0], how }; // two copies of one app
  return { ask: l.slice(0, 3), how };
}

// The names worth comparing by sound: what the app is called on this computer and its Chinese names, not every
// language it ships ("Nota" and "Fotos" would answer to anything).
const spoken = (a) => [a.name, a.names?.[0], ...(a.names ?? []).filter((n) => HAN.test(n))].filter(Boolean);
const ALL_HAN = /^\p{Script=Han}+$/u;
// A Chinese word is a transliteration only of an app without a Chinese name of its own: 飞猪 is not 飞书, nor its "Feishu".
const heard = (q, a) => (ALL_HAN.test(q) ? (spoken(a).some((n) => ALL_HAN.test(norm(n))) ? [] : spoken(a).filter((n) => !HAN.test(n))) : spoken(a));
const heardAs = (() => { const memo = new Map(); return (n) => { let s = memo.get(n); if (!s) { if (memo.size > 5000) memo.clear(); memo.set(n, s = sounds(n)); } return s; }; })();

// A part of the name on word borders: "chrome" in "Google Chrome", "code" in "Visual Studio Code"; Chinese anywhere.
function partOf(q, name) {
  const n = norm(name);
  if (HAN.test(q)) return q.length >= 2 && n.includes(q);
  if (q.length < 3) return false;
  const words = String(name).normalize("NFKC").toLowerCase().replace(/([a-z])([0-9])/g, "$1 $2").split(/[\s\p{P}]+/u).filter(Boolean);
  return words.some((_, i) => words.slice(i).join("").startsWith(q));
}

export function findApp(said, apps, { os = process.platform, memory = null } = {}) {
  const raw = String(said ?? "").trim();
  const q = norm(raw);
  if (!q) return { none: true, near: [] };
  const direct = byId(raw, apps);
  if (direct) return { app: direct, how: "id" };
  const wrong = memory?.wrong?.(q, apps) ?? []; // apps the user said it is not
  const pool = apps.filter((a) => !wrong.some((w) => sameApp(w, a)));
  if (isGenericBrowser(raw) || /^浏览器$|^瀏覽器$/.test(raw)) return { browser: true }; // the caller asks for the default one (agent/browser.js)
  const learned = memory?.known?.(q, pool);
  if (learned) return { app: learned, how: "heard before" };
  const named = (words) => pool.filter((a) => (a.names ?? [a.name]).concat(a.name).some((n) => norm(n) === words));
  let hits = named(q);
  if (hits.length) return settle(hits, "name");
  const alias = Object.entries(ALIASES[os] ?? {}).find(([k]) => norm(k) === q)?.[1];
  if (alias) {
    const a = byId(/\.exe$/i.test(alias) ? alias : `${alias}.exe`, pool);
    hits = a ? [a] : named(norm(alias));
    if (hits.length) return settle(hits, "alias");
  }
  hits = pool.filter((a) => spoken(a).some((n) => sameReading(q, norm(n))));
  if (hits.length) return settle(hits, "sound");
  const real = pool.filter((a) => a.running || !a.agent); // no background helper is opened from a loose match
  hits = real.filter((a) => (a.names ?? [a.name]).some((n) => partOf(q, n)));
  const run = hits.filter((a) => a.running);
  if (hits.length) return settle(run.length ? run : hits, "part of the name");
  // "Orca IDE" for Orca: the whole name of an app inside what was said, when little else is.
  hits = real.filter((a) => spoken(a).some((n) => { const k = norm(n); return k.length >= (HAN.test(k) ? 2 : 4) && q.startsWith(k) && k.length * 2 >= q.length; }));
  if (hits.length) return settle(hits, "close name");
  const x = sounds(raw);
  const scored = real.map((a) => ({ a, s: Math.max(0, ...heard(q, a).map((n) => soundsLike(x, heardAs(n)))) }))
    .filter((r) => r.s >= NEAR).map((r) => ({ a: r.a, s: r.s - (r.a.running ? 0 : r.a.dock ? 0.02 : 0.05) })).sort((r, t) => t.s - r.s)
    .filter((r, i, all) => all.findIndex((o) => o.a.name === r.a.name) === i);
  const best = scored[0];
  const short = x.filter((s) => !s.soft).length < 3; // two sounds match too much
  if (best && !short && best.s >= SURE - 0.05) {
    const close = scored.filter((r) => best.s - r.s < LEAD_BY && r.s >= SURE - 0.05);
    return close.length === 1 ? { app: best.a, how: "sound" } : { ask: close.slice(0, 3).map((r) => r.a), how: "sound" };
  }
  // "把微信切到前台" heard as "巴微信…": the 把 is part of the sentence, not of the name.
  const cut = /^[巴吧八爸霸坝罢](?=.{2})/.test(raw) ? findApp(raw.slice(1), apps, { os, memory }) : null;
  if (cut && !cut.none) return cut;
  return { none: true, near: (scored.length ? scored.slice(0, 3).map((r) => r.a) : cut?.near) ?? [] };
}

// Words of an id that name no app.
const PLAIN = /^(?:com|org|net|io|ai|app|apps|co|cn|fun|dev|www|electron|desktop|mac|macos|osx|win|windows|client|ide|browser|inc|ops|main)$/i;
/** Real apps closest to an id or name that no app here has ("com.electron.orca": Orca), best first, at most 3. */
export function nearest(id, apps, opts) {
  const s = String(id ?? "").trim();
  const words = /^[\w-]+(?:\.[\w-]+)+$/.test(s) ? s.split(".").filter((w) => !PLAIN.test(w) && w.length > 2).reverse() : [s];
  const out = [];
  for (const w of words) { const f = findApp(w, apps, opts); for (const a of f.app ? [f.app] : f.ask ?? []) if (!out.includes(a)) out.push(a); }
  if (!out.length) for (const w of words) for (const a of findApp(w, apps, opts).near ?? []) if (!out.includes(a)) out.push(a);
  return out.slice(0, 3);
}

/** Running apps whose exact name stands in a sentence, longest name first: what the words are about. */
export function appsIn(text, apps) {
  const t = String(text ?? "").normalize("NFKC").toLowerCase();
  const at = (n) => {
    const k = n.normalize("NFKC").toLowerCase();
    if (HAN.test(k)) return k.length >= 2 && t.includes(k);
    return k.length >= 3 && new RegExp(`(?<![a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`).test(t);
  };
  return apps.filter((a) => a.running && spoken(a).some(at));
}

/** "Orca (com.stablyai.orca), running, hidden" for the planner. */
export const describeApp = (a) => `${a.name} (${a.id})${a.active ? ", in front" : a.running ? (a.hidden ? ", running, hidden or minimized" : ", running") : ", not running"}`;

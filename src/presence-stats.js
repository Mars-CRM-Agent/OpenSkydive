// `openskydive presence stats [--file <presence-waits.jsonl>] [--since <ISO time>] [--json]`:
// reads the gate lines src/presence.js writes and prints, per judge, how many minutes less (and
// more) than the main rule the gate would have waited, and every gate where a new judge would have
// passed earlier than main, with both readings at that moment. Gate times come from the lines'
// pass_s (seconds after the gate started); a judge that had not passed when the gate opened has a
// projected pass_s (no further input assumed), so "more" minutes are a lower bound.
import { readFileSync } from "node:fs";
import { JUDGES, waitsFile } from "./presence.js";

export function readGates(text, { since } = {}) {
  const out = [];
  for (const line of String(text).split("\n")) {
    try { const e = JSON.parse(line); if (e?.event === "gate" && e.judges && (!since || e.at >= since)) out.push(e); } catch {}
  }
  return out;
}

export function presenceStats(gates) {
  const s = { gates: gates.length, waited_main: 0, by_mode: {}, judges: {} };
  for (const k of JUDGES) s.judges[k] = { known: 0, less_min: 0, more_min: 0, earlier: 0, later: 0 };
  const earlier = [];
  for (const g of gates) {
    s.by_mode[g.mode] = (s.by_mode[g.mode] || 0) + 1;
    const main = g.judges.main?.pass_s;
    if (main > 0) s.waited_main++;
    for (const k of JUDGES) {
      const p = g.judges[k]?.pass_s;
      if (!Number.isFinite(p) || !Number.isFinite(main)) continue;
      const v = s.judges[k];
      v.known++;
      const d = main - p;
      if (d > 0) v.less_min += d / 60; else v.more_min += -d / 60;
      if (d > 0.5) { v.earlier++; if (k !== "main") earlier.push({ at: g.at, judge: k, gate_s: g.gate_s, main_pass_s: main, pass_s: p, saved_s: Math.round(d * 10) / 10, io: g.judges[k].io ?? null, comb: g.judges[k].comb ?? null, label: g.label }); }
      if (d < -0.5) v.later++;
    }
  }
  for (const k of JUDGES) for (const f of ["less_min", "more_min"]) s.judges[k][f] = Math.round(s.judges[k][f] * 10) / 10;
  return { ...s, earlier };
}

export function presenceCommand(args, { out = console.log, read = (f) => readFileSync(f, "utf8") } = {}) {
  if (args[0] !== "stats") { out("usage: openskydive presence stats [--file <presence-waits.jsonl>] [--since <ISO time>] [--json]"); return 2; }
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const file = opt("--file") ?? waitsFile();
  let text = "";
  try { text = read(file); } catch { out(`no gate log at ${file}`); return 1; }
  const s = presenceStats(readGates(text, { since: opt("--since") }));
  if (args.includes("--json")) { out(JSON.stringify(s, null, 2)); return 0; }
  out(`gates: ${s.gates} (waited by main: ${s.waited_main}); deciding judge: ${Object.entries(s.by_mode).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}`);
  for (const k of JUDGES.filter((k) => k !== "main")) {
    const v = s.judges[k];
    out(`${k}: ${v.known} gates read; ${v.less_min} min less than main, ${v.more_min} min more; earlier than main ${v.earlier}, later ${v.later}`);
  }
  for (const e of s.earlier) out(`  ${e.at}  ${e.judge}  ${e.saved_s} s earlier (main ${e.main_pass_s} s, ${e.judge} ${e.pass_s} s)  io ${e.io}  comb ${e.comb}  ${e.label}`);
  return 0;
}

#!/usr/bin/env node
// How short can the fixed waits around a stroke be on Windows (#240)? Builds one PowerShell script
// for the interactive session of a Windows PC: for each pause setting (down/settle/up ms, longest
// first) it opens its own Paint window, draws short, long and dense stroke sets with the very
// OsdPen.Line of src/executor/pen-win.js, and counts the strokes and bare stroke ends on screen.
// The ladder stops after two failing settings. Then it draws the same 57-stroke figure through the
// real drawing script with the first (old) setting and with the safe one (one step above the
// shortest that passed), timing each call, and draws the stroke sets once on a browser canvas
// (canvas.html in Edge) that counts pen downs and ups.
//   node bench/pen-win/pauses.js build <out.ps1> [--settings 40/40/120x1,20/20/60x5,...] [--edge-only]
// (--edge-only: only the browser canvas check, with the first setting)
//   node bench/pen-win/pauses.js report <run-output.txt>
// Run the built script in the interactive session (e.g. a one-shot scheduled task); it prints one
// line starting "OSDPEN " and leaves PNG captures in D:\src\osd-pen-bench.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { penScript } from "../../src/executor/pen-win.js";
import { GROUPS, TILE, figure } from "./shapes.js";

const here = dirname(fileURLToPath(import.meta.url));
const LADDER = "40/40/120x1,20/20/60x5,10/10/30x5,5/5/15x5,2/2/6x5,0/0/0x5";

function settings(spec) {
  return spec.split(",").map((s) => {
    const [, d, st, u, reps] = s.match(/^(\d+)\/(\d+)\/(\d+)x(\d+)$/);
    const pauses = { down: +d, settle: +st, up: +u };
    return { tag: `d${d}s${st}u${u}`, ...pauses, reps: +reps, pauses };
  });
}

// The C# class of the drawing script for these pauses, renamed so several load into one process.
function penClass(s) {
  const ps = penScript(s.pauses);
  const cs = ps.slice(ps.indexOf("Add-Type -TypeDefinition @'\n") + 28, ps.indexOf("\n'@"));
  return cs.replaceAll("OsdPen", `OsdPen_${s.tag}`);
}

function build(out, spec = LADDER, edgeOnly = false) {
  const list = settings(spec);
  const cfg = {
    gpuStop: 61, budgetS: 480, edgeOnly, tile: TILE, groups: GROUPS, figure: figure().map((l) => l.map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)])),
    page: readFileSync(join(here, "canvas.html"), "utf8"),
    settings: list.map((s) => ({ tag: s.tag, reps: s.reps, script: Buffer.from(penScript(s.pauses)).toString("base64") })),
  };
  const parts = ["$ErrorActionPreference = 'Stop'", `$cfg = @'\n${JSON.stringify(cfg)}\n'@ | ConvertFrom-Json`,
    `Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'\n${readFileSync(join(here, "Bench.cs"), "utf8")}\n'@`,
    ...list.map((s) => `Add-Type -TypeDefinition @'\n${penClass(s)}\n'@`),
    readFileSync(join(here, "bench.ps1"), "utf8")];
  writeFileSync(out, `\ufeff${parts.join("\n")}`);
  console.log(`${out}: ${list.map((s) => `${s.tag}x${s.reps}`).join(", ")}`);
}

function report(file) {
  const line = readFileSync(file, "utf8").split(/\r?\n/).find((l) => l.startsWith("OSDPEN "));
  if (!line) throw new Error("no OSDPEN line in the run output");
  const r = JSON.parse(line.slice(7));
  const rows = new Map();
  for (const t of [r.tiles].flat().filter(Boolean)) {
    const k = `${t.set} ${t.group}`;
    const row = rows.get(k) ?? { runs: 0, ok: 0, strokes: t.strokes, found: [], bare: 0, ms: [] };
    row.runs++; row.ok += t.ok ? 1 : 0; row.found.push(t.found); row.bare += t.bare; row.ms.push(t.ms);
    rows.set(k, row);
  }
  console.log("| setting | group | runs ok | strokes | found per run | bare ends | ms per run |\n|---|---|---|---|---|---|---|");
  for (const [k, v] of rows) { const [set, group] = k.split(" "); console.log(`| ${set} | ${group} | ${v.ok}/${v.runs} | ${v.strokes} | ${v.found.join(" ")} | ${v.bare} | ${v.ms.join(" ")} |`); }
  console.log(`\nshortest passing: ${r.shortest ?? "none"}; safe pick: ${r.safe ?? "none"}`);
  for (const e of [r.e2e].flat().filter(Boolean)) console.log(`figure with ${e.set}: ${e.ms} ms, ${e.result}`);
  console.log(`edge: ${JSON.stringify(r.edge)}\nGPU processes: ${r.gpuStart} -> ${r.gpuEnd}; Edge leftovers: ${r.leftover}; captures: ${r.out}`);
  for (const n of [r.notes].flat().filter(Boolean)) console.log(`note: ${n}`);
}

const [cmd, arg, ...rest] = process.argv.slice(2);
if (cmd === "build") build(arg, rest.includes("--settings") ? rest[rest.indexOf("--settings") + 1] : undefined, rest.includes("--edge-only"));
else if (cmd === "report") report(arg);
else { console.error("usage: pauses.js build <out.ps1> [--settings ...] [--edge-only] | report <run-output.txt>"); process.exit(2); }

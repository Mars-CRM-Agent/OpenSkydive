#!/usr/bin/env node
// The cost benchmark matrix: every rep x scenario x provider, one queued run each (once.js), the
// provider order rotated by one each rep so host drift and app warm-up hit every provider alike.
//
//   OPENSKYDIVE_URL=http://127.0.0.1:18795 node bench/cost/run.js --providers a,b,c
//        [--scenarios calculator,reminder] [--reps 2] [--label before] [--out <file.jsonl>] [--resume]
//
// A provider written name@on or name@off is one side of the frame-prefetch A/B (once.js --prefetch):
// --providers flare@off,flare@on interleaves the sides, their order rotated each rep like providers.
// --resume skips every cell already in the out file with the same label (harness errors run again).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const list = (n, d) => flag(n, d).split(",").map((s) => s.trim()).filter(Boolean);
export const SCENARIOS = ["calculator", "reminder", "rename-files", "game-2048", "html-page"];
const providers = list("--providers", "");
const scenarios = list("--scenarios", SCENARIOS.join(","));
const reps = Number(flag("--reps", 2));
const label = flag("--label", "run");
const out = flag("--out", fileURLToPath(new URL("./results/runs.jsonl", import.meta.url)));
const once = fileURLToPath(new URL("./once.js", import.meta.url));

if (!providers.length) { console.error("usage: run.js --providers a,b [--scenarios ...] [--reps n] [--label l] [--out f] [--resume]"); process.exit(2); }
const done = new Set();
if (args.includes("--resume") && existsSync(out)) {
  for (const l of readFileSync(out, "utf8").split("\n").filter(Boolean)) {
    const r = JSON.parse(l);
    if (r.label === label && !r.error) done.add(`${r.provider}${r.prefetch == null ? "" : r.prefetch ? "@on" : "@off"}|${r.scenario}|${r.rep}`);
  }
}

for (let rep = 1; rep <= reps; rep++) {
  const k = (rep - 1) % providers.length;
  const order = [...providers.slice(k), ...providers.slice(0, k)];
  for (const scenario of scenarios) for (const provider of order) {
    if (done.has(`${provider}|${scenario}|${rep}`)) continue;
    const [name, side] = provider.split("@");
    const r = spawnSync(process.execPath, [once, scenario, name, "--label", label, "--rep", String(rep), "--out", out, ...(side ? ["--prefetch", side] : [])], { stdio: "inherit", env: process.env });
    if (r.status === 2) process.exit(2);
  }
}

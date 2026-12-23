#!/usr/bin/env node
// The user-facing "how long does CNY 10 / US$1 last" rows, from a summary.js output.
// node bench/cost/table.js --in runs-summary.json [--label after]
// Own-key rows name the vendor model; hosted rows name only the Mars model (pricing copy rule).
// A model under PASS_FLOOR success gets no time figure: a cheap run that does not finish is not cheap.
import { readFileSync } from "node:fs";
import { USD_CNY, CNY_PER_CREDIT, CREDITS_PER_PLAN_USD, HOSTED } from "./prices.js";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const rows = JSON.parse(readFileSync(arg("in"), "utf8")).filter((r) => r.label === arg("label", "after"));
const PASS_FLOOR = 0.7;
const OWN = {
  "ds-flash": "DeepSeek V4.1 Flash (deepseek-flash)",
  "gem-lite": "Gemini 3.5 Flash-Lite",
  doubao: "Doubao Seed 2.1 Pro",
  "doubao-pro": "Doubao Seed 2.1 Pro",
  "doubao-turbo": "Doubao Seed 2.2 Turbo",
  "doubao-lite": "Doubao Seed 2.1 Lite",
};
const round = (x) => (x >= 10 ? Math.round(x) : Math.round(x * 10) / 10);
const range = (m) => `${round(m * 0.8)}–${round(m * 1.2)}`;

const out = [];
for (const r of rows) {
  const ok = r.success >= PASS_FLOOR;
  const pass = `${r.passes}/${r.runs}`;
  if (OWN[r.provider]) {
    const perMin = r.own_key_cny_per_min;
    out.push({ kind: "own", name: OWN[r.provider], pass, ok,
      min10: ok ? range(10 / perMin) : "—", min1: ok ? range(USD_CNY / perMin) : "—", task: r.own_key_cny_per_pass });
  } else if (HOSTED[r.provider]) {
    const cpm = r.credits_per_min;
    out.push({ kind: "hosted", name: HOSTED[r.provider].name, pass, ok, creditsPerMin: cpm,
      min10: ok ? range(10 / CNY_PER_CREDIT / cpm) : "—", min1: ok ? range(CREDITS_PER_PLAN_USD / cpm) : "—",
      creditsPerTask: r.credits_per_pass });
  }
}
console.log("| model | kind | success | min per CNY 10 | min per US$1 | per successful task |");
console.log("|---|---|---|---|---|---|");
for (const o of out) {
  const task = o.kind === "own" ? `CNY ${o.task.toFixed(2)}` : `${Math.round(o.creditsPerTask)} credits`;
  console.log(`| ${o.name} | ${o.kind} | ${o.pass} | ${o.min10} | ${o.min1} | ${task} |`);
}

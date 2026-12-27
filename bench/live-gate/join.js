// Join bench (intent.js HeldTake / JOIN_PROMPT): does showing the judge the take held before change its verdict?
// Each take is judged by the live gate's first judge (Mars-1.8 Ember, gateBrain) twice, alone and with the take
// before it as `before`, the way intent-check.js passes a held take:
//   talk    each talk take after the talk take before it (join-cases.js order)
//   split   the second part of each two-part instruction after its first part, and the first part alone
//   mixed   each instruction after a news take
// Text only, no audio and nothing executed. Prints, per group, the verdicts that flip with `before`.
//   OPENSKYDIVE_ACCOUNT_FILE=<test account.json> node bench/live-gate/join.js [--reps 1] [--out file.json]
import { readFileSync, writeFileSync } from "node:fs";
import { classifyIntent, parseVerdict } from "../../src/agent/intent.js";
import { gateBrain } from "../../src/agent/live-gate.js";
import { cloudModels, cloudName } from "../../src/account/index.js";
import { allTakes, TALK } from "./join-cases.js";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const reps = Number(arg("reps", 1));
const s = JSON.parse(readFileSync(process.env.OPENSKYDIVE_ACCOUNT_FILE, "utf8"));
const g = s.account.gateway;
const providers = cloudModels(g).map((m, i) => ({ name: cloudName(m.id, i), baseUrl: g.base_url, model: m.id, stream: true, apiKey: s.token,
  ...(m.reasoning_style && { reasoningStyle: m.reasoning_style }), ...(m.default_reasoning && { reasoningDefault: m.default_reasoning }) }));
const ember = providers.find((p) => /ember/i.test(p.model));
if (!ember) { console.error("no Ember model on this account"); process.exit(3); }

const takes = allTakes(), talk = takes.filter((t) => TALK[t.kind]), by = (k) => takes.filter((t) => t.kind === k);
const pairs = [
  ...talk.slice(1).map((t, i) => ({ group: "talk", before: talk[i], take: t, want: false })),
  ...by("split2").map((t, i) => ({ group: "split", before: by("split1")[i], take: t, want: true })),
  ...by("split1").map((t) => ({ group: "split-first", before: null, take: t, want: null })),
  ...by("instruction").map((t, i) => ({ group: "mixed", before: by("news")[i % by("news").length], take: t, want: true })),
];

const rows = [];
async function judge(p, withBefore, rep) {
  const judgeBrain = gateBrain(ember);
  let raw = null;
  const brain = { turn: async (a) => { const out = await judgeBrain.turn(a); raw = parseVerdict(out.text); return out; } };
  const t0 = Date.now();
  const v = await classifyIntent(brain, p.take.text, withBefore && p.before ? { before: p.before.text } : {}, {});
  rows.push({ group: p.group, rep, name: p.take.name, text: p.take.text, before: withBefore ? p.before?.text ?? null : null, want: p.want,
    got: v.instruction, by: v.by, joins: raw?.joins ?? null, joined: !!v.joined, reason: v.reason, ms: Date.now() - t0 });
}
const jobs = pairs.flatMap((p) => Array.from({ length: reps }, (_, r) => [() => judge(p, false, r), ...(p.before ? [() => judge(p, true, r)] : [])]).flat());
for (let i = 0; i < jobs.length; i += 3) await Promise.all(jobs.slice(i, i + 3).map((f) => f()));

const med = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor((b.length - 1) / 2)] : 0; };
const summary = {};
for (const group of ["talk", "split", "split-first", "mixed"]) {
  const r = rows.filter((x) => x.group === group), alone = r.filter((x) => !x.before), joined = r.filter((x) => x.before);
  summary[group] = {
    alone: { n: alone.length, yes: alone.filter((x) => x.got).length, ms_median: med(alone.map((x) => x.ms)) },
    with_before: { n: joined.length, yes: joined.filter((x) => x.got).length, joins: joined.filter((x) => x.joins).length, ms_median: med(joined.map((x) => x.ms)) },
    flips: joined.filter((x) => x.got !== alone.find((y) => y.name === x.name && y.rep === x.rep)?.got).map((x) => `${x.got ? "no→yes" : "yes→no"}: [${x.before}] + [${x.text}]${x.joins ? " (joins)" : ""}`),
  };
}
console.log(JSON.stringify(summary, null, 1));
if (arg("out")) writeFileSync(arg("out"), JSON.stringify({ model: ember.model, summary, rows }, null, 1));

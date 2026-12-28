// Live gate bench (src/agent/live-gate.js): each take of cases.js judged `--reps` times by
//   ember-gate     the gate: Mars-1.8 Ember, reasoning off, temperature 0, a verdict only (what this change ships)
//   flare-gate     the gate's second judge: Mars-2.0 Flare, same settings
//   flare-current  today's check behind a chat planner: Flare, reasoning off, with the rewrite (the apps' default)
// Reports misses (instructions left out), passes (talk let through), time per call (median, max) and the credits of
// every call from the server's receipts (GET /api/openskydive/me?calls=). Only classifies: nothing is executed.
//   OPENSKYDIVE_ACCOUNT_FILE=<test account.json> node bench/live-gate/judge.js [--reps 3] [--modes ember-gate,flare-current] [--out file.json]
import { readFileSync, writeFileSync } from "node:fs";
import { ChatBrain } from "../../src/agent/chat.js";
import { plannerConfig } from "../../src/agent/settings.js";
import { classifyIntent } from "../../src/agent/intent.js";
import { gateBrain } from "../../src/agent/live-gate.js";
import { cloudModels, cloudName } from "../../src/account/index.js";
import { VALID_ZH, VALID_EN, INVALID } from "./cases.js";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const reps = Number(arg("reps", 3));
const modes = arg("modes", "ember-gate,flare-gate,flare-current").split(",");
const s = JSON.parse(readFileSync(process.env.OPENSKYDIVE_ACCOUNT_FILE, "utf8"));
const g = s.account.gateway;
const providers = cloudModels(g).map((m, i) => ({ name: cloudName(m.id, i), baseUrl: g.base_url, model: m.id, stream: true, apiKey: s.token,
  ...(m.reasoning_style && { reasoningStyle: m.reasoning_style }), ...(m.default_reasoning && { reasoningDefault: m.default_reasoning }) }));
const pick = (re) => providers.find((p) => re.test(p.model));
const ember = pick(/ember/i), flare = pick(/flare/i);

function current(p) {
  const cfg = plannerConfig(p, { reasoning: "off" });
  return new ChatBrain({ ...cfg, agentExtraBody: { ...(cfg.agentExtraBody ?? cfg.extraBody ?? {}), temperature: 0 }, agentMaxTokens: 1024, timeoutMs: 10000 });
}
const MODES = {
  "ember-gate": { brain: () => gateBrain(ember), options: {} },
  "flare-gate": { brain: () => gateBrain(flare), options: {} },
  "flare-current": { brain: () => current(flare), options: { rewrite: true } },
};

const takes = [...VALID_ZH.map((t) => ({ t, want: true, lang: "zh" })), ...VALID_EN.map((t) => ({ t, want: true, lang: "en" })), ...INVALID.map((t) => ({ t, want: false, lang: "-" }))];
const rows = [];
async function one(mode, take, rep) {
  const brain = MODES[mode].brain();
  const t0 = Date.now();
  const v = await classifyIntent(brain, take.t, {}, MODES[mode].options);
  rows.push({ mode, ...take, rep, got: v.instruction, by: v.by, reason: v.reason, ms: Date.now() - t0, calls: brain.calls ?? [] });
}
const jobs = modes.flatMap((m) => takes.flatMap((k) => Array.from({ length: reps }, (_, r) => () => one(m, k, r))));
for (let i = 0; i < jobs.length; i += 3) await Promise.all(jobs.slice(i, i + 3).map((f) => f()));

// Credits from the server's receipts, 50 ids per request.
const api = new URL(g.base_url).origin;
const credit = new Map();
const ids = rows.flatMap((r) => r.calls);
for (let i = 0; i < ids.length; i += 50) {
  await new Promise((ok) => setTimeout(ok, 1500));
  const r = await fetch(`${api}/api/openskydive/me?calls=${ids.slice(i, i + 50).join(",")}`, { headers: { authorization: `Bearer ${s.token}` } }).then((x) => x.json());
  for (const c of r.calls ?? []) credit.set(c.id, c.credits ?? 0);
}

const med = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor((b.length - 1) / 2)] : 0; };
const summary = {};
for (const m of modes) {
  const r = rows.filter((x) => x.mode === m);
  const valid = r.filter((x) => x.want), invalid = r.filter((x) => !x.want);
  const cr = r.map((x) => x.calls.reduce((n, id) => n + (credit.get(id) ?? 0), 0));
  summary[m] = {
    calls: r.length, missed: valid.filter((x) => !x.got).length, valid: valid.length, passed: invalid.filter((x) => x.got).length, invalid: invalid.length,
    failed: r.filter((x) => x.by === "fallback").length, ms_median: med(r.map((x) => x.ms)), ms_max: Math.max(...r.map((x) => x.ms)),
    credits_median: med(cr), credits_max: Math.max(...cr), receipts: r.filter((x) => x.calls.some((id) => credit.has(id))).length,
    wrong: [...new Set(r.filter((x) => x.got !== x.want).map((x) => `${x.want ? "missed" : "passed"}: ${x.t} (${r.filter((y) => y.t === x.t && y.got !== y.want).length}/${reps})`))],
  };
}
console.log(JSON.stringify(summary, null, 1));
if (arg("out")) writeFileSync(arg("out"), JSON.stringify({ summary, rows }, null, 1));

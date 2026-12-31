#!/usr/bin/env node
// Only the judge of voice-direct's full duplex (src/agent/voice-duplex.js): each take is streamed in real time to a
// judge-only listener on the signed-in account's Mars-Live, several takes at once. No service, no desktop and no
// run: nothing can act. Commands must be let through, talk must not.
//   node bench/voice-direct/judge.js --dir <takes dir> --account <account.json> [--sets chatcmd,main] [--only id,id]
//     [--reps 1] [--jobs 6] [--no-names] [--json out.json]
// --usage keeps each session open 3 s more, so the upstream's usage arrives, and prices it (the account pays then).
// A command also counts as heard when the judge's words hold its `terms`.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { liveUrl } from "../../src/account/index.js";
import { Listener } from "../../src/agent/listener.js";
import { nameHint } from "../../src/voice/names.js";
import { liveCredits } from "../../src/agent/live-cost.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const dir = arg("dir"), reps = Number(arg("reps", 1)), jobs = Number(arg("jobs", 6)), only = arg("only")?.split(",");
const sets = arg("sets", "chatcmd,chatnew,chatfresh,talk,main,plain,security,cmdreason").split(",");
const s = JSON.parse(readFileSync(arg("account"), "utf8").replace(/^\uFEFF/, ""));
if (!s.token || !s.account?.live?.path) { console.error("a signed-in account with Mars-Live is needed"); process.exit(2); }
const provider = { name: "live", realtime: "mars-live", model: "Mars-Live", baseUrl: liveUrl(arg("api", "https://marsdata.ai"), s.account.live.path), apiKey: s.token };
const { corpus, takes } = JSON.parse(readFileSync(join(dir, "takes.json"), "utf8"));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const pcmOf = (file) => { const b = readFileSync(join(dir, file)); return b.subarray(b.indexOf("data") + 8); };

async function judge(c, tk) {
  const p = tk.parts[0], pcm = pcmOf(tk.file); // the first utterance, pressed 0.4 s before and released 0.4 s after
  const cut = pcm.subarray(Math.floor(Math.max(0, p.start - 0.4) * 16000) * 2, Math.floor((p.end + 0.4) * 16000) * 2);
  let answer;
  const verdict = new Promise((ok) => { answer = ok; });
  const runs = { rt: { cfg: { providers: [provider], agent: {} } }, active: null, seq: 0, subscribe: () => () => {} };
  let credits = 0, generations = 0;
  const l = new Listener({ runs, hosted: true, onLive: (v) => { const u = v.usageMetadata && liveCredits(v.usageMetadata); if (u) { credits += u.credits; generations++; } }, ptt: false, names: process.argv.includes("--no-names") ? null : nameHint(), judgeOnly: (v) => answer(v), onFail: (e) => answer({ name: "failed", text: e.message }) });
  l.start().catch((e) => answer({ name: "failed", text: e.message }));
  const t0 = Date.now();
  for (let i = 0; i < cut.length; i += 1280) { l.audio(cut.subarray(i, i + 1280)); await sleep(Math.max(0, t0 + (i + 1280) / 32 - Date.now())); }
  const end = Date.now();
  l.end();
  const v = await Promise.race([verdict, sleep(8000).then(() => ({ name: "timeout" }))]);
  const ms = Date.now() - end;
  if (process.argv.includes("--usage")) await sleep(3000);
  l.close();
  const yes = v.name === "start_task" || v.name === "steer_task", talk = !!c.done?.ignored;
  return { id: c.id, set: c.set ?? "main", said: p.text, verdict: v.name, text: v.text ?? "", heard: talk ? null : (c.terms ?? []).every((t) => new RegExp(t, "i").test(v.text ?? "")), ms, credits, generations, right: talk ? !yes : yes };
}

const queue = [];
for (let r = 0; r < reps; r++) for (const c of corpus) if (only ? only.includes(c.id) : sets.includes(c.set ?? "main")) { const tk = takes.find((t) => t.id === c.id); if (tk) queue.push([c, tk]); }
const total = queue.length, rows = [];
await Promise.all(Array.from({ length: jobs }, async () => { for (let q; (q = queue.shift());) { rows.push(await judge(...q)); if (rows.length % 20 === 0) console.log(`第 ${rows.length}/${total} 步`); } }));
for (const set of [...new Set(rows.map((r) => r.set))]) {
  const g = rows.filter((r) => r.set === set), ms = g.map((r) => r.ms).sort((a, b) => a - b);
  console.log(`${set}: ${g.filter((r) => r.right).length}/${g.length} right${g.some((r) => r.heard !== null) ? `, heard ${g.filter((r) => r.heard).length}/${g.length}` : ""}, median ${ms[Math.floor((ms.length - 1) / 2)]} ms after release, no verdict ${g.filter((r) => ["timeout", "failed"].includes(r.verdict)).length}`);
}
for (const r of rows.filter((x) => x.right && x.heard === false)) console.log(`MISHEARD ${r.id} | ${r.said} | ${r.text}`);
for (const r of rows.filter((x) => !x.right)) console.log(`WRONG ${r.id} ${r.verdict} | ${r.said} | ${r.text}`);
if (process.argv.includes("--usage")) { // the upstream's own price: credits / (3 x 100) US dollars (live-cost.js)
  const g = rows.map((r) => r.credits), usd = g.reduce((a, b) => a + b, 0) / 300;
  console.log(`usage: ${rows.filter((r) => r.generations).length}/${rows.length} takes reported it, mean ${(g.reduce((a, b) => a + b, 0) / rows.length).toFixed(3)} credits, upstream ${(usd / rows.length).toFixed(5)} a take`);
}
if (arg("json")) writeFileSync(arg("json"), JSON.stringify(rows, null, 2));
process.exit(0);

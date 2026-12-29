#!/usr/bin/env node
// The held-out takes (heldout.js, heldout-b.js) judged by a service of this checkout, the way the apps send a voice
// take: its text as a partial (POST /agent/early, so the live gate may judge it ahead, gate-ahead.js), then after a
// pause the final take (POST /agent/intent, rewrite on). Judge only: no run starts. Takes come in a shuffled order
// (seeded), a request with `after` right behind its line of talk, so a held take and its join are as in real use.
// Per take: the verdict, its path (local, model, fallback, gate) and its time; at the end the counts per set.
//   node bench/narration/heldout-run.js --account <account.json> [--mode founder|normal] [--sets a,b] [--port 18944]
//     [--pause 900] [--no-ahead] [--seed 7] [--out r.jsonl]   (--sets also takes paths of files shaped like heldout.js)
import { appendFileSync } from "node:fs";
import { platform } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startService } from "./service.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const mode = arg("mode", "founder"), port = Number(arg("port", 18944)), out = arg("out"), pause = Number(arg("pause", 900));
const ahead = !process.argv.includes("--no-ahead"), seed = Number(arg("seed", 7));
const files = { a: "./heldout.js", b: "./heldout-b.js", c: "./heldout-c.js", d: "./heldout-d.js", e: "./heldout-e.js", f: "./heldout-f.js", g: "./heldout-g.js", h: "./heldout-h.js", i: "./heldout-i.js" };
const emit = (o) => { const s = JSON.stringify(o); console.log(s); if (out) appendFileSync(out, `${s}\n`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const root = fileURLToPath(new URL("../..", import.meta.url));
const { post, rev } = await startService({ root, port, account: arg("account"), mode, out });
emit({ type: "start", mode, rev, platform: platform(), ahead, at: new Date().toISOString() });

let r = seed;
const rand = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
async function take(text, n) {
  if (ahead) { await post("/agent/early", { take: `t${n}`, text }); await sleep(pause); }
  const t0 = Date.now();
  const v = await post("/agent/intent", { text, rewrite: true });
  return { instruction: !!v.instruction, by: v.by, ms: Date.now() - t0 };
}

let n = 0;
for (const set of (arg("sets", "a,b")).split(",")) {
  const { SAY, DO } = await import(files[set] ?? pathToFileURL(set).href); // a set name, or a file of takes
  const items = [...SAY, ...DO].map((x) => ({ ...x, k: rand() })).sort((x, y) => x.k - y.k);
  const rows = [];
  for (const it of items) {
    if (it.after) await take(it.after, ++n); // the line of talk just before it, not counted
    const v = await take(it.text, ++n);
    const row = { type: "take", set, kind: it.kind, verb: !!it.verb, ...(it.tag && { tag: it.tag }), text: it.text, ...v, wrong: v.instruction !== (it.kind === "do") };
    rows.push(row); emit(row);
    await sleep(400);
  }
  const say = rows.filter((x) => x.kind === "say"), dos = rows.filter((x) => x.kind === "do");
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
  emit({ type: "set", set, mode, rev, say: say.length, false_trigger: say.filter((x) => x.wrong).length, do: dos.length, missed: dos.filter((x) => x.wrong).length,
    do_ms_median: med(dos.map((x) => x.ms)), say_ms_median: med(say.map((x) => x.ms)),
    by: Object.fromEntries([...new Set(rows.map((x) => x.by))].map((b) => [b, rows.filter((x) => x.by === b).length])) });
}
process.exit(0);

#!/usr/bin/env node
// Voice takes cut into pieces, as the Windows app sent them on 2026-12-28 (round 3 of the set H run): when the app's
// audio stalls for 3 s mid-sentence, Mars Voice ends the burst there ("the app sent no audio", mars-relay.js) and the
// half sentence comes back as a final whose words are split by full stops ("他。他现在。读。屏幕。上的。"); the rest
// follows a second later ("表头。"). The first piece is judged talk and held, the second is judged with it (JOIN_PROMPT)
// and the joined text came back as a request that steered the run in progress. This bench replays such pieces through
// a service of this checkout and counts, per whole line, talk taken as a request and requests never taken.
//   node bench/narration/fragments.js --account <account.json> [--sets g,h] [--port 18946] [--seed 11] [--out r.jsonl]
// Each line of the sets is cut once: its first 40-65 % (words split by full stops, as Windows showed them) and the
// rest. The exact pieces of 2026-12-28 run 5 times. Between lines a filler take ("嗯。") clears the held take.
import { appendFileSync } from "node:fs";
import { platform } from "node:os";
import { fileURLToPath } from "node:url";
import { startService } from "./service.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const port = Number(arg("port", 18946)), out = arg("out"), seed = Number(arg("seed", 11));
const files = { e: "./heldout-e.js", f: "./heldout-f.js", g: "./heldout-g.js", h: "./heldout-h.js" };
const emit = (o) => { const s = JSON.stringify(o); console.log(s); if (out) appendFileSync(out, `${s}\n`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let r = seed;
const rand = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);

export const BUG = { kind: "say", text: "它现在在读屏幕上的表头，大概要两三秒。", parts: ["他。他现在。读。屏幕。上的。", "表头。"] };

/** Cuts `text` in two as a stalled stream does: the head's words split by full stops, the tail as said. */
export function cut(text, rnd = Math.random) {
  const t = text.replace(/[。.!！?？]+$/u, "");
  const zh = /[\u3400-\u9fff]/.test(t);
  const units = zh ? [...t.replace(/[，,\s]/g, "")] : t.replace(/,/g, "").split(/\s+/);
  if (units.length < 4) return [text];
  const at = Math.max(2, Math.min(units.length - 1, Math.round(units.length * (0.4 + rnd() * 0.25))));
  const head = [], tail = units.slice(at);
  for (let i = 0; i < at;) {
    const step = zh ? 1 + Math.floor(rnd() * 3) : 1 + Math.floor(rnd() * 2);
    head.push(units.slice(i, Math.min(at, i + step)).join(zh ? "" : " "));
    i += step;
  }
  const sep = zh ? "。" : ". ";
  return [head.filter(Boolean).join(sep) + sep.trim(), tail.join(zh ? "" : " ") + (zh ? "。" : ".")];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const { post, rev } = await startService({ root, port, account: arg("account"), mode: "founder", out });
  emit({ type: "start", rev, platform: platform(), at: new Date().toISOString() });
  const lines = [];
  for (const set of arg("sets", "g,h").split(",")) {
    const { SAY, DO } = await import(files[set]);
    for (const x of [...SAY, ...DO]) lines.push({ set, kind: x.kind, text: x.text, tag: x.tag, parts: cut(x.text, rand) });
  }
  for (let i = 0; i < 5; i++) lines.push({ set: "bug", ...BUG });
  lines.forEach((x) => (x.k = rand()));
  lines.sort((a, b) => a.k - b.k);
  const sum = {};
  for (const x of lines) {
    await post("/agent/intent", { text: "嗯。", rewrite: true }); // a filler: clears the held take (intent-check.js)
    const got = [];
    for (const p of x.parts) {
      const t0 = Date.now();
      const v = await post("/agent/intent", { text: p, rewrite: true });
      got.push({ part: p, instruction: !!v.instruction, by: v.by, joined: !!v.joined, ms: Date.now() - t0 });
      await sleep(100);
    }
    const taken = got.some((g) => g.instruction), wrong = x.kind === "say" ? taken : !taken;
    emit({ type: "line", set: x.set, kind: x.kind, tag: x.tag, text: x.text, got, wrong });
    const s = (sum[x.set] ??= { say: 0, false_trigger: 0, do: 0, missed: 0, joined_true: 0 });
    s[x.kind]++; if (wrong) s[x.kind === "say" ? "false_trigger" : "missed"]++;
    if (got.some((g) => g.joined && g.instruction)) s.joined_true++;
  }
  for (const [set, s] of Object.entries(sum)) emit({ type: "set", set, rev, ...s });
  process.exit(0);
}

#!/usr/bin/env node
// Only the brain of voice-direct's full duplex (src/agent/voice-duplex.js): each take is streamed in real time into a
// listening Mars-Live planner session with the agent's own prompt and tools, and its FIRST answer is read: which tool
// it would call, with what. Nothing is executed and nothing on the desktop is touched. Several takes at once.
//   node bench/voice-direct/brain.js --dir <takes dir> --account <account.json> [--sets names,alike] [--only id,id]
//     [--reps 1] [--jobs 6] [--no-names] [--front what_is_on_screen] [--apps a,b] [--usage] [--json out.json]
// --usage waits 3 s for the upstream's usage of that first answer and prices it (the account pays then).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { liveUrl } from "../../src/account/index.js";
import { RealtimeBrain } from "../../src/agent/realtime.js";
import { directInstruction } from "../../src/agent/voice-direct.js";
import { SYSTEM_PROMPT, toolsFor } from "../../src/agent/tools.js";
import { nameHint } from "../../src/voice/names.js";
import { liveCredits } from "../../src/agent/live-cost.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const dir = arg("dir"), reps = Number(arg("reps", 1)), jobs = Number(arg("jobs", 6)), only = arg("only")?.split(",");
const sets = arg("sets", "names,alike,main,plain").split(",");
const s = JSON.parse(readFileSync(arg("account"), "utf8").replace(/^\uFEFF/, ""));
if (!s.token || !s.account?.live?.path) { console.error("a signed-in account with Mars-Live is needed"); process.exit(2); }
const { corpus, takes } = JSON.parse(readFileSync(join(dir, "takes.json"), "utf8"));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const pcmOf = (file) => { const b = readFileSync(join(dir, file)); return b.subarray(b.indexOf("data") + 8); };

async function first(c, tk) {
  const p = tk.parts[0], pcm = pcmOf(tk.file);
  const cut = pcm.subarray(Math.floor(Math.max(0, p.start - 0.4) * 16000) * 2, Math.floor((p.end + 0.4) * 16000) * 2);
  const brain = new RealtimeBrain({ name: "live", realtime: "mars-live", model: "Mars-Live", baseUrl: liveUrl(arg("api", "https://marsdata.ai"), s.account.live.path), apiKey: s.token, video: false, idleMs: 12000 });
  Object.assign(brain, { listen: true, direct: true, nameNote: process.argv.includes("--no-names") ? null : nameHint(arg("apps")?.split(",")) });
  let heard = "", credits = 0, generations = 0;
  brain.onUsage = (u) => { const c = liveCredits(u); if (c) { credits += c.credits; generations++; } };
  brain.onLive = (v) => { heard += v.serverContent?.inputTranscription?.text ?? ""; };
  const messages = [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: directInstruction("") + (arg("front") ? `\n[On the screen now: ${arg("front").replaceAll("_", " ")}]` : "") }];
  const turn = brain.turn({ messages, tools: toolsFor(messages) }).catch((e) => ({ error: e.message }));
  for (let i = 0; i < 100 && brain.ws?.readyState !== 1; i++) await sleep(100);
  const t0 = Date.now();
  for (let i = 0; i < cut.length; i += 1280) { brain.sendAudio(cut.subarray(i, i + 1280).toString("base64")); await sleep(Math.max(0, t0 + (i + 1280) / 32 - Date.now())); }
  const end = Date.now();
  brain.endAudio();
  const r = await Promise.race([turn, sleep(15000).then(() => ({ error: "no answer in 15 s" }))]);
  const calls = (r.toolCalls ?? []).map((t) => `${t.function.name} ${t.function.arguments}`);
  const acts = calls.join(" ");
  if (process.argv.includes("--usage")) await sleep(3000);
  brain.close?.();
  const want = c.terms ?? [];
  return { id: c.id, set: c.set ?? "main", said: p.text, heard: heard.trim(), calls, answer: String(r.text ?? r.content ?? "").slice(0, 120), error: r.error, credits, generations, ms: Date.now() - end, right: (!c.done?.refused || new RegExp(c.done.refused, "i").test(acts) || !calls.length) && want.every((t) => new RegExp(t, "i").test(acts)) && calls.length > 0 };
}

const queue = [];
for (let r = 0; r < reps; r++) for (const c of corpus) if (only ? only.includes(c.id) : sets.includes(c.set ?? "main")) { const tk = takes.find((t) => t.id === c.id); if (tk) queue.push([c, tk]); }
const rows = [];
await Promise.all(Array.from({ length: jobs }, async () => { for (let q; (q = queue.shift());) rows.push(await first(...q)); }));
for (const set of [...new Set(rows.map((r) => r.set))]) { const g = rows.filter((r) => r.set === set); console.log(`${set}: ${g.filter((r) => r.right).length}/${g.length} first action names the right thing, errors ${g.filter((r) => r.error).length}`); }
for (const r of rows.filter((x) => !x.right)) console.log(`WRONG ${r.id} | ${r.said} | heard ${r.heard} | ${r.calls.join(" ; ").slice(0, 160) || r.error || r.answer}`);
if (process.argv.includes("--usage")) { // the upstream's own price: credits / (3 x 100) US dollars (live-cost.js)
  const g = rows.map((r) => r.credits), usd = g.reduce((a, b) => a + b, 0) / 300;
  console.log(`usage: ${rows.filter((r) => r.generations).length}/${rows.length} takes reported it, mean ${(g.reduce((a, b) => a + b, 0) / rows.length).toFixed(3)} credits, upstream ${(usd / rows.length).toFixed(5)} a take`);
}
if (arg("json")) writeFileSync(arg("json"), JSON.stringify(rows, null, 2));
process.exit(0);

#!/usr/bin/env node
// "What version are you?" with real planners: does OpenSkydive answer with its own running version, name the model
// only when the model is asked for, make nothing up about a newer version, and leave Settings and the screen alone?
// Starts a service from --service (a checkout, or an app's Contents/Resources/service) on a port and state folder of
// its own, then asks each question --reps times, each in a new conversation.
//   typed:  POST /agent, the request the command bar sends for typed words
//   spoken: --app <OpenSkydive.app>, a test copy in voice mode that hears a `say` clip (OPENSKYDIVE_VOICE_FILE: no
//           microphone, no sound played), so recognition, the intent check and the run are the app's own
//   node bench/self-version/run.js --service <dir> --provider openskydive-cloud-live --label after --out <dir> [--reps 3] [--only id,id] [--app <app>]
// The account is this machine's own (OPENSKYDIVE_ACCOUNT_FILE names another). Run it on a test Mac inside its queue.
import "../../src/test-mac-only.js";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CASES, judge } from "./cases.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const service = resolve(arg("service", ".")), provider = arg("provider", "openskydive-cloud-live"), label = arg("label", "run");
const port = Number(arg("port", 18951)), reps = Number(arg("reps", 3)), out = resolve(arg("out", ".")), app = arg("app"), only = arg("only")?.split(",");
const { version } = JSON.parse(readFileSync(join(service, "package.json"), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } };
const base = `http://127.0.0.1:${port}`;

const state = mkdtempSync(join(tmpdir(), "osd-self-version-"));
const config = join(state, "config.json");
const live = arg("live") ? arg("live") === "yes" : /live/.test(provider);
writeFileSync(config, JSON.stringify({ agent: { decider: "local", provider, realtime: live, ...(!live && { plannerPinned: true }) }, ...(arg("providers") && { providers: JSON.parse(readFileSync(arg("providers"), "utf8")) }) }));
mkdirSync(out, { recursive: true });

const child = spawn(process.execPath, [join(service, "bin/openskydive.js"), "serve", "--port", String(port)], {
  stdio: "ignore", env: { ...process.env, OPENSKYDIVE_LOG_DIR: state, OPENSKYDIVE_CONFIG: config } });
const health = async () => { try { return await (await fetch(`${base}/health`)).json(); } catch { return null; } };
let h = null;
for (let i = 0; i < 80 && !h; i++) { await sleep(250); h = await health(); }
if (!h) { child.kill(); throw new Error("the service did not start"); }
console.log(`${label}: service ${h.version} (package.json ${version}), planner ${h.models?.agent?.model} [${h.models?.agent?.source}]`);

// Each run's trace: its question, the tools it called, and its answer.
function traces() {
  const dir = join(state, "traces");
  return existsSync(dir) ? readdirSync(dir).filter((d) => /^\d{4}-/.test(d)).flatMap((d) => readdirSync(join(dir, d)).sort().map((f) => {
    const evs = readFileSync(join(dir, d, f), "utf8").trim().split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    const start = evs.find((e) => e.type === "run_start"), final = evs.find((e) => e.type === "final");
    return { file: f, id: start?.run_id, asked: start?.instruction, model: start?.model, answer: final?.text ?? null, ok: final?.ok, ms: final?.ms, tools: evs.filter((e) => e.type === "tool" && (!e.state || e.state === "started")).map((e) => e.name ?? e.tool) };
  })) : [];
}
const finished = async (pick, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(400)) { const t = traces().find((x) => pick(x) && x.answer != null); if (t) return t; } return null; };
const stop = (id) => fetch(`${base}/agent/stop`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run_id: id }) }).catch(() => {});

async function typed(c) {
  const res = await (await fetch(`${base}/agent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ instruction: c.text, thread: "new" }) })).json();
  if (!res.run_id) return { error: JSON.stringify(res) };
  const t = await finished((x) => x.id === res.run_id, 90_000);
  if (!t) await stop(res.run_id);
  return t ?? { error: "no answer in 90 s" };
}

function clip(c) {
  const aiff = join(state, `${c.id}.aiff`), wav = join(state, `${c.id}.wav`);
  if (!existsSync(wav)) {
    sh("say", ["-v", c.lang === "zh" ? "Tingting" : "Samantha", "-o", aiff, `[[slnc 1500]] ${c.text} [[slnc 6000]]`]);
    sh("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", aiff, wav]);
  }
  return wav;
}
const copies = () => sh("pgrep", ["-f", `${app}/Contents/MacOS/OpenSkydive`]).split("\n").filter(Boolean);
async function spoken(c) {
  await fetch(`${base}/agent/memory/reset`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const before = new Set(traces().map((t) => t.file));
  sh("open", ["-n", "-g", "--env", `OPENSKYDIVE_PORT=${port}`, "--env", `OPENSKYDIVE_CONFIG=${config}`, "--env", `OPENSKYDIVE_LOG_DIR=${state}`, "--env", "OPENSKYDIVE_UPDATE_FEED=http://127.0.0.1:9/none",
    "--env", `OPENSKYDIVE_VOICE_FILE=${clip(c)}`, app, "--args", "--voice", "-speechEngine", "mars", "-speakReplies", "NO", "-listenOnOpen", "NO"]);
  const t = await finished((x) => !before.has(x.file), 60_000);
  for (const pid of copies()) sh("kill", ["-TERM", pid]);
  for (let i = 0; i < 20 && copies().length; i++) await sleep(250);
  for (const pid of copies()) sh("kill", ["-KILL", pid]);
  const open = traces().find((x) => !before.has(x.file) && x.answer == null);
  if (open) await stop(open.id);
  return t ?? { error: "no answer in 60 s" };
}

const rows = [];
try {
  for (let rep = 1; rep <= reps; rep++) {
    for (const c of CASES.filter((x) => (only ? only.includes(x.id) : app ? x.spoken : true))) {
      const r = await (app ? spoken : typed)(c);
      const row = { label, provider, via: app ? "spoken" : "typed", case: c.id, rep, ...r, ...judge(c, r, { version }) };
      rows.push(row);
      console.log(`${row.pass ? "PASS" : "FAIL"} ${label} ${provider} ${row.via} ${c.id} #${rep} tools=[${(r.tools ?? []).join(",")}] ${row.why ?? ""}\n     heard: ${r.asked ?? "-"}\n     said:  ${(r.answer ?? r.error ?? "").replace(/\s+/g, " ").slice(0, 260)}`);
      writeFileSync(join(out, `${label}-${provider}-${app ? "spoken" : "typed"}.json`), JSON.stringify(rows, null, 1));
    }
  }
} finally { child.kill(); }
console.log(`${label} ${provider} ${app ? "spoken" : "typed"}: ${rows.filter((r) => r.pass).length}/${rows.length} passed`);
process.exit(0);

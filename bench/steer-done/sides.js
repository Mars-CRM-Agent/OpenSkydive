#!/usr/bin/env node
// The steer bench on one test machine (README.md), macOS or Windows: for each rep, scenario and side (a checkout), its
// own service on its own port and config, one take of run.js, then the service stops. Sides alternate within a rep.
//   node bench/steer-done/sides.js <out dir> <key file> <reps> <name=checkout>... [-- scenario ids]
// Env: SD_PORT (18911), SD_CONCURRENT=1 / 0 (agent.concurrent set on / off; unset: the default, on), SD_PROVIDER (deepseek-aisa; openskydive-cloud is the hosted default, openskydive-cloud-live the live
// model), SD_NATIVE (the helper: OpenSkydive's own, which holds the grants). A hosted planner runs on a copy of
// SD_ACCOUNT (the host's account file) per take, and a take refuses to run unless /account is SD_ACCOUNT_EMAIL
// (required with a hosted planner). The live model (-live) runs with agent.realtime on.
// On Windows run it in the interactive session (a one-shot Interactive scheduled task), never from ssh (session 0).
import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync, openSync } from "node:fs";
import { join, resolve } from "node:path";
import { host } from "./host.js";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
// SD_BENCH: the bench whose scenarios and run.js a take uses (steer-done, or sched: bench/sched/README.md).
const bench = process.env.SD_BENCH ?? "steer-done";
// A take is killed this long after run.js would give up by itself (its SD_WAIT_MS), so it can still write its row and close up.
const takeMs = Number(process.env.SD_WAIT_MS ?? (bench === "sched" ? 300000 : 240000)) + 120000;
const { SCENARIOS } = await import(new URL(`../${bench}/scenarios.js`, import.meta.url));

const argv = process.argv.slice(2);
const [out, key, reps] = [resolve(argv[0]), resolve(argv[1]), Number(argv[2])];
const dash = argv.indexOf("--");
const sides = argv.slice(3, dash < 0 ? undefined : dash).map((s) => ({ name: s.split("=")[0], root: resolve(s.slice(s.indexOf("=") + 1)) }));
const ids = dash < 0 ? SCENARIOS.map((s) => s.id) : argv.slice(dash + 1);
const port = Number(process.env.SD_PORT ?? 18911), provider = process.env.SD_PROVIDER ?? "deepseek-aisa";
const win = process.platform === "win32";
const hosted = provider.startsWith("openskydive-cloud");
const account = process.env.SD_ACCOUNT ?? join(homedir(), ".local", "state", "openskydive", "account.json"), email = process.env.SD_ACCOUNT_EMAIL;
if (hosted && !email) throw new Error("a hosted planner needs SD_ACCOUNT_EMAIL, the test account the takes must run on");
const native = process.env.SD_NATIVE ?? (win ? join(process.env.LOCALAPPDATA ?? "", "Programs", "OpenSkydive", "openskydive-native.exe") : "/Applications/OpenSkydive.app/Contents/Helpers/OpenSkydiveNative.app");
const socket = process.env.SD_SOCKET ?? (win ? "\\\\.\\pipe\\openskydive-native-steerdone" : "/tmp/osd-steer-done.sock");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const health = () => fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) }).then((r) => r.json()).catch(() => null);

const keyCommand = [process.execPath, "-e", "process.stdout.write(require('fs').readFileSync(process.argv[1],'utf8').trim())", key];
const config = {
  providers: [{ name: "deepseek-aisa", baseUrl: "https://api.aisa.one/v1", model: "deepseek-v4.1-flash", contextTokens: 65536, convention: "norm1000", reasoningStyle: "deepseek", stream: true, apiKeyCommand: keyCommand }],
  agent: { decider: "local", provider, plannerPinned: true, reasoning: { "deepseek-aisa": "off" }, ...(process.env.SD_CONCURRENT === "1" && { concurrent: true }), ...(process.env.SD_CONCURRENT === "0" && { concurrent: false }), ...(provider.endsWith("-live") && { realtime: true }) },
};

mkdirSync(out, { recursive: true });
for (let rep = 1; rep <= reps; rep++) for (const id of ids) for (const side of sides) {
  const d = join(out, side.name, `${id}-${rep}`);
  rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "config.json"), JSON.stringify(config));
  const env = { ...process.env, OPENSKYDIVE_LOG_DIR: d, OPENSKYDIVE_CONFIG: join(d, "config.json"), OPENSKYDIVE_NATIVE_APP: native, OPENSKYDIVE_NATIVE_SOCKET: socket };
  // A copy per take: two processes on one account file can drop its token, and the host's own app uses that file.
  if (hosted) copyFileSync(account, join(d, "account.json"));
  // A planner with its own key: no account at all (an empty file and an account server that does not answer), so a take
  // never uses the machine's sign-in or asks the server for free credits.
  else env.OPENSKYDIVE_ACCOUNT_API = "http://127.0.0.1:9";
  env.OPENSKYDIVE_ACCOUNT_FILE = join(d, "account.json");
  const log = openSync(join(d, "serve.out"), "w");
  const svc = spawn(process.execPath, [join(side.root, "bin", "openskydive.js"), "serve", "--port", String(port)], { env, stdio: ["ignore", log, log] });
  let up = null;
  for (let i = 0; i < 80 && !up; i++) { await sleep(250); up = await health(); }
  if (!up) { console.log(`${side.name} ${id}-${rep}: service did not start`); svc.kill(); continue; }
  writeFileSync(join(d, "health.json"), JSON.stringify(up));
  const who = hosted ? await fetch(`http://127.0.0.1:${port}/account`).then((r) => r.json()).catch(() => null) : null;
  if (hosted && (who?.account?.email ?? who?.email) !== email) { console.log(`${side.name} ${id}-${rep}: refused: the account is not ${email}`); svc.kill(); await sleep(1000); continue; }
  try {
    const o = execFileSync(process.execPath, [fileURLToPath(new URL(`../${bench}/run.js`, import.meta.url)), String(port), id, join(out, `${side.name}.jsonl`), `${side.name} rep${rep}`], { encoding: "utf8", timeout: takeMs });
    process.stdout.write(o); writeFileSync(join(d, "run.out"), o);
  } catch (e) { console.log(`${side.name} ${id}-${rep}: run failed: ${e.message.split("\n")[0]}`); host.close(); }
  svc.kill();
  await sleep(1000);
}

// Where a live Mac test runs. On a Mac someone works at, a test that opens windows, moves the pointer or makes
// sound belongs on a test Mac. Such a host names its test Macs in <stateDir>/queue-route.json:
//   {"pool": ["<command that waits for a free test Mac and runs what follows with TEST_HOST=<ssh host>>", …],
//    "gui": ["<wrapper on the test Mac, called as `<gui> <log> <script>`, whose terminal holds Screen Recording>"]}
// With that file, `openskydive queue -- <command>` and every script that calls enterLiveQueue go to the pool: the
// files are copied over, the command runs there under that Mac's own live queue, and what it wrote comes back
// (test-mac-job.js). The pool queues while no test Mac is free; nothing falls back to this Mac. To run here anyway,
// give the reason: `openskydive queue --local "<why>" -- <command>` or OPENSKYDIVE_QUEUE_LOCAL="<why>".
// Without the file (everyone else, and the test Macs themselves) tests run on this Mac as before.
import { spawn, execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { constants, homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { platform } from "./platform/index.js";

export const ROUTE_FILE = "queue-route.json";
export const ROUTE_ENV = "OPENSKYDIVE_QUEUE_ROUTE"; // another route file, for tests
export const LOCAL_ENV = "OPENSKYDIVE_QUEUE_LOCAL";
const LOCAL_LOG = "queue-local.jsonl";
const JOB = fileURLToPath(new URL("./test-mac-job.js", import.meta.url));
const MAX_MB = 2048;

// The host's route, or null when it has none. A file that cannot be read as a route stops the run: taking it for
// "no route" would open the test's windows on the Mac the file protects.
export function routeOf({ env = process.env, dir, os = process.platform } = {}) {
  if (os !== "darwin") return null;
  const file = env[ROUTE_ENV] || join(dir ?? platform.stateDir(), ROUTE_FILE);
  let text;
  try { text = readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; }
  let r;
  try { r = JSON.parse(text); } catch (e) { throw new Error(`${file} is not JSON (${e.message})`); }
  const words = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && x);
  if (!words(r?.pool) || (r.gui !== undefined && !words(r.gui))) throw new Error(`${file} needs "pool": [<command>, …] and, if present, "gui": [<command>, …]`);
  return r;
}

// Why this run stays on this Mac, or null. A hint such as "1" is no reason.
export const localReason = (env = process.env) => { const s = (env[LOCAL_ENV] ?? "").trim(); return s.length >= 4 ? s : null; };

// The route this run must take, or null when it runs here; a local run on a routed host is logged with its reason.
export function testMacRoute(label, { env = process.env, dir, os, log = (m) => console.error(m) } = {}) {
  const route = routeOf({ env, dir, os });
  if (!route) return null;
  const why = localReason(env);
  if (!why) return route;
  log(`openskydive queue: running on this Mac, not a test Mac: ${why}`);
  const file = join(dir ?? platform.stateDir(), LOCAL_LOG);
  try { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), label, why, cwd: process.cwd() }) + "\n"); } catch { /* the log is a record only */ }
  return null;
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const within = (p, root) => p === root || p.startsWith(`${root}/`);
const SYSTEM = ["/bin", "/sbin", "/usr", "/System", "/Library", "/Applications", "/opt", "/dev", "/etc"];

// The folder that goes over: the git checkout around cwd, else cwd itself.
export function rootOf(cwd) {
  try { return real(execFileSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()); } catch { return real(cwd); }
}

// Absolute paths in the command and the variables passed on that would mean nothing on the test Mac: on this Mac (or in a folder on it), yet
// neither under the root nor in `send`.
export function strays(cmd, root, send) {
  const known = [root, ...send].flatMap((p) => [p, real(p)]);
  return cmd.map((a) => /^(?:--?[\w-]+=)?(\/.+)$/s.exec(a)?.[1]).filter((p) => p && p !== process.execPath && !p.includes("\n")
    && !SYSTEM.some((s) => within(p, s)) && !known.some((k) => within(p, k) || within(real(p), k))
    && (existsSync(p) || (dirname(p) !== "/" && existsSync(dirname(p)))));
}

const KEEP = /^(OPENSKYDIVE_|OSD_|FOCUS_STEAL_OK$)/;
const DROP = /^OPENSKYDIVE_QUEUE_/;

// Runs cmd on a test Mac; resolves its exit code. `send`: more files or folders it reads, or (not there yet) writes.
export async function runOnTestMac(route, cmd, { apps = [], needs = [], send = [], names = [], serve = false, cwd = process.cwd(), env = process.env, log = (m) => console.error(m) } = {}) {
  const root = rootOf(cwd);
  const sent = send.map((p) => resolve(real(cwd), p));
  const fail = (m) => { log(`openskydive queue: ${m}`); return 2; };
  if (root === "/" || root === real(homedir()) || root === real(tmpdir())) return fail(`${root} is too wide to copy to a test Mac: run from the test's own folder`);
  const vars = Object.fromEntries(Object.entries(env).filter(([k]) => (KEEP.test(k) && !DROP.test(k)) || names.includes(k)));
  const lost = [...new Set(strays([...cmd, ...Object.values(vars)], root, sent))];
  if (lost.length) return fail(`this runs on a test Mac, which does not have ${lost.join(", ")}: add ${lost.map((p) => `--send ${p}`).join(" ")}`);
  const mb = [...(existsSync(join(root, ".git")) ? [] : [root]), ...sent.filter((p) => existsSync(p))]
    .reduce((n, p) => n + Number(execFileSync("du", ["-sk", p], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\t")[0]) / 1024, 0);
  if (mb > MAX_MB) return fail(`${Math.round(mb)} MB to copy is over ${MAX_MB} MB: run from a smaller folder, or send less`);
  const dir = mkdtempSync(join(tmpdir(), "osd-test-mac-"));
  const job = join(dir, "job.json");
  writeFileSync(job, JSON.stringify({ cmd, apps, serve, root, cwd: real(cwd), send: sent, env: vars, gui: route.gui ?? null }), { mode: 0o600 });
  const label = `OpenSkydive: ${cmd.map((a) => (a === process.execPath ? "node" : a.replace(`${root}/`, ""))).join(" ").replace(/\s+/g, " ").slice(0, 100)}`;
  const args = [...route.pool.slice(1), ...needs.flatMap((n) => ["--need", n]), "--label", label, "--", process.execPath, JOB, job];
  log("openskydive queue: this opens windows or makes sound, so it runs on a test Mac; waiting for a free one");
  const child = spawn(route.pool[0], args, { stdio: "inherit", env });
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const forward = (sig) => child.kill(sig);
  for (const s of signals) process.on(s, forward);
  const code = await new Promise((ok) => {
    child.on("error", (e) => { log(`openskydive queue: ${route.pool[0]}: ${e.message}; not run (never falls back to this Mac)`); ok(127); });
    child.on("exit", (c, sig) => ok(c ?? 128 + (constants.signals[sig] ?? 0)));
  });
  for (const s of signals) process.off(s, forward);
  rmSync(dir, { recursive: true, force: true });
  return code;
}

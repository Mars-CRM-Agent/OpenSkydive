// One run on a test Mac, started by the pool once it holds one (TEST_HOST is its ssh host): node test-mac-job.js <job.json>
// (test-mac.js writes the job). Copies the files into a folder of this run's own, runs the command there under the test
// Mac's live queue, prints its output as it comes, brings back every file it wrote and removes the folder.
// Exit code: the command's own; 75 when the test Mac, not the command, failed.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CLI = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const BASE = "Library/Caches/openskydive-queue";
export const q = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;
const real = (p) => { try { return realpathSync(p); } catch { return p; } };
class HostError extends Error {}

// Replaces this Mac's paths by the test Mac's wherever they stand as whole path prefixes, the longest first.
export function rewriter(pairs) {
  const list = [...new Map(pairs.flatMap(([a, b]) => [[a, b], [real(a), b]])).entries()].sort((a, b) => b[0].length - a[0].length);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![\\w./-])(${list.map(([a]) => esc(a)).join("|")})(?![\\w.-])`, "g");
  const to = new Map(list);
  return (s) => String(s).replace(re, (m) => to.get(m));
}

// The script the test Mac runs. Its exit code goes to `exit`; `pid` lets the caller's end stop it.
export function runScript(job, R, map) {
  const env = Object.entries(job.env).map(([k, v]) => `export ${k}=${q(map(v))}`);
  const cmd = job.cmd.map((a) => q(a === process.execPath ? "node" : map(a)));
  const serve = job.serve ? ["node", q(`${R}/cli/src/test-mac-serve.js`), q(`${R}/work`), "--"] : [];
  return ["#!/bin/sh", ...env,
    `export OPENSKYDIVE_QUEUE_LOCAL='sent here by openskydive queue' PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"`,
    `cd ${q(join(`${R}/work`, relative(job.root, job.cwd)))} || { echo 1 >${q(`${R}/exit`)}; exit 1; }`,
    `node ${q(`${R}/cli/bin/openskydive.js`)} queue ${job.apps.flatMap((a) => ["--app", q(a)]).join(" ")} -- ${[...serve, ...cmd].join(" ")} >${q(`${R}/out.log`)} 2>&1 &`,
    `echo $! >${q(`${R}/pid`)}; wait $!; code=$?`,
    `echo $code >${q(`${R}/exit.tmp`)}; mv ${q(`${R}/exit.tmp`)} ${q(`${R}/exit`)}; exit $code`, ""].join("\n");
}

// Runs the script and follows its output. Our stdin is this side's life line: when it closes before the script has
// ended (cancelled, ssh gone), the command is asked to stop, and 10 s later whatever it left is killed.
export function driver(R, gui) {
  const word = (w) => (w.startsWith("~/") ? `"$HOME"/${q(w.slice(2))}` : q(w));
  const start = gui ? `${gui.map(word).join(" ")} ${q(`${R}/wrap.log`)} ${q(`${R}/run.sh`)}` : q(`${R}/run.sh`);
  return `cd ${q(R)} || exit 75
exec 3<&0
: >out.log; : >.start
tree() { for c in $(pgrep -P "$1"); do tree "$c"; done; echo "$1"; }
${start} >wrap.out 2>&1 </dev/null &
W=$!
tail -n +1 -f out.log & T=$!
( cat <&3 >/dev/null; [ -f exit ] && exit; P=$(cat pid 2>/dev/null)
  if [ -z "$P" ]; then kill $W; exit; fi
  ALL=$(tree "$P"); kill -TERM "$P"; for i in 1 2 3 4 5 6 7 8 9 10; do [ -f exit ] && break; sleep 1; done; kill -KILL $ALL ) 2>/dev/null & K=$!
while [ ! -f exit ] && kill -0 $W 2>/dev/null; do sleep 0.3; done
sleep 0.7; kill $T 2>/dev/null
if [ ! -f exit ]; then echo "openskydive queue: the test Mac did not start the command:"; cat wrap.out wrap.log 2>/dev/null; kill $K 2>/dev/null; exit 75; fi
wait $W; kill $K 2>/dev/null
exit "$(cat exit)"
`;
}

const quietTar = { ...process.env, COPYFILE_DISABLE: "1" };

export function remote(host, ssh = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]) {
  const argv = (script) => [...ssh.slice(1), host, script];
  const sh = (script, opts = {}) => {
    const r = spawnSync(ssh[0], argv(script), { encoding: "utf8", maxBuffer: 1 << 26, ...opts });
    if (r.status !== 0) throw new HostError(`${host}: ${(r.stderr || r.error?.message || `exit ${r.status}`).trim()}`);
    return r.stdout;
  };
  // One tar into another over ssh; `list` holds the names to send, NUL-separated.
  const pipe = (from, to, list) => new Promise((ok, fail) => {
    const a = spawn(from[0], from.slice(1), { stdio: [list === undefined ? "ignore" : "pipe", "pipe", "inherit"], env: quietTar });
    const b = spawn(to[0], to.slice(1), { stdio: [a.stdout, "inherit", "inherit"], env: quietTar });
    a.stdout.destroy();
    if (list !== undefined) { a.stdin.on("error", () => {}); a.stdin.end(list); }
    let left = 2, bad = null;
    const done = (who) => (c) => { if (c) bad ??= `${who} ended with ${c}`; if (--left === 0) bad ? fail(new HostError(`copying files: ${bad}`)) : ok(); };
    a.on("error", fail); b.on("error", fail);
    a.on("exit", done(from[0])); b.on("exit", done(to[0]));
  });
  const push = (dir, names, to) => pipe(["tar", "--no-xattrs", "-cf", "-", "-C", dir, "--null", "-T", "-"], [ssh[0], ...argv(`mkdir -p ${q(to)} && tar -xf - -C ${q(to)}`)], names.join("\0"));
  // Every file written since the run began; a file changed here in the meantime is newer and stays.
  const pull = async (from, dir, R) => {
    const find = `cd ${q(from)} 2>/dev/null && find . -name node_modules -prune -o -type f -newer ${q(`${R}/.start`)} -print0`;
    const names = sh(`${find} || true`).split("\0").filter(Boolean);
    if (!names.length) return [];
    mkdirSync(dir, { recursive: true });
    await pipe([ssh[0], ...argv(`cd ${q(from)} && tar --no-xattrs --null -cf - -T -`)], ["tar", "--keep-newer-files", "-xf", "-", "-C", dir], names.join("\0"));
    return names.map((n) => join(dir, n));
  };
  return { sh, push, pull, argv: (script) => [ssh[0], ...argv(script)] };
}

// What goes over from the root: in a checkout its tracked and untracked files without the ignored ones, else everything.
export function filesOf(root) {
  const r = spawnSync("git", ["-C", root, "ls-files", "-z", "-co", "--exclude-standard"], { encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0 || real(root) !== root || !existsSync(join(root, ".git"))) return ["."];
  return [...new Set(r.stdout.split("\0"))].filter((f) => f && lstatSync(join(root, f), { throwIfNoEntry: false }));
}

// Folders under the root that the command names and git does not send (an empty or ignored output folder).
export const foldersOf = ({ cmd, cwd, root }) => [...new Set(cmd.filter((a) => a.length < 1024).map((a) => resolve(cwd, a.replace(/^--?[\w-]+=/, "")))
  .flatMap((p) => [p, dirname(p)]).filter((p) => p.startsWith(`${root}/`) && statSync(p, { throwIfNoEntry: false })?.isDirectory()))];

export async function runJob(job, host, { ssh, log = (m) => console.error(m) } = {}) {
  const on = remote(host, ssh);
  const id = `${Date.now()}-${process.pid}`;
  let R = null, child = null, stopped = 0;
  const stop = (n) => () => { stopped ||= n; child?.stdin.end(); };
  for (const [s, n] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) process.on(s, stop(n));
  try {
    // Folders of runs whose caller was killed go after a day.
    R = on.sh(`umask 077; mkdir -p ${BASE}/${id}/send && cd ${BASE} && find . -mindepth 1 -maxdepth 1 -type d -mtime +1 -exec rm -rf {} +; cd ${id} && pwd -P`).trim();
    if (!R.endsWith(`/${BASE}/${id}`)) throw new HostError(`unexpected folder ${R}`);
    const t0 = Date.now();
    // A sent path inside the root (one git ignores, such as a built app) keeps its place there.
    const sends = job.send.map((p, i) => { const inside = p.startsWith(`${job.root}/`); return { p, inside, dir: inside ? dirname(join(`${R}/work`, relative(job.root, p))) : `${R}/send/${i}`, there: existsSync(p) }; });
    await on.push(job.root, filesOf(job.root), `${R}/work`);
    const folders = [`${R}/work`, ...foldersOf(job).map((p) => join(`${R}/work`, relative(job.root, p)))];
    on.sh(`mkdir -p ${folders.map(q).join(" ")}`);
    await on.push(CLI, ["bin", "src", "package.json"], `${R}/cli`);
    const mods = join(job.root, "node_modules");
    if (existsSync(mods) && existsSync(join(job.root, ".git"))) await on.push(real(mods), ["."], `${R}/work/node_modules`);
    for (const s of sends) s.there ? await on.push(dirname(s.p), [basename(s.p)], s.dir) : on.sh(`mkdir -p ${q(s.dir)}`);
    const map = rewriter([[job.root, `${R}/work`], ...sends.map((s) => [s.p, `${s.dir}/${basename(s.p)}`])]);
    on.sh(`umask 077; cat >${q(`${R}/run.sh`)} && chmod 700 ${q(`${R}/run.sh`)}`, { input: runScript(job, R, map) });
    log(`openskydive queue: running on ${host} (files copied in ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    if (stopped) return stopped;
    const [cmd, ...args] = on.argv(driver(R, job.gui));
    child = spawn(cmd, args, { stdio: ["pipe", "inherit", "inherit"] });
    child.stdin.on("error", () => {});
    const code = await new Promise((ok, fail) => { child.on("error", fail); child.on("exit", (c) => ok(c ?? 75)); });
    if (code === 255) throw new HostError(`${host}: the connection was lost`);
    const back = await on.pull(`${R}/work`, job.root, R);
    for (const s of sends) if (!s.inside) back.push(...await on.pull(s.dir, dirname(s.p), R));
    log(`openskydive queue: ran on ${host}, exit ${code}; ${back.length} file(s) brought back${back.length ? `: ${back.slice(0, 8).join(", ")}${back.length > 8 ? ", …" : ""}` : ""}`);
    return stopped || code;
  } catch (e) {
    log(`openskydive queue: ${e.message}`);
    return stopped || 75;
  } finally {
    if (R?.endsWith(`/${BASE}/${id}`)) try { on.sh(`rm -rf ${q(R)}`); } catch (e) { log(`openskydive queue: ${R} on ${host} was not removed (${e.message})`); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(real(process.argv[1])).href) {
  const host = process.env.TEST_HOST;
  if (!host) { console.error("openskydive queue: the pool command set no TEST_HOST"); process.exit(2); }
  process.exit(await runJob(JSON.parse(readFileSync(process.argv[2], "utf8")), host));
}

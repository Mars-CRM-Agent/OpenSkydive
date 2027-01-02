// Host-wide FIFO queue for live tests: everything that drives real apps, the real mouse, the
// approvals list or the service on 18790 (test/e2e-*.js, bench/*, `openskydive restart`). Several
// agent tabs work in this checkout at once; without the queue their runs type into the same
// Calculator, move the same pointer and restart the service under each other. Unit tests
// (`npm test`) use fakes, temp dirs and port 0, so they never queue.
//
// Protocol (any implementation that follows it shares the queue):
// - A ticket <13-digit ms>-<pid>.json ({pid, start, label, cwd, at}) orders the waiters; `start` is
//   `LC_ALL=C ps -o lstart= -p <pid>`, trimmed (on Windows the process StartTime in UTC, ISO 8601). A ticket whose process died or whose pid was reused is
//   removed by whoever sees it, so a crash never blocks the queue.
// - Tickets only order. The run itself needs holder.lock ({...ticket, ticket: <name>}), created
//   exclusively with link(2) by the head ticket only. Two processes that stamp their tickets in one
//   moment may each briefly see themselves at the head; only one of them gets the lock.
// - A dead holder's lock is moved aside with rename(2), so two reapers never both remove it.
// - A child of the holder passes straight through: OPENSKYDIVE_QUEUE_HELD holds the ticket name and
//   TEST_QUEUE_HELD (shared with the host `test-queue` tool) holds <dir>/<ticket> paths separated by
//   ':' (';' on Windows, where paths contain ':').
import { linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { platform } from "./platform/index.js";
import { idleGateSeconds, waitUntilIdle } from "./presence.js";
import { LOCAL_ENV, localReason, rootOf, runOnTestMac, testMacRoute } from "./test-mac.js";

export const QUEUE_DIR = process.env.OPENSKYDIVE_QUEUE_DIR || join(platform.stateDir(), "live-queue");
export const HELD_ENV = "OPENSKYDIVE_QUEUE_HELD";
export const SHARED_HELD_ENV = "TEST_QUEUE_HELD";
export const HOLDER = "holder.lock";
export const START_CACHE_TTL_MS = 10_000;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const short = (s) => { const one = String(s ?? "").split(/\s+/).filter(Boolean).join(" "); return one.length <= 100 ? one : `${one.slice(0, 99)}…`; };
const normStart = (s) => (typeof s === "string" ? s.trim() || null : null);
const readFile = (path) => {
  try {
    const raw = readFileSync(path, "utf8");
    return { data: JSON.parse(raw), raw };
  } catch { return null; }
};
const readJson = (path) => readFile(path)?.data ?? null;

// The process start time guards against pid reuse: a ticket is live only while the same process runs.
export function startOf(pid, opts) { return normStart(platform.processStart(pid, opts)); }
const SEP = platform.heldSeparator;

function isPidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

function alive(t, opts = {}, filePath = null, raw = null) {
  if (!t || typeof t.pid !== "number") return false;
  const { cache, seenFiles, cacheMs = START_CACHE_TTL_MS, fresh = false, getStart = startOf, now = Date.now, killCheck = isPidAlive, selfStart = null } = opts;
  const want = normStart(t.start);
  if (selfStart && t.pid === process.pid && want === selfStart) return true;
  const key = want ? `${t.pid}\0${want}` : null;
  if (!killCheck(t.pid)) {
    if (cache && key) cache.delete(key);
    if (seenFiles && filePath) seenFiles.delete(filePath);
    return false;
  }
  if (!want) return false;
  let fileChanged = false;
  if (seenFiles && filePath && raw !== null) {
    const prev = seenFiles.get(filePath);
    if (prev !== undefined && prev !== raw) fileChanged = true;
    seenFiles.set(filePath, raw);
  }
  if (!fresh && !fileChanged && cache && cacheMs > 0) {
    const hit = cache.get(key);
    if (hit !== undefined && (now() - hit) < cacheMs) return true;
  }
  const cur = normStart(getStart(t.pid, { fresh: true }));
  if (cur === want) {
    if (cache) cache.set(key, now());
    return true;
  }
  if (cache) cache.delete(key);
  if (seenFiles && filePath) seenFiles.delete(filePath);
  return false;
}

// Live tickets in queue order; dead ones are removed on the way.
export function listQueue(dir = QUEUE_DIR, opts = {}) {
  let names;
  try { names = readdirSync(dir).filter((n) => n.endsWith(".json")).sort(); } catch { return []; }
  const out = [];
  for (const name of names) {
    if (opts.until && name > opts.until) break;
    const p = join(dir, name);
    const entry = readFile(p);
    if (!entry) continue;
    if (alive(entry.data, opts, p, entry.raw)) out.push({ ...entry.data, name });
    else try { unlinkSync(p); } catch { /* another waiter removed it */ }
  }
  return out;
}

// The live holder, or null; a dead holder's lock is reaped on the way.
export function holderOf(dir = QUEUE_DIR, opts = {}) {
  const p = join(dir, HOLDER);
  const entry = readFile(p);
  if (!entry) return null;
  const h = entry.data;
  if (alive(h, opts, p, entry.raw)) return h;
  const aside = join(dir, `.reap-${process.pid}-${Date.now()}`);
  try { renameSync(p, aside); } catch { return null; }
  const got = readJson(aside);
  // Between the read and the rename a new holder may have taken the lock: put that one back.
  if (got && (got.pid !== h.pid || normStart(got.start) !== normStart(h.start))) try { linkSync(aside, p); } catch { /* taken again */ }
  try { unlinkSync(aside); } catch { /* gone */ }
  return null;
}

export function tryHold(dir, name, ticket) {
  const tmp = join(dir, `.hold-${name}`);
  writeFileSync(tmp, JSON.stringify({ ...ticket, ticket: name }));
  try { linkSync(tmp, join(dir, HOLDER)); return true; } catch (e) { if (e.code !== "EEXIST") throw e; return false; } finally { try { unlinkSync(tmp); } catch { /* gone */ } }
}

const heldEntry = (dir, name) => `${realpathSync(dir)}/${name}`;
// The live holder when an ancestor of this process holds the queue, else null.
function heldByAncestor(dir, opts = {}) {
  const h = holderOf(dir, opts);
  if (!h) return null;
  if (process.env[HELD_ENV] === h.ticket) return h;
  try { return (process.env[SHARED_HELD_ENV] ?? "").split(SEP).includes(heldEntry(dir, h.ticket)) ? h : null; } catch { return null; }
}

// Waits until this process holds the queue; resolves a release function. Releases on exit, and
// unless `signals` is false on SIGINT/SIGTERM/SIGHUP (then re-raises the signal).
// On a host whose live tests go to a test Mac (test-mac.js), a script that calls this runs there instead, from its
// start, and this process ends with its exit code; `here` keeps work on this Mac's own service (restart) here.
// `serve`: there, the script gets a service of its own checkout.
export async function enterLiveQueue(label, { here = false, serve = false, route = testMacRoute, away = runOnTestMac, leave = process.exit, dir = QUEUE_DIR, pollMs = 500, log = (m) => console.error(m), signals = true, startCacheMs = START_CACHE_TTL_MS, getStart = startOf, now = Date.now, killCheck = isPidAlive } = {}) {
  const cache = new Map();
  const seenFiles = new Map();
  const baseOpts = { cache, seenFiles, cacheMs: startCacheMs, getStart, now, killCheck };
  const ancestor = heldByAncestor(dir, baseOpts);
  if (ancestor) {
    // Pass the hold down by name too: a script inside it re-queues itself while HELD_ENV is unset
    // (bench/cost/once.js), so a hold seen only through SHARED_HELD_ENV restarted it without end.
    const prev = process.env[HELD_ENV];
    process.env[HELD_ENV] = ancestor.ticket;
    return () => { if (prev === undefined) delete process.env[HELD_ENV]; else process.env[HELD_ENV] = prev; };
  }
  const to = here || dir !== QUEUE_DIR && route === testMacRoute ? null : route(label);
  if (to) return leave(await away(to, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], { serve }));
  mkdirSync(dir, { recursive: true });
  const myStart = normStart(getStart(process.pid));
  const checkOpts = { ...baseOpts, selfStart: myStart };
  const ticket = { pid: process.pid, start: myStart, label, cwd: process.cwd(), at: new Date().toISOString() };
  const name = `${String(Date.now()).padStart(13, "0")}-${process.pid}.json`;
  const path = join(dir, name);
  const ticketRaw = JSON.stringify(ticket);
  writeFileSync(`${path}.tmp`, ticketRaw);
  renameSync(`${path}.tmp`, path);
  if (myStart) {
    cache.set(`${process.pid}\0${myStart}`, now());
    seenFiles.set(path, ticketRaw);
  }
  const shared = process.env[SHARED_HELD_ENV];
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (readJson(join(dir, HOLDER))?.ticket === name) try { unlinkSync(join(dir, HOLDER)); } catch { /* gone */ }
    try { unlinkSync(path); } catch { /* already gone */ }
    if (process.env[HELD_ENV] === name) delete process.env[HELD_ENV];
    if (shared === undefined) delete process.env[SHARED_HELD_ENV]; else process.env[SHARED_HELD_ENV] = shared;
    process.off("exit", release);
    for (const sig of SIGNALS) process.off(sig, onSignal);
  };
  const onSignal = (sig) => { release(); process.kill(process.pid, sig); };
  process.on("exit", release);
  if (signals) for (const sig of SIGNALS) process.once(sig, onSignal);
  const t0 = Date.now();
  let shown = null;
  for (;;) {
    const q = listQueue(dir, checkOpts);
    const i = q.findIndex((t) => t.name === name);
    if (i < 0) { release(); throw new Error(`live queue ticket ${path} vanished`); }
    const h = holderOf(dir, checkOpts);
    if (i === 0 && !h) {
      // Re-verify tickets up to self and holder without cache before acquiring the lock.
      const freshOpts = { ...checkOpts, fresh: true, until: name };
      const fq = listQueue(dir, freshOpts);
      const fi = fq.findIndex((t) => t.name === name);
      if (fi < 0) { release(); throw new Error(`live queue ticket ${path} vanished`); }
      const fh = holderOf(dir, freshOpts);
      if (fi === 0 && !fh && tryHold(dir, name, ticket)) break;
    }
    const ahead = h && h.ticket !== name ? h : q[0];
    if (shown !== (ahead.ticket ?? ahead.name)) {
      shown = ahead.ticket ?? ahead.name;
      log(`openskydive queue: waiting behind "${short(ahead.label)}" (pid ${ahead.pid}, since ${ahead.at}); position ${i + 1} of ${q.length}`);
    }
    await sleep(pollMs);
  }
  if (shown) log(`openskydive queue: running "${short(label)}" after ${Math.round((Date.now() - t0) / 1000)} s`);
  process.env[HELD_ENV] = name;
  process.env[SHARED_HELD_ENV] = [shared, heldEntry(dir, name)].filter(Boolean).join(SEP);
  return release;
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

// `openskydive queue`: with no command, print the queue; with one, run it holding the queue (for a
// sequence the scripts do not queue themselves, such as `openskydive queue -- sh -c "a && b"`).
// `--app <app>` (repeatable; a bundle id or .app on macOS, an image name, .exe path or AUMID on
// Windows, keyed as `openskydive trust` keys it) approves that app for the run and starts it in the
// background once the queue is held (macOS `open -g`; on Windows the helper starts it, without
// activating it, on the run's first observe or act), and revokes the approvals this run added when
// the command exits, so a live run outside test/e2e-*.js needs no hand `trust allow` or revoke trap.
// With --app, a host whose presence gate is on (src/presence.js) waits, holding the queue, until
// nobody has used the machine for the gate's seconds before it approves or starts any app.
// On a host whose live tests go to a test Mac (test-mac.js) the command runs there. Only then these matter:
// `--need <tag>` what the test Mac must have, `--send <path>` a file outside the checkout it reads or writes,
// `--env <NAME>` a variable to pass on (OPENSKYDIVE_* and OSD_* always are), `--serve` a service of the checkout
// beside it (OPENSKYDIVE_TEST_URL). `--local "<why>"` runs it on this Mac.
export async function queueCommand(args, { route = testMacRoute, away = runOnTestMac, dir = QUEUE_DIR, approvals, launch, os = platform, idleGate = idleGateSeconds, untilIdle = waitUntilIdle } = {}) {
  const apps = [];
  let rest = args;
  const lists = { "--need": [], "--send": [], "--env": [] };
  let serve = false;
  while (rest[0]?.startsWith("--") && rest[0] !== "--") {
    const [opt, value] = rest;
    if (opt === "--serve") { serve = true; rest = rest.slice(1); continue; }
    if (!(opt === "--app" || opt === "--local" || lists[opt]) || !value || value === "--") { console.error(`openskydive queue: ${opt} ${value && value !== "--" ? "is not an option" : "needs a value"}`); return 2; }
    if (opt === "--app") try { apps.push(os.appId(value)); } catch (e) { console.error(`openskydive queue: ${e.message}`); return 2; }
    else if (opt === "--local") {
      if (!localReason({ [LOCAL_ENV]: value })) { console.error("openskydive queue: --local needs the reason it must run on this Mac"); return 2; }
      process.env[LOCAL_ENV] = value; // the command's own scripts stay here too
    } else lists[opt].push(value);
    rest = rest.slice(2);
  }
  const cmd = rest[0] === "--" ? rest.slice(1) : rest;
  if (!cmd.length) {
    if (apps.length) { console.error("openskydive queue: --app needs a command after --"); return 2; }
    const h = holderOf(dir);
    const q = listQueue(dir).filter((t) => t.name !== h?.ticket);
    if (!h && !q.length) console.log("live queue: empty");
    [...(h ? [h] : []), ...q].forEach((t, i) => console.log(`${t === h ? "running" : `waiting ${h ? i : i + 1}`}  pid ${t.pid}  since ${t.at}  ${short(t.label)}  (${t.cwd})`));
    return 0;
  }
  const to = heldByAncestor(dir) || dir !== QUEUE_DIR && route === testMacRoute ? null : route(cmd.join(" "));
  if (to) return away(to, cmd, { apps, needs: lists["--need"], send: lists["--send"], names: lists["--env"], serve });
  if (serve) cmd.unshift(process.execPath, fileURLToPath(new URL("./test-mac-serve.js", import.meta.url)), rootOf(process.cwd()), "--");
  const { spawn, execFileSync } = await import("node:child_process");
  // The wrapper outlives its child: signals go to the child, and the ticket goes when the child exits.
  const release = await enterLiveQueue(cmd.join(" "), { dir, signals: false, here: true });
  if (apps.length) await untilIdle(idleGate());
  const unapprove = apps.length ? await approveApps(apps, approvals, launch ?? os.startInBackground ?? ((id) => execFileSync("open", ["-g", "-b", id]))) : null;
  if (unapprove?.refused) { unapprove(); release(); return 2; }
  const child = spawn(cmd[0], cmd.slice(1), { stdio: "inherit" });
  const forward = (sig) => child.kill(sig);
  for (const sig of SIGNALS) process.on(sig, forward);
  const code = await new Promise((ok) => {
    child.on("error", (e) => { console.error(`openskydive queue: ${e.message}`); ok(127); });
    child.on("exit", (c, sig) => ok(c ?? 128 + (constants.signals[sig] ?? 0)));
  });
  unapprove?.();
  release();
  return code;
}

// Approve and start the apps of `--app`; returns the cleanup that revokes what this run added.
async function approveApps(apps, path, launch) {
  const { approve, listApproved, revoke } = await import("./executor/approvals.js");
  const before = new Set(listApproved(path));
  const added = [];
  const cleanup = () => { for (const id of added.splice(0)) try { revoke(id, path); } catch { /* best effort */ } };
  for (const id of apps) {
    if (before.has(id)) continue;
    if (!approve(id, path)) { console.error(`openskydive queue: ${id} is high-risk and is never approved`); cleanup.refused = true; return cleanup; }
    added.push(id);
  }
  const started = apps.map((id) => launch(id)).every((r) => r !== false);
  console.log(`openskydive queue: apps ${apps.join(", ")} approved and ${started ? "started" : "left for the helper to start in the background"}${added.length ? `; ${added.join(", ")} revoked on exit` : ""}`);
  return cleanup;
}

// Resident osascript workers: every AppleScript and JXA call of the service runs here instead of in
// a new `osascript` process. Each new osascript is a new WindowServer client, and starting one per
// call (window lookups, pointer moves, Excel cells, native tools) left WindowServer with hundreds of
// thousands of dead-name ports (founder 2026-12-22). A worker (worker.jxa.js) is one
// `osascript -l JavaScript` that reads requests from stdin for as long as the service lives.
//
//   osa(src, {lang: "js"|"as", argv, timeout, signal, trim}) -> Promise<stdout text>
//
// - The output is trimmed unless the call passes trim: false, which returns the script's result text
//   exactly (what osascript prints, less the one newline it appends).
// - The module's own functions use the service's pool. createPool() makes another, independent one
//   (its own workers, queue and counters): the benchmark harness reads back state through its own,
//   so a readback never waits behind, or shares a worker with, the executor under test.
//
// - Up to MAX workers run calls side by side; more calls wait in FIFO order. The first worker stays
//   for the life of the service; extra ones leave after IDLE_MS without work.
// - A call that times out or is aborted kills its worker (the only way to stop a running script);
//   the next call starts a fresh one. A worker that crashes is replaced the same way.
// - A worker is retired after RECYCLE calls, so memory a long-lived JXA context gathers is returned.
// - stdin closing ends a worker, so it never outlives the service.
// - Workers are unref'd while idle, so a short CLI (doctor, tests) exits without closing the pool.
// There is no per-call osascript fallback: if a worker cannot start, the call fails with the reason.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const WORKER = fileURLToPath(new URL("./worker.jxa.js", import.meta.url));
const OSASCRIPT = "/usr/bin/osascript";
const MAX = Math.max(1, Number(process.env.OPENSKYDIVE_OSA_WORKERS) || 4);
const IDLE_MS = 120_000;
const RECYCLE = 500;
// A cold start has its own budget: under load (a background-QoS build, a busy host) starting the worker took
// 1-5 s, which used to fail short probes (5 s) before their script ran. The caller's timeout starts once it is ready.
const START_MS = 10_000;
let startMs = START_MS;

let spawnImpl = spawn;
const pools = new Set();

// Non-ASCII goes as \u escapes, so a stdin chunk never splits a UTF-8 sequence in the worker.
const ascii = (obj) => JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

export function createPool() {
  const stats = { started: 0, calls: 0, timeouts: 0, crashes: 0, recycled: 0 };
  const workers = new Set();
  const waiting = [];
  let nextId = 1;

  function hold(w, on) {
    const f = on ? "ref" : "unref";
    w.child[f]?.();
    w.child.stdout?.[f]?.();
    w.child.stdin?.[f]?.();
    w.child.stderr?.[f]?.();
  }

  function startWorker() {
    const child = spawnImpl(OSASCRIPT, ["-l", "JavaScript", WORKER], { stdio: ["pipe", "pipe", "pipe"] });
    stats.started++;
    const w = { child, busy: null, buf: "", calls: 0, ready: false, dead: false, idle: null, first: workers.size === 0 };
    workers.add(w);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    let errText = "";
    child.stderr.on("data", (d) => { errText = (errText + d).slice(-2000); });
    child.stdout.on("data", (d) => {
      w.buf += d;
      let nl;
      while ((nl = w.buf.indexOf("\n")) >= 0) {
        const line = w.buf.slice(0, nl).trim();
        w.buf = w.buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.ready) { w.ready = true; w.onReady?.(); continue; }
        const job = w.busy;
        if (!job || msg.id !== job.id) continue;
        const out = msg.ok ? String(msg.out ?? "") : null;
        finish(w, job, msg.ok ? null : new Error(msg.err || "osascript failed"), msg.ok && job.trim ? out.trim() : out);
      }
    });
    child.stdin.on("error", () => {});
    child.on("error", (e) => kill(w, `osascript could not start: ${e.message}`));
    child.on("exit", (code, sig) => {
      if (!w.dead) stats.crashes++;
      kill(w, `osascript worker exited (${sig || code})${errText ? `: ${errText.trim()}` : ""}`);
    });
    hold(w, false);
    return w;
  }

  function kill(w, reason) {
    if (!workers.has(w)) return;
    w.dead = true;
    workers.delete(w);
    clearTimeout(w.idle);
    try { w.child.kill("SIGKILL"); } catch { /* gone */ }
    const job = w.busy;
    w.busy = null;
    if (job) settle(job, new Error(reason));
    w.onReady?.(new Error(reason));
    pump();
  }

  function settle(job, err, out) {
    clearTimeout(job.timer);
    job.signal?.removeEventListener("abort", job.onAbort);
    if (err) job.fail(err); else job.ok(out);
  }

  function finish(w, job, err, out) {
    w.busy = null;
    w.calls++;
    settle(job, err, out);
    if (w.calls >= RECYCLE) { stats.recycled++; w.dead = true; w.child.stdin.end(); workers.delete(w); }
    else idle(w);
    pump();
  }

  function idle(w) {
    hold(w, false);
    clearTimeout(w.idle);
    if (!w.first) { w.idle = setTimeout(() => { if (!w.busy) { w.dead = true; workers.delete(w); w.child.stdin.end(); } }, IDLE_MS); w.idle.unref?.(); }
  }

  function dispatch(w, job) {
    clearTimeout(w.idle);
    w.busy = job;
    hold(w, true);
    const send = (err) => {
      w.onReady = null;
      if (err) return; // kill() already failed the job
      if (job.done) return;
      clearTimeout(job.timer);
      job.timer = setTimeout(() => { stats.timeouts++; kill(w, `osascript timed out after ${job.timeout} ms`); }, job.timeout);
      w.child.stdin.write(`${ascii({ id: job.id, lang: job.lang, src: job.src, argv: job.argv })}\n`);
    };
    if (w.ready) return send();
    w.onReady = send;
    job.timer = setTimeout(() => kill(w, `osascript worker did not start within ${startMs} ms`), startMs);
  }

  function pump() {
    while (waiting.length) {
      const job = waiting[0];
      if (job.done) { waiting.shift(); continue; }
      let w = [...workers].find((x) => !x.busy && !x.dead);
      if (!w && workers.size < MAX) w = startWorker();
      if (!w) return;
      waiting.shift();
      clearTimeout(job.timer);
      dispatch(w, job);
    }
  }

  // Run one AppleScript ("as") or JXA ("js") source in a resident worker; resolves its output.
  function osa(src, { lang = "js", argv = [], timeout = 30000, signal, trim = true } = {}) {
    return new Promise((ok, fail) => {
      stats.calls++;
      const job = { id: nextId++, lang, src: String(src), argv: argv.map(String), timeout, signal, trim, done: false, timer: null };
      job.ok = (v) => { job.done = true; ok(v); };
      job.fail = (e) => { job.done = true; fail(e); };
      if (signal?.aborted) return job.fail(new Error("aborted"));
      job.onAbort = () => {
        if (job.done) return;
        const w = [...workers].find((x) => x.busy === job);
        if (w) kill(w, "aborted"); else settle(job, new Error("aborted"));
      };
      signal?.addEventListener("abort", job.onAbort, { once: true });
      waiting.push(job);
      pump();
    });
  }

  function reset() {
    for (const w of [...workers]) { w.dead = true; kill(w, "reset"); }
    waiting.length = 0;
    Object.keys(stats).forEach((k) => { stats[k] = 0; });
  }

  const pool = {
    osa,
    jxa: (src, argv = [], opts = {}) => osa(src, { ...opts, lang: "js", argv }),
    applescript: (src, opts = {}) => osa(src, { ...opts, lang: "as" }),
    stats: () => ({ ...stats, workers: workers.size, waiting: waiting.length }),
    reset,
  };
  pools.add(pool);
  return pool;
}

const service = createPool();
export const { osa, jxa, applescript } = service;

// Counters for /health and the leak benchmark: how many osascript processes this service started.
export const osaStats = service.stats;

// Tests: replace spawn, or stop every worker of every pool.
export function _setSpawn(fn) { spawnImpl = fn ?? spawn; }
export function _setStartMs(ms) { startMs = ms ?? START_MS; }
export function _reset() {
  for (const p of pools) p.reset();
  startMs = START_MS;
}

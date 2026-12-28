// The resident osascript pool (src/osa/pool.js): calls share long-lived workers instead of one
// osascript each, a timeout or abort replaces the worker, and nothing in src/ starts osascript any
// other way. The pool tests use a fake worker, so they run on every platform; the worker script
// itself is checked against the real osascript on macOS only.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { osa, jxa, applescript, osaStats, createPool, _setSpawn, _setStartMs, _reset } from "../src/osa/pool.js";

const here = dirname(fileURLToPath(import.meta.url));

// A fake worker speaking the pool's line protocol. `answer(req)` returns {out}|{err}|"hang".
function fakeSpawn(answer, { ready = true } = {}) {
  const spawned = [];
  const fn = (cmd, args) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killed = false;
    child.kill = () => { child.killed = true; setImmediate(() => child.emit("exit", null, "SIGKILL")); };
    child.ref = () => {}; child.unref = () => {};
    spawned.push({ cmd, args, child });
    let buf = "";
    child.stdin.on("data", (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const req = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
        const a = answer(req);
        if (a === "hang") continue;
        setImmediate(() => child.stdout.write(`${JSON.stringify({ id: req.id, ok: !a.err, out: a.out, err: a.err })}\n`));
      }
    });
    child.stdin.on("finish", () => setImmediate(() => child.emit("exit", 0, null)));
    if (ready) setImmediate(() => child.stdout.write('{"ready":true}\n'));
    return child;
  };
  fn.spawned = spawned;
  return fn;
}

afterEach(() => { _reset(); _setSpawn(null); });

test("many calls share one resident osascript: one process, not one per call", async () => {
  const sp = fakeSpawn((req) => ({ out: `${req.lang}:${req.argv.join(",")}` }));
  _setSpawn(sp);
  for (let i = 0; i < 25; i++) assert.equal(await jxa("function run(a) {}", [String(i)]), `js:${i}`);
  assert.equal(await applescript("return 1"), "as:");
  assert.equal(sp.spawned.length, 1);
  assert.deepEqual(sp.spawned[0].args.slice(0, 2), ["-l", "JavaScript"]);
  assert.match(sp.spawned[0].args[2], /worker\.jxa\.js$/);
  assert.equal(osaStats().started, 1);
  assert.equal(osaStats().calls, 26);
});

test("parallel calls run side by side up to the cap, the rest wait their turn", async () => {
  const sp = fakeSpawn((req) => ({ out: String(req.argv[0]) }));
  _setSpawn(sp);
  const outs = await Promise.all(Array.from({ length: 12 }, (_, i) => jxa("x", [String(i)])));
  assert.deepEqual(outs, Array.from({ length: 12 }, (_, i) => String(i)));
  assert.ok(sp.spawned.length <= 4, `spawned ${sp.spawned.length}`);
});

test("a script error rejects with its message and the worker stays", async () => {
  const sp = fakeSpawn((req) => (req.src === "bad" ? { err: "execution error: boom (-1728)" } : { out: "ok" }));
  _setSpawn(sp);
  await assert.rejects(applescript("bad"), /boom \(-1728\)/);
  assert.equal(await applescript("good"), "ok");
  assert.equal(sp.spawned.length, 1);
});

test("a timeout kills the worker and the next call gets a fresh one", async () => {
  const sp = fakeSpawn((req) => (req.src === "slow" ? "hang" : { out: "fast" }));
  _setSpawn(sp);
  await assert.rejects(jxa("slow", [], { timeout: 50 }), /timed out after 50 ms/);
  assert.equal(sp.spawned[0].child.killed, true);
  assert.equal(await jxa("quick"), "fast");
  assert.equal(sp.spawned.length, 2);
  assert.equal(osaStats().timeouts, 1);
});

test("an abort signal stops the running script by replacing its worker", async () => {
  const sp = fakeSpawn(() => "hang");
  _setSpawn(sp);
  const ac = new AbortController();
  const p = applescript("paint", { signal: ac.signal, timeout: 5000 });
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(p, /aborted/);
  assert.equal(sp.spawned[0].child.killed, true);
  await assert.rejects(applescript("x", { signal: AbortSignal.abort() }), /aborted/);
});

test("a worker that dies mid-call fails that call; the next call starts a new worker", async () => {
  let n = 0;
  const sp = fakeSpawn(() => (n++ === 0 ? "hang" : { out: "again" }));
  _setSpawn(sp);
  const p = osa("x", { timeout: 5000 });
  setTimeout(() => sp.spawned[0].child.emit("exit", 1, null), 20);
  await assert.rejects(p, /worker exited/);
  assert.equal(await osa("y"), "again");
  assert.equal(osaStats().crashes, 1);
});

test("a worker that never says ready fails the call instead of hanging", async () => {
  _setSpawn(fakeSpawn(() => ({ out: "" }), { ready: false }));
  _setStartMs(100);
  await assert.rejects(osa("x", { timeout: 30000 }), /did not start within 100 ms/);
});

test("a slow cold start does not count against the call's timeout", async () => {
  const sp = fakeSpawn(() => ({ out: "late" }), { ready: false });
  _setSpawn((...a) => { const c = sp(...a); setTimeout(() => c.stdout.write('{"ready":true}\n'), 150); return c; });
  assert.equal(await osa("x", { timeout: 50 }), "late");
});

test("non-ASCII arguments go as ASCII escapes and come back intact", async () => {
  let raw = "";
  const sp = fakeSpawn((req) => ({ out: req.argv[0] }));
  _setSpawn((...a) => { const c = sp(...a); c.stdin.on("data", (d) => { raw += d; }); return c; });
  assert.equal(await jxa("x", ["备忘录 – ✓"]), "备忘录 – ✓");
  assert.ok(/^[\x00-\x7f]*$/.test(raw), "request bytes are ASCII");
});

test("output is trimmed by default; trim: false returns the result text exactly", async () => {
  _setSpawn(fakeSpawn(() => ({ out: "  padded text \n" })));
  assert.equal(await applescript("x"), "padded text");
  assert.equal(await applescript("x", { trim: false }), "  padded text \n");
  assert.equal(await jxa("x", [], { trim: false }), "  padded text \n");
});

test("createPool() has its own workers, queue and counters, apart from the service pool", async () => {
  const sp = fakeSpawn((req) => (req.src === "slow" ? "hang" : { out: "ok" }));
  _setSpawn(sp);
  const own = createPool();
  const busy = Array.from({ length: 4 }, () => jxa("slow", [], { timeout: 5000 }).catch(() => {}));
  assert.equal(await own.jxa("fast"), "ok", "a full service pool does not hold up another pool");
  assert.equal(own.stats().calls, 1);
  assert.equal(osaStats().calls, 4);
  assert.equal(sp.spawned.length, 5);
  _reset();
  await Promise.all(busy);
});

// The benchmark harness reads back state in its own resident pool, never one osascript per readback.
test("bench/compare/osa.js runs readbacks through its own pool, not osascript processes", () => {
  const src = readFileSync(join(here, "..", "bench/compare/osa.js"), "utf8");
  assert.match(src, /createPool\(\)/);
  assert.match(src, /trim: false/);
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ""), /(execFile|spawn|exec)\s*\(/);
  // The per-call control mode lives in its own module and loads only behind OSD_BENCH_OSA=spawn.
  assert.match(src, /SPAWN_EACH = process\.env\.OSD_BENCH_OSA === "spawn"/);
  assert.match(src, /SPAWN_EACH \? await import\("\.\/osa-spawn\.js"\) : null/);
});

// Nothing in src/ may start osascript except the pool: a new osascript per call is a new
// WindowServer client, which is what leaked WindowServer ports (founder 2026-12-22).
test("src/ starts osascript only through the resident pool", () => {
  const root = join(here, "..", "src");
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  const bad = [];
  for (const file of walk(root).filter((f) => f.endsWith(".js"))) {
    const rel = relative(root, file).replaceAll("\\", "/");
    // native-tools/sh.js names osascript only for a test's own `run` (checked below).
    if (["osa/pool.js", "osa/worker.jxa.js", "agent/native-tools/sh.js"].includes(rel)) continue;
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "");
      if (/(execFile|spawn|execFileSync|spawnSync|exec|run)\s*\(\s*["'`](\/usr\/bin\/)?osascript["'`]/.test(code)) bad.push(`${rel}:${i + 1}`);
      if (/["'`]\/usr\/bin\/osascript["'`]/.test(code)) bad.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
  const sh = readFileSync(join(root, "agent/native-tools/sh.js"), "utf8");
  assert.match(sh, /run === exec \? applescript\(/);
  assert.match(sh, /run === exec \? runJxa\(/);
});

const mac = process.platform === "darwin";
test("the worker runs JXA and AppleScript the way osascript prints them (macOS)", { skip: !mac }, async () => {
  _setSpawn(null);
  assert.equal(await jxa("function run(argv) { return argv[0] + '!'; }", ["中文"]), "中文!");
  assert.equal(await jxa("const out = [1, 2]; out.join('-');"), "1-2");
  assert.equal(await jxa("const out = [3]; out.join('-');"), "3", "a const name used again by the next script");
  assert.equal(await jxa("1 + 1; undefined"), "", "no run handler left over from an earlier script");
  assert.equal(await jxa("function run() { return {a: 1}; }"), '{"a":1}');
  await assert.rejects(jxa("function run() { throw new Error('jx fail'); }"), /jx fail/);
  assert.equal(await applescript('return {"a", 1, true}'), "a, 1, true");
  assert.equal(await applescript("return missing value"), "missing value");
  await assert.rejects(applescript('error "boom" number -1728'), /execution error: boom \(-1728\)/);
  await assert.rejects(applescript("set x to (1 +"), /syntax error/);
  assert.equal(osaStats().started, 1);
});

// Issue #215: the worker never runs its run loop on its own, so NSWorkspace's app list and front app
// would keep the values of their first read. The worker runs it once before each script, and every
// JXA poll of the front app runs it before each read.
test("the worker and every front-app poll refresh NSWorkspace state first", () => {
  const root = join(here, "..", "src");
  const spin = "$.NSRunLoop.currentRunLoop.runModeBeforeDate($.NSDefaultRunLoopMode, $.NSDate.date)";
  const worker = readFileSync(join(root, "osa/worker.jxa.js"), "utf8");
  assert.ok(worker.includes(spin));
  assert.match(worker, /try \{\s*fresh\(\);\s*const out = req\.lang/);
  for (const rel of ["executor/pen.js", "executor/front-input.js", "point/paste.js"]) {
    const src = readFileSync(join(root, rel), "utf8");
    for (const m of src.matchAll(/frontmostApplication/g)) {
      const before = src.slice(Math.max(0, m.index - 200), m.index);
      assert.ok(before.includes(spin), `${rel}: frontmostApplication read without a run-loop pass`);
    }
  }
});

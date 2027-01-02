// Live tests of a routed host go to a test Mac (src/test-mac.js, test-mac-job.js). The pool and ssh are stand-ins
// here: the "test Mac" is another folder of this machine, so copying, running and bringing back are the real code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { enterLiveQueue, queueCommand } from "../src/live-queue.js";
import { LOCAL_ENV, localReason, rootOf, routeOf, runOnTestMac, strays, testMacRoute } from "../src/test-mac.js";
import { rewriter } from "../src/test-mac-job.js";

const mac = { skip: process.platform !== "darwin" && "macOS only" };
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), "osd-route-")));
const ROUTE = { pool: ["pool-cmd", "run"] };
const cli = fileURLToPath(new URL("../bin/openskydive.js", import.meta.url));
// This process's environment without npm test's own variables and any hold or reason it was started with.
const clean = () => { const e = { ...process.env, OPENSKYDIVE_QUEUE_IDLE_S: "0" }; for (const n of Object.keys(e)) if (/^(OPENSKYDIVE_(?!QUEUE_IDLE)|OSD_|TEST_QUEUE_HELD)/.test(n)) delete e[n]; return e; };
const write = (dir, v) => writeFileSync(join(dir, "queue-route.json"), typeof v === "string" ? v : JSON.stringify(v));

test("no route file: tests run on this Mac; a broken one stops the run", () => {
  const dir = scratch();
  assert.equal(routeOf({ env: {}, dir, os: "darwin" }), null);
  write(dir, ROUTE);
  assert.deepEqual(routeOf({ env: {}, dir, os: "darwin" }), ROUTE);
  assert.equal(routeOf({ env: {}, dir, os: "win32" }), null);
  for (const bad of ["{", {}, { pool: [] }, { pool: "x" }, { pool: ["x"], gui: "y" }]) {
    write(dir, bad);
    assert.throws(() => routeOf({ env: {}, dir, os: "darwin" }), /queue-route\.json/);
  }
});

test("staying on this Mac takes a written reason, which is logged", () => {
  const dir = scratch();
  write(dir, ROUTE);
  const go = (why) => testMacRoute("t", { env: { [LOCAL_ENV]: why }, dir, os: "darwin", log() {} });
  for (const none of [undefined, "", "1", "   "]) assert.deepEqual(go(none), ROUTE);
  assert.equal(go("needs the M5's display"), null);
  assert.equal(JSON.parse(readFileSync(join(dir, "queue-local.jsonl"), "utf8")).why, "needs the M5's display");
  assert.equal(localReason({ [LOCAL_ENV]: "1" }), null);
});

test("queue sends the command away with its apps, needs and files, and returns its exit code", async () => {
  const calls = [];
  const opts = { dir: scratch(), route: () => ROUTE, away: async (...a) => { calls.push(a); return 7; }, os: { appId: (x) => x } };
  const args = ["--app", "com.example.a", "--need", "audio", "--send", "/x/y", "--env", "MODEL", "--serve", "--", "false"];
  assert.equal(await queueCommand(args, opts), 7);
  assert.deepEqual(calls, [[ROUTE, ["false"], { apps: ["com.example.a"], needs: ["audio"], send: ["/x/y"], names: ["MODEL"], serve: true }]]);
  assert.equal(await queueCommand(["--local", "1", "--", "true"], opts), 2);
  assert.equal(await queueCommand(["--locl", "typo here", "--", "true"], opts), 2);
  assert.equal(calls.length, 1);
});

test("a script that queues itself leaves too; restart and a run inside the queue stay", async () => {
  const dir = scratch(), left = [], sent = [];
  const opts = { dir, pollMs: 20, log() {}, route: () => ROUTE, away: async (_r, cmd, o) => { sent.push([cmd, o]); return 4; }, leave: (c) => left.push(c) };
  await enterLiveQueue("script", { ...opts, serve: true });
  assert.deepEqual(left, [4]);
  assert.equal(sent[0][0][0], process.execPath);
  assert.ok(sent[0][0].includes(process.argv[1]));
  assert.deepEqual(sent[0][1], { serve: true });
  const release = await enterLiveQueue("restart", { ...opts, here: true });
  const inner = await enterLiveQueue("inside", opts);
  assert.equal(await queueCommand(["--", process.execPath, "-e", "process.exit(5)"], { dir, route: opts.route, away: opts.away }), 5);
  inner(); release();
  assert.equal(sent.length, 1);
});

test("paths the test Mac would not have are named before anything is queued", mac, async () => {
  const root = scratch(), other = scratch();
  assert.deepEqual(strays(["node", join(root, "a.js"), other, `--out=${other}/new.json`, "/bin/sh", "/agent", "-x"], root, []), [other, `${other}/new.json`]);
  assert.deepEqual(strays(["node", other], root, [other]), []);
  const said = [];
  assert.equal(await runOnTestMac(ROUTE, ["node", other], { cwd: root, env: clean(), log: (m) => said.push(m) }), 2);
  assert.match(said.join("\n"), new RegExp(`--send ${other}`));
});

test("paths are rewritten whole, the longest first", () => {
  const map = rewriter([["/w/repo", "/r/work"], ["/w/repo/out", "/r/send/0/out"]]);
  assert.equal(map("cd /w/repo && x --a=/w/repo/out/1.png '/w/repo/b'"), "cd /r/work && x --a=/r/send/0/out/1.png '/r/work/b'");
  assert.equal(map("/w/repository /x/w/repo /w/repo.bak"), "/w/repository /x/w/repo /w/repo.bak");
});

test("a pool that cannot start never falls back to this Mac", mac, async () => {
  const root = scratch();
  const code = await runOnTestMac({ pool: [join(root, "missing")] }, ["touch", "ran"], { cwd: root, env: clean(), log() {} });
  assert.equal(code, 127);
  assert.equal(existsSync(join(root, "ran")), false);
});

// A host with a route whose pool is a script and whose ssh runs the command in `far`, its HOME.
function host({ gui } = {}) {
  const top = scratch(), bin = join(top, "bin"), far = join(top, "far"), work = join(top, "my repo");
  for (const d of [bin, far, work]) mkdirSync(d);
  const sh = (name, text) => { writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`); chmodSync(join(bin, name), 0o755); return join(bin, name); };
  sh("ssh", `while [ "$1" = -o ]; do shift 2; done\nshift\ncd "${far}" && HOME="${far}" exec /bin/sh -c "$*"`);
  const pool = sh("pool", `echo "$@" >>"${top}/pool.log"\nwhile [ "$1" != -- ]; do shift; done\nshift\nTEST_HOST=far exec "$@"`);
  const wrap = gui ? [sh("gui", `"$2" >>"$1" 2>&1`)] : undefined;
  writeFileSync(join(top, "route.json"), JSON.stringify({ pool: [pool], ...(wrap && { gui: wrap }) }));
  const env = { ...clean(), PATH: `${bin}:${process.env.PATH}`, OPENSKYDIVE_QUEUE_ROUTE: join(top, "route.json") };
  const left = () => { const d = join(far, "Library/Caches/openskydive-queue"); return existsSync(d) ? readdirSync(d) : []; };
  return { top, far, work, env, left };
}

for (const gui of [false, true]) test(`a run copies, runs and brings back its files${gui ? " through the terminal wrapper" : ""}`, mac, () => {
  const h = host({ gui });
  execFileSync("git", ["init", "-q", h.work]);
  writeFileSync(join(h.work, ".gitignore"), "ignored.txt\nout/\nbuilt/\n");
  writeFileSync(join(h.work, "ignored.txt"), "stays");
  mkdirSync(join(h.work, "built"));
  mkdirSync(join(h.work, "empty"));
  writeFileSync(join(h.work, "built/app"), "app");
  writeFileSync(join(h.work, "it's.mjs"), `import fs from "node:fs";
    fs.mkdirSync("out", { recursive: true });
    fs.writeFileSync("out/r.json", JSON.stringify({ cwd: process.cwd(), ignored: fs.existsSync("ignored.txt"), built: fs.existsSync("built/app"), extra: fs.readFileSync(process.argv[2], "utf8"), v: process.env.OSD_X, held: !!process.env.OPENSKYDIVE_QUEUE_HELD }));
    fs.writeFileSync(process.argv[3], "shot"); fs.writeFileSync(process.argv[4], "e"); console.log("said so"); process.exit(3);`);
  const extra = join(h.top, "extra.txt"), shot = join(h.top, "shot.png");
  writeFileSync(extra, "hello");
  const r = spawnSync(process.execPath, [cli, "queue", "--send", extra, "--send", shot, "--send", "built/app", "--", process.execPath, "it's.mjs", extra, shot, "empty/e.txt"], { cwd: h.work, env: { ...h.env, OSD_X: "a 'b' $c" }, encoding: "utf8" });
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stdout, /said so/);
  const got = JSON.parse(readFileSync(join(h.work, "out/r.json"), "utf8"));
  assert.ok(got.cwd.startsWith(h.far), got.cwd);
  assert.deepEqual({ ...got, cwd: 0 }, { cwd: 0, ignored: false, built: true, extra: "hello", v: "a 'b' $c", held: true });
  assert.equal(readFileSync(shot, "utf8"), "shot");
  assert.equal(readFileSync(join(h.work, "empty/e.txt"), "utf8"), "e");
  assert.deepEqual(h.left(), []);
});

test("cancelling stops the command on the test Mac and removes its folder", { ...mac, timeout: 180_000 }, async () => {
  const h = host();
  const mark = join(h.top, "mark"); // a busy host takes seconds per process start, so the wait below is long
  writeFileSync(join(h.work, "long.mjs"), `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(mark)}, String(process.pid)); setInterval(() => {}, 1000);`);
  const p = spawn(process.execPath, [cli, "queue", "--", "node", "long.mjs"], { cwd: h.work, env: h.env, stdio: "ignore" });
  const ended = new Promise((ok) => p.on("exit", ok));
  for (let i = 0; i < 1800 && !existsSync(mark); i++) await new Promise((ok) => setTimeout(ok, 50));
  p.kill("SIGTERM");
  const pid = Number(readFileSync(mark, "utf8"));
  assert.equal(await ended, 143);
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
  assert.deepEqual(h.left(), []);
});

test("a script that opens windows outside the queue is refused on a routed host", mac, () => {
  const h = host();
  const run = (env) => spawnSync(process.execPath, ["--input-type=module", "-e", `import ${JSON.stringify(new URL("../src/test-mac-only.js", import.meta.url).href)}; console.log("opened");`], { env, encoding: "utf8" });
  const { NODE_TEST_CONTEXT, OSD_REAL_APP_LOG, NODE_OPTIONS, ...env } = h.env;
  const r = run(env);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /openskydive queue/);
  assert.equal(run({ ...env, OPENSKYDIVE_QUEUE_HELD: "x" }).stdout, "opened\n");
  assert.equal(run({ ...env, OPENSKYDIVE_QUEUE_ROUTE: join(h.top, "none.json") }).stdout, "opened\n");
});

test("the root is the checkout, or the folder itself outside one", mac, () => {
  const dir = scratch();
  assert.equal(rootOf(dir), dir);
  assert.equal(rootOf(fileURLToPath(new URL(".", import.meta.url))), rootOf(fileURLToPath(new URL("..", import.meta.url))));
});

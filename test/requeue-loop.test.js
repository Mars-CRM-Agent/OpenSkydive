import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HELD_ENV, SHARED_HELD_ENV, enterLiveQueue } from "../src/live-queue.js";
import { DEPTH_ENV, requeueEnv } from "../bench/compare-video/lib/requeue-guard.js";

// A bench script re-runs itself under `openskydive queue` while OPENSKYDIVE_QUEUE_HELD is unset
// (bench/cost/once.js). When the host tool held the queue and named it only in TEST_QUEUE_HELD,
// the queue passed straight through without setting that variable, so the script queued itself
// again, without end. These runs use a fake queue dir, a fake CLI and a fake bench: no app starts.
process.env.OPENSKYDIVE_QUEUE_IDLE_S = "0";
const QUEUE = new URL("../src/live-queue.js", import.meta.url).href;
const GUARD = new URL("../bench/compare-video/lib/requeue-guard.js", import.meta.url).href;

function fakes({ guard, passHold }) {
  const dir = mkdtempSync(join(tmpdir(), "osd-requeue-"));
  const cli = join(dir, "cli.mjs");
  const bench = join(dir, "bench.mjs");
  const log = join(dir, "runs.log");
  writeFileSync(log, "");
  // The fake `openskydive queue -- <cmd>`: the real queueCommand, or (passHold false) a broken
  // queue that runs the command without passing any hold down.
  writeFileSync(cli, passHold
    ? `import { queueCommand } from ${JSON.stringify(QUEUE)};
       process.exitCode = await queueCommand(process.argv.slice(3), { dir: process.env.FAKE_QUEUE_DIR });`
    : `import { spawnSync } from "node:child_process";
       const env = { ...process.env }; delete env.${HELD_ENV};
       const r = spawnSync(process.argv[4], process.argv.slice(5), { stdio: "inherit", env });
       process.exitCode = r.status ?? 1;`);
  // The fake bench: it counts its runs and re-queues itself like once.js; a level cap keeps a
  // broken build from forking without end inside the test.
  writeFileSync(bench, `import { appendFileSync } from "node:fs";
    import { spawnSync } from "node:child_process";
    ${guard ? `import { requeueEnv } from ${JSON.stringify(GUARD)};` : ""}
    appendFileSync(${JSON.stringify(log)}, "run\\n");
    const level = Number(process.env.FAKE_LEVEL || 0);
    if (level > 4) process.exit(99);
    if (!process.env.${HELD_ENV}) {
      const env = ${guard ? "requeueEnv({ FAKE_LEVEL: String(level + 1) })" : "{ ...process.env, FAKE_LEVEL: String(level + 1) }"};
      const r = spawnSync(process.execPath, [${JSON.stringify(cli)}, "queue", "--", process.execPath, ${JSON.stringify(bench)}], { stdio: "pipe", env });
      process.stderr.write(r.stderr ?? "");
      process.exit(r.status ?? 1);
    }`);
  return { dir, bench, log };
}

// Runs the fake bench as a child of a queue the host tool holds (TEST_QUEUE_HELD only).
async function underHostHold(f, env = {}) {
  const queueDir = mkdtempSync(join(tmpdir(), "osd-requeue-q-"));
  const saved = { held: process.env[HELD_ENV], shared: process.env[SHARED_HELD_ENV] };
  const release = await enterLiveQueue("test-queue --local-mirror", { dir: queueDir, pollMs: 20, log() {} });
  delete process.env[HELD_ENV]; // the host tool writes only its shared entry
  try {
    const childEnv = { ...process.env, FAKE_QUEUE_DIR: queueDir, ...env };
    delete childEnv[DEPTH_ENV];
    return spawnSync(process.execPath, [f.bench], { encoding: "utf8", env: childEnv });
  } finally {
    release();
    for (const [k, v] of [[HELD_ENV, saved.held], [SHARED_HELD_ENV, saved.shared]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

const runs = (f) => readFileSync(f.log, "utf8").split("\n").filter(Boolean).length;

test("inside a hold the host tool names, the queue passes OPENSKYDIVE_QUEUE_HELD down", async () => {
  const f = fakes({ guard: false, passHold: true });
  const r = await underHostHold(f);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(runs(f), 2, "the bench re-queued once, then ran inside the hold");
});

test("a queue that drops the hold stops at the second level", async () => {
  const f = fakes({ guard: true, passHold: false });
  const r = await underHostHold(f);
  assert.notEqual(r.status, 0);
  assert.equal(runs(f), 2, "no third run");
  assert.match(r.stderr, new RegExp(DEPTH_ENV));
});

test("requeueEnv adds one level and refuses a second", () => {
  const env = requeueEnv({ A: "1" }, { PATH: "/bin" });
  assert.deepEqual(env, { PATH: "/bin", A: "1", [DEPTH_ENV]: "1" });
  assert.throws(() => requeueEnv({}, env), /OPENSKYDIVE_QUEUE_HELD is not set/);
});

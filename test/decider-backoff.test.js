// A decider whose start-up fails (an exhausted usage limit) is not started again by every status read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { ClaudeDecider } from "../src/agent/claude-decider.js";
import { HOLD_MS, HOLD_MAX_MS, LIMIT_HOLD_MS } from "../src/agent/agent-decider.js";

const TRANSIENT = "openskydive claude: claude start-up failed: API Error: 503 overloaded";
const LIMIT = "openskydive claude: claude start-up failed: You've hit your weekly limit · resets Jan 3 at 3am (Asia/Singapore) · out of usage credits";
const LOGIN_ERR = "openskydive claude: claude start-up failed: not signed in";
const flare = { name: "openskydive-cloud", baseUrl: "https://g/v1", model: "Mars-2.0 Flare" };

function setup(line = TRANSIENT) {
  const dir = mkdtempSync(join(tmpdir(), "osd-backoff-"));
  const agent = { decider: "mcp" };
  writeFileSync(join(dir, "config.json"), JSON.stringify({ providers: [flare], agent }));
  const rt = { cfg: { file: join(dir, "config.json"), provider: flare, providers: [flare], agent, logDir: dir }, engine: { x: {} }, log() {} };
  const runs = new RunManager(rt, { planner: () => { throw new Error("no model turn expected"); } });
  const spawned = [];
  const clock = { at: 1_000_000 };
  const spawnFn = () => {
    const child = new EventEmitter();
    child.kill = () => { child.killed = true; child.emit("exit", 0); };
    child.stdin = { end() {} };
    child.stderr = new EventEmitter();
    child.stderr.setEncoding = () => {};
    spawned.push(child);
    setTimeout(() => child.stderr.emit("data", line + "\n"), 5);
    return child;
  };
  runs.claude = new ClaudeDecider({ channel: runs.channel, spawnFn, ready: async () => ({ ok: true }), now: () => clock.at });
  return { runs, d: runs.claude, spawned, clock };
}

test("status reads do not restart a failed start-up until the hold ends; the hold doubles up to its cap", async () => {
  const { runs, d, spawned, clock } = setup();
  const settings = { decider: "mcp" };
  runs.channel.delegates(settings);
  await d.starting;
  assert.equal(spawned.length, 1);
  for (let i = 0; i < 50; i++) runs.channel.delegates(settings);
  assert.equal(d.starting, null);
  assert.equal(spawned.length, 1);
  assert.match((await d.ensure({ auto: true })).error, /503 overloaded/);
  clock.at += HOLD_MS;
  await d.ensure({ auto: true });
  assert.equal(spawned.length, 2);
  clock.at += HOLD_MS;
  await d.ensure({ auto: true });
  assert.equal(spawned.length, 2, "the second hold is twice as long");
  for (let i = 0; i < 8; i++) { clock.at += HOLD_MAX_MS; await d.ensure({ auto: true }); }
  assert.equal(d.held.ms, HOLD_MAX_MS);
});

test("usage-limit and login failures hold automatic retries for LIMIT_HOLD_MS instead of every 15 min", async () => {
  for (const line of [LIMIT, LOGIN_ERR]) {
    const { d, spawned, clock } = setup(line);
    await d.ensure({ auto: true });
    assert.equal(spawned.length, 1);
    assert.equal(d.held.ms, LIMIT_HOLD_MS);
    clock.at += HOLD_MAX_MS * 4;
    await d.ensure({ auto: true });
    assert.equal(spawned.length, 1, "still held past an hour of status reads");
    clock.at += LIMIT_HOLD_MS;
    await d.ensure({ auto: true });
    assert.equal(spawned.length, 2, "retries once the 6 h hold expires");
  }
});

test("asking for the agent starts it at once, held or not", async () => {
  const { d, spawned } = setup();
  await d.ensure({ auto: true });
  await d.ensure();
  assert.equal(spawned.length, 2);
});

test("a failed restart with nobody waiting stops the launcher and holds", async () => {
  const { d, spawned } = setup();
  d.wanted = true;
  d.start();
  await new Promise((ok) => setTimeout(ok, 30));
  assert.equal(spawned[0].killed, true);
  assert.equal(d.running(), false);
  await d.ensure({ auto: true });
  assert.equal(spawned.length, 1);
});

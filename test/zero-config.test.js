// Signed in means no model setup (founder 2026-12-18, docs/account.md "No model setup"): a fresh state with
// only an account picks the hosted default as planner, grounds clicks on it when no local vision model
// runs, and an account without a plan is told so instead of being sent to MCP agents.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { once } from "node:events";
import { agentSettings } from "../src/agent/settings.js";
import { Account, CLOUD_PROVIDER } from "../src/account/index.js";
import { RunManager } from "../src/agent/runs.js";
import { modelStatus } from "../src/status.js";
import { Vision } from "../src/vision/index.js";
import { fakeAccountServer } from "./fake-account-server.js";

const closers = [];
after(() => { for (const c of closers) c(); });

// A fresh install: the built-in default provider (a local model that is not running) and nothing else.
const LOCAL = { name: "local-qwen4", baseUrl: "http://127.0.0.1:1/v1", model: "qwen4", convention: "norm1000" };

async function signedIn({ plan = "trial", agent = {}, local = LOCAL } = {}) {
  const LOCAL = local;
  const fake = await fakeAccountServer({ plan }).start();
  closers.push(() => fake.close());
  const dir = mkdtempSync(join(tmpdir(), "osd-zero-"));
  const file = join(dir, "config.json");
  writeFileSync(file, JSON.stringify({ providers: [LOCAL], agent }));
  const cfg = { file, account: { api: fake.base, file: join(dir, "account.json") }, provider: { ...LOCAL }, providers: [{ ...LOCAL }], agent, logDir: dir };
  const account = new Account({ cfg, port: 18790, deps: { playbookDir: join(dir, "playbooks") } });
  const { url } = account.login();
  const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location"));
  await account.callback(back.searchParams);
  const rt = { cfg, account, log() {}, engine: { x: {} } };
  return { rt, account, runs: new RunManager(rt) };
}

test("a fresh signed-in state plans on the hosted default with no model config", async () => {
  const { rt, runs } = await signedIn();
  assert.equal(runs.plannerName(), CLOUD_PROVIDER);
  assert.equal(runs.plannerUsable(), true, "a hosted planner is never probed as a missing local server");
  assert.equal(runs.channel.delegates({}), false, "auto keeps the task on the built-in planner");
  assert.equal(runs.deciderInfo().provider, CLOUD_PROVIDER);
  const a = modelStatus(rt).agent; // the fake gateway is on loopback, so its kind reads local here
  assert.deepEqual([a.provider, a.model], [CLOUD_PROVIDER, "fake-vision"]);
});

test("a saved local planner pick does not override the hosted default", async () => {
  const { runs } = await signedIn({ agent: { decider: "local", provider: "local-qwen4" } });
  assert.equal(runs.plannerName({ provider: "local-qwen4" }), CLOUD_PROVIDER);
  assert.equal(runs.deciderInfo().provider, CLOUD_PROVIDER);
});

test("a pick in the model menu wins: own provider turns hosted off, a hosted model turns it back on (#48)", async () => {
  const { rt, account, runs } = await signedIn();
  assert.equal(runs.setDecider({ decider: "local", provider: "local-qwen4" }).provider, "local-qwen4");
  assert.equal(account.status().use_hosted, false);
  const hosted = rt.cfg.providers.find((p) => p.name === CLOUD_PROVIDER);
  assert.ok(hosted, "the plan adds the hosted model to the providers");
  assert.equal(runs.setDecider({ decider: "local", provider: CLOUD_PROVIDER }).provider, CLOUD_PROVIDER);
  assert.equal(account.status().use_hosted, true);
  runs.setDecider({ decider: "auto" });
  assert.equal(account.status().use_hosted, true, "a pick without a provider leaves the switch alone");
});

test("signed in without a plan: the run says so (code no_plan), not 'connect an MCP agent'", async () => {
  const { rt, account, runs } = await signedIn({ plan: null });
  assert.equal(account.hostedGap(), "no_plan");
  assert.equal(account.hostedVision(), null);
  await runs.reach.refresh(rt.cfg.providers[0]); // the start-up probe: no local model server answers
  const run = runs.start("open Calculator");
  await run.closed;
  assert.equal(run.result.code, "no_plan");
  assert.match(run.result.text, /no active plan/);
});

test("hosted off is the user's choice: no gap reported as no_plan, no hosted grounding", async () => {
  const { account } = await signedIn();
  assert.ok(account.hostedVision()?.apiKey, "the hosted default grounds while hosted is on");
  account.setUseHosted(false);
  assert.equal(account.hostedGap(), "off");
  assert.equal(account.hostedVision(), null);
});

// Issue #332: hosted off and the local planner model not running is named as such, not as a missing MCP agent.
test("hosted off with the local model down: the run says so (code hosted_off) and points to a Mars model", async () => {
  const { rt, account, runs } = await signedIn();
  runs.setDecider({ provider: "local-qwen4" }); // the user's own pick turns hosted off (#48)
  assert.equal(account.hostedGap(), "off");
  await runs.reach.refresh(rt.cfg.providers[0]); // no local model server answers
  const run = runs.start("open Calculator");
  await run.closed;
  assert.equal(run.result.code, "hosted_off");
  assert.match(run.result.text, /hosted model is off and the local model is not running.*Mars model in the Agent menu/);
  assert.equal(account.status().use_hosted, false, "the run does not turn the hosted model back on");
});

test("MCP only with no agent attached keeps the no_agent sentence, hosted off or not", async () => {
  const { rt, account, runs } = await signedIn();
  runs.setDecider({ decider: "mcp", provider: "local-qwen4" });
  assert.equal(account.hostedGap(), "off");
  await runs.reach.refresh(rt.cfg.providers[0]);
  const run = runs.start("open Calculator");
  await run.closed;
  assert.equal(run.result.code, "no_agent");
  assert.match(run.result.text, /No agent is connected/);
});

test("hosted off with the local model running: the built-in planner takes the task", async () => {
  const srv = createNetServer().listen(0, "127.0.0.1");
  await once(srv, "listening");
  closers.push(() => srv.close());
  const local = { ...LOCAL, baseUrl: `http://127.0.0.1:${srv.address().port}/v1` };
  const { rt, account, runs } = await signedIn({ local });
  runs.setDecider({ provider: "local-qwen4" });
  assert.equal(account.hostedGap(), "off");
  await runs.reach.refresh(rt.cfg.providers[0]);
  assert.equal(runs.plannerUsable(agentSettings(rt)), true);
  assert.equal(runs.channel.delegates(agentSettings(rt)), false, "no delegation, so no hosted_off or no_agent");
  assert.equal(runs.plannerName(agentSettings(rt)), "local-qwen4");
});

// A tiny PNG header (imageSize reads only the IHDR size).
function png(w, h) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(b);
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}

test("vision grounds on the fallback when the local vision model is unreachable", async () => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.headers.authorization);
    req.resume().on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"point_2d": [500, 250]}' } }] }));
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  closers.push(() => server.close());
  const hosted = { name: CLOUD_PROVIDER, baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: "m", apiKey: "osd_x", convention: "norm1000", stream: false };
  const none = new Vision(LOCAL);
  await assert.rejects(none.locate(png(200, 100), "the OK button"), /fetch failed|ECONNREFUSED/);
  const v = new Vision(LOCAL, { fallback: () => hosted });
  const r = await v.locate(png(200, 100), "the OK button");
  assert.deepEqual(r.point, [100, 25]);
  assert.equal((await v.check(png(200, 100), "Is it open?")).raw.length > 0, true);
  assert.deepEqual(seen, ["Bearer osd_x", "Bearer osd_x"]);
});

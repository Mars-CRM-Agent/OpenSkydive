// Free credits without an account (founder 2026-12-21, docs/account.md "Free credits without signing in"): a
// signed-out install gets an osa_ token worth 200 credits on the hosted default, plans on it, counts down, and once
// the server says they are spent (402 sign_in_required) the run ends with code free_used and asks for sign-in.
// A model the user set up keeps planning; signing in switches to the account's trial.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account, CLOUD_PROVIDER } from "../src/account/index.js";
import { FREE_USED_TEXT } from "../src/account/free.js";
import { DEFAULT_PROVIDER } from "../src/config.js";
import { ChatBrain } from "../src/agent/chat.js";
import { RunManager } from "../src/agent/runs.js";
import { plannerName } from "../src/agent/planner-pick.js";
import { modelStatus } from "../src/status.js";
import { fakeAccountServer } from "./fake-account-server.js";

const closers = [];
after(() => { for (const c of closers) c(); });

async function signedOut({ providers = [{ ...DEFAULT_PROVIDER }], agent = {}, freeIssue = true } = {}) {
  const fake = await fakeAccountServer({ plan: "trial", freeIssue }).start();
  closers.push(() => fake.close());
  const dir = mkdtempSync(join(tmpdir(), "osd-free-"));
  const file = join(dir, "config.json");
  writeFileSync(file, JSON.stringify({ providers, agent }));
  const cfg = { file, account: { api: fake.base, file: join(dir, "account.json") }, provider: providers[0], providers: [...providers], agent, logDir: dir };
  const account = new Account({ cfg, port: 18790, deps: { playbookDir: join(dir, "playbooks") } });
  const rt = { cfg, account, log() {}, engine: { x: {} } };
  return { fake, cfg, account, rt };
}

test("a signed-out install gets 200 free credits on the hosted default and plans on them", async () => {
  const { fake, cfg, account, rt } = await signedOut();
  await account.refresh();
  const cloud = cfg.providers.find((p) => p.name === CLOUD_PROVIDER);
  assert.ok(cloud?.apiKey?.startsWith("osa_"), "the install token is the hosted model's key");
  assert.equal(cfg.providers.filter((p) => p.name.startsWith(CLOUD_PROVIDER)).length, 1, "only the default model");
  assert.equal(plannerName(rt, {}), CLOUD_PROVIDER);
  assert.deepEqual(account.status().free_credits, { used: 0, limit: 200 });
  assert.equal(modelStatus(rt).agent.model, "Mars-2.0 Flare");
  assert.deepEqual(modelStatus(rt).agent.free_credits, { used: 0, limit: 200 });

  // Two calls count down; the third finds them spent and asks for sign-in.
  fake.state.freeCost = 100;
  const brain = () => new ChatBrain(cfg.providers.find((p) => p.name === CLOUD_PROVIDER));
  await brain().turn({ messages: [{ role: "user", content: "hi" }], tools: [] });
  await account.refresh();
  assert.deepEqual(account.status().free_credits, { used: 100, limit: 200 });
  await brain().turn({ messages: [{ role: "user", content: "hi" }], tools: [] });
  await assert.rejects(() => brain().turn({ messages: [{ role: "user", content: "hi" }], tools: [] }),
    (e) => e.code === "free_used" && e.message === FREE_USED_TEXT);
  assert.equal(fake.state.modelCalls.length, 3);

  // A run that ends free_used stops using the free credits, and the next task says the same without a model call.
  const runs = new RunManager(rt, { planner: () => ({ turn: async () => { throw Object.assign(new Error(FREE_USED_TEXT), { code: "free_used" }); } }) });
  const run = runs.start("open Calculator");
  await run.closed;
  assert.equal(run.result.code, "free_used");
  assert.equal(account.free.gateway(), null);
  assert.equal(cfg.providers.some((p) => p.name === CLOUD_PROVIDER), false);
  const plain = new RunManager(rt);
  plain.reach.mark(cfg.provider, false);
  const next = plain.start("open Calculator");
  await next.closed;
  assert.equal(next.result.code, "free_used");
  assert.equal(next.result.text, FREE_USED_TEXT);
  assert.equal(modelStatus(rt, {}, plain.channel).agent.sign_in, true);
});

test("a model the user set up keeps planning while free credits are left", async () => {
  const own = { name: "my-key", baseUrl: "https://api.example.com/v1", model: "m", apiKey: "sk-test" };
  const { account, rt } = await signedOut({ providers: [own, { ...DEFAULT_PROVIDER }] });
  await account.refresh();
  assert.equal(plannerName(rt, {}), "my-key");
  const picked = await signedOut({ agent: { provider: DEFAULT_PROVIDER.name } });
  await picked.account.refresh();
  assert.equal(plannerName(picked.rt, picked.cfg.agent), DEFAULT_PROVIDER.name, "an explicit local pick stays");
  assert.equal(plannerName(picked.rt, { provider: CLOUD_PROVIDER }), CLOUD_PROVIDER, "a hosted pick in the menu wins while credits are left");
});

test("no free credits to be had (the address hit its limit): the task asks for sign-in", async () => {
  const { account, rt, cfg } = await signedOut({ freeIssue: false });
  await account.refresh();
  assert.equal(account.status().free_credits, null);
  const runs = new RunManager(rt);
  runs.reach.mark(cfg.provider, false);
  const run = runs.start("open Calculator");
  await run.closed;
  assert.equal(run.result.code, "no_model");
});

test("signing in switches from the free credits to the account's trial and keeps the install token", async () => {
  const { account, cfg, rt } = await signedOut();
  await account.refresh();
  const install = account.free.token;
  const { url } = account.login();
  const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location"));
  await account.callback(back.searchParams);
  assert.equal(account.status().free_credits, null);
  assert.ok(cfg.providers.find((p) => p.name === CLOUD_PROVIDER).apiKey.startsWith("osd_"));
  assert.equal(plannerName(rt, {}), CLOUD_PROVIDER);
  await account.logout();
  assert.equal(account.free.token, install, "signing out does not ask for another install token");
});

// "Use the hosted model for the agent" turned on must reach the planner even after the command bar pinned
// one of the user's own models: a pinned local model that is not running left the command bar with
// "No agent is connected".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account, CLOUD_PROVIDER } from "../src/account/index.js";
import { RunManager } from "../src/agent/runs.js";
import { fakeAccountServer } from "./fake-account-server.js";

const LOCAL = { name: "local-qwen4", baseUrl: "http://127.0.0.1:9/v1", model: "qwen4" };

async function setup() {
  const fake = await fakeAccountServer({ plan: "pro" }).start();
  const dir = mkdtempSync(join(tmpdir(), "osd-hosted-"));
  const file = join(dir, "config.json");
  writeFileSync(file, JSON.stringify({ provider: LOCAL.name, providers: [LOCAL] }));
  const cfg = { file, provider: { ...LOCAL }, providers: [{ ...LOCAL }], agent: {}, logDir: dir, account: { api: fake.base, file: join(dir, "account.json") } };
  const account = new Account({ cfg, deps: { playbookDir: join(dir, "playbooks") } });
  const runs = new RunManager({ cfg, account, log() {} }, { planner: () => null });
  const signIn = async () => {
    const res = await fetch(account.login().url, { redirect: "manual" });
    await account.callback(new URL(res.headers.get("location")).searchParams);
  };
  const pinned = () => JSON.parse(readFileSync(file, "utf8")).agent?.plannerPinned;
  return { fake, account, runs, signIn, pinned };
}

test("turning the hosted model on releases a model pinned in the command bar", async () => {
  const { fake, account, runs, signIn, pinned } = await setup();
  try {
    await signIn();
    runs.setDecider({ decider: "local", provider: LOCAL.name });
    assert.equal(account.status().use_hosted, false);
    assert.equal(pinned(), true);
    account.setUseHosted(true);
    assert.equal(pinned(), undefined);
    assert.equal(runs.deciderInfo().provider, CLOUD_PROVIDER);
  } finally { fake.close(); }
});

test("a fresh sign-in releases it too", async () => {
  const { fake, runs, signIn, pinned } = await setup();
  try {
    await signIn();
    runs.setDecider({ decider: "local", provider: LOCAL.name });
    await signIn();
    assert.equal(pinned(), undefined);
    assert.equal(runs.deciderInfo().provider, CLOUD_PROVIDER);
  } finally { fake.close(); }
});

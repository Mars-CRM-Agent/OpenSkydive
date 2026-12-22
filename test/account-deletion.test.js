// Deleting from the app (src/account/deletion.js, docs/account.md): the data level and the whole-account level, through
// the service's /account/delete routes against the fake account server. A refusal keeps the sign-in.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { Account } from "../src/account/index.js";
import { Cloud } from "../src/account/cloud.js";
import { accountRoute } from "../src/account/routes.js";
import { fakeAccountServer, DELETION_CODE } from "./fake-account-server.js";

const closers = [];
after(() => { for (const c of closers) c(); });

async function setup(opts = {}) {
  const fake = await fakeAccountServer(opts).start();
  const dir = mkdtempSync(join(tmpdir(), "osd-delete-"));
  const cfg = { account: { api: fake.base, file: join(dir, "account.json") }, providers: [], logDir: dir };
  const playbooks = join(dir, "playbooks");
  const account = new Account({ cfg, port: 18790, deps: { playbookDir: playbooks } });
  const cloud = new Cloud(account, { logDir: dir, version: "test", doctor: async () => [], playbookDir: playbooks });
  const svc = createServer((req, res) => accountRoute(req, res, new URL(req.url, "http://x"), { account, cloud }));
  await new Promise((r) => svc.listen(0, "127.0.0.1", r));
  closers.push(() => fake.close(), () => svc.close());
  const base = `http://127.0.0.1:${svc.address().port}`;
  const post = async (path, body) => {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    return { status: r.status, body: await r.json() };
  };
  const { url } = account.login();
  const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location"));
  await account.callback(back.searchParams);
  mkdirSync(join(playbooks, "synced"), { recursive: true });
  writeFileSync(join(playbooks, "synced", "notes.md"), "---\ntriggers: notes\n---\nbody\n");
  return { fake, account, cloud, post, playbooks };
}

test("deleting the data signs this device out and clears synced skills", async () => {
  const { fake, account, post, playbooks } = await setup();
  fake.state.notes.push({ id: "n1", text: "x" });
  const r = await post("/account/delete", { scope: "data" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.deleted, "data");
  assert.equal(r.body.rows.memory, 1);
  assert.equal(r.body.status.signed_in, false);
  assert.equal(account.token, null);
  assert.equal(fake.state.erased, true);
  assert.equal(existsSync(join(playbooks, "synced", "notes.md")), false, "synced skills are cleared");
  assert.equal((await post("/account/delete", { scope: "data" })).status, 401, "signed out: nothing to delete");
});

test("deleting the account needs the code; a wrong one keeps the sign-in", async () => {
  const { fake, account, post } = await setup();
  const code = await post("/account/delete/code");
  assert.deepEqual(code.body, { channel: "email", target: "t***@example.com", expires_in_seconds: 60 });
  const missing = await post("/account/delete", { scope: "account" });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, "verification_required");
  const wrong = await post("/account/delete", { scope: "account", code: "000000" });
  assert.equal(wrong.body.error, "otp_expired");
  assert.ok(account.token, "a refused request keeps the sign-in");
  const ok = await post("/account/delete", { scope: "account", code: ` ${DELETION_CODE} ` });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.deleted, "account");
  assert.equal(ok.body.purge_after, "2027-01-05T00:00:00.000Z");
  assert.equal(ok.body.status.signed_in, false);
  assert.equal(fake.state.deletion.status, "scheduled");
});

test("an account without email or phone deletes without a code; a bad scope is refused", async () => {
  const { post } = await setup({ deletionChannel: "none" });
  assert.equal((await post("/account/delete", { scope: "everything" })).body.error, "invalid_scope");
  assert.deepEqual((await post("/account/delete/code")).body, { channel: "none" });
  const ok = await post("/account/delete", { scope: "account" });
  assert.equal(ok.body.deleted, "account");
});

test("no network: the deletion fails and the device stays signed in", async () => {
  const { account, post } = await setup();
  account.api.base = "http://127.0.0.1:9";
  const r = await post("/account/delete", { scope: "data" });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, "unreachable");
  assert.ok(account.token);
});

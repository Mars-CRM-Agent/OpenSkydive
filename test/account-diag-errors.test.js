// "Send Diagnostic Logs…" refusals (src/account/cloud.js uploadLogs): a stale install token is replaced once, and
// every refusal leaves with a code the apps translate (too_many_uploads, too_many_installs, payload_too_large,
// unavailable, unreachable, signed_out), whatever words or page the server or a gateway answered with.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "../src/account/index.js";
import { Cloud, uploadErrorCode } from "../src/account/cloud.js";
import { AccountApiError } from "../src/account/api.js";
import { fakeAccountServer } from "./fake-account-server.js";

const fakes = [];
after(() => { for (const f of fakes) f.close(); });

async function setup(opts = {}, api) {
  const fake = await fakeAccountServer(opts).start();
  fakes.push(fake);
  const dir = mkdtempSync(join(tmpdir(), "osd-diag-err-"));
  writeFileSync(join(dir, "openskydive.log"), "start\n");
  const cfg = { account: { api: api ?? fake.base, file: join(dir, "account.json") }, providers: [], logDir: dir };
  const account = new Account({ cfg, port: 18790, deps: { playbookDir: join(dir, "playbooks") } });
  const cloud = new Cloud(account, { logDir: dir, version: "test", doctor: async () => [], home: dir });
  return { fake, account, cloud, dir };
}

const token = (dir) => JSON.parse(readFileSync(join(dir, "install.json"), "utf8")).token;
const fails = (code) => (e) => { assert.equal(e.code, code); return true; };

test("a stale install token is replaced once and the upload goes through", async () => {
  const { fake, cloud, dir } = await setup({ anonLogs: true });
  await cloud.uploadLogs({});
  const first = token(dir);
  fake.state.installs.clear(); // the server no longer knows the token (deleted install)
  const r = await cloud.uploadLogs({});
  assert.match(r.id, /^OSL-ANON/);
  assert.notEqual(token(dir), first, "a fresh token is kept for the next upload and the free credits");
  assert.equal(fake.state.logs.length, 2);
});

test("a server that refuses a fresh install token too says to sign in, after one retry only", async () => {
  const { fake, cloud } = await setup();
  await assert.rejects(cloud.uploadLogs(), (e) => e.code === "signed_out" && /Sign in/.test(e.message));
  assert.equal(fake.state.installs.size, 2, "one token, then exactly one fresh token");
});

test("a network that has used up its new installs answers too_many_installs", async () => {
  const { cloud } = await setup({ freeIssue: false, anonLogs: true });
  await assert.rejects(cloud.uploadLogs(), fails("too_many_installs"));
});

test("upload limits, a gateway's bare 413 and a proxy's 5xx page map to codes, signed in or out", async () => {
  const cases = [
    [{ status: 429, body: { error: "too_many_uploads", message: "This install has sent 5 log uploads in the last 24 hours." } }, "too_many_uploads"],
    [{ status: 413, body: { error: "payload_too_large", message: "Logs sent without signing in are limited to 1 MB per upload." } }, "payload_too_large"],
    [{ status: 413, body: "" }, "payload_too_large"],
    [{ status: 502, body: "<html><body>502 Bad Gateway</body></html>" }, "unavailable"],
  ];
  for (const [logsError, code] of cases) {
    const { cloud } = await setup({ anonLogs: true, logsError });
    await assert.rejects(cloud.uploadLogs(), fails(code), `${logsError.status} -> ${code}`);
  }
  const { fake, account, cloud } = await setup({ logsError: { status: 413, body: "" } });
  const { url } = account.login();
  await account.callback(new URL((await fetch(url, { redirect: "manual" })).headers.get("location")).searchParams);
  await assert.rejects(cloud.uploadLogs(), fails("payload_too_large"));
  assert.equal(fake.state.installs.size, 0, "signed in, no install token is asked for");
});

test("an account server that cannot be reached answers unreachable", async () => {
  const { cloud } = await setup({}, "http://127.0.0.1:9");
  await assert.rejects(cloud.uploadLogs(), fails("unreachable"));
});

test("uploadErrorCode keeps codes it does not translate", () => {
  assert.equal(uploadErrorCode(new AccountApiError(400, "bad_request", "x")), "bad_request");
  assert.equal(uploadErrorCode(new AccountApiError(429, undefined)), "too_many_uploads");
  assert.equal(uploadErrorCode(new AccountApiError(503, "unavailable", "x")), "unavailable");
});

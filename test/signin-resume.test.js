// A sign-in link an earlier run of the service left open (src/account/signin.js resume, src/account/last-run.js):
// the app was gone when the browser came back, and the next start says how it ended.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "../src/account/index.js";
import { endOf } from "../src/account/last-run.js";
import { fakeAccountServer } from "./fake-account-server.js";

const at = (t) => Date.parse(`2026-12-31T${t}+08:00`);
const line = (t, pid, what) => `2026-12-31T${t}.1234567+08:00 [${pid}] ${what}\r`;
const START = line("20:36:35", 100, "start pid 100");
const AGAIN = line("20:39:14", 200, "start pid 200");
const LINK = at("20:36:45");

test("the crash.log of the Windows app says how the run that opened the link ended", () => {
  const end = (...lines) => endOf([START, ...lines].join("\n"), LINK);
  assert.equal(end(line("20:37:20", 100, "exit code 0 · quit requested"), AGAIN), "quit");
  assert.equal(end(line("20:37:20", 100, "unhandled"), "System.Exception: x", line("20:37:20", 100, "exit code -1 · no quit requested"), AGAIN), "crashed");
  assert.equal(end(line("20:37:20", 100, "exit code 0 · no quit requested"), AGAIN), "exited");
  assert.equal(end(AGAIN), "killed", "no exit line, and the app started again");
  assert.equal(end(), "service", "the app never ended");
});

test("an app that quit for an update says so, and whether the update installed", () => {
  const end = (why, failedAt) => endOf([START, line("20:37:20", 100, `exit code 0 · ${why}`), AGAIN].join("\n"), LINK, failedAt);
  assert.equal(end("quit for update"), "update");
  assert.equal(end("quit for update", at("20:39:14")), "update-failed");
  assert.equal(end("quit requested", at("20:39:14")), "update-failed", "a build before the new word");
  assert.equal(end("quit for update", at("20:30:00")), "update", "an earlier update's failure");
});

test("a second launch that gave way is neither the run that ended nor a new start", () => {
  const gaveWay = [line("20:36:44", 150, "start pid 150"), line("20:37:44", 150, "exit code 0 · forwarded to the running instance")];
  assert.equal(endOf([START, ...gaveWay].join("\n"), LINK), "service");
  assert.equal(endOf([START, ...gaveWay, line("20:38:00", 100, "exit code 0 · quit requested"), AGAIN].join("\n"), LINK), "quit");
});

test("a pid used again belongs to its newest start; no run at the time of the link is unknown", () => {
  const old = [line("08:00:00", 100, "start pid 100"), line("08:01:00", 100, "exit code 0 · quit requested")];
  assert.equal(endOf([...old, START, AGAIN].join("\n"), LINK), "killed");
  assert.equal(endOf(AGAIN, LINK), "unknown");
  assert.equal(endOf("", LINK), "unknown");
});

const fakes = [];
after(() => { for (const f of fakes) f.close(); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// One state folder, one server; run() starts a service on it, as after a restart.
async function machine() {
  const fake = await fakeAccountServer({}).start();
  fakes.push(fake);
  const dir = mkdtempSync(join(tmpdir(), "osd-resume-"));
  const run = ({ port = 18790, noReturnMs = 60_000, resumeMs = 50 } = {}) => {
    const lines = [];
    const account = new Account({ cfg: { account: { api: fake.base, file: join(dir, "account.json") }, providers: [] }, port, log: (l) => lines.push(l), deps: { playbookDir: join(dir, "pb"), signin: { noReturnMs, resumeMs } } });
    return { account, lines, start: () => account.signin.resume(account.links, dir) };
  };
  return { dir, run, reports: fake.state.reports };
}

test("the next start reports the link once, with how the earlier run ended", async () => {
  const m = await machine();
  const challenge = new URL(m.run().account.login().url).searchParams.get("code_challenge");
  const offset = (ms) => new Date(Date.now() + ms).toISOString().replace("Z", "0000+00:00");
  writeFileSync(join(m.dir, "crash.log"), [`${offset(-5000)} [7] start pid 7`, `${offset(5000)} [7] exit code 0 · quit requested`, `${offset(6000)} [8] start pid 8`].join("\r\n"));
  m.run({ noReturnMs: 100 }).start();
  await wait(500);
  assert.equal(m.reports.length, 1);
  const r = m.reports[0];
  assert.deepEqual([r.challenge, r.stage, r.error], [challenge, "link", "no_return"], "no_return leaves the code alive on the server");
  assert.match(r.version, /^\d+\.\d+\.\d+\+restart\.quit$/);
  assert.ok(r.version.length <= 32 && /^[A-Za-z0-9.+-]+$/.test(r.version), "the server's rule for version");
  m.run({ noReturnMs: 100 }).start();
  await wait(300);
  assert.equal(m.reports.length, 1, "a third start does not report it again");
});

test("a link that comes back after the restart, or belongs to another port, is not reported", async () => {
  const m = await machine();
  const { url } = m.run().account.login();
  m.run({ port: 18999, noReturnMs: 100 }).start();
  const next = m.run({ noReturnMs: 400 });
  next.start();
  const back = await fetch(url, { redirect: "manual" });
  const s = await next.account.callback(new URL(back.headers.get("location")).searchParams);
  assert.equal(s.signed_in, true, "the link survives the restart");
  await wait(600);
  assert.equal(m.reports.length, 0);
});

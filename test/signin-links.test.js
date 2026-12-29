// Sign-in links outlast a slow sign-up and a service restart (src/account/links.js, docs/account.md "Sign-in").
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "../src/account/index.js";
import { LINK_LIFE_MS } from "../src/account/links.js";
import { fakeAccountServer } from "./fake-account-server.js";

const MIN = 60_000;
const fake = await fakeAccountServer({}).start();
after(() => fake.close());

// `restart()` is a new service process on the same state folder.
function machine() {
  const dir = mkdtempSync(join(tmpdir(), "osd-links-"));
  const clock = { t: 1_800_000_000_000 };
  const lines = [];
  const restart = () => new Account({
    cfg: { account: { api: fake.base, file: join(dir, "account.json") }, providers: [] }, port: 18790, log: (l) => lines.push(l),
    deps: { playbookDir: join(dir, "pb"), now: () => clock.t, reach: { delaysMs: [0, 0] } },
  });
  return { dir, clock, lines, restart, file: join(dir, "sign-in.json") };
}
const approve = async (url) => new URL((await fetch(url, { redirect: "manual" })).headers.get("location")).searchParams;

test("a link approved long after it opened still signs in, also when a newer link was opened", async () => {
  const m = machine();
  const account = m.restart();
  const first = account.login().url;
  m.clock.t += 15 * MIN;
  account.login();
  m.clock.t += MIN; // the user finishes signing up in the first tab, 16 minutes after it opened
  assert.equal((await account.callback(await approve(first))).signed_in, true);
});

test("a link opened before the service restarted still signs in, and returns to where it started", async () => {
  const m = machine();
  const { url, state } = m.restart().login({ returnTo: "onboarding" });
  const again = m.restart();
  assert.equal(again.returnTarget(state), "onboarding");
  assert.equal((await again.callback(await approve(url))).signed_in, true);
});

test("a link another running service opened is found in the shared file", async () => {
  const m = machine();
  const [a, b] = [m.restart(), m.restart()];
  assert.equal((await b.callback(await approve(a.login().url))).signed_in, true);
});

test("a link works once, also across a restart", async () => {
  const m = machine();
  const account = m.restart();
  const back = await approve(account.login().url);
  await account.callback(back);
  await assert.rejects(m.restart().callback(back), { code: "bad_state" });
});

test("a link past its day is refused and dropped by the next one", async () => {
  const m = machine();
  const account = m.restart();
  const url = account.login().url;
  assert.equal(new URL(url).searchParams.get("expires_in"), String(LINK_LIFE_MS / 1000));
  m.clock.t += LINK_LIFE_MS + 1;
  await assert.rejects(account.callback(await approve(url)), { code: "bad_state" });
  account.login();
  assert.equal(account.links.size, 1);
  assert.ok(m.lines.some((l) => /sign-in link expired after 1440 min/.test(l)));
});

test("the file is private, holds the 20 newest links, and a broken one is ignored", () => {
  const m = machine();
  const account = m.restart();
  for (let i = 0; i < 25; i++) { m.clock.t += 1; account.login(); }
  const { links } = JSON.parse(readFileSync(m.file, "utf8"));
  assert.equal(Object.keys(links).length, 20);
  assert.ok(Object.values(links).every((p) => p.at > 1_800_000_000_005));
  if (process.platform !== "win32") assert.equal(statSync(m.file).mode & 0o777, 0o600);
  writeFileSync(m.file, JSON.stringify({ links: { x: null, y: { at: 1 } } }));
  assert.equal(m.restart().links.size, 0);
});

test("a folder that cannot be written keeps the link in memory", async () => {
  const m = machine();
  mkdirSync(m.file); // a folder in the file's place: every save fails
  const account = m.restart();
  const url = account.login().url;
  assert.ok(m.lines.some((l) => /sign-in links not saved/.test(l)));
  mkdirSync(join(m.dir, "x"));
  assert.equal((await account.callback(await approve(url))).signed_in, true);
});

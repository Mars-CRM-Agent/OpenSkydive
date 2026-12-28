// The tray and menu-bar diagnostics (src/account/diag.js, cloud.js): the diagnostic ID, the scrubbing every
// uploaded file goes through, the crash records added to a log upload, and the upload without an account.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "../src/account/index.js";
import { Cloud, redact } from "../src/account/cloud.js";
import { accountRoute } from "../src/account/routes.js";
import { logsCommand } from "../src/account/offline-logs.js";
import { installId, newInstallId, diagnosticId, INSTALL_ID, scrub, privateWords, crashFiles } from "../src/account/diag.js";
import { fakeAccountServer } from "./fake-account-server.js";

const fakes = [];
after(() => { for (const f of fakes) f.close(); });

async function setup(opts = {}) {
  const fake = await fakeAccountServer(opts).start();
  fakes.push(fake);
  const dir = mkdtempSync(join(tmpdir(), "osd-diag-"));
  writeFileSync(join(dir, "openskydive.log"), "start\nopened /Users/janedoe/Documents/plan.txt for jane.doe@example.com\n");
  const cfg = { account: { api: fake.base, file: join(dir, "account.json") }, providers: [], logDir: dir };
  const account = new Account({ cfg, port: 18790, deps: { playbookDir: join(dir, "playbooks") } });
  const cloud = new Cloud(account, { logDir: dir, version: "test", doctor: async () => ["executor ok"], home: dir });
  return { fake, cfg, account, cloud, dir };
}

async function signIn(account) {
  const { url } = account.login();
  const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location"));
  return account.callback(back.searchParams);
}

test("install ID: readable letters, made once and kept", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-diag-id-"));
  for (let i = 0; i < 50; i++) assert.match(newInstallId(), INSTALL_ID);
  assert.equal(newInstallId(Buffer.from([0, 1, 2, 3, 4, 5, 6, 7])), "OSD-2345-6789");
  const id = installId(dir);
  assert.equal(installId(dir), id, "the second call reads the same ID");
  assert.equal(readFileSync(join(dir, "install-id"), "utf8").trim(), id);
  writeFileSync(join(dir, "install-id"), "garbage\n");
  assert.match(installId(dir), INSTALL_ID, "a broken file gets a fresh ID");
});

test("diagnostic ID: the User ID signed in, the install ID signed out", async () => {
  const { account, cloud, dir } = await setup();
  const out = cloud.diagnosticId();
  assert.equal(out.kind, "install");
  assert.match(out.id, INSTALL_ID);
  assert.equal(out.install_id, out.id);
  await signIn(account);
  assert.deepEqual(cloud.diagnosticId(), { id: "u-test", kind: "user", install_id: out.id });
  assert.deepEqual(diagnosticId({ store: account.store, dir }), cloud.diagnosticId());
});

test("scrub removes home folders, other users' folders, emails, account and computer names", () => {
  const words = privateWords({ home: "/Users/janedoe", user: "janedoe", host: "Janes-MacBook-Pro.local" });
  const t = scrub([
    "log at /Users/janedoe/Library/Logs/x.log", "other /Users/bob/Desktop/a.png", "win C:\\Users\\Zhang San\\AppData\\Local\\x",
    "linux /home/kim/.config", "mail jane.doe+osd@example.co.uk now", "host Janes-MacBook-Pro.local and Janes-MacBook-Pro",
    "user janedoe signed", "Authorization: Bearer abcdefghijklmnopqrstuvwxyz",
  ].join("\n"), redact, words);
  assert.doesNotMatch(t, /janedoe|bob|Zhang|kim|example|Janes-MacBook/i, t);
  assert.match(t, /log at ~\/Library\/Logs\/x\.log/);
  assert.match(t, /\/Users\/<user>\/Desktop/);
  assert.match(t, /C:\\Users\\<user>\\AppData/);
  assert.match(t, /mail <email> now/);
  assert.match(t, /host <host> and <host>/);
  assert.match(t, /user <user> signed/);
  assert.match(t, /Bearer \[redacted\]/);
  const win = privateWords({ home: "C:\\Users\\ming", user: "ming", host: "DESKTOP-AB12CD" });
  assert.equal(scrub("C:\\Users\\ming\\x on DESKTOP-AB12CD", redact, win), "~\\x on <host>");
  assert.equal(scrub("c:/users/ming/x", redact, win), "~/x", "case and slash direction do not matter");
});

test("crash records: the Windows crash.log tail and the newest recent macOS crash report", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-diag-crash-"));
  const home = join(dir, "home");
  const reports = join(home, "Library", "Logs", "DiagnosticReports");
  mkdirSync(reports, { recursive: true });
  assert.deepEqual(crashFiles(dir, { os: "win32", home }), []);
  writeFileSync(join(dir, "crash.log"), "x".repeat(70 * 1024) + "\nxaml-unhandled at end\n");
  const win = crashFiles(dir, { os: "win32", home });
  assert.deepEqual(win.map((f) => f.name), ["crash.log"]);
  assert.ok(win[0].text.length <= 64 * 1024 && win[0].text.endsWith("xaml-unhandled at end\n"));
  const now = Date.now();
  const put = (name, ageDays) => { const f = join(reports, name); writeFileSync(f, name); const t = (now - ageDays * 86400_000) / 1000; utimesSync(f, t, t); };
  put("OpenSkydive-2026-12-01-old.ips", 30);
  put("OpenSkydive-2026-12-20-a.ips", 5);
  put("OpenSkydive-2026-12-23-b.ips", 2);
  put("Safari-2026-12-24.ips", 1);
  const mac = crashFiles(dir, { os: "darwin", home, now });
  assert.deepEqual(mac.map((f) => f.name), ["crash.log", "crash-report-OpenSkydive-2026-12-23-b.ips"]);
  assert.equal(mac[1].text, "OpenSkydive-2026-12-23-b.ips");
});

test("a log upload is scrubbed and carries the install ID and the client", async () => {
  const { fake, account, cloud } = await setup();
  await signIn(account);
  await cloud.uploadLogs({ note: "it crashed, mail me at a@b.cn", client: "macOS app" });
  const sent = fake.state.logs[0];
  const log = sent.files.find((f) => f.name === "openskydive.log").text;
  assert.doesNotMatch(log, /janedoe|jane\.doe/);
  assert.match(log, /\/Users\/<user>\/Documents\/plan\.txt for <email>/);
  assert.equal(sent.files.at(-1).text, "it crashed, mail me at <email>");
  assert.equal(sent.client.app, "macOS app");
  assert.match(sent.client.install_id, INSTALL_ID);
  assert.match(sent.files.find((f) => f.name === "system.txt").text, new RegExp(`install ${sent.client.install_id}`));
});

test("signed out, logs go with the install token; a server that refuses them says to sign in", async () => {
  const refusing = await setup();
  await assert.rejects(refusing.cloud.uploadLogs(), (e) => e.code === "signed_out" && /Sign in/.test(e.message));
  const open = await setup({ anonLogs: true });
  const r = await open.cloud.uploadLogs({ client: "Windows app" });
  assert.match(r.id, /^OSL-ANON/);
  assert.equal(open.fake.state.logs[0].install, true);
  assert.ok(JSON.parse(readFileSync(join(open.dir, "install.json"), "utf8")).token.startsWith("osa_"), "the token is kept for the free credits too");
  await open.cloud.uploadLogs({});
  assert.equal(open.fake.state.installs.size, 1, "a second upload reuses the install token");
});

test("GET /account/diag-id and `openskydive logs --diag-id` answer the same ID", async () => {
  const { account, cloud, cfg } = await setup();
  let status, body;
  const res = { writeHead: (s) => { status = s; }, end: (b) => { body = JSON.parse(b); } };
  await accountRoute({ method: "GET", headers: {} }, res, new URL("http://x/account/diag-id"), { account, cloud });
  assert.equal(status, 200);
  assert.equal(body.kind, "install");
  let printed = "";
  const code = await logsCommand(["--diag-id"], cfg, { out: { write: (s) => { printed += s; } }, version: "test" });
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(printed), body);
});

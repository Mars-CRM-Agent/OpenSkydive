// Issue #157: why the service stopped reaches openskydive.log, and logs reach support while the service is down.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { installCrashLog, recordFatal, fatalSummary, FATAL_PREFIX } from "../src/crash-log.js";
import { logsCommand } from "../src/account/offline-logs.js";
import { Account } from "../src/account/index.js";
import { fakeAccountServer } from "./fake-account-server.js";

const fakes = [];
after(() => { for (const f of fakes) f.close(); });
const BIN = fileURLToPath(new URL("../bin/openskydive.js", import.meta.url));
const sink = () => { const s = { text: "", write(t) { s.text += t; return true; } }; return s; };

test("fatalSummary keeps the first line of the message", () => {
  assert.equal(fatalSummary(new TypeError("x is not a function\n  at y")), "TypeError: x is not a function");
  assert.equal(fatalSummary("plain"), "plain");
  assert.equal(fatalSummary(new Error("a".repeat(500))).length, 200);
});

test("an uncaught error is written to openskydive.log and stderr, then the process exits 1", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-crash-"));
  const proc = new EventEmitter();
  const err = sink();
  const exits = [];
  installCrashLog({ logDir: dir, proc, stderr: err, exit: (c) => exits.push(c) });
  proc.emit("unhandledRejection", new Error("socket hang up"));
  proc.emit("uncaughtException", new Error("second"), "uncaughtException"); // written once
  assert.deepEqual(exits, [1]);
  const log = readFileSync(join(dir, "openskydive.log"), "utf8");
  assert.match(log, /app: stopped by unhandledRejection: Error: socket hang up/);
  assert.doesNotMatch(log, /second/);
  assert.equal(err.text, `${FATAL_PREFIX} Error: socket hang up\n`);
});

test("recordFatal survives a log folder it cannot write", () => {
  const file = join(mkdtempSync(join(tmpdir(), "osd-crash-")), "a-file");
  writeFileSync(file, "");
  const err = sink();
  recordFatal(new Error("boom"), "startup", { logDir: join(file, "sub"), stderr: err });
  assert.match(err.text, /boom/);
});

test("a real service process that throws logs the reason and exits 1 (not swallowed)", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-crash-"));
  const script = join(dir, "boom.mjs");
  writeFileSync(script, `import { installCrashLog } from ${JSON.stringify(new URL("../src/crash-log.js", import.meta.url).href)};
installCrashLog({ logDir: ${JSON.stringify(dir)} });
setTimeout(() => Promise.reject(new Error("late failure")), 10);
setTimeout(() => console.log("still running"), 200);`);
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout, /still running/);
  assert.match(r.stderr, /openskydive: fatal: Error: late failure/);
  assert.match(readFileSync(join(dir, "openskydive.log"), "utf8"), /stopped by unhandledRejection: Error: late failure/);
});

async function signedInCfg() {
  const fake = await fakeAccountServer({ plan: "pro" }).start();
  fakes.push(fake);
  const dir = mkdtempSync(join(tmpdir(), "osd-offline-"));
  writeFileSync(join(dir, "openskydive.log"), "line one\nauthorization: Bearer abcdefghijklmnopqrstuvwxyz\n");
  const cfg = { account: { api: fake.base, file: join(dir, "account.json") }, providers: [], logDir: dir, executor: {} };
  const account = new Account({ cfg, port: 18790, deps: { playbookDir: join(dir, "playbooks") } });
  const { url } = account.login();
  const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location"));
  await account.callback(back.searchParams);
  return { fake, cfg, dir };
}

test("logs without the service: preview, then the same redacted files the service sends", async () => {
  const { fake, cfg, dir } = await signedInCfg();
  const doctor = async () => ["executor ok"];
  const out = sink();
  assert.equal(await logsCommand(["--preview"], cfg, { out, doctor, version: "test", home: dir }), 0);
  assert.deepEqual(JSON.parse(out.text).files.map((f) => f.name), ["openskydive.log", "doctor.txt", "system.txt"]);
  const sent = sink();
  const input = Readable.from([JSON.stringify({ note: "service keeps exiting", client: "Windows app" })]);
  assert.equal(await logsCommand([], cfg, { input, out: sent, doctor, version: "test", home: dir }), 0);
  assert.equal(JSON.parse(sent.text).id, "OSL-TEST0001");
  const body = fake.state.logs[0];
  assert.equal(body.client.app, "Windows app");
  assert.deepEqual(body.files.map((f) => f.name), ["openskydive.log", "doctor.txt", "system.txt", "note.txt"]);
  assert.match(body.files[0].text, /Bearer \[redacted\]/);
});

test("logs without the service while signed out: a refusal the app can show", async () => {
  const fake = await fakeAccountServer({ plan: "pro" }).start(); // refuses uploads from an install token
  fakes.push(fake);
  const dir = mkdtempSync(join(tmpdir(), "osd-offline-"));
  const cfg = { account: { api: fake.base, file: join(dir, "account.json") }, logDir: dir, executor: {} };
  const out = sink();
  assert.equal(await logsCommand([], cfg, { input: Readable.from(["{}"]), out, doctor: async () => [], home: dir }), 1);
  assert.equal(JSON.parse(out.text).error, "signed_out");
  assert.match(JSON.parse(out.text).message, /without signing in is not available yet/);
});

test("openskydive logs --preview runs as a command and exits", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-offline-"));
  const env = { ...process.env, OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json"), OPENSKYDIVE_CONFIG: join(dir, "config.json") };
  const r = spawnSync(process.execPath, [BIN, "logs", "--preview"], { encoding: "utf8", env, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(JSON.parse(r.stdout.trim().split("\n").at(-1)).files.some((f) => f.name === "system.txt"));
});

test("openskydive logs still works when the config stops the service", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-offline-"));
  writeFileSync(join(dir, "config.json"), '{"providers":[]}');
  writeFileSync(join(dir, "openskydive.log"), "app: stopped by startup: Error: provider missing\n");
  const env = { ...process.env, OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json"),
    OPENSKYDIVE_CONFIG: join(dir, "config.json"), OPENSKYDIVE_PROVIDER: "not-there" };
  const r = spawnSync(process.execPath, [BIN, "logs", "--preview"], { encoding: "utf8", env, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  const files = JSON.parse(r.stdout.trim().split("\n").at(-1)).files;
  assert.ok(files.find((f) => f.name === "openskydive.log").bytes > 0);
});

// Live check of runtime.json (docs/clients/discovery.md) with real service processes in a throwaway profile: its
// own HOME (macOS) or LOCALAPPDATA/APPDATA (Windows) and its own ports, so the resident service and its
// runtime.json are never touched. It drives no app, pointer or approvals, so it does not join the live queue.
//   node test/e2e-runtime-file.js [--port 18911]
// Cases: start, port taken, second copy, clean exit, crash (SIGKILL / taskkill /F), start after a crash.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
const base = Number(arg("port", 18911));
const win = process.platform === "win32";
const profile = mkdtempSync(join(tmpdir(), "osd-runtime-e2e-"));
const env = { ...process.env, OPENSKYDIVE_APP_PATH: "/test/OpenSkydive.app", OPENSKYDIVE_APP_VERSION: "9.9.9-test",
  ...(win ? { LOCALAPPDATA: join(profile, "local"), APPDATA: join(profile, "roaming"), USERPROFILE: profile } : { HOME: profile }) };
delete env.OPENSKYDIVE_TOKEN; delete env.OPENSKYDIVE_CONFIG; delete env.OPENSKYDIVE_HOME;
const file = win ? join(profile, "local", "OpenSkydive", "runtime.json") : join(profile, ".local", "state", "openskydive", "runtime.json");
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = () => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; } };

function start(port) {
  const p = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { env, cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  p.out = "";
  p.stdout.on("data", (d) => { p.out += d; });
  p.stderr.on("data", (d) => { p.out += d; });
  p.done = new Promise((r) => p.on("exit", (code, signal) => r({ code, signal })));
  return p;
}
async function until(what, fn, ms = 20_000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${what}`);
}
const health = async (port) => { try { return await (await fetch(`http://127.0.0.1:${port}/health`)).json(); } catch { return null; } };
const kill9 = (p) => (win ? execFileSync("taskkill", ["/F", "/PID", String(p.pid)], { stdio: "ignore" }) : p.kill("SIGKILL"));
const stop = (p) => (win ? fetch(`http://127.0.0.1:${p.port}/shutdown`, { method: "POST" }).catch(() => {}) : p.kill("SIGTERM"));
async function step(name, fn) {
  try { const detail = await fn(); results.push({ name, ok: true, detail }); console.log(`ok   ${name}${detail ? `: ${detail}` : ""}`); }
  catch (e) {
    results.push({ name, ok: false, detail: e.message }); console.log(`FAIL ${name}: ${e.message}`);
    const last = procs.at(-1); if (last?.out) console.log(`  service output: ${last.out.slice(-1500)}`);
  }
}
function permissions() {
  if (!win) return `mode ${(statSync(file).mode & 0o777).toString(8)}`;
  const acl = execFileSync("icacls", [file], { encoding: "utf8" });
  const entries = acl.split(/\r?\n/).map((l) => l.replace(file, "").trim()).filter((l) => l.includes(":(") || /:\S*\(/.test(l));
  assert.ok(entries.length === 1 && entries[0].toLowerCase().includes(userInfo().username.toLowerCase()), `ACL is not user-only: ${acl}`);
  return `acl ${entries.join("; ")}`;
}

const procs = [];
try {
  const a = start(base); a.port = base; procs.push(a);
  await step("start writes runtime.json once listening", async () => {
    const rec = await until("runtime.json", () => read());
    const h = await health(base);
    assert.deepEqual([rec.schema, rec.port, rec.pid, rec.app_path, rec.app_version], [1, base, a.pid, "/test/OpenSkydive.app", "9.9.9-test"]);
    assert.deepEqual([h.pid, h.started], [rec.pid, rec.started]);
    assert.ok(!/token|secret/i.test(JSON.stringify(rec)), "no token or secret");
    if (!win) assert.equal(statSync(file).mode & 0o777, 0o600);
    return `port ${rec.port} pid ${rec.pid} ${permissions()}`;
  });
  await step("port taken: the second service exits 98 and leaves the file alone", async () => {
    const b = start(base); procs.push(b);
    const { code } = await b.done;
    assert.equal(code, 98);
    assert.equal(read()?.pid, a.pid);
    return `exit ${code}`;
  });
  await step("second copy on another port keeps the first one's record", async () => {
    const c = start(base + 1); c.port = base + 1; procs.push(c);
    await until("second copy listening", () => health(base + 1));
    await sleep(2000);
    assert.equal(read()?.pid, a.pid);
    stop(c); await c.done;
    assert.equal(read()?.pid, a.pid, "the second copy's exit did not remove the first one's file");
    return `copy pid ${c.pid} exited, file still pid ${a.pid}`;
  });
  await step("clean exit removes the file", async () => {
    stop(a); await a.done;
    assert.equal(existsSync(file), false);
  });
  const d = start(base + 2); d.port = base + 2; procs.push(d);
  await step("crash leaves a stale file that /health exposes", async () => {
    await until("runtime.json after restart", () => read()?.pid === d.pid);
    kill9(d); await d.done;
    const rec = read();
    assert.equal(rec?.pid, d.pid, "a killed service cannot remove its file");
    assert.equal(await health(rec.port), null, "nothing answers on the stale port");
    return `stale pid ${rec.pid} port ${rec.port}`;
  });
  await step("next start replaces the stale record (moved port)", async () => {
    const e = start(base + 3); e.port = base + 3; procs.push(e);
    const rec = await until("fresh record", () => (read()?.pid === e.pid ? read() : null));
    assert.equal(rec.port, base + 3);
    const r = permissions();
    stop(e); await e.done;
    assert.equal(existsSync(file), false);
    return `port ${rec.port} ${r}`;
  });
} finally {
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { try { kill9(p); } catch { /* gone */ } }
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ platform: process.platform, node: process.version, passed: results.length - failed.length, failed: failed.length }));
process.exit(failed.length ? 1 : 0);

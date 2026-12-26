// A test's own OpenSkydive service (bench/narration): temp config and log folder and a copy of the test account file,
// all deleted on exit; the service log is copied next to `out` first. Never the user's service or settings.
//   mode "founder": live video picked in Settings (Mars-Live) while voice runs go on with the hosted chat model;
//   mode "normal": the hosted chat model is the planner.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, platform } from "node:os";

export async function startService({ root, port, account, mode = "founder", nativeApp, nativeSocket, out }) {
  const win = platform() === "win32", base = `http://127.0.0.1:${port}`;
  const dir = mkdtempSync(join(tmpdir(), "osd-narration-"));
  copyFileSync(account, join(dir, "account.json"));
  const agent = mode === "founder" ? { decider: "local", realtime: true, provider: "openskydive-cloud-live", beforeLive: "" } : { decider: "local", provider: "openskydive-cloud" };
  writeFileSync(join(dir, "config.json"), JSON.stringify({ agent }));
  const env = { ...process.env, OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_CONFIG: join(dir, "config.json"), OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json") };
  if (nativeApp) env.OPENSKYDIVE_NATIVE_APP = nativeApp;
  env.OPENSKYDIVE_NATIVE_SOCKET = nativeSocket ?? (win ? `\\\\.\\pipe\\openskydive-native-narration-${port}` : join(dir, "native.sock"));
  const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { cwd: root, env, stdio: "ignore", detached: !win });
  const stop = () => { try { win ? execFileSync("taskkill", ["/F", "/T", "/PID", String(svc.pid)], { stdio: "ignore" }) : process.kill(-svc.pid, "SIGTERM"); } catch { /* gone */ } };
  process.on("exit", () => { stop(); if (out) try { copyFileSync(join(dir, "openskydive.log"), out.replace(/\.jsonl?$/, "") + ".log"); } catch { /* no log */ } try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* a helper still writing */ } });
  process.on("SIGINT", () => process.exit(130));
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 250)); }
  const acct = await fetch(`${base}/account`).then((r) => r.json()).catch(() => ({}));
  if (!acct.signed_in) { console.error("the test account is not signed in"); process.exit(3); }
  const rev = process.env.OSD_REV || (() => { try { return execFileSync("git", ["-C", root, "rev-parse", "--short", "HEAD"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return "?"; } })(); // OSD_REV: a copy without .git
  const post = async (path, body = {}) => (await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  return { base, post, rev, dir };
}

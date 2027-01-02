#!/usr/bin/env node
// Run a command with a temporary /Applications/OpenSkydive.app install, guaranteeing that the
// original app is backed up first and restored (and reopened if it was running, with port 18790
// verified) on success, failure, signal, or crash recovery (--recover).
//
//   node bench/with-app.js --app <built/OpenSkydive.app> -- <command...>
//   node bench/with-app.js --recover
import "../src/test-mac-only.js";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { constants, homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP_ID = "fun.brezza.openskydive.app";
const DEFAULT_DEST = "/Applications/OpenSkydive.app";
const DEFAULT_BACKUP_ROOT = join(homedir(), ".local/state/openskydive/app-backup");
const DEFAULT_HEALTH_URL = "http://127.0.0.1:18790/health";
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
}

export function defaultDeps() {
  return {
    exists: existsSync,
    copy: (src, dst) => { execFileSync("ditto", [src, dst], { stdio: "inherit" }); },
    remove: (p) => rmSync(p, { recursive: true, force: true }),
    verify: (appPath) => { execFileSync("codesign", ["--verify", "--deep", "--strict", appPath], { stdio: "pipe" }); },
    inspect: (appPath) => {
      const version = (() => { try { return sh("defaults", ["read", `${appPath}/Contents/Info`, "CFBundleShortVersionString"]); } catch { return null; } })();
      const build = (() => { try { return sh("defaults", ["read", `${appPath}/Contents/Info`, "CFBundleVersion"]); } catch { return null; } })();
      const dv = (() => {
        try {
          return execFileSync("/bin/sh", ["-c", 'codesign -dv --verbose=2 "$1" 2>&1', "_", appPath], { encoding: "utf8" });
        } catch { return ""; }
      })();
      const team = /^TeamIdentifier=(.+)$/m.exec(dv)?.[1]?.trim() ?? null;
      const cdhash = /^CDHash=(.+)$/m.exec(dv)?.[1]?.trim() ?? null;
      return { version, build, team, cdhash };
    },
    isRunning: () => {
      try { sh("pgrep", ["-x", "OpenSkydive"]); return true; } catch { return false; }
    },
    quit: async (dest) => {
      try { sh("osascript", ["-e", `quit app id "${APP_ID}"`], { timeout: 10000 }); } catch { /* not running */ }
      try { sh("pkill", ["-x", "OpenSkydive"]); } catch { /* gone */ }
      const helperExe = `${dest}/Contents/Helpers/OpenSkydiveNative.app/Contents/MacOS/OSDNative`;
      try { sh("pkill", ["-TERM", "-f", `^${helperExe}`]); } catch { /* gone */ }
      for (let i = 0; i < 40; i++) {
        try { sh("pgrep", ["-f", `^${helperExe}`]); await sleep(100); } catch { break; }
      }
    },
    open: (dest) => { execFileSync("/usr/bin/open", ["-g", dest], { stdio: "ignore" }); },
    waitHealth: async (url = DEFAULT_HEALTH_URL, timeoutMs = 20000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
          if (res.ok) return true;
        } catch { /* starting */ }
        await sleep(300);
      }
      throw new Error(`service did not answer on ${url} within ${timeoutMs} ms`);
    },
    pidAlive: (pid) => {
      try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
    },
    runCmd: (cmd, args) => new Promise((ok) => {
      const child = spawn(cmd, args, { stdio: "inherit" });
      const forward = (sig) => { try { child.kill(sig); } catch { /* gone */ } };
      for (const sig of SIGNALS) process.on(sig, forward);
      child.on("error", (e) => {
        for (const sig of SIGNALS) process.off(sig, forward);
        console.error(`with-app: ${e.message}`);
        ok(127);
      });
      child.on("exit", (code, sig) => {
        for (const sigName of SIGNALS) process.off(sigName, forward);
        ok(code ?? 128 + (constants.signals[sig] ?? 1));
      });
    }),
  };
}

export async function restoreFromManifest(manifestPath, deps = defaultDeps(), log = console.error) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const { dest, backupApp, backupDir, hadOriginal, original, wasRunning, healthUrl } = manifest;
  await deps.quit(dest);
  if (hadOriginal) {
    if (!deps.exists(backupApp)) throw new Error(`backup missing at ${backupApp}`);
    deps.remove(dest);
    deps.copy(backupApp, dest);
    deps.verify(dest);
    const restored = deps.inspect(dest);
    if (original?.version && restored.version !== original.version) {
      throw new Error(`restored version mismatch: want ${original.version}, got ${restored.version}`);
    }
    if (original?.cdhash && restored.cdhash && restored.cdhash !== original.cdhash) {
      throw new Error(`restored signature mismatch: want ${original.cdhash}, got ${restored.cdhash}`);
    }
    log(`with-app: restored ${dest} (${restored.version ?? "?"} build ${restored.build ?? "?"})`);
  } else {
    deps.remove(dest);
    log(`with-app: removed temporary ${dest} (none was installed before)`);
  }
  if (wasRunning && hadOriginal) {
    deps.open(dest);
    await deps.waitHealth(healthUrl ?? DEFAULT_HEALTH_URL);
    log(`with-app: reopened ${dest} and verified ${healthUrl ?? DEFAULT_HEALTH_URL}`);
  }
  deps.remove(backupDir);
  return manifest;
}

export async function recoverPendingBackups({ backupRoot = DEFAULT_BACKUP_ROOT, deps = defaultDeps(), log = console.error } = {}) {
  if (!existsSync(backupRoot)) return [];
  const recovered = [];
  for (const entry of readdirSync(backupRoot).sort()) {
    const manifestPath = join(backupRoot, entry, "manifest.json");
    if (!existsSync(manifestPath)) continue;
    const m = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (m.pid && deps.pidAlive(m.pid)) continue;
    log(`with-app: recovering uncleaned backup from dead pid ${m.pid} (${entry})`);
    await restoreFromManifest(manifestPath, deps, log);
    recovered.push(entry);
  }
  return recovered;
}

export async function withInstalledApp({
  app,
  cmd,
  args = [],
  dest = DEFAULT_DEST,
  backupRoot = DEFAULT_BACKUP_ROOT,
  healthUrl = DEFAULT_HEALTH_URL,
  deps = defaultDeps(),
  log = console.error,
}) {
  if (!app || !deps.exists(app)) throw new Error(`target app not found: ${app}`);
  deps.verify(app);
  await recoverPendingBackups({ backupRoot, deps, log });

  const backupDir = join(backupRoot, `${Date.now()}-${process.pid}`);
  const backupApp = join(backupDir, "OpenSkydive.app");
  const manifestPath = join(backupDir, "manifest.json");
  const hadOriginal = deps.exists(dest);
  const wasRunning = hadOriginal && deps.isRunning();
  const original = hadOriginal ? deps.inspect(dest) : null;

  mkdirSync(backupDir, { recursive: true });
  if (hadOriginal) {
    deps.copy(dest, backupApp);
    deps.verify(backupApp);
  }
  const manifest = { dest, backupDir, backupApp, hadOriginal, original, wasRunning, healthUrl, pid: process.pid, at: new Date().toISOString() };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  log(`with-app: backed up ${dest} (${original?.version ?? "none"}, running=${wasRunning}) -> ${backupDir}`);

  let code = 1;
  let restored = false;
  const doRestore = async () => {
    if (restored) return;
    restored = true;
    await restoreFromManifest(manifestPath, deps, log);
  };

  try {
    await deps.quit(dest);
    deps.remove(dest);
    deps.copy(app, dest);
    deps.verify(dest);
    log(`with-app: installed temporary ${app} -> ${dest}`);
    code = await deps.runCmd(cmd, args);
  } finally {
    await doRestore();
  }
  return code;
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--recover")) {
    const list = await recoverPendingBackups();
    console.error(list.length ? `with-app: recovered ${list.length} backup(s)` : "with-app: no pending backups");
    process.exit(0);
  }
  const sep = argv.indexOf("--");
  const flags = sep >= 0 ? argv.slice(0, sep) : argv;
  const command = sep >= 0 ? argv.slice(sep + 1) : [];
  const i = flags.indexOf("--app");
  const app = i >= 0 ? resolve(flags[i + 1]) : null;
  if (!app || !command.length) {
    console.error("usage: node bench/with-app.js --app <OpenSkydive.app> -- <command...>");
    console.error("       node bench/with-app.js --recover");
    process.exit(2);
  }
  const code = await withInstalledApp({ app, cmd: command[0], args: command.slice(1) });
  process.exit(code);
}

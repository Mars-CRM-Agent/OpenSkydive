// The executor entry for high-risk apps (highrisk.js): every input method of an executor (either
// backend, macOS and Windows) checks its app before it runs and throws HighRiskError instead of sending
// anything. The methods are replaced on the instance, so an executor's own calls between them
// (strokes -> drag, clickText -> clickPoint) are checked too. Reads (ax, frame, hash, window, element,
// typetarget) and reset pass unchecked. createExecutor (native/backend.js) returns executors guarded.
// A browser is checked against its switch (browsers.js): on by default, refused here once the user turns it off.
import { execFile } from "node:child_process";
import { allowedBrowser, assertNotHighRisk, highRiskApp } from "./highrisk.js";
import { noteBrowserUse } from "./browsers.js";
import { platform } from "../platform/index.js";

// quit is not input: it asks the app to quit as its Quit menu does (highrisk.js), so it passes.
export const INPUT_METHODS = ["click", "type", "key", "drag", "strokes", "scroll", "drawFront", "clickPoint", "dragPoints", "clickText"];
// Helper requests that send input: checked on the native helper's client itself, so an app found
// on the way (a Windows Start menu name resolved to its .exe or AUMID, a macOS shared bundle id sent
// as its .app path) is checked by what the helper is actually asked to drive.
export const INPUT_OPS = new Set(["click", "type", "key", "drag", "scroll"]);

const WIN_CODEX_AUMID = "openai.codex_2p2nqsd0c76g0!app";

function isAmbiguousChatGPT(app) {
  const stem = String(app ?? "").trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return stem === "chatgpt" || stem === "chatgpt.exe";
}

// Read the exact executable path for a specific PID (never guessing across multiple same-name processes).
function winProcessPathByPid(pid, run = execFile) {
  if (!Number.isInteger(pid) || pid <= 0) return Promise.resolve(null);
  const ps = `(Get-Process -Id ${pid} -ErrorAction Stop).Path`;
  return new Promise((ok) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps],
    { timeout: 3000, windowsHide: true }, (e, out) => ok(e ? null : String(out).trim().split(/\r?\n/).filter(Boolean)[0] ?? null)));
}

// On Windows, a shared executable name like ChatGPT.exe may belong to MSIX Codex (OpenAI.Codex_2p2nqsd0c76g0!App)
// or to an ordinary ChatGPT app. Query the native helper's `pid` op (native-win/src/win/quit.rs:30-33), which
// resolves the exact target window's owning process ({ pid, image, aumid }). For ChatGPT/ChatGPT.exe, any
// lookup failure, timeout, or not-yet-running process (pid 0) fails closed as Codex so consent cannot be bypassed.
export function winResolver(x, rawCall, { pathByPid = winProcessPathByPid } = {}) {
  return async (app) => {
    const ambiguous = isAmbiguousChatGPT(app);
    try {
      const id = await rawCall.call(x.client, "pid", { app }, { timeoutMs: 2000 });
      if (id?.pid > 0) {
        if (id.aumid) return id.aumid;
        if (ambiguous) {
          const procPath = await pathByPid(id.pid);
          return procPath || WIN_CODEX_AUMID; // fail closed if path cannot be verified
        }
        return id.image ?? null;
      }
      if (ambiguous) return WIN_CODEX_AUMID; // not running yet (may launch after check): fail closed as Codex
    } catch {
      if (ambiguous) return WIN_CODEX_AUMID; // pid query timed out or failed: fail closed as Codex
    }
    if (typeof x.findApp === "function") {
      try { return await x.findApp(app); } catch { /* ignore */ }
    }
    return null;
  };
}

export function guardInputs(x, opts = {}) {
  if (x.highRisk) return x;
  const client = x.client;
  const rawCall = typeof client?.call === "function" ? client.call : null;
  const os = opts.os ?? platform.name;
  const effectiveOpts = opts.resolve === undefined && os === "win32" && rawCall
    ? { ...opts, resolve: winResolver(x, rawCall, opts), cache: false }
    : opts;
  // Each input that passes: a browser among them is noted for the one-time notice (browsers.js), unless opts.notice is false.
  const check = async (app) => { await assertNotHighRisk(app, effectiveOpts); if (effectiveOpts.notice !== false) noteBrowserUse(await allowedBrowser(app, effectiveOpts)); };
  x.highRisk = (app) => highRiskApp(app, effectiveOpts);
  for (const name of INPUT_METHODS) {
    const fn = x[name];
    if (typeof fn !== "function") continue;
    x[name] = async function guarded(app, ...rest) { await check(app); return fn.call(this, app, ...rest); };
  }
  if (rawCall) {
    client.call = async function guardedCall(op, args = {}, ...rest) {
      if (INPUT_OPS.has(op) && args?.app) await check(args.app);
      return rawCall.call(this, op, args, ...rest);
    };
  }
  return x;
}

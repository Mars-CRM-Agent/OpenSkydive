// The executor entry for high-risk apps (highrisk.js): every input method of an executor (either
// backend, macOS and Windows) checks its app before it runs and throws HighRiskError instead of sending
// anything. The methods are replaced on the instance, so an executor's own calls between them
// (strokes -> drag, clickText -> clickPoint) are checked too. Reads (ax, frame, hash, window, element,
// typetarget) and reset pass unchecked. createExecutor (native/backend.js) returns executors guarded.
// A browser that is on (browsers.js) passes; on Windows its helper requests carry allowBrowser, since the
// helper refuses browsers by itself unless told so (native-win/src/input/brief_focus.rs).
import { allowedBrowser, assertNotHighRisk, highRiskApp } from "./highrisk.js";
import { noteBrowserUse } from "./browsers.js";
import { platform } from "../platform/index.js";

// quit is not input: it asks the app to quit as its Quit menu does (highrisk.js), so it passes.
export const INPUT_METHODS = ["click", "type", "key", "drag", "strokes", "scroll", "drawFront", "clickPoint", "dragPoints", "clickText"];
// Helper requests that send input: checked on the native helper's client itself, so an app found
// on the way (a Windows Start menu name resolved to its .exe or AUMID, a macOS shared bundle id sent
// as its .app path) is checked by what the helper is actually asked to drive.
export const INPUT_OPS = new Set(["click", "type", "key", "drag", "scroll"]);

export function guardInputs(x, opts = {}) {
  const tagBrowser = opts.tagBrowser ?? platform.name === "win32";
  if (x.highRisk) return x;
  // Each input that passes: a browser among them is noted for the one-time notice (browsers.js), unless opts.notice is false.
  const check = async (app) => { await assertNotHighRisk(app, opts); if (opts.notice !== false) noteBrowserUse(await allowedBrowser(app, opts)); };
  x.highRisk = (app) => highRiskApp(app, opts);
  for (const name of INPUT_METHODS) {
    const fn = x[name];
    if (typeof fn !== "function") continue;
    x[name] = async function guarded(app, ...rest) { await check(app); return fn.call(this, app, ...rest); };
  }
  const client = x.client;
  if (typeof client?.call === "function") {
    const call = client.call;
    client.call = async function guardedCall(op, args = {}, ...rest) {
      if (INPUT_OPS.has(op) && args?.app) {
        await check(args.app);
        if (tagBrowser && await allowedBrowser(args.app, opts)) args = { ...args, allowBrowser: true };
      }
      return call.call(this, op, args, ...rest);
    };
  }
  return x;
}

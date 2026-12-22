// The executor backend switch: `executor.backend` in the config or OPENSKYDIVE_EXECUTOR.
//   chatgpt  drives the ChatGPT desktop app's computer-use runtime (openskydive.js); macOS only
//   native   OpenSkydive's own helper (native.js), on macOS and Windows
// A config always names a backend (native unless set; src/config.js). Without one, macOS keeps
// chatgpt for callers that pass no config, and Windows, which has no chatgpt backend, uses native.
// Either backend comes guarded: no input ever reaches a high-risk app (../guard.js).
import { guardInputs } from "../guard.js";
import { webRoute } from "../web-route.js";
import { OpenSkydiveExecutor } from "../openskydive.js";
import { NativeExecutor } from "../native.js";
import { platform } from "../../platform/index.js";

export const BACKENDS = ["chatgpt", "native"];
export const DEFAULT_BACKEND = platform.chatgpt ? "chatgpt" : "native";
export const CHATGPT_UNAVAILABLE = "the chatgpt executor backend drives the ChatGPT app for macOS and is not available on Windows; use the native backend (executor.backend \"native\")";

export function createExecutor(cfg = {}, log = () => {}, os = platform) {
  const backend = cfg.backend ?? (os.chatgpt ? "chatgpt" : "native");
  log(`executor: backend ${backend}`);
  if (backend === "native") return guardInputs(webRoute(new NativeExecutor(cfg, log), { log })); // web route inside the guard
  if (backend === "chatgpt") {
    if (!os.chatgpt) throw new Error(CHATGPT_UNAVAILABLE);
    return guardInputs(new OpenSkydiveExecutor(cfg, log));
  }
  throw new Error(`executor backend must be one of ${BACKENDS.join(", ")}, not "${backend}"`);
}

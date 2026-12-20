// API keys set for a provider by an agent over MCP or by the app's relay cards (src/providers.js):
// provider-keys.json in the state folder, mode 0600, {"<provider name>": "<key>"}. Never config.json,
// never a log line. resolveApiKey (config.js) reads it fresh on every lookup, so a new key needs no restart.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { platform } from "./platform/index.js";

export const keysFile = (env = process.env) => env.OPENSKYDIVE_KEYS_FILE || join(env.OPENSKYDIVE_LOG_DIR || platform.stateDir(), "provider-keys.json");

export function readKeys(env = process.env) {
  try {
    const v = JSON.parse(readFileSync(keysFile(env), "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

export function writeAtomic(file, text, mode) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, text, { mode, flag: "wx" });
  renameSync(tmp, file);
}

export const writeKeys = (keys, env = process.env) => writeAtomic(keysFile(env), `${JSON.stringify(keys, null, 1)}\n`, 0o600);

/** The key saved for this provider name, or undefined. */
export const savedKey = (name, env = process.env) => {
  const k = readKeys(env)[name];
  return typeof k === "string" && k ? k : undefined;
};

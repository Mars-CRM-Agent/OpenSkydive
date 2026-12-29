// How long a question waits for the user. Always 60 s, except in a test launch from a source checkout, where
// OPENSKYDIVE_TEST_CONSENT_TIMEOUT_MS may only shorten it so live tests do not idle through every timeout case.
// An installed app ignores the setting: its service folder ships without test/ (app/build.sh, app-win/package.ps1).
// Running out of time is a "no" whatever the value (gate.js).
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_MS = 60_000;
export const MIN_MS = 5_000; // long enough to see and hear the question before it runs out
export const VAR = "OPENSKYDIVE_TEST_CONSENT_TIMEOUT_MS";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** A packaged service: inside an app bundle, in the installer's service folder, or without the checkout's tests. */
export const packaged = (root = ROOT, exists = existsSync) =>
  /\.app[\\/]Contents[\\/]/.test(root) || String(root).split(/[\\/]/).filter(Boolean).pop() === "service" || !exists(join(root, "test"));

export function consentTimeoutMs({ env = process.env, root = ROOT, exists = existsSync } = {}) {
  const raw = env[VAR];
  if (raw == null || raw === "" || packaged(root, exists)) return DEFAULT_MS;
  const ms = /^\s*\d+\s*$/.test(String(raw)) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > DEFAULT_MS) return DEFAULT_MS;
  return Math.max(ms, MIN_MS);
}

// The key only the OpenSkydive app and this service share: a file in the state directory that this user alone can
// read. An answer to a payment question needs it (routes.js), so an MCP client, a web page or a token holder cannot
// give one over the local port. A program that already runs as this user can read the file; that is the limit.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { platform } from "../platform/index.js";

export const KEY_HEADER = "x-openskydive-consent-key";
export const keyFile = (dir = platform.stateDir()) => join(dir, "consent-key.json");

const read = (file) => { try { const k = JSON.parse(readFileSync(file, "utf8")).key; return /^[0-9a-f]{64}$/.test(k) ? k : null; } catch { return null; } };

/** The key, made on first use. Two services starting together agree on one: the file is linked in, never replaced. */
export function consentKey(dir) {
  const file = keyFile(dir), had = read(file);
  if (had) return had;
  mkdirSync(join(file, ".."), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
  writeFileSync(tmp, JSON.stringify({ schema: 1, key: randomBytes(32).toString("hex") }), { mode: 0o600, flag: "wx" });
  try { linkSync(tmp, file); } catch (e) {
    if (e.code !== "EEXIST") throw e;
    if (!read(file)) { rmSync(file, { force: true }); linkSync(tmp, file); } // unreadable: replaced once
  } finally { rmSync(tmp, { force: true }); }
  try { chmodSync(file, 0o600); } catch { /* Windows keeps the profile's own access list */ }
  return read(file);
}

export const keyMatches = (given, key) => typeof given === "string" && !!key && given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));

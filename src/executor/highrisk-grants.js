// Permanent local grants for consentable high-risk apps (e.g. Codex).
// Stored by platform app identity (macOS bundle id, Windows image name / AUMID) in the state dir
// with mode 0o600. Grants are written only when the user clicks "Allow Always" in OpenSkydive's
// consent dialog (consent/gate.js) and can be viewed or revoked in Settings (consent/routes.js).
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { platform } from "../platform/index.js";

export const grantsFile = (dir = platform.stateDir()) => process.env.OPENSKYDIVE_HIGHRISK_GRANTS || join(dir, "high-risk-grants.json");

let cache = { file: null, mtimeMs: -1, size: -1, map: new Map() };

function readMap(file = grantsFile()) {
  let st;
  try { st = statSync(file); } catch { cache = { file, mtimeMs: -1, size: -1, map: new Map() }; return cache.map; }
  if (cache.file === file && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache.map;
  const map = new Map();
  try {
    const doc = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (Array.isArray(doc?.grants)) {
      for (const g of doc.grants) {
        const id = String(g?.id ?? "").trim().toLowerCase();
        if (!id) continue;
        map.set(id, { id, name: String(g.name || id), kind: String(g.kind || "sensitive"), grantedAt: String(g.grantedAt || "") });
      }
    }
  } catch { /* unreadable: fail closed with empty grants */ }
  cache = { file, mtimeMs: st.mtimeMs, size: st.size, map };
  return map;
}

function writeMap(map, file = grantsFile()) {
  mkdirSync(dirname(file), { recursive: true });
  const grants = [...map.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const tmp = join(dirname(file), `.high-risk-grants.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`);
  writeFileSync(tmp, `${JSON.stringify({ schema: 1, grants }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  try {
    renameSync(tmp, file);
    try { chmodSync(file, 0o600); } catch { /* Windows keeps the profile's own ACL */ }
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  cache = { file: null, mtimeMs: -1, size: -1, map: new Map() };
}

export function listGrants(file = grantsFile()) {
  return [...readMap(file).values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function hasGrant(id, file = grantsFile()) {
  const key = String(id ?? "").trim().toLowerCase();
  return !!key && readMap(file).has(key);
}

export function addGrant({ id, name, kind = "sensitive" }, file = grantsFile()) {
  const key = String(id ?? "").trim().toLowerCase();
  if (!key) return false;
  const map = new Map(readMap(file));
  map.set(key, { id: key, name: String(name || key), kind: String(kind || "sensitive"), grantedAt: new Date().toISOString() });
  writeMap(map, file);
  return true;
}

export function revokeGrant(id, file = grantsFile()) {
  const key = String(id ?? "").trim().toLowerCase();
  if (!key) return false;
  const map = new Map(readMap(file));
  if (!map.delete(key)) return false;
  writeMap(map, file);
  return true;
}

export function clearGrantsCache() {
  cache = { file: null, mtimeMs: -1, size: -1, map: new Map() };
}

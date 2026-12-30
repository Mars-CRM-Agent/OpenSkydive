// Shared shell, AppleScript, JXA and home-path safety helpers for native agent tools.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, normalize, relative, resolve } from "node:path";
import { applescript, jxa as runJxa } from "../../osa/pool.js";

export function exec(cmd, args = [], opts = {}) {
  const { timeout = 30000, env } = opts;
  return new Promise((ok, fail) => {
    execFile(cmd, args, { timeout, maxBuffer: 8 * 1024 * 1024, ...(env && { env }) }, (err, stdout, stderr) => {
      if (err) fail(new Error((stderr || err.message || "").toString().trim()));
      else ok(stdout.toString().trim());
    });
  });
}

// Quote a string literal for AppleScript.
export const asq = (s) => `"${String(s ?? "").replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

// AppleScript and JXA run in the service's resident osascript worker (src/osa/pool.js), never in a
// new osascript per call. A test passes its own `run` and sees the osascript command it stands for.
export const osascript = (script, timeout = 30000, run = exec) =>
  run === exec ? applescript(script, { timeout }) : run("/usr/bin/osascript", ["-e", script], { timeout });
export const jxa = (script, timeout = 30000, run = exec) =>
  run === exec ? runJxa(script, [], { timeout }) : run("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout });

const BLOCKED_SEGMENTS = new Set([".ssh", ".gnupg", ".aws", ".kube", ".config", "Keychains"]);
const normSeg = (s) => String(s ?? "").toLowerCase().replace(/[\s_-]+/g, "");

// Walk intermediate directory segments inside homeAbs: when a directory segment does not exist
// verbatim, resolve it to an existing directory in the same parent if exactly one directory
// matches ignoring case, spaces, hyphens and underscores (e.g. spoken "OSD compare" -> existing
// "osd-compare"). The final path segment is NEVER fuzzy-matched so write/delete/move targets
// always keep their exact requested filename (e.g. writing my-page.html never overwrites mypage.html).
function matchExistingParentDirs(homeAbs, target, exists) {
  if (exists(target)) return target;
  const rel = relative(homeAbs, normalize(target));
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return target;
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  if (parts.length < 2) return target;
  let cur = homeAbs;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i];
    const exact = join(cur, seg);
    if (exists(exact)) { cur = exact; continue; }
    let matched = null;
    try {
      const want = normSeg(seg);
      if (want) {
        const hits = readdirSync(cur).filter((e) => {
          if (e.startsWith(".") || normSeg(e) !== want) return false;
          try { return statSync(join(cur, e)).isDirectory(); } catch { return false; }
        });
        if (hits.length === 1) matched = join(cur, hits[0]);
      }
    } catch { /* parent does not exist yet */ }
    cur = matched ?? exact;
  }
  return join(cur, parts[parts.length - 1]);
}

// Resolve a user-supplied path inside the user's home directory. Rejects paths outside home
// and sensitive config/credential directories. When `searchDesktop` is true and a relative path
// does not exist directly under home, also checks ~/Desktop and ~/Documents.
export function resolveHomePath(raw, { home = homedir(), searchDesktop = false, exists = existsSync } = {}) {
  let s = String(raw ?? "").trim();
  if (!s) throw new Error("path is required");
  if (/^file:\/\//i.test(s)) {
    try { s = decodeURIComponent(s.replace(/^file:\/\//i, "")); } catch { s = s.replace(/^file:\/\//i, ""); }
  }
  const homeAbs = resolve(home);
  let target;
  if (s === "~") target = homeAbs;
  else if (s.startsWith("~/") || s.startsWith("~\\")) target = resolve(homeAbs, s.slice(2));
  else if (isAbsolute(s)) target = resolve(s);
  else {
    const candidates = [resolve(homeAbs, s)];
    if (searchDesktop) candidates.push(resolve(homeAbs, "Desktop", s), resolve(homeAbs, "Documents", s));
    const resolved = candidates.map((c) => matchExistingParentDirs(homeAbs, c, exists));
    target = resolved.find((c) => exists(c)) ?? resolved[0];
  }
  target = matchExistingParentDirs(homeAbs, target, exists);
  const rel = relative(homeAbs, normalize(target));
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`path must stay inside the home folder: ${raw}`);
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  if (parts.some((p) => BLOCKED_SEGMENTS.has(p))) throw new Error(`refused sensitive path: ${raw}`);
  return target;
}

export const joinHome = (sub, home = homedir()) => join(resolve(home), sub);

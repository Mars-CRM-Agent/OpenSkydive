// latest.json from real release files (docs/clients/discovery.md): the facts behind it, a dry run from a published
// GitHub release, the guard against putting an older version back, and a check that every URL it names serves
// the bytes it describes.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildManifest, compareVersions, exeFacts, fileDigest, innoArch, innoMinVersion, macFacts } from "./manifest.js";

const sh = (cmd, args) => (execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) ?? "").trim();
export const ISS = "app-win/installer/OpenSkydive.iss";

/** The installer script of a release, from its tag (or a checkout of it when `src` is given). */
export function issAt({ repo, version, src }) {
  if (src) return readFileSync(join(src, ISS), "utf8");
  return sh("git", ["-C", repo, "show", `v${version}:${ISS}`]);
}

/** macOS facts from the zip, Windows facts from the installer and its script. */
export function releaseFacts({ zipPath, exePath, issText }, deps = {}) {
  const mac = zipPath ? (deps.macFacts ?? macFacts)(zipPath) : null;
  const win = exePath ? { ...(deps.exeFacts ?? exeFacts)(exePath), min_os: issText ? innoMinVersion(issText) : null, arch: issText ? innoArch(issText) : null } : null;
  return { mac, win };
}

/** The manifest of a set of local release files. */
export function manifestFromFiles({ version, publishedAt, dmgPath, zipPath, exePath, issText }, deps = {}) {
  const { mac, win } = releaseFacts({ zipPath, exePath, issText }, deps);
  return buildManifest({ version, publishedAt, dmg: fileDigest(dmgPath), zip: zipPath ? fileDigest(zipPath) : null,
    exe: exePath ? fileDigest(exePath) : null, mac, win });
}

/** Downloads a GitHub release's dmg, zip and exe into `dir`, checking GitHub's SHA-256 digests. */
export function downloadGithubRelease(repoSlug, version, dir, { log = () => {} } = {}) {
  const meta = JSON.parse(sh("gh", ["release", "view", `v${version}`, "--repo", repoSlug, "--json", "publishedAt,assets"]));
  const byName = new Map(meta.assets.map((a) => [a.name, a]));
  const names = { dmg: `OpenSkydive-${version}.dmg`, zip: `OpenSkydive-${version}.zip`, exe: `OpenSkydive-Setup-${version}.exe` };
  if (!byName.has(names.dmg)) throw new Error(`release v${version} is missing ${names.dmg}`);
  const paths = {};
  for (const [kind, name] of Object.entries(names)) {
    if (!byName.has(name)) continue;
    log(`download ${name} from GitHub release v${version}`);
    sh("gh", ["release", "download", `v${version}`, "--repo", repoSlug, "--pattern", name, "--dir", dir, "--clobber"]);
    const expected = byName.get(name)?.digest?.replace(/^sha256:/, "");
    const actual = createHash("sha256").update(readFileSync(join(dir, name))).digest("hex");
    if (expected && actual !== expected) throw new Error(`${name} sha256 mismatch: expected ${expected}, got ${actual}`);
    paths[kind] = join(dir, name);
  }
  return { publishedAt: meta.publishedAt, dmgPath: paths.dmg, zipPath: paths.zip ?? null, exePath: paths.exe ?? null };
}

/** The manifest now at `url`, or null when there is none. */
export async function currentManifest(url, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(url, { cache: "no-store" });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

/** Refuses to replace a newer published manifest with an older version. */
export function assertNotOlder(current, version, { force = false } = {}) {
  if (!force && current?.version && compareVersions(current.version, version) > 0) {
    throw new Error(`latest.json already names v${current.version}; refusing to put v${version} back (pass --force to do it anyway)`);
  }
}

async function digestOf(url, fetchImpl) {
  const res = await fetchImpl(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of res.body) { hash.update(chunk); size += chunk.length; }
  return { size, sha256: hash.digest("hex"), final: res.url };
}

/**
 * Downloads every URL the manifest names for each platform (the versioned URL, the stable alias and the mirrors)
 * and compares size and SHA-256. Returns one row per URL; `ok` is false on any mismatch or failure.
 */
export async function verifyManifest(manifest, { fetchImpl = fetch, mirrors = true } = {}) {
  const rows = [];
  for (const [name, p] of Object.entries(manifest.platforms ?? {})) {
    const targets = [["url", p.url], ["stable_url", p.stable_url], ...(mirrors ? Object.entries(p.mirrors ?? {}) : [])];
    for (const [via, url] of targets) {
      try {
        const got = await digestOf(url, fetchImpl);
        rows.push({ platform: name, via, url, final: got.final, ok: got.size === p.size && got.sha256 === p.sha256, size: got.size, sha256: got.sha256 });
      } catch (e) {
        rows.push({ platform: name, via, url, ok: false, error: e.message });
      }
    }
  }
  return { ok: rows.length > 0 && rows.every((r) => r.ok), rows };
}

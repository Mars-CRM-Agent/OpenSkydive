// The public release manifest, latest.json (docs/clients/discovery.md). Built from the release files themselves:
// sizes and SHA-256 from their bytes, the macOS signature, bundle id and minimum OS from the app inside the zip,
// and the Windows signature from the installer's Authenticode certificate table. The legacy keys (`mac.dmg`,
// `windows.exe`, ...) stay exactly as before: the openskydive.bot download edge resolves its aliases with them.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const MANIFEST_SCHEMA = 2;
export const SITE = "https://openskydive.bot/download";
export const MANIFEST_URL = `${SITE}/latest.json`;
const GITHUB = "https://github.com/Mars-CRM-Agent/OpenSkydive/releases/download";
const CN_CDN = "https://dl.marsdataai.cn/download/openskydive";
export const STABLE = { macos: "OpenSkydive.dmg", windows: "OpenSkydive-Setup.exe" };

const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** Size and SHA-256 of a file. */
export function fileDigest(path) {
  return { size: statSync(path).size, sha256: createHash("sha256").update(readFileSync(path)).digest("hex") };
}

/** Numeric x.y.z comparison; -1, 0 or 1. */
export function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Signature facts of the macOS app inside a release zip (macOS only: ditto, plutil, codesign, spctl). */
export function macFacts(zipPath, { exec = run } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-macfacts-"));
  try {
    exec("ditto", ["-x", "-k", zipPath, dir]);
    const app = readdirSync(dir).find((n) => n.endsWith(".app"));
    if (!app) throw new Error(`${zipPath} holds no .app`);
    return appFacts(join(dir, app), { exec });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Bundle id, version, minimum macOS, Developer ID team and notarization of an .app bundle. */
export function appFacts(appPath, { exec = run } = {}) {
  const plist = join(appPath, "Contents/Info.plist");
  const key = (k) => exec("plutil", ["-extract", k, "raw", "-o", "-", plist]).trim();
  // codesign -dv writes to stderr; ask for it on stdout.
  let sig = "";
  try { sig = exec("sh", ["-c", 'codesign -dv --verbose=2 "$1" 2>&1', "sh", appPath]); } catch (e) { sig = String(e.stdout ?? ""); }
  const team = /^TeamIdentifier=(\S+)/m.exec(sig)?.[1];
  const authority = /^Authority=(Developer ID Application[^\n]*)/m.exec(sig)?.[1] ?? null;
  let notarized = false;
  try { notarized = /source=Notarized Developer ID/.test(exec("sh", ["-c", 'spctl -a -t exec -vv "$1" 2>&1', "sh", appPath])); } catch { notarized = false; }
  const binary = join(appPath, "Contents/MacOS", key("CFBundleExecutable"));
  return {
    bundle_id: key("CFBundleIdentifier"),
    arch: exec("lipo", ["-archs", binary]).trim().split(/\s+/).filter(Boolean),
    version: key("CFBundleShortVersionString"),
    min_os: key("LSMinimumSystemVersion"),
    signature: { signed: Boolean(team && team !== "not"), type: authority ? "developer-id" : null, team_id: team && team !== "not" ? team : null,
      authority, notarized },
  };
}

/** The Authenticode signature of a PE file: { signed, publisher } (publisher: the signer certificate's CN). */
export function exeFacts(exePath, { exec = run } = {}) {
  const buf = readFileSync(exePath);
  const blob = certificateTable(buf);
  if (!blob) return { signature: { signed: false, publisher: null } };
  const dir = mkdtempSync(join(tmpdir(), "osd-exefacts-"));
  try {
    const der = join(dir, "sig.p7");
    writeFileSync(der, blob);
    const out = exec("openssl", ["pkcs7", "-inform", "DER", "-in", der, "-print_certs", "-noout"]);
    return { signature: { signed: true, publisher: signerName(out) } };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The PKCS#7 blob of a PE's certificate table (data directory 4), or null when the file carries none. */
export function certificateTable(buf) {
  if (buf.length < 0x40 || buf.readUInt16LE(0) !== 0x5a4d) throw new Error("not a PE file");
  const pe = buf.readUInt32LE(0x3c);
  if (buf.readUInt32LE(pe) !== 0x4550) throw new Error("not a PE file");
  const opt = pe + 24;
  const magic = buf.readUInt16LE(opt);
  const dirs = opt + (magic === 0x20b ? 112 : 96);
  const off = buf.readUInt32LE(dirs + 4 * 8), size = buf.readUInt32LE(dirs + 4 * 8 + 4);
  if (!off || !size || off + size > buf.length) return null;
  const len = buf.readUInt32LE(off);
  return buf.subarray(off + 8, off + Math.min(len, size));
}

// The leaf of `openssl pkcs7 -print_certs` output: the subject that issues no other certificate in the set.
export function signerName(text) {
  const certs = [...text.matchAll(/subject=([^\n]*)\n\s*issuer=([^\n]*)/g)].map((m) => ({ subject: m[1].trim(), issuer: m[2].trim() }));
  const leaf = certs.find((c) => !certs.some((o) => o !== c && o.issuer === c.subject)) ?? certs[0];
  if (!leaf) return null;
  return /CN\s*=\s*([^,/]+)/.exec(leaf.subject)?.[1]?.trim() ?? leaf.subject;
}

/** The minimum Windows version the installer enforces (Inno Setup MinVersion in OpenSkydive.iss). */
export function innoMinVersion(issText) {
  return /^\s*MinVersion\s*=\s*(\S+)/mi.exec(issText)?.[1] ?? null;
}

// The installer's own stub is 32-bit whatever it installs; the installed app's CPUs are ArchitecturesAllowed.
const INNO_ARCH = { x64compatible: "x64", x64os: "x64", x64: "x64", arm64: "arm64", x86compatible: "x86", x86os: "x86", x86: "x86" };

/** The CPUs the installer accepts (Inno Setup ArchitecturesAllowed), or null when the script does not say. */
export function innoArch(issText) {
  const raw = /^\s*ArchitecturesAllowed\s*=\s*([^\r\n;]+)/mi.exec(issText)?.[1];
  if (!raw) return null;
  return [...new Set(raw.split(/\s+|\bor\b|\band\b/).map((t) => INNO_ARCH[t.trim()]).filter(Boolean))];
}

const urls = (version, file) => ({
  url: `${SITE}/${file}`,
  mirrors: { github: `${GITHUB}/v${version}/${file}`, cn: `${CN_CDN}/${file}` },
});

/**
 * latest.json: the legacy keys plus `schema` and `platforms`. `files` are { size, sha256 } of the uploaded bytes;
 * `mac` and `win` are the facts above (win.min_os from innoMinVersion). Throws when the app's version disagrees.
 */
export function buildManifest({ version, publishedAt, dmg, zip, exe, mac, win }) {
  if (mac && mac.version !== version) throw new Error(`the app in the zip is ${mac.version}, not ${version}`);
  const released = publishedAt || new Date().toISOString();
  const manifest = {
    schema: MANIFEST_SCHEMA,
    version,
    tag: `v${version}`,
    published_at: released,
    mac: {
      dmg: `OpenSkydive-${version}.dmg`, dmg_sha256: dmg.sha256, dmg_size: dmg.size,
      ...(zip ? { zip: `OpenSkydive-${version}.zip`, zip_sha256: zip.sha256, zip_size: zip.size } : {}),
    },
    platforms: {},
  };
  const dmgFile = `OpenSkydive-${version}.dmg`;
  manifest.platforms.macos = {
    version, file: dmgFile, ...urls(version, dmgFile), stable_url: `${SITE}/${STABLE.macos}`, size: dmg.size, sha256: dmg.sha256,
    min_os: mac?.min_os ?? null, arch: mac?.arch ?? null, released_at: released,
    signature: mac ? { ...mac.signature, bundle_id: mac.bundle_id } : null,
    ...(zip ? { zip: { file: `OpenSkydive-${version}.zip`, ...urls(version, `OpenSkydive-${version}.zip`), size: zip.size, sha256: zip.sha256 } } : {}),
  };
  if (exe) {
    const exeFile = `OpenSkydive-Setup-${version}.exe`;
    manifest.windows = { exe: exeFile, exe_sha256: exe.sha256, exe_size: exe.size };
    manifest.platforms.windows = {
      version, file: exeFile, ...urls(version, exeFile), stable_url: `${SITE}/${STABLE.windows}`, size: exe.size, sha256: exe.sha256,
      min_os: win?.min_os ?? null, arch: win?.arch ?? null, released_at: released,
      signature: win?.signature ?? null,
    };
  }
  return manifest;
}

// Aliyun OSS upload for release assets (docs/releasing.md). Uses OSS V1 HMAC-SHA1 signing with Node's
// built-in crypto and fetch (no third-party SDK). Bucket, endpoint and credentials come from env vars
// (OPENSKYDIVE_OSS_*) or an optional local config file outside the repository (~/.config/openskydive/release.json).
import { execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildManifest } from "./manifest.js";

export const DEFAULT_CONFIG = join(homedir(), ".config/openskydive/release.json");

function readKeychain(service) {
  if (process.platform !== "darwin" || !service) return null;
  try {
    return execFileSync("security", ["find-generic-password", "-s", service, "-w"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/** Loads OSS upload settings from env vars and the optional local release config file. Returns null if unconfigured. */
export function loadOssConfig(env = process.env, configPath = env.OPENSKYDIVE_RELEASE_CONFIG || DEFAULT_CONFIG) {
  let file = {};
  if (configPath && existsSync(configPath)) {
    try { file = JSON.parse(readFileSync(configPath, "utf8")).oss ?? {}; } catch { file = {}; }
  }
  const bucket = env.OPENSKYDIVE_OSS_BUCKET || file.bucket || "";
  const endpoint = (env.OPENSKYDIVE_OSS_ENDPOINT || file.endpoint || "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const prefix = (env.OPENSKYDIVE_OSS_PREFIX || file.prefix || "").replace(/^\/+|\/+$/g, "");
  if (!bucket || !endpoint) return null;
  const accessKeyId = env.OPENSKYDIVE_OSS_ACCESS_KEY_ID || readKeychain(file.keychainId) || "";
  const accessKeySecret = env.OPENSKYDIVE_OSS_ACCESS_KEY_SECRET || readKeychain(file.keychainSecret) || "";
  if (!accessKeyId || !accessKeySecret) {
    throw new Error("OSS upload is configured (bucket/endpoint set) but AccessKey ID or Secret is missing");
  }
  return { bucket, endpoint, prefix, accessKeyId, accessKeySecret };
}

/** Builds an OSS V1 Authorization header (HMAC-SHA1). */
export function signOssV1({ method, contentMd5 = "", contentType = "", date, bucket, key, accessKeyId, accessKeySecret }) {
  const canonicalResource = `/${bucket}/${key}`;
  const stringToSign = `${method}\n${contentMd5}\n${contentType}\n${date}\n${canonicalResource}`;
  const signature = createHmac("sha1", accessKeySecret).update(stringToSign).digest("base64");
  return `OSS ${accessKeyId}:${signature}`;
}

/** Uploads a Buffer to OSS via signed HTTP PUT with Content-MD5 integrity verification. */
export async function putObject(cfg, { key, body, contentType, cacheControl }, fetchImpl = fetch) {
  const objectKey = cfg.prefix ? `${cfg.prefix}/${key.replace(/^\/+/, "")}` : key.replace(/^\/+/, "");
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const contentMd5 = createHash("md5").update(buf).digest("base64");
  const date = new Date().toUTCString();
  const authorization = signOssV1({
    method: "PUT",
    contentMd5,
    contentType,
    date,
    bucket: cfg.bucket,
    key: objectKey,
    accessKeyId: cfg.accessKeyId,
    accessKeySecret: cfg.accessKeySecret,
  });
  const url = `https://${cfg.bucket}.${cfg.endpoint}/${objectKey}`;
  const headers = {
    Authorization: authorization,
    Date: date,
    "Content-MD5": contentMd5,
    "Content-Type": contentType,
    "Content-Length": String(buf.length),
  };
  if (cacheControl) headers["Cache-Control"] = cacheControl;
  const res = await fetchImpl(url, { method: "PUT", headers, body: buf });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`OSS PUT ${objectKey} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return { key: objectKey, size: buf.length, etag: res.headers.get("etag") };
}

/**
 * Builds the latest.json manifest describing a published release's versioned installers (src/release/manifest.js):
 * the legacy keys the download edge reads, plus schema 2's `platforms` with the signature facts in `mac` and `win`.
 */
export function buildLatestManifest({ version, publishedAt, dmg, zip, exe, mac = null, win = null }) {
  return buildManifest({ version, publishedAt, dmg, zip, exe, mac, win });
}

const IMMUTABLE = "public, max-age=31536000, immutable";
const MANIFEST_CACHE = "public, max-age=60, must-revalidate";

/** Uploads a release's versioned installers first, then latest.json so the manifest never names an unuploaded file. */
export async function uploadReleaseToOss(cfg, { version, publishedAt, dmgPath, zipPath, exePath, facts = {} }, fetchImpl = fetch) {
  const uploaded = [];
  const uploadFile = async (filePath, name, contentType) => {
    const body = readFileSync(filePath);
    const sha256 = createHash("sha256").update(body).digest("hex");
    const size = statSync(filePath).size;
    const res = await putObject(cfg, { key: name, body, contentType, cacheControl: IMMUTABLE }, fetchImpl);
    uploaded.push({ name, key: res.key, size, sha256 });
    return { size, sha256 };
  };
  const dmg = await uploadFile(dmgPath, `OpenSkydive-${version}.dmg`, "application/x-apple-diskimage");
  const zip = zipPath ? await uploadFile(zipPath, `OpenSkydive-${version}.zip`, "application/zip") : null;
  const exe = exePath ? await uploadFile(exePath, `OpenSkydive-Setup-${version}.exe`, "application/vnd.microsoft.portable-executable") : null;
  const manifest = buildLatestManifest({ version, publishedAt, dmg, zip, exe, mac: facts.mac, win: facts.win });
  const manifestRes = await putObject(cfg, {
    key: "latest.json",
    body: `${JSON.stringify(manifest, null, 2)}\n`,
    contentType: "application/json; charset=utf-8",
    cacheControl: MANIFEST_CACHE,
  }, fetchImpl);
  uploaded.push({ name: "latest.json", key: manifestRes.key, size: manifestRes.size });
  return { manifest, uploaded };
}

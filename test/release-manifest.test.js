import assert from "node:assert/strict";
import test from "node:test";
import { buildManifest, certificateTable, compareVersions, innoArch, innoMinVersion, signerName, MANIFEST_SCHEMA } from "../src/release/manifest.js";
import { assertNotOlder, verifyManifest } from "../src/release/latest.js";

const dmg = { size: 10, sha256: "d".repeat(64) }, zip = { size: 11, sha256: "z".repeat(64) }, exe = { size: 12, sha256: "e".repeat(64) };
const mac = { bundle_id: "fun.brezza.openskydive.app", version: "0.1.48", min_os: "14.0", arch: ["arm64"],
  signature: { signed: true, type: "developer-id", team_id: "TEAM123456", authority: "Developer ID Application: X (TEAM123456)", notarized: true } };
const win = { min_os: "10.0.19041", arch: ["x64"], signature: { signed: false, publisher: null } };

test("buildManifest keeps the legacy keys the download edge reads and adds schema 2 platforms", () => {
  const m = buildManifest({ version: "0.1.48", publishedAt: "2026-12-23T00:00:00Z", dmg, zip, exe, mac, win });
  assert.equal(m.schema, MANIFEST_SCHEMA);
  assert.equal(m.mac.dmg, "OpenSkydive-0.1.48.dmg");
  assert.equal(m.windows.exe, "OpenSkydive-Setup-0.1.48.exe");
  assert.equal(m.mac.dmg_sha256, dmg.sha256);
  const p = m.platforms.macos;
  assert.equal(p.url, "https://openskydive.bot/download/OpenSkydive-0.1.48.dmg");
  assert.equal(p.stable_url, "https://openskydive.bot/download/OpenSkydive.dmg");
  assert.deepEqual([p.size, p.sha256, p.min_os, p.released_at], [10, dmg.sha256, "14.0", "2026-12-23T00:00:00Z"]);
  assert.deepEqual([p.signature.team_id, p.signature.bundle_id, p.signature.notarized], ["TEAM123456", "fun.brezza.openskydive.app", true]);
  const w = m.platforms.windows;
  assert.deepEqual([w.size, w.min_os, w.signature.signed, w.signature.publisher], [12, "10.0.19041", false, null]);
  assert.equal(w.mirrors.github, "https://github.com/Mars-CRM-Agent/OpenSkydive/releases/download/v0.1.48/OpenSkydive-Setup-0.1.48.exe");
});

test("buildManifest refuses an app whose version differs from the release", () => {
  assert.throws(() => buildManifest({ version: "0.1.49", dmg, mac }), /0\.1\.48, not 0\.1\.49/);
});

test("Inno Setup script facts", () => {
  const iss = "[Setup]\nArchitecturesAllowed=x64compatible\nMinVersion=10.0.19041\n";
  assert.equal(innoMinVersion(iss), "10.0.19041");
  assert.deepEqual(innoArch(iss), ["x64"]);
});

function pe({ certOffset = 0, certSize = 0, blob = null } = {}) {
  const buf = Buffer.alloc(0x400);
  buf.writeUInt16LE(0x5a4d, 0); buf.writeUInt32LE(0x80, 0x3c); buf.writeUInt32LE(0x4550, 0x80);
  buf.writeUInt16LE(0x8664, 0x84); buf.writeUInt16LE(0x20b, 0x98);
  buf.writeUInt32LE(certOffset, 0x98 + 112 + 32); buf.writeUInt32LE(certSize, 0x98 + 112 + 36);
  if (blob) { buf.writeUInt32LE(blob.length + 8, certOffset); blob.copy(buf, certOffset + 8); }
  return buf;
}

test("certificateTable finds the Authenticode blob or reports none", () => {
  assert.equal(certificateTable(pe()), null);
  const blob = Buffer.from("pkcs7-bytes");
  assert.deepEqual(certificateTable(pe({ certOffset: 0x300, certSize: blob.length + 8, blob })), blob);
  assert.throws(() => certificateTable(Buffer.alloc(0x100)), /not a PE file/);
});

test("signerName picks the leaf certificate's common name", () => {
  const out = "subject=C=US, O=Microsoft Corporation, CN=Microsoft ID Verified CS EOC CA 01\nissuer=C=US, CN=Microsoft ID Verified Code Signing PCA 2021\n\n" +
    "subject=C=SG, O=Mars Data Pte Ltd, CN=Mars Data Pte Ltd\nissuer=C=US, O=Microsoft Corporation, CN=Microsoft ID Verified CS EOC CA 01\n";
  assert.equal(signerName(out), "Mars Data Pte Ltd");
});

test("versions compare numerically and an older version never replaces a newer manifest", () => {
  assert.equal(compareVersions("0.1.10", "0.1.9"), 1);
  assert.equal(compareVersions("0.1.9", "0.1.9"), 0);
  assert.throws(() => assertNotOlder({ version: "0.1.48" }, "0.1.47"), /refusing/);
  assertNotOlder({ version: "0.1.48" }, "0.1.47", { force: true });
  assertNotOlder(null, "0.1.47");
  assertNotOlder({ version: "0.1.47" }, "0.1.48");
});

test("verifyManifest compares every URL's bytes with the manifest", async () => {
  const body = Buffer.from("installer");
  const { createHash } = await import("node:crypto");
  const sha = createHash("sha256").update(body).digest("hex");
  const m = { platforms: { macos: { url: "https://a/x.dmg", stable_url: "https://a/s.dmg", mirrors: { cn: "https://cn/x.dmg" }, size: body.length, sha256: sha } } };
  const fetchImpl = async (url) => {
    const bytes = url.includes("cn") ? Buffer.from("stale") : body;
    return { ok: true, status: 200, url, body: (async function* () { yield bytes; })() };
  };
  const r = await verifyManifest(m, { fetchImpl });
  assert.equal(r.ok, false);
  assert.deepEqual(r.rows.map((x) => [x.via, x.ok]), [["url", true], ["stable_url", true], ["cn", false]]);
});

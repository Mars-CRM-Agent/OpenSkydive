#!/usr/bin/env node
// Uploads the built-in voice model files to the download CDN, the second source of src/voice/catalog.js.
// Run after adding or changing a built-in model. Needs the release OSS settings (docs/releasing.md).
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MODELS, runtimeFor } from "../src/voice/catalog.js";
import { download } from "../src/voice/fetch.js";
import { loadOssConfig, putObject } from "../src/release/oss.js";

const cfg = loadOssConfig();
if (!cfg) throw new Error("OSS upload is not configured (docs/releasing.md)");
const dir = mkdtempSync(join(tmpdir(), "osd-voice-mirror-"));
try {
  for (const p of [...MODELS, runtimeFor("win32", "x64").packages.at(-1)]) {
    const name = p.url.split("/").pop();
    const head = await fetch(p.mirrors[0], { method: "HEAD" });
    if (head.ok && Number(head.headers.get("content-length")) === p.size) { console.log(`present  ${name}`); continue; }
    const file = join(dir, name);
    await download(p.url, file, { sha256: p.sha256 });
    await putObject(cfg, { key: `voice/${name}`, body: readFileSync(file), contentType: "application/octet-stream",
      cacheControl: "public, max-age=31536000, immutable" });
    rmSync(file);
    console.log(`uploaded ${name}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

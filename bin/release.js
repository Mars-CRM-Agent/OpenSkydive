#!/usr/bin/env node
// OpenSkydive releases (docs/releasing.md). A release is published only after a person confirms it.
//   node bin/release.js status [--json]        shipped commits since the last v* tag, next version, candidate
//   node bin/release.js prepare [--notes-only] [--no-windows]
//                                              notarized candidate of origin/main from a fresh clone (no push),
//                                              plus its Windows installer built on OPENSKYDIVE_WIN_HOST
//   node bin/release.js publish --version X --yes [--unsigned-windows] [--skip-oss]
//                                              version commit, wait for its Windows tests (up to 40 min), then tag vX,
//                                              GitHub release and OSS CDN mirror; nothing is tagged unless they passed
//   node bin/release.js sync-cdn --version X [--force]
//                                              upload an already-published GitHub release's assets to OSS
//   node bin/release.js manifest --version X [--out <file>]
//                                              dry run: latest.json from that GitHub release's files, no upload
//   node bin/release.js verify-manifest [--url <latest.json url> | --file <path>] [--no-mirrors]
//                                              download every URL the manifest names and compare size and sha256
//   node bin/release.js windows --version X [--ref <rev>] [--out <dir>]
//                                              trial Windows installer of any commit; touches no candidate
//   node bin/release.js discard                drop the ready candidate
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { currentManifest, verifyManifest } from "../src/release/latest.js";
import { MANIFEST_URL } from "../src/release/manifest.js";
import { discard, manifestOf, prepare, publish, status, syncCdn, STATE } from "../src/release/run.js";
import { buildWindows } from "../src/release/windows.js";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const [command, ...args] = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const print = (v) => console.log(JSON.stringify(v, null, flag("--json") ? 0 : 2));

try {
  if (command === "status") {
    const s = status(repo);
    print({ ...s, commits: s.commits.map((c) => ({ sha: c.sha.slice(0, 10), subject: c.subject })) });
  } else if (command === "prepare") {
    print(await prepare(repo, { notesOnly: flag("--notes-only"), windows: !flag("--no-windows") }));
  } else if (command === "publish") {
    const version = value("--version");
    if (!version || !flag("--yes")) throw new Error("publish needs --version <x.y.z> and --yes (a person confirmed this release)");
    print(await publish(repo, version, { unsignedWindows: flag("--unsigned-windows"), skipOss: flag("--skip-oss") }));
  } else if (command === "sync-cdn") {
    const version = value("--version");
    if (!version) throw new Error("sync-cdn needs --version <x.y.z>");
    print(await syncCdn(repo, version, { force: flag("--force") }));
  } else if (command === "manifest") {
    const version = value("--version");
    if (!version) throw new Error("manifest needs --version <x.y.z>");
    const dir = mkdtempSync(join(tmpdir(), `openskydive-manifest-${version}-`));
    try {
      const { manifest } = manifestOf(repo, version, dir);
      if (value("--out")) writeFileSync(resolve(value("--out")), `${JSON.stringify(manifest, null, 2)}\n`);
      print(manifest);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  } else if (command === "verify-manifest") {
    const manifest = value("--file") ? JSON.parse(readFileSync(resolve(value("--file")), "utf8")) : await currentManifest(value("--url") ?? MANIFEST_URL);
    if (!manifest) throw new Error(`no manifest at ${value("--url") ?? MANIFEST_URL}`);
    const result = await verifyManifest(manifest, { mirrors: !flag("--no-mirrors") });
    print(result);
    if (!result.ok) process.exitCode = 1;
  } else if (command === "windows") {
    const version = value("--version");
    if (!version) throw new Error("windows needs --version <x.y.z>");
    const rev = value("--ref") ?? "HEAD";
    const out = resolve(value("--out") ?? join(STATE, "windows-trial", version));
    print(await buildWindows({ src: repo, rev, version, outDir: out }));
  } else if (command === "discard") {
    print(discard());
  } else {
    console.error("usage: node bin/release.js status [--json] | prepare [--notes-only] [--no-windows] | publish --version X --yes [--unsigned-windows] [--skip-oss] | sync-cdn --version X [--force] | manifest --version X [--out <file>] | verify-manifest [--url U | --file F] [--no-mirrors] | windows --version X [--ref <rev>] [--out <dir>] | discard");
    process.exit(2);
  }
} catch (error) {
  console.error(`release: ${error.message}`);
  process.exit(1);
}

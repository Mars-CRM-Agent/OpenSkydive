// Release steps: status, prepare (a notarized candidate from a fresh clone of origin/main), publish (only on
// an explicit confirmation and a passing Windows test run) and discard. A candidate lives in ~/.local/state/openskydive/release until it is
// published or replaced; publish refuses a candidate whose base is no longer origin/main (docs/releasing.md).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { addEntry } from "./changelog.js";
import { loadOssConfig, uploadReleaseToOss } from "./oss.js";
import { bumpVersion, draftNotes, nextVersion, shipped } from "./plan.js";
import { pruneReleases } from "./prune.js";
import { buildWindows } from "./windows.js";
import { requireWindowsBuild } from "./windows-ci.js";

export const REPO = "Mars-CRM-Agent/OpenSkydive";
const URL = `https://github.com/${REPO}`;
export const STATE = process.env.OPENSKYDIVE_RELEASE_DIR || join(homedir(), ".local/state/openskydive/release");
const CANDIDATE = join(STATE, "candidate.json");

// With inherited stdout execFileSync returns null, so such a step yields "".
const sh = (cmd, args, opts = {}) => (execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }) ?? "").trim();
const git = (repo, ...args) => sh("git", ["-C", repo, ...args]);
const log = (line) => process.stderr.write(`release: ${line}\n`);

export function readCandidate() {
  try { return JSON.parse(readFileSync(CANDIDATE, "utf8")); } catch { return null; }
}

/** Shared hard release hold file (~/.local/state/openskydive/release-hold.json). */
export function holdPath() {
  return join(homedir(), ".local/state/openskydive/release-hold.json");
}

/**
 * Reads the shared release hold file. File existence alone enables the hold; corrupt or unreadable files fail closed
 * as held. Returns null only when the file does not exist (ENOENT).
 */
export function readReleaseHold() {
  const path = holdPath();
  try {
    lstatSync(path);
  } catch (err) {
    if (err && err.code === "ENOENT") return null;
    return {
      active: true,
      path,
      corrupt: true,
      error: `stat failed: ${err?.message ?? String(err)}`,
      reason: `release hold file unreadable: ${err?.message ?? String(err)}`,
    };
  }
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    return {
      active: true,
      path,
      corrupt: true,
      error: `read failed: ${err?.message ?? String(err)}`,
      reason: `release hold file unreadable: ${err?.message ?? String(err)}`,
    };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        active: true,
        path,
        corrupt: true,
        error: "expected JSON object",
        reason: "release hold file corrupt (expected JSON object)",
      };
    }
    const reason = typeof parsed.reason === "string" && parsed.reason.trim()
      ? parsed.reason.trim()
      : "release hold active (no reason specified)";
    return { ...parsed, active: true, path, reason };
  } catch (err) {
    return {
      active: true,
      path,
      corrupt: true,
      error: `invalid JSON: ${err?.message ?? String(err)}`,
      reason: `release hold file corrupt: ${err?.message ?? String(err)}`,
    };
  }
}

function assertNoReleaseHold(stage) {
  const hold = readReleaseHold();
  if (!hold) return;
  const parts = [`release hold active (${stage}): ${hold.reason}`];
  if (hold.by) parts.push(`by ${hold.by}`);
  if (hold.at) parts.push(`at ${hold.at}`);
  if (hold.until_note) parts.push(`(${hold.until_note})`);
  parts.push(`[${hold.path}]`);
  throw new Error(parts.join(" "));
}

/** Shipped commits on origin/main since the last v* tag, the next version and whether a candidate is due. */
export function status(repo) {
  git(repo, "fetch", "-q", "origin", "--tags", "--force");
  const head = git(repo, "rev-parse", "origin/main");
  let lastTag = null;
  try { lastTag = git(repo, "describe", "--tags", "--abbrev=0", "--match", "v*", "origin/main"); } catch { /* first release */ }
  const commits = [];
  if (lastTag) {
    const raw = git(repo, "log", "--format=%H%x1f%s%x1f%b%x1e", `${lastTag}..origin/main`);
    for (const rec of raw.split("\x1e").map((r) => r.trim()).filter(Boolean)) {
      const [sha, subject, body] = rec.split("\x1f");
      if (/^release: v/.test(subject)) continue;
      const files = git(repo, "diff-tree", "--no-commit-id", "--name-only", "-r", sha).split("\n").filter(Boolean);
      if (shipped(files)) commits.push({ sha, subject, body });
    }
  }
  const pkg = JSON.parse(git(repo, "show", "origin/main:package.json"));
  const candidate = readCandidate();
  const pending = candidate?.state === "ready" ? candidate : null;
  const changed = lastTag ? commits.length > 0 : true;
  return { head, last_tag: lastTag, next_version: nextVersion(lastTag, pkg.version), commits, candidate: pending,
    due: changed && !(pending && pending.base === head), hold: readReleaseHold() };
}

/** Builds a notarized candidate of origin/main from a fresh clone, and its Windows installer; never pushes. */
export async function prepare(repo, { notesOnly = false, windows = true } = {}) {
  const s = status(repo);
  if (!s.due) throw new Error(s.candidate ? `candidate v${s.candidate.version} already covers ${s.head.slice(0, 7)}` : "nothing shipped since the last release");
  const version = s.next_version;
  const dir = join(STATE, version);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const notes = join(dir, "notes.md");
  writeFileSync(notes, s.last_tag ? draftNotes(version, s.commits, URL, { windows })
    : `# OpenSkydive v${version}\n\nFirst release of the macOS app, signed and notarized${windows ? ", and of the Windows installer" : ""}.\n`);
  if (notesOnly) return { version, notes };
  const src = join(dir, "src");
  log(`clone ${URL} at ${s.head.slice(0, 7)}`);
  sh("git", ["clone", "-q", "--reference", repo, URL, src]);
  git(src, "checkout", "-q", "-B", "main", s.head);
  const pkgText = readFileSync(join(src, "package.json"), "utf8");
  let commit = s.head;
  if (JSON.parse(pkgText).version !== version) {
    const lockPath = join(src, "package-lock.json");
    const bumped = bumpVersion(pkgText, existsSync(lockPath) ? readFileSync(lockPath, "utf8") : null, version);
    writeFileSync(join(src, "package.json"), bumped.pkg);
    if (bumped.lock) writeFileSync(lockPath, bumped.lock);
    git(src, "commit", "-q", "-m", `release: v${version}`, "-m",
      `Changes:\n- package.json, package-lock.json: version ${version}.\n\nValidation:\n- npm test and app/build.sh --notarize on this commit before publishing.\n\nImpact:\n- Tag v${version} and its GitHub release point here.\n\nTraceability:\n- node bin/release.js prepare / publish (docs/releasing.md).`,
      "--", "package.json", "package-lock.json");
    commit = git(src, "rev-parse", "HEAD");
  }
  log("npm ci"); sh("npm", ["ci", "--no-audit", "--no-fund"], { cwd: src, stdio: ["ignore", "inherit", "inherit"] });
  log("npm test"); sh("npm", ["test"], { cwd: src, stdio: ["ignore", "inherit", "inherit"] });
  if (!process.env.NOTARY_PROFILE && !(process.env.NOTARY_KEY_PATH && process.env.NOTARY_KEY_ID && process.env.NOTARY_ISSUER_ID)) {
    throw new Error("set NOTARY_PROFILE or NOTARY_KEY_PATH, NOTARY_KEY_ID and NOTARY_ISSUER_ID (app/build.sh --notarize)");
  }
  log("app/build.sh --notarize"); sh(join(src, "app/build.sh"), ["--notarize"], { cwd: src, stdio: ["ignore", "inherit", "inherit"] });
  const zip = join(dir, `OpenSkydive-${version}.zip`);
  copyFileSync(join(src, "app/build", `OpenSkydive-${version}.zip`), zip);
  const sha256 = createHash("sha256").update(readFileSync(zip)).digest("hex");
  // The disk image the home page offers Mac visitors (app/dmg.sh: signed, notarized, stapled).
  const dmg = join(dir, `OpenSkydive-${version}.dmg`);
  log("app/dmg.sh"); sh(join(src, "app/dmg.sh"), ["--out", dmg], { cwd: src, stdio: ["ignore", "inherit", "inherit"] });
  const dmg_sha256 = createHash("sha256").update(readFileSync(dmg)).digest("hex");
  // The Windows installer of the same commit, built on a Windows host (src/release/windows.js).
  const win = windows ? await buildWindows({ src, rev: commit, version, outDir: join(dir, "windows") }) : null;
  const candidate = { version, base: s.head, commit, zip, sha256, dmg, dmg_sha256, notes, windows: win, app: join(src, "app/build/OpenSkydive.app"),
    commits: s.commits.map((c) => c.sha), created_at: new Date().toISOString(), state: "ready" };
  writeFileSync(CANDIDATE, `${JSON.stringify(candidate, null, 2)}\n`);
  return candidate;
}

/**
 * Publishes the ready candidate: version commit to main, then, once the osd-windows run of that commit passed
 * (windows-ci.js; no flag skips it), tag, GitHub release, and OSS CDN upload (when configured). After a stop at the
 * gate the version commit stays on main and publish can be run again for the same candidate.
 */
export async function publish(repo, version, { unsignedWindows = false, skipOss = false } = {}, { gate = requireWindowsBuild, gh = (args) => sh("gh", args) } = {}) {
  assertNoReleaseHold("before publish");
  const c = readCandidate();
  if (!c || c.state !== "ready") throw new Error("no ready candidate (node bin/release.js prepare)");
  if (c.version !== version) throw new Error(`the ready candidate is v${c.version}, not v${version}`);
  git(repo, "fetch", "-q", "origin");
  const head = git(repo, "rev-parse", "origin/main");
  if (head !== c.base && head !== c.commit) throw new Error(`origin/main moved from ${c.base.slice(0, 7)} to ${head.slice(0, 7)}; prepare again`);
  if (createHash("sha256").update(readFileSync(c.zip)).digest("hex") !== c.sha256) throw new Error("the candidate zip changed since prepare");
  if (!c.dmg || createHash("sha256").update(readFileSync(c.dmg)).digest("hex") !== c.dmg_sha256) throw new Error("the candidate disk image is missing or changed since prepare");
  const winAssets = windowsAssets(c, { unsignedWindows });
  // OpenSkydive.dmg is the same image under a fixed name, so releases/latest/download/OpenSkydive.dmg (the fallback
  // download) always names the newest release.
  const stable = join(STATE, version, "OpenSkydive.dmg");
  copyFileSync(c.dmg, stable);
  const src = join(STATE, version, "src");
  if (head !== c.commit) git(src, "push", "-q", "origin", `${c.commit}:refs/heads/main`);
  const windowsRun = await gate(c.commit, { log });
  log(`Windows tests passed: ${windowsRun.logUrl ?? windowsRun.id}`);
  assertNoReleaseHold("before tag and upload");
  git(src, "tag", "-a", `v${version}`, c.commit, "-m", `OpenSkydive v${version}`);
  git(src, "push", "-q", "origin", `v${version}`);
  const url = gh(["release", "create", `v${version}`, c.dmg, stable, c.zip, ...winAssets, "--repo", REPO, "--title", `OpenSkydive v${version}`,
    "--notes-file", c.notes, "--verify-tag"]);
  const publishedAt = new Date().toISOString();
  const changelog = recordChangelog(src, version, publishedAt.slice(0, 10), c.notes);
  let oss = null;
  if (!skipOss) {
    const ossCfg = loadOssConfig();
    if (ossCfg) {
      log(`upload v${version} assets to OSS (${ossCfg.bucket}/${ossCfg.prefix})`);
      oss = await uploadReleaseToOss(ossCfg, {
        version,
        publishedAt,
        dmgPath: c.dmg,
        zipPath: c.zip,
        exePath: c.windows?.setup ?? null,
      });
    }
  }
  const done = { ...c, state: "published", url, published_at: publishedAt, windows_run: windowsRun.logUrl ?? windowsRun.id, changelog, ...(oss ? { oss: oss.uploaded } : {}) };
  writeFileSync(CANDIDATE, `${JSON.stringify(done, null, 2)}\n`);
  // The release is out: a failed cleanup is reported, never thrown.
  try {
    log(`build output removed: ${pruneReleases(STATE).join(", ") || "none"}`);
  } catch (e) {
    log(`build output not removed: ${e.message}`);
  }
  return done;
}

/**
 * Adds the published notes to CHANGELOG.md in a docs-only commit on main (no new release is due for it). The
 * release is already out, so a failure is reported, not thrown: rerun by hand with the notes file.
 */
export function recordChangelog(src, version, date, notesPath) {
  try {
    // main may have moved while publish waited for the Windows tests.
    git(src, "pull", "-q", "--ff-only", "origin", "main");
    const path = join(src, "CHANGELOG.md");
    const before = existsSync(path) ? readFileSync(path, "utf8") : "";
    const after = addEntry(before, version, date, readFileSync(notesPath, "utf8"), URL);
    if (after === before) return "unchanged";
    writeFileSync(path, after);
    git(src, "add", "--", "CHANGELOG.md");
    git(src, "commit", "-q", "-m", `docs: changelog for v${version}`, "-m",
      `Changes:\n- CHANGELOG.md: the v${version} release notes.\n\nValidation:\n- The notes published with the GitHub release v${version}.\n\nImpact:\n- Documentation only; no release is due for it.\n\nTraceability:\n- node bin/release.js publish (docs/releasing.md).`,
      "--", "CHANGELOG.md");
    git(src, "push", "-q", "origin", "HEAD:refs/heads/main");
    return git(src, "rev-parse", "HEAD");
  } catch (e) {
    log(`CHANGELOG.md not updated: ${e.message.split("\n")[0]}`);
    return `failed: ${e.message.split("\n")[0]}`;
  }
}

/** Downloads a published GitHub release's assets into a temp directory, verifies digests, and uploads them to OSS. */
export async function syncCdn(version) {
  const ossCfg = loadOssConfig();
  if (!ossCfg) throw new Error("OSS upload is not configured (set OPENSKYDIVE_OSS_* or ~/.config/openskydive/release.json)");
  const meta = JSON.parse(sh("gh", ["release", "view", `v${version}`, "--repo", REPO, "--json", "publishedAt,assets"]));
  const byName = new Map(meta.assets.map((a) => [a.name, a]));
  const dmgName = `OpenSkydive-${version}.dmg`;
  const zipName = `OpenSkydive-${version}.zip`;
  const exeName = `OpenSkydive-Setup-${version}.exe`;
  if (!byName.has(dmgName)) throw new Error(`release v${version} is missing ${dmgName}`);
  const dir = mkdtempSync(join(tmpdir(), `openskydive-sync-${version}-`));
  try {
    const want = [dmgName, ...(byName.has(zipName) ? [zipName] : []), ...(byName.has(exeName) ? [exeName] : [])];
    for (const name of want) {
      log(`download ${name} from GitHub release v${version}`);
      sh("gh", ["release", "download", `v${version}`, "--repo", REPO, "--pattern", name, "--dir", dir]);
      const expected = byName.get(name)?.digest?.replace(/^sha256:/, "");
      if (expected) {
        const actual = createHash("sha256").update(readFileSync(join(dir, name))).digest("hex");
        if (actual !== expected) throw new Error(`${name} sha256 mismatch: expected ${expected}, got ${actual}`);
      }
    }
    log(`upload v${version} assets to OSS (${ossCfg.bucket}/${ossCfg.prefix})`);
    return await uploadReleaseToOss(ossCfg, {
      version,
      publishedAt: meta.publishedAt,
      dmgPath: join(dir, dmgName),
      zipPath: byName.has(zipName) ? join(dir, zipName) : null,
      exePath: byName.has(exeName) ? join(dir, exeName) : null,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The Windows installer twice: OpenSkydive-Setup-X.Y.Z.exe and OpenSkydive-Setup.exe (the fixed name the home
 * page links). Refuses a changed installer, and an unsigned one unless the person publishing says so.
 */
export function windowsAssets(c, { unsignedWindows = false } = {}) {
  if (!c.windows) return [];
  const w = c.windows;
  if (createHash("sha256").update(readFileSync(w.setup)).digest("hex") !== w.setup_sha256) throw new Error("the candidate Windows installer changed since prepare");
  if (!w.signed && !unsignedWindows) throw new Error("the Windows installer is not signed (docs/releasing.md, Windows signing); sign it, or pass --unsigned-windows once the founder accepts an unsigned installer");
  const stable = join(dirname(w.setup), "OpenSkydive-Setup.exe");
  copyFileSync(w.setup, stable);
  return [w.setup, stable];
}

export function discard() {
  const c = readCandidate();
  if (c?.state === "ready") writeFileSync(CANDIDATE, `${JSON.stringify({ ...c, state: "discarded" }, null, 2)}\n`);
  return c;
}

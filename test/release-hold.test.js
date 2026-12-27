// Hard release hold (~/.local/state/openskydive/release-hold.json):
// - status shows hold without failing;
// - publish rejects at startup (no push, no tag, no upload) when hold exists or is corrupt/unreadable;
// - publish rejects again after the Windows test gate if hold is enabled during the wait (no tag, no upload).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const noGit = (() => { try { execFileSync("git", ["--version"], { stdio: "ignore" }); return false; } catch { return "git is not installed"; } })();

function setupCandidateRepo(dir) {
  const origin = join(dir, "origin.git");
  const repo = join(dir, "repo");
  const state = join(dir, "state");
  const work = join(state, "9.9.9");
  const src = join(work, "src");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const id = ["-c", "user.email=t@example.invalid", "-c", "user.name=t"];
  writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "openskydive", version: "9.9.8" }));
  git(repo, "add", "package.json");
  git(repo, ...id, "commit", "-q", "-m", "init");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "origin", "main");
  const base = git(repo, "rev-parse", "HEAD");
  mkdirSync(work, { recursive: true });
  execFileSync("git", ["clone", "-q", origin, src]);
  git(src, "config", "user.email", "t@example.invalid");
  git(src, "config", "user.name", "t");
  git(src, "commit", "-q", "--allow-empty", "-m", "release: v9.9.9");
  const file = (name) => {
    const p = join(work, name);
    writeFileSync(p, name);
    return { p, sha: createHash("sha256").update(name).digest("hex") };
  };
  const zip = file("a.zip");
  const dmg = file("a.dmg");
  const notes = file("notes.md");
  const commit = git(src, "rev-parse", "HEAD");
  writeFileSync(join(state, "candidate.json"), JSON.stringify({
    version: "9.9.9",
    base,
    commit,
    zip: zip.p,
    sha256: zip.sha,
    dmg: dmg.p,
    dmg_sha256: dmg.sha,
    notes: notes.p,
    windows: null,
    state: "ready",
  }));
  return { origin, repo, state, src, base, commit };
}

function writeHold(homeDir, content) {
  const p = join(homeDir, ".local/state/openskydive/release-hold.json");
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
  return p;
}

test("release hold: absent, valid, corrupt, unreadable, and status visibility", { skip: noGit }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-hold-unit-"));
  const beforeState = process.env.OPENSKYDIVE_RELEASE_DIR;
  const beforeHome = process.env.HOME;
  const beforeUserProfile = process.env.USERPROFILE;
  try {
    process.env.HOME = dir;
    process.env.USERPROFILE = dir;
    const { origin, repo, state, src, base } = setupCandidateRepo(dir);
    process.env.OPENSKYDIVE_RELEASE_DIR = state;
    const { publish, readReleaseHold, status } = await import(`../src/release/run.js?hold-unit-${Date.now()}`);

    // Absent hold file.
    assert.equal(readReleaseHold(), null);
    assert.equal(status(repo).hold, null);

    // Valid hold file: status shows it; publish rejects before pushing, tagging, or uploading.
    const validHoldFile = writeHold(dir, JSON.stringify({
      reason: "payment safety #228",
      by: "test",
      at: "2026-12-27T09:00:00Z",
      until_note: "until fixed",
    }));
    const st = status(repo);
    assert.equal(st.hold.active, true);
    assert.equal(st.hold.path, validHoldFile);
    assert.equal(st.hold.reason, "payment safety #228");
    assert.equal(st.hold.by, "test");
    assert.equal(st.hold.until_note, "until fixed");

    const calls = [];
    let gateCalled = false;
    await assert.rejects(
      publish(repo, "9.9.9", { skipOss: true }, {
        gate: async () => { gateCalled = true; return { id: "b1" }; },
        gh: (args) => { calls.push(args); return "https://release"; },
      }),
      /release hold active \(before publish\): payment safety #228/,
    );
    assert.equal(gateCalled, false, "gate never runs when held at startup");
    assert.equal(calls.length, 0, "gh never runs when held");
    assert.equal(git(origin, "rev-parse", "main"), base, "version commit not pushed while held");
    assert.equal(git(origin, "tag", "--list"), "", "no tag created while held");
    assert.equal(git(src, "tag", "--list"), "", "no local tag created while held");

    // Corrupt JSON fails closed as held.
    const holdFile = writeHold(dir, "{not valid json");
    assert.equal(readReleaseHold().corrupt, true);
    await assert.rejects(
      publish(repo, "9.9.9", { skipOss: true }, { gate: async () => ({ id: "b1" }), gh: () => "https://release" }),
      /release hold active \(before publish\): release hold file corrupt/,
    );

    // Non-object JSON fails closed as held.
    writeFileSync(holdFile, "[]");
    assert.equal(readReleaseHold().corrupt, true);

    // Unreadable path (directory) fails closed as held.
    rmSync(holdFile);
    mkdirSync(holdFile);
    assert.equal(readReleaseHold().corrupt, true);
    await assert.rejects(
      publish(repo, "9.9.9", { skipOss: true }, { gate: async () => ({ id: "b1" }), gh: () => "https://release" }),
      /release hold active \(before publish\): release hold file unreadable/,
    );
  } finally {
    if (beforeState === undefined) delete process.env.OPENSKYDIVE_RELEASE_DIR; else process.env.OPENSKYDIVE_RELEASE_DIR = beforeState;
    if (beforeHome === undefined) delete process.env.HOME; else process.env.HOME = beforeHome;
    if (beforeUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = beforeUserProfile;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("release hold: enabled during Windows test wait stops before tagging and uploading", { skip: noGit }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-hold-mid-"));
  const beforeState = process.env.OPENSKYDIVE_RELEASE_DIR;
  const beforeHome = process.env.HOME;
  const beforeUserProfile = process.env.USERPROFILE;
  try {
    process.env.HOME = dir;
    process.env.USERPROFILE = dir;
    const { origin, repo, state, src } = setupCandidateRepo(dir);
    process.env.OPENSKYDIVE_RELEASE_DIR = state;
    const { publish } = await import(`../src/release/run.js?hold-mid-${Date.now()}`);

    const calls = [];
    const gateEnablesHold = async () => {
      writeHold(dir, JSON.stringify({
        reason: "hold enabled during windows wait",
        by: "ops",
        at: "2026-12-27T09:30:00Z",
      }));
      return { id: "b1", logUrl: "https://log/b1" };
    };
    await assert.rejects(
      publish(repo, "9.9.9", { skipOss: true }, {
        gate: gateEnablesHold,
        gh: (args) => { calls.push(args); return "https://release"; },
      }),
      /release hold active \(before tag and upload\): hold enabled during windows wait/,
    );
    assert.equal(calls.length, 0, "no GitHub release created");
    assert.equal(git(origin, "tag", "--list"), "", "no tag pushed to origin");
    assert.equal(git(src, "tag", "--list"), "", "no local tag created");
  } finally {
    if (beforeState === undefined) delete process.env.OPENSKYDIVE_RELEASE_DIR; else process.env.OPENSKYDIVE_RELEASE_DIR = beforeState;
    if (beforeHome === undefined) delete process.env.HOME; else process.env.HOME = beforeHome;
    if (beforeUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = beforeUserProfile;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI bin/release.js publish refuses under temp HOME when hold file exists", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-hold-cli-"));
  try {
    writeHold(dir, JSON.stringify({
      reason: "cli payment safety hold",
      by: "test",
      at: "2026-12-27T09:00:00Z",
    }));
    const res = spawnSync(process.execPath, [join(REPO_ROOT, "bin/release.js"), "publish", "--version", "9.9.9", "--yes"], {
      env: { ...process.env, HOME: dir, USERPROFILE: dir, OPENSKYDIVE_RELEASE_DIR: join(dir, "state") },
      encoding: "utf8",
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /release hold active \(before publish\): cli payment safety hold/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

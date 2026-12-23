import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordChangelog } from "../src/release/run.js";

const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8" }).trim();
// Releases are published from a checkout, so git is there; the Windows CI image has no git.
const noGit = (() => { try { execFileSync("git", ["--version"], { stdio: "ignore" }); return false; } catch { return "git is not installed"; } })();

test("publish records the notes in CHANGELOG.md as a pushed docs-only commit", { skip: noGit }, () => {
  const dir = mkdtempSync(join(tmpdir(), "osk-changelog-"));
  try {
    const origin = join(dir, "origin.git");
    const src = join(dir, "src");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
    execFileSync("git", ["init", "-q", "-b", "main", src]);
    git(src, "config", "user.email", "t@example.invalid");
    git(src, "config", "user.name", "t");
    writeFileSync(join(src, "a.txt"), "a\n");
    git(src, "add", "a.txt");
    git(src, "commit", "-q", "-m", "init");
    git(src, "remote", "add", "origin", origin);
    git(src, "push", "-q", "origin", "HEAD:refs/heads/main");
    const notes = join(dir, "notes.md");
    writeFileSync(notes, "# OpenSkydive v0.2.0\n\n## What's New\n\n- **Voice:** hold Fn.\n\n## Install\n\nDownload.\n");
    const sha = recordChangelog(src, "0.2.0", "2026-12-19", notes);
    assert.equal(git(origin, "rev-parse", "main"), sha);
    assert.equal(git(origin, "log", "-1", "--format=%s", "main"), "docs: changelog for v0.2.0");
    assert.equal(git(origin, "diff-tree", "--no-commit-id", "--name-only", "-r", "main"), "CHANGELOG.md");
    assert.match(readFileSync(join(src, "CHANGELOG.md"), "utf8"), /### What's New\n\n- \*\*Voice:\*\* hold Fn\./);
    assert.equal(recordChangelog(src, "0.2.0", "2026-12-20", notes), "unchanged");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The Cloud Build side of CI (ci/gcp): which pushes the installed trigger step accepts, and what windows.sh reports.
// The step and the script run in a Linux container, so these tests need bash and git (the Windows image has no git).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const CI = fileURLToPath(new URL("../ci/gcp/", import.meta.url));
const skip = (() => { try { execFileSync("git", ["--version"], { stdio: "ignore" }); execFileSync("bash", ["-c", "true"]); return process.platform === "win32" && "runs in a Linux container"; } catch { return "needs git and bash"; } })();
const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, "-c", "user.email=t@example.invalid", "-c", "user.name=t", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** The bash of a *.cloudbuild.yaml step as Cloud Build runs it ($$ is $). */
function step(name) {
  const text = readFileSync(join(CI, `${name}.cloudbuild.yaml`), "utf8");
  const block = /\n      - \|\n([\s\S]*?)\ntimeout:/.exec(text)[1];
  return block.replace(/^ {8}/gm, "").replaceAll("$$", "$");
}

function withRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), "osd-ci-"));
  try {
    const repo = join(dir, "repo");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    mkdirSync(join(repo, "ci/gcp"), { recursive: true });
    for (const s of ["windows", "site"]) writeFileSync(join(repo, `ci/gcp/${s}.sh`), 'echo "RAN $SHA at $(git rev-parse HEAD)"\n');
    git(repo, "add", "."); git(repo, "commit", "-q", "-m", "one");
    return fn({ dir, repo });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("the trigger step resolves an annotated tag to its commit and still refuses every other mismatch", { skip }, () => withRepo(({ dir, repo }) => {
  const one = git(repo, "rev-parse", "HEAD");
  git(repo, "tag", "-a", "v1.0.0", "-m", "v1.0.0");
  git(repo, "commit", "-q", "--allow-empty", "-m", "two");
  const two = git(repo, "rev-parse", "HEAD");
  git(repo, "tag", "-a", "v2.0.0", "-m", "v2.0.0");
  git(repo, "tag", "v2.0.1");
  git(repo, "switch", "-q", "-c", "side"); git(repo, "commit", "-q", "--allow-empty", "-m", "side");
  const side = git(repo, "rev-parse", "HEAD");
  git(repo, "switch", "-q", "main");
  const tag = (t) => git(repo, "rev-parse", t);
  assert.notEqual(tag("v1.0.0"), one, "an annotated tag has its own SHA");
  let n = 0;
  const run = (name, SHA, REF) => {
    const cwd = join(dir, `run${n++}`); mkdirSync(cwd);
    const r = spawnSync("bash", ["-c", step(name)], { cwd, encoding: "utf8", env: { ...process.env, SHA, REF, BEFORE: "", BUILD_ID: "b",
      GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${repo}.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/Mars-CRM-Agent/OpenSkydive.git" } });
    return r.status === 0 ? r.stdout.trim() : `refused: ${r.stdout.trim()}`;
  };
  for (const name of ["windows", "site"]) {
    assert.equal(run(name, tag("v1.0.0"), "refs/tags/v1.0.0"), `RAN ${one} at ${one}`, "the tag object, as GitHub sends it");
    assert.equal(run(name, two, "refs/tags/v2.0.1"), `RAN ${two} at ${two}`, "a lightweight tag");
    assert.equal(run(name, two, "refs/heads/main"), `RAN ${two} at ${two}`);
    assert.match(run(name, tag("v1.0.0"), "refs/tags/v2.0.0"), /^refused: .*is not on main or the tag refs\/tags\/v2\.0\.0/, "another tag's object");
    assert.match(run(name, "f".repeat(40), "refs/tags/v1.0.0"), /^refused/, "an object the repository has not");
    assert.match(run(name, side, "refs/heads/main"), /^refused/, "a commit outside main");
    assert.match(run(name, one, "refs/pull/1/head"), /^refused/);
  }
}));

test("windows.sh reports a full run with its exit code, and a skipped one as skipped", { skip }, () => withRepo(({ dir, repo }) => {
  for (const f of ["windows.sh", "config.sh"]) copyFileSync(join(CI, f), join(repo, "ci/gcp", f));
  writeFileSync(join(repo, "ci/gcp/run-tests.ps1"), "");
  git(repo, "add", "."); git(repo, "commit", "-q", "-m", "ci");
  const before = git(repo, "rev-parse", "HEAD");
  writeFileSync(join(repo, "README.md"), "x"); git(repo, "add", "."); git(repo, "commit", "-q", "-m", "docs");
  const sha = git(repo, "rev-parse", "HEAD");
  const bin = join(dir, "bin"), log = join(dir, "gcloud.log"); mkdirSync(bin);
  writeFileSync(join(bin, "gcloud"), `#!/bin/bash\necho "$*" >>"${log}"\ncase "$*" in *get-serial-port-output*) echo "x Metadata key(\\"windows-startup-script-ps1\\"), command(\\"powershell.exe\\"): OSD-CI RESULT $RESULT" ;; esac\n`);
  chmodSync(join(bin, "gcloud"), 0o755);
  const run = (BEFORE, RESULT) => {
    const out = mkdtempSync(join(dir, "out-"));
    const r = spawnSync("bash", ["ci/gcp/windows.sh"], { cwd: repo, encoding: "utf8", env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, SHA: sha, REF: "refs/heads/main", BEFORE, BUILD_ID: "12345678-9", BUILDER_OUTPUT: out, RESULT } });
    return [r.status, existsSync(join(out, "output")) ? JSON.parse(readFileSync(join(out, "output"), "utf8")) : null];
  };
  assert.deepEqual(run(before, "0"), [0, { tests: "skipped" }]);
  assert.equal(existsSync(log), false, "a skipped run starts no VM");
  assert.deepEqual(run("0".repeat(40), "0"), [0, { tests: "full", exit: 0 }]);
  assert.deepEqual(run("0".repeat(40), "1"), [1, { tests: "full", exit: 1 }]);
  assert.match(readFileSync(log, "utf8"), /instances create osd-ci-12345678[\s\S]*instances delete osd-ci-12345678/);
}));

// The Windows gate of a release (src/release/windows-ci.js) and publish behind it: no tag, no upload without a full,
// passing osd-windows run of the released commit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ciConfig, judge, readBuilds, requireWindowsBuild } from "../src/release/windows-ci.js";

const SHA = "a".repeat(40);
const out = (o) => ({ results: { buildStepOutputs: [Buffer.from(JSON.stringify(o)).toString("base64")] } });
const run = (status, o, extra = {}) => ({ id: "b1", status, createTime: "2026-12-23T10:00:00Z", logUrl: "https://log/b1",
  substitutions: { TRIGGER_NAME: "osd-windows", _SHA: SHA }, ...(o && out(o)), ...extra });
const FULL = { tests: "full", exit: 0 }, SKIP = { tests: "skipped" };

/** Runs the gate on a clock that only sleep moves; `reads` are the answers in turn, the last one repeated. */
async function gate(reads, opts = {}) {
  let t = 0, i = 0;
  const lines = [];
  const read = async (sha) => {
    assert.equal(sha, SHA);
    const r = reads[Math.min(i++, reads.length - 1)];
    if (r instanceof Error) throw r;
    return r;
  };
  const done = await requireWindowsBuild(SHA, { read, now: () => t, sleep: async (ms) => { t += ms; }, log: (l) => lines.push(l), ...opts })
    .then((build) => ({ build }), (error) => ({ error: error.message }));
  return { ...done, reads: i, minutes: t / 60000, lines };
}

test("pass: a full green run, also one that is still missing, queued or running at first", async () => {
  assert.equal((await gate([[run("SUCCESS", FULL)]])).build.id, "b1");
  const r = await gate([[], [run("QUEUED")], [run("WORKING")], [run("SUCCESS", FULL)]]);
  assert.equal(r.build.id, "b1");
  assert.equal(r.reads, 4);
  assert.match(r.lines.join("\n"), /no run yet[\s\S]*WORKING https:\/\/log\/b1/);
  const rerun = run("SUCCESS", FULL, { id: "b2", createTime: "2026-12-23T11:00:00Z" });
  assert.equal((await gate([[run("FAILURE"), rerun]])).build.id, "b2", "a rerun of a broken run counts");
});

test("fail: a red run stops at once with its status and link", async () => {
  for (const status of ["FAILURE", "TIMEOUT", "CANCELLED", "INTERNAL_ERROR", "EXPIRED"]) {
    const r = await gate([[run(status)]]);
    assert.match(r.error, new RegExp(`ended ${status} for aaaaaaa: https://log/b1\\. Nothing was tagged or uploaded`));
    assert.equal(r.reads, 1);
  }
  assert.equal(judge([run("FAILURE"), run("WORKING", null, { id: "b2" })]).state, "waiting", "a rerun is under way");
});

test("quick success: a run that skipped the tests, or does not say it ran them, is no pass", async () => {
  assert.match((await gate([[run("SUCCESS", SKIP)]])).error, /skipped the tests .* is not a pass, for aaaaaaa: https:\/\/log\/b1/);
  assert.match((await gate([[run("SUCCESS")]])).error, /finished without saying that it ran the tests/);
  assert.match((await gate([[run("SUCCESS", { tests: "full", exit: 1 })]])).error, /finished without saying/);
  assert.equal((await gate([[run("SUCCESS", SKIP), run("SUCCESS", FULL, { id: "b2" })]])).build.id, "b2");
});

test("timeout: no run, or one that never ends, stops at the limit", async () => {
  const none = await gate([[]]);
  assert.match(none.error, /did not finish within 40 minutes for aaaaaaa\. Nothing was tagged/);
  assert.ok(none.minutes <= 40 && none.minutes > 39);
  assert.match((await gate([[run("WORKING")]], { waitMs: 120_000 })).error, /within 2 minutes for aaaaaaa: https:\/\/log\/b1/);
});

test("unreadable: results that cannot be read are no pass; a short network failure is waited out", async () => {
  const down = new Error("Cloud Build answered HTTP 403");
  const r = await gate([down]);
  assert.match(r.error, /results could not be read \(Cloud Build answered HTTP 403\)/);
  assert.equal(r.reads, 5);
  assert.equal((await gate([down, down, [run("SUCCESS", FULL)]])).build.id, "b1");
});

test("the Cloud Build query names the trigger and the commit, and refuses an HTTP error", async () => {
  let asked;
  const fetch = async (url, o) => { asked = { url: new URL(url), auth: o.headers.authorization }; return { ok: true, json: async () => ({ builds: [run("SUCCESS", FULL), run("SUCCESS", FULL, { substitutions: { TRIGGER_NAME: "osd-site", _SHA: SHA } })] }) }; };
  assert.equal((await readBuilds(SHA, { fetch, token: () => "t0" })).length, 1, "another trigger's run is not the tests");
  const { project, region } = ciConfig();
  assert.equal(asked.url.pathname, `/v1/projects/${project}/locations/${region}/builds`);
  assert.equal(asked.url.searchParams.get("filter"), `substitutions.TRIGGER_NAME="osd-windows" AND substitutions._SHA="${SHA}"`);
  assert.equal(asked.auth, "Bearer t0");
  await assert.rejects(readBuilds(SHA, { fetch: async () => ({ ok: false, status: 401 }), token: () => "t" }), /HTTP 401/);
});

const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
// Releases are published from a checkout, so git is there; the Windows CI image has no git.
const noGit = (() => { try { execFileSync("git", ["--version"], { stdio: "ignore" }); return false; } catch { return "git is not installed"; } })();

test("publish pushes the version commit, and tags and uploads only after the gate passed", { skip: noGit }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-publish-"));
  const before = process.env.OPENSKYDIVE_RELEASE_DIR;
  const beforeHome = process.env.HOME;
  const beforeUserProfile = process.env.USERPROFILE;
  try {
    process.env.HOME = dir;
    process.env.USERPROFILE = dir;
    process.env.OPENSKYDIVE_RELEASE_DIR = join(dir, "state");
    const { publish } = await import(`../src/release/run.js?publish-${Date.now()}`);
    const origin = join(dir, "origin.git"), repo = join(dir, "repo"), work = join(dir, "state", "9.9.9"), src = join(work, "src");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    const id = ["-c", "user.email=t@example.invalid", "-c", "user.name=t"];
    git(repo, ...id, "commit", "-q", "--allow-empty", "-m", "init");
    git(repo, "remote", "add", "origin", origin);
    git(repo, "push", "-q", "origin", "main");
    mkdirSync(work, { recursive: true });
    execFileSync("git", ["clone", "-q", origin, src]);
    git(src, "config", "user.email", "t@example.invalid");
    git(src, "config", "user.name", "t");
    git(src, "commit", "-q", "--allow-empty", "-m", "release: v9.9.9");
    const file = (name) => { const p = join(work, name); writeFileSync(p, name); return { p, sha: createHash("sha256").update(name).digest("hex") }; };
    const zip = file("a.zip"), dmg = file("a.dmg"), notes = file("notes.md");
    const commit = git(src, "rev-parse", "HEAD");
    writeFileSync(join(dir, "state", "candidate.json"), JSON.stringify({ version: "9.9.9", base: git(repo, "rev-parse", "HEAD"), commit,
      zip: zip.p, sha256: zip.sha, dmg: dmg.p, dmg_sha256: dmg.sha, notes: notes.p, windows: null, state: "ready" }));
    const calls = [];
    const gh = (args) => { calls.push(args); return "https://release"; };
    const refuse = async (sha) => { assert.equal(sha, commit); assert.equal(git(origin, "rev-parse", "main"), commit, "the run needs the commit on main"); throw new Error("osd-windows ended FAILURE"); };
    for (let i = 0; i < 2; i++) await assert.rejects(publish(repo, "9.9.9", { skipOss: true }, { gate: refuse, gh }), /osd-windows ended FAILURE/);
    assert.deepEqual([calls.length, git(origin, "tag", "--list"), git(src, "tag", "--list")], [0, "", ""], "nothing tagged or uploaded");
    // The rerun passed: the same candidate publishes, also when main moved on while the gate waited.
    const pass = async () => {
      git(repo, "pull", "-q", "--ff-only", "origin", "main");
      git(repo, ...id, "commit", "-q", "--allow-empty", "-m", "another session");
      git(repo, "push", "-q", "origin", "main");
      return { id: "b1", logUrl: "https://log/b1" };
    };
    const done = await publish(repo, "9.9.9", { skipOss: true }, { gate: pass, gh });
    assert.equal(git(origin, "rev-parse", "v9.9.9^{commit}"), commit);
    assert.deepEqual([calls.length, calls[0].slice(0, 3), done.windows_run], [1, ["release", "create", "v9.9.9"], "https://log/b1"]);
    assert.equal(git(origin, "log", "-2", "--format=%s", "main"), "docs: changelog for v9.9.9\nanother session");
  } finally {
    if (before === undefined) delete process.env.OPENSKYDIVE_RELEASE_DIR; else process.env.OPENSKYDIVE_RELEASE_DIR = before;
    if (beforeHome === undefined) delete process.env.HOME; else process.env.HOME = beforeHome;
    if (beforeUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = beforeUserProfile;
    rmSync(dir, { recursive: true, force: true });
  }
});

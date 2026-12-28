// test/desk/steps.sh: the two-line step reports for desktop scripts that do not use run.js. The hostq calls are
// recorded by a stand-in; a missing hostq or a failing one never changes what the script does or returns.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const steps = join(dirname(fileURLToPath(import.meta.url)), "desk", "steps.sh");

function fakeHostq(dir, { fail = false, old = false } = {}) {
  const bin = join(dir, "hostq");
  const body = old
    ? 'echo "usage: hostq <command>"\necho "unknown subcommand: test" >&2\nexit 2'
    : fail
      ? "exit 3"
      : '[ "$2" = plan ] && echo t-fake-1\nexit 0';
  writeFileSync(bin, `#!/bin/sh\necho "$*" >> "${join(dir, "calls")}"\n${body}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

const script = `. "${steps}"
desk_plan ut-suite "open" "type" "check"
desk_step 1
desk_step 2
desk_result fail "no reply"
desk_step 3
desk_done
echo "job=$HOSTQ_TEST_JOB"
exit 7`;

for (const shell of ["/bin/bash", "/bin/zsh"].filter(existsSync)) {
  test(`${shell}: steps are registered, named and ended; the script's output and code are its own`, () => {
    const dir = mkdtempSync(join(tmpdir(), "osd-desk-steps-"));
    const r = spawnSync(shell, ["-c", script], { encoding: "utf8", env: { ...process.env, HOSTQ_TEST_JOB: "", DESK_HOSTQ: fakeHostq(dir) } });
    assert.equal(r.status, 7);
    assert.deepEqual(r.stdout.trim().split("\n"), ["第 1/3 步 open", "第 2/3 步 type", "第 3/3 步 check", "job=t-fake-1"]);
    const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
    assert.deepEqual(calls, [
      "test plan --suite ut-suite --step open --step type --step check",
      "test start 1",
      "test end 1 --result done",
      "test start 2",
      "test end 2 --result fail --note no reply",
      "test start 3",
      "test end 3 --result done",
      "test finish",
    ]);
  });

  test(`${shell}: no result given finishes 跑完待判; hostq missing or failing changes nothing`, () => {
    const dir = mkdtempSync(join(tmpdir(), "osd-desk-steps-"));
    const plain = `. "${steps}"\ndesk_plan s a b\ndesk_step 1\ndesk_step 2\ndesk_done\necho ok\nexit 0`;
    let r = spawnSync(shell, ["-c", plain], { encoding: "utf8", env: { ...process.env, HOSTQ_TEST_JOB: "", DESK_HOSTQ: fakeHostq(dir) } });
    assert.equal(r.status, 0);
    assert.match(readFileSync(join(dir, "calls"), "utf8"), /test finish --result unjudged\n$/);
    r = spawnSync(shell, ["-c", plain], { encoding: "utf8", env: { ...process.env, HOSTQ_TEST_JOB: "", DESK_HOSTQ: join(dir, "missing-hostq") } });
    assert.equal(r.status, 0);
    assert.deepEqual(r.stdout.trim().split("\n"), ["第 1/2 步 a", "第 2/2 步 b", "ok"]);
    const failing = mkdtempSync(join(tmpdir(), "osd-desk-steps-"));
    r = spawnSync(shell, ["-c", `set -euo pipefail\n${plain}`], { encoding: "utf8", env: { ...process.env, HOSTQ_TEST_JOB: "", DESK_HOSTQ: fakeHostq(failing, { fail: true }) } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), ["第 1/2 步 a", "第 2/2 步 b", "ok"]);
    const older = mkdtempSync(join(tmpdir(), "osd-desk-steps-"));
    r = spawnSync(shell, ["-c", `set -euo pipefail\n. "${steps}"\ndesk_plan s a b\ndesk_step 1\ndesk_done\necho "job=\${HOSTQ_TEST_JOB:-}"\nexit 5`], { encoding: "utf8", env: { ...process.env, HOSTQ_TEST_JOB: "", DESK_HOSTQ: fakeHostq(older, { old: true }) } });
    assert.equal(r.status, 5, r.stderr);
    assert.equal(r.stderr, "");
    assert.deepEqual(r.stdout.trim().split("\n"), ["第 1/2 步 a", "job="]);
  });
}

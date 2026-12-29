// scanTake (bench/compare-video/privacy.js) removes its osd-privacy-* frame directory when a signal interrupts it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Starting a node child and the fake ffmpeg can take tens of seconds on a host at full load (release prepare, 2026-12-24).
const START_MS = 60_000;

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const kill = (pid) => { try { process.kill(pid, "SIGKILL"); } catch {} };

// Windows cannot run the fake ffmpeg (an sh script) and ends a process on SIGTERM without running its handlers;
// scanTake itself only runs on macOS (ffmpeg with VideoToolbox).
const SKIP = process.platform === "win32" && "needs POSIX signals and sh";

test("scanTake removes osd-privacy-* temp dir on SIGTERM interruption", { skip: SKIP, timeout: START_MS + 30_000 }, async () => {
  const scratch = mkdtempSync(join(tmpdir(), "privacy-sigterm-test-"));
  const fakeBin = join(scratch, "bin");
  const marker = join(scratch, "dir-path.txt");
  const pidFile = join(scratch, "ffmpeg.pid");
  let child = null;
  try {
    // Fake ffmpeg records the osd-privacy-* directory from its last arg and its own pid, then waits to be interrupted.
    // It writes the marker through a rename, so the test never reads the file between its creation and its write.
    writeFileSync(
      join(scratch, "run.mjs"),
      `import { scanTake } from ${JSON.stringify(join(process.cwd(), "bench/compare-video/privacy.js"))};\n` +
        `await scanTake("dummy.mov", /foo/i, 0.5, null);\n`
    );
    mkdirSync(fakeBin, { recursive: true });
    writeFileSync(
      join(fakeBin, "ffmpeg"),
      `#!/bin/sh\necho $$ > ${JSON.stringify(pidFile)}\nfor last; do :; done\ndirname "$last" > ${JSON.stringify(marker + ".tmp")}\nmv ${JSON.stringify(marker + ".tmp")} ${JSON.stringify(marker)}\nexec sleep 30\n`
    );
    chmodSync(join(fakeBin, "ffmpeg"), 0o755);

    child = spawn(process.execPath, [join(scratch, "run.mjs")], {
      env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH}` },
      stdio: "ignore",
    });
    const exited = new Promise((resolve) => child.once("exit", resolve));

    const deadline = Date.now() + START_MS;
    while (!existsSync(marker) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(existsSync(marker), true, "fake ffmpeg should have recorded temp dir");
    const createdDir = readFileSync(marker, "utf8").trim();
    assert.match(createdDir, /osd-privacy-/);
    assert.equal(existsSync(createdDir), true, "temp dir should exist before SIGTERM");

    child.kill("SIGTERM");
    await exited;

    assert.equal(existsSync(createdDir), false, "temp dir should be removed on SIGTERM");
  } finally {
    // Pass or fail, leave no node child or fake ffmpeg behind.
    if (child && child.exitCode === null && child.signalCode === null) kill(child.pid);
    const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8").trim()) : 0;
    if (pid > 0 && alive(pid)) kill(pid);
    rmSync(scratch, { recursive: true, force: true });
  }
});

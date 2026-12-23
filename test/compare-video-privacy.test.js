import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("scanTake removes osd-privacy-* temp dir on SIGTERM interruption", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "privacy-sigterm-test-"));
  try {
    const fakeBin = join(scratch, "bin");
    const marker = join(scratch, "dir-path.txt");
    const fakeFfmpeg = join(fakeBin, "ffmpeg");
    // Fake ffmpeg records the osd-privacy-* directory from its last arg and waits to be interrupted.
    writeFileSync(
      join(scratch, "run.mjs"),
      `import { scanTake } from ${JSON.stringify(join(process.cwd(), "bench/compare-video/privacy.js"))};\n` +
        `await scanTake("dummy.mov", /foo/i, 0.5, null);\n`
    );
    const { mkdirSync } = await import("node:fs");
    mkdirSync(fakeBin, { recursive: true });
    writeFileSync(
      fakeFfmpeg,
      `#!/bin/sh\nfor last; do :; done\ndirname "$last" > ${JSON.stringify(marker)}\nsleep 30\n`
    );
    chmodSync(fakeFfmpeg, 0o755);

    const child = spawn(process.execPath, [join(scratch, "run.mjs")], {
      env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH}` },
      stdio: "ignore",
    });

    const deadline = Date.now() + 5000;
    while (!existsSync(marker) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(existsSync(marker), true, "fake ffmpeg should have recorded temp dir");
    const createdDir = readFileSync(marker, "utf8").trim();
    assert.match(createdDir, /osd-privacy-/);
    assert.equal(existsSync(createdDir), true, "temp dir should exist before SIGTERM");

    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));

    assert.equal(existsSync(createdDir), false, "temp dir should be removed on SIGTERM");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

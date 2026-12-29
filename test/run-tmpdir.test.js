import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const RUN_JS = join(dirname(fileURLToPath(import.meta.url)), "run.js");

test("test/run.js isolates TMPDIR and removes it on exit and SIGTERM", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "osd-run-verify-"));
  try {
    const marker1 = join(scratch, "pass-tmp.txt");
    const passTest = join(scratch, "pass.test.mjs");
    writeFileSync(
      passTest,
      `import test from "node:test";\n` +
        `import { mkdtempSync, writeFileSync } from "node:fs";\n` +
        `import { tmpdir } from "node:os";\n` +
        `import { join } from "node:path";\n` +
        `test("leaks inside runTmp", () => {\n` +
        `  const d = mkdtempSync(join(tmpdir(), "osd-queue-"));\n` +
        `  writeFileSync(${JSON.stringify(marker1)}, d);\n` +
        `});\n`
    );
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, [RUN_JS, passTest], { encoding: "utf8", env: childEnv });
    assert.equal(r.status, 0, r.stderr);
    const leakedPath = readFileSync(marker1, "utf8").trim();
    assert.match(leakedPath, /osd-test-run-/);
    assert.equal(existsSync(leakedPath), false, "leaked test dir must be removed when run.js exits");

    // Windows has no catchable SIGTERM: child.kill("SIGTERM") ends the process at once, so no
    // handler can run there. The signal cleanup is checked on POSIX only.
    if (process.platform === "win32") return;

    const marker2 = join(scratch, "sig-tmp.txt");
    const hangTest = join(scratch, "hang.test.mjs");
    writeFileSync(
      hangTest,
      `import test from "node:test";\n` +
        `import { mkdtempSync, writeFileSync } from "node:fs";\n` +
        `import { tmpdir } from "node:os";\n` +
        `import { join } from "node:path";\n` +
        `test("waits for SIGTERM", async () => {\n` +
        `  const d = mkdtempSync(join(tmpdir(), "osd-fb-"));\n` +
        `  writeFileSync(${JSON.stringify(marker2)}, d);\n` +
        `  await new Promise((r) => setTimeout(r, 30000));\n` +
        `});\n`
    );
    const child = spawn(process.execPath, [RUN_JS, hangTest], { stdio: "ignore", env: childEnv });
    const deadline = Date.now() + 5000;
    while (!existsSync(marker2) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    assert.equal(existsSync(marker2), true, "hang test should have written its temp dir");
    const sigPath = readFileSync(marker2, "utf8").trim();
    assert.equal(existsSync(sigPath), true);
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
    assert.equal(existsSync(sigPath), false, "runTmp must be removed on SIGTERM");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

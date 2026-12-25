// test/no-real-apps.js: under `npm test`, starting a real app is refused and recorded, so run.js fails
// the run even when the code under test swallows the error. The app name is one no Mac has, so a
// broken guard still starts nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const guard = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "no-real-apps.js")).href;
const probe = `
import { execFile, execFileSync, exec } from "node:child_process";
const out = [];
for (const go of [
  () => execFileSync("open", ["-g", "-a", "OpenSkydiveNoSuchApp"]),
  () => execFile("/usr/bin/open", ["-b", "fun.brezza.no-such-app"]),
  () => exec("open -a OpenSkydiveNoSuchApp"),
]) { try { go(); out.push("ran"); } catch (e) { out.push(e.message.includes("never starts a real app") ? "refused" : e.message); } }
console.log(JSON.stringify(out));
`;

test("starting a real app under npm test is refused and recorded for run.js", () => {
  const log = join(mkdtempSync(join(tmpdir(), "osd-real-apps-")), "real-apps.log");
  const env = { ...process.env, NODE_OPTIONS: `--import=${guard}`, OSD_REAL_APP_LOG: log };
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", probe], { env, encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), ["refused", "refused", "refused"]);
  const seen = readFileSync(log, "utf8");
  assert.match(seen, /open -g -a OpenSkydiveNoSuchApp/);
  assert.match(seen, /\/usr\/bin\/open -b fun\.brezza\.no-such-app/);
  assert.match(seen, /open -a OpenSkydiveNoSuchApp/);
});

test("other commands still run under the guard", () => {
  const log = join(mkdtempSync(join(tmpdir(), "osd-real-apps-")), "real-apps.log");
  const env = { ...process.env, NODE_OPTIONS: `--import=${guard}`, OSD_REAL_APP_LOG: log };
  const out = execFileSync(process.execPath, ["-e", "console.log(require('node:child_process').execFileSync(process.execPath, ['-p', '6*7'], { encoding: 'utf8' }).trim())"], { env, encoding: "utf8" });
  assert.equal(out.trim(), "42");
});

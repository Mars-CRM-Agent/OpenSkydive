// Loaded into every `npm test` process (test/run.js puts it in NODE_OPTIONS): a unit test must never
// start a real app. On 2026-12-25 test/repeat.test.js reached darwin.js openApp, ran `open -g -a
// Calculator`, and Calculator came to the front on the M5 at every `npm test`. This refuses macOS
// `open` and writes who asked to OSD_REAL_APP_LOG; run.js then fails the run. Throwing alone is not
// enough: the agent loop turns a failed open_app into tool text and the test still passes.
// A test that needs a real app is a live test (test/e2e-*.js, through the live queue), not a unit test.
import cp from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const LOG = process.env.OSD_REAL_APP_LOG;
const launches = (cmd) => /^(\/usr\/bin\/)?open$/.test(cmd) || /^(\/usr\/bin\/)?open\s/.test(cmd);

if (LOG) {
  for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync"]) {
    const real = cp[name];
    cp[name] = function (cmd, args, ...rest) {
      if (typeof cmd === "string" && launches(cmd.trim())) {
        const what = [cmd, ...(Array.isArray(args) ? args : [])].join(" ");
        const where = new Error().stack.split("\n").slice(2, 12).join("\n");
        appendFileSync(LOG, `${process.argv[1] ?? "?"}: ${what}\n${where}\n\n`);
        throw new Error(`npm test never starts a real app (${what}): use a fake executor or launcher`);
      }
      return real.call(this, cmd, args, ...rest);
    };
  }
  syncBuiltinESMExports();
}

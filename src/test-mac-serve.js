// `openskydive queue --serve`: node test-mac-serve.js <checkout> -- <command>
// Runs the command beside a service of the checkout on a free port and names it in OPENSKYDIVE_TEST_URL, so a live
// check of the service (test/e2e-http.js) tests the code it was sent with, not the app installed on the test Mac.
// The service reads a copy of that Mac's config and has no account of its own: it never spends its user's credits.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { platform } from "./platform/index.js";

const [root, , cmd, ...args] = process.argv.slice(2);
const port = await new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
// Short on purpose: a unix socket path holds at most 103 characters.
const dir = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "osd-serve-"));
const config = join(dir, "config.json");
if (existsSync(platform.configFile())) copyFileSync(platform.configFile(), config);
const url = `http://127.0.0.1:${port}`;
const service = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], {
  cwd: root, stdio: ["ignore", "ignore", "inherit"],
  env: { ...process.env, OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_CONFIG: config, OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json"), OPENSKYDIVE_NATIVE_SOCKET: join(dir, "native.sock") },
});
let code = 75, child = null;
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => (child ? child.kill(s) : service.kill(s)));
let up = false;
for (let i = 0; i < 80 && !up && service.exitCode === null; i++) {
  up = await fetch(`${url}/health`).then((r) => r.ok, () => false);
  if (!up) await new Promise((ok) => setTimeout(ok, 250));
}
if (up) {
  console.log(`openskydive queue: the checkout's service answers at ${url}`);
  child = spawn(cmd, args, { stdio: "inherit", env: { ...process.env, OPENSKYDIVE_TEST_URL: url } });
  code = await new Promise((ok) => { child.on("error", (e) => { console.error(e.message); ok(127); }); child.on("exit", (c, s) => ok(c ?? 128 + (constants.signals[s] ?? 0))); });
} else console.error("openskydive queue: the checkout's service did not start");
if (service.exitCode === null) { const gone = new Promise((ok) => service.on("exit", ok)); service.kill("SIGTERM"); await Promise.race([gone, new Promise((ok) => setTimeout(ok, 5000))]); service.kill("SIGKILL"); }
rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
process.exit(code);

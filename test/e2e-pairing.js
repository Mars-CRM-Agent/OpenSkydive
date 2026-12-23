// Live check of pairing, the paired command bar and the sign-in handoff (docs/clients/pairing.md) against a real
// service process in a throwaway profile (its own HOME / LOCALAPPDATA and port) and the fake account server, so the
// resident service, its state and any real account are never touched. No model is called and no credit is spent.
//   node test/e2e-pairing.js [--port 18931] [--app <OpenSkydive.app | OpenSkydive.exe>] [--external-app --profile <dir>]
// --external-app: an app copy started separately (on Windows in the signed-in session) with OPENSKYDIVE_PORT=<port>
// and OPENSKYDIVE_LOG_DIR=<the service state folder under --profile> plays the app's part.
// Without --app this script plays the app's part on /ui/stream; with --app the built app does (it must open the
// pairing window and the command bar), and the script only answers the pairing as the window's Allow button would.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeAccountServer } from "./fake-account-server.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
const port = Number(arg("port", 18931));
const external = process.argv.includes("--external-app");
const appPath = arg("app", external ? "external" : null);
const win = process.platform === "win32";
const profile = arg("profile", null) ?? mkdtempSync(join(tmpdir(), "osd-pair-e2e-"));
const stateDir = win ? join(profile, "local", "OpenSkydive") : join(profile, ".local", "state", "openskydive");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const base = `http://127.0.0.1:${port}`;

async function step(name, fn) {
  try { const d = await fn(); results.push({ name, ok: true }); console.log(`ok   ${name}${d ? `: ${d}` : ""}`); }
  catch (e) { results.push({ name, ok: false }); console.log(`FAIL ${name}: ${e.message}`); }
}
async function call(method, path, { body, token, headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) h["content-type"] = "application/json";
  if (token) h.authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
async function until(what, fn, ms = 30_000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(150)) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${what}`);
}

const fake = await fakeAccountServer({ plan: "pro" }).start();
const accountApi = fake.base;
const env = { ...process.env, OPENSKYDIVE_ACCOUNT_API: accountApi, OPENSKYDIVE_UPDATE_FEED: "http://127.0.0.1:9/none",
  ...(win ? { LOCALAPPDATA: join(profile, "local"), APPDATA: join(profile, "roaming"), USERPROFILE: profile } : { HOME: profile }) };
for (const k of ["OPENSKYDIVE_TOKEN", "OPENSKYDIVE_CONFIG", "OPENSKYDIVE_HOME", "OPENSKYDIVE_LOG_DIR"]) delete env[k];
const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { env, cwd: root, stdio: ["ignore", "pipe", "pipe"] });
let svcOut = "";
svc.stdout.on("data", (d) => { svcOut += d; });
svc.stderr.on("data", (d) => { svcOut += d; });
let app = null, appCtl = null;
const appEvents = [];

try {
  await step("service answers /health with api 1 and its port", async () => {
    const h = await until("health", async () => { try { return await (await fetch(`${base}/health`)).json(); } catch { return null; } });
    assert.deepEqual([h.api, h.port, h.credits_source], [1, port, "openskydive"]);
    return `pid ${h.pid}`;
  });
  const key = JSON.parse(readFileSync(join(stateDir, "ui-key.json"), "utf8")).key;
  const ui = { "x-openskydive-ui-key": key };
  if (external) {
    console.log(`waiting for the app: OPENSKYDIVE_PORT=${port} OPENSKYDIVE_LOG_DIR=${stateDir}`);
  } else if (appPath) {
    const appEnv = { ...env, OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_LOG_DIR: stateDir };
    app = win ? spawn(appPath, [], { env: appEnv, detached: true, stdio: "ignore" })
      : spawn("/usr/bin/open", ["-n", "-g", "-a", appPath, ...Object.entries({ OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_LOG_DIR: stateDir, HOME: profile, OPENSKYDIVE_UPDATE_FEED: env.OPENSKYDIVE_UPDATE_FEED }).flatMap(([k, v]) => ["--env", `${k}=${v}`])], { stdio: "ignore" });
  } else {
    appCtl = new AbortController();
    const res = await fetch(`${base}/ui/stream`, { headers: ui, signal: appCtl.signal });
    (async () => {
      const dec = new TextDecoder();
      try {
        for await (const c of res.body) for (const m of dec.decode(c).matchAll(/^data: (.*)$/gm)) {
          const ev = JSON.parse(m[1]);
          appEvents.push(ev);
          if (ev.type === "bar_open") await call("POST", "/ui/bar/state", { body: { bar_session: ev.bar_session, state: "shown", mic: ev.mode === "voice" ? "listening" : "off" }, headers: ui });
        }
      } catch { /* closed */ }
    })();
  }
  const nonce = "0123456789abcdef0123456789abcdef";
  let token = null, tokenId = null;
  await step(`pairing through ${appPath ? "the app's window" : "the simulated app"}: token once, hash only`, async () => {
    const start = await until("pair/start accepted (the app's /ui/stream is connected)", async () => {
      const r = await call("POST", "/pair/start", { body: { client: "mars", client_name: "Mars (test)", client_version: "e2e", platform: win ? "windows" : "mac", nonce } });
      return r.status === 200 ? r : null;
    }, appPath ? 60_000 : 5000);
    if (appPath) await sleep(external ? 10_000 : 1500); // the window is on screen now (external: long enough to capture it)
    const pending = await call("GET", "/ui/pair/pending", { headers: ui });
    assert.equal(pending.body.pending[0].code, start.body.code);
    await call("POST", "/ui/pair/decide", { body: { pair_id: start.body.pair_id, allow: true }, headers: ui });
    const got = await call("GET", `/pair/${start.body.pair_id}?nonce=${nonce}&wait=0`);
    assert.equal(got.body.state, "approved");
    ({ token, token_id: tokenId } = got.body);
    const file = readFileSync(join(stateDir, "pairing.json"), "utf8");
    assert.ok(!file.includes(token));
    return `code ${start.body.code}`;
  });
  await step("proof matches HMAC(SHA-256(token)) for this port", async () => {
    const challenge = "c0ffee".repeat(6).slice(0, 32);
    const r = await call("GET", `/pair/proof?token_id=${tokenId}&challenge=${challenge}`);
    const want = createHmac("sha256", createHash("sha256").update(token).digest()).update(`openskydive-pair-proof:v1:${port}:${challenge}`).digest("hex");
    assert.equal(r.body.proof, want);
  });
  await step("Origin refused; token missing; old token-less routes unchanged", async () => {
    assert.equal((await call("POST", "/ui/command-bar", { body: { region: "intl" }, headers: { origin: "https://evil.test" } })).body.error, "origin_forbidden");
    assert.equal((await call("POST", "/ui/command-bar", { body: { region: "intl" } })).body.error, "token_missing");
    assert.equal((await call("GET", "/agent/thread")).status, 200, "token-less /agent/thread as before");
    assert.equal((await call("POST", "/shutdown", { token, body: {} })).body.error, "token_scope_denied");
  });
  await step(`command bar opens in ${appPath ? "the app" : "the simulated app"}; region required`, async () => {
    assert.equal((await call("POST", "/ui/command-bar", { token, body: { mode: "text" } })).body.error, "region_required");
    const r = await call("POST", "/ui/command-bar", { token, body: { mode: "text", prefill: "E2E prefill, not sent", region: "intl", source: "mars" } });
    // A test build of the app on a test Mac usually lacks Accessibility and Screen Recording: it must then answer 423.
    if (appPath && r.status === 423) { assert.equal(r.body.error, "permission_needed"); return `423, missing ${r.body.missing.join(", ")}`; }
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.mic, "off");
    return r.body.bar_session;
  });
  await step("sign-in handoff: another account changes nothing and revokes its token", async () => {
    const h = (await call("POST", "/account/handoff/start", { token, body: {} })).body;
    assert.equal(h.current_account, null);
    const code = (await (await fetch(`${accountApi}/api/me/openskydive/handoff-code`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code_challenge: h.code_challenge, redirect_uri: h.redirect_uri, as_user_id: "u-other" }) })).json()).code;
    const r = await call("POST", "/account/handoff/complete", { token, body: { handoff_id: h.handoff_id, state: h.state, code, confirmed_user_id: "u-test", replace_user_id: null } });
    assert.deepEqual([r.status, r.body.error], [409, "account_mismatch"]);
    const acct = await call("GET", "/account");
    assert.equal(acct.body.signed_in, false);
  });
  await step("sign-in handoff: the confirmed account signs in; the code works once", async () => {
    const h = (await call("POST", "/account/handoff/start", { token, body: {} })).body;
    const code = (await (await fetch(`${accountApi}/api/me/openskydive/handoff-code`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code_challenge: h.code_challenge, redirect_uri: h.redirect_uri }) })).json()).code;
    const body = { handoff_id: h.handoff_id, state: h.state, code, confirmed_user_id: "u-test", replace_user_id: null };
    const r = await call("POST", "/account/handoff/complete", { token, body });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.account.email_masked, "t***@example.com");
    assert.equal((await call("POST", "/account/handoff/complete", { token, body })).body.error, "handoff_expired");
    assert.equal((await call("GET", "/account")).body.signed_in, true);
  });
  await step("revoked in Settings: the token stops at once", async () => {
    await call("POST", "/ui/paired/revoke", { body: { id: tokenId }, headers: ui });
    assert.equal((await call("POST", "/ui/command-bar", { token, body: { region: "intl" } })).body.error, "token_revoked");
  });
} finally {
  appCtl?.abort();
  if (app && appPath && !external) {
    try {
      if (win) execFileSync("taskkill", ["/F", "/T", "/PID", String(app.pid)], { stdio: "ignore" }); // this copy only, never the installed app
      else execFileSync("/usr/bin/pkill", ["-f", `${appPath}/Contents/MacOS/OpenSkydive`], { stdio: "ignore" });
    } catch { /* gone */ }
  }
  try { await fetch(`${base}/shutdown`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); } catch { /* down */ }
  await sleep(500);
  if (svc.exitCode === null) svc.kill("SIGKILL");
  fake.close();
  if (!arg("profile", null)) rmSync(profile, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok).length;
if (failed) console.log(svcOut.slice(-2000));
console.log(JSON.stringify({ platform: process.platform, app: !!appPath, passed: results.length - failed, failed }));
process.exit(failed ? 1 : 0);

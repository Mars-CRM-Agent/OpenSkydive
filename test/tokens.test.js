import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  createToken, listTokens, grantApps, revokeApps, revokeToken,
  TokenStore, authenticateRequest, checkAppGrant,
} from "../src/tokens.js";
import { tokenCommand } from "../src/tokens-cli.js";
import { authorizeHttp, resolveHttpClient } from "../src/http.js";
import { mcpLine } from "../src/mcplog.js";
import { Runtime } from "../src/tools.js";
import { Engine } from "../src/engine.js";
import { errorCode } from "../src/telemetry/record.js";
import { darwin } from "../src/platform/darwin.js";
import { win32Platform } from "../src/platform/win32.js";
import { FakeExecutor } from "./fake-llm.js";

const tmpFile = () => join(mkdtempSync(join(tmpdir(), "osd-tokens-")), "tokens.json");

test("token CRUD: hashed at rest, mode 0600, rejects high-risk apps, supports grant/revoke", () => {
  const path = tmpFile();
  const created = createToken({ name: "calc-bot", apps: ["com.apple.calculator", "com.apple.Calculator"], path, os: darwin });
  assert.match(created.token, /^osd_tok_[0-9a-f]{48}$/);
  assert.deepEqual(created.record.allowedApps, ["com.apple.calculator"]);

  const raw = readFileSync(path, "utf8");
  assert.ok(!raw.includes(created.token), "plaintext secret must never be written to disk");
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);

  assert.throws(() => createToken({ name: "bad", apps: ["com.apple.Terminal"], path, os: darwin }), /high risk/i);

  const list = listTokens(path);
  assert.equal(list.length, 1);
  assert.equal(list[0].hash, undefined);

  const granted = grantApps(created.record.id, ["com.apple.Notes"], { path, os: darwin });
  assert.deepEqual(granted.allowedApps, ["com.apple.calculator", "com.apple.Notes"]);

  const dropped = revokeApps("calc-bot", ["com.apple.calculator"], { path, os: darwin });
  assert.deepEqual(dropped.allowedApps, ["com.apple.Notes"]);

  const removed = revokeToken(created.record.id, { path });
  assert.equal(removed.id, created.record.id);
  assert.deepEqual(listTokens(path), []);
});

test("checkAppGrant: macOS bundle ids, display-name resolution, fail-closed, and Windows parity", async () => {
  const grant = { id: "tok_1", name: "bot", allowedApps: ["com.apple.calculator"] };
  const resolveMacApp = async (name) => (name === "Calculator" ? "com.apple.calculator" : name === "Notes" ? "com.apple.Notes" : null);

  assert.equal((await checkAppGrant(grant, "com.apple.Calculator", { os: darwin, resolveMacApp })).allowed, true);
  assert.equal((await checkAppGrant(grant, "Calculator", { os: darwin, resolveMacApp })).allowed, true);

  const denied = await checkAppGrant(grant, "Notes", { os: darwin, resolveMacApp });
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, "app_not_allowed");
  assert.equal(denied.resolvedApp, "com.apple.Notes");
  assert.equal(errorCode(denied.message), "permission");

  const unresolved = await checkAppGrant(grant, "UnknownApp", { os: darwin, resolveMacApp });
  assert.equal(unresolved.allowed, false);
  assert.equal(unresolved.code, "app_not_allowed");
  assert.equal(unresolved.resolvedApp, null);

  const empty = await checkAppGrant({ id: "tok_2", name: "none", allowedApps: [] }, "com.apple.calculator", { os: darwin, resolveMacApp });
  assert.equal(empty.allowed, false);
  assert.equal(empty.code, "app_not_allowed");

  const win = win32Platform({ home: "C:\\Users\\t", env: { LOCALAPPDATA: "C:\\Users\\t\\AppData\\Local", APPDATA: "C:\\Users\\t\\AppData\\Roaming" } });
  const winGrant = { id: "tok_w", name: "win-bot", allowedApps: ["notepad.exe", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"] };
  assert.equal((await checkAppGrant(winGrant, "Notepad", { os: win })).allowed, true);
  assert.equal((await checkAppGrant(winGrant, "C:\\Windows\\notepad.exe", { os: win })).allowed, true);
  assert.equal((await checkAppGrant(winGrant, "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", { os: win })).allowed, true);
  assert.equal((await checkAppGrant(winGrant, "mspaint.exe", { os: win })).code, "app_not_allowed");
});

function startTestHttp({ masterToken = null, tokensFile }) {
  let execCalls = 0;
  const x = new FakeExecutor();
  x.reset = async () => {};
  const origAx = x.ax.bind(x);
  x.ax = async (...a) => { execCalls++; return origAx(...a); };
  const origClick = x.click.bind(x);
  x.click = async (...a) => { execCalls++; return origClick(...a); };

  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m" };
  const resolveMacApp = async (name) => (name === "Calculator" ? "com.apple.calculator" : name === "Notes" ? "com.apple.Notes" : null);
  const rt = new Runtime(
    { provider, providers: [provider], agent: {}, executor: { backend: "native" }, logDir: mkdtempSync(join(tmpdir(), "osd-log-")), pollMs: 20 },
    { executor: x, grantDeps: { os: darwin, resolveMacApp } },
  );
  rt.engine = new Engine(x, null, { pollMs: 20 });

  const store = new TokenStore(tokensFile);
  const sessions = new Map();
  const seen = {};
  const srv = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const auth = authorizeHttp(req, res, url, { masterToken, store });
    if (!auth) return;
    if (url.pathname === "/agent") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (url.pathname !== "/mcp") { res.writeHead(404).end(); return; }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const resolved = resolveHttpClient(req, url, body, sessions, seen);
    const client = auth.token && resolved.client === "unknown" ? auth.token.name : resolved.client;
    if (resolved.sessionId) res.setHeader("mcp-session-id", resolved.sessionId);
    const sid = req.headers["mcp-session-id"];
    const owner = typeof sid === "string" && sid ? `session:${sid}` : resolved.sessionId ? `session:${resolved.sessionId}` : auth.token ? `token:${auth.token.id}:${client}` : null;
    const server = rt.server(client, owner, auth.token);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  return { srv, getExecCalls: () => execCalls, resetExecCalls: () => { execCalls = 0; } };
}

test("HTTP /mcp: default unchanged, per-client app grants enforced before executor, hot-reload revocation", async () => {
  const tokensFile = tmpFile();
  const created = createToken({ name: "calc-only", apps: ["com.apple.calculator"], path: tokensFile, os: darwin });
  const { srv, getExecCalls, resetExecCalls } = startTestHttp({ tokensFile });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;

  try {
    // 1. Default behaviour: no Authorization header -> unrestricted access to /mcp and /agent.
    assert.equal((await fetch(`${base}/agent`)).status, 200);
    const openClient = new Client({ name: "existing-agent", version: "1.0" });
    await openClient.connect(new StreamableHTTPClientTransport(new URL("/mcp", base)));
    const openRes = await openClient.callTool({ name: "observe", arguments: { app: "com.apple.Notes" } });
    assert.equal(openRes.isError, undefined);
    assert.equal(getExecCalls(), 1);
    await openClient.close();

    // 2. Invalid bearer token is rejected with 401 invalid_token even when OPENSKYDIVE_TOKEN is unset.
    const badResp = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: "Bearer osd_tok_wrong", "content-type": "application/json" }, body: "{}" });
    assert.equal(badResp.status, 401);
    assert.equal((await badResp.json()).error.code, "invalid_token");

    // 3. Per-client token is denied 403 token_scope_denied on non-/mcp routes.
    const scopeResp = await fetch(`${base}/agent`, { headers: { authorization: `Bearer ${created.token}` } });
    assert.equal(scopeResp.status, 403);
    assert.equal((await scopeResp.json()).error.code, "token_scope_denied");

    // 4. Per-client token on /mcp: allowed app runs; disallowed app is denied before executor.
    const scoped = new Client({ name: "calc-agent", version: "1.0" });
    await scoped.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), {
      requestInit: { headers: { authorization: `Bearer ${created.token}` } },
    }));
    const tools = (await scoped.listTools()).tools.map((t) => t.name);
    assert.ok(tools.includes("observe") && tools.includes("act"));

    resetExecCalls();
    const okObs = await scoped.callTool({ name: "observe", arguments: { app: "Calculator" } });
    assert.equal(okObs.isError, undefined);
    assert.equal(getExecCalls(), 1);

    resetExecCalls();
    const deniedObs = await scoped.callTool({ name: "observe", arguments: { app: "com.apple.Notes" } });
    assert.equal(deniedObs.isError, true);
    assert.equal(getExecCalls(), 0, "disallowed observe must never reach the executor");
    const parsedObs = JSON.parse(deniedObs.content[0].text);
    assert.equal(parsedObs.ok, false);
    assert.equal(parsedObs.error_code, "app_not_allowed");
    assert.match(parsedObs.error, /not allowed/i);
    assert.equal(parsedObs.resolved_app, "com.apple.Notes");
    assert.equal(parsedObs.token_id, created.record.id);
    assert.deepEqual(deniedObs.structuredContent, parsedObs);

    const deniedAct = await scoped.callTool({ name: "act", arguments: { app: "Notes", steps: [{ click: [10, 10] }] } });
    assert.equal(deniedAct.isError, true);
    assert.equal(getExecCalls(), 0, "disallowed act must never reach the executor");
    assert.equal(JSON.parse(deniedAct.content[0].text).error_code, "app_not_allowed");
    await scoped.close();

    // 5. Revoking the token takes effect immediately on the running server (mtime hot reload).
    revokeToken(created.record.id, { path: tokensFile });
    const afterRevoke = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${created.token}`, "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(afterRevoke.status, 401);
    assert.equal((await afterRevoke.json()).error.code, "invalid_token");
  } finally {
    srv.closeAllConnections();
    await new Promise((ok) => srv.close(ok));
  }
});

test("authenticateRequest: master token requires auth, allows admin routes, and mcpLine logs token id only", () => {
  const tokensFile = tmpFile();
  const created = createToken({ name: "bot", apps: ["com.apple.calculator"], path: tokensFile, os: darwin });
  const store = new TokenStore(tokensFile);
  const url = new URL("http://127.0.0.1:18790/mcp");

  assert.equal(authenticateRequest({ headers: {} }, url, { masterToken: "secret", store }).code, "unauthorized");
  assert.equal(authenticateRequest({ headers: { authorization: "Bearer secret" } }, url, { masterToken: "secret", store }).kind, "master");
  assert.equal(authenticateRequest({ headers: { authorization: `Bearer ${created.token}` } }, url, { masterToken: "secret", store }).kind, "client");

  const line = mcpLine({ method: "POST", headers: { "user-agent": "test/1" }, socket: { remoteAddress: "127.0.0.1" } },
    { method: "tools/call", params: { name: "observe" } }, created.record);
  assert.match(line, new RegExp(`token=${created.record.id}`));
  assert.ok(!line.includes(created.token));
});

test("tokenCommand CLI: create, list, grant, revoke-app, revoke", () => {
  const path = tmpFile();
  const out = [];
  const errs = [];
  const run = (argv) => tokenCommand(argv, { path, log: (m) => out.push(m), err: (m) => errs.push(m), os: darwin });

  assert.equal(run(["create", "excel-bot", "--app", "com.apple.calculator", "--json"]), 0);
  const created = JSON.parse(out.pop());
  assert.match(created.token, /^osd_tok_/);

  assert.equal(run(["list", "--json"]), 0);
  assert.equal(JSON.parse(out.pop()).length, 1);

  assert.equal(run(["grant", created.id, "--app", "com.apple.Notes", "--json"]), 0);
  assert.deepEqual(JSON.parse(out.pop()).allowedApps, ["com.apple.calculator", "com.apple.Notes"]);

  assert.equal(run(["revoke-app", created.id, "--app", "com.apple.calculator", "--json"]), 0);
  assert.deepEqual(JSON.parse(out.pop()).allowedApps, ["com.apple.Notes"]);

  assert.equal(run(["revoke", created.id]), 0);
  assert.equal(run(["create"]), 2);
  assert.ok(errs.length > 0);
});

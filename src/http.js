// The OpenSkydive app service: one local daemon that every agent connects to over MCP
// Streamable HTTP (http://127.0.0.1:<port>/mcp). Stateless per request; the Runtime (executor,
// vision provider, request queue) is shared, so agents never fight over the same window.
// The HUD drives the built-in agent through /agent, /agent/steer, /agent/stop and /events (SSE);
// an MCP agent that takes over its decisions attaches through /channel/* (agent/channel.js).
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Runtime, VERSION } from "./tools.js";
import { RunManager } from "./agent/runs.js";
import { ClaudeDecider } from "./agent/claude-decider.js";
import { AntigravityDecider } from "./agent/antigravity-decider.js";
import { autoAgentOf } from "./agent/agent-decider.js";
import { agentSettings } from "./agent/settings.js";
import { agentRoute } from "./agent/http.js";
import { pointRoute } from "./point/http.js";
import { platform } from "./platform/index.js";
import { mcpLine } from "./mcplog.js";
import { modelStatus, noteClient, isLocal } from "./status.js";
import { appFromUa, isGenericName } from "./client-name.js";
import { Account } from "./account/index.js";
import { applyProxy, rerouteProxy } from "./net/proxy.js";
import { UsageLog } from "./telemetry/usage.js";
import { CrashReports } from "./telemetry/crashes.js";
import { deviceInfo } from "./telemetry/device.js";
import { startTraces, startLifecycle } from "./telemetry/wire.js";
import { Cloud } from "./account/cloud.js";
import { accountRoute, accountCallback } from "./account/routes.js";
import { VoiceModels } from "./voice/models.js";
import { voiceRoute, voiceUpgrade } from "./voice/routes.js";
import { audioUpgrade } from "./agent/audio.js";
import { doctorLines } from "./executor/native/doctor.js";
import { guidesRoute } from "./guides.js";
import { providersRoute } from "./provider-ops.js";
import { browserList } from "./executor/browsers.js";
import { osaStats } from "./osa/pool.js";
import { mcpBrowserAllowed } from "./executor/mcp-browser.js";
import { TokenStore, authenticateRequest, defaultTokensPath, httpErrorJson } from "./tokens.js";
import { consentKey, consentRoute } from "./consent/index.js";
import { setShortcutPort } from "./agent/shortcuts.js";
import { serviceHost, degradedReasons } from "./host.js";
import { helperStatus } from "./executor/native/launch-status.js";
import { startLoopProbe } from "./loop-probe.js";

const GENERIC_UA = /^(node|undici|curl|python|axios|got|fetch|mozilla)/i;

function uaToken(req) {
  const ua = String(req.headers?.["user-agent"] ?? "").trim();
  const token = ua.split(/[\s(]/)[0];
  return token && !GENERIC_UA.test(token) ? token.slice(0, 60) : null;
}

// Recover the MCP client name for a stateless HTTP request: explicit header/query, the session id
// issued on initialize, a non-generic User-Agent token, or the most recent initialize client.
export function resolveHttpClient(req, url, body, sessions, seen) {
  const msgs = Array.isArray(body) ? body : body ? [body] : [];
  const initName = msgs.find((m) => m?.method === "initialize")?.params?.clientInfo?.name;
  const header = req.headers["x-openskydive-client"] ?? url.searchParams.get("client");
  if (typeof header === "string" && header.trim()) return { client: header.trim().slice(0, 60), sessionId: null };
  if (initName) {
    const raw = String(initName).trim().slice(0, 60);
    const client = isGenericName(raw) ? (appFromUa(req) ?? uaToken(req) ?? raw) : raw;
    const sid = randomUUID();
    sessions.set(sid, client);
    if (sessions.size > 200) sessions.delete(sessions.keys().next().value);
    return { client, sessionId: sid };
  }
  const sid = req.headers["mcp-session-id"];
  if (typeof sid === "string" && sessions.has(sid)) return { client: sessions.get(sid), sessionId: null };
  const token = appFromUa(req) ?? uaToken(req);
  if (token) return { client: token, sessionId: null };
  return { client: seen.lastClient?.name ?? "unknown", sessionId: null };
}

// Exit status of a service whose port another program holds (ServiceSupervisor.swift portInUse).
export const PORT_IN_USE = 98;

// Enforce HTTP bearer auth and per-client token route scoping (docs/client-tokens.md).
export function authorizeHttp(req, res, url, { masterToken = null, store = null } = {}) {
  const auth = authenticateRequest(req, url, { masterToken, store });
  if (!auth.ok) {
    res.writeHead(auth.status, { "content-type": "application/json" });
    res.end(httpErrorJson(auth.code, auth.message));
    return null;
  }
  if (auth.kind === "client" && url.pathname !== "/mcp") {
    res.writeHead(403, { "content-type": "application/json" });
    res.end(httpErrorJson("token_scope_denied", "Client tokens may only access /mcp"));
    return null;
  }
  return auth;
}

export function serve({ port = 18790, host = "127.0.0.1", token = process.env.OPENSKYDIVE_TOKEN, tokensFile = defaultTokensPath() } = {}) {
  const rt = new Runtime(undefined, { desk: "front" }); // foreground requests hold the host-wide desk (desk.js)
  startLoopProbe((m) => rt.log(m)); // only with OPENSKYDIVE_VOICE_TRACE=1 (loop-probe.js)
  // The browser's route for our own HTTPS calls: a system proxy the browser follows (src/net/proxy.js).
  const proxied = applyProxy().then((line) => rt.log(line));
  // The optional account (docs/account.md) before the runs, so its hosted model is a provider.
  rt.account = new Account({ cfg: rt.cfg, port, log: rt.log });
  rt.account.api.reroute = () => proxied.then(() => rerouteProxy()).then((r) => { if (r.changed) rt.log(`${r.line} (read again: a call did not reach the server)`); });
  // No local vision model (a fresh install): ground clicks on the account's hosted model instead.
  if (rt.engine?.vision) rt.engine.vision.fallback = () => (isLocal(rt.cfg.provider) ? rt.account.hostedVision() : null);
  rt.cloud = new Cloud(rt.account, { logDir: rt.cfg.logDir, version: VERSION, doctor: () => doctorLines(rt.cfg.executor) });
  // Local run traces (docs/run-traces.md); runs is set below, before the first run.
  let runs = null;
  const traces = startTraces(rt, { version: VERSION, lookup: (id) => runs?.runs.get(id) });
  // The usage log of a signed-in device (docs/usage-log.md): kinds and codes, never text.
  rt.usage = new UsageLog({
    account: rt.account, file: join(rt.cfg.logDir, "usage-queue.jsonl"), log: rt.log, traces, pending: join(rt.cfg.logDir, "usage-pending.jsonl"),
    device: deviceInfo({ version: VERSION, executor: rt.cfg.executor.backend }),
    deps: { everyMs: Number(process.env.OPENSKYDIVE_USAGE_FLUSH_MS) || undefined },
  });
  rt.account.usage = rt.usage;
  rt.usage.start();
  // Crash reports the apps wrote after a crash (src/telemetry/crashes.js): sent under the same switch.
  rt.crashes = new CrashReports({ account: rt.account, dir: join(rt.cfg.logDir, "crash-reports"), log: rt.log });
  rt.account.crashes = rt.crashes;
  rt.usage.onState = () => rt.crashes.sync();
  rt.crashes.start();
  rt.account.orders.resume(); // a checkout still waiting from before a restart
  rt.account.signin.resume(rt.account.links, rt.cfg.logDir); // sign-in links an earlier run left open
  proxied.then(() => rt.account.refresh())
    .then(() => Promise.all([rt.cloud.pullMemory(), rt.cloud.pullSkills()]))
    .catch((e) => rt.log(`account: not refreshed: ${e.message}`));
  const skillsPollMs = Math.max(1000, Number(process.env.OPENSKYDIVE_SKILLS_POLL_MS) || 5 * 60_000);
  const skillsTimer = setInterval(() => {
    if (rt.account.token) rt.cloud.pullSkills().catch((e) => rt.log(`account: skills sync failed: ${e.message}`));
  }, skillsPollMs);
  skillsTimer.unref?.();
  runs = new RunManager(rt);
  // The deciders the service starts itself when the user asks for one (agent-decider.js); the last one asked for is back after a restart.
  runs.claude = new ClaudeDecider({ channel: runs.channel, port, log: (m) => rt.log(m) });
  runs.antigravity = new AntigravityDecider({ channel: runs.channel, port, log: (m) => rt.log(m) });
  const auto = runs[autoAgentOf(agentSettings(rt))];
  if (auto && process.env.OPENSKYDIVE_CLAUDE_AUTO !== "0") auto.ensure().then((r) => rt.log(`${auto.tag} decider: ${r.bridge ? "connected" : r.missing ?? r.error}`)).catch(() => {});
  rt.points.brain = () => runs.pointBrain(); // point shots sent to "the model" go to the planner (src/point/)
  if (traces) runs.subscribe((ev) => traces.event(ev));
  rt.lifecycle = startLifecycle(rt, { version: VERSION, check: () => doctorLines(rt.cfg.executor) });
  const voice = new VoiceModels({ dir: process.env.OPENSKYDIVE_VOICE_DIR || join(platform.stateDir(), "voice"), log: (m) => rt.log(m) });
  const payKey = consentKey(process.env.OPENSKYDIVE_LOG_DIR || undefined); // shared by payment and high-risk consent UI
  const started = new Date().toISOString();
  serviceHost.state(); // read the parent while it lives (#224)
  const seen = {};
  const sessions = new Map();
  const tokenStore = new TokenStore(tokensFile, (m) => rt.log(m));

  const http = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === "/health") {
      const ax = await platform.axTrusted();
      const host = serviceHost.state();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: "openskydive", version: VERSION, started, pid: process.pid, host, degraded: degradedReasons({ host, ax, helper: helperStatus() }), provider: rt.cfg.provider.name, model: rt.cfg.provider.model,
        mcp_output_mode: rt.cfg.mcpOutputMode ?? "compatible",
        agent: { provider: rt.cfg.agent?.provider ?? rt.cfg.provider.name, active_run: runs.active && !runs.active.result ? runs.active.id : null },
        models: modelStatus(rt, seen, runs.channel), decider: runs.deciderInfo(), lanes: rt.lanes.detail(), ax_trusted: ax,
        osa: osaStats() }));
      return;
    }
    if (url.pathname === "/account/callback" && req.method === "GET") return accountCallback(req, res, url, rt.account, rt.cloud);
    const auth = authorizeHttp(req, res, url, { masterToken: token, store: tokenStore });
    if (!auth) return;
    if (url.pathname === "/shutdown" && req.method === "POST") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      setImmediate(stop);
      return;
    }
    if (url.pathname === "/account" || url.pathname.startsWith("/account/")) return accountRoute(req, res, url, { account: rt.account, cloud: rt.cloud });
    if (url.pathname === "/events" || url.pathname.startsWith("/agent")) return agentRoute(req, res, url, runs);
    if (url.pathname === "/point" || url.pathname.startsWith("/point/")) return pointRoute(req, res, url, rt.points);
    if (url.pathname.startsWith("/channel/")) return runs.channel.route(req, res, url);
    if (url.pathname === "/ui/consent" || url.pathname.startsWith("/ui/consent/")) return consentRoute(req, res, url, { gate: rt.consent, key: payKey, synth: (t) => runs.lines.synth(t) });
    if (url.pathname.startsWith("/voice/")) return voiceRoute(req, res, url, voice);
    if (url.pathname === "/guides" || url.pathname.startsWith("/guides/")) return guidesRoute(req, res, url);
    if (url.pathname === "/providers" || url.pathname.startsWith("/providers/")) return providersRoute(req, res, url, rt);
    // Settings › Browsers: the installed browsers and their switches, read only; only the app writes them (browsers.js).
    if (url.pathname === "/browsers" && req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ browsers: browserList(), mcp: mcpBrowserAllowed() })); return; }
    if (url.pathname !== "/mcp") { res.writeHead(404).end(); return; }
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
      rt.log(mcpLine(req, body, auth.token));
      const resolved = resolveHttpClient(req, url, body, sessions, seen);
      const client = auth.token && resolved.client === "unknown" ? auth.token.name : resolved.client;
      const { sessionId } = resolved;
      noteClient(seen, body, client);
      if (sessionId) res.setHeader("mcp-session-id", sessionId);
      // The MCP session owns the element indices it read; without one, the token or client name does.
      const sid = req.headers["mcp-session-id"];
      const owner = typeof sid === "string" && sid ? `session:${sid}` : sessionId ? `session:${sessionId}` : auth.token ? `token:${auth.token.id}:${client}` : null;
      const server = rt.server(client, owner, auth.token);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { transport.close(); server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      rt.log(`http error ${e.message}`);
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: e.message }, id: null }));
    }
  });

  http.on("upgrade", (req, socket) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const auth = authenticateRequest(req, url, { masterToken: token, store: tokenStore, allowQueryToken: true });
    if (!auth.ok) { socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n"); return; }
    if (auth.kind === "client") { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
    const log = (m) => rt.log(m);
    if (!voiceUpgrade(req, socket, url, voice, log, rt.account, (loud) => { runs.warmGate?.(); if (loud) runs.gateAhead?.loud(); }) && !audioUpgrade(req, socket, url, runs, log, { voice })) socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
  });
  // Another program on the port: say so and exit with PORT_IN_USE, so the app picks a free port
  // (ServiceSupervisor) instead of restarting into the same wall.
  http.on("error", (e) => {
    rt.log(e.code === "EADDRINUSE" ? `app: port ${port} is in use by another program` : `app: cannot listen: ${e.message}`);
    process.exit(e.code === "EADDRINUSE" ? PORT_IN_USE : 1);
  });
  http.listen(port, host, () => {
    setShortcutPort(http.address()?.port ?? port);
    rt.log(`app: listening on http://${host}:${port}/mcp`);
  });
  const stop = async () => { runs.claude.stop(); runs.antigravity.stop(); clearInterval(skillsTimer); voice.stop(); runs.active?.stop(); http.close(); await rt.executor.close(); process.exit(0); };
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, stop);
  return http;
}

// Shared fixtures for the paired-app tests: a bridge on a real local HTTP server with a fake RunManager and account.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { marsBridge } from "../src/pair/routes.js";

export function fakeRuns() {
  const subs = new Set();
  const runs = {
    seq: 0, events: [], active: null, runs: new Map(), rt: { cfg: { agent: {}, providers: [] }, log: () => {} },
    publish(e) { const ev = { seq: ++runs.seq, ...e }; runs.events.push(ev); for (const s of subs) s(ev); },
    subscribe(fn, after) { for (const ev of runs.events) if (after === undefined || ev.seq > after) fn(ev); subs.add(fn); return () => subs.delete(fn); },
    provider: () => ({ name: "fake", model: "fake" }),
    brain: () => ({}),
    steer: () => null,
    stop: (id) => runs.runs.get(id) ?? null,
    tasks: {
      started: [], approvals: [],
      start(body, client) { const run = { id: `task-${runs.tasks.started.length + 1}` }; runs.tasks.started.push({ body, client }); runs.runs.set(run.id, run); return run; },
      approve(body) { runs.tasks.approvals.push(body); return { run_id: body.run_id, approval_id: body.approval_id, allow: body.allow }; },
      read: (id) => ({ run_id: id, state: "running", pending: [] }),
    },
  };
  return runs;
}

export function fakeAccount(api = { calls: [], answers: [] }) {
  let saved = {};
  return {
    cfg: { account: { api: "https://mars.test" } },
    redirectUri: () => "http://127.0.0.1:1/account/callback",
    store: { load: () => JSON.parse(JSON.stringify(saved)), save: (v) => { saved = JSON.parse(JSON.stringify(v)); }, raw: () => JSON.stringify(saved) },
    api: { call: async (method, path, opts) => { api.calls.push({ method, path, ...opts }); const a = api.answers.shift(); if (a instanceof Error) throw a; return a ?? {}; } },
    applyProvider: () => {}, log: () => {}, apiLog: api,
  };
}

export async function startBridge({ account = fakeAccount(), runs = fakeRuns(), now, approvalMs = 200, ackMs = 300, marsFetch, env } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-pair-"));
  let port = 0;
  const bridge = marsBridge({ rt: { account, cfg: {}, get engine() { return runs.rt.engine; } }, runs, port: () => port, stateDir: dir, now, approvalMs, ackMs, marsFetch, env });
  const fallthrough = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pre = await bridge.route(req, res, url);
    if (pre === true) return;
    fallthrough.push({ path: url.pathname, auth: pre?.auth ?? null });
    res.writeHead(299).end("existing router");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const call = async (method, path, { body, token, headers = {} } = {}) => {
    const h = { ...headers };
    if (body !== undefined) h["content-type"] = "application/json";
    if (token) h.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json };
  };
  const uiHeaders = { "x-openskydive-ui-key": bridge.key };
  // An app window on /ui/stream: collects what the service sends it.
  const appEvents = [];
  const ctl = new AbortController();
  const stream = await fetch(`${base}/ui/stream`, { headers: uiHeaders, signal: ctl.signal });
  (async () => {
    const dec = new TextDecoder();
    try { for await (const chunk of stream.body) for (const m of dec.decode(chunk).matchAll(/^data: (.*)$/gm)) appEvents.push(JSON.parse(m[1])); } catch { /* closed */ }
  })();
  const close = async () => { ctl.abort(); server.closeAllConnections?.(); await new Promise((r) => server.close(r)); rmSync(dir, { recursive: true, force: true }); };
  return { bridge, runs, account, base, port, call, uiHeaders, appEvents, fallthrough, close, dir };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const nonce = () => "0123456789abcdef0123456789abcdef";

/** Pairs a client through the real routes and returns its token. */
export async function pair(t, { scopes } = {}) {
  const start = await t.call("POST", "/pair/start", { body: { client: "mars", client_name: "Mars", client_version: "1.0", platform: "mac", nonce: nonce(), ...(scopes && { scopes }) } });
  if (start.status !== 200) throw new Error(`pair/start ${start.status} ${JSON.stringify(start.body)}`);
  await t.call("POST", "/ui/pair/decide", { body: { pair_id: start.body.pair_id, allow: true }, headers: t.uiHeaders });
  const got = await t.call("GET", `/pair/${start.body.pair_id}?nonce=${nonce()}&wait=0`);
  t.bridge.pairing.starts = []; // tests pair several clients in a row; the per-minute limit has its own test
  return { token: got.body.token, id: got.body.token_id, pair_id: start.body.pair_id };
}

/** A request with a Host header of our choosing (fetch never lets one be set). */
export function rawCall(port, method, path, { host, body, token } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { host: host ?? `127.0.0.1:${port}`, "content-type": "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    const req = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let text = "";
      res.on("data", (c) => { text += c; });
      res.on("end", () => { let json = text; try { json = JSON.parse(text); } catch { /* text */ } resolve({ status: res.statusCode, body: json }); });
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

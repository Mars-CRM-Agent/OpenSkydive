import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { proofOf } from "../src/pair/store.js";
import { nonce, pair, rawCall, sleep, startBridge } from "./pairing-helpers.js";

test("existing routes stay with the existing router: token-less, osd_tok_ and master-token calls", async () => {
  const t = await startBridge();
  try {
    for (const [method, path, headers] of [
      ["POST", "/agent/task", {}], ["GET", "/events", {}], ["POST", "/mcp", {}], ["GET", "/account", {}], ["POST", "/agent/stop", {}],
      ["POST", "/mcp", { authorization: "Bearer osd_tok_abc" }], ["POST", "/agent/task", { authorization: "Bearer master-secret" }],
      ["GET", "/events", { origin: "https://evil.test" }],
    ]) {
      const r = await t.call(method, path, { headers, body: method === "POST" ? {} : undefined });
      assert.equal(r.status, 299, `${method} ${path} ${JSON.stringify(headers)} must reach the existing router`);
    }
    assert.ok(t.fallthrough.every((f) => f.auth === null), "nothing is pre-authorised for them");
  } finally { await t.close(); }
});

test("pairing: code, deny by default, token once, stored only as a hash", async () => {
  const t = await startBridge();
  try {
    const start = await t.call("POST", "/pair/start", { body: { client: "mars", client_name: "Mars", platform: "mac", nonce: nonce() } });
    assert.equal(start.status, 200);
    assert.match(start.body.code, /^\d{6}$/);
    assert.equal(start.body.expires_in, 120);
    await sleep(30);
    const shown = t.appEvents.find((e) => e.type === "pair");
    assert.equal(shown.code, start.body.code, "the app window shows the same code");
    const pending = await t.call("GET", `/pair/${start.body.pair_id}?nonce=${nonce()}&wait=0`);
    assert.deepEqual(pending.body, { state: "pending" });
    assert.equal((await t.call("GET", `/pair/${start.body.pair_id}?nonce=${"f".repeat(32)}&wait=0`)).status, 404, "wrong nonce");
    const self = await t.call("POST", "/ui/pair/decide", { body: { pair_id: start.body.pair_id, allow: true } });
    assert.equal(self.status, 403, "the requester cannot approve itself without the app's key");
    assert.equal(self.body.error, "ui_key_required");
    await t.call("POST", "/ui/pair/decide", { body: { pair_id: start.body.pair_id, allow: true }, headers: t.uiHeaders });
    const got = await t.call("GET", `/pair/${start.body.pair_id}?nonce=${nonce()}&wait=0`);
    assert.equal(got.body.state, "approved");
    assert.match(got.body.token, /^osd_pair_[0-9a-f]{48}$/);
    const again = await t.call("GET", `/pair/${start.body.pair_id}?nonce=${nonce()}&wait=0`);
    assert.equal(again.body.token, undefined, "the token is returned once");
    const file = readFileSync(join(t.dir, "pairing.json"), "utf8");
    assert.ok(!file.includes(got.body.token), "never stored in clear");
    assert.ok(file.includes(createHash("sha256").update(got.body.token).digest("hex")));
  } finally { await t.close(); }
});

test("pairing: long poll wakes on the answer; deny; rate limit; expiry", async () => {
  let clock = 1_000_000;
  const t = await startBridge({ now: () => clock });
  try {
    const a = await t.call("POST", "/pair/start", { body: { client: "mars", client_name: "Mars", nonce: nonce() } });
    const waiting = t.call("GET", `/pair/${a.body.pair_id}?nonce=${nonce()}&wait=5`);
    assert.equal((await t.call("POST", "/pair/start", { body: { client: "x", client_name: "X", nonce: nonce() } })).body.error, "pair_rate_limited", "one pending at a time");
    await sleep(50);
    await t.call("POST", "/ui/pair/decide", { body: { pair_id: a.body.pair_id, allow: false }, headers: t.uiHeaders });
    assert.deepEqual((await waiting).body, { state: "denied" });
    const b = await t.call("POST", "/pair/start", { body: { client: "mars", client_name: "Mars", nonce: nonce() } });
    assert.equal(b.status, 200);
    clock += 121_000;
    const expired = await t.call("GET", `/pair/${b.body.pair_id}?nonce=${nonce()}&wait=0`);
    assert.equal(expired.status, 410);
    assert.equal(expired.body.error, "pair_expired");
    assert.equal((await t.call("POST", "/ui/pair/decide", { body: { pair_id: b.body.pair_id, allow: true }, headers: t.uiHeaders })).status, 404, "an expired request cannot be approved");
    await t.call("POST", "/pair/start", { body: { client: "mars", client_name: "Mars", nonce: nonce() } });
    const c = await t.call("POST", "/pair/start", { body: { client: "mars", client_name: "Mars", nonce: nonce() } });
    assert.equal(c.body.error, "pair_rate_limited", "three starts a minute at most");
  } finally { await t.close(); }
});

test("new routes refuse an Origin header and a foreign Host", async () => {
  const t = await startBridge();
  try {
    const o = await t.call("POST", "/pair/start", { body: {}, headers: { origin: "https://evil.test" } });
    assert.deepEqual([o.status, o.body.error], [403, "origin_forbidden"]);
    const h = await rawCall(t.port, "POST", "/pair/start", { body: {}, host: "evil.test" });
    assert.deepEqual([h.status, h.body.error], [403, "host_forbidden"]);
    const { token } = await pair(t);
    const h2 = await rawCall(t.port, "POST", "/ui/command-bar", { token, body: { region: "intl" }, host: `rebind.test:${t.port}` });
    assert.deepEqual([h2.status, h2.body.error], [403, "host_forbidden"]);
    const form = await fetch(`${t.base}/pair/start`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    assert.equal(form.status, 415);
  } finally { await t.close(); }
});

test("tokens: missing, unknown, revoked and out of scope", async () => {
  const t = await startBridge();
  try {
    const missing = await t.call("POST", "/ui/command-bar", { body: { region: "intl" } });
    assert.deepEqual([missing.status, missing.body.error], [401, "token_missing"]);
    const unknown = await t.call("POST", "/ui/command-bar", { token: `osd_pair_${"0".repeat(48)}`, body: { region: "intl" } });
    assert.deepEqual([unknown.status, unknown.body.error], [401, "token_invalid"]);
    const narrow = await pair(t, { scopes: ["events"] });
    const denied = await t.call("POST", "/account/handoff/start", { token: narrow.token, body: {} });
    assert.deepEqual([denied.status, denied.body.error], [403, "token_scope_denied"]);
    const other = await t.call("POST", "/shutdown", { token: narrow.token, body: {} });
    assert.deepEqual([other.status, other.body.error], [403, "token_scope_denied"], "no /shutdown, sign-out or settings");
    const mcp = await t.call("POST", "/mcp", { token: narrow.token, body: {} });
    assert.deepEqual([mcp.status, mcp.body.error], [403, "token_scope_denied"]);
    const plain = await pair(t);
    const noMcp = await t.call("POST", "/mcp", { token: plain.token, body: {} });
    assert.deepEqual([noMcp.status, noMcp.body.error], [403, "token_scope_denied"], "a pairing that names no scopes gets no mcp");
    const full = await pair(t, { scopes: ["ui.command_bar", "account.handoff", "agent.task", "events", "mcp"] });
    assert.equal((await t.call("POST", "/mcp", { token: full.token, body: {} })).status, 299, "scope mcp, when asked for, reaches /mcp as an authorised call");
    assert.equal(t.fallthrough.at(-1).auth.kind, "pair");
    const list = await t.call("GET", "/ui/paired", { headers: t.uiHeaders });
    assert.equal(list.body.clients.length, 3);
    assert.ok(!JSON.stringify(list.body).includes(full.token));
    await t.call("POST", "/ui/paired/revoke", { body: { id: full.id }, headers: t.uiHeaders });
    const revoked = await t.call("POST", "/ui/command-bar", { token: full.token, body: { region: "intl" } });
    assert.deepEqual([revoked.status, revoked.body.error], [401, "token_revoked"]);
  } finally { await t.close(); }
});

test("proof: right token and port only; a relaying impostor on another port fails", async () => {
  const t = await startBridge();
  try {
    const { token, id } = await pair(t);
    const challenge = "ab".repeat(16);
    const r = await t.call("GET", `/pair/proof?token_id=${id}&challenge=${challenge}`);
    assert.equal(r.status, 200);
    const key = createHash("sha256").update(token).digest();
    assert.equal(r.body.proof, proofOf(key, t.port, challenge), "Mars recomputes it from its token and the port it called");
    assert.notEqual(r.body.proof, proofOf(key, 18790, challenge), "an impostor on 18790 relaying to this service gets a proof for this port, which Mars rejects");
    assert.equal((await t.call("GET", `/pair/proof?token_id=pair_nope&challenge=${challenge}`)).status, 404);
    assert.equal((await t.call("GET", `/pair/proof?token_id=${id}&challenge=xyz`)).status, 400);
  } finally { await t.close(); }
});

test("proof test vector (docs/clients/pairing.md)", () => {
  const key = createHash("sha256").update("osd_pair_000000000000000000000000000000000000000000000000").digest();
  assert.equal(proofOf(key, 18790, "00112233445566778899aabbccddeeff"), "4c53b7860f907d6ed8ce4ddbea6c743c8a2b4de6738848af4de641afd1d62b83");
});

test("a paired token's /agent/task always waits for approval: approve none and long waits are overridden", async () => {
  const t = await startBridge();
  try {
    const { token } = await pair(t);
    const r = await t.call("POST", "/agent/task", { token, body: { instruction: "open Notes", apps: ["Notes"], approve: "none", approval_seconds: 900 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const sent = t.runs.tasks.started.at(-1);
    assert.deepEqual([sent.body.approve, sent.body.approval_seconds, sent.client], ["acts", 60, "Mars"]);
    const other = await pair(t);
    const steal = await t.call("POST", "/agent/task/approve", { token: other.token, body: { run_id: r.body.run_id, approval_id: "x", allow: true } });
    assert.deepEqual([steal.status, steal.body.error], [403, "approver_mismatch"], "only the pairing that started it approves");
    assert.equal(t.runs.tasks.approvals.length, 0);
  } finally { await t.close(); }
});

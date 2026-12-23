import assert from "node:assert/strict";
import test from "node:test";
import { fakeAccount, pair, startBridge } from "./pairing-helpers.js";

const MARS = { user_id: "u_mars", email: "brezza.test@example.com", plan: "pro", credits: 120 };

async function begin(t, token) {
  const r = await t.call("POST", "/account/handoff/start", { token, body: {} });
  assert.equal(r.status, 200);
  return r.body;
}

test("handoff start: PKCE challenge, 60 s, the current account masked", async () => {
  const account = fakeAccount();
  account.store.save({ token: "osd_dev_old", account: { user_id: "u_old", email: "alice@example.com" } });
  const t = await startBridge({ account });
  try {
    const { token } = await pair(t);
    const h = await begin(t, token);
    assert.equal(h.code_challenge_method, "S256");
    assert.match(h.code_challenge, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(h.expires_in, 60);
    assert.equal(h.server, "https://mars.test");
    assert.deepEqual(h.current_account, { user_id: "u_old", email_masked: "a***@example.com" });
    assert.ok(!JSON.stringify(h).includes("verifier"));
    const again = await t.call("POST", "/account/handoff/start", { token, body: {} });
    assert.deepEqual([again.status, again.body.error], [409, "handoff_in_progress"]);
  } finally { await t.close(); }
});

test("handoff complete: signs in when the account is the confirmed one; the code works once", async () => {
  const api = { calls: [], answers: [{ token: "osd_dev_new", account: MARS }] };
  const account = fakeAccount(api);
  const t = await startBridge({ account });
  try {
    const { token } = await pair(t);
    const h = await begin(t, token);
    const done = await t.call("POST", "/account/handoff/complete", { token, body: { handoff_id: h.handoff_id, state: h.state, code: "c1", confirmed_user_id: "u_mars", replace_user_id: null } });
    assert.equal(done.status, 200);
    assert.deepEqual(done.body.account, { user_id: "u_mars", email_masked: "b***@example.com", plan: "pro", credits: 120 });
    assert.equal(account.store.load().token, "osd_dev_new");
    assert.equal(api.calls[0].path, "/api/openskydive/device/token");
    assert.ok(api.calls[0].body.code_verifier, "the verifier stays inside OpenSkydive and goes only to the server");
    const replay = await t.call("POST", "/account/handoff/complete", { token, body: { handoff_id: h.handoff_id, state: h.state, code: "c1", confirmed_user_id: "u_mars", replace_user_id: "u_mars" } });
    assert.deepEqual([replay.status, replay.body.error], [410, "handoff_expired"], "a replayed code is refused");
  } finally { await t.close(); }
});

test("handoff complete: another account than confirmed changes nothing and revokes the new token", async () => {
  const api = { calls: [], answers: [{ token: "osd_dev_wrong", account: { user_id: "u_other", email: "x@example.com" } }, {}] };
  const account = fakeAccount(api);
  account.store.save({ token: "osd_dev_old", account: { user_id: "u_old", email: "alice@example.com" }, memory_sync: true });
  const before = account.store.raw();
  const t = await startBridge({ account });
  try {
    const { token } = await pair(t);
    const h = await begin(t, token);
    const r = await t.call("POST", "/account/handoff/complete", { token, body: { handoff_id: h.handoff_id, state: h.state, code: "c1", confirmed_user_id: "u_mars", replace_user_id: "u_old" } });
    assert.deepEqual([r.status, r.body.error], [409, "account_mismatch"]);
    assert.equal(account.store.raw(), before, "account.json is unchanged");
    assert.deepEqual([api.calls[1].method, api.calls[1].path, api.calls[1].token], ["DELETE", "/api/openskydive/device/token", "osd_dev_wrong"]);
  } finally { await t.close(); }
});

test("handoff complete: signed in to another account than replace_user_id names: 409 before any exchange", async () => {
  const api = { calls: [], answers: [] };
  const account = fakeAccount(api);
  account.store.save({ token: "osd_dev_old", account: { user_id: "u_old", email: "alice@example.com" } });
  const t = await startBridge({ account });
  try {
    const { token } = await pair(t);
    const h = await begin(t, token);
    const r = await t.call("POST", "/account/handoff/complete", { token, body: { handoff_id: h.handoff_id, state: h.state, code: "c1", confirmed_user_id: "u_mars", replace_user_id: null } });
    assert.deepEqual([r.status, r.body.error, r.body.current_account.user_id], [409, "account_mismatch", "u_old"]);
    assert.equal(api.calls.length, 0);
  } finally { await t.close(); }
});

test("handoff complete: replacing revokes the old device token; expired, wrong state, other pairing, upstream errors", async () => {
  let clock = 5_000_000;
  const api = { calls: [], answers: [{ token: "osd_dev_new", account: MARS }, {}] };
  const account = fakeAccount(api);
  account.store.save({ token: "osd_dev_old", account: { user_id: "u_old", email: "alice@example.com" } });
  const t = await startBridge({ account, now: () => clock });
  try {
    const a = await pair(t), b = await pair(t);
    let h = await begin(t, a.token);
    const wrong = await t.call("POST", "/account/handoff/complete", { token: a.token, body: { handoff_id: h.handoff_id, state: "nope", code: "c", confirmed_user_id: "u_mars", replace_user_id: "u_old" } });
    assert.equal(wrong.body.error, "handoff_expired");
    h = await begin(t, a.token);
    const other = await t.call("POST", "/account/handoff/complete", { token: b.token, body: { handoff_id: h.handoff_id, state: h.state, code: "c", confirmed_user_id: "u_mars", replace_user_id: "u_old" } });
    assert.equal(other.body.error, "handoff_expired", "only the pairing that started it");
    clock += 61_000;
    h = await begin(t, a.token);
    clock += 61_000;
    const late = await t.call("POST", "/account/handoff/complete", { token: a.token, body: { handoff_id: h.handoff_id, state: h.state, code: "c", confirmed_user_id: "u_mars", replace_user_id: "u_old" } });
    assert.equal(late.body.error, "handoff_expired", "60 s");
    h = await begin(t, a.token);
    const ok = await t.call("POST", "/account/handoff/complete", { token: a.token, body: { handoff_id: h.handoff_id, state: h.state, code: "c", confirmed_user_id: "u_mars", replace_user_id: "u_old" } });
    assert.equal(ok.status, 200);
    assert.deepEqual([api.calls.at(-1).method, api.calls.at(-1).token], ["DELETE", "osd_dev_old"]);
    api.answers.push(Object.assign(new Error("bad code"), { status: 400, code: "invalid_grant" }));
    h = await begin(t, a.token);
    const grant = await t.call("POST", "/account/handoff/complete", { token: a.token, body: { handoff_id: h.handoff_id, state: h.state, code: "c", confirmed_user_id: "u_mars", replace_user_id: "u_mars" } });
    assert.deepEqual([grant.status, grant.body.error], [400, "invalid_grant"]);
    api.answers.push(Object.assign(new Error("unreachable"), { status: 0 }));
    h = await begin(t, a.token);
    const down = await t.call("POST", "/account/handoff/complete", { token: a.token, body: { handoff_id: h.handoff_id, state: h.state, code: "c", confirmed_user_id: "u_mars", replace_user_id: "u_mars" } });
    assert.deepEqual([down.status, down.body.error], [502, "upstream_failed"]);
  } finally { await t.close(); }
});

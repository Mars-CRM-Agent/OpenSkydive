// The purchase-funnel events of the usage log: allowed props only, the checkout route records checkout_open, and
// nothing is kept signed out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { funnelRecord, methodOf, bandOf, FUNNEL_EVENTS } from "../src/telemetry/funnel.js";
import { accountRoute } from "../src/account/routes.js";

const KEYS = ["id", "kind", "at", "ms", "source", "ok", "error_code", "name", "from_version", "ax", "screen", "helper", "props"];

test("each event keeps only its allowed props", () => {
  const shown = funnelRecord({ name: "credits_strip_shown", props: { band: 20, plan: "trial", email: "a@b.c", text: "hi" } });
  assert.deepEqual(Object.keys(shown), KEYS);
  assert.deepEqual(shown.props, { band: 20, plan: "trial" });
  assert.equal(shown.kind, "event");
  assert.equal(shown.source, "app");
  assert.deepEqual(funnelRecord({ name: "plans_sheet_open", props: { entry: "exhausted" } }).props, { entry: "exhausted" });
  assert.deepEqual(funnelRecord({ name: "plan_pick", props: { plan: "pro", method: "wechat_pay", currency: "CNY" } }).props,
    { plan: "pro", method: "wechat_pay", currency: "CNY" });
  assert.deepEqual(funnelRecord({ name: "credits_strip_topup_click" }).props, {});
  assert.deepEqual(FUNNEL_EVENTS, ["credits_strip_shown", "credits_strip_topup_click", "plans_sheet_open", "plan_pick", "checkout_open"]);
});

test("a bad value, a missing required key or an unknown name throws", () => {
  assert.throws(() => funnelRecord({ name: "credits_strip_shown", props: { band: 45 } }), /bad band/);
  assert.throws(() => funnelRecord({ name: "credits_strip_shown" }), /needs band/);
  assert.throws(() => funnelRecord({ name: "plans_sheet_open", props: { entry: "menu" } }), /bad entry/);
  assert.throws(() => funnelRecord({ name: "plan_pick", props: { plan: "Pro Plan", method: "card" } }), /bad plan/);
  assert.throws(() => funnelRecord({ name: "checkout_open", props: { plan: "pro", currency: "EUR", method: "card" } }), /bad currency/);
  assert.throws(() => funnelRecord({ name: "launch" }), /unknown funnel event/);
});

test("the method and band helpers match the app and the server", () => {
  assert.equal(methodOf(undefined, "USD"), "card");
  assert.equal(methodOf(undefined, "CNY"), "alipay");
  assert.equal(methodOf("wechat_pay", "CNY"), "wechat_pay");
  assert.equal(methodOf("bitcoin", "USD"), "card");
  assert.deepEqual([0, 0.03, 0.1, 0.45].map(bandOf), [0, 5, 20, 50]);
});

function call(deps, path, body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method: "POST", headers: { "content-type": "application/json" } });
  return new Promise((resolve) => {
    const res = { writeHead(code) { this.code = code; }, end(s) { resolve({ code: this.code, body: JSON.parse(s) }); } };
    accountRoute(req, res, new URL(`http://127.0.0.1${path}`), deps);
  });
}

function deps({ token = "osd_test" } = {}) {
  const events = [];
  const account = { token, usage: { event: (r) => events.push(r) } };
  const cloud = { checkout: async (plan) => ({ url: `https://checkout.test/${plan}`, order_no: "OSD1" }) };
  return { deps: { account, cloud }, events };
}

test("checkout records checkout_open with the method it used", async () => {
  const { deps: d, events } = deps();
  const r = await call(d, "/account/checkout", { plan: "pro", currency: "cny" });
  assert.equal(r.code, 200);
  assert.equal(r.body.url, "https://checkout.test/pro");
  assert.equal(events.length, 1);
  assert.equal(events[0].name, "checkout_open");
  assert.deepEqual(events[0].props, { plan: "pro", currency: "CNY", method: "alipay" });
});

test("the app's events pass, bad ones are dropped quietly, signed out keeps none", async () => {
  const { deps: d, events } = deps();
  assert.deepEqual((await call(d, "/account/funnel", { name: "plans_sheet_open", props: { entry: "strip" } })).body, { ok: true });
  assert.deepEqual((await call(d, "/account/funnel", { name: "plans_sheet_open", props: { entry: "x" } })).body, { ok: true });
  assert.deepEqual((await call(d, "/account/funnel", { name: "rm -rf" })).body, { ok: true });
  assert.deepEqual(events.map((e) => e.name), ["plans_sheet_open"]);
  const out = deps({ token: null });
  await call(out.deps, "/account/funnel", { name: "credits_strip_shown", props: { band: 50 } });
  await call(out.deps, "/account/checkout", { plan: "pro", currency: "USD" });
  assert.equal(out.events.length, 0);
});

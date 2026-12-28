// The purchase funnel of the usage log (docs/usage-log.md "Purchase funnel"): the credits strip shown and its Top up,
// the plans sheet opened, a plan picked and checkout opened. Each is an `event` whose `props` hold only values from
// the closed lists below: never an email, an amount typed, a name or any other text.
import { randomUUID } from "node:crypto";

export const FUNNEL_EVENTS = ["credits_strip_shown", "credits_strip_topup_click", "plans_sheet_open", "plan_pick", "checkout_open"];

const BANDS = [0, 5, 20, 50];
const ENTRIES = ["settings", "strip", "exhausted", "link"];
const METHODS = ["card", "alipay", "wechat_pay"];
const CURRENCIES = ["USD", "CNY"];
const PLAN = /^[a-z0-9_-]{1,32}$/;

const VALID = {
  band: (v) => BANDS.includes(v),
  entry: (v) => ENTRIES.includes(v),
  plan: (v) => typeof v === "string" && PLAN.test(v),
  method: (v) => METHODS.includes(v),
  currency: (v) => CURRENCIES.includes(v),
};

// [key, required] per event; the server (Mars CRM activity_funnel.rs) holds the same lists.
const KEYS = {
  credits_strip_shown: [["band", true], ["plan", false]],
  credits_strip_topup_click: [["band", false], ["plan", false]],
  plans_sheet_open: [["entry", true]],
  plan_pick: [["plan", true], ["method", true], ["currency", false]],
  checkout_open: [["plan", true], ["currency", true], ["method", true]],
};

// The method a checkout uses when the app names none: Stripe's card page for USD, Alipay inside Checkout for CNY.
export function methodOf(method, currency) {
  if (METHODS.includes(method)) return method;
  return currency === "CNY" ? "alipay" : "card";
}

// The strip's band (the step it comes back at, CreditsWatch.band): 50, 20, 5 or 0 percent of the plan's credits left.
export function bandOf(share) {
  const s = Number(share);
  if (!Number.isFinite(s)) return null;
  return s <= 0 ? 0 : s < 0.05 ? 5 : s < 0.2 ? 20 : 50;
}

// One funnel event. Throws on an unknown name, a missing required key or a value outside its list; unknown keys drop.
export function funnelRecord({ name, props = {}, at = Date.now() }) {
  const keys = KEYS[name];
  if (!keys) throw new Error(`unknown funnel event ${name}`);
  const out = {};
  for (const [key, required] of keys) {
    const v = props?.[key];
    if (v === undefined || v === null) {
      if (required) throw new Error(`${name} needs ${key}`);
      continue;
    }
    if (!VALID[key](v)) throw new Error(`${name}: bad ${key}`);
    out[key] = v;
  }
  return { id: randomUUID(), kind: "event", at: new Date(at).toISOString(), ms: 0, source: "app", ok: true, error_code: null,
    name, from_version: null, ax: null, screen: null, helper: null, props: out };
}

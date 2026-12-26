// A stand-in for the account server of docs/account.md, for the tests and for trying the app's
// Account page without a real account: `node test/fake-account-server.js [port]`, then start the
// service with OPENSKYDIVE_ACCOUNT_API=http://127.0.0.1:<port>. Its /openskydive/connect page
// approves at once, as a signed-in user who clicked "Connect". From the shell, --plan trial|starter|none,
// --used N --limit N and --notice set the account it reports (the app's plan sheet and notice captures).
// --voice down|credits offers Mars Voice whose dictation socket is cut off or refused with credits_exhausted (the
// on-device fallback checks, src/voice/fallback.js).
// Signed out, it issues osa_ install tokens worth 200 free credits (docs/account.md "Free credits without signing
// in"); its model answers "Done." and costs --free-cost credits (default 40) a call, then 402 sign_in_required.
// anonLogs: true takes a log upload from an osa_ install token (the menu's "Send Diagnostic Logs…" signed out);
// by default it refuses one with 401, as the server does until it takes them. --anon-logs from the shell.
// logsError {status, body} answers every log upload with that refusal (a string body is sent as an HTML page;
// status 0 drops the connection, as a network failure does).
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

export const PLANS = [
  { id: "starter", name: "Starter", usd: 1.9, cny: 12.9, period: "month", credits: 190 },
  { id: "pro", name: "Pro", usd: 26.9, cny: 179, period: "month", credits: 2690 },
  { id: "max", name: "Max", usd: 100, cny: 669, period: "month", credits: 10000 },
];
// The code the fake account server accepts to delete the whole account.
export const DELETION_CODE = "123456";
export const GIFT_NOTICE = {
  id: "n-gift", kind: "credit_gift", action: "support_chat", created_at: "2026-12-18T14:00:00Z",
  texts: {
    en: { title: "We added 2,000 credits", body: "Thanks for trying OpenSkydive. We added 2,000 credits to your account. Did something get in your way? Tell us in the support chat." },
    "zh-CN": { title: "已赠送 2,000 积分", body: "感谢试用 OpenSkydive。我们已为你的账号赠送 2,000 积分。使用中卡在哪里了吗？在客服对话里告诉我们。" },
  },
};

const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function fakeAccountServer({ plan = "pro", credits = { used: 10, limit: 1000 }, notices = [], cnyMethods, freeCost = 40, freeIssue = true, voice = null, deletionChannel = "email", anonLogs = false, logsError = null } = {}) {
  const codes = new Map(); // code -> {challenge, redirect}
  const tokens = new Set();
  const state = { notes: [], logs: [], checkouts: [], skills: [], plan, credits, notices, seen: [], orders: new Map(), cnyMethods, installs: new Map(), freeCost, freeIssue, modelCalls: [], reports: [], deletionChannel, anonLogs, logsError }; // orders: order_no -> {plan, status}; installs: token -> credits
  const account = () => ({
    user_id: "u-test", email: "test@example.com", plan: state.plan, plan_ends_at: state.plan ? "2027-01-16T00:00:00Z" : null,
    credits: state.credits,
    gateway: state.plan ? {
      base_url: `${server.base}/api/openskydive/v1`, model: "fake-vision", convention: "norm1000", context_tokens: 65536,
      models: [
        { id: "fake-vision", convention: "norm1000", reasoning_style: "openai", default_reasoning: "low" },
        { id: "Fake-2.0 Flare", convention: "norm1000yx", reasoning_style: "openai", default_reasoning: "low", context_tokens: 131072 },
      ],
    } : null,
    live: state.plan ? { path: "/api/openskydive/v1/live", model: "Mars-Live 1.0" } : null,
    ...(voice && state.plan ? { voice: { path: "/api/openskydive/v1/transcriptions/stream", model: "Mars Voice" } } : {}),
  });
  const installJson = (c) => ({ id: "i-test", credits: c, gateway: {
    base_url: `${server.base}/api/openskydive/v1`, model: "Mars-2.0 Flare", convention: "norm1000", context_tokens: 65536,
    models: [{ id: "Mars-2.0 Flare", convention: "norm1000", reasoning_style: "openai", default_reasoning: "low" }] } });
  const done = (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "Done." }, index: 0 }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop", index: 0 }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } })}\n\ndata: [DONE]\n\n`);
  };
  const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    const token = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
    const authed = tokens.has(token);
    const p = url.pathname;
    if (p === "/openskydive/connect") {
      const redirect = url.searchParams.get("redirect_uri");
      if (!/^http:\/\/127\.0\.0\.1:\d+\/account\/callback$/.test(redirect ?? "")) return json(res, 400, { error: "bad_redirect" });
      const code = b64url(randomBytes(16));
      codes.set(code, { challenge: url.searchParams.get("code_challenge"), redirect });
      res.writeHead(302, { location: `${redirect}?code=${code}&state=${encodeURIComponent(url.searchParams.get("state"))}` });
      return res.end();
    }
    // No token: the callback page's beacon and the service's no-return report carry none (docs/account.md).
    if (p === "/api/openskydive/signin/report" && req.method === "POST") { state.reports.push(body); res.writeHead(204); return res.end(); }
    if (p === "/api/openskydive/device/token" && req.method === "POST") {
      const c = codes.get(body.code);
      codes.delete(body.code);
      const ok = c && c.redirect === body.redirect_uri && b64url(createHash("sha256").update(String(body.code_verifier)).digest()) === c.challenge;
      if (!ok) return json(res, 400, { error: "invalid_grant", message: "bad code" });
      const t = `osd_${b64url(randomBytes(24))}`;
      tokens.add(t);
      return json(res, 200, { token: t, account: account() });
    }
    if (p === "/api/openskydive/install/token" && req.method === "POST") {
      if (!state.freeIssue) return json(res, 429, { error: "too_many_installs", message: "Too many new installs from this network today." });
      const t = `osa_${b64url(randomBytes(24))}`;
      state.installs.set(t, { used: 0, limit: 200 });
      return json(res, 200, { token: t, install: installJson(state.installs.get(t)) });
    }
    if (p === "/api/openskydive/logs" && state.logsError) {
      const { status, body: page } = state.logsError;
      if (!status) return req.socket.destroy();
      if (typeof page !== "string") return json(res, status, page ?? {});
      res.writeHead(status, { "content-type": "text/html" }); return res.end(page);
    }
    const install = state.installs.get(token);
    if (install && p === "/api/openskydive/install/me") return json(res, 200, { install: installJson(install) });
    if (install && p === "/api/openskydive/v1/chat/completions") {
      state.modelCalls.push({ token, model: body.model });
      if (install.used >= install.limit) return json(res, 402, { error: "sign_in_required", message: "The free credits are used up. Sign in to get the free trial." });
      install.used = Math.min(install.limit, install.used + state.freeCost);
      return done(res);
    }
    if (install && state.anonLogs && p === "/api/openskydive/logs") { state.logs.push({ ...body, install: true }); return json(res, 200, { id: `OSL-ANON${String(state.logs.length).padStart(4, "0")}` }); }
    if (p === "/api/openskydive/plans") return json(res, 200, { plans: PLANS, ...(state.cnyMethods ? { cny_methods: state.cnyMethods } : {}) });
    if (!authed) return json(res, 401, { error: "unauthorized" });
    if (p === "/api/openskydive/device/token" && req.method === "DELETE") { tokens.delete(token); return json(res, 200, { ok: true }); }
    // Deleting from the app (docs/account.md): every token goes; the code is DELETION_CODE unless --deletion-code none.
    if (p === "/api/openskydive/data" && req.method === "DELETE") {
      const deleted = { memory: state.notes.length, skills: state.skills.length, logs: state.logs.length, devices: tokens.size };
      tokens.clear(); state.notes = []; state.skills = []; state.logs = []; state.erased = true;
      return json(res, 200, { ok: true, deleted });
    }
    if (p === "/api/openskydive/account/deletion/code") {
      return json(res, 200, state.deletionChannel === "none" ? { channel: "none" } : { channel: "email", target: "t***@example.com", expires_in_seconds: 60 });
    }
    if (p === "/api/openskydive/account/deletion" && req.method === "POST") {
      if (state.deletionChannel !== "none" && !body.code) return json(res, 400, { error: "verification_required", message: "Enter the code we sent you." });
      if (state.deletionChannel !== "none" && body.code !== DELETION_CODE) return json(res, 400, { error: "otp_expired", message: "The code is wrong or expired. Ask for a new one." });
      tokens.clear(); state.deletion = { status: "scheduled", purge_after: "2027-01-05T00:00:00.000Z" };
      return json(res, 202, { deletion: state.deletion });
    }
    if (p === "/api/openskydive/me") return json(res, 200, { account: account() });
    if (p === "/api/openskydive/checkout") {
      state.checkouts.push(body);
      const orderNo = `OSD${state.checkouts.length}`;
      state.orders.set(orderNo, { plan: body.plan, status: "pending" });
      return json(res, 200, { url: `${server.base}/pay/${body.plan}`, order_no: orderNo, ...(body.method ? { method: body.method } : {}) });
    }
    if (p.startsWith("/api/openskydive/orders/")) {
      const o = state.orders.get(decodeURIComponent(p.split("/").pop()));
      if (!o) return json(res, 404, { error: "not_found" });
      if (o.status === "paid") state.plan = o.plan;
      return json(res, 200, { order: { order_no: p.split("/").pop(), plan: o.plan, status: o.status }, account: account() });
    }
    if (p === "/api/openskydive/logs") { state.logs.push(body); return json(res, 200, { id: `OSL-TEST${String(state.logs.length).padStart(4, "0")}` }); }
    if (p === "/api/openskydive/memory" && req.method === "GET") return json(res, 200, { notes: state.notes });
    if (p === "/api/openskydive/memory" && req.method === "POST") {
      const ids = body.notes.map((n) => { const id = `m${state.notes.length + 1}`; state.notes.push({ id, text: n.text, created_at: new Date().toISOString() }); return id; });
      return json(res, 200, { ids });
    }
    if (p.startsWith("/api/openskydive/memory/") && req.method === "DELETE") {
      state.notes = state.notes.filter((n) => n.id !== p.split("/").pop());
      return json(res, 200, { ok: true });
    }
    if (p === "/api/openskydive/skills" && req.method === "GET") {
      return json(res, 200, { skills: state.skills.filter((s) => s.enabled !== false) });
    }
    if (p === "/api/openskydive/notices" && req.method === "GET") return json(res, 200, { notices: state.notices.filter((n) => !state.seen.includes(n.id)) });
    const seen = /^\/api\/openskydive\/notices\/([^/]+)\/seen$/.exec(p);
    if (seen && req.method === "POST") {
      const id = decodeURIComponent(seen[1]);
      if (!state.notices.some((n) => n.id === id)) return json(res, 404, { error: "not_found" });
      if (!state.seen.includes(id)) state.seen.push(id);
      return json(res, 200, { ok: true });
    }
    if (p === "/api/openskydive/support/identity") return json(res, 200, { app_id: "test-app", user_id: "u-test", token: "jwt.test" });
    return json(res, 404, { error: "not_found" });
  });
  server.state = state;
  server.tokens = tokens; // a test may sign a service in with a token of its own
  // Mars Voice that cannot serve: "down" cuts the socket (no network), "credits" refuses as the real server does.
  server.on("upgrade", (req, socket) => {
    if (voice !== "credits") { socket.destroy(); return; }
    const body = JSON.stringify({ error: "credits_exhausted" });
    socket.end(`HTTP/1.1 402 Payment Required\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`);
  });
  server.start = (port = 0) => new Promise((r) => server.listen(port, "127.0.0.1", () => { server.base = `http://127.0.0.1:${server.address().port}`; r(server); }));
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const plan = arg("--plan") ?? "pro";
  const cnyMethodsArg = arg("--cny-methods");
  const s = await fakeAccountServer({
    plan: plan === "none" ? null : plan,
    credits: { used: Number(arg("--used") ?? 10), limit: Number(arg("--limit") ?? 1000) },
    notices: process.argv.includes("--notice") ? [GIFT_NOTICE] : [],
    cnyMethods: cnyMethodsArg ? cnyMethodsArg.split(",").filter(Boolean) : undefined,
    freeCost: Number(arg("--free-cost") ?? 40),
    voice: arg("--voice") ?? null,
    anonLogs: process.argv.includes("--anon-logs"),
    deletionChannel: arg("--deletion-code") === "none" ? "none" : "email",
  }).start(Number(process.argv[2]?.startsWith("--") ? 18791 : process.argv[2] ?? 18791));
  console.log(`fake account server on ${s.base}`);
}

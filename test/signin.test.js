// Sign-in diagnostics (src/account/signin.js) and the system proxy (src/net/proxy.js): every way a website
// sign-in can stop on this machine leaves a service-log line and a failed `sign_in` usage event.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "../src/account/index.js";
import { classify, reportBeacon, reportedCode } from "../src/account/signin.js";
import { accountCallback } from "../src/account/routes.js";
import { callbackPage } from "../src/account/page.js";
import { eventRecord } from "../src/telemetry/record.js";
import { parseWindows, parseMac, proxyUrl, noProxy, resolveProxy, applyProxy, rerouteProxy } from "../src/net/proxy.js";
import { fakeAccountServer } from "./fake-account-server.js";

const fakes = [];
after(() => { for (const f of fakes) f.close(); });

async function setup({ api, signin = {}, fetch: fetchImpl } = {}) {
  let base = api;
  if (!base) { const fake = await fakeAccountServer({}).start(); fakes.push(fake); base = fake.base; }
  const dir = mkdtempSync(join(tmpdir(), "osd-signin-"));
  const lines = [];
  const events = [];
  let clock = 1_000_000;
  const account = new Account({
    cfg: { account: { api: base, file: join(dir, "account.json") }, providers: [] }, port: 18790, log: (l) => lines.push(l),
    deps: { playbookDir: join(dir, "pb"), now: () => clock, signin: { uptime: () => 12, ...signin }, fetch: fetchImpl, reach: { delaysMs: [0, 0] } },
  });
  account.usage = { event: (r) => events.push(r), status: () => ({ usage_log: false, usage_queued: 0 }), signedIn() {} };
  return { account, lines, events, tick: (ms) => { clock += ms; } };
}

const back = async (url) => new URL((await fetch(url, { redirect: "manual" })).headers.get("location")).searchParams;

test("an unknown link is logged with its stage and uptime", async () => {
  const { account, lines, events } = await setup();
  await assert.rejects(account.callback(new URLSearchParams({ state: "gone", code: "c" })), /expired/);
  assert.match(lines.at(-1), /sign-in failed at link: bad_state: the link is unknown to this service \(up 12 s\)/);
  assert.deepEqual([events[0].name, events[0].ok, events[0].error_code], ["sign_in", false, "not_found"]);
});

test("an unreachable account server is logged as a network failure and the page says why", async () => {
  const { account, lines, events } = await setup({ api: "http://127.0.0.1:9" });
  const { url } = account.login();
  const state = new URL(url).searchParams.get("state");
  const err = await account.callback(new URLSearchParams({ state, code: "c" })).catch((e) => e);
  assert.equal(err.code, "unreachable");
  assert.match(lines.at(-1), /sign-in failed at network: unreachable: account server unreachable.* \(3 tries\)$/);
  assert.equal(lines.filter((l) => /code exchange try \d did not reach the server/.test(l)).length, 2);
  assert.equal(events.at(-1).error_code, "other");
  const page = callbackPage({ ok: false, message: err.message, code: err.code, acceptLanguage: "zh-CN" });
  assert.match(page, /连不上服务器/);
});

// A fetch that fails like undici behind a dropped VPN connection for the first `drops` token calls, then passes.
function droppingFetch(drops) {
  const calls = [];
  const impl = (url, init) => {
    calls.push(new URL(url).pathname);
    if (url.endsWith("/device/token") && drops-- > 0) {
      return Promise.reject(new TypeError("fetch failed", { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } }));
    }
    return fetch(url, init);
  };
  return { impl, calls };
}

test("a token call that never reached the server is tried again and the sign-in finishes", async () => {
  const net = droppingFetch(2);
  const { account, lines, events } = await setup({ fetch: net.impl });
  const s = await account.callback(await back(account.login().url));
  assert.equal(s.signed_in, true);
  assert.equal(net.calls.filter((p) => p.endsWith("/device/token")).length, 3);
  assert.match(lines.find((l) => /code exchange try 1/.test(l)), /UND_ERR_CONNECT_TIMEOUT/);
  assert.ok(!lines.some((l) => /sign-in failed/.test(l)) && !events.some((e) => e.ok === false));
});

test("a code the server refused is never sent again", async () => {
  const net = droppingFetch(0);
  const { account, lines } = await setup({ fetch: net.impl });
  const sent = await back(account.login().url);
  sent.set("code", "not-the-code");
  const err = await account.callback(sent).catch((e) => e);
  assert.equal(err.status, 400);
  assert.equal(net.calls.filter((p) => p.endsWith("/device/token")).length, 1);
  assert.ok(!lines.some((l) => /code exchange try/.test(l)) && !/tries\)/.test(lines.at(-1)));
});

test("a failed callback page reports to the website by beacon, with the link's challenge", async () => {
  const { account } = await setup({ api: "http://127.0.0.1:9" });
  const { url } = account.login();
  const sent = new URL(url).searchParams;
  const params = new URLSearchParams({ state: sent.get("state"), code: "c</script>1" });
  const err = await account.callback(params).catch((e) => e);
  const b = reportBeacon(err, params, { api: "http://127.0.0.1:9/", version: "9.9.9", os: "win32" });
  assert.equal(b.url, "http://127.0.0.1:9/api/openskydive/signin/report");
  assert.deepEqual(b.body, { stage: "network", error: "unreachable", version: "9.9.9", os: "win32", code: "c</script>1", challenge: sent.get("code_challenge") });
  const page = callbackPage({ ok: false, message: err.message, code: err.code, beacon: b });
  assert.match(page, /navigator\.sendBeacon\("http:\/\/127\.0\.0\.1:9\/api\/openskydive\/signin\/report"/);
  assert.match(page, /text\/plain;charset=UTF-8/);
  const plain = callbackPage({ ok: false, message: err.message, code: err.code });
  assert.equal(page.match(/<\/script>/g).length, plain.match(/<\/script>/g).length + 1, "the code cannot close the script element");
  assert.ok(!callbackPage({ ok: true, beacon: b }).includes("sendBeacon"), "a finished sign-in sends nothing");
  // An unknown link has no challenge; the code still names it. No account server configured: no beacon.
  const unknown = await account.callback(new URLSearchParams({ state: "gone", code: "k" })).catch((e) => e);
  assert.deepEqual(reportBeacon(unknown, new URLSearchParams({ code: "k" }), { api: "https://x.test", version: "1", os: "darwin" }).body,
    { stage: "link", error: "bad_state", version: "1", os: "darwin", code: "k" });
  assert.equal(reportBeacon(unknown, params, {}), null);
});

test("the callback route serves the beacon from the account's server", async () => {
  const { account } = await setup({ api: "http://127.0.0.1:9" });
  const res = { writeHead(s) { this.status = s; }, end(b) { this.body = b; } };
  await accountCallback({ headers: {} }, res, new URL("http://127.0.0.1:18790/account/callback?state=gone&code=k"), account, null);
  assert.equal(res.status, 400);
  assert.match(res.body, /sendBeacon\("http:\/\/127\.0\.0\.1:9\/api\/openskydive\/signin\/report"/);
  assert.match(res.body, /\\"code\\":\\"k\\"/);
});

test("a link whose browser never came back is logged when the next one opens, once", async () => {
  const { account, lines, events, tick } = await setup();
  account.login();
  tick(5_000);
  account.login(); // a double click: too soon to call the first one abandoned
  assert.equal(events.length, 0);
  tick(30_000);
  account.login();
  assert.equal(lines.filter((l) => /never came back/.test(l)).length, 2);
  tick(30_000);
  account.login();
  assert.equal(lines.filter((l) => /never came back/.test(l)).length, 3, "each link is reported once");
  assert.ok(events.every((e) => e.error_code === "timeout"));
});

test("a link whose browser never came back is reported to the server by the service", async () => {
  const fake = await fakeAccountServer({}).start();
  fakes.push(fake);
  const { account, lines, events } = await setup({ api: fake.base, signin: { noReturnMs: 500 } });
  const challenge = new URL(account.login().url).searchParams.get("code_challenge");
  const done = await back(account.login().url); // the second link comes back in time
  await account.callback(done);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(fake.state.reports.length, 1, `only the link that never came back is reported: ${lines.join(" | ")}`);
  const r = fake.state.reports[0];
  assert.deepEqual([r.challenge, r.stage, r.error], [challenge, "link", "no_return"]);
  assert.match(r.version, /^\d+\.\d+\.\d+/);
  assert.equal(account.links.size, 1, "the link stays open for a user who is still signing up");
  assert.ok(lines.some((l) => /sign-in link still open/.test(l)) && lines.some((l) => /told the server/.test(l)));
  assert.deepEqual(events.map((e) => e.error_code), ["timeout"]);
  account.login(); // the next link does not log it twice
  assert.equal(lines.filter((l) => /sign-in link (still open|expired|opened)/.test(l)).length, 1);
  await account.signin.report({ challenge }, { version: "1", os: "freebsd" });
  assert.equal(fake.state.reports.at(-1).os, undefined, "an OS the server does not list is left out");
});

test("a report the server cannot take is logged, never thrown", async () => {
  const { account, lines } = await setup({ api: "http://127.0.0.1:9" });
  await account.signin.report({ challenge: "c" });
  assert.match(lines.at(-1), /sign-in report not sent: account server unreachable/);
});

test("a finished sign-in logs no failure", async () => {
  const { account, lines, events } = await setup();
  const s = await account.callback(await back(account.login().url));
  assert.equal(s.signed_in, true);
  assert.ok(!lines.some((l) => /sign-in failed/.test(l)));
  assert.equal(events.length, 0);
});

test("classify maps every failure to a code the server accepts", () => {
  assert.deepEqual(classify({ code: "access_denied", stage: "website" }), { stage: "website", code: "aborted" });
  assert.deepEqual(classify({ code: "invalid_grant", status: 400 }), { stage: "exchange", code: "invalid_args" });
  assert.throws(() => eventRecord({ name: "sign_in", failed: "made_up" }), /unknown failure/);
  assert.equal(eventRecord({ name: "sign_in" }).ok, true);
});

test("Windows Internet Settings: the HTTPS entry of a per-scheme list, bypass list without <local>", () => {
  const out = `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http=127.0.0.1:7890;https=127.0.0.1:7891;socks=127.0.0.1:7892
    ProxyOverride    REG_SZ    localhost;*.corp.example;10.*;<local>`;
  const r = parseWindows(out);
  assert.equal(r.url, "http://127.0.0.1:7891");
  assert.equal(noProxy(r.bypass), "localhost,127.0.0.1,::1,[::1],.corp.example");
  assert.equal(parseWindows(out.replace("0x1", "0x0")).url, null);
  assert.equal(proxyUrl("socks=127.0.0.1:1080"), null);
});

test("macOS scutil: HTTPS proxy and exceptions", () => {
  const out = `<dictionary> {
  ExceptionsList : <array> {
    0 : *.local
    1 : 169.254/16
  }
  HTTPSEnable : 1
  HTTPSPort : 6152
  HTTPSProxy : 127.0.0.1
  ProxyAutoConfigEnable : 0
}`;
  const r = parseMac(out);
  assert.equal(r.url, "http://127.0.0.1:6152");
  assert.deepEqual(r.bypass, ["*.local", "169.254/16"]);
  assert.equal(r.pac, null);
});

test("route order: OPENSKYDIVE_PROXY, then environment, then the system; the log never shows a password", async () => {
  const exec = async () => "    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    10.0.0.1:8080";
  assert.equal((await resolveProxy({ env: { OPENSKYDIVE_PROXY: "off", HTTPS_PROXY: "http://e:1" }, platform: "win32", exec })).url, null);
  assert.equal((await resolveProxy({ env: { HTTPS_PROXY: "http://e:1" }, platform: "win32", exec })).source, "env");
  const sys = await resolveProxy({ env: {}, platform: "win32", exec });
  assert.deepEqual([sys.url, sys.source], ["http://10.0.0.1:8080", "system"]);
  let applied = null;
  const line = await applyProxy({ env: { OPENSKYDIVE_PROXY: "http://u:secret@p:3128" }, setGlobal: (o) => { applied = o; return () => {}; } });
  assert.equal(line, "proxy: http://***@p:3128 from setting");
  assert.match(applied.no_proxy, /^localhost,127\.0\.0\.1/);
  assert.match(await applyProxy({ env: {}, platform: "linux", setGlobal: () => assert.fail("no proxy to set") }), /^proxy: none; direct/);
});

test("run again, the route follows the system: a proxy turned off is undone, a new one replaces the old", async () => {
  const on = (port) => async () => `    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    127.0.0.1:${port}\n`;
  const off = async () => "    ProxyEnable    REG_DWORD    0x0\n";
  const seen = [];
  const setGlobal = (o) => { seen.push(`set ${o.https_proxy}`); return () => seen.push(`undo ${o.https_proxy}`); };
  const read = (exec) => rerouteProxy({ env: {}, platform: "win32", exec, setGlobal });
  assert.equal((await read(on(7890))).changed, true);
  assert.equal(await applyProxy({ env: {}, platform: "win32", exec: on(7890), setGlobal }), "proxy: http://127.0.0.1:7890 from system");
  assert.equal(seen.length, 1, "the same route is not set twice");
  const gone = await read(off);
  assert.deepEqual([gone.changed, gone.line], [true, "proxy: none; direct"]);
  await read(on(7891));
  await read(on(7892));
  await read(off);
  assert.deepEqual(seen, ["set http://127.0.0.1:7890", "undo http://127.0.0.1:7890", "set http://127.0.0.1:7891",
    "undo http://127.0.0.1:7891", "set http://127.0.0.1:7892", "undo http://127.0.0.1:7892"]);
});

test("read again after a failed call, the same proxy is left for one direct try, then taken back", async () => {
  const on = async () => "    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    127.0.0.1:7893\n";
  const seen = [];
  const setGlobal = (o) => { seen.push(`set ${o.https_proxy}`); return () => seen.push(`undo ${o.https_proxy}`); };
  const read = () => rerouteProxy({ env: {}, platform: "win32", exec: on, setGlobal });
  await read();
  const direct = await read();
  assert.deepEqual([direct.changed, direct.line], [true, "proxy: http://127.0.0.1:7893 is still set but a call through it did not reach the server; direct"]);
  const back = await read();
  assert.deepEqual([back.changed, back.line], [true, "proxy: http://127.0.0.1:7893 from system"]);
  await rerouteProxy({ env: {}, platform: "win32", exec: async () => "    ProxyEnable    REG_DWORD    0x0\n", setGlobal });
  assert.deepEqual(seen, ["set http://127.0.0.1:7893", "undo http://127.0.0.1:7893", "set http://127.0.0.1:7893", "undo http://127.0.0.1:7893"]);
});

test("an exchange refused by a proxy the user turned off reads the route again and finishes on the next try", async () => {
  let routed = false;
  const calls = [];
  const impl = (url, init) => {
    calls.push(new URL(url).pathname);
    if (url.endsWith("/device/token") && !routed) return Promise.reject(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }));
    return fetch(url, init);
  };
  const { account, lines } = await setup({ fetch: impl });
  const rereads = [];
  account.api.reroute = async (e) => { rereads.push(e.why); routed = true; };
  const s = await account.callback(await back(account.login().url));
  assert.equal(s.signed_in, true);
  assert.equal(calls.filter((p) => p.endsWith("/device/token")).length, 2);
  assert.deepEqual(rereads, ["ECONNREFUSED"]);
  assert.match(lines.find((l) => /code exchange try 1/.test(l)), /ECONNREFUSED/);
});

test("an unreachable report names the transport's code within the server's error rule", () => {
  const net = (why) => Object.assign(new Error("x"), { code: "unreachable", why });
  assert.equal(reportedCode(net("ECONNRESET")), "unreachable_econnreset");
  assert.equal(reportedCode(net("TimeoutError")), "unreachable_timeouterror");
  assert.equal(reportedCode(net("UND_ERR_CONNECT_TIMEOUT")), "unreachable_und_err_connect_timeout");
  assert.equal(reportedCode(net("UNABLE_TO_GET_ISSUER_CERT_LOCALLY")), "unreachable_unable_to_get_issuer_cert_lo");
  assert.equal(reportedCode(net("ERR_TLS_CERT_ALTNAME_INVALID")), "unreachable_err_tls_cert_altname_invalid");
  assert.equal(reportedCode(net(undefined)), "unreachable");
  assert.equal(reportedCode(net("123")), "unreachable");
  assert.equal(reportedCode({ code: "bad_state", why: "ECONNRESET" }), "bad_state");
  for (const why of ["ECONNRESET", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "a-b.c"]) assert.match(reportedCode(net(why)), /^[a-z_]{1,40}$/);
});

test("three exchange tries that never reach the server report the last try's transport code", async () => {
  const net = droppingFetch(3);
  const { account } = await setup({ fetch: net.impl });
  const { url } = account.login();
  const sent = new URL(url).searchParams;
  const params = new URLSearchParams({ state: sent.get("state"), code: "c1" });
  const err = await account.callback(params).catch((e) => e);
  assert.equal(err.code, "unreachable");
  assert.equal(net.calls.filter((p) => p.endsWith("/device/token")).length, 3);
  assert.equal(reportBeacon(err, params, { api: "https://x.test", version: "1", os: "win32" }).body.error, "unreachable_und_err_connect_timeout");
});

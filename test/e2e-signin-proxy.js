// End-to-end check of a website sign-in when only a proxy reaches the account server (src/net/proxy.js,
// src/account/signin.js): node test/e2e-signin-proxy.js
// The fake account server (fake-account-server.js) is addressed as http://osd-fake.test:<port>, a name that
// resolves nowhere, so only a proxy reaches it, as when a browser goes through a VPN's system proxy and
// the service goes direct. Two services from this checkout run on free ports with temporary state dirs:
//   1. OPENSKYDIVE_PROXY=off: the browser leg finishes, the exchange cannot reach the server, and the callback
//      page says so; the service log names the stage ("sign-in failed at network").
//   2. OPENSKYDIVE_PROXY=<the proxy>: the same sign-in finishes, and the proxy carried the exchange.
//   3. The proxy drops the first token call (a VPN losing one connection): the service tries again and finishes.
//   4. The service stops and starts again while the user is still on the website: the link still signs in (links.js).
// Waits its turn in the live-test queue (it starts services; it drives no app).
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeAccountServer } from "./fake-account-server.js";
import { liveSetup } from "./live-setup.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
await liveSetup("test/e2e-signin-proxy.js", []);
const fake = await fakeAccountServer({}).start();
const fakePort = new URL(fake.base).port;
const seen = [];
// Token calls the proxy still has to drop, by path: a plain proxy request names it, and the fake's plain HTTP shows it
// inside a CONNECT tunnel too (one the service may already hold open from an earlier call).
let dropToken = 0;
// Node tunnels with CONNECT, or (Node 26) sends an http:// URL as a plain proxy request: serve both, to the fake.
const proxy = http.createServer((req, res) => {
  const target = new URL(req.url);
  seen.push(target.host);
  if (target.pathname.endsWith("/device/token") && dropToken > 0) { dropToken--; req.socket.destroy(); return; }
  const up = http.request({ host: "127.0.0.1", port: target.port, path: target.pathname + target.search, method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on("error", () => { res.writeHead(502); res.end(); });
  req.pipe(up);
});
proxy.on("connect", (req, sock, head) => {
  seen.push(req.url);
  const up = net.connect(Number(req.url.split(":").pop()), "127.0.0.1", () => { sock.write("HTTP/1.1 200 Connection Established\r\n\r\n"); up.write(head); up.pipe(sock); });
  sock.on("data", (d) => {
    if (dropToken > 0 && d.includes("/device/token")) { dropToken--; sock.destroy(); up.destroy(); return; }
    up.write(d);
  });
  up.on("error", () => sock.destroy());
  sock.on("error", () => up.destroy());
});
await new Promise((ok) => proxy.listen(0, "127.0.0.1", ok));
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const services = [];
let failures = 0;
const check = (label, ok, extra = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : ` ${extra}`}`); };
async function done(code) {
  for (const s of services) {
    if (s.svc.exitCode === null) await new Promise((ok) => { s.svc.once("exit", ok); s.svc.kill(); });
    rmSync(s.dir, { recursive: true, force: true, maxRetries: 5 });
  }
  fake.close();
  proxy.close();
  process.exit(code);
}
process.on("SIGINT", () => { done(130); });

async function start(proxySetting, { port, dir } = {}) {
  port ??= await freePort();
  dir ??= mkdtempSync(join(tmpdir(), "osd-signin-proxy-e2e-"));
  const env = { ...process.env, OPENSKYDIVE_ACCOUNT_API: `http://osd-fake.test:${fakePort}`, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json"),
    OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_TRACES_DIR: join(dir, "traces"), OPENSKYDIVE_PROXY: proxySetting };
  for (const k of ["OPENSKYDIVE_TOKEN", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"]) delete env[k];
  const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { env, stdio: "ignore" });
  const s = { svc, dir, port, base: `http://127.0.0.1:${port}` };
  services.push(s);
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${s.base}/health`).then((r) => r.ok).catch(() => false)) break;
    await new Promise((ok) => setTimeout(ok, 250));
  }
  s.log = () => { try { return readFileSync(join(dir, "openskydive.log"), "utf8"); } catch { return ""; } };
  return s;
}

// The app's step (POST /account/login), then the browser's: the website (reached directly, as the browser's own
// route does) approves and sends it back to the loopback callback.
// `meanwhile` runs while the user is still on the website.
async function signIn(s, { drop = 0, meanwhile } = {}) {
  const { url } = await fetch(`${s.base}/account/login`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.json());
  await meanwhile?.();
  const site = new URL(url);
  site.host = `127.0.0.1:${fakePort}`;
  const back = (await fetch(site, { redirect: "manual" })).headers.get("location");
  dropToken = drop;
  const page = await fetch(back, { headers: { "accept-language": "en" } });
  return { status: page.status, html: await page.text() };
}

const direct = await start("off");
const a = await signIn(direct);
check("without the proxy the exchange fails and the page says the app could not reach the server",
  a.status === 400 && /could not reach the server/.test(a.html), `status ${a.status}`);
check("the service log names the stage", /sign-in failed at network: unreachable/.test(direct.log()), direct.log().slice(-400));

const viaProxy = await start(`http://127.0.0.1:${proxy.address().port}`);
const b = await signIn(viaProxy);
check("through the proxy the same sign-in finishes", b.status === 200 && /OpenSkydive is connected/.test(b.html), `status ${b.status}`);
check("the service log names the proxy it uses", /proxy: http:\/\/127\.0\.0\.1:\d+ from setting/.test(viaProxy.log()));
check("the proxy carried the account calls", seen.some((h) => h.startsWith("osd-fake.test:")), JSON.stringify(seen));
const me = await fetch(`${viaProxy.base}/account`).then((r) => r.json());
check("the service is signed in", me.signed_in === true);

const flaky = await start(`http://127.0.0.1:${proxy.address().port}`);
const c = await signIn(flaky, { drop: 1 });
check("a token call the proxy dropped is tried again and the sign-in finishes", c.status === 200 && /OpenSkydive is connected/.test(c.html), `status ${c.status}`);
check("the service log names the retry", /code exchange try 1 did not reach the server/.test(flaky.log()) && !/sign-in failed/.test(flaky.log()), flaky.log().slice(-400));

const proxyUrl = `http://127.0.0.1:${proxy.address().port}`;
const before = await start(proxyUrl);
const d = await signIn(before, { meanwhile: async () => {
  await new Promise((ok) => { before.svc.once("exit", ok); before.svc.kill(); });
  await start(proxyUrl, before);
} });
check("a link opened before the service restarted still signs in", d.status === 200 && /OpenSkydive is connected/.test(d.html), `status ${d.status}`);
await done(failures ? 1 : 0);

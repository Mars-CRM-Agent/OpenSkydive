// The service's route to the account server follows a proxy turned off or on while it runs (src/net/proxy.js
// rerouteProxy, src/account/api.js reroute), with Node's real global proxy and fetch. The server is addressed as
// http://[::ffff:127.0.0.1]:<port>: that spelling of loopback is not on the bypass list, so a proxy carries it while one is
// set (each proxy counts what it carried), and direct it still resolves. Through a proxy that has stopped a call is
// refused (ECONNREFUSED), which is what a Windows service reported on 2026-12-28 after its user turned the proxy off.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { AccountApi } from "../src/account/api.js";
import { rerouteProxy } from "../src/net/proxy.js";

const open = [];
after(() => { for (const s of open) s.close(); });
const listen = (srv) => new Promise((ok) => srv.listen(0, "127.0.0.1", () => { open.push(srv); ok(srv.address().port); }));

// A proxy that sends every request to 127.0.0.1, whatever host it names: plain requests and CONNECT tunnels.
function proxyServer() {
  const srv = http.createServer((req, res) => {
    srv.carried = (srv.carried ?? 0) + 1;
    const target = new URL(req.url);
    const up = http.request({ host: "127.0.0.1", port: target.port, path: target.pathname, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  srv.on("connect", (req, sock, head) => {
    srv.carried = (srv.carried ?? 0) + 1;
    const up = net.connect(Number(req.url.split(":").pop()), "127.0.0.1", () => { sock.write("HTTP/1.1 200 Connection Established\r\n\r\n"); up.write(head); up.pipe(sock); sock.pipe(up); });
    up.on("error", () => sock.destroy());
    sock.on("error", () => up.destroy());
  });
  return srv;
}

const stop = (srv) => new Promise((ok) => { srv.closeAllConnections?.(); srv.close(ok); });

test("a proxy turned off after start is refused, then dropped; a proxy turned on carries the calls", { skip: typeof http.setGlobalProxyFromEnv !== "function" && "this Node has no global proxy" }, async () => {
  const account = http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); });
  const port = await listen(account);
  const off = "    ProxyEnable    REG_DWORD    0x0\n";
  let system = off;
  const proxyOn = (p) => { system = `    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    127.0.0.1:${p}\n`; };
  const read = () => rerouteProxy({ env: {}, platform: "win32", exec: async () => system });
  const api = new AccountApi(`http://[::ffff:127.0.0.1]:${port}`);
  const why = () => api.call("GET", "/api/openskydive/plans", { timeoutMs: 5000 }).then(() => "answered", (e) => e.why);

  const first = proxyServer();
  proxyOn(await listen(first));
  await read(); // the route read at start
  assert.equal(await why(), "answered");
  assert.equal(first.carried, 1);

  await stop(first); // the user quits the VPN, which turns the system proxy off
  system = off;
  assert.equal(await why(), "ECONNREFUSED", "without a new read the service keeps the proxy that has gone");
  api.reroute = read;
  assert.equal(await why(), "ECONNREFUSED", "this call still went to the old proxy; it reads the route again");
  assert.equal(await why(), "answered", "the next call goes direct, as the browser does");

  const second = proxyServer();
  proxyOn(await listen(second)); // the user turns a VPN on; a call that cannot go direct reads the route again
  assert.equal((await read()).changed, true);
  assert.equal(await why(), "answered");
  assert.equal(second.carried, 1, "the new proxy carried the call");
  system = off;
  await read();
});

// Incident 20261228-1752: the system proxy stayed set and the browser got through, but every call the service sent
// through that proxy failed (here: the proxy takes each connection and never answers). The route read again names the same proxy, so
// the next try goes direct; a direct call that fails in turn takes the proxy back.
test("a proxy that stays set but fails every call is bypassed on the next try", { skip: typeof http.setGlobalProxyFromEnv !== "function" && "this Node has no global proxy" }, async () => {
  const account = http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); });
  const port = await listen(account);
  const held = [];
  const broken = net.createServer((sock) => { broken.carried = (broken.carried ?? 0) + 1; held.push(sock); });
  after(() => { for (const s of held) s.destroy(); });
  const proxyPort = await listen(broken);
  const system = `    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    127.0.0.1:${proxyPort}\n`;
  const read = () => rerouteProxy({ env: {}, platform: "win32", exec: async () => system });
  const api = new AccountApi(`http://[::ffff:127.0.0.1]:${port}`);
  const why = () => api.call("GET", "/api/openskydive/plans", { timeoutMs: 500 }).then(() => "answered", (e) => e.why ?? e.code);

  await read(); // the route read at start: the broken proxy
  api.reroute = read;
  assert.equal(await why(), "TimeoutError", "the call through the broken proxy fails");
  assert.equal(broken.carried, 1);
  assert.equal(await why(), "answered", "the setting still names that proxy, so the next try went direct");
  assert.equal(broken.carried, 1, "the proxy carried nothing more");

  const { changed, line } = await read(); // a direct call failed: the setting is read again
  assert.equal(changed, true);
  assert.match(line, new RegExp(`proxy: http://127.0.0.1:${proxyPort} from system`));
  assert.equal(await why(), "TimeoutError", "back on the proxy");
  assert.equal(broken.carried, 2);
  await rerouteProxy({ env: {}, platform: "win32", exec: async () => "    ProxyEnable    REG_DWORD    0x0\n" });
});

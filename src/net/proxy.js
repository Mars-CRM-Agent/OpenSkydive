// The proxy the service's own HTTPS calls use (account, hosted models, usage log), so they take the same route
// as the user's browser. A browser follows the system proxy (Windows Internet Settings, macOS Network settings);
// Node's fetch follows none of it, so behind a proxy-mode VPN or a company proxy the browser reaches the website
// while the service cannot reach the API and a sign-in never finishes. Order: OPENSKYDIVE_PROXY ("off" or a URL),
// then HTTPS_PROXY / HTTP_PROXY / ALL_PROXY, then the system setting. Loopback never goes through the proxy.
// Needs Node's http.setGlobalProxyFromEnv (Node 24.5 and later); older Node keeps the direct route.
import http from "node:http";
import { execFile } from "node:child_process";

const LOOPBACK = ["localhost", "127.0.0.1", "::1", "[::1]"];
const WIN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 3000, windowsHide: true }, (err, out) => resolve(err ? "" : String(out)));
});

// "host:port" or "http=h:p;https=h:p;socks=h:p" (Windows ProxyServer) -> an http:// URL, or null.
export function proxyUrl(server) {
  const s = String(server ?? "").trim();
  if (!s) return null;
  const parts = Object.fromEntries(s.split(";").filter(Boolean).map((p) => (p.includes("=") ? p.split("=", 2) : ["*", p])));
  const hostPort = parts.https ?? parts.http ?? parts["*"];
  if (!hostPort) return null; // socks only: Node's built-in proxy speaks HTTP CONNECT only
  return /^[a-z]+:\/\//i.test(hostPort) ? hostPort : `http://${hostPort}`;
}

// Bypass entries -> NO_PROXY: "*.corp.example" becomes ".corp.example"; "<local>" and IP wildcards have no
// NO_PROXY form and are dropped. Loopback is always first.
export function noProxy(list = []) {
  const out = [...LOOPBACK];
  for (const raw of list) {
    const e = String(raw).trim().toLowerCase();
    if (!e || e === "<local>" || (/^[\d.*]+$/.test(e) && e.includes("*"))) continue;
    const v = e.startsWith("*.") ? e.slice(1) : e;
    if (!out.includes(v)) out.push(v);
  }
  return out.join(",");
}

// `reg query` output of Internet Settings -> {url, bypass, pac}.
export function parseWindows(text) {
  const val = (name) => text.match(new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.*)$`, "mi"))?.[1]?.trim() ?? "";
  const on = /^0x0*1$/i.test(val("ProxyEnable"));
  return { url: on ? proxyUrl(val("ProxyServer")) : null, bypass: val("ProxyOverride").split(";"), pac: val("AutoConfigURL") || null };
}

// `scutil --proxy` output -> {url, bypass, pac}.
export function parseMac(text) {
  const val = (name) => text.match(new RegExp(`^\\s*${name}\\s*:\\s*(.*)$`, "m"))?.[1]?.trim() ?? "";
  const pick = (kind) => (val(`${kind}Enable`) === "1" && val(`${kind}Proxy`) ? `http://${val(`${kind}Proxy`)}:${val(`${kind}Port`) || 80}` : null);
  const list = text.match(/ExceptionsList\s*:\s*<array>\s*\{([\s\S]*?)\}/)?.[1] ?? "";
  const bypass = [...list.matchAll(/^\s*\d+\s*:\s*(.+)$/gm)].map((m) => m[1].trim());
  return { url: pick("HTTPS") ?? pick("HTTP"), bypass, pac: val("ProxyAutoConfigEnable") === "1" ? val("ProxyAutoConfigURLString") || "on" : null };
}

export async function systemProxy(platform = process.platform, exec = run) {
  if (platform === "win32") return parseWindows(await exec("reg", ["query", WIN_KEY]));
  if (platform === "darwin") return parseMac(await exec("scutil", ["--proxy"]));
  return { url: null, bypass: [], pac: null };
}

// Decide the route: {url, no_proxy, source: "off"|"setting"|"env"|"system"|"none", pac}.
export async function resolveProxy({ env = process.env, platform = process.platform, exec = run } = {}) {
  const own = String(env.OPENSKYDIVE_PROXY ?? "").trim();
  if (own === "off") return { url: null, source: "off" };
  if (own) return { url: proxyUrl(own), no_proxy: noProxy(), source: "setting" };
  const fromEnv = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy;
  if (fromEnv) return { url: proxyUrl(fromEnv), no_proxy: noProxy(String(env.NO_PROXY || env.no_proxy || "").split(",")), source: "env" };
  const sys = await systemProxy(platform, exec);
  if (sys.url) return { url: sys.url, no_proxy: noProxy(sys.bypass), source: "system", pac: sys.pac };
  return { url: null, source: "none", pac: sys.pac };
}

// The route this process runs on now: the proxy URL and no_proxy it was given, and the function that undoes it
// (Node's setGlobalProxyFromEnv answers one). A route is only ever replaced through `restore`: setting an empty
// route over an earlier one leaves the earlier one in force.
let current = { url: null, noProxy: null, restore: null };

// Apply it to fetch and http(s).request for this process; answers one line for the service log. Run again, it
// follows the route as it is now: a proxy turned off since the last run is undone, a new one replaces the old.
export async function applyProxy(opts = {}) {
  const set = opts.setGlobal ?? http.setGlobalProxyFromEnv;
  let r;
  try { r = await resolveProxy(opts); } catch (e) { return `proxy: not read (${e.message}); ${current.url ? `still ${redactUrl(current.url)}` : "direct"}`; }
  const pac = r.pac ? ` (a proxy auto-config script is set; scripts are not followed)` : "";
  if (r.url && typeof set !== "function") return `proxy: ${redactUrl(r.url)} from ${r.source} not used: this Node has no setGlobalProxyFromEnv; direct`;
  if (r.url !== current.url || (r.url && r.no_proxy !== current.noProxy)) {
    if (current.url && !current.restore) return `proxy: ${r.url ? redactUrl(r.url) : "none"} from ${r.source}, but this Node cannot undo ${redactUrl(current.url)}: restart OpenSkydive`;
    current.restore?.();
    current = { url: null, noProxy: null, restore: null };
    if (r.url) {
      const restore = set({ https_proxy: r.url, http_proxy: r.url, no_proxy: r.no_proxy });
      current = { url: r.url, noProxy: r.no_proxy, restore: typeof restore === "function" ? restore : null };
    }
  }
  if (!r.url) return `proxy: ${r.source === "off" ? "off by OPENSKYDIVE_PROXY" : "none"}; direct${pac}`;
  return `proxy: ${redactUrl(r.url)} from ${r.source}${pac}`;
}

// The route read once at start goes stale when the user turns a VPN or proxy off or on while the service runs: the
// browser follows the change, the service does not, and every call it makes fails, a refused connection to the
// proxy it no longer has (ECONNREFUSED) or a timeout. A call that did not reach its server reads the route again
// (account api.js `reroute`), so the next try takes the browser's route. When the setting still names the proxy that
// just failed, the next try goes direct (goDirect); a direct call that fails in turn reads the setting again and takes
// the proxy back, so the tries alternate between the two routes. Callers at the same moment share one read.
// Answers {changed, line}.
let rereading = null;
export function rerouteProxy(opts = {}) {
  rereading ??= (async () => {
    const before = current.url;
    let line = await applyProxy(opts);
    if (before && current.url === before && current.restore) line = goDirect(before);
    return { changed: current.url !== before, line };
  })().finally(() => { rereading = null; });
  return rereading;
}

// A system proxy the browser gets through while the service's calls through it never reach the server (incident
// 20261228-1752: a Windows v0.1.65 service whose install and sign-in calls all failed after it took the system proxy,
// while its one call made before the proxy was applied, and the browser on the same address, went through): a
// TLS-inspecting proxy whose certificate only the system store trusts, or a proxy auto-config that sends the browser
// direct. Undoes the proxy for this process.
function goDirect(url) {
  current.restore();
  current = { url: null, noProxy: null, restore: null };
  return `proxy: ${redactUrl(url)} is still set but a call through it did not reach the server; direct`;
}

// Never log a proxy password.
export const redactUrl = (u) => String(u).replace(/\/\/[^@/]*@/, "//***@");

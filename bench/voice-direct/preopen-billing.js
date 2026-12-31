#!/usr/bin/env node
// Is a Mars-Live socket that never sends a setup billed? Opens it `--n` times with the signed-in account (the way
// voice-direct opens one while its live gate judges a take, src/agent/live-preopen.js), keeps each open `--hold`
// seconds, closes it, and reads the account's credits through a running service before and after.
//   node bench/voice-direct/preopen-billing.js --account <account.json> --port <service port> [--n 10] [--hold 10]
import { readFileSync } from "node:fs";
import { liveUrl } from "../../src/account/index.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const s = JSON.parse(readFileSync(arg("account"), "utf8").replace(/^\uFEFF/, ""));
const n = Number(arg("n", 10)), hold = Number(arg("hold", 10)) * 1000, port = Number(arg("port"));
const api = arg("api", "https://marsdata.ai");
if (!s.token || !s.account?.live?.path) { console.error("signed-in account with Mars-Live needed"); process.exit(2); }
const url = liveUrl(api, s.account.live.path);
const used = async () => {
  const r = await fetch(`http://127.0.0.1:${port}/account/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  return Number((await r.json()).credits?.used ?? NaN);
};
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const before = await used();
const closes = [];
for (let i = 0; i < n; i++) {
  console.log(`第 ${i + 1}/${n} 步 socket open, no setup, ${hold / 1000} s`);
  const ws = new WebSocket(url, { headers: { authorization: `Bearer ${s.token}` } });
  const opened = await new Promise((ok) => { ws.onopen = () => ok(true); ws.onerror = () => ok(false); });
  let closed = null;
  ws.onclose = (e) => { closed = e.code; };
  await sleep(hold);
  try { ws.close(); } catch { /* gone */ }
  closes.push({ opened, closed_by_server: closed });
}
await sleep(5000); // receipts land a moment later
const after = await used();
console.log(JSON.stringify({ n, hold_s: hold / 1000, opened: closes.filter((c) => c.opened).length, closed_by_server: closes.filter((c) => c.closed_by_server != null).map((c) => c.closed_by_server), credits_before: before, credits_after: after, delta: +(after - before).toFixed(3) }));

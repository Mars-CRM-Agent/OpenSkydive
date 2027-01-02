// End-to-end check against a running app service (macOS):
//   node test/e2e-http.js [url]
// Waits its turn in the live-test queue, approves and starts Calculator in the background, and
// revokes the approval it added on exit.
// Runs an AX plan, a vision plan and a vision wait; the front app must not change.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { execFileSync } from "node:child_process";
import { liveSetup } from "./live-setup.js";
import { reporter } from "./desk/report.js";

const url = process.argv[2] || `${process.env.OPENSKYDIVE_TEST_URL || "http://127.0.0.1:18790"}/mcp`;
const front = () => execFileSync("lsappinfo", ["front"]).toString().trim();
const app = "com.apple.calculator";
await liveSetup("test/e2e-http.js", [app], { serve: !process.argv[2] });
const client = new Client({ name: "openskydive-e2e", version: "0" }, { capabilities: {} });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));
const before = front();
const rep = reporter();
rep.plan({ suite: "e2e-http", steps: [
  { name: "guides-and-schemas", expect: "guides and tool schemas respond" },
  { name: "observe-calculator", expect: "observe returns structuredContent" },
  { name: "ax-plan-12+30", expect: "Calculator displays 42" },
  { name: "vision-plan-56", expect: "Calculator displays 56" },
  { name: "vision-wait-9", expect: "vision wait sees 9" },
  { name: "timeout-reported", expect: "timeout returns ok=false" },
  { name: "front-app-unchanged", expect: "front app did not change" },
] });
let failures = 0;
async function act(seq, label, args, expect) {
  rep.start(seq);
  const t0 = Date.now();
  const r = await client.callTool({ name: "act", arguments: { app, ...args } }, undefined, { timeout: 180000 });
  const res = r.structuredContent ?? JSON.parse(r.content[0].text);
  const hasStructured = r.structuredContent && r.structuredContent.ok === expect;
  const textMatches = (() => {
    try { return JSON.parse(r.content[0].text).ok === expect; } catch { return r.content[0].text.includes("structuredContent"); }
  })();
  const ok = res.ok === expect && Boolean(hasStructured) && textMatches && Boolean(r.isError) === !expect;
  if (!ok) failures++;
  rep.end(seq, ok ? "pass" : "fail");
  console.log(`${ok ? "PASS" : "FAIL"} ${label}: ok=${res.ok} structured=${Boolean(hasStructured)} ${Date.now() - t0} ms; ${res.events.map((e) => e.note).join(" | ")}`);
}
rep.start(1);
const listed = (await client.listTools()).tools;
console.log("tools:", listed.map((t) => t.name).join(","));
const origin = new URL("/", url).origin;
async function checkGuide(path, expectStatus, pattern) {
  const r = await fetch(`${origin}${path}`);
  const text = await r.text();
  const ok = r.status === expectStatus && (!pattern || pattern.test(text));
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} GET ${path}: status=${r.status}`);
}
await checkGuide("/guides", 200, /\/guides\/observe\/agent\.md/);
for (const name of ["observe", "act"]) {
  const t = listed.find((x) => x.name === name);
  const link = t?.description?.match(/\/guides\/[a-z0-9_-]+\/agent\.md/)?.[0];
  if (!link) { failures++; console.log(`FAIL tool ${name} description missing guide link`); }
  else await checkGuide(link, 200, new RegExp(`^# ${name} — `, "m"));
}
await checkGuide("/guides/jianying/agent.md", 200, /^# jianying — /m);
await checkGuide("/guides/sheet/agent.md", 200, /^# sheet — /m);
await checkGuide("/guides/no-such-guide/agent.md", 404, /Available guides:/);
const schemasOk = ["observe", "act"].every((n) => listed.find((t) => t.name === n)?.outputSchema?.type === "object");
if (!schemasOk) failures++;
console.log(`${schemasOk ? "PASS" : "FAIL"} tools declare outputSchema`);
rep.end(1, failures === 0 ? "pass" : "fail");
rep.start(2);
const obs = await client.callTool({ name: "observe", arguments: { app } }, undefined, { timeout: 60000 });
const obsOk = obs.structuredContent?.ok === true && typeof obs.structuredContent?.text === "string" && obs.structuredContent.text.length > 0 && Boolean(obs.content[0]?.text);
if (!obsOk) failures++;
rep.end(2, obsOk ? "pass" : "fail");
console.log(`${obsOk ? "PASS" : "FAIL"} observe returns structuredContent (${obs.structuredContent?.text?.split("\n").length ?? 0} lines)`);
await act(3, "AX plan 12+30=42", { steps: [{ key: "Escape" }, { type: "12+30=" }], until: { ax_contains: "42" } }, true);
await act(4, "vision plan 5,6,= -> 56", { steps: [{ key: "Escape" }, ..."56=".split("").map((k) => ({ locate_click: `the round calculator button labelled "${k}"` }))], until: { ax_contains: "56" } }, true);
await act(5, "vision wait", { steps: [{ key: "Escape" }, { type: "9" }, { wait: { vision: "Does the calculator display show the number 9?" } }] }, true);
await act(6, "timeout is reported", { steps: [{ key: "Escape" }], until: { ax_contains: "123456789" }, timeout_ms: 1000 }, false);
rep.start(7);
const same = front() === before;
rep.end(7, same ? "pass" : "fail");
console.log(`${same ? "PASS" : "FAIL"} front app unchanged`);
rep.finish();
await client.close();
process.exit(failures || !same ? 1 : 0);

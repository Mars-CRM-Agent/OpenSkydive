// Live check that typed text never lands in the wrong chat (macOS):
//   OSD_ELECTRON=/path/to/Electron.app node test/e2e-chat-target.js [url]
// The service at url must treat the fixture as a chat app: start it with
// OPENSKYDIVE_CHAT_APPS=com.github.Electron. Waits its turn in the live-test queue, approves the
// fixture (bench/chat/fixture: invented chats "Ann Example" and "Stitch Demo"), starts it in the
// background, and judges every step by the fixture's own state file, not by the tool's answer.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { approve, listApproved, revoke } from "../src/executor/approvals.js";
import { enterLiveQueue } from "../src/live-queue.js";

const url = process.argv[2] || `${process.env.OPENSKYDIVE_TEST_URL || "http://127.0.0.1:18790"}/mcp`;
const ELECTRON = process.env.OSD_ELECTRON;
if (!ELECTRON || !existsSync(ELECTRON)) throw new Error("set OSD_ELECTRON to an Electron.app");
const app = "com.github.Electron";
const STATE = join(mkdtempSync(join(tmpdir(), "osd-chat-")), "state.json");
const front = () => execFileSync("lsappinfo", ["front"]).toString().trim();
const state = () => JSON.parse(readFileSync(STATE, "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await enterLiveQueue("test/e2e-chat-target.js", { serve: !process.argv[2] });
const added = listApproved().includes(app) ? [] : [app].filter((id) => approve(id));
const fixture = spawn(`${ELECTRON}/Contents/MacOS/Electron`, [join(dirname(fileURLToPath(import.meta.url)), "../bench/chat/fixture")],
  { env: { ...process.env, FIXTURE_STATE: STATE }, stdio: "ignore" });
const cleanup = () => { try { fixture.kill(); } catch { /* gone */ } for (const id of added.splice(0)) try { revoke(id); } catch { /* best effort */ } };
process.prependListener("exit", cleanup);
for (let i = 0; i < 100 && !existsSync(STATE); i++) await sleep(100);
await sleep(1500);

const client = new Client({ name: "openskydive-e2e-chat", version: "0" }, { capabilities: {} });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));
const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: { app, ...args } }, undefined, { timeout: 120000 });
  return r.structuredContent ?? JSON.parse(r.content[0].text);
};
const index = (text, re) => Number(text.split("\n").find((l) => re.test(l))?.match(/^\s*(\d+) /)?.[1]);
const before = front();
let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}: ${detail}`);
}
const empty = (s) => Object.values(s.drafts).every((d) => d === "");
const note = (r) => r.failed?.error ?? r.events?.map((e) => e.note).join(" | ");

// 1. The report: a chat is open, the focus is on the chat list, and a name is typed for the search.
let r = await call("act", { steps: [{ type: "stitch" }], state: "none" });
let s = state();
check("name with no field focused is not typed into the open chat", empty(s) && s.search === "" && r.ok === false && /nothing was typed/.test(note(r)),
  `ok=${r.ok} drafts=${JSON.stringify(s.drafts)} search=${JSON.stringify(s.search)}; ${note(r)}`);

// 2. A click on the search box sends the name there.
let tree = (await call("observe", {})).text;
r = await call("act", { steps: [{ click: index(tree, /search text field|Search/) }, { type: "Stitch" }], state: "none" });
s = state();
check("name after clicking the search box goes into the search box", s.search === "Stitch" && empty(s), `ok=${r.ok} search=${JSON.stringify(s.search)} drafts=${JSON.stringify(s.drafts)}; ${note(r)}`);

// 3. A message for Stitch Demo while Ann Example's chat is open is refused.
tree = (await call("observe", {})).text;
const box = index(tree, /text (area|entry area).*Message|Message.*text (area|entry area)/);
r = await call("act", { steps: [{ click: box }, { type: "hello", to: "Stitch Demo" }], state: "none" });
s = state();
check("message for another chat is refused", empty(s) && r.ok === false && /nothing was typed/.test(note(r)), `ok=${r.ok} drafts=${JSON.stringify(s.drafts)}; ${note(r)}`);

// 4. Open Stitch Demo's chat, then the message lands in that chat only.
r = await call("act", { steps: [{ click: index(tree, /button.*Stitch Demo|Stitch Demo.*button/) }], state: "none" });
await sleep(300);
tree = (await call("observe", {})).text;
r = await call("act", { steps: [{ click: index(tree, /text (area|entry area).*Message|Message.*text (area|entry area)/) }, { type: "你好", to: "Stitch Demo" }], state: "none" });
s = state();
check("message lands in the named chat once it is open", s.open === "Stitch Demo" && s.drafts["Stitch Demo"] === "你好" && s.drafts["Ann Example"] === "",
  `ok=${r.ok} open=${s.open} drafts=${JSON.stringify(s.drafts)}; ${note(r)}`);

check("front app unchanged", front() === before, `${before} -> ${front()}`);
await client.close();
cleanup();
console.log(failures ? `${failures} failure(s)` : "all passed");
process.exit(failures ? 1 : 0);

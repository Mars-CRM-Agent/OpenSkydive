import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpBrowserAllowed, mcpBrowserRefusal } from "../src/executor/mcp-browser.js";
import { Runtime } from "../src/tools.js";

const file = join(mkdtempSync(join(tmpdir(), "osd-mcpb-")), "config.json");
process.env.OPENSKYDIVE_CONFIG = file;
let tick = 0;
const save = (doc) => { writeFileSync(file, JSON.stringify(doc)); const t = new Date(Date.now() + ++tick * 1000); utimesSync(file, t, t); };

test("connected agents need the user's one-time grant to act in a browser; the command bar's own agents do not", () => {
  save({});
  assert.equal(mcpBrowserAllowed(), false, "off by default");
  const r = mcpBrowserRefusal("claude-code", "Google Chrome");
  assert.equal(r.code, "mcp_browser_off");
  assert.match(r.message, /Let connected agents control browsers.*remembered until they turn it off/);
  assert.equal(mcpBrowserRefusal("claude-code-channel", "Google Chrome"), null, "the command bar's delegate acts for the user");
  assert.equal(mcpBrowserRefusal("resident", "msedge.exe"), null);
  assert.equal(mcpBrowserRefusal("cursor", "Notes"), null, "not a browser");
  save({ mcpBrowserControl: true });
  assert.equal(mcpBrowserAllowed(), true);
  assert.equal(mcpBrowserRefusal("cursor", "Safari"), null, "one grant covers every browser");
  save({ mcpBrowserControl: true, other: 1 });
  writeFileSync(file, "{ broken"); utimesSync(file, new Date(Date.now() + 99e3), new Date(Date.now() + 99e3));
  assert.equal(mcpBrowserAllowed(), false, "an unreadable config is no grant");
});

test("an external act in a browser without the grant is refused before the executor runs", async () => {
  save({});
  const sent = [];
  const rt = new Runtime(undefined, { executor: { click: async () => sent.push("click"), ax: async () => "0 window" } });
  const res = await rt.call("act", { app: "Google Chrome", steps: [{ click: [1, 1] }] }, "claude-code");
  assert.equal(res.isError, true);
  assert.equal(res.structuredContent.error_code, "mcp_browser_off");
  assert.deepEqual(sent, []);
});

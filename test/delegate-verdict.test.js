import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DelegateOutcome } from "../src/agent/delegate-verdict.js";
import { RunManager } from "../src/agent/runs.js";

const said = (t) => ({ content: [{ type: "text", text: t }] });
const REFUSED = said(JSON.stringify({ ok: false, failed: { error: "high-risk: Microsoft Edge is a browser, a high-risk app." } }));
const ZH = ["用 Edge 搜索 OpenSkydive GitHub"];

test("an act refused on a browser, then a reply that claims nothing: not done, with why (Windows Edge, v0.1.36 smoke)", () => {
  const o = new DelegateOutcome();
  o.note("open_app", { app: "msedge.exe" }, said("ok: msedge.exe is running in the background"));
  o.note("act", { app: "msedge.exe", steps: [{ type_text: "OpenSkydive GitHub" }] }, REFUSED);
  const v = o.verdict("Edge 是浏览器，OpenSkydive 不会控制它。", undefined, ZH);
  assert.equal(v.ok, false);
  assert.match(v.text, /^未完成：Microsoft Edge 的浏览器控制已在“设置 › 浏览器”中关闭/);
});

test("a browser refusal is forgiven once open_app opened the search page (PR #69 route)", () => {
  const o = new DelegateOutcome();
  o.note("act", { app: "msedge.exe", steps: [{ key: "ctrl+l" }] }, REFUSED);
  o.note("open_app", { app: "msedge.exe", search: "OpenSkydive GitHub" }, said("ok: Microsoft Edge shows Bing: OpenSkydive GitHub"));
  assert.deepEqual(o.verdict("已在 Edge 中搜索 OpenSkydive GitHub。", true, ZH), { ok: true, text: "已在 Edge 中搜索 OpenSkydive GitHub。", why: null });
});

test("a terminal refusal is never forgiven by a web page", () => {
  const o = new DelegateOutcome();
  o.note("open_app", { app: "msedge.exe", url: "github.com" }, said("ok: page shown"));
  o.note("act", { app: "cmd.exe", steps: [{ type_text: "dir" }] }, said("REFUSED: high-risk: Command Prompt is a terminal, a high-risk app."));
  assert.equal(o.verdict("Done.", true, ["run dir"]).ok, false);
});

test("done: false, a NOT DONE prefix or an honest failure sentence end the run unfinished (Windows Photos smoke)", () => {
  const o = new DelegateOutcome();
  assert.match(o.verdict("照片应用里添加文件夹失败，重复照片没有删除。", false, ["删除重复照片"]).text, /^未完成：照片应用/);
  assert.equal(o.verdict("未完成：没有删除。", undefined, ["删除重复照片"]).ok, false);
  const v = o.verdict("无法在照片应用中添加文件夹，因此未能删除重复照片。", undefined, ["删除重复照片"]);
  assert.equal(v.ok, false);
  assert.equal(v.why, "said it failed");
  assert.equal(o.verdict("Could not open the folder.", undefined, ["delete duplicates"]).text, "Not done: Could not open the folder.");
  assert.equal(o.verdict("已删除 1 张重复照片，剩 4 张。", true, ["删除重复照片"]).ok, true);
});

test("a delegated run that was refused shows not done, with billing that says nothing was charged", async () => {
  const provider = { name: "local", baseUrl: "http://127.0.0.1:1/v1", model: "m" };
  const rt = {
    cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, engine: { x: {} }, log() {},
    async call(name) { return name === "act" ? REFUSED : said("ok"); },
  };
  const runs = new RunManager(rt);
  runs.channel.bridges.push({ id: 1, client: "antigravity/test", write: () => {} });
  const ev = []; runs.subscribe((e) => ev.push(e));
  const run = runs.start(ZH[0]);
  await new Promise((ok) => setTimeout(ok, 5));
  await runs.channel.call("act", { app: "msedge.exe", steps: [{ type_text: "OpenSkydive GitHub" }] });
  await runs.channel.call("reply", { run_id: run.id, text: "无法在 Edge 中执行搜索。" });
  const final = ev.find((e) => e.type === "final");
  assert.equal(final.ok, false);
  assert.match(final.text, /^未完成：/);
  assert.deepEqual(final.billing, { calls: 0, failed: 0, failed_credits: 0, waived: 0, charged: 0 });
  assert.equal(ev.filter((e) => e.type === "status").at(-1).state, "error");
});

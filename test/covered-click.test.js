import { test } from "node:test";
import assert from "node:assert/strict";
import { AgentRun } from "../src/agent/loop.js";
import { claimCheck } from "../src/agent/voicegate.js";
import { fromHelperReply } from "../src/action-result.js";

const app = "msedge.exe";
const page = (url, title = "Seller") => 'Window: "' + title + ' - Microsoft Edge", App: msedge.exe.\n\t1 edit Address bar, Value: ' + url;
const results = page("https://www.bing.com/search?q=Seller", "Seller - Search");
const destination = page("https://seller.example.com/");
const done = "Temu 卖家后台已打开。";
const call = (name, args) => ({ function: { name, arguments: JSON.stringify({ app, ...args }) } });

async function runClick(stateful, state, { covered = true, search = true, before = null } = {}) {
  const action = fromHelperReply("click", covered ? { covered: "covered by another window" } : {});
  const rt = { run: (fn) => fn(), engine: { plan: async () => ({ ok: true, effect: action.effect, state, timing: {},
    events: [{ step: "click", note: "clicked", ...action }] }) } };
  const run = new AgentRun({ id: "browser-click", instruction: "打开 temu 后台", brain: { stateful }, emit() {}, rt });
  const v = run.verifier;
  if (search) v.note([{ call: call("open_app", { search: "Seller" }), app, text: "ok: opened" }]);
  if (before) run.latest.set(app, before);
  const out = await run.exec(call("click", { x: 175, y: 550 }), new AbortController().signal);
  v.note([out]);
  return { v, out, review: () => v.review([], null, done) };
}

for (const stateful of [false, true]) {
  test("a covered browser click still showing search results needs proof, stateful=" + stateful, async () => {
    const { v, out, review } = await runClick(stateful, results);
    assert.match(out.text, /^failed:/);
    assert.equal(v.okTools.has("click"), false);
    assert.equal(claimCheck(v)(done), false);
    assert.equal(claimCheck(v)("未完成：无法打开。"), true);
    assert.ok((await review()).push);
    const observe = (state, browser = app) => v.note([{ call: call("observe", { app: browser }), text: "ok: state", state }]);
    observe(results);
    observe(destination, "chrome.exe");
    observe(page("https://seller.example.com/", "Failed to open page"));
    assert.ok((await review()).end);
    observe(destination);
    assert.equal(claimCheck(v)(done), true);
    assert.equal(await review(), null);
  });

  test("a covered click can reach a real destination, stateful=" + stateful, async () => {
    for (const opts of [{}, { search: false, before: results }, { covered: false }]) {
      const { out, review } = await runClick(stateful, destination, opts);
      assert.match(out.text, /^ok:/);
      assert.equal(await review(), null);
    }
    const unchangedAddress = await runClick(stateful, page("http://www.example.com/path"), {
      search: false, before: page("example.com/path"),
    });
    assert.ok((await unchangedAddress.review()).push);
    const localized = await runClick(stateful, page("https://cn.bing.com/search?q=Seller+Center"));
    assert.ok((await localized.review()).push);
    const missing = await runClick(stateful, null);
    assert.ok((await missing.review()).push);
    const unchanged = await runClick(stateful, results, { search: false, before: results });
    assert.ok((await unchanged.review()).push);
  });
}

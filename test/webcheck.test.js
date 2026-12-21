// The browser check before "done" (src/agent/webcheck.js, run by verify.js): typed text in an address
// bar, or a search whose page never changed, is not a done search.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Verifier } from "../src/agent/verify.js";
import { toShow } from "../src/agent/front.js";
import { webStuck, barValue, windowTitle, FRESH_MS } from "../src/agent/webcheck.js";

const CHROME = "Google Chrome";
const state = (title, bar) => `Window: "${title}", App: ${CHROME}.\n0 standard window ${title}\n\t\t10 text field Address and search bar, Value: ${bar}, Secondary Actions: Show Menu`;
const call = (name, args) => ({ function: { name, arguments: JSON.stringify(args) } });
const tools = [{ function: { name: "observe" } }];
const said = ["用谷歌浏览器搜索 Pinterest"];

// The founder's run: observe a new tab, type "Pinterest\n", look again: the bar only holds the text.
function typedRun(after) {
  const v = new Verifier({ said: () => said });
  v.note([{ call: call("observe", { app: CHROME }), text: "ok: state", state: state("新标签页 - Google Chrome", "") }]);
  v.note([{ call: call("type_text", { app: CHROME, text: "Pinterest\n" }), text: "ok: typed", state: after }]);
  v.note([{ call: call("observe", { app: CHROME, screenshot: true }), text: "ok: state", state: after }]);
  settle(v);
  return v;
}
// The last look came FRESH_MS after the typing, as a real observe does.
const settle = (v) => { for (const k of v.changedAt.keys()) v.changedAt.set(k, Date.now() - FRESH_MS - 100); };

test("the founder's case: text left in the address bar sends the run back to open_app search, then ends it not done", async () => {
  const v = typedRun(state("新标签页 - Google Chrome", "Pinterest"));
  const first = await v.review(tools, null, "已在谷歌浏览器中搜索 Pinterest。");
  assert.match(first.push, /address bar still holds "Pinterest"/);
  assert.match(first.push, /open_app on that browser with search/);
  const second = await v.review(tools, null, "已搜索 Pinterest。");
  assert.equal(second.end, "未完成：Google Chrome 的地址栏里只有输入的「Pinterest」，没有打开任何网页");
});

test("a Return that reverted the bar to the old page is caught by the unchanged title", async () => {
  const v = typedRun(state("Example Domain - Google Chrome", "example.com"));
  v.states.get("google chrome").before.state = state("Example Domain - Google Chrome", "example.com");
  const r = await v.review(tools, null, "Done.");
  assert.match(r.push, /still shows the page "Example Domain - Google Chrome"/);
});

test("a page that loaded, or a browser opened with open_app search, passes", async () => {
  const loaded = typedRun(state("Pinterest - Google 搜索 - Google Chrome", "google.com/search?q=Pinterest"));
  assert.equal(await loaded.review(tools, null, "已搜索。"), null);
  const v = new Verifier({ said: () => said });
  v.note([{ call: call("type_text", { app: CHROME, text: "Pinterest" }), text: "ok: typed", state: state("新标签页 - Google Chrome", "Pinterest") }]);
  v.note([{ call: call("open_app", { app: CHROME, search: "Pinterest" }), text: "ok: Google Chrome opened the search" }]);
  v.note([{ call: call("observe", { app: CHROME }), text: "ok", state: state("新标签页 - Google Chrome", "Pinterest") }]);
  settle(v);
  assert.equal(await v.review(tools, null, "已搜索。"), null, "the open_app result checked the page itself");
});

test("a state read right after the typing is looked at again once, never judged stuck", async () => {
  const v = new Verifier({ said: () => said });
  v.note([{ call: call("type_text", { app: CHROME, text: "Pinterest\n" }), text: "ok: typed", state: state("新标签页 - Google Chrome", "Pinterest") }]);
  v.sawLive(new Map([["google chrome", Date.now() + 1]])); // a live planner's frame after the change
  const r = await v.review(tools, null, "已搜索。");
  assert.match(r.push, /observe "Google Chrome" again with screenshot true: a page may still have been loading/);
});

test("typing into a page (not a search request) with the title unchanged is left to the judge", () => {
  const states = new Map([["google chrome", { app: CHROME, changed: true, before: { state: state("Chat", "chat.example.com") }, now: { state: state("Chat", "chat.example.com"), at: 5000 } }]]);
  assert.equal(webStuck({ states, typed: new Map([["google chrome", ["hello\n"]]]), web: new Set(), said: ["Say hello in the chat"] }), null);
  assert.ok(webStuck({ states, typed: new Map([["google chrome", ["hello\n"]]]), web: new Set(), said: ["Search for hello"] }));
});

test("bar and title are read from the state in English and Chinese", () => {
  assert.equal(barValue("\t5 text field 地址和搜索栏, Value: Pinterest, Secondary Actions: Show Menu"), "Pinterest");
  assert.equal(barValue("\t5 text field Smart Search field, Value: apple.com"), "apple.com");
  assert.equal(barValue("\t432 text field Description: smart search field, ID: WEB_BROWSER_ADDRESS_AND_SEARCH_FIELD, Value: OSD safari probe, Secondary Actions: Show Menu"), "OSD safari probe", "Safari");
  assert.equal(barValue("\t5 text field Name, Value: x"), null);
  assert.equal(windowTitle(state("新标签页 - Google Chrome", "")), "新标签页 - Google Chrome");
});

test("a browser opened for a search or a site is shown at the end; other runs keep the #59 rule", () => {
  const v = new Verifier({ said: () => said });
  v.note([{ call: call("open_app", { app: CHROME, search: "Pinterest" }), text: "ok: Google Chrome opened the search" }]);
  assert.equal(toShow(said, v), CHROME);
  assert.equal(toShow(["Open pinterest.com in Safari"], v), CHROME);
  assert.equal(toShow(["Summarize this page"], v), null);
  const plain = new Verifier();
  plain.note([{ call: call("open_app", { app: "Notes" }), text: "ok: Notes is running in the background" }]);
  plain.note([{ call: call("type_text", { app: "Notes", text: "hi" }), text: "ok: typed" }]);
  assert.equal(toShow(["Open Notes and write hi"], plain), null, "acted in a plain app: stays in the background");
});

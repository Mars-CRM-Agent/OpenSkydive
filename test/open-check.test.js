// "已经打开了" over an open that failed (src/agent/open-check.js). The first two answers and errors are from the test PC, 2027-01-01.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OpenCheck, readPage } from "../src/agent/open-check.js";
import { Verifier } from "../src/agent/verify.js";
import { saysDone } from "../src/agent/speechtext.js";
import { pageLoaded, pageShown, webTarget } from "../src/agent/weblink.js";

const res = (name, args, text, more = {}) => ({ call: { function: { name, arguments: JSON.stringify(args) } }, text, ...more });
const noPage = (url, app, shows) => res("open_app", { app, url }, `error: ${app} was asked to open ${url}, but no page for it appeared (its windows show "${shows}"). Do not say it is open`);
const TEMU = noPage("https://kuajing.temu.com/", "msedge.exe", "kuajing.temu.com 和另外 89 个页面 - brezza - Microsoft Edge");
const CLAIMED = "Temu 卖家中心的页面已经打开了。", said = ["打开 term 后台"];
const edge = (title, url) => `Window: "${title} - Microsoft Edge", App: msedge.exe.\n\t1 pane\n\t\t2 edit Address and search bar, Value: ${url}\n\t\t3 document ${title}, ID: RootWebArea, Value: ${url}`;

test("a failed open answered as open goes back once, then ends not done in the existing words", async () => {
  const v = new Verifier({ said: () => said });
  v.note([TEMU]);
  const first = await v.review([], null, CLAIMED);
  assert.match(first.push, /open_app on "msedge\.exe" failed/);
  assert.match(first.push, /do not guess another address/);
  assert.deepEqual(await v.review([], null, CLAIMED), { end: "这次任务没能完成。" });
});

test("a page that came up after the check gave up lets the answer stand, read from the browser itself", async () => {
  const reads = [];
  const v = new Verifier({ said: () => ["打开拼多多"], page: async (app, t) => { reads.push([app, t.host]); return true; } });
  v.note([noPage("https://pinduoduo.com/", "msedge.exe", "拼多多 新电商开创者")]);
  assert.equal(await v.review([], null, "已在 Microsoft Edge 中打开拼多多。"), null);
  assert.deepEqual(reads, [["msedge.exe", "pinduoduo.com"]]);
  const x = { unbind() {}, ax: async (image) => (assert.equal(image, "msedge.exe"), edge("拼多多 新电商开创者", "https://pinduoduo.com/")) };
  assert.equal(await readPage(x, "Edge", webTarget("Edge", { url: "pinduoduo.com" }), "win32"), true);
  assert.equal(await readPage(x, "Edge", webTarget("Edge", { url: "temu.com" }), "win32"), false);
  assert.equal(await readPage(null, "Edge", webTarget("Edge", { url: "temu.com" }), "win32"), false);
});

test("an honest answer, a question back and a later success are left alone", async () => {
  for (const a of ["NOT DONE: 打不开这个网址。", "未完成：网页没有打开。", "没能打开 Temu 后台，网址不对。", "已经尝试打开，但失败了。", "您是要打开 Temu 后台，还是终端？", "I could not open the page."]) {
    const c = new OpenCheck(); c.note([TEMU]);
    assert.equal(await c.review(a, said), null, a);
  }
  const c = new OpenCheck(); c.note([TEMU]);
  c.note([res("open_app", { app: "msedge.exe", search: "Temu 卖家后台" }, "ok: msedge.exe opened the search")]);
  assert.equal(await c.review(CLAIMED, said), null, "a later open worked");
});

test("a look settles it only when the browser shows a loaded page", async () => {
  const c = new OpenCheck(); c.note([TEMU]);
  c.note([res("observe", { app: "msedge.exe" }, "ok: state follows", { state: edge("kuajing.temu.com", "https://kuajing.temu.com/") })]);
  assert.ok((await c.review(CLAIMED, said)).push, "the title is still the address");
  c.note([res("observe", { app: "Google Chrome" }, "ok: state follows", { state: edge("Temu - Google 搜索", "https://www.google.com/search?q=temu").replace("Microsoft Edge", "Google Chrome") })]);
  assert.ok(c.failed, "an older page in another browser says nothing about this open");
  c.note([res("observe", { app: "msedge.exe" }, "ok: state follows", { state: edge("Temu卖家中心", "https://seller.temu.com/login") })]);
  assert.equal(await c.review(CLAIMED, said), null);
  assert.equal(pageLoaded(edge("无法访问此网站", "https://kuajing.temu.com/")), false);
  assert.equal(pageShown(edge("Temu卖家中心", "https://seller.temu.com/"), webTarget("Edge", { url: "https://seller.temu.com/" })), true);
});

test("a failed action counts too; a stop, a refusal and a failed look do not", async () => {
  const c = new OpenCheck(); c.note([res("type_text", { app: "Notepad.exe", text: "a" }, "failed: no text field has the focus")]);
  assert.ok((await c.review("已写好。", said)).push);
  assert.equal(await c.review("已写好。", said), null, "asked once; it may have been an extra step after the work");
  c.note([res("type_text", { app: "Notepad.exe", text: "a" }, "ok: typed")]);
  assert.equal(c.failed, null);
  for (const t of ["error: heard", "error: open msedge: The operation was aborted", "cancelled: a new instruction came", "error: refused: PowerShell is a terminal"]) {
    const d = new OpenCheck(); d.note([res("open_app", { app: "msedge.exe", url: "https://a.com" }, t)]);
    assert.equal(d.failed, null, t);
  }
  const d = new OpenCheck(); d.note([res("wait_for", { app: "Notepad.exe" }, "failed: timed out")]);
  assert.equal(d.failed, null);
});

test("what counts as saying it is done", () => {
  for (const a of [CLAIMED, "已在 Edge 中搜索“今天的新闻”。", "Temu 卖家中心。", "The page is open.", "网页打开了，内容没有加载完。"]) assert.equal(saysDone(a), true, a);
  for (const a of ["", "没有打开。", "要打开哪一个？", "Not done: it did not load."]) assert.equal(saysDone(a), false, a);
});

// v0.1.79 on a Mac: www.pinduoduo.com went on to en.pinduoduo.com in Safari, the run looked at it, and still ended not done.
const mac = (app, title, url) => `Window: "${title}", App: ${app}.\n\t1 toolbar\n\t\t2 text field Smart Search field, Value: ${url}\n\t3 HTML content ${title}, ID: RootWebArea, Value: ${url}`;
const PDD = ["Pinduoduo - Together, More Savings, More Fun", "https://en.pinduoduo.com/"];

test("a look at the same browser settles it under either of its names; a look at another browser does not", async () => {
  const after = async (opened, looked) => { const c = new OpenCheck(); c.note([{ ...noPage("https://www.pinduoduo.com", opened, PDD[0]), app: opened }]); c.note([res("observe", { app: looked }, "ok: state follows", { app: looked, state: mac(looked, ...PDD) })]); return (await c.review("已打开拼多多。", ["打开拼多多"])) === null; };
  for (const [a, b] of [["Safari", "com.apple.Safari"], ["Arc", "company.thebrowser.Browser"], ["Brave Browser", "com.brave.Browser"], ["Google Chrome", "com.google.Chrome"], ["msedge.exe", "Microsoft Edge"], ["Microsoft Edge", "com.microsoft.edgemac"], ["Firefox", "org.mozilla.firefox"], ["ChatGPT Atlas", "com.openai.atlas"], ["Safari", "browser"]]) assert.equal(await after(a, b), true, `${a}, ${b}`);
  for (const [a, b] of [["Safari", "com.google.Chrome"], ["msedge.exe", "chrome.exe"], ["Safari", "Notes"], ["msedge.exe", "Notepad.exe"]]) assert.equal(await after(a, b), false, `${a}, ${b}`);
});

test("a page sent on to another address of the same site counts when the browser is read again", async () => {
  const read = (title, url, want) => readPage({ ax: async () => mac("Safari", title, url) }, "Safari", webTarget("Safari", { url: want }), "darwin");
  assert.equal(await read(...PDD, "https://www.pinduoduo.com"), true);
  assert.equal(await read("商城", "https://m.shop.com.cn/home", "https://www.shop.com.cn"), true);
  assert.equal(await read("别家", "https://www.other.com.cn/", "https://www.shop.com.cn"), false, "com.cn is no site of its own");
  assert.equal(await read(...PDD, "https://www.temu.com"), false);
  assert.equal(await read("en.pinduoduo.com", "https://en.pinduoduo.com/", "https://www.pinduoduo.com"), false, "still loading: the title is the address");
});

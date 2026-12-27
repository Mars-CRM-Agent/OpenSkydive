// Deletions, public posts and unclear messages wait for the user (src/consent/act.js), on made-up windows only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeActApp, declined } from "./consent-act-fakes.js";
import { withConsentScope } from "../src/consent/index.js";
import { Engine } from "../src/engine.js";

const FILES = { title: "文稿", rows: [[1, "group 文件列表"], [2, "row (selected) 报告.txt"], [3, "text 报告.txt"], [2, "row 草稿.txt"], [3, "text 草稿.txt"], [1, "button 删除"], [1, "button 新建文件夹"], [1, "button 分享"]] };

test("a delete button waits, names what is deleted, and a refusal sends nothing", async () => {
  const { x, sent, asked } = fakeActApp({ ...FILES, app: "Files" });
  await x.ax("Files");
  x.reply = () => false;
  await assert.rejects(x.click("Files", x.at("删除")), declined("delete"));
  assert.deepEqual(asked.map((e) => [e.kind, e.text]), [["delete", "要删除「报告.txt」，同意吗？"]]);
  assert.deepEqual(sent, []);
  // The same step right after a refusal is refused without a new question; a new task asks again.
  await x.ax("Files");
  await assert.rejects(x.click("Files", x.at("删除")), declined("delete"));
  assert.equal(asked.length, 1);
  x.reply = () => true;
  await x.ax("Files"); await withConsentScope({ run: "r9" }, () => x.click("Files", x.at("删除")));
  assert.equal(sent.length, 1); assert.equal(asked.length, 2);
});

test("the dialog that follows the agreed deletion is not asked again, unless it says more", async () => {
  const { x, asked } = fakeActApp({ ...FILES, app: "Files" });
  await x.ax("Files"); await x.click("Files", x.at("删除"));
  x.rows = [[1, "text 确定要删除“报告.txt”吗？"], [1, "button 取消"], [1, "button 删除"]];
  await x.ax("Files"); await x.click("Files", x.at("删除"));
  assert.equal(asked.length, 1);
  // Another deletion: asked; its dialog now says the file is gone for good, which the question did not say.
  x.rows = FILES.rows; await x.ax("Files"); await x.click("Files", x.at("删除"));
  x.rows = [[1, "text 确定要删除“报告.txt”吗？此操作无法恢复。"], [1, "button 删除"]];
  await x.ax("Files"); await x.click("Files", x.at("删除"));
  assert.deepEqual(asked.map((e) => e.text).slice(1), ["要删除「报告.txt」，同意吗？", "要永久删除「报告.txt」，同意吗？"]);
});

test("Delete in a list of files asks; Delete while writing does not", async () => {
  const finder = fakeActApp({ ...FILES, app: "Finder", focus: { found: false } });
  await finder.x.ax("Finder");
  finder.x.reply = () => false;
  await assert.rejects(finder.x.key("Finder", "cmd+Delete"), declined("delete"));
  assert.equal(finder.asked[0].text, "要删除「报告.txt」，同意吗？");
  for (const app of ["TextEdit", "Microsoft Word", "Notes"]) {
    const doc = fakeActApp({ title: "未命名", rows: [[1, "text area 正文, Value: 你好"]], app, focus: { found: true, role: "AXTextArea", multiline: true } });
    await doc.x.ax(app); await doc.x.type(app, "abc"); await doc.x.key(app, "Delete"); await doc.x.key(app, "BackSpace");
    assert.equal(doc.asked.length, 0, app);
  }
});

test("removing from a cart, a tag or a filter is not asked; removing a member is", async () => {
  const cart = fakeActApp({ title: "购物车", rows: [[1, "text 拿铁"], [1, "button 移除"], [1, "button 删除"], [1, "button 去结算"]] });
  await cart.x.ax("Shop"); await cart.x.click("Shop", cart.x.at("移除")); await cart.x.click("Shop", cart.x.at("删除"));
  assert.equal(cart.asked.length, 0);
  const team = fakeActApp({ title: "团队成员", rows: [[1, "group"], [2, "text 测试成员甲"], [2, "button 移除成员"]] });
  await team.x.ax("Shop"); await team.x.click("Shop", team.x.at("移除成员"));
  assert.deepEqual(team.asked.map((e) => e.text), ["要删除「测试成员甲」，同意吗？"]);
});

test("a post waits with its text; an empty comment button only opens the box", async () => {
  const { x, asked } = fakeActApp({ title: "发布笔记", rows: [[1, "text area 正文"], [1, "button 评论"], [1, "button 发布"]] });
  await x.ax("Shop");
  await x.click("Shop", x.at("评论"));
  assert.equal(asked.length, 0);
  await x.type("Shop", "测试动态，请忽略");
  x.reply = () => false;
  await assert.rejects(x.click("Shop", x.at("发布")), declined("publish"));
  assert.equal(asked[0].text, "要公开发布「测试动态，请忽略」，同意吗？");
});

const QQ = { title: "测试联系人甲", rows: [[1, "text 测试联系人甲"], [1, "text area 输入"], [1, "button 发送"]], app: "QQ" };
const chat = (said, steps) => {
  const f = fakeActApp(QQ);
  const engine = new Engine(f.x, {}, { pollMs: 1 });
  return { f, run: () => withConsentScope({ run: "r1", said, words: said?.at(-1) }, () => engine.plan({ app: "QQ", steps, state: "none" })) };
};

test("a message the user spelled out goes without a question", async () => {
  for (const said of [["给测试联系人甲发：我到了"], ["告诉测试联系人甲我到了"], ["tell 测试联系人甲 我到了, then close QQ"]]) {
    const { f, run } = chat(said, [{ type: "我到了", to: "测试联系人甲" }, { key: "Return" }]);
    await f.x.ax("QQ");
    const r = await run();
    assert.equal(r.ok, true, said[0]); assert.equal(f.asked.length, 0, said[0]);
  }
});

test("a message rewritten by the model, or with no words of the user, waits", async () => {
  for (const [said, why] of [[["跟测试联系人甲说一声我晚点到"], "rewritten"], [["给测试联系人甲发：我到了，在楼下"], "half"], [["给测试联系人乙发：我到了"], "other person"], [undefined, "MCP client"]]) {
    const { f, run } = chat(said, [{ type: "我到了", to: "测试联系人甲" }, { key: "Return" }]);
    await f.x.ax("QQ");
    f.x.reply = () => false;
    const r = await run();
    assert.equal(r.ok, false, why); assert.equal(r.failed.payment.kind, "message", why);
    assert.equal(f.asked[0].text, "要给测试联系人甲发「我到了」，同意吗？", why);
    assert.deepEqual(f.sent, [["type", "我到了"]], why);
  }
});

test("no answer in time, a stopped run and a closed bar send nothing", async () => {
  const { x, sent } = fakeActApp({ ...FILES, app: "Files" });
  await x.ax("Files");
  x.reply = () => null;
  await assert.rejects(x.click("Files", x.at("删除")), declined("delete", "timeout"));
  const ctl = new AbortController();
  x.reply = () => { ctl.abort(new Error("stop")); return null; };
  await x.ax("Files");
  await assert.rejects(withConsentScope({ run: "r2", signal: ctl.signal }, () => x.click("Files", x.at("删除"))), declined("delete", "stopped"));
  assert.deepEqual(sent, []);
});

test("everyday work asks nothing", async () => {
  const { x, asked } = fakeActApp({ title: "备忘录", rows: [[1, "button 新建备忘录"], [1, "text area 正文"], [1, "button 分享"], [1, "button 搜索"], [1, "row 删除线的用法"]], app: "Notes" });
  await x.ax("Notes");
  await x.click("Notes", x.at("新建备忘录")); await x.type("Notes", "购物清单\n牛奶"); await x.key("Notes", "Return"); await x.key("Notes", "cmd+z");
  await x.click("Notes", x.at("删除线的用法")); await x.click("Notes", x.point("新建备忘录")); await x.scroll("Notes", 1, "down");
  assert.equal(asked.length, 0);
});

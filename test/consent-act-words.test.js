// The words and rules behind the deletion, post and message checks (src/consent/act-*.js, clear.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { actKind } from "../src/consent/act-words.js";
import { saidClearly } from "../src/consent/clear.js";
import { spokenAnswer } from "../src/consent/phrase.js";
import { actQuestion } from "../src/consent/act-text.js";
import { fakeActApp, declined } from "./consent-act-fakes.js";
import { checkNamed, withConsentScope } from "../src/consent/index.js";
import { axItems, fromAx } from "../src/consent/page.js";
import { boxText } from "../src/consent/act-facts.js";

test("labels: delete, remove, publish, opener, send, attach, and everything else", () => {
  const want = {
    delete: ["删除", "刪除", "永久删除", "确认删除", "移到废纸篓", "清空回收站", "清除聊天记录", "注销账号", "Delete", "Delete repository", "Move to Trash", "Empty Trash", "Permanently delete", "Clear browsing data", "Close account", "删除 ⌫"],
    remove: ["移除", "移除成员", "Remove", "Remove device", "踢出群聊"],
    publish: ["立即发布", "发布笔记", "发表评论", "公开分享", "Publish", "Publish now", "Post now", "Tweet", "Go live"],
    opener: ["发布", "评论", "回复", "Post", "Reply", "Comment"],
    send: ["发送", "傳送", "Send", "Send email", "Send now", "Send to Alice"],
    attach: ["附件", "Attach file", "Upload", "添加文件"],
    null: ["删除线", "删除键", "Deleted", "Delete key", "Remove from cart", "移除标签", "删除行", "Delete rows", "Clear search", "清空输入", "分享", "Share", "新建", "OK", "确定", "Subscribe", "Sending options", "发送时间", "Postal code", "Publisher", "Remove filter", "Remove formatting"],
  };
  for (const [k, labels] of Object.entries(want)) for (const l of labels) assert.equal(actKind(l), k === "null" ? null : k, l);
});

test("said clearly: who and the exact words, from the user", () => {
  const yes = [["给小王发：我到了", "小王", ["我到了"]], ["跟小王说“马上到”", "小王", ["马上到"]], ["告诉小王我到了", "小王", ["我到了"]], ["Tell Alice I'm here", "Alice", ["I'm here"]], ["send 'on my way' to Alice", "Alice", ["on my way"]], ["message Bob: see you at 5, then close it", "Bob", ["see you at 5"]], ["给项目组发：周五开会", "项目组 (12)", ["周五开会"]]];
  for (const [s, to, c] of yes) assert.equal(saidClearly({ said: [s], to, contents: c }), true, s);
  const no = [["给小王发个消息说我晚点到", "小王", ["我会晚一点到"]], ["给小王发：我到了，在楼下", "小王", ["我到了"]], ["给小王发：我到了", "小李", ["我到了"]], ["Tell Al I'm here", "Alice", ["I'm here"]], ["回复一下小王", "小王", ["好的"]], ["", "小王", ["我到了"]], ["给小王发：我到了", "小王", []]];
  for (const [s, to, c] of no) assert.equal(saidClearly({ said: [s], to, contents: c }), false, s);
  // An answer that is the text itself counts after the order; a page or the model never speaks for the user.
  assert.equal(saidClearly({ said: ["给小王发个消息", "就说我到了"], to: "小王", contents: ["我到了"] }), true);
});

test("spoken answers to each kind of question", () => {
  for (const [kind, s, a] of [["delete", "同意删除", true], ["delete", "删吧", null], ["delete", "别删", false], ["delete", "Don't delete it", false], ["delete", "同意", true], ["delete", "同意付款", null],
    ["publish", "确认发布", true], ["publish", "先不发", false], ["message", "发吧", null], ["message", "同意发送", true], ["message", "不要发", false], ["message", "send it", true], ["message", "I decline", false], ["payment", "同意删除", null]]) assert.equal(spokenAnswer(s, kind), a, `${kind} ${s}`);
});

test("questions in three languages, and nothing invented", () => {
  assert.equal(actQuestion({ kind: "delete", what: "报告.txt", count: 3 }, "zh-Hans"), "要删除「报告.txt」等 3 项，同意吗？");
  assert.equal(actQuestion({ kind: "delete" }, "zh-Hant"), "要刪除，看不清是什麼，請核對螢幕。同意嗎？");
  assert.equal(actQuestion({ kind: "delete", what: "notes.txt", forever: true }, "en"), "Permanently delete “notes.txt”. Do you agree?");
  assert.equal(actQuestion({ kind: "message", to: "Alice", text: "I'm here" }, "zh-Hans"), "要给 Alice 发「I'm here」，同意吗？");
  assert.equal(actQuestion({ kind: "message", to: null, text: null }, "en"), "Send this message? Who gets it and what it says cannot be read, so check the screen. Do you agree?");
  assert.equal(actQuestion({ kind: "publish", text: "x".repeat(70) }, "zh-Hans"), `要公开发布「${"x".repeat(60)}…（共 70 字）」，同意吗？`);
});

test("mail: Send waits unless the user named every recipient and the words", async () => {
  const rows = [[1, "text field 收件人, Value: test-a@example.com"], [1, "text field 主题"], [1, "text area 正文"], [1, "button 发送"]];
  const run = async (said) => {
    const f = fakeActApp({ title: "新邮件", rows, app: "Mail" });
    await f.x.ax("Mail"); await f.x.type("Mail", "周五见");
    f.x.reply = () => false;
    const r = await withConsentScope({ run: "m", said }, () => f.x.click("Mail", f.x.at("发送")).then(() => "sent", (e) => e.payment?.kind));
    return [r, f.asked[0]?.text];
  };
  assert.deepEqual(await run(["给 test-a@example.com 发邮件：周五见"]), ["sent", undefined]);
  assert.deepEqual(await run(["帮我写封邮件约一下周五"]), ["message", "要给 test-a@example.com 发「周五见」，同意吗？"]);
});

test("a nameless send button in a chat, a web chat's Return, a drag to the Trash and a named Shortcut", async () => {
  const qq = fakeActApp({ title: "测试联系人甲", rows: [[1, "text area 输入"], [1, "button"], [1, "button 表情"]], app: "QQ" });
  await qq.x.ax("QQ"); await qq.x.type("QQ", "收到"); qq.x.reply = () => false;
  await assert.rejects(qq.x.click("QQ", 2), declined("message"));
  const web = fakeActApp({ title: "Slack", rows: [[1, "text field Address, Value: https://app.slack.com/client/T1/C1"], [1, "text area Message"]], app: "Google Chrome" });
  await web.x.ax("Google Chrome"); await web.x.type("Google Chrome", "test"); web.x.reply = () => false;
  await assert.rejects(web.x.key("Google Chrome", "Return"), declined("message"));
  const ai = fakeActApp({ title: "ChatGPT", rows: [[1, "text field Address, Value: https://chatgpt.com/"], [1, "text area Message"], [1, "button Send"]], app: "Google Chrome" });
  await ai.x.ax("Google Chrome"); await ai.x.type("Google Chrome", "hi"); await ai.x.key("Google Chrome", "Return"); await ai.x.click("Google Chrome", ai.x.at("Send"));
  assert.equal(ai.asked.length, 0);
  const finder = fakeActApp({ title: "桌面", rows: [[1, "row (selected) 测试.txt"], [1, "image 废纸篓"]], app: "Finder" });
  finder.x.screenText = async () => ({ width: 1000, height: 800, text: [{ text: "废纸篓", x: 380, y: 280, width: 60, height: 20, confidence: 0.9 }] });
  await finder.x.ax("Finder"); finder.x.reply = () => false;
  await assert.rejects(finder.x.drag("Finder", [100, 30], [205, 145]), declined("delete"));
  await assert.rejects(checkNamed(finder.gate, "删除所有截图", "Shortcuts"), declined("delete"));
  await checkNamed(finder.gate, "打开台灯", "Shortcuts");
});

test("an attachment makes the message unclear, so it waits", async () => {
  const f = fakeActApp({ title: "测试联系人甲", rows: [[1, "text area 输入"], [1, "button 附件"], [1, "button 发送"]], app: "QQ" });
  await f.x.ax("QQ"); await f.x.type("QQ", "我到了"); await f.x.click("QQ", f.x.at("附件"));
  f.x.reply = () => false;
  await assert.rejects(withConsentScope({ run: "a", said: ["给测试联系人甲发：我到了"] }, () => f.x.click("QQ", f.x.at("发送"))), declined("message"));
});

test("Safari dump: a text entry area is a text area, and attributes alone are no name", () => {
  const dump = [
    'Window: "Compose", App: Safari.',
    "\t3 row Secondary Actions: Show Menu, Scroll To Visible",
    "\t\t4 text report.pdf",
    "\t5 text entry area Message, Value: See you Friday",
    "\t6 button ID: sendButton",
    "\t7 button Help: Delete file",
  ].join("\n");
  const [row, , box, send, del] = axItems(dump);
  assert.equal(row.label, "");
  assert.deepEqual([box.role, box.label, box.value], ["text area", "Message", "See you Friday"]);
  assert.equal(send.label, "send");
  assert.equal(del.label, "Delete file");
  assert.equal(boxText(fromAx(dump)), "See you Friday");
});

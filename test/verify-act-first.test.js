// The act-first gate of live planners (verify.js): an answer from a run that opened or looked at an app but
// acted in none goes back once, asking for the task in the app; acting first, or a second answer, stands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Verifier, ACT_FIRST, openOnly } from "../src/agent/verify.js";

const tools = [{ function: { name: "observe" } }];
const result = (name, app, text = "ok") => ({ call: { function: { name, arguments: JSON.stringify({ app }) } }, text });

test("a live run that only opened Calculator is sent back once to do the task there", async () => {
  const v = new Verifier({ actFirst: true });
  v.note([result("open_app", "Calculator")]);
  assert.deepEqual(await v.review(tools, null, "1,048,576"), { push: ACT_FIRST('"Calculator"') });
  assert.equal(await v.review(tools, null, "It only asked to open it."), null, "asked once per run");
});

test("a run that only observed counts too; acting in the app lets the answer go to the usual checks", async () => {
  const v = new Verifier({ actFirst: true });
  v.note([result("observe", "Calculator")]);
  assert.ok((await v.review(tools, null, "1,048,576"))?.push?.startsWith("You opened or looked at"));
  const acted = new Verifier({ actFirst: true });
  acted.note([result("open_app", "Calculator"), result("type_text", "Calculator"), result("observe", "Calculator")]);
  assert.equal(await acted.review(tools, null, "1,048,576"), null);
});

test("chat planners keep the old behaviour", async () => {
  const v = new Verifier();
  v.note([result("open_app", "Calculator")]);
  assert.equal(await v.review(tools, null, "1,048,576"), null);
});

test("a question about the screen is answered by looking: it is not sent back to act", async () => {
  const ask = async (...said) => { const v = new Verifier({ actFirst: true, said: () => said }); v.note([result("observe", "Zorka")]); return (await v.review(tools, null, "Zorka is in front."))?.push ?? null; };
  for (const q of [
    "现在屏幕上是什么？",
    "画面里有什么",
    "桌面上有什么",
    "帮我看看画面里有什么",
    "这个窗口显示什么？",
    "这个页面写着什么",
    "看看这个界面报错内容是什么",
    "what's on my screen?",
    "what does this window say?",
    "describe what is shown on the screen",
    "read what's on the page",
  ]) {
    assert.equal(await ask(q), null, `read-only question should not trigger ACT_FIRST: ${q}`);
  }
  for (const cmd of [
    ["打开 Zorka 算一下", "现在屏幕上是什么？"],
    ["在记事本里输入 hello"],
    ["打开计算器算 12 乘以 34"],
    ["点击确定按钮"],
    ["帮我把桌面上的文件删了"],
    ["看看窗口里是什么然后把报错复制出来"],
    ["read the screen and click OK"],
    ["type hello into Notepad"],
  ]) {
    assert.match(await ask(...cmd), /^You opened or looked at/, `action request must still trigger ACT_FIRST: ${cmd.join(" | ")}`);
  }
});

test("a request only to open the app is done once it is open: no push to invent work there", async () => {
  const windows = process.platform === "win32";
  const app = windows ? "Notepad" : "Notes";
  for (const said of [["打开计算器"], ["Open " + app], [windows ? "打开记事本吧" : "打开备忘录吧"]]) {
    const v = new Verifier({ actFirst: true, said: () => said });
    v.note([result("open_app", said[0].includes("计算器") ? "Calculator" : app)]);
    assert.equal(await v.review(tools, null, "It is open."), null, said[0]);
  }
  for (const said of [["打开计算器算一下二十五乘以四"], ["用计算器算一下二十五乘以四"], ["Open " + app + " and write hello"]]) {
    const v = new Verifier({ actFirst: true, said: () => said });
    v.note([result("open_app", "Calculator")]);
    assert.ok((await v.review(tools, null, "100"))?.push?.startsWith("You opened or looked at"), said[0]);
  }
});

test("both platforms recognize their own aliases and keep follow-up actions", () => {
  for (const [os, name, alias] of [["darwin", "Notes", "备忘录"], ["win32", "Notepad", "记事本"]]) {
    assert.equal(openOnly(["Open " + name], undefined, os), true);
    assert.equal(openOnly(["打开" + alias + "吧"], undefined, os), true);
    assert.equal(openOnly(["Open " + name + " and write hello"], undefined, os), false);
  }
});

test("an app outside the alias table must match the actual app and the entire request", async () => {
  for (const [text, app, done] of [
    ["Open Example Studio", "Example Studio", true], ["打开示例画板吧", "示例画板", true],
    ["Open Example Studio and draw", "Example Studio", false], ["打开示例画板画圆", "示例画板", false],
    ["Open Example Studio", "Other", false], ["Open Terminal", "Terminal", false],
  ]) {
    const v = new Verifier({ actFirst: true, said: () => [text] });
    v.note([result("open_app", app)]);
    assert.equal((await v.review(tools, null, "It is open.")) === null, done, text);
  }
});

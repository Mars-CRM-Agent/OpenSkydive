// Which list the reminders tool adds to: the one the user names, else the one open in Reminders, else the default.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeTools } from "../src/agent/native-tools/index.js";
import { runReminders, wantsReminders } from "../src/agent/native-tools/reminders.js";

// A Reminders with these lists; `shown` is what the window's content pane says (an Error: it cannot be read).
function fake({ lists = ["Inbox", "OSD Compare"], shown = "" } = {}) {
  const calls = { ax: 0, script: "" };
  const run = async (_cmd, args) => {
    if (args[0] === "-l") { calls.ax++; if (shown instanceof Error) throw shown; return shown; }
    const src = calls.script = args[1];
    const named = /set targetList to list "([^"]*)"/.exec(src)?.[1];
    if (named !== undefined) {
      if (!lists.includes(named)) throw new Error(`Can’t get list "${named}".`);
      return `named\n${named}`;
    }
    const open = /every list whose name is "([^"]*)"/.exec(src)?.[1];
    return lists.filter((l) => l === open).length === 1 ? `shown\n${open}` : `default\n${lists[0]}`;
  };
  return { calls, run };
}
const add = (f, args = {}) => runReminders({ action: "add", title: "Test", ...args }, { run: f.run });

test("reminders: without a list, adds to the list open in Reminders", async () => {
  for (const name of ["OSD Compare", "测试列表"]) {
    const f = fake({ lists: ["Inbox", "Reminders", name], shown: name });
    assert.equal((await add(f)).text, `ok: added reminder "Test" in list "${name}", the list open in Reminders`);
    assert.doesNotMatch(f.calls.script, /System Events|window 1/); // the title is the app's name, never the list's
  }
});

test("reminders: a list the user names wins over the open one", async () => {
  const f = fake({ shown: "OSD Compare" });
  assert.equal((await add(f, { list: "Inbox" })).text, 'ok: added reminder "Test" in list "Inbox"');
  assert.equal(f.calls.ax, 0);
  await assert.rejects(add(f, { list: "Nope" }), /Can’t get list "Nope"/);
});

test("reminders: falls back to the default list and says which one it was", async () => {
  const cases = {
    "not running or no window": fake(),
    "unreadable window": fake({ shown: new Error("timed out") }),
    "a smart list": fake({ shown: "Today" }),
    "two lists of that name": fake({ lists: ["Inbox", "Home", "Home"], shown: "Home" }),
  };
  for (const [why, f] of Object.entries(cases)) {
    const { text } = await add(f);
    assert.match(text, /^ok: added reminder "Test" in list "Inbox", the default list, because/, why);
    assert.match(text, /Tell the user it was saved in "Inbox"$/, why);
  }
});

test("reminders: a quote in the open list's name stays inside the AppleScript string", async () => {
  const f = fake({ shown: 'A "b" \\ c' });
  await add(f);
  assert.ok(f.calls.script.includes(String.raw`whose name is "A \"b\" \\ c"`));
});

test("reminders: the planner is told not to guess a list", () => {
  const spec = nativeTools("darwin").find((t) => t.function.name === "reminders").function;
  assert.match(spec.parameters.properties.list.description, /only when the user names a list/);
});

test("reminders: asking in Chinese for a new reminder offers the tool", () => {
  const wants = (content) => wantsReminders([{ role: "user", content }]);
  for (const s of ["新建一条提醒「交报告」，明天上午 9 点。", "加个提醒", "在「工作」列表里添加提醒", "新增一個提醒", "提醒我开会"]) assert.equal(wants(s), true, s);
  for (const s of ["打开深色模式", "新建一个文件夹", "增加音量，不用提醒"]) assert.equal(wants(s), false, s);
});

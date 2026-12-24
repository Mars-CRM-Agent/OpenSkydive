// change_settings: the deciders' way to change OpenSkydive's own settings in place (openskydive://set).
import { test } from "node:test";
import assert from "node:assert/strict";
import { settingsChange, settingsLink, settingsNote, changeSettings, wantsAppSettings } from "../src/agent/appsettings.js";
import { toolsFor, toPlan } from "../src/agent/tools.js";
import { CHANNEL_TOOLS } from "../src/agent/channel.js";
import { ALLOWED } from "../src/channel/launch.js";
import { instructions } from "../src/channel/instructions.js";

const user = (content) => [{ role: "user", content }];
const names = (tools) => tools.map((t) => t.function.name);

test("the built-in planner gets change_settings once the user named settings or one of them", () => {
  for (const said of ["我们 OpenSkydive 的语言换成中文", "界面改成英文", "語言跟隨系統", "hide the Dock icon", "change the language to English"]) {
    assert.ok(names(toolsFor(user(said))).includes("change_settings"), said);
  }
  for (const said of ["compute 12 + 30", "打开剪映", "把这个输入框变小一点"]) assert.ok(!names(toolsFor(user(said))).includes("change_settings"), said);
  assert.ok(wantsAppSettings(user("自适应")));
});

test("change_settings needs no app and passes its arguments on", () => {
  assert.deepEqual(toPlan("change_settings", { language: "zh-Hans" }), { appSettings: { language: "zh-Hans" } });
});

test("arguments become one openskydive://set link; bad ones go back to the model", () => {
  const c = settingsChange({ language: "zh-Hans", show_in_dock: false, speech_language: "en_US" }, "darwin");
  assert.equal(settingsLink(c), "openskydive://set?language=zh-Hans&showInDock=false&speechLanguage=en-US");
  assert.match(settingsNote(c, "darwin"), /^ok: .*简体中文.*shows the new language now/);
  assert.equal(settingsLink(settingsChange({ speech_language: "auto" })), "openskydive://set?speechLanguage=");
  assert.equal(settingsLink(settingsChange({ speak_replies: true })), "openskydive://set?speakReplies=true");
  assert.ok(wantsAppSettings(user("打开语音播报")));
  assert.ok(wantsAppSettings(user("read aloud replies")));
  assert.doesNotMatch(settingsNote(settingsChange({ listen_on_open: true })), /new language/);
  assert.match(settingsChange({ language: "fr" }).error, /language must be one of system, en, zh-Hans, zh-Hant/);
  assert.match(settingsChange({ show_in_dock: "no" }, "darwin").error, /true or false/);
  assert.match(settingsChange({ speech_language: "中文" }).error, /locale/);
  assert.match(settingsChange({}).error, /at least one/);
  // Windows: no Dock, and a new language shows once the app is opened again.
  assert.match(settingsChange({ show_in_dock: true }, "win32").error, /Windows has no Dock/);
  assert.match(settingsNote(settingsChange({ language: "en" }, "win32"), "win32"), /once it is opened again/);
  assert.match(settingsNote(c, "darwin"), /shows the new language now/);
});

test("changeSettings opens the link, and returns bad arguments without opening anything", async () => {
  const opened = [];
  const open = async (link) => { opened.push(link); };
  assert.match(await changeSettings({ language: "system" }, open), /^ok: .*the (macOS|Windows) language/);
  assert.match(await changeSettings({ language: "klingon" }, open), /^error: /);
  assert.deepEqual(opened, ["openskydive://set?language=system"]);
});

test("every MCP decider is offered change_settings and told when to call it", () => {
  const t = CHANNEL_TOOLS.find((x) => x.name === "change_settings");
  assert.ok(t && /language/.test(t.description) && t.inputSchema.properties.language.enum.includes("zh-Hans"));
  assert.ok(ALLOWED.includes("mcp__openskydive__change_settings"));
  assert.match(instructions("darwin"), /call change_settings/);
  // The Windows app handles the same links (openskydive://settings, scale and set).
  assert.match(instructions("win32"), /call change_settings/);
  assert.match(instructions("win32"), /call open_settings/);
  assert.doesNotMatch(instructions("win32"), /Dock|macOS/);
});

test("message_seconds sets how long a finished result stays, 2 to 60 seconds (issue #41)", () => {
  const c = settingsChange({ message_seconds: 60 });
  assert.equal(settingsLink(c), "openskydive://set?messageSeconds=60");
  assert.match(settingsNote(c), /results disappear after 60 s/);
  assert.match(settingsChange({ message_seconds: 61 }).error, /2 to 60/);
  assert.match(settingsChange({ message_seconds: 1.5 }).error, /whole number/);
  assert.ok(wantsAppSettings(user("让屏幕上的消息 8 秒后消失")));
  assert.equal(CHANNEL_TOOLS.find((x) => x.name === "change_settings").inputSchema.properties.message_seconds.maximum, 60);
  assert.ok(wantsAppSettings(user("消息保留 60 秒")));
});

test("results_at_bar picks where results show", () => {
  assert.equal(settingsLink(settingsChange({ results_at_bar: false })), "openskydive://set?resultsAtBar=false");
  assert.match(settingsChange({ results_at_bar: "no" }).error, /true or false/);
});

test("click_marks and word_marks change the marking switches; 关闭/打开点击标注 offers the tool, marking words alone do not", async () => {
  for (const said of ["关闭点击标注", "打开点击标注", "關閉點擊標註", "关闭所有标注，关闭点击标注功能", "turn off click marks"]) {
    assert.ok(names(toolsFor(user(said))).includes("change_settings"), said);
  }
  for (const said of ["圈一下这里", "标注一下这个按钮"]) assert.ok(!names(toolsFor(user(said))).includes("change_settings"), said);
  const c = settingsChange({ click_marks: false, word_marks: true });
  assert.deepEqual(c.query, { pointClickMarks: "false", pointShots: "true" });
  assert.equal(settingsLink(c), "openskydive://set?pointClickMarks=false&pointShots=true");
  assert.match(settingsChange({ click_marks: "no" }).error, /click_marks must be true or false/);
  const opened = [];
  assert.match(await changeSettings({ click_marks: false }, async (l) => opened.push(l)), /^ok: OpenSkydive settings changed \(click_marks: off\)/);
  assert.deepEqual(opened, ["openskydive://set?pointClickMarks=false"]);
  // The app cannot be reached: the change fails instead of being reported as done.
  await assert.rejects(changeSettings({ click_marks: false }, async () => { throw new Error("no app"); }), /no app/);
});

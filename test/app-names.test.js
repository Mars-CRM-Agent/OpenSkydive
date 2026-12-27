// What a sentence asks of an app, and which real app a spoken name means (src/apps/words.js, resolve.js, memory.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { appRequest, isCorrection, namesBar, saysWeb } from "../src/apps/words.js";
import { appsIn, findApp, nearest } from "../src/apps/resolve.js";
import { AppMemory } from "../src/apps/memory.js";
import { app, APPS } from "./fake-apps.js";

const idOf = (said, apps = APPS(), memory) => findApp(said, apps, { os: "darwin", memory }).app?.id;

test("open, switch to and bring to the front all name the app and ask for nothing else", () => {
  for (const [said, verb, name] of [["打开欧卡", "open", "欧卡"], ["切到微信", "show", "微信"], ["切换到 Orca", "show", "Orca"], ["把微信切到前台", "show", "微信"], ["帮我打开一下备忘录", "open", "备忘录"],
    ["open Notes", "open", "Notes"], ["switch to Orca", "show", "Orca"], ["bring Orca to the front", "show", "Orca"], ["把 Orca 放到最前面", "show", "Orca"]]) {
    const r = appRequest(said);
    assert.deepEqual([r?.verb, r?.name, r?.only], [verb, name, true], said);
  }
});

test("a longer request is not only an app, and other sentences name none", () => {
  assert.equal(appRequest("打开备忘录，然后写一首诗").only, false);
  assert.equal(appRequest("今天天气怎么样"), null);
  for (const [said, name] of [["open Android Studio", "Android Studio"], ["switch to Okta now", "Okta"], ["打开 Snow", "Snow"], ["切到欧卡看看", "欧卡"]]) assert.equal(appRequest(said).name, name, said);
  assert.equal(appRequest("我现在屏幕上是什么"), null);
});

test("a correction names what was meant", () => {
  for (const s of ["不是，我说的是欧卡", "不对，是欧卡", "不是微信，是欧卡"]) { assert.ok(isCorrection(s), s); assert.equal(appRequest(s).name, "欧卡", s); }
  assert.ok(isCorrection("是浏览器全屏，你现在先退出一下全屏"));
  assert.ok(!isCorrection("打开微信"));
});

test("words about the command bar and about websites are told apart from words about an app", () => {
  assert.ok(namesBar("把命令栏放大一点")); assert.ok(!namesBar("放大一点，现在太小了"));
  assert.ok(saysWeb("打开抖音官网")); assert.ok(!saysWeb("打开抖音"));
});

test("a name is found exactly, in another language, by part and by sound", () => {
  for (const [said, id] of [["Orca", "com.example.orca"], ["欧卡", "com.example.orca"], ["O 卡", "com.example.orca"], ["奥卡", "com.example.orca"], ["Chrome", "com.google.Chrome"], ["WeChat", "com.tencent.xinWeChat"],
    ["威信", "com.tencent.xinWeChat"], ["Notes", "com.apple.Notes"], ["备忘录", "com.apple.Notes"]]) assert.equal(idOf(said), id, said);
});

test("sound matching knows no app by name: a made-up one works too", () => {
  const apps = [...APPS(), app("com.example.milo", "Milo", { running: true })];
  assert.equal(idOf("米洛", apps), "com.example.milo");
});

test("an app that is not here is not found, whatever else runs", () => {
  for (const said of ["飞猪旅行", "Photoshop", "网易云音乐"]) assert.equal(findApp(said, APPS(), { os: "darwin" }).app, undefined, said);
});

test("two apps with one kind of name: the running one, else a question", () => {
  const two = (running) => [app("com.a.studio", "Studio One", { running }), app("com.b.studio", "Studio Two")];
  assert.equal(idOf("Studio", two(true)), "com.a.studio");
  assert.equal(findApp("Studio", two(false), { os: "darwin" }).ask.length, 2);
});

test("把 heard as 巴 is not part of the name, unless an app is really called that", () => {
  assert.equal(idOf("巴微信"), "com.tencent.xinWeChat");
  assert.equal(idOf("吧欧卡"), "com.example.orca");
  assert.equal(idOf("八爪鱼", [...APPS(), { id: "com.example.octopus", name: "八爪鱼", names: ["八爪鱼"], running: true }]), "com.example.octopus");
});

test("a made-up id leads to the real app closest to it", () => {
  assert.equal(nearest("com.electron.orca", APPS(), { os: "darwin" })[0].id, "com.example.orca");
  assert.deepEqual(nearest("com.sagesurf.nothing", APPS(), { os: "darwin" }), []);
});

test("a confirmed name is kept, a rejected app never comes back for those words", () => {
  const m = new AppMemory(), apps = APPS(), esc = apps.find((a) => a.name === "Escrcpy");
  m.learn("小鲸鱼", apps[0]);
  assert.equal(idOf("小鲸鱼", apps, m), "com.example.orca");
  m.reject("小鲸鱼", apps[0]);
  assert.notEqual(idOf("小鲸鱼", apps, m), "com.example.orca");
  m.reject("欧卡", esc);
  assert.equal(idOf("欧卡", apps, m), "com.example.orca");
});

test("words without a name are about the app last worked in, until the user moves on", () => {
  const m = new AppMemory(), [orca, chrome, wechat] = APPS();
  assert.equal(m.focus(orca).id, orca.id);
  m.worked(chrome); m.left(chrome);
  assert.equal(m.focus(chrome).id, chrome.id);
  assert.equal(m.focus(wechat).id, wechat.id, "the user brought up another app");
});

test("apps named in a sentence", () => {
  assert.deepEqual(appsIn("把 Orca 里的文字发到微信", APPS()).map((a) => a.id).sort(), ["com.example.orca", "com.tencent.xinWeChat"]);
});

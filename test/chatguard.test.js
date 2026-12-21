// A message never goes into the wrong chat. Reproduces the report where a contact name meant for a
// chat app's search box was typed into the chat already open: the helper's typetarget answer (where
// the text would go) is faked, and typed text is recorded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { Engine } from "../src/engine.js";
import { chatApp, chatQuestion, isSearchField } from "../src/chatguard.js";
import { toPlan } from "../src/agent/tools.js";

const BOX = { found: true, source: "focused", role: "AXTextArea", label: "", multiline: true, window: "QQ" };
const SEARCH = { found: true, source: "clicked", role: "AXTextField", label: "Search", multiline: false, window: "QQ" };

function setup(target, { header = null } = {}) {
  const x = new FakeExecutor();
  const asked = [];
  x.typeTarget = async () => target;
  x.frame = async () => Buffer.from("png");
  const vision = { check: async (_buf, question) => { asked.push(question); return { yes: header != null && question.includes(JSON.stringify(header)), raw: header ? `header shows ${header}` : "no" }; } };
  return { x, asked, engine: new Engine(x, vision, { pollMs: 1 }) };
}
const typed = (x) => x.log.filter((l) => l[0] === "type").map((l) => l[1]).join("");

test("chat apps are recognised by bundle id, name and path; other apps are not", () => {
  for (const app of ["com.tencent.qq", "QQ", "/Applications/QQ.app", "Telegram", "Slack", "钉钉", "飞书"]) assert.ok(chatApp(app), app);
  for (const app of ["Notes", "Calculator", "WeChat", "", undefined]) assert.equal(chatApp(app, {}), null, String(app));
  assert.equal(chatApp("com.example.Chat", { OPENSKYDIVE_CHAT_APPS: "com.example.chat, Other" }), "com.example.Chat");
});

test("a name meant for the search box is not typed into the open chat's message box", async () => {
  const { x, engine } = setup(BOX, { header: "Ann Example" });
  const r = await engine.plan({ app: "com.tencent.qq", steps: [{ type: "stitch" }], state: "none" });
  assert.equal(r.ok, false);
  assert.match(r.failed.error, /^nothing was typed: this text would go into the message box of the chat open in QQ/);
  assert.match(r.failed.error, /Do not repeat this call unchanged/);
  assert.equal(typed(x), "");
});

test("a message for a contact whose chat is not open is refused", async () => {
  const { x, engine, asked } = setup(BOX, { header: "Ann Example" });
  const r = await engine.plan({ app: "QQ", steps: [{ type: "你好", to: "Stitch" }], state: "none" });
  assert.equal(r.ok, false);
  assert.match(r.failed.error, /is not the chat with "Stitch"/);
  assert.equal(asked[0], chatQuestion("Stitch"));
  assert.equal(typed(x), "");
});

test("a message is typed once the open chat's header shows the contact", async () => {
  const { x, engine } = setup(BOX, { header: "Stitch" });
  const r = await engine.plan({ app: "QQ", steps: [{ type: "你好", to: "Stitch" }], state: "none" });
  assert.equal(r.ok, true, r.failed?.error);
  assert.equal(typed(x), "你好");
});

test("a chat window titled with the contact needs no vision check", async () => {
  const { x, engine, asked } = setup({ ...BOX, window: "Stitch" });
  const r = await engine.plan({ app: "Telegram", steps: [{ type: "hi", to: "stitch" }], state: "none" });
  assert.equal(r.ok, true, r.failed?.error);
  assert.equal(asked.length, 0);
  assert.equal(typed(x), "hi");
});

test("text goes into a clicked search box without naming a chat", async () => {
  const { x, engine } = setup(SEARCH);
  const r = await engine.plan({ app: "QQ", steps: [{ type: "stitch" }], state: "none" });
  assert.equal(r.ok, true, r.failed?.error);
  assert.equal(typed(x), "stitch");
  assert.ok(isSearchField({ multiline: true, label: "搜索" }));
});

test("no field with the focus, or a helper refusal, types nothing", async () => {
  for (const target of [{ found: false, fields: 0 }, { found: false, fields: 2, refusal: "nothing was typed: QQ's keyboard focus is on a group" }]) {
    const { x, engine } = setup(target);
    const r = await engine.plan({ app: "QQ", steps: [{ type: "stitch" }], state: "none" });
    assert.equal(r.ok, false);
    assert.match(r.failed.error, /^nothing was typed/);
    assert.equal(typed(x), "");
  }
});

test("other apps and executors without typetarget are not checked", async () => {
  const { x, engine } = setup(BOX);
  assert.equal((await engine.plan({ app: "Notes", steps: [{ type: "hello" }], state: "none" })).ok, true);
  const plain = new FakeExecutor();
  assert.equal((await new Engine(plain, {}).plan({ app: "QQ", steps: [{ type: "hi" }], state: "none" })).ok, true);
  assert.equal(typed(x) + typed(plain), "hellohi");
});

test("type_text carries to into the step", () => {
  assert.deepEqual(toPlan("type_text", { app: "QQ", text: "你好", to: "Stitch" }).plan.steps, [{ type: "你好", to: "Stitch" }]);
  assert.deepEqual(toPlan("type_text", { app: "QQ", text: "stitch" }).plan.steps, [{ type: "stitch" }]);
});

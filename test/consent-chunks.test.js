// Long text the engine types in 12-letter chunks, and a box that fills in after the helper returns (Windows): the
// message question quotes the whole text, or says it cannot read it, never a part (src/consent/drafts.js, act-see.js).
// Made-up pages and addresses only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Drafts } from "../src/consent/drafts.js";
import { fakeActApp } from "./consent-act-fakes.js";
import { withConsentScope } from "../src/consent/index.js";

test("chunks typed one after another stay one text when a later read renames the page", () => {
  const d = new Drafts();
  // The read before the first chunk still had the last page's title; the one before the second has this page's.
  d.typed("shop", "See you Frid", "写邮件 - 测试邮箱");
  d.typed("shop", "ay", "Compose - Test Mail");
  assert.deepEqual(d.of("shop", "Compose - Test Mail").texts, ["See you Friday"]);
  // A click between two texts may open another page: that one starts empty.
  d.clicked("shop", "Inbox");
  d.typed("shop", "hello", "Inbox - Test Mail");
  assert.deepEqual(d.of("shop", "Inbox - Test Mail").texts, ["hello"]);
});

const ROWS = (body) => [[1, "text field 收件人, Value: test-a@example.invalid"], [1, "text field 主题"], [1, `text area 正文, Value: ${body}`], [1, "button 发送"]];
const ask = async (later) => {
  const f = fakeActApp({ title: "新邮件", rows: ROWS("周五"), app: "Mail" });
  await f.x.ax("Mail"); await f.x.type("Mail", "周五见");
  f.x.reply = () => false;
  if (later) setTimeout(() => { f.x.rows = ROWS(later); }, 100);
  await withConsentScope({ run: "c", said: [] }, () => f.x.click("Mail", f.x.at("发送")).catch(() => {}));
  return f.asked[0]?.text;
};

test("a box still filling in is read again a moment later and the whole text is quoted", async () => {
  assert.equal(await ask("周五见"), "要给 test-a@example.invalid 发「周五见」，同意吗？");
});

test("a box that keeps other words makes the question say it cannot read them", async () => {
  const q = await ask(null);
  assert.match(q, /看不清/);
  assert.doesNotMatch(q, /「周五」/);
});

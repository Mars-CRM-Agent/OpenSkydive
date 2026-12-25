import { test } from "node:test";
import assert from "node:assert/strict";
import { Drafts, pageKey } from "../src/consent/drafts.js";
import { axItems, fromAx } from "../src/consent/page.js";

test("text written on one page is not the text of the next page of the same app", () => {
  const d = new Drafts();
  d.typed("safari", "周五见", "127.0.0.1:5000/?kind=mail&run=a");
  assert.deepEqual(d.of("safari", "127.0.0.1:5000/?kind=mail&run=a").texts, ["周五见"]);
  // The send was declined, then another page opened and the same words were typed there.
  d.closed("safari");
  d.typed("safari", "周五见", "127.0.0.1:5000/?kind=mail&run=b");
  assert.deepEqual(d.of("safari", "127.0.0.1:5000/?kind=mail&run=b").texts, ["周五见"]);
  assert.deepEqual(d.of("safari", "127.0.0.1:5000/?kind=post&run=c").texts, []);
});

test("an unknown page keeps what was written, and a hash change is the same page", () => {
  const d = new Drafts();
  d.typed("mail", "hello", "");
  assert.deepEqual(d.of("mail", "").texts, ["hello"]);
  d.typed("web", "hi", "mail.example.com/u/0/");
  assert.deepEqual(d.of("web", pageKey({ url: "mail.example.com/u/0/#inbox?compose=new" })).texts, ["hi"]);
  assert.equal(pageKey({ url: "", title: "写邮件" }), "写邮件");
});

test("a local test page has an address", () => {
  const dump = ['Window: "Compose", App: Safari.', "1 text field Address, Value: 127.0.0.1:53000/?kind=mail&lang=zh", "2 button Send"].join("\n");
  assert.equal(fromAx(dump).url, "127.0.0.1:53000/?kind=mail&lang=zh");
  assert.ok(axItems(dump).length >= 2);
});

test("select-all then typing replaces the box; other keys after it leave the text unknown", () => {
  const d = new Drafts();
  d.typed("safari", "old words", "写邮件");
  d.key("safari", "cmd+a");
  d.typed("safari", "周五见", "写邮件");
  assert.deepEqual(d.of("safari", "写邮件").texts, ["周五见"]);
  assert.equal(d.of("safari", "写邮件").unknown, false);
  d.key("safari", "ctrl+a"); d.key("safari", "backspace");
  assert.deepEqual(d.of("safari", "写邮件").texts, []);
  d.typed("safari", "hi", "写邮件"); d.key("safari", "cmd+a"); d.key("safari", "cmd+b");
  assert.equal(d.of("safari", "写邮件").unknown, true, "a select-all followed by formatting is not a replacement");
  d.key("safari", "cmd+a"); d.clicked("safari", "Bold"); d.typed("safari", "x", "写邮件");
  assert.equal(d.of("safari", "写邮件").unknown, true, "a click between them cancels the select-all");
});

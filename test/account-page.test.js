import { test } from "node:test";
import assert from "node:assert/strict";
import { callbackPage, pageLanguage } from "../src/account/page.js";

test("callback page: language from Accept-Language", () => {
  assert.equal(pageLanguage(""), "en");
  assert.equal(pageLanguage("en-US,en;q=0.9"), "en");
  assert.equal(pageLanguage("zh-CN,zh;q=0.9"), "zh-Hans");
  assert.equal(pageLanguage("zh-Hant-TW"), "zh-Hant");
  assert.equal(pageLanguage("zh-HK"), "zh-Hant");
});

test("callback page: icon, account pill, escaped error, link back to the app", () => {
  const ok = callbackPage({ ok: true, email: "a@b.example" });
  assert.match(ok, /<img src="data:image\/png;base64,[^"]+" alt="OpenSkydive" width="84" height="84">/);
  assert.match(ok, /class="pill"><i><\/i>Signed in as a@b\.example/);
  assert.match(ok, /href="openskydive:\/\/settings"/);
  const onb = callbackPage({ ok: true, email: "a@b.example", returnTo: "onboarding" });
  assert.match(onb, /href="openskydive:\/\/onboarding"/);
  const fail = callbackPage({ ok: false, message: "<script>x</script>", acceptLanguage: "zh-CN" });
  assert.match(fail, /登录未完成/);
  assert.doesNotMatch(fail, /<script>x<\/script>/);
  assert.match(fail, /&#60;script&#62;x/);
});

test("callback page: the onboarding stage, not the Silk still", () => {
  const page = callbackPage({ ok: true });
  assert.match(page, /<canvas id="stage-glow"/);
  assert.match(page, /body\{background:#0c0c0e\}/);
  assert.doesNotMatch(page, /image\/webp/);
});

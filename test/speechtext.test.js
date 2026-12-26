import { test } from "node:test";
import assert from "node:assert/strict";
import { ack, tidy, offerAt, falseClaim, similar } from "../src/agent/speechtext.js";
import { stripEcho } from "../src/agent/voicecmd.js";

test("ack finds an opening acknowledgement or apology, and nothing in a plain answer", () => {
  assert.equal(ack("好的，已打开计算器。"), "好的，");
  assert.equal(ack("好的这就打开"), "好的");
  assert.equal(ack("没问题，马上好。"), "没问题，");
  assert.equal(ack("抱歉，刚才标错了。"), "抱歉，");
  assert.equal(ack("OK, the timer is set."), "OK, ");
  assert.equal(ack("好友列表已打开。"), "");
  assert.equal(ack("结果是 196。"), "");
});

test("tidy drops the opening and a closing offer, and keeps a real question", () => {
  assert.equal(tidy("好的，已将计算器切到前台。请问您需要我执行什么操作吗？"), "已将计算器切到前台。");
  assert.equal(tidy("控制条已居中，备忘录已隐藏。您还有其他吩咐吗？"), "控制条已居中，备忘录已隐藏。");
  assert.equal(tidy("窗口已切到前台，请告诉我接下来要做什么？"), "窗口已切到前台。");
  assert.equal(tidy("Calculator is open. Anything else?"), "Calculator is open.");
  assert.equal(tidy("备忘录已打开。您要编辑哪一条呢？"), "备忘录已打开。您要编辑哪一条呢？");
  assert.equal(offerAt("还需要别的吗"), -1, "an offer alone is not cut before it starts");
});

test("falseClaim: a done claim needs a tool of its kind that succeeded", () => {
  const seen = new Set(["observe"]);
  assert.match(falseClaim("我看到了。已经重新标注了，这次对吗？", seen).said, /已经重新标注了/);
  assert.equal(falseClaim("已经重新标注了。", new Set(["observe", "mark_screen"])), null);
  assert.ok(falseClaim("已为您换成男声。", seen));
  assert.equal(falseClaim("已为您换成男声。", new Set(["change_settings"])), null);
  assert.ok(falseClaim("窗口已切到前台。", seen));
  assert.equal(falseClaim("计算器已经打开了。", seen), null, "an open state is not checked");
  assert.equal(falseClaim("我无法在屏幕上标注。", seen), null, "a clause that says it could not is no claim");
  assert.equal(falseClaim("未完成：没找到这个应用。", seen), null);
  assert.equal(falseClaim("屏幕上有三个窗口。", seen), null, "an answer from a look claims nothing");
});

test("similar: a check turn's answer in other words still counts as the same result", () => {
  assert.ok(similar("我已成功将应用切换到前台", "已将计算器切到前台") >= 0.6);
  assert.ok(similar("结果是 196", "计算器已打开") < 0.6);
});

test("stripEcho cuts the computer's own words heard with other characters of the same sound", () => {
  assert.equal(stripEcho("已经为您换成了男生。没听清是男声还是女声？", ["好的，已经为您换成了男声。"]), "没听清是男声还是女声？");
  assert.equal(stripEcho("我已经成功将应用切换到前。帮我打开备忘录。", ["我已成功将应用切换到前台。"]), "帮我打开备忘录。");
  assert.equal(stripEcho("把计算器切到前台。", ["已将计算器切到前台。"]), "把计算器切到前台。", "a request in the user's words stays");
  assert.equal(stripEcho("打开计算器，算一下十二乘八。", ["计算器已打开。"]), "打开计算器，算一下十二乘八。");
});

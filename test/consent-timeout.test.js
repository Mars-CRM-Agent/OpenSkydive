// The test-only question timeout (src/consent/timeout.js): it can only shorten the wait, and never in an installed app.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { ConsentGate } from "../src/consent/gate.js";
import { consentTimeoutMs, DEFAULT_MS, MIN_MS, packaged, VAR } from "../src/consent/timeout.js";

const CHECKOUT = "/Users/dev/OpenSkydive", has = () => true;
const ms = (value, root = CHECKOUT, exists = has) => consentTimeoutMs({ env: value === undefined ? {} : { [VAR]: value }, root, exists });

test("60 s unless a test launch sets a shorter wait", () => {
  assert.equal(ms(undefined), DEFAULT_MS);
  assert.equal(ms(""), DEFAULT_MS);
  assert.equal(ms("8000"), 8000);
  assert.equal(ms("60000"), DEFAULT_MS);
});

test("a value that is not a shorter wait counts as 60 s, and a tiny one as the minimum", () => {
  for (const bad of ["60001", "600000", "0", "-5000", "abc", "5s", "1.5", "1e4", " ", "NaN", "Infinity", "99999999999999999999"]) assert.equal(ms(bad), DEFAULT_MS, bad);
  assert.equal(ms("1"), MIN_MS);
  assert.equal(ms("4999"), MIN_MS);
});

test("an installed app ignores the setting", () => {
  assert.equal(ms("8000", "/Applications/OpenSkydive.app/Contents/Resources/service"), DEFAULT_MS);
  assert.equal(ms("8000", "C:\\Program Files\\OpenSkydive\\service"), DEFAULT_MS);
  assert.equal(ms("8000", "/opt/osd", () => false), DEFAULT_MS, "no test folder: not a checkout");
  assert.equal(packaged(CHECKOUT, has), false);
});

test("running out of the shortened time is still a no", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const gate = new ConsentGate({ appWaitMs: 5, timeoutMs: ms("1") });
    gate.connect(() => {});
    const answer = gate.ask({ text: "要删除「测试文件-1.txt」，同意吗？", lang: "zh-Hans", action: "delete", app: "Finder", mark: "t1" });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    mock.timers.tick(MIN_MS - 1);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    assert.equal(gate.pending, true, "still waiting just before the minimum");
    mock.timers.tick(1);
    assert.deepEqual(await answer, { allowed: false, reason: "timeout" });
  } finally { mock.timers.reset(); }
});

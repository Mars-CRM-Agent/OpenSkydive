import { test } from "node:test";
import assert from "node:assert/strict";
import { controlSteps } from "../src/agent/control-keys.js";
import { toPlan } from "../src/agent/tools.js";
import { Engine } from "../src/engine.js";
import { FakeExecutor } from "./fake-llm.js";

const steps = (text, extra) => toPlan("type_text", { app: "Calculator", text, ...extra }).plan?.steps;

test("an escape the model spelled out is the Escape key, not the digits in it (\\u001b12*8= once gave 112*8)", () => {
  for (const spelled of ["\\u001b", "\\u001B", "\\x1b", "\\033", "\\e"]) {
    assert.deepEqual(steps(`${spelled}12*8=`), [{ key: "escape" }, { type: "12*8=" }], spelled);
  }
  assert.deepEqual(steps("\x1b25*4="), [{ key: "escape" }, { type: "25*4=" }], "a real ESC character");
  assert.deepEqual(steps("25*4=\\u001b"), [{ type: "25*4=" }, { key: "escape" }]);
});

test("carriage return, backspace and DEL are keys; tab and newline stay in the text as before", () => {
  assert.deepEqual(steps("abc\rdef"), [{ type: "abc" }, { key: "return" }, { type: "def" }]);
  assert.deepEqual(steps("ab\bc\x7f"), [{ type: "ab" }, { key: "backspace" }, { type: "c" }, { key: "backspace" }]);
  assert.deepEqual(steps("line one\r\nline two"), [{ type: "line one\nline two" }], "CRLF is one newline");
  assert.deepEqual(steps("a\tb\nc\td\n"), [{ type: "a\tb\nc\td\n" }]);
  assert.deepEqual(steps("Call the dentist\\t"), [{ type: "Call the dentist\t" }]);
});

test("other control characters are refused with what to do, and nothing is typed", () => {
  for (const c of ["\x00", "\x07", "\x0c", "\x1f"]) {
    const r = toPlan("type_text", { app: "Notes", text: `hi${c}there` });
    assert.equal(r.plan, undefined);
    assert.match(r.error, /control character U\+00[0-9A-F]{2}.*nothing was typed.*press_key/);
  }
});

test("ordinary text, paths and words with \\e are typed as written", () => {
  assert.deepEqual(steps("144/12="), [{ type: "144/12=" }]);
  assert.deepEqual(steps("C:\\example\\e2e"), [{ type: "C:\\example\\e2e" }], "a Windows path keeps its backslashes");
  assert.deepEqual(steps("\\emph{x} and \\end"), [{ type: "\\emph{x} and \\end" }], "\\e before a letter is LaTeX, not Escape");
  assert.deepEqual(steps("你好", { to: "Stitch" }), [{ type: "你好", to: "Stitch" }]);
  assert.deepEqual(controlSteps("\\u001bhi", { to: "Ann" }).steps, [{ key: "escape" }, { type: "hi", to: "Ann" }], "to stays on the typed text");
});

test("the engine presses Escape and then types the sum, so Calculator shows 12*8=", async () => {
  const x = new FakeExecutor();
  const res = await new Engine(x, null, { pollMs: 20 }).plan({ app: "Calculator", steps: steps("\\u001b12*8=") });
  assert.equal(res.ok, true);
  assert.deepEqual(x.log.filter(([k]) => k === "type" || k === "key"), [["key", "escape"], ["type", "12*8="]]);
});

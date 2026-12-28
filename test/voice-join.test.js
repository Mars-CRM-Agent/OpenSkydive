// Voice mode joins the recognizer's segments before sending them (macOS SpeechInput+Pause.swift, Windows
// UtterancePause.cs). A local model writes no punctuation, and "退出" then "你好" joined as "退出你好" is no exit; the
// apps put a comma after a segment that does not end in punctuation. Checked in the sources, since neither app runs
// in npm test, and against the service's exit check.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { exitCommand } from "../src/agent/exitcmd.js";

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the exit check needs a clause break before a trailing exit word", () => {
  assert.equal(exitCommand("打开计算器退出"), null);
  assert.equal(exitCommand("打开计算器，退出"), "voice");
  assert.equal(exitCommand("hello stop"), null);
  assert.equal(exitCommand("hello, stop"), "voice");
  assert.equal(exitCommand("退出，你好"), null);
  assert.equal(exitCommand("stop, 你好"), null);
  assert.equal(exitCommand("打开计算器，算一加二"), null);
});

test("both apps join a segment without punctuation to the next with a comma", () => {
  const mac = src("app/Sources/OpenSkydive/SpeechInput+Pause.swift");
  const win = src("app-win/src/OpenSkydive.Win/CommandBar/UtterancePause.cs");
  for (const [name, text] of [["macOS", mac], ["Windows", win]]) {
    assert.match(text, /"，,。\.!！\?？；;、:："/, `${name}: the punctuation a segment may end with`);
    assert.match(text, /\? ", " : "，"\)/, `${name}: a comma after a segment without punctuation`);
  }
});

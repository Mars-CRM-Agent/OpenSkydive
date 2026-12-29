// Barge-in correction clauses vs echo safety boundaries (src/agent/voicecmd.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { isEcho, stripEcho } from "../src/agent/voicecmd.js";
import { echoResidue } from "../src/agent/intent-local.js";

test("stripEcho keeps a barge-in correction clause with a new target", () => {
  const spoken = ["我已经把这段文字翻译成英文，放在剪贴板里了。"];
  const kept = stripEcho("哎，不对，翻译成日文。", spoken);
  assert.equal(kept, "哎，不对，翻译成日文。");
  assert.equal(echoResidue("哎，不对，翻译成日文。", kept), false);
  assert.equal(isEcho(kept, spoken), false);
});

test("stripEcho still drops exact echo of the computer's own request verb", () => {
  const spoken = ["我已经把这段文字翻译成英文，放在剪贴板里了。"];
  assert.equal(stripEcho("翻译成英文。", spoken), "");
});

test("payment, send and delete confirmation echo fragments remain strictly filtered", () => {
  const cases = [
    ["确认。", ["要删除这三个文件吗？说确认或取消。"]],
    ["删除这三个文件。", ["要删除这三个文件吗？说确认或取消。"]],
    ["确定要付款二十五元。", ["确定要付款二十五元吗？"]],
    ["发送出去。", ["要把这条消息发出去吗？说确认或者取消。"]],
    ["确认删除。", ["要删除这条日程吗？说确认或取消。"]],
  ];
  for (const [heard, spoken] of cases) {
    const after = stripEcho(heard, spoken);
    const blocked = !after.trim() || echoResidue(heard, after) || isEcho(after, spoken);
    assert.equal(blocked, true, `expected confirmation echo to stay blocked: ${heard}`);
  }
});

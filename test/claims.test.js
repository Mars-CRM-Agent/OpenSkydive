import { test } from "node:test";
import assert from "node:assert/strict";
import { AppClaims, DESKTOP, appKey, holdFor } from "../src/agent/claims.js";

const settle = () => new Promise((r) => setTimeout(r, 150));

test("appKey: every name of one app is one claim", () => {
  for (const names of [
    ["TextEdit", "com.apple.TextEdit", "/System/Applications/TextEdit.app", "textedit", "文本编辑"],
    ["Word", "WINWORD.EXE", "winword", "Microsoft Word", "com.microsoft.Word", "C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE"],
    ["Calculator", "Calculator.app", "CalculatorApp", "calc", "com.apple.calculator", "计算器"],
    ["PowerPoint", "POWERPNT.EXE", "Microsoft PowerPoint"],
  ]) assert.deepEqual(new Set(names.map(appKey)).size, 1, names.join(" / "));
  assert.notEqual(appKey("Script Editor"), appKey("TextEdit"));
  assert.notEqual(appKey("Excel"), appKey("Word"));
});

test("two runs naming one app differently take turns", async () => {
  const c = new AppClaims();
  const a = { id: "a" }, b = { id: "b" };
  await c.hold("TextEdit", a);
  let got = false;
  const wait = c.hold("com.apple.TextEdit", b).then(() => { got = true; });
  await settle();
  assert.equal(got, false, "b waits for TextEdit, which a holds under its plain name");
  a.result = { ok: true };
  await wait;
  assert.equal(got, true);
});

test("holdFor: a name only the executor matches meets the other names through the app's process", async () => {
  const pids = { Word: 4242, "微软文字处理": 4242, Excel: 77 };
  const rt = { claims: new AppClaims(), executor: { op: async (op, { app }) => ({ pid: op === "pid" ? pids[app] ?? 0 : 0 }) } };
  const a = { id: "a", rt }, b = { id: "b", rt }, x = { id: "x", rt };
  await holdFor(a, "Word");
  assert.deepEqual(rt.claims.owners(), { word: "a", "pid:4242": "a" });
  let got = false;
  const wait = holdFor(b, "微软文字处理").then(() => { got = true; });
  await holdFor(x, "Excel");
  await settle();
  assert.equal(got, false, "b waits: the same process");
  assert.equal(rt.claims.owners()["pid:77"], "x", "another app goes on beside it");
  a.result = { ok: true };
  await wait;
  assert.equal(got, true);
});

test("holdFor: an executor without the pid call, or an app not running yet, keeps the name claim", async () => {
  const rt = { claims: new AppClaims(), executor: { op: async () => { throw new Error("unknown op"); } } };
  await holdFor({ id: "a", rt }, "TextEdit");
  const rt2 = { claims: new AppClaims(), executor: { op: async () => ({ pid: 0 }) } };
  await holdFor({ id: "b", rt: rt2 }, "Notes");
  assert.deepEqual(rt.claims.owners(), { textedit: "a" });
  assert.deepEqual(rt2.claims.owners(), { notes: "b" });
  await holdFor({ id: "c", rt: rt2 }, DESKTOP);
  assert.equal(rt2.claims.owners()[DESKTOP], "c");
});

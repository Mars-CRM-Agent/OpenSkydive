// The local log line for a failed tool (#195: the support bundle said only "tool failed observe").
// It names the error class, the helper op and stage and the helper's message, and never carries
// window titles, file names, paths, screen text or typed input.
import { test } from "node:test";
import assert from "node:assert/strict";
import { failureLine } from "../src/agent/faildiag.js";

test("a helper failure names its class, stage and message", () => {
  assert.equal(failureLine("observe", "explorer.exe", "error: native frame: win32 0x80004005: Unspecified error"),
    "tool observe failed: executor, frame: win32 0x80004005: Unspecified error");
  assert.equal(failureLine("observe", "explorer.exe", "error: native frame: png: Invalid dimensions"), "tool observe failed: executor, png: png: Invalid dimensions");
  assert.match(failureLine("observe", "mspaint", "error: native frame: OCR: engine unavailable"), /, ocr: /);
  assert.match(failureLine("observe", "x", "error: native ax: not-found: no window for x.exe"), /^tool observe failed: not_found, ax: /);
  assert.match(failureLine("observe", "x", "error: could not scale the frame: unsupported PNG"), /^tool observe failed: other, png$/);
});

test("user content never reaches the line", () => {
  const cases = [
    ["Budget 2026.xlsx - Excel", "error: native ax: not-found: no running app or program named Budget 2026.xlsx - Excel"],
    ["explorer.exe", "error: native key: failed: window \"工资单 - 文件资源管理器\" refused the key"],
    ["explorer.exe", "error: native frame: cannot read C:\\Users\\alice\\Documents\\salary.docx: denied"],
    ["notepad.exe", "error: native type: failed: could not type 'my password is hunter2'"],
    ["explorer.exe", "error: native frame: win32 0x80070005: 拒绝访问。 薪资表.xlsx"],
    ["finder", "error: native ax: failed: /Users/alice/Desktop/plan.pdf is gone"],
  ];
  const secret = /Budget|2026\.xlsx|工资单|资源管理器|alice|salary|hunter2|password|薪资|拒绝|plan\.pdf|Documents|Desktop/;
  for (const [app, text] of cases) {
    const line = failureLine("act", app, text);
    assert.doesNotMatch(line, secret, line);
    assert.ok(line.length <= 200, line);
  }
  assert.match(failureLine("act", "explorer.exe", cases[4][1]), /win32 0x80070005/);
});

test("a path or an unpaired quote drops the rest of the message but its error codes", () => {
  const r = (text, app = "explorer.exe") => failureLine("act", app, `error: native frame: ${text}`).replace(/^tool act failed: \w+, frame: /, "");
  assert.equal(r("cannot read C:\\Users\\Al Smith\\My Secret Plan\\tax return.docx: denied"), "cannot read <path>");
  assert.equal(r("failed: /Users/al/My Diary/notes 2026.txt is gone"), "failed: <path>");
  assert.equal(r("window \"abc refused"), "window <text>");
  assert.equal(r("cannot open D:\\Work Files\\a b.txt: win32 0x80070005: denied"), "cannot open <path> 0x80070005");
  assert.equal(r("window ‘Al’s notes refused"), "window <text>");
  // A file name outside a path takes the whole message: the words before it may be part of it.
  assert.equal(r("cannot open tax return.docx: win32 0x80070002"), "<file> 0x80070002");
  // An app named by bundle id stays whole.
  assert.equal(r("no window for com.apple.finder", "com.apple.finder"), "no window for com.apple.finder");
  assert.equal(r("can't capture the window: win32 0x80004005"), "can't capture the window: win32 0x80004005");
});

test("other errors give their class only, and long messages are cut", () => {
  assert.equal(failureLine("act", "notes", "error: the plan's state shows \"Dear Bob\" in the note"), "tool act failed: other");
  const long = failureLine("observe", "x", `error: native ax: failed: ${"word ".repeat(100)}`);
  assert.ok(long.length <= 200 && long.endsWith("…"), long);
});

// A named file the computer reported missing: the planner's own NOT DONE stands (verify.js, missing.js), and a run out of
// turns gets one verdict before it is reported failed (budget.js pauseRun, verify.js verdictNow).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Verifier } from "../src/agent/verify.js";
import { MissingFiles, DONT_MAKE } from "../src/agent/missing.js";

const call = (name, args) => ({ call: { function: { name, arguments: JSON.stringify(args) } } });
const gone = { ...call("open_app", { app: "Excel", file: "sched-QX9.xlsx" }), text: "error: open Excel: sched-QX9.xlsx does not exist yet. If an app was just saving it, observe that app before opening it again." };
const said = ["在 Excel 里打开名叫 sched-QX9 的文件，在里面写上：香蕉"];
const judgeSays = (text) => ({ said, brain: { turn: async () => ({ text }) }, emit() {}, look: async () => ({ state: "A1 香蕉" }) });
const tools = [{ function: { name: "observe" } }];

test("MissingFiles keeps the file open_app reported missing, unless the words ask to make one", () => {
  const m = new MissingFiles();
  m.note("open_app", gone.text);
  m.note("click", "error: open Excel: other.xlsx does not exist yet.");
  assert.deepEqual(m.files, ["sched-QX9.xlsx"]);
  m.note("open_app", "error: open C:\\Program Files\\Microsoft Office\\root\\Office16\\EXCEL.EXE: C:\\Users\\u\\sched-QX9b.xlsx does not exist yet. If an app was just saving it, observe that app before opening it again.");
  assert.deepEqual(m.files, ["sched-QX9.xlsx", "sched-QX9b.xlsx"], "a Windows app path and file path");
  assert.equal(m.active(said), true);
  assert.equal(m.active(["新建一个名叫 sched-QX9 的文件"]), false);
  assert.equal(m.active(["create a file named sched-QX9"]), false);
});

test("the planner's NOT DONE over a missing named file ends the run: no look-first or verdict sends it back", async () => {
  const v = new Verifier({ said: () => said });
  v.note([gone]);
  // Without the rule, nothing looked at yet: the idle check pushed LOOK_FIRST_TASK and the run made the file (ROG, 2026-12-27).
  assert.equal(await v.review(tools, judgeSays("NOT DONE: missing"), "NOT DONE: 找不到这个文件"), null);
  const plain = new Verifier({ said: () => said });
  assert.ok((await plain.review(tools, judgeSays("NOT DONE: missing"), "NOT DONE: 找不到这个文件"))?.push, "the old path still pushes without the evidence");
});

test("a NOT DONE verdict after a missing file says not to make it", async () => {
  const v = new Verifier({ said: () => said });
  v.note([gone, { ...call("type_text", { app: "Excel", text: "香蕉" }), text: "ok: typed", app: "Excel", state: "A1 香蕉" }]);
  const back = await v.review(tools, judgeSays("- file: missing\nNOT DONE: 没有打开 sched-QX9"), "已写好");
  assert.ok(back.push.includes(DONT_MAKE));
});

test("verdictNow: DONE, NOT DONE, and nothing to judge", async () => {
  const v = new Verifier({ said: () => said });
  assert.equal(await v.verdictNow(judgeSays("DONE")), null, "nothing changed");
  v.note([{ ...call("type_text", { app: "TextEdit", text: "苹果" }), text: "ok: typed", app: "TextEdit", state: "第一行\n苹果" }]);
  assert.equal(await v.verdictNow(judgeSays("- 苹果: shown\nDONE")), true);
  assert.equal(await v.verdictNow(judgeSays("NOT DONE: 没有橙子")), false);
  assert.equal(await new Verifier({ enabled: false }).verdictNow(judgeSays("DONE")), null);
});

test("a document the app shows from another folder is not a missing file", async () => {
  const { titleFor } = await import("../src/platform/awaitfile.js");
  assert.equal(titleFor(["steer-sa.txt", "steer-sb.txt — Edited"], "steer-sb.txt"), "steer-sb.txt — Edited");
  assert.equal(titleFor(["steer-sa.txt"], "steer-sb.txt"), null);
  const { awaitFile } = await import("../src/platform/awaitfile.js");
  const e = await awaitFile("/Users/x/Documents/steer-sb.txt", { ms: 0, exists: () => false, openTitle: () => "steer-sb.txt" }).catch((x) => x);
  const m = new MissingFiles();
  m.note("open_app", `error: open TextEdit: ${e.message}`);
  assert.deepEqual(m.files, []);
  m.note("open_app", "error: open TextEdit: /Users/x/Documents/QX9.txt does not exist yet. If an app was just saving it");
  assert.deepEqual(m.files, ["QX9.txt"]);
});

test("a run that saved and typed the missing file's name goes back once whatever the verdict says, then ends not done", async () => {
  const v = new Verifier({ said: () => said });
  const typedName = { ...call("type_text", { app: "Excel", text: "sched-QX9.xlsx" }), text: "ok: typed", app: "Excel", state: "Open" };
  // Typed into an Open box only: it may still find the file in another folder, so nothing is said yet.
  v.note([gone, typedName]);
  assert.equal(v.missing.made(said, v.typed), null);
  v.note([{ ...call("press_key", { app: "Excel", key: "F12" }), text: "ok: pressed", app: "Excel", state: "Save As" },
    { ...call("type_text", { app: "Excel", text: "香蕉" }), text: "ok: typed", app: "Excel", state: "A1 香蕉" }]);
  const first = await v.review(tools, judgeSays("- file: shown\nDONE"), "我新建了 sched-QX9.xlsx 并写上了香蕉");
  assert.match(first.push, /does not exist, and this run then typed that name/);
  assert.ok(first.push.includes(DONT_MAKE));
  const second = await v.review(tools, judgeSays("DONE"), "已写好");
  assert.equal(second.end, "未完成：找不到文件「sched-QX9.xlsx」。");
  // Its own NOT DONE then stands (rule 1), and typing only the asked-for text is not making the file.
  assert.equal(await v.review(tools, judgeSays("DONE"), "NOT DONE: 找不到文件"), null);
  const typedText = new Verifier({ said: () => said });
  typedText.note([gone, { ...call("type_text", { app: "Excel", text: "香蕉" }), text: "ok: typed", app: "Excel", state: "A1 香蕉" }]);
  assert.equal(typedText.missing.made(said, typedText.typed), null);
});

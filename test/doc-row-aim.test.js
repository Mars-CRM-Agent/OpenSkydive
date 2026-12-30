// A click on the window row of a document the user did not name, while they named another window of the app, is
// refused once (src/agent/aim-rules.js wrongDocument).
import { test } from "node:test";
import assert from "node:assert/strict";
import { refuse } from "../src/agent/aim-rules.js";

const dump = [
  'Window: "steer-sb - Word", App: Word.',
  "\t47 document steer-sb, Value: 第一行 ¶ 橙子",
  "60 standard window steer-sb - Word, Help: the window of Word shown above, where reads and input go now; a click chooses it for typing and keys",
  "61 standard window steer-sa - Word, Help: another window of Word, behind the one above; a click makes it the window reads and input go to, without bringing Word forward, Secondary Actions: Raise",
].join("\n");
const aimOf = (said) => ({
  said: said.at(-1), request: null, os: "win32", refused: new Set(),
  entry: (id) => ({ id, name: id }),
  run: { said, rt: { engine: { x: { dumps: new Map([["Word", dump]]) } } } },
});
const deps = { known: async () => true };

test("the row of a document the user did not name is refused once, naming the right row", async () => {
  const aim = aimOf(["在 Word 的 steer-sa 文档末尾另起一行写上：苹果"]);
  const no = await refuse(aim, "click", { app: "Word", element: 60 }, deps);
  assert.equal(no, 'element 60 is the window "steer-sb - Word", which the user did not name. Click the row of the document the user named: 61 "steer-sa - Word"');
  assert.equal(await refuse(aim, "click", { app: "Word", element: 60 }, deps), null, "asked again, the click goes through");
});

test("the named row, a run asked for both documents, other elements and words naming no window all pass", async () => {
  assert.equal(await refuse(aimOf(["在 Word 的 steer-sa 文档末尾另起一行写上：苹果"]), "click", { app: "Word", element: 61 }, deps), null);
  const both = aimOf(["在 Word 的 steer-sa 文档末尾另起一行写上：苹果", "另外，在 Word 的 steer-sb 文档末尾另起一行写上：香蕉"]);
  assert.equal(await refuse(both, "click", { app: "Word", element: 61 }, deps), null);
  assert.equal(await refuse(both, "click", { app: "Word", element: 60 }, deps), null);
  assert.equal(await refuse(aimOf(["在 Word 的 steer-sa 文档末尾另起一行写上：苹果"]), "click", { app: "Word", element: 47 }, deps), null);
  assert.equal(await refuse(aimOf(["在 Word 里写一行字"]), "click", { app: "Word", element: 60 }, deps), null);
});

test("typing or keys into an app no instruction names, while the user named one, is refused", async () => {
  const se = { id: "com.apple.ScriptEditor2", name: "Script Editor", running: true };
  const te = { id: "com.apple.TextEdit", name: "TextEdit", running: true };
  const apps = { [se.id]: se, [te.id]: te };
  const aimFor = (said) => ({ said: said.at(-1), request: { app: se, name: "Script Editor" }, os: "darwin", refused: new Set(),
    entry: (id) => apps[id] ?? null, run: { said, rt: { engine: { x: { dumps: new Map() } } } } });
  const words = ["另外，在 Script Editor 里打开名叫 sched-QX9 的文件，在里面写上：香蕉"];
  assert.match(await refuse(aimFor(words), "type_text", { app: te.id, text: "-- 香蕉" }, deps), /^the user asked to work in Script Editor .*TextEdit is not named/);
  assert.match(await refuse(aimFor(words), "press_key", { app: te.id, key: "cmd+n" }, deps), /Do not type or press keys there/);
  assert.equal(await refuse(aimFor(words), "type_text", { app: se.id, text: "-- 香蕉" }, deps), null, "the named app");
  const both = ["在 TextEdit 的 steer-sa 文档末尾另起一行写上：苹果", ...words];
  assert.equal(await refuse(aimFor(both), "type_text", { app: te.id, text: "苹果" }, deps), null, "an app an earlier instruction of the run names");
});

test("one app under two entries is the one named: no refusal for Notepad.exe after 记事本", async () => {
  const pkg = { id: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App", name: "记事本", running: false };
  const exe = { id: "Notepad.exe", name: "Notepad", running: true };
  const aim = { said: "打开记事本，写上开会时间是下午3点。", request: { app: pkg, name: "记事本" }, os: "win32", refused: new Set(),
    entry: (id) => (id === exe.id ? exe : id === pkg.id ? pkg : null), run: { said: ["打开记事本，写上开会时间是下午3点。"], rt: { engine: { x: { dumps: new Map() } } } } };
  assert.equal(await refuse(aim, "type_text", { app: "Notepad.exe", text: "开会时间是下午3点。" }, deps), null);
});

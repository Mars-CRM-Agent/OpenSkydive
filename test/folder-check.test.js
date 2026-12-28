// The known-folder check (#256): "进入下载文件夹" is done when the file manager's front window is at the system's
// Downloads folder, read from the system (folder-probe.js), never from a window title (folder-check.js, verify.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { tc } from "./fake-brain.js";
import { Verifier } from "../src/agent/verify.js";
import { FolderCheck, MAX_PUSHES, folderAsked, compare, openedManager } from "../src/agent/folder-check.js";
import { probeFolder } from "../src/agent/folder-probe.js";

const ASK = "打开文件资源管理器，进入下载文件夹。";
const DL = "C:\\Users\\me\\Downloads";
const observe = [{ function: { name: "observe" } }];
const fake = (...outs) => { const calls = []; return { calls, probe: async (key) => { calls.push(key); return outs.length > 1 ? outs.shift() : outs[0]; } }; };

test("folderAsked: the request ends by going to a known folder", () => {
  assert.equal(folderAsked([ASK]), "downloads");
  assert.equal(folderAsked(["打开访达，进入下载文件夹。"]), "downloads");
  assert.equal(folderAsked(["打開檔案總管，進入下載資料夾"]), "downloads");
  assert.equal(folderAsked(["Open Finder and go to the Downloads folder."]), "downloads");
  assert.equal(folderAsked(["open my Documents folder"]), "documents");
  assert.equal(folderAsked(["进入桌面文件夹吧"]), "desktop");
  assert.equal(folderAsked(["打开访达，打开下载"]), "downloads", "the file manager named in the words");
  assert.equal(folderAsked(["进入下载"], true), "downloads", "the run opened the file manager");
});

test("folderAsked: other requests that name a folder are not checked", () => {
  assert.equal(folderAsked(["进入下载"]), null, "no folder word and no file manager: could be a browser's downloads");
  assert.equal(folderAsked(["进入下载文件夹，打开 report.pdf"]), null, "the request ends elsewhere");
  assert.equal(folderAsked(["打开桌面上的 notes.txt"]), null);
  assert.equal(folderAsked(["把截图保存到桌面文件夹"]), null, "saving there is not going there");
  assert.equal(folderAsked(["下载一个文件到下载文件夹"]), null);
  assert.equal(folderAsked(["打开计算器"]), null);
  assert.equal(folderAsked([]), null);
});

test("openedManager knows the file managers by the names a run uses", () => {
  assert.equal(openedManager(new Map([["explorer", "explorer"]])), true);
  assert.equal(openedManager(new Map([["finder", "Finder"]])), true);
  assert.equal(openedManager(new Map([["notes", "Notes"]])), false);
  assert.equal(openedManager(null), false);
});

test("compare: the path decides, never the title; tabs that disagree are unknown", () => {
  assert.equal(compare({ front: ["c:\\users\\me\\downloads\\"], want: DL }, "win32"), "match", "case and a trailing slash do not matter on Windows");
  assert.equal(compare({ front: ["D:\\src\\osd\\下载"], want: "E:\\迅雷下载" }, "win32"), "mismatch");
  assert.equal(compare({ front: ["E:\\迅雷下载"], want: "E:\\迅雷下载" }, "win32"), "match", "a Downloads folder moved to another drive");
  assert.equal(compare({ front: [], want: DL }, "win32"), "none");
  assert.equal(compare({ front: [DL, "D:\\x"], want: DL }, "win32"), "unknown");
  assert.equal(compare(null), "unknown");
  assert.equal(compare({ front: ["/Users/me/downloads"], want: "/Users/me/Downloads" }, "darwin"), "mismatch");
});

test("a wrong folder goes back with both paths, at most MAX_PUSHES times, then to the verdict as a fact", async () => {
  const f = fake({ front: ["D:\\src\\osd\\下载"], want: DL });
  const check = new FolderCheck({ os: "win32", probe: f.probe });
  const events = [];
  for (let i = 0; i < MAX_PUSHES; i++) {
    const r = await check.review([ASK], new Map(), (e) => events.push(e));
    assert.match(r.push, /front File Explorer window is at "D:\\src\\osd\\下载", not at the folder the user asked for \("C:\\Users\\me\\Downloads"\)/);
  }
  const last = await check.review([ASK], new Map());
  assert.match(last.fact.state, /Read by code from the system, not from a title/);
  assert.equal(await check.review([ASK], new Map()), null, "the fact goes to one verdict only");
  assert.deepEqual(events[0], { ...events[0], type: "folder_check", folder: "downloads", state: "mismatch", want: DL });
});

test("the right folder lets the answer stand; a request without a folder is never probed", async () => {
  const f = fake({ front: [DL], want: DL });
  const check = new FolderCheck({ os: "win32", probe: f.probe });
  assert.equal(await check.review([ASK], new Map()), null);
  assert.equal(await check.review(["打开计算器"], new Map()), null);
  assert.deepEqual(f.calls, ["downloads"]);
});

test("an unreadable location is not a pass: one push, then the answer stands", async () => {
  const f = fake(null);
  const check = new FolderCheck({ os: "darwin", probe: f.probe });
  const r = await check.review(["打开访达，进入下载文件夹。"], new Map());
  assert.match(r.push, /Where the front Finder window is could not be read/);
  assert.match(r.push, /system's Downloads folder/);
  assert.equal(await check.review(["打开访达，进入下载文件夹。"], new Map()), null);
});

test("Verifier: an answer after one observe of a same-named folder goes back (the 12-25 Windows takes)", async () => {
  const f = fake({ front: ["D:\\src\\osd\\下载"], want: DL }, { front: [DL], want: DL });
  const v = new Verifier({ said: () => [ASK], folder: new FolderCheck({ os: "win32", probe: f.probe }) });
  v.note([{ call: tc("o", "observe", { app: "explorer" }), text: "ok: state of explorer follows", state: 'Window: "下载", App: explorer' }]);
  const back = await v.review(observe, null, "已打开文件资源管理器并进入“下载”文件夹。");
  assert.match(back.push, /Go to "C:\\Users\\me\\Downloads"/);
  assert.equal(await v.review(observe, null, "已进入下载文件夹。"), null, "after the run went there");
  assert.equal(f.calls.length, 2);
});

test("Verifier: still the wrong folder after the pushes, the verdict sees the paths and decides", async () => {
  const f = fake({ front: ["D:\\x\\下载"], want: DL });
  const v = new Verifier({ said: () => [ASK], folder: new FolderCheck({ os: "win32", probe: f.probe }) });
  v.note([{ call: tc("o", "observe", { app: "explorer" }), text: "ok", state: 'Window: "下载", App: explorer' }]);
  for (let i = 0; i < MAX_PUSHES; i++) assert.ok((await v.review(observe, null, "已进入。")).push);
  const seen = [];
  const brain = { turn: async ({ messages }) => { seen.push(messages); return { text: "NOT DONE: 前面的窗口不是下载文件夹" }; } };
  const r = await v.review(observe, { brain, said: [ASK], emit() {} }, "已进入。");
  const text = seen[0][1].content.map((p) => p.text ?? "").join("\n");
  assert.match(text, /File Explorer location, NOW:\nRead by code from the system/);
  assert.ok(r.push || r.end, "the verdict sends the run back or ends it");
});

test("Verifier: a NOT DONE answer and a Verifier without the check are never probed", async () => {
  const f = fake({ front: [], want: DL });
  const v = new Verifier({ said: () => [ASK], folder: new FolderCheck({ os: "win32", probe: f.probe }) });
  assert.equal(await v.review(observe, null, "NOT DONE: 找不到文件资源管理器"), null);
  assert.equal(await new Verifier({ said: () => [ASK] }).review(observe, null, "已进入。"), null);
  assert.equal(f.calls.length, 0);
});

test("probeFolder reads PowerShell's JSON on Windows and Finder's front window on macOS", async () => {
  const win = (out, err = null) => (cmd, args, opts, cb) => { assert.equal(opts.env.OSD_FOLDER, "Downloads"); cb(err, out); };
  assert.deepEqual(await probeFolder("downloads", { os: "win32", run: win('{"front":["E:\\\\迅雷下载"],"want":"E:\\\\迅雷下载"}') }), { front: ["E:\\迅雷下载"], want: "E:\\迅雷下载" });
  assert.deepEqual(await probeFolder("downloads", { os: "win32", run: win('{"front":"D:\\\\a","want":"E:\\\\b"}') }), { front: ["D:\\a"], want: "E:\\b" }, "one tab comes as a string");
  assert.equal(await probeFolder("downloads", { os: "win32", run: win('{"front":["?"],"want":"E:\\\\b"}') }), null, "a tab whose path failed");
  assert.equal(await probeFolder("downloads", { os: "win32", run: win("", new Error("timeout")) }), null);
  assert.deepEqual(await probeFolder("downloads", { os: "win32", run: win('{"window":false,"front":[],"want":"E:\\b"}') }), { front: [], want: "E:\b" }, "no Explorer window");
  assert.equal(await probeFolder("downloads", { os: "win32", run: win('{"window":true,"front":[],"want":"E:\\b"}') }), null, "a window Shell.Application does not list yet: unknown, not no window");
  const mac = (out) => async (cmd, args) => { assert.equal(cmd, "/usr/bin/osascript"); assert.deepEqual(args.slice(0, 2), ["-l", "JavaScript"]); assert.match(args[3], /AEDeterminePermissionToAutomateTarget[\s\S]*false\)/); return out; };
  const r = await probeFolder("downloads", { os: "darwin", run: mac('{"perm":0,"path":"/tmp"}') });
  assert.equal(r.front.length, 1);
  assert.match(r.want, /Downloads$/);
  assert.deepEqual((await probeFolder("downloads", { os: "darwin", run: mac('{"perm":0,"path":""}') })).front, [], "no Finder window");
  assert.equal(await probeFolder("downloads", { os: "darwin", run: mac('{"perm":-1744}') }), null, "never asked: unknown, no prompt");
  assert.equal(await probeFolder("downloads", { os: "darwin", run: mac('{"perm":-1743}') }), null, "denied: unknown");
  assert.equal(await probeFolder("downloads", { os: "darwin", run: async () => { throw new Error("-1728"); } }), null);
  assert.equal(await probeFolder("nope", { os: "darwin" }), null);
});

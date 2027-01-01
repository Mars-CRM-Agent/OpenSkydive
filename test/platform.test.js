import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { win32Platform, parseNetstat, windowsAppId, appHandler } from "../src/platform/win32.js";
import { darwin } from "../src/platform/darwin.js";
import { sessionLines } from "../src/executor/native/doctor.js";
import { axIsThin } from "../src/screentext.js";
import { parseAxLine } from "../src/executor/axframe.js";
import { restart } from "../src/restart.js";

const ENV = { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local", APPDATA: "C:\\Users\\u\\AppData\\Roaming" };
const win = (deps = {}) => win32Platform({ env: ENV, home: "C:\\Users\\u", user: "u", ...deps });

test("Windows: config in APPDATA, state in LOCALAPPDATA, the helper on a per-user pipe", () => {
  const w = win();
  assert.equal(w.configFile(), "C:\\Users\\u\\AppData\\Roaming\\OpenSkydive\\config.json");
  assert.equal(w.configFile({ OPENSKYDIVE_CONFIG: "D:\\c.json" }), "D:\\c.json");
  assert.equal(w.stateDir(), "C:\\Users\\u\\AppData\\Local\\OpenSkydive");
  assert.equal(w.defaultSocket(), "\\\\.\\pipe\\openskydive-native-u");
  assert.equal(w.approvalsPath(), "C:\\Users\\u\\AppData\\Local\\OpenSkydive\\approvals.json");
  assert.equal(win32Platform({ env: {}, home: "C:\\Users\\v", user: "v" }).stateDir(), "C:\\Users\\v\\AppData\\Local\\OpenSkydive");
  assert.equal(w.heldSeparator, ";");
  assert.equal(darwin.heldSeparator, ":");
});

test("Windows: helper discovery is the explicit path, else the repo build, the install around the service, the per-user install", () => {
  const w = win();
  assert.deepEqual(w.helperCandidates("D:\\h.exe", "C:\\src\\osd"), ["D:\\h.exe"]);
  assert.deepEqual(w.helperCandidates(undefined, "C:\\src\\osd"), [
    "C:\\src\\osd\\native-win\\target\\release\\openskydive-native.exe",
    "C:\\src\\openskydive-native.exe",
    "C:\\Users\\u\\AppData\\Local\\Programs\\OpenSkydive\\openskydive-native.exe",
  ]);
  // Installed elsewhere (Setup /DIR=): the service is {app}\service, the helper is in {app}.
  assert.equal(w.helperCandidates(undefined, "E:\\OpenSkydive\\service")[1], "E:\\OpenSkydive\\openskydive-native.exe");
});

test("Windows: the helper is spawned detached, hidden and unref'd; a custom pipe goes in its env", async () => {
  const spawned = [];
  const spawn = (exe, args, opts) => {
    const c = new EventEmitter();
    c.unref = () => spawned.at(-1).push("unref");
    spawned.push([exe, args, opts]);
    setImmediate(() => (exe.includes("missing") ? c.emit("error", new Error("ENOENT")) : c.emit("spawn")));
    return c;
  };
  const w = win({ spawn, pid: 4321 });
  await w.launchHelper("C:\\h.exe", { socket: "\\\\.\\pipe\\openskydive-native-u" });
  await w.launchHelper("C:\\h.exe", { socket: "\\\\.\\pipe\\test" });
  const [[exe, args, opts, un], [, , opts2]] = spawned;
  assert.deepEqual([exe, args, un], ["C:\\h.exe", [], "unref"]);
  assert.deepEqual([opts.detached, opts.windowsHide, opts.stdio], [true, true, "ignore"]);
  assert.equal(opts.env.OPENSKYDIVE_NATIVE_SOCK, undefined, "the default pipe needs no override");
  assert.equal(opts.env.OPENSKYDIVE_OWNER_PID, "4321");
  assert.equal(opts2.env.OPENSKYDIVE_NATIVE_SOCK, "\\\\.\\pipe\\test");
  assert.equal(opts2.env.OPENSKYDIVE_OWNER_PID, "4321");
  const wApp = win32Platform({ env: { ...ENV, OPENSKYDIVE_APP_PID: "9876" }, home: "C:\\Users\\u", user: "u", pid: 4321, spawn });
  await wApp.launchHelper("C:\\h.exe");
  assert.equal(spawned[2][2].env.OPENSKYDIVE_OWNER_PID, "4321,9876");
  await assert.rejects(w.launchHelper("C:\\missing.exe"), /could not launch C:\\missing\.exe: ENOENT/);
});

test("Windows: the port's listener comes from netstat; restart asks the app that hosts the service", async () => {
  const out = [
    "  Proto  Local Address          Foreign Address        State           PID",
    "  TCP    127.0.0.1:18790        127.0.0.1:50000        ESTABLISHED     11",
    "  TCP    127.0.0.1:18790        0.0.0.0:0              LISTENING       4242",
  ].join("\r\n");
  assert.equal(parseNetstat(out, 18790), 4242);
  assert.equal(parseNetstat(out, 1879), null);
  const REG = '\r\nHKEY_CURRENT_USER\\Software\\Classes\\openskydive\\shell\\open\\command\r\n    (Default)    REG_SZ    "C:\\Apps\\OpenSkydive\\OpenSkydive.exe" "%1"\r\n';
  let registered = true;
  const runSync = (cmd) => Buffer.from(cmd === "reg" ? (registered ? REG : "") : out);
  const spawned = [];
  const spawn = (exe, args, opts) => { spawned.push([exe, args, opts.detached]); const c = new EventEmitter(); c.unref = () => {}; queueMicrotask(() => c.emit("spawn")); return c; };
  const w = win({ runSync, spawn });
  assert.equal(w.listener(18790), 4242);
  assert.equal(appHandler(runSync), "C:\\Apps\\OpenSkydive\\OpenSkydive.exe");
  assert.equal(w.restartHost, "OpenSkydive.exe");
  const err = console.error;
  const said = [];
  console.error = (m) => said.push(m);
  // No service ever answers on the port in this test: restart asks, waits, and says so.
  try { assert.equal(await restart(18790, { os: w, waitMs: 300 }), 1); } finally { console.error = err; }
  assert.deepEqual(spawned[0], ["C:\\Apps\\OpenSkydive\\OpenSkydive.exe", ["openskydive://restart?port=18790"], true]);
  assert.match(said[0], /asked pid 4242 to stop.*is OpenSkydive\.exe running and hosting the service/);
  // Settings and the other app links go the same way; without the app installed they fail plainly.
  await w.openSettings();
  await w.openAppLink("openskydive://set?language=en");
  assert.deepEqual(spawned.slice(1).map((s) => s[1][0]), ["openskydive://settings", "openskydive://set?language=en"]);
  registered = false;
  await assert.rejects(w.openSettings(), /could not open OpenSkydive Settings: the OpenSkydive app for Windows is not installed/);
});

test("Windows: process start times are read once per pid", () => {
  let calls = 0;
  const w = win({ runSync: (cmd, args) => { calls++; assert.equal(cmd, "powershell.exe"); assert.match(args.at(-1), /Get-Process -Id 77 /); return Buffer.from("2026-12-16T01:02:03.0000000Z\r\n"); } });
  assert.equal(w.processStart(77), "2026-12-16T01:02:03.0000000Z");
  assert.equal(w.processStart(77), "2026-12-16T01:02:03.0000000Z");
  assert.equal(calls, 1);
  assert.equal(w.processStart(77, { fresh: true }), "2026-12-16T01:02:03.0000000Z");
  assert.equal(calls, 2);
  assert.equal(win({ runSync: () => { throw new Error("gone"); } }).processStart(5), null);
});

test("Windows app ids: AUMID as given, else the lower-case image name with .exe", () => {
  assert.equal(windowsAppId("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"), "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App");
  assert.equal(windowsAppId("notepad"), "notepad.exe");
  assert.equal(windowsAppId("CalculatorApp.exe"), "calculatorapp.exe");
  assert.equal(windowsAppId("C:\\Program Files\\App\\Tool.EXE"), "tool.exe");
  assert.throws(() => windowsAppId("a|b"), /neither an image name/);
});

test("Windows: background open is left to the helper; front opens through the shell", async () => {
  const ran = [];
  const w = win({ run: (cmd, args, _o, cb) => { ran.push([cmd, ...args]); cb(null); } });
  await w.openApp("notepad");
  assert.deepEqual(ran, []);
  await w.openApp("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", { front: true });
  await w.openApp("it's.exe", { front: true });
  await w.openApp("{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\cmd.exe", { front: true });
  assert.deepEqual(ran[0], ["explorer.exe", "shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"]);
  assert.deepEqual(ran[2], ["explorer.exe", "shell:AppsFolder\\{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\cmd.exe"], "a program in a known folder is no path");
  assert.equal(ran[1].at(-1), "Start-Process -FilePath 'it''s.exe'");
});

test("doctor: an interactive medium-integrity helper is ready; session 0 or elevated is called out", () => {
  const t = "executor[native, active]";
  assert.deepEqual(sessionLines(t, { interactive: true, session: 1, integrity: "medium" }),
    [`${t}  desktop session: interactive (session 1)`, `${t}  integrity: medium`]);
  const bad = sessionLines(t, { interactive: false, session: 0, integrity: "high" }).join("\n");
  assert.match(bad, /NOT READY: desktop session not interactive \(session 0\); start the helper from the signed-in desktop/);
  assert.match(bad, /integrity: high \(elevated; users run at medium/);
});

// The contract's AX sample (docs/windows-executor.md), with a title bar and a pane.
const CALC = [
  'Window: "Calculator", App: CalculatorApp.exe.',
  "0 window Calculator, ID: main",
  "\t1 title bar Calculator",
  "\t\t2 button 最小化, ID: Minimize",
  "\t\t3 button 关闭, ID: Close",
  "\t4 pane",
  "\t\t5 group Display is 0",
  "\t\t\t7 text Description: Display is 0, ID: CalculatorResults",
  "\t\t\t17 button Five, ID: num5Button, Secondary Actions: Invoke",
  "34 menu bar",
].join("\n");

test("Windows AX text: title bar and panes are chrome, controls are content; lines parse", () => {
  assert.equal(axIsThin(CALC), false);
  assert.equal(axIsThin(CALC.split("\n").slice(0, 5).concat("\t4 pane", "34 menu bar").join("\n")), true, "only window chrome");
  assert.deepEqual(parseAxLine("\t\t\t17 button Five, ID: num5Button, Secondary Actions: Invoke"), { id: "num5Button", text: "Five", label: "Five" });
  assert.deepEqual(parseAxLine("\t3 edit Text Editor, ID: RichEditBox"), { id: "RichEditBox", text: "Text Editor", label: "Text Editor" });
  assert.equal(parseAxLine("\t6 list item Recent").text, "Recent");
  assert.equal(parseAxLine("\t6 tab item Settings, ID: tab2").text, "Settings");
  assert.equal(parseAxLine("\t6 tree item Desktop").text, "Desktop");
  assert.equal(parseAxLine("\t6 custom Canvas").text, "Canvas");
  assert.equal(parseAxLine("\t6 hyperlink Learn more").text, "Learn more");
  assert.deepEqual(parseAxLine("\t5 check box Word wrap"), { id: undefined, text: "Word wrap", label: "Word wrap" });
  assert.deepEqual(parseAxLine("\t\t\t7 text Description: Display is 0, ID: CalculatorResults"), { id: "CalculatorResults", text: "Display is 0", label: "Display is 0" });
});

test("macOS: open_app tries an unknown bundle id once more by its last part as the app's name", async () => {
  const ran = [];
  const known = new Set(["-b com.apple.Numbers", "-a Numbers", "-a TextEdit"]);
  const run = (cmd, args, _o, cb) => { ran.push(args.join(" ")); cb(known.has(args.slice(-2).join(" ")) ? null : new Error("LSCopyApplicationURLsForBundleIdentifier() failed")); };
  assert.equal(await darwin.openApp("com.apple.Numbers", {}, run), "com.apple.Numbers");
  assert.equal(await darwin.openApp("com.apple.iWork.Numbers", {}, run), "Numbers");
  assert.equal(await darwin.openApp("TextEdit", { front: true }, run), "TextEdit");
  await assert.rejects(darwin.openApp("com.example.Nothing", {}, run), /^Error: open com\.example\.Nothing: LSCopyApplicationURLs/);
  assert.deepEqual(ran, ["-g -b com.apple.Numbers", "-g -b com.apple.iWork.Numbers", "-g -a Numbers", "-a TextEdit", "-g -b com.example.Nothing", "-g -a Nothing"]);
});

test("open_app with file hands the expanded local path to the app in the background", async () => {
  const ran = [];
  const run = (cmd, args, _o, cb) => { ran.push([cmd, ...args]); cb(null); };
  const yes = () => true;
  await darwin.openApp("Safari", { file: "~/Desktop/demo/page.html", exists: yes }, run);
  await darwin.openApp("com.apple.Safari", { file: "file:///tmp/my%20page.html", exists: yes }, run);
  assert.equal(ran[0][0], "open");
  assert.deepEqual(ran[0].slice(1, 4), ["-g", "-a", "Safari"]);
  assert.match(ran[0][4], /\/Desktop\/demo\/page\.html$/);
  assert.deepEqual(ran[1], ["open", "-g", "-b", "com.apple.Safari", "/tmp/my page.html"]);

  const winRan = [];
  const w = win({ home: "C:\\Users\\alex", run: (cmd, args, _o, cb) => { winRan.push([cmd, ...args]); cb(null); } });
  await w.openApp("msedge.exe", { file: "~/Desktop/page.html", exists: yes });
  assert.equal(winRan[0].at(-1), "Start-Process -FilePath 'msedge.exe' -ArgumentList 'C:\\Users\\alex\\Desktop\\page.html'");
});

test("open_app with a file not there yet waits for it, then says to observe the saving app", async () => {
  const ran = [];
  const run = (cmd, args, _o, cb) => { ran.push(args.at(-1)); cb(null); };
  let n = 0;
  await darwin.openApp("Safari", { file: "/tmp/late.html", exists: () => ++n > 2 }, run);
  assert.deepEqual(ran, ["/tmp/late.html"]);
  await assert.rejects(darwin.openApp("Safari", { file: "/tmp/never.html", exists: () => false, title: () => null }, run),
    /^Error: open Safari: \/tmp\/never\.html does not exist yet\. If an app was just saving it, observe that app/);
  assert.equal(ran.length, 1);
  // The document is open from another folder: said so, in words the missing-file check (agent/missing.js) does not take.
  await assert.rejects(darwin.openApp("TextEdit", { file: "~/Documents/steer-sb.txt", exists: () => false, title: (n) => (n === "steer-sb.txt" ? "steer-sb.txt" : null) }, run),
    /^Error: open TextEdit: \S+steer-sb\.txt is not there, but the app already has a window titled "steer-sb\.txt": that document is open/);
  assert.equal(ran.length, 1);
  await darwin.openApp("Safari", { file: "https://example.com/", exists: () => false }, run);
  assert.equal(ran.at(-1), "https://example.com/");
  const w = win32Platform({ home: "C:\\Users\\alex", run: (_c, _a, _o, cb) => cb(null) });
  await assert.rejects(w.openApp("notepad.exe", { file: "~/x.txt", exists: () => false }), /does not exist yet/);
});

test("Windows opens a web address as a single argument to the installed browser without waiting for it to exit", async () => {
  const url = "https://example.com/?q=one%20two&next='three'";
  for (const [name, path] of [["chrome", "Google\\Chrome"], ["msedge", "Microsoft\\Edge"]]) {
    const exe = "C:\\Program Files (x86)\\" + path + "\\Application\\" + name + ".exe";
    let released = false;
    const w = win({ env: { "ProgramFiles(x86)": "C:\\Program Files (x86)" }, installed: (p) => p === exe,
      run: () => assert.fail("unexpected PowerShell"), spawn: (file, args, opts) => {
        assert.equal(file, exe);
        assert.deepEqual(args, [url]);
        assert.ok(opts.detached && !opts.shell);
        const child = new EventEmitter();
        child.unref = () => { released = true; };
        queueMicrotask(() => child.emit("spawn"));
        return child;
      } });
    await w.openApp(name, { url });
    assert.ok(released);
    await assert.rejects(w.openApp(name, { url, signal: AbortSignal.abort() }), { name: "AbortError" });
  }
  const fallback = [];
  const w = win({ installed: () => false, run: (cmd, args, opts, cb) => { fallback.push(cmd); cb(null); } });
  await w.openApp("msedge", { url });
  assert.deepEqual(fallback, ["powershell.exe"]);
});

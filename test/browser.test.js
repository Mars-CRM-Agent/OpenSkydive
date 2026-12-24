// A browser the user does not name is their default browser, or the one browser that is open (#42).
import { test } from "node:test";
import assert from "node:assert/strict";
import { browserPlan, isGenericBrowser, macDefault, macRunning, systemProbe, whichBrowser, winImage, winProgId, winRunning } from "../src/agent/browser.js";
import { toPlan } from "../src/agent/tools.js";

const probe = (def, open, fallback = "Safari") => ({ fallback, defaultBrowser: async () => def, running: async () => open });

test("generic browser words, and named browsers that are not generic", () => {
  for (const w of ["browser", "the browser", "Default Browser", "web browser", "浏览器", "默认浏览器", "默认的浏览器", "瀏覽器", " 浏览器 "]) assert.ok(isGenericBrowser(w), w);
  for (const w of ["Brave Browser", "Arc Browser", "Google Chrome", "msedge.exe", "QQ浏览器", "360安全浏览器", "", null]) assert.ok(!isGenericBrowser(w), String(w));
});

test("macOS: the https handler is the default when it is a known browser; a link router is not", () => {
  const ls = (id) => JSON.stringify([{ LSHandlerURLScheme: "mailto", LSHandlerRoleAll: "com.apple.mail" }, { LSHandlerURLScheme: "https", LSHandlerRoleAll: id }]);
  assert.equal(macDefault(ls("com.google.chrome")), "Google Chrome");
  assert.equal(macDefault(ls("com.microsoft.edgemac")), "Microsoft Edge");
  assert.equal(macDefault(ls("fun.example.url-router")), null);
  assert.equal(macDefault(JSON.stringify([{ LSHandlerURLScheme: "mailto", LSHandlerRoleAll: "x" }])), "Safari");
  assert.equal(macDefault(""), null);
  assert.deepEqual(macRunning('  bundleID="com.apple.Safari"\n  bundleID=[ NULL ]\n  bundleID="com.google.Chrome"\n  bundleID="com.apple.finder"'), ["Safari", "Google Chrome"]);
});

test("Windows: UserChoice ProgId and its open command give the image name; tasklist gives the running ones", () => {
  const user = "\r\nHKEY_CURRENT_USER\\Software\\...\\https\\UserChoice\r\n    ProgId    REG_SZ    ChromeHTML\r\n";
  assert.equal(winProgId(user), "ChromeHTML");
  assert.equal(winProgId("ERROR: The system was unable to find the specified registry key or value."), null);
  assert.equal(winImage('\r\nHKEY_CLASSES_ROOT\\ChromeHTML\\shell\\open\\command\r\n    (Default)    REG_SZ    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --single-argument %1\r\n'), "chrome.exe");
  assert.equal(winImage("    (默认)    REG_EXPAND_SZ    C:\\Users\\u\\AppData\\Local\\360se6\\Application\\360SE.exe -- \"%1\""), "360se.exe");
  assert.equal(winImage("ERROR"), null);
  assert.deepEqual(winRunning('"System Idle Process","0"\r\n"chrome.exe","4120"\r\n"chrome.exe","4188"\r\n"explorer.exe","900"\r\n"QQBrowser.exe","77"'), ["chrome.exe", "qqbrowser.exe"]);
});

test("the probe asks the registry on Windows and LaunchServices on the Mac", async () => {
  const calls = [];
  const run = async (file, args) => {
    calls.push([file, ...args].join(" "));
    if (file === "reg" && args[1].includes("UserChoice")) return "    ProgId    REG_SZ    MSEdgeHTM";
    if (file === "reg") return '    (Default)    REG_SZ    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" --single-argument %1';
    return "";
  };
  assert.equal(await systemProbe("win32", run).defaultBrowser(), "msedge.exe");
  assert.match(calls[1], /HKCR\\MSEdgeHTM\\shell\\open\\command \/ve/);
  assert.equal(await systemProbe("darwin", async () => "").defaultBrowser(), null);
});

test("open: the default browser, else an open one, else the system's own", async () => {
  assert.deepEqual(await whichBrowser("open_app", probe("Google Chrome", ["Safari"])), { app: "Google Chrome" });
  assert.deepEqual(await whichBrowser("open_app", probe(null, ["Firefox"])), { app: "Firefox" });
  assert.deepEqual(await whichBrowser("open_app", probe(null, [], "msedge.exe")), { app: "msedge.exe" });
});

test("quit: the default when it is open, the only open browser otherwise, and a question when several are open", async () => {
  assert.deepEqual(await whichBrowser("quit_app", probe("chrome.exe", ["msedge.exe", "chrome.exe"])), { app: "chrome.exe" });
  assert.deepEqual(await whichBrowser("quit_app", probe("msedge.exe", ["chrome.exe"])), { app: "chrome.exe" });
  assert.deepEqual(await whichBrowser("quit_app", probe("Safari", [])), { app: "Safari" });
  const r = await whichBrowser("quit_app", probe("Safari", ["Google Chrome", "Firefox"]));
  assert.match(r.error, /several browsers are open \(Google Chrome, Firefox\)/);
});

test("browserPlan: a generic browser becomes the chosen one; named apps pass through untouched", async () => {
  const p = probe("Google Chrome", ["Google Chrome", "Safari"]);
  assert.deepEqual(await browserPlan("quit_app", { app: "浏览器" }, toPlan, p), { plan: { app: "Google Chrome", steps: [{ quit: true }], state: "none" } });
  assert.deepEqual(await browserPlan("open_app", { app: "browser", url: "example.com" }, toPlan, p), toPlan("open_app", { app: "Google Chrome", url: "example.com" }));
  const never = { defaultBrowser: () => assert.fail("not asked"), running: () => assert.fail("not asked") };
  assert.deepEqual(await browserPlan("quit_app", { app: "Safari" }, toPlan, never), toPlan("quit_app", { app: "Safari" }));
  assert.deepEqual(await browserPlan("quit_app", {}, toPlan, never), { error: "app is required" });
  assert.match((await browserPlan("quit_app", { app: "the browser" }, toPlan, probe(null, ["Safari", "Firefox"]))).error, /several browsers/);
});

test("opening a browser reads only the default: the running list (tasklist) is not read when a default is set", async () => {
  let listed = 0;
  const p = { fallback: "msedge.exe", defaultBrowser: async () => "chrome.exe", running: async () => { listed++; return ["msedge.exe"]; } };
  assert.deepEqual(await whichBrowser("open_app", p), { app: "chrome.exe" });
  assert.equal(listed, 0);
});

test("the running list is read only when it can change the answer: no default set, or a quit", async () => {
  const counted = (def, open) => { const p = { fallback: "msedge.exe", listed: 0, defaultBrowser: async () => def, running: async () => { p.listed++; return open; } }; return p; };
  const none = counted(null, ["firefox.exe"]);
  assert.deepEqual(await whichBrowser("observe", none), { app: "firefox.exe" });
  assert.equal(none.listed, 1);
  const quit = counted("chrome.exe", ["msedge.exe", "firefox.exe"]);
  assert.match((await whichBrowser("quit_app", quit)).error, /several browsers are open \(msedge.exe, firefox.exe\)/);
  assert.equal(quit.listed, 1);
});

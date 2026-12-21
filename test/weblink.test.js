// Opening a web address or search in a browser (src/agent/weblink.js) and the open_app tool's plan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { webTarget, searchUrl, landedTitle, awaitPage, openWeb, winImage, winTitles, movedTitles, isBrowser } from "../src/agent/weblink.js";
import { toPlan } from "../src/agent/tools.js";

test("search builds the browser's own search page, url keeps http(s) and adds https to a bare host", () => {
  assert.deepEqual(webTarget("Google Chrome", { search: "Pinterest" }), { url: "https://www.google.com/search?q=Pinterest", query: "Pinterest", host: "www.google.com" });
  assert.equal(searchUrl("Microsoft Edge", "猫 图片"), "https://www.bing.com/search?q=%E7%8C%AB%20%E5%9B%BE%E7%89%87");
  assert.deepEqual(webTarget("Safari", { url: "pinterest.com" }), { url: "https://pinterest.com/", host: "pinterest.com" });
  assert.deepEqual(webTarget("Safari", { url: "http://example.com/a?b=1", host: "example.com" }), { url: "http://example.com/a?b=1", host: "example.com" });
  assert.deepEqual(webTarget("Safari", { url: "localhost:8080" }), { url: "https://localhost:8080/", host: "localhost" });
  assert.equal(webTarget("Safari", {}), null);
});

test("words, scripts and two targets are refused before anything opens", () => {
  assert.match(webTarget("Safari", { url: "Pinterest" }).error, /pass words to look up as search/);
  assert.match(webTarget("Safari", { url: "cats and dogs" }).error, /search instead/);
  assert.match(webTarget("Safari", { url: "javascript:alert(1)" }).error, /only http and https/);
  assert.match(webTarget("Safari", { url: "file:///etc/hosts" }).error, /only http and https/);
  assert.match(webTarget("Safari", { url: "a.com", search: "a" }).error, /not both/);
  assert.match(toPlan("open_app", { app: "Safari", url: "a.com", file: "~/x.html" }).error, /not both/);
  assert.deepEqual(toPlan("open_app", { app: "Google Chrome", search: "Pinterest" }), { open: "Google Chrome", web: { url: "https://www.google.com/search?q=Pinterest", query: "Pinterest", host: "www.google.com" } });
  assert.deepEqual(toPlan("open_app", { app: "Notes" }), { open: "Notes" }, "plain open_app is unchanged");
});

test("a page counts when a new, non-blank title shows (with the query for a search)", () => {
  assert.equal(landedTitle(["新标签页 - Google Chrome"], ["Pinterest - Google 搜索 - Google Chrome"], { query: "Pinterest" }), "Pinterest - Google 搜索 - Google Chrome");
  assert.equal(landedTitle(["Example Domain - Google Chrome"], ["Example Domain - Google Chrome"], { query: "Pinterest" }), null, "nothing changed");
  assert.equal(landedTitle([], ["新标签页 - Google Chrome"], {}), null, "a blank new tab is not a page");
  assert.equal(landedTitle(["Pinterest"], ["Pinterest", "Pinterest"], {}), "Pinterest", "a second tab of a page already open counts");
  assert.equal(landedTitle(["A"], ["A", "Weather - Google Search"], { query: "météo à paris" }), "Weather - Google Search", "a results page the title cannot spell");
  assert.equal(landedTitle(["A"], ["A", "Some Page"], { query: "météo" }), null);
  // A site's page names the site, or the address bar shows it: an unrelated tab retitling is not it.
  assert.equal(landedTitle(["A"], ["A", "Pinterest"], { host: "www.pinterest.com" }), "Pinterest");
  assert.equal(landedTitle(["A"], ["A", "Inbox (3)"], { host: "www.pinterest.com" }), null);
  assert.equal(landedTitle(["A"], ["A", "百度一下，你就知道"], { host: "www.baidu.com", bar: "baidu.com" }), "百度一下，你就知道");
  // The same search already shown: no new title, but the address bar shows the search (voice run cf528b09).
  const same = ["Pinterest - Google 搜索"];
  assert.equal(landedTitle(same, same, { query: "Pinterest", host: "www.google.com", bar: "google.com/search?q=Pinterest" }), "Pinterest - Google 搜索");
  assert.equal(landedTitle(same, same, { query: "Pinterest", host: "www.google.com", bar: "google.com/search?q=cats" }), null);
  assert.equal(landedTitle([], ["google.com/search?q=Pinterest"], { query: "Pinterest", host: "www.google.com", bar: "google.com/search?q=Pinterest" }), null, "a tab titled with its address is still loading (voice run 4748199b)");
  assert.equal(landedTitle(same, same, { query: "Pinterest 壁纸", host: "www.google.com", bar: "google.com/search?q=Pinterest+%E5%A3%81%E7%BA%B8" }), null, "the title must still hold the query");
});

test("Windows: a second tab of a search the window already shows counts once a poll caught it loading (ROG run zh-after-2)", async () => {
  let t = 0;
  const shown = "新加坡天气 - Google 搜索 - Google Chrome";
  const seq = [[shown], ["www.google.com/search?q=%E6%96%B0 - Google Chrome"], [shown]];
  const ok = await awaitPage("Google Chrome", [shown], { query: "新加坡天气", host: "www.google.com", titles: async () => seq.shift() ?? [shown], now: () => t, sleep: async (ms) => { t += ms; } });
  assert.deepEqual(ok, { title: shown });
  t = 0;
  const still = await awaitPage("Google Chrome", [shown], { query: "新加坡天气", host: "www.google.com", timeoutMs: 1000, titles: async () => [shown], now: () => t, sleep: async (ms) => { t += ms; } });
  assert.equal(still.title, null, "nothing moved: not taken as opened");
  assert.equal(movedTitles(["A"], ["A", "Inbox (3)"], { query: "Pinterest", host: "www.google.com" }), false, "an unrelated tab retitling is not a sign");
});

test("awaitPage polls the titles until the page shows, or reports what the browser shows", async () => {
  let t = 0;
  const seq = [["A"], ["A"], ["A", "Pinterest - Google Search"]];
  const ok = await awaitPage("Chrome", ["A"], { query: "Pinterest", titles: async () => seq.shift() ?? ["A"], now: () => t, sleep: async (ms) => { t += ms; } });
  assert.deepEqual(ok, { title: "Pinterest - Google Search" });
  t = 0;
  const no = await awaitPage("Chrome", ["A"], { timeoutMs: 1000, titles: async () => ["A"], now: () => t, sleep: async (ms) => { t += ms; } });
  assert.deepEqual(no, { title: null, titles: ["A"] });
});

test("openWeb opens with the browser's image on Windows and says ok only once the page shows", async () => {
  const opened = [];
  let n = 0;
  const titles = async () => (n++ ? ["Pinterest - 搜索 - Microsoft Edge"] : ["新标签页 - Microsoft Edge"]);
  const said = await openWeb("Microsoft Edge", webTarget("Microsoft Edge", { search: "Pinterest" }), { os: "win32", titles, open: async (a, o) => opened.push([a, o.url]) });
  assert.deepEqual(opened, [["msedge", "https://www.bing.com/search?q=Pinterest"]]);
  assert.match(said, /^ok: Microsoft Edge opened the search for "Pinterest" .*"Pinterest - 搜索 - Microsoft Edge"/);
  const failed = await openWeb("Safari", { url: "https://example.com/", host: "example.com" }, { os: "darwin", titles: async () => ["Start Page"], open: async () => {}, timeoutMs: 0 });
  assert.match(failed, /^error: Safari was asked to open https:\/\/example.com\/, but no page for it appeared \(its windows show "Start Page"\)/);
});

test("browser names and Windows images", () => {
  for (const b of ["Google Chrome", "Safari", "com.google.Chrome", "Microsoft Edge", "msedge", "谷歌浏览器"]) assert.ok(isBrowser(b), b);
  for (const a of ["Calculator", "Notes", "WeChat"]) assert.ok(!isBrowser(a), a);
  assert.equal(winImage("Microsoft Edge"), "msedge");
  assert.equal(winImage("Google Chrome"), "chrome");
  assert.equal(winImage("chrome.exe"), "chrome");
});

test("Windows titles are read as UTF-8 from the browser's image (a Chinese system writes PowerShell output in GBK)", async () => {
  let seen;
  const run = (cmd, args, opts, cb) => { seen = { cmd, script: args.at(-1) }; cb(null, "Pinterest - 搜索 - Microsoft Edge\r\n\r\n"); };
  assert.deepEqual(await winTitles("Microsoft Edge", run), ["Pinterest - 搜索 - Microsoft Edge"]);
  assert.equal(seen.cmd, "powershell.exe");
  assert.match(seen.script, /^\[Console\]::OutputEncoding = \[Text\.Encoding\]::UTF8; Get-Process -Name 'msedge'/);
});

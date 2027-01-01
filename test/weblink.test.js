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
  // A matching address and title may both predate this request.
  const same = ["Pinterest - Google 搜索"];
  assert.equal(landedTitle(same, same, { query: "Pinterest", host: "www.google.com", bar: "google.com/search?q=Pinterest" }), null);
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

const site = webTarget("Chrome", { url: "www.pinduoduo.com" });
const cn = "拼多多 新电商开创者";
function chrome(title, bar, tabs = [title]) {
  return ['Window: "' + title + ' - Google Chrome", App: chrome.exe.',
    ...tabs.map((t, i) => "\t" + i + " tab item " + t + ", Secondary Actions: Select"),
    "\t10 edit 地址和搜索栏, ID: addressEditBox, Value: " + bar + ", Secondary Actions: Show Menu"].join("\n");
}
async function attempt(states, { app = "Google Chrome", os = "win32", target = site } = {}) {
  const x = { ax: async () => states.length > 1 ? states.shift() : states[0] };
  return openWeb(app, target, { x, os, background: async () => null, open: async () => {},
    titles: async () => ["Old window"], timeoutMs: 0 });
}

test("the Windows address bar verifies localized pages and a fresh tab with the same title", async () => {
  const first = chrome(cn, "pinduoduo.com");
  assert.match(await attempt([chrome("Start", "example.com"), first]), /^ok: .*拼多多/);
  assert.match(await attempt([first, first]), /^error:/);
  assert.match(await attempt([first, chrome(cn, "pinduoduo.com", [cn, cn])]), /^ok:/);
  assert.match(await attempt([first, chrome(cn, "pinduoduo.com", [cn, "Inbox"])]), /^error:/);
  assert.match(await attempt([first, first + "\n\t11 document\n\t\t12 tab item " + cn]), /^error:/);
  assert.match(await attempt([chrome(cn, "example.com"), first]), /^ok:/);
});

test("a readable address must identify the requested site, path and query", async () => {
  for (const wrong of ["pinduoduo.com.invalid", "other.test/www.pinduoduo.com", "pinduoduo.com@other.test", "other.test?q=pinduoduo.com"]) {
    assert.match(await attempt([chrome("Start", "example.com"), chrome("Pinduoduo", wrong)]), /^error:/);
  }
  const target = webTarget("Chrome", { url: "https://example.com/docs?q=cat" });
  for (const wrong of ["example.com/other?q=cat", "example.com/docs?q=dog", "example.com:8080/docs?q=cat"]) {
    assert.match(await attempt([chrome("Start", "example.com"), chrome("Example", wrong)], { target }), /^error:/);
  }
  assert.equal(landedTitle([], ["Cats - Google Search"], { host: "google.com", query: "Cats", bar: "google.com/search?q=%XX" }), null);
});

test("no success from a blank, a browser error or a loading title even with the correct address", async () => {
  for (const title of ["新标签页", "pinduoduo.com", "https://www.pinduoduo.com/", "Privacy error", "无法访问此网站"]) {
    assert.match(await attempt([chrome("Start", "example.com"), chrome(title, "pinduoduo.com")]), /^error:/);
  }
  const old = "Pinduoduo - Google Chrome";
  assert.equal(movedTitles([old], [old, "New Tab - Google Chrome"], site), false);
  assert.equal(movedTitles([old], ["other.test - Google Chrome"], site), false);
  assert.equal(movedTitles([old, "Inbox"], [old, "www.pinduoduo.com - Google Chrome"], site), false);
});

test("Safari needs evidence of a new navigation even at an unchanged address", async () => {
  const safari = 'Window: "' + cn + '", App: Safari.\n\t1 text field Description: smart search field, Value: pinduoduo.com';
  const opts = { app: "Safari", os: "darwin" };
  assert.match(await attempt([safari, safari], opts), /^error:/);
  const prior = { title: cn, bar: "pinduoduo.com", tabs: 1, busy: false };
  let calls = 0;
  const page = await awaitPage("Safari", [cn], { ...site, prior, sleep: async () => {},
    read: async () => ({ ...prior, busy: ++calls === 1 }) });
  assert.equal(page.title, cn);
  assert.equal(calls, 2);
});

test("a failed background tab does not report success or open a second copy", async () => {
  const result = await openWeb("Chrome", site, { background: async () => ({ title: null, url: "about:blank" }),
    open: () => assert.fail("already created a tab") });
  assert.match(result, /^error:/);
});

test("the Windows main document wins over the address bar, nested frames and error pages", async () => {
  const start = chrome("Start", "example.com");
  const doc = (url) => "\n\t24 document " + cn + ", ID: RootWebArea, Value: " + url + ", Secondary Actions: Scroll";
  assert.match(await attempt([start, chrome(cn, "example.com") + doc(site.url)]), /^ok:/);
  assert.match(await attempt([start, chrome(cn, site.host) + doc("chrome-error://chromewebdata/")]), /^error:/);
  assert.match(await attempt([start, chrome(cn, site.host) + doc("https://example.com/") + doc(site.url)]), /^error:/);
  assert.equal(landedTitle([], ["新标签页 - 个人 - Microsoft\u200b Edge"], { ...site, bar: site.host }), null);
});

test("Windows takes its baseline from the native helper without launching the browser or polling PowerShell", async () => {
  let opened = false;
  const x = {
    op: async (name, args) => {
      assert.equal(name, "pid");
      assert.equal(args.app, "chrome.exe");
      return { pid: 0 };
    },
    ax: async () => { assert.ok(opened); return chrome(cn, site.host); },
  };
  const result = await openWeb("Chrome", site, { os: "win32", x, timeoutMs: 0, background: async () => null,
    open: async () => { opened = true; }, titles: async () => assert.fail("PowerShell") });
  assert.match(result, /^ok:/);
});

test("a title in a different window neither confirms nor hides the requested navigation", async () => {
  const old = cn + " - Google Chrome";
  const prior = { id: 1, title: "Inbox", bar: "example.com", windows: [{ window: 1, title: "Inbox" }, { window: 2, title: old }] };
  const result = (id) => awaitPage("Chrome", ["Inbox", old], { ...site, prior, timeoutMs: 0,
    read: async () => ({ id, title: old, bar: site.host }) });
  assert.equal((await result(2)).title, null);
  assert.equal((await result(1)).title, old);
  assert.equal((await result(3)).title, old);
});

test("localized loading titles and Edge tab counters cannot confirm navigation", async () => {
  const edge = (name, n) => name + " 和另外 " + n + " 个页面 - 个人 - Microsoft\u200b Edge";
  for (const title of ["无标题 - Google Chrome", edge("无标题", 1), edge("127.0.0.1", 4), "無標題 - Google Chrome"]) {
    assert.equal(landedTitle([], [title], { ...site, bar: site.host }), null);
  }
  assert.equal(landedTitle([edge(cn, 1)], [edge(cn, 2)], { ...site, bar: site.host }), null);
  assert.match(await attempt([chrome("无标题", site.host), chrome(cn, site.host)]), /^error:/);
});

test("Edge can list old tab documents before the toolbar and the active page after it", async () => {
  const app = "msedge.exe";
  const search = webTarget(app, { search: "Shopee Seller Centre" });
  const doc = (url) => "\t1 document Page, ID: RootWebArea, Value: " + url + ", Secondary Actions: Scroll";
  const edge = (name, target, stale, active = target, n = 1) => [
    'Window: "' + name + ' 和另外 ' + n + ' 个页面 - Personal - Microsoft\u200b Edge", App: msedge.exe.',
    doc(stale), "\t\t2 edit Address bar, Value: https://nested.invalid/", "\t\t" + doc(stale),
    "\t3 pane " + name, "\t\t4 edit 地址和搜索栏, ID: view_1017, Value: " + target,
    "\t\t\t" + doc(active), "\t\t\t\t" + doc(stale),
    ...Array.from({ length: n }, (_, i) => "\t" + (10 + i) + " tab item " + name),
  ].join("\n");
  const before = edge("Start", "https://example.com/", search.url);
  const page = edge(cn, site.url, search.url);
  const results = edge("Shopee Seller Centre - 搜索", search.url, site.url);
  assert.match(await attempt([before, page], { app }), /^ok:/);
  assert.match(await attempt([page, results], { app, target: search }), /^ok:/);
  assert.match(await attempt([page, page], { app }), /^error:/);
  const loading = edge(cn, "https://example.com/", site.url).split("\n").slice(0, 6).join("\n");
  assert.match(await attempt([before, loading], { app }), /^error:/);
  assert.match(await attempt([page, edge(cn, site.url, search.url, site.url, 2)], { app }), /^ok:/);
  for (const active of ["https://example.com/", "chrome-error://chromewebdata/"]) {
    assert.match(await attempt([before, edge(cn, site.url, site.url, active)], { app }), /^error:/);
  }
});

test("Google's temporary search title does not confirm a page that redirects to a challenge", () => {
  const target = webTarget("Chrome", { search: "example" });
  assert.equal(landedTitle([], ["Google Search - Google Chrome"], { ...target, bar: target.url }), null);
  assert.equal(landedTitle([], ["Google Search - Google Chrome"], { ...target, bar: "google.com/sorry/index" }), null);
  assert.ok(landedTitle([], ["Example - Google Search - Google Chrome"], { ...target, bar: target.url }));
});

test("stopping before launch, during a read, or during a poll cannot open another tab", async () => {
  for (const phase of ["queued", "background", "before", "read", "sleep"]) {
    const ctl = new AbortController();
    const stop = () => ctl.abort(new Error("stopped"));
    let opened = 0, reads = 0;
    if (phase === "queued") stop();
    const result = openWeb("Edge", site, {
      signal: ctl.signal, os: "win32", timeoutMs: 1000,
      background: async () => { if (phase === "background") stop(); return null; },
      titles: async () => { if (phase === "before") stop(); return ["Start"]; },
      open: async (_, opts) => { assert.equal(opts.signal, ctl.signal); opened++; },
      x: { ax: async () => {
        if (opened) {
          reads++;
          if (phase === "read") stop();
          // Queue cancellation ahead of the poll timer, even when a busy worker
          // reaches the timers phase before its next setImmediate callback.
          if (phase === "sleep") setTimeout(stop, 0);
        }
        return chrome("Start", "example.com");
      } },
    });
    await assert.rejects(result, (e) => e === ctl.signal.reason || e.cause === ctl.signal.reason);
    assert.equal(opened, Number(phase === "read" || phase === "sleep"), phase);
    assert.equal(reads, opened);
  }
});

test("Windows handles a clipped Edge tab strip and repeated Chrome pages and still rejects a no-op", async () => {
  for (const [app, url, title] of [["msedge", "pinduoduo.com", cn], ["chrome", "termius.com", "Termius - Modern SSH Client"]]) {
    const target = webTarget(app, { url });
    const check = async (add) => {
      let count = 74;
      const x = { winRows: {}, ax: () => assert.fail("full page read"), op: async (op, args) => {
        if (op === "pid") return { pid: 12 };
        assert.ok(op === "window" || op === "ax");
        assert.equal(args.app, app + ".exe");
        const name = app === "msedge" ? title + " 和另外 " + (count - 1) + " 个页面 - Personal - Microsoft\u200b Edge" : title + " - Google Chrome";
        const tabs = Array.from({ length: app === "msedge" ? 67 : count }, (_, i) => "\t" + (4 + i) + " tab item " + (i === count - 1 ? "(selected) " : "") + (i < 67 ? "Start" : title));
        const text = ['Window: "' + name + '", App: ' + args.app, "\t1 edit Address bar, Value: " + url,
          "\t2 document " + title + ", ID: RootWebArea, Value: " + target.url, ...tabs].join("\n");
        return { text, bound: { window: 5 }, windows: [{ window: 5, title: name }] };
      } };
      return openWeb(app, target, { x, os: "win32", timeoutMs: 0, background: async () => null,
        open: async () => { if (add) count++; }, titles: () => assert.fail("shell") });
    };
    assert.match(await check(true), /^ok:/);
    assert.match(await check(false), /^error:/);
  }
});

test("Edge requires the requested address and ignores a stale error before a new tab opens", async () => {
  const edge = (n) => cn + " and " + n + " more pages - Personal - Microsoft Edge";
  const prior = { id: 11, title: edge(70), windows: [{ window: 11, title: edge(70) }] };
  const result = (...steps) => awaitPage("msedge", [prior.title], { ...site, prior, sleep: async () => {},
    now: () => steps.length ? 0 : 1, timeoutMs: 1, read: async () => ({ id: 11, ...steps.shift() }) });
  const error = { title: edge(70), bar: "chrome-error://chromewebdata/" };
  assert.equal((await result(error, { title: edge(71), bar: site.host })).title, edge(71));
  assert.equal((await result({ title: edge(71), bar: "other.test" })).title, null);
  assert.equal((await result({ ...error, title: edge(71) })).title, null);
  assert.equal((await result({ title: edge(70), bar: site.host })).title, null);
});

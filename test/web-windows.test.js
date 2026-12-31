import { test } from "node:test";
import assert from "node:assert/strict";
import { openWeb, webTarget } from "../src/agent/weblink.js";

const title = "Termius - Modern SSH Client - Google Chrome";
const target = webTarget("chrome", { url: "termius.com" });
const inbox = { window: 5, pid: 12, title: "Inbox - Google Chrome" };
const old = { window: 7, pid: 14, title };
const page = (w, url, windows, tabCount) => ({
  text: ['Window: "' + w.title + '", App: chrome.exe.', "\t0 tab item Inbox", "\t1 edit Address bar, Value: " + url,
    "\t2 document Page, ID: RootWebArea, Value: " + url].join("\n"),
  bound: w, windows, tabCount,
});

async function verify(before, after, other) {
  let launched = false;
  const x = { winRows: {}, ax: () => assert.fail("unexpected full dump"), op: async (op, args) => {
    if (op === "pid") return { pid: 12 };
    assert.equal(op, "ax");
    assert.ok(args.web);
    return args.bind ? other(args.bind) : launched ? after : before;
  } };
  return openWeb("chrome", target, { x, os: "win32", timeoutMs: 0, background: async () => null,
    open: async () => { launched = true; }, titles: () => assert.fail("unexpected title fallback") });
}

test("Chrome can add a tab past the visible strip with an identical title and address", async () => {
  const tab = (n, url = target.url) => page(old, url, [old], n);
  assert.match(await verify(tab(40), tab(41)), /^ok:/);
  assert.match(await verify(tab(40), tab(40)), /^error:/);
  assert.match(await verify(tab(40), tab(41, "https://another.test/")), /^error:/);
  assert.match(await verify(tab(40), tab(41, "chrome-error://chromewebdata/")), /^error:/);
  assert.match(await verify(tab(null), tab(41)), /^error:/);
});

test("a link may land in another window, but an existing match or an unrelated page is insufficient", async () => {
  const start = page(inbox, "https://example.com/", [inbox]);
  const end = page(inbox, "https://example.com/", [inbox, old]);
  const secondary = (url) => (binding) => {
    assert.deepEqual(binding, { window: old.window, pid: old.pid });
    return page(old, url, end.windows);
  };
  assert.match(await verify(start, end, secondary(target.url)), /^ok:/);
  assert.match(await verify(start, end, secondary("https://another.test/")), /^error:/);
  assert.match(await verify(end, end, secondary(target.url)), /^error:/);
});

test("a duplicate Chrome tab in a secondary window needs growth in that same window", async () => {
  const main = page(inbox, "https://example.com/", [inbox, old]);
  const check = (after, url = target.url) => {
    let first = true;
    return verify(main, main, () => {
      if (!first) return page(old, url, main.windows, after);
      first = false;
      return page(old, target.url, main.windows, 43);
    });
  };
  assert.match(await check(44), /^ok:/);
  assert.match(await check(43), /^error:/);
  assert.match(await check(44, "https://another.test/"), /^error:/);
});

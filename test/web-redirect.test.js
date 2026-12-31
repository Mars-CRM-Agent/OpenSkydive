import assert from "node:assert/strict";
import { test } from "node:test";
import { awaitPage, openWeb, pageLoaded, pageShown, webTarget } from "../src/agent/weblink.js";

const site = webTarget("Safari", { url: "https://www.example.com" });
const page = (title, bar) => 'Window: "' + title + '", App: Safari.\n\t1 text field Smart Search field, Value: ' + bar;
const old = { title: "Old", bar: "other.test", id: 1, total: 2 };
const fresh = { title: "Shop", bar: "https://en.example.com/", id: 1, total: 3, selected: 2, slot: 2 };
const loading = { ...fresh, title: "Untitled", bar: site.url };
const result = async (prior, ...steps) => {
  let i = 0;
  return (await awaitPage("Safari", [prior.title], { ...site, prior, now: () => i, sleep: async () => {},
    timeoutMs: steps.length, read: async () => steps[i++], titles: async () => [] })).title;
};

test("a localized site may load before the first read, including a duplicate in a fresh tab", async () => {
  assert.equal(await result(old, fresh), fresh.title);
  assert.equal(await result(fresh, { ...fresh, total: 4, selected: 3 }), fresh.title);
  assert.equal(await result(fresh, fresh), null);
  assert.equal(await result(old, { ...fresh, selected: 1 }), null);
  assert.equal(await result({ ...old, windows: [{ window: 1, title: old.title }, { window: 2, title: fresh.title }] },
    { ...fresh, id: 2 }), null);
});

test("a destination with a misleading hostname, different port, path or search is insufficient", async () => {
  for (const bar of ["en.example.com.invalid", "notexample.com", "example.com@other.test", "other.test/en.example.com",
    "https://other.test@en.example.com/", "en.example.com:8080", "http://en.example.com/", "chrome-error://chromewebdata/"]) {
    assert.equal(await result(old, { ...fresh, bar }), null, bar);
    assert.equal(pageShown(page("Welcome", bar), site), false, bar);
  }
  const want = webTarget("Chrome", { url: "https://www.shop.com.cn/account?k=2" });
  for (const bar of ["m.shop.com.cn/other?k=2", "m.shop.com.cn/account?k=3", "unrelated.com.cn/account?k=2"])
    assert.equal(pageShown(page("Shop", bar), want), false, bar);
  assert.equal(pageShown(page("Shop", "m.shop.com.cn/account?k=2"), want), true);
  assert.equal(pageShown(page("Google Search", "en.google.com/search?q=cat"), webTarget("Chrome", { search: "cat" })), false);
});

test("another origin needs an observed load in the same new tab", async () => {
  const final = { ...fresh, bar: "https://another.test/path" };
  assert.equal(await result(old, final), null);
  assert.equal(await result(old, loading, final), final.title);
  for (const mismatch of [{ id: 2 }, { slot: 0 }, { total: 4 }, { bar: "http://another.test" }, { bar: "chrome-error://chromewebdata/" }])
    assert.equal(await result(old, loading, { ...final, ...mismatch }), null);
  assert.equal(await result(old, loading, null, final), null);
});

test("browser errors and a previous page title while the address changes cannot confirm an open", async () => {
  for (const title of ["Failed to open page", "Network error", "example.com - Network error - Google Chrome"]) {
    assert.equal(pageLoaded(page(title, site.url)), false);
    assert.equal(pageShown(page(title, site.url), site), false);
    assert.equal(await result(old, { ...fresh, bar: site.url, title }), null);
    const reply = await openWeb("Chrome", site, { background: async () => ({ title, url: site.url }) });
    assert.match(reply, /^error:/);
  }
  assert.equal(await result(old, { ...old, bar: site.url, busy: true }), null);
  assert.equal(pageLoaded(page("How to diagnose a network error", site.url)), true);
});

test("an empty system title list on a Mac does not turn an old tab into a successful launch", async () => {
  const state = page("Shop", site.url);
  for (const os of ["darwin", "win32"]) {
    const x = { op: async () => ({ pid: 17 }), ax: async () => state };
    const out = await openWeb("Chrome", site, { os, x, timeoutMs: 0, open: async () => {},
      titles: async () => [], background: async () => null });
    assert.match(out, /^error:/);
  }
});

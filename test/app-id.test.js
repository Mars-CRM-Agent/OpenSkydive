import { test } from "node:test";
import assert from "node:assert/strict";
import { clearBundleIdCache, isBundleId, resolveApp, resolveBundleId } from "../src/executor/app-id.js";
import { bringUp, restore, stillUp } from "../src/executor/pen.js";

test("isBundleId recognizes reverse-DNS bundle ids and excludes .app names", () => {
  assert.equal(isBundleId("com.apple.Notes"), true);
  assert.equal(isBundleId("fun.brezza.openskydive.app"), false); // ends with .app
  assert.equal(isBundleId("Notes"), false);
  assert.equal(isBundleId("Notes.app"), false);
  assert.equal(isBundleId("备忘录"), false);
});

test("resolveBundleId short-circuits bundle ids, caches positive hits, and falls back when unresolved", async () => {
  clearBundleIdCache();
  let probes = 0;
  const probe = async (q) => { probes++; return q === "Notes" ? "com.apple.Notes" : ""; };
  assert.equal(await resolveBundleId("com.apple.Notes", { probe }), "com.apple.Notes");
  assert.equal(probes, 0, "bundle id does not spawn JXA");
  assert.equal(await resolveBundleId("Notes", { probe, useCache: true }), "com.apple.Notes");
  assert.equal(await resolveBundleId("notes", { probe, useCache: true }), "com.apple.Notes");
  assert.equal(probes, 1, "case-insensitive cache hit");
  assert.equal(await resolveApp("UnknownApp", { probe }), "UnknownApp");
});

test("bringUp, stillUp, and restore match localized frontmost apps by resolved bundle id", async () => {
  const frame = { x: 100, y: 100, width: 900, height: 700, top: true, pid: 77, id: 501 };
  const localizedFront = { pid: 77, bundle: "com.apple.Notes", name: "备忘录" };
  const log = [];
  const resolve = async (a) => (a === "Notes" || a === "备忘录" ? "com.apple.Notes" : a);
  const run = async (mode, arg1, arg2) => {
    log.push([mode, arg1, arg2].filter((v) => v !== undefined));
    if (mode === "wait") return arg1.toLowerCase() === localizedFront.bundle.toLowerCase() ? "true" : "false";
    if (mode === "front") return JSON.stringify(localizedFront);
    return "ok";
  };
  const launch = async (target) => { log.push(["open", target]); };
  const frameOf = async (target, id) => { log.push(["frame", target, id]); return frame; };

  const got = await bringUp("Notes", 501, { run, launch, resolve, frameOf, after: 0 });
  assert.deepEqual(got, frame);
  assert.equal(await stillUp("Notes", frame, 501, { run, resolve, frameOf }), true);
  assert.equal(log.some(([m, a]) => m === "lift" && a === "com.apple.Notes"), true);
  assert.equal(log.some(([m, a]) => m === "open" && a === "com.apple.Notes"), true);
  assert.equal(log.some(([m, a]) => m === "wait" && a === "com.apple.Notes"), true);

  // restore() also resolves a localized name if bundle was absent
  const restoreLog = [];
  await restore({ pid: 77, bundle: "", name: "备忘录" }, {
    resolve,
    run: async (mode, arg1) => { restoreLog.push([mode, arg1]); return mode === "wait" && arg1 === "com.apple.Notes" ? "true" : "ok"; },
    launch: async (t) => { restoreLog.push(["open", t]); },
  });
  assert.deepEqual(restoreLog, [["raise", "77"], ["wait", "com.apple.Notes"]]);
});

test("macOS live resolveBundleId finds Notes", { skip: process.platform !== "darwin" }, async () => {
  clearBundleIdCache();
  assert.equal(await resolveBundleId("Notes"), "com.apple.Notes");
  assert.equal(await resolveBundleId("/System/Applications/Notes.app"), "com.apple.Notes");
});

test("macOS live resolveBundleId finds a running app by its name in another language", { skip: process.platform !== "darwin" }, async () => {
  clearBundleIdCache();
  // Finder always runs; "访达" is its Simplified Chinese name whatever the system language is
  // (on an English macOS it comes from its localized InfoPlist table, issue #210).
  assert.equal(await resolveBundleId("访达"), "com.apple.finder");
  assert.equal(await resolveBundleId("不存在的应用"), null);
});

test("bringUp lifts once more when the first activation is refused, and says what to change when both are", async () => {
  const frame = { x: 0, y: 0, width: 900, height: 700, top: true, pid: 9, id: 0 };
  const deps = (waits, log) => ({
    resolve: async (a) => a, launch: async () => {}, after: 0, frameOf: async () => frame,
    run: async (mode) => { log.push(mode); return mode === "wait" ? String(waits.shift()) : "ok"; },
  });
  const log = [];
  assert.deepEqual(await bringUp("com.tencent.xinWeChat", 0, deps([false, true], log)), frame);
  assert.deepEqual(log, ["lift", "wait", "lift", "wait"]);
  await assert.rejects(bringUp("com.tencent.xinWeChat", 0, deps([false, false], [])),
    /did not come to the front; close OpenSkydive's Settings/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILD_PEAK_GIB, MIN_FREE_COMMIT_GIB, memoryScript, readMemory, waitForCommit } from "../src/release/win-memory.js";

const mem = (commit_gib, top = [{ name: "vmmemWSL", pid: 34404, commit_gib: 38.8 }]) => ({ commit_gib, phys_gib: 1.2, top });

/** A fake clock: sleep advances it, so a 30-minute wait runs at once. */
function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms) => { t += ms; } };
}

test("the memory script reports free commit, free physical memory and the top committers as JSON", () => {
  const s = memoryScript();
  assert.match(s, /FreeVirtualMemory \/ 1MB/);
  assert.match(s, /FreePhysicalMemory \/ 1MB/);
  assert.match(s, /Sort-Object PagedMemorySize64 -Descending \| Select-Object -First 3/);
  assert.match(s, /ConvertTo-Json -Compress/);
});

test("a memory report parses with one or several top processes", () => {
  const one = readMemory('\uFEFF{"commit_gib":26.4,"phys_gib":1.2,"top":{"name":"python","pid":7,"commit_gib":35.5}}\r\n');
  assert.equal(one.commit_gib, 26.4);
  assert.deepEqual(one.top, [{ name: "python", pid: 7, commit_gib: 35.5 }]);
  assert.equal(readMemory('{"commit_gib":30,"phys_gib":9,"top":[]}').top.length, 0);
  assert.throws(() => readMemory("Get-CimInstance : access denied"));
  assert.throws(() => readMemory('{"phys_gib":9}'), /unreadable/);
});

test("the threshold covers the measured build peak with room to spare", () => {
  assert.ok(MIN_FREE_COMMIT_GIB >= BUILD_PEAK_GIB * 3);
});

test("the build starts at once when free commit is already enough", async () => {
  const c = clock();
  let reads = 0;
  const m = await waitForCommit({ read: () => (reads++, mem(MIN_FREE_COMMIT_GIB)), ...c });
  assert.equal(m.commit_gib, 20);
  assert.equal(reads, 1);
  assert.equal(c.now(), 0);
});

test("the check reads again every 60 s until free commit is enough", async () => {
  const c = clock();
  const seen = [12, 16, null, 21];
  const logs = [];
  const m = await waitForCommit({
    read: () => { const v = seen.shift(); if (v === null) throw new Error("ssh dropped"); return mem(v); },
    log: (l) => logs.push(l), ...c,
  });
  assert.equal(m.commit_gib, 21);
  assert.equal(c.now(), 3 * 60_000);
  assert.ok(logs.some((l) => /memory read failed: ssh dropped/.test(l)));
  assert.match(logs[0], /waiting for 20 GiB free commit \(12 GiB free commit/);
});

test("after 30 min the check fails with the numbers and the processes holding the most commit", async () => {
  const c = clock();
  let reads = 0;
  await assert.rejects(
    waitForCommit({ read: () => (reads++, mem(17.2)), ...c }),
    /under 20 GiB free commit after 30 min: 17\.2 GiB free commit, 1\.2 GiB free physical; most commit: vmmemWSL \(pid 34404\) 38\.8 GiB/,
  );
  assert.equal(reads, 31); // t = 0, 1, ... 30 min
  assert.ok(c.now() <= 30 * 60_000);
});

test("a host that never answers fails with that reason", async () => {
  await assert.rejects(
    waitForCommit({ read: () => { throw new Error("timeout"); }, wait: 120_000, ...clock() }),
    /after 2 min: memory could not be read/,
  );
});

import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkLease, extractLeaseToken, formatLeaseTokens, parseLeaseTokens } from "../src/hostq.js";

test("parseLeaseTokens and formatLeaseTokens round-trip sorted", () => {
  const m = parseLeaseTokens("win-desktop=tok2; mac-desktop=tok1");
  assert.equal(m.get("mac-desktop"), "tok1");
  assert.equal(m.get("win-desktop"), "tok2");
  assert.equal(formatLeaseTokens(m), "mac-desktop=tok1;win-desktop=tok2");
});

test("extractLeaseToken prefers X-Hostq-Lease header over env", () => {
  const prev = process.env.HOSTQ_LEASE_TOKENS;
  process.env.HOSTQ_LEASE_TOKENS = "mac-desktop=env-tok";
  try {
    assert.equal(extractLeaseToken({ headers: { "x-hostq-lease": "hdr-tok" } }), "hdr-tok");
    assert.equal(extractLeaseToken({ headers: {} }), "env-tok");
  } finally {
    if (prev === undefined) delete process.env.HOSTQ_LEASE_TOKENS;
    else process.env.HOSTQ_LEASE_TOKENS = prev;
  }
});

test("checkLease parses fake hostq check response when OPENSKYDIVE_HOSTQ_BIN is set", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-hostq-test-"));
  const fakeBin = join(dir, "hostq");
  writeFileSync(fakeBin, `#!/bin/sh\necho '{"lane":"mac-desktop","valid":false,"busy":true,"holders":[{"pid":12345,"label":"recording"}]}'\nexit 1\n`);
  chmodSync(fakeBin, 0o755);
  const prevBin = process.env.OPENSKYDIVE_HOSTQ_BIN;
  const prevOff = process.env.OPENSKYDIVE_HOSTQ;
  const prevDir = process.env.OPENSKYDIVE_QUEUE_DIR;
  process.env.OPENSKYDIVE_HOSTQ_BIN = fakeBin;
  delete process.env.OPENSKYDIVE_HOSTQ;
  delete process.env.OPENSKYDIVE_QUEUE_DIR;
  try {
    const res = await checkLease("mac-desktop", null);
    assert.equal(res.enabled, true);
    assert.equal(res.valid, false);
    assert.equal(res.busy, true);
    assert.equal(res.holders[0].pid, 12345);
  } finally {
    if (prevBin === undefined) delete process.env.OPENSKYDIVE_HOSTQ_BIN; else process.env.OPENSKYDIVE_HOSTQ_BIN = prevBin;
    if (prevOff === undefined) delete process.env.OPENSKYDIVE_HOSTQ; else process.env.OPENSKYDIVE_HOSTQ = prevOff;
    if (prevDir === undefined) delete process.env.OPENSKYDIVE_QUEUE_DIR; else process.env.OPENSKYDIVE_QUEUE_DIR = prevDir;
    rmSync(dir, { recursive: true, force: true });
  }
});

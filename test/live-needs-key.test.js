// A live video service with no key is marked for the menus (issue #246); one with a key, or Mars-Live, is not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deciderInfo } from "../src/agent/decider.js";
import { LIVE_PROVIDER } from "../src/account/index.js";

const runs = (providers) => ({
  rt: { cfg: { providers } }, plannerName: () => "",
  channel: { delegates: () => false, bridgesInfo: () => [] },
});

test("needs_key follows the key, and Mars-Live needs none", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "osd-needs-key-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const before = process.env.OPENSKYDIVE_KEYS_FILE;
  process.env.OPENSKYDIVE_KEYS_FILE = join(dir, "keys.json");
  t.after(() => { if (before === undefined) delete process.env.OPENSKYDIVE_KEYS_FILE; else process.env.OPENSKYDIVE_KEYS_FILE = before; });
  const mark = (providers) => Object.fromEntries(deciderInfo(runs(providers)).providers.map((p) => [p.name, p.needs_key]));

  assert.deepEqual(mark([]), { "gemini-live": "gemini-live", "doubao-live": "doubao" });
  assert.deepEqual(mark([
    { name: "gemini-live", realtime: "gemini-live", model: "m", apiKey: "k" },
    { name: LIVE_PROVIDER, realtime: "gemini-live", model: "Mars-Live 1.0" },
    { name: "doubao-live", realtime: "doubao", model: "1.3.0.0" },
  ]), { "gemini-live": undefined, [LIVE_PROVIDER]: undefined, "doubao-live": "doubao" });
});

// A fake Mac for the presence gate tests (test/self-input.test.js, test/presence-judges.test.js).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { humanIdle, readRecord, selfInput } from "../src/self-input.js";

// A fake Mac: a monotonic clock in ms, a wall clock OFF ms ahead of it, and the last input as each
// reading sees it (io: any input; comb: not input posted to one process).
export function mac() {
  const m = { t: 1_000_000, off: 1_700_000_000_000, last: { io: 0, comb: 0 } };
  m.mono = () => m.t;
  m.wall = () => m.t + m.off;
  m.read = () => ({ io: (m.t - m.last.io) / 1000, comb: (m.t - m.last.comb) / 1000, at: { io: m.t, comb: m.t } });
  m.input = (which = ["io", "comb"]) => { for (const k of which) m.last[k] = m.t; };
  m.file = join(mkdtempSync(join(tmpdir(), "osd-self-")), "self-input.jsonl");
  m.opts = () => ({ read: m.read, mono: m.mono, wall: m.wall, file: m.file });
  // A test's send: synthetic input (seen by both readings) at the end of a span of ms milliseconds.
  m.send = (ms = 100) => selfInput("cliclick", async () => { m.t += ms; m.input(); }, m.opts());
  m.human = (reading = "io") => { const r = m.read(); return humanIdle(r[reading], r.at[reading], reading, { entries: readRecord(m.file), mono: m.mono, wall: m.wall }); };
  return m;
}

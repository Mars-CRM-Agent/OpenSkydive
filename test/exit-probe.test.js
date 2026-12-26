// Exit words alone are sent after a short quiet, not the full voice-mode pause (PR #228: from the end of "退出"
// to the bar gone took 4-6 s, of which the verdict and the collapse were 0.3 s). The apps ask POST /agent/intent
// with probe: true about each text the bar shows mid-take; only exit words alone may answer an exit, and the probe
// must not hold the summary or log a take.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { agentRoute } from "../src/agent/http.js";

test("probe answers an exit only for exit words alone, without side effects", async () => {
  const logs = [];
  const rt = { cfg: { providers: [], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-probe-")) }, run: (fn) => fn(), engine: { x: {} }, log: (l) => logs.push(l) };
  const runs = new RunManager(rt, { planner: () => null });
  let held = 0;
  const heard = runs.lines.heard.bind(runs.lines);
  runs.lines.heard = () => { held++; return heard(); };
  const srv = createServer((req, res) => agentRoute(req, res, new URL(req.url, "http://h"), runs));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const probe = async (text) => (await fetch(`http://127.0.0.1:${srv.address().port}/agent/intent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, probe: true }) })).json();
  try {
    for (const t of ["退出", "退出。", "不用了", "Exit", "stop", "Exit please"]) assert.equal((await probe(t)).exit, "voice", t);
    // Mid-sentence or questions: "退出" said as the start of "退出计算器", or a question about logging out.
    for (const t of ["退出计", "退出计算器", "怎么", "怎么退出", "怎么退出登录", "我想退出", "关闭微信", "stop the"]) {
      const r = await probe(t);
      assert.equal(r.exit, undefined, t);
      assert.equal(r.instruction, true, t);
    }
    assert.equal(held, 0, "a probe is no ended take");
    assert.deepEqual(logs.filter((l) => /intent/.test(l)), []);
  } finally { srv.close(); }
});

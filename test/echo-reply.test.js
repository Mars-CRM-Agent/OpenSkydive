// A Windows user, 2026-12-26: "确认的时候语音说话他也没有反应". A reply to the voice's question is made of the
// question's words, so the word filter dropped it as echo. Time tells them apart (src/agent/echo-reply.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeLLM, text, FakeExecutor } from "./fake-llm.js";
import { RunManager } from "../src/agent/runs.js";
import { agentRoute } from "../src/agent/http.js";
import { Engine } from "../src/engine.js";
import { preVerdict, stripEcho } from "../src/agent/voicecmd.js";
import { isReplyAfterVoice, REPLY_GAP_MS } from "../src/agent/echo-reply.js";

const CASES = [
  ["要删除这 3 个文件吗？说确认或取消。", ["确认", "取消", "确认删除"]],
  ["确定要付款 25 元吗？", ["确定"]],
  ["可以帮你发出去，要发吗？", ["可以", "发吧"]],
  ["需要我继续吗", ["继续"]],
  ["Should I send it?", ["send it", "yes, send it"]],
];

test("without timing, a reply in the question's own words is still taken as echo (the reported bug)", () => {
  for (const [line, replies] of CASES) {
    for (const r of replies) {
      const kept = stripEcho(r, [line]);
      assert.ok(!kept || preVerdict(kept, { spoken: [line] })?.by === "echo", `${r} <- ${line}`);
    }
  }
});

test("a short reply that began after the voice stopped is not echo", () => {
  for (const [line, replies] of CASES) {
    for (const r of replies) assert.equal(isReplyAfterVoice(r, [line], 900), true, `${r} <- ${line}`);
  }
});

test("a reply heard while the voice played, or just after it, stays echo", () => {
  assert.equal(isReplyAfterVoice("确认", ["说确认或取消。"], 0), false);
  assert.equal(isReplyAfterVoice("确认", ["说确认或取消。"], REPLY_GAP_MS - 1), false);
  assert.equal(isReplyAfterVoice("确认", ["说确认或取消。"], undefined), false); // an older app sends no timing
  assert.equal(isReplyAfterVoice("确认", ["说确认或取消。"], "x"), false);
});

test("the voice's whole line is never a reply, however late it is heard", () => {
  assert.equal(isReplyAfterVoice("确认。", ["确认"], 5000), false);
  assert.equal(isReplyAfterVoice("Send it", ["send it."], 5000), false);
});

test("a long take keeps the word filter even after a pause", () => {
  const line = "好的，屏幕上目前没有我添加的标注";
  assert.equal(isReplyAfterVoice("屏幕上目前没有我添加的标注", [line], 3000), false);
});

test("POST /agent/intent keeps a short reply said after the voice, and drops the same words said over it", async () => {
  const llm = await fakeLLM([[text('{"instruction": true, "reason": "answers the question"}')]]);
  const provider = { name: "fake", baseUrl: llm.url, model: "m" };
  const logs = [];
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log: (m) => logs.push(m) };
  const runs = new RunManager(rt);
  const srv = createServer((req, res) => agentRoute(req, res, new URL(req.url, "http://h"), runs));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const intent = async (body) => (await fetch(`${base}/agent/intent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  try {
    const spoken = ["要删除这 3 个文件吗？说确认或取消。"];
    assert.equal((await intent({ text: "确认", spoken, voice_quiet_ms: 0 })).by, "echo");
    assert.equal((await intent({ text: "确认", spoken })).by, "echo");
    const kept = await intent({ text: "确认", spoken, voice_quiet_ms: 1200 });
    assert.equal(kept.instruction, true);
    assert.equal(kept.by, "model");
    assert.ok(logs.some((l) => /kept a reply said 1200 ms after the voice/.test(l)));
    // Voice commands still answer without a model after the voice.
    assert.equal((await intent({ text: "别说话了", spoken, voice_quiet_ms: 1200 })).by, "command");
  } finally { srv.close(); llm.close?.(); }
});

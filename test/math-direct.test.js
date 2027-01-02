// Direct exact arithmetic answers (src/agent/math-direct.js): pure arithmetic answered without
// opening Calculator or calling a planner; Calculator/app requests and word problems stay on the planner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { directMath, mathRun } from "../src/agent/math-direct.js";
import { SpokenLines } from "../src/agent/tts.js";
import { Thread } from "../src/agent/thread.js";

test("directMath evaluates precedence, parentheses, decimals, percentages, squares and big integers exactly", () => {
  const cases = [
    ["3 加 4 乘以 5 等于多少？", "23"],
    ["12 乘以 34 等于多少？", "408"],
    ["10 减去 2 乘以 3 等于多少？", "4"],
    ["2 乘以 3 加 4 乘以 5 等于多少？", "26"],
    ["括号 3 加 4 括号乘以 5 等于多少？", "35"],
    ["(3 + 4) * 5 = ?", "35"],
    ["144 除以 12 加上 8 等于多少？", "20"],
    ["15 的平方是多少？", "225"],
    ["12345 的平方等于多少？", "152399025"],
    ["0.1 加 0.2 等于多少？", "0.3"],
    ["3.14 乘以 2.5 等于多少？", "7.85"],
    ["200 的 15% 是多少？", "30"],
    ["200 乘以 15% 等于多少？", "30"],
    ["15% of 200", "30"],
    ["百分之十五的 200 是多少？", null], // reversed phrasing without clear operator stays with planner
    ["200 的百分之十五是多少？", "30"],
    ["123456789 乘以 987654321 等于多少？", "121932631112635269"],
    ["999999999999999999 加 1 等于多少？", "1000000000000000000"],
    ["三加四乘以五等于多少？", "23"],
    ["What is 3 + 4 * 5?", "23"],
    ["10 / 4", "2.5"],
    ["10 / 3", "3.3333333333"],
  ];
  for (const [q, want] of cases) {
    const r = directMath(q);
    if (want === null) assert.equal(r, null, `expected null for "${q}"`);
    else assert.equal(r?.answer, want, `for "${q}" got ${JSON.stringify(r)}`);
  }
  assert.equal(directMath("計算 12 * 34 等於多少？")?.text, "結果是 408。");
  assert.equal(directMath("计算 12 * 34 等于多少？")?.text, "结果是 408。");
  assert.equal(directMath("請幫我計算 12+44 等於多少", { uiLang: "zh-Hant" })?.text, "結果是 56。");
  assert.equal(directMath("12加44是多少", { uiLang: "zh-Hant" })?.text, "結果是 56。");
  assert.equal(directMath("请帮我计算 12+44 等于多少", { uiLang: "zh-Hant" })?.text, "結果是 56。");
  assert.equal(directMath("請幫我計算：一百二十三加四百五十六等於多少？", { uiLang: "zh-Hant" })?.text, "結果是 579。");
  assert.equal(directMath("What is 12 + 44?", { uiLang: "zh-Hant" })?.text, "56.");
});

test("directMath refuses Calculator requests, app actions, unit conversions, word problems and bare numbers", () => {
  const skip = [
    "用计算器算 3 加 4 乘以 5 等于多少？",
    "打开计算器算 12 乘以 34",
    "Use Calculator to compute 3 + 4 * 5",
    "把 12 乘以 34 写到记事本里",
    "100 美元等于多少人民币？",
    "3 公里等于多少米？",
    "一年有多少天？",
    "小明有 3 个苹果又买了 4 个一共多少？",
    "打开蓝鲸记账本",
    "42",
    "10 除以 0 等于多少？",
    "2 的 10000 次方是多少？",
    "process.exit(1)",
  ];
  for (const q of skip) assert.equal(directMath(q), null, `should not intercept "${q}"`);
});

test("mathRun emits final and status done with 0 tool calls and records thread history", async () => {
  const events = [], logs = [];
  const runs = {
    active: null,
    runs: new Map(),
    threads: { pick: () => new Thread() },
    rt: { apps: {}, log: (s) => logs.push(s) },
    publish: (e) => events.push(e),
    lines: { supersede: () => {} },
  };
  const run = mathRun(runs, "3 加 4 乘以 5 等于多少？", { speak: true });
  assert.ok(run);
  assert.equal(run.speak, true);
  await run.closed;
  assert.equal(run.result.ok, true);
  assert.equal(run.result.text, "结果是 23。");
  assert.equal(run.result.tool_calls, 0);
  assert.ok(events.some((e) => e.type === "final" && e.ok === true && e.text === "结果是 23。" && e.tool_calls === 0));
  assert.ok(events.some((e) => e.type === "status" && e.state === "done"));
  assert.ok(logs.some((l) => /math: direct .* = 23/.test(l)));
  assert.equal(mathRun(runs, "用计算器算 3 加 4 乘以 5"), null);
  assert.equal(mathRun(runs, "3 加 4 乘以 5", { context: { point: { x: 1, y: 2 } } }), null);
});

test("mathRun with speak:true speaks only the exact program answer once via SpokenLines", async () => {
  const spoken = [], cast = [];
  const runs = {
    active: null,
    runs: new Map(),
    threads: { pick: () => new Thread() },
    rt: { apps: {}, cfg: { account: { api: "https://example.test" } }, account: { token: "t" }, log: () => {} },
    voice: { gens: new Map(), drop: () => {}, hearRun: (_run, ev) => cast.push({ type: "voice", text: ev.serverContent?.outputTranscription?.text ?? "" }) },
    cast: (ev) => cast.push(ev),
    publish(e) { this.lines.observe(e); },
  };
  runs.lines = new SpokenLines(runs, {
    summary: { settleMs: 10, hushMs: 0 },
    fetch: async (_url, opts) => {
      const body = JSON.parse(opts.body);
      spoken.push(body.text);
      const ndjson = `${JSON.stringify({ type: "started", mime: "audio/pcm;rate=24000" })}\n${JSON.stringify({ type: "audio", data: "AAAA" })}\n${JSON.stringify({ type: "done", credits: 0.01, seconds: 0.5 })}\n`;
      return new Response(ndjson, { status: 200 });
    },
  });
  const run = mathRun(runs, "3 加 4 乘以 5 等于多少？", { speak: true });
  await run.closed;
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(spoken, ["结果是 23。"], "speaks exact program result once with no extra words");
  assert.ok(cast.some((e) => e.type === "voice" && e.text === "结果是 23。"));
});

// Words of a spoken answer after its turnComplete (live-late.js, realtime.js). Two test runs are replayed in the order
// and spacing (a tenth) their messages arrived: the voice had the last pieces, while the run's answer, read when the run
// finished seconds later, stopped before them. Late words join the answer they belong to; words after an interruption
// or in the next turn never do, and none are kept for the next turn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RealtimeBrain } from "../src/agent/realtime.js";
import { LATE_MS } from "../src/agent/live-late.js";

const audio = { inlineData: { mimeType: "audio/pcm;rate=24000", data: "AAAA" } };
const piece = (text, withAudio = true) => ({ serverContent: { ...(withAudio && { modelTurn: { parts: [audio] } }), ...(text != null && { outputTranscription: { text } }) } });
const complete = { serverContent: { turnComplete: true } };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// A brain whose session plays `script` ([ms, message] at a tenth of the recorded spacing) after each send.
function brainWith(scripts) {
  const b = new RealtimeBrain({ name: "rt", model: "m", video: false });
  b.ws = { readyState: 1, close() {}, send: () => { for (const [ms, v] of scripts.shift() ?? []) setTimeout(() => b.receive(v), ms / 10); } };
  return b;
}
const ask = (b, text, extra = {}) => b.turn({ messages: [{ role: "user", content: text }], tools: [], ...extra });

// elev-2 (Windows, 2026-12-27): the turn ended after " 和"; " \"PS" and the path came 117 ms and 540 ms later, with audio,
// and the run finished 15 s after.
const ELEV2 = [[0, piece("画面里 是一个 Windows PowerShell 窗口，")], [992, piece(" 管理员: C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe，")],
  [3409, piece(" 窗口内有两行文本：")], [3477, piece(" \"ELEVATED_TEST_WINDOW_1062\"")], [3908, piece(" 和")], [3910, complete],
  [4025, piece(" \"PS")], [4448, piece(" C:\\WINDOWS\\system32>\"。")], [4815, piece(null)], [5062, piece(null)]];
// pr208-4 (macOS, 2026-12-24): the turn ended inside " specific"; the rest of the question came over the next 400 ms.
const PR208 = [[0, piece("I've already described what's on the screen, which was to answer your question about what's there.")],
  [1360, piece(" Was there something")], [1619, piece(" s")], [1620, complete], [1625, piece("pecific")], [1780, piece(" you wanted")],
  [1852, piece(" me to")], [1907, piece(" do in")], [2015, piece(" Edge?")], [2091, piece(null)]];

test("elev-2 replayed: the path that came after turnComplete is in the answer the run finishes with", async () => {
  const b = brainWith([ELEV2]), streamed = [];
  const r = await ask(b, "画面里有什么", { onText: (d) => streamed.push(d) });
  const before = streamed.length;
  assert.match(r.text, / 和$/, "the turn ends on turnComplete, without waiting");
  await sleep(250); // the run checks its answer meanwhile
  assert.equal(r.text, "画面里是一个 Windows PowerShell 窗口，管理员: C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe，窗口内有两行文本：\"ELEVATED_TEST_WINDOW_1062\" 和 \"PS C:\\WINDOWS\\system32>\"。");
  assert.equal(streamed.length, before, "the text stream, which may have ended with the run, gets nothing late");
  assert.equal(b.backlog.length, 0, "nothing is kept for the next turn");
});

test("pr208-4 replayed: the end of the question joins the answer", async () => {
  const b = brainWith([PR208]);
  const r = await ask(b, "what is on the screen?");
  assert.match(r.text, /something s$/);
  await sleep(100);
  assert.equal(r.text, "I've already described what's on the screen, which was to answer your question about what's there. Was there something specific you wanted me to do in Edge?");
});

test("words after the user speaks or Live is interrupted are not added", async () => {
  for (const cut of [{ serverContent: { inputTranscription: { text: "等一下" } } }, { serverContent: { interrupted: true } }, { voiceActivity: { type: "ACTIVITY_START" } }]) {
    const b = brainWith([[[0, piece("计算结果")], [5, complete], [10, cut], [20, piece("是 408。")]]]);
    const r = await ask(b, "12 乘以 34");
    await sleep(30);
    assert.equal(r.text, "计算结果", JSON.stringify(cut));
  }
});

test("the next turn starting right away: no word of it joins the earlier answer", async () => {
  const b = brainWith([[[0, piece("计算结果是")], [5, complete], [60, piece(" 408。")]], [[100, piece("现在是三点。")], [105, complete]]]);
  const messages = [{ role: "user", content: "12 乘以 34" }];
  const first = await b.turn({ messages, tools: [] });
  messages.push({ role: "assistant", content: first.text }, { role: "user", content: "现在几点" });
  const second = await b.turn({ messages, tools: [] }); // sent before the earlier answer's last words came
  assert.equal(first.text, "计算结果是", "a new turn closes the window");
  assert.match(second.text, /现在是三点。$/);
});

test("words that come after the run finished change nothing it said and are not kept for the next turn", async () => {
  const b = brainWith([[[0, piece("计算结果")], [5, complete], [100, piece("是 408。")]]]);
  const r = await ask(b, "12 乘以 34");
  const final = r.text; // the run finishes at once (act-2)
  await sleep(30);
  assert.equal(final, "计算结果");
  assert.equal(b.backlog.length, 0);
});

test("a turn that ends in a tool call, an empty answer, or words later than LATE_MS take no late words", async () => {
  const call = { toolCall: { functionCalls: [{ id: "c1", name: "open_app", args: {} }] } };
  let b = brainWith([[[0, piece("我先打开")], [5, call], [10, piece("计算器")]]]);
  let r = await ask(b, "打开计算器");
  await sleep(20);
  assert.equal(r.text, "我先打开");
  b = brainWith([[[0, piece(null)], [5, complete], [10, piece("计算结果")]]]);
  r = await ask(b, "12 乘以 34");
  await sleep(20);
  assert.equal(r.text, "", "an answer without words opens no window");
  b = brainWith([[[0, piece("计算结果")], [5, complete]]]);
  r = await ask(b, "12 乘以 34");
  b.late.until = Date.now() - 1; // LATE_MS passed
  b.receive(piece("是 408。"));
  assert.equal(r.text, "计算结果");
  assert.ok(LATE_MS <= 3000);
});

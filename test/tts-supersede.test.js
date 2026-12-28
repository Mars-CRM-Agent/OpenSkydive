// A new run stops what older runs are saying (tts.js supersede, voiceout.js drop): founder 2026-12-25, the next task
// had started and the voice still read out the last one's result.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SpokenLines } from "../src/agent/tts.js";
import { VoiceOut } from "../src/agent/voiceout.js";

function harness(reply) {
  const cast = [];
  const runs = { runs: new Map([["old", { speak: true }], ["new", { speak: true }]]), rt: { account: { token: "t" }, cfg: { account: { api: "https://mars.example/" } } }, cast: (ev) => cast.push(ev) };
  runs.voice = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => null });
  return { lines: new SpokenLines(runs, { fetch: async () => reply() }), cast, runs };
}

// A speech reply whose audio arrives in steps: `gate` lets the next chunk through.
function slowReply(chunks) {
  const waits = [];
  const body = (async function* () {
    for (const c of chunks) {
      await new Promise((ok) => waits.push(ok));
      yield new TextEncoder().encode(`${JSON.stringify(c)}\n`);
    }
  })();
  return { reply: { ok: true, status: 200, body }, step: () => waits.shift()?.() };
}

const tick = () => new Promise((ok) => setImmediate(ok));

test("a new run cuts the line an older run is still streaming and flushes it in the apps", async () => {
  const slow = slowReply([{ type: "audio", pcm: "AAA=" }, { type: "audio", pcm: "BBB=" }, { type: "audio", pcm: "CCC=" }, { type: "done" }]);
  const { lines, cast } = harness(() => slow.reply);
  const said = lines.say("old", "上一个任务的结果，一段很长的话");
  await tick(); slow.step(); await tick(); await tick();
  assert.deepEqual(cast.filter((e) => e.audio).map((e) => e.audio), ["AAA="]);
  lines.supersede("new");
  assert.ok(cast.some((e) => e.run_id === "old" && e.flush === "cancelled"), "the apps stop the old run's voice");
  slow.step(); await tick(); slow.step(); await said;
  assert.deepEqual(cast.filter((e) => e.audio).map((e) => e.audio), ["AAA="], "nothing more of the old line is cast");
});

test("lines an older run still has queued are never requested, and the new run still speaks", async () => {
  let calls = 0;
  const { lines, cast } = harness(() => { calls++; return { ok: true, status: 200, body: [new TextEncoder().encode('{"type":"audio","pcm":"AAA="}\n{"type":"done"}\n')] }; });
  lines.runs.voice.hearRun("old", { serverContent: { outputTranscription: { text: "第一句" } } }); // the old run has spoken before
  lines.supersede("new");
  await lines.say("old", "排队的旧句子");
  assert.equal(calls, 0);
  await lines.say("new", "新任务的结果");
  assert.equal(calls, 1);
  assert.ok(cast.some((e) => e.run_id === "new" && e.audio === "AAA="));
});

test("the last few generations are flushed, since an app plays a line after its audio has all arrived", () => {
  const cast = [];
  const voice = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => null });
  for (const t of ["一", "二", "三"]) {
    voice.hearRun("r", { serverContent: { outputTranscription: { text: t } } });
    voice.hearRun("r", { serverContent: { turnComplete: true } });
  }
  voice.drop("r");
  assert.deepEqual(cast.filter((e) => e.flush).map((e) => e.gen), [1, 2, 3, 4]);
  assert.equal(voice.isFlushed("r", 99), true);
  voice.hearRun("r", { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "AAA=" } }] } } });
  assert.equal(cast.filter((e) => e.audio).length, 0);
});

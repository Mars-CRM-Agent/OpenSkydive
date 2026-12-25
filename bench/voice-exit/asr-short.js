#!/usr/bin/env node
// Short exit words on the on-device fallback model (Qwen3-ASR 0.6B, which Mars Voice falls back to with no
// network): each exit word, said alone by several macOS voices at two speeds, then 1.5 s of quiet and "你好",
// as the voice-exit e2e plays it. Each clip goes through the service's own voice worker with the app's vocabulary
// as hotwords, once per worker given (--worker a.js,b.js, e.g. the base and the fixed one), and counts as heard
// when its first segment answers exitCommand(); a later segment that does is a false exit. A worker given as
// "w.js+exit" also gets the exit words first in its hotwords (models.js now always puts them first, so this matters
// only with a models.js from before that). Plain phrases (NEG) check that nothing else turns into an exit. Runs on a
// test Mac with the model installed (no audio is played):
//   node bench/voice-exit/asr-short.js --worker /tmp/worker-base.js,src/voice/worker.js --out r.json
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { VoiceModels } from "../../src/voice/models.js";
import { withBuiltinNames } from "../../src/voice/names.js";
import { exitCommand } from "../../src/agent/exitcmd.js";
import { timeline } from "./timeline.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const workers = arg("worker", "src/voice/worker.js").split(",");
const MODEL = arg("model", "qwen3-asr-0.6b");
const dir = arg("dir", join(homedir(), ".local/state/openskydive/voice"));
const ZH = ["Tingting", "Eddy (Chinese (China mainland))", "Flo (Chinese (China mainland))", "Reed (Chinese (China mainland))", "Shelley (Chinese (China mainland))", "Grandpa (Chinese (China mainland))"];
const EN = ["Samantha", "Eddy (English (US))", "Flo (English (US))", "Reed (English (US))"];
const WORDS = [...["退出", "不用了", "停止", "关闭", "结束"].map((w) => [w, ZH]), ...["exit", "stop", "never mind", "close"].map((w) => [w, EN])];
const RATES = [null, 230]; // the voice's own speed, and a quick one (words per minute)
const NEG = [["打开计算器", ZH], ["你好", ZH], ["今天天气怎么样", ZH], ["open calculator", EN], ["what time is it", EN]];
const EXIT_WORDS = ["退出", "不用了", "停止", "关闭", "结束", "exit", "stop", "never mind", "close", "cancel"];
const hotwordsFor = (spec) => withBuiltinNames(spec.endsWith("+exit") ? EXIT_WORDS : []).join(",");

/** The clip's segments as the worker returns them (16 kHz float, fed in 100 ms chunks). */
async function hear(models, wavBytes, hotwords) {
  const pcm = new Int16Array(wavBytes.buffer.slice(wavBytes.byteOffset + 44, wavBytes.byteOffset + wavBytes.length));
  const f = Float32Array.from(pcm, (v) => v / 32768);
  const texts = [];
  await new Promise(async (resolve, reject) => {
    const s = await models.open(MODEL, (m) => {
      if (m.type === "error") return reject(new Error(m.message));
      if (m.is_final && m.text) texts.push(m.text);
      if (m.is_eof) resolve();
    }, { hotwords });
    for (let i = 0; i < f.length; i += 1600) s.feed(f.slice(i, i + 1600));
    s.done();
  });
  return texts;
}

const rows = [];
for (const worker of workers) {
  const models = new VoiceModels({ dir, worker: worker.replace(/\+exit$/, ""), idleMs: 60_000 });
  const cases = [...WORDS.map(([w, v]) => [w, v, true]), ...NEG.map(([w, v]) => [w, v, false])];
  for (const [word, voices, isExit] of cases) for (const voice of (isExit ? voices : voices.slice(0, 1))) for (const rate of RATES) {
    const v = rate ? { text: `[[rate ${rate}]]${word}`, voice } : { text: word, voice };
    let texts;
    try { texts = await hear(models, timeline({ takes: [v, { text: "你好", voice: ZH[0], lead: 1500 }], exitAt: 0 }).data, hotwordsFor(worker)); }
    catch (e) { texts = [`ERROR ${e.message}`]; }
    const heard = isExit ? !!exitCommand(texts[0] ?? "") : null;
    const falseExit = (isExit ? texts.slice(1) : texts).some((t) => exitCommand(t));
    rows.push({ worker, word, voice, rate, exit: isExit, heard, falseExit, texts });
    console.error(`${worker.split("/").pop()} ${word} / ${voice} / ${rate ?? "-"}: ${isExit ? (heard ? "heard" : "MISSED") : "neg"}${falseExit ? " FALSE-EXIT" : ""} ${JSON.stringify(texts)}`);
  }
  models.stop();
}
for (const w of workers) {
  const mine = rows.filter((r) => r.worker === w), ex = mine.filter((r) => r.exit);
  console.log(`${w}: ${ex.filter((r) => r.heard).length}/${ex.length} exit words heard, ${mine.filter((r) => r.falseExit).length} false exits`);
}
if (arg("out")) writeFileSync(arg("out"), JSON.stringify(rows, null, 2));

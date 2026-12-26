#!/usr/bin/env node
// Recorded takes for the live gate e2e (e2e.js), made on a Mac with `say` (16 kHz mono PCM16 WAV) and takes.json.
// Ten instructions that only open, compute or draw on the screen (per platform's apps), ten that are talk.
//   node bench/live-gate/make-clips.js --out <dir> --os darwin|win32
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("out"), os = arg("os", "darwin");
const VALID = {
  darwin: ["打开计算器", "用计算器算一下二十五乘以四", "打开备忘录", "在屏幕上画个公式", "打开日历", "在屏幕上画一个函数",
    "en:Open Calculator", "en:Open Notes", "en:What's twelve times eight on the calculator", "en:Open Calendar"],
  win32: ["打开计算器", "用计算器算一下二十五乘以四", "打开记事本", "在屏幕上画个公式", "打开画图", "在屏幕上画一个函数",
    "en:Open Calculator", "en:Open Notepad", "en:What's twelve times eight on the calculator", "en:Open Paint"],
};
const INVALID = ["你今天晚上回来吃饭吗", "喂，对，我现在在开会，晚点回你", "欢迎收看今天的新闻联播，下面请看详细报道", "唉，今天好累啊", "老王你那个报告写完了没有",
  "我觉得这个方案还可以", "en:Did you feed the cat this morning", "en:Honey, where are my keys", "en:And now, the weather for the weekend", "en:I think the meeting went well"];

mkdirSync(out, { recursive: true });
const takes = [...VALID[os].map((t) => [t, true]), ...INVALID.map((t) => [t, false])].map(([t, want], i) => {
  const en = t.startsWith("en:"), text = en ? t.slice(3) : t;
  const name = `${want ? "v" : "x"}${String(i).padStart(2, "0")}`, file = `${name}.wav`;
  execFileSync("say", ["-v", en ? "Samantha" : "Tingting", "-o", join(out, file), "--file-format=WAVE", "--data-format=LEI16@16000", text]);
  return { name, file, text, want, lang: en ? "en" : "zh" };
});
writeFileSync(join(out, "takes.json"), JSON.stringify({ takes }, null, 1));
console.log(`${takes.length} takes in ${out}`);

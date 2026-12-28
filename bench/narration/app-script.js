// The real-app round (task 2026-12-26, the founder's chain on 2026-12-25): mark the key points, talk, "清空屏幕，再画一个
// 函数", talk, "擦掉", "画一个正弦函数". Each round talks with two other lines of held-out talk that open with an action
// word, so the talk is never the 12 lines the rules were shaped on: sets A and B (`talk` "ab", the first runs), or set E
// (`talk` "e", task 2026-12-27: the unseen set after set D was read line by line). `gap`: seconds of quiet before the line.
import { SAY as A } from "./heldout.js";
import { SAY as B } from "./heldout-b.js";
import { SAY as E } from "./heldout-e.js";

const zhVerb = (set) => set.filter((s) => s.verb && /[\u3400-\u9fff]/.test(s.text)).map((s) => s.text);
const TALK = { ab: zhVerb([...A, ...B]), e: zhVerb(E) };

export function roundTakes(round, talk = "ab") {
  const lines = TALK[talk];
  const pick = (k) => lines[(round * 7 + k * 13) % lines.length];
  return [
    { name: "do-mark", kind: "do", text: "给我标注一下屏幕上的重点。", gap: 1 },
    { name: "say-1", kind: "say", text: pick(0), gap: 6 },
    { name: "do-clear-draw", kind: "do", text: "清空屏幕，再画一个函数。", gap: 6 },
    { name: "say-2", kind: "say", text: pick(1), gap: 6 },
    { name: "do-erase", kind: "do", text: "擦掉。", gap: 8 },
    { name: "do-sine", kind: "do", text: "画一个正弦函数。", gap: 4 },
  ];
}

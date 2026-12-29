// The real-app round (task 2026-12-26, the founder's chain on 2026-12-25): mark the key points, talk, "清空屏幕，再画一个
// 函数", talk, "擦掉", "画一个正弦函数". Each round talks with two other lines of held-out talk that open with an action
// word, so the talk is never the 12 lines the rules were shaped on: sets A and B (`talk` "ab", the first runs), or set E
// (`talk` "e", task 2026-12-27: the unseen set after set D was read line by line). `gap`: seconds of quiet before the line.
// `talk` "f" (task 2026-12-28, founder item 841): set F's lines, written by a separate writer. The first and last request
// are its requests that call the audience first ("address"), picked among those that mark or draw on the screen, and
// both lines of talk are its talk that addresses the audience about what the agent does ("look"). `talk` "g" does the same
// with set G, written after set F was read, and "h" with set H, written after set G was read.
import { SAY as A } from "./heldout.js";
import { SAY as B } from "./heldout-b.js";
import { SAY as E } from "./heldout-e.js";
import { SAY as FS, DO as FD } from "./heldout-f.js";
import { SAY as GS, DO as GD } from "./heldout-g.js";
import { SAY as HS, DO as HD } from "./heldout-h.js";

const zh = (s) => /[\u3400-\u9fff]/.test(s.text);
const zhVerb = (set) => set.filter((s) => s.verb && zh(s)).map((s) => s.text);
const look = (set) => set.filter((s) => s.tag === "look" && zh(s)).map((s) => s.text);
const TALK = { ab: zhVerb([...A, ...B]), e: zhVerb(E), f: look(FS), g: look(GS), h: look(HS) };
// Set F's Chinese address-lead requests that mark or draw on the screen (others open apps or search the web).
const acts = (set, re = /标|圈|划|框|高亮|画/) => set.filter((d) => d.tag === "address" && zh(d) && re.test(d.text)).map((d) => d.text);
// Set H asks for a wide range of actions and none marks or draws: its requests a text document can take (undo, zoom,
// copy, select...). A plain 标 would match 标题 and 标签 (a title colour, a browser tab), which TextEdit cannot do.
const EDIT = /撤销|撤回|退回|放大|缩小|滚动|粘贴|加粗|复制|全选|选中|删掉|删除|下划线|斜体|字号|居中/;
const ACT = { f: acts(FD), g: acts(GD), h: acts(HD, EDIT) };

export function roundTakes(round, talk = "ab") {
  const lines = TALK[talk];
  const f = !!ACT[talk], F_ACT = ACT[talk];
  const pick = (k) => lines[f ? (round * 2 + k) % lines.length : (round * 7 + k * 13) % lines.length];
  return [
    { name: "do-mark", kind: "do", text: f ? F_ACT[(round * 2 - 2) % F_ACT.length] : "给我标注一下屏幕上的重点。", gap: 1 },
    { name: "say-1", kind: "say", text: pick(0), gap: 6 },
    { name: "do-clear-draw", kind: "do", text: "清空屏幕，再画一个函数。", gap: 6 },
    { name: "say-2", kind: "say", text: pick(1), gap: 6 },
    { name: "do-erase", kind: "do", text: "擦掉。", gap: 8 },
    { name: f ? "do-draw" : "do-sine", kind: "do", text: f ? F_ACT[(round * 2 - 1) % F_ACT.length] : "画一个正弦函数。", gap: 4 },
  ];
}

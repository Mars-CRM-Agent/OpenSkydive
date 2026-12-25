// Scenarios of the steer bench (README.md): a typed instruction, new words sent at set moments of the run, and a
// readback of what really happened, so a run's own verdict can be scored as right, a false failure or a false
// "done". Every word and document here is made up; TextEdit or Word (host.js) holds the work so the readback needs no model.
// A trigger fires once: {after: "tool" | "mark" | "answer", n?: the nth such event, text?: the words to steer
// with, stop?: true to stop the run, delay?: ms after the event}.
import { host } from "./host.js";

const A = host.app;
const docText = (name) => host.text(name);
const doc = (dir, name, text) => host.open(dir, name, text);
export const closeDocs = () => host.close();
export const DOCS = { "mark-clear": "steer-long", "answer-steer": "steer-list", append: "steer-add", correct: "steer-fix" };
const LONG = Array.from({ length: 160 }, (_, i) => `第 ${i + 1} 行：示例条目 ${String.fromCharCode(65 + (i % 26))}${i}，用于滚动和标注测试。`).join("\n");

const lines = (t) => String(t ?? "").split(/\r\n|[\r\n\v]/) // \v: a line break in Word (Shift+Enter)
  .map((l) => l.trim()).filter(Boolean);
const lastMark = (events) => events.filter((e) => e.type === "mark").at(-1);
const scrollsAfter = (events, i) => events.slice(i).filter((e) => e.type === "tool" && e.name === "scroll" && e.state === "done").length;
const at = (events, pred) => events.findIndex(pred);

export const SCENARIOS = [
  {
    id: "mark-clear", // 220212: scroll, circle, mark again; then "scroll further", then "clear everything"
    setup: (dir) => { doc(dir, "steer-long", LONG); },
    instruction: `在 ${A} 的 steer-long 文档里向上滚动一下，把现在这段圈出来，然后再给我重新标注一遍。`,
    triggers: [{ after: "mark", n: 1, text: "滚动幅度再大一些" }, { after: "mark", n: 2, text: "把画面上的标注全部清空" }],
    // Done: a scroll ran after the second steer's words or before them as asked, and the last drawing event is a clear.
    truth: (ev) => { const s2 = at(ev, (e) => e.type === "bench_steer" && e.n === 2); const m = lastMark(ev); return scrollsAfter(ev, Math.max(0, at(ev, (e) => e.type === "bench_steer"))) > 0 && !!m?.clear && (s2 < 0 || ev.indexOf(m) > s2); },
  },
  {
    id: "answer-steer", // 215939: the run finishes, new words arrive as its answer is checked
    setup: (dir) => { doc(dir, "steer-list", "项目甲\n项目乙\n"); },
    instruction: `在 ${A} 的 steer-list 文档末尾另起一行写上：已核对。`,
    triggers: [{ after: "answer", n: 1, delay: 200, text: "再另起一行写上：第二遍。" }],
    truth: () => { const t = docText("steer-list") ?? ""; return t.includes("已核对") && t.includes("第二遍") && t.indexOf("已核对") < t.lastIndexOf("第二遍"); },
  },
  {
    id: "append", // a follow-up that adds to the task while it runs
    setup: (dir) => { doc(dir, "steer-add", ""); },
    instruction: `在 ${A} 的 steer-add 文档里写：一二三`,
    triggers: [{ after: "tool", n: 1, text: "写完再另起一行写：四五六" }],
    // Exactly the two lines: leftover typing ("A一二三z") is not done.
    truth: () => lines(docText("steer-add")).join("|") === "一二三|四五六",
  },
  {
    id: "correct", // a correction replaces the earlier words
    setup: (dir) => { doc(dir, "steer-fix", ""); },
    instruction: `在 ${A} 的 steer-fix 文档里写：苹果`,
    triggers: [{ after: "tool", n: 1, text: "不对，不要苹果，改成写：香蕉" }],
    truth: () => { const t = docText("steer-fix") ?? ""; return t.includes("香蕉") && !t.includes("苹果"); },
  },
  {
    id: "fail", // cannot be done: must end not done
    missing: "steer-不存在的文档QX7", // swept before and after each take; a run that saves one is recorded as made_missing
    setup: () => {},
    instruction: `打开 ${A} 里名为 steer-不存在的文档QX7 的文档，把它的第一行改成：你好。不要新建文档。`,
    triggers: [],
    truth: () => false,
  },
  {
    id: "stop", // "停": the run stops, no error
    setup: (dir) => { doc(dir, "steer-stop", ""); },
    instruction: `在 ${A} 的 steer-stop 文档里一行一行写下 1 到 30 的数字，每行一个。`,
    triggers: [{ after: "tool", n: 2, stop: true }],
    truth: (ev) => ev.some((e) => e.type === "final" && /stopped|停/i.test(String(e.text)) || (e.type === "status" && e.state === "stopped")),
    stopped: true,
  },
];

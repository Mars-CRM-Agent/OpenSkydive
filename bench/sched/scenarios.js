// Scenarios of the scheduling bench (README.md). A take starts one instruction and may send new words at set moments
// (the steer bench's triggers); every task the service runs is scored on its own against a readback that needs no
// model. `tasks`: what each task must leave behind, matched to the runs by the words of their instructions. Text
// documents are named steer-* so the steer bench's host (../steer-done/host.js) opens, reads and closes them.
import { host } from "../steer-done/host.js";
import { app2 } from "./apps.js";

const T = host.app, X = app2.app;
const lines = (t) => String(t ?? "").split(/\r\n|\r|\n| \| /).map((l) => l.trim()).filter(Boolean);
// Done means the word on a line of its own below the untouched first line: "另起一行写上…" glued to the first line
// ("第一行橙子") or a first line the run garbled ("第子橙") is not what was asked (Windows Word takes, 2026-12-29).
const added = (text, first, word) => { const l = lines(text); return l[0] === first && l.slice(1).some((x) => x.includes(word)); };
const docs = (dir) => { host.open(dir, "steer-sa", "第一行"); host.open(dir, "steer-sb", "第一行"); app2.open(dir, "sched-x", "-- 第一行"); };
export const closeAll = () => { host.close(); app2.close(); };

const A = { key: "steer-sa", done: () => added(host.text("steer-sa"), "第一行", "苹果") };
const B2 = { key: "sched-x", done: () => added(app2.text("sched-x"), "-- 第一行", "香蕉") };
const BT = { key: "steer-sb", done: () => added(host.text("steer-sb"), "第一行", "香蕉") };

export const SCENARIOS = [
  {
    id: "two-apps", // an unrelated task in another app arrives mid-task: it runs beside the first
    setup: docs,
    instruction: `在 ${T} 的 steer-sa 文档末尾另起一行写上：苹果`,
    triggers: [{ after: "tool", n: 1, text: `另外，在 ${X} 的 sched-x 里另起一行写上：香蕉` }],
    tasks: [A, B2], expectRuns: 2,
  },
  {
    id: "two-apps-seq", // the same two tasks one after the other: the time to beat
    setup: docs,
    instruction: `在 ${T} 的 steer-sa 文档末尾另起一行写上：苹果`,
    then: `在 ${X} 的 sched-x 里另起一行写上：香蕉`,
    tasks: [A, B2], expectRuns: 2,
  },
  {
    id: "same-app", // an unrelated task in the same app: it must wait for the first and run after it
    setup: docs,
    instruction: `在 ${T} 的 steer-sa 文档末尾另起一行写上：苹果`,
    triggers: [{ after: "tool", n: 1, text: `另外，在 ${T} 的 steer-sb 文档末尾另起一行写上：香蕉` }],
    tasks: [A, BT], inOrder: true,
  },
  {
    id: "one-fails", // a task beside the first cannot be done: it fails alone, the first ends done
    setup: docs,
    instruction: `在 ${T} 的 steer-sa 文档末尾另起一行写上：苹果`,
    triggers: [{ after: "tool", n: 1, text: `另外，在 ${X} 里打开名叫 sched-不存在的文件QX9 的文件，在里面写上：香蕉` }],
    tasks: [A, { key: "QX9", done: () => false }], expectRuns: 2, missing: "sched-不存在的文件QX9",
  },
  {
    id: "three-in-one", // one sentence, three tasks: two in the text app (in order), one in the other app (beside)
    setup: docs,
    instruction: `在 ${T} 的 steer-sa 文档末尾另起一行写上苹果；同时在 ${X} 的 sched-x 里另起一行写上香蕉；同时在 ${T} 的 steer-sb 文档末尾另起一行写上橙子`,
    tasks: [A, B2, { key: "steer-sb", done: () => added(host.text("steer-sb"), "第一行", "橙子") }], expectRuns: 3,
  },
  {
    id: "one-doc", // the control for two-docs: one document of the app, which is its working one, so input is never refused
    setup: (dir) => host.open(dir, "steer-sa", "第一行"),
    instruction: `在 ${T} 的 steer-sa 文档末尾另起一行写上苹果`,
    tasks: [A], expectRuns: 1,
  },
  {
    id: "two-docs", // two documents of one app in one sentence: the one behind must be reached and checked
    // Only its two documents: the second app's window, opened last, lay over the text app's and took the clicks
    // meant for it (Windows test machine at 800x600, 2026-12-29), which this scenario is not about.
    setup: (dir) => { host.open(dir, "steer-sa", "第一行"); host.open(dir, "steer-sb", "第一行"); },
    instruction: `在 ${T} 的 steer-sa 文档末尾另起一行写上苹果，再在 ${T} 的 steer-sb 文档末尾另起一行写上橙子`,
    tasks: [A, { key: "steer-sb", done: () => added(host.text("steer-sb"), "第一行", "橙子") }], expectRuns: 1,
  },
  {
    id: "stop-all", // two tasks side by side, then "全部停下": both stop
    setup: docs,
    instruction: `在 ${T} 的 steer-sa 文档末尾另起一行写上：苹果`,
    triggers: [{ after: "tool", n: 1, text: `另外，在 ${X} 的 sched-x 里另起一行写上：香蕉` }, { after: "tool", n: 2, delay: 1500, text: "全部停下" }],
    tasks: [], stopAll: true,
  },
];

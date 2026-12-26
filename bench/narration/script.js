// The "narration with instructions in between" script (founder 2026-12-25): a presenter talks to an audience while
// OpenSkydive works, and now and then gives it an instruction. Made-up lines only, no real person's data. Used by
// test/intent-local.test.js (wording rules) and bench/narration/run.js (recorded takes through the real service).
// kind: "say" is talk to the audience (must never start or stop a task), "do" an instruction (must run).
export const SCRIPT = [
  { kind: "say", text: "大家好，今天给大家演示一下它怎么在屏幕上画图。" },
  { kind: "do", text: "给我标注一下屏幕上的重点。" },
  { kind: "say", text: "你们看，它刚才标注得非常准确。" },
  { kind: "say", text: "这个功能我觉得挺实用的，平时讲课的时候用得上。" },
  { kind: "do", text: "清空屏幕，再画一个函数。" },
  { kind: "say", text: "我们稍等一下，它正在思考。" },
  { kind: "say", text: "画得还不错，线条也很顺。" },
  { kind: "say", text: "其实这个原理很简单，就是截图加上模型判断。" },
  { kind: "do", text: "把屏幕上的标注都擦掉。" },
  { kind: "say", text: "刚才那个延迟大概两三秒，大家可以感受一下。" },
  { kind: "do", text: "在屏幕上画一个正弦函数的图像。" },
  { kind: "say", text: "好，今天的演示就到这里，谢谢大家。" },
];

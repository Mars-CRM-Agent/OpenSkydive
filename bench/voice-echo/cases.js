// What the echo bench says and plays (run.js). The computer's lines are spoken in the planner's own voice (Gemini
// speech, never a system synthesizer); the user's words come from another voice on another speaker, so the
// computer's echo cancellation never has them as its reference. Every user line is harmless even if it reached a
// real agent (the bench's proxy executes nothing anyway).

/** The computer's spoken results: echo that must never come back as a task. */
export const RESULTS = [
  "已打开计算器，十七乘二十三等于三百九十一。",
  "备忘录里已经新建了一条笔记，标题是周五开会。",
  "我把音量调到了百分之五十。",
  "日历里明天下午三点有一个会议，和产品团队一起。",
  "I opened Safari and searched for the weather in Singapore.",
  "已把这三张图片移到下载文件夹。",
  "The file has been renamed to budget final.",
  "我已经把这段文字翻译成英文，放在剪贴板里了。",
  "Done. The calculator shows four hundred and twelve.",
  "已经帮你把明天的闹钟设在七点半。",
];

/** The computer asks; the user answers in the question's own words after it stops (the reported bug). */
export const CONFIRMS = [
  { ask: "要删除这三个文件吗？说确认或取消。", reply: "确认" },
  { ask: "这封邮件要发给王芳吗？可以的话我就发了。", reply: "可以" },
  { ask: "确定要付款二十五元吗？", reply: "确定" },
  { ask: "要把这条消息发出去吗？说确认或者取消。", reply: "取消" },
  { ask: "Should I send it now?", reply: "Yes, send it." },
  { ask: "需要我继续吗？", reply: "继续" },
  { ask: "要删除这条日程吗？", reply: "确认删除" },
  { ask: "这样可以吗？", reply: "可以" },
  { ask: "Do you want me to delete these files?", reply: "Yes, delete them." },
  { ask: "要发送吗？", reply: "确定" },
];

/** The user talks over a result: the voice must stop and the words reach the agent. */
export const BARGE = [
  { line: RESULTS[3], user: "停一下，改成后天" },
  { line: RESULTS[1], user: "标题改成周四开会" },
  { line: RESULTS[4], user: "Stop, search for Tokyo instead." },
  { line: RESULTS[7], user: "不对，翻译成日文" },
  { line: RESULTS[2], user: "调到百分之三十" },
];

/** The user repeats part of what the voice said, after it stops: their words, not echo. */
export const REPEATS = [
  { line: RESULTS[0], user: "三百九十一" },
  { line: RESULTS[5], user: "移到下载文件夹" },
  { line: RESULTS[2], user: "百分之五十太大了" },
  { line: RESULTS[6], user: "budget final" },
  { line: RESULTS[9], user: "七点半太早了" },
];

/** The same user recordings with no voice playing: recognition before and after a capture change. */
export const ASR = [
  "打开计算器，算一下十七乘二十三",
  "在备忘录里新建一条笔记",
  "把屏幕亮度调低一点",
  "Open Calculator and add nine hundred ninety nine and one.",
  "帮我查一下新加坡明天的天气",
  "把这段文字翻译成英文",
  "Search for the weather in Singapore.",
  "明天早上七点半提醒我开会",
  "打开设置里的声音页面",
  "Rename the file to budget final.",
];

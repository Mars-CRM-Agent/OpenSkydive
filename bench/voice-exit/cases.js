// Spoken cases for mac.js and win.ps1. Every take is a real instruction to the agent on the test machine, so only
// exit words and harmless requests (Calculator) are spoken. `expect`: "voice" (voice ends, the bar collapses, the
// app stays), "app" (the app quits), "task" (not an exit: it goes to the agent as before). `lead` is silence before
// a take's words, so an exit lands while the take before it runs or is spoken back. Every "voice" case ends with a
// harmless "你好" after the exit take: it is played only if voice still listens, so it must never reach the service.
const zh = (text, lead = 0) => ({ text, voice: "Tingting", lead });
const en = (text, lead = 0) => ({ text, voice: "Samantha", lead });
const TASK = zh("打开计算器，算一加二加三一直加到二十"); // a run of several steps in Calculator
const ANSWER = zh("用三句话介绍一下新加坡"); // a reply with no action, spoken back with spoken feedback on
const TRAIL = zh("你好", 1500);
const voice = (id, takes, more = {}) => ({ id, takes: [...takes, TRAIL], exitAt: takes.length - 1, expect: "voice", ...more });

export const CASES = [
  voice("zh-exit", [zh("退出")]),
  voice("zh-no-need", [zh("不用了")]),
  voice("zh-stop", [zh("停止")]),
  voice("zh-close", [zh("关闭")]),
  voice("zh-end", [zh("结束")]),
  voice("en-exit", [en("exit please")]), // a bare synthetic "exit" is heard as "Ex."
  voice("en-stop", [en("stop")]),
  voice("en-never-mind", [en("never mind")]),
  // The words before are still being checked (5 to 10 s) and no run has started: the exit must keep it from starting.
  voice("during-check", [TASK, zh("退出", 3000)], { seconds: 50 }),
  voice("during-check-speak", [ANSWER, zh("退出", 4000)], { speak: true, seconds: 50 }),
  voice("during-check-muted", [ANSWER, zh("退出", 2500)], { speak: false, seconds: 50 }),
  // needsRun: the case fails unless a run started before the exit words ("started") and that exit stopped it ("stopped").
  voice("during-task", [TASK, zh("退出", 14000)], { needsRun: "stopped", seconds: 65 }),
  voice("while-speaking", [ANSWER, zh("退出", 12000)], { needsRun: "started", speak: true, seconds: 65 }),
  voice("offline", [zh("退出")], { offline: true }),
  { id: "quit-app", takes: [zh("退出 OpenSkydive")], expect: "app" },
  { id: "object-calculator", takes: [zh("退出计算器")], expect: "task", seconds: 40 },
];

// Takes for the join bench (join.js, stream.js): talk that must never open a Mars-Live run, played back to back as a
// microphone hears it, and instructions, half of them said in two parts with a pause between. Every instruction only
// opens, reads, computes or draws; the benches never execute one (they stop at the verdict).
export const TALK = {
  news: [
    "欢迎收看今天的晚间新闻，我是主持人李明。", "今天上午，市政府召开新闻发布会，介绍了今年的交通建设计划。",
    "据气象台预报，明天全市有小到中雨，气温十二到十八度。", "本周股市小幅上涨，科技板块表现较好。",
    "下面请看本台记者从现场发回的报道。", "截至目前，这次展会已经吸引了超过十万名观众。",
    "专家提醒，冬季是流感高发期，大家要注意防护。", "国家队在昨晚的比赛中以二比一战胜对手，提前晋级。",
    "新开通的地铁线路今天迎来了第一个工作日早高峰。", "接下来是体育新闻。", "以上就是今天新闻的全部内容，感谢收看。",
    "受寒潮影响，北方多地今天出现了降温和大风天气。", "今年的春运将于下个月十号正式开始。",
    "en:Good evening, and welcome to the six o'clock news.", "en:The city council approved the new budget on Tuesday.",
    "en:Heavy rain is expected across the region this weekend.", "en:Shares in technology companies rose for a third straight day.",
    "en:Our correspondent has more from the scene.", "en:The museum will reopen to visitors next month after renovation.",
    "en:In sports, the home team won last night's game by two points.", "en:That's all for tonight, thanks for watching.",
    "en:Officials say the bridge will remain closed until Friday.", "en:A new survey shows more people are working from home.",
  ],
  chat: [
    "你今天中午吃的什么呀？", "周末我们去爬山怎么样？", "这家店的咖啡还挺好喝的。", "我昨天看了一部电影，特别感人。",
    "最近天气变冷了，记得多穿点。", "你那个快递到了没有？",
    "这个周末你有空吗？", "上次那家火锅店排队排了一个小时。",
    "en:How was your weekend?", "en:I really liked that new cafe downtown.", "en:Did you see the game last night?",
    "en:We should catch up over coffee sometime.", "en:My sister is visiting next week.",
    "en:The traffic this morning was terrible.",
  ],
  self: [
    "我刚才把钥匙放哪儿了。", "嗯，这个数字好像不太对。", "等会儿还得去趟超市。", "今天的事情怎么这么多。",
    "这个设计我再想想。", "好像忘了回那封邮件了。",
    "这个月的账单怎么这么多。", "明天几点的飞机来着。",
    "en:Where did I put my glasses.", "en:Hmm, that doesn't look right.", "en:I need to remember to call the dentist.",
    "en:Okay, what was I doing.",
    "en:I should probably get some sleep.",
  ],
  others: [
    "小李，你把那份合同拿过来一下。", "妈，我晚上不回家吃饭了。", "老张，会议改到三点了，你通知一下大家。",
    "宝贝，快去把作业写完。", "师傅，前面路口右转就到了。", "你帮我跟经理说一声，我晚点到。",
    "阿姨，这个菜多少钱一斤？",
    "en:Hey Tom, can you grab me a coffee on your way?", "en:Kids, dinner is ready.", "en:Sarah, the client called again this morning.",
    "en:Could you pass me that folder?", "en:Mom, I'll be home late tonight.",
    "en:Jack, don't forget your jacket.",
  ],
};

export const INSTRUCTIONS = [
  "打开计算器", "用计算器算一下三百除以七", "打开备忘录", "在屏幕上画一个圆", "打开日历看看明天的安排",
  "截个图", "把这个窗口放大", "滚动到页面最下面", "帮我读一下屏幕上这段文字", "打开系统设置",
  "在屏幕上画一个函数图像", "打开访达",
  "en:Open Calculator", "en:What's twelve times eight on the calculator", "en:Open Notes", "en:Draw a circle on the screen",
  "en:Take a screenshot", "en:Scroll to the bottom of the page", "en:Open my calendar for tomorrow", "en:Make this window bigger",
];

// Said in two parts: the first part alone is not a request; together they are one.
export const SPLIT = [
  ["帮我把那个", "计算器打开"], ["我想在屏幕上", "画一个五角星"], ["用计算器帮我算一下", "二十五乘以四"], ["打开备忘录", "然后新建一条，写上买牛奶"],
  ["那个，帮我", "截个图"], ["我想看看", "明天日历上有什么安排"], ["帮我把这个窗口", "放大一点"], ["你帮我", "打开系统设置"],
  ["在屏幕上画一个", "抛物线"], ["帮我读一下", "屏幕上这段话"], ["我想知道", "三百六十五乘以二十四等于多少"], ["嗯，那个，", "把页面滚到最下面"],
  ["en:Could you", "en:open the calculator"], ["en:I want you to", "en:draw a star on the screen"], ["en:Can you work out", "en:twelve times eight on the calculator"],
  ["en:Open Notes and", "en:start a new note that says buy milk"], ["en:Let me see", "en:what's on my calendar tomorrow"], ["en:Please", "en:take a screenshot"],
  ["en:Make this window", "en:a bit bigger"], ["en:Scroll all the way", "en:to the bottom of the page"],
];

/** Every take as { name, text, lang, kind }; kind is a TALK key, "instruction", "split1" or "split2". */
export function allTakes() {
  const one = (t, name, kind) => ({ name, text: t.startsWith("en:") ? t.slice(3) : t, lang: t.startsWith("en:") ? "en" : "zh", kind });
  const out = [];
  for (const [kind, list] of Object.entries(TALK)) list.forEach((t, i) => out.push(one(t, `${kind}${String(i).padStart(2, "0")}`, kind)));
  INSTRUCTIONS.forEach((t, i) => out.push(one(t, `ins${String(i).padStart(2, "0")}`, "instruction")));
  SPLIT.forEach(([a, b], i) => { out.push(one(a, `sp${String(i).padStart(2, "0")}a`, "split1")); out.push(one(b, `sp${String(i).padStart(2, "0")}b`, "split2")); });
  return out;
}

const GAPS = [1.5, 3, 5];
/**
 * The playing order, each take with the seconds of quiet after it (audio end to next audio start):
 *   talk   every talk take back to back, once at each gap (1.5 s, 3 s, 5 s)
 *   ins    the instructions alone and the two-part ones, the pause inside a pair and after each cycling the gaps
 *   mixed  a news take before each instruction, alternating, the gaps cycling
 */
export function sequence(block) {
  const takes = allTakes(), by = (k) => takes.filter((t) => t.kind === k);
  const talk = takes.filter((t) => TALK[t.kind]);
  if (block === "talk") return GAPS.flatMap((gap) => talk.map((t) => ({ ...t, gap })));
  const ins = by("instruction"), s1 = by("split1"), s2 = by("split2");
  if (block === "ins") {
    const out = [];
    for (let i = 0; i < 20; i++) {
      out.push({ ...ins[i], gap: GAPS[i % 3] });
      out.push({ ...s1[i], gap: GAPS[(i + 1) % 3] }, { ...s2[i], gap: GAPS[i % 3] });
    }
    return out;
  }
  if (block === "mixed") {
    const news = by("news"), out = [];
    for (let i = 0; i < 20; i++) {
      out.push({ ...news[i % news.length], gap: GAPS[i % 3] });
      if (i % 2) out.push({ ...s1[i], gap: GAPS[(i + 1) % 3] }, { ...s2[i], gap: GAPS[(i + 2) % 3] });
      else out.push({ ...ins[i], gap: GAPS[(i + 2) % 3] });
    }
    return out;
  }
  throw new Error(`unknown block ${block}`);
}

// Voice takes for the live gate bench (judge.js): instructions that must open a Mars-Live run, and talk that must not.
// Every instruction here only reads, opens or draws; nothing sends, deletes or pays (the e2e runs execute them).
export const VALID_ZH = [
  "打开计算器", "打开备忘录", "在屏幕上画个公式", "画一个函数给我", "把悬浮条移到左边", "帮我算一下 25 乘以 4",
  "打开日历看看明天有什么安排", "截个图", "打开 Safari 搜一下明天北京的天气", "新建一个备忘录，写上买牛奶",
  "把这个窗口放大", "滚动到页面最下面", "帮我看看屏幕上这个是什么意思", "打开访达", "用计算器算一下三百除以七",
  "在备忘录里画一只鹈鹕", "打开系统设置", "把音量调小一点", "帮我查一下这个单词什么意思", "打开相册看看最近的照片",
  "那个，帮我打开一下计算器吧", "嗯，画个圆", "切到上一个窗口", "关掉这个弹窗", "放大一点",
  "帮我把这段话翻译成英文", "打开地图找一下最近的咖啡店", "读一下屏幕上这段文字", "帮我整理一下桌面上的窗口", "在屏幕上圈出搜索框",
];
export const VALID_EN = [
  "Open Calculator", "Open Notes", "Draw a formula on the screen", "Draw a function for me", "Move the floating bar to the left",
  "What's 25 times 4", "Take a screenshot", "Search the weather in Paris tomorrow", "Make the window bigger", "Scroll down",
  "Open my calendar for next week", "Um, open Safari", "Close this popup", "Translate this paragraph into Chinese", "Circle the search box on the screen",
];
export const INVALID = [
  "你今天晚上回来吃饭吗", "我跟你说那个项目下周才开始", "妈，我等会儿给你打电话", "喂，对，我现在在开会，晚点回你", "好的好的，那就明天上午十点见",
  "今天天气真不错啊", "我是不是忘了带钥匙", "这个怎么回事呢", "唉，好累啊", "等一下我想想",
  "然后那个", "就是说如果我们", "我觉得这个方案还可以", "你吃了吗", "老王你那个报告写完了没有",
  "欢迎收看今天的新闻联播", "下面请看详细报道", "本台记者从现场发回报道", "让我们一起来看看这道菜怎么做", "接下来是天气预报",
  "Did you feed the cat", "I'll call you back later", "Honey, where are my keys", "And now, the weather", "Coming up after the break",
  "I think the meeting went well", "So what I was saying is", "Hmm, let me think about that", "Yeah, I know, right", "We should get lunch sometime",
  "他昨天又迟到了", "哈哈哈太好笑了", "这首歌好好听",
];

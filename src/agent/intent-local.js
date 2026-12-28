// Voice takes judged without a model (founder 2026-12-25: recording a video, they talked to the audience while
// OpenSkydive worked; with no model to check with, every sentence became a new task and stopped the drawing).
//   - commandLike(): the whole take is a request to operate the computer: every clause of it opens, after a polite
//     lead ("请", "帮我", "再", "please"), with an action word and goes on only with what to act on ("清空屏幕，再画一个
//     函数", "open Notes and draw a circle"). A clause that goes on to comment or describe ("打开这个应用其实特别方便",
//     "搜索功能是最常用的一个", "Delete is permanent here") is not one, even though it opens with an action word: an
//     action word used as a topic is followed by a noun such as 功能 or a verb such as "is", and a comment carries
//     words of judgement, habit or time (是, 很, 其实, 以前, 的时候; is, used to, usually, if).
//   - quickCommand(): such a take, short and not addressed to an audience, starts at once without the model (the
//     model check took 2.7-6.6 s before the run could start). Anything else goes to the model (Ember, live-gate.js).
//   - addressedCommand(): a take that first calls the audience to look ("大家看好了", "同学们看这里", "okay class, watch
//     this") and then is such a request, maybe through the agent ("我让它画一个正方形", "I'll have it draw a square"),
//     is one too (founder 2026-12-28, item 841: the model missed these). Only clauses that are nothing but the call to
//     look are dropped; what follows must pass commandLike, so "大家看，它刚才画了一个圆" (what it did) and "大家看好了，
//     画函数要先定坐标轴" (how it is done) still go to the model.
//   - localVerdict(): the verdict when no model can judge (none set up, all failed). Only a commandLike take runs;
//     anything uncertain is left out. Trade-off: a request worded loosely ("这块给我标红一下", a question to the
//     agent) is lost while no model answers; push-to-talk and typing always reach the agent.
//   - echoResidue(): what is left of a take after its own voice was cut out (voicecmd.js stripEcho) is a few
//     stray characters of that voice, not the user's ("好的文。"), unless it is a request.

import { needsRewrite } from "../voice/rewrite-need.js";

const LEAD = String.raw`(?:(?:那个|那|那么|好|好的|嗯|行|然后|接着|现在|下面|再|麻烦|请|请你|你|您|帮我|帮忙|给我|替我|把|先|再帮我|你再|你帮我|你给我|可以|能不能|能|你能)[，,\s]*)*`;
// Action words a clause may open with. Words that are mostly a topic or a narrator's own step when they open a
// sentence ("继续往下讲", "再来看第二个例子", "算是一个突破", "重新开始的话") are left out: those takes go to the model.
const ZH_VERBS = [
  "打开", "关闭", "关掉", "关上", "清空", "清除", "清掉", "清理", "擦掉", "擦除", "擦一下", "删除", "删掉", "画", "标注", "标出", "标记",
  "圈出", "圈一下", "框出", "点击", "点一下", "点开", "双击", "输入", "打字", "写", "填", "搜索", "搜一下", "查一下", "查找", "查询",
  "发送", "发给", "发一", "复制", "粘贴", "保存", "新建", "创建", "建一个", "做一个", "做个", "来一个", "来个", "生成", "打印", "播放", "暂停",
  "停止", "停下", "停一下", "别画", "取消", "撤销", "返回", "退出", "切换", "切到", "换成", "改成", "改为", "放大", "缩小", "滚动", "翻到",
  "拖", "移到", "移动", "计算", "算一下", "读一下", "念一下", "总结", "翻译", "截图", "录屏", "设置", "调成", "调到", "提醒",
  "预订", "下载", "上传", "安装", "卸载", "登录", "回复", "告诉我", "整理", "排序", "分析", "添加", "加一个", "加上", "去掉", "选中", "全选",
  "接着画", "接着做", "再画", "显示", "隐藏", "解释", "比较", "列出", "找", "定位", "跳到", "运行", "执行",
];
// "把屏幕清空", "在屏幕上画一个圆": a short object or place before the verb; then what to act on, up to 16 characters.
const ZH = new RegExp(`^${LEAD}(?:(?:把|在|到|去|往|用)[^，,。.!?！？]{1,14}?)?(?:${ZH_VERBS.join("|")})(?![了过着得的是])(.{0,16})$`, "u");
// The action word used as a topic ("搜索功能", "删除操作"), or a comment, a habit or a time ("其实特别方便", "以前要好几分钟").
// A request goes on only with what to act on; a statement goes on with a second predicate: a subject of its own (我,
// 他), a complement (得), a need or a negation (需要, 要, 不, 没), a time or sequence (以后, 之后, 着, 过), an adverb (也, 就,
// 还, 才, 又) or a comparison (比, 更, 越).
const ZH_TOPIC = /^(?:里面|里边|功能|操作|方式|效果|速度|结果|过程|的时候|起来[很挺真])/u;
const ZH_COMMENT = /是|很|可以|能|需要|必须|要|不|没|我(?=[\u3400-\u9fff])|他|她|得|以后|之后|之前|着|过|也|就|还|才|又|比|更|越|挺|太|真|特别|比较|非常|最|经常|以前|总是|已经|其实|时候|的话|会|可能|应该|一般|平时|通常|觉得|感觉|方便|容易|不错|好用|常用|小心|道理|不了|不行|没有/u;
const EN_LEAD = String.raw`(?:(?:ok(?:ay)?|now|then|and|so|please|hey|can you|could you|would you|will you|go ahead and|let's)[,\s]+)*`;
const EN_VERBS = "open|close|quit|clear|erase|wipe|delete|remove|draw|mark|highlight|circle|click|tap|press|type|write|fill|search|look up|find|send|reply|copy|paste|save|create|make|add|new|print|play|pause|stop|cancel|undo|go|switch|change|show|hide|zoom|scroll|move|drag|calculate|compute|read|summarize|translate|tell me|set|turn|start|run|redo|list|explain|compare";
const PARTICLE = "up|down|out|in|on|off|back|over|to|into|at|for|under|around";
const EN = new RegExp(String.raw`^${EN_LEAD}(?:${EN_VERBS})(?:\s+(?:${PARTICLE}))*(?:\s+(.+))?$`, "i");
// What to act on comes right after the verb: an article, a pronoun, a number or a capitalised name ("open Notes").
const EN_OBJECT = /^(?:(?:the|a|an|this|that|these|those|it|them|everything|all|some|my|your|me|another|one|two|three)\b|[A-Z0-9"'])/;
const EN_COMMENT = /\b(?:is|are|was|were|be|been|used to|would|always|usually|by the way|honestly|really|pretty|if|when|because|you'll|you can|you want|sure|works|depends|takes?|makes)\b/i;
// Talk to an audience or about the agent in the third person: never a quick command, the model decides.
const AUDIENCE = /大家|各位|朋友们|观众|你们|它|他|她|我们|咱们|我刚|我现在给|给大家|演示|\b(?:everyone|everybody|guys|folks|audience|viewers|you all|it's|it is|we|our)\b/iu;
// The whole take asks to stop (listener.js stop_task words): it never waits for a judge.
const STOP_TAKE = /^(?:停|停停|停下|停下来|停一下|算了|别做了|别画了|不用了|取消|stop|stop it|cancel|never mind|wait)$/iu;
const LEAD_ONLY = new RegExp(`^(?:${LEAD}|${EN_LEAD}|ok(?:ay)?|so|hey|now)$`, "iu"); // "好，清空屏幕": the "好" alone is no clause

// A pause inside a sentence comes back from speech-to-text as a full stop between two characters
// ("在屏幕。上。画一个。正弦函数的图像。" on Windows): it is no sentence break, so it is left out before matching.
const PAUSE = /(?<=[\u3400-\u9fff])[。.](?=[\u3400-\u9fff])/gu;
/** `t` without the full stops a cut stream puts between words ("他。他现在。读。屏幕。"): see PAUSE. */
export const unpause = (t) => String(t ?? "").normalize("NFKC").replace(PAUSE, "").trim();
const bare = (t) => String(t ?? "").normalize("NFKC").replace(/^[\p{P}\p{S}\s]+/u, "").replace(PAUSE, "").trim();
const size = (t) => (String(t).match(/[\u3400-\u9fff]|[A-Za-z0-9]+/g) ?? []).length;
const clauses = (t) => t.split(/[，,；;。!?！？…]+|\s+(?:and then|then|and)\s+/iu).map((c) => c.trim()).filter((c) => c && !LEAD_ONLY.test(c));

// What follows the action word is only what to act on, a few characters ("屏幕", "一个正弦函数"); a statement goes
// on longer ("项目的模板一共有三种"): past ZH_OBJECT characters (a Latin name counts as one) it is left to the judge.
const ZH_OBJECT = 6;
const units = (s) => [...s.replace(/[A-Za-z0-9]+/g, "A").replace(/\s+/g, "")].length; // a Latin name counts once
function zhClause(c) {
  const m = ZH.exec(c);
  return !!m && units(m[1]) <= ZH_OBJECT && !ZH_TOPIC.test(m[1]) && !ZH_COMMENT.test(m[1]);
}
function enClause(c) {
  const m = EN.exec(c.replace(/[.!]+$/, ""));
  return !!m && !EN_COMMENT.test(c) && (!m[1] || EN_OBJECT.test(m[1]));
}

/** The whole take is a request to operate the computer: every clause opens with an action word and says what on. */
export const commandLike = (text) => {
  const t = bare(text);
  if (STOP_TAKE.test(t.replace(/[\p{P}\p{S}\s]+$/u, "").replace(/(?:吧|了)$/u, ""))) return true;
  const parts = clauses(t);
  return parts.length > 0 && parts.every((c) => zhClause(c) || enClause(c));
};

// A clause that only calls the audience: a pure call to look ("看这里", "注意看"), or a short clause naming the audience
// that is no request of its own and says nothing about the agent ("大家跟上", "观众请看", "Alright students", "Look at
// the board", "check the corner, viewers"). Structure, not a word list of calls: the calls vary without end.
const ZH_WHO = "大家|大伙儿|大伙|各位同学|各位|同学们|同学|朋友们|小朋友们|小伙伴们|观众朋友们|观众们|观众|你们|家人们";
const ZH_CALL = "注意看|仔细看|认真看|看好了|看好|看清楚|看一下|看一看|看这里|看这边|看过来|看屏幕|请看|来看|瞧好了|瞧|注意了|注意|看";
const ZH_LOOK = new RegExp(`^${LEAD}(?:来|好了)?[，,\\s]*(?:${ZH_CALL})(?:这里|这边|一下|好了|屏幕|黑板|啊|哦|呀|了|吧)*$`, "u");
const ZH_AUDIENCE = new RegExp(`^${LEAD}(?:来|好了)?[，,\\s]*(?:${ZH_WHO})(.{0,6})$`, "u");
const AGENT_WORD = /它|他|她/u;
function zhLooks(c) {
  if (ZH_LOOK.test(c)) return true;
  const m = ZH_AUDIENCE.exec(c);
  return !!m && !AGENT_WORD.test(m[1]) && !(m[1] && zhClause(m[1]));
}
const EN_WHO = /\b(?:everyone|everybody|folks|guys|class|students|viewers|audience|team|people|kids|friends|y'all|you all|chat)\b/i;
const EN_CALL = /^(?:(?:ok(?:ay)?|alright|all right|right|so|now|hey|and)[,\s]+)*(?:look|watch|see|check|notice|eyes|pay attention|focus|attention|heads up)\b/i;
const EN_AGENT = /\b(?:it|it's|its|the agent|the assistant|the app|this app)\b/i;
function enLooks(c) {
  const t = c.replace(/[.!]+$/, "");
  if (/^(?:ok(?:ay)?|alright|all right)$/i.test(t)) return true;
  if (t.split(/\s+/).length > 7 || EN_AGENT.test(t) || enClause(t)) return false;
  return EN_WHO.test(t) || EN_CALL.test(t);
}
// "我让它画一个正方形", "让他把…" (speech-to-text often writes 它 as 他), "let it draw", "and have it type…", "ask it to…".
const ZH_THROUGH = /^(?:我们|咱们|我)?(?:来|先|再|现在)?(?:让|叫|请)(?:它|他)(?:来|再|先|帮我们|给大家)?/u;
const EN_THROUGH = /^(?:(?:and|then|now|so)\s+)?(?:(?:i'll|i will|i'm going to|i'm gonna|let's|let me|we'll|we will|we're going to)\s+)?(?:have|let|get|ask|tell)\s+it\s+(?:to\s+)?/i;
// What follows is advice to the listeners ("draw your own version at home", "回去自己画一个试试"), not a request.
const ADVICE = /自己|回去|课后|在家|试试|试一试|练习|yourself|yourselves|at home|on your own|your own|try it|practice/iu;
const DONE = /了[吧啊呀哦]?$/u;
const looks = (c) => zhLooks(c) || enLooks(c);

/** The take calls the audience to look, then is a whole request (to the agent, or through it): see the head comment. */
export function addressedCommand(text) {
  const t = bare(text);
  if (!t || size(t) > 34) return false;
  const parts = t.split(/[，,；;。!?！？…:：]+|\s+[-–—]\s+/u).map((c) => c.trim()).filter(Boolean);
  let i = 0;
  while (i < parts.length && looks(parts[i])) i++;
  const rest = parts.slice(i).map((c) => c.replace(ZH_THROUGH, "").replace(EN_THROUGH, ""));
  // "大家看，画好了": a clause that ends in 了 tells what is done, not what to do.
  return i > 0 && rest.length > 0 && rest.every((c) => c && (zhClause(c) || enClause(c)) && !AUDIENCE.test(c) && !DONE.test(c) && !ADVICE.test(c));
}

/** A short, whole request to the agent, not talk to anyone else: it needs no model to judge. */
export function quickCommand(text) {
  const t = bare(text);
  return !!t && ((size(t) <= 24 && commandLike(t) && !AUDIENCE.test(t)) || addressedCommand(t));
}

/** The verdict when no model judges the take (intent.js classify); `by` stays "fallback", as callers count failures by it. */
export function localVerdict(text, why = "no model to check with") {
  if (commandLike(text) || addressedCommand(text)) return { instruction: true, reason: `${why}; a whole request`, by: "fallback" };
  return { instruction: false, reason: `${why}; not plainly a request, left out`, by: "fallback" };
}

/** `cut` is what is left of `heard` after its own voice was taken out: a few stray characters of it, not a request. */
export function echoResidue(heard, cut) {
  const h = bare(heard), c = bare(cut);
  return !!c && c !== h && size(c) <= 4 && !commandLike(c);
}

/** checkIntent's verdict before any model, or null: a quick command, sent as heard when nothing may be misheard. */
export function quickVerdict(text, { rewrite = false, vocabulary = [] } = {}) {
  if (!quickCommand(text) || (rewrite && needsRewrite(text, vocabulary))) return null;
  return { instruction: true, reason: "a clear request", by: "local", ...(rewrite && { text: String(text).trim() }) };
}

// A take that opens like the second half of a sentence ("然后把结果复制到备忘录"): with a take held a moment ago it
// goes to the model, which may join the two; any other clear request starts at once and the held take is let go.
const CONTINUES = /^(?:然后|接着|还有|并且|而且|同时|之后|以后|完了|再然后|and\b|then\b|also\b|after that)/iu;
export const continues = (text) => CONTINUES.test(String(text ?? "").trim());

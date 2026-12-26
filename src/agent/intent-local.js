// Voice takes judged without a model (founder 2026-12-25: recording a video, they talked to the audience while
// OpenSkydive worked; with no model to check with, every sentence became a new task and stopped the drawing).
//   - commandLike(): the take is worded as a request to operate the computer: it starts, after a polite lead
//     ("请", "帮我", "再", "please"), with an action verb ("清空屏幕", "画一个函数", "open Notes"). Talk to other
//     people ("大家看，它画得很好"), reading aloud and thinking aloud do not start that way.
//   - quickCommand(): a short, clear request that needs no model at all, so it starts at once (the model check took
//     2.7-6.6 s per take before the run could start). Anything that talks to an audience, or is long, still goes to
//     the model, which sees the task in progress.
//   - localVerdict(): the verdict when no model can judge (none set up, a streaming planner, a failed call). A
//     request-worded take or a question to the agent counts; everything else is left out. Trade-off: a request
//     worded without an action verb ("现在几点了" is kept as a question; "这里蓝色" is not) is lost while no model
//     answers; push-to-talk and typing always reach the agent.
//   - echoResidue(): what is left of a take after its own voice was cut out (voicecmd.js stripEcho) is a few
//     stray characters of that voice, not the user's ("好的文。"), unless it is a request.

import { needsRewrite } from "../voice/rewrite-need.js";

const LEAD = String.raw`(?:(?:那个|那|那么|好|好的|嗯|行|然后|接着|现在|下面|再|麻烦|请|请你|你|您|帮我|帮忙|给我|替我|把|先|再帮我|你再|你帮我|你给我|可以|能不能|能|你能)[，,\s]*)*`;
const ZH_VERBS = [
  "打开", "关闭", "关掉", "关上", "清空", "清除", "清掉", "清理", "擦掉", "擦除", "擦一下", "删除", "删掉", "画", "标注", "标出", "标记",
  "圈出", "圈一下", "框出", "点击", "点一下", "点开", "双击", "输入", "打字", "写", "填", "搜索", "搜一下", "查一下", "查找", "查询",
  "发送", "发给", "发一", "复制", "粘贴", "保存", "新建", "创建", "建一个", "做一个", "做个", "来一个", "来个", "生成", "打印", "播放", "暂停",
  "停止", "停下", "停一下", "别画", "取消", "撤销", "返回", "退出", "切换", "切到", "换成", "改成", "改为", "放大", "缩小", "滚动", "翻到",
  "拖", "移到", "移动", "计算", "算一下", "算", "读一下", "念一下", "总结", "翻译", "截图", "录屏", "设置", "调成", "调到", "提醒",
  "预订", "下载", "上传", "安装", "卸载", "登录", "回复", "告诉我", "整理", "排序", "分析", "添加", "加一个", "加上", "去掉", "选中", "全选",
  "重来", "重新", "继续", "接着画", "接着做", "再画", "再来", "显示", "隐藏", "解释", "比较", "列出", "找", "定位", "跳到", "运行", "执行",
];
// "把屏幕清空", "在屏幕上画一个圆": a short object or place before the verb.
const ZH = new RegExp(`^${LEAD}(?:(?:把|在|到|去|往|用)[^，,。.!?！？]{1,14}?)?(?:${ZH_VERBS.join("|")})(?![了过着得的])`, "u");
const EN = /^(?:(?:ok(?:ay)?|now|then|and|so|please|hey|can you|could you|would you|will you|go ahead and|let's)[,\s]+)*(?:open|close|quit|clear|erase|wipe|delete|remove|draw|mark|highlight|circle|click|tap|press|type|write|fill|search|look up|find|send|reply|copy|paste|save|create|make|add|new|print|play|pause|stop|cancel|undo|go|switch|change|show|hide|zoom|scroll|move|drag|calculate|compute|read|summarize|translate|tell me|set|turn|start|run|continue|redo|list|explain|compare)\b/i;
// Talk to an audience or about the agent in the third person: never a quick command, the model decides.
const AUDIENCE = /大家|各位|朋友们|观众|你们|它|他|她|我们|咱们|我刚|我现在给|给大家|演示|\b(?:everyone|everybody|guys|folks|audience|viewers|you all|it's|it is|we|our)\b/iu;
const QUESTION = /^(?:你|您|can you|could you|do you|what|how|which|where|when|why|is it)|[吗呢么？?]\s*$/iu;

// A pause inside a sentence comes back from speech-to-text as a full stop between two characters
// ("在屏幕。上。画一个。正弦函数的图像。" on Windows): it is no sentence break, so it is left out before matching.
const PAUSE = /(?<=[\u3400-\u9fff])[。.](?=[\u3400-\u9fff])/gu;
const bare = (t) => String(t ?? "").normalize("NFKC").replace(/^[\p{P}\p{S}\s]+/u, "").replace(PAUSE, "").trim();
const size = (t) => (String(t).match(/[\u3400-\u9fff]|[A-Za-z0-9]+/g) ?? []).length;

/** The take is worded as a request to operate the computer. */
export const commandLike = (text) => { const t = bare(text); return ZH.test(t) || EN.test(t); };

/** A short, clear request to the agent, not talk to anyone else: it needs no model to judge. */
export function quickCommand(text) {
  const t = bare(text);
  return !!t && size(t) <= 24 && commandLike(t) && !AUDIENCE.test(t);
}

/** The verdict when no model judges the take (intent.js classify); `by` stays "fallback", as callers count failures by it. */
export function localVerdict(text, why = "no model to check with") {
  const t = bare(text);
  if (commandLike(t)) return { instruction: true, reason: `${why}; worded as a request`, by: "fallback" };
  if (QUESTION.test(t) && /你|您|\byou\b/i.test(t) && !AUDIENCE.test(t)) return { instruction: true, reason: `${why}; a question to the agent`, by: "fallback" };
  return { instruction: false, reason: `${why}; not worded as a request`, by: "fallback" };
}

/** `cut` is what is left of `heard` after its own voice was taken out: a few stray characters of it, not a request. */
export function echoResidue(heard, cut) {
  const h = bare(heard), c = bare(cut);
  return !!c && c !== h && size(c) <= 4 && !commandLike(c);
}

/** RunManager.intent's verdict before any model, or null: a quick command, sent as heard when nothing may be misheard. */
export function quickVerdict(text, { rewrite = false, vocabulary = [] } = {}) {
  if (!quickCommand(text) || (rewrite && needsRewrite(text, vocabulary))) return null;
  return { instruction: true, reason: "a clear request", by: "local", ...(rewrite && { text: String(text).trim() }) };
}

// A take that opens like the second half of a sentence ("然后把结果复制到备忘录"): with a take held a moment ago it
// goes to the model, which may join the two; any other clear request starts at once and the held take is let go.
const CONTINUES = /^(?:然后|接着|还有|并且|而且|同时|之后|以后|完了|再然后|and\b|then\b|also\b|after that)/iu;
export const continues = (text) => CONTINUES.test(String(text ?? "").trim());
